// THE MATCH SETUP: everything one match is built from, and what travels online.
//
// The host's choices go to the joiner as the session payload, which is this
// object as JSON: the rules the simulation plays by, the teams as people see
// them (names, colours, mole names), and the land if it was painted. Both
// machines pass it through `normalizeSetup`, so a missing or absurd value
// becomes the same sane one on both, and then `buildMatch` grows the same
// match from it twice.
//
// Only `rules` and `land` change what happens. The teams are presentation:
// the simulation knows a team as an index and nothing else (src/theme.ts
// turns these into colours for the canvas and the menus).

import {
  MAX_CRITTERS_PER_TEAM,
  MAX_TEAMS,
  MODE_FREE,
  PLACING_TURNS,
  MIRROR_ON,
  FORTS_ON,
  createSim,
  decodeLand,
  normalizeRules,
  type Rules,
  type State,
} from './sim/index.js'

export interface TeamSetup {
  name: string
  /** '#rrggbb'. */
  color: string
  /** One name per slot, MAX_CRITTERS_PER_TEAM of them. */
  moles: string[]
}

export interface MatchSetup {
  rules: Rules
  /** Always MAX_TEAMS of them; a match uses the first `rules.teams`. */
  teams: TeamSetup[]
  /** A painted map (encodeLand), or null to grow one. */
  land: string | null
  /**
   * Grown land: the seed it grows from (the menu's preview, Regenerate), or
   * null to grow it from the match's own seed. Unused with a painted map.
   */
  landSeed: number | null
}

export const DEFAULT_TEAMS: readonly TeamSetup[] = [
  { name: 'Ember Burrow', color: '#f0803c', moles: ['Cinder', 'Russet', 'Bramble', 'Hazel', 'Pippin', 'Sorrel'] },
  { name: 'Tide Burrow', color: '#35b8c4', moles: ['Marlow', 'Fennel', 'Juniper', 'Wren', 'Tansy', 'Quill'] },
  { name: 'Moss Burrow', color: '#8cc63f', moles: ['Clover', 'Sedge', 'Thistle', 'Burdock', 'Yarrow', 'Fern'] },
  { name: 'Plum Burrow', color: '#b57be0', moles: ['Damson', 'Sloe', 'Heather', 'Mallow', 'Violet', 'Bilberry'] },
]

const COLOR = /^#[0-9a-f]{6}$/i
const MAX_NAME = 24

function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  // No control characters, no runs of space; never empty.
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME)
  return text || fallback
}

export function normalizeTeams(value: unknown): TeamSetup[] {
  const given = Array.isArray(value) ? value : []
  return DEFAULT_TEAMS.map((fallback, index) => {
    const raw = (given[index] !== null && typeof given[index] === 'object' ? given[index] : {}) as Partial<
      Record<keyof TeamSetup, unknown>
    >
    const moles = Array.isArray(raw.moles) ? raw.moles : []
    return {
      name: cleanName(raw.name, fallback.name),
      color: typeof raw.color === 'string' && COLOR.test(raw.color) ? raw.color.toLowerCase() : fallback.color,
      moles: fallback.moles.slice(0, MAX_CRITTERS_PER_TEAM).map((name, slot) => cleanName(moles[slot], name)),
    }
  })
}

export function normalizeSetup(value: unknown): MatchSetup {
  const v = (value !== null && typeof value === 'object' ? value : {}) as Partial<Record<keyof MatchSetup, unknown>>
  // A land that does not decode is dropped here, on both machines alike.
  const land = typeof v.land === 'string' && decodeLand(v.land) ? v.land : null
  const landSeed = typeof v.landSeed === 'number' && Number.isInteger(v.landSeed) ? v.landSeed | 0 : null
  return { rules: normalizeRules(v.rules), teams: normalizeTeams(v.teams), land, landSeed: land ? null : landSeed }
}

export const defaultSetup = (): MatchSetup => normalizeSetup({})

/** A fresh match from a setup: the painted land if there is one, else grown (from its land seed, if it has one). */
export function buildMatch(seed: number, setup: MatchSetup): State {
  return createSim(seed, setup.rules, setup.land ? decodeLand(setup.land) : null, setup.landSeed)
}

/** The teams a match plays with: the first `rules.teams` of the setup's. */
export const teamsInPlay = (setup: MatchSetup): TeamSetup[] => setup.teams.slice(0, Math.min(MAX_TEAMS, setup.rules.teams))

/** What the lobby list says about a game, so a joiner knows what they are joining. */
export function describeSetup(setup: MatchSetup): string {
  const { rules } = setup
  const parts = [
    rules.mode === MODE_FREE ? 'Free-for-all' : 'Taking turns',
    ['', 'Hold the Hill', 'Truffle hunt', 'Guard the Queen'][rules.goal] ?? '',
    rules.teams > 2 ? `${rules.teams} teams` : '',
    rules.placing === PLACING_TURNS ? 'moles placed in turn' : '',
    setup.land ? 'painted land' : rules.forts === FORTS_ON ? 'forts' : '',
    !setup.land && rules.mirrored === MIRROR_ON ? 'mirrored' : '',
  ]
  return parts.filter(Boolean).join(', ')
}
