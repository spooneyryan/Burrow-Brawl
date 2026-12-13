// THE CAMERA: how much of the world the screen shows, and where.
//
// The display maps the 1600 x 900 world onto the letterboxed canvas ("design"
// space, which is world space at zoom 1). The camera sits between the two: a
// zoom from 1 (the whole world, the minimum) to MAX_ZOOM, and a centre, both
// in world units. A design point d sees the world point
//
//     w = centre + (d - designCentre) / zoom
//
// and the view is clamped so it never shows past the world's edges, which at
// zoom 1 pins the centre to the world's own.
//
// Zoom eases (in log space, so doubling and halving feel alike) toward a
// target; a zoom asked for about a point holds the world point under it in
// place for the whole ease. Panning is direct: a drag moves the world with the
// pointer, 1:1. When zoomed in and left alone for FOLLOW_PAUSE seconds, the
// camera keeps the action in view on its own (see `followTarget`).
//
// Presentation only, like the rest of this folder: it reads the state and the
// wall clock and writes nothing back. Nothing here allocates per frame.

import {
  MODE_FREE,
  PHASE_FREE,
  PROJ_CLOUD,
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

/** Zoom eases at this rate per second: about 95% of the way in 190 ms. */
const ZOOM_RATE = 16
/** Seconds after the last manual pan or zoom before the camera follows again. */
const FOLLOW_PAUSE = 3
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

const HALF_W = WORLD_W / 2
const HALF_H = WORLD_H / 2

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
}

/**
 * `toDesign` maps client coordinates (a pointer event's clientX/clientY) to
 * design space, writing into `out`.
 */
export function createCamera(toDesign: (clientX: number, clientY: number, out: DesignPoint) => void): Camera {
  let zoom = 1
  let zoomTarget = 1
  let cx = HALF_W
  let cy = HALF_H
  // The ease's fixed point: the world point (aw) that stays under design point (ad).
  let anchored = false
  let awx = 0
  let awy = 0
  let adx = 0
  let ady = 0

  let clock = 0
  let manualAt = -Infinity
  let holding = false
  // Where the last projectile was, so the view can linger on the blast.
  let shotX = 0
  let shotY = 0
  let shotAt = -Infinity

  // The snapped view, as applied.
  let left = 0
  let top = 0

  const point: DesignPoint = { x: 0, y: 0 }

  function clampZoom(z: number): number {
    return z < MIN_ZOOM ? MIN_ZOOM : z > MAX_ZOOM ? MAX_ZOOM : Number.isFinite(z) ? z : MIN_ZOOM
  }

  function clampCentre(): void {
    const hw = HALF_W / zoom
    const hh = HALF_H / zoom
    cx = cx < hw ? hw : cx > WORLD_W - hw ? WORLD_W - hw : cx
    cy = cy < hh ? hh : cy > WORLD_H - hh ? WORLD_H - hh : cy
    if (!Number.isFinite(cx)) cx = HALF_W
    if (!Number.isFinite(cy)) cy = HALF_H
  }

  /** Is there something to follow? Writes it to (fx, fy, rate, deadZone) and says so. */
  let fx = 0
  let fy = 0
  let rate = 0
  let deadZone = 0
  // How long the view has been watching a tunnelling digger without a break.
  let diggerWatched = 0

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
      if (p.kind === PROJ_CLOUD || (p.kind === PROJ_FLAME && p.dug > 0)) continue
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

  function worldAtDesign(dx: number, dy: number, out: DesignPoint): void {
    out.x = cx + (dx - HALF_W) / zoom
    out.y = cy + (dy - HALF_H) / zoom
  }

  const camera: Camera = {
    get zoom() {
      return zoom
    },
    get centreX() {
      return cx
    },
    get centreY() {
      return cy
    },
    get left() {
      return left
    },
    get top() {
      return top
    },
    get right() {
      return left + WORLD_W / zoom
    },
    get bottom() {
      return top + WORLD_H / zoom
    },

    zoomBy(factor, clientX, clientY) {
      if (!(factor > 0) || !Number.isFinite(factor)) return
      const next = clampZoom(zoomTarget * factor)
      if (clientX === undefined || clientY === undefined || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
        // About the view's centre: the centre stays and the follow carries on.
        // (A keyboard zoom is not a pan, so it does not suspend following.)
        anchored = false
        zoomTarget = next
        return
      }
      toDesign(clientX, clientY, point)
      // The world point under the pointer now, at the zoom being shown now.
      worldAtDesign(point.x, point.y, point)
      const wx = point.x
      const wy = point.y
      toDesign(clientX, clientY, point)
      anchored = true
      awx = wx
      awy = wy
      adx = point.x
      ady = point.y
      zoomTarget = next
      manualAt = clock
    },

    reset() {
      zoomTarget = MIN_ZOOM
      anchored = false
      manualAt = -Infinity
    },

    snapHome() {
      zoom = zoomTarget = MIN_ZOOM
      anchored = false
      manualAt = -Infinity
      holding = false
      shotAt = -Infinity
      diggerWatched = 0
      cx = HALF_W
      cy = HALF_H
      left = 0
      top = 0
    },

    pinch(fromX, fromY, toX, toY, factor) {
      worldAtDesign(fromX, fromY, point)
      const wx = point.x
      const wy = point.y
      zoom = zoomTarget = clampZoom(zoom * (factor > 0 && Number.isFinite(factor) ? factor : 1))
      anchored = false
      cx = wx - (toX - HALF_W) / zoom
      cy = wy - (toY - HALF_H) / zoom
      clampCentre()
      manualAt = clock
    },

    panBy(dx, dy) {
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return
      if (anchored) {
        // Mid-ease: drag the fixed point along with the pointer instead.
        adx += dx
        ady += dy
      } else {
        cx -= dx / zoom
        cy -= dy / zoom
        clampCentre()
      }
      manualAt = clock
    },

    hold(value) {
      holding = value
      manualAt = clock
    },

    update(dt, state, view) {
      clock += dt
      if (zoom !== zoomTarget) {
        const k = 1 - Math.exp(-dt * ZOOM_RATE)
        zoom = Math.exp(Math.log(zoom) + (Math.log(zoomTarget) - Math.log(zoom)) * k)
        if (Math.abs(zoom - zoomTarget) < zoomTarget * 0.001) zoom = zoomTarget
      }
      if (anchored) {
        cx = awx - (adx - HALF_W) / zoom
        cy = awy - (ady - HALF_H) / zoom
        if (zoom === zoomTarget) anchored = false
      } else if (!holding && zoomTarget > MIN_ZOOM && clock - manualAt >= FOLLOW_PAUSE && followTarget(state, view, dt)) {
        // Move only as far as brings the target inside the dead zone, and ease there.
        const zx = (HALF_W / zoom) * deadZone
        const zy = (HALF_H / zoom) * deadZone
        const wantX = fx > cx + zx ? fx - zx : fx < cx - zx ? fx + zx : cx
        const wantY = fy > cy + zy ? fy - zy : fy < cy - zy ? fy + zy : cy
        const k = 1 - Math.exp(-dt * rate)
        cx += (wantX - cx) * k
        cy += (wantY - cy) * k
      } else {
        // Not following, but still note where the shot is, so the linger is right later.
        const index = pickProjectile(state, false)
        if (index >= 0) {
          const p = state.projectiles[index]!
          shotX = p.x
          shotY = p.y
          shotAt = clock
        }
      }
      clampCentre()
    },

    apply(ctx, devicePerDesign) {
      // Device pixels per world pixel; whole ones of those make the snap.
      const px = devicePerDesign * zoom
      left = cx - HALF_W / zoom
      top = cy - HALF_H / zoom
      if (px > 0 && Number.isFinite(px)) {
        left = Math.round(left * px) / px
        top = Math.round(top * px) / px
      }
      if (zoom !== 1) ctx.scale(zoom, zoom)
      if (left !== 0 || top !== 0) ctx.translate(-left, -top)
    },
  }
  return camera
}

/**
 * A digger lying still underground, waiting for the next turn: taking turns,
 * with no budget left this turn. In free-for-all a digger never rests.
 */
export function diggerResting(state: State, p: Projectile): boolean {
  return p.kind === PROJ_DIGGER && p.dug > 0 && p.budget <= 0 && state.rules.mode !== MODE_FREE && state.phase !== PHASE_FREE
}
