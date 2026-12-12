// Step 10 of GameBase's co-op procedure, and the only test that catches the
// failure that matters: two clients over a laggy link, compared against each
// other, tick by settled tick.
//
// @ccllc/coop-testkit runs both on a simulated clock, so half a minute of play
// costs a fraction of a second and the same seed gives the same link every run.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createMatch, expectHealthy } from '@ccllc/coop-testkit'
import { buildMatch, normalizeSetup } from '../dist/setup.js'
import { createSim, encodeLand, fingerprint, restore, snapshot, step } from '../dist/sim/index.js'
import { FREE_RULES, TEST_RULES, freeInput, scriptedInput } from './script.mjs'

/** One seat, recording what it held at the end of each tick. */
function seatUnder(seat, inputFor = scriptedInput) {
  let sim = null
  const settled = new Map()
  return {
    get sim() {
      return sim
    },
    settled,
    hooks: {
      localInput: (tick) => inputFor(seat, tick),
      // Exactly what the game does: the setup arrives as the host's payload.
      start: (ctx) => {
        sim = buildMatch(ctx.seed, normalizeSetup(ctx.payload))
        settled.clear()
      },
      step: (inputs) => {
        step(sim, inputs)
        settled.set(sim.tick - 1, fingerprint(sim))
      },
      // `false` on purpose: a finished match stops being stepped, and a test
      // that ended early would compare two very short histories.
      isFinished: () => false,
      snapshot: (reuse) => snapshot(sim, reuse),
      restore: (snap) => restore(sim, snap),
      fingerprint: () => fingerprint(sim),
    },
  }
}

function compareSettled(label, seats) {
  let compared = 0
  for (const [tick, print] of seats[0].settled) {
    if (!seats[1].settled.has(tick)) continue
    assert.equal(print, seats[1].settled.get(tick), `${label}: the two games differ at tick ${tick}`)
    compared += 1
  }
  return compared
}

for (const [label, link] of [
  ['a desk', {}],
  ['80ms', { latencyMs: 80 }],
  ['150ms with jitter', { latencyMs: 150, jitterMs: 40 }],
]) {
  test(`two players agree over ${label}`, () => {
    const seats = [seatUnder(0), seatUnder(1)]
    const match = createMatch({
      token: 'burrow-brawl-test',
      seed: 4242,
      payload: { rules: TEST_RULES },
      link: { seed: 1, ...link },
      hooks: (seat) => seats[seat].hooks,
    })

    match.advance(30_000)
    // THE DRAIN. A rollback client's newest ticks are provisional by design
    // and are SUPPOSED to differ mid-flight; comparing without this is the
    // documented way to make correct netcode look broken.
    assert.ok(match.drain(), `${label}: the link never settled`)

    // Rollback only runs when something is predicted, which needs a link.
    expectHealthy(match, { rollback: Object.keys(link).length > 0 })

    const compared = compareSettled(label, seats)
    assert.ok(compared > 1200, `${label}: too little shared history (${compared})`)
    // ...and the match was a match: shots landed and turns changed hands.
    const sim = seats[0].sim
    assert.ok(sim.turnNumber >= 3, `${label}: only ${sim.turnNumber} turns`)
    assert.notEqual(sim.terrainHash, createSim(match.host.seed, TEST_RULES).terrainHash, `${label}: no crater`)
    match.dispose()
  })
}

test('two players agree in a free-for-all over 150ms with jitter', () => {
  // Free-for-all is the harder case for rollback: both seats' inputs decide
  // every tick, so every change of either player's keys is a wrong guess.
  const seats = [seatUnder(0, freeInput), seatUnder(1, freeInput)]
  const match = createMatch({
    token: 'burrow-brawl-test',
    seed: 4242,
    payload: { rules: FREE_RULES },
    link: { seed: 3, latencyMs: 150, jitterMs: 40 },
    hooks: (seat) => seats[seat].hooks,
  })
  match.advance(30_000)
  assert.ok(match.drain(), 'the link never settled')
  expectHealthy(match, { rollback: true })
  const compared = compareSettled('free-for-all', seats)
  assert.ok(compared > 1200, `too little shared history (${compared})`)
  const sim = seats[0].sim
  assert.notEqual(sim.terrainHash, createSim(match.host.seed, FREE_RULES).terrainHash, 'no crater')
  assert.ok(sim.critters.some((c) => c.hp < FREE_RULES.health), 'nobody was hurt')
  match.dispose()
})

test('four teams on painted land agree over 150ms with jitter', () => {
  // Two seats, four teams: each player plays two of them, in turn. The land
  // is painted, so it travels in the payload instead of growing from the seed.
  const land = new Uint8Array(1600 * 900)
  for (let y = 520; y < 900; y += 1) for (let x = 90; x < 1510; x += 1) if (y > 560 || (x / 60) % 2 < 1) land[y * 1600 + x] = 1
  const rules = { ...TEST_RULES, teams: 4, crittersPerTeam: 2 }
  const payload = { rules, teams: [{ name: 'Left' }, { color: '#123456' }], land: encodeLand(land) }
  const seats = [seatUnder(0), seatUnder(1)]
  const match = createMatch({
    token: 'burrow-brawl-test',
    seed: 77,
    payload,
    link: { seed: 5, latencyMs: 150, jitterMs: 40 },
    hooks: (seat) => seats[seat].hooks,
  })
  match.advance(30_000)
  assert.ok(match.drain(), 'the link never settled')
  expectHealthy(match, { rollback: true })
  const compared = compareSettled('four teams', seats)
  assert.ok(compared > 1200, `too little shared history (${compared})`)
  const sim = seats[0].sim
  assert.equal(new Set(sim.critters.map((c) => c.team)).size, 4)
  assert.ok(sim.turnNumber >= 4, `only ${sim.turnNumber} turns`)
  const fresh = buildMatch(match.host.seed, normalizeSetup(payload))
  assert.equal(fresh.terrain[700 * 1600 + 800], 1, 'the painted land was not used')
  assert.equal(fresh.terrain[700 * 1600 + 40], 0, 'the painted land was not used')
  assert.notEqual(sim.terrainHash, fresh.terrainHash, 'no crater')
  match.dispose()
})

test('a deliberately broken seat is caught', () => {
  // Watch it fail before trusting it green. A desync test nobody has seen
  // fail proves nothing.
  const seats = [seatUnder(0), seatUnder(1)]
  const match = createMatch({
    token: 'burrow-brawl-test',
    seed: 4242,
    payload: { rules: TEST_RULES },
    link: { latencyMs: 80, seed: 2 },
    hooks: (seat) =>
      seat === 0
        ? seats[0].hooks
        : {
            ...seats[1].hooks,
            // Seat 1 hears its own walk-left button wrong.
            step: (inputs) => seats[1].hooks.step([inputs[0], (inputs[1] ?? 0) ^ 1]),
          },
  })
  match.advance(15_000)
  match.drain()
  assert.ok(match.desyncs.length > 0, 'a divergence must be reported')
  match.dispose()
})
