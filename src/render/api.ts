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
  /** The team this screen plays, or null when both teams share this keyboard. */
  localTeam: number | null
  /** True in a networked match. */
  online: boolean
  /** Display name per team index. */
  teamNames: readonly string[]
}

export interface RendererOptions {
  /** The game canvas. The renderer sizes it (letterboxed to WORLD_W x WORLD_H). */
  canvas: HTMLCanvasElement
  /** An element laid exactly over the canvas, for the HUD. */
  hud: HTMLElement
}

export interface Renderer {
  /**
   * Draw one frame of `state`. Called every animation frame, whether or not a
   * tick was stepped. `nowMs` is a wall clock (performance.now) for effects.
   */
  draw(state: State, view: ViewInfo, nowMs: number): void
  /**
   * Answer what the simulation reported: bursts, sounds, floating numbers,
   * banners. The shell passes only events from ticks that will never be
   * re-simulated, each exactly once, in order.
   */
  handleEvents(events: readonly GameEvent[], state: State, view: ViewInfo): void
  /** A new match is starting: drop every effect in flight. */
  reset(): void
  /** Call from a user gesture, so the browser lets sound start. */
  resumeAudio(): void
  muted: boolean
  dispose(): void
}
