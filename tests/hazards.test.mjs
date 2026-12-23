// Sudden death (the sea rises), supply crates, forts, and the rule presets.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CRATE_HALF,
  CRITTER_R,
  DEFAULT_RULES,
  FORTS_ON,
  MIRROR_ON,
  MODE_FREE,
  PROJ_CLOUD,
  PROJ_CRATE,
  PROJ_ROCKET,
  SEA_FREE_EVERY,
  TPS,
  WATER_Y,
  WEAPONS,
  WORLD_H,
  WORLD_W,
  createSim,
  drainEvents,
  fingerprint,
  restore,
  snapshot,
  step,
  towerOf,
  towerSpan,
} from '../dist/sim/index.js'
import { RULE_PRESETS, isPreset, presetRules } from '../dist/ui/presets.js'
import { FLOOR, TEST_RULES, flatLand } from './script.mjs'

function run(state, ticks) {
  const events = []
  for (let i = 0; i < ticks; i += 1) {
    step(state, [0, 0])
    events.push(...drainEvents(state))
  }
  return events
}

/** Step, nobody pressing anything, until the next turn begins. */
function toNextTurn(state, limit = TPS * 60) {
  const turn = state.turnNumber
  const events = []
  for (let i = 0; i < limit && state.turnNumber === turn && state.phase !== 3; i += 1) {
    step(state, [0, 0])
    events.push(...drainEvents(state))
  }
  return events
}

// -- sudden death ---------------------------------------------------------------

test('the sea stays put without sudden death', () => {
  const state = createSim(3, { ...TEST_RULES, turnSeconds: 5 })
  for (let i = 0; i < 4; i += 1) toNextTurn(state)
  assert.equal(state.sea, WATER_Y)
})

test('after the set turns the sea rises a step at the end of every turn', () => {
  const state = createSim(3, { ...TEST_RULES, turnSeconds: 5, suddenDeath: 2, seaRise: 30 })
  assert.equal(state.sea, WATER_Y)
  toNextTurn(state)
  assert.equal(state.sea, WATER_Y, 'rose after the first turn')
  const events = toNextTurn(state)
  assert.equal(state.sea, WATER_Y - 30, 'did not rise after the second')
  assert.ok(events.some((e) => e.type === 'sea' && e.first && e.y === WATER_Y - 30))
  const more = toNextTurn(state)
  assert.equal(state.sea, WATER_Y - 60)
  assert.ok(more.some((e) => e.type === 'sea' && !e.first))
})

test('a mole the sea reaches drowns', () => {
  // Flat land just above the sea, so the first step covers it.
  const state = createSim(3, { ...TEST_RULES, turnSeconds: 5, suddenDeath: 1, seaRise: 40 }, flatLand(WATER_Y - 20))
  const events = toNextTurn(state)
  assert.equal(state.sea, WATER_Y - 40)
  assert.ok(state.critters.every((c) => !c.alive), 'somebody kept their head above water')
  assert.ok(events.some((e) => e.type === 'splash'))
  assert.equal(state.phase, 3, 'the match did not end')
})

test('the sea never rises past the top', () => {
  const state = createSim(3, { ...TEST_RULES, turnSeconds: 5, suddenDeath: 1, seaRise: 120 })
  for (let i = 0; i < 12 && state.phase !== 3; i += 1) toNextTurn(state)
  assert.ok(state.sea >= 160)
})

test('free-for-all: the sea rises on the clock', () => {
  const state = createSim(3, { ...TEST_RULES, mode: MODE_FREE, suddenDeathSeconds: 15, seaRise: 20 })
  run(state, 15 * TPS - 2)
  assert.equal(state.sea, WATER_Y)
  run(state, 3)
  assert.equal(state.sea, WATER_Y - 20)
  run(state, SEA_FREE_EVERY)
  assert.equal(state.sea, WATER_Y - 40)
})

test('a rewind puts the sea back, and the fingerprint knows it', () => {
  const state = createSim(3, { ...TEST_RULES, turnSeconds: 5, suddenDeath: 1 })
  const snap = snapshot(state)
  const before = fingerprint(state)
  toNextTurn(state)
  assert.ok(state.sea < WATER_Y)
  assert.notEqual(fingerprint(state), before)
  restore(state, snap)
  assert.equal(state.sea, WATER_Y)
  assert.equal(fingerprint(state), before)
})

// -- supply crates ----------------------------------------------------------------

const crates = (state) => state.projectiles.filter((p) => p.kind === PROJ_CRATE)

/** Every mole well away from the first crate, standing on the flat land, so none takes it by chance. */
function clearOf(state) {
  const crate = crates(state)[0]
  state.critters.forEach((mole, i) => {
    mole.x = (crate.x < WORLD_W / 2 ? 1000 : 100) + i * 40
    mole.y = FLOOR - CRITTER_R - 1
    mole.grounded = true
  })
}

/** Long turns: no new turn, so no new crate, while a test watches one. */
const SLOW = { ...TEST_RULES, turnSeconds: 120, crates: 100 }

test('no crates unless the rules ask for them', () => {
  const state = createSim(3, { ...TEST_RULES, turnSeconds: 5 })
  for (let i = 0; i < 5; i += 1) toNextTurn(state)
  assert.equal(crates(state).length, 0)
})

test('a crate parachutes in over land as a turn begins, and lands', () => {
  const state = createSim(3, SLOW, flatLand())
  assert.equal(crates(state).length, 1)
  clearOf(state)
  const crate = crates(state)[0]
  assert.equal(crate.dug, 0)
  assert.ok(crate.y < 0, 'not dropped from the sky')
  run(state, TPS * 6)
  assert.equal(crate.dug, 1, 'still falling')
  assert.ok(Math.abs(crate.y + CRATE_HALF - (FLOOR - 1)) <= 1, `resting at y ${crate.y}`)
})

test('a mole that touches a crate takes it: health, or a round of a rationed weapon', () => {
  const state = createSim(3, { ...SLOW, crateHealth: 25 }, flatLand())
  clearOf(state)
  run(state, TPS * 6)
  const crate = crates(state)[0]
  crate.budget = 0
  const mole = state.critters.find((c) => c.alive && c.id !== state.activeCritter)
  const hp = mole.hp
  mole.x = crate.x
  mole.y = FLOOR - CRITTER_R - 1
  const events = run(state, 1)
  assert.equal(crates(state).length, 0, 'the crate is still there')
  assert.equal(mole.hp, hp + 25)
  assert.ok(events.some((e) => e.type === 'collect' && e.critter === mole.id && e.health === 25))

  // A weapon crate: one more round for the mole's team.
  const again = createSim(4, SLOW, flatLand())
  clearOf(again)
  run(again, TPS * 6)
  const box = crates(again)[0]
  const weapon = WEAPONS.findIndex((w) => w.ammo > 0)
  box.budget = weapon + 1
  const taker = again.critters.find((c) => c.alive)
  const rounds = again.ammo[taker.team][weapon]
  taker.x = box.x
  taker.y = FLOOR - CRITTER_R - 1
  run(again, 1)
  assert.equal(again.ammo[taker.team][weapon], rounds + 1)
})

test('crates hold only weapons the match rations', () => {
  for (let seed = 1; seed <= 30; seed += 1) {
    const state = createSim(seed, { ...TEST_RULES, crates: 100 })
    for (const crate of crates(state)) {
      if (crate.budget === 0) continue
      assert.ok(state.rules.ammo[crate.budget - 1] > 0, `seed ${seed}: a crate of ${WEAPONS[crate.budget - 1].name}`)
    }
  }
})

test('a crate is not waited for: the turn moves on while it drifts down', () => {
  const state = createSim(3, { ...TEST_RULES, crates: 100, turnSeconds: 5 }, flatLand())
  toNextTurn(state)
  toNextTurn(state)
  assert.ok(state.turnNumber >= 2)
})

test('the sea takes a crate', () => {
  const state = createSim(3, SLOW, flatLand())
  clearOf(state)
  const crate = crates(state)[0]
  crate.x = 30
  // No wind, so it comes straight down where the land has gone.
  state.wind = 0
  // No land under it there: open sea all the way down? The flat land runs
  // edge to edge, so take the land away under it instead.
  state.terrain = state.terrain.slice()
  for (let y = FLOOR; y < WORLD_H; y += 1) for (let x = 0; x < 60; x += 1) state.terrain[y * WORLD_W + x] = 0
  const events = run(state, TPS * 10)
  assert.equal(crates(state).length, 0)
  assert.ok(events.some((e) => e.type === 'splash'))
})

// -- forts --------------------------------------------------------------------

test('forts: every team stands on a tower of its own, with sea between the towers', () => {
  for (const teams of [2, 3, 4]) {
    const state = createSim(5, { ...TEST_RULES, teams, forts: FORTS_ON, crittersPerTeam: 4 })
    for (const mole of state.critters) {
      const { middle, half } = towerSpan(towerOf(mole.team, teams), teams)
      assert.ok(Math.abs(mole.x - middle) < half, `${teams} teams: team ${mole.team} at x ${mole.x}, off its tower`)
      assert.ok(mole.grounded)
    }
    // Between each pair of towers a column of open sea, all the way up.
    for (let t = 0; t + 1 < teams; t += 1) {
      const gap = Math.round((t + 1) * (WORLD_W / teams))
      for (let y = 0; y < WATER_Y; y += 1) assert.equal(state.terrain[y * WORLD_W + gap], 0, `${teams} teams: earth at (${gap}, ${y})`)
    }
  }
})

test('mirrored forts: the towers and the moles on them are each other turned round', () => {
  const state = createSim(9, { ...TEST_RULES, forts: FORTS_ON, mirrored: MIRROR_ON, crittersPerTeam: 4 })
  for (let y = 0; y < WORLD_H; y += 3) for (let x = 0; x < WORLD_W / 2; x += 3) assert.equal(state.terrain[y * WORLD_W + x], state.terrain[y * WORLD_W + WORLD_W - 1 - x])
  const team = (t) => state.critters.filter((c) => c.team === t).sort((a, b) => a.slot - b.slot)
  team(0).forEach((mole, i) => assert.equal(mole.x, WORLD_W - 1 - team(1)[i].x))
})

test('painted land overrides forts', () => {
  const land = flatLand()
  const state = createSim(9, { ...TEST_RULES, forts: FORTS_ON }, land)
  assert.deepEqual(state.terrain, land)
})

// -- presets ------------------------------------------------------------------

test('a preset is the defaults with its own changes, keeping mode, teams and placing', () => {
  const current = { ...DEFAULT_RULES, teams: 3, gravity: 180, placing: 1, health: 40 }
  for (const preset of RULE_PRESETS) {
    const rules = presetRules(preset, current)
    assert.equal(rules.teams, 3, preset.name)
    assert.equal(rules.placing, 1, preset.name)
    assert.ok(isPreset(preset, rules), `${preset.name} does not recognise itself`)
    for (const [key, value] of Object.entries(preset.rules)) assert.deepEqual(rules[key], value, `${preset.name}: ${key}`)
    if (!('gravity' in preset.rules)) assert.equal(rules.gravity, DEFAULT_RULES.gravity, `${preset.name} kept the old gravity`)
  }
  assert.ok(isPreset(RULE_PRESETS[0], DEFAULT_RULES), 'the defaults are not Standard')
  assert.ok(!isPreset(RULE_PRESETS[0], current))
})

test('every preset plays: a few turns of each run without trouble', () => {
  for (const preset of RULE_PRESETS) {
    const state = createSim(7, { ...presetRules(preset, DEFAULT_RULES), turnSeconds: 5 })
    for (let i = 0; i < 3 && state.phase !== 3; i += 1) toNextTurn(state)
    assert.ok(state.turnNumber >= 2 || state.phase === 3, preset.name)
  }
})

// -- turn-end hazards ---------------------------------------------------------------

test('a turn ended by a blast takes each cloud\'s toll once, whatever else died that tick', () => {
  const projectile = (kind, x, y, fuse, team) => ({ kind, x, y, vx: 0, vy: 0, fuse, age: 0, team, dx: 0, dy: 0, dug: 0, budget: 0 })
  /** A rocket bursts on the mole whose turn it is, ending the turn; a cloud sits on a mole far off. */
  function play(withSinker) {
    const state = createSim(3, { ...TEST_RULES, health: 100 }, flatLand())
    assert.equal(state.phase, 0)
    const active = state.critters[state.activeCritter]
    const far = state.critters.find((c) => c.team !== active.team)
    active.x = 200
    active.y = FLOOR - CRITTER_R
    far.x = 1300
    far.y = FLOOR - CRITTER_R
    state.projectiles.length = 0
    // Spent this very tick, before the others fly: the list is compacted round it.
    if (withSinker) state.projectiles.push(projectile(PROJ_ROCKET, 700, WATER_Y + 40, 0, 0))
    state.projectiles.push(projectile(PROJ_CLOUD, far.x, far.y - 6, 3, active.team))
    // Armed already (a fresh shot cannot hit for its first few ticks).
    state.projectiles.push({ ...projectile(PROJ_ROCKET, active.x, active.y, 0, far.team), age: TPS })
    step(state, [0, 0])
    drainEvents(state)
    const cloud = state.projectiles.find((p) => p.kind === PROJ_CLOUD)
    return { phase: state.phase, hp: far.hp, fuse: cloud.fuse }
  }
  const plain = play(false)
  assert.equal(plain.phase, 2, 'the blast ended the turn')
  assert.ok(plain.hp < 100, 'the cloud took its toll')
  assert.equal(plain.fuse, 2)
  assert.deepEqual(play(true), plain)
})
