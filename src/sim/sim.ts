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
//   - `+ - * /` and `Math.sqrt` otherwise, which ARE exactly specified;
//   - critters and projectiles are walked in array order, never by key.
//
// THE RULES. Most numbers a match plays by are the host's choice
// (`state.rules`, src/sim/rules.ts): walking speed, gravity, every weapon's
// rounds and power, and so on. Those are integers, scaled here; the constants
// in constants.ts are the shapes they scale.
//
// A change to anything in this folder changes the game: bump RULES_VERSION in
// constants.ts so an old build and a new one refuse to pair.

import { PI, cos, sin } from '@ccllc/arcade/core'
import { FINGERPRINT_SEED, nextInt, nextRandom } from '@ccllc/coop/determinism'
import {
  AIM_FAST_STEP,
  AIM_MAX,
  AIM_MIN,
  AIM_SLOW_STEP,
  AIM_SLOW_TICKS,
  BOMBLET_BLAST,
  BOMBLET_DAMAGE,
  BOMBLET_KNOCK,
  CRITTER_BOUNCE,
  CRITTER_R,
  CRITTER_SLIDE,
  DEATH_BLAST,
  DEATH_DAMAGE,
  DEATH_KNOCK,
  DIGGER_MIN_DUG,
  DIGGER_TOSS,
  DIGGER_TUNNEL_R,
  FALL_DAMAGE_PER_SPEED,
  FALL_SAFE_SPEED,
  FLIP_VX,
  FLIP_VY,
  GRAVITY,
  GRENADE_SLIDE,
  JUMP_VX,
  JUMP_VY,
  LAUNCH_MAX_SPEED,
  LAUNCH_MIN_SPEED,
  MAX_CLIMB,
  MAX_DROP,
  MAX_FALL_SPEED,
  MODE_FREE,
  PHASE_FREE,
  PHASE_OVER,
  PHASE_RETREAT,
  PHASE_SETTLE,
  PHASE_TURN,
  PROJECTILE_R,
  PROJ_BOMBLET,
  PROJ_CLUSTER,
  PROJ_DIGGER,
  PROJ_GRENADE,
  PROJ_ROCKET,
  REST_SPEED,
  SEATS,
  SETTLE_TICKS,
  SHOTGUN_COOLDOWN,
  SHOTGUN_RANGE,
  TPS,
  WATER_Y,
  WEAPONS,
  WEAPON_CLUSTER,
  WEAPON_DIGGER,
  WEAPON_GRENADE,
  WEAPON_ROCKET,
  WEAPON_SHOTGUN,
  WIND_ACCEL,
  WINNER_DRAW,
  WINNER_NONE,
  WORLD_H,
  WORLD_W,
  seatOf,
  type WeaponDef,
} from './constants.js'
import { BIT_DOWN, BIT_FIRE, BIT_FLIP, BIT_JUMP, BIT_LEFT, BIT_RIGHT, BIT_SWITCH, BIT_UP, held, weaponChoice } from './input.js'
import { normalizeRules } from './rules.js'
import {
  carve,
  circleRing,
  generateTerrain,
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
 * A fresh match. `land`, when given, is a painted map (decodeLand) used in
 * place of growing one from the seed; it is copied, never kept.
 */
export function createSim(seed: number, rules?: Partial<Rules>, land?: Uint8Array | null): State {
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
    selected: [],
    weapon: [],
    ammo: [],
    charge: [],
    shotsLeft: [],
    cooldown: [],
    aimHold: [],
    nextSlot: [],
    prevInput: [],
    winner: WINNER_NONE,
    events: [],
  }
  const teams = state.rules.teams
  for (let team = 0; team < teams; team += 1) {
    state.selected.push(-1)
    state.ammo.push(state.rules.ammo.slice())
    state.weapon.push(0)
    state.weapon[team] = fallbackWeapon(state, team)
    state.charge.push(0)
    state.shotsLeft.push(shotsOf(state.rules, WEAPONS[state.weapon[team]!]!))
    state.cooldown.push(0)
    state.aimHold.push(0)
    state.nextSlot.push(0)
  }
  for (let seat = 0; seat < SEATS; seat += 1) state.prevInput.push(0)
  state.terrain = land && land.length === WORLD_W * WORLD_H ? land.slice() : generateTerrain(state)
  // Seeded from what was actually grown, so two machines whose generators
  // disagreed would say so at the first fingerprint rather than much later.
  state.terrainHash = terrainChecksum(state.terrain, FINGERPRINT_SEED)
  placeCritters(state)
  if (state.rules.mode === MODE_FREE) {
    beginFree(state)
  } else {
    state.activeTeam = nextInt(state, teams)
    beginTurn(state)
  }
  return state
}

/**
 * Stand the moles on the land: spread out, teams interleaved from left to
 * right so no side starts with the high ground to itself.
 */
function placeCritters(state: State): void {
  const terrain = state.terrain
  const teams = state.rules.teams
  const per = state.rules.crittersPerTeam
  const total = per * teams

  // Every place a critter could stand: its circle resting on earth, clear of
  // the water, with headroom to aim.
  const spotX: number[] = []
  const spotY: number[] = []
  for (let x = 70; x <= WORLD_W - 70; x += 6) {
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

  // Shuffle with the match's own generator, then take spots greedily, easing
  // the spacing until everybody fits.
  const order: number[] = []
  for (let i = 0; i < spotX.length; i += 1) order.push(i)
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = nextInt(state, i + 1)
    const swap = order[i]!
    order[i] = order[j]!
    order[j] = swap
  }
  const chosen: number[] = []
  let spacing = 160
  while (chosen.length < total && spacing > 22) {
    chosen.length = 0
    for (const index of order) {
      let clear = true
      for (const other of chosen) {
        const dx = spotX[index]! - spotX[other]!
        const dy = spotY[index]! - spotY[other]!
        if (dx * dx + dy * dy < spacing * spacing) {
          clear = false
          break
        }
      }
      if (clear) chosen.push(index)
      if (chosen.length === total) break
    }
    spacing *= 0.8
  }
  // Left to right. (x, y) pairs are unique, so the comparator never ties.
  chosen.sort((a, b) => spotX[a]! - spotX[b]! || spotY[a]! - spotY[b]!)

  const first = nextInt(state, teams)
  const filled: number[] = []
  for (let team = 0; team < teams; team += 1) filled.push(0)
  const critters: Critter[] = new Array<Critter>(total)
  for (let i = 0; i < total; i += 1) {
    const team = (i + first) % teams
    const slot = filled[team]!
    filled[team] = slot + 1
    const spot = chosen[i]
    // A map with nowhere to stand (a painted one can be) still needs its
    // moles: drop them from the sky and let them land, or drown.
    const x = spot === undefined ? Math.round(100 + ((i + 0.5) * (WORLD_W - 200)) / total) : spotX[spot]!
    const y = spot === undefined ? 50 : spotY[spot]!
    const id = team * per + slot
    critters[id] = {
      id,
      team,
      slot,
      x,
      y,
      vx: 0,
      vy: 0,
      hp: state.rules.health,
      alive: true,
      grounded: spot !== undefined,
      facing: x < WORLD_W / 2 ? 1 : -1,
      aim: 30,
      shield: 0,
    }
  }
  state.critters = critters
}

// -- turns -------------------------------------------------------------------

function teamStands(state: State, team: number): boolean {
  for (const critter of state.critters) if (critter.team === team && critter.alive) return true
  return false
}

const newWind = (state: State): number => nextInt(state, state.rules.windMax * 2 + 1) - state.rules.windMax

/** Hand control to `state.activeTeam`'s next living critter. */
function beginTurn(state: State): void {
  const team = state.activeTeam
  const per = state.rules.crittersPerTeam
  let chosen = -1
  for (let k = 0; k < per; k += 1) {
    const slot = (state.nextSlot[team]! + k) % per
    const critter = state.critters[team * per + slot]
    if (critter && critter.alive) {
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
}

/** Take control away. The world then has to lie still before the next turn. */
function endTurn(state: State): void {
  if (state.phase !== PHASE_TURN && state.phase !== PHASE_RETREAT) return
  state.phase = PHASE_SETTLE
  state.settleTicks = 0
  state.charge[state.activeTeam] = 0
  state.aimHold[state.activeTeam] = 0
}

/**
 * Is a projectile something the turn must wait for? Everything in flight is.
 * A digger is while it falls and while it is tunnelling its stretch; once
 * that is done it lies still underground until the next turn, and the world
 * can settle round it.
 */
const restless = (p: Projectile): boolean => p.kind !== PROJ_DIGGER || p.dug === 0 || p.budget > 0

function advancePhase(state: State): void {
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

  let still = true
  for (const p of state.projectiles) {
    if (restless(p)) {
      still = false
      break
    }
  }
  if (still) {
    for (const critter of state.critters) {
      if (critter.alive && !critter.grounded) {
        still = false
        break
      }
    }
  }
  if (!still) {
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
  let team = state.activeTeam
  do {
    team = (team + 1) % teams
  } while (!teamStands(state, team))
  state.activeTeam = team
  beginTurn(state)
}

/** The match is decided: nobody controls anything from here on. */
function finish(state: State, winner: number): void {
  state.phase = PHASE_OVER
  state.winner = winner
  state.activeCritter = -1
  for (let team = 0; team < state.rules.teams; team += 1) state.selected[team] = -1
  state.events.push({ type: 'over', winner })
}

/** A critter out of health goes off with its own small bang, if the rules allow one. */
function kill(state: State, critter: Critter): void {
  critter.alive = false
  critter.grounded = false
  critter.shield = 0
  state.events.push({ type: 'death', critter: critter.id, x: critter.x, y: critter.y })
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
    if (critter && critter.alive && critter.hp > 0) return critter.id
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
  state.turnTicks -= 1
  if (state.turnTicks <= 0) {
    state.turnTicks = state.rules.windChange
    state.wind = newWind(state)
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
    if (!current || !current.alive || current.hp <= 0) select(state, team, nextMole(state, team, state.selected[team]!))
  }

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
    return
  }
  // One team left (or none): over once nothing is still flying or falling,
  // so a last rocket in the air can still make it a draw. A digger already
  // underground is not waited for: it could tunnel on for a long time.
  let still = true
  for (const p of state.projectiles) if (p.kind !== PROJ_DIGGER || p.dug === 0) still = false
  for (const critter of state.critters) if (critter.alive && (!critter.grounded || critter.hp <= 0)) still = false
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
  if (!critter.grounded) {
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
    if (critter.y > WATER_Y || critter.x < -60 || critter.x > WORLD_W + 60) drown(state, critter)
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
  state.events.push({ type: 'splash', x: critter.x, y: WATER_Y })
  state.events.push({ type: 'death', critter: critter.id, x: critter.x, y: WATER_Y })
  if (critter.id === state.activeCritter) endTurn(state)
}

// -- explosions --------------------------------------------------------------

/**
 * A blast: dig a crater of radius `crater`, then hurt and throw every critter
 * in reach. Both fall off linearly with distance, out to one and a half
 * `blast` radii. The crater and the reach are separate so the rules can
 * shrink a weapon's crater without shrinking where it hurts.
 */
function explode(
  state: State,
  x: number,
  y: number,
  crater: number,
  blast: number,
  damage: number,
  knock: number,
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
    const strength = 1 - distance / reach
    if (throwing > 0) {
      let ux = 0
      let uy = -1
      if (distance > 0.01) {
        ux = dx / distance
        uy = dy / distance
      }
      const push = throwing * (0.3 + 0.7 * strength)
      critter.vx += ux * push
      // A little extra lift: a blast beside a standing critter should throw
      // it, not grind it along the floor.
      critter.vy += uy * push - 1.4 * strength * (state.rules.knockback / 100)
      critter.grounded = false
    }
    if (damage > 0) hurt(state, critter, shielded(state, critter, Math.max(1, Math.round(damage * strength))))
  }
}

/** A weapon's own burst, as the rules have sized it. */
function burst(state: State, weaponId: number, x: number, y: number, baseBlast: number, baseDamage: number, knock: number): void {
  const rules = state.rules
  explode(state, x, y, craterOf(rules, weaponId, baseBlast), baseBlast, damageOf(rules, weaponId, baseDamage), knock)
}

// -- weapons -----------------------------------------------------------------

function projectileKind(weapon: number): number {
  if (weapon === WEAPON_GRENADE) return PROJ_GRENADE
  if (weapon === WEAPON_CLUSTER) return PROJ_CLUSTER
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
  const fuse = weapon.id === WEAPON_GRENADE ? rules.grenadeFuse : weapon.id === WEAPON_CLUSTER ? rules.clusterFuse : weapon.fuse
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
    if (x1 < 0 || x1 >= WORLD_W || y1 >= WATER_Y || y1 < -400) break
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
    if (p.y > WATER_Y) {
      state.events.push({ type: 'splash', x: p.x, y: WATER_Y })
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

  const weapon = WEAPONS[WEAPON_DIGGER]!
  const off = (): false => {
    burst(state, WEAPON_DIGGER, p.x, p.y, weapon.blast, weapon.damage, weapon.knock)
    return false
  }
  if (p.y >= WATER_Y) {
    state.events.push({ type: 'splash', x: p.x, y: WATER_Y })
    return false
  }
  if (p.x < 0 || p.x >= WORLD_W || p.y >= WORLD_H) return false
  if (p.dug >= rules.diggerRange) return off()
  if (p.dug >= DIGGER_MIN_DUG) {
    if (critterAt(state, p.x, p.y, CRITTER_R + 2, -1)) return off()
    // Broken out: open air ahead, past the edge of its own tunnel. Two points
    // along the way, so a single stray pixel of air is not a breakout.
    const edge = DIGGER_TUNNEL_R + 2
    if (!earthAhead(state, p.x, p.y, p.dx, p.dy, edge) && !earthAhead(state, p.x, p.y, p.dx, p.dy, edge + 4)) return off()
  }
  return true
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

// -- projectiles -------------------------------------------------------------

function updateProjectiles(state: State): void {
  const list = state.projectiles
  // Bomblets born this tick sit past `count` and wait for the next one.
  const count = list.length
  if (count === 0) return
  let kept = 0
  for (let i = 0; i < count; i += 1) {
    const projectile = list[i]!
    const alive = projectile.kind === PROJ_DIGGER ? flyDigger(state, projectile) : flyProjectile(state, projectile)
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
  // Rockets and bomblets burst on anything they touch; grenades bounce.
  const contact = p.kind === PROJ_ROCKET || p.kind === PROJ_BOMBLET
  const span = Math.max(Math.abs(p.vx), Math.abs(p.vy))
  const steps = Math.max(1, Math.ceil(span))
  const sx = p.vx / steps
  const sy = p.vy / steps
  for (let i = 0; i < steps; i += 1) {
    const nx = p.x + sx
    const ny = p.y + sy
    // The first few ticks are free, so a shot can leave its own thrower.
    if (contact && p.age > 4 && critterAt(state, nx, ny, CRITTER_R + PROJECTILE_R, -1)) {
      detonate(state, p, nx, ny)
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
  if (p.y > WATER_Y) {
    state.events.push({ type: 'splash', x: p.x, y: WATER_Y })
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

function detonate(state: State, p: Projectile, x: number, y: number): void {
  if (p.kind === PROJ_BOMBLET) {
    // Bomblets are the cluster's, and the cluster's settings size them.
    burst(state, WEAPON_CLUSTER, x, y, BOMBLET_BLAST, BOMBLET_DAMAGE, BOMBLET_KNOCK)
    return
  }
  const weapon =
    p.kind === PROJ_GRENADE
      ? WEAPONS[WEAPON_GRENADE]!
      : p.kind === PROJ_CLUSTER
        ? WEAPONS[WEAPON_CLUSTER]!
        : WEAPONS[WEAPON_ROCKET]!
  burst(state, weapon.id, x, y, weapon.blast, weapon.damage, weapon.knock)
  if (p.kind !== PROJ_CLUSTER) return
  // The scatter comes from the match's own generator, so both machines throw
  // the same bomblets the same ways.
  for (let i = 0; i < state.rules.bomblets; i += 1) {
    state.projectiles.push(
      newProjectile(PROJ_BOMBLET, x, y - 3, (nextRandom(state) - 0.5) * 5.2, -(2.6 + nextRandom(state) * 3), 0, p.team),
    )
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
  if (state.phase === PHASE_TURN || state.phase === PHASE_RETREAT) {
    const team = state.activeTeam
    const seat = seatOf(team)
    control(state, team, (inputs[seat] ?? 0) | 0, state.prevInput[seat] ?? 0)
  } else if (state.phase === PHASE_FREE) {
    // Every team at once, in team order: on the rare tick two shots land
    // together, both machines agree whose came first.
    for (let team = 0; team < teams; team += 1) {
      const seat = seatOf(team)
      control(state, team, (inputs[seat] ?? 0) | 0, state.prevInput[seat] ?? 0)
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
