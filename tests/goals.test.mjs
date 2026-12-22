// The goals: Hold the Hill, Truffle hunt and Guard the Queen.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CRITTER_R,
  GOAL_HILL,
  GOAL_QUEEN,
  GOAL_TRUFFLES,
  HILL_FREE_EVERY,
  HILL_HALF,
  MIRROR_ON,
  MODE_FREE,
  PHASE_OVER,
  PROJ_TRUFFLE,
  TPS,
  TRUFFLE_BURY,
  TRUFFLE_REACH,
  WINNER_DRAW,
  WORLD_H,
  WORLD_W,
  createSim,
  drainEvents,
  fingerprint,
  onHill,
  restore,
  snapshot,
  solidAt,
  step,
  teamStands,
} from '../dist/sim/index.js'
import { TEST_RULES } from './script.mjs'

const FLOOR = 600
const STAND = FLOOR - CRITTER_R - 1

function flatLand(top = FLOOR) {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, top * WORLD_W)
  return land
}

function run(state, ticks) {
  const events = []
  for (let i = 0; i < ticks; i += 1) {
    step(state, [0, 0])
    events.push(...drainEvents(state))
  }
  return events
}

function toNextTurn(state, limit = TPS * 60) {
  const turn = state.turnNumber
  const events = []
  for (let i = 0; i < limit && state.turnNumber === turn && state.phase !== PHASE_OVER; i += 1) {
    step(state, [0, 0])
    events.push(...drainEvents(state))
  }
  return events
}

const truffles = (state) => state.projectiles.filter((p) => p.kind === PROJ_TRUFFLE)

/** Everybody off the hill, then `ids` stood on it. */
function standOnHill(state, ids) {
  let spare = 60
  for (const c of state.critters) {
    if (Math.abs(c.x - state.hillX) <= HILL_HALF + 40) {
      c.x = spare
      spare += 30
    }
  }
  ids.forEach((id, k) => {
    const c = state.critters[id]
    c.x = state.hillX - 20 + k * 30
    c.y = STAND
    c.vx = 0
    c.vy = 0
    c.grounded = true
  })
}

// -- Hold the Hill -----------------------------------------------------------------

test('no goal: no hill, no truffles, no scores', () => {
  const state = createSim(3, TEST_RULES)
  assert.equal(state.hillX, -1)
  assert.equal(truffles(state).length, 0)
  assert.deepEqual(state.score, [0, 0])
})

test('the hill is marked on the ground near the middle', () => {
  for (const seed of [3, 8, 21]) {
    const state = createSim(seed, { ...TEST_RULES, goal: GOAL_HILL })
    assert.ok(Math.abs(state.hillX - WORLD_W / 2) < 300, `seed ${seed}: hill at ${state.hillX}`)
    assert.ok(solidAt(state.terrain, state.hillX, state.hillY))
    assert.ok(!solidAt(state.terrain, state.hillX, state.hillY - 1))
  }
})

test('the hill is not marked on a floating island', () => {
  const land = flatLand()
  for (let y = 300; y < 330; y += 1) land.fill(1, y * WORLD_W + 700, y * WORLD_W + 900)
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_HILL }, land)
  assert.equal(state.hillY, FLOOR)
})

test('a team alone on the hill as a turn ends scores; two teams on it, nobody does', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_HILL, turnSeconds: 5 }, flatLand())
  assert.equal(state.hillX, WORLD_W / 2)
  assert.equal(state.hillY, FLOOR)
  standOnHill(state, [0])
  assert.ok(onHill(state, state.critters[0]))
  const events = toNextTurn(state)
  assert.deepEqual(state.score, [1, 0])
  assert.ok(events.some((e) => e.type === 'hill' && e.team === 0 && e.score === 1))
  standOnHill(state, [0, TEST_RULES.crittersPerTeam])
  toNextTurn(state)
  assert.deepEqual(state.score, [1, 0], 'scored while shared')
})

test('the hill points win the match', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_HILL, hillPoints: 2, turnSeconds: 5 }, flatLand())
  standOnHill(state, [TEST_RULES.crittersPerTeam])
  toNextTurn(state)
  assert.notEqual(state.phase, PHASE_OVER)
  toNextTurn(state)
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 1)
})

test('free-for-all: a team alone on the hill scores on the clock', () => {
  const state = createSim(3, { ...TEST_RULES, mode: MODE_FREE, goal: GOAL_HILL, hillPoints: 3 }, flatLand())
  standOnHill(state, [0])
  run(state, HILL_FREE_EVERY * 2 + 2)
  assert.equal(state.score[0], 2)
  run(state, HILL_FREE_EVERY)
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 0)
})

// -- Truffle hunt ------------------------------------------------------------------

test('truffles are buried out of every mole\'s reach', () => {
  for (const seed of [3, 8, 21]) {
    const state = createSim(seed, { ...TEST_RULES, goal: GOAL_TRUFFLES, truffles: 6 })
    const list = truffles(state)
    assert.equal(list.length, 6, `seed ${seed}`)
    for (const p of list) {
      for (let dy = -TRUFFLE_BURY; dy <= TRUFFLE_BURY; dy += 2) {
        for (let dx = -TRUFFLE_BURY; dx <= TRUFFLE_BURY; dx += 2) {
          if (dx * dx + dy * dy <= TRUFFLE_BURY * TRUFFLE_BURY) assert.ok(solidAt(state.terrain, p.x + dx, p.y + dy))
        }
      }
      for (const c of state.critters) assert.ok(Math.hypot(c.x - p.x, c.y - p.y) > TRUFFLE_REACH)
    }
    // Nobody claims one by standing still.
    run(state, TPS * 3)
    assert.equal(truffles(state).length, 6)
  }
})

test('mirrored land: the truffles come in mirrored pairs', () => {
  const state = createSim(5, { ...TEST_RULES, goal: GOAL_TRUFFLES, truffles: 5, mirrored: MIRROR_ON })
  const list = truffles(state)
  assert.ok(list.length >= 4)
  for (const p of list) {
    if (p.x === WORLD_W / 2) continue
    assert.ok(list.some((q) => q.x === WORLD_W - 1 - p.x && q.y === p.y), `no pair for ${p.x},${p.y}`)
  }
})

test('a mole that reaches a truffle claims it for its team', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_TRUFFLES, truffles: 3, turnSeconds: 5 }, flatLand())
  const mole = state.critters[TEST_RULES.crittersPerTeam]
  const p = truffles(state)[0]
  p.x = mole.x + 12
  p.y = mole.y + 2
  const events = run(state, 2)
  assert.deepEqual(state.score, [0, 1])
  assert.equal(truffles(state).length, 2)
  assert.ok(events.some((e) => e.type === 'truffle' && e.team === 1 && e.critter === mole.id && e.score === 1))
})

test('a truffle drops when the earth under it goes, and the sea takes one', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_TRUFFLES, truffles: 3, turnSeconds: 5 }, flatLand())
  const [a, b] = truffles(state)
  // Somewhere no mole stands.
  let x = 40
  while (state.critters.some((c) => Math.abs(c.x - x) < 40)) x += 20
  a.x = x
  a.y = 400
  a.dug = 0
  run(state, TPS * 3)
  assert.equal(a.dug, 1)
  assert.ok(a.y > 580 && a.y < FLOOR, `rests at ${a.y}`)
  b.y = state.sea + 2
  run(state, 1)
  assert.equal(truffles(state).length, 2)
})

test('when none are left the team with the most truffles wins', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_TRUFFLES, truffles: 1, turnSeconds: 5 }, flatLand())
  const mole = state.critters[0]
  const p = truffles(state)[0]
  p.x = mole.x + 12
  p.y = mole.y + 2
  run(state, 2)
  assert.notEqual(state.phase, PHASE_OVER, 'over mid-turn')
  toNextTurn(state)
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 0)
})

test('none found and none left: a draw', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_TRUFFLES, truffles: 1, turnSeconds: 5 }, flatLand())
  truffles(state)[0].y = state.sea + 2
  toNextTurn(state)
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, WINNER_DRAW)
})

// -- Guard the Queen -----------------------------------------------------------------

test('each team\'s first mole is its Queen, with her own health', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_QUEEN, queenHealth: 250, teams: 3 })
  for (let team = 0; team < 3; team += 1) {
    assert.equal(state.critters[team * TEST_RULES.crittersPerTeam].hp, 250)
    assert.equal(state.critters[team * TEST_RULES.crittersPerTeam + 1].hp, TEST_RULES.health)
  }
})

test('lose the Queen and the team is out, whoever else is left', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_QUEEN, turnSeconds: 5 }, flatLand())
  const queen = state.critters[TEST_RULES.crittersPerTeam]
  queen.hp = 0
  toNextTurn(state)
  assert.equal(queen.alive, false)
  assert.ok(state.critters.some((c) => c.team === 1 && c.alive))
  assert.equal(teamStands(state, 1), false)
  assert.equal(state.phase, PHASE_OVER)
  assert.equal(state.winner, 0)
})

test('with three teams, a team without its Queen takes no more turns', () => {
  const state = createSim(4, { ...TEST_RULES, goal: GOAL_QUEEN, teams: 3, turnSeconds: 5 }, flatLand())
  const out = (state.activeTeam + 1) % 3
  state.critters[out * TEST_RULES.crittersPerTeam].hp = 0
  for (let i = 0; i < 4; i += 1) {
    toNextTurn(state)
    assert.notEqual(state.activeTeam, out)
  }
  assert.notEqual(state.phase, PHASE_OVER)
})

// -- all of them ---------------------------------------------------------------------

test('a rewind puts the scores back, and the fingerprint knows them', () => {
  const state = createSim(3, { ...TEST_RULES, goal: GOAL_HILL, turnSeconds: 5 }, flatLand())
  const snap = snapshot(state)
  const print = fingerprint(state)
  state.score[0] = 4
  assert.notEqual(fingerprint(state), print)
  restore(state, snap)
  assert.deepEqual(state.score, [0, 0])
  assert.equal(fingerprint(state), print)
})

// -- a land seed of its own (the menu's preview and Regenerate) -------------------

test('a land seed grows the same land whatever the match seed, as growLand shows it', async () => {
  const { buildMatch, normalizeSetup } = await import('../dist/setup.js')
  const { growLand, FORTS_ON, encodeLand } = await import('../dist/sim/index.js')
  const isMirrored = (t) => {
    for (let y = 0; y < WORLD_H; y += 7) for (let x = 0; x < WORLD_W / 2; x += 5) if (t[y * WORLD_W + x] !== t[y * WORLD_W + WORLD_W - 1 - x]) return false
    return true
  }
  const setup = normalizeSetup({ rules: { ...TEST_RULES, mirrored: MIRROR_ON }, landSeed: 1234 })
  assert.equal(setup.landSeed, 1234)
  const a = buildMatch(1, setup)
  const b = buildMatch(2, setup)
  assert.deepEqual(a.terrain, b.terrain)
  assert.deepEqual(a.terrain, growLand(1234, 2, false, true))
  assert.ok(isMirrored(a.terrain), 'not mirrored')
  const forts = normalizeSetup({ rules: { ...TEST_RULES, forts: FORTS_ON, teams: 3 }, landSeed: 99 })
  assert.deepEqual(buildMatch(5, forts).terrain, growLand(99, 3, true, false))
  // Another land seed, another land; none, the match seed's own as before.
  assert.notDeepEqual(buildMatch(1, normalizeSetup({ rules: TEST_RULES, landSeed: 1235 })).terrain, buildMatch(1, normalizeSetup({ rules: TEST_RULES, landSeed: 1234 })).terrain)
  assert.deepEqual(buildMatch(7, normalizeSetup({ rules: TEST_RULES })).terrain, createSim(7, TEST_RULES).terrain)
  // A painted land wins, and the land seed is dropped.
  assert.equal(normalizeSetup({ land: encodeLand(flatLand()), landSeed: 5 }).landSeed, null)
})
