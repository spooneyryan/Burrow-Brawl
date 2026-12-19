// THE DISPLAY PANEL: how the game draws and how loud it is, on this machine only. Nothing here
// reaches the simulation or the other player, so it changes at once, even
// mid-match.

import { VIEW_MODES, type ViewMode } from '../render/api.js'
import { DIRECT_LINKS, FRAME_CAPS, type DirectLink, type SettingsStore } from './store.js'

export const VIEW_LABELS: Record<ViewMode, string> = {
  '2d': 'Side on (2D)',
  third: 'Third person (3D)',
  first: 'First person (3D)',
}

const DIRECT_LABELS: Record<DirectLink, string> = {
  private: 'Games joined by code',
  always: 'Every online game',
  never: 'Never',
}

const DIRECT_SAID: Record<DirectLink, string> = {
  private: 'A direct connection only in games joined by code.',
  always: 'A direct connection in every online game.',
  never: 'Online games always go through the server.',
}

export interface DisplayPanel {
  refresh(): void
}

export function createDisplayPanel(root: HTMLElement, store: SettingsStore, status: (text: string) => void): DisplayPanel {
  const doc = root.ownerDocument

  const set = doc.createElement('fieldset')
  set.className = 'panel rules-group'
  const legend = doc.createElement('legend')
  legend.className = 'panel-title'
  legend.textContent = 'Drawing'
  set.append(legend)

  const row = doc.createElement('div')
  row.className = 'rule-row'
  const label = doc.createElement('span')
  label.className = 'rule-label'
  label.id = 'display-frame-cap-label'
  label.textContent = 'Frame rate cap'
  const control = doc.createElement('div')
  control.className = 'rule-control'
  const group = doc.createElement('div')
  group.className = 'seg-options'
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-labelledby', label.id)
  const radios: HTMLInputElement[] = []
  const viewRadios: HTMLInputElement[] = []
  for (const cap of FRAME_CAPS) {
    const option = doc.createElement('label')
    const radio = doc.createElement('input')
    radio.type = 'radio'
    radio.name = 'display-frame-cap'
    radio.value = String(cap)
    radio.addEventListener('change', () => {
      if (!radio.checked) return
      store.setFrameCap(cap)
      status(`At most ${cap} frames a second.`)
    })
    const pill = doc.createElement('span')
    pill.className = 'seg-pill'
    pill.textContent = `${cap} FPS`
    option.append(radio, pill)
    group.append(option)
    radios.push(radio)
  }
  control.append(group)
  const help = doc.createElement('p')
  help.className = 'rule-help'
  help.textContent =
    'The most frames a second the game draws. Your screen’s refresh rate is the most it can show: a 60 Hz screen shows 60 whatever this says. ' +
    'Moles and shots move smoothly between the game’s 60 steps a second at any rate. F2 shows the frame rate.'
  row.append(label, control, help)
  set.append(viewRow(), row)
  let volumeRange: HTMLInputElement | null = null
  let volumeNumber: HTMLInputElement | null = null
  const directRadios: HTMLInputElement[] = []
  root.append(set, soundGroup(), onlineGroup())

  // -- the view ----------------------------------------------------------------

  function viewRow(): HTMLElement {
    const line = doc.createElement('div')
    line.className = 'rule-row'
    const name = doc.createElement('span')
    name.className = 'rule-label'
    name.id = 'display-view-label'
    name.textContent = 'View'
    const box = doc.createElement('div')
    box.className = 'rule-control'
    const choices = doc.createElement('div')
    choices.className = 'seg-options'
    choices.setAttribute('role', 'radiogroup')
    choices.setAttribute('aria-labelledby', name.id)
    for (const mode of VIEW_MODES) {
      const option = doc.createElement('label')
      const radio = doc.createElement('input')
      radio.type = 'radio'
      radio.name = 'display-view'
      radio.value = mode
      radio.addEventListener('change', () => {
        if (!radio.checked) return
        store.setView(mode)
        status(`View: ${VIEW_LABELS[mode]}.`)
      })
      const pill = doc.createElement('span')
      pill.className = 'seg-pill'
      pill.textContent = VIEW_LABELS[mode]
      option.append(radio, pill)
      choices.append(option)
      viewRadios.push(radio)
    }
    box.append(choices)
    const note = doc.createElement('p')
    note.className = 'rule-help'
    note.textContent =
      'The same match either way, so it can change at any moment: V goes round the three while you play. ' +
      'In third person the wheel moves the camera in and out and a drag swings it round.'
    line.append(name, box, note)
    return line
  }

  // -- online -----------------------------------------------------------------

  function onlineGroup(): HTMLElement {
    const online = doc.createElement('fieldset')
    online.className = 'panel rules-group'
    const title = doc.createElement('legend')
    title.className = 'panel-title'
    title.textContent = 'Online'
    online.append(title)

    const line = doc.createElement('div')
    line.className = 'rule-row'
    const name = doc.createElement('span')
    name.className = 'rule-label'
    name.id = 'display-direct-label'
    name.textContent = 'Direct connection'
    const box = doc.createElement('div')
    box.className = 'rule-control'
    const choices = doc.createElement('div')
    choices.className = 'seg-options'
    choices.setAttribute('role', 'radiogroup')
    choices.setAttribute('aria-labelledby', name.id)
    for (const when of DIRECT_LINKS) {
      const option = doc.createElement('label')
      const radio = doc.createElement('input')
      radio.type = 'radio'
      radio.name = 'display-direct'
      radio.value = when
      radio.addEventListener('change', () => {
        if (!radio.checked) return
        store.setDirectLink(when)
        status(DIRECT_SAID[when])
      })
      const pill = doc.createElement('span')
      pill.className = 'seg-pill'
      pill.textContent = DIRECT_LABELS[when]
      option.append(radio, pill)
      choices.append(option)
      directRadios.push(radio)
    }
    box.append(choices)
    const note = doc.createElement('p')
    note.className = 'rule-help'
    note.textContent =
      'When both players allow it, an online game also connects your two browsers directly, which can cut the lag. ' +
      'A direct connection shares your IP address with the other player, and with Cloudflare’s STUN server, which helps the two browsers find each other. ' +
      'The game plays through the server whenever a direct connection is not allowed or cannot be made. Applies from the next game.'
    line.append(name, box, note)
    online.append(line)
    return online
  }

  // -- sound ------------------------------------------------------------------

  function soundGroup(): HTMLElement {
    const sound = doc.createElement('fieldset')
    sound.className = 'panel rules-group'
    const title = doc.createElement('legend')
    title.className = 'panel-title'
    title.textContent = 'Sound'
    sound.append(title)

    const line = doc.createElement('div')
    line.className = 'rule-row'
    const name = doc.createElement('label')
    name.className = 'rule-label'
    name.htmlFor = 'display-volume'
    name.textContent = 'Volume'
    const box = doc.createElement('div')
    box.className = 'rule-control'
    const range = doc.createElement('input')
    range.type = 'range'
    range.min = '0'
    range.max = '100'
    range.step = '5'
    range.tabIndex = -1
    range.setAttribute('aria-hidden', 'true')
    range.addEventListener('input', () => store.setVolume(Number(range.value)))
    const number = doc.createElement('input')
    number.type = 'number'
    number.id = 'display-volume'
    number.className = 'rule-number'
    number.min = '0'
    number.max = '100'
    number.step = '5'
    number.inputMode = 'numeric'
    number.addEventListener('change', () => {
      const value = Number.parseFloat(number.value)
      if (Number.isFinite(value)) {
        store.setVolume(value)
        status(store.volume === 0 ? 'Volume off.' : `Volume ${store.volume}%.`)
      }
      refresh()
    })
    const unit = doc.createElement('span')
    unit.className = 'rule-unit'
    unit.textContent = '%'
    box.append(range, number, unit)
    const note = doc.createElement('p')
    note.className = 'rule-help'
    note.textContent = 'How loud the game is. M still turns the sound off and on in a match.'
    line.append(name, box, note)
    sound.append(line)
    volumeRange = range
    volumeNumber = number
    return sound
  }

  function refresh(): void {
    for (const radio of radios) radio.checked = Number(radio.value) === store.frameCap
    for (const radio of viewRadios) radio.checked = radio.value === store.view
    for (const radio of directRadios) radio.checked = radio.value === store.directLink
    if (volumeRange) volumeRange.value = String(store.volume)
    if (volumeNumber && (doc.activeElement !== volumeNumber || volumeNumber.value === '')) volumeNumber.value = String(store.volume)
  }
  refresh()
  return { refresh }
}
