// THE WEAPON BAR: every weapon, its key, its icon and what is left of it.
//
// A small DOM strip at the bottom edge of the stage, beside the renderer's own
// HUD layer rather than inside it — that layer is the renderer's to fill — and
// built once from WEAPONS, so a new weapon appears here with nothing to add
// (its icon comes from src/render/weapon-icons.ts, the same picture the HUD
// and the canvas use). It reads the state and writes nothing back. It shows
// the team the shell names, in that team's colour: whose turn it is at one
// keyboard, this seat online, and in a free-for-all at one keyboard one bar
// per player, each with its own keys.
//
// Ammunition: "∞" for no limit, "×n" otherwise; a weapon with none left is
// greyed (`is-empty`), and one this match does not have at all (its rule is
// 0 rounds) is left out of the bar.

import { WEAPONS, type State } from '../sim/index.js'
import { teamTheme } from '../theme.js'
import { weaponIconElement } from '../render/weapon-icons.js'

export interface WeaponBar {
  /** Show `team`'s weapons in `state`, or hide the bar for null or a team of -1. */
  update(state: State | null, team: number): void
}

export interface WeaponBarOptions {
  /**
   * The key shown beside each weapon, by weapon id. Default: its number. Asked
   * again on every update, so a key rebound mid-match shows at once.
   */
  keyLabel?(id: number): string
}

interface Row {
  element: HTMLElement
  key: HTMLElement
  ammo: HTMLElement
}

const defaultLabel = (id: number): string => `${id + 1}`

export function createWeaponBar(root: HTMLElement, options: WeaponBarOptions = {}): WeaponBar {
  const doc = root.ownerDocument
  const keyLabel = (id: number): string => {
    try {
      return options.keyLabel ? options.keyLabel(id) : defaultLabel(id)
    } catch {
      return defaultLabel(id)
    }
  }
  const rows: Row[] = WEAPONS.map((weapon) => {
    const element = doc.createElement('div')
    element.className = 'weapon'
    element.title = weapon.blurb
    element.dataset.weapon = String(weapon.id)
    const key = doc.createElement('kbd')
    key.textContent = keyLabel(weapon.id)
    const name = doc.createElement('span')
    name.className = 'weapon-name'
    name.textContent = weapon.name
    const ammo = doc.createElement('span')
    ammo.className = 'weapon-ammo'
    element.append(key, weaponIconElement(doc, weapon.id, 18), name, ammo)
    return { element, key, ammo }
  })
  root.replaceChildren(...rows.map((row) => row.element))

  // What is on screen, so an unchanged frame writes nothing to the DOM.
  let shownTeam = -1
  let shownColor = ''
  let shownWeapon = -1
  const shownAmmo = WEAPONS.map(() => Number.NaN)
  const shownInMatch = WEAPONS.map(() => true)
  const shownKey = rows.map((row) => row.key.textContent ?? '')

  return {
    update(state, team) {
      const visible = state !== null && team >= 0
      if (root.hidden === visible) root.hidden = !visible
      if (!state || !visible) return

      // Colours can change between matches with the team index unchanged.
      const color = teamTheme(team).color
      if (team !== shownTeam || color !== shownColor) {
        shownTeam = team
        shownColor = color
        shownWeapon = -1
        root.style.setProperty('--team', color)
      }

      const ammo = state.ammo[team]
      const rules = state.rules.ammo
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]!
        // A weapon the rules give no rounds at all is not in this match.
        const inMatch = (rules?.[i] ?? -1) !== 0
        if (inMatch !== shownInMatch[i]) {
          shownInMatch[i] = inMatch
          row.element.hidden = !inMatch
          row.element.style.display = inMatch ? '' : 'none'
        }
        const label = keyLabel(i)
        if (label !== shownKey[i]) {
          shownKey[i] = label
          row.key.textContent = label
        }
        const left = ammo?.[i] ?? -1
        if (left === shownAmmo[i]) continue
        shownAmmo[i] = left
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
