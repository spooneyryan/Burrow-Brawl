// THE CPU'S HANDS: what it presses, tick by tick.
//
// A plan is not a list of keys worked out in advance. It is a little
// controller (a Policy) that looks at the match each tick and presses what a
// player would: choose the weapon, turn round, hold up until the aim is right,
// hold fire for so long, let go. The search runs it in a copy of the match and
// RECORDS what it pressed (`rehearse`); the real turn then replays the
// recording. The simulation is deterministic, so the replay does exactly what
// the rehearsal did.
//
// Being a controller is what lets a plan answer what happens during it: the
// shotgun's second shot is aimed at where the first one threw its target, and
// a roller is set off when it reaches somebody, not after a guessed delay.

import {
  AIM_MAX,
  AIM_MIN,
  AIM_SLOW_STEP,
  AIM_FAST_STEP,
  AIM_SLOW_TICKS,
  BIT_DOWN,
  BIT_FIRE,
  BIT_FLIP,
  BIT_JUMP,
  BIT_LEFT,
  BIT_RIGHT,
  BIT_UP,
  CRITTER_R,
  PHASE_OVER,
  PHASE_RETREAT,
  PHASE_TURN,
  PROJ_CLOUD,
  PROJ_CRATE,
  PROJ_TRUFFLE,
  PROJ_DIGBOMB,
  PROJ_DIGGER,
  PROJ_FLAME,
  PROJ_ROLLER,
  TPS,
  WEAPONS,
  WEAPON_SHIELD,
  packInput,
  seatOf,
  settableFuse,
  step,
  type Critter,
  type Input,
  type State,
} from '../sim/index.js'

/** A policy returns this when it has nothing more to press. */
export const DONE = -1

/** One tick of a plan: the input to send, or DONE. */
export type Policy = (state: State) => Input | typeof DONE

const FIRE = 1 << BIT_FIRE
const bit = (b: number): Input => 1 << b
const choose = (weapon: number): Input => packInput({ left: false, right: false, up: false, down: false, jump: false, flip: false, fire: false, weapon })
const setFuse = (seconds: number): Input =>
  packInput({ left: false, right: false, up: false, down: false, jump: false, flip: false, fire: false, weapon: -1, fuse: seconds })

/** The mole whose turn it is. */
export function moleOf(state: State): Critter | null {
  return state.critters[state.activeCritter] ?? null
}

const firing = (state: State, team: number): boolean => ((state.prevInput[seatOf(team)] ?? 0) & FIRE) !== 0

/**
 * Steer the aim to `target` (degrees, in half-degree steps). The aim creeps
 * half a degree a tick for the first AIM_SLOW_TICKS of a hold, then sweeps a
 * degree and a half; letting go starts the creep again. So: sweep while the
 * sweep cannot overshoot, let go for a tick, creep the rest. 0 when it is there.
 */
function steerAim(state: State, team: number, mole: Critter, target: number): Input {
  const diff = target - mole.aim
  if (diff === 0) return 0
  const next = state.aimHold[team]! < AIM_SLOW_TICKS ? AIM_SLOW_STEP : AIM_FAST_STEP
  if (next > Math.abs(diff)) return 0
  return diff > 0 ? bit(BIT_UP) : bit(BIT_DOWN)
}

/** The aim, in the half-degree steps the simulation keeps, that points from a mole at a spot. */
export function aimAt(fromX: number, fromY: number, toX: number, toY: number): { facing: number; aim: number } {
  const dx = toX - fromX
  const facing = dx < 0 ? -1 : 1
  const degrees = (Math.atan2(fromY - toY, Math.abs(dx)) * 180) / Math.PI
  return { facing, aim: clampAim(Math.round(degrees * 2) / 2) }
}

export const clampAim = (aim: number): number => Math.min(AIM_MAX, Math.max(AIM_MIN, aim))

export interface ShotPlan {
  weapon: number
  facing: number
  /** Degrees, a multiple of 0.5. Unused by the roller. */
  aim: number
  /** A thrown weapon: ticks fire is held, 1 to the rules' chargeTicks. */
  charge: number
  /** The shotgun: the critter its second shot is aimed at again, or -1 to fire it the same way. */
  retarget: number
  /** The roller: set it off once an enemy is this close to it. */
  trigger: number
  /** Raise the shield first. */
  shield: boolean
  /** A grenade or cluster: seconds to set its fuse to first, or 0 to throw it as set. */
  fuse: number
}

export const shotPlan = (plan: Partial<ShotPlan> & { weapon: number }): ShotPlan => ({
  facing: 1,
  aim: 0,
  charge: 1,
  retarget: -1,
  trigger: 18,
  shield: false,
  fuse: 0,
  ...plan,
})

/**
 * Fire one weapon as `plan` says, from wherever the mole stands. DONE once
 * the shot is away (and a roller set off, and both shotgun shots fired), or
 * when the turn is lost before it can be.
 */
export function shoot(team: number, plan: ShotPlan): Policy {
  const weapon = WEAPONS[plan.weapon]!
  let stage = plan.shield ? 0 : 1
  let tries = 0
  let facing = plan.facing
  let aim = plan.aim
  let shotsFired = 0
  let rollerSet = false
  return (state) => {
    if (state.phase === PHASE_OVER) return DONE
    const mole = moleOf(state)
    if (!mole || !mole.alive) return DONE
    // The roller: once set, nothing but setting it off, whatever the phase.
    if (rollerSet) {
      const roller = state.projectiles.find((p) => p.kind === PROJ_ROLLER && p.team === team)
      if (!roller) return DONE
      if (firing(state, team)) return 0
      return rollerShouldGo(state, team, roller.x, roller.y, plan.trigger) ? FIRE : 0
    }
    if (state.phase !== PHASE_TURN) return DONE
    // In the air nothing answers; wait until it lands.
    if (!mole.grounded) return 0

    for (;;) {
      if (stage === 0) {
        // The shield: chosen and raised in one press; it costs no shot.
        if (mole.shield > 0 || state.ammo[team]![WEAPON_SHIELD] === 0) {
          stage = 1
          continue
        }
        if (firing(state, team)) return 0
        if (++tries > 4) {
          stage = 1
          continue
        }
        return choose(WEAPON_SHIELD) | FIRE
      }
      if (stage === 1) {
        if (state.weapon[team] === plan.weapon) {
          stage = 2
          tries = 0
          continue
        }
        if (state.ammo[team]![plan.weapon] === 0 || ++tries > 4) return DONE
        return choose(plan.weapon)
      }
      if (stage === 2) {
        if (plan.fuse > 0 && settableFuse(plan.weapon) && state.fuse[team]![plan.weapon] !== plan.fuse * TPS) {
          if (++tries > 4) return DONE
          return setFuse(plan.fuse)
        }
        if (mole.facing === facing) {
          stage = 3
          continue
        }
        return bit(facing < 0 ? BIT_LEFT : BIT_RIGHT)
      }
      if (stage === 3) {
        if (weapon.kind === 'roll') {
          stage = 4
          continue
        }
        const press = steerAim(state, team, mole, aim)
        if (press !== 0) return press
        if (mole.aim !== aim) return 0 // letting go for a tick, to creep
        stage = 4
        continue
      }
      // stage 4: fire.
      if (weapon.kind === 'launch') {
        const charge = state.charge[team]!
        if (charge === 0) return firing(state, team) ? 0 : FIRE
        if (charge < plan.charge) return FIRE
        return DONE // let go: it is thrown this tick
      }
      if (weapon.kind === 'roll') {
        if (firing(state, team)) return 0
        rollerSet = true
        return FIRE
      }
      // The shotgun (or anything fired by a press): two shots, the cooldown between.
      if (state.shotsLeft[team]! <= 0) return DONE
      if (firing(state, team) || state.cooldown[team]! > 0) return 0
      if (shotsFired > 0 && plan.retarget >= 0) {
        const target = state.critters[plan.retarget]
        if (target && target.alive) {
          if (!target.grounded) return 0
          const next = aimAt(mole.x, mole.y, target.x, target.y)
          if (next.facing !== facing || next.aim !== aim) {
            facing = next.facing
            aim = next.aim
            stage = 2
            continue
          }
        }
      }
      shotsFired += 1
      return FIRE
    }
  }
}

/** Set a roller off now? When an enemy is close to it and none of its own team is. */
function rollerShouldGo(state: State, team: number, x: number, y: number, trigger: number): boolean {
  let near = false
  for (const c of state.critters) {
    if (!c.alive) continue
    const d = Math.hypot(c.x - x, c.y - y)
    if (c.team === team) {
      if (d < 50) return false
    } else if (d <= trigger + CRITTER_R) near = true
  }
  return near
}

/** Walk one way for `ticks`, then wait to come to rest. DONE once standing. */
export function walkFor(dir: number, ticks: number): Policy {
  let walked = 0
  let rested = 0
  return (state) => {
    const mole = moleOf(state)
    if (!mole || !mole.alive || state.phase !== PHASE_TURN) return DONE
    if (walked < ticks && mole.grounded) {
      walked += 1
      return bit(dir < 0 ? BIT_LEFT : BIT_RIGHT)
    }
    walked = ticks
    if (!mole.grounded) {
      rested = 0
      return 0
    }
    return ++rested >= 2 ? DONE : 0
  }
}

/** Turn to `dir` and jump (or flip backwards), then wait to land. */
export function leapTo(dir: number, flip: boolean): Policy {
  let jumped = false
  let rested = 0
  return (state) => {
    const mole = moleOf(state)
    if (!mole || !mole.alive || state.phase !== PHASE_TURN) return DONE
    if (!jumped) {
      if (!mole.grounded) return 0
      if (mole.facing !== dir) return bit(dir < 0 ? BIT_LEFT : BIT_RIGHT)
      jumped = true
      return bit(flip ? BIT_FLIP : BIT_JUMP)
    }
    if (!mole.grounded) {
      rested = 0
      return 0
    }
    return ++rested >= 2 ? DONE : 0
  }
}

/**
 * After the shot, in the seconds the rules give to get away: walk one way for
 * `ticks`, or jump (`leap` 1) or flip backwards (`leap` 2) that way. Waits
 * for the shot to go first (a thrown weapon is let go on the tick after its
 * plan ends). DONE once standing again, or when the retreat is over.
 */
export function retreat(dir: number, ticks: number, leap: 0 | 1 | 2): Policy {
  let waited = 0
  let moved = 0
  let jumped = false
  let rested = 0
  return (state) => {
    const mole = moleOf(state)
    if (!mole || !mole.alive || mole.hp <= 0) return DONE
    if (state.phase === PHASE_TURN) return ++waited > 30 ? DONE : 0
    if (state.phase !== PHASE_RETREAT) return DONE
    if (leap > 0 && !jumped) {
      if (!mole.grounded) return 0
      // A flip goes backwards: face away from where it is going.
      const face = leap === 2 ? -dir : dir
      if (mole.facing !== face) return bit(face < 0 ? BIT_LEFT : BIT_RIGHT)
      jumped = true
      return bit(leap === 2 ? BIT_FLIP : BIT_JUMP)
    }
    if (leap === 0 && moved < ticks && mole.grounded) {
      moved += 1
      return bit(dir < 0 ? BIT_LEFT : BIT_RIGHT)
    }
    moved = ticks
    if (!mole.grounded) {
      rested = 0
      return 0
    }
    return ++rested >= 2 ? DONE : 0
  }
}

/** Replay recorded inputs from `from` on, as the real turn would: the acting team's seat fed, the other nothing. */
export function feed(state: State, team: number, inputs: readonly Input[], from = 0): void {
  const seat = seatOf(team)
  const pair: Input[] = [0, 0]
  for (let i = from; i < inputs.length; i += 1) {
    pair[seat] = inputs[i]!
    pair[1 - seat] = 0
    step(state, pair)
    state.events.length = 0
    if (state.phase === PHASE_OVER) return
  }
}

/**
 * Run a policy in a copy of the match and record what it pressed. Only the
 * acting team's seat is fed; the other gets nothing, which is what the real
 * turn feeds it too (src/cpu/pilot.ts).
 */
export function rehearse(state: State, team: number, policy: Policy, limit: number, into: Input[] = []): Input[] {
  const seat = seatOf(team)
  const pair: Input[] = [0, 0]
  for (let t = 0; t < limit; t += 1) {
    const input = policy(state)
    if (input === DONE) break
    pair[seat] = input
    pair[1 - seat] = 0
    step(state, pair)
    into.push(input)
    state.events.length = 0
    if (state.phase === PHASE_OVER) break
  }
  return into
}

/**
 * After the plan: let the copy play out to the next turn, so what the shot
 * set in motion (falls, drownings, the fallen's own bangs, poison at the
 * turn's end) is all counted. Once everything lies still the rest of the
 * retreat is skipped, in the copy only: standing still for it changes nothing.
 */
export function playOut(state: State, limit: number, turns = 1, team = -1): void {
  const turn = state.turnNumber
  const pair: Input[] = [0, 0]
  for (let t = 0; t < limit; t += 1) {
    if (state.phase === PHASE_OVER) return
    if (state.turnNumber !== turn && state.phase === PHASE_TURN) {
      // Further on, for a digger: until it is spent or the turns are up.
      // Everybody stands still meanwhile, which they will not, so whatever it
      // finds that far ahead is taken with a pinch of salt (src/cpu/search.ts).
      if (state.turnNumber - turn >= turns || !digging(state, team)) return
    }
    if (still(state)) {
      if (state.phase === PHASE_RETREAT || state.phase === PHASE_TURN) state.turnTicks = 1
      // The pause between turns, likewise: only the fallen's bangs come of it.
      else if (state.settleTicks < state.rules.turnPause - 1) state.settleTicks = state.rules.turnPause - 1
    }
    step(state, pair)
    state.events.length = 0
  }
}

/** A digger of `team`'s still underground, or the cluster it is about to become. */
export function digging(state: State, team: number): boolean {
  return state.projectiles.some((p) => p.team === team && (p.kind === PROJ_DIGGER || p.kind === PROJ_DIGBOMB))
}

/** Nothing flying, falling or rolling. */
export function still(state: State): boolean {
  for (const p of state.projectiles) {
    if (p.kind === PROJ_CLOUD || p.kind === PROJ_CRATE || p.kind === PROJ_TRUFFLE) continue
    if (p.kind === PROJ_FLAME && p.dug > 0) continue
    if (p.kind === PROJ_DIGGER && p.dug > 0 && p.budget <= 0) continue
    return false
  }
  for (const c of state.critters) if (c.alive && (!c.grounded || c.zombie > 0)) return false
  return true
}
