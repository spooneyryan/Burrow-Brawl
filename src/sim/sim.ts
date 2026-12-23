// THE SIMULATION. Everything that decides what happens in a match.
//
// The rule that settles most questions:
//
//   Does this affect what happens, or only what it looks like?
//
// What happens — where a mole stands, where a rocket lands, what the crater
// removed, whose turn it is — is here, and is identical on both machines.
// What it looks like — bursts, sound, floating numbers, the banner that says
// whose turn it is — is src/render, and is driven by the `events` this file
// reports. A rollback re-runs `step` for ticks already played, so nothing in
// here may play a sound or touch the screen.
//
// WHAT MAKES THIS DETERMINISTIC, which is the whole contract:
//
//   - no clock: a tick is the unit of time and `step` takes no `dt`;
//   - no `Math.random`: the generator's state is `state.rngState`, and it is
//     snapshotted and rewound with everything else;
//   - no `Math.sin`/`cos`: aim directions come from GameBase's deterministic
//     trigonometry, tabulated once below;
//   - `+ - * /` and `Math.sqrt` otherwise, which ARE exactly specified (not
//     `Math.hypot` or `**`, which an engine may approximate: GameBase's
//     `hypot`, or compare squares);
//   - critters and projectiles are walked in array order, never by key.
//
// THE RULES. Most numbers a match plays by are the host's choice
// (`state.rules`, src/sim/rules.ts): walking speed, gravity, every weapon's
// rounds and power, and so on. Those are integers, scaled here; the constants
// in constants.ts are the shapes they scale.
//
// A change to anything in this folder changes the game: bump RULES_VERSION in
// constants.ts so an old build and a new one refuse to pair.

import { PI, cos, hypot, sin } from '@ccllc/arcade/core'
import { FINGERPRINT_SEED, nextInt, nextRandom, seedRandom } from '@ccllc/coop/determinism'
import {
  AIM_FAST_STEP,
  AIM_MAX,
  AIM_MIN,
  AIM_SLOW_STEP,
  AIM_SLOW_TICKS,
  BOMBLET_BLAST,
  BOMBLET_DAMAGE,
  BOMBLET_KNOCK,
  CLOUD_DRIFT,
  CRITTER_BOUNCE,
  CRITTER_R,
  CRITTER_SLIDE,
  CURSOR_FAST,
  CURSOR_SLOW,
  CURSOR_SLOW_TICKS,
  DEATH_BLAST,
  DEATH_DAMAGE,
  DEATH_KNOCK,
  THROW_SPEED_MAX,
  DIGGER_DROP_PUSH,
  DIGGER_MIN_DUG,
  DIGGER_TOSS,
  DIGGER_TUNNEL_R,
  FALL_DAMAGE_PER_SPEED,
  FALL_SAFE_SPEED,
  FLAME_FREE_BITE,
  FLAME_HOP_VX,
  FLAME_HOP_VY,
  FLAME_REACH,
  FLAME_RISE_MAX,
  FLAME_RISE_MIN,
  FLAME_SPREAD_VX,
  FLIP_VX,
  FLIP_VY,
  GRAVITY,
  GRENADE_SLIDE,
  JUMP_VX,
  FUSE_CHOICES,
  JUMP_VY,
  KIN_SLOT,
  LAUNCH_MAX_SPEED,
  LAUNCH_MIN_SPEED,
  MAX_CLIMB,
  MAX_DROP,
  MAX_FALL_SPEED,
  MODE_FREE,
  PHASE_FREE,
  PHASE_OVER,
  PHASE_PLACE,
  PHASE_RETREAT,
  PHASE_SETTLE,
  PHASE_TURN,
  PLACE_LIFT,
  PLACE_SPACING,
  PLACE_TICKS,
  PLACING_TURNS,
  MIRROR_ON,
  FORTS_ON,
  PROJECTILE_R,
  POISON_BURST_DAMAGE,
  POISON_FREE_EVERY,
  PROJ_BOMBLET,
  PROJ_CLOUD,
  PROJ_CRATE,
  CRATE_FALL,
  CRATE_HALF,
  CRATE_REACH,
  CRATE_MAX,
  CRATE_ROUNDS,
  CRATE_HEALTH_SHARE,
  CRATE_DRIFT,
  GOAL_HILL,
  GOAL_QUEEN,
  GOAL_TRUFFLES,
  HILL_GAP,
  HILL_DOWN,
  HILL_FREE_EVERY,
  HILL_HALF,
  HILL_UP,
  PROJ_TRUFFLE,
  TRUFFLE_BURY,
  TRUFFLE_FALL,
  TRUFFLE_REACH,
  TRUFFLE_R,
  TRUFFLE_SPACING,
  PROJ_CLUSTER,
  PROJ_DIGBOMB,
  PROJ_DIGGER,
  PROJ_FLAME,
  PROJ_GRENADE,
  PROJ_MOLOTOV,
  PROJ_POISON,
  PROJ_ROCKET,
  PROJ_ROLLER,
  PROJ_ZOMBIE,
  REST_SPEED,
  ROLLER_CLIMB,
  ROLLER_DROP,
  SEATS,
  SETTLE_TICKS,
  SHOTGUN_COOLDOWN,
  SHOTGUN_RANGE,
  TPS,
  WATER_Y,
  SEA_FREE_EVERY,
  SEA_TOP,
  WEAPONS,
  WEAPON_CLUSTER,
  WEAPON_DIGGER,
  WEAPON_GRENADE,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WEAPON_ROCKET,
  WEAPON_ROLLER,
  WEAPON_SHOTGUN,
  WEAPON_ZOMBIE,
  WIND_ACCEL,
  WINNER_DRAW,
  WINNER_NONE,
  WORLD_H,
  WORLD_W,
  ZOMBIE_LIFE,
  ZOMBIE_LOOK_EVERY,
  ZOMBIE_REACH,
  ZOMBIE_STUCK_TICKS,
  seatOf,
  settableFuse,
  type WeaponDef,
} from './constants.js'
import {
  BIT_DOWN,
  BIT_FIRE,
  BIT_FLIP,
  BIT_JUMP,
  BIT_LEFT,
  BIT_RIGHT,
  BIT_SWITCH,
  BIT_UP,
  fuseChoice,
  hasPlace,
  held,
  placeCode,
  placeX,
  placeY,
  weaponChoice,
} from './input.js'
import { normalizeRules } from './rules.js'
import {
  carve,
  circleRing,
  growFrom,
  towerOf,
  towerSpan,
  isMirrored,
  ringHits,
  solidAt,
  surfaceNormal,
  terrainChecksum,
} from './terrain.js'
import type { Critter, GameEvent, Input, Projectile, Rules, State } from './types.js'

// -- tables ------------------------------------------------------------------

const CRITTER_RING = circleRing(CRITTER_R)
const PROJECTILE_RING = circleRing(PROJECTILE_R)

/**
 * Aim directions, one per half degree. `Math.sin` would be a different table
 * on a different engine; `sin` from @ccllc/arcade/core is arithmetic only.
 */
const AIM_STEPS = (AIM_MAX - AIM_MIN) * 2 + 1
const AIM_COS = new Float64Array(AIM_STEPS)
const AIM_SIN = new Float64Array(AIM_STEPS)
for (let i = 0; i < AIM_STEPS; i += 1) {
  const radians = ((AIM_MIN + i / 2) * PI) / 180
  AIM_COS[i] = cos(radians)
  AIM_SIN[i] = sin(radians)
}

/** The unit vector of a critter's aim in world space, where y points down. */
export function aimVector(critter: Critter): { x: number; y: number } {
  let index = Math.round((critter.aim - AIM_MIN) * 2)
  if (index < 0) index = 0
  else if (index >= AIM_STEPS) index = AIM_STEPS - 1
  return { x: critter.facing * AIM_COS[index]!, y: -AIM_SIN[index]! }
}

// -- the rules, applied --------------------------------------------------------

/** Shots one turn (or one free-for-all volley) of a weapon allows. */
function shotsOf(rules: Rules, weapon: WeaponDef): number {
  return weapon.id === WEAPON_SHOTGUN ? rules.shotgunShots : weapon.shots
}

const gravityOf = (rules: Rules): number => (GRAVITY * rules.gravity) / 100

/** A weapon's crater radius and centre damage, scaled by the match's rules for it. */
const craterOf = (rules: Rules, id: number, base: number): number => Math.round((base * rules.blast[id]!) / 100)
const damageOf = (rules: Rules, id: number, base: number): number => Math.round((base * rules.damage[id]!) / 100)

/** The fuse a weapon starts a match with: the rules' for the grenade and the cluster, its own for the rest. */
function startingFuse(rules: Rules, weapon: WeaponDef): number {
  return weapon.id === WEAPON_GRENADE ? rules.grenadeFuse : weapon.id === WEAPON_CLUSTER ? rules.clusterFuse : weapon.fuse
}

/**
 * The weapon a team falls back on when its own has run out: the first that
 * still has rounds and can be fired (a shield cannot). The rocket when none.
 */
function fallbackWeapon(state: State, team: number): number {
  const ammo = state.ammo[team]!
  for (const weapon of WEAPONS) if (weapon.kind !== 'shield' && ammo[weapon.id] !== 0) return weapon.id
  return WEAPON_ROCKET
}

// -- a new match -------------------------------------------------------------

/**
 * A fresh match. Painted `land` (decodeLand) is played as painted; it is
 * copied, never kept. Otherwise the land is
 * grown: from `landSeed` when one is given (`growLand`, so a land picked in
 * the menu's preview is the land played), else from the match's own seed.
 */
export function createSim(seed: number, rules?: Partial<Rules>, land?: Uint8Array | null, landSeed?: number | null): State {
  const state: State = {
    tick: 0,
    rngState: seed | 0,
    rules: normalizeRules(rules),
    terrain: new Uint8Array(0),
    terrainShared: false,
    terrainHash: 0,
    critters: [],
    projectiles: [],
    phase: PHASE_SETTLE,
    activeTeam: 0,
    activeCritter: -1,
    turnNumber: -1,
    turnTicks: 0,
    settleTicks: 0,
    wind: 0,
    sea: WATER_Y,
    cursorX: 0,
    cursorY: 0,
    selected: [],
    weapon: [],
    ammo: [],
    fuse: [],
    charge: [],
    shotsLeft: [],
    cooldown: [],
    aimHold: [],
    nextSlot: [],
    prevInput: [],
    winner: WINNER_NONE,
    score: [],
    hillX: -1,
    hillY: -1,
    events: [],
  }
  const teams = state.rules.teams
  for (let team = 0; team < teams; team += 1) {
    state.selected.push(-1)
    state.ammo.push(state.rules.ammo.slice())
    state.fuse.push(WEAPONS.map((w) => startingFuse(state.rules, w)))
    state.weapon.push(0)
    state.weapon[team] = fallbackWeapon(state, team)
    state.charge.push(0)
    state.shotsLeft.push(shotsOf(state.rules, WEAPONS[state.weapon[team]!]!))
    state.cooldown.push(0)
    state.aimHold.push(0)
    state.nextSlot.push(0)
    state.score.push(0)
  }
  for (let seat = 0; seat < SEATS; seat += 1) state.prevInput.push(0)
  const painted = land !== null && land !== undefined && land.length === WORLD_W * WORLD_H
  // Grown land is grown mirrored. Painted land is played as it was painted,
  // and its moles stand in mirrored pairs only if it was painted mirrored.
  const mirrorWanted = state.rules.mirrored === MIRROR_ON
  const forts = !painted && state.rules.forts === FORTS_ON
  // A land seed grows its own land; without one the match's generator does.
  state.terrain = painted
    ? land.slice()
    : growFrom(typeof landSeed === 'number' ? seedRandom(landSeed) : state, teams, forts, mirrorWanted)
  const mirrored = mirrorWanted && (!painted || isMirrored(state.terrain))
  // Seeded from what was actually grown, so two machines whose generators
  // disagreed would say so at the first fingerprint rather than much later.
  state.terrainHash = terrainChecksum(state.terrain, FINGERPRINT_SEED)
  placeCritters(state, mirrored, forts)
  setGoal(state, mirrored)
  if (state.rules.placing === PLACING_TURNS) {
    beginPlacing(state)
  } else if (state.rules.mode === MODE_FREE) {
    beginFree(state)
  } else {
    state.activeTeam = nextInt(state, teams)
    beginTurn(state)
  }
  return state
}

/**
 * Stand the moles on the land: spread out, teams interleaved from left to
 * right so no side starts with the high ground to itself. Kin take every
 * other of their team's places (evenly, whatever the numbers), so they are
 * scattered among everybody else's. On mirrored land the places come in
 * mirrored pairs instead (`mirroredPlaces`).
 *
 * Ids: the playing moles first, `team * per + slot`, then the kin,
 * `teams * per + team * kin + k` with slot KIN_SLOT + k.
 */
function placeCritters(state: State, mirrored: boolean, forts: boolean): void {
  const teams = state.rules.teams
  const per = state.rules.crittersPerTeam
  const kin = state.rules.kin
  const places = per + kin
  const total = places * teams
  const half = Math.floor(places / 2)
  // Every team's places, in the order its moles take them; null: none found.
  const placesOf = forts ? fortPlaces(state, mirrored) : mirrored ? mirroredPlaces(state) : scatteredPlaces(state)
  const critters: Critter[] = new Array<Critter>(total)
  for (let team = 0; team < teams; team += 1) {
    let filled = 0
    for (let j = 0; j < places; j += 1) {
      // The team's j-th place is a kin's when it carries the running share
      // of kin over a whole number. Starting the share at a half centres the
      // spread: one kin goes in the middle, not at an end.
      const isKin = Math.floor(((j + 1) * kin + half) / places) > Math.floor((j * kin + half) / places)
      const k = j - filled
      const slot = isKin ? KIN_SLOT + k : filled
      if (!isKin) filled = slot + 1
      const place = placesOf[team]![j]!
      const id = isKin ? teams * per + team * kin + k : team * per + slot
      critters[id] = {
        id,
        team,
        slot,
        x: place.x,
        y: place.y,
        vx: 0,
        vy: 0,
        hp: isKin ? state.rules.kinHealth : state.rules.health,
        alive: true,
        grounded: place.grounded,
        facing: place.x < WORLD_W / 2 ? 1 : -1,
        aim: 30,
        shield: 0,
        zombie: 0,
        zombieWay: 0,
        zombieX: 0,
        zombieStill: 0,
      }
    }
  }
  state.critters = critters
}

/** Where a mole starts. Not grounded: dropped from the sky, there being nowhere to stand. */
interface Place {
  x: number
  y: number
  grounded: boolean
}

/**
 * Every place a critter could stand, left of `maxX`: its circle resting on
 * earth, clear of the water, with headroom to aim.
 */
function standingSpots(terrain: Uint8Array, maxX: number): { x: number[]; y: number[] } {
  const spotX: number[] = []
  const spotY: number[] = []
  for (let x = 70; x <= maxX; x += 6) {
    for (let y = 60; y < WATER_Y - 40; y += 1) {
      if (solidAt(terrain, x, y + CRITTER_R) || !solidAt(terrain, x, y + CRITTER_R + 1)) continue
      let standY = y
      let lifts = 0
      while (lifts < 8 && ringHits(terrain, x, standY, CRITTER_RING)) {
        standY -= 1
        lifts += 1
      }
      if (ringHits(terrain, x, standY, CRITTER_RING)) continue
      if (ringHits(terrain, x, standY - 14, CRITTER_RING)) continue
      spotX.push(x)
      spotY.push(standY)
    }
  }
  return { x: spotX, y: spotY }
}

/**
 * Up to `want` spots, shuffled with the match's own generator and taken
 * greedily, easing the spacing until enough fit. `far(a, b, gap)` says
 * whether two spots are far enough apart; `alone(a, gap)` whether a spot may
 * be taken at all at that spacing.
 */
function spreadSpots(
  state: State,
  count: number,
  want: number,
  far: (a: number, b: number, gap: number) => boolean,
  alone: (a: number, gap: number) => boolean,
): number[] {
  const order: number[] = []
  for (let i = 0; i < count; i += 1) order.push(i)
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = nextInt(state, i + 1)
    const swap = order[i]!
    order[i] = order[j]!
    order[j] = swap
  }
  const chosen: number[] = []
  let spacing = 160
  while (chosen.length < want && spacing > 22) {
    chosen.length = 0
    for (const index of order) {
      let clear = alone(index, spacing)
      for (const other of chosen) {
        if (!clear) break
        clear = far(index, other, spacing)
      }
      if (clear) chosen.push(index)
      if (chosen.length === want) break
    }
    spacing *= 0.8
  }
  return chosen
}

/**
 * Forts: every team's places on its own tower (`towerOf`), spread out over
 * it. Mirrored, a team's partner stands as the team does, turned round, on
 * the tower that mirrors its own; a team alone in the middle stands in
 * mirrored pairs about the middle.
 */
function fortPlaces(state: State, mirrored: boolean): Place[][] {
  const teams = state.rules.teams
  const places = state.rules.crittersPerTeam + state.rules.kin
  const spots = standingSpots(state.terrain, WORLD_W - 70)
  const turned = (place: Place): Place => ({ ...place, x: WORLD_W - 1 - place.x })
  /** `want` places spread over `x0` to `x1`, left to right. */
  const pick = (x0: number, x1: number, want: number): Place[] => {
    const here: number[] = []
    for (let i = 0; i < spots.x.length; i += 1) if (spots.x[i]! >= x0 && spots.x[i]! <= x1) here.push(i)
    const chosen = spreadSpots(
      state,
      here.length,
      want,
      (a, b, gap) => apart(spots.x[here[a]!]! - spots.x[here[b]!]!, spots.y[here[a]!]! - spots.y[here[b]!]!, gap),
      () => true,
    ).map((k) => here[k]!)
    chosen.sort((a, b) => spots.x[a]! - spots.x[b]! || spots.y[a]! - spots.y[b]!)
    const out: Place[] = []
    for (let j = 0; j < want; j += 1) {
      const spot = chosen[j]
      // Nowhere to stand on it: dropped over it from the sky.
      out.push(spot === undefined ? { x: Math.round(x0 + ((j + 0.5) * (x1 - x0)) / want), y: 50, grounded: false } : { x: spots.x[spot]!, y: spots.y[spot]!, grounded: true })
    }
    return out
  }
  const out: Place[][] = []
  for (let team = 0; team < teams; team += 1) {
    const { middle, half } = towerSpan(towerOf(team, teams), teams)
    const partner = team % 2 === 1 ? team - 1 : -1
    if (mirrored && partner >= 0) {
      out.push(out[partner]!.map(turned))
    } else if (mirrored && Math.abs(middle - WORLD_W / 2) < 1) {
      // Alone in the middle: pairs about it, the left of each first.
      const lefts = pick(middle - half, middle - 12, Math.ceil(places / 2))
      const mine: Place[] = []
      for (let j = 0; j < places; j += 1) mine.push(j % 2 === 0 ? lefts[j >> 1]! : turned(lefts[j >> 1]!))
      out.push(mine)
    } else {
      // Shuffled, so a team's first mole is not always its leftmost.
      const mine = pick(middle - half, middle + half, places)
      for (let j = mine.length - 1; j > 0; j -= 1) {
        const k = nextInt(state, j + 1)
        const swap = mine[j]!
        mine[j] = mine[k]!
        mine[k] = swap
      }
      out.push(mine)
    }
  }
  return out
}

/** Places at random, the teams taking them in turn from left to right. */
function scatteredPlaces(state: State): Place[][] {
  const teams = state.rules.teams
  const places = state.rules.crittersPerTeam + state.rules.kin
  const total = places * teams
  const spots = standingSpots(state.terrain, WORLD_W - 70)
  const dist2 = (a: number, b: number): number => {
    const dx = spots.x[a]! - spots.x[b]!
    const dy = spots.y[a]! - spots.y[b]!
    return dx * dx + dy * dy
  }
  const chosen = spreadSpots(state, spots.x.length, total, (a, b, gap) => dist2(a, b) >= gap * gap, () => true)
  // Left to right. (x, y) pairs are unique, so the comparator never ties.
  chosen.sort((a, b) => spots.x[a]! - spots.x[b]! || spots.y[a]! - spots.y[b]!)
  const first = nextInt(state, teams)
  const out: Place[][] = []
  for (let team = 0; team < teams; team += 1) out.push([])
  for (let i = 0; i < total; i += 1) {
    const spot = chosen[i]
    // A map with nowhere to stand (a painted one can be) still needs its
    // moles: drop them from the sky and let them land, or drown.
    out[(i + first) % teams]!.push(
      spot === undefined
        ? { x: Math.round(100 + ((i + 0.5) * (WORLD_W - 200)) / total), y: 50, grounded: false }
        : { x: spots.x[spot]!, y: spots.y[spot]!, grounded: true },
    )
  }
  return out
}

/**
 * Places on mirrored land, in pairs: a spot on the left half and the same
 * spot turned round on the right (pixel x and `WORLD_W - 1 - x`, which the
 * land agrees on). Teams pair off, the first with the second and the third
 * with the fourth, and a pair of teams shares each pair of places, one each,
 * the sides alternating from one place to the next: so each team's moles are
 * the other's turned round, spread over both halves. A third team without a
 * partner takes both places of its pairs, so it is its own mirror (an odd
 * last place is a left one). The pairs are dealt left to right round the
 * groups, so no group has one stretch of land to itself.
 */
function mirroredPlaces(state: State): Place[][] {
  const teams = state.rules.teams
  const places = state.rules.crittersPerTeam + state.rules.kin
  const mirror = (x: number): number => WORLD_W - 1 - x
  // Groups of teams that share pairs, and how many pairs each needs.
  const groups: number[][] = []
  const need: number[] = []
  for (let team = 0; team < teams; team += 2) {
    const paired = team + 1 < teams
    groups.push(paired ? [team, team + 1] : [team])
    need.push(paired ? places : Math.ceil(places / 2))
  }
  const wanted = need.reduce((sum, n) => sum + n, 0)
  const spots = standingSpots(state.terrain, WORLD_W / 2 - 1)
  const near = (ax: number, ay: number, bx: number, by: number, gap: number): boolean =>
    (ax - bx) * (ax - bx) + (ay - by) * (ay - by) < gap * gap
  const chosen = spreadSpots(
    state,
    spots.x.length,
    wanted,
    (a, b, gap) => {
      const ax = spots.x[a]!
      const ay = spots.y[a]!
      const bx = spots.x[b]!
      const by = spots.y[b]!
      // Clear of the other spot, and of the other spot's mirror.
      return !near(ax, ay, bx, by, gap) && !near(ax, ay, mirror(bx), by, gap)
    },
    // Clear of its own mirror: not too near the middle.
    (a, gap) => mirror(spots.x[a]!) - spots.x[a]! >= gap,
  )
  chosen.sort((a, b) => spots.x[a]! - spots.x[b]! || spots.y[a]! - spots.y[b]!)
  // Deal the pairs left to right round the groups, from a group at random,
  // skipping a group once it has all it needs.
  const pairsOf: number[][] = groups.map(() => [])
  let g = nextInt(state, groups.length)
  for (let i = 0; i < wanted; i += 1) {
    while (pairsOf[g]!.length >= need[g]!) g = (g + 1) % groups.length
    pairsOf[g]!.push(i)
    g = (g + 1) % groups.length
  }
  const left = (i: number): Place => {
    const spot = chosen[i]
    // Nowhere left to stand: dropped from the sky, still in mirrored pairs.
    return spot === undefined
      ? { x: Math.round(100 + ((i + 0.5) * (WORLD_W / 2 - 160)) / wanted), y: 50, grounded: false }
      : { x: spots.x[spot]!, y: spots.y[spot]!, grounded: true }
  }
  const right = (i: number): Place => {
    const place = left(i)
    return { ...place, x: mirror(place.x) }
  }
  const out: Place[][] = []
  for (let team = 0; team < teams; team += 1) out.push([])
  groups.forEach((group, gi) => {
    const pairs = pairsOf[gi]!
    if (group.length === 2) {
      // Which of the two takes the left place first, at random.
      const flip = nextInt(state, 2)
      pairs.forEach((pair, j) => {
        const leftFirst = (j + flip) % 2 === 0
        out[group[0]!]!.push(leftFirst ? left(pair) : right(pair))
        out[group[1]!]!.push(leftFirst ? right(pair) : left(pair))
      })
    } else {
      for (let j = 0; j < places; j += 1) {
        const pair = pairs[j >> 1]!
        out[group[0]!]!.push(j % 2 === 0 ? left(pair) : right(pair))
      }
    }
  })
  return out
}

// -- placing -------------------------------------------------------------------
//
// With `Rules.placing` at PLACING_TURNS the match opens in PHASE_PLACE. Every
// playing mole has been given a place at random as usual, but is taken off
// the land (not `alive`) until its team places it; kin stay where they were
// scattered. The teams take turns, one mole each: the first team's first
// mole, the next team's first, and so round, then everybody's second, and so
// on. The placing team moves a cursor with its keys and drops the mole with
// fire, or the input carries a clicked place. Either way the mole drops
// straight down to the ground under the point. Out of time, it goes where it
// was scattered. Once all are placed, the team that placed first takes the
// first turn (or the free-for-all begins).

function beginPlacing(state: State): void {
  for (const critter of state.critters) {
    if (isKin(critter)) continue
    critter.alive = false
    critter.grounded = false
  }
  state.activeTeam = nextInt(state, state.rules.teams)
  nextPlacement(state, 0)
}

/** Placement `index` (counting from 0) is `state.activeTeam`'s. */
function nextPlacement(state: State, index: number): void {
  const team = state.activeTeam
  const id = team * state.rules.crittersPerTeam + Math.floor(index / state.rules.teams)
  const critter = state.critters[id]!
  state.phase = PHASE_PLACE
  state.turnNumber = index
  state.activeCritter = id
  for (let other = 0; other < state.rules.teams; other += 1) state.selected[other] = -1
  state.selected[team] = id
  state.turnTicks = PLACE_TICKS
  state.charge[team] = 0
  state.aimHold[team] = 0
  state.cursorX = critter.x
  state.cursorY = critter.y
  state.events.push({ type: 'place', team, critter: id })
}

/** The mole being placed is down: the next team places, or the match begins. */
function placedOne(state: State): void {
  const index = state.turnNumber + 1
  state.activeTeam = (state.activeTeam + 1) % state.rules.teams
  if (index < state.rules.teams * state.rules.crittersPerTeam) {
    nextPlacement(state, index)
    return
  }
  // Round and round a whole number of times: the team now up placed first.
  state.turnNumber = -1
  state.activeCritter = -1
  for (let team = 0; team < state.rules.teams; team += 1) state.selected[team] = -1
  if (state.rules.mode === MODE_FREE) beginFree(state)
  else beginTurn(state)
}

/**
 * Where a mole placed at (x, y) ends up: dropped straight down to the ground
 * under the point. A point in the earth takes the nearest open place above,
 * within PLACE_LIFT. Null when there is none, when it would drop into the
 * water, or when another mole is already too near.
 */
export function placeSpot(state: State, px: number, py: number): { x: number; y: number } | null {
  const x = Math.round(px)
  let y = Math.max(CRITTER_R, Math.round(py))
  if (x < CRITTER_R + 1 || x > WORLD_W - CRITTER_R - 1 || y >= state.sea) return null
  const terrain = state.terrain
  for (let lift = 0; ringHits(terrain, x, y, CRITTER_RING); lift += 1) {
    if (lift >= PLACE_LIFT || y <= CRITTER_R) return null
    y -= 1
  }
  while (!ringHits(terrain, x, y + 1, CRITTER_RING)) {
    y += 1
    if (y > state.sea - CRITTER_R) return null
  }
  for (const critter of state.critters) {
    if (!critter.alive) continue
    const dx = critter.x - x
    const dy = critter.y - y
    if (dx * dx + dy * dy < PLACE_SPACING * PLACE_SPACING) return null
  }
  return { x, y }
}

/** Put the mole being placed down at (x, y), if it can go there. */
function putDown(state: State, x: number, y: number): boolean {
  const critter = state.critters[state.activeCritter]
  if (!critter) return false
  const spot = placeSpot(state, x, y)
  if (!spot) return false
  standAt(state, critter, spot.x, spot.y, true)
  return true
}

function standAt(state: State, critter: Critter, x: number, y: number, grounded: boolean): void {
  critter.x = x
  critter.y = y
  critter.vx = 0
  critter.vy = 0
  critter.alive = true
  critter.grounded = grounded
  critter.facing = x < WORLD_W / 2 ? 1 : -1
  state.events.push({ type: 'placed', critter: critter.id, x, y })
  placedOne(state)
}

/** One tick of the placing team's input. */
function placeControl(state: State, team: number, input: Input, prev: Input): void {
  if (hasPlace(input) && placeCode(input) !== placeCode(prev)) {
    const x = placeX(input)
    const y = placeY(input)
    state.cursorX = x
    state.cursorY = y
    if (!putDown(state, x, y)) state.events.push({ type: 'refused', x, y })
    return
  }
  const dx = (held(input, BIT_RIGHT) ? 1 : 0) - (held(input, BIT_LEFT) ? 1 : 0)
  const dy = (held(input, BIT_DOWN) ? 1 : 0) - (held(input, BIT_UP) ? 1 : 0)
  if (dx !== 0 || dy !== 0) {
    const speed = state.aimHold[team]! < CURSOR_SLOW_TICKS ? CURSOR_SLOW : CURSOR_FAST
    state.aimHold[team] = state.aimHold[team]! + 1
    state.cursorX = Math.min(WORLD_W - CRITTER_R - 1, Math.max(CRITTER_R + 1, state.cursorX + dx * speed))
    state.cursorY = Math.min(state.sea - 1, Math.max(CRITTER_R, state.cursorY + dy * speed))
  } else {
    state.aimHold[team] = 0
  }
  if (held(input & ~prev, BIT_FIRE) && !putDown(state, state.cursorX, state.cursorY)) {
    state.events.push({ type: 'refused', x: state.cursorX, y: state.cursorY })
  }
}

/**
 * Out of time: the mole goes where it was scattered, or the nearest place
 * along the land from there if somebody has been put too near it, or, failing
 * every one, drops from where it was scattered regardless.
 */
function placeForThem(state: State): void {
  const critter = state.critters[state.activeCritter]
  if (!critter) return
  const homeX = critter.x
  const homeY = critter.y
  for (let k = 0; k <= 100; k += 1) {
    const x = homeX + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 12
    if (putDown(state, x, homeY - 30)) return
  }
  standAt(state, critter, homeX, homeY, false)
}

// -- turns -------------------------------------------------------------------

/**
 * Is the team still in the match? While it has a playing mole, and, when
 * there are kin, a kin too: losing either all of its playing moles or all of
 * its kin puts it out. An out team's kin and moles stay where they are, but
 * it takes no more turns. A zombie counts as gone already: it is. With
 * Guard the Queen, so does a team whose Queen is gone.
 */
export function teamStands(state: State, team: number): boolean {
  if (state.rules.goal === GOAL_QUEEN) {
    const queen = state.critters[team * state.rules.crittersPerTeam]
    if (!queen || !queen.alive || queen.zombie > 0) return false
  }
  let playing = false
  let kin = state.rules.kin <= 0
  for (const critter of state.critters) {
    if (critter.team !== team || !critter.alive || critter.zombie > 0) continue
    if (isKin(critter)) kin = true
    else playing = true
    if (playing && kin) return true
  }
  return false
}

/** Never takes a turn (`Rules.kin`). */
export const isKin = (critter: Critter): boolean => critter.slot >= KIN_SLOT

const newWind = (state: State): number => nextInt(state, state.rules.windMax * 2 + 1) - state.rules.windMax

/** Hand control to `state.activeTeam`'s next living critter. */
function beginTurn(state: State): void {
  const team = state.activeTeam
  const per = state.rules.crittersPerTeam
  let chosen = -1
  for (let k = 0; k < per; k += 1) {
    const slot = (state.nextSlot[team]! + k) % per
    const critter = state.critters[team * per + slot]
    if (critter && critter.alive && critter.zombie === 0) {
      chosen = critter.id
      state.nextSlot[team] = (slot + 1) % per
      break
    }
  }
  // A team's shields count its own turns: one wears off as the turn begins
  // that is one past what it was raised for.
  for (const critter of state.critters) {
    if (critter.team !== team || !critter.alive || critter.shield <= 0) continue
    critter.shield -= 1
    if (critter.shield === 0) state.events.push({ type: 'shield', critter: critter.id, on: false })
  }
  // Every digger gets another stretch of tunnelling.
  for (const p of state.projectiles) if (p.kind === PROJ_DIGGER) p.budget = state.rules.diggerPerTurn

  state.activeCritter = chosen
  for (let other = 0; other < state.rules.teams; other += 1) state.selected[other] = -1
  state.selected[team] = chosen
  state.turnNumber += 1
  state.phase = PHASE_TURN
  state.turnTicks = state.rules.turnSeconds * TPS
  state.settleTicks = 0
  state.charge[team] = 0
  state.cooldown[team] = 0
  state.aimHold[team] = 0
  // An empty weapon cannot stay selected across turns.
  if (state.ammo[team]![state.weapon[team]!] === 0) state.weapon[team] = fallbackWeapon(state, team)
  state.shotsLeft[team] = shotsOf(state.rules, WEAPONS[state.weapon[team]!]!)
  state.wind = newWind(state)
  state.events.push({ type: 'turn', team, critter: chosen })
  maybeDropCrate(state)
}

/** Take control away. The world then has to lie still before the next turn. */
function endTurn(state: State): void {
  if (state.phase !== PHASE_TURN && state.phase !== PHASE_RETREAT) return
  state.phase = PHASE_SETTLE
  state.settleTicks = 0
  state.charge[state.activeTeam] = 0
  state.aimHold[state.activeTeam] = 0
  // After the phase has changed: poison that hurts the mole whose turn it
  // was must not end the turn a second time. A turn ended by a blast while
  // the projectiles are being flown waits for the list to be whole again
  // (`updateProjectiles` compacts it as it goes, so mid-walk it holds a
  // projectile twice, and a cloud would poison twice).
  if (flying) hazardsDue = true
  else hazardsAtTurnEnd(state)
}

/**
 * True while `updateProjectiles` walks the list, and whether a turn ended
 * meanwhile. Both are set and cleared inside one call, so they are never
 * part of the state between ticks and need no snapshot.
 */
let flying = false
let hazardsDue = false

/**
 * Is a projectile something the turn must wait for? Everything in flight is.
 * A digger is while it falls and while it is tunnelling its stretch; once
 * that is done it lies still underground until the next turn, and the world
 * can settle round it.
 */
const restless = (p: Projectile): boolean => !lingering(p) && (p.kind !== PROJ_DIGGER || p.dug === 0 || p.budget > 0)

/**
 * Taking turns, is the world lying still: nothing in flight the turn must
 * wait for, every living mole on the ground and no zombie walking? What the
 * settling after a turn waits for, and what the CPU waits for in a rehearsal.
 */
export function worldStill(state: State): boolean {
  for (const p of state.projectiles) if (restless(p)) return false
  for (const critter of state.critters) if (critter.alive && (!critter.grounded || critter.zombie > 0)) return false
  return true
}

function advancePhase(state: State): void {
  if (state.phase === PHASE_PLACE) {
    state.turnTicks -= 1
    if (state.turnTicks <= 0) placeForThem(state)
    return
  }
  if (state.phase === PHASE_FREE) {
    advanceFree(state)
    return
  }
  if (state.phase === PHASE_TURN || state.phase === PHASE_RETREAT) {
    state.turnTicks -= 1
    if (state.turnTicks <= 0) endTurn(state)
    return
  }
  if (state.phase !== PHASE_SETTLE) return

  if (!worldStill(state)) {
    state.settleTicks = 0
    return
  }
  state.settleTicks += 1
  if (state.settleTicks < state.rules.turnPause) return

  // The fallen go one at a time, each with a bang that can start the waiting
  // over — which is where chain reactions come from.
  for (const critter of state.critters) {
    if (critter.alive && critter.hp <= 0) {
      kill(state, critter)
      state.settleTicks = 0
      return
    }
  }

  // Sudden death: the sea comes up a step, and the world settles again
  // (whoever it reaches drowns on the next tick).
  if (raiseSea(state)) {
    state.settleTicks = 0
    return
  }

  // Once a turn, here: whoever is alone on the hill scores.
  scoreHill(state)

  const teams = state.rules.teams
  let standing = 0
  let last = WINNER_NONE
  for (let team = 0; team < teams; team += 1) {
    if (teamStands(state, team)) {
      standing += 1
      last = team
    }
  }
  if (standing <= 1) {
    finish(state, standing === 1 ? last : WINNER_DRAW)
    return
  }
  const reached = goalWinner(state)
  if (reached !== WINNER_NONE) {
    finish(state, reached)
    return
  }
  let team = state.activeTeam
  do {
    team = (team + 1) % teams
  } while (!teamStands(state, team))
  state.activeTeam = team
  beginTurn(state)
}

// -- sudden death -------------------------------------------------------------
//
// After `Rules.suddenDeath` turns (free-for-all: `suddenDeathSeconds`) the
// sea rises `seaRise` at the end of every turn (every SEA_FREE_EVERY ticks),
// up to SEA_TOP. Where it should be is worked out from the turn count or the
// tick, so the state needs only the level itself.

/** Where the sea should stand now. Taking turns, asked as the world settles after turn `turnNumber`. */
export function seaLevel(state: State): number {
  const rules = state.rules
  let steps = 0
  if (rules.mode === MODE_FREE) {
    const over = state.tick - rules.suddenDeathSeconds * TPS
    if (rules.suddenDeathSeconds > 0 && over >= 0) steps = Math.floor(over / SEA_FREE_EVERY) + 1
  } else if (rules.suddenDeath > 0) {
    // Turns played, this one included, past the last one before sudden death.
    steps = Math.max(0, state.turnNumber + 2 - rules.suddenDeath)
  }
  return Math.max(SEA_TOP, WATER_Y - steps * rules.seaRise)
}

/** Raise the sea if it is due. True if it rose. */
function raiseSea(state: State): boolean {
  const level = seaLevel(state)
  if (level >= state.sea) return false
  const first = state.sea === WATER_Y
  state.sea = level
  state.events.push({ type: 'sea', y: level, first })
  return true
}

/** The match is decided: nobody controls anything from here on. */
function finish(state: State, winner: number): void {
  state.phase = PHASE_OVER
  state.winner = winner
  state.activeCritter = -1
  for (let team = 0; team < state.rules.teams; team += 1) state.selected[team] = -1
  state.events.push({ type: 'over', winner })
}

/**
 * A critter out of health goes off with its own small bang, if the rules
 * allow one. A zombie goes off with the zombie bomb's blast, whatever the rules
 * say about the fallen.
 */
function kill(state: State, critter: Critter): void {
  critter.alive = false
  critter.grounded = false
  critter.shield = 0
  state.events.push({ type: 'death', critter: critter.id, x: critter.x, y: critter.y })
  if (critter.zombie > 0) {
    const weapon = WEAPONS[WEAPON_ZOMBIE]!
    burst(state, WEAPON_ZOMBIE, critter.x, critter.y, weapon.blast, weapon.damage, weapon.knock)
    return
  }
  const scale = state.rules.deathBlast
  if (scale <= 0) return
  const blast = Math.round((DEATH_BLAST * scale) / 100)
  explode(state, critter.x, critter.y, blast, blast, Math.round((DEATH_DAMAGE * scale) / 100), (DEATH_KNOCK * scale) / 100)
}

// -- free-for-all --------------------------------------------------------------
//
// No turns: every team controls one mole at a time, all at once, and Tab
// (BIT_SWITCH) hands control to the team's next mole. What a turn did is done
// by other means here: a reload after each weapon's last shot stands in for
// the end of a turn, the wind changes on a timer (`turnTicks` counts down to
// it), shields last a number of seconds, diggers never rest, and the fallen
// die as soon as they come to rest instead of waiting for the world to settle.

/**
 * The team's next living mole after `from` by slot, or `from` itself when it
 * is the only one left, or -1. One already at zero health, still in the air
 * on its way to its death, is passed over.
 */
function nextMole(state: State, team: number, from: number): number {
  const per = state.rules.crittersPerTeam
  const current = state.critters[from]
  const start = current && current.team === team ? current.slot : -1
  for (let k = 1; k <= per; k += 1) {
    const slot = (((start + k) % per) + per) % per
    const critter = state.critters[team * per + slot]
    if (critter && critter.alive && critter.hp > 0 && critter.zombie === 0) return critter.id
  }
  return -1
}

/** Hand a team's control to `critter`, dropping whatever the last one was winding up. */
function select(state: State, team: number, critter: number): void {
  if (state.selected[team] === critter) return
  state.selected[team] = critter
  state.charge[team] = 0
  state.aimHold[team] = 0
  if (critter >= 0) state.events.push({ type: 'select', team, critter })
}

function beginFree(state: State): void {
  state.phase = PHASE_FREE
  state.activeTeam = -1
  state.activeCritter = -1
  state.turnTicks = state.rules.windChange
  state.wind = newWind(state)
  for (let team = 0; team < state.rules.teams; team += 1) state.selected[team] = nextMole(state, team, -1)
  state.events.push({ type: 'begin' })
}

function advanceFree(state: State): void {
  raiseSea(state)
  state.turnTicks -= 1
  if (state.turnTicks <= 0) {
    state.turnTicks = state.rules.windChange
    state.wind = newWind(state)
    maybeDropCrate(state)
  }

  for (const critter of state.critters) {
    // Shields here last a number of ticks.
    if (critter.alive && critter.shield > 0) {
      critter.shield -= 1
      if (critter.shield === 0) state.events.push({ type: 'shield', critter: critter.id, on: false })
    }
    // The fallen go as soon as they are on the ground. A bang can throw
    // another mole to zero, which then goes when it lands: chains still happen.
    if (critter.alive && critter.hp <= 0 && critter.grounded) kill(state, critter)
  }

  const teams = state.rules.teams
  for (let team = 0; team < teams; team += 1) {
    const current = state.critters[state.selected[team]!]
    if (!current || !current.alive || current.hp <= 0 || current.zombie > 0) select(state, team, nextMole(state, team, state.selected[team]!))
  }

  if (state.tick % HILL_FREE_EVERY === 0) scoreHill(state)

  let standing = 0
  let last = WINNER_NONE
  for (let team = 0; team < teams; team += 1) {
    if (teamStands(state, team)) {
      standing += 1
      last = team
    }
  }
  if (standing > 1) {
    state.settleTicks = 0
    const reached = goalWinner(state)
    if (reached !== WINNER_NONE) finish(state, reached)
    return
  }
  // One team left (or none): over once nothing is still flying or falling,
  // so a last rocket in the air can still make it a draw. A digger already
  // underground is not waited for: it could tunnel on for a long time.
  let still = true
  for (const p of state.projectiles) if (!lingering(p) && (p.kind !== PROJ_DIGGER || p.dug === 0)) still = false
  for (const critter of state.critters) if (critter.alive && (!critter.grounded || critter.hp <= 0 || critter.zombie > 0)) still = false
  if (!still) {
    state.settleTicks = 0
    return
  }
  state.settleTicks += 1
  if (state.settleTicks >= SETTLE_TICKS) finish(state, standing === 1 ? last : WINNER_DRAW)
}

// -- the controlled critter ----------------------------------------------------

/**
 * Apply one tick of a team's input to the critter it controls: the active
 * team's taking turns, every team's in free-for-all. `input` and `prev` are
 * the input of the seat that plays the team.
 */
function control(state: State, team: number, input: Input, prev: Input): void {
  const free = state.phase === PHASE_FREE
  const rules = state.rules
  const pressed = input & ~prev
  if (free && held(pressed, BIT_SWITCH)) select(state, team, nextMole(state, team, state.selected[team]!))

  const critter = state.critters[state.selected[team]!]
  if (!critter || !critter.alive) return
  if (!critter.grounded || critter.zombie > 0) {
    // Nothing answers in the air, and a throw being wound up is dropped.
    state.charge[team] = 0
    state.aimHold[team] = 0
    return
  }

  const up = held(input, BIT_UP)
  const down = held(input, BIT_DOWN)
  if (up !== down) {
    // Creep first, so a tap is a fine adjustment; sweep once it is held.
    const size = state.aimHold[team]! < AIM_SLOW_TICKS ? AIM_SLOW_STEP : AIM_FAST_STEP
    state.aimHold[team] = state.aimHold[team]! + 1
    critter.aim = up ? Math.min(AIM_MAX, critter.aim + size) : Math.max(AIM_MIN, critter.aim - size)
  } else {
    state.aimHold[team] = 0
  }

  if (state.charge[team] === 0) {
    const dir = (held(input, BIT_RIGHT) ? 1 : 0) - (held(input, BIT_LEFT) ? 1 : 0)
    if (dir !== 0) {
      critter.facing = dir
      // `walkSpeed` pixels a second as whole pixels: this tick's share is how
      // far the running total has got since the last one. Integers only.
      const steps = Math.floor((state.tick * rules.walkSpeed) / TPS) - Math.floor(((state.tick - 1) * rules.walkSpeed) / TPS)
      for (let s = 0; s < steps && critter.grounded; s += 1) walk(state, critter, dir)
    }
    if (critter.grounded) {
      const lift = Math.sqrt(rules.jumpHeight / 100)
      const reach = rules.jumpLength / 100
      if (held(pressed, BIT_JUMP)) leap(state, critter, JUMP_VX * reach, JUMP_VY * lift)
      else if (held(pressed, BIT_FLIP)) leap(state, critter, FLIP_VX * reach, FLIP_VY * lift)
    }
  }
  if ((state.phase !== PHASE_TURN && !free) || !critter.grounded) return

  let weapon = WEAPONS[state.weapon[team]!]!
  // The weapon can change until it has been used: this turn, or in
  // free-for-all this volley. A free-for-all team that has emptied its weapon
  // may choose another while it reloads.
  const unused = state.shotsLeft[team] === shotsOf(rules, weapon) || (free && state.shotsLeft[team] === 0)
  if (state.charge[team] === 0 && unused) {
    const choice = weaponChoice(input)
    if (choice >= 0 && choice < WEAPONS.length && choice !== weapon.id && state.ammo[team]![choice] !== 0) {
      state.weapon[team] = choice
      weapon = WEAPONS[choice]!
      if (state.shotsLeft[team] !== 0) state.shotsLeft[team] = shotsOf(rules, weapon)
    }
  }
  // A fuse can be set whenever the mole could throw, mid-charge included.
  const seconds = fuseChoice(input)
  if (seconds > 0 && settableFuse(weapon.id)) state.fuse[team]![weapon.id] = Math.min(FUSE_CHOICES, seconds) * TPS
  if (state.cooldown[team]! > 0 || state.shotsLeft[team]! <= 0) return
  if (state.ammo[team]![weapon.id] === 0 && state.charge[team] === 0) return

  if (weapon.kind === 'launch') {
    if (state.charge[team]! > 0) {
      // Held: wind up. Released, or wound all the way: throw.
      if (held(input, BIT_FIRE) && state.charge[team]! < rules.chargeTicks) state.charge[team] = state.charge[team]! + 1
      else launch(state, team, critter, weapon, state.charge[team]! / rules.chargeTicks)
    } else if (held(pressed, BIT_FIRE)) {
      state.charge[team] = 1
    }
  } else if (held(pressed, BIT_FIRE)) {
    if (weapon.kind === 'hitscan') shoot(state, team, critter, weapon)
    else if (weapon.kind === 'dig') setDigger(state, team, critter, weapon)
    else if (weapon.kind === 'roll') setRoller(state, team, critter, weapon)
    else raiseShield(state, team, critter, weapon)
  }
}

/** One pixel along the ground: up a small ledge, down a small step, or off an edge. */
function walk(state: State, critter: Critter, dir: number): void {
  const terrain = state.terrain
  const nx = critter.x + dir
  if (nx < CRITTER_R || nx > WORLD_W - CRITTER_R) return
  for (let up = 0; up <= MAX_CLIMB; up += 1) {
    if (ringHits(terrain, nx, critter.y - up, CRITTER_RING)) continue
    critter.x = nx
    critter.y -= up
    let drop = 0
    while (drop < MAX_DROP && !ringHits(terrain, critter.x, critter.y + 1, CRITTER_RING)) {
      critter.y += 1
      drop += 1
    }
    if (!ringHits(terrain, critter.x, critter.y + 1, CRITTER_RING)) {
      // Further down than a step: it has walked off an edge.
      critter.grounded = false
      critter.vx = dir * 0.7
      critter.vy = 0.5
    }
    return
  }
}

function leap(state: State, critter: Critter, vx: number, vy: number): void {
  critter.grounded = false
  critter.vx = critter.facing * vx
  critter.vy = vy
  state.events.push({ type: 'jump', critter: critter.id })
}

// -- bodies in the air -------------------------------------------------------

function updateCritters(state: State): void {
  for (const critter of state.critters) {
    if (!critter.alive) continue
    if (critter.grounded && !ringHits(state.terrain, critter.x, critter.y + 1, CRITTER_RING)) {
      // The ground it stood on is gone.
      critter.grounded = false
      critter.vx = 0
      critter.vy = 0
    }
    if (!critter.grounded) fly(state, critter)
    if (critter.y > state.sea || critter.x < -60 || critter.x > WORLD_W + 60) drown(state, critter)
    else if (critter.zombie > 0) shamble(state, critter)
  }
}

/**
 * One tick of a critter in the air: gravity, then the move in steps of at
 * most a pixel, so it can neither tunnel through thin ground nor stop short
 * of it.
 */
function fly(state: State, critter: Critter): void {
  const terrain = state.terrain
  if (ringHits(terrain, Math.round(critter.x), Math.round(critter.y), CRITTER_RING)) {
    // Inside the ground already. Movement here cannot cause it — every move
    // checks first and earth is only ever removed — but a critter stuck like
    // this could never land, and the turn would wait on it for ever. So it
    // climbs out, a pixel a tick, rather than trusting that it cannot happen.
    // (A painted map can also put earth right where a mole was dropped.)
    critter.y -= 1
    critter.vx = 0
    critter.vy = 0
    return
  }
  critter.vy += gravityOf(state.rules)
  if (critter.vy > MAX_FALL_SPEED) critter.vy = MAX_FALL_SPEED
  const span = Math.max(Math.abs(critter.vx), Math.abs(critter.vy))
  const steps = Math.max(1, Math.ceil(span))
  const sx = critter.vx / steps
  const sy = critter.vy / steps
  let hit = false
  for (let i = 0; i < steps; i += 1) {
    const nx = critter.x + sx
    const ny = critter.y + sy
    const rx = Math.round(nx)
    const ry = Math.round(ny)
    if (ringHits(terrain, rx, ry, CRITTER_RING)) {
      const normal = surfaceNormal(terrain, rx, ry, CRITTER_R + 2)
      const into = critter.vx * normal.x + critter.vy * normal.y
      if (into < 0) {
        const tx = critter.vx - into * normal.x
        const ty = critter.vy - into * normal.y
        critter.vx = tx * CRITTER_SLIDE - into * CRITTER_BOUNCE * normal.x
        critter.vy = ty * CRITTER_SLIDE - into * CRITTER_BOUNCE * normal.y
        const impact = -into
        if (impact > 2) state.events.push({ type: 'land', critter: critter.id, x: critter.x, y: critter.y })
        if (impact > FALL_SAFE_SPEED) {
          // Falls are not stopped by a shield.
          hurt(state, critter, Math.round(((impact - FALL_SAFE_SPEED) * FALL_DAMAGE_PER_SPEED * state.rules.fallDamage) / 100))
        }
      } else {
        // Scraping something the normal says it is already leaving. Bleed the
        // speed off, so a snag cannot hold a critter in the air for ever.
        critter.vx *= 0.5
        critter.vy *= 0.5
      }
      hit = true
      break
    }
    critter.x = nx
    critter.y = ny
  }
  if (!hit) return
  const rx = Math.round(critter.x)
  const ry = Math.round(critter.y)
  if (
    critter.vx * critter.vx + critter.vy * critter.vy < REST_SPEED * REST_SPEED &&
    !ringHits(terrain, rx, ry, CRITTER_RING) &&
    ringHits(terrain, rx, ry + 1, CRITTER_RING)
  ) {
    // Slow, with ground underfoot: it stands. Whole pixels from here on.
    critter.x = rx
    critter.y = ry
    critter.vx = 0
    critter.vy = 0
    critter.grounded = true
  }
}

function hurt(state: State, critter: Critter, amount: number): void {
  if (!critter.alive || amount <= 0) return
  if (critter.hp > 0) {
    const dealt = Math.min(critter.hp, amount)
    critter.hp -= dealt
    state.events.push({ type: 'damage', critter: critter.id, amount: dealt, x: critter.x, y: critter.y })
  }
  // Getting hurt ends your turn, whoever did it, unless the rules say not.
  if (critter.id === state.activeCritter && state.rules.hurtEndsTurn === 1) endTurn(state)
}

/** Blast or shot damage, through the critter's shield if it has one. Falls and water are not. */
function shielded(state: State, critter: Critter, amount: number): number {
  return critter.shield > 0 ? Math.round((amount * state.rules.shieldPercent) / 100) : amount
}

function drown(state: State, critter: Critter): void {
  critter.alive = false
  critter.hp = 0
  critter.grounded = false
  critter.vx = 0
  critter.vy = 0
  critter.shield = 0
  state.events.push({ type: 'splash', x: critter.x, y: state.sea })
  state.events.push({ type: 'death', critter: critter.id, x: critter.x, y: state.sea })
  if (critter.id === state.activeCritter) endTurn(state)
}

// -- explosions --------------------------------------------------------------

/**
 * How near a blast must be to count as touching a mole: its middle within
 * the mole's radius and a shot's. That close is full strength.
 */
const BLAST_TOUCH = CRITTER_R + PROJECTILE_R + 1

/**
 * A blast: dig a crater of radius `crater`, then hurt and throw every critter
 * in reach. Both fall off linearly out to one and a half `blast` radii:
 * the damage from the critter's body (full touching it), the throw from its
 * middle. The crater and the reach are separate so the rules can
 * shrink a weapon's crater without shrinking where it hurts. `direct` is the
 * critter the shot burst against, if any: it takes the Direct hit share of
 * the damage. Blasts never throw a critter faster than THROW_SPEED_MAX (as
 * the knockback rule scales it), however many go off at once.
 */
function explode(
  state: State,
  x: number,
  y: number,
  crater: number,
  blast: number,
  damage: number,
  knock: number,
  direct: Critter | null = null,
): void {
  if (crater > 0) carve(state, x, y, crater)
  state.events.push({ type: 'explosion', x, y, radius: Math.max(crater, Math.round(blast / 2)) })
  const reach = blast * 1.5 + CRITTER_R
  const throwing = (knock * state.rules.knockback) / 100
  for (const critter of state.critters) {
    if (!critter.alive) continue
    const dx = critter.x - x
    const dy = critter.y - y
    const distance = Math.sqrt(dx * dx + dy * dy)
    if (distance >= reach) continue
    // Damage is full touching the body; the throw still falls off from the
    // middle, so a shot that just misses throws no harder than it used to.
    const strength = 1 - Math.max(0, distance - BLAST_TOUCH) / (reach - BLAST_TOUCH)
    const force = 1 - distance / reach
    if (throwing > 0) {
      const before = hypot(critter.vx, critter.vy)
      let ux = 0
      let uy = -1
      if (distance > 0.01) {
        ux = dx / distance
        uy = dy / distance
      }
      const push = throwing * (0.3 + 0.7 * force)
      critter.vx += ux * push
      // A little extra lift: a blast beside a standing critter should throw
      // it, not grind it along the floor.
      critter.vy += uy * push - 1.4 * force * (state.rules.knockback / 100)
      critter.grounded = false
      const limit = Math.max(before, (THROW_SPEED_MAX * state.rules.knockback) / 100)
      const speed = hypot(critter.vx, critter.vy)
      if (speed > limit) {
        critter.vx *= limit / speed
        critter.vy *= limit / speed
      }
    }
    const share = critter === direct ? state.rules.directHit / 100 : 1
    if (damage > 0) hurt(state, critter, shielded(state, critter, Math.max(1, Math.round(damage * strength * share))))
  }
}

/** A weapon's own burst, as the rules have sized it. `direct`: the critter it burst against, if any. */
function burst(
  state: State,
  weaponId: number,
  x: number,
  y: number,
  baseBlast: number,
  baseDamage: number,
  knock: number,
  direct: Critter | null = null,
): void {
  const rules = state.rules
  explode(state, x, y, craterOf(rules, weaponId, baseBlast), baseBlast, damageOf(rules, weaponId, baseDamage), knock, direct)
}

// -- weapons -----------------------------------------------------------------

function projectileKind(weapon: number): number {
  if (weapon === WEAPON_GRENADE) return PROJ_GRENADE
  if (weapon === WEAPON_CLUSTER) return PROJ_CLUSTER
  if (weapon === WEAPON_MOLOTOV) return PROJ_MOLOTOV
  if (weapon === WEAPON_POISON) return PROJ_POISON
  if (weapon === WEAPON_ZOMBIE) return PROJ_ZOMBIE
  return PROJ_ROCKET
}

/**
 * Book a shot: ammunition and the shot count. The last shot of a weapon
 * starts the retreat taking turns, and the reload in free-for-all.
 */
function spend(state: State, team: number, weapon: WeaponDef): void {
  const ammo = state.ammo[team]!
  if (ammo[weapon.id]! > 0) ammo[weapon.id] = ammo[weapon.id]! - 1
  state.charge[team] = 0
  state.shotsLeft[team] = state.shotsLeft[team]! - 1
  if (state.shotsLeft[team]! > 0) return
  if (state.phase === PHASE_TURN) {
    state.phase = PHASE_RETREAT
    state.turnTicks = state.rules.retreatSeconds * TPS
  } else if (state.phase === PHASE_FREE) {
    state.cooldown[team] = Math.max(state.cooldown[team]!, state.rules.freeReload)
  }
}

/** Where a shot leaves the critter: ahead along its aim, or the critter itself when that is buried. */
function muzzle(state: State, critter: Critter, aim: { x: number; y: number }, ahead: number): { x: number; y: number } {
  const x = critter.x + aim.x * ahead
  const y = critter.y + aim.y * ahead
  // Muzzle buried in a wall: start from the critter itself, which is known to
  // be clear. A rocket then bursts against the wall, as it should.
  if (ringHits(state.terrain, Math.round(x), Math.round(y), PROJECTILE_RING)) return { x: critter.x, y: critter.y }
  return { x, y }
}

function newProjectile(kind: number, x: number, y: number, vx: number, vy: number, fuse: number, team: number): Projectile {
  return { kind, x, y, vx, vy, fuse, age: 0, team, dx: 0, dy: 0, dug: 0, budget: 0 }
}

function launch(state: State, team: number, critter: Critter, weapon: WeaponDef, power: number): void {
  const rules = state.rules
  const aim = aimVector(critter)
  const top = (LAUNCH_MAX_SPEED * rules.launchPower) / 100
  const speed = LAUNCH_MIN_SPEED + (top - LAUNCH_MIN_SPEED) * power
  const { x, y } = muzzle(state, critter, aim, CRITTER_R + 6)
  const fuse = settableFuse(weapon.id) ? state.fuse[team]![weapon.id]! : startingFuse(rules, weapon)
  state.projectiles.push(newProjectile(projectileKind(weapon.id), x, y, aim.x * speed, aim.y * speed, fuse, critter.team))
  state.events.push({ type: 'fire', weapon: weapon.id, team: critter.team, x, y })
  spend(state, team, weapon)
}

/** The shotgun: a straight line that stops at the first earth or critter. */
function shoot(state: State, team: number, critter: Critter, weapon: WeaponDef): void {
  const aim = aimVector(critter)
  const x0 = critter.x + aim.x * (CRITTER_R + 2)
  const y0 = critter.y + aim.y * (CRITTER_R + 2)
  let x1 = x0
  let y1 = y0
  let struck: Critter | null = null
  let ground = false
  for (let d = 0; d <= SHOTGUN_RANGE; d += 1) {
    x1 = x0 + aim.x * d
    y1 = y0 + aim.y * d
    if (x1 < 0 || x1 >= WORLD_W || y1 >= state.sea || y1 < -400) break
    if (solidAt(state.terrain, Math.round(x1), Math.round(y1))) {
      ground = true
      break
    }
    struck = critterAt(state, x1, y1, CRITTER_R, critter.id)
    if (struck) break
  }
  state.events.push({ type: 'fire', weapon: weapon.id, team: critter.team, x: x0, y: y0 })
  state.events.push({ type: 'shot', x0, y0, x1, y1 })
  // Booked BEFORE the damage: a shot that hurts the shooter ends the turn,
  // and that must not be overwritten by the retreat. The pause between the
  // two shots first, so a free-for-all reload after the last one wins.
  state.cooldown[team] = SHOTGUN_COOLDOWN
  spend(state, team, weapon)
  if (struck) {
    // A direct hit: full damage, thrown along the line of the shot, and no
    // crater — at point blank one would open under the shooter's own feet.
    const knock = (weapon.knock * state.rules.knockback) / 100
    state.events.push({ type: 'explosion', x: x1, y: y1, radius: 8 })
    if (knock > 0) {
      struck.vx += aim.x * knock
      struck.vy += aim.y * knock - (1.2 * state.rules.knockback) / 100
      struck.grounded = false
    }
    hurt(state, struck, shielded(state, struck, damageOf(state.rules, weapon.id, weapon.damage)))
  } else if (ground) {
    burst(state, weapon.id, x1, y1, weapon.blast, weapon.damage, weapon.knock)
  }
}

/** The first living critter within `reach` of a point, other than `except`. */
function critterAt(state: State, x: number, y: number, reach: number, except: number): Critter | null {
  for (const critter of state.critters) {
    if (!critter.alive || critter.id === except) continue
    const dx = critter.x - x
    const dy = critter.y - y
    if (dx * dx + dy * dy <= reach * reach) return critter
  }
  return null
}

// -- the shield ----------------------------------------------------------------
//
// Raised on the controlled mole: blast and shot damage to it is cut to
// `shieldPercent`. It costs a round but no shot, so the turn goes on and the
// team's weapon goes back to one it can fire.

function raiseShield(state: State, team: number, critter: Critter, weapon: WeaponDef): void {
  if (critter.shield > 0) return
  critter.shield = state.phase === PHASE_FREE ? state.rules.shieldSeconds * TPS : state.rules.shieldTurns
  const ammo = state.ammo[team]!
  if (ammo[weapon.id]! > 0) ammo[weapon.id] = ammo[weapon.id]! - 1
  state.events.push({ type: 'shield', critter: critter.id, on: true })
  const next = WEAPONS[fallbackWeapon(state, team)]!
  state.weapon[team] = next.id
  if (state.shotsLeft[team] !== 0) state.shotsLeft[team] = shotsOf(state.rules, next)
}

// -- the digger ----------------------------------------------------------------
//
// Set off from the muzzle along the aim. In the air it drops until it meets
// earth; then it tunnels in a straight line at `diggerSpeed`, leaving a
// tunnel behind it, and goes off when it breaks out into open air (a cave, a
// crater or the sky), reaches a mole, or has tunnelled `diggerRange`. Taking
// turns it tunnels `diggerPerTurn` each turn and lies still in between; in
// free-for-all it never stops.

function setDigger(state: State, team: number, critter: Critter, weapon: WeaponDef): void {
  const aim = aimVector(critter)
  const { x, y } = muzzle(state, critter, aim, CRITTER_R + 4)
  const p = newProjectile(PROJ_DIGGER, x, y, aim.x * DIGGER_TOSS, aim.y * DIGGER_TOSS, 0, critter.team)
  p.dx = aim.x
  p.dy = aim.y
  p.budget = state.phase === PHASE_FREE ? 0 : state.rules.diggerPerTurn
  state.projectiles.push(p)
  state.events.push({ type: 'fire', weapon: weapon.id, team: critter.team, x, y })
  spend(state, team, weapon)
}

/** Is the earth solid one tunnel's width ahead of a digger at (x, y)? */
function earthAhead(state: State, x: number, y: number, dx: number, dy: number, ahead: number): boolean {
  return solidAt(state.terrain, Math.round(x + dx * ahead), Math.round(y + dy * ahead))
}

/** One tick of a digger. False once it is spent. */
function flyDigger(state: State, p: Projectile): boolean {
  p.age += 1
  const rules = state.rules
  if (p.dug === 0) {
    // Falling: the same pixel-at-a-time flight as anything thrown.
    p.vy += gravityOf(rules)
    if (p.vy > MAX_FALL_SPEED) p.vy = MAX_FALL_SPEED
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy))))
    for (let i = 0; i < steps; i += 1) {
      const nx = p.x + p.vx / steps
      const ny = p.y + p.vy / steps
      if (ringHits(state.terrain, Math.round(nx), Math.round(ny), PROJECTILE_RING)) {
        startDigging(state, p)
        return true
      }
      p.x = nx
      p.y = ny
    }
    if (p.y > state.sea) {
      state.events.push({ type: 'splash', x: p.x, y: state.sea })
      return false
    }
    return p.x > -300 && p.x < WORLD_W + 300
  }

  const free = state.phase === PHASE_FREE
  if (!free && p.budget <= 0) return true
  let move = rules.diggerSpeed / TPS
  if (!free && move > p.budget) move = p.budget
  const before = p.dug
  p.x += p.dx * move
  p.y += p.dy * move
  p.dug += move
  if (!free) p.budget = Math.max(0, p.budget - move)
  // A slice of tunnel every few pixels, not every tick: each one is a write
  // to the terrain, and under rollback the first after a snapshot copies it.
  if (Math.floor(p.dug / 4) !== Math.floor(before / 4)) carve(state, p.x, p.y, DIGGER_TUNNEL_R)

  const off = (): false => {
    diggerBurst(state, p.x, p.y, p.team)
    return false
  }
  if (p.y >= state.sea) {
    state.events.push({ type: 'splash', x: p.x, y: state.sea })
    return false
  }
  if (p.x < 0 || p.x >= WORLD_W || p.y >= WORLD_H) return false
  if (p.dug >= rules.diggerRange) return off()
  if (p.dug >= DIGGER_MIN_DUG) {
    if (critterAt(state, p.x, p.y, CRITTER_R + 2, -1)) return off()
    if (breaksOut(state, p)) {
      // It drops through into the open and digs on where it lands, its own
      // time now rather than the turn's stretch (flyDigBomb).
      p.kind = PROJ_DIGBOMB
      p.fuse = rules.diggerAfter
      p.budget = 0
      drop(state, p)
    }
  }
  return true
}

/** The digger goes off: its own blast, and its bomblets scattered from it. */
function diggerBurst(state: State, x: number, y: number, team: number): void {
  const weapon = WEAPONS[WEAPON_DIGGER]!
  burst(state, WEAPON_DIGGER, x, y, weapon.blast, weapon.damage, weapon.knock)
  scatterBomblets(state, x, y, state.rules.diggerBomblets, team, WEAPON_DIGGER)
}

/**
 * A digger that has broken out: it drops through the open, and where it lands
 * digs on for `Rules.diggerAfter` ticks of digging (`fuse`), then bursts as a
 * cluster. A landing that would hurt a mole sets it off at once, and so does
 * a mole. `dug` is 0 while it drops and counts pixels dug since it landed; it
 * may break out and drop again before its time is up.
 */
function flyDigBomb(state: State, p: Projectile): boolean {
  p.age += 1
  const rules = state.rules
  if (p.dug === 0) {
    p.vy += gravityOf(rules)
    if (p.vy > MAX_FALL_SPEED) p.vy = MAX_FALL_SPEED
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy))))
    for (let i = 0; i < steps; i += 1) {
      const nx = p.x + p.vx / steps
      const ny = p.y + p.vy / steps
      if (critterAt(state, nx, ny, CRITTER_R + PROJECTILE_R, -1)) {
        diggerBurst(state, nx, ny, p.team)
        return false
      }
      if (ringHits(state.terrain, Math.round(nx), Math.round(ny), PROJECTILE_RING)) {
        const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy)
        if (p.fuse <= 0 || (rules.fallDamage > 0 && speed > FALL_SAFE_SPEED)) {
          diggerBurst(state, nx, ny, p.team)
          return false
        }
        // Landed softly: it bores on the way it was falling.
        p.dx = speed > 0.01 ? p.vx / speed : 0
        p.dy = speed > 0.01 ? p.vy / speed : 1
        p.vx = 0
        p.vy = 0
        p.dug = 1
        carve(state, p.x, p.y, DIGGER_TUNNEL_R)
        state.events.push({ type: 'dig', x: p.x, y: p.y })
        return true
      }
      p.x = nx
      p.y = ny
    }
    if (p.y > state.sea) {
      state.events.push({ type: 'splash', x: p.x, y: state.sea })
      return false
    }
    return p.x > -300 && p.x < WORLD_W + 300
  }

  p.fuse -= 1
  if (p.fuse <= 0) {
    diggerBurst(state, p.x, p.y, p.team)
    return false
  }
  const move = rules.diggerSpeed / TPS
  const before = p.dug
  p.x += p.dx * move
  p.y += p.dy * move
  p.dug += move
  if (Math.floor(p.dug / 4) !== Math.floor(before / 4)) carve(state, p.x, p.y, DIGGER_TUNNEL_R)
  if (p.y >= state.sea) {
    state.events.push({ type: 'splash', x: p.x, y: state.sea })
    return false
  }
  if (p.x < 0 || p.x >= WORLD_W || p.y >= WORLD_H) return false
  if (critterAt(state, p.x, p.y, CRITTER_R + 2, -1)) {
    diggerBurst(state, p.x, p.y, p.team)
    return false
  }
  if (p.dug >= DIGGER_MIN_DUG && breaksOut(state, p)) drop(state, p)
  return true
}

/** Open air ahead of a tunnelling digger, past the edge of its own tunnel, at two points so one stray pixel is not a breakout. */
function breaksOut(state: State, p: Projectile): boolean {
  const edge = DIGGER_TUNNEL_R + 2
  return !earthAhead(state, p.x, p.y, p.dx, p.dy, edge) && !earthAhead(state, p.x, p.y, p.dx, p.dy, edge + 4)
}

/**
 * A digger breaks out: the last of the crust between it and the open air
 * (less than a tunnel's width ahead) is opened so it is not caught on it, and
 * it drops.
 */
function drop(state: State, p: Projectile): void {
  carve(state, p.x, p.y, DIGGER_TUNNEL_R)
  carve(state, p.x + p.dx * DIGGER_TUNNEL_R, p.y + p.dy * DIGGER_TUNNEL_R, DIGGER_TUNNEL_R)
  p.vx = p.dx * DIGGER_DROP_PUSH
  p.vy = p.dy * DIGGER_DROP_PUSH
  p.dug = 0
  state.events.push({ type: 'drop', x: p.x, y: p.y })
}

// -- fire and poison ---------------------------------------------------------
//
// Both linger: flames on the ground and poison clouds in the air are
// projectiles that stay, so the snapshot, the fingerprint and rollback cover
// them with nothing added. Neither is waited for when the world settles.
// Taking turns, `fuse` counts the turn ends they have left (the turn they
// came in counts); in free-for-all, ticks.

/** Is this something that stays put and is not waited for: a poison cloud, a crate, a truffle, or a flame on the ground? */
const lingering = (p: Projectile): boolean => p.kind === PROJ_CLOUD || p.kind === PROJ_CRATE || p.kind === PROJ_TRUFFLE || (p.kind === PROJ_FLAME && p.dug > 0)

/**
 * A molotov breaks: its flames, thrown up and out from the match's own
 * generator, each in its own slice of the sideways range so they spread
 * evenly rather than in clumps.
 */
function ignite(state: State, x: number, y: number, team: number): void {
  const rules = state.rules
  const life = rules.mode === MODE_FREE ? rules.fireSeconds * TPS : rules.fireTurns
  state.events.push({ type: 'ignite', x, y })
  const count = rules.fireFlames
  for (let i = 0; i < count; i += 1) {
    const slice = ((i + nextRandom(state)) / count - 0.5) * 2
    const rise = FLAME_RISE_MIN + nextRandom(state) * (FLAME_RISE_MAX - FLAME_RISE_MIN)
    // A higher flame flies sideways slower, so it lands as far as its slice says.
    const vx = (slice * FLAME_SPREAD_VX * (FLAME_RISE_MIN + FLAME_RISE_MAX)) / 2 / rise
    const vy = -rise
    state.projectiles.push(newProjectile(PROJ_FLAME, x, y - 2, vx, vy, life, team))
  }
}

/** A poison bomb bursts: a small bang, and a cloud where it was. */
function poisonBurst(state: State, x: number, y: number, team: number): void {
  const rules = state.rules
  const weapon = WEAPONS[WEAPON_POISON]!
  burst(state, WEAPON_POISON, x, y, weapon.blast, POISON_BURST_DAMAGE, weapon.knock)
  const life = rules.mode === MODE_FREE ? rules.poisonSeconds * TPS : rules.poisonTurns
  state.projectiles.push(newProjectile(PROJ_CLOUD, x, y - 6, 0, 0, life, team))
}

/** One tick of a flame. False once it is out. */
function flyFlame(state: State, p: Projectile): boolean {
  p.age += 1
  const free = state.rules.mode === MODE_FREE
  if (free) p.fuse -= 1
  if (p.fuse <= 0) {
    state.events.push({ type: 'fizzle', x: p.x, y: p.y, cloud: false })
    return false
  }
  // The sea rose over it.
  if (p.y > state.sea) {
    state.events.push({ type: 'fizzle', x: p.x, y: state.sea, cloud: false })
    return false
  }
  if (p.dug > 0 && !ringHits(state.terrain, Math.round(p.x), Math.round(p.y) + 2, PROJECTILE_RING)) p.dug = 0
  if (p.dug === 0) {
    // Falling: the earth under it gone, or not yet reached.
    p.vy += gravityOf(state.rules)
    if (p.vy > MAX_FALL_SPEED) p.vy = MAX_FALL_SPEED
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy))))
    for (let i = 0; i < steps; i += 1) {
      const nx = p.x + p.vx / steps
      const ny = p.y + p.vy / steps
      if (ringHits(state.terrain, Math.round(nx), Math.round(ny), PROJECTILE_RING)) {
        p.vx = 0
        p.vy = 0
        p.dug = 1
        break
      }
      p.x = nx
      p.y = ny
    }
    if (p.y > state.sea) {
      state.events.push({ type: 'fizzle', x: p.x, y: state.sea, cloud: false })
      return false
    }
    if (p.x < -300 || p.x > WORLD_W + 300) return false
  }
  // Scorch what it touches, at most once a turn (once a second in free-for-all).
  const mark = free ? p.age : state.turnNumber + 1
  const ready = free ? p.budget === 0 || p.age - p.budget >= FLAME_FREE_BITE : p.budget !== mark
  if (!ready) return true
  let bit = false
  for (const critter of state.critters) {
    if (!critter.alive) continue
    const dx = critter.x - p.x
    const dy = critter.y - p.y
    if (dx * dx + dy * dy > (CRITTER_R + FLAME_REACH) * (CRITTER_R + FLAME_REACH)) continue
    bit = true
    // A hop out of it, as anyone would.
    critter.vx += dx >= 0 ? FLAME_HOP_VX : -FLAME_HOP_VX
    critter.vy = Math.min(critter.vy, FLAME_HOP_VY)
    critter.grounded = false
    hurt(state, critter, shielded(state, critter, damageOf(state.rules, WEAPON_MOLOTOV, WEAPONS[WEAPON_MOLOTOV]!.damage)))
  }
  if (bit) p.budget = mark
  return true
}

/** One tick of a poison cloud. False once it is gone. */
function flyCloud(state: State, p: Projectile): boolean {
  p.age += 1
  const rules = state.rules
  p.x += state.wind * CLOUD_DRIFT
  if (rules.mode === MODE_FREE) {
    p.fuse -= 1
    if (p.age % POISON_FREE_EVERY === 0) poison(state, p)
  }
  if (p.fuse <= 0 || p.x < -rules.poisonRadius || p.x > WORLD_W + rules.poisonRadius) {
    state.events.push({ type: 'fizzle', x: p.x, y: p.y, cloud: true })
    return false
  }
  return true
}

/** A poison cloud takes its toll of every mole in it. */
function poison(state: State, p: Projectile): void {
  const reach = state.rules.poisonRadius + CRITTER_R
  const amount = damageOf(state.rules, WEAPON_POISON, WEAPONS[WEAPON_POISON]!.damage)
  for (const critter of state.critters) {
    if (!critter.alive) continue
    const dx = critter.x - p.x
    const dy = critter.y - p.y
    if (dx * dx + dy * dy <= reach * reach) hurt(state, critter, shielded(state, critter, amount))
  }
}

/**
 * A turn ends, taking turns: every poison cloud takes its toll, and every
 * cloud and flame has a turn fewer. Those with none left go out on their next
 * tick. A turn ended while the projectiles are flown runs this once they all
 * have (see `endTurn`).
 */
function hazardsAtTurnEnd(state: State): void {
  for (const p of state.projectiles) {
    if (p.kind === PROJ_CLOUD) {
      if (p.fuse > 0) poison(state, p)
      p.fuse -= 1
    } else if (p.kind === PROJ_FLAME) {
      p.fuse -= 1
    }
  }
}

// -- supply crates -----------------------------------------------------------------
//
// With `Rules.crates` above 0, each turn begins (each wind change in
// free-for-all) with that chance of a crate parachuting in over a stretch of
// land. It lands and waits; the first mole to touch it, of any team, takes
// it, kin and all (a zombie does not). Water sinks it, and a blast that takes
// the ground from under it lets it drift down again.

/** Perhaps drop a crate, by the rules' chance. */
function maybeDropCrate(state: State): void {
  const rules = state.rules
  if (rules.crates <= 0) return
  if (nextInt(state, 100) >= rules.crates) return
  let crates = 0
  for (const p of state.projectiles) if (p.kind === PROJ_CRATE) crates += 1
  if (crates >= CRATE_MAX) return
  // Over land: a column with earth in it above the sea.
  let x = -1
  for (let tries = 0; tries < 30 && x < 0; tries += 1) {
    const cx = 80 + nextInt(state, WORLD_W - 160)
    for (let y = 0; y < state.sea - CRATE_HALF; y += 4) {
      if (solidAt(state.terrain, cx, y)) {
        if (y > CRATE_HALF * 3) x = cx
        break
      }
    }
  }
  if (x < 0) return
  // What is in it: health, or a weapon the match rations (never one it has
  // without limit, or none of).
  let contents = 0
  if (nextInt(state, 100) >= CRATE_HEALTH_SHARE) {
    const rationed: number[] = []
    for (let id = 0; id < WEAPONS.length; id += 1) if (rules.ammo[id]! > 0) rationed.push(id)
    if (rationed.length > 0) contents = rationed[nextInt(state, rationed.length)]! + 1
  }
  const crate = newProjectile(PROJ_CRATE, x, -CRATE_HALF * 3, 0, CRATE_FALL, 0, -1)
  crate.budget = contents
  state.projectiles.push(crate)
  state.events.push({ type: 'crate', x, y: crate.y })
}

/** One tick of a crate. False once it is gone: taken, or sunk. */
function flyCrate(state: State, p: Projectile): boolean {
  p.age += 1
  const terrain = state.terrain
  const x = Math.round(p.x)
  // On the ground: still there under it?
  if (p.dug > 0 && !solidAt(terrain, x, Math.round(p.y) + CRATE_HALF + 1)) p.dug = 0
  if (p.dug === 0) {
    // Down under the parachute, a pixel at a time, drifting with the wind.
    p.x = Math.max(CRATE_HALF, Math.min(WORLD_W - CRATE_HALF, p.x + state.wind * CRATE_DRIFT))
    const cx = Math.round(p.x)
    for (let i = 0; i < CRATE_FALL; i += 1) {
      if (solidAt(terrain, cx, Math.round(p.y) + CRATE_HALF + 1)) {
        p.dug = 1
        state.events.push({ type: 'land', critter: -1, x: p.x, y: p.y + CRATE_HALF - CRITTER_R })
        break
      }
      p.y += 1
    }
    // Into the ground already (a crater refilled it?): up out of it.
    let lift = 0
    while (lift < CRATE_HALF && solidAt(terrain, cx, Math.round(p.y) + CRATE_HALF)) {
      p.y -= 1
      lift += 1
    }
  }
  if (p.y > state.sea) {
    state.events.push({ type: 'splash', x: p.x, y: state.sea })
    return false
  }
  for (const critter of state.critters) {
    if (!critter.alive || critter.zombie > 0 || critter.hp <= 0) continue
    const dx = critter.x - p.x
    const dy = critter.y - p.y
    if (dx * dx + dy * dy > CRATE_REACH * CRATE_REACH) continue
    collect(state, critter, p)
    return false
  }
  return true
}

/** A mole takes a crate. */
function collect(state: State, critter: Critter, crate: Projectile): void {
  let health = 0
  let weapon = -1
  let rounds = 0
  if (crate.budget === 0) {
    health = state.rules.crateHealth
    critter.hp += health
  } else {
    weapon = crate.budget - 1
    const ammo = state.ammo[critter.team]!
    if (ammo[weapon]! >= 0) {
      rounds = CRATE_ROUNDS
      ammo[weapon] = ammo[weapon]! + rounds
    }
  }
  state.events.push({ type: 'collect', critter: critter.id, x: crate.x, y: crate.y, health, weapon, rounds })
}

// -- goals ----------------------------------------------------------------------
//
// `Rules.goal`. Whatever it is, the last team standing wins; a goal adds
// another way. Hold the Hill: a patch marked on the ground near the middle at
// the start, which stays put whatever happens to the ground; a team alone on
// it as a turn ends (free-for-all: every HILL_FREE_EVERY ticks) scores, and
// `hillPoints` wins. Truffle hunt: truffles buried where no mole can reach
// without digging; a mole that comes near one claims it, and once none are
// left (claimed, or sunk) the team with the most wins, or it is a draw.
// Guard the Queen: each team's first mole is its Queen, with
// `queenHealth`; with her gone the team is out (`teamStands`).

function setGoal(state: State, mirrored: boolean): void {
  const rules = state.rules
  if (rules.goal === GOAL_QUEEN) {
    const per = rules.crittersPerTeam
    for (let team = 0; team < rules.teams; team += 1) state.critters[team * per]!.hp = rules.queenHealth
  } else if (rules.goal === GOAL_HILL) {
    markHill(state)
  } else if (rules.goal === GOAL_TRUFFLES) {
    buryTruffles(state, mirrored)
  }
}

/** A team's Queen (Guard the Queen). */
export const isQueen = (state: State, critter: Critter): boolean => state.rules.goal === GOAL_QUEEN && critter.slot === 0

/** The top of the ground in column `x`, above the sea, or -1. */
function groundTop(state: State, x: number): number {
  for (let y = 0; y < state.sea; y += 1) if (solidAt(state.terrain, x, y)) return y
  return -1
}

/**
 * Ground in column `x` fit for the hill: the highest a mole can stand on with
 * no gap of air under it taller than HILL_GAP, so not a floating island
 * nobody can reach. -1 if there is none.
 */
function hillGround(state: State, x: number): number {
  const terrain = state.terrain
  const sea = state.sea
  let y = 0
  while (y < sea) {
    while (y < sea && !solidAt(terrain, x, y)) y += 1
    if (y >= sea) return -1
    const top = y
    let gap = 0
    let widest = 0
    for (let k = top; k < sea; k += 1) {
      gap = solidAt(terrain, x, k) ? 0 : gap + 1
      if (gap > widest) widest = gap
    }
    let open = true
    for (let k = 1; k <= CRITTER_R * 2 + 2 && open; k += 1) if (solidAt(terrain, x, top - k)) open = false
    if (open && top > HILL_UP && widest <= HILL_GAP) return top
    while (y < sea && solidAt(terrain, x, y)) y += 1
  }
  return -1
}

/** The hill: on ground nearest the middle (`hillGround`), either side first by chance. */
function markHill(state: State): void {
  const middle = WORLD_W >> 1
  const side = nextInt(state, 2) === 0 ? -1 : 1
  for (let d = 0; d < middle - HILL_HALF; d += 4) {
    for (const x of d === 0 ? [middle] : [middle + side * d, middle - side * d]) {
      const y = hillGround(state, x)
      if (y >= 0) {
        state.hillX = x
        state.hillY = y
        return
      }
    }
  }
}

/** Is the critter on the hill? */
export function onHill(state: State, critter: Critter): boolean {
  if (state.hillX < 0) return false
  return Math.abs(critter.x - state.hillX) <= HILL_HALF && critter.y >= state.hillY - HILL_UP && critter.y <= state.hillY + HILL_DOWN
}

/** Hold the Hill: a point to the team alone on the hill, if one is. */
function scoreHill(state: State): void {
  if (state.rules.goal !== GOAL_HILL || state.hillX < 0) return
  let holder = -1
  for (const c of state.critters) {
    if (!c.alive || c.hp <= 0 || c.zombie > 0 || !onHill(state, c) || !teamStands(state, c.team)) continue
    if (holder < 0) holder = c.team
    else if (holder !== c.team) return
  }
  if (holder < 0) return
  state.score[holder] = state.score[holder]! + 1
  state.events.push({ type: 'hill', team: holder, score: state.score[holder]! })
}

/** Earth all round (x, y), TRUFFLE_BURY out, and clear of the sea. */
function buried(state: State, x: number, y: number): boolean {
  if (y + TRUFFLE_BURY >= state.sea - 4) return false
  const r2 = TRUFFLE_BURY * TRUFFLE_BURY
  for (let dy = -TRUFFLE_BURY; dy <= TRUFFLE_BURY; dy += 2) {
    for (let dx = -TRUFFLE_BURY; dx <= TRUFFLE_BURY; dx += 2) {
      if (dx * dx + dy * dy <= r2 && !solidAt(state.terrain, x + dx, y + dy)) return false
    }
  }
  return true
}

/** A place to bury a truffle, between columns lo and hi, that `fits`. */
function truffleSpot(state: State, lo: number, hi: number, fits: (x: number, y: number) => boolean): { x: number; y: number } | null {
  for (let tries = 0; tries < 80; tries += 1) {
    const x = lo + nextInt(state, hi - lo + 1)
    const top = groundTop(state, x)
    if (top < 0) continue
    const y = top + TRUFFLE_BURY + 4 + nextInt(state, 90)
    if (fits(x, y)) return { x, y }
  }
  return null
}

/** At least `gap` apart, by squares (exact, where `Math.hypot` is not). */
const apart = (dx: number, dy: number, gap: number): boolean => dx * dx + dy * dy >= gap * gap

/**
 * Bury `Rules.truffles`, apart from each other and from the moles. On
 * mirrored land, in mirrored pairs, and an odd one in the middle if there is
 * earth there to hold it.
 */
function buryTruffles(state: State, mirrored: boolean): void {
  const spots: { x: number; y: number }[] = []
  const fits = (x: number, y: number): boolean =>
    buried(state, x, y) &&
    spots.every((s) => apart(s.x - x, s.y - y, TRUFFLE_SPACING)) &&
    state.critters.every((c) => apart(c.x - x, c.y - y, 40))
  const want = state.rules.truffles
  const edge = TRUFFLE_BURY + 20
  if (mirrored) {
    const middle = WORLD_W >> 1
    if (want % 2 === 1) {
      const one = truffleSpot(state, middle, middle, fits)
      if (one) spots.push(one)
    }
    for (let k = 0; k < want >> 1; k += 1) {
      const spot = truffleSpot(state, edge, middle - (TRUFFLE_SPACING >> 1), (x, y) => fits(x, y) && fits(WORLD_W - 1 - x, y))
      if (!spot) continue
      spots.push(spot, { x: WORLD_W - 1 - spot.x, y: spot.y })
    }
  } else {
    for (let k = 0; k < want; k += 1) {
      const spot = truffleSpot(state, edge, WORLD_W - 1 - edge, fits)
      if (spot) spots.push(spot)
    }
  }
  for (const spot of spots) {
    const truffle = newProjectile(PROJ_TRUFFLE, spot.x, spot.y, 0, 0, 0, -1)
    truffle.dug = 1
    state.projectiles.push(truffle)
  }
}

/** One tick of a truffle. False once it is gone: claimed, or sunk. */
function flyTruffle(state: State, p: Projectile): boolean {
  p.age += 1
  const terrain = state.terrain
  const x = Math.round(p.x)
  if (!solidAt(terrain, x, Math.round(p.y) + TRUFFLE_R + 1)) {
    p.dug = 0
    for (let i = 0; i < TRUFFLE_FALL; i += 1) {
      if (solidAt(terrain, x, Math.round(p.y) + TRUFFLE_R + 1)) {
        p.dug = 1
        state.events.push({ type: 'land', critter: -1, x: p.x, y: p.y + TRUFFLE_R - CRITTER_R })
        break
      }
      p.y += 1
    }
  }
  if (p.y > state.sea) {
    state.events.push({ type: 'splash', x: p.x, y: state.sea })
    return false
  }
  for (const critter of state.critters) {
    if (!critter.alive || critter.zombie > 0 || critter.hp <= 0) continue
    const dx = critter.x - p.x
    const dy = critter.y - p.y
    if (dx * dx + dy * dy > TRUFFLE_REACH * TRUFFLE_REACH) continue
    if (!teamStands(state, critter.team)) continue
    const team = critter.team
    state.score[team] = state.score[team]! + 1
    state.events.push({ type: 'truffle', critter: critter.id, team, x: p.x, y: p.y, score: state.score[team]! })
    return false
  }
  return true
}

/**
 * The goal's own way to end the match: a team, WINNER_DRAW, or WINNER_NONE
 * to play on. Asked once nobody has won by being the last team standing.
 */
function goalWinner(state: State): number {
  const rules = state.rules
  if (rules.goal === GOAL_HILL) {
    for (let team = 0; team < rules.teams; team += 1) {
      if (state.score[team]! >= rules.hillPoints && teamStands(state, team)) return team
    }
  } else if (rules.goal === GOAL_TRUFFLES) {
    for (const p of state.projectiles) if (p.kind === PROJ_TRUFFLE) return WINNER_NONE
    let best = WINNER_NONE
    let most = -1
    let tied = false
    for (let team = 0; team < rules.teams; team += 1) {
      if (!teamStands(state, team)) continue
      const score = state.score[team]!
      if (score > most) {
        most = score
        best = team
        tied = false
      } else if (score === most) {
        tied = true
      }
    }
    return tied ? WINNER_DRAW : best
  }
  return WINNER_NONE
}

// -- the roller ------------------------------------------------------------------
//
// Set down at the mole's feet, it rolls the way the mole faces at a steady
// `rollerSpeed`: up small steps, down small drops, back the other way off a
// wall, and through moles without stopping. Off an edge it falls, and rolls
// on where it lands. It goes off when its seat presses fire again, or when
// `rollerFuse` runs out; the water puts it out.

function setRoller(state: State, team: number, critter: Critter, weapon: WeaponDef): void {
  let x = critter.x + critter.facing * (CRITTER_R + PROJECTILE_R + 1)
  let y = critter.y + CRITTER_R - PROJECTILE_R
  // No room ahead (a wall, a slope up): start inside the mole, which is clear.
  if (x < PROJECTILE_R || x > WORLD_W - PROJECTILE_R || ringHits(state.terrain, Math.round(x), Math.round(y), PROJECTILE_RING)) {
    x = critter.x
    y = critter.y
  }
  const p = newProjectile(PROJ_ROLLER, x, y, 0, 0, state.rules.rollerFuse, critter.team)
  p.dx = critter.facing
  state.projectiles.push(p)
  state.events.push({ type: 'fire', weapon: weapon.id, team: critter.team, x, y })
  spend(state, team, weapon)
}

/** Set off the oldest roller played from `seat`. False when it has none. */
function setOffRoller(state: State, seat: number): boolean {
  for (let i = 0; i < state.projectiles.length; i += 1) {
    const p = state.projectiles[i]!
    if (p.kind !== PROJ_ROLLER || seatOf(p.team) !== seat) continue
    state.projectiles.splice(i, 1)
    rollerBurst(state, p)
    return true
  }
  return false
}

function rollerBurst(state: State, p: Projectile): void {
  const weapon = WEAPONS[WEAPON_ROLLER]!
  burst(state, WEAPON_ROLLER, p.x, p.y, weapon.blast, weapon.damage, weapon.knock)
}

/** One tick of a roller. False once it is spent. `dug` is 1 while it rolls, 0 while it falls. */
function flyRoller(state: State, p: Projectile): boolean {
  p.age += 1
  p.fuse -= 1
  if (p.fuse <= 0) {
    rollerBurst(state, p)
    return false
  }
  const terrain = state.terrain
  if (p.dug === 1 && !ringHits(terrain, p.x, p.y + 1, PROJECTILE_RING)) {
    // The ground under it is gone.
    p.dug = 0
    p.vx = 0
    p.vy = 0
  }
  if (p.dug === 0) {
    p.vy += gravityOf(state.rules)
    if (p.vy > MAX_FALL_SPEED) p.vy = MAX_FALL_SPEED
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy))))
    for (let i = 0; i < steps; i += 1) {
      const nx = p.x + p.vx / steps
      const ny = p.y + p.vy / steps
      if (ringHits(terrain, Math.round(nx), Math.round(ny), PROJECTILE_RING)) {
        // Down on the ground: whole pixels from here, and rolling.
        if (p.vy > 2) state.events.push({ type: 'bounce', x: p.x, y: p.y })
        p.x = Math.round(p.x)
        p.y = Math.round(p.y)
        let lifts = 0
        while (lifts < 8 && ringHits(terrain, p.x, p.y, PROJECTILE_RING)) {
          p.y -= 1
          lifts += 1
        }
        p.vx = 0
        p.vy = 0
        p.dug = 1
        break
      }
      p.x = nx
      p.y = ny
    }
  } else {
    // `rollerSpeed` pixels a second as whole pixels, like walking.
    const speed = state.rules.rollerSpeed
    const rolls = Math.floor((p.age * speed) / TPS) - Math.floor(((p.age - 1) * speed) / TPS)
    for (let r = 0; r < rolls && p.dug === 1; r += 1) roll(state, p)
  }
  if (p.y > state.sea) {
    state.events.push({ type: 'splash', x: p.x, y: state.sea })
    return false
  }
  return p.x > -300 && p.x < WORLD_W + 300
}

/** One pixel along the ground: up a step, down a step, off an edge, or back off a wall. */
function roll(state: State, p: Projectile): void {
  const terrain = state.terrain
  const nx = p.x + p.dx
  if (nx < PROJECTILE_R || nx > WORLD_W - PROJECTILE_R) {
    p.dx = -p.dx
    return
  }
  for (let up = 0; up <= ROLLER_CLIMB; up += 1) {
    if (ringHits(terrain, nx, p.y - up, PROJECTILE_RING)) continue
    p.x = nx
    p.y -= up
    let drop = 0
    while (drop < ROLLER_DROP && !ringHits(terrain, p.x, p.y + 1, PROJECTILE_RING)) {
      p.y += 1
      drop += 1
    }
    if (!ringHits(terrain, p.x, p.y + 1, PROJECTILE_RING)) {
      // Rolled off an edge: it falls, carrying its speed.
      p.dug = 0
      p.vx = (p.dx * state.rules.rollerSpeed) / TPS
      p.vy = 0
    }
    return
  }
  // A wall: it turns round.
  p.dx = -p.dx
}

/**
 * A falling digger has met the earth. It digs the way it was aimed if that
 * leads into the ground; aimed up off a surface it turns its heading down
 * instead, and failing that it goes straight down.
 */
function startDigging(state: State, p: Projectile): void {
  p.vx = 0
  p.vy = 0
  const ahead = DIGGER_TUNNEL_R + 2
  if (!earthAhead(state, p.x, p.y, p.dx, p.dy, ahead) && p.dy < 0) p.dy = -p.dy
  if (!earthAhead(state, p.x, p.y, p.dx, p.dy, ahead)) {
    p.dx = 0
    p.dy = 1
  }
  p.dug = 1
  carve(state, p.x, p.y, DIGGER_TUNNEL_R)
  state.events.push({ type: 'dig', x: p.x, y: p.y })
}

// -- the zombie bomb -----------------------------------------------------------
//
// Thrown like a poison bomb, it bursts on whatever it touches without harm,
// and turns the mole nearest the burst (within ZOMBIE_REACH) into a zombie.
// Nobody controls a zombie and it takes no turns. It walks, at the rules'
// walking speed, towards the nearest mole it can reach along the ground
// (down off ledges included), and goes off with the weapon's blast when it
// touches any mole, when it has stood still sideways for ZOMBIE_STUCK_TICKS,
// or after ZOMBIE_LIFE. So it always dies, and may take another mole with it.
// The world does not settle, nor a free-for-all end, while one walks.

function zombieBurst(state: State, x: number, y: number): void {
  let chosen: Critter | null = null
  let nearest = (ZOMBIE_REACH + CRITTER_R) * (ZOMBIE_REACH + CRITTER_R)
  for (const critter of state.critters) {
    if (!critter.alive || critter.zombie > 0) continue
    const dx = critter.x - x
    const dy = critter.y - y
    const d = dx * dx + dy * dy
    if (d <= nearest) {
      nearest = d
      chosen = critter
    }
  }
  if (!chosen) {
    state.events.push({ type: 'dud', x, y })
    return
  }
  chosen.zombie = 1
  chosen.zombieWay = 0
  chosen.zombieX = chosen.x
  chosen.zombieStill = 0
  state.events.push({ type: 'zombie', critter: chosen.id, x: chosen.x, y: chosen.y })
  // Nobody controls a zombie. Free-for-all hands its team the next mole
  // (advanceFree); taking turns, it was the turn's mole and the turn is over.
  if (chosen.id === state.activeCritter) endTurn(state)
}

/** One tick of a zombie, after it has moved through the air if it is in it. */
function shamble(state: State, z: Critter): void {
  z.zombie += 1
  if (z.grounded) {
    if ((z.zombie - 2) % ZOMBIE_LOOK_EVERY === 0) {
      z.zombieWay = zombieWay(state, z)
      if (z.zombieWay !== 0) z.facing = z.zombieWay
    }
    if (z.zombieWay !== 0) {
      const speed = state.rules.walkSpeed
      const steps = Math.floor((z.zombie * speed) / TPS) - Math.floor(((z.zombie - 1) * speed) / TPS)
      for (let s = 0; s < steps && z.grounded; s += 1) walk(state, z, z.zombieWay)
    }
  }
  if (Math.abs(z.x - z.zombieX) >= 1) {
    z.zombieX = z.x
    z.zombieStill = 0
  } else {
    z.zombieStill += 1
  }
  const touching = critterAt(state, z.x, z.y, CRITTER_R * 2 + 1, z.id) !== null
  if (touching || z.zombieStill >= ZOMBIE_STUCK_TICKS || z.zombie >= ZOMBIE_LIFE || (z.grounded && z.hp <= 0)) {
    z.hp = 0
    kill(state, z)
  }
}

/**
 * The way to the nearest mole a zombie can walk to: 1, -1, or 0 when it can
 * reach none. Each way, a ghost of it walks as `walk` would, dropping
 * straight down off any ledge, until it touches a mole, meets a wall it
 * cannot climb, the water or the edge of the world, or has gone as far as
 * the zombie could still walk.
 */
function zombieWay(state: State, z: Critter): number {
  const reach = Math.min(WORLD_W, Math.ceil((state.rules.walkSpeed * (ZOMBIE_LIFE - z.zombie)) / TPS))
  const ahead = z.facing >= 0 ? 1 : -1
  const there = walkDistance(state, z, ahead, reach)
  const back = walkDistance(state, z, -ahead, Math.min(reach, there - 1))
  if (back < there) return -ahead
  return there <= reach ? ahead : 0
}

/** Pixels of walking to the first mole `dir` from a zombie, or Infinity past `reach`. */
function walkDistance(state: State, z: Critter, dir: number, reach: number): number {
  const terrain = state.terrain
  let x = Math.round(z.x)
  let y = Math.round(z.y)
  for (let d = 1; d <= reach; d += 1) {
    const nx = x + dir
    if (nx < CRITTER_R || nx > WORLD_W - CRITTER_R) return Infinity
    let up = 0
    while (up <= MAX_CLIMB && ringHits(terrain, nx, y - up, CRITTER_RING)) up += 1
    if (up > MAX_CLIMB) return Infinity
    x = nx
    y -= up
    while (!ringHits(terrain, x, y + 1, CRITTER_RING)) {
      y += 1
      if (y > state.sea) return Infinity
    }
    if (critterAt(state, x, y, CRITTER_R * 2 + 1, z.id)) return d
  }
  return Infinity
}

// -- projectiles -------------------------------------------------------------

function updateProjectiles(state: State): void {
  flying = true
  hazardsDue = false
  try {
    flyAll(state)
  } finally {
    flying = false
  }
  if (hazardsDue) {
    hazardsDue = false
    hazardsAtTurnEnd(state)
  }
}

/** Fly each projectile once, dropping the spent ones in place. */
function flyAll(state: State): void {
  const list = state.projectiles
  // Bomblets born this tick sit past `count` and wait for the next one.
  const count = list.length
  if (count === 0) return
  let kept = 0
  for (let i = 0; i < count; i += 1) {
    const projectile = list[i]!
    const kind = projectile.kind
    const alive =
      kind === PROJ_DIGGER
        ? flyDigger(state, projectile)
        : kind === PROJ_DIGBOMB
          ? flyDigBomb(state, projectile)
          : kind === PROJ_ROLLER
            ? flyRoller(state, projectile)
            : kind === PROJ_FLAME
              ? flyFlame(state, projectile)
              : kind === PROJ_CLOUD
                ? flyCloud(state, projectile)
                : kind === PROJ_CRATE
                  ? flyCrate(state, projectile)
                  : kind === PROJ_TRUFFLE
                    ? flyTruffle(state, projectile)
                    : flyProjectile(state, projectile)
    if (alive) {
      list[kept] = projectile
      kept += 1
    }
  }
  for (let i = count; i < list.length; i += 1) {
    list[kept] = list[i]!
    kept += 1
  }
  list.length = kept
}

/** One tick of a projectile. False once it is spent. */
function flyProjectile(state: State, p: Projectile): boolean {
  p.age += 1
  p.vy += gravityOf(state.rules)
  if (p.vy > MAX_FALL_SPEED) p.vy = MAX_FALL_SPEED
  if (p.kind === PROJ_ROCKET) p.vx += state.wind * WIND_ACCEL
  // Rockets, bomblets, molotovs, poison and zombie bombs burst on anything they touch; grenades bounce.
  const contact =
    p.kind === PROJ_ROCKET || p.kind === PROJ_BOMBLET || p.kind === PROJ_MOLOTOV || p.kind === PROJ_POISON || p.kind === PROJ_ZOMBIE
  const span = Math.max(Math.abs(p.vx), Math.abs(p.vy))
  const steps = Math.max(1, Math.ceil(span))
  const sx = p.vx / steps
  const sy = p.vy / steps
  for (let i = 0; i < steps; i += 1) {
    const nx = p.x + sx
    const ny = p.y + sy
    // The first few ticks are free, so a shot can leave its own thrower.
    const struck = contact && p.age > 4 ? critterAt(state, nx, ny, CRITTER_R + PROJECTILE_R, -1) : null
    if (struck) {
      detonate(state, p, nx, ny, struck)
      return false
    }
    const rx = Math.round(nx)
    const ry = Math.round(ny)
    if (ringHits(state.terrain, rx, ry, PROJECTILE_RING)) {
      if (contact) {
        detonate(state, p, nx, ny)
        return false
      }
      const bounce = p.kind === PROJ_CLUSTER ? WEAPONS[WEAPON_CLUSTER]!.bounce : WEAPONS[WEAPON_GRENADE]!.bounce
      const normal = surfaceNormal(state.terrain, rx, ry, PROJECTILE_R + 3)
      const into = p.vx * normal.x + p.vy * normal.y
      if (into < 0) {
        const tx = p.vx - into * normal.x
        const ty = p.vy - into * normal.y
        p.vx = tx * GRENADE_SLIDE - into * bounce * normal.x
        p.vy = ty * GRENADE_SLIDE - into * bounce * normal.y
        if (-into > 1.4) state.events.push({ type: 'bounce', x: p.x, y: p.y })
      } else {
        p.vx *= 0.5
        p.vy *= 0.5
      }
      if (p.vx * p.vx + p.vy * p.vy < 0.25) {
        p.vx = 0
        p.vy = 0
      }
      break
    }
    p.x = nx
    p.y = ny
  }
  if (p.y > state.sea) {
    state.events.push({ type: 'splash', x: p.x, y: state.sea })
    return false
  }
  if (p.x < -300 || p.x > WORLD_W + 300) return false
  if (!contact) {
    p.fuse -= 1
    if (p.fuse <= 0) {
      detonate(state, p, p.x, p.y)
      return false
    }
  }
  return true
}

/** A projectile goes off at (x, y); `direct` is the critter it struck, if it struck one. */
function detonate(state: State, p: Projectile, x: number, y: number, direct: Critter | null = null): void {
  if (p.kind === PROJ_BOMBLET) {
    // The settings of the weapon that scattered a bomblet size it.
    burst(state, p.budget === WEAPON_DIGGER ? WEAPON_DIGGER : WEAPON_CLUSTER, x, y, BOMBLET_BLAST, BOMBLET_DAMAGE, BOMBLET_KNOCK, direct)
    return
  }
  if (p.kind === PROJ_MOLOTOV) {
    ignite(state, x, y, p.team)
    return
  }
  if (p.kind === PROJ_POISON) {
    poisonBurst(state, x, y, p.team)
    return
  }
  if (p.kind === PROJ_ZOMBIE) {
    zombieBurst(state, x, y)
    return
  }
  const weapon =
    p.kind === PROJ_GRENADE
      ? WEAPONS[WEAPON_GRENADE]!
      : p.kind === PROJ_CLUSTER
        ? WEAPONS[WEAPON_CLUSTER]!
        : WEAPONS[WEAPON_ROCKET]!
  burst(state, weapon.id, x, y, weapon.blast, weapon.damage, weapon.knock, direct)
  if (p.kind === PROJ_CLUSTER) scatterBomblets(state, x, y, state.rules.bomblets, p.team, WEAPON_CLUSTER)
}

/**
 * Throw `count` bomblets up and out from a burst. The scatter comes from the
 * match's own generator, so both machines throw the same bomblets the same
 * ways. `weaponId` is the weapon whose settings size them.
 */
function scatterBomblets(state: State, x: number, y: number, count: number, team: number, weaponId: number): void {
  for (let i = 0; i < count; i += 1) {
    const b = newProjectile(PROJ_BOMBLET, x, y - 3, (nextRandom(state) - 0.5) * 5.2, -(2.6 + nextRandom(state) * 3), 0, team)
    b.budget = weaponId
    state.projectiles.push(b)
  }
}

// -- the tick ----------------------------------------------------------------

/**
 * Advance exactly one tick. `inputs` is indexed by SEAT (always SEATS of
 * them): team t is played by seat seatOf(t). Taking turns only the active
 * team's seat is obeyed; in free-for-all, every team's.
 *
 * No time argument: a tick IS the unit of time. Reads nothing but its
 * arguments, writes nothing but `state`.
 */
export function step(state: State, inputs: readonly Input[]): void {
  state.tick += 1
  // Nobody is draining them (a test, a replay): do not keep them for ever.
  if (state.events.length > 512) state.events.length = 0
  if (state.phase === PHASE_OVER) return

  const teams = state.rules.teams
  for (let team = 0; team < teams; team += 1) {
    if (state.cooldown[team]! > 0) state.cooldown[team] = state.cooldown[team]! - 1
    if (state.phase === PHASE_FREE && state.cooldown[team] === 0 && state.shotsLeft[team]! <= 0) {
      // A free-for-all reload is done: a full volley of whatever is selected,
      // or of something that still has rounds.
      if (state.ammo[team]![state.weapon[team]!] === 0) state.weapon[team] = fallbackWeapon(state, team)
      state.shotsLeft[team] = shotsOf(state.rules, WEAPONS[state.weapon[team]!]!)
    }
  }
  // A press of fire sets off that seat's oldest roller, whatever the phase,
  // and is used up doing it: it neither fires nor starts winding up a throw.
  let spent = 0
  for (let seat = 0; seat < SEATS; seat += 1) {
    const pressed = ((inputs[seat] ?? 0) | 0) & ~(state.prevInput[seat] ?? 0)
    if (held(pressed, BIT_FIRE) && setOffRoller(state, seat)) spent |= 1 << seat
  }
  const inputOf = (seat: number): Input => {
    const input = (inputs[seat] ?? 0) | 0
    return spent & (1 << seat) ? input & ~(1 << BIT_FIRE) : input
  }
  if (state.phase === PHASE_PLACE) {
    const seat = seatOf(state.activeTeam)
    placeControl(state, state.activeTeam, inputOf(seat), state.prevInput[seat] ?? 0)
  } else if (state.phase === PHASE_TURN || state.phase === PHASE_RETREAT) {
    const team = state.activeTeam
    const seat = seatOf(team)
    control(state, team, inputOf(seat), state.prevInput[seat] ?? 0)
  } else if (state.phase === PHASE_FREE) {
    // Every team at once, in team order: on the rare tick two shots land
    // together, both machines agree whose came first.
    for (let team = 0; team < teams; team += 1) {
      const seat = seatOf(team)
      control(state, team, inputOf(seat), state.prevInput[seat] ?? 0)
    }
  }
  // Every seat's last input is kept, not only the active one's: a key already
  // down when a turn begins is a hold, not a fresh press.
  for (let seat = 0; seat < SEATS; seat += 1) state.prevInput[seat] = (inputs[seat] ?? 0) | 0

  updateCritters(state)
  updateProjectiles(state)
  advancePhase(state)
}

/** What happened since the last drain, for the presentation. Clears the list. */
export function drainEvents(state: State): GameEvent[] {
  const events = state.events
  state.events = []
  return events
}

export function isFinished(state: State): boolean {
  return state.phase === PHASE_OVER
}
