// The two teams as the player sees them: a name and a colour each.
//
// Presentation only. The simulation knows a team as an index and nothing
// more, so nothing here can change what happens in a match. It lives outside
// src/render because the menus and overlays (DOM) wear the same colours as
// the canvas, and one palette in two places is how they drift apart.

export interface TeamTheme {
  readonly name: string
  /** The team's main colour: hard hats, health bars, banners. */
  readonly color: string
  /** A darker shade of it, for outlines and text on light ground. */
  readonly dark: string
  /** A pale tint of it, for text on dark ground. */
  readonly light: string
}

export const TEAMS: readonly TeamTheme[] = [
  { name: 'Ember Burrow', color: '#f0803c', dark: '#a8481a', light: '#ffd3b0' },
  { name: 'Tide Burrow', color: '#35b8c4', dark: '#14707c', light: '#bff1f5' },
]

/** Names for a team's moles, by slot. Enough for the largest team the rules allow. */
export const CRITTER_NAMES: readonly (readonly string[])[] = [
  ['Cinder', 'Russet', 'Bramble', 'Hazel', 'Pippin', 'Sorrel'],
  ['Marlow', 'Fennel', 'Juniper', 'Wren', 'Tansy', 'Quill'],
]

export const teamTheme = (team: number): TeamTheme => TEAMS[team] ?? TEAMS[0]!

export const critterName = (team: number, slot: number): string =>
  CRITTER_NAMES[team]?.[slot] ?? `Mole ${slot + 1}`
