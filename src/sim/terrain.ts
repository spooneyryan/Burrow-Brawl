// THE GROUND: making it from a seed, asking what is solid, and digging holes.
//
// The landscape is a bitmap — one byte per pixel, 1 where there is earth —
// because that is the only shape that lets ANY explosion remove ANY part of
// it. A heightfield cannot have a tunnel, and polygons need clipping; a
// bitmap needs a loop.
//
// DETERMINISM. Both machines grow the same world from the same seed, so
// everything here is `+ - * /`, `Math.sqrt`, `Math.imul` and comparisons. The
// noise below is value noise over a hashed integer lattice: no `Math.sin`, no
// `Math.random`, nothing an engine is allowed to approximate.

import { mixInt, nextInt, nextRandom, seedRandom, type RandomState } from '@ccllc/coop/determinism'
import { WATER_Y, WORLD_H, WORLD_W } from './constants.js'
import type { State } from './types.js'

// -- queries -----------------------------------------------------------------

/** Is there earth at this pixel? Outside the world there is only air. */
export function solidAt(terrain: Uint8Array, x: number, y: number): boolean {
  if (x < 0 || x >= WORLD_W || y < 0 || y >= WORLD_H) return false
  return terrain[y * WORLD_W + x] === 1
}

/**
 * The outline of a circle as integer offsets, `[dx0, dy0, dx1, dy1, ...]`.
 *
 * Collision asks "does this circle touch earth", and it only needs the rim:
 * everything moves a pixel at a time and earth is only ever removed, so
 * nothing can get inside the circle without crossing its edge first. Built by
 * integer rasterization rather than from angles, so the list is the same on
 * every machine by construction.
 */
export function circleRing(radius: number): Int8Array {
  const out: number[] = [0, 0]
  const outer = radius * radius
  const inner = (radius - 1.5) * (radius - 1.5)
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const d = dx * dx + dy * dy
      if (d <= outer && d > inner) out.push(dx, dy)
    }
  }
  return Int8Array.from(out)
}

/** Does a circle (as its ring) centred on this pixel touch earth? */
export function ringHits(terrain: Uint8Array, x: number, y: number, ring: Int8Array): boolean {
  for (let i = 0; i < ring.length; i += 2) {
    const px = x + ring[i]!
    const py = y + ring[i + 1]!
    if (px < 0 || px >= WORLD_W || py < 0 || py >= WORLD_H) continue
    if (terrain[py * WORLD_W + px] === 1) return true
  }
  return false
}

/** Scratch for `surfaceNormal`. One step reads it at once, so one is enough. */
const normalOut = { x: 0, y: -1 }

/**
 * Which way is "out of the ground" near this pixel: a unit vector pointing
 * from the earth toward the air, for bouncing things off it.
 *
 * It is the mass of nearby earth, negated — every solid pixel in the
 * neighbourhood pushes the answer away from itself. Integer sums and one
 * square root, so both machines get the same vector. Returns a shared object;
 * read it before calling again.
 */
export function surfaceNormal(terrain: Uint8Array, x: number, y: number, reach: number): { x: number; y: number } {
  let sx = 0
  let sy = 0
  for (let dy = -reach; dy <= reach; dy += 1) {
    const py = y + dy
    if (py < 0 || py >= WORLD_H) continue
    const row = py * WORLD_W
    for (let dx = -reach; dx <= reach; dx += 1) {
      const px = x + dx
      if (px < 0 || px >= WORLD_W) continue
      if (terrain[row + px] === 1) {
        sx -= dx
        sy -= dy
      }
    }
  }
  const length = Math.sqrt(sx * sx + sy * sy)
  if (length < 0.5) {
    // Buried evenly, or touching nothing: "up" is the only honest guess.
    normalOut.x = 0
    normalOut.y = -1
  } else {
    normalOut.x = sx / length
    normalOut.y = sy / length
  }
  return normalOut
}

// -- digging -----------------------------------------------------------------

/**
 * Remove a disc of earth. The only place the terrain is ever written.
 *
 * COPY ON WRITE: a rollback snapshot holds a reference to the array rather
 * than a copy of it (1.4 MB a tick would be absurd), and marks it shared. The
 * first crater after a snapshot therefore digs in a fresh copy and leaves the
 * snapshot's world intact. A match with no session never snapshots, never
 * shares, and never copies.
 */
export function carve(state: State, cx: number, cy: number, radius: number): void {
  if (state.terrainShared) {
    state.terrain = state.terrain.slice()
    state.terrainShared = false
  }
  const terrain = state.terrain
  const x0 = Math.round(cx)
  const y0 = Math.round(cy)
  const r2 = radius * radius
  for (let dy = -radius; dy <= radius; dy += 1) {
    const y = y0 + dy
    if (y < 0 || y >= WORLD_H) continue
    const half = Math.floor(Math.sqrt(r2 - dy * dy))
    const from = Math.max(0, x0 - half)
    const to = Math.min(WORLD_W - 1, x0 + half)
    if (from <= to) terrain.fill(0, y * WORLD_W + from, y * WORLD_W + to + 1)
  }
  // The terrain's stand-in for the fingerprint: same craters, same hash.
  state.terrainHash = mixInt(mixInt(mixInt(state.terrainHash, x0), y0), radius)
}

// -- generation --------------------------------------------------------------

/** A lattice point's value in [0, 1). Integer mixing only. */
function lattice(seed: number, x: number, y: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ seed
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

const smooth = (t: number): number => t * t * (3 - 2 * t)

function noise1(seed: number, x: number): number {
  const i = Math.floor(x)
  const a = lattice(seed, i, 0)
  const b = lattice(seed, i + 1, 0)
  return a + (b - a) * smooth(x - i)
}

function noise2(seed: number, x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = smooth(x - ix)
  const fy = smooth(y - iy)
  const a = lattice(seed, ix, iy)
  const b = lattice(seed, ix + 1, iy)
  const c = lattice(seed, ix, iy + 1)
  const d = lattice(seed, ix + 1, iy + 1)
  const top = a + (b - a) * fx
  const bottom = c + (d - c) * fx
  return top + (bottom - top) * fy
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * Grow a landscape from the generator in `rng` (the match state itself).
 *
 * Three layers, each a threshold over smooth noise:
 *
 *   - a rolling SURFACE, three octaves of 1D noise, pulled under the water at
 *     both edges so the map is an island rather than a box;
 *   - CAVES hollowed out of the ground below it;
 *   - a few floating ISLANDS in the sky above it.
 *
 * Roughly a hundred milliseconds for 1.4 million pixels, once per match.
 * `mirrored`: the right half is the left half turned round (`mirrorTerrain`).
 */
export function generateTerrain(rng: RandomState, mirrored = false): Uint8Array {
  const terrain = new Uint8Array(WORLD_W * WORLD_H)
  const hillSeed = nextInt(rng, 0x7fffffff)
  const caveSeed = nextInt(rng, 0x7fffffff)
  const islandSeed = nextInt(rng, 0x7fffffff)
  // Each map gets its own character: how tall the hills run, how high the
  // land sits, how holed the ground is and how much floats.
  const base = 500 + nextRandom(rng) * 80
  const relief = 360 + nextRandom(rng) * 200
  const caveCut = 0.62 + nextRandom(rng) * 0.05
  const islandCut = 0.7 + nextRandom(rng) * 0.05

  const surface = new Float64Array(WORLD_W)
  const shore = new Float64Array(WORLD_W)
  for (let x = 0; x < WORLD_W; x += 1) {
    const n =
      noise1(hillSeed, x / 270) + noise1(hillSeed + 1, x / 115) * 0.45 + noise1(hillSeed + 2, x / 44) * 0.16
    const height = base + (n / 1.61 - 0.5) * relief
    const edge = Math.min(x, WORLD_W - 1 - x)
    const land = smooth(clamp01((edge - 50) / 210))
    shore[x] = land
    // At the edges the "surface" is below the waterline: open sea.
    surface[x] = WATER_Y + 40 + (Math.max(150, Math.min(790, height)) - (WATER_Y + 40)) * land
  }

  for (let y = 40; y < WORLD_H; y += 1) {
    const row = y * WORLD_W
    for (let x = 0; x < WORLD_W; x += 1) {
      const top = surface[x]!
      if (y >= top) {
        // Ground. Hollow it where the cave noise runs high, but keep a crust
        // under the surface so the map does not start out as a sieve.
        let solid = true
        if (y > top + 30) {
          const c = noise2(caveSeed, x / 125, y / 88) * 0.7 + noise2(caveSeed + 7, x / 48, y / 40) * 0.3
          if (c > caveCut) solid = false
        }
        if (solid) terrain[row + x] = 1
      } else if (y > 110 && y < top - 70 && shore[x]! > 0.3) {
        const f = noise2(islandSeed, x / 150, y / 56) * 0.75 + noise2(islandSeed + 3, x / 52, y / 31) * 0.25
        // Harder to float the nearer the sea, so islands thin out toward the
        // edges of the map instead of being sliced off at a line.
        if (f - (1 - shore[x]!) * 0.5 > islandCut) terrain[row + x] = 1
      }
    }
  }
  if (mirrored) mirrorTerrain(terrain)
  return terrain
}

// -- forts --------------------------------------------------------------------

/** Which tower, left to right, a team's is: partners (first and second, third and fourth) on towers that mirror each other. */
export function towerOf(team: number, towers: number): number {
  return team % 2 === 0 ? team / 2 : towers - 1 - (team - 1) / 2
}

/** The stretch of the world a tower stands in: its middle, and how far either side of it is its own. */
export function towerSpan(tower: number, towers: number): { middle: number; half: number } {
  const span = WORLD_W / towers
  return { middle: span * (tower + 0.5), half: span / 2 }
}

/**
 * Forts (`Rules.forts`): a tower for each team, standing out of the sea with
 * open water between them, so nobody can walk to anybody. Each flares out
 * at its foot, has a parapet at both edges of its roof to duck behind, and a
 * room inside with a window toward the middle of the world. All the towers
 * are about one height; their walls are rough, each its own way.
 */
export function generateForts(rng: RandomState, towers: number, mirrored = false): Uint8Array {
  const terrain = new Uint8Array(WORLD_W * WORLD_H)
  const seed = nextInt(rng, 0x7fffffff)
  const height = 380 + nextRandom(rng) * 70
  const bottom = WATER_Y + 40
  const span = WORLD_W / towers
  const baseHalf = Math.min(165, span * 0.34)
  const topHalf = baseHalf * 0.7
  const wobble = (s: number, v: number): number => (noise1(s, v) - 0.5) * 2
  for (let tower = 0; tower < towers; tower += 1) {
    const s = seed + tower * 97
    const { middle } = towerSpan(tower, towers)
    const roof = height + (nextRandom(rng) - 0.5) * 16
    const roomTop = roof + 62 + nextRandom(rng) * 26
    const roomBottom = roomTop + 48 + nextRandom(rng) * 12
    const roomHalf = topHalf - 32
    // The window looks toward the middle; a tower in the middle looks both ways.
    const toward = Math.abs(middle - WORLD_W / 2) < 1 ? 0 : middle < WORLD_W / 2 ? 1 : -1
    const x0 = Math.max(0, Math.floor(middle - baseHalf - 14))
    const x1 = Math.min(WORLD_W - 1, Math.ceil(middle + baseHalf + 14))
    for (let y = Math.floor(roof - 24); y < WORLD_H; y += 1) {
      const f = clamp01((y - roof) / (bottom - roof))
      // Straight most of the way down, flaring out at the foot.
      const half = topHalf + (baseHalf - topHalf) * f * f * f
      const left = middle - half + wobble(s, y / 38) * 5
      const right = middle + half + wobble(s + 1, y / 38) * 5
      const row = y * WORLD_W
      for (let x = x0; x <= x1; x += 1) {
        if (x < left || x > right) continue
        const top = roof + wobble(s + 2, x / 45) * 2.5
        const dx = x - middle
        let solid = y >= top
        // The parapets: a low wall at each edge of the roof.
        if (!solid && y >= top - 18 && (x < left + 11 || x > right - 11)) solid = true
        // The room, and its window out.
        if (solid && y >= roomTop && y < roomBottom) {
          if (Math.abs(dx) < roomHalf) solid = false
          else if (y >= roomTop + 10 && (toward === 0 || dx * toward > 0)) solid = false
        }
        if (solid) terrain[row + x] = 1
      }
    }
  }
  if (mirrored) mirrorTerrain(terrain)
  return terrain
}

/**
 * Make the right half the left half turned round, in place: pixel x and
 * pixel `WORLD_W - 1 - x` agree on every row. The world is an even number of
 * pixels wide, so the halves meet between two columns and neither side has
 * a column the other lacks.
 */
function mirrorTerrain(terrain: Uint8Array): void {
  for (let y = 0; y < WORLD_H; y += 1) {
    const row = y * WORLD_W
    for (let x = 0; x < WORLD_W / 2; x += 1) terrain[row + WORLD_W - 1 - x] = terrain[row + x]!
  }
}

/** Is the land its own mirror (`mirrorTerrain` would change nothing)? */
export function isMirrored(terrain: Uint8Array): boolean {
  for (let y = 0; y < WORLD_H; y += 1) {
    const row = y * WORLD_W
    for (let x = 0; x < WORLD_W / 2; x += 1) if (terrain[row + x] !== terrain[row + WORLD_W - 1 - x]) return false
  }
  return true
}

/** A generated landscape on its own, for the land painter to start from. */
export function generateLand(seed: number, mirrored = false): Uint8Array {
  return growLand(seed, 0, false, mirrored)
}

/**
 * Grown land from a land seed of its own: hills and caves, or a fort for each
 * of `teams`, mirrored or not. What a match given that land seed plays on
 * (`createSim`), and what the menu's preview shows.
 */
export function growLand(seed: number, teams: number, forts: boolean, mirrored: boolean): Uint8Array {
  return growFrom(seedRandom(seed), teams, forts, mirrored)
}

/** Grown land, drawing on `rng`: a match's own generator, or a land seed's. */
export function growFrom(rng: RandomState, teams: number, forts: boolean, mirrored: boolean): Uint8Array {
  return forts ? generateForts(rng, teams, mirrored) : generateTerrain(rng, mirrored)
}

// -- painted land --------------------------------------------------------------
//
// A painted map travels in the session payload, which is JSON, so it goes as
// text: the bitmap as runs (air first, then earth, then air...), each run
// length as a base-128 varint, the bytes as base64, behind a version tag. A
// hand-painted hill is mostly long runs, so this is tens of kilobytes where
// the raw bitmap would be 1.4 MB.

const LAND_TAG = 'L1:'
/** The most text `decodeLand` will read. The relay refuses messages over 1 MB. */
export const MAX_LAND_TEXT = 600_000

export function encodeLand(terrain: Uint8Array): string {
  const bytes: number[] = []
  const put = (run: number): void => {
    while (run >= 0x80) {
      bytes.push((run & 0x7f) | 0x80)
      run >>>= 7
    }
    bytes.push(run)
  }
  let last = 0
  let run = 0
  for (let i = 0; i < terrain.length; i += 1) {
    const v = terrain[i] === 1 ? 1 : 0
    if (v === last) {
      run += 1
    } else {
      put(run)
      run = 1
      last = v
    }
  }
  put(run)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.slice(i, i + 0x8000))
  return LAND_TAG + btoa(binary)
}

/**
 * A painted map back into a bitmap, or null when the text is not one: wrong
 * tag, broken base64, or runs that do not add up to exactly one world. Both
 * machines decode the same text the same way.
 */
export function decodeLand(text: unknown): Uint8Array | null {
  if (typeof text !== 'string' || !text.startsWith(LAND_TAG) || text.length > MAX_LAND_TEXT) return null
  let binary: string
  try {
    binary = atob(text.slice(LAND_TAG.length))
  } catch {
    return null
  }
  const size = WORLD_W * WORLD_H
  const terrain = new Uint8Array(size)
  let at = 0
  let value = 0
  let i = 0
  while (i < binary.length) {
    let run = 0
    let shift = 0
    let byte: number
    do {
      if (i >= binary.length || shift > 28) return null
      byte = binary.charCodeAt(i)
      i += 1
      run += (byte & 0x7f) * 2 ** shift
      shift += 7
    } while (byte & 0x80)
    if (at + run > size) return null
    if (value === 1) terrain.fill(1, at, at + run)
    at += run
    value ^= 1
  }
  return at === size ? terrain : null
}

/** A checksum of a whole terrain, to seed `terrainHash` from what was grown. */
export function terrainChecksum(terrain: Uint8Array, seed: number): number {
  let h = seed >>> 0
  // Runs, not pixels: the hash only needs to change when the picture does,
  // and a row of earth is mostly long runs.
  let run = 0
  let last = 0
  for (let i = 0; i < terrain.length; i += 1) {
    const v = terrain[i]!
    if (v === last) {
      run += 1
    } else {
      h = mixInt(h, run)
      run = 1
      last = v
    }
  }
  return mixInt(h, run)
}
