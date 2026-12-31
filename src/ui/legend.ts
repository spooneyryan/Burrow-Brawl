// THE CONTROLS LEGEND on the home screen, written from the live key bindings.
//
// Compact on purpose: the shared set (taking turns and online) as one list,
// and the split free-for-all keys folded away in a details element, left
// player beside right. The whole table, every key and every action, is the
// settings dialog's Controls tab.

import { WEAPONS } from '../sim/index.js'
import { FUSE_SECONDS, LETTER_ROW, fuseAction, keyLabel, weaponAction, type KeyBindings, type PlayerKeys } from '../controls.js'


type Doc = Document

function kbd(doc: Doc, code: string): HTMLElement {
  const element = doc.createElement('kbd')
  element.textContent = keyLabel(code)
  return element
}

/** Keys in one dt; `null` between groups is a space. Empty means "not bound". */
function keysTerm(doc: Doc, parts: readonly (Node | string)[]): HTMLElement {
  const dt = doc.createElement('dt')
  if (parts.length === 0) {
    const none = doc.createElement('span')
    none.className = 'legend-unbound'
    none.textContent = 'no key'
    dt.append(none)
  } else {
    dt.append(...parts)
  }
  return dt
}

function row(doc: Doc, parts: readonly (Node | string)[], what: string, className?: string): HTMLElement {
  const item = doc.createElement('div')
  const dd = doc.createElement('dd')
  dd.textContent = what
  if (className) dd.className = className
  item.append(keysTerm(doc, parts), dd)
  return item
}

/** Several actions' keys in one term: by slot, so ← → A D reads as two pairs. */
function paired(doc: Doc, set: PlayerKeys, actions: readonly string[]): (Node | string)[] {
  const out: (Node | string)[] = []
  for (let slot = 0; slot < 2; slot += 1) {
    const group = actions.map((action) => set[action]?.[slot]).filter((code): code is string => !!code)
    if (group.length === 0) continue
    if (out.length > 0) out.push(' ')
    out.push(...group.map((code) => kbd(doc, code)))
  }
  return out
}

/** Every key of the listed actions, first slots first. */
function all(doc: Doc, keys: Record<string, readonly string[]>, actions: readonly string[]): (Node | string)[] {
  const out: (Node | string)[] = []
  for (const action of actions) {
    for (const code of keys[action] ?? []) {
      if (out.length > 0) out.push(' ')
      out.push(kbd(doc, code))
    }
  }
  return out
}

/** The first key of each listed action: the legend is a reminder, not the table. */
function firsts(doc: Doc, keys: Record<string, readonly string[]>, actions: readonly string[]): (Node | string)[] {
  const out: (Node | string)[] = []
  for (const action of actions) {
    const code = keys[action]?.[0]
    if (!code) continue
    if (out.length > 0) out.push(' ')
    out.push(kbd(doc, code))
  }
  return out
}

/** Keys, shortened when they run in order: 1–5 or Q–O rather than every key. */
function runOf(doc: Doc, firsts: readonly string[]): (Node | string)[] {
  const out: (Node | string)[] = []
  const run = (prefix: string): boolean => firsts.every((code, i) => code === `${prefix}${i + 1}`)
  const letters = firsts.every((code, i) => code === LETTER_ROW[i])
  if (firsts.length > 1 && (run('Digit') || run('Numpad') || letters)) {
    out.push(kbd(doc, firsts[0]!), '–', kbd(doc, firsts[firsts.length - 1]!))
  } else {
    for (const code of firsts) if (code) out.push(kbd(doc, code))
  }
  return out
}

/** The fuse keys, as a run where they make one. */
function fuseKeys(doc: Doc, set: PlayerKeys): (Node | string)[] {
  return runOf(doc, FUSE_SECONDS.map((seconds) => set[fuseAction(seconds)]?.[0] ?? ''))
}

/** The weapon keys, as a run where they make one, then the step keys. */
function weaponKeys(doc: Doc, set: PlayerKeys): (Node | string)[] {
  const out = runOf(doc, WEAPONS.map((weapon) => set[weaponAction(weapon.id)]?.[0] ?? ''))
  const steps = [set['prevWeapon']?.[0], set['nextWeapon']?.[0]].filter((code): code is string => !!code)
  if (steps.length > 0) {
    out.push(' ')
    out.push(...steps.map((code) => kbd(doc, code)))
  }
  return out
}

/** Fill `root` with the legend for `bindings`. */
export function renderLegend(root: HTMLElement, bindings: KeyBindings): void {
  const doc = root.ownerDocument
  const s = bindings.shared
  const c = bindings.common as Record<string, string[]>

  const main = doc.createElement('dl')
  main.className = 'legend'
  const zoom = ['Wheel, drag ', ...firsts(doc, c, ['zoomIn', 'zoomOut', 'zoomReset'])]
  main.append(
    row(doc, paired(doc, s, ['left', 'right']), 'Walk'),
    row(doc, paired(doc, s, ['up', 'down']), 'Aim'),
    row(doc, firsts(doc, s, ['fire']), 'Hold to charge, release to throw'),
    row(doc, firsts(doc, s, ['jump']), 'Jump'),
    row(doc, firsts(doc, s, ['flip']), 'Backflip'),
    row(doc, weaponKeys(doc, s), 'Pick weapon'),
    row(doc, fuseKeys(doc, s), 'Fuse in seconds (grenade, cluster)'),
    row(doc, firsts(doc, c, ['mute']), 'Sound on/off'),
    row(doc, firsts(doc, c, ['pause']), 'Pause'),
    row(doc, firsts(doc, s, ['switchMole']), 'Next mole (free-for-all)'),
    row(doc, zoom, 'Zoom, pan, whole hill'),
    row(doc, [kbd(doc, 'F11')], 'Fullscreen'),
    row(doc, [kbd(doc, 'F2')], 'FPS counter'),
    row(doc, all(doc, c, ['netStats']), 'Net stats (online)'),
  )

  const more = doc.createElement('details')
  more.className = 'legend-more'
  const summary = doc.createElement('summary')
  summary.textContent = 'Free-for-all on one keyboard'
  const split = doc.createElement('dl')
  split.className = 'legend legend-split'
  const l = bindings.left
  const r = bindings.right
  const pair = (left: (Node | string)[], right: (Node | string)[], what: string): HTMLElement[] => [
    row(doc, left, what),
    row(doc, right, what),
  ]
  split.append(
    row(doc, [], 'Left player', 'legend-head'),
    row(doc, [], 'Right player', 'legend-head'),
    ...pair(
      [...paired(doc, l, ['left', 'right']), ' ', ...paired(doc, l, ['up', 'down'])],
      [...paired(doc, r, ['left', 'right']), ' ', ...paired(doc, r, ['up', 'down'])],
      'Walk, aim',
    ),
    ...pair(firsts(doc, l, ['fire']), firsts(doc, r, ['fire']), 'Fire'),
    ...pair(firsts(doc, l, ['jump', 'flip']), firsts(doc, r, ['jump', 'flip']), 'Jump, backflip'),
    ...pair(firsts(doc, l, ['switchMole']), firsts(doc, r, ['switchMole']), 'Next mole'),
    ...pair(weaponKeys(doc, l), weaponKeys(doc, r), 'Weapon'),
  )
  // The two heads have no keys and no "no key" either.
  for (const head of split.querySelectorAll('.legend-head')) head.previousElementSibling?.replaceChildren()
  more.append(summary, split)

  // Keep the details open or shut across a redraw.
  const wasOpen = root.querySelector<HTMLDetailsElement>('details.legend-more')?.open ?? false
  more.open = wasOpen

  // Controllers are not drawn from the bindings: what one plays with is its
  // own to change, and Settings shows it.
  const pad = doc.createElement('p')
  pad.className = 'legend-pad'
  pad.textContent =
    'Controller: d-pad or stick to walk and aim, A to fire, B to jump, LB and RB for weapons, Start to pause. Change them in Settings.'
  root.replaceChildren(main, more, pad)
}
