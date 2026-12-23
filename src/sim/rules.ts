// THE RULES: every setting a match can be played with, described once.
//
// RULE_FIELDS is the single list. `normalizeRules` clamps by it, both on the
// host and on the joiner, so what the menus show is what both machines play;
// and the settings menu (src/ui) builds its advanced page from it, so a new
// setting added here appears there with its label, range and unit and nothing
// else to touch. The per-weapon settings are WEAPON_RULES, one column each.
//
// A setting is always an integer. Times the simulation counts in ticks are
// stored in ticks (unit 'ticks') and shown in seconds; everything else is
// stored as shown.

import {
  MAX_CRITTERS_PER_TEAM,
  MAX_TEAMS,
  MIN_TEAMS,
  MODE_FREE,
  MODE_TURNS,
  PLACING_RANDOM,
  PLACING_TURNS,
  MIRROR_OFF,
  MIRROR_ON,
  FORTS_OFF,
  FORTS_ON,
  GOAL_LAST,
  GOAL_QUEEN,
  BOMBLET_COUNT,
  CHARGE_TICKS,
  FREE_RELOAD_TICKS,
  WEAPONS,
  WEAPON_CLUSTER,
  WEAPON_GRENADE,
  WEAPON_ROLLER,
  WEAPON_SHOTGUN,
  WIND_CHANGE_TICKS,
  WIND_MAX,
} from './constants.js'
import type { Rules } from './types.js'

/** Every per-weapon setting is one of these arrays. */
export type WeaponRuleKey = 'ammo' | 'damage' | 'blast'
/** Every other setting. */
export type RuleKey = Exclude<keyof Rules, WeaponRuleKey>

/**
 * How a setting is shown:
 *   count    a plain number
 *   seconds  stored and shown in seconds
 *   ticks    stored in ticks (1/60 s), shown in seconds
 *   percent  of the normal amount
 *   px       pixels
 *   pxps     pixels per second
 *   turns    turns
 *   toggle   0 off, 1 on
 *   choice   one of `choices`
 */
export type RuleUnit = 'count' | 'seconds' | 'ticks' | 'percent' | 'px' | 'pxps' | 'turns' | 'toggle' | 'choice'

export const RULE_GROUPS = ['Match', 'Turns', 'Moving', 'Weapons', 'Shield, digger and roller', 'Fire and poison', 'Sudden death and supply drops', 'Free-for-all'] as const
export type RuleGroup = (typeof RULE_GROUPS)[number]

export interface RuleField {
  readonly key: RuleKey
  readonly label: string
  readonly group: RuleGroup
  readonly unit: RuleUnit
  readonly min: number
  readonly max: number
  /** A sensible step for a slider or spinner, in stored units. */
  readonly step: number
  readonly default: number
  /** For `choice`: the label of each value from `min` to `max`. */
  readonly choices?: readonly string[]
  /** One line of explanation, for a tooltip or a note under the control. */
  readonly help?: string
}

const field = (f: RuleField): RuleField => f

export const RULE_FIELDS: readonly RuleField[] = [
  // -- Match
  field({ key: 'mode', label: 'Mode', group: 'Match', unit: 'choice', min: MODE_TURNS, max: MODE_FREE, step: 1, default: MODE_TURNS, choices: ['Take turns', 'Free-for-all'] }),
  field({
    key: 'goal',
    label: 'To win',
    group: 'Match',
    unit: 'choice',
    min: GOAL_LAST,
    max: GOAL_QUEEN,
    step: 1,
    default: GOAL_LAST,
    choices: ['Last team standing', 'Hold the Hill', 'Truffle hunt', 'Guard the Queen'],
    help: 'Hold the Hill: a team alone on the glowing patch as a turn ends scores a point. Truffle hunt: dig out buried truffles and walk a mole onto them; when they are all found, the most wins. Guard the Queen: lose your Queen and the team is out. The last team standing always wins.',
  }),
  field({ key: 'teams', label: 'Teams', group: 'Match', unit: 'count', min: MIN_TEAMS, max: MAX_TEAMS, step: 1, default: 2, help: 'Free-for-all is always two teams. Online, the host plays teams 1 and 3, the joiner 2 and 4.' }),
  field({ key: 'crittersPerTeam', label: 'Moles per team', group: 'Match', unit: 'count', min: 1, max: MAX_CRITTERS_PER_TEAM, step: 1, default: 4 }),
  field({ key: 'placing', label: 'Placing moles', group: 'Match', unit: 'choice', min: PLACING_RANDOM, max: PLACING_TURNS, step: 1, default: PLACING_RANDOM, choices: ['Scattered at random', 'Teams take turns'], help: 'Teams take turns: before the first turn each team places its moles, one at a time in turn, with the arrows and fire or a click. Kin are still scattered.' }),
  field({ key: 'forts', label: 'Grown land', group: 'Match', unit: 'choice', min: FORTS_OFF, max: FORTS_ON, step: 1, default: FORTS_OFF, choices: ['Hills and caves', 'Forts'], help: 'Forts: every team starts on a tower of its own with the sea between them, so nobody can walk over. Painted land is left as painted.' }),
  field({ key: 'mirrored', label: 'Mirrored land', group: 'Match', unit: 'choice', min: MIRROR_OFF, max: MIRROR_ON, step: 1, default: MIRROR_OFF, choices: ['No', 'Yes'], help: 'Mirrored: the right half is the left half turned round, and moles scattered at random stand in mirrored pairs, so every team starts with the same layout. With three teams the third stands in pairs of its own. Painted land is left as painted.' }),
  field({ key: 'hillPoints', label: 'Hill points to win', group: 'Match', unit: 'count', min: 1, max: 20, step: 1, default: 5, help: 'Hold the Hill. In free-for-all a team alone on it scores every five seconds.' }),
  field({ key: 'truffles', label: 'Truffles', group: 'Match', unit: 'count', min: 1, max: 15, step: 1, default: 5, help: 'Truffle hunt: how many are buried.' }),
  field({ key: 'queenHealth', label: 'Queen health', group: 'Match', unit: 'count', min: 10, max: 500, step: 10, default: 200, help: 'Guard the Queen.' }),
  field({ key: 'health', label: 'Health', group: 'Match', unit: 'count', min: 10, max: 500, step: 10, default: 100, help: 'Of the moles that take turns.' }),
  field({ key: 'kin', label: 'Kin per team', group: 'Match', unit: 'count', min: 0, max: MAX_CRITTERS_PER_TEAM, step: 1, default: 0, help: 'Moles of the team scattered over the land that never take a turn. Lose them all and the team is out, as it is when its playing moles are gone. 0: no kin.' }),
  field({ key: 'kinHealth', label: 'Kin health', group: 'Match', unit: 'count', min: 10, max: 500, step: 10, default: 100 }),
  field({ key: 'deathBlast', label: 'Bang when a mole falls', group: 'Match', unit: 'percent', min: 0, max: 300, step: 10, default: 100, help: '0 turns it off.' }),
  field({ key: 'fallDamage', label: 'Fall damage', group: 'Match', unit: 'percent', min: 0, max: 300, step: 10, default: 100, help: '0: falls never hurt.' }),
  field({ key: 'windMax', label: 'Strongest wind', group: 'Match', unit: 'count', min: 0, max: 20, step: 1, default: WIND_MAX, help: '0: no wind at all.' }),

  // -- Turns
  field({ key: 'turnSeconds', label: 'Turn length', group: 'Turns', unit: 'seconds', min: 5, max: 120, step: 5, default: 45 }),
  field({ key: 'retreatSeconds', label: 'Time to retreat after firing', group: 'Turns', unit: 'seconds', min: 0, max: 10, step: 1, default: 3 }),
  field({ key: 'turnPause', label: 'Pause between turns', group: 'Turns', unit: 'ticks', min: 0, max: 300, step: 15, default: 45, help: 'How long everything must lie still before the next turn.' }),
  field({ key: 'hurtEndsTurn', label: 'Getting hurt ends your turn', group: 'Turns', unit: 'toggle', min: 0, max: 1, step: 1, default: 1 }),

  // -- Moving
  field({ key: 'walkSpeed', label: 'Walking speed', group: 'Moving', unit: 'pxps', min: 10, max: 180, step: 5, default: 45 }),
  field({ key: 'jumpHeight', label: 'Jump height', group: 'Moving', unit: 'percent', min: 25, max: 300, step: 5, default: 100 }),
  field({ key: 'jumpLength', label: 'Jump length', group: 'Moving', unit: 'percent', min: 0, max: 300, step: 5, default: 100 }),
  field({ key: 'gravity', label: 'Gravity', group: 'Moving', unit: 'percent', min: 40, max: 250, step: 5, default: 100, help: 'For moles and everything thrown.' }),

  // -- Weapons
  field({ key: 'chargeTicks', label: 'Time to full power', group: 'Weapons', unit: 'ticks', min: 20, max: 240, step: 10, default: CHARGE_TICKS }),
  field({ key: 'launchPower', label: 'Throwing power', group: 'Weapons', unit: 'percent', min: 50, max: 200, step: 5, default: 100 }),
  field({ key: 'knockback', label: 'Knockback', group: 'Weapons', unit: 'percent', min: 0, max: 300, step: 10, default: 100 }),
  field({
    key: 'directHit',
    label: 'Direct hit',
    group: 'Weapons',
    unit: 'percent',
    min: 100,
    max: 300,
    step: 5,
    default: 125,
    help: 'The damage a shot does to the mole it bursts against, as a share of its blast. Moles beside it take the blast as usual.',
  }),
  field({ key: 'shotgunShots', label: 'Shotgun shots per turn', group: 'Weapons', unit: 'count', min: 1, max: 6, step: 1, default: WEAPONS[WEAPON_SHOTGUN]!.shots }),
  field({ key: 'grenadeFuse', label: 'Grenade fuse', group: 'Weapons', unit: 'ticks', min: 30, max: 600, step: 30, default: WEAPONS[WEAPON_GRENADE]!.fuse, help: 'What it starts at. In a match the number keys set it to 1 to 5 seconds.' }),
  field({ key: 'clusterFuse', label: 'Cluster fuse', group: 'Weapons', unit: 'ticks', min: 30, max: 600, step: 30, default: WEAPONS[WEAPON_CLUSTER]!.fuse, help: 'What it starts at. In a match the number keys set it to 1 to 5 seconds.' }),
  field({ key: 'bomblets', label: 'Cluster bomblets', group: 'Weapons', unit: 'count', min: 0, max: 12, step: 1, default: BOMBLET_COUNT }),

  // -- Shield, digger and roller
  field({ key: 'shieldTurns', label: 'Shield lasts', group: 'Shield, digger and roller', unit: 'turns', min: 1, max: 10, step: 1, default: 3, help: "Its own team's turns, the one it goes up in included." }),
  field({ key: 'shieldPercent', label: 'Damage through a shield', group: 'Shield, digger and roller', unit: 'percent', min: 0, max: 100, step: 5, default: 15, help: 'Of blasts, shots, fire and poison. Falls and water are not stopped.' }),
  field({ key: 'shieldSeconds', label: 'Shield lasts (free-for-all)', group: 'Shield, digger and roller', unit: 'seconds', min: 5, max: 120, step: 5, default: 30 }),
  field({ key: 'diggerSpeed', label: 'Digger speed', group: 'Shield, digger and roller', unit: 'pxps', min: 3, max: 120, step: 1, default: 10 }),
  field({ key: 'diggerPerTurn', label: 'Digger distance per turn', group: 'Shield, digger and roller', unit: 'px', min: 10, max: 400, step: 5, default: 45 }),
  field({ key: 'diggerRange', label: 'Digger range', group: 'Shield, digger and roller', unit: 'px', min: 30, max: 1600, step: 10, default: 240, help: 'It goes off where it is once it has tunnelled this far.' }),
  field({ key: 'diggerBomblets', label: 'Digger bomblets', group: 'Shield, digger and roller', unit: 'count', min: 0, max: 12, step: 1, default: 4, help: 'Scattered when it goes off.' }),
  field({ key: 'diggerAfter', label: 'Digger digs on after breaking out', group: 'Shield, digger and roller', unit: 'ticks', min: 0, max: 600, step: 15, default: 90, help: 'It drops through the open, then digs on where it lands for this long before it goes off. A fall that would hurt a mole sets it off as it lands.' }),
  field({ key: 'rollerSpeed', label: 'Roller speed', group: 'Shield, digger and roller', unit: 'pxps', min: 10, max: 240, step: 5, default: 60 }),
  field({ key: 'rollerFuse', label: 'Roller goes off by itself after', group: 'Shield, digger and roller', unit: 'ticks', min: 60, max: 1800, step: 60, default: WEAPONS[WEAPON_ROLLER]!.fuse, help: 'Unless fire is pressed again first.' }),
  // -- Fire and poison
  field({ key: 'fireTurns', label: 'Fire burns for', group: 'Fire and poison', unit: 'turns', min: 1, max: 10, step: 1, default: 3, help: 'The turn it is thrown in included. Each flame scorches a mole at most once a turn.' }),
  field({ key: 'fireFlames', label: 'Flames from a molotov', group: 'Fire and poison', unit: 'count', min: 1, max: 24, step: 1, default: 14 }),
  field({ key: 'poisonTurns', label: 'Poison cloud lasts', group: 'Fire and poison', unit: 'turns', min: 1, max: 10, step: 1, default: 3, help: 'The turn it is thrown in included. Every mole in it loses health at the end of each turn.' }),
  field({ key: 'poisonRadius', label: 'Poison cloud size', group: 'Fire and poison', unit: 'px', min: 20, max: 300, step: 5, default: 70, help: 'Its radius. It drifts with the wind.' }),
  field({ key: 'fireSeconds', label: 'Fire burns for (free-for-all)', group: 'Fire and poison', unit: 'seconds', min: 5, max: 120, step: 5, default: 20, help: 'A flame scorches a mole at most once a second.' }),
  field({ key: 'poisonSeconds', label: 'Poison cloud lasts (free-for-all)', group: 'Fire and poison', unit: 'seconds', min: 10, max: 180, step: 5, default: 30, help: 'Every mole in it loses health every ten seconds.' }),
  // -- Sudden death and supply drops
  field({ key: 'suddenDeath', label: 'Sudden death after', group: 'Sudden death and supply drops', unit: 'turns', min: 0, max: 60, step: 1, default: 0, help: 'From then on the sea rises a step at the end of every turn. 0: never.' }),
  field({ key: 'suddenDeathSeconds', label: 'Sudden death after (free-for-all)', group: 'Sudden death and supply drops', unit: 'seconds', min: 0, max: 600, step: 15, default: 0, help: 'From then on the sea rises a step every ten seconds. 0: never.' }),
  field({ key: 'seaRise', label: 'The sea rises by', group: 'Sudden death and supply drops', unit: 'px', min: 5, max: 120, step: 5, default: 30, help: 'Each step of sudden death.' }),
  field({ key: 'crates', label: 'Supply drops', group: 'Sudden death and supply drops', unit: 'percent', min: 0, max: 100, step: 5, default: 0, help: 'The chance of a crate parachuting in as each turn begins (free-for-all: each time the wind changes). A mole that touches one takes it: health, or rounds of a weapon. 0: none.' }),
  field({ key: 'crateHealth', label: 'Health in a crate', group: 'Sudden death and supply drops', unit: 'count', min: 5, max: 100, step: 5, default: 25 }),

  // -- Free-for-all
  field({ key: 'freeReload', label: 'Reload', group: 'Free-for-all', unit: 'ticks', min: 0, max: 600, step: 15, default: FREE_RELOAD_TICKS }),
  field({ key: 'windChange', label: 'Wind changes every', group: 'Free-for-all', unit: 'ticks', min: 300, max: 7200, step: 300, default: WIND_CHANGE_TICKS }),
]

export interface WeaponRuleColumn {
  readonly key: WeaponRuleKey
  readonly label: string
  /** `count` for ammo, where -1 means no limit; `percent` otherwise. */
  readonly unit: 'count' | 'percent'
  readonly min: number
  readonly max: number
  readonly step: number
  /** By weapon id. */
  readonly defaults: readonly number[]
  readonly help?: string
}

/** The per-weapon settings: a table with a row per weapon and these columns. */
export const WEAPON_RULES: readonly WeaponRuleColumn[] = [
  { key: 'ammo', label: 'Rounds', unit: 'count', min: -1, max: 99, step: 1, defaults: WEAPONS.map((w) => w.ammo), help: '-1: no limit. 0: not in this match.' },
  { key: 'damage', label: 'Damage', unit: 'percent', min: 0, max: 400, step: 10, defaults: WEAPONS.map(() => 100) },
  { key: 'blast', label: 'Crater size', unit: 'percent', min: 0, max: 300, step: 10, defaults: WEAPONS.map(() => 100) },
]

function clampInt(value: unknown, lo: number, hi: number, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return n < lo ? lo : n > hi ? hi : n
}

/**
 * Rules from anywhere — a menu, saved settings, or the other player's machine
 * — made safe. The payload crosses the wire as JSON, so this is where a
 * missing or absurd value becomes a sane one, and both machines clamp it the
 * same way.
 */
export function normalizeRules(value: unknown): Rules {
  const v = (value !== null && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const out = {} as Record<string, unknown>
  for (const f of RULE_FIELDS) out[f.key] = clampInt(v[f.key], f.min, f.max, f.default)
  for (const column of WEAPON_RULES) {
    const given = Array.isArray(v[column.key]) ? (v[column.key] as unknown[]) : []
    out[column.key] = column.defaults.map((fallback, id) => clampInt(given[id], column.min, column.max, fallback))
  }
  const rules = out as unknown as Rules
  // Free-for-all has two sets of hands, so two teams.
  if (rules.mode === MODE_FREE) rules.teams = 2
  // Nothing to fire would be a match nobody can win: the rocket comes back.
  if (rules.ammo.every((rounds, id) => rounds === 0 || WEAPONS[id]!.kind === 'shield')) rules.ammo[0] = -1
  return rules
}

export const DEFAULT_RULES: Rules = normalizeRules({})
