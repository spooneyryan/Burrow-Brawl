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
//   burrow-brawl.land.settings   land (encodeLand text, ~100 KB), use ('seed' or 'painted'),
//                                and the saved land it came from: name, source (src/ui/landLibrary.ts)
//   burrow-brawl.keys.settings   one field per action (src/controls.ts)
//   burrow-brawl.display.settings  frameCap, volume, direct, view
//   burrow-brawl.players.settings  team0…team3: who plays it here, a person or a CPU level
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
import { mintSeed } from '@ccllc/coop/determinism'
import { bindingsFrom, bindingsPatch, defineBindingsSettings, type KeyBindings } from '../controls.js'
import { CPU_PERSON, PLAYER_NAMES } from '../cpu/index.js'
import { VIEW_MODES, type ViewMode } from '../render/api.js'
import { DEFAULT_TEAMS, normalizeTeams, type MatchSetup, type TeamSetup } from '../setup.js'
import {
  MAX_CRITTERS_PER_TEAM,
  MAX_TEAMS,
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
export const DISPLAY_NAMESPACE = 'burrow-brawl.display'
export const PLAYERS_NAMESPACE = 'burrow-brawl.players'

/** The most frames a second the game draws. The screen's own refresh rate is the most it can show. */
export const FRAME_CAPS = [60, 90, 120] as const
export type FrameCap = (typeof FRAME_CAPS)[number]

/**
 * When this player allows a direct connection to the other (GameBase's
 * @ccllc/coop/direct): only in games joined by code, in every online game, or
 * never. It shows each player's IP address to the other, so the default is
 * the games where the two chose each other.
 */
export const DIRECT_LINKS = ['private', 'always', 'never'] as const
export type DirectLink = (typeof DIRECT_LINKS)[number]
export const DEFAULT_DIRECT_LINK: DirectLink = 'private'
const DEFAULT_FRAME_CAP: FrameCap = 120
/** Volume, percent. Low while the game is being tested: Ryan's call, 2026-12-13. */
export const DEFAULT_VOLUME = 20

export type SettingsPart = 'rules' | 'teams' | 'land' | 'keys' | 'display'

/** Where a painted land came from: a saved land's name and shelf id, or nothing. */
export interface LandFrom {
  readonly name: string
  readonly id: string | null
}

const NO_SOURCE: LandFrom = { name: '', id: null }

export interface SettingsStore {
  /** As played: normalized. */
  readonly rules: Rules
  readonly teams: readonly TeamSetup[]
  /** The painted land, encodeLand text, whether or not it is in use. */
  readonly land: string | null
  /** The next match is played on the painted land (when there is one). */
  readonly usePainted: boolean
  /** The saved land the painted land is, by name and shelf id; empty name and null id when it is not one. */
  readonly landFrom: LandFrom
  /**
   * The seed grown land grows from (`growLand`): what the menu's preview shows
   * and the next match plays on, until Regenerate. New each visit, not saved.
   */
  readonly landSeed: number
  readonly bindings: KeyBindings
  /** The most frames a second to draw. */
  readonly frameCap: FrameCap
  /** How loud, percent: 0 to 100. */
  readonly volume: number
  /** How the match is shown: side on, or in 3D from behind the mole or out of its eyes. */
  readonly view: ViewMode
  /** When a direct connection to the other player is allowed. */
  readonly directLink: DirectLink
  /** Per team, who plays it at this keyboard: CPU_PERSON or a CPU level (src/cpu/levels.ts). */
  readonly players: readonly number[]
  /** False when something could not be saved: the settings last only this visit. */
  readonly persistent: boolean
  /** Change some rules; the result is normalized, saved and returned. */
  patchRules(patch: Partial<Rules>): Rules
  resetRules(): void
  setTeams(teams: readonly TeamSetup[]): void
  resetTeams(): void
  /** Keep a painted land, and which saved land it is, if any. False when it could not be saved (it is still used this visit). */
  setLand(text: string | null, from?: LandFrom | null): boolean
  setUsePainted(use: boolean): void
  /** A new land seed: a different grown land for the next match. */
  regenerateLand(): void
  setBindings(bindings: KeyBindings): void
  setFrameCap(cap: number): void
  setView(view: ViewMode): void
  setDirectLink(when: DirectLink): void
  setVolume(percent: number): void
  /** A person or the CPU plays `team`, at this keyboard. */
  setPlayer(team: number, level: number): void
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
  name: string
  source: string
}

function defineLand(): ArcadeSettings<LandValues> {
  return defineSettings<LandValues>({
    namespace: LAND_NAMESPACE,
    fields: {
      // Empty is "nothing painted", which is also what the schema falls back to.
      land: { type: 'string', default: '', maxLength: MAX_LAND_TEXT },
      use: { type: 'enum', default: 'seed', values: ['seed', 'painted'] },
      // The saved land it is, for the menu's caption and for the painter to
      // open it by name. Empty when it was painted and used without saving.
      name: { type: 'string', default: '', maxLength: 60 },
      source: { type: 'string', default: '', maxLength: 80 },
    },
  })
}

interface DisplayValues extends Record<string, unknown> {
  frameCap: string
  volume: number
  direct: string
  view: string
}

function defineDisplay(): ArcadeSettings<DisplayValues> {
  return defineSettings<DisplayValues>({
    namespace: DISPLAY_NAMESPACE,
    fields: {
      frameCap: { type: 'enum', default: String(DEFAULT_FRAME_CAP), values: FRAME_CAPS.map(String) },
      volume: { type: 'integer', default: DEFAULT_VOLUME, min: 0, max: 100 },
      direct: { type: 'enum', default: DEFAULT_DIRECT_LINK, values: [...DIRECT_LINKS] },
      view: { type: 'enum', default: VIEW_MODES[0], values: [...VIEW_MODES] },
    },
  })
}

const PLAYER_VALUES = PLAYER_NAMES.map((_, level) => String(level))

function definePlayers(): ArcadeSettings<Record<string, string>> {
  const fields: Record<string, SettingsField> = {}
  for (let team = 0; team < MAX_TEAMS; team += 1) fields[`team${team}`] = { type: 'enum', default: String(CPU_PERSON), values: PLAYER_VALUES }
  return defineSettings<Record<string, string>>({ namespace: PLAYERS_NAMESPACE, fields })
}

const playersFrom = (values: Readonly<Record<string, string>>): number[] =>
  Array.from({ length: MAX_TEAMS }, (_, team) => {
    const level = Number(values[`team${team}`])
    return Number.isInteger(level) && level >= 0 && level < PLAYER_NAMES.length ? level : CPU_PERSON
  })

const asDirectLink = (value: unknown): DirectLink =>
  DIRECT_LINKS.find((when) => when === value) ?? DEFAULT_DIRECT_LINK

const asView = (value: unknown): ViewMode => VIEW_MODES.find((mode) => mode === value) ?? VIEW_MODES[0]

const asFrameCap = (value: unknown): FrameCap =>
  FRAME_CAPS.find((cap) => String(cap) === String(value)) ?? DEFAULT_FRAME_CAP

/**
 * Defaults that have changed, and what they were. Saved rules hold every
 * rule, not only the ones changed, so a saved value equal to an old default
 * is read as "the default", and the player gets the new one: nobody chose a
 * 15 px/s digger, it was simply what the game came with.
 */
const RETIRED_DEFAULTS: ReadonlyArray<readonly [string, number]> = [
  ['diggerSpeed', 15],
  ['fireFlames', 8],
]

function withoutRetiredDefaults(values: Readonly<Record<string, number>>): Record<string, number> {
  const out = { ...values }
  for (const [key, old] of RETIRED_DEFAULTS) if (out[key] === old) delete out[key]
  return out
}

// -- the store -------------------------------------------------------------------

export function createSettingsStore(onError: (message: string) => void): SettingsStore {
  const listeners = new Set<(part: SettingsPart) => void>()
  const savedRules = defineRules()
  const savedTeams = defineTeams()
  const savedLand = defineLand()
  const savedKeys = defineBindingsSettings()
  const savedDisplay = defineDisplay()
  const savedPlayers = definePlayers()
  const all = [savedRules, savedTeams, savedLand, savedKeys, savedDisplay, savedPlayers]

  let rules = normalizeRules(fieldsToRules(withoutRetiredDefaults(savedRules.all())))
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
  let landSeed = mintSeed()
  let landFrom: LandFrom =
    land !== null && savedLand.get('name') ? { name: savedLand.get('name') ?? '', id: savedLand.get('source') || null } : NO_SOURCE
  let bindings = bindingsFrom(savedKeys.all())
  let frameCap = asFrameCap(savedDisplay.get('frameCap'))
  let volume = savedDisplay.get('volume') ?? DEFAULT_VOLUME
  let view = asView(savedDisplay.get('view'))
  let directLink = asDirectLink(savedDisplay.get('direct'))
  let players = playersFrom(savedPlayers.all())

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
    get landSeed() {
      return landSeed
    },
    get landFrom() {
      return landFrom
    },
    get bindings() {
      return bindings
    },
    get frameCap() {
      return frameCap
    },
    get volume() {
      return volume
    },
    get view() {
      return view
    },
    get directLink() {
      return directLink
    },
    get players() {
      return players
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

    setLand(text, from = null) {
      const valid = text !== null && decodeLand(text) ? text : null
      land = valid
      if (valid === null) usePainted = false
      landFrom = valid !== null && from && from.name ? { name: from.name, id: from.id } : NO_SOURCE
      savedLand.patch({
        land: valid ?? '',
        use: usePainted ? 'painted' : 'seed',
        name: landFrom.name,
        source: landFrom.id ?? '',
      })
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

    regenerateLand() {
      let next = mintSeed()
      while (next === landSeed) next = mintSeed()
      landSeed = next
      notify('land')
    },

    setBindings(next) {
      savedKeys.patch(bindingsPatch(next))
      bindings = bindingsFrom(savedKeys.all())
      check(savedKeys, 'keys')
      notify('keys')
    },

    setDirectLink(when) {
      directLink = asDirectLink(when)
      savedDisplay.patch({ direct: directLink })
      check(savedDisplay, 'display settings')
      notify('display')
    },

    setView(mode) {
      view = asView(mode)
      savedDisplay.patch({ view })
      check(savedDisplay, 'display settings')
      notify('display')
    },

    setFrameCap(cap) {
      frameCap = asFrameCap(cap)
      savedDisplay.patch({ frameCap: String(frameCap) })
      check(savedDisplay, 'display settings')
      notify('display')
    },

    setVolume(percent) {
      const next = Math.round(Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : DEFAULT_VOLUME)))
      if (next === volume) return
      volume = next
      savedDisplay.patch({ volume })
      check(savedDisplay, 'display settings')
      notify('display')
    },

    setPlayer(team, level) {
      if (team < 0 || team >= MAX_TEAMS) return
      savedPlayers.patch({ [`team${team}`]: String(level) })
      players = playersFrom(savedPlayers.all())
      check(savedPlayers, 'players')
      notify('teams')
    },

    setup() {
      return {
        rules: normalizeRules(rules),
        teams: normalizeTeams(teams),
        land: usePainted && land !== null ? land : null,
        landSeed: usePainted && land !== null ? null : landSeed,
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
