// THE MENU: the title card, the rules, and the online lobby.
//
// Three screens of one card (index.html, #menu): home, host and join. This
// module only shows them and reports what was chosen; the shell decides what
// that means (src/main.ts), and the session does the talking (src/net).
//
// Every control here is a real button, radio or field, so the menus work from
// a keyboard with nothing extra: Tab moves, Enter and Space press, arrows move
// within a rules group, Esc goes back a screen.

import type { CoopLobby } from '@ccllc/coop'
import type { StatusKind } from '../net/session.js'
import { DEFAULT_RULES, MODE_FREE, normalizeRules, type Rules } from '../sim/index.js'
import { part } from './dom.js'

export type MenuScreen = 'home' | 'host' | 'join'

export interface HostChoice {
  name: string
  private: boolean
  rules: Rules
}

export interface MenuActions {
  playHere(rules: Rules): void
  host(choice: HostChoice): void
  /** Take the lobby down again. */
  cancelHost(): void
  /** Ask for the list of open games; it arrives through `lobbies`. */
  list(): void
  join(id: string): void
  joinByCode(code: string): void
  /** The join screen was left: close the connection it opened. */
  leaveLobby(): void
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

export function createMenu(root: HTMLElement, actions: MenuActions): Menu {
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

  function readRules(): Rules {
    const pick = (group: string, fallback: number): number => {
      const checked = root.querySelector<HTMLInputElement>(`input[name="${group}"]:checked`)
      const value = checked ? Number(checked.value) : Number.NaN
      return Number.isFinite(value) ? value : fallback
    }
    // Clamped by the simulation's own rule, the same one the joiner applies to
    // the payload, so what is shown here is what both machines play.
    return normalizeRules({
      crittersPerTeam: pick('moles', DEFAULT_RULES.crittersPerTeam),
      turnSeconds: pick('turn', DEFAULT_RULES.turnSeconds),
      health: pick('health', DEFAULT_RULES.health),
      mode: pick('mode', DEFAULT_RULES.mode),
    })
  }

  const describe = (rules: Rules): string =>
    rules.mode === MODE_FREE
      ? `free-for-all, ${rules.crittersPerTeam} moles a side, ${rules.health} health`
      : `${rules.crittersPerTeam} moles a side, ${rules.turnSeconds} s turns, ${rules.health} health`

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
      hostRules.textContent = describe(readRules())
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

  playHere.addEventListener('click', () => actions.playHere(readRules()))
  openHost.addEventListener('click', () => {
    returnTo = openHost
    show('host')
  })
  openJoin.addEventListener('click', () => {
    returnTo = openJoin
    show('join')
  })

  hostForm.addEventListener('submit', (event) => {
    event.preventDefault()
    const name = hostName.value.trim() || randomName()
    hostName.value = name
    const isPrivate = hostPrivate.checked
    actions.host({ name, private: isPrivate, rules: readRules() })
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
      doc.removeEventListener('keydown', onKey)
    },
  }
}
