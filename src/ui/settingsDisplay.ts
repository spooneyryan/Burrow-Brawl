// THE DISPLAY PANEL: how the game draws, on this machine only. Nothing here
// reaches the simulation or the other player, so it changes at once, even
// mid-match.

import { FRAME_CAPS, type SettingsStore } from './store.js'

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
  set.append(row)
  root.append(set)

  function refresh(): void {
    for (const radio of radios) radio.checked = Number(radio.value) === store.frameCap
  }
  refresh()
  return { refresh }
}
