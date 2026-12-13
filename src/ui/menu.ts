// THE MENU: the title card, the rules, and the online lobby.
//
// Three screens of one card (index.html, #menu): home, host and join. This
// module only shows them and reports what was chosen; the shell decides what
// that means (src/main.ts), and the session does the talking (src/net).
//
// The rules panel on the home screen is a short view of the saved settings
// (src/ui/store.ts): its pills write there, and it re-shows itself whenever
// they change, the settings dialog's Advanced rules included. A pill can
// only say its own value, so a value set in Advanced that no pill has leaves
// the group with nothing checked and says "custom: 37 s" instead of quietly
// changing it.
//
// Every control here is a real button, radio or field, so the menus work from
// a keyboard with nothing extra: Tab moves, Enter and Space press, arrows move
// within a rules group, Esc goes back a screen.

import type { CoopLobby } from '@ccllc/coop'
import { CPU_PERSON, levelOf } from '../cpu/index.js'
import type { StatusKind } from '../net/session.js'
import { describeSetup, type MatchSetup } from '../setup.js'
import { DEFAULT_RULES, MODE_FREE, decodeLand, encodeLand, type Rules } from '../sim/index.js'
import { part } from './dom.js'
import { drawLandThumbnail, openLandEditor } from './landEditor.js'
import { openLandPicker } from './landPicker.js'
import { renderLegend } from './legend.js'
import type { SettingsTab } from './settings.js'
import type { SettingsStore } from './store.js'

export type MenuScreen = 'home' | 'host' | 'join'

export interface HostChoice {
  name: string
  private: boolean
}

export interface MenuActions {
  /** A match at this keyboard, by the saved settings. */
  playHere(): void
  /** Open a lobby; the shell adds the saved settings. */
  host(choice: HostChoice): void
  /** Take the lobby down again. */
  cancelHost(): void
  /** Ask for the list of open games; it arrives through `lobbies`. */
  list(): void
  join(id: string): void
  joinByCode(code: string): void
  /** The join screen was left: close the connection it opened. */
  leaveLobby(): void
  /** Open the settings dialog from `opener`, on `tab`. */
  openSettings(opener: HTMLElement, tab?: SettingsTab): void
}

export interface Menu {
  readonly visible: boolean
  readonly screen: MenuScreen
  show(screen?: MenuScreen): void
  hide(): void
  /** A line for the session's commentary, under every screen. */
  status(text: string, kind?: StatusKind): void
  lobbies(joinable: readonly CoopLobby[], others: number): void
  /** The join code of the lobby being hosted, once the relay has minted it. */
  setCode(code: string | null): void
  /** There is no lobby any more (the connection went): back to the form. */
  hostingStopped(): void
  destroy(): void
}

const randomName = (): string => `Player ${100 + Math.floor(Math.random() * 900)}`

/** The home panel's pill groups: the radio name, the rule, and how a custom value reads. */
const SEGS: readonly { name: string; key: keyof Rules; custom(value: number): string }[] = [
  { name: 'mode', key: 'mode', custom: (v) => String(v) },
  { name: 'teams', key: 'teams', custom: (v) => `${v} teams` },
  { name: 'moles', key: 'crittersPerTeam', custom: (v) => `${v} mole${v === 1 ? '' : 's'}` },
  { name: 'turn', key: 'turnSeconds', custom: (v) => `${v} s` },
  { name: 'health', key: 'health', custom: (v) => String(v) },
  { name: 'kin', key: 'kin', custom: (v) => `${v} kin` },
]

/**
 * Kin want tough playing moles, so the kin are the easier target: turning kin
 * on lifts health still at its default to KIN_LEADER_HEALTH, and turning them
 * off puts it back. Health chosen by hand is left alone.
 */
const KIN_LEADER_HEALTH = 400

/** The rules in a line, for the host screen. */
export function describeMatch(setup: MatchSetup): string {
  const { rules } = setup
  const details =
    rules.mode === MODE_FREE
      ? `${rules.crittersPerTeam} moles a side, ${rules.health} health`
      : `${rules.crittersPerTeam} moles a side, ${rules.turnSeconds} s turns, ${rules.health} health`
  const kin = rules.kin > 0 ? `, and ${rules.kin} kin a side at ${rules.kinHealth}` : ''
  return `${describeSetup(setup)}; ${details}${kin}`
}

export function createMenu(root: HTMLElement, store: SettingsStore, actions: MenuActions): Menu {
  const doc = root.ownerDocument
  const card = part(root, '.menu-card', HTMLElement)
  const screens: Record<MenuScreen, HTMLElement> = {
    home: part(root, '#menu-home', HTMLElement),
    host: part(root, '#menu-host', HTMLElement),
    join: part(root, '#menu-join', HTMLElement),
  }
  const statusLine = part(root, '#menu-status', HTMLElement)

  const playHere = part(root, '#play-here', HTMLButtonElement)
  const openHost = part(root, '#open-host', HTMLButtonElement)
  const openJoin = part(root, '#open-join', HTMLButtonElement)
  const openSettings = part(root, '#open-settings', HTMLButtonElement)
  const rulesMore = part(root, '#rules-more', HTMLButtonElement)
  const legend = part(root, '#controls-legend', HTMLElement)
  const controlsEdit = part(root, '#controls-edit', HTMLButtonElement)

  const landPaint = part(root, '#land-paint', HTMLButtonElement)
  const landThumb = part(root, '#land-thumb', HTMLCanvasElement)
  // Made here rather than in index.html: the saved-land picker and the
  // caption naming the chosen land.
  // Beside the thumbnail: the name over the buttons, which wrap when narrow.
  const landName = doc.createElement('span')
  landName.className = 'land-name'
  const landSaved = doc.createElement('button')
  landSaved.type = 'button'
  landSaved.className = 'btn btn-small'
  landSaved.id = 'land-saved'
  landSaved.textContent = 'Saved…'
  landSaved.title = 'Pick one of your saved lands for the next match'
  const landSide = doc.createElement('div')
  landSide.className = 'land-side'
  const landButtons = doc.createElement('div')
  landButtons.className = 'land-buttons'
  landThumb.after(landSide)
  landButtons.append(landPaint, landSaved)
  landSide.append(landName, landButtons)

  const hostForm = part(root, '#host-form', HTMLFormElement)
  const hostName = part(root, '#host-name', HTMLInputElement)
  const hostPrivate = part(root, '#host-private', HTMLInputElement)
  const hostRules = part(root, '#host-rules', HTMLElement)
  const hostBack = part(root, '#host-back', HTMLButtonElement)
  const hostWaiting = part(root, '#host-waiting', HTMLElement)
  const hostCodeBox = part(root, '#host-code-box', HTMLElement)
  const hostCode = part(root, '#host-code', HTMLElement)
  const hostPublic = part(root, '#host-public', HTMLElement)
  const hostCancel = part(root, '#host-cancel', HTMLButtonElement)

  const lobbyList = part(root, '#lobby-list', HTMLUListElement)
  const lobbyEmpty = part(root, '#lobby-empty', HTMLElement)
  const joinRefresh = part(root, '#join-refresh', HTMLButtonElement)
  const codeForm = part(root, '#code-form', HTMLFormElement)
  const codeInput = part(root, '#join-code', HTMLInputElement)
  const joinBack = part(root, '#join-back', HTMLButtonElement)

  let screen: MenuScreen = 'home'
  let hosting = false

  hostName.value = randomName()

  // -- the rules panel, a view of the saved rules ------------------------------

  const radios = (name: string): HTMLInputElement[] => [
    ...root.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${name}"]`),
  ]

  /** Each group's "custom" note, made once beside its pills. */
  const customNotes = new Map<string, HTMLElement>()
  for (const seg of SEGS) {
    const first = radios(seg.name)[0]
    const group = first?.closest('.seg')
    if (!group) continue
    const note = doc.createElement('span')
    note.className = 'seg-custom'
    note.hidden = true
    group.append(note)
    customNotes.set(seg.name, note)
    for (const radio of radios(seg.name)) {
      radio.addEventListener('change', () => {
        if (!radio.checked) return
        const value = Number(radio.value)
        const patch = { [seg.key]: value } as Partial<Rules>
        if (seg.key === 'kin') {
          const { kin, health } = store.rules
          const fallback = DEFAULT_RULES.health
          if (kin === 0 && value > 0 && health === fallback) patch.health = KIN_LEADER_HEALTH
          if (kin > 0 && value === 0 && health === KIN_LEADER_HEALTH) patch.health = fallback
        }
        store.patchRules(patch)
      })
    }
  }

  function syncRules(): void {
    const rules = store.rules
    const free = rules.mode === MODE_FREE
    for (const seg of SEGS) {
      const value = rules[seg.key] as number
      let matched = false
      for (const radio of radios(seg.name)) {
        const on = Number(radio.value) === value
        radio.checked = on
        matched ||= on
        // Free-for-all is always two teams.
        if (seg.name === 'teams') radio.disabled = free
      }
      const note = customNotes.get(seg.name)
      if (note) {
        note.hidden = matched
        note.textContent = matched ? '' : `custom: ${seg.custom(value)}`
        note.title = matched ? '' : 'Set under Settings, Advanced rules.'
      }
    }
    root.querySelector('.seg-teams')?.classList.toggle('is-locked', free)
  }

  // -- the land -------------------------------------------------------------------

  let thumbOf: string | null = null

  function syncLand(): void {
    const painted = store.usePainted
    for (const radio of radios('land')) radio.checked = radio.value === (painted ? 'painted' : 'seed')
    const land = store.land
    landThumb.hidden = land === null
    landPaint.textContent = land === null ? 'Paint…' : 'Repaint…'
    const name = land === null ? '' : store.landFrom.name
    landName.hidden = name === ''
    landName.textContent = name
    landName.title = name
    landThumb.setAttribute('aria-label', name ? `The painted land: ${name}` : 'The painted land')
    if (land !== null && land !== thumbOf) {
      const bitmap = decodeLand(land)
      if (bitmap) drawLandThumbnail(landThumb, bitmap)
      thumbOf = land
    }
  }

  let painter: { close(): void } | null = null

  function paint(): void {
    if (painter) return
    const initial = store.land !== null ? decodeLand(store.land) : null
    const from = store.land !== null && store.landFrom.name ? { ...store.landFrom } : null
    painter = openLandEditor(doc, {
      initial,
      saved: from,
      onDone(land, saved) {
        painter = null
        const kept = store.setLand(encodeLand(land), saved)
        store.setUsePainted(true)
        if (kept) status(saved ? `“${saved.name}” is used for the next match.` : 'The painted land is used for the next match.')
        landPaint.focus()
      },
      onCancel() {
        painter = null
        // Picking "Painted" with nothing painted, then not painting: back to grown.
        if (store.land === null) store.setUsePainted(false)
        syncLand()
        landPaint.focus()
      },
    })
  }

  /** The saved-land picker: a land off the shelf, set as if it had just been painted. */
  function pickSaved(): void {
    if (painter) return
    painter = openLandPicker(doc, {
      currentId: store.usePainted ? store.landFrom.id : null,
      onPick(entry) {
        painter = null
        const kept = store.setLand(entry.document.land, { name: entry.name, id: entry.id })
        store.setUsePainted(true)
        if (kept) status(`“${entry.name}” is used for the next match.`)
        landSaved.focus()
      },
      onCancel() {
        painter = null
      },
      onPaint() {
        painter = null
        paint()
      },
    })
  }
  landSaved.addEventListener('click', pickSaved)

  for (const radio of radios('land')) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return
      if (radio.value === 'painted' && store.land === null) paint()
      else store.setUsePainted(radio.value === 'painted')
    })
  }
  landPaint.addEventListener('click', paint)

  // -- everything else ------------------------------------------------------------

  /** Play here's caption: who the CPU plays, if anybody. */
  const playCaption = playHere.querySelector('small')
  const playCaptionDefault = playCaption?.textContent ?? ''
  function syncPlayers(): void {
    if (!playCaption) return
    const { rules, teams, players } = store
    const cpu =
      rules.mode === MODE_FREE
        ? []
        : teams
            .slice(0, rules.teams)
            .map((team, index) => ({ team, level: players[index] ?? CPU_PERSON }))
            .filter((t) => t.level !== CPU_PERSON)
    playCaption.textContent =
      cpu.length === 0
        ? playCaptionDefault
        : cpu.length === rules.teams
          ? 'The CPU plays every team: sit back'
          : `Against the CPU: ${cpu.map((t) => `${t.team.name} (${levelOf(t.level).name.toLowerCase()})`).join(', ')}`
  }

  const unsubscribe = store.subscribe((what) => {
    if (what === 'rules' || what === 'teams') syncPlayers()
    if (what === 'rules') syncRules()
    if (what === 'land') syncLand()
    if (what === 'keys') renderLegend(legend, store.bindings)
    if (screen === 'host' && !hosting) hostRules.textContent = describeMatch(store.setup())
  })
  syncRules()
  syncLand()
  syncPlayers()
  renderLegend(legend, store.bindings)

  function status(text: string, kind: StatusKind = 'info'): void {
    statusLine.textContent = text
    statusLine.classList.toggle('is-error', kind === 'error')
    statusLine.classList.toggle('is-mismatch', kind === 'mismatch')
  }

  function setHosting(next: boolean): void {
    hosting = next
    hostForm.hidden = next
    hostWaiting.hidden = !next
    if (!next) hostCodeBox.hidden = true
  }

  function show(next: MenuScreen = 'home'): void {
    root.hidden = false
    screen = next
    for (const [name, element] of Object.entries(screens)) element.hidden = name !== next
    card.classList.toggle('is-narrow', next !== 'home')
    status('')
    if (next === 'home') {
      playHere.focus()
    } else if (next === 'host') {
      setHosting(false)
      hostRules.textContent = describeMatch(store.setup())
      hostName.focus()
      hostName.select()
    } else {
      lobbyList.replaceChildren()
      requestList()
      joinRefresh.focus()
    }
  }

  /** Ask again. Rows already shown stay until the answer replaces them. */
  function requestList(): void {
    if (lobbyList.childElementCount === 0) {
      lobbyEmpty.hidden = false
      lobbyEmpty.textContent = 'Looking for games…'
    }
    actions.list()
  }

  /** The home button a lobby screen was opened from, which "back" returns focus to. */
  let returnTo = playHere

  function back(): void {
    if (screen === 'host' && hosting) {
      cancelHosting()
      return
    }
    if (screen === 'join') actions.leaveLobby()
    show('home')
    returnTo.focus()
  }

  function cancelHosting(): void {
    actions.cancelHost()
    setHosting(false)
    status('')
    hostName.focus()
  }

  playHere.addEventListener('click', () => actions.playHere())
  openHost.addEventListener('click', () => {
    returnTo = openHost
    show('host')
  })
  openJoin.addEventListener('click', () => {
    returnTo = openJoin
    show('join')
  })
  openSettings.addEventListener('click', () => actions.openSettings(openSettings))
  rulesMore.addEventListener('click', () => actions.openSettings(rulesMore, 'rules'))
  controlsEdit.addEventListener('click', () => actions.openSettings(controlsEdit, 'controls'))

  hostForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const name = hostName.value.trim() || randomName()
    hostName.value = name
    const isPrivate = hostPrivate.checked
    actions.host({ name, private: isPrivate })
    setHosting(true)
    hostPublic.hidden = isPrivate
    hostCancel.focus()
  })
  hostBack.addEventListener('click', back)
  hostCancel.addEventListener('click', cancelHosting)

  joinRefresh.addEventListener('click', requestList)
  codeForm.addEventListener('submit', (event) => {
    event.preventDefault()
    actions.joinByCode(codeInput.value)
  })
  joinBack.addEventListener('click', back)

  // Esc is "back" on the lobby screens. Stopped here so it never also reaches
  // the game's own Esc (pause), which listens further out, on the window.
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || root.hidden || screen === 'home') return
    event.stopPropagation()
    back()
  }
  doc.addEventListener('keydown', onKey)

  return {
    get visible() {
      return !root.hidden
    },
    get screen() {
      return screen
    },
    show,
    hide() {
      root.hidden = true
      painter?.close()
      painter = null
    },
    status,

    lobbies(joinable, others) {
      const rows = joinable.map((lobby) => {
        const button = doc.createElement('button')
        button.type = 'button'
        button.className = 'lobby-row'
        const name = doc.createElement('span')
        name.textContent = lobby.name || 'A player'
        const level = doc.createElement('small')
        level.textContent = lobby.levelName
        button.append(name, level)
        button.addEventListener('click', () => {
          status(`Joining ${name.textContent}…`)
          actions.join(lobby.id)
        })
        const item = doc.createElement('li')
        item.append(button)
        return item
      })
      lobbyList.replaceChildren(...rows)
      lobbyEmpty.hidden = rows.length > 0
      if (rows.length === 0) {
        // Honest about why it is empty, including games it filtered out.
        const elsewhere =
          others > 0 ? ` (${others} other game${others === 1 ? '' : 's'} on this server can't be joined from this version.)` : ''
        lobbyEmpty.textContent = `Nobody is hosting Burrow Brawl right now. Host one yourself, or ask a friend for a code.${elsewhere}`
      }
    },

    setCode(code) {
      if (!hosting) return
      hostCodeBox.hidden = code === null
      if (code !== null) hostCode.textContent = code
    },

    hostingStopped() {
      if (hosting) setHosting(false)
    },

    destroy() {
      unsubscribe()
      doc.removeEventListener('keydown', onKey)
    },
  }
}
