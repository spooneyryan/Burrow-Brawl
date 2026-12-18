// Placing moles (Rules.placing): before the first turn the teams take turns
// placing their moles, by cursor and fire or by a clicked place.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BIT_FIRE,
  BIT_RIGHT,
  CRITTER_R,
  KIN_SLOT,
  MODE_FREE,
  PHASE_FREE,
  PHASE_PLACE,
  PHASE_TURN,
  PLACE_TICKS,
  PLACING_TURNS,
  WATER_Y,
  WORLD_H,
  WORLD_W,
  createSim,
  drainEvents,
  fingerprint,
  packInput,
  placeSpot,
  restore,
  seatOf,
  snapshot,
  step,
} from '../dist/sim/index.js'
import { createLocalThinker, createPilot, CPU_NORMAL, CPU_PERSON } from '../dist/cpu/index.js'

const FLOOR = 600
const STAND = FLOOR - CRITTER_R - 1

function flatLand() {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, FLOOR * WORLD_W)
  return land
}

const RULES = { placing: PLACING_TURNS, crittersPerTeam: 2, windMax: 0, turnSeconds: 30 }
const NONE = { left: false, right: false, up: false, down: false, jump: false, flip: false, fire: false, weapon: -1 }
const click = (x, y) => packInput({ ...NONE, place: { x, y } })

/** The input for the placing team's seat, nothing in the other. */
function forPlacer(state, input) {
  const seats = [0, 0]
  seats[seatOf(state.activeTeam)] = input
  return seats
}

function tick(state, input = 0) {
  step(state, forPlacer(state, input))
  return drainEvents(state)
}

test('placing: the match opens with every playing mole off the land, kin scattered', () => {
  const state = createSim(5, { ...RULES, kin: 1 }, flatLand())
  assert.equal(state.phase, PHASE_PLACE)
  for (const c of state.critters) assert.equal(c.alive, c.slot >= KIN_SLOT, `${c.id}: only kin are on the land`)
  const mole = state.critters[state.activeCritter]
  assert.equal(mole.team, state.activeTeam)
  assert.equal(mole.slot, 0, 'each team places its first mole first')
})

test('placing: teams take turns, one mole each, and the first to place takes the first turn', () => {
  const state = createSim(5, { ...RULES, teams: 3 }, flatLand())
  const first = state.activeTeam
  const order = []
  for (let i = 0; i < 6; i += 1) {
    assert.equal(state.phase, PHASE_PLACE)
    const mole = state.critters[state.activeCritter]
    order.push([mole.team, mole.slot])
    const events = tick(state, click(100 + i * 230, 300))
    assert.ok(events.some((e) => e.type === 'placed' && e.critter === mole.id), `placement ${i} should go down`)
    assert.ok(mole.alive)
    assert.equal(mole.y, STAND, 'it drops to the ground under the point')
    assert.ok(Math.abs(mole.x - (100 + i * 230)) <= 4, 'where it was clicked, to the grid')
  }
  const teams = [first, (first + 1) % 3, (first + 2) % 3]
  assert.deepEqual(order, [
    [teams[0], 0], [teams[1], 0], [teams[2], 0],
    [teams[0], 1], [teams[1], 1], [teams[2], 1],
  ])
  assert.equal(state.phase, PHASE_TURN)
  assert.equal(state.activeTeam, first)
  assert.equal(state.turnNumber, 0)
})

test('placing: the cursor moves with the arrows and fire puts the mole down under it', () => {
  const state = createSim(5, RULES, flatLand())
  const mole = state.critters[state.activeCritter]
  state.cursorX = 400
  state.cursorY = 200
  for (let i = 0; i < 30; i += 1) tick(state, 1 << BIT_RIGHT)
  assert.ok(state.cursorX > 400 + 30 * 2, 'it moves, faster once held')
  const x = state.cursorX
  tick(state, 0)
  tick(state, 1 << BIT_FIRE)
  assert.ok(mole.alive)
  assert.equal(Math.round(x), mole.x)
  assert.equal(mole.y, STAND)
})

test('placing: no mole goes into the water, into another mole, or deep in the earth', () => {
  const state = createSim(5, RULES, flatLand())
  assert.equal(placeSpot(state, 5, 300), null, 'off the edge of the world')
  assert.equal(placeSpot(state, 800, FLOOR + 100), null, 'deep in the earth')
  assert.deepEqual(placeSpot(state, 800, FLOOR + 5), { x: 800, y: STAND }, 'just into the earth lifts out')
  const land = flatLand()
  for (let y = FLOOR; y < WORLD_H; y += 1) land.fill(0, y * WORLD_W + 700, y * WORLD_W + 900)
  const wet = createSim(5, RULES, land)
  assert.equal(placeSpot(wet, 800, 300), null, 'over a gap down to the water')
  const id = state.activeCritter
  tick(state, click(800, 300))
  assert.ok(state.critters[id].alive)
  const next = state.activeCritter
  const events = tick(state, click(806, 300))
  assert.ok(events.some((e) => e.type === 'refused'), 'too near the first')
  assert.ok(!state.critters[next].alive)
  assert.ok(state.critters[next].y < WATER_Y)
})

test('placing: out of time, a mole goes where it would have been scattered', () => {
  const state = createSim(5, RULES, flatLand())
  const mole = state.critters[state.activeCritter]
  const home = { x: mole.x, y: mole.y }
  for (let i = 0; i < PLACE_TICKS; i += 1) tick(state, 0)
  assert.ok(mole.alive)
  assert.deepEqual({ x: mole.x, y: mole.y }, home)
  assert.equal(state.phase, PHASE_PLACE, 'and the next team is placing')
  assert.notEqual(state.critters[state.activeCritter].team, mole.team)
})

test('placing: free-for-all begins once all are placed', () => {
  const state = createSim(5, { ...RULES, mode: MODE_FREE }, flatLand())
  for (let i = 0; i < 4; i += 1) tick(state, click(200 + i * 300, 300))
  assert.equal(state.phase, PHASE_FREE)
  assert.ok(state.critters.every((c) => c.alive))
})

test('placing: a rewind in the middle of placing is invisible', () => {
  const state = createSim(5, RULES, flatLand())
  tick(state, click(300, 300))
  const snap = snapshot(state)
  for (let i = 0; i < 20; i += 1) tick(state, 1 << BIT_RIGHT)
  tick(state, click(900, 200))
  const ahead = fingerprint(state)
  restore(state, snap)
  for (let i = 0; i < 20; i += 1) tick(state, 1 << BIT_RIGHT)
  tick(state, click(900, 200))
  assert.equal(fingerprint(state), ahead)
})

test('placing: the CPU places its own moles, away from the enemy', () => {
  const state = createSim(5, RULES, flatLand())
  // The person places first, so the CPU has someone to keep away from.
  const cpuTeam = 1 - state.activeTeam
  const pilot = createPilot(() => (cpuTeam === 1 ? [CPU_PERSON, CPU_NORMAL] : [CPU_NORMAL, CPU_PERSON]), createLocalThinker(() => 0.5, 0), () => 0.5)
  for (let i = 0; i < 2000 && state.phase === PHASE_PLACE; i += 1) {
    const cpu = pilot.drive(state)
    if (cpu) {
      const seats = [0, 0]
      seats[cpu.seat] = cpu.input
      step(state, seats)
    } else if (state.activeTeam !== cpuTeam) {
      // The person places theirs on the left.
      step(state, forPlacer(state, click(150 + state.turnNumber * 40, 300)))
    } else {
      step(state, [0, 0])
    }
    drainEvents(state)
  }
  assert.equal(state.phase, PHASE_TURN)
  const theirs = state.critters.filter((c) => c.team === cpuTeam)
  assert.ok(theirs.every((c) => c.alive && c.x > 800), `the CPU should keep away from moles on the left: ${theirs.map((c) => c.x)}`)
})
