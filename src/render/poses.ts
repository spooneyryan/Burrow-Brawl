// POSES BETWEEN TICKS. The simulation steps 60 times a second; a screen that
// draws 90 or 120 frames would show each pose two or three times and the
// moles would judder. So every tick's poses (where each mole and each shot
// is) are kept, and a frame draws `alpha` of the way from the tick before to
// the newest, alpha being how far the clock has got into the next tick.
//
// Drawing only: the simulation never sees a blended pose. Online, `capture`
// runs in the session's step hook, which a rollback re-runs for every
// corrected tick, so the buffer holds the corrected poses (GameBase
// docs/INTEGRATION.md, "coop.alpha").

import type { State } from '../sim/index.js'

/** A move this long in one tick is a jump (a respawn, a teleport), not motion: drawn where it lands. */
const JUMP = 48
/** Ticks kept: enough for the one before the newest, with room for a rollback's re-run. */
const KEPT = 8

interface Pose {
  critterX: number[]
  critterY: number[]
  shotKind: number[]
  shotX: number[]
  shotY: number[]
}

export interface PoseBuffer {
  /** After a tick is stepped: the poses at `state.tick`. */
  capture(state: State): void
  /** `state` drawn `alpha` (0 to 1) of the way from the tick before; `state` itself when that cannot be done. */
  blend(state: State, alpha: number): State
  reset(): void
}

const mix = (from: number, to: number, alpha: number): number =>
  Math.abs(to - from) > JUMP ? to : from + (to - from) * alpha

export function createPoseBuffer(): PoseBuffer {
  const poses = new Map<number, Pose>()

  return {
    capture(state) {
      const pose: Pose = { critterX: [], critterY: [], shotKind: [], shotX: [], shotY: [] }
      for (const c of state.critters) {
        pose.critterX.push(c.x)
        pose.critterY.push(c.y)
      }
      for (const p of state.projectiles) {
        pose.shotKind.push(p.kind)
        pose.shotX.push(p.x)
        pose.shotY.push(p.y)
      }
      poses.set(state.tick, pose)
      poses.delete(state.tick - KEPT)
      // A rollback steps to the same ticks again; anything newer is stale.
      for (const tick of poses.keys()) if (tick > state.tick) poses.delete(tick)
    },

    blend(state, alpha) {
      const before = poses.get(state.tick - 1)
      const now = poses.get(state.tick)
      if (!before || !now || !(alpha < 1)) return state
      const t = Math.max(0, alpha)
      // Only when the newest pose is this state's: a state changed since its
      // capture (a match just built) is drawn as it is.
      const critters =
        before.critterX.length === state.critters.length
          ? state.critters.map((c, i) =>
              c.x === now.critterX[i] && c.y === now.critterY[i]
                ? { ...c, x: mix(before.critterX[i]!, c.x, t), y: mix(before.critterY[i]!, c.y, t) }
                : c,
            )
          : state.critters
      // Shots come and go; one is blended only when the slot held the same
      // kind of shot a tick ago (a cluster's bomblets are new, and drawn new).
      const projectiles = state.projectiles.map((p, i) =>
        before.shotKind[i] === p.kind && p.x === now.shotX[i] && p.y === now.shotY[i]
          ? { ...p, x: mix(before.shotX[i]!, p.x, t), y: mix(before.shotY[i]!, p.y, t) }
          : p,
      )
      return { ...state, critters, projectiles }
    },

    reset() {
      poses.clear()
    },
  }
}
