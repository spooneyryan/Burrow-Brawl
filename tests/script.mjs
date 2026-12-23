// A scripted player, shared by the simulation and match tests.
//
// Deterministic — a pure function of seat and tick — and deliberately NOT
// constant: it walks, aims, jumps, changes weapon and fires, so a test run
// digs craters, throws critters about and hands turns over. A script that
// only ever held one key would prove the simulation agrees with itself about
// standing still, which is not the claim.

import { BIT_SWITCH, WORLD_H, WORLD_W, packInput } from '../dist/sim/index.js'

/** The ground's top in the tests' flat land. */
export const FLOOR = 600

/** Flat land: earth from `top` down, sky above. */
export function flatLand(top = FLOOR) {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, top * WORLD_W)
  return land
}

const CYCLE = 420

/** What `seat` does on `tick`. Only the active team's input is obeyed. */
export function scriptedInput(seat, tick) {
  const round = Math.floor(tick / CYCLE) + seat * 3
  const t = tick % CYCLE
  const walkRight = round % 2 === 0
  const charge = 20 + ((round * 17) % 55)
  return packInput({
    left: t < 50 && !walkRight,
    right: t < 50 && walkRight,
    up: t >= 60 && t < 60 + (round % 3) * 12,
    down: t >= 60 && round % 3 === 0 && t < 72,
    jump: t === 30 && round % 4 === 1,
    flip: t === 35 && round % 5 === 2,
    fire: t >= 100 && t < 100 + charge,
    // All nine, the digger, the shield, fire and poison included, so rewinds meet them too.
    weapon: t === 90 ? round % 9 : -1,
  })
}

/** Rules that make a short test eventful: few moles, short turns. */
// A roller left alone holds the turn up for its whole fuse, and the turn
// waits for a digger's stretch: a three-second fuse and a quick digger keep a
// test match moving.
export const TEST_RULES = { crittersPerTeam: 3, health: 60, turnSeconds: 8, rollerFuse: 180, diggerSpeed: 30 }

/**
 * What `seat` does on `tick` in free-for-all, where both seats are obeyed at
 * once. The seats are out of step with each other, so they fire, walk and
 * press Tab (`switchMole`) at different moments.
 */
export function freeInput(seat, tick) {
  const shifted = tick + seat * 137
  const switching = shifted % CYCLE === 200 && Math.floor(shifted / CYCLE) % 2 === 0
  return scriptedInput(seat, shifted) | (switching ? 1 << BIT_SWITCH : 0)
}


/** TEST_RULES, in free-for-all. */
export const FREE_RULES = { ...TEST_RULES, mode: 1 }
