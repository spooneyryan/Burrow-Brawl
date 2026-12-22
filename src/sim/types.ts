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

/**
 * What the host chooses for a match: everything the simulation can be told.
 * Travels inside the session payload (src/setup.ts). Every number is an
 * integer, and each one's range, default, unit and label are in RULE_FIELDS
 * (src/sim/rules.ts), which `normalizeRules` clamps by and the settings menu
 * is built from. "Ticks" are 1/60 s.
 */
export interface Rules {
  /** MODE_TURNS or MODE_FREE. */
  mode: number
  /** GOAL_LAST, GOAL_HILL, GOAL_TRUFFLES or GOAL_QUEEN: how the match is won. */
  goal: number
  /** Hold the Hill: points that win. */
  hillPoints: number
  /** Truffle hunt: truffles buried at the start. */
  truffles: number
  /** Guard the Queen: each team's Queen (slot 0) starts with this much health. */
  queenHealth: number
  /** Teams in the match, MIN_TEAMS to MAX_TEAMS. Always 2 in free-for-all. */
  teams: number
  crittersPerTeam: number
  /** PLACING_RANDOM, or PLACING_TURNS: the teams place their playing moles before the first turn. */
  placing: number
  /**
   * MIRROR_OFF, or MIRROR_ON: grown land is mirrored about the middle, and
   * moles scattered at random stand in mirrored pairs, so the teams start
   * with the same layout. Painted land is left as painted.
   */
  mirrored: number
  /** FORTS_OFF, or FORTS_ON: grown land is a tower for each team, with the sea between them. */
  forts: number
  /** Taking turns: after this many turns the sea rises `seaRise` at the end of every turn. 0: never. */
  suddenDeath: number
  /** Free-for-all: after this many seconds the sea rises `seaRise` every SEA_FREE_EVERY ticks. 0: never. */
  suddenDeathSeconds: number
  /** Pixels the sea rises each step of sudden death. */
  seaRise: number
  /** Percent chance of a supply crate as each turn begins (free-for-all: each wind change). */
  crates: number
  /** Health in a health crate. */
  crateHealth: number
  /** Health each playing mole starts with. */
  health: number
  /**
   * Kin per team: moles that never take a turn. With any, a team is out once
   * its kin are all gone, as well as once its playing moles are. 0: none.
   */
  kin: number
  /** Health each kin starts with. */
  kinHealth: number
  /** Seconds a turn lasts before it is taken away. Unused in free-for-all. */
  turnSeconds: number
  /** Seconds a mole may still move after its last shot. */
  retreatSeconds: number
  /** Ticks everything must lie still between turns. */
  turnPause: number
  /** 1: getting hurt ends your turn. 0: it does not. */
  hurtEndsTurn: number
  /** Walking speed, pixels per second. */
  walkSpeed: number
  /** Percent of the normal jump's height (and the backflip's). */
  jumpHeight: number
  /** Percent of the normal jump's length (and the backflip's). */
  jumpLength: number
  /** Percent of normal gravity, for moles and everything thrown. */
  gravity: number
  /** Percent of normal fall damage. 0: falls never hurt. */
  fallDamage: number
  /** The strongest the wind can blow, either way. 0: no wind. */
  windMax: number
  /** Ticks of holding fire that reach full power. */
  chargeTicks: number
  /** Percent of the normal top throwing speed. */
  launchPower: number
  /** Percent of the normal knockback, for every blast and shot. */
  knockback: number
  /** Percent of a blast's damage dealt to a mole a shot bursts against (a direct hit). */
  directHit: number
  /** Percent of the bang a fallen mole goes off with. 0: none at all. */
  deathBlast: number
  /** Shotgun shots per turn. */
  shotgunShots: number
  /** Ticks on a grenade's fuse. */
  grenadeFuse: number
  /** Ticks on a cluster grenade's fuse. */
  clusterFuse: number
  /** Bomblets a cluster grenade scatters. */
  bomblets: number
  /** A shield lasts this many of its team's turns, the one it was raised in included. */
  shieldTurns: number
  /** Free-for-all: seconds a shield lasts. */
  shieldSeconds: number
  /** Percent of blast and shot damage a shielded mole still takes. */
  shieldPercent: number
  /** How fast a digger tunnels, pixels per second. */
  diggerSpeed: number
  /** Taking turns: how far a digger tunnels each turn, in pixels. */
  diggerPerTurn: number
  /** How far a digger tunnels in all before it goes off where it is. */
  diggerRange: number
  /** Bomblets a digger scatters when it goes off. */
  diggerBomblets: number
  /** Ticks a digger digs on after breaking out and landing, before it goes off. */
  diggerAfter: number
  /** Taking turns: turns a molotov's flames burn, the one it is thrown in included. */
  fireTurns: number
  /** Free-for-all: seconds a molotov's flames burn. */
  fireSeconds: number
  /** Flames a molotov breaks into. */
  fireFlames: number
  /** Taking turns: turns a poison cloud lasts, the one it is thrown in included. */
  poisonTurns: number
  /** Free-for-all: seconds a poison cloud lasts. */
  poisonSeconds: number
  /** A poison cloud's radius, pixels. */
  poisonRadius: number
  /** How fast a roller rolls, pixels per second. */
  rollerSpeed: number
  /** Ticks before a roller nobody sets off goes off by itself. */
  rollerFuse: number
  /** Free-for-all: ticks after a weapon's last shot before it fires again. */
  freeReload: number
  /** Free-for-all: ticks between changes of wind. */
  windChange: number
  /** Per weapon id: rounds per team, -1 for no limit, 0 for none. */
  ammo: number[]
  /** Per weapon id: percent of its normal damage. */
  damage: number[]
  /** Per weapon id: percent of its normal crater size. */
  blast: number[]
}

export interface Critter {
  /** Index in `State.critters`. Stable for the whole match. */
  id: number
  team: number
  /**
   * Index within the team: 0 is the team's first critter. Names hang off it.
   * Kin count on from KIN_SLOT; a critter is kin when `slot >= KIN_SLOT`.
   */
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
  /**
   * The shield. 0: none. Taking turns, the team turns it still lasts (it
   * counts down as each of its team's turns begins); in free-for-all, ticks.
   */
  shield: number
  /**
   * The zombie bomb. 0: not a zombie. Otherwise ticks since it turned: it
   * takes no turns and nobody controls it; it walks to the nearest mole it
   * can reach and goes off.
   */
  zombie: number
  /** A zombie: the way it is walking, 1 or -1, or 0 when no mole can be reached. */
  zombieWay: number
  /** A zombie: where it last moved a whole pixel sideways from, and ticks since. */
  zombieX: number
  zombieStill: number
}

export interface Projectile {
  /** One of the PROJ_ kinds in constants.ts. */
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
  /**
   * A digger's heading, a unit vector (y down); a roller's way, dx 1 or -1
   * and dy 0; 0, 0 for every other kind.
   * While a digger is still falling to the ground, the way it will dig.
   */
  dx: number
  dy: number
  /** A digger: pixels tunnelled so far. 0 while it is still falling. */
  dug: number
  /**
   * A digger, taking turns: pixels it may still tunnel this turn. Topped up
   * as each turn begins; at 0 it lies still and the world can settle round it.
   * Unused (0) in free-for-all, where a digger never stops.
   *
   * A bomblet: the weapon whose settings size its burst (the cluster's, or
   * the digger's).
   */
  budget: number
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
  /** A shield went up (`on`) or wore off. */
  | { type: 'shield'; critter: number; on: boolean }
  /** A digger met the earth and began to tunnel. */
  | { type: 'dig'; x: number; y: number }
  /** A digger broke out into open air and is dropping through, to burst as a cluster. */
  | { type: 'drop'; x: number; y: number }
  /** A molotov broke and caught fire. */
  | { type: 'ignite'; x: number; y: number }
  /** A mole was turned into a zombie. */
  | { type: 'zombie'; critter: number; x: number; y: number }
  /** A zombie bomb burst with no mole near enough to turn. */
  | { type: 'dud'; x: number; y: number }
  /** A team is to place this critter (`Rules.placing`). */
  | { type: 'place'; team: number; critter: number }
  /** A critter was placed there. */
  | { type: 'placed'; critter: number; x: number; y: number }
  /** A place was asked for where a mole cannot go. */
  | { type: 'refused'; x: number; y: number }
  /** Sudden death raised the sea to `y`. `first`: the first time this match. */
  | { type: 'sea'; y: number; first: boolean }
  /** A supply crate is on its way down, from (x, y). */
  | { type: 'crate'; x: number; y: number }
  /** A mole took a crate: `health` it gained, or `rounds` of `weapon` for its team. */
  | { type: 'collect'; critter: number; x: number; y: number; health: number; weapon: number; rounds: number }
  /** A flame or a poison cloud went out (burnt out, drowned, or its time was up). */
  | { type: 'fizzle'; x: number; y: number; cloud: boolean }
  /** Hold the Hill: `team` was alone on the hill and scored; it now has `score`. */
  | { type: 'hill'; team: number; score: number }
  /** Truffle hunt: a mole claimed a truffle for its team, which now has `score`. */
  | { type: 'truffle'; critter: number; team: number; x: number; y: number; score: number }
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
  /**
   * The sea's surface: WATER_Y, less every step sudden death has raised it.
   * Below it everything drowns.
   */
  sea: number
  /**
   * Placing (PHASE_PLACE): the cursor the placing team moves with its keys.
   * Unused otherwise. While placing, `turnNumber` counts the moles placed,
   * `activeCritter` is the one being placed, and a mole not yet placed is
   * not `alive` (its x, y are where it goes if its team runs out of time).
   */
  cursorX: number
  cursorY: number

  /** The weapon each team has selected. */
  weapon: number[]
  /** Rounds left per team, per weapon. -1 is unlimited. */
  ammo: number[][]
  /**
   * Per team, per weapon: ticks on the fuse of the next one thrown. Starts at
   * the rules' fuse; the number keys change it for a weapon with a settable
   * fuse (`settableFuse`), and it stays as set for the rest of the match.
   */
  fuse: number[][]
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
  /** Per SEAT (not team): last tick's input, for telling a press from a hold. */
  prevInput: Input[]

  /** WINNER_NONE while playing, then a team index, or WINNER_DRAW. */
  winner: number
  /** Per team: hill points (Hold the Hill) or truffles claimed (Truffle hunt). 0 otherwise. */
  score: number[]
  /**
   * Hold the Hill: where the hill was marked, on the ground at the start. It
   * stays there whatever happens to the ground. -1, -1 for other goals.
   */
  hillX: number
  hillY: number

  /** Presentation only. Not in the snapshot, not in the fingerprint. */
  events: GameEvent[]
}
