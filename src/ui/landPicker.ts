// THE SAVED-LAND PICKER: choose a land off the shelf for the next match,
// from the menu, without opening the painter.
//
// A small modal over the menu: one row per saved land (thumbnail, name, when
// it was saved), each a button. Picking one hands its entry back; the menu
// sets it as the painted land exactly as "Use this land" does. Managing the
// shelf (rename, duplicate, delete, files) is the painter's.
//
// Keyboard: Tab or the arrow keys move between lands, Enter or Space picks,
// Esc closes. Styled by land-editor.css, under the painter's own palette.

import { trapTab } from './dom.js'
import { savedLandThumbnail } from './landEditor.js'
import { landErrorText, landShelf, savedAtText, type LandEntry } from './landLibrary.js'

export interface LandPickerOptions {
  /** The shelf id of the land chosen now, marked in the list. */
  currentId: string | null
  onPick(entry: LandEntry): void
  /** Closed without picking. */
  onCancel(): void
  /** Open the painter instead: there is nothing to pick, or the player wants to manage the shelf. */
  onPaint(): void
}

let nextId = 0

export function openLandPicker(doc: Document, options: LandPickerOptions): { close(): void } {
  const win = doc.defaultView ?? window
  const id = `land-picker-${(nextId += 1)}`
  const shelf = landShelf()
  const returnFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null
  const ac = new AbortController()
  let closed = false

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }
  const button = (className: string, label: string): HTMLButtonElement => {
    const b = el('button', className, label)
    b.type = 'button'
    return b
  }

  const root = el('div', 'land-editor land-picker')
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-labelledby', `${id}-title`)
  root.tabIndex = -1
  const card = el('div', 'lp-card')
  root.append(card)

  const head = el('header', 'lp-head')
  const title = el('h2', 'le-title', 'Saved lands')
  title.id = `${id}-title`
  const sub = el('p', 'le-sub', 'Pick one to play the next match on.')
  head.append(el('p', 'le-eyebrow', 'Land'), title, sub)

  const list = el('ul', 'lp-list')
  list.setAttribute('aria-labelledby', title.id)
  const message = el('p', 'lp-message')
  message.setAttribute('role', 'status')
  message.textContent = 'Loading saved lands…'

  const foot = el('footer', 'lp-foot')
  const paintButton = button('btn btn-small', 'Open the painter…')
  paintButton.title = 'Paint, save, rename and delete lands in the painter'
  const cancelButton = button('btn', 'Cancel')
  foot.append(paintButton, cancelButton)
  card.append(head, message, list, foot)

  function close(): void {
    if (closed) return
    closed = true
    ac.abort()
    root.remove()
  }

  function cancel(): void {
    close()
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
    options.onCancel()
  }

  function rows(): HTMLButtonElement[] {
    return [...list.querySelectorAll<HTMLButtonElement>('.lp-row')]
  }

  function render(): void {
    let entries: LandEntry[]
    try {
      entries = shelf.entries()
    } catch (error) {
      message.textContent = landErrorText(error)
      return
    }
    message.textContent =
      entries.length === 0
        ? 'Nothing saved yet. Paint a land and press Save in the painter to keep it here.'
        : shelf.persistent
          ? ''
          : 'This browser is not keeping saved lands: they last only until you close this tab.'
    message.hidden = message.textContent === ''
    list.replaceChildren(
      ...entries.map((entry) => {
        const row = button('lp-row', '')
        const current = entry.id === options.currentId
        row.setAttribute('aria-label', `${entry.name}${current ? ', chosen now' : ''}`)
        if (current) row.classList.add('is-current')
        const info = el('span', 'lp-info')
        info.append(el('span', 'lp-name', entry.name), el('span', 'lp-meta', current ? `${savedAtText(entry.savedAt)} · chosen now` : savedAtText(entry.savedAt)))
        row.append(savedLandThumbnail(doc, entry), info)
        row.addEventListener('click', () => {
          close()
          if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true })
          options.onPick(entry)
        })
        const item = el('li')
        item.append(row)
        return item
      }),
    )
    const all = rows()
    const first = all.find((r) => r.classList.contains('is-current')) ?? all[0]
    ;(first ?? paintButton).focus()
  }

  paintButton.addEventListener('click', () => {
    close()
    options.onPaint()
  }, { signal: ac.signal })
  cancelButton.addEventListener('click', cancel, { signal: ac.signal })
  root.addEventListener('pointerdown', (event) => {
    if (event.target === root) cancel()
  }, { signal: ac.signal })

  const passes = (event: KeyboardEvent): boolean => event.key === 'F11'
  root.addEventListener('keydown', (event) => {
    if (passes(event)) return
    event.stopPropagation()
    trapTab(root, event)
    if (event.defaultPrevented) return
    if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      const all = rows()
      if (all.length === 0) return
      const at = all.indexOf(doc.activeElement as HTMLButtonElement)
      let next = 0
      if (event.key === 'End') next = all.length - 1
      else if (event.key === 'ArrowDown') next = at < 0 ? 0 : Math.min(all.length - 1, at + 1)
      else if (event.key === 'ArrowUp') next = at < 0 ? 0 : Math.max(0, at - 1)
      event.preventDefault()
      all[next]?.focus()
    }
  }, { signal: ac.signal })
  root.addEventListener('keyup', (event) => {
    if (!passes(event)) event.stopPropagation()
  }, { signal: ac.signal })
  // Keys from outside the dialog (focus on the page body) are kept from the game.
  win.addEventListener('keydown', (event) => {
    if (event.target instanceof Node && root.contains(event.target)) return
    if (passes(event)) return
    event.stopPropagation()
    trapTab(root, event)
    if (event.key === 'Escape') cancel()
  }, { capture: true, signal: ac.signal })

  doc.body.append(root)
  root.focus({ preventScroll: true })
  void shelf.ready.then(() => {
    if (!closed) render()
  })

  return { close }
}
