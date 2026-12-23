// The zombie bomb: it turns the mole it hits, which walks to the nearest mole
// it can reach and goes off, or goes off where it stands once it is stuck.
//
// Every scene is on flat land (earth from y = 600 down), with the moles put
// where the test wants them and the bomb dropped straight onto its target.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CRITTER_R,
  MODE_FREE,
  PHASE_FREE,
  PHASE_TURN,
  PROJ_ZOMBIE,
  WEAPONS,
  WEAPON_ZOMBIE,
  WORLD_H,
  WORLD_W,
  ZOMBIE_LIFE,
  createSim,
  drainEvents,
  fingerprint,
  restore,
  snapshot,
  step,
} from '../dist/sim/index.js'
import { FLOOR } from './script.mjs'

const STAND = FLOOR - CRITTER_R - 1

function flatLand(walls = []) {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, FLOOR * WORLD_W)
  // A wall: solid from `top` down to the floor, `x0` to `x1`.
  for (const [x0, x1, top] of walls) for (let y = top; y < FLOOR; y += 1) land.fill(1, y * WORLD_W + x0, y * WORLD_W + x1)
  return land
}

/** A match on flat land with the moles stood at `xs`, in critter id order. */
function scene(xs, { walls = [], rules = {} } = {}) {
  const state = createSim(5, { crittersPerTeam: 2, windMax: 0, turnSeconds: 60, ...rules }, flatLand(walls))
  state.critters.forEach((c, i) => {
    c.x = xs[i]
    c.y = STAND
    c.vx = 0
    c.vy = 0
    c.grounded = true
  })
  return state
}

/** A zombie bomb falling straight onto (x, y). */
function dropBomb(state, x, team = 0) {
  state.projectiles.push({ kind: PROJ_ZOMBIE, x, y: STAND - 30, vx: 0, vy: 2, fuse: 0, age: 10, team, dx: 0, dy: 0, dug: 0, budget: 0 })
}

function run(state, ticks, until = () => false) {
  const events = []
  for (let i = 0; i < ticks; i += 1) {
    step(state, [0, 0])
    events.push(...drainEvents(state).map((e) => ({ ...e, tick: state.tick })))
    if (until(state)) break
  }
  return events
}

test('the zombie bomb is a thrown weapon in the bar', () => {
  const weapon = WEAPONS[WEAPON_ZOMBIE]
  assert.equal(weapon.name, 'Zombie Bomb')
  assert.equal(weapon.kind, 'launch')
})

test('a zombie walks to the nearest mole it can reach and goes off on it', () => {
  // Ids 0 and 1 are team 0, 2 and 3 team 1. Turn mole 2 at x = 600: mole 1
  // (x = 800) is nearer than mole 0 (x = 200), so it walks right.
  const state = scene([200, 800, 600, 1300])
  const victim = state.critters[2]
  const target = state.critters[1]
  dropBomb(state, 600)
  const events = run(state, ZOMBIE_LIFE + 200, () => !victim.alive)
  const turned = events.find((e) => e.type === 'zombie')
  assert.ok(turned, 'the bomb should turn a mole')
  assert.equal(turned.critter, 2)
  assert.ok(!victim.alive, 'the zombie should have gone off')
  assert.ok(victim.x > 600 + 100, `it should have walked right, towards the nearer mole (it is at ${victim.x})`)
  assert.ok(target.hp < 100, 'the mole it reached should be hurt by its blast')
  assert.equal(state.critters[0].hp, 100, 'the mole the other way is out of reach of the blast')
  assert.equal(state.critters[3].hp, 100)
  const death = events.find((e) => e.type === 'death' && e.critter === 2)
  assert.ok(death.tick - turned.tick < 6 * 60, 'about four seconds of walking, not the whole of its life')
})

test('a zombie walled in on both sides goes off after a second where it stands', () => {
  const state = scene([200, 1400, 600, 1300], { walls: [[560, 575, 450], [625, 640, 450]] })
  const victim = state.critters[2]
  dropBomb(state, 600)
  const events = run(state, 600, () => !victim.alive)
  const turned = events.find((e) => e.type === 'zombie')
  const death = events.find((e) => e.type === 'death' && e.critter === 2)
  assert.ok(turned && death, 'turned, then gone off')
  assert.ok(Math.abs(victim.x - 600) < 2, 'it could not go anywhere')
  const ticks = death.tick - turned.tick
  assert.ok(ticks >= 60 && ticks <= 90, `stuck for a second, then off (took ${ticks} ticks)`)
})

test('a zombie bomb with nobody near is a dud', () => {
  const state = scene([200, 800, 1000, 1300])
  dropBomb(state, 500)
  const events = run(state, 60)
  assert.ok(events.some((e) => e.type === 'dud'))
  assert.ok(!events.some((e) => e.type === 'zombie'))
  assert.ok(state.critters.every((c) => c.zombie === 0 && c.alive))
})

test('taking turns, the next turn waits for the zombie, and it never gets one', () => {
  const state = scene([200, 800, 600, 1300])
  const first = state.activeTeam
  dropBomb(state, 600)
  run(state, 30)
  assert.ok(state.critters[2].zombie > 0)
  // End the turn: the world must not settle while the zombie walks.
  state.turnTicks = 1
  let turnedOver = -1
  for (let i = 0; i < ZOMBIE_LIFE + 300; i += 1) {
    step(state, [0, 0])
    drainEvents(state)
    if (state.phase === PHASE_TURN && state.turnNumber > 0) {
      turnedOver = i
      break
    }
    if (state.critters[2].alive) assert.notEqual(state.phase, PHASE_TURN, 'no turn while a zombie walks')
  }
  assert.ok(turnedOver > 0, 'the next turn came')
  assert.ok(!state.critters[2].alive)
  assert.notEqual(state.activeCritter, 2)
  assert.notEqual(state.activeTeam, first)
})

test('a mole that turns its own self ends its turn', () => {
  const state = scene([200, 800, 1000, 1300])
  const shooter = state.critters[state.activeCritter]
  dropBomb(state, shooter.x, shooter.team)
  run(state, 30)
  assert.ok(shooter.zombie > 0)
  assert.notEqual(state.phase, PHASE_TURN, 'a zombie cannot carry on its turn')
})

test('free-for-all: a turned mole is taken out of its team’s hands', () => {
  const state = scene([200, 800, 600, 1300], { rules: { mode: MODE_FREE } })
  assert.equal(state.phase, PHASE_FREE)
  // Team 1 controls its first mole, id 2: turn it.
  assert.equal(state.selected[1], 2)
  dropBomb(state, 600)
  run(state, 30, () => state.critters[2].zombie > 0)
  run(state, 1)
  assert.ok(state.critters[2].zombie > 0)
  assert.equal(state.selected[1], 3, 'control passes to the team’s next mole')
})

test('a zombie walking is rewound exactly', () => {
  const state = scene([200, 800, 600, 1300])
  dropBomb(state, 600)
  run(state, 40)
  assert.ok(state.critters[2].zombie > 0)
  const snap = snapshot(state)
  run(state, 120)
  const ahead = fingerprint(state)
  const x = state.critters[2].x
  restore(state, snap)
  run(state, 120)
  assert.equal(fingerprint(state), ahead)
  assert.equal(state.critters[2].x, x)
})
