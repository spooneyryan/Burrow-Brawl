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
export const RULES_VERSION = 14

export const TPS = 60

// -- the world ---------------------------------------------------------------

export const WORLD_W = 1600
export const WORLD_H = 900
/** Anything whose centre sinks below this line is in the water. */
export const WATER_Y = 852

// -- critters ----------------------------------------------------------------

/**
 * Input streams. A match always has two, one per player: online the two
 * seats, at one keyboard the two halves (or, taking turns, the same keys in
 * both). Team `t` is played by seat `t % SEATS` (`seatOf`), so with three or
 * four teams each player has more than one.
 */
export const SEATS = 2
/** Teams in a match: `Rules.teams`, between these. Free-for-all is always two. */
export const MIN_TEAMS = 2
export const MAX_TEAMS = 4
/** Moles a team may field: `Rules.crittersPerTeam`, at most this. */
export const MAX_CRITTERS_PER_TEAM = 6
/**
 * Kin (`Rules.kin`) are numbered within their team from this slot, past every
 * playing mole's, so a critter is kin by its slot alone and the playing moles
 * keep their slots and names whatever the number of kin.
 */
export const KIN_SLOT = MAX_CRITTERS_PER_TEAM
/** The seat that plays a team. */
export const seatOf = (team: number): number => team % SEATS
/** Collision radius of a critter. Its position is the centre of this circle. */
export const CRITTER_R = 9
export const GRAVITY = 0.16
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

// Many numbers below are only DEFAULTS now: a match plays by its own `Rules`
// (src/sim/rules.ts), and where one overrides a constant here the constant
// says so.

/** Free-for-all: ticks everything must lie still before the last team standing wins. */
export const SETTLE_TICKS = 45
/** The default strongest wind. The match's own is `Rules.windMax`. */
export const WIND_MAX = 10
/** Sideways push on a rocket per point of wind, px/tick². */
export const WIND_ACCEL = 0.0042

// -- weapons -----------------------------------------------------------------

/** Default ticks of holding fire that reach full power. The match's own is `Rules.chargeTicks`. */
export const CHARGE_TICKS = 80
export const LAUNCH_MIN_SPEED = 2.4
export const LAUNCH_MAX_SPEED = 14

export const WEAPON_ROCKET = 0
export const WEAPON_GRENADE = 1
export const WEAPON_CLUSTER = 2
/**
 * The longest fuse a player can choose, in whole seconds: the number keys
 * choose 1 to this for a weapon with a settable fuse (`settableFuse`).
 */
export const FUSE_CHOICES = 5
/** A weapon whose fuse the player chooses: the grenade and the cluster grenade. */
export const settableFuse = (weapon: number): boolean => weapon === WEAPON_GRENADE || weapon === WEAPON_CLUSTER
export const WEAPON_SHOTGUN = 3
export const WEAPON_DIGGER = 4
export const WEAPON_SHIELD = 5
export const WEAPON_ROLLER = 6
export const WEAPON_MOLOTOV = 7
export const WEAPON_POISON = 8
export const WEAPON_ZOMBIE = 9

export interface WeaponDef {
  readonly id: number
  readonly name: string
  /** One line for the weapon bar. */
  readonly blurb: string
  /**
   * `launch` is charged and thrown; `hitscan` fires the instant it is pressed;
   * `dig` sets a digger off from the muzzle the instant it is pressed;
   * `shield` raises a shield round the mole, and costs no shot;
   * `roll` sets a bomb rolling from the mole's feet, which goes off when fire
   * is pressed again or its fuse runs out.
   */
  readonly kind: 'launch' | 'hitscan' | 'dig' | 'shield' | 'roll'
  /** Rounds per team per match by default, or -1 for no limit. `Rules.ammo` overrides it. */
  readonly ammo: number
  /** Shots one turn allows by default. */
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
  {
    id: WEAPON_DIGGER,
    name: 'Digger',
    blurb: 'Tunnels along the aim, then drops through as a cluster',
    kind: 'dig',
    ammo: 2,
    shots: 1,
    blast: 32,
    damage: 32,
    knock: 5,
    fuse: 0,
    windy: false,
    bounce: 0,
  },
  {
    id: WEAPON_SHIELD,
    name: 'Shield',
    blurb: 'Cuts blast and shot damage to 15% for three turns',
    kind: 'shield',
    ammo: 1,
    shots: 1,
    blast: 0,
    damage: 0,
    knock: 0,
    fuse: 0,
    windy: false,
    bounce: 0,
  },
  {
    id: WEAPON_ROLLER,
    name: 'Roller',
    blurb: 'Rolls along the ground; press fire again to set it off',
    kind: 'roll',
    ammo: 2,
    shots: 1,
    blast: 40,
    damage: 44,
    knock: 5.8,
    fuse: 10 * TPS,
    windy: false,
    bounce: 0,
  },
  {
    // `damage` is one flame's scorch; there is no blast and no crater.
    id: WEAPON_MOLOTOV,
    name: 'Molotov',
    blurb: 'Breaks into flames that burn for three turns',
    kind: 'launch',
    ammo: 2,
    shots: 1,
    blast: 0,
    damage: 6,
    knock: 0,
    fuse: 0,
    windy: false,
    bounce: 0,
  },
  {
    // `damage` is what the cloud takes a turn; the burst itself is POISON_BURST_*.
    id: WEAPON_POISON,
    name: 'Poison',
    blurb: 'A cloud that takes 20 health a turn from every mole in it, for three turns',
    kind: 'launch',
    ammo: 2,
    shots: 1,
    blast: 16,
    damage: 20,
    knock: 2,
    fuse: 0,
    windy: false,
    bounce: 0,
  },
  {
    // The bomb itself does no harm: it turns a mole into a zombie, and the
    // blast and damage here are the zombie's when it goes off.
    id: WEAPON_ZOMBIE,
    name: 'Zombie Bomb',
    blurb: 'Turns the mole it hits into a zombie that walks to the nearest mole and blows up',
    kind: 'launch',
    ammo: 1,
    shots: 1,
    blast: 44,
    damage: 50,
    knock: 6.2,
    fuse: 0,
    windy: false,
    bounce: 0,
  },
]

/** The digger: how wide a tunnel it leaves, and how much earth before a breakout counts. */
export const DIGGER_TUNNEL_R = 7
export const DIGGER_MIN_DUG = 14
/** A dropped digger's speed off the muzzle, when it starts in the air. */
export const DIGGER_TOSS = 1.2
/** A digger that breaks out is pushed this fast along its heading as it starts to drop. */
export const DIGGER_DROP_PUSH = 2

/** A flame scorches a mole this close. */
export const FLAME_REACH = 10
/** A scorched mole hops this fast: up, and away from the flame. */
export const FLAME_HOP_VY = -2.4
export const FLAME_HOP_VX = 1.1
/** Free-for-all: a flame scorches a mole at most once in this many ticks. */
export const FLAME_FREE_BITE = TPS
/**
 * A molotov's flames fly up at between FLAME_RISE_MIN and FLAME_RISE_MAX
 * pixels a tick, and sideways at up to FLAME_SPREAD_VX for one rising at the
 * middle of that (slower for a higher one, faster for a lower), each flame in
 * its own slice of the range so they land evenly. On flat ground that lays
 * them about 230 px wide.
 */
export const FLAME_SPREAD_VX = 3.6
export const FLAME_RISE_MIN = 1.6
export const FLAME_RISE_MAX = 3.6
/** A poison cloud drifts this many pixels a tick for each point of wind. */
export const CLOUD_DRIFT = 0.006
/** Free-for-all: a poison cloud takes its toll this often, in ticks. */
export const POISON_FREE_EVERY = 10 * TPS
/** The poison bomb's own small burst, before the cloud. */
export const POISON_BURST_DAMAGE = 8

/** The roller: how tall a step it rolls up, and how far down it follows the ground. */
export const ROLLER_CLIMB = 4
export const ROLLER_DROP = 5

/**
 * The zombie bomb: on the ground it turns the nearest mole within this of
 * where it burst (a direct hit turns the mole it hit).
 */
export const ZOMBIE_REACH = 36
/**
 * A zombie goes off once it touches another mole, once it has not moved a
 * whole pixel sideways in this many ticks, or once it has been a zombie this
 * long, whichever is first.
 */
export const ZOMBIE_STUCK_TICKS = TPS
export const ZOMBIE_LIFE = 15 * TPS
/** Ticks between a zombie's looks for the nearest mole it can walk to. */
export const ZOMBIE_LOOK_EVERY = 30

/** What a cluster grenade scatters: by default (`Rules.bomblets`), and each one. */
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

/**
 * The fastest blasts can throw a mole, in px a tick, at 100% knockback. One
 * blast at point blank is about 7; several at once (a cluster's bomblets)
 * used to add up past 20 and fling a mole across the world. A mole already
 * moving faster (falling) is not slowed by a blast either.
 */
export const THROW_SPEED_MAX = 7.5

// -- projectile kinds --------------------------------------------------------

export const PROJ_ROCKET = 0
export const PROJ_GRENADE = 1
export const PROJ_CLUSTER = 2
export const PROJ_BOMBLET = 3
/** A digger: falls until it meets earth, then tunnels along `dx, dy`. */
export const PROJ_DIGGER = 4
/** A roller: rolls along the ground at `Rules.rollerSpeed`, heading `dx` (1 or -1). */
export const PROJ_ROLLER = 5
/**
 * A digger that has broken out into open air: it drops, and bursts like a
 * cluster (the digger's own blast and `Rules.diggerBomblets` bomblets) on
 * whatever it touches.
 */
export const PROJ_DIGBOMB = 6
/** A molotov in flight: breaks on whatever it touches into `Rules.fireFlames` flames. */
export const PROJ_MOLOTOV = 7
/**
 * A flame: falls until it meets earth, then burns there. `fuse` is what it
 * has left (turns taking turns, ticks in free-for-all), `dug` is 1 while it
 * rests on the ground, `budget` marks its last scorch.
 */
export const PROJ_FLAME = 8
/** A poison bomb in flight: bursts on whatever it touches and leaves a cloud. */
export const PROJ_POISON = 9
/** A poison cloud: drifts with the wind; `fuse` is what it has left, as a flame's. */
export const PROJ_CLOUD = 10
/** A zombie bomb in flight: bursts on whatever it touches and turns the nearest mole. */
export const PROJ_ZOMBIE = 11
/**
 * A supply crate (`Rules.crates`): drifts down under its parachute, then
 * sits on the ground until a mole touches it. `budget` is what is in it: 0
 * health, or a weapon id + 1 (CRATE_ROUNDS of it). `dug` is 1 while it rests
 * on the ground. Nobody's: `team` is -1. Never waited for.
 */
export const PROJ_CRATE = 12
/** A crate falls this many pixels a tick under its parachute. */
export const CRATE_FALL = 2
/** A crate's half width and half height: it rests with its bottom this far below its middle. */
export const CRATE_HALF = 8
/** A mole whose middle comes this near a crate's takes it. */
export const CRATE_REACH = CRITTER_R + CRATE_HALF + 2
/** No more crates than this lie about at once. */
export const CRATE_MAX = 4
/** A falling crate drifts this many pixels a tick for each point of wind. */
export const CRATE_DRIFT = 0.04
/** Rounds of a weapon in a weapon crate. */
export const CRATE_ROUNDS = 1
/** Percent of crates that hold health rather than a weapon. */
export const CRATE_HEALTH_SHARE = 40
/**
 * A truffle (Truffle hunt): buried at the start, it lies still until the
 * earth under it goes, then drops. A mole that comes within TRUFFLE_REACH
 * claims it for its team. `dug` is 1 while it rests on earth.
 */
export const PROJ_TRUFFLE = 13
export const TRUFFLE_R = 6
export const TRUFFLE_REACH = CRITTER_R + TRUFFLE_R + 2
/** Buried: earth all round it, this far out, so no mole can reach one without digging. */
export const TRUFFLE_BURY = 12
/** Pixels a tick a truffle drops once the earth under it is gone. */
export const TRUFFLE_FALL = 3
/** Truffles are buried at least this far apart. */
export const TRUFFLE_SPACING = 90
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
/**
 * Before the first turn, with `Rules.placing` set: the teams take turns
 * placing their moles, one each in turn, by a cursor or a click.
 */
export const PHASE_PLACE = 5
export type Phase = 0 | 1 | 2 | 3 | 4 | 5

/** `Rules.placing`: the moles are scattered over the land at random. */
export const PLACING_RANDOM = 0
/** `Rules.placing`: the teams take turns placing their moles before the first turn. */
export const PLACING_TURNS = 1
/** `Rules.mirrored`: grown land as it grows. */
export const MIRROR_OFF = 0
/** `Rules.mirrored`: grown land mirrored about the middle, and moles scattered in mirrored pairs. */
export const MIRROR_ON = 1
/** `Rules.forts`: grown land is hills and caves. */
export const FORTS_OFF = 0
/** `Rules.forts`: grown land is a tower for each team, with the sea between them. */
export const FORTS_ON = 1
/** Sudden death never raises the sea above this. */
export const SEA_TOP = 160
/** Free-for-all sudden death: ticks between steps of the sea. */
export const SEA_FREE_EVERY = 10 * TPS

/** `Rules.goal`: how a match is won. The last team standing always wins, whatever the goal. */
export const GOAL_LAST = 0
/** Hold the Hill: a team alone on the hill as a turn ends scores a point; `hillPoints` wins. */
export const GOAL_HILL = 1
/** Truffle hunt: claim buried truffles; when none are left, the team with the most wins. */
export const GOAL_TRUFFLES = 2
/** Guard the Queen: each team's first mole is its Queen; lose her and the team is out. */
export const GOAL_QUEEN = 3
/** The hill: half its width, and how far it reaches above and below the ground it was marked on. */
export const HILL_HALF = 55
export const HILL_UP = 70
export const HILL_DOWN = 45
/** The hill stands on ground with no gap of air under it taller than this: not on a floating island. */
export const HILL_GAP = 160
/** Free-for-all: a team alone on the hill scores every this many ticks. */
export const HILL_FREE_EVERY = 5 * TPS
/** Ticks a team has to place a mole; then it goes where it would have been scattered. */
export const PLACE_TICKS = 20 * TPS
/**
 * A clicked place travels in the input on a grid this many pixels square:
 * close enough, since a placed mole drops to the ground under the point.
 */
export const PLACE_GRID = 8
/** The placing cursor's speed with an arrow held: pixels a tick, slow at first, then fast. */
export const CURSOR_SLOW = 2
export const CURSOR_FAST = 9
export const CURSOR_SLOW_TICKS = 12
/** A mole is not placed nearer than this to another one (centre to centre). */
export const PLACE_SPACING = CRITTER_R * 2 + 6
/** How far up from a click inside the earth the nearest open place is looked for. */
export const PLACE_LIFT = 40

/** `Rules.mode`: teams take turns, one mole at a time. */
export const MODE_TURNS = 0
/** `Rules.mode`: no turns; each team controls one mole at a time and may switch. */
export const MODE_FREE = 1

/** Free-for-all default: ticks after a weapon's last shot before it fires again (`Rules.freeReload`). */
export const FREE_RELOAD_TICKS = 90
/** Free-for-all default: ticks between changes of wind (`Rules.windChange`). */
export const WIND_CHANGE_TICKS = 20 * 60

/** `State.winner` before the match is decided, and when nobody is left. */
export const WINNER_NONE = -1
export const WINNER_DRAW = -2
