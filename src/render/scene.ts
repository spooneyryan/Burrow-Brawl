// THE BACKDROP AND THE SEA: everything that is not ground, mole or weapon.
//
// The sky sits behind the painted terrain and shows through every crater, so
// it has to be pleasant to look at in small pieces: a gradient, a low sun,
// two bands of distant hills and a few clouds that drift with the wind (the
// one piece of simulation state the sky answers to, so a player can read the
// wind off the clouds as well as off the HUD).
//
// The water is drawn IN FRONT of the terrain and the critters, so a mole or a
// grenade that goes in sinks into it rather than sitting on top of it.

import { WATER_Y, WORLD_H, WORLD_W } from '../sim/index.js'

export interface Scene {
  /** Move the clouds on. `dt` in seconds, `wind` straight from the state. */
  advance(dt: number, wind: number): void
  /** `seen` is the world rectangle in view, which may reach past the world's edges. */
  drawSky(ctx: CanvasRenderingContext2D, seen: Seen): void
  /** `level`: the sea's surface, WATER_Y until sudden death raises it. */
  drawWater(ctx: CanvasRenderingContext2D, seconds: number, seen: Seen, level: number): void
}

/** The sky is drawn this far past the world's edges, so a screen shake never shows a seam. */
const BLEED = 24
/** How far past the world's sides the hills go: a 32:9 window shows 800 more each side, and a zoom shows no more. */
const HILLS_REACH = 2400

/** The world rectangle in view. */
export interface Seen {
  left: number
  top: number
  right: number
  bottom: number
}

const CLOUD_COUNT = 7
/** A cloud is these five puffs, as [dx, dy, radius] in cloud units. */
const PUFFS: readonly (readonly [number, number, number])[] = [
  [-28, 4, 15],
  [-10, -7, 20],
  [12, -3, 17],
  [30, 5, 12],
  [2, 7, 16],
]
const CLOUD_MARGIN = 120

export function createScene(ctx: CanvasRenderingContext2D): Scene {
  // Gradients belong to the context that made them and are drawn in user
  // space, so making them once here and reusing them every frame is sound.
  const sky = ctx.createLinearGradient(0, 0, 0, WATER_Y)
  sky.addColorStop(0, '#4b8fc6')
  sky.addColorStop(0.5, '#93c8e6')
  sky.addColorStop(1, '#e4efe4')

  const SUN_X = 1290
  const SUN_Y = 150
  const sun = ctx.createRadialGradient(SUN_X, SUN_Y, 0, SUN_X, SUN_Y, 170)
  sun.addColorStop(0, 'rgba(255, 250, 225, 1)')
  sun.addColorStop(0.16, 'rgba(255, 246, 205, 0.95)')
  sun.addColorStop(0.18, 'rgba(255, 240, 190, 0.38)')
  sun.addColorStop(1, 'rgba(255, 240, 190, 0)')

  const water = ctx.createLinearGradient(0, WATER_Y - 8, 0, WORLD_H)
  water.addColorStop(0, 'rgba(62, 146, 196, 0.82)')
  water.addColorStop(1, 'rgba(18, 58, 108, 0.96)')

  // Two bands of hills, far and hazy then nearer and greener. Built once.
  const farHills = hillPath(565, [
    [0.0041, 1.2, 52],
    [0.0113, 0.3, 22],
    [0.029, 2.0, 7],
  ])
  const nearHills = hillPath(655, [
    [0.0062, 0.4, 44],
    [0.0171, 1.0, 17],
    [0.041, 2.6, 5],
  ])

  // Clouds: positions, sizes and how strongly each feels the wind (higher,
  // smaller clouds a touch faster), so the field does not slide as one sheet.
  const cloudX = new Float32Array(CLOUD_COUNT)
  const cloudY = new Float32Array(CLOUD_COUNT)
  const cloudS = new Float32Array(CLOUD_COUNT)
  const cloudV = new Float32Array(CLOUD_COUNT)
  for (let i = 0; i < CLOUD_COUNT; i += 1) {
    cloudX[i] = ((i + Math.random() * 0.6) / CLOUD_COUNT) * (WORLD_W + CLOUD_MARGIN * 2) - CLOUD_MARGIN
    cloudY[i] = 70 + Math.random() * 210
    cloudS[i] = 0.75 + Math.random() * 0.7
    cloudV[i] = 0.7 + (1 - (cloudY[i]! - 70) / 210) * 0.5
  }

  function drawCloud(x: number, y: number, s: number): void {
    // The underside first, a shade bluer and a little lower, then the body:
    // flat shading in two fills.
    puffs(x, y + 4 * s, s, 'rgba(206, 224, 238, 0.92)')
    puffs(x, y, s, 'rgba(255, 255, 255, 0.95)')
  }

  function puffs(x: number, y: number, s: number, fill: string): void {
    ctx.fillStyle = fill
    ctx.beginPath()
    for (let k = 0; k < PUFFS.length; k += 1) {
      const [dx, dy, r] = PUFFS[k]!
      ctx.moveTo(x + (dx + r) * s, y + dy * s)
      ctx.arc(x + dx * s, y + dy * s, r * s, 0, Math.PI * 2)
    }
    ctx.fill()
  }

  /** The sea's top edge at `x`, moving with time, for a sea at `level`. */
  const surface = (x: number, t: number, level: number): number =>
    level - 5 + Math.sin(x * 0.018 + t * 1.4) * 2.4 + Math.sin(x * 0.047 - t * 2.1) * 1.3

  return {
    advance(dt, wind) {
      // A calm day still drifts a little; a gale visibly hurries.
      const speed = wind * 6 + (wind >= 0 ? 3 : -3)
      const span = WORLD_W + CLOUD_MARGIN * 2
      for (let i = 0; i < CLOUD_COUNT; i += 1) {
        let x = cloudX[i]! + speed * cloudV[i]! * dt
        if (x > WORLD_W + CLOUD_MARGIN) x -= span
        else if (x < -CLOUD_MARGIN) x += span
        cloudX[i] = x
      }
    },

    drawSky(ctx, seen) {
      ctx.fillStyle = sky
      const left = Math.min(-BLEED, seen.left - BLEED)
      const top = Math.min(-BLEED, seen.top - BLEED)
      ctx.fillRect(left, top, Math.max(WORLD_W + BLEED, seen.right + BLEED) - left, Math.max(WORLD_H + BLEED, seen.bottom + BLEED) - top)
      ctx.fillStyle = sun
      ctx.fillRect(SUN_X - 170, SUN_Y - 170, 340, 340)
      for (let i = 0; i < CLOUD_COUNT; i += 1) drawCloud(cloudX[i]!, cloudY[i]!, cloudS[i]!)
      ctx.fillStyle = '#a9c9d2'
      ctx.fill(farHills)
      ctx.fillStyle = '#8fb8a9'
      ctx.fill(nearHills)
    },

    drawWater(ctx, t, seen, level) {
      // From the left edge in view to the right, and down to the bottom: the
      // sea goes on past the world's edges.
      const x0 = Math.floor(Math.min(-BLEED, seen.left - BLEED) / 16) * 16
      const x1 = Math.max(WORLD_W + BLEED, seen.right + BLEED)
      const floor = Math.max(WORLD_H + BLEED, seen.bottom + BLEED)
      // A darker swell behind, half a beat out of step, gives the surface depth.
      ctx.fillStyle = 'rgba(40, 104, 150, 0.55)'
      ctx.beginPath()
      ctx.moveTo(x0, floor)
      for (let x = x0; x <= x1 + 16; x += 16) ctx.lineTo(x, surface(x + 37, t + 1.7, level) - 3)
      ctx.lineTo(x1 + 16, floor)
      ctx.closePath()
      ctx.fill()

      ctx.beginPath()
      ctx.moveTo(x0, floor)
      for (let x = x0; x <= x1 + 16; x += 16) ctx.lineTo(x, surface(x, t, level))
      ctx.lineTo(x1 + 16, floor)
      ctx.closePath()
      ctx.fillStyle = water
      ctx.fill()
      // The highlight along the top. The path's sides and bottom are outside
      // the world, so stroking the whole path only shows the top edge.
      ctx.strokeStyle = 'rgba(214, 242, 255, 0.75)'
      ctx.lineWidth = 2
      ctx.stroke()
    },
  }
}

/** A hill silhouette from `baseY` down to the waterline, as a sum of slow sines. */
function hillPath(baseY: number, waves: readonly (readonly [number, number, number])[]): Path2D {
  const path = new Path2D()
  path.moveTo(-HILLS_REACH, WATER_Y)
  for (let x = -HILLS_REACH; x <= WORLD_W + HILLS_REACH; x += 8) {
    let y = baseY
    for (const [frequency, phase, amplitude] of waves) y += Math.sin(x * frequency + phase) * amplitude
    path.lineTo(x, y)
  }
  path.lineTo(WORLD_W + HILLS_REACH, WATER_Y)
  path.closePath()
  return path
}
