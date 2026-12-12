// THE OVERLAYS over a match: pause, game over, notices, and two quiet lines.
//
//   pause   — Resume / Settings / Leave match. Also how "paused by the other player" shows.
//   over    — who won, Play again / Menu.
//   notice  — what the session says must not pass silently: the other player
//             left, the two games no longer match. Buttons are per notice.
//   banner  — a line that stays up while it is true ("Connection lost").
//   toast   — a line that comes and goes ("Sound off").
//
// The first three are modal: while one is up, the keyboard belongs to it and
// not to the match (`blocking`), Tab stays inside it, and Esc means what it
// says on the dialog rather than "pause".

import { part, trapTab } from './dom.js'

export interface OverlayActions {
  resume(): void
  /** Pause's "Leave match". */
  leave(): void
  /** Game over's "Play again". */
  again(): void
  /** Game over's "Menu". */
  menu(): void
  /** Pause's "Settings": the dialog opens over the pause card, and gives focus back to `opener`. */
  settings(opener: HTMLElement): void
}

export interface OverlayParts {
  pause: HTMLElement
  over: HTMLElement
  notice: HTMLElement
  banner: HTMLElement
  toast: HTMLElement
}

export interface GameOver {
  title: string
  /** The title's colour: the winning team's. Null for a draw. */
  color: string | null
  detail: string
}

export interface NoticeButton {
  label: string
  run(): void
}

export interface Notice {
  title: string
  detail: string
  primary: NoticeButton
  /** Also what Esc does. Without one, Esc does nothing: the notice must be read. */
  secondary?: NoticeButton
}

export interface Overlays {
  /** A modal overlay is up, so keys go to it rather than to the match. */
  readonly blocking: boolean
  readonly pauseOpen: boolean
  showPause(title: string, detail: string): void
  hidePause(): void
  showOver(result: GameOver): void
  /** After an online "Play again": say what is happening, and stop a second press. */
  overWaiting(text: string): void
  hideOver(): void
  showNotice(notice: Notice): void
  hideNotice(): void
  banner(text: string | null): void
  toast(text: string): void
  hideAll(): void
  destroy(): void
}

const TOAST_MS = 2200
/**
 * The game-over card arrives while a hand may still be on the keyboard, and a
 * held Enter auto-repeats. Focusing "Play again" at once would let that repeat
 * press it, so focus lands a moment later.
 */
const OVER_FOCUS_DELAY_MS = 400

export function createOverlays(parts: OverlayParts, actions: OverlayActions): Overlays {
  const doc = parts.pause.ownerDocument
  const win = doc.defaultView ?? window

  const pauseTitle = part(parts.pause, '#pause-title', HTMLElement)
  const pauseDetail = part(parts.pause, '#pause-detail', HTMLElement)
  const pauseResume = part(parts.pause, '#pause-resume', HTMLButtonElement)
  const pauseLeave = part(parts.pause, '#pause-leave', HTMLButtonElement)
  const pauseSettings = part(parts.pause, '#pause-settings', HTMLButtonElement)

  const overTitle = part(parts.over, '#over-title', HTMLElement)
  const overDetail = part(parts.over, '#over-detail', HTMLElement)
  const overAgain = part(parts.over, '#over-again', HTMLButtonElement)
  const overMenu = part(parts.over, '#over-menu', HTMLButtonElement)

  const noticeTitle = part(parts.notice, '#notice-title', HTMLElement)
  const noticeDetail = part(parts.notice, '#notice-detail', HTMLElement)
  const noticePrimary = part(parts.notice, '#notice-primary', HTMLButtonElement)
  const noticeSecondary = part(parts.notice, '#notice-secondary', HTMLButtonElement)

  let notice: Notice | null = null
  let toastTimer = 0
  let focusTimer = 0

  pauseResume.addEventListener('click', () => actions.resume())
  pauseLeave.addEventListener('click', () => actions.leave())
  pauseSettings.addEventListener('click', () => actions.settings(pauseSettings))
  overAgain.addEventListener('click', () => actions.again())
  overMenu.addEventListener('click', () => actions.menu())
  noticePrimary.addEventListener('click', () => notice?.primary.run())
  noticeSecondary.addEventListener('click', () => notice?.secondary?.run())

  /** The modal on top, in the order they stack on the page. */
  const top = (): HTMLElement | null =>
    !parts.notice.hidden ? parts.notice : !parts.over.hidden ? parts.over : !parts.pause.hidden ? parts.pause : null

  // On the document, which hears a key before the window does; createInput
  // listens on the window. Stopping Esc here is what keeps a dialog's Esc from
  // also arriving at the match as "pause" the moment the dialog has closed.
  const onKey = (event: KeyboardEvent): void => {
    const modal = top()
    if (!modal) return
    if (event.key === 'Tab') {
      trapTab(modal, event)
      return
    }
    if (event.key !== 'Escape') return
    event.stopPropagation()
    if (modal === parts.notice) notice?.secondary?.run()
    else if (modal === parts.pause) actions.resume()
  }
  doc.addEventListener('keydown', onKey)

  function hidePause(): void {
    parts.pause.hidden = true
  }

  function hideOver(): void {
    win.clearTimeout(focusTimer)
    parts.over.hidden = true
    overAgain.disabled = false
  }

  function hideNotice(): void {
    parts.notice.hidden = true
    notice = null
  }

  function banner(text: string | null): void {
    parts.banner.hidden = text === null
    if (text !== null) parts.banner.textContent = text
  }

  return {
    get blocking() {
      return top() !== null
    },
    get pauseOpen() {
      return !parts.pause.hidden
    },

    showPause(title, detail) {
      pauseTitle.textContent = title
      pauseDetail.textContent = detail
      parts.pause.hidden = false
      // Not from under a notice or the game-over card that is still on top.
      if (top() === parts.pause) pauseResume.focus()
    },
    hidePause,

    showOver({ title, color, detail }) {
      overTitle.textContent = title
      overTitle.style.color = color ?? ''
      overDetail.textContent = detail
      overAgain.disabled = false
      parts.over.hidden = false
      win.clearTimeout(focusTimer)
      focusTimer = win.setTimeout(() => {
        if (top() === parts.over) overAgain.focus()
      }, OVER_FOCUS_DELAY_MS)
    },
    overWaiting(text) {
      overDetail.textContent = text
      overAgain.disabled = true
      overMenu.focus()
    },
    hideOver,

    showNotice(next) {
      notice = next
      noticeTitle.textContent = next.title
      noticeDetail.textContent = next.detail
      noticePrimary.textContent = next.primary.label
      noticeSecondary.hidden = !next.secondary
      noticeSecondary.textContent = next.secondary?.label ?? ''
      parts.notice.hidden = false
      noticePrimary.focus()
    },
    hideNotice,

    banner,

    toast(text) {
      parts.toast.textContent = text
      parts.toast.classList.add('is-on')
      win.clearTimeout(toastTimer)
      toastTimer = win.setTimeout(() => parts.toast.classList.remove('is-on'), TOAST_MS)
    },

    hideAll() {
      hidePause()
      hideOver()
      hideNotice()
      banner(null)
    },

    destroy() {
      doc.removeEventListener('keydown', onKey)
      win.clearTimeout(toastTimer)
      win.clearTimeout(focusTimer)
    },
  }
}
