// What the host can choose, and that each choice does what it says: more
// teams, the shield, the digger, the roller, fire and poison, painted land,
// and the advanced settings.
//
// The determinism and rollback tests in sim.test.mjs already play with every
// weapon (the scripted player picks all nine); these pin down the rules.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PHASE_FREE,
  PHASE_RETREAT,
  PHASE_SETTLE,
  PHASE_TURN,
  MODE_FREE,
  PROJ_BOMBLET,
  PROJ_CLOUD,
  PROJ_DIGBOMB,
  PROJ_DIGGER,
  PROJ_FLAME,
  PROJ_MOLOTOV,
  PROJ_POISON,
  PROJ_ROLLER,
  WATER_Y,
  WEAPON_DIGGER,
  WEAPON_GRENADE,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WEAPON_ROCKET,
  WEAPON_ROLLER,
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
  const { state, mole } = diggerMatch({ diggerPerTurn: 30, turnSeconds: 5, diggerSpeed: 15 })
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

test('the digger is slower by default: ten pixels a second', () => {
  assert.equal(createSim(1).rules.diggerSpeed, 10)
  assert.equal(createSim(1).rules.diggerAfter, 90)
})

/** Run until no digger is left, noting each tick's events by tick. */
function runDigger(state, limit = 60 * 15) {
  const events = []
  let bomblets = 0
  for (let i = 0; i < limit; i += 1) {
    step(state, [0, 0])
    for (const e of drainEvents(state)) events.push({ ...e, tick: state.tick })
    bomblets = Math.max(bomblets, state.projectiles.filter((p) => p.kind === PROJ_BOMBLET).length)
    // Done once the digger is gone and its bomblets have come down.
    if (i > 30 && state.projectiles.every((p) => p.kind !== PROJ_DIGGER && p.kind !== PROJ_DIGBOMB && p.kind !== PROJ_BOMBLET)) break
  }
  return { events, bomblets }
}

test('breaking out into open air, the digger drops through, digs on a second and a half, and bursts as a cluster', () => {
  const { state } = diggerMatch({ diggerPerTurn: 400, diggerBomblets: 4, diggerSpeed: 10 })
  fireDigger(state)
  const { events, bomblets } = runDigger(state)
  assert.ok(!state.projectiles.some((p) => p.kind === PROJ_DIGGER || p.kind === PROJ_DIGBOMB), 'still going')
  const drop = events.find((e) => e.type === 'drop')
  assert.ok(drop, 'it never broke out')
  assert.ok(drop.y > 650 && drop.y < 690, `broke out at y ${drop.y}`)
  // A short drop to the cave floor (at 692) does it no harm: it digs into the
  // floor for 90 ticks at ten pixels a second, and goes off there.
  const landed = events.find((e) => e.type === 'dig' && e.tick > drop.tick)
  assert.ok(landed, 'it never dug on after landing')
  const first = events.find((e) => e.type === 'explosion')
  assert.ok(first.tick - landed.tick >= 88 && first.tick - landed.tick <= 92, `went off ${first.tick - landed.tick} ticks after landing`)
  assert.ok(first.y > 692 + 8 && first.y < 692 + 24, `went off at y ${first.y}, the floor is at 692`)
  assert.equal(bomblets, 4)
  assert.equal(events.filter((e) => e.type === 'explosion').length, 5, 'its burst and four bomblets')
})

/** A digger aimed down from y 600 into a tall cave, 640 to 800. */
function deepCave(rules) {
  const land = flatLand(600)
  for (let y = 640; y < 800; y += 1) land.fill(0, y * WORLD_W, (y + 1) * WORLD_W)
  const state = createSim(21, { ...TEST_RULES, diggerPerTurn: 400, diggerBomblets: 0, ...rules }, land)
  const mole = state.critters[state.activeCritter]
  for (const other of state.critters) if (other !== mole) other.x = other.x < 800 ? 120 : 1480
  mole.x = 400
  mole.y = 590
  mole.grounded = true
  mole.aim = -80
  return state
}

test('a drop that would hurt a mole sets the digger off as it lands', () => {
  const state = deepCave({})
  fireDigger(state)
  const { events } = runDigger(state)
  const drop = events.find((e) => e.type === 'drop')
  const first = events.find((e) => e.type === 'explosion')
  assert.ok(drop && first, 'it never broke out and went off')
  assert.ok(first.y > 790 && first.y < 802, `went off at y ${first.y}, the floor is at 800`)
  assert.ok(!events.some((e) => e.type === 'dig' && e.tick > drop.tick), 'it dug on after a hard landing')
})

test('with fall damage off, even a long drop lands softly and digs on', () => {
  const state = deepCave({ fallDamage: 0 })
  fireDigger(state)
  const { events } = runDigger(state)
  const drop = events.find((e) => e.type === 'drop')
  assert.ok(events.some((e) => e.type === 'dig' && e.tick > drop.tick), 'it never dug on')
  assert.ok(events.find((e) => e.type === 'explosion').y > 805)
})

test('no digging on after breaking out: it bursts where it lands', () => {
  const { state } = diggerMatch({ diggerPerTurn: 400, diggerBomblets: 0, diggerAfter: 0 })
  fireDigger(state)
  const { events } = runDigger(state)
  const first = events.find((e) => e.type === 'explosion')
  assert.ok(first.y > 680 && first.y < 696, `went off at y ${first.y}`)
})

test('the digger goes off at its range, wherever it is, still scattering its bomblets', () => {
  const { state } = diggerMatch({ diggerPerTurn: 400, diggerRange: 30, diggerBomblets: 3 })
  fireDigger(state)
  const events = run(state, 60 * 6)
  const blasts = events.filter((e) => e.type === 'explosion')
  assert.ok(blasts.length > 0, 'it never went off')
  assert.ok(blasts[0].y < 650, `went off at y ${blasts[0].y}, past its range`)
  assert.equal(blasts.length, 4)
  assert.ok(!events.some((e) => e.type === 'drop'), 'it never broke out, so it did not drop')
})

test('no digger bomblets: one burst', () => {
  const { state } = diggerMatch({ diggerPerTurn: 400, diggerRange: 30, diggerBomblets: 0 })
  fireDigger(state)
  assert.equal(run(state, 60 * 6).filter((e) => e.type === 'explosion').length, 1)
})

// -- fire and poison ------------------------------------------------------------

/**
 * The active mole at x 400 on flat ground (top 600) throws `weapon` softly to
 * the right; its own team is moved out of the way. Returns once whatever it
 * threw has come down.
 */
function throwSoftly(weapon, rules = {}) {
  const state = createSim(21, { ...TEST_RULES, retreatSeconds: 3, turnSeconds: 20, ...rules }, flatLand(600))
  // Taking turns the active team; in free-for-all, team 0.
  const team = state.activeTeam >= 0 ? state.activeTeam : 0
  const mole = state.critters[state.selected[team]]
  const as = (input) => (seatOf(team) === 0 ? [input, 0] : [0, input])
  for (const other of state.critters) other.x = other.team === mole.team ? 150 : 1450
  mole.x = 400
  mole.y = 590
  mole.grounded = true
  mole.facing = 1
  mole.aim = 30
  step(state, as(press({ weapon })))
  step(state, as(press({ fire: true })))
  for (let i = 0; i < 12; i += 1) step(state, as(press({ fire: true })))
  const events = run(state, 120)
  return { state, mole, events }
}

/** An enemy mole stood at `x` on the ground. */
function standEnemy(state, mole, x) {
  const enemy = state.critters.find((c) => c.team !== mole.team)
  enemy.x = x
  enemy.y = 590
  enemy.vx = 0
  enemy.vy = 0
  enemy.grounded = true
  return enemy
}

/** Run to the start of the next turn; the events on the way. */
function toNextTurn(state, limit = 60 * 40) {
  const turn = state.turnNumber
  const events = []
  for (let i = 0; i < limit && state.turnNumber === turn; i += 1) {
    step(state, [0, 0])
    events.push(...drainEvents(state))
  }
  assert.ok(state.turnNumber > turn, 'the next turn never came')
  return events
}

test('a molotov breaks into its flames, which come to rest on the ground', () => {
  const { state, events } = throwSoftly(WEAPON_MOLOTOV, { fireFlames: 6 })
  assert.ok(events.some((e) => e.type === 'ignite'), 'it never broke')
  assert.ok(!state.projectiles.some((p) => p.kind === PROJ_MOLOTOV))
  const flames = state.projectiles.filter((p) => p.kind === PROJ_FLAME)
  assert.equal(flames.length, 6)
  for (const f of flames) {
    assert.equal(f.dug, 1, 'a flame still falling')
    assert.ok(f.y > 585 && f.y < 600, `a flame resting at y ${f.y}`)
  }
  // No crater: the ground under the flames is whole.
  for (const f of flames) assert.ok(solidAt(state.terrain, Math.round(f.x), 602))
})

test('a molotov spreads its flames wide and evenly over flat ground', () => {
  const { state } = throwSoftly(WEAPON_MOLOTOV)
  const xs = state.projectiles.filter((p) => p.kind === PROJ_FLAME).map((p) => p.x).sort((a, b) => a - b)
  assert.equal(xs.length, 14)
  const width = xs[xs.length - 1] - xs[0]
  assert.ok(width > 150 && width < 340, `flames ${Math.round(width)} px wide`)
  // No wide gap a mole could stand in unburnt.
  for (let i = 1; i < xs.length; i += 1) assert.ok(xs[i] - xs[i - 1] < 60, `a ${Math.round(xs[i] - xs[i - 1])} px gap`)
})

test('fire burns for three turns, the one it was thrown in included, then goes out', () => {
  const { state } = throwSoftly(WEAPON_MOLOTOV)
  const flames = () => state.projectiles.filter((p) => p.kind === PROJ_FLAME).length
  assert.ok(flames() > 0)
  toNextTurn(state)
  assert.ok(flames() > 0, 'out after one turn')
  toNextTurn(state)
  assert.ok(flames() > 0, 'out after two turns')
  const events = toNextTurn(state)
  assert.equal(flames(), 0, 'still burning after three turns')
  assert.ok(events.some((e) => e.type === 'fizzle' && !e.cloud))
})

test('each flame scorches a mole in it once a turn, and the mole hops out', () => {
  const { state, mole } = throwSoftly(WEAPON_MOLOTOV, { fireFlames: 1 })
  const flame = state.projectiles.find((p) => p.kind === PROJ_FLAME)
  const enemy = standEnemy(state, mole, flame.x)
  const hp = enemy.hp
  step(state, [0, 0])
  assert.equal(enemy.hp, hp - 6, 'not scorched')
  assert.ok(!enemy.grounded && enemy.vy < 0, 'it did not hop')
  // Stood straight back in it, the same turn: no second scorch.
  standEnemy(state, mole, flame.x)
  run(state, 5)
  assert.equal(enemy.hp, hp - 6, 'scorched twice in one turn')
  // The next turn, again.
  toNextTurn(state)
  standEnemy(state, mole, flame.x)
  run(state, 2)
  assert.equal(enemy.hp, hp - 12)
})

test('fire does not hold the turns up', () => {
  const { state } = throwSoftly(WEAPON_MOLOTOV)
  const turn = state.turnNumber
  run(state, 60 * 10)
  assert.ok(state.turnNumber > turn)
})

test('a poison cloud takes 20 health a turn from every mole in it, for three turns, and leaves the rest alone', () => {
  const { state, mole, events } = throwSoftly(WEAPON_POISON)
  assert.ok(events.some((e) => e.type === 'explosion'), 'it never burst')
  const cloud = state.projectiles.find((p) => p.kind === PROJ_CLOUD)
  assert.ok(cloud, 'no cloud')
  // No wind, so it stays put.
  state.wind = 0
  const inside = standEnemy(state, mole, cloud.x)
  const outside = state.critters.find((c) => c.team !== mole.team && c !== inside)
  outside.x = 1450
  const hp = inside.hp
  const far = outside.hp
  const tolls = []
  for (let turn = 0; turn < 4; turn += 1) {
    state.wind = 0
    standEnemy(state, mole, cloud.x)
    toNextTurn(state)
    tolls.push(hp - inside.hp)
  }
  assert.deepEqual(tolls, [20, 40, 60, 60])
  assert.equal(outside.hp, far)
  assert.ok(!state.projectiles.some((p) => p.kind === PROJ_CLOUD), 'the cloud outlived its three turns')
})

test('a poison cloud drifts with the wind', () => {
  const { state } = throwSoftly(WEAPON_POISON)
  const cloud = state.projectiles.find((p) => p.kind === PROJ_CLOUD)
  const x = cloud.x
  state.wind = 10
  run(state, 100)
  if (state.projectiles.includes(cloud)) assert.ok(cloud.x > x + 1, `moved ${cloud.x - x}`)
})

test('free-for-all: fire burns its seconds, and poison bites every ten seconds', () => {
  const rules = { ...FREE_RULES, fireSeconds: 5, poisonSeconds: 25 }
  const fire = throwSoftly(WEAPON_MOLOTOV, { ...rules, mode: MODE_FREE })
  assert.equal(fire.state.phase, PHASE_FREE)
  assert.ok(fire.state.projectiles.some((p) => p.kind === PROJ_FLAME))
  run(fire.state, 60 * 5)
  assert.ok(!fire.state.projectiles.some((p) => p.kind === PROJ_FLAME), 'still burning after its seconds')

  const gas = throwSoftly(WEAPON_POISON, { ...rules, mode: MODE_FREE })
  const cloud = gas.state.projectiles.find((p) => p.kind === PROJ_CLOUD)
  const enemy = standEnemy(gas.state, gas.mole, cloud.x)
  const hp = enemy.hp
  gas.state.wind = 0
  run(gas.state, 60 * 10 - cloud.age + 1)
  assert.equal(hp - enemy.hp, 20)
})

test('a rewind with fire and poison about is invisible', () => {
  const { state, mole } = throwSoftly(WEAPON_MOLOTOV)
  standEnemy(state, mole, state.projectiles.find((p) => p.kind === PROJ_FLAME).x)
  const snap = snapshot(state)
  const ticks = 60 * 30
  run(state, ticks)
  const once = fingerprint(state)
  restore(state, snap)
  run(state, ticks)
  assert.equal(fingerprint(state), once)
})

// -- the roller ------------------------------------------------------------------

/** The active mole standing at x 400 on ground whose top there is y 600, facing right, the roller chosen. */
function rollerMatch(rules = {}, land = flatLand(600)) {
  const state = createSim(21, { ...TEST_RULES, retreatSeconds: 10, ...rules }, land)
  const mole = state.critters[state.activeCritter]
  // Nobody else near: the test reads the blast by itself.
  for (const other of state.critters) if (other !== mole) other.x = other.x < 800 ? 120 : 1480
  mole.x = 400
  mole.y = 590
  mole.grounded = true
  mole.facing = 1
  step(state, forActive(state, press({ weapon: WEAPON_ROLLER })))
  return { state, mole }
}

const roller = (state) => state.projectiles.find((p) => p.kind === PROJ_ROLLER)

test('the roller rolls along the ground at its speed', () => {
  const { state, mole } = rollerMatch({ rollerSpeed: 60 })
  const team = state.activeTeam
  step(state, forActive(state, press({ fire: true })))
  assert.equal(state.phase, PHASE_RETREAT, 'setting it rolling uses the shot')
  assert.equal(state.ammo[team][WEAPON_ROLLER], 1)
  run(state, 10)
  const r = roller(state)
  assert.ok(r, 'no roller')
  const x = r.x
  const y = r.y
  run(state, 60)
  assert.equal(r.x - x, 60, 'sixty pixels in a second')
  assert.equal(r.y, y, 'it stays on the flat')
  assert.ok(r.x > mole.x)
})

test('pressing fire again sets the roller off where it is, and fires nothing else', () => {
  const { state } = rollerMatch()
  const team = state.activeTeam
  step(state, forActive(state, press({ fire: true })))
  run(state, 40)
  const r = roller(state)
  const at = r.x
  const events = run(state, 2, (i) => forActive(state, i === 0 ? press({ fire: true }) : 0))
  assert.equal(roller(state), undefined, 'it is still rolling')
  const blast = events.find((e) => e.type === 'explosion')
  assert.ok(blast && Math.abs(blast.x - at) <= 2, 'it went off somewhere else')
  assert.equal(state.ammo[team][WEAPON_ROLLER], 1, 'the press fired another')
  assert.equal(state.charge[team], 0)
})

test('the press still works after the retreat, while the world waits for it', () => {
  const { state } = rollerMatch({ retreatSeconds: 1, rollerFuse: 600 })
  step(state, forActive(state, press({ fire: true })))
  run(state, 120)
  assert.equal(state.phase, PHASE_SETTLE)
  assert.ok(roller(state), 'gone before the press')
  const turn = state.turnNumber
  run(state, 2, (i) => forActive(state, i === 0 ? press({ fire: true }) : 0))
  assert.equal(roller(state), undefined)
  run(state, 200)
  assert.ok(state.turnNumber > turn, 'the next turn never came')
})

test('left alone, the roller goes off when its fuse runs out', () => {
  const { state } = rollerMatch({ rollerFuse: 120 })
  step(state, forActive(state, press({ fire: true })))
  let gone = -1
  const events = run(state, 200, (i) => {
    if (gone < 0 && !roller(state)) gone = i
    return [0, 0]
  })
  assert.ok(gone >= 115 && gone <= 122, `went off after ${gone} ticks`)
  assert.equal(events.filter((e) => e.type === 'explosion').length, 1)
})

test('the roller turns round at a wall, and climbs small steps', () => {
  const land = flatLand(600)
  // A step 3 px high at x 470, then a wall at x 520.
  for (let y = 597; y < 600; y += 1) land.fill(1, y * WORLD_W + 470, y * WORLD_W + 1600)
  for (let y = 400; y < 597; y += 1) land.fill(1, y * WORLD_W + 520, y * WORLD_W + 560)
  const { state } = rollerMatch({ rollerSpeed: 120, rollerFuse: 1800 }, land)
  step(state, forActive(state, press({ fire: true })))
  let furthest = 0
  let climbed = false
  run(state, 120, () => {
    const r = roller(state)
    if (r) {
      furthest = Math.max(furthest, r.x)
      climbed ||= r.x > 480 && r.y < 596
    }
    return [0, 0]
  })
  const r = roller(state)
  assert.ok(climbed, 'it did not go up the step')
  assert.ok(furthest < 520 && furthest > 505, `furthest ${furthest}`)
  assert.equal(r.dx, -1, 'it did not turn round')
  assert.ok(r.x < 500)
})

test('the roller falls off an edge and rolls on where it lands', () => {
  const land = flatLand(700)
  for (let y = 600; y < 700; y += 1) land.fill(1, y * WORLD_W, y * WORLD_W + 480)
  const { state } = rollerMatch({ rollerSpeed: 90, rollerFuse: 1800 }, land)
  step(state, forActive(state, press({ fire: true })))
  let fell = false
  run(state, 150, () => {
    const r = roller(state)
    fell ||= r !== undefined && r.dug === 0 && r.x > 480
    return [0, 0]
  })
  const r = roller(state)
  assert.ok(fell, 'it never fell')
  assert.equal(r.dug, 1, 'it is not rolling again')
  assert.ok(r.y > 690 && r.y < 700, `rolling at y ${r.y}`)
  assert.ok(r.x > 520)
})

test('the water puts a roller out', () => {
  const land = flatLand(WORLD_H)
  for (let y = 600; y < WORLD_H; y += 1) land.fill(1, y * WORLD_W, y * WORLD_W + 480)
  const { state } = rollerMatch({ rollerSpeed: 120, rollerFuse: 1800 }, land)
  step(state, forActive(state, press({ fire: true })))
  const events = run(state, 300)
  assert.equal(roller(state), undefined)
  assert.ok(events.some((e) => e.type === 'splash' && e.y === WATER_Y))
  assert.ok(!events.some((e) => e.type === 'explosion'))
})

test('free-for-all: fire sets off your roller instead of throwing', () => {
  const state = createSim(21, { ...FREE_RULES, freeReload: 0 }, flatLand(600))
  assert.equal(state.rules.mode, MODE_FREE)
  const mole = state.critters[state.selected[0]]
  mole.facing = 1
  step(state, [press({ weapon: WEAPON_ROLLER }), 0])
  step(state, [press({ fire: true }), 0])
  run(state, 30)
  assert.ok(roller(state))
  step(state, [press({ weapon: WEAPON_ROCKET }), 0])
  run(state, 3, (i) => [i === 0 ? press({ fire: true }) : 0, 0])
  assert.equal(roller(state), undefined)
  assert.equal(state.charge[0], 0, 'the press also began a throw')
})

test('a rewind in the middle of a roll is invisible', () => {
  const { state } = rollerMatch({ rollerFuse: 300 })
  step(state, forActive(state, press({ fire: true })))
  run(state, 20)
  const snap = snapshot(state)
  const set = (i) => forActive(state, i === 50 ? press({ fire: true }) : 0)
  run(state, 120, set)
  const want = fingerprint(state)
  restore(state, snap)
  run(state, 120, set)
  assert.equal(fingerprint(state), want)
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
  const ammo = [-1, 0, 3, -1, 2, 1, 2, 2, 2, 1]
  const state = createSim(21, { ...TEST_RULES, ammo })
  const team = state.activeTeam
  assert.deepEqual(state.ammo[team], ammo)
  step(state, forActive(state, press({ weapon: WEAPON_GRENADE })))
  assert.equal(state.weapon[team], WEAPON_ROCKET)
})

test('the match starts on a weapon that has rounds', () => {
  const state = createSim(21, { ...TEST_RULES, ammo: [0, 4, 0, 0, 0, 1, 0, 0, 0, 0] })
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
  const doubled = blast({ damage: [200, 100, 100, 100, 100, 100, 100], blast: [50, 100, 100, 100, 100, 100, 100] })
  assert.ok(doubled.hurt > normal.hurt * 1.6, `${doubled.hurt} vs ${normal.hurt}`)
  assert.equal(doubled.radius, Math.round(normal.radius / 2))
  const harmless = blast({ damage: [0, 100, 100, 100, 100, 100, 100], fallDamage: 0 })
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
