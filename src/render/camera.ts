// THE CAMERA: what the screen shows of the world, and what it follows.
//
// The mechanism is GameBase's `createViewCamera`: a zoom from 1 (the whole
// world) to MAX_ZOOM eased in log space about the pointer, a drag that moves
// the world 1:1, kept inside the world's edges, the view's edges snapped to
// whole device pixels. The display maps the 1600 x 900 world onto the
// letterboxed canvas ("design" space, which is world space at zoom 1), and
// the camera's view is that design space.
//
// What is left here is Burrow Brawl's: WHAT to follow. When zoomed in and left
// alone for the camera's follow pause, the view keeps the action in sight on
// its own (see `followTarget`): the newest shot in flight, a little ahead of
// it; the blast where it came down, for a moment; a digger tunnelling, for a
// while; otherwise the mole in control.
//
// Presentation only, like the rest of this folder: it reads the state and the
// wall clock and writes nothing back. Nothing here allocates per frame.

import { createViewCamera } from '@ccllc/arcade/render'
import {
  MODE_FREE,
  PHASE_FREE,
  PHASE_PLACE,
  PROJ_CLOUD,
  PROJ_CRATE,
  PROJ_DIGGER,
  PROJ_FLAME,
  WORLD_H,
  WORLD_W,
  seatOf,
  type Projectile,
  type State,
} from '../sim/index.js'
import type { CameraControl, ViewInfo } from './api.js'

export const MIN_ZOOM = 1
export const MAX_ZOOM = 4

/** How quickly the view catches up with what it follows, per second. */
const FOLLOW_RATE_MOLE = 3.2
const FOLLOW_RATE_SHOT = 7
/**
 * The dead zone, as a share of the half-view: a target inside it moves the
 * camera not at all, so a mole shuffling about does not drag the world with it.
 */
const DEAD_ZONE_MOLE = 0.3
const DEAD_ZONE_SHOT = 0.12
/** Look this many ticks ahead of a projectile, so the view leads it rather than trailing. */
const SHOT_LEAD_TICKS = 9
/** Seconds the view lingers where the last projectile ended before going back to the mole. */
const SHOT_LINGER = 1.1
/**
 * Seconds the view stays on a digger that is tunnelling before it goes back
 * to the mole in control: a digger is slow, and the player has a turn to play.
 */
const DIGGER_WATCH = 1.6

/** A point in design space, written in place: the input layer reuses one. */
export interface DesignPoint {
  x: number
  y: number
}

export interface Camera extends CameraControl {
  /** Where the view's centre is, in world units. */
  readonly centreX: number
  readonly centreY: number
  /** Ease, follow and clamp. Once a frame, before drawing. */
  update(dt: number, state: State, view: ViewInfo): void
  /**
   * What is worth looking at as of the last `update`, whatever the zoom: the
   * shot in flight, the blast it made, the mole in control. The 3D view's
   * camera follows this. `hasFocus` is false when there is nothing.
   */
  readonly hasFocus: boolean
  readonly focusX: number
  readonly focusY: number
  /**
   * Apply the camera to `ctx`, which must be in design space (the display's
   * own transform). The left and top edges are snapped to whole device pixels
   * so the crisp terrain does not shimmer as the view moves.
   */
  apply(ctx: CanvasRenderingContext2D, devicePerDesign: number): void
  /** The world rectangle in view, for culling: left, top, right, bottom. */
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  /** Multiply the zoom by `factor` at once, keeping the world under design point `from` under design point `to`. Touch pinch. */
  pinch(fromX: number, fromY: number, toX: number, toY: number, factor: number): void
  /** Move the view by a drag of (dx, dy) design pixels: the world moves with the pointer. */
  panBy(dx: number, dy: number): void
  /** A pointer is holding the view (a drag in progress): do not follow. */
  hold(holding: boolean): void
  /** Back to the whole world at once, following on: a new match. */
  snapHome(): void
  /** The view's size, in design pixels: what the pointer gestures map onto. */
  readonly viewWidth: number
  readonly viewHeight: number
}

/**
 * `toDesign` maps client coordinates (a pointer event's clientX/clientY) to
 * design space, writing into `out`.
 */
export function createCamera(toDesign: (clientX: number, clientY: number, out: DesignPoint) => void): Camera {
  const view = createViewCamera({
    viewWidth: WORLD_W,
    viewHeight: WORLD_H,
    worldWidth: WORLD_W,
    worldHeight: WORLD_H,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
  })

  let clock = 0
  // Where the last projectile was, so the view can linger on the blast.
  let shotX = 0
  let shotY = 0
  let shotAt = -Infinity

  const point: DesignPoint = { x: 0, y: 0 }
  /** What `update` hands the view camera to follow; reused every frame. */
  const target = { x: 0, y: 0, rate: 0, deadZone: 0 }

  /** Is there something to follow? Writes it to (fx, fy, rate, deadZone) and says so. */
  let fx = 0
  let fy = 0
  let rate = 0
  let deadZone = 0
  // How long the view has been watching a tunnelling digger without a break.
  let diggerWatched = 0
  // The last `update`'s answer, for the 3D view.
  let hasFocus = false

  /**
   * The projectile worth following, newest first, or -1. A digger lying still
   * underground (taking turns, out of budget) is never worth it; one that is
   * tunnelling is, unless `skipDigging`.
   */
  function pickProjectile(state: State, skipDigging: boolean): number {
    const list = state.projectiles
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const p = list[i]!
      // Fire on the ground and poison clouds stay for turns: not worth following.
      // Nor is a supply crate.
      if (p.kind === PROJ_CLOUD || p.kind === PROJ_CRATE || (p.kind === PROJ_FLAME && p.dug > 0)) continue
      if (p.kind !== PROJ_DIGGER || p.dug <= 0) return i
      if (diggerResting(state, p)) continue
      if (!skipDigging) return i
    }
    return -1
  }

  /** The mole in control, as (fx, fy). Taking turns the active team's; in free-for-all this screen's. */
  function moleTarget(state: State, view: ViewInfo): boolean {
    // Taking turns, the active team's, on either screen: it is the one acting.
    // In free-for-all, this player's online; at one keyboard, the point
    // between every team's.
    const selected = state.selected
    if (!selected) return false
    const free = state.phase === PHASE_FREE
    let sx = 0
    let sy = 0
    let n = 0
    for (let team = 0; team < selected.length; team += 1) {
      if (!free && team !== state.activeTeam) continue
      if (free && view.localSeat !== null && seatOf(team) !== view.localSeat) continue
      const critter = state.critters[selected[team] ?? -1]
      if (!critter || !critter.alive) continue
      sx += critter.x
      sy += critter.y
      n += 1
    }
    if (n === 0) return false
    fx = sx / n
    fy = sy / n
    return true
  }

  function followTarget(state: State, view: ViewInfo, dt: number): boolean {
    if (state.phase === PHASE_PLACE) {
      // Placing moles: the cursor.
      fx = state.cursorX
      fy = state.cursorY
      rate = FOLLOW_RATE_MOLE
      deadZone = DEAD_ZONE_MOLE
      return true
    }
    // The newest thing in flight, a little ahead of where it is. A digger
    // tunnelling is watched for a moment, then the mole in control wins.
    let index = pickProjectile(state, false)
    const p0 = index >= 0 ? state.projectiles[index]! : null
    if (p0 && p0.kind === PROJ_DIGGER && p0.dug > 0) {
      diggerWatched += dt
      if (diggerWatched > DIGGER_WATCH) {
        const other = pickProjectile(state, true)
        if (other >= 0) index = other
        else if (moleTarget(state, view)) {
          rate = FOLLOW_RATE_MOLE
          deadZone = DEAD_ZONE_MOLE
          return true
        }
      }
    } else {
      diggerWatched = 0
    }
    if (index >= 0) {
      const p = state.projectiles[index]!
      const digging = p.kind === PROJ_DIGGER && p.dug > 0
      shotX = p.x
      shotY = p.y
      shotAt = clock
      fx = digging ? p.x : p.x + p.vx * SHOT_LEAD_TICKS
      fy = digging ? p.y : p.y + p.vy * SHOT_LEAD_TICKS
      rate = digging ? FOLLOW_RATE_MOLE : FOLLOW_RATE_SHOT
      deadZone = DEAD_ZONE_SHOT
      return true
    }
    // Where it came down, for a moment: the blast is worth seeing.
    if (clock - shotAt < SHOT_LINGER) {
      fx = shotX
      fy = shotY
      rate = FOLLOW_RATE_SHOT
      deadZone = DEAD_ZONE_SHOT
      return true
    }
    if (!moleTarget(state, view)) return false
    rate = FOLLOW_RATE_MOLE
    deadZone = DEAD_ZONE_MOLE
    return true
  }

  return {
    get zoom() {
      return view.zoom
    },
    get centreX() {
      return view.centreX
    },
    get centreY() {
      return view.centreY
    },
    get left() {
      return view.left
    },
    get top() {
      return view.top
    },
    get right() {
      return view.right
    },
    get bottom() {
      return view.bottom
    },
    get viewWidth() {
      return view.viewWidth
    },
    get viewHeight() {
      return view.viewHeight
    },
    get hasFocus() {
      return hasFocus
    },
    get focusX() {
      return fx
    },
    get focusY() {
      return fy
    },

    zoomBy(factor, clientX, clientY) {
      if (clientX === undefined || clientY === undefined || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
        // About the view's centre: the centre stays and the follow carries on.
        // (A keyboard zoom is not a pan, so it does not suspend following.)
        view.zoomBy(factor)
        return
      }
      toDesign(clientX, clientY, point)
      view.zoomBy(factor, point.x, point.y)
    },

    reset() {
      view.reset()
    },

    snapHome() {
      view.reset()
      view.snapTo(WORLD_W / 2, WORLD_H / 2, MIN_ZOOM)
      shotAt = -Infinity
      diggerWatched = 0
    },

    pinch: (fromX, fromY, toX, toY, factor) => view.pinch(fromX, fromY, toX, toY, factor),
    panBy: (dx, dy) => view.panBy(dx, dy),
    hold: (holding) => view.hold(holding),

    update(dt, state, info) {
      clock += dt
      hasFocus = followTarget(state, info, dt)
      // At the whole world there is nothing to follow: the view is pinned.
      if (view.following && view.zoomTarget > MIN_ZOOM && hasFocus) {
        target.x = fx
        target.y = fy
        target.rate = rate
        target.deadZone = deadZone
        view.update(dt, target)
        return
      }
      // Not following, but still note where the shot is, so the linger is right later.
      const index = pickProjectile(state, false)
      if (index >= 0) {
        const p = state.projectiles[index]!
        shotX = p.x
        shotY = p.y
        shotAt = clock
      }
      view.update(dt, null)
    },

    apply(ctx, devicePerDesign) {
      view.apply(ctx, devicePerDesign)
    },
  }
}

/**
 * A digger lying still underground, waiting for the next turn: taking turns,
 * with no budget left this turn. In free-for-all a digger never rests.
 */
export function diggerResting(state: State, p: Projectile): boolean {
  return p.kind === PROJ_DIGGER && p.dug > 0 && p.budget <= 0 && state.rules.mode !== MODE_FREE && state.phase !== PHASE_FREE
}
