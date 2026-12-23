// THE MENU: the rules, the ways to play, and the online lobby.
//
// Three screens of one clay set (index.html, #menu; the look is ./menu.css):
// home, host and join. It comes after the title screen (./title.ts). This
// module only shows them and reports what was chosen; the shell decides what
// that means (src/main.ts), and the session does the talking (src/net).
//
// The rules slab on the home screen is a short view of the saved settings
// (src/ui/store.ts): its picks and steppers write there, and it re-shows
// itself whenever they change, the settings dialog's Advanced rules included.
// A stepper steps through its own short list (COUNTS) but shows any value, so
// one set in Advanced that the list lacks is shown as it is, marked, and the
// arrows go on to the listed values either side of it.
//
// The diorama over the slab shows the kind of land the next match is on:
// grown from the seed, or painted. Controls opens a card of the keys.
//
// Every control here is a real button, radio or field, so the menus work from
// a keyboard with nothing extra: Tab moves, Enter and Space press, arrows move
// within a pick, Esc goes back a screen (and from home, to the title).

import type { CoopLobby } from '@ccllc/coop'
import { CPU_PERSON, levelOf } from '../cpu/index.js'
import type { StatusKind } from '../net/session.js'
import { describeSetup, type MatchSetup } from '../setup.js'
import { DEFAULT_RULES, FORTS_OFF, FORTS_ON, MIRROR_OFF, MIRROR_ON, MODE_FREE, PLACING_RANDOM, PLACING_TURNS, decodeLand, encodeLand, growLand, type Rules } from '../sim/index.js'
import { part } from './dom.js'
import { drawLandThumbnail, openLandEditor } from './landEditor.js'
import { openLandPicker } from './landPicker.js'
import { renderLegend } from './legend.js'
import type { SettingsPage } from './settings.js'
import type { SettingsStore } from './store.js'
import './clay.css'
import './menu.css'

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
  openSettings(opener: HTMLElement, tab?: SettingsPage): void
  /** Back to the title screen. */
  title(): void
}

export interface Menu {
  readonly visible: boolean
  readonly screen: MenuScreen
  /** On the home screen with nothing open over it: Esc may leave for the title. */
  readonly atRest: boolean
  show(screen?: MenuScreen): void
  hide(): void
  /**
   * Start fetching the menu's pictures now, rather than when it first shows.
   * They are lazy in index.html so they do not hold up the title screen's own
   * painting; call this once that has loaded.
   */
  preload(): void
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

/** A stepper on the rules slab: its rule, the values its arrows step through, and how a value reads. */
interface Count {
  key: keyof Rules
  label: string
  values: readonly number[]
  show(value: number): string
  fewer: string
  more: string
  /** What the label says when pointed at, if anything. */
  hint?: string
}

/** What each goal is called on the home screen's stepper (`Rules.goal`). */
const GOAL_NAMES: readonly string[] = ['Last standing', 'Hold the Hill', 'Truffle hunt', 'Guard the Queen']

const COUNTS: readonly Count[] = [
  {
    key: 'goal',
    label: 'To win',
    values: [0, 1, 2, 3],
    show: (v) => GOAL_NAMES[v] ?? String(v),
    fewer: 'The goal before',
    more: 'The next goal',
    hint: 'Last standing: the last team with moles left wins. Hold the Hill: be alone on the glowing patch as turns end. Truffle hunt: dig out the most truffles. Guard the Queen: lose her and your team is out.',
  },
  { key: 'teams', label: 'Teams', values: [2, 3, 4], show: String, fewer: 'Fewer teams', more: 'More teams' },
  {
    key: 'crittersPerTeam',
    label: 'Moles per team',
    values: [2, 3, 4, 5, 6],
    show: String,
    fewer: 'Fewer moles per team',
    more: 'More moles per team',
  },
  {
    key: 'turnSeconds',
    label: 'Turn length',
    values: [20, 30, 45, 60],
    show: (v) => `${v} s`,
    fewer: 'Shorter turns',
    more: 'Longer turns',
  },
  { key: 'health', label: 'Health', values: [50, 100, 150, 200, 400], show: String, fewer: 'Less health', more: 'More health' },
  {
    key: 'kin',
    label: 'Kin per team',
    values: [0, 2, 3, 4, 5, 6],
    show: (v) => (v === 0 ? 'None' : String(v)),
    fewer: 'Fewer kin',
    more: 'More kin',
    hint: 'Moles of each team scattered over the land that never take a turn. Lose them all, or your playing moles, and you are out.',
  },
]

/** The value a stepper's arrow goes to from `value`, or null at the end of its list. */
export function stepCount(values: readonly number[], value: number, delta: -1 | 1): number | null {
  if (delta > 0) return values.find((v) => v > value) ?? null
  for (let i = values.length - 1; i >= 0; i--) if (values[i]! < value) return values[i]!
  return null
}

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
  const openControls = part(root, '#open-controls', HTMLButtonElement)
  const controlsCard = part(root, '#menu-controls', HTMLDialogElement)
  const controlsClose = part(root, '#menu-controls-close', HTMLButtonElement)
  const legend = part(root, '#controls-legend', HTMLElement)
  const controlsEdit = part(root, '#controls-edit', HTMLButtonElement)
  const titleButton = part(root, '#menu-title', HTMLButtonElement)
  const countsBox = part(root, '#menu-counts', HTMLElement)
  const placing = part(root, '#menu-placing', HTMLInputElement)
  const mirrored = part(root, '#menu-mirrored', HTMLInputElement)
  const terrainGrown = part(root, '#menu-terrain-grown', HTMLImageElement)
  const terrainPainted = part(root, '#menu-terrain-painted', HTMLImageElement)

  const landPaint = part(root, '#land-paint', HTMLButtonElement)
  const landThumb = part(root, '#land-thumb', HTMLCanvasElement)
  // Made here rather than in index.html: the saved-land picker and the
  // caption naming the chosen land.
  // Beside the thumbnail: the name over the buttons, which wrap when narrow.
  const landName = doc.createElement('span')
  landName.className = 'land-name'
  const landSaved = doc.createElement('button')
  landSaved.type = 'button'
  landSaved.className = 'clay clay-mint menu-small'
  landSaved.id = 'land-saved'
  landSaved.textContent = 'Saved…'
  landSaved.title = 'Pick one of your saved lands for the next match'
  const landRegrow = doc.createElement('button')
  landRegrow.type = 'button'
  landRegrow.className = 'clay clay-mint menu-small'
  landRegrow.id = 'land-regrow'
  landRegrow.textContent = 'Regenerate'
  landRegrow.title = 'Grow a different land for the next match (mirrored, if Mirrored is on)'
  const landSide = doc.createElement('div')
  landSide.className = 'land-side'
  const landButtons = doc.createElement('div')
  landButtons.className = 'land-buttons'
  landThumb.after(landSide)
  landButtons.append(landRegrow, landPaint, landSaved)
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

  // -- the rules slab, a view of the saved rules ------------------------------

  const radios = (name: string): HTMLInputElement[] => [
    ...root.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${name}"]`),
  ]

  for (const radio of radios('mode')) {
    radio.addEventListener('change', () => {
      if (radio.checked) store.patchRules({ mode: Number(radio.value) })
    })
  }

  placing.addEventListener('change', () => {
    store.patchRules({ placing: placing.checked ? PLACING_TURNS : PLACING_RANDOM })
  })

  mirrored.addEventListener('change', () => {
    store.patchRules({ mirrored: mirrored.checked ? MIRROR_ON : MIRROR_OFF })
  })

  /** Write a stepper's rule. Kin also carry health with them: see KIN_LEADER_HEALTH. */
  function setCount(count: Count, value: number): void {
    const patch = { [count.key]: value } as Partial<Rules>
    if (count.key === 'kin') {
      const { kin, health } = store.rules
      const fallback = DEFAULT_RULES.health
      if (kin === 0 && value > 0 && health === fallback) patch.health = KIN_LEADER_HEALTH
      if (kin > 0 && value === 0 && health === KIN_LEADER_HEALTH) patch.health = fallback
    }
    store.patchRules(patch)
  }

  interface Stepper {
    count: Count
    row: HTMLElement
    output: HTMLOutputElement
    fewer: HTMLButtonElement
    more: HTMLButtonElement
  }

  const steppers: Stepper[] = COUNTS.map((count) => {
    const row = doc.createElement('div')
    row.className = `menu-count menu-count-${count.key}`
    const label = doc.createElement('span')
    label.id = `count-${count.key}`
    label.textContent = count.label
    if (count.hint) label.title = count.hint
    const group = doc.createElement('div')
    group.className = 'menu-stepper'
    group.setAttribute('role', 'group')
    group.setAttribute('aria-labelledby', label.id)
    const arrow = (delta: -1 | 1, text: string, name: string): HTMLButtonElement => {
      const button = doc.createElement('button')
      button.type = 'button'
      button.textContent = text
      button.setAttribute('aria-label', name)
      button.addEventListener('click', () => {
        const next = stepCount(count.values, store.rules[count.key] as number, delta)
        if (next === null) return
        setCount(count, next)
        bump(output)
        // At the end of the list this arrow is off now: keep focus in the group.
        if (button.disabled) (delta > 0 ? fewer : more).focus()
      })
      return button
    }
    const output = doc.createElement('output')
    output.setAttribute('aria-live', 'polite')
    const fewer = arrow(-1, '‹', count.fewer)
    const more = arrow(1, '›', count.more)
    group.append(fewer, output, more)
    row.append(label, group)
    countsBox.append(row)
    if (count.key === 'teams') {
      // Right under the count: the teams themselves, in a window of their own.
      const teamsRow = doc.createElement('div')
      teamsRow.className = 'menu-count menu-teams'
      const edit = doc.createElement('button')
      edit.type = 'button'
      edit.id = 'open-teams'
      edit.className = 'clay clay-mint menu-small'
      edit.textContent = 'Edit teams…'
      edit.title = 'Name each team and its moles, pick its colour, and choose who plays it: a person or the CPU'
      edit.addEventListener('click', () => actions.openSettings(edit, 'teams'))
      teamsRow.append(edit)
      countsBox.append(teamsRow)
    }
    return { count, row, output, fewer, more }
  })

  function bump(element: HTMLElement): void {
    element.classList.remove('bump')
    void element.offsetWidth
    element.classList.add('bump')
  }

  function syncRules(): void {
    const rules = store.rules
    const free = rules.mode === MODE_FREE
    for (const radio of radios('mode')) radio.checked = Number(radio.value) === rules.mode
    placing.checked = rules.placing === PLACING_TURNS
    mirrored.checked = rules.mirrored === MIRROR_ON
    syncLandChoice()
    syncThumb()
    for (const { count, row, output, fewer, more } of steppers) {
      const value = rules[count.key] as number
      // Free-for-all is always two teams, and has no turns to time.
      const off = free && (count.key === 'teams' || count.key === 'turnSeconds')
      const custom = !count.values.includes(value)
      output.value = off && count.key === 'turnSeconds' ? '—' : count.show(value)
      row.classList.toggle('is-off', off)
      row.classList.toggle('is-custom', custom && !off)
      output.title = custom && !off ? 'Set under Settings, Advanced rules.' : ''
      fewer.disabled = off || stepCount(count.values, value, -1) === null
      more.disabled = off || stepCount(count.values, value, 1) === null
    }
  }

  // -- the land -------------------------------------------------------------------

  /** What the thumbnail shows now: the painted text, or the grown land's seed and shape. */
  let thumbOf: string | null = null

  function syncLand(): void {
    const painted = store.usePainted
    syncLandChoice()
    terrainGrown.classList.toggle('is-current', !painted)
    terrainPainted.classList.toggle('is-current', painted)
    const land = store.land
    landPaint.textContent = land === null ? 'Paint…' : 'Repaint…'
    const name = painted ? store.landFrom.name : ''
    landName.hidden = name === ''
    landName.textContent = name
    landName.title = name
    landRegrow.hidden = painted
    syncThumb()
  }

  /**
   * The thumbnail is the land the next match is on: the painted land, or the
   * grown land as the rules grow it (hills or forts, mirrored or not, a fort
   * per team), from the store's land seed. Regrown only when one of those
   * changes.
   */
  function syncThumb(): void {
    const land = store.land
    if (store.usePainted && land !== null) {
      landThumb.setAttribute('aria-label', store.landFrom.name ? `The painted land: ${store.landFrom.name}` : 'The painted land')
      if (land === thumbOf) return
      const bitmap = decodeLand(land)
      if (bitmap) drawLandThumbnail(landThumb, bitmap)
      thumbOf = land
      return
    }
    const rules = store.rules
    const forts = rules.forts === FORTS_ON
    const mirror = rules.mirrored === MIRROR_ON
    landThumb.setAttribute('aria-label', `The grown land for the next match${forts ? ', forts' : ''}${mirror ? ', mirrored' : ''}`)
    const key = `grown:${store.landSeed}:${forts ? rules.teams : 0}:${mirror}`
    if (key === thumbOf) return
    drawLandThumbnail(landThumb, grownLand())
    thumbOf = key
  }

  /** The grown land the next match is on, as the rules grow it: what the preview shows. */
  function grownLand(): Uint8Array {
    const rules = store.rules
    return growLand(store.landSeed, rules.teams, rules.forts === FORTS_ON, rules.mirrored === MIRROR_ON)
  }

  landRegrow.addEventListener('click', () => store.regenerateLand())

  let painter: { close(): void } | null = null

  function paint(): void {
    if (painter) return
    // The painted land to repaint, or else the grown land the preview shows.
    const initial = store.land !== null ? decodeLand(store.land) : grownLand()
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

  /** The land radios: painted land, else forts or hills by the rules. */
  function syncLandChoice(): void {
    const choice = store.usePainted ? 'painted' : store.rules.forts === FORTS_ON ? 'forts' : 'seed'
    for (const radio of radios('land')) radio.checked = radio.value === choice
  }

  for (const radio of radios('land')) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return
      if (radio.value === 'painted') {
        if (store.land === null) paint()
        else store.setUsePainted(true)
        return
      }
      // Grown land: hills and caves, or forts.
      store.patchRules({ forts: radio.value === 'forts' ? FORTS_ON : FORTS_OFF })
      store.setUsePainted(false)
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
    const arriving = root.hidden
    root.hidden = false
    screen = next
    for (const [name, element] of Object.entries(screens)) element.hidden = name !== next
    card.classList.toggle('is-narrow', next !== 'home')
    titleButton.hidden = next !== 'home'
    if (arriving) {
      card.classList.remove('is-arriving')
      void card.offsetWidth
      card.classList.add('is-arriving')
    }
    status('')
    // From the top, the logo first, even where the board is taller than the window.
    if (arriving) root.scrollTop = 0
    if (next === 'home') {
      playHere.focus({ preventScroll: true })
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
  titleButton.addEventListener('click', () => actions.title())
  card.addEventListener('animationend', (event) => {
    if (event.target === card) card.classList.remove('is-arriving')
  })

  // The Controls card: the keys as they are bound now, and the way to change them.
  openControls.addEventListener('click', () => {
    renderLegend(legend, store.bindings)
    controlsCard.showModal()
  })
  controlsClose.addEventListener('click', () => controlsCard.close())
  controlsCard.addEventListener('click', (event) => {
    // A click on the backdrop lands on the dialog itself, outside its box.
    if (event.target !== controlsCard) return
    const box = controlsCard.getBoundingClientRect()
    const inside =
      event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
    if (!inside) controlsCard.close()
  })
  controlsCard.addEventListener('close', () => {
    if (!root.hidden) openControls.focus({ preventScroll: true })
  })
  controlsEdit.addEventListener('click', () => {
    controlsCard.close()
    actions.openSettings(openControls, 'controls')
  })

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
    get atRest() {
      return !root.hidden && screen === 'home' && !controlsCard.open && painter === null
    },
    show,
    preload() {
      for (const image of root.querySelectorAll('img')) image.loading = 'eager'
    },
    hide() {
      if (controlsCard.open) controlsCard.close()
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
