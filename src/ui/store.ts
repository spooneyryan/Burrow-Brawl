// THE SAVED SETTINGS: one place that holds them, keeps them, and says when they change.
//
// Kept with GameBase's defineSettings (@ccllc/arcade/core): a schema per
// piece, each in its own localStorage envelope, read back field by field, so
// a value from an older build or a hand-edited one falls back to its default
// alone rather than taking the rest with it. On top of that schema each
// piece still goes through the game's own normalizer (normalizeRules,
// normalizeTeams, decodeLand, normalizeBindings): the schema keeps a field in
// range, the normalizer keeps the whole sane (free-for-all is two teams,
// something must be left to fire).
//
//   burrow-brawl.rules.settings  every RULE_FIELDS key, and ammo0, damage0, blast0… per weapon
//   burrow-brawl.teams.settings  team0.name, team0.color, team0.mole0…
//   burrow-brawl.land.settings   land (encodeLand text, ~100 KB) and use ('seed' or 'painted')
//   burrow-brawl.keys.settings   one field per action (src/controls.ts)
//
// The land has its envelope to itself so that saving a rule never rewrites
// 100 KB, and so a land too big for the quota fails alone.
//
// The home screen's rules panel and the settings dialog both read and write
// here and re-show themselves on `subscribe`: one source of truth.
//
// A browser that will not keep anything (private mode, a full quota) still
// plays with the changes for this visit; `persistent` goes false and
// `onError` says so, rather than anything claiming it was saved.

import { defineSettings, type SettingsField, type SettingsStore as ArcadeSettings } from '@ccllc/arcade/core'
import { bindingsFrom, bindingsPatch, defineBindingsSettings, type KeyBindings } from '../controls.js'
import { DEFAULT_TEAMS, normalizeTeams, type MatchSetup, type TeamSetup } from '../setup.js'
import {
  MAX_CRITTERS_PER_TEAM,
  MAX_LAND_TEXT,
  MODE_FREE,
  RULE_FIELDS,
  WEAPONS,
  WEAPON_RULES,
  decodeLand,
  normalizeRules,
  type Rules,
} from '../sim/index.js'

export const RULES_NAMESPACE = 'burrow-brawl.rules'
export const TEAMS_NAMESPACE = 'burrow-brawl.teams'
export const LAND_NAMESPACE = 'burrow-brawl.land'

export type SettingsPart = 'rules' | 'teams' | 'land' | 'keys'

export interface SettingsStore {
  /** As played: normalized. */
  readonly rules: Rules
  readonly teams: readonly TeamSetup[]
  /** The painted land, encodeLand text, whether or not it is in use. */
  readonly land: string | null
  /** The next match is played on the painted land (when there is one). */
  readonly usePainted: boolean
  readonly bindings: KeyBindings
  /** False when something could not be saved: the settings last only this visit. */
  readonly persistent: boolean
  /** Change some rules; the result is normalized, saved and returned. */
  patchRules(patch: Partial<Rules>): Rules
  resetRules(): void
  setTeams(teams: readonly TeamSetup[]): void
  resetTeams(): void
  /** Keep a painted land. False when it could not be saved (it is still used this visit). */
  setLand(text: string | null): boolean
  setUsePainted(use: boolean): void
  setBindings(bindings: KeyBindings): void
  /** What the next match is built from. */
  setup(): MatchSetup
  /** Called after every change, with what changed. */
  subscribe(listener: (part: SettingsPart) => void): () => void
}

// -- the schemas -----------------------------------------------------------------

const weaponField = (key: string, id: number): string => `${key}${id}`

function defineRules(): ArcadeSettings<Record<string, number>> {
  const fields: Record<string, SettingsField> = {}
  for (const f of RULE_FIELDS) fields[f.key] = { type: 'integer', default: f.default, min: f.min, max: f.max }
  for (const column of WEAPON_RULES) {
    for (const weapon of WEAPONS) {
      fields[weaponField(column.key, weapon.id)] = {
        type: 'integer',
        default: column.defaults[weapon.id] ?? 0,
        min: column.min,
        max: column.max,
      }
    }
  }
  return defineSettings<Record<string, number>>({ namespace: RULES_NAMESPACE, fields })
}

/** Rules as the schema's flat fields: the per-weapon arrays spread out. */
function rulesToFields(rules: Rules, teams: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const f of RULE_FIELDS) out[f.key] = rules[f.key]
  out['teams'] = teams
  for (const column of WEAPON_RULES) {
    rules[column.key].forEach((value, id) => {
      out[weaponField(column.key, id)] = value
    })
  }
  return out
}

/** And back, as normalizeRules takes them. */
function fieldsToRules(values: Readonly<Record<string, number>>): Record<string, unknown> {
  const raw: Record<string, unknown> = {}
  for (const f of RULE_FIELDS) raw[f.key] = values[f.key]
  for (const column of WEAPON_RULES) raw[column.key] = WEAPONS.map((weapon) => values[weaponField(column.key, weapon.id)])
  return raw
}

const teamField = (team: number, what: string): string => `team${team}.${what}`

function defineTeams(): ArcadeSettings<Record<string, string>> {
  const fields: Record<string, SettingsField> = {}
  DEFAULT_TEAMS.forEach((team, index) => {
    fields[teamField(index, 'name')] = { type: 'string', default: team.name, maxLength: 24 }
    fields[teamField(index, 'color')] = { type: 'color', default: team.color }
    for (let slot = 0; slot < MAX_CRITTERS_PER_TEAM; slot += 1) {
      fields[teamField(index, `mole${slot}`)] = { type: 'string', default: team.moles[slot] ?? `Mole ${slot + 1}`, maxLength: 24 }
    }
  })
  return defineSettings<Record<string, string>>({ namespace: TEAMS_NAMESPACE, fields })
}

function teamsFromFields(values: Readonly<Record<string, string>>): TeamSetup[] {
  return normalizeTeams(
    DEFAULT_TEAMS.map((_, index) => ({
      name: values[teamField(index, 'name')],
      color: values[teamField(index, 'color')],
      moles: Array.from({ length: MAX_CRITTERS_PER_TEAM }, (_, slot) => values[teamField(index, `mole${slot}`)]),
    })),
  )
}

function teamsToFields(teams: readonly TeamSetup[]): Record<string, string> {
  const out: Record<string, string> = {}
  teams.forEach((team, index) => {
    out[teamField(index, 'name')] = team.name
    out[teamField(index, 'color')] = team.color
    team.moles.forEach((name, slot) => {
      out[teamField(index, `mole${slot}`)] = name
    })
  })
  return out
}

interface LandValues extends Record<string, unknown> {
  land: string
  use: string
}

function defineLand(): ArcadeSettings<LandValues> {
  return defineSettings<LandValues>({
    namespace: LAND_NAMESPACE,
    fields: {
      // Empty is "nothing painted", which is also what the schema falls back to.
      land: { type: 'string', default: '', maxLength: MAX_LAND_TEXT },
      use: { type: 'enum', default: 'seed', values: ['seed', 'painted'] },
    },
  })
}

// -- the store -------------------------------------------------------------------

export function createSettingsStore(onError: (message: string) => void): SettingsStore {
  const listeners = new Set<(part: SettingsPart) => void>()
  const savedRules = defineRules()
  const savedTeams = defineTeams()
  const savedLand = defineLand()
  const savedKeys = defineBindingsSettings()
  const all = [savedRules, savedTeams, savedLand, savedKeys]

  let rules = normalizeRules(fieldsToRules(savedRules.all()))
  /**
   * The team count asked for, kept apart from `rules.teams`: free-for-all
   * forces two, and going back to taking turns should bring the choice back.
   * It is what is saved.
   */
  let wantedTeams = savedRules.get('teams') ?? rules.teams
  let teams = teamsFromFields(savedTeams.all())
  let land: string | null = savedLand.get('land') || null
  if (land !== null && !decodeLand(land)) land = null
  let usePainted = land !== null && savedLand.get('use') === 'painted'
  let bindings = bindingsFrom(savedKeys.all())

  const persistent = (): boolean => all.every((s) => s.available)
  let warned = false

  /** After a write: say so once if the browser would not keep it. */
  function check(store: { available: boolean }, what: string): boolean {
    if (store.available) return true
    if (!warned) {
      warned = true
      onError(`This browser is not keeping the ${what}: settings will last only until you close this tab.`)
    }
    return false
  }
  if (!persistent()) check({ available: false }, 'settings')

  const notify = (part: SettingsPart): void => {
    for (const listener of listeners) listener(part)
  }

  function saveRules(): void {
    savedRules.patch(rulesToFields(rules, wantedTeams))
    check(savedRules, 'match rules')
    notify('rules')
  }

  return {
    get rules() {
      return rules
    },
    get teams() {
      return teams
    },
    get land() {
      return land
    },
    get usePainted() {
      return usePainted && land !== null
    },
    get bindings() {
      return bindings
    },
    get persistent() {
      return persistent()
    },

    patchRules(patch) {
      if (patch.teams !== undefined) wantedTeams = normalizeRules({ teams: patch.teams }).teams
      const next = { ...rules, ...patch }
      if (next.mode !== MODE_FREE) next.teams = wantedTeams
      rules = normalizeRules(next)
      if (rules.mode !== MODE_FREE) wantedTeams = rules.teams
      saveRules()
      return rules
    },

    resetRules() {
      rules = normalizeRules({})
      wantedTeams = rules.teams
      savedRules.reset()
      check(savedRules, 'match rules')
      notify('rules')
    },

    setTeams(next) {
      teams = normalizeTeams(next)
      savedTeams.patch(teamsToFields(teams))
      check(savedTeams, 'teams')
      notify('teams')
    },

    resetTeams() {
      teams = normalizeTeams(null)
      savedTeams.reset()
      check(savedTeams, 'teams')
      notify('teams')
    },

    setLand(text) {
      const valid = text !== null && decodeLand(text) ? text : null
      land = valid
      if (valid === null) usePainted = false
      savedLand.patch({ land: valid ?? '', use: usePainted ? 'painted' : 'seed' })
      // A painted land is the one thing big enough to meet the quota: said
      // every time, not once, since a smaller one may well fit.
      const saved = savedLand.available
      if (!saved) onError('There is no room to keep the painted land: it is used until you close this tab.')
      notify('land')
      return saved
    },

    setUsePainted(use) {
      usePainted = use && land !== null
      savedLand.patch({ use: usePainted ? 'painted' : 'seed' })
      check(savedLand, 'land choice')
      notify('land')
    },

    setBindings(next) {
      savedKeys.patch(bindingsPatch(next))
      bindings = bindingsFrom(savedKeys.all())
      check(savedKeys, 'keys')
      notify('keys')
    },

    setup() {
      return {
        rules: normalizeRules(rules),
        teams: normalizeTeams(teams),
        land: usePainted && land !== null ? land : null,
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
