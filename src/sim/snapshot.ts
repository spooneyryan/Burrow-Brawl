// SNAPSHOTS: the whole state, saved and put back, plus the desync alarm.
//
// This is what buys rollback. The session takes a snapshot every tick and,
// when the other player's real input disagrees with the guess it simulated
// against, restores one and replays. Two traps, both of which have bitten
// real games:
//
//   - EVERY field that decides an outcome, `rngState` included. One missing
//     field is a game that is fine until something rewinds, and then is not.
//     tests/sim.test.mjs holds this file to that, field by field.
//   - DEEP, not shallow. A snapshot that keeps a reference to a live array
//     restores whatever that array has since become.
//
// The terrain is the deliberate exception to the second, and the reason this
// stays cheap: 1.4 MB cannot be copied sixty times a second, so the snapshot
// keeps the array BY REFERENCE and marks it shared, and `carve` copies before
// it digs (src/sim/terrain.ts). A crater costs one copy; a quiet tick costs
// nothing.
//
// Not saved: `rules`, which never change during a match (painted land
// included: it is the terrain the match starts from); a critter's `id`,
// `team` and `slot`, which never change either; and `events`, which is
// presentation — the game keeps those by tick and drops the undone ones
// itself (src/net/session.ts).

import { FINGERPRINT_SEED, mixFloat, mixInt } from '@ccllc/coop/determinism'
import type { Phase } from './constants.js'
import type { State } from './types.js'

/** x, y, vx, vy, hp, alive, grounded, facing, aim, shield, zombie, zombieWay, zombieX, zombieStill. */
const CRITTER_FIELDS = 14
/** kind, x, y, vx, vy, fuse, age, team, dx, dy, dug, budget. */
const PROJECTILE_FIELDS = 12

export interface Snap {
  tick: number
  rngState: number
  terrain: Uint8Array
  terrainHash: number
  phase: Phase
  activeTeam: number
  activeCritter: number
  turnNumber: number
  turnTicks: number
  settleTicks: number
  wind: number
  sea: number
  cursorX: number
  cursorY: number
  winner: number
  score: number[]
  hillX: number
  hillY: number
  selected: number[]
  charge: number[]
  shotsLeft: number[]
  cooldown: number[]
  aimHold: number[]
  weapon: number[]
  /** `ammo[team][weapon]`, flattened team by team. */
  ammo: number[]
  /** `fuse[team][weapon]`, flattened the same way. */
  fuse: number[]
  nextSlot: number[]
  prevInput: number[]
  critters: Float64Array
  projectileCount: number
  projectiles: Float64Array
}

function copyInto(target: number[], source: readonly number[]): void {
  target.length = source.length
  for (let i = 0; i < source.length; i += 1) target[i] = source[i]!
}

/**
 * Save the state. `reuse` is a snapshot the session has finished with:
 * refilling it rather than allocating makes steady-state rollback free of
 * garbage.
 */
export function snapshot(state: State, reuse?: Snap): Snap {
  const snap: Snap =
    reuse ??
    ({
      selected: [],
      charge: [],
      shotsLeft: [],
      cooldown: [],
      aimHold: [],
      weapon: [],
      ammo: [],
      fuse: [],
      nextSlot: [],
      score: [],
      prevInput: [],
      critters: new Float64Array(0),
      projectiles: new Float64Array(0),
    } as unknown as Snap)

  snap.tick = state.tick
  snap.rngState = state.rngState
  // By reference, on purpose — see the header. From here until the next
  // crater the live state and this snapshot share one array.
  snap.terrain = state.terrain
  state.terrainShared = true
  snap.terrainHash = state.terrainHash
  snap.phase = state.phase
  snap.activeTeam = state.activeTeam
  snap.activeCritter = state.activeCritter
  snap.turnNumber = state.turnNumber
  snap.turnTicks = state.turnTicks
  snap.settleTicks = state.settleTicks
  snap.wind = state.wind
  snap.sea = state.sea
  snap.cursorX = state.cursorX
  snap.cursorY = state.cursorY
  snap.winner = state.winner
  snap.hillX = state.hillX
  snap.hillY = state.hillY
  copyInto(snap.score, state.score)
  copyInto(snap.selected, state.selected)
  copyInto(snap.charge, state.charge)
  copyInto(snap.shotsLeft, state.shotsLeft)
  copyInto(snap.cooldown, state.cooldown)
  copyInto(snap.aimHold, state.aimHold)
  copyInto(snap.weapon, state.weapon)
  copyInto(snap.nextSlot, state.nextSlot)
  copyInto(snap.prevInput, state.prevInput)
  let a = 0
  for (const team of state.ammo) for (const rounds of team) snap.ammo[a++] = rounds
  snap.ammo.length = a
  let f = 0
  for (const team of state.fuse) for (const ticks of team) snap.fuse[f++] = ticks
  snap.fuse.length = f

  // A buffer handed back from a match with a different team size is the wrong
  // length; a fresh one costs nothing next to a wrong restore.
  const critterSize = state.critters.length * CRITTER_FIELDS
  if (snap.critters.length !== critterSize) snap.critters = new Float64Array(critterSize)
  let c = 0
  for (const critter of state.critters) {
    snap.critters[c++] = critter.x
    snap.critters[c++] = critter.y
    snap.critters[c++] = critter.vx
    snap.critters[c++] = critter.vy
    snap.critters[c++] = critter.hp
    snap.critters[c++] = critter.alive ? 1 : 0
    snap.critters[c++] = critter.grounded ? 1 : 0
    snap.critters[c++] = critter.facing
    snap.critters[c++] = critter.aim
    snap.critters[c++] = critter.shield
    snap.critters[c++] = critter.zombie
    snap.critters[c++] = critter.zombieWay
    snap.critters[c++] = critter.zombieX
    snap.critters[c++] = critter.zombieStill
  }

  const count = state.projectiles.length
  if (snap.projectiles.length < count * PROJECTILE_FIELDS) {
    snap.projectiles = new Float64Array(Math.max(8, count * 2) * PROJECTILE_FIELDS)
  }
  snap.projectileCount = count
  let p = 0
  for (const projectile of state.projectiles) {
    snap.projectiles[p++] = projectile.kind
    snap.projectiles[p++] = projectile.x
    snap.projectiles[p++] = projectile.y
    snap.projectiles[p++] = projectile.vx
    snap.projectiles[p++] = projectile.vy
    snap.projectiles[p++] = projectile.fuse
    snap.projectiles[p++] = projectile.age
    snap.projectiles[p++] = projectile.team
    snap.projectiles[p++] = projectile.dx
    snap.projectiles[p++] = projectile.dy
    snap.projectiles[p++] = projectile.dug
    snap.projectiles[p++] = projectile.budget
  }
  return snap
}

/** Put a snapshot back. The state is then exactly what it was at that tick. */
export function restore(state: State, snap: Snap): void {
  state.tick = snap.tick
  state.rngState = snap.rngState
  // The snapshot still owns this array and may be restored again, so the
  // state must not dig in it: shared stays set until `carve` copies.
  state.terrain = snap.terrain
  state.terrainShared = true
  state.terrainHash = snap.terrainHash
  state.phase = snap.phase
  state.activeTeam = snap.activeTeam
  state.activeCritter = snap.activeCritter
  state.turnNumber = snap.turnNumber
  state.turnTicks = snap.turnTicks
  state.settleTicks = snap.settleTicks
  state.wind = snap.wind
  state.sea = snap.sea
  state.cursorX = snap.cursorX
  state.cursorY = snap.cursorY
  state.winner = snap.winner
  state.hillX = snap.hillX
  state.hillY = snap.hillY
  copyInto(state.score, snap.score)
  copyInto(state.selected, snap.selected)
  copyInto(state.charge, snap.charge)
  copyInto(state.shotsLeft, snap.shotsLeft)
  copyInto(state.cooldown, snap.cooldown)
  copyInto(state.aimHold, snap.aimHold)
  copyInto(state.weapon, snap.weapon)
  copyInto(state.nextSlot, snap.nextSlot)
  copyInto(state.prevInput, snap.prevInput)
  let a = 0
  for (const team of state.ammo) for (let i = 0; i < team.length; i += 1) team[i] = snap.ammo[a++]!
  let f = 0
  for (const team of state.fuse) for (let i = 0; i < team.length; i += 1) team[i] = snap.fuse[f++]!

  let c = 0
  for (const critter of state.critters) {
    critter.x = snap.critters[c++]!
    critter.y = snap.critters[c++]!
    critter.vx = snap.critters[c++]!
    critter.vy = snap.critters[c++]!
    critter.hp = snap.critters[c++]!
    critter.alive = snap.critters[c++] === 1
    critter.grounded = snap.critters[c++] === 1
    critter.facing = snap.critters[c++]!
    critter.aim = snap.critters[c++]!
    critter.shield = snap.critters[c++]!
    critter.zombie = snap.critters[c++]!
    critter.zombieWay = snap.critters[c++]!
    critter.zombieX = snap.critters[c++]!
    critter.zombieStill = snap.critters[c++]!
  }

  // The list is rebuilt to the snapshot's length, which also drops anything
  // the abandoned future had fired.
  const count = snap.projectileCount
  const list = state.projectiles
  list.length = count
  let p = 0
  for (let i = 0; i < count; i += 1) {
    const projectile = (list[i] ??= { kind: 0, x: 0, y: 0, vx: 0, vy: 0, fuse: 0, age: 0, team: 0, dx: 0, dy: 0, dug: 0, budget: 0 })
    projectile.kind = snap.projectiles[p++]!
    projectile.x = snap.projectiles[p++]!
    projectile.y = snap.projectiles[p++]!
    projectile.vx = snap.projectiles[p++]!
    projectile.vy = snap.projectiles[p++]!
    projectile.fuse = snap.projectiles[p++]!
    projectile.age = snap.projectiles[p++]!
    projectile.team = snap.projectiles[p++]!
    projectile.dx = snap.projectiles[p++]!
    projectile.dy = snap.projectiles[p++]!
    projectile.dug = snap.projectiles[p++]!
    projectile.budget = snap.projectiles[p++]!
  }
}

/**
 * The desync alarm: a cheap number that changes when the state changes.
 *
 * Exchanged with the other machine for settled ticks, so a divergence —
 * which is supposed to be impossible — announces itself within the second
 * instead of when somebody notices the two games differ. Floats are rounded
 * before mixing because they are compared across a JSON round trip. The
 * terrain is represented by `terrainHash`, the fold of every crater dug.
 */
export function fingerprint(state: State): number {
  let h = FINGERPRINT_SEED
  h = mixInt(h, state.tick)
  h = mixInt(h, state.rngState)
  h = mixInt(h, state.terrainHash)
  h = mixInt(h, state.phase)
  h = mixInt(h, state.activeTeam)
  h = mixInt(h, state.activeCritter)
  h = mixInt(h, state.turnNumber)
  h = mixInt(h, state.turnTicks)
  h = mixInt(h, state.settleTicks)
  h = mixInt(h, state.wind)
  h = mixInt(h, state.sea)
  h = mixFloat(h, state.cursorX)
  h = mixFloat(h, state.cursorY)
  h = mixInt(h, state.winner)
  h = mixInt(h, state.hillX)
  h = mixInt(h, state.hillY)
  for (const points of state.score) h = mixInt(h, points)
  for (const team of [state.selected, state.charge, state.shotsLeft, state.cooldown, state.aimHold]) {
    for (const value of team) h = mixInt(h, value)
  }
  for (const weapon of state.weapon) h = mixInt(h, weapon)
  for (const team of state.ammo) for (const rounds of team) h = mixInt(h, rounds)
  for (const team of state.fuse) for (const ticks of team) h = mixInt(h, ticks)
  for (const slot of state.nextSlot) h = mixInt(h, slot)
  for (const input of state.prevInput) h = mixInt(h, input)
  for (const critter of state.critters) {
    h = mixFloat(h, critter.x)
    h = mixFloat(h, critter.y)
    h = mixFloat(h, critter.vx)
    h = mixFloat(h, critter.vy)
    h = mixInt(h, critter.hp)
    h = mixInt(h, (critter.alive ? 1 : 0) | (critter.grounded ? 2 : 0))
    h = mixInt(h, critter.facing)
    h = mixFloat(h, critter.aim)
    h = mixInt(h, critter.shield)
    h = mixInt(h, critter.zombie)
    h = mixInt(h, critter.zombieWay)
    h = mixFloat(h, critter.zombieX)
    h = mixInt(h, critter.zombieStill)
  }
  h = mixInt(h, state.projectiles.length)
  for (const projectile of state.projectiles) {
    h = mixInt(h, projectile.kind)
    h = mixFloat(h, projectile.x)
    h = mixFloat(h, projectile.y)
    h = mixFloat(h, projectile.vx)
    h = mixFloat(h, projectile.vy)
    h = mixInt(h, projectile.fuse)
    h = mixInt(h, projectile.age)
    h = mixInt(h, projectile.team)
    h = mixFloat(h, projectile.dx)
    h = mixFloat(h, projectile.dy)
    h = mixFloat(h, projectile.dug)
    h = mixFloat(h, projectile.budget)
  }
  return h >>> 0
}
