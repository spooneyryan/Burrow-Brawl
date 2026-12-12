// THE WEAPON BAR: the four weapons, their keys and what is left of each.
//
// A small DOM strip at the bottom edge of the stage, beside the renderer's own
// HUD layer rather than inside it — that layer is the renderer's to fill — and
// built once from WEAPONS, so a new weapon appears here with nothing to add. It reads the state and
// writes nothing back. It shows the team the shell names, in that team's
// colour: whose turn it is at one keyboard, this seat online, and in a
// free-for-all at one keyboard one bar per player, each with its own keys.

import { WEAPONS, type State } from '../sim/index.js'
import { teamTheme } from '../theme.js'

export interface WeaponBar {
  /** Show `team`'s weapons in `state`, or hide the bar for null or a team of -1. */
  update(state: State | null, team: number): void
}

export interface WeaponBarOptions {
  /** The key shown beside each weapon, by weapon id. Default: its number. */
  keyLabel?(id: number): string
}

interface Row {
  element: HTMLElement
  ammo: HTMLElement
}

export function createWeaponBar(root: HTMLElement, options: WeaponBarOptions = {}): WeaponBar {
  const doc = root.ownerDocument
  const rows: Row[] = WEAPONS.map((weapon) => {
    const element = doc.createElement('div')
    element.className = 'weapon'
    element.title = weapon.blurb
    const key = doc.createElement('kbd')
    key.textContent = options.keyLabel ? options.keyLabel(weapon.id) : String(weapon.id + 1)
    const name = doc.createElement('span')
    name.textContent = weapon.name
    const ammo = doc.createElement('span')
    ammo.className = 'weapon-ammo'
    element.append(key, name, ammo)
    return { element, ammo }
  })
  root.replaceChildren(...rows.map((row) => row.element))

  // What is on screen, so an unchanged frame writes nothing to the DOM.
  let shownTeam = -1
  let shownWeapon = -1
  const shownAmmo = WEAPONS.map(() => Number.NaN)

  return {
    update(state, team) {
      const visible = state !== null && team >= 0
      if (root.hidden === visible) root.hidden = !visible
      if (!state || !visible) return

      if (team !== shownTeam) {
        shownTeam = team
        shownWeapon = -1
        root.style.setProperty('--team', teamTheme(team).color)
      }

      const ammo = state.ammo[team]
      for (let i = 0; i < rows.length; i += 1) {
        const left = ammo?.[i] ?? -1
        if (left === shownAmmo[i]) continue
        shownAmmo[i] = left
        const row = rows[i]!
        row.ammo.textContent = left < 0 ? '∞' : `×${left}`
        row.element.classList.toggle('is-empty', left === 0)
      }

      const selected = state.weapon[team] ?? -1
      if (selected !== shownWeapon) {
        shownWeapon = selected
        for (let i = 0; i < rows.length; i += 1) rows[i]!.element.classList.toggle('is-selected', i === selected)
      }
    },
  }
}
