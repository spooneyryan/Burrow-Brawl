// THE KEYBOARD, at the browser edge.
//
// Keys become named actions (GameBase's createInput), and actions become one
// packed `Input` per tick (src/sim/input.ts). Nothing past this file ever sees
// a key: the simulation sees the integer, and the shell sees a few callbacks
// for the keys that are not game input at all (pause, mute, net stats).
//
// THE KEYBOARD IS SHARED WITH THE MENUS. A focused button wants Enter and
// Space, a radio group wants the arrows, and createInput would otherwise
// swallow all of them (it prevents the default of every bound key). So keys
// belong to the match only while `live()` says one is being played with
// nothing over it; the rest of the time they go to the page untouched.
//
// PRESSES ARE LATCHED, NOT POLLED. A tick samples what is held at that moment,
// and a key pressed and released between two samples — a quick tap, or a
// hidden tab sampling a second of ticks at once — would never be seen. Every
// press is therefore held for at least the next sample. Weapon choices are the
// same latch, sent on one tick only, because the simulation reads them as
// "switch to this" rather than as a held button.

import { createInput, type ActionSpec } from '@ccllc/arcade/platform'
import { WEAPONS, packInput, type Input } from './sim/index.js'

/** What the Q/E keys step from: the weapon on screen, and what is left of each. */
export interface WeaponSelection {
  weapon: number
  /** Rounds left per weapon; -1 is unlimited, 0 cannot be chosen. */
  ammo: readonly number[]
}

export interface ControlsOptions {
  /** Where to listen. The window, normally: keys work wherever focus is. */
  target: EventTarget
  /** True while the keyboard belongs to the match rather than to the page. */
  live(): boolean
  /** The selection Q and E step from, or null when there is no match. */
  selection(): WeaponSelection | null
  onPause(): void
  onMute(): void
  onNetStats(): void
}

export interface GameControls {
  /** One tick's input, packed. Call once per tick: it consumes the latches. */
  sample(): Input
  /** Forget every held key and pending press: a match starts, an overlay opens. */
  release(): void
  destroy(): void
}

/** The actions a tick reads as held. */
const HELD = ['left', 'right', 'up', 'down', 'jump', 'flip', 'fire'] as const
type Held = (typeof HELD)[number]

const weaponAction = (id: number): string => `weapon${id + 1}`

function actionMap(): Record<string, ActionSpec> {
  const actions: Record<string, ActionSpec> = {
    left: { keys: ['ArrowLeft', 'KeyA'] },
    right: { keys: ['ArrowRight', 'KeyD'] },
    up: { keys: ['ArrowUp', 'KeyW'] },
    down: { keys: ['ArrowDown', 'KeyS'] },
    fire: { keys: ['Space'] },
    jump: { keys: ['Enter', 'NumpadEnter'] },
    flip: { keys: ['Backspace'] },
    prevWeapon: { keys: ['KeyQ'] },
    nextWeapon: { keys: ['KeyE'] },
    mute: { keys: ['KeyM'] },
    pause: { keys: ['Escape'] },
    // F3's default is the browser's find-next, which is exactly what should
    // not open over a match.
    netStats: { keys: ['F3', 'Backquote'] },
  }
  // From the weapon table rather than a fixed four, so a fifth weapon gets
  // its number key with nothing to remember here.
  for (const weapon of WEAPONS) {
    if (weapon.id > 8) continue
    actions[weaponAction(weapon.id)] = { keys: [`Digit${weapon.id + 1}`, `Numpad${weapon.id + 1}`] }
  }
  return actions
}

/** The text-entry test createInput uses by default, kept for while a match is live. */
function isTextField(target: unknown): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function createControls(options: ControlsOptions): GameControls {
  const keys = createInput({
    target: options.target,
    actions: actionMap(),
    // Named for text fields, but it is the one question createInput asks
    // before it takes a key: "does this keypress belong to the page?"
    isTextEntry: (target: unknown) => !options.live() || isTextField(target),
  })

  const tapped = new Set<Held>()
  let pendingWeapon = -1

  for (const name of HELD) keys.onPress(name, () => tapped.add(name))

  for (const weapon of WEAPONS) {
    keys.onPress(weaponAction(weapon.id), () => {
      pendingWeapon = weapon.id
    })
  }

  /**
   * Q and E. The step is worked out here, from the selection on screen,
   * because the input carries a weapon to switch TO rather than a direction.
   * Empty weapons are stepped over: the simulation would refuse them anyway.
   */
  const cycle = (direction: 1 | -1): void => {
    const selection = options.selection()
    if (!selection) return
    const count = WEAPONS.length
    // A second press before the first was sent steps on from the first.
    const from = pendingWeapon >= 0 ? pendingWeapon : selection.weapon
    for (let k = 1; k < count; k += 1) {
      const candidate = (((from + direction * k) % count) + count) % count
      if (selection.ammo[candidate] !== 0) {
        pendingWeapon = candidate
        return
      }
    }
  }
  keys.onPress('prevWeapon', () => cycle(-1))
  keys.onPress('nextWeapon', () => cycle(1))

  // Not game input: these act at once, on the keydown, and never reach a tick.
  keys.onPress('pause', () => options.onPause())
  keys.onPress('mute', () => options.onMute())
  keys.onPress('netStats', () => options.onNetStats())

  const down = (name: Held): boolean => keys.isDown(name) || tapped.has(name)

  return {
    sample(): Input {
      keys.poll()
      const input = packInput({
        left: down('left'),
        right: down('right'),
        up: down('up'),
        down: down('down'),
        jump: down('jump'),
        flip: down('flip'),
        fire: down('fire'),
        weapon: pendingWeapon,
      })
      tapped.clear()
      pendingWeapon = -1
      return input
    },

    release(): void {
      keys.releaseAll()
      tapped.clear()
      pendingWeapon = -1
    },

    destroy(): void {
      keys.destroy()
    },
  }
}
