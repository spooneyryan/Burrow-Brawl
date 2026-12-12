// THE WEAPON BAR: the four weapons, their keys and what is left of each.
//
// A small DOM strip at the bottom edge of the stage, beside the renderer's own
// HUD layer rather than inside it — that layer is the renderer's to fill — and
// built once from WEAPONS, so a new weapon appears here with nothing to add. It reads the state and
// writes nothing back. It follows the team whose turn it is, in that team's
// colour, which is also the team the keys are acting for in a hot-seat match.

import { WEAPONS, type State } from '../sim/index.js'
import { teamTheme } from '../theme.js'

export interface WeaponBar {
  /** Show `state`'s active team's weapons, or hide the bar for null. */
  update(state: State | null): void
}

interface Row {
  element: HTMLElement
  ammo: HTMLElement
}

export function createWeaponBar(root: HTMLElement): WeaponBar {
  const doc = root.ownerDocument
  const rows: Row[] = WEAPONS.map((weapon) => {
    const element = doc.createElement('div')
    element.className = 'weapon'
    element.title = weapon.blurb
    const key = doc.createElement('kbd')
    key.textContent = String(weapon.id + 1)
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
    update(state) {
      const visible = state !== null
      if (root.hidden === visible) root.hidden = !visible
      if (!state) return

      const team = state.activeTeam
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
