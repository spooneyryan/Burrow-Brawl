// THE SHOW: everything that answers an event and then goes away. Bursts,
// smoke, tracers, floating damage, the turn banner and the screen shake.
//
// All of it is presentation. It is started from settled events, ages on the
// renderer's own clock (seconds of drawn time, advanced by each frame's `dt`)
// and never reads back into the simulation, so two players may see slightly
// different smoke and nobody desyncs. Ageing by accumulated `dt` rather than
// by timestamps also means an effect started from `handleEvents` and drawn
// from `draw` agree about time whatever clock the shell hands either one.
//
// The bursts are documents for @ccllc/arcade/burst, designed here once at the
// size of a rocket's crater and drawn scaled to each explosion's radius.

import {
  advanceBurst,
  burstFrame,
  createBurstRuntime,
  drawBurst,
  normalizeBurst,
  type BurstDefinition,
  type BurstRuntime,
} from '@ccllc/arcade/burst'
import { WORLD_W } from '../sim/index.js'
import { FONT_STACK, TEXT_OUTLINE, clamp, outlinedText, roundRectPath, withAlpha } from './canvas-util.js'

const TAU = Math.PI * 2
/** The crater radius the blast below was designed at; others scale from it. */
const DESIGN_RADIUS = 44

// Layer order is draw order: smoke at the back, fire and flash in front.
const BLAST: BurstDefinition = normalizeBurst({
  id: 'burrow-blast',
  name: 'Burrow blast',
  seed: 11,
  reach: 90,
  shake: 8,
  layers: [
    { kind: 'smoke', count: 12, speed: 52, speedVary: 0.6, gravity: -46, drag: 1.3, life: 1.15, lifeVary: 0.4, size: 9, sizeEnd: 25, delay: 0.05, hold: 0.1, colorFrom: '#8d7c6d', colorTo: '#2f2a27' },
    // Clods of earth, flung mostly upward and falling back.
    { kind: 'shard', count: 16, speed: 250, speedVary: 0.55, angle: -1.5708, spread: 4.4, gravity: 640, drag: 0.5, life: 0.95, size: 3.6, sizeEnd: 2.6, spin: 11, colorFrom: '#8f6442', colorTo: '#4a3424' },
    { kind: 'spark', count: 30, speed: 270, speedVary: 0.6, gravity: 300, drag: 1.8, life: 0.5, size: 2.7, sizeEnd: 0.4, colorFrom: '#fff3c4', colorTo: '#e0603a' },
    { kind: 'ring', size: 8, sizeEnd: 60, life: 0.32, colorFrom: '#fff2c0', colorTo: '#e0703a' },
    { kind: 'flash', size: 32, sizeEnd: 6, life: 0.13, hold: 0.2, colorFrom: '#ffffff', colorTo: '#ffd27a' },
  ],
})

/** A mole turning into a zombie: a sickly green cloud and a few rising wisps. */
const TURN: BurstDefinition = normalizeBurst({
  id: 'burrow-turn',
  name: 'Zombie turn',
  seed: 23,
  reach: 50,
  shake: 0,
  layers: [
    { kind: 'smoke', count: 14, speed: 40, speedVary: 0.6, gravity: -30, drag: 1.4, life: 1.2, lifeVary: 0.4, size: 7, sizeEnd: 20, hold: 0.15, colorFrom: '#b8e08a', colorTo: '#3d5a2a' },
    { kind: 'spark', count: 16, speed: 120, speedVary: 0.6, angle: -1.5708, spread: 2.4, gravity: -60, drag: 1.6, life: 0.7, size: 2.4, sizeEnd: 0.6, colorFrom: '#eaff8a', colorTo: '#5f9a3a' },
    { kind: 'ring', size: 6, sizeEnd: 34, life: 0.35, colorFrom: '#eaff8a', colorTo: '#5f9a3a' },
  ],
})

/** Spray thrown up out of the water. */
const SPRAY: BurstDefinition = normalizeBurst({
  id: 'burrow-spray',
  name: 'Spray',
  seed: 5,
  reach: 70,
  shake: 0,
  layers: [
    { kind: 'spark', count: 26, speed: 230, speedVary: 0.55, angle: -1.5708, spread: 1.2, gravity: 620, drag: 0.5, life: 0.85, lifeVary: 0.3, size: 2.8, sizeEnd: 1.4, hold: 0.55, colorFrom: '#f2fdff', colorTo: '#6fc2e0' },
  ],
})

/** Rings on the water's surface; drawn squashed flat, so they read as ripples. */
const RIPPLE: BurstDefinition = normalizeBurst({
  id: 'burrow-ripple',
  name: 'Ripple',
  seed: 9,
  reach: 60,
  shake: 0,
  layers: [
    { kind: 'ring', size: 4, sizeEnd: 46, life: 0.9, hold: 0.2, colorFrom: '#f2fdff', colorTo: '#9fd8ee' },
    { kind: 'ring', size: 2, sizeEnd: 30, life: 0.75, delay: 0.16, hold: 0.2, colorFrom: '#f2fdff', colorTo: '#9fd8ee' },
  ],
})

/** A puff of dirt where something lands or bounces. */
const DUST: BurstDefinition = normalizeBurst({
  id: 'burrow-dust',
  name: 'Dust',
  seed: 3,
  reach: 30,
  shake: 0,
  layers: [
    { kind: 'smoke', count: 7, speed: 46, speedVary: 0.5, angle: -1.5708, spread: 3, gravity: -10, drag: 2.2, life: 0.45, lifeVary: 0.3, size: 3, sizeEnd: 7, colorFrom: '#b89a78', colorTo: '#7a6550' },
  ],
})

/** Where a digger bites into the earth: a gout of dirt and a few clods. */
const DIG_PUFF: BurstDefinition = normalizeBurst({
  id: 'burrow-dig',
  name: 'Dig',
  seed: 29,
  reach: 40,
  shake: 0,
  layers: [
    { kind: 'smoke', count: 9, speed: 52, speedVary: 0.5, angle: -1.5708, spread: 3.4, gravity: -8, drag: 2.2, life: 0.6, lifeVary: 0.3, size: 3.4, sizeEnd: 9, colorFrom: '#b0916c', colorTo: '#6e5a46' },
    { kind: 'shard', count: 9, speed: 150, speedVary: 0.5, angle: -1.5708, spread: 2.6, gravity: 520, drag: 0.6, life: 0.6, size: 2.6, sizeEnd: 1.8, spin: 9, colorFrom: '#8f6442', colorTo: '#4a3424' },
  ],
})

/** A shield bubble bursting: pale sparkles flung outward. */
const SHIELD_POP: BurstDefinition = normalizeBurst({
  id: 'burrow-shield-pop',
  name: 'Shield pop',
  seed: 31,
  reach: 44,
  shake: 0,
  layers: [
    { kind: 'spark', count: 16, speed: 120, speedVary: 0.4, gravity: 60, drag: 2.4, life: 0.5, lifeVary: 0.3, size: 2.2, sizeEnd: 0.4, colorFrom: '#ffffff', colorTo: '#9fd8ee' },
  ],
})

/** The flash at a shotgun's muzzle. */
const MUZZLE: BurstDefinition = normalizeBurst({
  id: 'burrow-muzzle',
  name: 'Muzzle',
  seed: 17,
  reach: 24,
  shake: 0,
  layers: [
    { kind: 'flash', size: 9, sizeEnd: 2, life: 0.08, colorFrom: '#ffffff', colorTo: '#ffd27a' },
    { kind: 'spark', count: 8, speed: 160, speedVary: 0.6, gravity: 0, drag: 4, life: 0.18, size: 1.6, sizeEnd: 0.3, colorFrom: '#fff3c4', colorTo: '#ff9a3a' },
  ],
})

/** Smoke left at a launcher's mouth. */
const LAUNCH_SMOKE: BurstDefinition = normalizeBurst({
  id: 'burrow-launch',
  name: 'Launch smoke',
  seed: 23,
  reach: 30,
  shake: 0,
  layers: [
    { kind: 'smoke', count: 6, speed: 30, speedVary: 0.6, gravity: -24, drag: 2, life: 0.6, size: 3, sizeEnd: 8, colorFrom: '#d6d2cc', colorTo: '#77736d' },
  ],
})

interface LiveBurst {
  runtime: BurstRuntime
  x: number
  y: number
  scale: number
  /** Vertical squash: 1 is round, less flattens the burst onto a surface. */
  squash: number
}

interface Tracer {
  x0: number
  y0: number
  x1: number
  y1: number
  age: number
}

interface Floater {
  x: number
  y: number
  text: string
  color: string
  age: number
}

interface Banner {
  text: string
  color: string
  dark: string
  age: number
  /** Measured on first draw, once the font is set. */
  width: number
}

const MAX_BURSTS = 40
/** How far above the sea's level its drawn surface sits, give or take its waves (see scene.ts). */
const SURFACE_DROP = 5
const TRACER_LIFE = 0.28
const FLOATER_LIFE = 1.5
const FLOATER_RISE = 42
const BANNER_LIFE = 1.6
/** The banner's top edge: just under the HUD's timer and wind panel. */
const BANNER_Y = 160
const BANNER_FONT = `700 30px ${FONT_STACK}`
const FLOATER_FONT = `800 17px ${FONT_STACK}`

// Rocket smoke lives in a ring buffer: a long flight leaves a lot of it, and
// a typed buffer that overwrites the oldest puff allocates nothing.
const PUFFS = 220
const PUFF_LIFE = 1.1
const PUFF_EVERY = 0.022

// Specks of dirt thrown back by a tunnelling digger: another ring buffer.
const SPECKS = 160
const SPECK_LIFE = 0.55
const SPECK_EVERY = 0.03
/** Light and dark, so the specks read over soil and sky alike. */
const SPECK_COLOURS: readonly string[] = ['#e6cfa6', '#c49a68', '#5a3d26']

export interface Effects {
  /** Seconds of drawn time since the renderer started. Everything ages on this. */
  readonly clock: number
  /** How far the screen is shaking, in world pixels. */
  readonly shake: number
  advance(dt: number): void
  explosion(x: number, y: number, radius: number): void
  /** A mole turned into a zombie. */
  turn(x: number, y: number): void
  /** Something went into the sea at `x`. Drawn on the surface, wherever the event put it. */
  /** At (x, y), y the sea's surface. */
  splash(x: number, y: number): void
  dust(x: number, y: number, size: number): void
  muzzle(x: number, y: number, shotgun: boolean): void
  tracer(x0: number, y0: number, x1: number, y1: number): void
  floater(x: number, y: number, text: string, color: string): void
  banner(text: string, color: string, dark: string): void
  /** A rocket is at (x, y): leave smoke behind it, at a steady rate. */
  trail(index: number, x: number, y: number): void
  /** A digger met the earth at (x, y). */
  dig(x: number, y: number): void
  /** A digger at (x, y) is tunnelling along (dx, dy): throw specks back past it, at a steady rate. */
  grit(index: number, x: number, y: number, dx: number, dy: number): void
  /** A shield bubble burst at (x, y). */
  shieldPop(x: number, y: number): void
  /** Smoke trails, behind the critters. */
  drawBehind(ctx: CanvasRenderingContext2D): void
  /** Bursts and tracers, in front of the water. */
  drawFront(ctx: CanvasRenderingContext2D): void
  /** Damage numbers, over everything in the world. */
  drawFloaters(ctx: CanvasRenderingContext2D): void
  /** The turn banner: anchored to the screen, so not shaken. */
  drawBanner(ctx: CanvasRenderingContext2D): void
  clear(): void
}

export function createEffects(options: { calm: boolean }): Effects {
  let clock = 0
  let shake = 0
  const bursts: LiveBurst[] = []
  const tracers: Tracer[] = []
  const floaters: Floater[] = []
  let banner: Banner | null = null

  const puffX = new Float32Array(PUFFS)
  const puffY = new Float32Array(PUFFS)
  const puffBorn = new Float64Array(PUFFS).fill(-Infinity)
  const puffSize = new Float32Array(PUFFS)
  let puffNext = 0
  /** When each rocket slot last left a puff. Indexed by its place in the list. */
  const trailAt = new Float64Array(8).fill(-Infinity)

  const speckX = new Float32Array(SPECKS)
  const speckY = new Float32Array(SPECKS)
  const speckVx = new Float32Array(SPECKS)
  const speckVy = new Float32Array(SPECKS)
  const speckBorn = new Float64Array(SPECKS).fill(-Infinity)
  const speckTone = new Uint8Array(SPECKS)
  let speckNext = 0
  const gritAt = new Float64Array(8).fill(-Infinity)

  function addBurst(definition: BurstDefinition, x: number, y: number, scale: number, squash = 1): void {
    if (bursts.length >= MAX_BURSTS) bursts.shift()
    bursts.push({ runtime: createBurstRuntime(definition), x, y, scale, squash })
  }

  function addPuff(x: number, y: number, size: number): void {
    puffX[puffNext] = x
    puffY[puffNext] = y
    puffBorn[puffNext] = clock
    puffSize[puffNext] = size
    puffNext = (puffNext + 1) % PUFFS
  }

  return {
    get clock() {
      return clock
    },
    get shake() {
      return shake
    },

    advance(dt) {
      clock += dt
      // An exponential settle: a big blast rattles, then calms within half a second.
      shake *= Math.exp(-dt * 9)
      if (shake < 0.05) shake = 0
      for (let i = bursts.length - 1; i >= 0; i -= 1) {
        if (!advanceBurst(bursts[i]!.runtime, dt)) bursts.splice(i, 1)
      }
      for (let i = tracers.length - 1; i >= 0; i -= 1) {
        const tracer = tracers[i]!
        tracer.age += dt
        if (tracer.age >= TRACER_LIFE) tracers.splice(i, 1)
      }
      for (let i = floaters.length - 1; i >= 0; i -= 1) {
        const floater = floaters[i]!
        floater.age += dt
        if (floater.age >= FLOATER_LIFE) floaters.splice(i, 1)
      }
      if (banner) {
        banner.age += dt
        if (banner.age >= BANNER_LIFE) banner = null
      }
    },

    explosion(x, y, radius) {
      const scale = clamp(radius / DESIGN_RADIUS, 0.25, 2)
      addBurst(BLAST, x, y, scale)
      const kick = radius * 0.2 * (options.calm ? 0.25 : 1)
      if (kick > shake) shake = kick
    },

    turn(x, y) {
      addBurst(TURN, x, y, 1)
    },

    splash(x, y) {
      addBurst(RIPPLE, x, y - SURFACE_DROP, 1, 0.28)
      addBurst(SPRAY, x, y - SURFACE_DROP, 1)
    },

    dust(x, y, size) {
      addBurst(DUST, x, y, size)
    },

    muzzle(x, y, shotgun) {
      addBurst(shotgun ? MUZZLE : LAUNCH_SMOKE, x, y, 1)
    },

    tracer(x0, y0, x1, y1) {
      tracers.push({ x0, y0, x1, y1, age: 0 })
    },

    floater(x, y, text, color) {
      floaters.push({ x, y, text, color, age: 0 })
    },

    banner(text, color, dark) {
      banner = { text, color, dark, age: 0, width: -1 }
    },

    trail(index, x, y) {
      if (index >= trailAt.length) return
      if (clock - trailAt[index]! < PUFF_EVERY) return
      trailAt[index] = clock
      addPuff(x + (Math.random() - 0.5) * 2, y + (Math.random() - 0.5) * 2, 2.2 + Math.random() * 1.6)
    },

    dig(x, y) {
      addBurst(DIG_PUFF, x, y, 1)
    },

    grit(index, x, y, dx, dy) {
      if (index >= gritAt.length) return
      if (clock - gritAt[index]! < SPECK_EVERY) return
      gritAt[index] = clock
      for (let k = 0; k < 3; k += 1) {
        // Back along the tunnel and outward, with some scatter.
        const spread = (Math.random() - 0.5) * 2.2
        const speed = 30 + Math.random() * 45
        const bx = -dx * Math.cos(spread) + dy * Math.sin(spread)
        const by = -dy * Math.cos(spread) - dx * Math.sin(spread)
        speckX[speckNext] = x + dx * 6
        speckY[speckNext] = y + dy * 6
        speckVx[speckNext] = bx * speed
        speckVy[speckNext] = by * speed - 25
        speckBorn[speckNext] = clock
        speckTone[speckNext] = Math.floor(Math.random() * SPECK_COLOURS.length)
        speckNext = (speckNext + 1) % SPECKS
      }
    },

    shieldPop(x, y) {
      addBurst(SHIELD_POP, x, y, 1)
    },

    drawBehind(ctx) {
      ctx.fillStyle = '#d9d5cf'
      for (let i = 0; i < PUFFS; i += 1) {
        const age = clock - puffBorn[i]!
        if (age >= PUFF_LIFE || age < 0) continue
        const t = age / PUFF_LIFE
        ctx.globalAlpha = 0.5 * (1 - t)
        ctx.beginPath()
        ctx.arc(puffX[i]!, puffY[i]! - age * 9, puffSize[i]! * (1 + t * 2.2), 0, TAU)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    },

    drawFront(ctx) {
      // Dirt specks: drawn where they are, worked out from their age.
      for (let i = 0; i < SPECKS; i += 1) {
        const age = clock - speckBorn[i]!
        if (age >= SPECK_LIFE || age < 0) continue
        const t = age / SPECK_LIFE
        ctx.globalAlpha = 1 - t * t
        ctx.fillStyle = SPECK_COLOURS[speckTone[i]!]!
        const sx = speckX[i]! + speckVx[i]! * age
        const sy = speckY[i]! + speckVy[i]! * age + 180 * age * age
        ctx.fillRect(sx - 1.4, sy - 1.4, 2.8, 2.8)
      }
      ctx.globalAlpha = 1
      for (const burst of bursts) {
        ctx.save()
        ctx.translate(burst.x, burst.y)
        if (burst.squash !== 1) ctx.scale(1, burst.squash)
        drawBurst(ctx, burstFrame(burst.runtime), { scale: burst.scale })
        ctx.restore()
      }
      if (tracers.length > 0) {
        ctx.lineCap = 'round'
        for (const tracer of tracers) {
          const fade = 1 - tracer.age / TRACER_LIFE
          ctx.globalAlpha = fade
          ctx.beginPath()
          ctx.moveTo(tracer.x0, tracer.y0)
          ctx.lineTo(tracer.x1, tracer.y1)
          ctx.lineWidth = 1 + 3 * fade
          ctx.strokeStyle = '#fff4b0'
          ctx.stroke()
          ctx.lineWidth = 1
          ctx.strokeStyle = '#ffffff'
          ctx.stroke()
        }
        ctx.globalAlpha = 1
        ctx.lineCap = 'butt'
      }
    },

    drawFloaters(ctx) {
      if (floaters.length === 0) return
      ctx.font = FLOATER_FONT
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 4
      ctx.strokeStyle = TEXT_OUTLINE
      for (const floater of floaters) {
        const t = floater.age / FLOATER_LIFE
        // Ease out: quick off the mark, drifting to a stop as it fades.
        const rise = FLOATER_RISE * (1 - (1 - t) * (1 - t))
        ctx.globalAlpha = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4
        outlinedText(ctx, floater.text, floater.x, floater.y - rise, floater.color)
      }
      ctx.globalAlpha = 1
    },

    drawBanner(ctx) {
      if (!banner) return
      ctx.font = BANNER_FONT
      if (banner.width < 0) banner.width = ctx.measureText(banner.text).width
      const t = banner.age
      // Drop in, hold, rise out.
      const enter = clamp(t / 0.22, 0, 1)
      const leave = clamp((BANNER_LIFE - t) / 0.3, 0, 1)
      const ease = 1 - (1 - enter) * (1 - enter) * (1 - enter)
      const alpha = Math.min(ease, leave)
      const w = banner.width + 56
      const h = 52
      const x = WORLD_W / 2 - w / 2
      const y = BANNER_Y - (1 - ease) * 30 - (1 - leave) * 14
      ctx.globalAlpha = alpha
      roundRectPath(ctx, x, y, w, h, 14)
      ctx.fillStyle = withAlpha(banner.dark, 0.88)
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = banner.color
      ctx.stroke()
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 4
      ctx.strokeStyle = TEXT_OUTLINE
      outlinedText(ctx, banner.text, WORLD_W / 2, y + h / 2 + 1, '#ffffff')
      ctx.textBaseline = 'alphabetic'
      ctx.globalAlpha = 1
    },

    clear() {
      bursts.length = 0
      tracers.length = 0
      floaters.length = 0
      banner = null
      shake = 0
      puffBorn.fill(-Infinity)
      trailAt.fill(-Infinity)
      speckBorn.fill(-Infinity)
      gritAt.fill(-Infinity)
    },
  }
}
