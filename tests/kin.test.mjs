// Kin (docs/future.md 17): moles of each team scattered over the land that
// never take a turn. A team is out once its kin are all gone, as it is once
// its playing moles are. The playing moles are tough, the kin are not, and the
// CPU knows which is worth shooting.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BIT_SWITCH,
  KIN_SLOT,
  PHASE_OVER,
  PHASE_TURN,
  WATER_Y,
  WORLD_H,
  WORLD_W,
  createSim,
  drainEvents,
  fingerprint,
  isKin,
  normalizeRules,
  restore,
  snapshot,
  step,
  teamStands,
} from '../dist/sim/index.js'
import { CPU_FORMIDABLE, createLocalThinker, createPilot } from '../dist/cpu/index.js'
import { FREE_RULES, TEST_RULES, freeInput, scriptedInput } from './script.mjs'

const KIN_RULES = { ...TEST_RULES, crittersPerTeam: 2, kin: 3, health: 400, kinHealth: 100 }

const play = (state, from, to, inputFor = scriptedInput) => {
  for (let tick = from; tick < to; tick += 1) step(state, [inputFor(0, tick), inputFor(1, tick)])
  return state
}

const comparable = (state) => {
  const { events, terrainShared, ...rest } = state
  return rest
}

const idle = (state, ticks, until = () => false) => {
  for (let i = 0; i < ticks && !until(); i += 1) step(state, [0, 0])
}

test('kin: each team gets its playing moles and its kin, on dry land, with their own health', () => {
  for (const [teams, per, kin] of [
    [2, 2, 3],
    [3, 4, 4],
    [4, 1, 6],
  ]) {
    const state = createSim(31, { teams, crittersPerTeam: per, kin, health: 400, kinHealth: 100 })
    assert.equal(state.critters.length, teams * (per + kin))
    state.critters.forEach((c, i) => assert.equal(c.id, i, 'ids are indices'))
    for (let team = 0; team < teams; team += 1) {
      const mine = state.critters.filter((c) => c.team === team)
      const playing = mine.filter((c) => !isKin(c))
      const kinOf = mine.filter(isKin)
      assert.deepEqual(
        playing.map((c) => c.slot),
        Array.from({ length: per }, (_, i) => i),
      )
      assert.deepEqual(
        kinOf.map((c) => c.slot),
        Array.from({ length: kin }, (_, i) => KIN_SLOT + i),
      )
      // The playing moles keep the ids they would have without kin.
      playing.forEach((c) => assert.equal(c.id, team * per + c.slot))
      assert.ok(playing.every((c) => c.hp === 400) && kinOf.every((c) => c.hp === 100))
    }
    for (const c of state.critters) assert.ok(c.y < WATER_Y - 30 && c.x > 0 && c.x < WORLD_W, `${c.id} stands in the sea`)
  }
  // No kin: the match is the one it always was.
  const plain = createSim(31, TEST_RULES)
  assert.equal(plain.critters.length, 2 * TEST_RULES.crittersPerTeam)
  assert.ok(!plain.critters.some(isKin))
  assert.equal(normalizeRules({ kin: 99 }).kin, 6)
  assert.equal(normalizeRules({}).kin, 0)
})

test('kin: turns go round the playing moles only', () => {
  const state = createSim(9, { ...KIN_RULES, turnSeconds: 5, turnPause: 5 })
  const turned = new Set()
  for (let i = 0; i < 60 * 70; i += 1) {
    step(state, [0, 0])
    if (state.activeCritter >= 0) turned.add(state.activeCritter)
  }
  assert.ok(state.turnNumber >= 8, `only ${state.turnNumber} turns`)
  const playing = state.critters.filter((c) => !isKin(c)).map((c) => c.id)
  assert.deepEqual([...turned].sort((a, b) => a - b), playing)
})

test('kin, free-for-all: Tab never hands control to a kin', () => {
  const state = createSim(21, { ...FREE_RULES, kin: 2 })
  const held = new Set()
  for (let i = 0; i < 12; i += 1) {
    step(state, [1 << BIT_SWITCH, 1 << BIT_SWITCH])
    step(state, [0, 0])
    for (const id of state.selected) held.add(id)
  }
  assert.ok(held.size >= 2 * FREE_RULES.crittersPerTeam - 1)
  for (const id of held) assert.ok(!isKin(state.critters[id]), `${id} is a kin`)
})

test('kin: losing every kin loses the match, playing moles or no', () => {
  const state = createSim(8, KIN_RULES)
  for (const c of state.critters) if (c.team === 1 && isKin(c)) c.hp = 0
  idle(state, 4000, () => state.phase === PHASE_OVER)
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 0)
  assert.ok(state.critters.some((c) => c.team === 1 && !isKin(c) && c.alive), "team 2's playing moles are still about")
})

test('kin: losing every playing mole loses it too, kin or no', () => {
  const state = createSim(8, KIN_RULES)
  for (const c of state.critters) if (c.team === 0 && !isKin(c)) c.hp = 0
  idle(state, 4000, () => state.phase === PHASE_OVER)
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 1)
  assert.ok(state.critters.some((c) => c.team === 0 && isKin(c) && c.alive))
})

test('kin, three teams: a team without kin is out, and the other two play on', () => {
  const state = createSim(12, { ...KIN_RULES, teams: 3, turnSeconds: 5, turnPause: 5, deathBlast: 0 })
  for (const c of state.critters) if (c.team === 1 && isKin(c)) c.hp = 0
  idle(state, 60 * 40)
  assert.notEqual(state.phase, PHASE_OVER)
  assert.ok(!teamStands(state, 1) && teamStands(state, 0) && teamStands(state, 2))
  const teams = new Set()
  for (let i = 0; i < 60 * 40; i += 1) {
    step(state, [0, 0])
    if (state.phase === PHASE_TURN) teams.add(state.activeTeam)
  }
  assert.deepEqual([...teams].sort(), [0, 2])
})

test('kin: a snapshot restores exactly, kin and all', () => {
  const control = play(createSim(99, KIN_RULES), 0, 2400)
  assert.ok(control.critters.some((c) => isKin(c) && c.hp < 100) || control.turnNumber >= 4)
  for (const at of [500, 1500]) {
    const subject = play(createSim(99, KIN_RULES), 0, at)
    const snap = snapshot(subject)
    play(subject, at, at + 500, (seat, tick) => scriptedInput(1 - seat, tick + 77))
    restore(subject, snap)
    play(subject, at, 2400)
    assert.equal(fingerprint(subject), fingerprint(control), `rewind at ${at} left a trace`)
    assert.deepEqual(comparable(subject), comparable(control))
  }
  // Free-for-all with kin, the same.
  const free = { ...FREE_RULES, kin: 2 }
  const a = play(createSim(5, free), 0, 1800, freeInput)
  const b = play(createSim(5, free), 0, 900, freeInput)
  const snap = snapshot(b)
  play(b, 900, 1300, (seat, tick) => freeInput(1 - seat, tick + 31))
  restore(b, snap)
  play(b, 900, 1800, freeInput)
  assert.equal(fingerprint(b), fingerprint(a))
})

// -- the CPU -------------------------------------------------------------------

function dice(seed = 7) {
  let s = seed >>> 0
  return () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296
}

test('the CPU shoots the kin, not the tough playing mole the same distance off', () => {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, 600 * WORLD_W)
  const state = createSim(5, { crittersPerTeam: 1, kin: 1, health: 400, kinHealth: 100, windMax: 0, turnSeconds: 30 }, land)
  idle(state, 600, () => state.phase === PHASE_TURN)
  drainEvents(state)
  const me = state.critters[state.activeCritter]
  const them = state.critters.find((c) => c.team !== me.team && !isKin(c))
  const theirKin = state.critters.find((c) => c.team !== me.team && isKin(c))
  const myKin = state.critters.find((c) => c.team === me.team && isKin(c))
  const put = (c, x) => Object.assign(c, { x, y: 590, vx: 0, vy: 0, grounded: true })
  put(me, 700)
  put(them, 1000)
  put(theirKin, 400)
  put(myKin, 1450)
  const pilot = createPilot(() => [CPU_FORMIDABLE, CPU_FORMIDABLE], createLocalThinker(dice(), 0), dice(3))
  const turn = state.turnNumber
  for (let i = 0; i < 60 * 60 && state.turnNumber === turn && state.phase !== PHASE_OVER; i += 1) {
    const cpu = pilot.drive(state)
    const seats = [0, 0]
    if (cpu) seats[cpu.seat] = cpu.input
    step(state, seats)
  }
  assert.ok(!theirKin.alive || theirKin.hp < 100, 'the kin was not touched')
  assert.ok(400 - them.hp < 100 - Math.max(0, theirKin.hp), `it went for the playing mole (${them.hp}) over the kin (${theirKin.hp})`)
  assert.equal(myKin.hp, 100)
})
