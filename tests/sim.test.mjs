// The tests to pass BEFORE going near the network, in the order GameBase's
// guide puts them: the simulation agrees with itself, and a rewind leaves no
// trace. No session, no socket, no relay. If either fails, no amount of
// netcode will help.
//
// Then the rules themselves: the ground, the weapons, the turns.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BIT_SWITCH,
  CRITTER_R,
  DEFAULT_RULES,
  RULE_FIELDS,
  FREE_RELOAD_TICKS,
  MODE_FREE,
  PHASE_FREE,
  PHASE_OVER,
  PHASE_RETREAT,
  PHASE_TURN,
  WATER_Y,
  WEAPON_ROCKET,
  WEAPON_SHOTGUN,
  WIND_CHANGE_TICKS,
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
  WEAPONS,
} from '../dist/sim/index.js'
import { FREE_RULES, TEST_RULES, freeInput, scriptedInput } from './script.mjs'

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
  const rules = normalizeRules({
    crittersPerTeam: 99,
    health: -5,
    turnSeconds: 'x',
    mode: 7,
    teams: 4,
    walkSpeed: 1e9,
    ammo: [0, 0, 0, 0, 0, 'x', 0, 0, 0, 0],
    damage: 'lots',
  })
  assert.equal(rules.crittersPerTeam, 6)
  assert.equal(rules.health, 10)
  assert.equal(rules.turnSeconds, DEFAULT_RULES.turnSeconds)
  assert.equal(rules.mode, MODE_FREE)
  assert.equal(rules.teams, 2, 'free-for-all is two teams')
  assert.equal(rules.walkSpeed, 180)
  // Nothing left to fire but a shield: the rocket comes back.
  assert.deepEqual(rules.ammo, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0])
  assert.deepEqual(rules.damage, WEAPONS.map(() => 100))
  assert.equal(normalizeRules({ teams: 9 }).teams, 4)
  assert.deepEqual(normalizeRules(null), DEFAULT_RULES)
  // Every setting's default is inside its own range, and is what DEFAULT_RULES holds.
  for (const field of RULE_FIELDS) {
    assert.ok(field.min <= field.default && field.default <= field.max, `${field.key}: default out of range`)
    assert.equal(DEFAULT_RULES[field.key], field.default, field.key)
  }
})

// -- free-for-all --------------------------------------------------------------

const SWITCH = 1 << BIT_SWITCH

test('free-for-all: every team controls a mole at once, with no turns', () => {
  const state = createSim(21, FREE_RULES)
  assert.equal(state.phase, PHASE_FREE)
  assert.equal(state.activeTeam, -1)
  const ids = state.selected.slice()
  assert.ok(ids.every((id) => id >= 0 && state.critters[id].team === state.selected.indexOf(id)))
  const before = ids.map((id) => state.critters[id].aim)
  // Both raise their aim on the same ticks: both are obeyed.
  for (let i = 0; i < 20; i += 1) step(state, [press({ up: true }), press({ up: true })])
  ids.forEach((id, team) => assert.ok(state.critters[id].aim > before[team], `team ${team} was not obeyed`))
})

test('free-for-all: Tab hands control to the next mole, and round again', () => {
  const state = createSim(21, FREE_RULES)
  drainEvents(state)
  const first = state.selected[0]
  step(state, [SWITCH, 0])
  const second = state.selected[0]
  assert.notEqual(second, first)
  assert.equal(state.critters[second].team, 0)
  assert.ok(drainEvents(state).some((e) => e.type === 'select' && e.team === 0 && e.critter === second))
  // Held, not pressed again: no further switch.
  for (let i = 0; i < 10; i += 1) step(state, [SWITCH, 0])
  assert.equal(state.selected[0], second)
  assert.equal(state.selected[1], createSim(21, FREE_RULES).selected[1], 'the other team kept its mole')
  // Once round the team comes back to the first.
  for (let k = 1; k < FREE_RULES.crittersPerTeam; k += 1) {
    step(state, [0, 0])
    step(state, [SWITCH, 0])
  }
  assert.equal(state.selected[0], first)
})

test('free-for-all: a weapon reloads after its last shot, then fires again', () => {
  const state = createSim(21, FREE_RULES)
  state.critters[state.selected[0]].aim = 90
  const fires = () => drainEvents(state).filter((e) => e.type === 'fire' && e.team === 0).length
  drainEvents(state)
  step(state, [press({ fire: true }), 0])
  step(state, [0, 0])
  assert.equal(fires(), 1, 'a tap of fire throws at minimum power')
  assert.equal(state.shotsLeft[0], 0)
  assert.ok(state.cooldown[0] > FREE_RELOAD_TICKS - 5, 'reloading')
  // Pressing during the reload does nothing.
  for (let i = 0; i < 30; i += 1) step(state, [i % 2 ? press({ fire: true }) : 0, 0])
  assert.equal(fires(), 0)
  for (let i = 0; i < FREE_RELOAD_TICKS; i += 1) step(state, [0, 0])
  assert.equal(state.cooldown[0], 0)
  assert.equal(state.shotsLeft[0], 1)
  // A weapon can be chosen after a reload, and the shotgun's pair then
  // reloads after its second shot.
  step(state, [press({ weapon: WEAPON_SHOTGUN }), 0])
  assert.equal(state.weapon[0], WEAPON_SHOTGUN)
  step(state, [press({ fire: true }), 0])
  for (let i = 0; i < 40; i += 1) step(state, [0, 0])
  step(state, [press({ fire: true }), 0])
  assert.equal(fires(), 2)
  assert.ok(state.cooldown[0] > 0 && state.shotsLeft[0] === 0)
})

test('free-for-all: the fallen go at once, and control passes on', () => {
  const state = createSim(8, FREE_RULES)
  const doomed = state.critters[state.selected[1]]
  assert.ok(doomed.grounded)
  doomed.hp = 0
  drainEvents(state)
  step(state, [0, 0])
  const events = drainEvents(state)
  assert.equal(doomed.alive, false)
  assert.ok(events.some((e) => e.type === 'death' && e.critter === doomed.id))
  const next = state.selected[1]
  assert.ok(next >= 0 && next !== doomed.id && state.critters[next].alive && state.critters[next].team === 1)
  assert.ok(events.some((e) => e.type === 'select' && e.team === 1 && e.critter === next))
  assert.equal(state.phase, PHASE_FREE, 'the match goes on')
})

test('free-for-all: the last team standing wins', () => {
  const state = createSim(8, FREE_RULES)
  for (const critter of state.critters) if (critter.team === 0) critter.hp = 0
  for (let i = 0; i < 2000 && state.phase !== PHASE_OVER; i += 1) step(state, [0, 0])
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 1)
  assert.deepEqual(state.selected, [-1, -1])
})

test('free-for-all: the wind changes on its own', () => {
  const state = createSim(3, FREE_RULES)
  const seen = new Set([state.wind])
  for (let change = 0; change < 6; change += 1) {
    for (let i = 0; i < WIND_CHANGE_TICKS; i += 1) step(state, [0, 0])
    seen.add(state.wind)
  }
  // Seven draws from twenty-one values, and the seed fixes the answer.
  assert.ok(seen.size > 1, 'the wind never changed')
})

test('free-for-all: the same inputs give the same brawl, and a rewind is invisible', () => {
  const playFree = (state, from, to, inputFor = freeInput) => play(state, from, to, inputFor)
  const control = playFree(createSim(99, FREE_RULES), 0, 2400)
  assert.equal(fingerprint(control), fingerprint(playFree(createSim(99, FREE_RULES), 0, 2400)))
  // The brawl did something: craters, damage, and a switch of mole.
  assert.notEqual(control.terrainHash, createSim(99, FREE_RULES).terrainHash, 'no crater was dug')
  assert.ok(control.critters.some((c) => c.hp < FREE_RULES.health), 'nobody was hurt')

  for (const at of [500, 1300]) {
    const subject = playFree(createSim(99, FREE_RULES), 0, at)
    const snap = snapshot(subject)
    playFree(subject, at, at + 400, (seat, tick) => freeInput(1 - seat, tick + 51))
    restore(subject, snap)
    playFree(subject, at, 2400)
    assert.equal(fingerprint(subject), fingerprint(control), `rewind at ${at} left a trace`)
    assert.deepEqual(comparable(subject), comparable(control), `rewind at ${at}: a field was not restored`)
  }
})
