// Controllers (src/pad.ts): what a seat holds and presses, when it may play,
// and that what a player chose is kept.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createPads, padNamespace } from '../dist/pad.js'

function rig(storage = fakeStorage()) {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }))
  const pad = { id: 'Test Pad', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons }
  const pads = createPads({ target: new EventTarget(), getGamepads: () => [pad], storage })
  const press = (index, on = true) => {
    buttons[index].pressed = on
    buttons[index].value = on ? 1 : 0
  }
  return { pads, pad, press, storage }
}

function fakeStorage() {
  const map = new Map()
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
  }
}

test('a controller plays only once it has been seen with nothing held', () => {
  const { pads, press } = rig()
  press(0) // A, still down from pressing Resume
  assert.equal(pads.sample(true)[0].held.size, 0)
  assert.equal(pads.sample(true)[0].held.size, 0, 'held through: still not a press')
  press(0, false)
  pads.sample(true)
  press(0)
  assert.deepEqual([...pads.sample(true)[0].held], ['fire'])
})

test('nothing is played while the match is not live, and it re-arms afterwards', () => {
  const { pads, press } = rig()
  pads.sample(true)
  press(1)
  assert.equal(pads.sample(false)[0].held.size, 0)
  assert.equal(pads.sample(true)[0].held.size, 0, 'B was down when the match came back')
  press(1, false)
  pads.sample(true)
  press(1)
  assert.deepEqual([...pads.sample(true)[0].held], ['jump'])
})

test('a held bumper is one press, and the stick walks', () => {
  const { pads, pad, press } = rig()
  pads.sample(true)
  press(5)
  assert.deepEqual([...pads.sample(true)[0].pressed], ['nextWeapon'])
  assert.equal(pads.sample(true)[0].pressed.size, 0)
  press(5, false)
  pad.axes[0] = -1
  assert.deepEqual([...pads.sample(true)[0].held], ['left'])
})

test('release forgets, and the second seat is empty with one controller', () => {
  const { pads, press } = rig()
  pads.sample(true)
  press(0)
  assert.equal(pads.sample(true)[0].held.size, 1)
  pads.release()
  assert.equal(pads.sample(true)[0].held.size, 0)
  assert.equal(pads.sample(true)[1].held.size, 0)
})

test('a button a player chose is kept, and Start is refused', () => {
  const first = rig()
  first.pads.sample(true)
  assert.deepEqual(first.pads.bindings[0].assign('jump', { button: 0 }), { ok: true })
  assert.equal(first.pads.bindings[0].assign('jump', { button: 9 }).ok, false)
  assert.ok(first.storage.getItem(`${padNamespace(0)}.bindings`))
  first.pads.destroy()

  const next = rig(first.storage)
  next.pads.sample(true)
  next.press(0)
  assert.deepEqual([...next.pads.sample(true)[0].held], ['jump'], 'A jumps now')
  next.press(0, false)
  next.pads.sample(true)
  next.press(1)
  assert.deepEqual([...next.pads.sample(true)[0].held], ['fire'], 'and B, which jumped, fires: they swapped')
})
