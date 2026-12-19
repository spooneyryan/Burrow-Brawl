// THE QUICK GUESS: where a throw would come down, without playing it out.
//
// A rehearsal in a copy of the match is exact but costs a millisecond or two;
// there are tens of thousands of ways to throw. So the search first sweeps the
// throws with this: the same flight as the simulation's (gravity, the wind on
// a rocket, the bounce of a grenade, the fuse), over the land as it stands,
// touching nothing. It is a filter. Whatever it shortlists is then rehearsed
// for real, and only the rehearsal is believed.

import {
  CRITTER_R,
  GRAVITY,
  GRENADE_SLIDE,
  LAUNCH_MAX_SPEED,
  LAUNCH_MIN_SPEED,
  MAX_FALL_SPEED,
  PROJECTILE_R,
  WATER_Y,
  WEAPONS,
  WEAPON_CLUSTER,
  WEAPON_GRENADE,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WEAPON_ROCKET,
  WEAPON_ZOMBIE,
  ZOMBIE_REACH,
  FUSE_CHOICES,
  TPS,
  WIND_ACCEL,
  WORLD_H,
  WORLD_W,
  teamStands,
  type Critter,
  type State,
} from '../sim/index.js'
import { circleRing, ringHits, surfaceNormal } from '../sim/terrain.js'
import { COVER, COVER_REACH, OWN_KILL, SELF, worthOf } from './judge.js'

const RING = circleRing(PROJECTILE_R)
const MAX_TICKS = 600

/**
 * The land in cells of CELL pixels, each marked if earth is in it or in a
 * cell beside it: so a throw anywhere in an unmarked cell is a cell's width
 * from any earth, more than its radius. Most of every flight is in open air,
 * and there it moves a whole tick at a time. Kept per land array: a crater
 * makes a new one.
 */
const CELL = 8
const COLS = Math.ceil(WORLD_W / CELL)
const ROWS = Math.ceil(WORLD_H / CELL)
const grids = new WeakMap<Uint8Array, Uint8Array>()

function gridOf(terrain: Uint8Array): Uint8Array {
  let grid = grids.get(terrain)
  if (grid) return grid
  const solid = new Uint8Array(COLS * ROWS)
  for (let y = 0; y < WORLD_H; y += 1) {
    const row = ((y / CELL) | 0) * COLS
    const base = y * WORLD_W
    for (let x = 0; x < WORLD_W; x += 1) if (terrain[base + x]) solid[row + ((x / CELL) | 0)] = 1
  }
  grid = new Uint8Array(COLS * ROWS)
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (!solid[r * COLS + c]) continue
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const rr = r + dr
          const cc = c + dc
          if (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS) grid[rr * COLS + cc] = 1
        }
      }
    }
  }
  grids.set(terrain, grid)
  return grid
}

/** No earth near anything in the box. Beyond the world there is none. */
function clearBox(grid: Uint8Array, x0: number, y0: number, x1: number, y1: number): boolean {
  const c0 = Math.max(0, Math.floor(x0 / CELL))
  const c1 = Math.min(COLS - 1, Math.floor(x1 / CELL))
  const r0 = Math.max(0, Math.floor(y0 / CELL))
  const r1 = Math.min(ROWS - 1, Math.floor(y1 / CELL))
  for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) if (grid[r * COLS + c]) return false
  return true
}

export interface Landing {
  x: number
  y: number
  /** It came down in the sea or left the world: harmless. */
  lost: boolean
}

const landing: Landing = { x: 0, y: 0, lost: false }

/** Where a thrown grenade bursts with one fuse length. */
export interface FuseLanding extends Landing {
  /** Seconds to set the fuse to, or 0 for the fuse as it is set already. */
  fuse: number
}

// While `guessFuses` runs one flight, the ticks at which to note where it is.
let marking = false
let markTicks: number[] = []
const fuseOut: FuseLanding[] = []

/**
 * Where a throw from (x, y) bursts. The answer is reused between calls: copy
 * what you keep.
 */
export function guessFlight(
  state: State,
  fromX: number,
  fromY: number,
  weaponId: number,
  facing: number,
  aim: number,
  power: number,
  fuseTicks = -1,
): Landing {
  const rules = state.rules
  const radians = (aim * Math.PI) / 180
  const ax = facing * Math.cos(radians)
  const ay = -Math.sin(radians)
  const top = (LAUNCH_MAX_SPEED * rules.launchPower) / 100
  const speed = LAUNCH_MIN_SPEED + (top - LAUNCH_MIN_SPEED) * power
  let x = fromX + ax * (CRITTER_R + 6)
  let y = fromY + ay * (CRITTER_R + 6)
  if (ringHits(state.terrain, Math.round(x), Math.round(y), RING)) {
    x = fromX
    y = fromY
  }
  let vx = ax * speed
  let vy = ay * speed
  const gravity = (GRAVITY * rules.gravity) / 100
  const contact = weaponId === WEAPON_ROCKET || weaponId === WEAPON_MOLOTOV || weaponId === WEAPON_POISON || weaponId === WEAPON_ZOMBIE
  const windy = weaponId === WEAPON_ROCKET
  const bounce = weaponId === WEAPON_CLUSTER ? WEAPONS[WEAPON_CLUSTER]!.bounce : WEAPONS[WEAPON_GRENADE]!.bounce
  let fuse = fuseTicks >= 0 ? fuseTicks : weaponId === WEAPON_GRENADE ? rules.grenadeFuse : weaponId === WEAPON_CLUSTER ? rules.clusterFuse : 0
  let mi = 0
  const marks = marking ? markTicks.length : 0
  const reach = CRITTER_R + PROJECTILE_R
  const grid = gridOf(state.terrain)
  landing.lost = false
  for (let age = 1; age <= MAX_TICKS; age += 1) {
    vy += gravity
    if (vy > MAX_FALL_SPEED) vy = MAX_FALL_SPEED
    if (windy) vx += state.wind * WIND_ACCEL
    // Clear of the land and of every mole for the whole tick: one move, not a pixel at a time.
    const x0 = Math.min(x, x + vx)
    const x1 = Math.max(x, x + vx)
    const y0 = Math.min(y, y + vy)
    const y1 = Math.max(y, y + vy)
    if (clearBox(grid, x0, y0, x1, y1) && (!contact || age <= 4 || !moleNear(state, x0 - reach, y0 - reach, x1 + reach, y1 + reach))) {
      x += vx
      y += vy
      if (y > WATER_Y || x < -300 || x > WORLD_W + 300) break
      while (mi < marks && markTicks[mi]! <= age) note(mi++, x, y, false)
      if (!contact && --fuse <= 0) {
        landing.x = x
        landing.y = y
        return landing
      }
      continue
    }
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(vx), Math.abs(vy))))
    const sx = vx / steps
    const sy = vy / steps
    for (let i = 0; i < steps; i += 1) {
      const nx = x + sx
      const ny = y + sy
      if (contact && age > 4) {
        for (const c of state.critters) {
          if (!c.alive) continue
          const dx = c.x - nx
          const dy = c.y - ny
          if (dx * dx + dy * dy <= reach * reach) {
            landing.x = nx
            landing.y = ny
            return landing
          }
        }
      }
      const rx = Math.round(nx)
      const ry = Math.round(ny)
      if (!clearBox(grid, rx, ry, rx, ry) && ringHits(state.terrain, rx, ry, RING)) {
        if (contact) {
          landing.x = nx
          landing.y = ny
          return landing
        }
        const normal = surfaceNormal(state.terrain, rx, ry, PROJECTILE_R + 3)
        const into = vx * normal.x + vy * normal.y
        if (into < 0) {
          const tx = vx - into * normal.x
          const ty = vy - into * normal.y
          vx = tx * GRENADE_SLIDE - into * bounce * normal.x
          vy = ty * GRENADE_SLIDE - into * bounce * normal.y
        } else {
          vx *= 0.5
          vy *= 0.5
        }
        if (vx * vx + vy * vy < 0.25) {
          // At rest, on land that (here) never changes: it bursts where it lies.
          while (mi < marks) note(mi++, x, y, false)
          landing.x = x
          landing.y = y
          return landing
        }
        break
      }
      x = nx
      y = ny
    }
    if (y > WATER_Y || x < -300 || x > WORLD_W + 300) break
    while (mi < marks && markTicks[mi]! <= age) note(mi++, x, y, false)
    if (!contact) {
      fuse -= 1
      if (fuse <= 0) {
        landing.x = x
        landing.y = y
        return landing
      }
    }
  }
  while (mi < marks) note(mi++, x, y, true)
  landing.x = x
  landing.y = y
  landing.lost = true
  return landing
}

function note(i: number, x: number, y: number, lost: boolean): void {
  const out = fuseOut[i]!
  out.x = x
  out.y = y
  out.lost = lost
}

/**
 * Where a grenade or cluster thrown this way bursts with every fuse its
 * thrower could set: as set now (`fuse` 0), and 1 to FUSE_CHOICES seconds.
 * One flight, noted at each length. The list is reused between calls.
 */
export function guessFuses(
  state: State,
  team: number,
  fromX: number,
  fromY: number,
  weaponId: number,
  facing: number,
  aim: number,
  power: number,
): readonly FuseLanding[] {
  const current = state.fuse[team]?.[weaponId] ?? 0
  const pairs: [number, number][] = [[current, 0]]
  for (let s = 1; s <= FUSE_CHOICES; s += 1) if (s * TPS !== current) pairs.push([s * TPS, s])
  pairs.sort((a, b) => a[0] - b[0])
  markTicks = pairs.map((p) => p[0])
  while (fuseOut.length < pairs.length) fuseOut.push({ x: 0, y: 0, lost: false, fuse: 0 })
  fuseOut.length = pairs.length
  pairs.forEach((p, i) => (fuseOut[i]!.fuse = p[1]))
  marking = true
  try {
    guessFlight(state, fromX, fromY, weaponId, facing, aim, power, markTicks[markTicks.length - 1]!)
  } finally {
    marking = false
  }
  return fuseOut
}

function moleNear(state: State, x0: number, y0: number, x1: number, y1: number): boolean {
  for (const c of state.critters) if (c.alive && c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1) return true
  return false
}

/** How hard and how wide a weapon's burst is, as the quick guess counts it. */
function burstOf(state: State, weaponId: number): { damage: number; reach: number; extra: number; crater: number } {
  const rules = state.rules
  const weapon = WEAPONS[weaponId]!
  let blast = weapon.blast
  let damage = (weapon.damage * rules.damage[weaponId]!) / 100
  let extra = 0
  if (weaponId === WEAPON_MOLOTOV) {
    // Flames spread a little and burn a few turns.
    blast = 28
    damage = damage * Math.max(1, rules.fireTurns) * 2
  } else if (weaponId === WEAPON_POISON) {
    blast = rules.poisonRadius / 1.5
    damage = (damage * Math.max(1, rules.poisonTurns)) / 2
  } else if (weaponId === WEAPON_CLUSTER) {
    extra = rules.bomblets * 6
  }
  return { damage, reach: blast * 1.5 + CRITTER_R, extra, crater: (weapon.blast * rules.blast[weaponId]!) / 100 }
}

/** What a burst `d` pixels off does to a mole: the blast, and the bomblets round about. */
function hurtAt(burst: { damage: number; reach: number; extra: number }, d: number): number {
  // As the simulation's `explode`: full strength touching the mole, less from there.
  const touch = CRITTER_R + PROJECTILE_R + 1
  let hurt = d < burst.reach ? burst.damage * (1 - Math.max(0, d - touch) / (burst.reach - touch)) : 0
  if (burst.extra > 0) hurt += burst.extra * Math.max(0, 1 - d / (burst.reach + 40))
  return hurt
}

/**
 * Roughly what a burst at (x, y) is worth to `team`: health taken from
 * enemies, less its own, counted twice. Knocks and falls are left to the
 * rehearsal; this only has to rank throws well enough to shortlist them.
 */
export function guessWorth(state: State, team: number, weaponId: number, x: number, y: number): number {
  if (weaponId === WEAPON_ZOMBIE) return zombieWorth(state, team, x, y)
  const rules = state.rules
  const burst = burstOf(state, weaponId)
  const crater = burst.crater
  let worth = 0
  for (const c of state.critters) {
    if (!c.alive || c.hp <= 0 || (c.team !== team && !teamStands(state, c.team))) continue
    // The earth the crater would take off this mole's head (src/cpu/judge.ts, `cover`).
    if (crater > 0 && Math.abs(c.x - x) < crater && y < c.y) {
      const half = Math.sqrt(crater * crater - (c.x - x) * (c.x - x))
      const top = Math.max(0, Math.round(Math.max(y - half, c.y - CRITTER_R - COVER_REACH)))
      const bottom = Math.min(Math.round(c.y - CRITTER_R) - 1, Math.round(y + half))
      const column = Math.round(c.x)
      let earth = 0
      for (let row = top; row <= bottom; row += 1) earth += state.terrain[row * WORLD_W + column]!
      worth += (c.team === team ? -COVER : COVER) * earth
    }
    const d = Math.hypot(c.x - x, c.y - y)
    if (d >= burst.reach + (burst.extra > 0 ? 40 : 0)) continue
    let hurt = hurtAt(burst, d)
    if (c.shield > 0) hurt = (hurt * rules.shieldPercent) / 100
    hurt = Math.min(hurt, c.hp + 20) * worthOf(state, c)
    worth += c.team === team ? -2 * hurt : hurt
  }
  return worth
}

/**
 * Roughly what a burst at (x, y) costs `victim`, in the judge's points: its
 * health lost, at its worth, counted as its own losses are (SELF), and a
 * mole finished off (OWN_KILL). Nobody else is counted. For the threat
 * (src/cpu/threat.ts): what the next player could do back.
 */
export function guessHarm(state: State, victim: number, weaponId: number, x: number, y: number): number {
  if (weaponId === WEAPON_ZOMBIE) {
    const turned = zombieVictim(state, x, y)
    return turned && turned.team === victim ? harmTo(state, turned, turned.hp) : 0
  }
  const burst = burstOf(state, weaponId)
  let harm = 0
  for (const c of state.critters) {
    if (c.team !== victim || !c.alive || c.hp <= 0) continue
    const d = Math.hypot(c.x - x, c.y - y)
    if (d >= burst.reach + (burst.extra > 0 ? 40 : 0)) continue
    harm += harmTo(state, c, hurtAt(burst, d))
  }
  return harm
}

/** The mole a zombie bomb bursting at (x, y) would turn, as the simulation chooses it. */
function zombieVictim(state: State, x: number, y: number): Critter | null {
  let chosen: Critter | null = null
  let nearest = (ZOMBIE_REACH + CRITTER_R) * (ZOMBIE_REACH + CRITTER_R)
  for (const c of state.critters) {
    if (!c.alive || c.zombie > 0) continue
    const d = (c.x - x) * (c.x - x) + (c.y - y) * (c.y - y)
    if (d <= nearest) {
      nearest = d
      chosen = c
    }
  }
  return chosen
}

/**
 * A zombie bomb: the mole it turns is as good as gone, and it may well take
 * another with it, which the rehearsal finds out; here a little is added for
 * that, so a turned enemy ranks above a grenade's worth of damage.
 */
function zombieWorth(state: State, team: number, x: number, y: number): number {
  const turned = zombieVictim(state, x, y)
  if (!turned || turned.hp <= 0 || (turned.team !== team && !teamStands(state, turned.team))) return 0
  const lost = turned.hp * worthOf(state, turned) + 15
  return turned.team === team ? -2 * lost : lost
}

/** `hurt` done to one critter, in the judge's points, from its own side's view. */
export function harmTo(state: State, c: Critter, hurt: number): number {
  if (c.shield > 0) hurt = (hurt * state.rules.shieldPercent) / 100
  const lost = Math.min(hurt, c.hp)
  return SELF * lost * worthOf(state, c) + (hurt >= c.hp ? OWN_KILL : 0)
}
