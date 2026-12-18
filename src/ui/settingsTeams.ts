// THE TEAMS WINDOW (the settings card, opened from the menu's Teams button): four burrows, each a name, a colour and six moles.
//
// Saved as they are typed (normalizeTeams cleans them), and written back into
// a field only when it is left, so a space typed between two words is not
// swallowed mid-word. A match plays the first `rules.teams` of them; the
// rest wait here, marked as sitting out. Online, everyone plays the host's.
//
// Each card also says who plays the team at this keyboard: a person, or the
// CPU at one of its levels (src/cpu). Taking turns, in Play here only.

import { PLAYER_NAMES } from '../cpu/index.js'
import { MAX_CRITTERS_PER_TEAM, MAX_TEAMS, MODE_FREE } from '../sim/index.js'
import type { TeamSetup } from '../setup.js'
import type { SettingsStore } from './store.js'

export interface TeamsPanel {
  refresh(): void
}

interface TeamFields {
  card: HTMLElement
  badge: HTMLElement
  name: HTMLInputElement
  color: HTMLInputElement
  player: HTMLSelectElement
  moles: HTMLInputElement[]
}

export function createTeamsPanel(root: HTMLElement, store: SettingsStore, status: (text: string) => void): TeamsPanel {
  const doc = root.ownerDocument

  const intro = doc.createElement('p')
  intro.className = 'panel-note settings-intro'
  root.append(intro)

  const grid = doc.createElement('div')
  grid.className = 'teams-grid'
  root.append(grid)

  const fields: TeamFields[] = []

  /** The teams as typed, so far. */
  const read = (): TeamSetup[] =>
    fields.map((f) => ({ name: f.name.value, color: f.color.value, moles: f.moles.map((m) => m.value) }))

  const save = (): void => store.setTeams(read())
  for (let team = 0; team < MAX_TEAMS; team += 1) {
    const card = doc.createElement('fieldset')
    card.className = 'panel team-card'
    const legend = doc.createElement('legend')
    legend.className = 'panel-title'
    legend.textContent = `Team ${team + 1}`
    const badge = doc.createElement('span')
    badge.className = 'team-badge'
    legend.append(' ', badge)

    const head = doc.createElement('div')
    head.className = 'team-head'
    const nameLabel = doc.createElement('label')
    nameLabel.className = 'field'
    const nameText = doc.createElement('span')
    nameText.textContent = 'Name'
    const name = doc.createElement('input')
    name.type = 'text'
    name.maxLength = 24
    name.autocomplete = 'off'
    name.spellcheck = false
    nameLabel.append(nameText, name)

    const colorLabel = doc.createElement('label')
    colorLabel.className = 'field field-color'
    const colorText = doc.createElement('span')
    colorText.textContent = 'Colour'
    const color = doc.createElement('input')
    color.type = 'color'
    colorLabel.append(colorText, color)
    const playerLabel = doc.createElement('label')
    playerLabel.className = 'field field-player'
    const playerText = doc.createElement('span')
    playerText.textContent = 'Played by'
    const player = doc.createElement('select')
    PLAYER_NAMES.forEach((label, level) => {
      const option = doc.createElement('option')
      option.value = String(level)
      option.textContent = label
      player.append(option)
    })
    playerLabel.append(playerText, player)
    head.append(nameLabel, colorLabel, playerLabel)

    const moleList = doc.createElement('div')
    moleList.className = 'team-moles'
    const moles: HTMLInputElement[] = []
    for (let slot = 0; slot < MAX_CRITTERS_PER_TEAM; slot += 1) {
      const label = doc.createElement('label')
      label.className = 'field field-mole'
      const text = doc.createElement('span')
      text.textContent = `Mole ${slot + 1}`
      const input = doc.createElement('input')
      input.type = 'text'
      input.maxLength = 24
      input.autocomplete = 'off'
      input.spellcheck = false
      label.append(text, input)
      moleList.append(label)
      moles.push(input)
    }

    card.append(legend, head, moleList)
    grid.append(card)
    fields.push({ card, badge, name, color, player, moles })
    player.addEventListener('change', () => store.setPlayer(team, Number(player.value)))

    for (const input of [name, ...moles]) {
      input.addEventListener('input', save)
      // Leaving a field shows what was kept: trimmed, or the default if emptied.
      input.addEventListener('change', () => {
        save()
        refresh(true)
      })
    }
    color.addEventListener('input', save)
  }

  const actions = doc.createElement('div')
  actions.className = 'actions'
  const reset = doc.createElement('button')
  reset.type = 'button'
  reset.className = 'btn btn-small'
  reset.textContent = 'Reset teams to defaults'
  reset.addEventListener('click', () => {
    store.resetTeams()
    refresh(true)
    status('The teams are back to the defaults.')
  })
  actions.append(reset)
  root.append(actions)

  /** Show the saved teams. A field being typed in is left alone unless `force`. */
  function refresh(force = false): void {
    const { teams, rules } = store
    const playing = rules.teams
    intro.textContent =
      `${playing} teams play the next match: ${teams
        .slice(0, playing)
        .map((t) => t.name)
        .join(', ')}. ` +
      `Change how many under Match rules. Each team fields ${rules.crittersPerTeam} mole${rules.crittersPerTeam === 1 ? '' : 's'}; ` +
      'online, both players play the host’s teams. ' +
      (rules.mode === MODE_FREE
        ? 'The CPU plays only when taking turns: in a free-for-all every team here is played by a person.'
        : 'A team played by the CPU takes its turns by itself in Play here; online, people play every team.')
    fields.forEach((f, index) => {
      const team = teams[index]
      if (!team) return
      const inPlay = index < playing
      f.card.classList.toggle('is-out', !inPlay)
      f.badge.textContent = inPlay ? 'in play' : 'sitting out'
      f.badge.classList.toggle('is-in', inPlay)
      f.card.style.setProperty('--swatch', team.color)
      const set = (input: HTMLInputElement, value: string): void => {
        if (force || doc.activeElement !== input) {
          if (input.value !== value) input.value = value
        }
      }
      set(f.name, team.name)
      if (f.color.value !== team.color) f.color.value = team.color
      const level = String(store.players[index] ?? 0)
      if (f.player.value !== level) f.player.value = level
      f.moles.forEach((input, slot) => {
        set(input, team.moles[slot] ?? '')
        input.closest('label')?.classList.toggle('is-unused', slot >= rules.crittersPerTeam)
      })
    })
  }

  refresh(true)
  return { refresh: () => refresh(false) }
}
