// THE KEYBOARD, at the browser edge. (Controllers are src/pad.ts, folded in
// here: see `sample`.)
//
// Keys become named actions (GameBase's createInput), and actions become one
// packed `Input` per tick per player (src/sim/input.ts). Nothing past this file
// ever sees a key: the simulation sees integers, and the shell sees a few
// callbacks for the keys that are not game input at all (pause, mute, net
// stats, zoom). Fullscreen and the FPS counter are the page's, in src/ui/screen.ts.
//
// TWO LAYOUTS.
//
//   shared  One set of keys, for whoever is in control: the active team when
//           taking turns at one keyboard, and this seat in every online match.
//   split   Two people at one keyboard at the same time, which free-for-all
//           needs: the left player on WASD and Space, the right player on the
//           arrows and Enter. Each produces its own Input.
//
// THE KEYS ARE THE PLAYERS'. `KeyBindings` is every key this file listens
// for: the three player sets (SHARED, LEFT, RIGHT) and the COMMON keys that
// are nobody's game input. DEFAULT_BINDINGS is what a first visit gets; the
// settings menu (src/ui/settings.ts) changes them, `defineBindingsSettings`
// keeps them (GameBase's defineSettings), and setting `bindings` on the controls rebuilds the
// listener at once, the way changing `layout` does. A key is a
// KeyboardEvent.code ('KeyA', 'ArrowLeft', 'Numpad1'): where the key IS, not
// what it types, so a French keyboard plays with the same hands.
//
// THE KEYBOARD IS SHARED WITH THE MENUS. A focused button wants Enter and
// Space, a radio group wants the arrows, Tab moves focus, and createInput
// would otherwise swallow all of them (it prevents the default of every bound
// key). So keys belong to the match only while `live()` says one is being
// played with nothing over it; the rest of the time they go to the page
// untouched.
//
// PRESSES ARE LATCHED, NOT POLLED. A tick samples what is held at that moment,
// and a key pressed and released between two samples — a quick tap, or a
// hidden tab sampling a second of ticks at once — would never be seen. Every
// press is therefore held for at least the next sample. Weapon choices, fuse
// choices and mole switches are the same latch, sent on one tick only, because the
// simulation reads them as "do this now" rather than as a held button.

import { isTextEntry } from '@ccllc/arcade/editor'
import { defineSettings, type SettingsField, type SettingsStore } from '@ccllc/arcade/core'
import { createInput, type ActionSpec } from '@ccllc/arcade/platform'
import { FUSE_CHOICES, WEAPONS, packInput, type Input } from './sim/index.js'
import type { Pads } from './pad.js'

/** What the weapon-cycling keys step from: the weapon on screen, and what is left of each. */
export interface WeaponSelection {
  weapon: number
  /** Rounds left per weapon; -1 is unlimited, 0 cannot be chosen. */
  ammo: readonly number[]
}

export type Layout = 'shared' | 'split'

// -- the bindings -----------------------------------------------------------

/** The actions a tick reads as held. */
const HELD = ['left', 'right', 'up', 'down', 'jump', 'flip', 'fire'] as const
type Held = (typeof HELD)[number]

/** The actions of one player's set, in the order a settings table lists them. */
export type PlayerAction = Held | 'switchMole' | 'prevWeapon' | 'nextWeapon' | `weapon${number}` | `fuse${number}`
export type CommonAction = 'pause' | 'mute' | 'netStats' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'view'

/** One player's keys: KeyboardEvent.code strings per action. */
export type PlayerKeys = Record<string, string[]>
export type CommonKeys = Record<CommonAction, string[]>

export interface KeyBindings {
  /** Turns at one keyboard, and every online match. */
  shared: PlayerKeys
  /** Free-for-all at one keyboard: the left-hand player. */
  left: PlayerKeys
  /** Free-for-all at one keyboard: the right-hand player. */
  right: PlayerKeys
  /** Keys that are not anybody's game input, the same in both layouts. */
  common: CommonKeys
}

export type KeySetName = keyof KeyBindings

export interface ActionInfo {
  readonly id: string
  readonly label: string
}

/** The fuse lengths a key can choose, in seconds: 1 to FUSE_CHOICES. */
export const FUSE_SECONDS: readonly number[] = Array.from({ length: FUSE_CHOICES }, (_, i) => i + 1)

/** Every action of a player set, labelled. Weapons are one each, from WEAPONS. */
export const PLAYER_ACTIONS: readonly ActionInfo[] = [
  { id: 'left', label: 'Walk left' },
  { id: 'right', label: 'Walk right' },
  { id: 'up', label: 'Aim up' },
  { id: 'down', label: 'Aim down' },
  { id: 'fire', label: 'Fire (hold to charge)' },
  { id: 'jump', label: 'Jump' },
  { id: 'flip', label: 'Backflip' },
  { id: 'switchMole', label: 'Next mole (free-for-all)' },
  { id: 'prevWeapon', label: 'Previous weapon' },
  { id: 'nextWeapon', label: 'Next weapon' },
  ...WEAPONS.map((weapon) => ({ id: weaponAction(weapon.id), label: weapon.name })),
  ...FUSE_SECONDS.map((seconds) => ({ id: fuseAction(seconds), label: `Fuse ${seconds} s (grenades)` })),
]

export const COMMON_ACTIONS: readonly ActionInfo[] = [
  { id: 'pause', label: 'Pause' },
  { id: 'mute', label: 'Sound on/off' },
  { id: 'netStats', label: 'Net stats (online)' },
  { id: 'zoomIn', label: 'Zoom in' },
  { id: 'zoomOut', label: 'Zoom out' },
  { id: 'zoomReset', label: 'Whole hill' },
  { id: 'view', label: 'Change view (2D, 3D)' },
]

/** The settings menu shows this many keys per action, and keeps no more. */
export const KEYS_PER_ACTION = 2

export function weaponAction(id: number): `weapon${number}` {
  return `weapon${id}`
}

export function fuseAction(seconds: number): `fuse${number}` {
  return `fuse${seconds}`
}

/** The top letter row, Q to P: the weapons, in order. */
export const LETTER_ROW = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP']

const digit = (n: number): string => `Digit${n}`
const numpad = (n: number): string => `Numpad${n}`

/**
 * Turns at one keyboard, and every online match. Weapons on the top letter
 * row (Q is the first), stepped through with [ and ]; the number keys set a
 * grenade's fuse in seconds. The row is the weapons', so walking and aiming
 * are on the arrows alone.
 */
const SHARED: PlayerKeys = {
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  jump: ['Enter', 'NumpadEnter'],
  flip: ['Backspace'],
  fire: ['Space'],
  switchMole: ['Tab'],
  prevWeapon: ['BracketLeft'],
  nextWeapon: ['BracketRight'],
  ...Object.fromEntries(WEAPONS.map((weapon) => [weaponAction(weapon.id), LETTER_ROW[weapon.id] ? [LETTER_ROW[weapon.id]!] : []])),
  ...Object.fromEntries(FUSE_SECONDS.map((seconds) => [fuseAction(seconds), [digit(seconds), numpad(seconds)]])),
}

/**
 * Free-for-all at one keyboard. Nothing on either side needs Ctrl or Alt: a
 * held Ctrl plus the other player's W would close the tab, and no page can
 * stop that.
 */
const LEFT: PlayerKeys = {
  left: ['KeyA'],
  right: ['KeyD'],
  up: ['KeyW'],
  down: ['KeyS'],
  jump: ['KeyF'],
  flip: ['KeyR'],
  fire: ['Space'],
  switchMole: ['Tab'],
  prevWeapon: ['KeyQ'],
  nextWeapon: ['KeyE'],
  // The letter row is this player's walking and aiming, so weapons stay on
  // the numbers here, and fuses have no key until one is given in Settings.
  // Past the ninth weapon there is no number left (0 resets the zoom): those
  // are reached with Q and E, or a key given in Settings.
  ...Object.fromEntries(WEAPONS.map((weapon) => [weaponAction(weapon.id), weapon.id < 9 ? [digit(weapon.id + 1)] : []])),
  ...Object.fromEntries(FUSE_SECONDS.map((seconds) => [fuseAction(seconds), []])),
}

const RIGHT: PlayerKeys = {
  left: ['ArrowLeft'],
  right: ['ArrowRight'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  jump: ['ShiftRight'],
  flip: ['Slash'],
  fire: ['Enter', 'NumpadEnter'],
  switchMole: ['Period'],
  prevWeapon: [],
  nextWeapon: ['Comma'],
  ...Object.fromEntries(WEAPONS.map((weapon) => [weaponAction(weapon.id), weapon.id < 9 ? [numpad(weapon.id + 1)] : []])),
  ...Object.fromEntries(FUSE_SECONDS.map((seconds) => [fuseAction(seconds), []])),
}

const COMMON: CommonKeys = {
  mute: ['KeyM'],
  pause: ['Escape'],
  // F3's default is the browser's find-next, which is exactly what should
  // not open over a match.
  netStats: ['F3', 'Backquote'],
  zoomIn: ['Equal', 'NumpadAdd'],
  zoomOut: ['Minus', 'NumpadSubtract'],
  // Digit0 stays here, beside the fuses on 1 to 5.
  zoomReset: ['Digit0', 'Numpad0'],
  // Side on, third person, first person, and round again.
  view: ['KeyV'],
}

const copySet = <T extends Record<string, string[]>>(set: T): T =>
  Object.fromEntries(Object.entries(set).map(([action, keys]) => [action, [...keys]])) as T

/** A fresh copy of the keys a first visit plays with. */
export function defaultBindings(): KeyBindings {
  return { shared: copySet(SHARED), left: copySet(LEFT), right: copySet(RIGHT), common: copySet(COMMON) }
}

export const DEFAULT_BINDINGS: Readonly<KeyBindings> = defaultBindings()

export function copyBindings(bindings: KeyBindings): KeyBindings {
  return {
    shared: copySet(bindings.shared),
    left: copySet(bindings.left),
    right: copySet(bindings.right),
    common: copySet(bindings.common),
  }
}

/** The actions of a set, in table order. */
export const actionsOf = (set: KeySetName): readonly ActionInfo[] => (set === 'common' ? COMMON_ACTIONS : PLAYER_ACTIONS)

/**
 * Keys the page cannot own, and why. F11 and F2 are this page's own
 * (fullscreen, FPS counter); the rest the browser or the system keeps, or
 * they are only ever held with another key.
 */
export function reservedKey(code: string): string | null {
  if (code === 'F11') return 'F11 is fullscreen.'
  if (code === 'F2') return 'F2 is the FPS counter.'
  if (code === 'F5' || code === 'F12') return `${code} belongs to the browser.`
  if (/^(Control|Alt|Meta|OS)(Left|Right)$/.test(code) || code === 'ContextMenu' || code === 'Fn') {
    return 'Ctrl, Alt and the system keys make browser shortcuts with the other player’s keys.'
  }
  if (code === 'CapsLock' || code === 'NumLock' || code === 'ScrollLock') return `${keyLabel(code)} sticks on and off.`
  if (code === 'Escape') return 'Esc cancels.'
  return null
}

const CODE = /^[A-Za-z][A-Za-z0-9]{0,24}$/

function normalizeKeys(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) return [...fallback]
  const out: string[] = []
  for (const code of value) {
    if (typeof code !== 'string' || !CODE.test(code) || out.includes(code)) continue
    // Escape is refused when binding by hand only because Esc cancels; as
    // the pause default it is fine.
    if (code !== 'Escape' && reservedKey(code)) continue
    out.push(code)
    if (out.length === KEYS_PER_ACTION) break
  }
  return out
}

/**
 * Bindings from anywhere — localStorage, mostly — made safe: every action of
 * every set present, at most two keys each, nothing the page cannot own. An
 * action missing or malformed gets its default keys; the rest are kept.
 */
export function normalizeBindings(value: unknown): KeyBindings {
  const v = (value !== null && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const defaults = defaultBindings()
  const out = {} as Record<KeySetName, Record<string, string[]>>
  for (const set of ['shared', 'left', 'right', 'common'] as const) {
    const given = (v[set] !== null && typeof v[set] === 'object' ? v[set] : {}) as Record<string, unknown>
    const fallback = defaults[set] as Record<string, string[]>
    out[set] = {}
    for (const action of actionsOf(set)) out[set][action.id] = normalizeKeys(given[action.id], fallback[action.id] ?? [])
  }
  return out as unknown as KeyBindings
}

/**
 * Where the keys are kept: GameBase's defineSettings, one string field per
 * action ("shared.left" is "ArrowLeft KeyA"), so a field missing or broken in
 * what was saved falls back to that action's default and the rest survive.
 * The envelope lives at localStorage `burrow-brawl.keys.settings`.
 */
export const BINDINGS_NAMESPACE = 'burrow-brawl.keys'

/** An action with no key. defineSettings reads an empty string as "use the default". */
const NO_KEY = '-'

const encodeKeys = (keys: readonly string[]): string => (keys.length > 0 ? keys.join(' ') : NO_KEY)
const decodeKeys = (text: unknown): string[] | undefined =>
  typeof text !== 'string' ? undefined : text === NO_KEY ? [] : text.split(' ').filter(Boolean)

const SETS: readonly KeySetName[] = ['shared', 'left', 'right', 'common']

export type BindingsSettings = SettingsStore<Record<string, string>>

/**
 * Version 2 moved the shared set's weapons from the numbers to the letter
 * row (the numbers are fuses now) and its weapon stepping to [ and ], and
 * took W A S D off walking and aiming. A version 1 save holds every key,
 * defaults included, so each shared key still as version 1 had it is dropped
 * to take the new default; keys a player chose stay theirs.
 */
const BINDINGS_VERSION = 2

const V1_SHARED: Readonly<Record<string, string>> = {
  left: 'ArrowLeft KeyA',
  right: 'ArrowRight KeyD',
  up: 'ArrowUp KeyW',
  down: 'ArrowDown KeyS',
  prevWeapon: 'KeyQ',
  nextWeapon: 'KeyE',
  ...Object.fromEntries(WEAPONS.map((weapon) => [weaponAction(weapon.id), `Digit${weapon.id + 1} Numpad${weapon.id + 1}`])),
}

function migrateBindings(values: unknown, from: number): unknown {
  if (from >= BINDINGS_VERSION || values === null || typeof values !== 'object') return values
  const out = { ...(values as Record<string, unknown>) }
  for (const [action, old] of Object.entries(V1_SHARED)) if (out[`shared.${action}`] === old) delete out[`shared.${action}`]
  return out
}

/**
 * The saved keys. Read them with `bindingsFrom`, write them with `bindingsPatch`.
 * `storage` is for tests; the page keeps them in localStorage.
 */
export function defineBindingsSettings(storage?: Storage | null): BindingsSettings {
  const defaults = defaultBindings()
  const fields: Record<string, SettingsField> = {}
  for (const set of SETS) {
    const keys = defaults[set] as Record<string, string[]>
    for (const action of actionsOf(set)) {
      fields[`${set}.${action.id}`] = { type: 'string', default: encodeKeys(keys[action.id] ?? []), maxLength: 80 }
    }
  }
  return defineSettings<Record<string, string>>({
    namespace: BINDINGS_NAMESPACE,
    version: BINDINGS_VERSION,
    fields,
    migrate: (values, from) => migrateBindings(values, from) as Record<string, string>,
    ...(storage !== undefined ? { storage } : {}),
  })
}

/** The bindings in a settings store's values, normalized. */
export function bindingsFrom(values: Readonly<Record<string, unknown>>): KeyBindings {
  const raw: Record<string, Record<string, unknown>> = {}
  for (const set of SETS) {
    raw[set] = {}
    for (const action of actionsOf(set)) raw[set][action.id] = decodeKeys(values[`${set}.${action.id}`])
  }
  return normalizeBindings(raw)
}

/** Bindings as the settings store's values. */
export function bindingsPatch(bindings: KeyBindings): Record<string, string> {
  const out: Record<string, string> = {}
  for (const set of SETS) {
    const keys = bindings[set] as Record<string, string[]>
    for (const action of actionsOf(set)) out[`${set}.${action.id}`] = encodeKeys(keys[action.id] ?? [])
  }
  return out
}

/** One action of one set. */
export interface KeyOwner {
  set: KeySetName
  action: string
}

/** A key that two actions listening at the same time both claim. */
export interface KeyConflict {
  code: string
  owners: KeyOwner[]
}

/**
 * Which sets listen at the same time: the shared set with the common keys,
 * and both free-for-all halves with them (two people, one keyboard).
 */
export const LIVE_TOGETHER: readonly (readonly KeySetName[])[] = [
  ['shared', 'common'],
  ['left', 'right', 'common'],
]

/** Every key that one press would send to two actions at once. */
export function findConflicts(bindings: KeyBindings): KeyConflict[] {
  const out: KeyConflict[] = []
  const seen = new Set<string>()
  for (const group of LIVE_TOGETHER) {
    const byCode = new Map<string, KeyOwner[]>()
    for (const set of group) {
      const keys = bindings[set] as Record<string, string[]>
      for (const action of actionsOf(set)) {
        for (const code of keys[action.id] ?? []) {
          const owners = byCode.get(code) ?? []
          owners.push({ set, action: action.id })
          byCode.set(code, owners)
        }
      }
    }
    for (const [code, owners] of byCode) {
      if (owners.length < 2) continue
      const signature = `${code}|${owners.map((o) => `${o.set}.${o.action}`).join(',')}`
      if (seen.has(signature)) continue
      seen.add(signature)
      out.push({ code, owners })
    }
  }
  return out
}

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Num Enter',
  Backspace: 'Backspace',
  Tab: 'Tab',
  Escape: 'Esc',
  ShiftLeft: 'L-Shift',
  ShiftRight: 'R-Shift',
  Backquote: '`',
  Minus: '−',
  Equal: '+',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  IntlBackslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num −',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  NumpadEqual: 'Num =',
  Insert: 'Ins',
  Delete: 'Del',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
}

/** A key as people name it: KeyA is A, ArrowLeft ←, Numpad1 Num 1, ShiftRight R-Shift. */
export function keyLabel(code: string): string {
  const named = KEY_NAMES[code]
  if (named) return named
  let m = /^Key([A-Z])$/.exec(code)
  if (m) return m[1]!
  m = /^Digit(\d)$/.exec(code)
  if (m) return m[1]!
  m = /^Numpad(\d)$/.exec(code)
  if (m) return `Num ${m[1]}`
  return code
}

// -- the controls -------------------------------------------------------------

export interface ControlsOptions {
  /** Where to listen. The window, normally: keys work wherever focus is. */
  target: EventTarget
  /** True while the keyboard belongs to the match rather than to the page. */
  live(): boolean
  /** The keys to start with. Default: DEFAULT_BINDINGS. */
  bindings?: KeyBindings
  /** The controllers, if the page has them: they play what the keys play. */
  pads?: Pads
  /**
   * The selection a player's weapon keys step from, or null when there is no
   * match. `player` is 0 in the shared layout, and 0 or 1 (left, right) split.
   */
  selection(player: number): WeaponSelection | null
  onPause(): void
  onMute(): void
  onNetStats(): void
  /** +1 zooms in, -1 out, 0 back to the whole hill. */
  onZoom(direction: 1 | -1 | 0): void
  /** On to the next view: side on, third person, first person. */
  onView(): void
}

export interface GameControls {
  /** Which keys play: one set, or one set per player. Forgets every held key. */
  layout: Layout
  /** Which key is which action. Setting it rebuilds the listener and forgets every held key. */
  bindings: KeyBindings
  /**
   * One tick's input, packed: index 0 in the shared layout, one per player
   * split. Call once per tick: it consumes the latches. The array is reused.
   */
  sample(): readonly Input[]
  /**
   * A place clicked on the map while moles are being placed, in world pixels:
   * it goes with the next sample, for every player (the simulation obeys only
   * the placing team's).
   */
  place(x: number, y: number): void
  /** Forget every held key and pending press: a match starts, an overlay opens. */
  release(): void
  destroy(): void
}


/** What one player has pressed since the last sample. */
interface Latches {
  tapped: Set<Held>
  weapon: number
  /** Seconds of fuse chosen, or 0. */
  fuse: number
  switchMole: boolean
  /** A place clicked on the map, or null. */
  place: { x: number; y: number } | null
}

export function createControls(options: ControlsOptions): GameControls {
  let layout: Layout = 'shared'
  let bindings: KeyBindings = copyBindings(options.bindings ?? DEFAULT_BINDINGS)
  let players: readonly PlayerKeys[] = playersFor(layout)
  let latches: Latches[] = []
  let keys = build()
  const out: Input[] = [0]

  function playersFor(next: Layout): readonly PlayerKeys[] {
    return next === 'split' ? [bindings.left, bindings.right] : [bindings.shared]
  }

  function rebuild(): void {
    keys.destroy()
    players = playersFor(layout)
    keys = build()
    out.length = players.length
    out.fill(0)
  }

  function build(): ReturnType<typeof createInput> {
    const actions: Record<string, ActionSpec> = {}
    for (const [name, list] of Object.entries(bindings.common)) actions[name] = { keys: list }
    players.forEach((player, p) => {
      for (const action of PLAYER_ACTIONS) actions[`${p}.${action.id}`] = { keys: player[action.id] ?? [] }
    })

    const input = createInput({
      target: options.target,
      actions,
      // Named for text fields, but it is the one question createInput asks
      // before it takes a key: "does this keypress belong to the page?"
      isTextEntry: (target: unknown) => !options.live() || isTextEntry(target),
    })

    latches = players.map(() => ({ tapped: new Set<Held>(), weapon: -1, fuse: 0, switchMole: false, place: null }))
    players.forEach((_, p) => {
      const latch = latches[p]!
      for (const name of HELD) input.onPress(`${p}.${name}`, () => latch.tapped.add(name))
      input.onPress(`${p}.switchMole`, () => {
        latch.switchMole = true
      })
      for (const weapon of WEAPONS) {
        input.onPress(`${p}.${weaponAction(weapon.id)}`, () => {
          latch.weapon = weapon.id
        })
      }
      for (const seconds of FUSE_SECONDS) {
        input.onPress(`${p}.${fuseAction(seconds)}`, () => {
          latch.fuse = seconds
        })
      }
      input.onPress(`${p}.prevWeapon`, () => cycle(p, -1))
      input.onPress(`${p}.nextWeapon`, () => cycle(p, 1))
    })

    // Not game input: these act at once, on the keydown, and never reach a tick.
    input.onPress('pause', () => options.onPause())
    input.onPress('mute', () => options.onMute())
    input.onPress('netStats', () => options.onNetStats())
    input.onPress('zoomIn', () => options.onZoom(1))
    input.onPress('zoomOut', () => options.onZoom(-1))
    input.onPress('zoomReset', () => options.onZoom(0))
    input.onPress('view', () => options.onView())
    return input
  }

  /**
   * Stepping through weapons. Worked out here, from the selection on screen,
   * because the input carries a weapon to switch TO rather than a direction.
   * Empty weapons are stepped over: the simulation would refuse them anyway.
   */
  function cycle(player: number, direction: 1 | -1): void {
    const selection = options.selection(player)
    const latch = latches[player]
    if (!selection || !latch) return
    const count = WEAPONS.length
    // A second press before the first was sent steps on from the first.
    const from = latch.weapon >= 0 ? latch.weapon : selection.weapon
    for (let k = 1; k < count; k += 1) {
      const candidate = (((from + direction * k) % count) + count) % count
      if (selection.ammo[candidate] !== 0) {
        latch.weapon = candidate
        return
      }
    }
  }

  return {
    get layout() {
      return layout
    },
    set layout(next: Layout) {
      if (next === layout) return
      layout = next
      rebuild()
    },

    get bindings() {
      return bindings
    },
    set bindings(next: KeyBindings) {
      bindings = copyBindings(next)
      rebuild()
    },

    sample(): readonly Input[] {
      keys.poll()
      // One set of controls is every controller's; two sets are one each.
      const pads = options.pads?.sample(options.live()) ?? []
      pads.forEach((pad, seat) => {
        if (pad.pressed.has('zoomIn')) options.onZoom(1)
        if (pad.pressed.has('zoomOut')) options.onZoom(-1)
        if (pad.pressed.has('view')) options.onView()
        const p = layout === 'split' ? seat : 0
        const latch = latches[p]
        if (!latch) return
        for (const name of pad.held) latch.tapped.add(name)
        if (pad.pressed.has('switchMole')) latch.switchMole = true
        if (pad.pressed.has('prevWeapon')) cycle(p, -1)
        if (pad.pressed.has('nextWeapon')) cycle(p, 1)
      })
      players.forEach((_, p) => {
        const latch = latches[p]!
        const down = (name: Held): boolean => keys.isDown(`${p}.${name}`) || latch.tapped.has(name)
        out[p] = packInput({
          left: down('left'),
          right: down('right'),
          up: down('up'),
          down: down('down'),
          jump: down('jump'),
          flip: down('flip'),
          fire: down('fire'),
          weapon: latch.weapon,
          switchMole: latch.switchMole,
          fuse: latch.fuse,
          place: latch.place,
        })
        latch.tapped.clear()
        latch.weapon = -1
        latch.fuse = 0
        latch.switchMole = false
        latch.place = null
      })
      return out
    },

    place(x: number, y: number): void {
      for (const latch of latches) latch.place = { x, y }
    },

    release(): void {
      keys.releaseAll()
      options.pads?.release()
      for (const latch of latches) {
        latch.tapped.clear()
        latch.weapon = -1
        latch.fuse = 0
        latch.switchMole = false
        latch.place = null
      }
    },

    destroy(): void {
      keys.destroy()
    },
  }
}
