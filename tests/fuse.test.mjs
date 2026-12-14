// Fuses the player sets (the number keys) and the keys that moved for them:
// weapons on the top letter row, fuses on 1 to 5.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PHASE_TURN,
  TPS,
  WEAPON_CLUSTER,
  WEAPON_GRENADE,
  WEAPON_ROCKET,
  WORLD_H,
  WORLD_W,
  createSim,
  fingerprint,
  fuseChoice,
  packInput,
  restore,
  snapshot,
  step,
  weaponChoice,
} from '../dist/sim/index.js'
import {
  BINDINGS_NAMESPACE,
  DEFAULT_BINDINGS,
  bindingsFrom,
  defineBindingsSettings,
  findConflicts,
  fuseAction,
  weaponAction,
} from '../dist/controls.js'
import { createSearch } from '../dist/cpu/index.js'
import { rehearse, shoot, shotPlan } from '../dist/cpu/policy.js'

const press = (fields) =>
  packInput({ left: false, right: false, up: false, down: false, jump: false, flip: false, fire: false, weapon: -1, ...fields })

function flatLand(top = 600) {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, top * WORLD_W)
  return land
}

/** One mole a side on flat ground, at the first turn. */
function duel(rules = {}) {
  const state = createSim(5, { crittersPerTeam: 1, windMax: 0, turnSeconds: 30, ...rules }, flatLand(600))
  state.critters.forEach((c, i) => Object.assign(c, { x: i === 0 ? 500 : 900, y: 590, vx: 0, vy: 0, grounded: true }))
  for (let i = 0; i < 600 && state.phase !== PHASE_TURN; i += 1) step(state, [0, 0])
  return state
}

/** The active team's seat gets `input`, the other nothing. */
const act = (state, input) => {
  const seats = [0, 0]
  seats[state.activeTeam % 2] = input
  step(state, seats)
}

test('the input carries a fuse choice of 1 to 7 seconds beside a weapon choice', () => {
  for (const fuse of [1, 3, 5, 7]) {
    const input = press({ fuse, weapon: WEAPON_CLUSTER })
    assert.equal(fuseChoice(input), fuse)
    assert.equal(weaponChoice(input), WEAPON_CLUSTER)
  }
  assert.equal(fuseChoice(press({})), 0)
  assert.equal(fuseChoice(press({ fuse: 9 })), 0, 'out of range is no choice')
})

test('a number key sets the grenade fuse it is thrown with, and it stays set', () => {
  const state = duel()
  const team = state.activeTeam
  assert.equal(state.fuse[team][WEAPON_GRENADE], state.rules.grenadeFuse, 'starts at the rules')
  act(state, press({ weapon: WEAPON_GRENADE }))
  act(state, press({ fuse: 1 }))
  assert.equal(state.fuse[team][WEAPON_GRENADE], TPS)
  assert.equal(state.fuse[team][WEAPON_CLUSTER], state.rules.clusterFuse, 'only the weapon in hand')
  act(state, press({ fire: true }))
  act(state, press({ fire: true }))
  act(state, press({}))
  const grenade = state.projectiles.find((p) => p.team === team)
  assert.ok(grenade, 'nothing was thrown')
  assert.ok(grenade.fuse <= TPS && grenade.fuse > TPS - 4, `thrown with ${grenade.fuse} ticks`)
  // It bursts a second after the throw.
  for (let i = 0; i < TPS + 2 && state.projectiles.includes(grenade); i += 1) step(state, [0, 0])
  assert.ok(!state.projectiles.includes(grenade), 'still flying after its fuse')
  assert.equal(state.fuse[team][WEAPON_GRENADE], TPS, 'the setting outlives the throw')
})

test('the number keys do nothing to a weapon without a fuse to set', () => {
  const state = duel()
  const team = state.activeTeam
  const before = state.fuse[team].slice()
  act(state, press({ weapon: WEAPON_ROCKET }))
  act(state, press({ fuse: 2 }))
  assert.deepEqual(state.fuse[team], before)
})

test('a fuse set is part of the match: rewound, and fingerprinted', () => {
  const state = duel()
  const team = state.activeTeam
  act(state, press({ weapon: WEAPON_GRENADE }))
  const snap = snapshot(state)
  const print = fingerprint(state)
  act(state, press({ fuse: 4 }))
  assert.equal(state.fuse[team][WEAPON_GRENADE], 4 * TPS)
  const changed = fingerprint(state)
  restore(state, snap)
  assert.equal(state.fuse[team][WEAPON_GRENADE], state.rules.grenadeFuse)
  assert.equal(fingerprint(state), print)
  // The same tick with and without the fuse differs only by the fuse.
  const other = duel()
  act(other, press({ weapon: WEAPON_GRENADE }))
  act(other, press({}))
  assert.notEqual(fingerprint(other), changed)
})

test('the CPU sets a fuse when its plan says so, and throws with it', () => {
  const state = duel()
  const team = state.activeTeam
  const plan = shotPlan({ weapon: WEAPON_GRENADE, facing: 1, aim: 30, charge: 40, fuse: 2 })
  rehearse(state, team, shoot(team, plan), 600)
  assert.equal(state.fuse[team][WEAPON_GRENADE], 2 * TPS)
  // The plan ends holding fire; letting go throws it on the next tick.
  act(state, press({}))
  const grenade = state.projectiles.find((p) => p.team === team)
  assert.ok(grenade && grenade.fuse <= 2 * TPS && grenade.fuse > 2 * TPS - 4, `fuse ${grenade?.fuse}`)
})

test('the CPU considers fuses when it searches throws', () => {
  const state = duel()
  let seed = 3
  const search = createSearch(state, state.activeTeam, 4, () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
  while (!search.run(1000)) {
    /* to the end */
  }
  const labels = search.ranked(400).map((r) => r.label)
  assert.ok(
    labels.some((l) => /(Grenade|Cluster).*fuse \d s/.test(l)),
    'no grenade or cluster plan with a fuse of its own was rehearsed',
  )
})

// -- the keys ------------------------------------------------------------------

test('weapons are on the top letter row, fuses on 1 to 5, and nothing clashes', () => {
  const shared = DEFAULT_BINDINGS.shared
  const row = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO']
  row.forEach((code, id) => assert.deepEqual(shared[weaponAction(id)], [code]))
  for (let s = 1; s <= 5; s += 1) assert.deepEqual(shared[fuseAction(s)], [`Digit${s}`, `Numpad${s}`])
  assert.deepEqual(shared.prevWeapon, ['BracketLeft'])
  assert.deepEqual(shared.nextWeapon, ['BracketRight'])
  assert.deepEqual(findConflicts(DEFAULT_BINDINGS), [])
})

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size
    },
  }
}

test('keys saved before the move: the old defaults move, keys a player chose stay', () => {
  // What version 1 saved: every key, defaults included. This player had
  // changed fire to F and the rocket to Numpad 9 only.
  const values = {}
  for (let id = 0; id < 9; id += 1) values[`shared.weapon${id}`] = `Digit${id + 1} Numpad${id + 1}`
  values['shared.weapon0'] = 'Numpad9'
  Object.assign(values, {
    'shared.left': 'ArrowLeft KeyA',
    'shared.right': 'ArrowRight KeyD',
    'shared.up': 'ArrowUp KeyW',
    'shared.down': 'ArrowDown KeyS',
    'shared.prevWeapon': 'KeyQ',
    'shared.nextWeapon': 'KeyE',
    'shared.fire': 'KeyF',
  })
  const storage = memoryStorage({ [`${BINDINGS_NAMESPACE}.settings`]: JSON.stringify({ v: 1, values }) })
  const bindings = bindingsFrom(defineBindingsSettings(storage).all())
  assert.deepEqual(bindings.shared.weapon1, ['KeyW'])
  assert.deepEqual(bindings.shared.weapon8, ['KeyO'])
  assert.deepEqual(bindings.shared.weapon0, ['Numpad9'], 'their own choice')
  assert.deepEqual(bindings.shared.fire, ['KeyF'], 'their own choice')
  assert.deepEqual(bindings.shared.up, ['ArrowUp'])
  assert.deepEqual(bindings.shared.prevWeapon, ['BracketLeft'])
  assert.deepEqual(bindings.shared.fuse1, ['Digit1', 'Numpad1'])
})
