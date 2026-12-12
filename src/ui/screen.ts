// THE SCREEN: fullscreen, and a frames-per-second counter.
//
// Neither is game input, and both are wanted from the menu as much as from a
// match, so their keys are heard here, on the page, rather than through the
// match's controls (which only own the keyboard while a match is live).
//
//   F11  fullscreen on and off. The page asks for it itself (the Fullscreen
//        API on the whole document, so menus and dialogs come along), and
//        stops the browser's own F11 where the browser lets it.
//   F2   the FPS counter on and off. Remembered between visits.
//
// The corner button does the same as F11, for a mouse or a touch screen.

export interface ScreenControls {
  /** Count one drawn frame. Call from every animation frame. */
  frame(now: number): void
  toggleFullscreen(): void
  toggleFps(): boolean
  destroy(): void
}

export interface ScreenParts {
  /** The corner button: fullscreen on and off. */
  fullscreenButton: HTMLButtonElement
  /** Where the frame rate is written. */
  fps: HTMLElement
}

const FPS_KEY = 'burrow-brawl.fps'
/** How often the counter is rewritten. Shorter windows only make it flicker. */
const WINDOW_MS = 500

function storedFps(): boolean {
  try {
    return localStorage.getItem(FPS_KEY) === '1'
  } catch {
    return false
  }
}

function storeFps(on: boolean): void {
  try {
    localStorage.setItem(FPS_KEY, on ? '1' : '0')
  } catch {
    // Private windows may refuse storage; the counter just will not be remembered.
  }
}

function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function createScreen(
  doc: Document,
  parts: ScreenParts,
  on: { toast(text: string): void; refocus(): void },
): ScreenControls {
  const win = doc.defaultView ?? window
  const root = doc.documentElement
  let fpsOn = storedFps()
  parts.fps.hidden = !fpsOn

  let windowStart = -1
  let frames = 0
  let shown = ''

  const supported = typeof root.requestFullscreen === 'function' && doc.fullscreenEnabled !== false
  if (!supported) parts.fullscreenButton.hidden = true

  const isFull = (): boolean => doc.fullscreenElement !== null

  function syncButton(): void {
    const full = isFull()
    parts.fullscreenButton.setAttribute('aria-pressed', String(full))
    parts.fullscreenButton.title = full ? 'Leave fullscreen (F11)' : 'Fullscreen (F11)'
    parts.fullscreenButton.classList.toggle('is-full', full)
  }

  function toggleFullscreen(): void {
    if (!supported) {
      on.toast('Fullscreen is not available here')
      return
    }
    const request = isFull() ? doc.exitFullscreen() : root.requestFullscreen({ navigationUI: 'hide' })
    request.catch(() => on.toast('The browser said no to fullscreen'))
  }

  function toggleFps(): boolean {
    fpsOn = !fpsOn
    storeFps(fpsOn)
    parts.fps.hidden = !fpsOn
    windowStart = -1
    return fpsOn
  }

  const onKey = (event: KeyboardEvent): void => {
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey || isTextField(event.target)) return
    if (event.code === 'F11') {
      event.preventDefault()
      toggleFullscreen()
    } else if (event.code === 'F2') {
      event.preventDefault()
      on.toast(toggleFps() ? 'FPS counter on' : 'FPS counter off')
    }
  }

  const onClick = (): void => {
    toggleFullscreen()
    // A focused button would answer Enter and Space, which are game keys.
    parts.fullscreenButton.blur()
    on.refocus()
  }

  win.addEventListener('keydown', onKey)
  parts.fullscreenButton.addEventListener('click', onClick)
  doc.addEventListener('fullscreenchange', syncButton)
  syncButton()

  return {
    frame(now) {
      if (!fpsOn) return
      if (windowStart < 0) {
        windowStart = now
        frames = 0
        return
      }
      frames += 1
      const elapsed = now - windowStart
      if (elapsed < WINDOW_MS) return
      const text = `${Math.round((frames * 1000) / elapsed)} FPS`
      if (text !== shown) {
        shown = text
        parts.fps.textContent = text
      }
      windowStart = now
      frames = 0
    },
    toggleFullscreen,
    toggleFps,
    destroy() {
      win.removeEventListener('keydown', onKey)
      parts.fullscreenButton.removeEventListener('click', onClick)
      doc.removeEventListener('fullscreenchange', syncButton)
    },
  }
}
