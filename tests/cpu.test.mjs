// The CPU player (src/cpu): that it plays, that it plays well, and that what
// it rehearses is what happens.
//
// Every search here runs to its end on this thread (a local thinker with no
// time slices) and draws its dice from a seeded generator, so these are as
// repeatable as the simulation's own tests.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  GOAL_HILL,
  GOAL_QUEEN,
  GOAL_TRUFFLES,
  HILL_HALF,
  MODE_FREE,
  PHASE_OVER,
  PHASE_TURN,
  WORLD_H,
  WEAPONS,
  WEAPON_ZOMBIE,
  WORLD_W,
  createSim,
  drainEvents,
  fingerprint,
  step,
} from '../dist/sim/index.js'
import { CPU_EASY, CPU_FORMIDABLE, CPU_HARD, CPU_NORMAL, CPU_PERSON, createLocalThinker, createPilot, createSearch } from '../dist/cpu/index.js'
import { judge, measure } from '../dist/cpu/judge.js'
import { threatAfter } from '../dist/cpu/threat.js'
import { cloneState } from '../dist/cpu/clone.js'
import { buildMatch, normalizeSetup } from '../dist/setup.js'

function dice(seed = 7) {
  let s = seed >>> 0
  return () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296
}

function flatLand(top = 600) {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, top * WORLD_W)
  return land
}

/** One mole a side on flat ground, `gap` apart, no wind, at the first turn. */
function duel({ gap = 320, enemyHp = 100, rules = {} } = {}) {
  const state = createSim(5, { crittersPerTeam: 1, health: 100, windMax: 0, turnSeconds: 30, ...rules }, flatLand(600))
  state.critters.forEach((c, i) => {
    c.x = i === 0 ? 500 : 500 + gap
    c.y = 590
    c.vx = 0
    c.vy = 0
    c.grounded = true
  })
  for (let i = 0; i < 600 && state.phase !== PHASE_TURN; i += 1) step(state, [0, 0])
  drainEvents(state)
  const mole = state.critters[state.activeCritter]
  const enemy = state.critters.find((c) => c.team !== mole.team)
  enemy.hp = enemyHp
  return { state, mole, enemy }
}

/** Play turns with a pilot and the given players until the turn after this one begins. */
function playTurn(state, pilot, limit = 60 * 60) {
  const turn = state.turnNumber
  const events = []
  for (let i = 0; i < limit && state.turnNumber === turn && state.phase !== PHASE_OVER; i += 1) {
    const cpu = pilot.drive(state)
    const seats = [0, 0]
    if (cpu) seats[cpu.seat] = cpu.input
    step(state, seats)
    events.push(...drainEvents(state))
  }
  return events
}

test('the CPU finishes off a hurt enemy in the open, unharmed', () => {
  const { state, mole, enemy } = duel({ enemyHp: 40 })
  const pilot = createPilot(() => [CPU_FORMIDABLE, CPU_FORMIDABLE], createLocalThinker(dice(), 0), dice(3))
  const events = playTurn(state, pilot)
  assert.ok(events.some((e) => e.type === 'fire'), 'it never fired')
  assert.ok(!enemy.alive || enemy.hp <= 0, `the enemy is still standing with ${enemy.hp}`)
  assert.equal(mole.hp, 100, 'it hurt itself')
  assert.equal(state.phase, PHASE_OVER, 'that was the last mole: the match is won')
  assert.equal(state.winner, mole.team)
})

test('what the CPU rehearsed is exactly what happened', () => {
  const { state, mole } = duel({ gap: 380 })
  const team = mole.team
  const pilot = createPilot(() => [CPU_HARD, CPU_HARD], createLocalThinker(dice(), 0), dice(3))
  const before = measure(state, team)
  playTurn(state, pilot)
  assert.ok(pilot.last, 'no plan was made')
  assert.ok(pilot.last.score > 0, `it found nothing worth doing (${pilot.last.score})`)
  // Hard's hands do wander, but only after the plan is chosen, so the score is
  // of the plan rehearsed: check with formidable, whose hands do not.
  const exact = duel({ gap: 380 })
  const steady = createPilot(() => [CPU_FORMIDABLE, CPU_FORMIDABLE], createLocalThinker(dice(), 0), dice(3))
  const was = measure(exact.state, exact.mole.team)
  playTurn(exact.state, steady)
  const real = judge(was, exact.state, exact.mole.team, exact.mole.id)
  assert.ok(Math.abs(real - steady.last.raw) < 1e-9, `rehearsed ${steady.last.raw}, happened ${real}`)
  void before
})

test('a turn that leaves the match going, getting away included, is exactly what was rehearsed', () => {
  // The enemy cannot be finished this turn, so there is a reply to weigh and
  // somewhere to go after the shot. (The zombie bomb would finish it: none.)
  const ammo = WEAPONS.map((w) => (w.id === WEAPON_ZOMBIE ? 0 : w.ammo))
  const { state, mole } = duel({ gap: 380, enemyHp: 300, rules: { health: 300, knockback: 0, ammo } })
  const steady = createPilot(() => [CPU_FORMIDABLE, CPU_FORMIDABLE], createLocalThinker(dice(), 0), dice(3))
  const was = measure(state, mole.team)
  playTurn(state, steady)
  assert.notEqual(state.phase, PHASE_OVER)
  const real = judge(was, state, mole.team, mole.id)
  assert.ok(Math.abs(real - steady.last.raw) < 1e-9, `rehearsed ${steady.last.raw}, happened ${real} (${steady.last.label})`)
  assert.ok(steady.last.score <= steady.last.raw, 'the threat is taken off, never added')
})

test('the CPU turns an enemy it could not otherwise finish, and wins', () => {
  const { state, mole, enemy } = duel({ gap: 380, enemyHp: 300, rules: { health: 300, knockback: 0 } })
  const pilot = createPilot(() => [CPU_FORMIDABLE, CPU_FORMIDABLE], createLocalThinker(dice(), 0), dice(3))
  const events = playTurn(state, pilot, 2400)
  assert.ok(events.some((e) => e.type === 'zombie' && e.critter === enemy.id), 'it should turn the enemy')
  assert.ok(!enemy.alive)
  assert.equal(state.winner, mole.team)
})

test('the threat: a mole in the open in reach is in danger, one deep underground is not', () => {
  const { state, mole, enemy } = duel({ gap: 300 })
  // The enemy's turn next: from where the enemy stands, what could it do to `mole`?
  const swap = cloneState(state)
  swap.activeTeam = enemy.team
  swap.activeCritter = enemy.id
  const open = threatAfter(swap, mole.team)
  assert.ok(open > 30, `in the open, ${open}`)
  // Bury the mole 180 pixels down.
  const deep = cloneState(swap)
  deep.terrain = deep.terrain.slice()
  deep.terrainShared = false
  deep.critters[mole.id].y = 590 + 180
  const buried = threatAfter(deep, mole.team)
  assert.ok(buried < open / 4, `buried, ${buried} against ${open} in the open`)
})

test('thinking never touches the match being thought about', () => {
  const state = buildMatch(41, normalizeSetup({ rules: { crittersPerTeam: 3 } }))
  for (let i = 0; i < 600 && state.phase !== PHASE_TURN; i += 1) step(state, [0, 0])
  const print = fingerprint(state)
  const terrain = state.terrain
  const search = createSearch(state, state.activeTeam, CPU_NORMAL, dice())
  while (!search.run(1000)) {
    /* to the end */
  }
  assert.ok(search.decide(), 'no plan')
  assert.ok(search.rehearsals > 10, `only ${search.rehearsals} rehearsals`)
  assert.equal(fingerprint(state), print, 'the match moved')
  assert.equal(state.terrain, terrain, 'the land was swapped')
  assert.ok(!state.terrain.some((v, i) => v !== terrain[i]))
})

test('the pilot leaves a person’s turns alone, and free-for-all to people', () => {
  const { state } = duel()
  const people = createPilot(() => [CPU_PERSON, CPU_PERSON], createLocalThinker(dice(), 0))
  assert.equal(people.drive(state), null)
  const free = createSim(5, { mode: MODE_FREE, crittersPerTeam: 1 }, flatLand(600))
  for (let i = 0; i < 300; i += 1) step(free, [0, 0])
  const cpu = createPilot(() => [CPU_HARD, CPU_HARD], createLocalThinker(dice(), 0))
  assert.equal(cpu.drive(free), null)
})

test('the CPU plays its own seat, and gives the other nothing', () => {
  const { state } = duel()
  const players = [CPU_PERSON, CPU_PERSON]
  players[state.activeTeam] = CPU_EASY
  const pilot = createPilot(() => players, createLocalThinker(dice(), 0), dice())
  const first = pilot.drive(state)
  assert.ok(first, 'the CPU’s turn, and it is not playing')
  assert.equal(first.seat, state.activeTeam % 2)
  assert.equal(first.input, 0, 'it stands still while it thinks')
  playTurn(state, pilot)
  assert.equal(pilot.drive(state), null, 'the next turn is a person’s')
})

test('a hurt CPU mole with an enemy near raises its shield', () => {
  const { state, mole } = duel({ gap: 260 })
  mole.hp = 30
  const pilot = createPilot(() => [CPU_NORMAL, CPU_NORMAL], createLocalThinker(dice(), 0), dice())
  const events = playTurn(state, pilot)
  assert.ok(events.some((e) => e.type === 'shield' && e.on && e.critter === mole.id), 'no shield went up')
  assert.ok(events.some((e) => e.type === 'fire'), 'and it still took its shot')
})

test('a forecast copy shares the land until it digs', () => {
  const { state } = duel()
  const copy = cloneState(state)
  assert.equal(copy.terrain, state.terrain)
  assert.notEqual(copy.critters[0], state.critters[0])
  copy.critters[0].x += 50
  assert.notEqual(copy.critters[0].x, state.critters[0].x)
})

test('hard beats easy', () => {
  const state = buildMatch(77, normalizeSetup({ rules: { crittersPerTeam: 2, health: 60 } }))
  const levels = [CPU_HARD, CPU_EASY]
  const pilot = createPilot(() => levels, createLocalThinker(dice(11), 0), dice(12))
  for (let i = 0; i < 60 * 60 * 12 && state.phase !== PHASE_OVER; i += 1) {
    const cpu = pilot.drive(state)
    const seats = [0, 0]
    if (cpu) seats[cpu.seat] = cpu.input
    step(state, seats)
    drainEvents(state)
  }
  assert.equal(state.phase, PHASE_OVER, `no winner after ${state.turnNumber} turns`)
  assert.equal(state.winner, 0, 'easy won')
})

// -- the goals -----------------------------------------------------------------

test('Hold the Hill: with nobody worth shooting, the CPU walks onto the hill', () => {
  // A shotgun only, against an enemy with health to spare: the hill is the better plan.
  const ammo = WEAPONS.map((w) => (w.kind === 'hitscan' ? -1 : 0))
  const { state, mole } = duel({ gap: 600, enemyHp: 1000, rules: { goal: GOAL_HILL, ammo } })
  assert.equal(state.hillX, WORLD_W / 2)
  const pilot = createPilot(() => [CPU_HARD, CPU_HARD], createLocalThinker(dice(), 0), dice(3))
  playTurn(state, pilot)
  assert.ok(Math.abs(mole.x - state.hillX) <= HILL_HALF, `it stopped at ${Math.round(mole.x)}, the hill is at ${state.hillX}`)
})

test('the judge: a truffle or a hill point is worth a lot, and a Queen more than a mole', () => {
  const { state, mole, enemy } = duel({ rules: { goal: GOAL_TRUFFLES } })
  const before = measure(state, mole.team)
  const after = cloneState(state)
  after.score[mole.team] += 1
  assert.ok(judge(before, after, mole.team, mole.id) > 60)
  const theirs = cloneState(state)
  theirs.score[enemy.team] += 1
  assert.ok(judge(before, theirs, mole.team, mole.id) < -60)

  const queens = createSim(5, { crittersPerTeam: 2, goal: GOAL_QUEEN, windMax: 0 }, flatLand(600))
  const team = queens.activeTeam
  const was = measure(queens, team)
  const other = 1 - team
  const hitQueen = cloneState(queens)
  hitQueen.critters[other * 2].hp -= 30
  const hitMole = cloneState(queens)
  hitMole.critters[other * 2 + 1].hp -= 30
  assert.ok(judge(was, hitQueen, team, -1) > 2 * judge(was, hitMole, team, -1))
})
