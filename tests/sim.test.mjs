// The tests to pass BEFORE going near the network, in the order GameBase's
// guide puts them: the simulation agrees with itself, and a rewind leaves no
// trace. No session, no socket, no relay. If either fails, no amount of
// netcode will help.
//
// Then the rules themselves: the ground, the weapons, the turns.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CRITTER_R,
  PHASE_OVER,
  PHASE_RETREAT,
  PHASE_TURN,
  WATER_Y,
  WEAPON_ROCKET,
  WEAPON_SHOTGUN,
  WORLD_W,
  createSim,
  drainEvents,
  fingerprint,
  normalizeRules,
  packInput,
  restore,
  snapshot,
  solidAt,
  step,
} from '../dist/sim/index.js'
import { TEST_RULES, scriptedInput } from './script.mjs'

const play = (state, from, to, inputFor = scriptedInput) => {
  for (let tick = from; tick < to; tick += 1) step(state, [inputFor(0, tick), inputFor(1, tick)])
  return state
}

/** Everything that decides the game, for comparing two states outright. */
const comparable = (state) => {
  const { events, terrainShared, ...rest } = state
  return rest
}

const press = (fields) =>
  packInput({ left: false, right: false, up: false, down: false, jump: false, flip: false, fire: false, weapon: -1, ...fields })

// -- determinism -------------------------------------------------------------

test('the same seed grows the same world', () => {
  const a = createSim(4242)
  const b = createSim(4242)
  assert.deepEqual(a.terrain, b.terrain)
  assert.deepEqual(a.critters, b.critters)
  assert.equal(fingerprint(a), fingerprint(b))
  const c = createSim(4243)
  assert.notDeepEqual(a.terrain, c.terrain, 'a different seed should be a different map')
})

test('the same seed and inputs give the same game, twice', () => {
  const a = play(createSim(4242, TEST_RULES), 0, 3000)
  const b = play(createSim(4242, TEST_RULES), 0, 3000)
  assert.equal(fingerprint(a), fingerprint(b))
  assert.deepEqual(comparable(a), comparable(b))
  // ...and the run actually did something: craters, damage, turns.
  assert.notEqual(a.terrainHash, createSim(4242, TEST_RULES).terrainHash, 'no crater was dug')
  assert.ok(a.turnNumber >= 4, `only ${a.turnNumber} turns were played`)
  assert.ok(a.critters.some((c) => c.hp < TEST_RULES.health), 'nobody was hurt')
})

test('it does not depend on when it is run', async () => {
  const first = fingerprint(play(createSim(7, TEST_RULES), 0, 900))
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(fingerprint(play(createSim(7, TEST_RULES), 0, 900)), first)
})

// -- rollback ----------------------------------------------------------------

test('a snapshot restores EXACTLY, so a rewind is invisible', () => {
  // Play to N, snapshot, wander off with different inputs (which dig craters
  // of their own), restore, replay: the result must be indistinguishable
  // from never having rewound — every field, and every pixel of the ground.
  const control = play(createSim(99, TEST_RULES), 0, 2400)

  for (const at of [400, 1100, 1700]) {
    const subject = play(createSim(99, TEST_RULES), 0, at)
    const snap = snapshot(subject)
    play(subject, at, at + 500, (seat, tick) => scriptedInput(1 - seat, tick + 77))
    restore(subject, snap)
    play(subject, at, 2400)
    assert.equal(fingerprint(subject), fingerprint(control), `rewind at ${at} left a trace`)
    assert.deepEqual(comparable(subject), comparable(control), `rewind at ${at}: a field was not restored`)
  }
})

test('a snapshot can be restored twice, and a reused buffer is refilled', () => {
  // The session restores the same snapshot more than once when corrections
  // arrive in a row, and hands back old snapshots to refill.
  const state = play(createSim(5, TEST_RULES), 0, 600)
  const snap = snapshot(state)
  const expected = fingerprint(state)
  for (let i = 0; i < 2; i += 1) {
    play(state, 600, 1200, (seat, tick) => scriptedInput(seat, tick * 3))
    restore(state, snap)
    assert.equal(fingerprint(state), expected)
  }
  const refilled = snapshot(play(state, 600, 900), snap)
  assert.equal(refilled, snap, 'the reused buffer should be the one returned')
  const after = fingerprint(state)
  play(state, 900, 1300)
  restore(state, refilled)
  assert.equal(fingerprint(state), after)
})

test('a crater after a snapshot does not dig into the snapshot', () => {
  // The terrain is shared by reference between the state and its snapshots
  // (copying 1.4 MB a tick would be absurd); the first crater must copy.
  const state = createSim(11, TEST_RULES)
  const snap = snapshot(state)
  const before = Uint8Array.from(snap.terrain)
  const shooter = state.critters[state.activeCritter]
  shooter.aim = -80
  step(state, [press({ fire: true }), press({ fire: true })])
  step(state, [0, 0])
  for (let i = 0; i < 30; i += 1) step(state, [0, 0])
  assert.notEqual(state.terrainHash, snap.terrainHash, 'the shot should have dug a crater')
  assert.notEqual(state.terrain, snap.terrain, 'the crater should have copied the ground first')
  assert.deepEqual(snap.terrain, before, "the snapshot's ground was dug into")
})

test('the generator rewinds with everything else', () => {
  const state = play(createSim(7, TEST_RULES), 0, 200)
  const snap = snapshot(state)
  const before = state.rngState
  play(state, 200, 1200)
  assert.notEqual(state.rngState, before, 'the generator should have advanced (wind changes every turn)')
  restore(state, snap)
  assert.equal(state.rngState, before)
})

// -- the world ---------------------------------------------------------------

test('every mole starts on dry land, clear of the earth', () => {
  for (const seed of [1, 2, 3, 99, 4242, 123456]) {
    const state = createSim(seed, { crittersPerTeam: 6 })
    assert.equal(state.critters.length, 12)
    for (const critter of state.critters) {
      assert.ok(critter.grounded, `seed ${seed}: mole ${critter.id} starts in the air`)
      assert.ok(critter.y < WATER_Y - CRITTER_R, `seed ${seed}: mole ${critter.id} starts in the sea`)
      assert.ok(!solidAt(state.terrain, critter.x, critter.y), `seed ${seed}: mole ${critter.id} is buried`)
    }
    // Standing, not balanced: two idle seconds later nobody has moved.
    const before = state.critters.map((c) => [c.x, c.y])
    for (let i = 0; i < 120; i += 1) step(state, [0, 0])
    for (const critter of state.critters) {
      assert.ok(critter.grounded, `seed ${seed}: mole ${critter.id} fell`)
      assert.deepEqual([critter.x, critter.y], before[critter.id], `seed ${seed}: mole ${critter.id} slid`)
    }
    // Both teams are on the map.
    assert.equal(new Set(state.critters.map((c) => c.team)).size, 2)
  }
})

test('the map is land in the middle and sea at the edges', () => {
  const state = createSim(31)
  const column = (x) => {
    let solid = 0
    for (let y = 0; y < WATER_Y; y += 1) solid += solidAt(state.terrain, x, y) ? 1 : 0
    return solid
  }
  assert.equal(column(10), 0, 'the left edge should be open water')
  assert.equal(column(WORLD_W - 10), 0, 'the right edge should be open water')
  assert.ok(column(WORLD_W / 2) > 100, 'the middle should be land')
})

// -- weapons and turns -------------------------------------------------------

test('a rocket fired into the ground digs a crater and hurts whoever is near', () => {
  const state = createSim(21, TEST_RULES)
  const shooter = state.critters[state.activeCritter]
  shooter.aim = -80
  const hp = shooter.hp
  step(state, [press({ fire: true }), press({ fire: true })])
  step(state, [0, 0])
  assert.equal(state.phase, PHASE_RETREAT, 'firing should start the retreat')
  const events = []
  for (let i = 0; i < 20; i += 1) {
    step(state, [0, 0])
    events.push(...drainEvents(state))
  }
  const blast = events.find((e) => e.type === 'explosion')
  assert.ok(blast, 'the rocket should have burst')
  assert.ok(!solidAt(state.terrain, Math.round(blast.x), Math.round(blast.y)), 'the crater should be empty')
  assert.ok(shooter.hp < hp, 'a rocket at your own feet hurts')
  assert.ok(events.some((e) => e.type === 'damage' && e.critter === shooter.id))
})

test('the shotgun fires twice on two presses, then the turn retreats', () => {
  const state = createSim(21, TEST_RULES)
  const team = state.activeTeam
  // Straight up, into open sky: a pellet into a nearby hill would hurt the
  // shooter, and getting hurt rightly ends the turn.
  state.critters[state.activeCritter].aim = 90
  const inputs = (input) => (team === 0 ? [input, 0] : [0, input])
  step(state, inputs(press({ weapon: WEAPON_SHOTGUN })))
  assert.equal(state.weapon[team], WEAPON_SHOTGUN)
  step(state, inputs(press({ fire: true })))
  assert.equal(state.phase, PHASE_TURN, 'one shot left')
  // Held, not pressed again: no second shot.
  for (let i = 0; i < 40; i += 1) step(state, inputs(press({ fire: true })))
  assert.equal(state.phase, PHASE_TURN)
  step(state, inputs(0))
  step(state, inputs(press({ fire: true })))
  assert.equal(state.phase, PHASE_RETREAT)
})

test('the weapon cannot change once it has been used this turn', () => {
  const state = createSim(21, TEST_RULES)
  const team = state.activeTeam
  const inputs = (input) => (team === 0 ? [input, 0] : [0, input])
  step(state, inputs(press({ weapon: WEAPON_SHOTGUN })))
  step(state, inputs(press({ fire: true })))
  step(state, inputs(press({ weapon: WEAPON_ROCKET })))
  assert.equal(state.weapon[team], WEAPON_SHOTGUN)
})

test('an idle turn times out and passes to the other team', () => {
  const state = createSim(8, { ...TEST_RULES, turnSeconds: 5 })
  const first = state.activeTeam
  for (let i = 0; i < 5 * 60 + 120; i += 1) step(state, [0, 0])
  assert.equal(state.phase, PHASE_TURN)
  assert.equal(state.activeTeam, 1 - first)
  assert.equal(state.turnNumber, 1)
})

test('the last team standing wins', () => {
  const state = createSim(8, TEST_RULES)
  for (const critter of state.critters) if (critter.team === 1) critter.hp = 0
  for (let i = 0; i < 2000 && state.phase !== PHASE_OVER; i += 1) step(state, [0, 0])
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 0)
  assert.ok(state.critters.every((c) => c.team === 0 || !c.alive))
})

test('rules from the wire are clamped, not trusted', () => {
  assert.deepEqual(normalizeRules({ crittersPerTeam: 99, health: -5, turnSeconds: 'x' }), {
    crittersPerTeam: 6,
    health: 10,
    turnSeconds: 45,
  })
  assert.deepEqual(normalizeRules(null), { crittersPerTeam: 4, health: 100, turnSeconds: 45 })
})
