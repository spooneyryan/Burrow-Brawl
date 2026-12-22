// WHAT A PLAN IS WORTH: the match before it, against the copy after it.
//
// Health taken from enemies counts for; the CPU's own counts against, half
// as much again. A mole finished off (blown up, drowned, or left at nothing
// to go at the next pause) is worth a bonus on top, and losing one of its own
// costs more. Winning or losing the match outweighs everything. Fire and
// poison still burning near moles count for what they will do, at a
// discount, since moles can walk out of them.
//
// With kin (`Rules.kin`), a point of a kin's health is worth as much more as
// a kin's health is short of a playing mole's (`worthOf`): with 400 and 100,
// four times. Losing every kin loses the match, so they are the target, and
// their own the thing to keep safe. A team already out counts for nothing.
//
// The goals (`Rules.goal`): a hill point or a truffle is worth POINT, the
// CPU's own for, anybody else's against; a Queen's health is worth QUEEN
// times a mole's, since losing her loses the team. And to draw it toward the
// goal when nothing better is on (`goal`): its moles on the hill and the
// enemy's off it, a mole near the hill; a mole near a truffle it is nearer
// than any enemy, and the earth over such a truffle cleared.
//
// Then two small things that matter when nothing can be hit: the earth over
// each mole (`cover`), since a buried enemy has to be dug out before it can
// be shot, and a buried friend is safe; and, least, where its own mole is
// left standing (`standing`).
//
// This is where the CPU's taste lives. What the next player could do back is
// weighed beside it, in src/cpu/threat.ts and src/cpu/search.ts. Making it
// smarter is mostly making these see more: which enemy to finish first, and
// where the next mole could walk to before it replies.

import {
  CRITTER_R,
  GOAL_HILL,
  GOAL_TRUFFLES,
  PROJ_TRUFFLE,
  FLAME_REACH,
  PHASE_OVER,
  PROJ_CLOUD,
  PROJ_FLAME,
  WEAPONS,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WINNER_DRAW,
  WORLD_W,
  isKin,
  isQueen,
  onHill,
  teamStands,
  type Critter,
  type State,
} from '../sim/index.js'

export const SELF = 1.5
const KILL = 40
export const OWN_KILL = 70
const MATCH = 10_000
/** A hill point or a truffle. */
const POINT = 90
/** A Queen's health, against a mole's. */
const QUEEN = 3
/** A mole of the team on the hill, as the plan leaves it. */
const HILL_STAND = 30
/** Nearness to the hill or to a truffle, at most. */
const NEAR_GOAL = 20
/** Nearness counts from this far in. */
const GOAL_FAR = 900
/** Points per pixel of earth over a truffle. */
const TRUFFLE_COVER = 0.06
const LATER = 0.5
/** Points per pixel of earth taken off an enemy's head, or put back on, and the same for its own. */
export const COVER = 0.08
/** Cover is counted no higher than this above a mole: past it, more earth makes no difference. */
export const COVER_REACH = 240

/** What a point of this critter's health is worth: 1, or more for a kin. */
export function worthOf(state: State, c: Critter): number {
  if (isQueen(state, c)) return QUEEN
  return isKin(c) ? Math.max(1, state.rules.health / Math.max(1, state.rules.kinHealth)) : 1
}

export interface Before {
  hp: number[]
  alive: boolean[]
  /** Per team: still in the match. */
  stands: boolean[]
  hazard: number
  cover: number
  /** Per team: hill points or truffles. */
  score: number[]
  goal: number
}

export function measure(state: State, team: number): Before {
  return {
    hp: state.critters.map((c) => c.hp),
    alive: state.critters.map((c) => c.alive && c.hp > 0 && c.zombie === 0),
    stands: Array.from({ length: state.rules.teams }, (_, t) => teamStands(state, t)),
    hazard: hazard(state, team),
    cover: cover(state, team),
    score: [...state.score],
    goal: goal(state, team),
  }
}

export function judge(before: Before, after: State, team: number, mole: number): number {
  let score = 0
  for (const c of after.critters) {
    const was = before.alive[c.id]!
    if (!was || !before.stands[c.team]) continue
    // A zombie still walking when the rehearsal stops is as good as gone.
    const gone = !c.alive || c.hp <= 0 || c.zombie > 0
    const lost = (before.hp[c.id]! - (gone ? 0 : c.hp)) * worthOf(after, c)
    if (c.team === team) score -= SELF * lost + (gone ? OWN_KILL : 0)
    else score += lost + (gone ? KILL : 0)
  }
  for (let t = 0; t < after.score.length; t += 1) {
    const gained = after.score[t]! - (before.score[t] ?? 0)
    score += t === team ? POINT * gained : -POINT * gained
  }
  score += goal(after, team) - before.goal
  if (after.phase === PHASE_OVER) score += after.winner === team ? MATCH : after.winner === WINNER_DRAW ? -MATCH / 2 : -MATCH
  return score + LATER * (hazard(after, team) - before.hazard) + COVER * (cover(after, team) - before.cover) + standing(after, team, mole)
}

/**
 * Earth over the moles' heads, straight up: on enemies it counts against
 * `team`, on its own for it. So blasting a shaft down to a buried enemy is
 * worth something even when no blast reaches it yet.
 */
function cover(state: State, team: number): number {
  const terrain = state.terrain
  let worth = 0
  for (const c of state.critters) {
    if (!c.alive || c.hp <= 0) continue
    const x = Math.round(c.x)
    if (x < 0 || x >= WORLD_W) continue
    let earth = 0
    const top = Math.max(0, Math.round(c.y - CRITTER_R - COVER_REACH))
    for (let y = Math.round(c.y - CRITTER_R) - 1; y >= top; y -= 1) earth += terrain[y * WORLD_W + x]!
    worth += c.team === team ? earth : -earth
  }
  return worth
}

/**
 * A few points for where the mole is left: within reach of an enemy, so the
 * next turn has a shot, and away from the water's edge. Small on purpose: it
 * only settles plans that are otherwise alike, such as two ways to pass.
 */
function standing(state: State, team: number, id: number): number {
  const mole = state.critters[id]
  if (!mole || !mole.alive || mole.hp <= 0) return 0
  let nearest = Infinity
  for (const c of state.critters) {
    if (c.alive && c.hp > 0 && c.team !== team && teamStands(state, c.team)) nearest = Math.min(nearest, Math.hypot(c.x - mole.x, c.y - mole.y))
  }
  let worth = nearest === Infinity ? 0 : 8 * (1 - Math.min(1, Math.max(0, (nearest - 150) / 900)))
  if (mole.y > state.sea - 40) worth -= 6
  return worth
}

/** How near the team is to its goal, by the small measures the header lists. 0 with no goal. */
function goal(state: State, team: number): number {
  const rules = state.rules
  if (rules.goal === GOAL_HILL) {
    if (state.hillX < 0) return 0
    let worth = 0
    let nearest = Infinity
    for (const c of state.critters) {
      if (!c.alive || c.hp <= 0 || c.zombie > 0 || !teamStands(state, c.team)) continue
      if (onHill(state, c)) worth += c.team === team ? HILL_STAND : -HILL_STAND
      if (c.team === team && !isKin(c)) nearest = Math.min(nearest, Math.hypot(c.x - state.hillX, c.y - state.hillY))
    }
    return worth + (nearest === Infinity ? 0 : nearness(nearest))
  }
  if (rules.goal === GOAL_TRUFFLES) {
    let worth = 0
    for (const p of state.projectiles) {
      if (p.kind !== PROJ_TRUFFLE) continue
      let own = Infinity
      let enemy = Infinity
      for (const c of state.critters) {
        if (!c.alive || c.hp <= 0 || c.zombie > 0 || isKin(c)) continue
        const d = Math.hypot(c.x - p.x, c.y - p.y)
        if (c.team === team) own = Math.min(own, d)
        else if (teamStands(state, c.team)) enemy = Math.min(enemy, d)
      }
      if (own === Infinity || own > enemy) continue
      worth += nearness(own) - TRUFFLE_COVER * earthOver(state, p.x, p.y)
    }
    return worth
  }
  return 0
}

const nearness = (d: number): number => NEAR_GOAL * (1 - Math.min(1, d / GOAL_FAR))

/** Earth straight up from (x, y), at most COVER_REACH of it. */
function earthOver(state: State, x: number, y: number): number {
  const cx = Math.round(x)
  if (cx < 0 || cx >= WORLD_W) return 0
  let earth = 0
  const top = Math.max(0, Math.round(y) - COVER_REACH)
  for (let row = Math.round(y) - 1; row >= top; row -= 1) earth += state.terrain[row * WORLD_W + cx]!
  return earth
}

/**
 * Where the goal is, seen from x: the hill, or the nearest truffle; null
 * when the goal has no place (or none is left).
 */
export function goalX(state: State, x: number): number | null {
  if (state.rules.goal === GOAL_HILL) return state.hillX >= 0 ? state.hillX : null
  if (state.rules.goal !== GOAL_TRUFFLES) return null
  let best: number | null = null
  for (const p of state.projectiles) {
    if (p.kind === PROJ_TRUFFLE && (best === null || Math.abs(p.x - x) < Math.abs(best - x))) best = p.x
  }
  return best
}

/** What the fire and poison lying about will still do, for `team` (positive) or against it. */
function hazard(state: State, team: number): number {
  const rules = state.rules
  const cloudBite = (WEAPONS[WEAPON_POISON]!.damage * rules.damage[WEAPON_POISON]!) / 100
  const flameBite = (WEAPONS[WEAPON_MOLOTOV]!.damage * rules.damage[WEAPON_MOLOTOV]!) / 100
  let worth = 0
  for (const p of state.projectiles) {
    let reach: number
    let bite: number
    if (p.kind === PROJ_CLOUD) {
      reach = rules.poisonRadius + CRITTER_R
      bite = cloudBite * Math.max(0, p.fuse)
    } else if (p.kind === PROJ_FLAME && p.dug > 0) {
      reach = FLAME_REACH + CRITTER_R + 4
      bite = flameBite * Math.max(0, p.fuse)
    } else {
      continue
    }
    for (const c of state.critters) {
      if (!c.alive || c.hp <= 0) continue
      if (Math.hypot(c.x - p.x, c.y - p.y) > reach) continue
      let hurt = c.shield > 0 ? (bite * rules.shieldPercent) / 100 : bite
      hurt = Math.min(hurt, c.hp) * worthOf(state, c)
      worth += c.team === team ? -SELF * hurt : hurt
    }
  }
  return worth
}
