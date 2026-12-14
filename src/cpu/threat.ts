// THE THREAT: what the next player could do back.
//
// A plan is rehearsed up to the start of the next turn, so the copy then
// holds exactly what the next player will face: whose mole it is, where
// everyone stands, the land, even the wind already drawn for that turn. From
// there this sweeps that mole's throws with the quick guess (src/cpu/flight.ts)
// and its shotgun along every clear line, and returns the worst any of them
// would do to `team`, in the judge's points (src/cpu/judge.ts). The search
// takes a share of it off a plan's score (src/cpu/search.ts), so a shot that
// leaves its own mole or kin open to a killing reply is worth less than one
// that does not.
//
// Only from where that mole stands, and only what is thrown or fired: a guess
// at the danger, coarse on purpose, since it runs for every plan worth
// keeping. It is never believed as the rehearsal is; it only weighs.

import {
  CRITTER_R,
  PHASE_TURN,
  SHOTGUN_RANGE,
  WATER_Y,
  WEAPONS,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WEAPON_SHOTGUN,
  WORLD_W,
  solidAt,
  teamStands,
  settableFuse,
  type State,
} from '../sim/index.js'
import { guessFlight, guessFuses, guessHarm, harmTo } from './flight.js'

const AIM_LOW = -40
const AIM_HIGH = 88
const AIM_STEP = 8
/** Powers swept, as fractions of full. */
const POWERS = [0.25, 0.4, 0.55, 0.7, 0.85, 1]

/** The worst the next player could do to `team` from this state, in points. 0 when nobody is about to play. */
export function threatAfter(state: State, team: number): number {
  if (state.phase !== PHASE_TURN) return 0
  const them = state.activeTeam
  const mover = state.critters[state.activeCritter]
  if (them === team || !mover || !mover.alive || !teamStands(state, team)) return 0
  const ammo = state.ammo[them]!
  const throws = WEAPONS.filter((w) => w.kind === 'launch' && ammo[w.id] !== 0 && w.id !== WEAPON_POISON).map((w) => w.id)
  const poison = ammo[WEAPON_POISON] !== 0
  if (poison && !throws.includes(WEAPON_MOLOTOV)) throws.push(WEAPON_POISON)
  let worst = 0
  for (const facing of [1, -1]) {
    for (let aim = AIM_LOW; aim <= AIM_HIGH; aim += AIM_STEP) {
      for (const power of POWERS) {
        for (const w of throws) {
          if (settableFuse(w)) {
            // Whatever fuse they set.
            for (const land of guessFuses(state, them, mover.x, mover.y, w, facing, aim, power)) {
              if (land.lost) continue
              const harm = guessHarm(state, team, w, land.x, land.y)
              if (harm > worst) worst = harm
            }
            continue
          }
          const land = guessFlight(state, mover.x, mover.y, w, facing, aim, power)
          if (land.lost) continue
          let harm = guessHarm(state, team, w, land.x, land.y)
          // A molotov and a poison bomb fly alike.
          if (w === WEAPON_MOLOTOV && poison) harm = Math.max(harm, guessHarm(state, team, WEAPON_POISON, land.x, land.y))
          if (harm > worst) worst = harm
        }
      }
    }
  }
  if (ammo[WEAPON_SHOTGUN] !== 0) worst = Math.max(worst, shotgunThreat(state, team, mover.x, mover.y, mover.id))
  return worst
}

/** The shotgun at each of `team`'s moles it has a clear line to: every shot it gets, at one. */
function shotgunThreat(state: State, team: number, x: number, y: number, self: number): number {
  const rules = state.rules
  const weapon = WEAPONS[WEAPON_SHOTGUN]!
  const hurt = ((weapon.damage * rules.damage[WEAPON_SHOTGUN]!) / 100) * Math.max(1, rules.shotgunShots)
  let worst = 0
  for (const c of state.critters) {
    if (c.team !== team || !c.alive || c.hp <= 0) continue
    const dx = c.x - x
    const dy = c.y - y
    const d = Math.hypot(dx, dy)
    if (d > SHOTGUN_RANGE + CRITTER_R || d < 1) continue
    if (clearLine(state, x, y, c.x, c.y, d, self, c.id)) worst = Math.max(worst, harmTo(state, c, hurt))
  }
  return worst
}

/** Nothing solid, and nobody else, on the straight line between two moles. */
function clearLine(state: State, x0: number, y0: number, x1: number, y1: number, d: number, from: number, to: number): boolean {
  const ux = (x1 - x0) / d
  const uy = (y1 - y0) / d
  for (let s = CRITTER_R + 2; s < d - CRITTER_R; s += 2) {
    const x = x0 + ux * s
    const y = y0 + uy * s
    if (x < 0 || x >= WORLD_W || y >= WATER_Y) return false
    if (solidAt(state.terrain, Math.round(x), Math.round(y))) return false
  }
  for (const c of state.critters) {
    if (!c.alive || c.id === from || c.id === to) continue
    // Distance from the line segment.
    const t = (c.x - x0) * ux + (c.y - y0) * uy
    if (t <= 0 || t >= d) continue
    const px = x0 + ux * t - c.x
    const py = y0 + uy * t - c.y
    if (px * px + py * py < CRITTER_R * CRITTER_R) return false
  }
  return true
}
