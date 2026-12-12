// SETTINGS, the Controls tab: every key of every set, rebindable.
//
// One table per key set, a row per action, two key slots per row. Pressing a
// slot listens for the next key and binds where it is (KeyboardEvent.code);
// Esc cancels. That keypress is the dialog's alone: the shell hands every
// keydown here first (`onKey`), on the window's capture phase, before the
// match's keys, the menus or the screen keys can hear it.
//
// Two actions that listen at the same time on one key (findConflicts) are
// shown, not refused: the row is marked, and the table says which actions
// share the key with a button per action to keep it there alone.

import {
  KEYS_PER_ACTION,
  actionsOf,
  copyBindings,
  defaultBindings,
  findConflicts,
  keyLabel,
  reservedKey,
  type KeyBindings,
  type KeyConflict,
  type KeyOwner,
  type KeySetName,
} from '../controls.js'
import type { SettingsStore } from './store.js'

export interface KeysPanel {
  /** True while a slot is listening for a key. */
  readonly capturing: boolean
  /** A keydown, before anything else hears it. True if it was taken. */
  onKey(event: KeyboardEvent): boolean
  /** A keyup, likewise: the key just bound must not also press a button. */
  onKeyUp(event: KeyboardEvent): boolean
  cancel(): void
  refresh(): void
}

const SETS: readonly { set: KeySetName; title: string; note: string }[] = [
  { set: 'shared', title: 'Taking turns and online', note: 'Whoever is in control: the team whose turn it is, or your seat online.' },
  { set: 'left', title: 'Free-for-all, left player', note: 'Two people at one keyboard at once: the left-hand half.' },
  { set: 'right', title: 'Free-for-all, right player', note: 'And the right-hand half.' },
  { set: 'common', title: 'Everyone', note: 'Not game keys: they work in every match.' },
]

const SET_SHORT: Record<KeySetName, string> = {
  shared: 'taking turns',
  left: 'left player',
  right: 'right player',
  common: 'everyone',
}

interface Slot {
  set: KeySetName
  action: string
  index: number
  button: HTMLButtonElement
  clear: HTMLButtonElement
}

const actionLabel = (owner: KeyOwner): string =>
  actionsOf(owner.set).find((action) => action.id === owner.action)?.label ?? owner.action

export function createKeysPanel(root: HTMLElement, store: SettingsStore, status: (text: string, error?: boolean) => void): KeysPanel {
  const doc = root.ownerDocument
  const slots: Slot[] = []
  const conflictLists = new Map<KeySetName, HTMLElement>()
  let listening: Slot | null = null
  /** The key just bound, whose keyup is swallowed too. */
  let swallowUp: string | null = null

  const keysOf = (bindings: KeyBindings, set: KeySetName): Record<string, string[]> =>
    bindings[set] as Record<string, string[]>

  function change(mutate: (next: KeyBindings) => void): void {
    const next = copyBindings(store.bindings)
    mutate(next)
    store.setBindings(next)
  }

  const intro = doc.createElement('p')
  intro.className = 'panel-note settings-intro'
  intro.textContent =
    'Click a key to change it, then press the new key (Esc cancels). Each action takes up to two keys. Keys are saved in this browser.'
  root.append(intro)

  const tables = doc.createElement('div')
  tables.className = 'keys-grid'
  root.append(tables)

  for (const { set, title, note } of SETS) {
    const section = doc.createElement('section')
    section.className = 'panel keys-set'
    const heading = doc.createElement('h3')
    heading.className = 'panel-title'
    heading.textContent = title
    heading.id = `keys-${set}-title`
    const sub = doc.createElement('p')
    sub.className = 'panel-note'
    sub.textContent = note

    const table = doc.createElement('table')
    table.className = 'keys-table'
    table.setAttribute('aria-labelledby', heading.id)
    const body = doc.createElement('tbody')
    for (const action of actionsOf(set)) {
      const tr = doc.createElement('tr')
      const th = doc.createElement('th')
      th.scope = 'row'
      th.textContent = action.label
      tr.append(th)
      for (let index = 0; index < KEYS_PER_ACTION; index += 1) {
        const td = doc.createElement('td')
        td.className = 'key-cell'
        const button = doc.createElement('button')
        button.type = 'button'
        button.className = 'key-slot'
        const clear = doc.createElement('button')
        clear.type = 'button'
        clear.className = 'key-clear'
        clear.textContent = '×'
        const slot: Slot = { set, action: action.id, index, button, clear }
        button.addEventListener('click', () => listen(slot))
        // Clicking or tabbing away stops listening.
        button.addEventListener('blur', () => {
          if (listening === slot) {
            cancel()
            status('')
          }
        })
        clear.addEventListener('click', () => {
          cancel()
          change((next) => {
            keysOf(next, set)[action.id]?.splice(index, 1)
          })
          status(`${action.label}: key removed.`)
          button.focus()
        })
        td.append(button, clear)
        tr.append(td)
        slots.push(slot)
      }
      body.append(tr)
    }
    table.append(body)

    const conflicts = doc.createElement('div')
    conflicts.className = 'keys-conflicts'
    conflicts.setAttribute('role', 'status')
    conflictLists.set(set, conflicts)
    section.append(heading, sub, table, conflicts)
    tables.append(section)
  }

  const actions = doc.createElement('div')
  actions.className = 'actions'
  const reset = doc.createElement('button')
  reset.type = 'button'
  reset.className = 'btn btn-small'
  reset.textContent = 'Reset keys to defaults'
  reset.addEventListener('click', () => {
    cancel()
    store.setBindings(defaultBindings())
    status('Keys are back to the defaults.')
  })
  actions.append(reset)
  root.append(actions)

  function describeSlot(slot: Slot, code: string | undefined): string {
    const label = actionsOf(slot.set).find((a) => a.id === slot.action)?.label ?? slot.action
    return `${label}, ${SET_SHORT[slot.set]}, key ${slot.index + 1}: ${code ? keyLabel(code) : 'none'}. Press to change.`
  }

  function listen(slot: Slot): void {
    if (listening === slot) {
      cancel()
      return
    }
    cancel()
    listening = slot
    slot.button.classList.add('is-listening')
    slot.button.textContent = 'Press a key…'
    slot.button.setAttribute('aria-label', 'Press the new key, or Esc to cancel.')
    status('Press the new key, or Esc to cancel.')
  }

  function cancel(): void {
    if (!listening) return
    listening = null
    refresh()
  }

  function bind(slot: Slot, code: string): void {
    const label = actionsOf(slot.set).find((a) => a.id === slot.action)?.label ?? slot.action
    const current = keysOf(store.bindings, slot.set)[slot.action] ?? []
    if (current.includes(code)) {
      status(`${keyLabel(code)} is already ${label}.`)
      return
    }
    change((next) => {
      const keys = keysOf(next, slot.set)
      const list = [...(keys[slot.action] ?? [])]
      if (slot.index < list.length) list[slot.index] = code
      else list.push(code)
      keys[slot.action] = list.slice(0, KEYS_PER_ACTION)
    })
    const clash = findConflicts(store.bindings).find(
      (c) => c.code === code && c.owners.some((o) => o.set === slot.set && o.action === slot.action),
    )
    status(
      clash
        ? `${label} is now ${keyLabel(code)}, which is also ${clash.owners
            .filter((o) => !(o.set === slot.set && o.action === slot.action))
            .map(actionLabel)
            .join(' and ')}. See below the table to fix it.`
        : `${label} is now ${keyLabel(code)}.`,
      !!clash,
    )
  }

  /** Keep `code` on `keep` alone among the owners of a conflict. */
  function resolve(conflict: KeyConflict, keep: KeyOwner): void {
    change((next) => {
      for (const owner of conflict.owners) {
        if (owner.set === keep.set && owner.action === keep.action) continue
        const keys = keysOf(next, owner.set)
        keys[owner.action] = (keys[owner.action] ?? []).filter((code) => code !== conflict.code)
      }
    })
    status(`${keyLabel(conflict.code)} is now only ${actionLabel(keep)} (${SET_SHORT[keep.set]}).`)
  }

  function refresh(): void {
    const bindings = store.bindings
    const conflicts = findConflicts(bindings)
    const clashing = new Set<string>()
    for (const c of conflicts) for (const o of c.owners) clashing.add(`${o.set}.${o.action}.${c.code}`)

    for (const slot of slots) {
      const keys = keysOf(bindings, slot.set)[slot.action] ?? []
      const code = keys[slot.index]
      const isListening = listening === slot
      // A second slot is offered only once there is a first.
      const offered = slot.index <= keys.length
      slot.button.hidden = !offered
      slot.button.classList.toggle('is-listening', isListening)
      slot.button.classList.toggle('is-empty', !code)
      const clash = !!code && clashing.has(`${slot.set}.${slot.action}.${code}`)
      slot.button.classList.toggle('is-conflict', clash)
      if (!isListening) {
        slot.button.textContent = code ? keyLabel(code) : slot.index === 0 ? 'none' : '+'
        slot.button.setAttribute('aria-label', describeSlot(slot, code) + (clash ? ' Shared with another action.' : ''))
        slot.button.title = code ? `${code}${clash ? ' — shared with another action' : ''}` : 'Add a key'
      }
      slot.clear.hidden = !code
      slot.clear.setAttribute('aria-label', `Remove ${code ? keyLabel(code) : ''} from ${actionsOf(slot.set).find((a) => a.id === slot.action)?.label ?? ''}`)
      slot.clear.title = 'Remove this key'
    }

    for (const [set, list] of conflictLists) {
      const mine = conflicts.filter((c) => c.owners.some((o) => o.set === set))
      list.replaceChildren(
        ...mine.map((conflict) => {
          const item = doc.createElement('div')
          item.className = 'keys-conflict'
          const text = doc.createElement('p')
          const key = doc.createElement('kbd')
          key.textContent = keyLabel(conflict.code)
          text.append(
            key,
            ` does two things at once: ${conflict.owners.map((o) => `${actionLabel(o)} (${SET_SHORT[o.set]})`).join(' and ')}.`,
          )
          const fixes = doc.createElement('div')
          fixes.className = 'keys-fixes'
          for (const owner of conflict.owners) {
            const fix = doc.createElement('button')
            fix.type = 'button'
            fix.className = 'btn btn-small'
            fix.textContent = `Keep it on ${actionLabel(owner)}${owner.set === set ? '' : ` (${SET_SHORT[owner.set]})`}`
            fix.addEventListener('click', () => resolve(conflict, owner))
            fixes.append(fix)
          }
          item.append(text, fixes)
          return item
        }),
      )
    }
  }

  refresh()

  return {
    get capturing() {
      return listening !== null
    },

    onKey(event) {
      if (!listening) return false
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return true
      const slot = listening
      if (event.code === 'Escape') {
        cancel()
        status('')
        slot.button.focus()
        return true
      }
      const refused = event.code ? reservedKey(event.code) : 'That key has no name the page can see.'
      if (refused) {
        status(`${refused} Press another key, or Esc to cancel.`, true)
        return true
      }
      listening = null
      swallowUp = event.code
      bind(slot, event.code)
      refresh()
      slot.button.focus()
      return true
    },

    onKeyUp(event) {
      if (swallowUp === null || event.code !== swallowUp) return false
      swallowUp = null
      event.preventDefault()
      event.stopPropagation()
      return true
    },

    cancel,
    refresh,
  }
}
