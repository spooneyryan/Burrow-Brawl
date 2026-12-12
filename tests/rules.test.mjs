// What the host can choose, and that each choice does what it says: more
// teams, the shield, the digger, painted land, and the advanced settings.
//
// The determinism and rollback tests in sim.test.mjs already play with every
// weapon (the scripted player picks all six); these pin down the rules.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PHASE_FREE,
  PHASE_RETREAT,
  PHASE_SETTLE,
  PHASE_TURN,
  PROJ_DIGGER,
  WEAPON_DIGGER,
  WEAPON_GRENADE,
  WEAPON_ROCKET,
  WEAPON_SHIELD,
  WORLD_H,
  WORLD_W,
  createSim,
  decodeLand,
  drainEvents,
  encodeLand,
  fingerprint,
  generateLand,
  packInput,
  restore,
  seatOf,
  snapshot,
  solidAt,
  step,
} from '../dist/sim/index.js'
import { buildMatch, normalizeSetup } from '../dist/setup.js'
import { FREE_RULES, TEST_RULES, scriptedInput } from './script.mjs'

const press = (fields) =>
  packInput({ left: false, right: false, up: false, down: false, jump: false, flip: false, fire: false, weapon: -1, ...fields })

/** One input for the seat that plays the active team, nothing for the other. */
const forActive = (state, input) => (seatOf(state.activeTeam) === 0 ? [input, 0] : [0, input])

/** Earth from `top` down, edge to edge: a flat field where every distance is easy to read. */
function flatLand(top = 600) {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, top * WORLD_W)
  return land
}

function run(state, ticks, inputs = () => [0, 0]) {
  const events = []
  for (let i = 0; i < ticks; i += 1) {
    step(state, inputs(i))
    events.push(...drainEvents(state))
  }
  return events
}

// -- teams ---------------------------------------------------------------------

test('four teams take turns in order, each played by its seat', () => {
  const state = createSim(8, { ...TEST_RULES, teams: 4, turnSeconds: 5 })
  assert.equal(state.critters.length, 4 * TEST_RULES.crittersPerTeam)
  assert.equal(new Set(state.critters.map((c) => c.team)).size, 4)
  for (const list of [state.selected, state.weapon, state.ammo, state.charge, state.shotsLeft, state.cooldown]) {
    assert.equal(list.length, 4)
  }
  assert.equal(state.prevInput.length, 2, 'inputs are per seat')

  const order = [state.activeTeam]
  for (let turn = 0; turn < 4; turn += 1) {
    const before = state.turnNumber
    for (let i = 0; i < 1000 && state.turnNumber === before; i += 1) step(state, [0, 0])
    order.push(state.activeTeam)
  }
  for (let i = 1; i < order.length; i += 1) assert.equal(order[i], (order[i - 1] + 1) % 4, `turn order ${order}`)

  // The other seat's keys do nothing; the active team's seat's keys do.
  const critter = state.critters[state.activeCritter]
  const aim = critter.aim
  const seat = seatOf(state.activeTeam)
  const up = press({ up: true })
  for (let i = 0; i < 10; i += 1) step(state, seat === 0 ? [0, up] : [up, 0])
  assert.equal(critter.aim, aim, 'the wrong seat moved the aim')
  for (let i = 0; i < 10; i += 1) step(state, seat === 0 ? [up, 0] : [0, up])
  assert.ok(critter.aim > aim, 'the right seat did not move the aim')
})

test('three teams: a rewind is invisible', () => {
  const rules = { ...TEST_RULES, teams: 3 }
  const play = (state, from, to, inputFor = scriptedInput) => {
    for (let tick = from; tick < to; tick += 1) step(state, [inputFor(0, tick), inputFor(1, tick)])
    return state
  }
  const control = play(createSim(41, rules), 0, 2400)
  assert.ok(control.turnNumber >= 4, `only ${control.turnNumber} turns`)
  const subject = play(createSim(41, rules), 0, 900)
  const snap = snapshot(subject)
  play(subject, 900, 1400, (seat, tick) => scriptedInput(1 - seat, tick + 31))
  restore(subject, snap)
  play(subject, 900, 2400)
  assert.equal(fingerprint(subject), fingerprint(control))
})

// -- the shield ----------------------------------------------------------------

test('the shield goes up without using the turn, and costs its one round', () => {
  const state = createSim(21, TEST_RULES)
  const team = state.activeTeam
  const mole = state.critters[state.activeCritter]
  step(state, forActive(state, press({ weapon: WEAPON_SHIELD })))
  assert.equal(state.weapon[team], WEAPON_SHIELD)
  drainEvents(state)
  step(state, forActive(state, press({ fire: true })))
  assert.equal(mole.shield, TEST_RULES.shieldTurns ?? 3)
  assert.equal(state.ammo[team][WEAPON_SHIELD], 0)
  assert.ok(drainEvents(state).some((e) => e.type === 'shield' && e.on && e.critter === mole.id))
  assert.equal(state.phase, PHASE_TURN, 'the turn goes on')
  assert.equal(state.weapon[team], WEAPON_ROCKET, 'back to something that fires')
  assert.equal(state.shotsLeft[team], 1)
  // And it cannot be chosen again.
  step(state, forActive(state, 0))
  step(state, forActive(state, press({ weapon: WEAPON_SHIELD })))
  assert.equal(state.weapon[team], WEAPON_ROCKET)
})

test('a shielded mole takes 15% of a blast', () => {
  /** The damage a rocket at the shooter's own feet does to the shooter. */
  const selfHit = (raise) => {
    const state = createSim(21, TEST_RULES)
    const mole = state.critters[state.activeCritter]
    mole.aim = -80
    if (raise) {
      step(state, forActive(state, press({ weapon: WEAPON_SHIELD })))
      step(state, forActive(state, press({ fire: true })))
      step(state, forActive(state, 0))
    } else {
      step(state, [0, 0])
      step(state, [0, 0])
      step(state, [0, 0])
    }
    const events = run(state, 30, (i) => (i < 2 ? forActive(state, press({ fire: true })) : [0, 0]))
    const hit = events.find((e) => e.type === 'damage' && e.critter === mole.id)
    return hit ? hit.amount : 0
  }
  const bare = selfHit(false)
  const covered = selfHit(true)
  assert.ok(bare > 10, `the rocket should hurt (${bare})`)
  assert.equal(covered, Math.round((bare * 15) / 100))
})

test("a shield lasts three of its team's turns, then wears off", () => {
  const state = createSim(8, { ...TEST_RULES, turnSeconds: 5 })
  const team = state.activeTeam
  const mole = state.critters[state.activeCritter]
  step(state, forActive(state, press({ weapon: WEAPON_SHIELD })))
  step(state, forActive(state, press({ fire: true })))
  const seen = [mole.shield]
  let off = false
  for (let turns = 0; turns < 6; turns += 1) {
    const before = state.turnNumber
    for (let i = 0; i < 1000 && state.turnNumber === before; i += 1) {
      step(state, [0, 0])
      off ||= drainEvents(state).some((e) => e.type === 'shield' && !e.on && e.critter === mole.id)
    }
    assert.ok(state.turnNumber > before)
    if (state.activeTeam === team) seen.push(mole.shield)
  }
  assert.deepEqual(seen.slice(0, 4), [3, 2, 1, 0])
  assert.ok(off, 'no event said it wore off')
})

test('free-for-all: a shield lasts its seconds', () => {
  const state = createSim(21, { ...FREE_RULES, shieldSeconds: 10 })
  assert.equal(state.phase, PHASE_FREE)
  const mole = state.critters[state.selected[0]]
  step(state, [press({ weapon: WEAPON_SHIELD }), 0])
  step(state, [press({ fire: true }), 0])
  assert.equal(mole.shield, 600 - 1)
  run(state, 300)
  assert.equal(mole.shield, 300 - 1)
  run(state, 300)
  assert.equal(mole.shield, 0)
})

// -- the digger ----------------------------------------------------------------

/** A match on flat land with a cave layer 80 px under the surface, too low for a mole to stand in, the active mole aimed straight down. */
function diggerMatch(rules = {}) {
  const land = flatLand(600)
  for (let y = 680; y < 692; y += 1) land.fill(0, y * WORLD_W, (y + 1) * WORLD_W)
  const state = createSim(21, { ...TEST_RULES, ...rules }, land)
  const mole = state.critters[state.activeCritter]
  mole.aim = -80
  return { state, mole }
}

function fireDigger(state) {
  step(state, forActive(state, press({ weapon: WEAPON_DIGGER })))
  step(state, forActive(state, press({ fire: true })))
}

test('the digger tunnels its stretch each turn, then waits underground', () => {
  const { state, mole } = diggerMatch({ diggerPerTurn: 30, turnSeconds: 5 })
  const team = state.activeTeam
  fireDigger(state)
  assert.equal(state.phase, PHASE_RETREAT, 'setting a digger off uses the shot')
  assert.equal(state.ammo[team][WEAPON_DIGGER], 1)
  // Its stretch is done in two seconds; the next turn begins after the
  // three-second retreat and the pause.
  const events = run(state, 200)
  assert.ok(events.some((e) => e.type === 'dig'), 'it never met the earth')
  const digger = state.projectiles.find((p) => p.kind === PROJ_DIGGER)
  assert.ok(digger, 'the digger is gone')
  assert.equal(digger.budget, 0)
  assert.ok(Math.abs(digger.dug - 31) < 1.5, `dug ${digger.dug}, wanted about 30`)
  assert.ok(digger.dy > 0.9, 'aimed down, it digs down')
  // The tunnel is open behind it, and the earth is whole round the mole's feet.
  assert.ok(!solidAt(state.terrain, Math.round(digger.x - digger.dx * 8), Math.round(digger.y - digger.dy * 8)))
  // It does not hold the game up: the next turn begins with it underground.
  const turn = state.turnNumber
  run(state, 400)
  assert.ok(state.turnNumber > turn, 'a waiting digger stalled the turns')
  assert.ok(mole.alive)
})

test('the digger goes off when it breaks out into open air', () => {
  const { state } = diggerMatch({ diggerPerTurn: 400 })
  fireDigger(state)
  const events = run(state, 60 * 12)
  assert.ok(!state.projectiles.some((p) => p.kind === PROJ_DIGGER), 'still digging')
  const blasts = events.filter((e) => e.type === 'explosion')
  assert.equal(blasts.length >= 1, true)
  // It broke into the cave layer, a little short of it.
  assert.ok(blasts[0].y > 650 && blasts[0].y < 690, `went off at y ${blasts[0].y}`)
})

test('the digger goes off at its range, wherever it is', () => {
  const { state } = diggerMatch({ diggerPerTurn: 400, diggerRange: 30 })
  fireDigger(state)
  const events = run(state, 60 * 6)
  const blast = events.find((e) => e.type === 'explosion')
  assert.ok(blast, 'it never went off')
  assert.ok(blast.y < 650, `went off at y ${blast.y}, past its range`)
})

// -- painted land --------------------------------------------------------------

test('painted land survives the trip as text, and junk is refused', () => {
  for (const land of [generateLand(5), flatLand(400), new Uint8Array(WORLD_W * WORLD_H)]) {
    const text = encodeLand(land)
    assert.ok(text.length < 200_000, `${text.length} characters`)
    assert.deepEqual(decodeLand(text), land)
  }
  assert.equal(decodeLand('nonsense'), null)
  assert.equal(decodeLand('L1:@@@'), null)
  assert.equal(decodeLand(encodeLand(new Uint8Array(100))), null, 'the wrong size')
  assert.equal(decodeLand(42), null)
})

test('a match on painted land stands on it, and keeps its own copy', () => {
  const land = flatLand(500)
  const state = createSim(3, TEST_RULES, land)
  assert.deepEqual(state.terrain, land)
  for (const critter of state.critters) {
    assert.ok(critter.grounded)
    assert.ok(Math.abs(critter.y - (500 - 10)) <= 1, `mole ${critter.id} stands at ${critter.y}`)
  }
  land.fill(0)
  assert.equal(state.terrain[600 * WORLD_W + 800], 1, 'the match shares the painter’s array')
  // Through the setup, as the game and the joiner build it.
  const setup = normalizeSetup({ rules: TEST_RULES, land: encodeLand(flatLand(500)) })
  assert.ok(setup.land)
  assert.deepEqual(buildMatch(3, setup).terrain, flatLand(500))
  assert.equal(normalizeSetup({ land: 'L1:broken' }).land, null)
})

test('land with nowhere to stand still makes a match', () => {
  const state = createSim(3, TEST_RULES, new Uint8Array(WORLD_W * WORLD_H))
  run(state, 600)
  assert.ok(state.critters.every((c) => !c.alive), 'everyone fell into the sea')
  run(state, 600)
  assert.equal(state.winner, -2)
})

// -- the advanced settings -----------------------------------------------------

/** How far the active mole walks right in `ticks` on flat land at `walkSpeed`. */
function walked(walkSpeed, ticks = 60) {
  const state = createSim(21, { ...TEST_RULES, walkSpeed }, flatLand(600))
  const mole = state.critters[state.activeCritter]
  mole.x = 600
  const x = mole.x
  run(state, ticks, () => forActive(state, press({ right: true })))
  return mole.x - x
}

test('walking speed is pixels a second', () => {
  assert.equal(walked(45), 45)
  assert.equal(walked(120), 120)
  assert.equal(walked(15, 120), 30)
})

test('jump height scales how high a jump goes', () => {
  const peak = (jumpHeight) => {
    const state = createSim(21, { ...TEST_RULES, jumpHeight }, flatLand(600))
    const mole = state.critters[state.activeCritter]
    const ground = mole.y
    let top = ground
    run(state, 120, (i) => {
      top = Math.min(top, mole.y)
      return forActive(state, press({ jump: i === 0 }))
    })
    return ground - top
  }
  const normal = peak(100)
  assert.ok(normal > 10)
  const ratio = peak(200) / normal
  assert.ok(ratio > 1.8 && ratio < 2.2, `twice the height, got ×${ratio.toFixed(2)}`)
})

test('a weapon with no rounds cannot be chosen', () => {
  const ammo = [-1, 0, 3, -1, 2, 1]
  const state = createSim(21, { ...TEST_RULES, ammo })
  const team = state.activeTeam
  assert.deepEqual(state.ammo[team], ammo)
  step(state, forActive(state, press({ weapon: WEAPON_GRENADE })))
  assert.equal(state.weapon[team], WEAPON_ROCKET)
})

test('the match starts on a weapon that has rounds', () => {
  const state = createSim(21, { ...TEST_RULES, ammo: [0, 4, 0, 0, 0, 1] })
  assert.ok(state.weapon.every((w) => w === WEAPON_GRENADE))
})

test('getting hurt ends the turn only if the rules say so', () => {
  const after = (hurtEndsTurn) => {
    const state = createSim(21, { ...TEST_RULES, hurtEndsTurn, retreatSeconds: 10 })
    state.critters[state.activeCritter].aim = -80
    run(state, 30, (i) => (i < 2 ? forActive(state, press({ fire: true })) : [0, 0]))
    return state.phase
  }
  assert.equal(after(1), PHASE_SETTLE)
  assert.equal(after(0), PHASE_RETREAT)
})

test('weapon damage and crater size are the host’s', () => {
  const blast = (rules) => {
    // Health to spare, so the damage is not cut short by running out.
    const state = createSim(21, { ...TEST_RULES, health: 300, ...rules })
    const mole = state.critters[state.activeCritter]
    mole.aim = -80
    const events = run(state, 30, (i) => (i < 2 ? forActive(state, press({ fire: true })) : [0, 0]))
    const hit = events.find((e) => e.type === 'damage' && e.critter === mole.id)
    return { hurt: hit ? hit.amount : 0, radius: events.find((e) => e.type === 'explosion').radius }
  }
  const normal = blast({})
  const doubled = blast({ damage: [200, 100, 100, 100, 100, 100], blast: [50, 100, 100, 100, 100, 100] })
  assert.ok(doubled.hurt > normal.hurt * 1.6, `${doubled.hurt} vs ${normal.hurt}`)
  assert.equal(doubled.radius, Math.round(normal.radius / 2))
  const harmless = blast({ damage: [0, 100, 100, 100, 100, 100], fallDamage: 0 })
  assert.equal(harmless.hurt, 0)
})

test('no wind means no wind', () => {
  const state = createSim(5, { ...TEST_RULES, windMax: 0, turnSeconds: 5 })
  for (let i = 0; i < 2000; i += 1) {
    step(state, [0, 0])
    assert.equal(state.wind, 0)
  }
})

test('more bomblets, and the cluster grenade throws them all', () => {
  const state = createSim(21, { ...TEST_RULES, bomblets: 9, clusterFuse: 30 })
  state.critters[state.activeCritter].aim = 90
  step(state, forActive(state, press({ weapon: 2 })))
  run(state, 2, () => forActive(state, press({ fire: true })))
  let most = 0
  run(state, 120, () => {
    most = Math.max(most, state.projectiles.length)
    return [0, 0]
  })
  assert.equal(most, 9)
})
