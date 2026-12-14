// THE TITLE SCREEN: what the game opens on, before the menu.
//
// A painted clay diorama (its pictures and look are ./title.css and
// ./clay/) and one button. Enter, Space, a click or a tap goes on to the
// menu: soil crumbs fly off the button, the scene falls away, and `enter` is
// called, which shows the menu. Esc on the menu's first page comes back here
// (main.ts asks `canReturn` whether the page is there and nothing is open).
//
// Nothing steps while it is up. It is the first thing that can be clicked,
// so its press is also what lets the browser start the sound.

import './clay.css'
import './title.css'

export interface Title {
  readonly visible: boolean
  show(): void
  hide(): void
  destroy(): void
}

export interface TitleActions {
  /** Pressed: put up the menu. The title has already gone. */
  enter(): void
  /** May Esc come back to the title now? */
  canReturn(): boolean
  /** Esc is coming back: take the menu down. */
  leaveMenu(): void
}

/** How long the scene takes to fall away before the menu shows. */
const LEAVE_MS = 265

export function createTitle(root: HTMLElement, actions: TitleActions): Title {
  const doc = root.ownerDocument
  const win = doc.defaultView ?? window
  const button = root.querySelector<HTMLButtonElement>('.title-enter')
  const dust = root.querySelector<HTMLElement>('.title-dust')
  if (!button || !dust) throw new Error('The title screen is missing its button')
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)')
  const still = (): boolean => reducedMotion.matches

  let leaving = 0
  /** The key that went on to the menu, until it comes up: held, it would repeat into the menu. */
  let held: string | null = null

  function replay(element: HTMLElement, style: string): void {
    element.classList.remove(style)
    void element.offsetWidth
    element.classList.add(style)
    element.addEventListener('animationend', () => element.classList.remove(style), { once: true })
  }

  /** A handful of crumbs from the button's foot, `x`/`y` in percent of the scene. */
  function crumbs(x: number, y: number): void {
    if (still()) return
    for (let i = 0; i < 12; i++) {
      const crumb = doc.createElement('i')
      const angle = Math.PI * (1 + i / 11)
      const distance = 36 + ((i * 17) % 89)
      crumb.className = 'title-crumb'
      crumb.style.cssText =
        `left:${x}%;top:${y}%;--size:${5 + (i % 6)}px;` +
        `--dx:${Math.cos(angle) * distance}px;--dy:${Math.sin(angle) * distance}px`
      dust!.append(crumb)
      crumb.addEventListener('animationend', () => crumb.remove(), { once: true })
    }
  }

  function show(): void {
    win.clearTimeout(leaving)
    leaving = 0
    root.classList.remove('is-leaving')
    root.hidden = false
    root.inert = false
    if (!still()) replay(root, 'is-arriving')
    button!.focus({ preventScroll: true })
  }

  function hide(): void {
    win.clearTimeout(leaving)
    leaving = 0
    root.classList.remove('is-leaving')
    root.hidden = true
  }

  function go(): void {
    if (root.hidden || leaving) return
    crumbs(50, 91)
    root.inert = true
    if (still()) {
      hide()
      actions.enter()
      return
    }
    replay(root, 'is-leaving')
    leaving = win.setTimeout(() => {
      hide()
      actions.enter()
    }, LEAVE_MS)
  }

  const onClick = (): void => go()
  // On the window, bubbling: the menu stops Esc on its lobby pages and
  // Settings and the land painter stop theirs, so none of those arrive here.
  const onKey = (event: KeyboardEvent): void => {
    if (held !== null && event.code === held) {
      if (event.repeat) event.preventDefault()
      return
    }
    if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return
    if (!root.hidden) {
      if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Space') {
        // Kept from the button too, which would otherwise click on its own.
        event.preventDefault()
        if (!event.repeat && !leaving) {
          held = event.code
          go()
        }
      }
      return
    }
    if (event.key === 'Escape' && !event.repeat && actions.canReturn()) {
      event.preventDefault()
      actions.leaveMenu()
      show()
    }
  }
  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === held) held = null
  }
  const onBlur = (): void => {
    held = null
  }
  button.addEventListener('click', onClick)
  win.addEventListener('keydown', onKey)
  win.addEventListener('keyup', onKeyUp)
  win.addEventListener('blur', onBlur)

  return {
    get visible() {
      return !root.hidden
    },
    show,
    hide,
    destroy() {
      hide()
      button.removeEventListener('click', onClick)
      win.removeEventListener('keydown', onKey)
      win.removeEventListener('keyup', onKeyUp)
      win.removeEventListener('blur', onBlur)
    },
  }
}
