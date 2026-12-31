// CONTROLLERS, at the browser edge, beside the keyboard (src/controls.ts).
//
// A controller plays the same match the keys do: what it holds and presses is
// folded into the same packed `Input` by src/controls.ts, so nothing past that
// file knows a pad from a key. This file is the pads themselves.
//
// TWO SEATS. The first controller picked up is seat 0 and the next seat 1, and
// a seat keeps its controller across matches and through unplugging (GameBase's
// `createPadSeats`). Taking turns and online there is one set of controls, so
// every controller plays it: one handheld, or a controller each, passed or
// not. In a free-for-all at one screen seat 0 is the left player and seat 1
// the right.
//
// THE BUTTONS ARE THE PLAYER'S. STANDARD below is only what a controller
// nobody has changed plays with. GameBase's `createBindings` keeps what a
// player chose (Settings, Controls), per seat and per controller, and has it
// in force from the moment the page loads.
//
// WHAT A CONTROLLER DOES NOT HAVE. Picking a weapon by its own button and
// setting a fuse are the keyboard's: there are more of them than buttons. The
// bumpers step through the weapons instead. Start is not here either: it is
// the menus' (GameBase's `createPadNav` sends Esc, which pauses and resumes).
//
// A BUTTON HELD ON THE WAY IN IS NOT A PRESS. A pressed on Resume must not
// throw the grenade. So a controller plays only once the match is live AND the
// controller has been seen with nothing held since it last was not.

import {
  createBindings,
  createInput,
  createPadSeats,
  type ActionSpec,
  type Bindings,
  type Input as Device,
} from '@ccllc/arcade/platform'

/** The actions a tick reads as held: the same seven the keyboard has. */
export const PAD_HELD = ['left', 'right', 'up', 'down', 'jump', 'flip', 'fire'] as const
export type PadHeld = (typeof PAD_HELD)[number]
/** The actions that happen once, on the press. */
export const PAD_PRESSED = ['switchMole', 'prevWeapon', 'nextWeapon', 'zoomIn', 'zoomOut', 'view'] as const
export type PadPressed = (typeof PAD_PRESSED)[number]
export type PadAction = PadHeld | PadPressed

/** In the order the settings table lists them. */
export const PAD_ACTIONS: readonly PadAction[] = [
  'left',
  'right',
  'up',
  'down',
  'fire',
  'jump',
  'flip',
  'switchMole',
  'prevWeapon',
  'nextWeapon',
  'zoomIn',
  'zoomOut',
  'view',
]

export const PAD_LABELS: Record<PadAction, string> = {
  left: 'Walk left',
  right: 'Walk right',
  up: 'Aim up',
  down: 'Aim down',
  fire: 'Fire (hold to charge)',
  jump: 'Jump',
  flip: 'Backflip',
  switchMole: 'Next mole (free-for-all)',
  prevWeapon: 'Previous weapon',
  nextWeapon: 'Next weapon',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  view: 'Change view (2D, 3D)',
}

/** Standard-mapping buttons and sticks for a controller nobody has changed. */
const STANDARD: Record<PadAction, NonNullable<ActionSpec['pad']>> = {
  left: { buttons: [14], axis: { index: 0, dir: -1 } },
  right: { buttons: [15], axis: { index: 0, dir: 1 } },
  up: { buttons: [12], axis: { index: 1, dir: -1 } },
  down: { buttons: [13], axis: { index: 1, dir: 1 } },
  fire: { buttons: [0, 7] },
  jump: { buttons: [1] },
  flip: { buttons: [3] },
  switchMole: { buttons: [2] },
  prevWeapon: { buttons: [4] },
  nextWeapon: { buttons: [5] },
  zoomIn: { axis: { index: 3, dir: -1 } },
  zoomOut: { axis: { index: 3, dir: 1 } },
  view: { buttons: [8] },
}

/** Start, in the standard mapping: the menus' button. */
const START = 9

export const PAD_SEATS = 2

/** Where a seat's choices are kept. Controller 1 is seat 0. */
export const padNamespace = (seat: number): string => `burrow-brawl.pad.p${seat + 1}`

/** What one controller holds, and has just pressed, on one tick. */
export interface PadSample {
  readonly held: ReadonlySet<PadHeld>
  readonly pressed: ReadonlySet<PadPressed>
}

export interface Pads {
  /** Each seat's buttons, for the settings page: `bindings[seat]`. */
  readonly bindings: readonly Bindings[]
  /**
   * One tick, one entry a seat. `live` is whether a match is being played
   * with nothing over it: while it is not, and until the controller has let
   * go of everything afterwards, a seat holds and presses nothing. The sets
   * are reused.
   */
  sample(live: boolean): readonly PadSample[]
  /** Forget what is held: a match starts, an overlay opens. */
  release(): void
  destroy(): void
}

export interface PadsOptions {
  /** Where `gamepadconnected` is heard. The window. */
  target: EventTarget
  /** Where pads come from; `navigator.getGamepads` by default. */
  getGamepads?: () => ArrayLike<Gamepad | null>
  /** Where the choices are kept; the browser's own storage by default. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
}

interface Seat {
  input: Device
  bindings: Bindings
  held: Set<PadHeld>
  pressed: Set<PadPressed>
  /** The press actions down at the last sample, so a hold is one press. */
  was: Set<PadPressed>
  /** Seen with nothing held since it last could not play. */
  armed: boolean
}

export function createPads(options: PadsOptions): Pads {
  const seats = createPadSeats(PAD_SEATS, options.getGamepads)
  const actions: Record<string, ActionSpec> = {}
  for (const action of PAD_ACTIONS) actions[action] = { keys: [], pad: STANDARD[action] }

  const all: Seat[] = []
  for (let seat = 0; seat < PAD_SEATS; seat += 1) {
    const input = createInput({ target: options.target, actions, getGamepads: seats.forSeat(seat) })
    const bindings = createBindings({
      input,
      namespace: padNamespace(seat),
      ...(options.storage ? { storage: options.storage } : {}),
      reserved: (control) =>
        'button' in control && control.button === START ? 'Start is the menus: it pauses and resumes.' : null,
    })
    all.push({ input, bindings, held: new Set(), pressed: new Set(), was: new Set(), armed: false })
  }

  return {
    bindings: all.map((seat) => seat.bindings),

    sample(live) {
      for (const seat of all) {
        seat.held.clear()
        seat.pressed.clear()
        seat.input.poll()
        if (!live || seat.input.capturing) {
          seat.armed = false
          seat.was.clear()
          continue
        }
        const idle = PAD_ACTIONS.every((action) => !seat.input.isDown(action))
        if (!seat.armed) {
          seat.armed = idle
          continue
        }
        for (const action of PAD_HELD) if (seat.input.isDown(action)) seat.held.add(action)
        for (const action of PAD_PRESSED) {
          if (!seat.input.isDown(action)) seat.was.delete(action)
          else if (!seat.was.has(action)) {
            seat.was.add(action)
            seat.pressed.add(action)
          }
        }
      }
      return all
    },

    release() {
      for (const seat of all) {
        seat.armed = false
        seat.was.clear()
        seat.held.clear()
        seat.pressed.clear()
      }
    },

    destroy() {
      for (const seat of all) {
        seat.bindings.destroy()
        seat.input.destroy()
      }
    },
  }
}
