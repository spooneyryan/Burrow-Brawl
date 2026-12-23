// THE SOUNDS. Every one is a SfxDefinition — a few numbers for
// @ccllc/arcade/sfx's synthesizer — so there is no audio file anywhere in the
// game. The player renders each on first use and caches it.
//
// Sound is presentation like the rest of this folder: it is started from
// settled events, may differ between the two players, and must never take
// the game down with it. A machine with no audio device, a browser that has
// not yet seen a gesture, a context that refuses to start: each of those is
// silence, never an exception, which is why every play goes through `play`.

import { createSfxPlayer, createSfxPreset, normalizeSfx, type SfxDefinition } from '@ccllc/arcade/sfx'
import { WEAPON_DIGGER, WEAPON_ROCKET, WEAPON_SHIELD, WEAPON_SHOTGUN } from '../sim/index.js'

/** A preset nudged into this game's own sound. */
const shape = (preset: string, overrides: Partial<SfxDefinition>): SfxDefinition =>
  normalizeSfx({ ...createSfxPreset(preset), ...overrides })

// Three sizes of boom, so a bomblet does not sound like a rocket played quieter.
const BOOM_BIG = shape('Explosion', { name: 'Boom', frequency: 92, slide: -1.3, sustain: 0.16, decay: 1.05, punch: 0.75, lowPassCutoff: 5200, lowPassSweep: -2.2, resonance: 0.2, volume: 0.62 })
const BOOM_MID = shape('Explosion', { name: 'Boom (mid)', frequency: 128, slide: -1.5, sustain: 0.1, decay: 0.72, punch: 0.65, lowPassCutoff: 6400, volume: 0.56 })
const BOOM_SMALL = shape('Explosion', { name: 'Boom (small)', frequency: 185, slide: -2, sustain: 0.06, decay: 0.42, punch: 0.5, lowPassCutoff: 7000, volume: 0.5 })

const LAUNCH_ROCKET = normalizeSfx({ name: 'Rocket launch', wave: 'noise', frequency: 380, slide: 1.4, attack: 0.02, sustain: 0.1, decay: 0.32, lowPassCutoff: 2600, lowPassSweep: 1.6, volume: 0.42 })
const LAUNCH_THROW = normalizeSfx({ name: 'Throw', wave: 'square', duty: 0.25, frequency: 240, slide: 2.6, sustain: 0.03, decay: 0.11, highPassCutoff: 160, volume: 0.3 })
const LAUNCH_SHOTGUN = normalizeSfx({ name: 'Shotgun', wave: 'noise', frequency: 760, slide: -2.6, sustain: 0.03, decay: 0.3, punch: 0.85, lowPassCutoff: 9000, lowPassSweep: -3, bitDepth: 10, volume: 0.6 })

/** The digger set off: a short motor whirr winding up. */
const LAUNCH_DIGGER = normalizeSfx({ name: 'Digger off', wave: 'saw', frequency: 110, slide: 1.8, sustain: 0.06, decay: 0.16, lowPassCutoff: 2200, repeatRate: 28, volume: 0.24 })
/** The digger bites into the earth: a crunch, low and gritty. */
const DIG = normalizeSfx({ name: 'Dig', wave: 'noise', frequency: 220, slide: -0.8, attack: 0.005, sustain: 0.05, decay: 0.28, punch: 0.5, lowPassCutoff: 1500, bitDepth: 8, volume: 0.46 })
/** While a digger tunnels: a soft, short grind, played now and then. */
const GRIND = normalizeSfx({ name: 'Grind', wave: 'noise', frequency: 140, sustain: 0.05, decay: 0.09, lowPassCutoff: 900, repeatRate: 18, volume: 0.2 })
/** A shield goes up: a bright shimmer rising. */
const SHIELD_UP = normalizeSfx({ name: 'Shield up', wave: 'sine', frequency: 520, slide: 1.4, vibratoDepth: 0.6, vibratoRate: 14, attack: 0.02, sustain: 0.16, decay: 0.38, flangerOffset: 3, flangerSweep: 4, volume: 0.3 })
/** A mole turns: a low, wavering groan. */
const GROAN = normalizeSfx({ name: 'Groan', wave: 'saw', frequency: 150, slide: -0.5, vibratoDepth: 0.5, vibratoRate: 5, attack: 0.08, sustain: 0.32, decay: 0.4, lowPassCutoff: 1100, volume: 0.34 })
/** A zombie bomb with nobody to turn: a damp pop. */
const DUD = normalizeSfx({ name: 'Dud', wave: 'noise', frequency: 300, slide: -1.2, sustain: 0.02, decay: 0.18, lowPassCutoff: 1400, volume: 0.32 })
/** A shield wears off: a soft pop falling away. */
const SHIELD_DOWN = normalizeSfx({ name: 'Shield down', wave: 'triangle', frequency: 900, slide: -2.4, attack: 0.002, sustain: 0.04, decay: 0.24, flangerOffset: 2, volume: 0.28 })

const BOUNCE = normalizeSfx({ name: 'Tock', wave: 'triangle', frequency: 520, slide: -2.6, sustain: 0.01, decay: 0.07, volume: 0.36 })
const SPLASH = normalizeSfx({ name: 'Splash', wave: 'noise', frequency: 1400, slide: -1.6, attack: 0.01, sustain: 0.07, decay: 0.55, lowPassCutoff: 3200, lowPassSweep: -1.5, volume: 0.46 })
const JUMP = shape('Jump', { name: 'Hop', frequency: 300, volume: 0.28 })
const LAND = normalizeSfx({ name: 'Thud', wave: 'noise', frequency: 70, slide: -1, sustain: 0.02, decay: 0.15, lowPassCutoff: 900, volume: 0.5 })
const HURT = normalizeSfx({ name: 'Squeak', wave: 'square', duty: 0.25, frequency: 1100, arpAmount: -5, arpTime: 0.05, sustain: 0.04, decay: 0.1, volume: 0.2 })
const DEATH = normalizeSfx({ name: 'Last squeak', wave: 'triangle', frequency: 460, slide: -1.1, vibratoDepth: 0.8, vibratoRate: 7, sustain: 0.26, decay: 0.45, volume: 0.42 })
const CHIME = normalizeSfx({ name: 'Your turn', wave: 'sine', frequency: 784, arpAmount: 5, arpTime: 0.08, attack: 0.005, sustain: 0.08, decay: 0.45, volume: 0.28 })
/** Tab to another mole: a short, quiet blip. */
const SELECT = normalizeSfx({ name: 'Select', wave: 'sine', frequency: 1320, slide: 0.8, attack: 0.002, sustain: 0.015, decay: 0.06, volume: 0.16 })
/** A free-for-all begins: two quick rising notes, then a bright held one. */
const GO: readonly (readonly [SfxDefinition, number])[] = [
  [normalizeSfx({ name: 'Go 1', wave: 'square', duty: 0.5, frequency: 587.33, sustain: 0.05, decay: 0.1, volume: 0.24 }), 0],
  [normalizeSfx({ name: 'Go 2', wave: 'square', duty: 0.5, frequency: 587.33, sustain: 0.05, decay: 0.1, volume: 0.24 }), 150],
  [normalizeSfx({ name: 'Go 3', wave: 'square', duty: 0.5, frequency: 880, arpAmount: 5, arpTime: 0.07, sustain: 0.18, decay: 0.4, volume: 0.28 }), 300],
]

/** A rising four-note figure for the end of a match: C, E, G, then a held C. */
const FANFARE: readonly (readonly [SfxDefinition, number])[] = [
  [normalizeSfx({ name: 'Fanfare 1', wave: 'square', duty: 0.5, frequency: 523.25, sustain: 0.08, decay: 0.16, volume: 0.28 }), 0],
  [normalizeSfx({ name: 'Fanfare 2', wave: 'square', duty: 0.5, frequency: 659.25, sustain: 0.08, decay: 0.16, volume: 0.28 }), 140],
  [normalizeSfx({ name: 'Fanfare 3', wave: 'square', duty: 0.5, frequency: 783.99, sustain: 0.08, decay: 0.16, volume: 0.28 }), 280],
  [normalizeSfx({ name: 'Fanfare 4', wave: 'square', duty: 0.5, frequency: 1046.5, vibratoDepth: 0.25, vibratoRate: 6, sustain: 0.36, decay: 0.55, volume: 0.3 }), 430],
]

/** Every sound above, for warming the player's cache before the first one is needed. */
const ALL: readonly SfxDefinition[] = [
  BOOM_BIG, BOOM_MID, BOOM_SMALL, LAUNCH_ROCKET, LAUNCH_THROW, LAUNCH_SHOTGUN,
  BOUNCE, SPLASH, JUMP, LAND, HURT, DEATH, CHIME, SELECT,
  LAUNCH_DIGGER, DIG, GRIND, SHIELD_UP, SHIELD_DOWN, GROAN, DUD,
  ...GO.map(([definition]) => definition),
  ...FANFARE.map(([definition]) => definition),
]

/** The same sound twice inside this many milliseconds is one sound: five bomblets, one bang. */
const REPEAT_GAP_MS = 35
/** The digger's grind at most this often, however many are tunnelling. */
const GRIND_GAP_MS = 230

export interface Sounds {
  muted: boolean
  /** How loud, 0 to 1, on top of the game's own mix. */
  volume: number
  resume(): void
  boom(radius: number): void
  launch(weapon: number): void
  bounce(): void
  splash(): void
  jump(): void
  land(): void
  hurt(): void
  death(): void
  chime(): void
  /** A free-for-all begins. */
  go(): void
  /** A mole was selected; `volume` 0 to 1. */
  select(volume?: number): void
  fanfare(): void
  /** A shield went up (`on`) or wore off. */
  shield(on: boolean): void
  /** A digger met the earth. */
  dig(): void
  /** A mole was turned into a zombie. */
  groan(): void
  /** A zombie bomb burst with nobody near. */
  dud(): void
  /** A digger is tunnelling: a quiet grind, rate-limited here, so call it every frame it is. */
  grind(): void
  /** Cut anything scheduled (the fanfare's later notes). */
  stop(): void
  dispose(): void
}

/** The master gain at full volume: the level every sound was mixed at. */
const MIX = 0.7

export function createSounds(): Sounds {
  let volume = 1
  let player: ReturnType<typeof createSfxPlayer> | null = null
  try {
    // A cache larger than this game's whole list of sounds, so nothing rendered is ever evicted.
    player = createSfxPlayer({ masterGain: MIX * volume, cacheSize: 48 })
  } catch {
    player = null
  }
  let muted = false
  const lastPlayed = new Map<SfxDefinition, number>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const warming = new Set<ReturnType<typeof setTimeout>>()
  let warmed = false
  let grindAt = -Infinity

  const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

  function play(definition: SfxDefinition, volume = 1): void {
    if (muted || !player) return
    const at = now()
    const last = lastPlayed.get(definition)
    if (last !== undefined && at - last < REPEAT_GAP_MS) return
    lastPlayed.set(definition, at)
    try {
      player.play(definition, { volume })
    } catch {
      // No audio is silence, not an error.
    }
  }

  function later(definition: SfxDefinition, ms: number): void {
    if (ms <= 0) {
      play(definition)
      return
    }
    const timer = setTimeout(() => {
      timers.delete(timer)
      play(definition)
    }, ms)
    timers.add(timer)
  }

  /**
   * The player renders a sound the first time it plays it, a few milliseconds
   * each on the main thread — a hitch on the first explosion of a match. So
   * once audio is allowed, every sound is played once at zero volume, one per
   * timer tick, which renders it into the cache at the context's own rate.
   */
  function warm(): void {
    if (warmed || muted || !player) return
    warmed = true
    ALL.forEach((definition, index) => {
      const timer = setTimeout(() => {
        warming.delete(timer)
        if (muted || !player) return
        try {
          player.play(definition, { volume: 0 })
        } catch {
          // Warming is a courtesy; a failure here only means a hitch later.
        }
      }, 40 + index * 25)
      warming.add(timer)
    })
  }

  function stop(): void {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
  }

  return {
    get muted() {
      return muted
    },
    set muted(value: boolean) {
      muted = Boolean(value)
      if (muted) stop()
      try {
        if (player) player.enabled = !muted
      } catch {
        // Suspending a context that never started can refuse; muted is muted.
      }
    },

    get volume() {
      return volume
    },
    set volume(value: number) {
      volume = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1))
      try {
        player?.setMasterGain(MIX * volume)
      } catch {
        // No audio is silence.
      }
    },

    resume() {
      try {
        void player?.resume().catch(() => {})
        warm()
      } catch {
        // As above: no audio is silence.
      }
    },

    boom(radius) {
      const definition = radius >= 36 ? BOOM_BIG : radius >= 20 ? BOOM_MID : BOOM_SMALL
      play(definition, 0.6 + 0.4 * Math.min(1, radius / 44))
    },
    launch(weapon) {
      if (weapon === WEAPON_SHOTGUN) play(LAUNCH_SHOTGUN)
      else if (weapon === WEAPON_ROCKET) play(LAUNCH_ROCKET)
      else if (weapon === WEAPON_DIGGER) play(LAUNCH_DIGGER)
      // The shield has its own sound, on its own event.
      else if (weapon === WEAPON_SHIELD) return
      else play(LAUNCH_THROW)
    },
    bounce: () => play(BOUNCE),
    splash: () => play(SPLASH),
    jump: () => play(JUMP),
    land: () => play(LAND),
    hurt: () => play(HURT),
    death: () => play(DEATH),
    chime: () => play(CHIME),
    go() {
      for (const [definition, ms] of GO) later(definition, ms)
    },
    select: (volume = 1) => play(SELECT, volume),
    fanfare() {
      for (const [definition, ms] of FANFARE) later(definition, ms)
    },
    shield: (on) => play(on ? SHIELD_UP : SHIELD_DOWN),
    dig: () => play(DIG),
    groan: () => play(GROAN),
    dud: () => play(DUD),
    grind() {
      const at = now()
      if (at - grindAt < GRIND_GAP_MS) return
      grindAt = at
      // A little variation, so a long tunnel does not drone.
      play(GRIND, 0.5 + Math.random() * 0.3)
    },

    stop,

    dispose() {
      stop()
      for (const timer of warming) clearTimeout(timer)
      warming.clear()
      try {
        player?.destroy()
      } catch {
        // Closing a context is best effort.
      }
      player = null
    },
  }
}
