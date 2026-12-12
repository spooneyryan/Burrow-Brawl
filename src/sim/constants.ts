// THE NUMBERS. Every tuning value the simulation reads, in one place.
//
// Units: pixels and TICKS. A tick is 1/60 s and there is no `dt` anywhere in
// the simulation, so a speed is "pixels per tick" and an acceleration is
// "pixels per tick per tick". That is deliberate: see src/sim/sim.ts.
//
// Changing ANY value here changes what happens in a match, so it must travel
// with a new RULES_VERSION — the pairing token is built from it, and two
// builds that disagree about a number here must refuse to pair rather than
// quietly play different games.

/** Bump whenever the simulation's behaviour changes in any way. */
export const RULES_VERSION = 2

export const TPS = 60

// -- the world ---------------------------------------------------------------

export const WORLD_W = 1600
export const WORLD_H = 900
/** Anything whose centre sinks below this line is in the water. */
export const WATER_Y = 852

// -- critters ----------------------------------------------------------------

export const TEAM_COUNT = 2
/** Collision radius of a critter. Its position is the centre of this circle. */
export const CRITTER_R = 9
export const GRAVITY = 0.16
/** A critter walks one pixel on three ticks out of four: 45 px/s. */
export const WALK_SKIP = 4
/** How tall a ledge a walking critter steps up, and how far it steps down. */
export const MAX_CLIMB = 5
export const MAX_DROP = 6
export const JUMP_VX = 1.7
export const JUMP_VY = -3.3
export const FLIP_VX = -0.8
export const FLIP_VY = -4.7
/** Aim is degrees of elevation, in half-degree steps: 0 is level, 90 straight up. */
export const AIM_MIN = -80
export const AIM_MAX = 90
/** A held aim key creeps (half a degree a tick) for this long, then sweeps. */
export const AIM_SLOW_TICKS = 14
export const AIM_SLOW_STEP = 0.5
export const AIM_FAST_STEP = 1.5
/** Landing harder than this (px/tick, along the surface normal) hurts. */
export const FALL_SAFE_SPEED = 6
export const FALL_DAMAGE_PER_SPEED = 5
/** How much speed a critter keeps off a surface: along its normal, and sliding. */
export const CRITTER_BOUNCE = 0.18
export const CRITTER_SLIDE = 0.55
/** Slower than this (px/tick) with ground underfoot, a tumbling critter stands. */
export const REST_SPEED = 1
/** Nothing falls faster than this, so nothing skips through thin ground. */
export const MAX_FALL_SPEED = 16
/** Share of sliding speed a grenade keeps through a bounce. */
export const GRENADE_SLIDE = 0.8

// -- turns -------------------------------------------------------------------

/** Ticks a critter may still move after its shot is away. */
export const RETREAT_TICKS = 3 * TPS
/** Ticks everything must lie still before the next turn begins. */
export const SETTLE_TICKS = 45
export const WIND_MAX = 10
/** Sideways push on a rocket per point of wind, px/tick². */
export const WIND_ACCEL = 0.0042

// -- weapons -----------------------------------------------------------------

/** Ticks of holding fire that reach full power. */
export const CHARGE_TICKS = 80
export const LAUNCH_MIN_SPEED = 2.4
export const LAUNCH_MAX_SPEED = 14

export const WEAPON_ROCKET = 0
export const WEAPON_GRENADE = 1
export const WEAPON_CLUSTER = 2
export const WEAPON_SHOTGUN = 3

export interface WeaponDef {
  readonly id: number
  readonly name: string
  /** One line for the weapon bar. */
  readonly blurb: string
  /** `launch` is charged and thrown; `hitscan` fires the instant it is pressed. */
  readonly kind: 'launch' | 'hitscan'
  /** Rounds per team per match, or -1 for no limit. */
  readonly ammo: number
  /** Shots one turn allows. */
  readonly shots: number
  /** Crater radius. */
  readonly blast: number
  /** Damage at the centre of the blast. */
  readonly damage: number
  /** Speed given to a critter at the centre of the blast. */
  readonly knock: number
  /** Fuse in ticks for a thrown weapon; 0 explodes on contact. */
  readonly fuse: number
  /** Does the wind push it? */
  readonly windy: boolean
  /** How much speed a bounce keeps along the surface normal. */
  readonly bounce: number
}

export const WEAPONS: readonly WeaponDef[] = [
  {
    id: WEAPON_ROCKET,
    name: 'Rocket',
    blurb: 'Flies with the wind, bursts on contact',
    kind: 'launch',
    ammo: -1,
    shots: 1,
    blast: 44,
    damage: 46,
    knock: 6.2,
    fuse: 0,
    windy: true,
    bounce: 0,
  },
  {
    id: WEAPON_GRENADE,
    name: 'Grenade',
    blurb: 'Bounces, then bursts after three seconds',
    kind: 'launch',
    ammo: -1,
    shots: 1,
    blast: 44,
    damage: 46,
    knock: 6.2,
    fuse: 3 * TPS,
    windy: false,
    bounce: 0.42,
  },
  {
    id: WEAPON_CLUSTER,
    name: 'Cluster',
    blurb: 'A grenade that scatters five bomblets',
    kind: 'launch',
    ammo: 3,
    shots: 1,
    blast: 26,
    damage: 24,
    knock: 4,
    fuse: 2.5 * TPS,
    windy: false,
    bounce: 0.42,
  },
  {
    id: WEAPON_SHOTGUN,
    name: 'Shotgun',
    blurb: 'Two instant shots along the aim',
    kind: 'hitscan',
    ammo: -1,
    shots: 2,
    blast: 13,
    damage: 24,
    knock: 3.4,
    fuse: 0,
    windy: false,
    bounce: 0,
  },
]

/** What a cluster grenade scatters. */
export const BOMBLET_COUNT = 5
export const BOMBLET_BLAST = 22
export const BOMBLET_DAMAGE = 20
export const BOMBLET_KNOCK = 3.6
/** How far a shotgun pellet reaches. */
export const SHOTGUN_RANGE = 900
/** Ticks between the two shotgun shots. */
export const SHOTGUN_COOLDOWN = 30
/** A critter out of health goes off with a small bang of its own. */
export const DEATH_BLAST = 22
export const DEATH_DAMAGE = 16
export const DEATH_KNOCK = 3.2

// -- projectile kinds --------------------------------------------------------

export const PROJ_ROCKET = 0
export const PROJ_GRENADE = 1
export const PROJ_CLUSTER = 2
export const PROJ_BOMBLET = 3
export const PROJECTILE_R = 3

// -- phases ------------------------------------------------------------------

/** The active critter is under control and may fire. */
export const PHASE_TURN = 0
/** The shot is away; the active critter may still move, not fire. */
export const PHASE_RETREAT = 1
/** Nobody is in control: waiting for the world to lie still. */
export const PHASE_SETTLE = 2
/** The match is decided. */
export const PHASE_OVER = 3
/** Free-for-all: no turns, every team in control of one mole at once. */
export const PHASE_FREE = 4
export type Phase = 0 | 1 | 2 | 3 | 4

/** `Rules.mode`: teams take turns, one mole at a time. */
export const MODE_TURNS = 0
/** `Rules.mode`: no turns; each team controls one mole at a time and may switch. */
export const MODE_FREE = 1

/** Free-for-all: ticks after a team's last shot of a weapon before it fires again. */
export const FREE_RELOAD_TICKS = 90
/** Free-for-all: ticks between changes of wind, since no turn changes it. */
export const WIND_CHANGE_TICKS = 20 * 60

/** `State.winner` before the match is decided, and when nobody is left. */
export const WINNER_NONE = -1
export const WINNER_DRAW = -2
