// THE SHAPES. What the simulation holds, what it is fed, and what it reports.
//
// Everything in `State` except `events` decides what happens, is identical on
// both machines, and is covered by the snapshot and the fingerprint
// (src/sim/snapshot.ts). `events` is the one exception: it is how the
// simulation tells the presentation what just happened, and it is drained,
// never read back.

import type { RandomState } from '@ccllc/coop/determinism'
import type { Phase } from './constants.js'

/**
 * One player's input for one tick, packed into an integer (src/sim/input.ts).
 * A primitive on purpose: the session compares inputs with `===` to decide
 * whether a prediction held.
 */
export type Input = number

/** What the host chooses for a match. Travels as the session payload. */
export interface Rules {
  crittersPerTeam: number
  /** Health each critter starts with. */
  health: number
  /** Seconds a turn lasts before it is taken away. Unused in free-for-all. */
  turnSeconds: number
  /** MODE_TURNS or MODE_FREE. */
  mode: number
}

export interface Critter {
  /** Index in `State.critters`. Stable for the whole match. */
  id: number
  team: number
  /** Index within the team: 0 is the team's first critter. Names hang off it. */
  slot: number
  /** Centre of the collision circle (radius CRITTER_R). */
  x: number
  y: number
  vx: number
  vy: number
  hp: number
  /** False once it has died or drowned. A dead critter is never simulated. */
  alive: boolean
  /** Standing on terrain. False while jumping, falling or blown through the air. */
  grounded: boolean
  /** 1 faces right, -1 faces left. */
  facing: number
  /** Elevation of the aim in degrees, in half-degree steps: 0 level, 90 straight up. */
  aim: number
}

export interface Projectile {
  /** PROJ_ROCKET, PROJ_GRENADE, PROJ_CLUSTER or PROJ_BOMBLET. */
  kind: number
  x: number
  y: number
  vx: number
  vy: number
  /** Ticks until it bursts. Unused (0) for a kind that bursts on contact. */
  fuse: number
  /** Ticks since launch. */
  age: number
  /** The team that fired it. */
  team: number
}

/**
 * What the simulation reports for the presentation to answer: sound, bursts,
 * floating numbers, banners. Never read by the simulation itself.
 *
 * Under rollback a tick can be stepped twice, so the game keeps these by tick
 * and plays only settled ones (src/net/session.ts).
 */
export type GameEvent =
  | { type: 'fire'; weapon: number; team: number; x: number; y: number }
  | { type: 'explosion'; x: number; y: number; radius: number }
  /** A shotgun pellet's path, from the muzzle to where it stopped. */
  | { type: 'shot'; x0: number; y0: number; x1: number; y1: number }
  | { type: 'bounce'; x: number; y: number }
  | { type: 'splash'; x: number; y: number }
  | { type: 'damage'; critter: number; amount: number; x: number; y: number }
  | { type: 'death'; critter: number; x: number; y: number }
  | { type: 'jump'; critter: number }
  /** A landing hard enough to hear. */
  | { type: 'land'; critter: number; x: number; y: number }
  | { type: 'turn'; team: number; critter: number }
  /** A free-for-all match begins: everybody may act at once. */
  | { type: 'begin' }
  /** A team now controls this critter: Tab in free-for-all, or its last one fell. */
  | { type: 'select'; team: number; critter: number }
  | { type: 'over'; winner: number }

export interface State extends RandomState {
  tick: number
  rngState: number
  rules: Rules

  /**
   * The ground: WORLD_W * WORLD_H bytes, row by row, 1 where there is earth.
   *
   * COPY ON WRITE. A snapshot keeps a reference to this array instead of
   * copying 1.4 MB every tick, and sets `terrainShared`; the next crater
   * copies the array before digging. So never write to it directly — go
   * through `carve` in src/sim/terrain.ts — and never assume the array object
   * is the same one as last tick.
   */
  terrain: Uint8Array
  terrainShared: boolean
  /**
   * A fold of every crater dug so far. Stands in for the terrain in the
   * fingerprint, and is what a renderer compares to know the ground changed —
   * including changing BACK, when a rollback undoes a crater.
   */
  terrainHash: number

  critters: Critter[]
  projectiles: Projectile[]

  phase: Phase
  /** Whose turn it is, and the seat whose input is obeyed. -1 in free-for-all. */
  activeTeam: number
  /** Index into `critters` of the turn's critter, or -1. -1 in free-for-all. */
  activeCritter: number
  /**
   * Per team: the critter that team is controlling right now, or -1. In
   * free-for-all every team has one; taking turns, only the active team does,
   * from the start of its turn until the world settles after it.
   */
  selected: number[]
  /** Counts turns from 0. */
  turnNumber: number
  /** Ticks left in the turn (PHASE_TURN) or in the retreat (PHASE_RETREAT). */
  turnTicks: number
  /** Ticks the world has been still, while settling. */
  settleTicks: number
  /** -WIND_MAX to WIND_MAX; positive blows to the right. */
  wind: number

  /** The weapon each team has selected. */
  weapon: number[]
  /** Rounds left per team, per weapon. -1 is unlimited. */
  ammo: number[][]
  /** Per team: ticks fire has been held this shot. 0 when not charging. */
  charge: number[]
  /** Per team: shots the selected weapon has left this turn, or this volley in free-for-all. */
  shotsLeft: number[]
  /**
   * Per team: ticks until it may fire again. Between the two shotgun shots,
   * and in free-for-all the reload after a weapon's last shot.
   */
  cooldown: number[]
  /** Per team: ticks an aim key has been held. The aim creeps first, then sweeps. */
  aimHold: number[]
  /** Per team: the slot that takes that team's next turn. */
  nextSlot: number[]
  /** Per team: last tick's input, for telling a press from a hold. */
  prevInput: Input[]

  /** WINNER_NONE while playing, then a team index, or WINNER_DRAW. */
  winner: number

  /** Presentation only. Not in the snapshot, not in the fingerprint. */
  events: GameEvent[]
}
