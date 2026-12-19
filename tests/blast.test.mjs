// Blasts: full damage to a mole the shot bursts against (and more, the Direct
// hit rule), and no mole thrown faster than THROW_SPEED_MAX however many
// blasts go off at once.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CRITTER_R,
  PROJ_CLUSTER,
  PROJ_GRENADE,
  PROJ_ROCKET,
  THROW_SPEED_MAX,
  WEAPONS,
  WEAPON_ROCKET,
  WORLD_H,
  WORLD_W,
  createSim,
  drainEvents,
  step,
} from '../dist/sim/index.js'

const FLOOR = 600
const STAND = FLOOR - CRITTER_R - 1

function flatLand() {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, FLOOR * WORLD_W)
  return land
}

/** Two moles far apart on flat land; mole 1 at x 900 is the target. */
function setup(rules = {}) {
  const state = createSim(3, { crittersPerTeam: 1, windMax: 0, turnSeconds: 60, hurtEndsTurn: 0, ...rules }, flatLand())
  const [a, b] = state.critters
  a.x = 200
  a.y = STAND
  b.x = 900
  b.y = STAND
  return state
}

function fire(state, kind, x, y, vx, vy, fuse = 999) {
  state.projectiles.push({ kind, x, y, vx, vy, fuse, age: 0, team: 0, dx: 0, dy: 0, dug: 0, budget: 0 })
}

/** Run `ticks`; the damage mole 1 took, and the fastest it moved. */
function watch(state, ticks) {
  const target = state.critters[1]
  let damage = 0
  let fastest = 0
  for (let t = 0; t < ticks; t += 1) {
    step(state, [0, 0])
    for (const e of drainEvents(state)) if (e.type === 'damage' && e.critter === 1) damage += e.amount
    if (!target.grounded) fastest = Math.max(fastest, Math.hypot(target.vx, target.vy))
  }
  return { damage, fastest }
}

const ROCKET = WEAPONS[WEAPON_ROCKET]

test('blast: a rocket straight into a mole does its full damage and the Direct hit share', () => {
  const side = setup()
  fire(side, PROJ_ROCKET, 860, STAND, 8, 0)
  assert.equal(watch(side, 60).damage, Math.round(ROCKET.damage * 1.25))
  const above = setup()
  fire(above, PROJ_ROCKET, 900, STAND - 60, 0, 8)
  assert.equal(watch(above, 60).damage, Math.round(ROCKET.damage * 1.25))
})

test('blast: with Direct hit at 100%, a direct hit is the weapon\'s own damage', () => {
  const state = setup({ directHit: 100 })
  fire(state, PROJ_ROCKET, 860, STAND, 8, 0)
  assert.equal(watch(state, 60).damage, ROCKET.damage)
})

test('blast: a burst touching a mole, not into it, is full damage without the bonus', () => {
  const state = setup()
  // A grenade going off right at its side, on the ground.
  fire(state, PROJ_GRENADE, 900 - CRITTER_R - 3, STAND, 0, 0, 1)
  assert.equal(watch(state, 60).damage, WEAPONS[1].damage)
})

test('blast: a near miss hurts less the further off it is', () => {
  const near = setup()
  fire(near, PROJ_ROCKET, 880, STAND - 60, 0, 8)
  const far = setup()
  fire(far, PROJ_ROCKET, 860, STAND - 60, 0, 8)
  const a = watch(near, 60).damage
  const b = watch(far, 60).damage
  assert.ok(a < ROCKET.damage && b < a && b > 0, `near ${a}, far ${b}`)
})

test('blast: a cluster bursting on a mole cannot fling it faster than one blast could', () => {
  for (const knockback of [100, 200]) {
    const state = setup({ knockback })
    fire(state, PROJ_CLUSTER, 900, STAND - 14, 0, 0, 1)
    const { fastest } = watch(state, 3)
    assert.ok(fastest > 1, 'it is thrown')
    assert.ok(fastest <= (THROW_SPEED_MAX * knockback) / 100 + 1e-9, `knockback ${knockback}: ${fastest}`)
  }
})
