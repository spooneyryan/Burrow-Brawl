// Small DOM helpers for the shell's screens.
//
// The page's structure is written in index.html, where it can be read; these
// find the pieces of it a module was handed, and say plainly which one is
// missing rather than failing later on a null.

/** The element under `root` matching `selector`, which must be a `type`. */
export function part<T extends Element>(
  root: ParentNode,
  selector: string,
  type: { new (): T; prototype: T },
): T {
  const found = root.querySelector(selector)
  if (!(found instanceof type)) throw new Error(`Burrow Brawl: the page has no ${type.name} at "${selector}".`)
  return found
}

/** Everything under `root` a keyboard can reach, in order. */
export function focusables(root: ParentNode): HTMLElement[] {
  const all = root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
  const out: HTMLElement[] = []
  for (const element of all) {
    if (element.hidden || element.closest('[hidden]')) continue
    if ((element as HTMLButtonElement).disabled) continue
    // An unchecked radio is skipped by Tab; its checked sibling is the stop.
    if (element instanceof HTMLInputElement && element.type === 'radio' && !element.checked) continue
    out.push(element)
  }
  return out
}

/**
 * Keep Tab inside `root` while it is the modal thing on screen. The page
 * behind a dialog is not hidden from the keyboard by being dimmed, and a
 * focus that wanders under the dialog reads as a menu that stopped working.
 */
export function trapTab(root: HTMLElement, event: KeyboardEvent): void {
  if (event.key !== 'Tab') return
  const stops = focusables(root)
  const first = stops[0]
  const last = stops[stops.length - 1]
  if (!first || !last) return
  const active = document.activeElement
  const inside = active instanceof HTMLElement && root.contains(active)
  if (event.shiftKey && (active === first || !inside)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (active === last || !inside)) {
    event.preventDefault()
    first.focus()
  }
}
