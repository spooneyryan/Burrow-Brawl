// THE SEAM between the game shell and the renderer.
//
// The shell (src/main.ts) owns the loop, the session and the menus. The
// renderer (src/render/renderer.ts) owns the canvas, the HUD, the effects and
// the sound. This file is all either knows about the other.
//
// Everything behind this interface is PRESENTATION: it reads the simulation
// state and writes nothing back, it may use the wall clock and Math.random,
// and it may differ between the two players.

import type { GameEvent, State } from '../sim/index.js'

/** How this screen relates to the match. */
export interface ViewInfo {
  /**
   * The seat this screen plays, or null when every team shares this keyboard.
   * Online, this screen's teams are those with `seatOf(team) === localSeat`
   * (one each with two teams; with three or four, a player has two).
   */
  localSeat: number | null
  /** True in a networked match. */
  online: boolean
  /** Display name per team index, " (you)" already added where it belongs. */
  teamNames: readonly string[]
}

/**
 * How the match is shown: side on, as a flat picture; or in three dimensions,
 * from behind the mole in control or out of its eyes. The same state either
 * way, so the view can change at any moment.
 */
export const VIEW_MODES = ['2d', 'third', 'first'] as const
export type ViewMode = (typeof VIEW_MODES)[number]

export interface RendererOptions {
  /** The game canvas. The renderer sizes it: the whole world fitted in, and the window filled around it. */
  canvas: HTMLCanvasElement
  /** An element laid exactly over the canvas, for the HUD. */
  hud: HTMLElement
  /** Something the player should be told: a 3D view that could not be shown. */
  notice?: (text: string) => void
}

/**
 * The view onto the world. Pointer input (wheel, trackpad pinch, drags, touch)
 * is the renderer's own, on the canvas's parent element; the keyboard is the
 * shell's, through this.
 */
export interface CameraControl {
  /**
   * Multiply the zoom by `factor`, eased, about a point given in client
   * coordinates (a pointer event's clientX/clientY; default: the view's
   * centre). The zoom stays between 1 and 4. About a point, it holds the world
   * under that point still and pauses following, as a wheel does; about the
   * centre (the keyboard's case) the camera carries on following.
   */
  zoomBy(factor: number, clientX?: number, clientY?: number): void
  /** Back to the whole world, eased, and follow on. */
  reset(): void
  /** Current zoom, 1 = whole world. */
  readonly zoom: number
}

export interface Renderer {
  /**
   * Draw one frame of `state`. Called every animation frame, whether or not a
   * tick was stepped. `nowMs` is a wall clock (performance.now) for effects.
   * `alpha` (0 to 1, default 1) is how far the clock is into the next tick:
   * moles and shots are drawn that far on from the tick before, so a screen
   * faster than the simulation's 60 ticks still sees smooth motion.
   */
  draw(state: State, view: ViewInfo, nowMs: number, alpha?: number): void
  /** After every tick stepped (and every tick a rollback steps again): remember its poses for `alpha`. */
  capture(state: State): void
  /**
   * Answer what the simulation reported: bursts, sounds, floating numbers,
   * banners. The shell passes only events from ticks that will never be
   * re-simulated, each exactly once, in order.
   */
  handleEvents(events: readonly GameEvent[], state: State, view: ViewInfo): void
  /** The world point under a pointer (client coordinates), at the zoom and pan drawn last. */
  worldAt(clientX: number, clientY: number): { x: number; y: number }
  /**
   * Placing moles: where this screen's pointer is over the world, or null
   * when it is not. The mole being placed is shown landing under it, until
   * the placing cursor next moves.
   */
  placeHover(point: { x: number; y: number } | null): void
  /** A new match is starting: drop every effect in flight, and show the whole world again at once. */
  reset(): void
  /**
   * Which view is shown. A 3D view is loaded when first asked for and is
   * shown from the frame it is ready; if this browser cannot draw it, the
   * view goes back to '2d' and `notice` says so.
   */
  view: ViewMode
  /** Zoom and pan. In a 3D view the zoom is the camera's distance. */
  readonly camera: CameraControl
  /** Call from a user gesture, so the browser lets sound start. */
  resumeAudio(): void
  muted: boolean
  /** How loud, 0 to 1 (the player's Volume setting). */
  volume: number
  /** A short sound at the current volume: what the Volume setting sounds like. */
  sampleSound(): void
  dispose(): void
}
