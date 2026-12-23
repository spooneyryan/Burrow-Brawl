// THE GROUND, PAINTED. The simulation's terrain is one byte per pixel; this
// turns it into a picture of turf, soil and rim.
//
// Always from scratch. The terrain is copy-on-write and a network rollback
// can put a crater BACK, so a painter that patched craters in from events
// would show holes the world no longer has. Instead the whole image is
// rebuilt whenever the array or its hash differs from the last paint, which
// is cheap because every colour decision is made before the loop runs:
//
//   tone   per pixel and fixed for the renderer's life: which stratum band and
//          which speckle the pixel sits in. It depends only on position, so it
//          is computed once and a crater simply reveals more of it.
//   shade  per pixel and per paint: turf, roots or topsoil when the pixel is
//          within a few pixels under air (the run of earth above it in its
//          column), rim when it touches air at the side or underneath, and
//          otherwise soil darkened by how far down the world it is. Depth is
//          taken from y rather than from the run: the run restarts under
//          every cave, which striped the ground with light and dark columns.
//   lut    shade x tone -> one packed RGBA word.
//
// The ground may be any shape at all: players paint their own. Past every
// edge of the world counts as earth, so earth touching the top row reads as
// soil running on up out of view rather than as a strip of turf along the
// ceiling, and earth at the sides and bottom gets no rim against the edge.
//
// So the inner loop is a byte compare, a counter, at most six neighbour reads
// and one table lookup: no canvas call per pixel and no allocation per paint.
// The pixel half below takes typed arrays only, so it runs (and is timed) in
// Node; `createTerrainLayer` is the browser half that owns the canvas.

import { WORLD_H, WORLD_W } from '../sim/index.js'

// -- packing -----------------------------------------------------------------

/** ImageData is RGBA in memory; a Uint32 view reads it in the machine's byte order. */
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1

function pack(r: number, g: number, b: number): number {
  const R = clampByte(r)
  const G = clampByte(g)
  const B = clampByte(b)
  return LITTLE_ENDIAN ? ((255 << 24) | (B << 16) | (G << 8) | R) >>> 0 : ((R << 24) | (G << 16) | (B << 8) | 255) >>> 0
}

const clampByte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v))

export type Rgb = readonly [number, number, number]

const scale = (c: Rgb, f: number): Rgb => [c[0] * f, c[1] * f, c[2] * f]
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

// -- the palette -------------------------------------------------------------

/** Four soil strata. Close in value on purpose: banding should be felt, not seen as stripes. */
export const SOIL: readonly Rgb[] = [
  [150, 104, 62],
  [139, 94, 56],
  [160, 114, 70],
  [129, 88, 53],
]
/** A pebble: grey-tan, so it reads as stone rather than as lighter dirt. */
export const PEBBLE: Rgb = [170, 150, 122]

/** Turf from the air down: a dark edge against the sky, a bright crown, then the roots. */
export const TURF: readonly Rgb[] = [
  [44, 88, 30],
  [128, 194, 70],
  [108, 174, 58],
  [93, 156, 49],
  [74, 128, 41],
]
export const ROOTS: Rgb = [92, 84, 44]

/** Speckle multipliers by speckle index: plain, lighter, darker (3 is a pebble). */
export const SPECKLE = [1, 1.1, 0.87, 1]

// Rows of the lookup table. A pixel's row says how it relates to the air.
const TURF_ROWS = TURF.length // runs 1..5 are turf
const ROOT_ROW = TURF_ROWS // run 6
const TOPSOIL_ROW = TURF_ROWS + 1 // runs 7..9: a shadow under the turf
const TOPSOIL_RUN = TURF_ROWS + 4
const SOIL_ROW = TURF_ROWS + 2 // soil, shaded by depth, from here
const SOIL_ROWS = 24
const RIM_ROW = SOIL_ROW + SOIL_ROWS // touching air at the side or below
const RIM2_ROW = RIM_ROW + 1 // two pixels from it
const ROWS = RIM2_ROW + 1
/** Soil is full colour above this line and darkens steadily below it. */
const SHADE_FROM_Y = 330

const TONES = 16
/** The run a column starts with: deep enough to be soil, so the top edge is not turf. */
const ABOVE_RUN = TOPSOIL_RUN + 1

export interface TerrainTexture {
  /** Per pixel: stratum band * 4 + speckle. Fixed for the life of the renderer. */
  readonly tone: Uint8Array
  /** ROWS * TONES packed colours. */
  readonly lut: Uint32Array
  /** Per row of the world: the index of its soil row's first entry in `lut`. */
  readonly soilBase: Uint16Array
  /** Per column: earth pixels since the last air, while a paint walks down. */
  readonly run: Uint16Array
}

/** A position hash in [0, 1). Presentation only, but stable, so the ground does not shimmer between paints. */
function hash2(x: number, y: number, salt: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(salt, 0x5bd1e995)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Build the fixed half: the tone of every pixel and the colour table. About 30 ms, once. */
export function createTerrainTexture(): TerrainTexture {
  const tone = new Uint8Array(WORLD_W * WORLD_H)

  // Strata lean and wander rather than running ruler-straight: each column
  // shifts the bands by a couple of slow waves.
  const wobble = new Float32Array(WORLD_W)
  for (let x = 0; x < WORLD_W; x += 1) {
    wobble[x] = Math.sin(x / 61) * 7 + Math.sin(x / 23 + 1.3) * 3 + x * 0.018
  }
  // Which of the four colours each band wears: hashed, so neighbours rarely match.
  const bandColour = new Uint8Array(128)
  for (let b = 0; b < bandColour.length; b += 1) bandColour[b] = Math.floor(hash2(b, 7, 3) * 4)

  let i = 0
  for (let y = 0; y < WORLD_H; y += 1) {
    for (let x = 0; x < WORLD_W; x += 1, i += 1) {
      const band = Math.floor((y + wobble[x]!) / 19) & 127
      // Speckle in 2x2 blocks: single pixels vanish once the canvas is scaled.
      const roll = hash2(x >> 1, y >> 1, 11)
      let speckle = 0
      if (roll < 0.16) speckle = 1
      else if (roll < 0.3) speckle = 2
      // Pebbles in 3x3 blocks, sparse.
      if (hash2((x / 3) | 0, (y / 3) | 0, 29) < 0.018) speckle = 3
      tone[i] = (bandColour[band]! << 2) | speckle
    }
  }

  const lut = new Uint32Array(ROWS * TONES)
  for (let t = 0; t < TONES; t += 1) {
    const stratum = SOIL[t >> 2]!
    const speckle = t & 3
    const soil = speckle === 3 ? PEBBLE : scale(stratum, SPECKLE[speckle]!)
    const grassSpeckle = speckle === 3 ? 1 : SPECKLE[speckle]!
    for (let row = 0; row < TURF_ROWS; row += 1) {
      // The edge row stays flat so the silhouette against the sky is clean.
      lut[row * TONES + t] = pack(...scale(TURF[row]!, row === 0 ? 1 : grassSpeckle))
    }
    lut[ROOT_ROW * TONES + t] = pack(...mix(ROOTS, soil, 0.35))
    lut[TOPSOIL_ROW * TONES + t] = pack(...scale(soil, 0.84))
    for (let k = 0; k < SOIL_ROWS; k += 1) {
      // Full colour at the top, a slow darkening with depth so deep ground
      // reads as deep without ever going muddy.
      lut[(SOIL_ROW + k) * TONES + t] = pack(...scale(soil, 1 - 0.34 * (k / (SOIL_ROWS - 1))))
    }
    // The rim: what makes a crater read as a crater.
    lut[RIM_ROW * TONES + t] = pack(...mix(scale(stratum, 0.42), [40, 24, 14], 0.35))
    lut[RIM2_ROW * TONES + t] = pack(...scale(soil, 0.66))
  }

  const soilBase = new Uint16Array(WORLD_H)
  for (let y = 0; y < WORLD_H; y += 1) {
    const depth = Math.max(0, Math.min(1, (y - SHADE_FROM_Y) / (WORLD_H - SHADE_FROM_Y)))
    soilBase[y] = (SOIL_ROW + Math.round(depth * (SOIL_ROWS - 1))) * TONES
  }

  return { tone, lut, soilBase, run: new Uint16Array(WORLD_W) }
}

/**
 * Paint `terrain` (WORLD_W x WORLD_H bytes, 1 = earth) into `out`, one packed
 * RGBA word per pixel; air is left fully transparent so the sky shows through
 * craters and caves.
 */
function paintTerrainPixels(terrain: Uint8Array, out: Uint32Array, texture: TerrainTexture): void {
  const { tone, lut, soilBase, run } = texture
  const W = WORLD_W
  const H = WORLD_H
  // Above the world counts as earth: a column that starts in earth starts deep.
  run.fill(ABOVE_RUN)
  let i = 0
  for (let y = 0; y < H; y += 1) {
    // Offsets to the rows below. Off the bottom of the world counts as earth,
    // which is what the pixel itself is, so pointing at it is the cheap way.
    const below = y < H - 1 ? W : 0
    const below2 = y < H - 2 ? 2 * W : below
    const soil = soilBase[y]!
    for (let x = 0; x < W; x += 1, i += 1) {
      if (terrain[i] === 0) {
        run[x] = 0
        out[i] = 0
        continue
      }
      const r = run[x]! + 1
      run[x] = r
      let base: number
      if (r <= TURF_ROWS) {
        base = (r - 1) * TONES
      } else if (
        (x > 0 && terrain[i - 1] === 0) ||
        (x < W - 1 && terrain[i + 1] === 0) ||
        terrain[i + below] === 0
      ) {
        base = RIM_ROW * TONES
      } else if (
        (x > 1 && terrain[i - 2] === 0) ||
        (x < W - 2 && terrain[i + 2] === 0) ||
        terrain[i + below2] === 0
      ) {
        base = RIM2_ROW * TONES
      } else if (r === TURF_ROWS + 1) {
        base = ROOT_ROW * TONES
      } else if (r <= TOPSOIL_RUN) {
        base = TOPSOIL_ROW * TONES
      } else {
        base = soil
      }
      out[i] = lut[base + tone[i]!]!
    }
  }
}

// -- the browser half --------------------------------------------------------

export interface TerrainLayer {
  /** The painted ground, WORLD_W x WORLD_H, transparent where there is air. */
  readonly canvas: HTMLCanvasElement
  /** Repaint if the ground differs from the last paint. True when it repainted. */
  sync(terrain: Uint8Array, hash: number): boolean
  /** Forget the last paint, so the next sync repaints whatever it is given. */
  invalidate(): void
}

export function createTerrainLayer(): TerrainLayer {
  const canvas = document.createElement('canvas')
  canvas.width = WORLD_W
  canvas.height = WORLD_H
  const context = canvas.getContext('2d')
  // Allocated once: a repaint writes into the same image every time.
  const image = context ? context.createImageData(WORLD_W, WORLD_H) : null
  const pixels = image ? new Uint32Array(image.data.buffer) : null
  let texture: TerrainTexture | null = null
  let lastArray: Uint8Array | null = null
  let lastHash = 0

  return {
    canvas,
    sync(terrain, hash) {
      if (terrain === lastArray && hash === lastHash) return false
      lastArray = terrain
      lastHash = hash
      if (!context || !image || !pixels) return false
      if (terrain.length !== WORLD_W * WORLD_H) {
        context.clearRect(0, 0, WORLD_W, WORLD_H)
        return true
      }
      // Built on first use rather than at construction, so creating a
      // renderer behind a menu costs nothing until there is ground to show.
      texture ??= createTerrainTexture()
      paintTerrainPixels(terrain, pixels, texture)
      context.putImageData(image, 0, 0)
      return true
    },
    invalidate() {
      lastArray = null
    },
  }
}
