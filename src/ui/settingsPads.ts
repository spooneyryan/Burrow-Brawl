// SETTINGS, the Controls tab: a controller's buttons, above the keys.
//
// One table per seat (src/pad.ts), each GameBase's `createControlsScreen`:
// press a cell, then the button or stick direction that should do it. A
// controller works the table itself (the d-pad moves, A presses a cell), and
// while a cell is listening the button pressed is the answer and not a click:
// the shell asks `capturing` before it lets a pad work the menus.
//
// A choice is in force at once, in a match under this dialog too: the tables
// change the same bindings the match plays with.

import { createControlsScreen, type ControlsScreen } from '@ccllc/arcade/platform'
import { PAD_ACTIONS, PAD_LABELS, type Pads } from '../pad.js'

export interface PadsPanel {
  /** True while a cell is waiting for its button. */
  readonly capturing: boolean
  /** The tab is on screen: watch for controllers and their buttons. */
  open(): void
  /** It is not: stop, and leave anything half-chosen as it was. */
  close(): void
}

const SEATS: readonly { title: string; note: string }[] = [
  {
    title: 'Controller 1',
    note: 'The first controller to press a button. Taking turns and online it plays whoever is in control; in a free-for-all on one screen, the left player.',
  },
  {
    title: 'Controller 2',
    note: 'The next one. Taking turns it plays too, so each of you can hold your own; in a free-for-all on one screen, the right player.',
  },
]

export function createPadsPanel(root: HTMLElement, pads: Pads): PadsPanel {
  const doc = root.ownerDocument
  const screens: ControlsScreen[] = []

  const intro = doc.createElement('p')
  intro.className = 'panel-note settings-intro pads-intro'
  intro.textContent =
    'Controllers: press a button on one to wake it. Choose a cell, then press the button or push the stick that should do it; Backspace empties a cell. Start pauses and is not for changing. Weapons are stepped through with two buttons, and fuses are on the keyboard.'
  const grid = doc.createElement('div')
  grid.className = 'keys-grid pads-grid'

  pads.bindings.forEach((bindings, seat) => {
    const section = doc.createElement('section')
    section.className = 'panel keys-set pads-set'
    const heading = doc.createElement('h3')
    heading.className = 'panel-title'
    heading.textContent = SEATS[seat]?.title ?? `Controller ${seat + 1}`
    const sub = doc.createElement('p')
    sub.className = 'panel-note'
    sub.textContent = SEATS[seat]?.note ?? ''
    const screen = createControlsScreen({
      bindings,
      actions: [...PAD_ACTIONS],
      labels: PAD_LABELS,
      devices: ['pad'],
    })
    screens.push(screen)
    section.append(heading, sub, screen.element)
    grid.append(section)
  })
  root.append(intro, grid)

  return {
    get capturing() {
      return screens.some((screen) => screen.capturing)
    },
    open() {
      for (const screen of screens) screen.open()
    },
    close() {
      for (const screen of screens) screen.close()
    },
  }
}
