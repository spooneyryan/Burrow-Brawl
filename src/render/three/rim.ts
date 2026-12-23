// THE LAND'S RIM, FOR THE 3D VIEW. The simulation's terrain is a flat mask,
// one byte a pixel. In 3D the land is a slab of that shape: its two faces are
// the painted picture (src/render/terrain-painter.ts), and this builds what
// joins them — every edge between earth and air, pulled through the slab's
// depth, so there is turf to stand on and walls to see inside a crater.
//
// No three.js here: typed arrays in, typed arrays out, so it runs (and is
// tested) in Node. Positions are in the 3D view's space: x as the world's, y
// UP (the world's y negated), z through the slab.
//
// The mask is read in cells of CELL pixels. Each earth cell with air beside
// it gives one flat quad for that side. The quads are axis-aligned, a stair
// on a slope; what makes a slope read as a slope is the normal, taken from
// the earth around the cell rather than from the quad, so the light falls on
// it as on a smooth hill. The colour follows the normal too: turf where it
// faces up, soil at the sides, a dark rim underneath.
//
// Always from scratch, like the painter: the terrain is copy-on-write and a
// rollback can put a crater back.

import { TURF as PAINTER_TURF } from '../terrain-painter.js'

/** Pixels to a cell. 2: fine enough to stand a 9 px mole on, coarse enough to rebuild every tick a digger digs. */
export const RIM_CELL = 2
/** Cells either way that a normal looks at. */
const REACH = 3
/** World pixels to one repeat of the speckle texture. */
const TILE = 40

export interface RimMesh {
  /** Six vertices a quad, three numbers each. */
  readonly positions: Float32Array
  readonly normals: Float32Array
  /** Linear RGB. */
  readonly colors: Float32Array
  /** Two numbers a vertex: across the slab, and along the ground. For a speckle texture. */
  readonly uvs: Float32Array
  /** Vertices in use (the arrays may be longer). */
  readonly vertices: number
}

export interface RimBuilder {
  /** `terrain`: width x height bytes, 1 = earth. The arrays returned are reused by the next build. */
  build(terrain: Uint8Array): RimMesh
}

const toLinear = (c: number): number => Math.pow(c / 255, 2.2)

/** A cell's hash in [0, 1): stable, so the ground does not shimmer between builds. */
function hash2(x: number, y: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

// The painter's turf and soil, so the rim meets the faces without a seam.
const TURF = PAINTER_TURF[2]!.map(toLinear)
const TURF_DARK = PAINTER_TURF[4]!.map(toLinear)
const SOIL = [146, 101, 60].map(toLinear)
const UNDER = [78, 52, 32].map(toLinear)

export function createRimBuilder(width: number, height: number, halfDepth: number): RimBuilder {
  const gw = Math.floor(width / RIM_CELL)
  const gh = Math.floor(height / RIM_CELL)
  const grid = new Uint8Array(gw * gh)
  let capacity = 24000
  let positions = new Float32Array(capacity * 18)
  let normals = new Float32Array(capacity * 18)
  let colors = new Float32Array(capacity * 18)
  let uvs = new Float32Array(capacity * 12)

  function grow(): void {
    capacity *= 2
    const p = new Float32Array(capacity * 18)
    p.set(positions)
    positions = p
    const n = new Float32Array(capacity * 18)
    n.set(normals)
    normals = n
    const c = new Float32Array(capacity * 18)
    c.set(colors)
    colors = c
    const u = new Float32Array(capacity * 12)
    u.set(uvs)
    uvs = u
  }

  /** Earth at a cell? Past the sides and the top is air (the slab ends there); past the bottom, earth. */
  function earth(cx: number, cy: number): boolean {
    if (cx < 0 || cx >= gw || cy < 0) return false
    if (cy >= gh) return true
    return grid[cy * gw + cx] === 1
  }

  return {
    build(terrain) {
      // The mask at cell size: a cell is earth only when all of it is, so the
      // rim never stands proud of the painted faces. (Were it to, there would
      // be a slit between the two that shows the sea through the land.)
      for (let cy = 0; cy < gh; cy += 1) {
        const row = cy * RIM_CELL * width
        for (let cx = 0; cx < gw; cx += 1) {
          const i = row + cx * RIM_CELL
          grid[cy * gw + cx] = terrain[i]! + terrain[i + 1]! + terrain[i + width]! + terrain[i + width + 1]! === 4 ? 1 : 0
        }
      }

      let quads = 0
      // One quad: the edge from (x0, y0) to (x1, y1) in view space, whose
      // outward side is on the left of that direction.
      const quad = (x0: number, y0: number, x1: number, y1: number, nx: number, ny: number, r: number, g: number, b: number): void => {
        if (quads >= capacity) grow()
        let o = quads * 18
        let t = quads * 12
        const put = (x: number, y: number, z: number): void => {
          uvs[t] = z / TILE
          uvs[t + 1] = (x + y) / TILE
          t += 2
          positions[o] = x
          positions[o + 1] = y
          positions[o + 2] = z
          normals[o] = nx
          normals[o + 1] = ny
          normals[o + 2] = 0
          colors[o] = r
          colors[o + 1] = g
          colors[o + 2] = b
          o += 3
        }
        put(x0, y0, -halfDepth)
        put(x0, y0, halfDepth)
        put(x1, y1, halfDepth)
        put(x0, y0, -halfDepth)
        put(x1, y1, halfDepth)
        put(x1, y1, -halfDepth)
        quads += 1
      }

      for (let cy = 0; cy < gh; cy += 1) {
        for (let cx = 0; cx < gw; cx += 1) {
          const i = cy * gw + cx
          if (grid[i] !== 1) continue
          // Most earth is deep inside the land, with earth on every side: nothing to draw.
          if (cx > 0 && cx < gw - 1 && cy > 0 && cy < gh - 1 && grid[i - 1]! + grid[i + 1]! + grid[i - gw]! + grid[i + gw]! === 4) continue
          const up = !earth(cx, cy - 1)
          const down = !earth(cx, cy + 1)
          const left = !earth(cx - 1, cy)
          const right = !earth(cx + 1, cy)
          if (!up && !down && !left && !right) continue

          // Which way the air is from here, over the cells around: the normal.
          let ax = 0
          let ay = 0
          for (let dy = -REACH; dy <= REACH; dy += 1) {
            for (let dx = -REACH; dx <= REACH; dx += 1) {
              if (!earth(cx + dx, cy + dy)) {
                ax += dx
                ay += dy
              }
            }
          }
          const length = Math.hypot(ax, ay)
          // View space: y up.
          const sx = length > 0 ? ax / length : 0
          const sy = length > 0 ? -ay / length : 0

          // Turf where the ground faces up, soil at the sides, dark underneath.
          const depth = Math.max(0, Math.min(1, (cy * RIM_CELL - 330) / (height - 330)))
          const tone = (0.96 + hash2(cx, cy) * 0.08) * (1 - 0.3 * depth)
          const grass = Math.max(0, Math.min(1, (sy - 0.2) / 0.35))
          const under = Math.max(0, Math.min(1, (-sy - 0.25) / 0.4))
          const turf = TURF
          const patch = hash2(cx >> 3, 7) * 0.35
          const speck = 0.96 + hash2(cx, cy + 9999) * 0.08
          let r = SOIL[0]! * tone
          let g = SOIL[1]! * tone
          let b = SOIL[2]! * tone
          r += (UNDER[0]! * tone - r) * under
          g += (UNDER[1]! * tone - g) * under
          b += (UNDER[2]! * tone - b) * under
          r += ((turf[0]! + (TURF_DARK[0]! - turf[0]!) * patch) * speck - r) * grass
          g += ((turf[1]! + (TURF_DARK[1]! - turf[1]!) * patch) * speck - g) * grass
          b += ((turf[2]! + (TURF_DARK[2]! - turf[2]!) * patch) * speck - b) * grass

          const x0 = cx * RIM_CELL
          const x1 = x0 + RIM_CELL
          const top = -cy * RIM_CELL
          const bottom = top - RIM_CELL
          // Each side leans its normal towards the smooth one, but never
          // away from the side it is on: a quad lit from behind goes black.
          const lean = (fx: number, fy: number): [number, number] => {
            let nx = fx * 0.35 + sx * 0.65
            let ny = fy * 0.35 + sy * 0.65
            if (nx * fx + ny * fy < 0.15) {
              nx = fx
              ny = fy
            }
            const n = Math.hypot(nx, ny) || 1
            return [nx / n, ny / n]
          }
          if (up) {
            const [nx, ny] = lean(0, 1)
            quad(x0, top, x1, top, nx, ny, r, g, b)
          }
          if (down) {
            const [nx, ny] = lean(0, -1)
            quad(x1, bottom, x0, bottom, nx, ny, r, g, b)
          }
          if (right) {
            const [nx, ny] = lean(1, 0)
            quad(x1, top, x1, bottom, nx, ny, r, g, b)
          }
          if (left) {
            const [nx, ny] = lean(-1, 0)
            quad(x0, bottom, x0, top, nx, ny, r, g, b)
          }
        }
      }
      return { positions, normals, colors, uvs, vertices: quads * 6 }
    },
  }
}
