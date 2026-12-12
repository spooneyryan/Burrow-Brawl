// THE KEYBOARD, at the browser edge.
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
// press is therefore held for at least the next sample. Weapon choices and
// mole switches are the same latch, sent on one tick only, because the
// simulation reads them as "do this now" rather than as a held button.

import { createInput, type ActionSpec } from '@ccllc/arcade/platform'
import { WEAPONS, packInput, type Input } from './sim/index.js'

/** What the weapon-cycling keys step from: the weapon on screen, and what is left of each. */
export interface WeaponSelection {
  weapon: number
  /** Rounds left per weapon; -1 is unlimited, 0 cannot be chosen. */
  ammo: readonly number[]
}

export type Layout = 'shared' | 'split'

export interface ControlsOptions {
  /** Where to listen. The window, normally: keys work wherever focus is. */
  target: EventTarget
  /** True while the keyboard belongs to the match rather than to the page. */
  live(): boolean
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
}

export interface GameControls {
  /** Which keys play: one set, or one set per player. Forgets every held key. */
  layout: Layout
  /**
   * One tick's input, packed: index 0 in the shared layout, one per player
   * split. Call once per tick: it consumes the latches. The array is reused.
   */
  sample(): readonly Input[]
  /** Forget every held key and pending press: a match starts, an overlay opens. */
  release(): void
  destroy(): void
}

/** The actions a tick reads as held. */
const HELD = ['left', 'right', 'up', 'down', 'jump', 'flip', 'fire'] as const
type Held = (typeof HELD)[number]

/** One player's keys. A weapon list is indexed by weapon id. */
interface PlayerKeys {
  held: Record<Held, string[]>
  switchMole: string[]
  prevWeapon: string[]
  nextWeapon: string[]
  weapons: string[][]
}

const digit = (n: number): string => `Digit${n}`
const numpad = (n: number): string => `Numpad${n}`

/** Turns at one keyboard, and every online match: either hand works. */
const SHARED: PlayerKeys = {
  held: {
    left: ['ArrowLeft', 'KeyA'],
    right: ['ArrowRight', 'KeyD'],
    up: ['ArrowUp', 'KeyW'],
    down: ['ArrowDown', 'KeyS'],
    jump: ['Enter', 'NumpadEnter'],
    flip: ['Backspace'],
    fire: ['Space'],
  },
  switchMole: ['Tab'],
  prevWeapon: ['KeyQ'],
  nextWeapon: ['KeyE'],
  weapons: WEAPONS.map((weapon) => [digit(weapon.id + 1), numpad(weapon.id + 1)]),
}

/**
 * Free-for-all at one keyboard. Nothing on either side needs Ctrl or Alt: a
 * held Ctrl plus the other player's W would close the tab, and no page can
 * stop that.
 */
const LEFT: PlayerKeys = {
  held: {
    left: ['KeyA'],
    right: ['KeyD'],
    up: ['KeyW'],
    down: ['KeyS'],
    jump: ['KeyF'],
    flip: ['KeyR'],
    fire: ['Space'],
  },
  switchMole: ['Tab'],
  prevWeapon: ['KeyQ'],
  nextWeapon: ['KeyE'],
  weapons: WEAPONS.map((weapon) => [digit(weapon.id + 1)]),
}

const RIGHT: PlayerKeys = {
  held: {
    left: ['ArrowLeft'],
    right: ['ArrowRight'],
    up: ['ArrowUp'],
    down: ['ArrowDown'],
    jump: ['ShiftRight'],
    flip: ['Slash'],
    fire: ['Enter', 'NumpadEnter'],
  },
  switchMole: ['Period'],
  prevWeapon: [],
  nextWeapon: ['Comma'],
  weapons: WEAPONS.map((weapon) => [numpad(weapon.id + 1)]),
}

/** Keys that are not anybody's game input, the same in both layouts. */
const COMMON: Record<string, string[]> = {
  mute: ['KeyM'],
  pause: ['Escape'],
  // F3's default is the browser's find-next, which is exactly what should
  // not open over a match.
  netStats: ['F3', 'Backquote'],
  zoomIn: ['Equal', 'NumpadAdd'],
  zoomOut: ['Minus', 'NumpadSubtract'],
  zoomReset: ['Digit0', 'Numpad0'],
}

/** The text-entry test createInput uses by default, kept for while a match is live. */
function isTextField(target: unknown): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/** What one player has pressed since the last sample. */
interface Latches {
  tapped: Set<Held>
  weapon: number
  switchMole: boolean
}

export function createControls(options: ControlsOptions): GameControls {
  let layout: Layout = 'shared'
  let players: readonly PlayerKeys[] = [SHARED]
  let latches: Latches[] = []
  let keys = build()
  const out: Input[] = [0]

  function build(): ReturnType<typeof createInput> {
    const actions: Record<string, ActionSpec> = {}
    for (const [name, list] of Object.entries(COMMON)) actions[name] = { keys: list }
    players.forEach((player, p) => {
      for (const name of HELD) actions[`${p}.${name}`] = { keys: player.held[name] }
      actions[`${p}.switch`] = { keys: player.switchMole }
      if (player.prevWeapon.length > 0) actions[`${p}.prev`] = { keys: player.prevWeapon }
      if (player.nextWeapon.length > 0) actions[`${p}.next`] = { keys: player.nextWeapon }
      player.weapons.forEach((list, id) => {
        if (list.length > 0) actions[`${p}.weapon${id}`] = { keys: list }
      })
    })

    const input = createInput({
      target: options.target,
      actions,
      // Named for text fields, but it is the one question createInput asks
      // before it takes a key: "does this keypress belong to the page?"
      isTextEntry: (target: unknown) => !options.live() || isTextField(target),
    })

    latches = players.map(() => ({ tapped: new Set<Held>(), weapon: -1, switchMole: false }))
    players.forEach((player, p) => {
      const latch = latches[p]!
      for (const name of HELD) input.onPress(`${p}.${name}`, () => latch.tapped.add(name))
      input.onPress(`${p}.switch`, () => {
        latch.switchMole = true
      })
      player.weapons.forEach((list, id) => {
        if (list.length > 0) {
          input.onPress(`${p}.weapon${id}`, () => {
            latch.weapon = id
          })
        }
      })
      if (player.prevWeapon.length > 0) input.onPress(`${p}.prev`, () => cycle(p, -1))
      if (player.nextWeapon.length > 0) input.onPress(`${p}.next`, () => cycle(p, 1))
    })

    // Not game input: these act at once, on the keydown, and never reach a tick.
    input.onPress('pause', () => options.onPause())
    input.onPress('mute', () => options.onMute())
    input.onPress('netStats', () => options.onNetStats())
    input.onPress('zoomIn', () => options.onZoom(1))
    input.onPress('zoomOut', () => options.onZoom(-1))
    input.onPress('zoomReset', () => options.onZoom(0))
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
      keys.destroy()
      layout = next
      players = next === 'split' ? [LEFT, RIGHT] : [SHARED]
      keys = build()
      out.length = players.length
      out.fill(0)
    },

    sample(): readonly Input[] {
      keys.poll()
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
        })
        latch.tapped.clear()
        latch.weapon = -1
        latch.switchMole = false
      })
      return out
    },

    release(): void {
      keys.releaseAll()
      for (const latch of latches) {
        latch.tapped.clear()
        latch.weapon = -1
        latch.switchMole = false
      }
    },

    destroy(): void {
      keys.destroy()
    },
  }
}
