// The teams as the player sees them: a name, a colour and mole names each.
//
// Presentation only. The simulation knows a team as an index and nothing
// more, so nothing here can change what happens in a match. It lives outside
// src/render because the menus and overlays (DOM) wear the same colours as
// the canvas, and one palette in two places is how they drift apart.
//
// The teams are chosen by the players (src/setup.ts, TeamSetup) and travel
// with an online match, so this module holds the CURRENT match's teams:
// `setTeams` when a match is built, and everything else reads through
// `teamTheme` and `critterName`.

import { DEFAULT_TEAMS, type TeamSetup } from './setup.js'
import { KIN_SLOT } from './sim/constants.js'

export interface TeamTheme {
  readonly name: string
  /** The team's main colour: hard hats, health bars, banners. */
  readonly color: string
  /** A darker shade of it, for outlines and text on light ground. */
  readonly dark: string
  /** A pale tint of it, for text on dark ground. */
  readonly light: string
  /** Names by slot. */
  readonly moles: readonly string[]
}

function parse(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const toHex = (rgb: readonly number[]): string =>
  `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('')}`

/** Toward black by `amount` (0 to 1). */
const shade = (hex: string, amount: number): string => toHex(parse(hex).map((c) => c * (1 - amount)))
/** Toward white by `amount` (0 to 1). */
const tint = (hex: string, amount: number): string => toHex(parse(hex).map((c) => c + (255 - c) * amount))

function themeOf(team: TeamSetup): TeamTheme {
  return { name: team.name, color: team.color, dark: shade(team.color, 0.32), light: tint(team.color, 0.62), moles: team.moles }
}

let themes: TeamTheme[] = DEFAULT_TEAMS.map(themeOf)

/** The current match's teams. Call when a match is built, before it is drawn. */
export function setTeams(teams: readonly TeamSetup[]): void {
  themes = DEFAULT_TEAMS.map((fallback, index) => themeOf(teams[index] ?? fallback))
}

/** Every team slot (MAX_TEAMS), the current match's first. */
export const teamThemes = (): readonly TeamTheme[] => themes

export const teamTheme = (team: number): TeamTheme => themes[team] ?? themes[0]!

/** A team's name as shown: the one the players gave it (`given`), or its theme's when that is blank. */
export const shownTeamName = (given: string | undefined, team: number): string =>
  given && /\S/.test(given) ? given : teamTheme(team).name

/** A playing mole's name, or "Kin 1", "Kin 2"... for kin (slots from KIN_SLOT). */
export const critterName = (team: number, slot: number): string =>
  slot >= KIN_SLOT ? `Kin ${slot - KIN_SLOT + 1}` : (teamTheme(team).moles[slot] ?? `Mole ${slot + 1}`)
