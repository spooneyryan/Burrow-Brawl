// WHERE THE CPU PLACES A MOLE, when the teams take turns placing them
// (`Rules.placing`). Not a search: a quick look along the land for every
// place a mole could stand, scored, and the best taken. It likes to be far
// from the enemy, a little apart from its own (one shot should not catch
// two), under earth that shelters it, and clear of the water's edge.

import { CRITTER_R, PLACE_GRID, WATER_Y, WORLD_W, placeSpot, solidAt, type State } from '../sim/index.js'

/** Columns looked at, this many pixels apart: two cells of the grid a place travels on. */
const STEP = PLACE_GRID * 2
/** How far up a column of earth counts as shelter. */
const SHELTER = 150

/**
 * The best place, as the point to send: the middle of a grid cell (the
 * input carries places on PLACE_GRID), checked as it will arrive.
 */
export function choosePlace(state: State, team: number, random: () => number): { x: number; y: number } | null {
  const terrain = state.terrain
  let best: { x: number; y: number } | null = null
  let bestScore = -Infinity
  const half = PLACE_GRID / 2
  for (let x = 2 * PLACE_GRID + half; x <= WORLD_W - 2 * PLACE_GRID; x += STEP) {
    // Every place in the column where open air sits on earth: a floor.
    for (let y = CRITTER_R; y < WATER_Y - CRITTER_R; y += 1) {
      if (solidAt(terrain, x, y + CRITTER_R) || !solidAt(terrain, x, y + CRITTER_R + 1)) continue
      const sent = Math.floor(y / PLACE_GRID) * PLACE_GRID + half
      const spot = placeSpot(state, x, sent)
      if (!spot) continue
      const score = worth(state, team, spot.x, spot.y) + random() * 40
      if (score > bestScore) {
        bestScore = score
        best = { x, y: sent }
      }
    }
  }
  return best
}

function worth(state: State, team: number, x: number, y: number): number {
  let enemy = Infinity
  let own = Infinity
  for (const c of state.critters) {
    if (!c.alive) continue
    const d = Math.hypot(c.x - x, c.y - y)
    if (c.team === team) own = Math.min(own, d)
    else enemy = Math.min(enemy, d)
  }
  let shelter = 0
  for (let up = y - CRITTER_R - 1; up >= Math.max(0, y - CRITTER_R - SHELTER); up -= 2) if (solidAt(state.terrain, x, up)) shelter += 2
  // Not right at the edge of the world either, where one knock is a fall into the sea.
  const edge = Math.max(0, 80 - Math.min(x, WORLD_W - x)) * 3
  return Math.min(enemy, 700) + 0.35 * Math.min(own, 250) + 0.4 * shelter - (y > WATER_Y - 80 ? 200 : 0) - edge
}
