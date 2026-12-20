// Mirrored land (Rules.mirrored): grown land is the same turned round, and
// the moles scattered on it stand in mirrored pairs, so every team starts
// with the same layout.

import test from 'node:test'
import assert from 'node:assert/strict'
import { KIN_SLOT, MIRROR_ON, MODE_FREE, WORLD_H, WORLD_W, createSim, generateLand } from '../dist/sim/index.js'

const MIRRORED = { mirrored: MIRROR_ON }
const turned = (x) => WORLD_W - 1 - x

function assertSymmetric(terrain) {
  for (let y = 0; y < WORLD_H; y += 1) {
    const row = y * WORLD_W
    for (let x = 0; x < WORLD_W / 2; x += 1) {
      if (terrain[row + x] !== terrain[row + turned(x)]) assert.fail(`land differs at (${x}, ${y}) and its mirror`)
    }
  }
}

/** A team's moles, playing and kin, by slot. */
const teamMoles = (state, team) => state.critters.filter((c) => c.team === team).sort((a, b) => a.slot - b.slot)

/** Team b's moles are team a's turned round, slot for slot, kin for kin. */
function assertMirrorTeams(state, a, b) {
  const ours = teamMoles(state, a)
  const theirs = teamMoles(state, b)
  assert.equal(ours.length, theirs.length)
  ours.forEach((mole, i) => {
    const other = theirs[i]
    assert.equal(mole.slot, other.slot)
    assert.equal(mole.x, turned(other.x), `slot ${mole.slot}: x ${mole.x} against ${other.x}`)
    assert.equal(mole.y, other.y)
    assert.equal(mole.facing, -other.facing)
    assert.equal(mole.hp, other.hp)
  })
}

test('mirrored grown land is the same turned round', () => {
  for (const seed of [3, 77, 1234]) assertSymmetric(createSim(seed, MIRRORED).terrain)
  assertSymmetric(generateLand(55, true))
})

test('land as it grows is not mirrored, and is the same land as before', () => {
  const plain = createSim(77, {}).terrain
  let differ = 0
  for (let y = 0; y < WORLD_H; y += 4) for (let x = 0; x < WORLD_W / 2; x += 4) if (plain[y * WORLD_W + x] !== plain[y * WORLD_W + turned(x)]) differ += 1
  assert.ok(differ > 1000, 'plain land came out mirrored')
  // Mirroring keeps the left half as it would have grown.
  const mirrored = createSim(77, MIRRORED).terrain
  for (let y = 0; y < WORLD_H; y += 1) for (let x = 0; x < WORLD_W / 2; x += 1) if (plain[y * WORLD_W + x] !== mirrored[y * WORLD_W + x]) assert.fail('the left half changed')
})

test('two teams start in mirrored places, spread over both halves', () => {
  for (const seed of [1, 9, 42, 300, 4096]) {
    const state = createSim(seed, { ...MIRRORED, crittersPerTeam: 4, kin: 2 })
    assert.equal(state.critters.length, 12)
    assertMirrorTeams(state, 0, 1)
    for (const team of [0, 1]) {
      const left = teamMoles(state, team).filter((c) => c.x < WORLD_W / 2).length
      assert.ok(left > 0 && left < 6, `seed ${seed}: team ${team} all on one side`)
    }
    for (const c of state.critters) assert.ok(c.grounded, `seed ${seed}: mole ${c.id} dropped from the sky`)
    // Nobody stands on anybody.
    for (const a of state.critters) for (const b of state.critters) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 20)
  }
})

test('kin of mirrored teams are each other\'s mirror too', () => {
  const state = createSim(5, { ...MIRRORED, crittersPerTeam: 3, kin: 3 })
  const kin = (team) => teamMoles(state, team).filter((c) => c.slot >= KIN_SLOT)
  assert.equal(kin(0).length, 3)
  kin(0).forEach((mole, i) => assert.equal(mole.x, turned(kin(1)[i].x)))
})

test('four teams pair off; a third team is its own mirror', () => {
  const four = createSim(11, { ...MIRRORED, teams: 4, crittersPerTeam: 3 })
  assertMirrorTeams(four, 0, 1)
  assertMirrorTeams(four, 2, 3)
  const three = createSim(11, { ...MIRRORED, teams: 3, crittersPerTeam: 4 })
  assertMirrorTeams(three, 0, 1)
  const xs = teamMoles(three, 2).map((c) => c.x).sort((a, b) => a - b)
  assert.deepEqual(xs, xs.map(turned).sort((a, b) => a - b), 'the third team is not its own mirror')
})

test('free-for-all mirrors too', () => {
  const state = createSim(8, { ...MIRRORED, mode: MODE_FREE, crittersPerTeam: 5 })
  assertSymmetric(state.terrain)
  assertMirrorTeams(state, 0, 1)
})

test('lopsided painted land is played as painted', () => {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  // Earth only on the left.
  for (let y = 600; y < WORLD_H; y += 1) land.fill(1, y * WORLD_W + 100, y * WORLD_W + 700)
  const state = createSim(4, MIRRORED, land)
  assert.deepEqual(state.terrain, land)
  for (const c of state.critters) assert.ok(c.x < 720, `mole ${c.id} at x ${c.x}, off the painted land`)
})

test('painted land painted mirrored gets mirrored places', () => {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  // Two hills, one each side, the same turned round.
  for (let y = 560; y < WORLD_H; y += 1) {
    land.fill(1, y * WORLD_W + 120, y * WORLD_W + 640)
    land.fill(1, y * WORLD_W + turned(639), y * WORLD_W + turned(120) + 1)
  }
  const state = createSim(6, MIRRORED, land)
  assertMirrorTeams(state, 0, 1)
  // Mirrored off, the same land scatters as usual: not in pairs.
  const plain = createSim(6, {}, land)
  const xs = (team) => teamMoles(plain, team).map((c) => c.x)
  assert.notDeepEqual(xs(0), xs(1).map(turned))
})
