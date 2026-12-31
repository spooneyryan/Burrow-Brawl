// THE SETTINGS DIALOG: Controls, Advanced rules and Display, three tabs of
// one card; and the TEAMS WINDOW, the same card showing only the teams.
//
// Settings is opened from the home screen's Settings button, the rules
// panel's "More rules…", and the pause dialog; Teams from the Teams button
// under the menu's teams count. Everything it changes goes through the
// settings store (src/ui/store.ts), which saves it and tells the home screen,
// so the two always show the same thing. Keys change at once, even mid-match;
// rules and teams are what the NEXT match is built from.
//
// Modal, keyboard first: Tab stays inside, the tabs are a tablist (arrows,
// Home, End), Esc or Done closes it and focus goes back to the button that
// opened it. It hears every key before anything else on the page does (the
// window's capture phase), so its Esc never also pauses or backs out of a
// menu screen, and a key being bound never reaches the match.

import { part, trapTab } from './dom.js'
import { createDisplayPanel } from './settingsDisplay.js'
import { createKeysPanel } from './settingsKeys.js'
import { createPadsPanel } from './settingsPads.js'
import type { Pads } from '../pad.js'
import { createRulesPanel } from './settingsRules.js'
import { createTeamsPanel } from './settingsTeams.js'
import type { SettingsStore } from './store.js'

export type SettingsTab = 'controls' | 'rules' | 'display'
/** What the card can show: a tab of Settings, or the Teams window. */
export type SettingsPage = SettingsTab | 'teams'

export interface SettingsShowOptions {
  /** Which tab to open on, or 'teams' for the Teams window. Default: the last tab shown. */
  tab?: SettingsPage
  /** Opened over a match: say that rules and teams wait for the next one. */
  inMatch?: boolean
}

export interface SettingsDialog {
  readonly open: boolean
  /** A controller cell is waiting for its button: the pad is not working the menus. */
  readonly capturingPad: boolean
  /** Open it; `opener` gets focus back when it closes. */
  show(opener: HTMLElement | null, options?: SettingsShowOptions): void
  /** Close it. `refocus` false leaves focus where it is (the caller moves it). */
  hide(refocus?: boolean): void
  /** A line under the tabs: what just changed, or what went wrong. */
  status(text: string, error?: boolean): void
  destroy(): void
}

const TABS: readonly SettingsTab[] = ['controls', 'rules', 'display']

export function createSettings(root: HTMLElement, store: SettingsStore, pads: Pads): SettingsDialog {
  const doc = root.ownerDocument
  const win = doc.defaultView ?? window
  const card = part(root, '.settings-card', HTMLElement)
  const done = part(root, '#settings-done', HTMLButtonElement)
  const note = part(root, '#settings-note', HTMLElement)
  const statusLine = part(root, '#settings-status', HTMLElement)
  const title = part(root, '#settings-title', HTMLElement)
  const tablist = part(root, '.settings-tabs', HTMLElement)
  const teamsPanel = part(root, '#settings-teams', HTMLElement)
  const tabs = Object.fromEntries(TABS.map((tab) => [tab, part(root, `#settings-tab-${tab}`, HTMLButtonElement)])) as Record<
    SettingsTab,
    HTMLButtonElement
  >
  const panels = Object.fromEntries(TABS.map((tab) => [tab, part(root, `#settings-${tab}`, HTMLElement)])) as Record<
    SettingsTab,
    HTMLElement
  >

  let current: SettingsTab = 'controls'
  let opener: HTMLElement | null = null

  function status(text: string, error = false): void {
    statusLine.textContent = text
    statusLine.classList.toggle('is-error', error)
  }

  // Controllers first: two short tables, and a controller has to walk the page to reach them.
  const padsPanel = createPadsPanel(panels.controls, pads)
  const keys = createKeysPanel(panels.controls, store, status)
  const teams = createTeamsPanel(teamsPanel, store, (text) => status(text))
  const rules = createRulesPanel(panels.rules, store, (text) => status(text))
  const display = createDisplayPanel(panels.display, store, (text) => status(text))

  const unsubscribe = store.subscribe((what) => {
    if (what === 'keys') keys.refresh()
    if (what === 'teams' || what === 'rules') teams.refresh()
    if (what === 'rules') rules.refresh()
    if (what === 'display') display.refresh()
  })

  /** Settings with its tabs, or the Teams window. */
  function setTeamsWindow(on: boolean): void {
    title.textContent = on ? 'Teams' : 'Settings'
    tablist.hidden = on
    teamsPanel.hidden = !on
    card.classList.toggle('is-teams', on)
    if (on) {
      keys.cancel()
      padsPanel.close()
      for (const name of TABS) panels[name].hidden = true
      teamsPanel.scrollTop = 0
    }
  }

  function select(tab: SettingsTab, focus = false): void {
    if (tab !== current) {
      keys.cancel()
      status('')
    }
    current = tab
    setTeamsWindow(false)
    for (const name of TABS) {
      const on = name === tab
      tabs[name].setAttribute('aria-selected', String(on))
      tabs[name].tabIndex = on ? 0 : -1
      tabs[name].classList.toggle('is-current', on)
      panels[name].hidden = !on
    }
    panels[tab].scrollTop = 0
    // The controller tables listen only while they can be seen.
    if (tab === 'controls' && !root.hidden) padsPanel.open()
    else padsPanel.close()
    if (focus) tabs[tab].focus()
  }

  TABS.forEach((tab, index) => {
    tabs[tab].addEventListener('click', () => select(tab))
    tabs[tab].addEventListener('keydown', (event) => {
      let next = -1
      if (event.key === 'ArrowRight') next = (index + 1) % TABS.length
      else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = TABS.length - 1
      if (next < 0) return
      event.preventDefault()
      select(TABS[next]!, true)
    })
  })

  done.addEventListener('click', () => hide())

  // A click on the dimmed backdrop, outside the card, closes it too.
  root.addEventListener('pointerdown', (event) => {
    if (event.target === root) hide()
  })

  /** Every key, first: see the header. */
  const onKeyDown = (event: KeyboardEvent): void => {
    if (root.hidden) return
    if (keys.onKey(event)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      hide()
    } else if (event.key === 'Tab') {
      // Kept to this dialog: the pause card or the menu may be under it.
      event.stopPropagation()
      trapTab(card, event)
    }
  }
  const onKeyUp = (event: KeyboardEvent): void => {
    if (!root.hidden) keys.onKeyUp(event)
  }
  win.addEventListener('keydown', onKeyDown, true)
  win.addEventListener('keyup', onKeyUp, true)

  function hide(refocus = true): void {
    if (root.hidden) return
    keys.cancel()
    padsPanel.close()
    root.hidden = true
    status('')
    const back = opener
    opener = null
    if (refocus && back && back.isConnected && !back.closest('[hidden]')) back.focus()
  }

  select(current)

  return {
    get open() {
      return !root.hidden
    },

    get capturingPad() {
      return padsPanel.capturing
    },

    show(from, options = {}) {
      opener = from
      const notes = [
        options.inMatch ? 'Keys change at once. Rules and teams are used from the next match.' : '',
        store.persistent ? '' : 'This browser is not keeping settings: they will last only until you close this tab.',
      ].filter(Boolean)
      note.hidden = notes.length === 0
      note.textContent = notes.join(' ')
      note.classList.toggle('is-warning', !store.persistent)
      status('')
      keys.refresh()
      teams.refresh()
      rules.refresh()
      root.hidden = false
      if (options.tab === 'teams') {
        setTeamsWindow(true)
        teamsPanel.focus()
      } else {
        select(options.tab ?? current, true)
      }
    },

    hide,
    status,

    destroy() {
      padsPanel.close()
      unsubscribe()
      win.removeEventListener('keydown', onKeyDown, true)
      win.removeEventListener('keyup', onKeyUp, true)
    },
  }
}
