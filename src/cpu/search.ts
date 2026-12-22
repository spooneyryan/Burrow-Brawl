// THE CPU'S THINKING: try shots in a copy of the match, keep the best.
//
// It works in passes, each better than the last, so it can be stopped at any
// moment and still have something good to do (`run` takes a time slice;
// `decide` picks):
//
//   1. From where the mole stands: the shotgun at each enemy it can see, and a
//      coarse sweep of rockets, the best few rehearsed. A plan within a few
//      milliseconds.
//   2. The full sweep of every thrown weapon it carries (the quick guess in
//      src/cpu/flight.ts), each weapon's best throws rehearsed; then the
//      roller, set off when it reaches somebody, and the digger, aimed at
//      the nearest enemies and followed turns ahead.
//   3. Nudging: the best plans' aim and power moved a step each way and
//      rehearsed again, a few rounds.
//   4. Somewhere else to stand: walks and jumps either way, each rehearsed,
//      and a lighter search from each.
//   5. Still nothing worth firing at: a long walk toward the enemy, to pass
//      (or shoot) from there.
//
// And after pass 3, and again at the end, a look at what comes back
// (`check`): the best plans are played on to the next turn and the next
// player's best reply from there is guessed (src/cpu/threat.ts); a share of
// it comes off the score. At the end the best two are tried again with each
// way of getting away in the seconds after the shot (walks, jumps and flips),
// each rehearsed and checked the same way. Once anything has been checked,
// only checked plans are played. Past a share of its budget it looks no
// further afield (passes 4 and 5), so the end is reached in time.
//
// A rehearsal is exact (src/cpu/policy.ts), so a plan's score is what will
// really happen, up to what the next turn brings. The level (src/cpu/levels.ts)
// sets how far it gets, and how much its hands then wander from the plan.

import {
  FUSE_CHOICES,
  PHASE_TURN,
  WEAPONS,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WEAPON_ROCKET,
  WEAPON_SHIELD,
  WEAPON_SHOTGUN,
  settableFuse,
  snapshot,
  restore,
  teamStands,
  type Input,
  type Snap,
  type State,
} from '../sim/index.js'
import { cloneState } from './clone.js'
import { guessFlight, guessFuses, guessWorth } from './flight.js'
import { goalX, judge, measure, type Before } from './judge.js'
import { levelOf, type Level } from './levels.js'
import {
  aimAt,
  clampAim,
  digging,
  feed,
  leapTo,
  moleOf,
  playOut,
  rehearse,
  retreat,
  shoot,
  shotPlan,
  walkFor,
  type Policy,
  type ShotPlan,
} from './policy.js'
import { threatAfter } from './threat.js'

export interface Plan {
  /** What to press, a tick each, from the tick the plan was made for. Nothing after. */
  inputs: Input[]
  /** What it is worth: what the rehearsal scored (src/cpu/judge.ts), less a share of the threat it was checked for. */
  score: number
  /** What the rehearsal alone scored: what the turn will do, by the judge. */
  raw: number
  /** Said in a word or two, for tests and the console. */
  label: string
}

export interface Search {
  /** Search for up to `ms`. True once there is nothing left to try. */
  run(ms: number): boolean
  /** The plan to play: the best found so far, as this level's hands would play it. */
  decide(): Plan | null
  readonly rehearsals: number
  /** The best plans rehearsed so far, best first, in words: for tests and for looking into what it thought. */
  ranked(count: number): { label: string; score: number; raw: number; threat: number }[]
}

interface Origin {
  snap: Snap
  prefix: Input[]
  x: number
  y: number
  label: string
}

interface Guess {
  facing: number
  aim: number
  charge: number
  /** Seconds to set the fuse to, or 0 to leave it. */
  fuse: number
  worth: number
}

interface Tried {
  origin: Origin
  shot: ShotPlan
  /** What it is worth: the rehearsal's score, less a share of the threat once checked. */
  score: number
  /** The rehearsal's score alone. */
  raw: number
  /** The next player's best reply, guessed, in points (0 until checked). */
  threat: number
  checked: boolean
  /** Index into RETREATS of what it does after the shot, or -1 for standing still. */
  retreat: number
  /** Its ways of getting away have been tried. */
  fled: boolean
  inputs: Input[]
}

/** Ways to get away after the shot, in the order a level tries them. */
const RETREATS: readonly { dir: number; ticks: number; leap: 0 | 1 | 2; label: string }[] = [
  { dir: -1, ticks: 0, leap: 1, label: 'a jump left' },
  { dir: 1, ticks: 0, leap: 1, label: 'a jump right' },
  { dir: -1, ticks: 150, leap: 0, label: 'a walk left' },
  { dir: 1, ticks: 150, leap: 0, label: 'a walk right' },
  { dir: -1, ticks: 60, leap: 0, label: 'a step left' },
  { dir: 1, ticks: 60, leap: 0, label: 'a step right' },
  { dir: -1, ticks: 0, leap: 2, label: 'a flip left' },
  { dir: 1, ticks: 0, leap: 2, label: 'a flip right' },
]
const retreatPolicy = (r: number): Policy => retreat(RETREATS[r]!.dir, RETREATS[r]!.ticks, RETREATS[r]!.leap)

/**
 * The share of the next player's best reply taken off a plan: the reply is a
 * guess, and the next player may not find it.
 */
const THREAT_FAITH = 0.5
/** Batches of `threatTop` plans checked at most, each time round. */
const CHECK_BATCHES = 4
/** Plans whose ways of getting away are tried, at the end. */
const FLEE_TOP = 2
/**
 * Past this share of its budget it starts nothing new from elsewhere (passes 4
 * and 5), and leaves the rest for weighing replies and getting away.
 */
const LOOK_AROUND = 0.55

const PLAY_OUT = 1500
/** A digger is followed this many turns on, at most, and for this many ticks. */
const DIGGER_TURNS = 8
const DIGGER_PLAY_OUT = 8000
const DIGGER_FAITH = 0.6
const now = (): number => globalThis.performance.now()

export function createSearch(base: State, team: number, levelId: number, random: () => number): Search {
  const level = levelOf(levelId)
  const scratch = cloneState(base)
  const before: Before = measure(base, team)
  const tried: Tried[] = []
  let rehearsals = 0
  /** Milliseconds spent in `run` so far. */
  let spent = 0
  const late = (): boolean => spent > level.budgetMs * LOOK_AROUND
  const moleId = base.activeCritter
  const work = think()
  let finished = false

  function* think(): Generator<void, void, void> {
    const mole = moleOf(scratch)
    if (!mole || scratch.phase !== PHASE_TURN || scratch.activeTeam !== team) return
    const here: Origin = { snap: snapshot(scratch), prefix: [], x: mole.x, y: mole.y, label: 'here' }
    const shield = wantsShield(level, base, team)

    // 1. Something good, fast.
    yield* shotgunAt(here, shield)
    yield* sweep(here, [WEAPON_ROCKET], 4, shield, false)
    // A way to pass, should every shot be worse than none: the shotgun at the sky.
    if (has(WEAPON_SHOTGUN)) yield* attempt(here, shotPlan({ weapon: WEAPON_SHOTGUN, facing: mole.facing, aim: 90 }))

    // 2. Everything it carries, from here.
    yield* sweep(here, launchWeapons(), level.shortlist, shield, true)
    yield* rollers(here, shield)
    yield* diggers(here, shield)

    // 3. Nudge the best.
    for (let round = 0; round < level.refine; round += 1) yield* refine(4)
    yield* check(false)

    // 4. Elsewhere.
    if (level.origins > 0) {
      const origins: Origin[] = []
      for (const policy of originPolicies(level.origins)) {
        if (late()) break
        const origin = reach(here, policy.policy, policy.label)
        yield
        if (!origin) continue
        if (origins.some((o) => Math.hypot(o.x - origin.x, o.y - origin.y) < 14)) continue
        if (Math.hypot(origin.x - here.x, origin.y - here.y) < 14) continue
        origins.push(origin)
      }
      const lighter = Math.max(4, Math.round(level.shortlist / 2))
      for (const origin of origins) {
        if (late()) break
        yield* shotgunAt(origin, shield)
        yield* sweep(origin, launchWeapons(), lighter, shield, false)
      }
      for (let round = 0; round < level.refine; round += 1) yield* refine(3)
    }

    // 5. Nothing worth firing at, or a hill or a truffle to go for: go a
    // long way toward it (or the enemy), and pass or shoot from there.
    const target = goalX(base, here.x)
    const goalAway = target !== null && Math.abs(target - here.x) > 30
    if (level.origins > 0 && (best() <= 5 || goalAway) && !late()) {
      const toward = (goalAway ? target : nearestEnemyX(base, team, here.x)) < here.x ? -1 : 1
      for (const ticks of [420, 700]) {
        const origin = reach(here, walkFor(toward, ticks), `a long walk ${toward < 0 ? 'left' : 'right'}`)
        yield
        if (!origin) continue
        if (has(WEAPON_SHOTGUN)) yield* attempt(origin, shotPlan({ weapon: WEAPON_SHOTGUN, facing: toward, aim: 90 }))
        yield* shotgunAt(origin, shield)
        yield* sweep(origin, launchWeapons(), Math.max(4, Math.round(level.shortlist / 2)), shield, false)
      }
    }
    yield* check(true)
  }

  /** The best rehearsal so far, threat aside. */
  const best = (): number => tried.reduce((most, t) => Math.max(most, t.raw), -Infinity)

  const has = (weapon: number): boolean => level.weapons.includes(weapon) && base.ammo[team]![weapon] !== 0

  const launchWeapons = (): number[] => level.weapons.filter((w) => WEAPONS[w]!.kind === 'launch' && has(w))

  /** Rehearse one shot from an origin, and remember it. */
  function* attempt(origin: Origin, shot: ShotPlan): Generator<void, void, void> {
    if (rehearsals >= level.rehearsals) return
    if (tried.some((t) => t.origin === origin && same(t.shot, shot))) return
    rehearsals += 1
    restore(scratch, origin.snap)
    const inputs = rehearse(scratch, team, shoot(team, shot), scratch.turnTicks + 60, [...origin.prefix])
    const digger = WEAPONS[shot.weapon]!.kind === 'dig'
    if (digger) playOut(scratch, DIGGER_PLAY_OUT, DIGGER_TURNS, team)
    else playOut(scratch, PLAY_OUT)
    let score = judge(before, scratch, team, moleId)
    // A digger's good comes turns from now, with everyone standing still
    // meanwhile, which they will not: discounted.
    if (digger && score > 0) score *= DIGGER_FAITH
    tried.push({ origin, shot, score, raw: score, threat: 0, checked: false, retreat: -1, fled: false, inputs })
    yield
  }

  /**
   * Play a plan (and, with `r`, a way of getting away after it) on to the
   * next turn: its score, and the next player's best reply from there.
   */
  function evaluate(origin: Origin, shotInputs: Input[], digger: boolean, r: number): { raw: number; threat: number; inputs: Input[] } {
    restore(scratch, origin.snap)
    feed(scratch, team, shotInputs, origin.prefix.length)
    const inputs = r >= 0 ? rehearse(scratch, team, retreatPolicy(r), 60 * 20, [...shotInputs]) : shotInputs
    playOut(scratch, PLAY_OUT)
    const threat = threatAfter(scratch, team)
    if (digger && digging(scratch, team)) playOut(scratch, DIGGER_PLAY_OUT, DIGGER_TURNS - 1, team)
    let raw = judge(before, scratch, team, moleId)
    if (digger && raw > 0) raw *= DIGGER_FAITH
    return { raw, threat, inputs }
  }

  /**
   * The best plans not yet checked that could still beat the best checked
   * one: their threat weighed. Then, with `flee`, the best few, each with
   * every way of getting away the level knows.
   */
  function* check(flee: boolean): Generator<void, void, void> {
    if (level.threatTop <= 0) return
    // The threat only ever takes off, so an unchecked plan can be worth no
    // more than its rehearsal: check while one of those could still beat the
    // best checked plan, a batch at a time, up to a few batches.
    for (let batch = 0; batch < CHECK_BATCHES; batch += 1) {
      const bar = tried.reduce((most, t) => (t.checked ? Math.max(most, t.score) : most), -Infinity)
      const todo = tried
        .filter((t) => !t.checked && t.score > bar)
        .sort((a, b) => b.score - a.score)
        .slice(0, level.threatTop)
      if (todo.length === 0) break
      for (const t of todo) {
        const e = evaluate(t.origin, t.inputs, WEAPONS[t.shot.weapon]!.kind === 'dig', -1)
        t.raw = e.raw
        t.threat = e.threat
        t.score = e.raw - THREAT_FAITH * e.threat
        t.checked = true
        yield
      }
    }
    if (!flee || level.retreats <= 0) return
    const fleeing = tried
      .filter((t) => t.checked && !t.fled)
      .sort((a, b) => b.score - a.score)
      .slice(0, FLEE_TOP)
    for (const t of fleeing) {
      t.fled = true
      for (let r = 0; r < Math.min(level.retreats, RETREATS.length); r += 1) {
        const e = evaluate(t.origin, t.inputs, WEAPONS[t.shot.weapon]!.kind === 'dig', r)
        tried.push({ ...t, inputs: e.inputs, raw: e.raw, threat: e.threat, score: e.raw - THREAT_FAITH * e.threat, retreat: r })
        yield
      }
    }
  }

  /** The digger, aimed along the line to each of the nearest enemies, and a little either side. */
  function* diggers(origin: Origin, shield: boolean): Generator<void, void, void> {
    const digger = level.weapons.find((w) => WEAPONS[w]!.kind === 'dig')
    if (digger === undefined || !has(digger)) return
    const targets = base.critters
      .filter((c) => c.alive && c.hp > 0 && c.team !== team && teamStands(base, c.team))
      .sort((a, b) => Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y))
      .slice(0, 2)
    for (const target of targets) {
      const { facing, aim } = aimAt(origin.x, origin.y, target.x, target.y)
      for (const nudge of [0, 8, -8]) yield* attempt(origin, shotPlan({ weapon: digger, facing, aim: clampAim(aim + nudge), shield }))
    }
  }

  /** The shotgun straight at every enemy, and a hair either side to clear an edge. */
  function* shotgunAt(origin: Origin, shield: boolean): Generator<void, void, void> {
    if (!has(WEAPON_SHOTGUN)) return
    const targets = base.critters
      .filter((c) => c.alive && c.hp > 0 && c.team !== team && teamStands(base, c.team))
      .sort((a, b) => Math.hypot(a.x - origin.x, a.y - origin.y) - Math.hypot(b.x - origin.x, b.y - origin.y))
    for (const target of targets.slice(0, 4)) {
      const { facing, aim } = aimAt(origin.x, origin.y, target.x, target.y)
      for (const nudge of [0, 1, -1]) {
        yield* attempt(origin, shotPlan({ weapon: WEAPON_SHOTGUN, facing, aim: clampAim(aim + nudge), retarget: target.id, shield }))
      }
    }
  }

  /**
   * Sweep throws with the quick guess and rehearse each weapon's best. The
   * sweep is coarse; with `fine` each of its best is then searched closely
   * round about, at the level's own steps. Molotov and poison fly alike, so
   * they share a flight.
   */
  function* sweep(origin: Origin, weapons: number[], keep: number, shield: boolean, fine: boolean): Generator<void, void, void> {
    if (weapons.length === 0) return
    restore(scratch, origin.snap)
    const full = scratch.rules.chargeTicks
    const aimStep = Math.max(2, level.aimStep)
    const chargeStep = Math.max(4, level.chargeStep)
    const lists = new Map<number, Guess[]>()
    for (const w of weapons) lists.set(w, [])
    let swept = 0
    for (const facing of [1, -1]) {
      for (let aim = -60; aim <= 89.5; aim += aimStep) {
        for (let held = chargeStep; held <= full; held += chargeStep) {
          guess(origin, weapons, facing, aim, held, lists)
          if (++swept % 64 === 0) yield
        }
      }
    }
    for (const w of weapons) {
      let picks = diverse(lists.get(w)!, fine ? keep * 2 : keep, aimStep, chargeStep)
      if (fine && (level.aimStep < aimStep || level.chargeStep < chargeStep)) {
        const closer: Guess[] = []
        for (const pick of picks) {
          const near = new Map<number, Guess[]>([[w, []]])
          for (let aim = pick.aim - aimStep; aim <= pick.aim + aimStep; aim += level.aimStep) {
            for (let held = pick.charge - chargeStep; held <= pick.charge + chargeStep; held += level.chargeStep) {
              if (held >= 1 && held <= full) guess(origin, [w], pick.facing, clampAim(aim), held, near)
            }
          }
          yield
          const best = near.get(w)!.sort((a, b) => b.worth - a.worth)[0]
          closer.push(best && best.worth > pick.worth ? best : pick)
        }
        picks = diverse(closer, keep, level.aimStep, level.chargeStep)
      }
      for (const pick of picks) yield* attempt(origin, shotPlan({ weapon: w, facing: pick.facing, aim: pick.aim, charge: pick.charge, fuse: pick.fuse, shield }))
    }
  }

  /** One throw of the quick guess, for each weapon in `weapons`; the worthwhile ones go on their lists. */
  function guess(origin: Origin, weapons: number[], facing: number, aim: number, held: number, lists: Map<number, Guess[]>): void {
    const full = scratch.rules.chargeTicks
    for (const w of weapons) {
      if (w === WEAPON_POISON && weapons.includes(WEAPON_MOLOTOV)) continue
      if (settableFuse(w)) {
        // Every fuse its thrower could set, from one flight.
        for (const land of guessFuses(scratch, team, origin.x, origin.y, w, facing, aim, held / full)) {
          if (land.lost) continue
          const worth = guessWorth(scratch, team, w, land.x, land.y)
          if (worth > 1) lists.get(w)!.push({ facing, aim, charge: held, fuse: land.fuse, worth })
        }
        continue
      }
      const land = guessFlight(scratch, origin.x, origin.y, w, facing, aim, held / full)
      if (land.lost) continue
      const x = land.x
      const y = land.y
      const record = (weapon: number): void => {
        const worth = guessWorth(scratch, team, weapon, x, y)
        if (worth > 1) lists.get(weapon)!.push({ facing, aim, charge: held, fuse: 0, worth })
      }
      record(w)
      if (w === WEAPON_MOLOTOV && weapons.includes(WEAPON_POISON)) record(WEAPON_POISON)
    }
  }

  /** The best of a sweep, but not ten throws a hair apart at one target. */
  function diverse(list: Guess[], keep: number, aimStep: number, chargeStep: number): Guess[] {
    list.sort((a, b) => b.worth - a.worth)
    const out: Guess[] = []
    for (const item of list) {
      if (out.length >= keep) break
      const close = out.some(
        (o) => o.facing === item.facing && Math.abs(o.aim - item.aim) <= aimStep * 2 && Math.abs(o.charge - item.charge) <= chargeStep * 2,
      )
      if (!close) out.push(item)
    }
    return out
  }

  /** The roller, each way, set off at two distances. */
  function* rollers(origin: Origin, shield: boolean): Generator<void, void, void> {
    const roller = level.weapons.find((w) => WEAPONS[w]!.kind === 'roll')
    if (roller === undefined || !has(roller)) return
    for (const facing of [1, -1]) for (const trigger of [10, 24]) yield* attempt(origin, shotPlan({ weapon: roller, facing, trigger, shield }))
  }

  /** The best few thrown or fired plans, each nudged a step either way in aim and in power. */
  function* refine(top: number): Generator<void, void, void> {
    // Worth nudging: plans that do something, past the few points any pass scores for where it leaves the mole.
    const best = [...tried]
      .filter((t) => t.retreat < 0 && t.raw > 8 && WEAPONS[t.shot.weapon]!.kind !== 'roll' && WEAPONS[t.shot.weapon]!.kind !== 'dig')
      .sort((a, b) => b.score - a.score)
      .slice(0, top)
    for (const t of best) {
      const launch = WEAPONS[t.shot.weapon]!.kind === 'launch'
      const nudges: Partial<ShotPlan>[] = [{ aim: t.shot.aim + 0.5 }, { aim: t.shot.aim - 0.5 }]
      if (launch) {
        nudges.push({ charge: t.shot.charge + 1 }, { charge: t.shot.charge - 1 }, { aim: t.shot.aim + 1 }, { aim: t.shot.aim - 1 })
        nudges.push({ charge: t.shot.charge + 2 }, { charge: t.shot.charge - 2 })
      }
      if (t.shot.fuse > 0) for (const f of [t.shot.fuse - 1, t.shot.fuse + 1]) if (f >= 1 && f <= FUSE_CHOICES) nudges.push({ fuse: f })
      for (const n of nudges) {
        const shot = { ...t.shot, ...n }
        shot.aim = clampAim(shot.aim)
        if (shot.charge < 1 || shot.charge > base.rules.chargeTicks) continue
        yield* attempt(t.origin, shot)
      }
    }
  }

  /** Walk or jump somewhere, and stand there: an origin to shoot from, or null if it went wrong. */
  function reach(from: Origin, policy: Policy, label: string): Origin | null {
    if (rehearsals >= level.rehearsals) return null
    restore(scratch, from.snap)
    const prefix = rehearse(scratch, team, policy, 600, [...from.prefix])
    const mole = moleOf(scratch)
    if (!mole || !mole.alive || mole.hp <= 0 || !mole.grounded || scratch.phase !== PHASE_TURN) return null
    // Hurt by the fall: the turn is over, or the mole is worse off; not a place to stand.
    if (mole.hp < before.hp[mole.id]!) return null
    return { snap: snapshot(scratch), prefix, x: mole.x, y: mole.y, label }
  }

  function decide(): Plan | null {
    if (tried.length === 0) return null
    // Checked plans have had their threat taken off; unchecked ones have not, so they cannot be compared.
    const checked = tried.filter((t) => t.checked)
    const ranked = (checked.length > 0 ? checked : [...tried]).sort((a, b) => b.score - a.score)
    const pool = ranked.slice(0, Math.max(1, level.choice)).filter((t, i) => i === 0 || t.score > 0)
    const pick = pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!
    const label = describe(pick)
    if (level.aimError <= 0 && level.chargeError <= 0) return { inputs: pick.inputs, score: pick.score, raw: pick.raw, label }
    if (WEAPONS[pick.shot.weapon]!.kind === 'roll') return { inputs: pick.inputs, score: pick.score, raw: pick.raw, label }
    // Its hands wander: the same plan, aimed and charged a little off, and
    // played as it comes. What it will do is no longer known, which is the point.
    const wander = (size: number): number => (random() * 2 - 1) * size
    const shot: ShotPlan = {
      ...pick.shot,
      aim: clampAim(Math.round((pick.shot.aim + wander(level.aimError)) * 2) / 2),
      charge: Math.min(base.rules.chargeTicks, Math.max(1, Math.round(pick.shot.charge + wander(level.chargeError)))),
    }
    restore(scratch, pick.origin.snap)
    const inputs = rehearse(scratch, team, shoot(team, shot), scratch.turnTicks + 60, [...pick.origin.prefix])
    if (pick.retreat >= 0) rehearse(scratch, team, retreatPolicy(pick.retreat), 60 * 20, inputs)
    return { inputs, score: pick.score, raw: pick.raw, label: `${label}, a little off` }
  }

  function describe(t: Tried): string {
    const then = t.retreat >= 0 ? `, then ${RETREATS[t.retreat]!.label}` : ''
    return `${WEAPONS[t.shot.weapon]!.name} from ${t.origin.label}${then}`
  }

  return {
    run(ms) {
      if (finished) return true
      const start = now()
      const end = start + ms
      try {
        do {
          if (work.next().done) {
            finished = true
            return true
          }
        } while (now() < end)
        return false
      } finally {
        spent += now() - start
      }
    },
    decide,
    ranked(count) {
      return [...tried]
        .sort((a, b) => b.score - a.score)
        .slice(0, count)
        .map((t) => ({
          label: `${WEAPONS[t.shot.weapon]!.name} ${t.shot.facing > 0 ? 'right' : 'left'} at ${t.shot.aim}° (${t.shot.charge})${t.shot.fuse > 0 ? `, fuse ${t.shot.fuse} s` : ''} from ${t.origin.label}${t.retreat >= 0 ? `, then ${RETREATS[t.retreat]!.label}` : ''}`,
          score: t.score,
          raw: t.raw,
          threat: t.threat,
        }))
    },
    get rehearsals() {
      return rehearsals
    },
  }
}

function nearestEnemyX(state: State, team: number, x: number): number {
  let best = x
  let gap = Infinity
  for (const c of state.critters) {
    if (!c.alive || c.hp <= 0 || c.team === team) continue
    const d = Math.abs(c.x - x)
    if (d < gap) {
      gap = d
      best = c.x
    }
  }
  return best
}

function same(a: ShotPlan, b: ShotPlan): boolean {
  return (
    a.weapon === b.weapon &&
    a.facing === b.facing &&
    a.aim === b.aim &&
    a.charge === b.charge &&
    a.trigger === b.trigger &&
    a.retarget === b.retarget &&
    a.fuse === b.fuse
  )
}

/** Hurt, with an enemy close: worth raising the shield first, when it still has one. */
function wantsShield(level: Level, state: State, team: number): boolean {
  if (!level.shields || state.ammo[team]![WEAPON_SHIELD] === 0) return false
  const mole = moleOf(state)
  if (!mole || mole.shield > 0 || mole.hp > state.rules.health * 0.45) return false
  return state.critters.some((c) => c.alive && c.team !== team && Math.hypot(c.x - mole.x, c.y - mole.y) < 450)
}

/** Where to try standing: walks either way of growing length, then jumps and flips. */
function originPolicies(count: number): { policy: Policy; label: string }[] {
  const all: { make: () => Policy; label: string }[] = []
  for (const ticks of [45, 100, 170, 260]) {
    all.push({ make: () => walkFor(-1, ticks), label: `a walk left` })
    all.push({ make: () => walkFor(1, ticks), label: `a walk right` })
  }
  all.push({ make: () => leapTo(-1, false), label: 'a jump left' })
  all.push({ make: () => leapTo(1, false), label: 'a jump right' })
  all.push({ make: () => leapTo(1, true), label: 'a flip left' })
  all.push({ make: () => leapTo(-1, true), label: 'a flip right' })
  // The nearest walks first, then the jumps, then the long walks.
  const order = [0, 1, 8, 9, 2, 3, 10, 11, 4, 5, 6, 7]
  return order.slice(0, count).map((i) => ({ policy: all[i]!.make(), label: all[i]!.label }))
}
