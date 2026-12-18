// THE CPU AT THE KEYBOARD: plays a CPU team's turns in a match on this screen.
//
// When a CPU team's turn begins, its mole stands still for a moment while it
// thinks (the level's `thinkTicks`). Nothing the CPU does moves anything in
// that moment, and the other seat is fed nothing, so the pilot can work out
// EXACTLY what the match will be when the moment ends: it plays a copy that
// far ahead itself, and the search plans from that copy. When the moment
// ends, the plan is played back a tick at a time, and does in the match just
// what it did in the rehearsal.
//
// The thinking happens elsewhere (a Thinker): in a worker in the browser, so
// the frame rate never notices, or right here in a test. A plan that comes
// late is played from when it comes; only the clouds have drifted a little.
// One that never comes is replaced by a quick search on the spot.
//
// Taking turns only. Free-for-all would need a CPU that thinks while it moves.

import {
  MODE_TURNS,
  PHASE_OVER,
  PHASE_PLACE,
  PHASE_RETREAT,
  PHASE_TURN,
  PLACE_TICKS,
  fingerprint,
  packInput,
  seatOf,
  step,
  type Input,
  type State,
} from '../sim/index.js'
import { cloneState } from './clone.js'
import { CPU_PERSON, levelOf } from './levels.js'
import { choosePlace } from './placing.js'
import { createSearch, type Plan } from './search.js'

export interface Thinker {
  /** Begin thinking about `state`, a copy the thinker may keep, for `team` at `level`. */
  start(state: State, team: number, level: number): void
  /** The plan, if there is one yet. `due`: the moment to act has come, so the best so far will do. */
  plan(due: boolean): Plan | null
  /** Give up on the current thinking. */
  stop(): void
  /** Time to think, for a thinker that shares this thread. Called every frame. */
  frame?(): void
}

export interface Pilot {
  /** This tick's input for the CPU's seat, or null when nobody's turn here is the CPU's. */
  drive(state: State): { seat: number; input: Input } | null
  /** Called every frame: lends a thinker on this thread some time. */
  frame(): void
  /** Forget the match: call when one starts or ends. */
  reset(): void
  /** What the last plan was, for the console and the tests. */
  readonly last: Plan | null
}

interface Job {
  turn: number
  team: number
  seat: number
  /** The tick the plan was made for: its first input goes into the step after it. */
  start: number
  expect: number
  inputs: Input[] | null
  /** The tick the plan's first input actually went in after. */
  offset: number
}

/** Ticks to wait for a late plan before searching on the spot. */
const PATIENCE = 45
/** Placing moles: ticks the CPU looks over the land before it puts one down. */
const PLACE_PAUSE = 50
const QUICK_MS = 40

/**
 * `players()` says who plays each team: CPU_PERSON or a CPU level
 * (src/cpu/levels.ts). Read each turn, so it can change between matches.
 */
export function createPilot(players: () => readonly number[], thinker: Thinker, random: () => number = Math.random): Pilot {
  let job: Job | null = null
  let last: Plan | null = null
  // Placing moles: the placement it last sent a place for, and when, so it
  // sends one once (the scoring is not free) and then waits.
  let placedFor = -1
  let placedTick = -1

  function begin(state: State, level: number): Job {
    const team = state.activeTeam
    // Where the match will be when the thinking is done: idle ticks, the same
    // ones the real match is about to be fed.
    const forecast = cloneState(state)
    const think = levelOf(level).thinkTicks
    const pair: Input[] = [0, 0]
    for (let i = 0; i < think && forecast.phase === PHASE_TURN; i += 1) {
      step(forecast, pair)
      forecast.events.length = 0
    }
    if (forecast.phase === PHASE_TURN) thinker.start(forecast, team, level)
    return { turn: state.turnNumber, team, seat: seatOf(team), start: forecast.tick, expect: fingerprint(forecast), inputs: null, offset: 0 }
  }

  function reset(): void {
    if (job) thinker.stop()
    job = null
  }

  function quickPlan(state: State, team: number, level: number): Plan | null {
    const search = createSearch(cloneState(state), team, level, random)
    search.run(QUICK_MS)
    return search.decide()
  }

  return {
    drive(state) {
      if (state.phase === PHASE_PLACE) {
        reset()
        const team = state.activeTeam
        if ((players()[team] ?? CPU_PERSON) === CPU_PERSON) return null
        const seat = seatOf(team)
        if (PLACE_TICKS - state.turnTicks < PLACE_PAUSE) return { seat, input: 0 }
        if (state.turnNumber === placedFor && state.tick >= placedTick && state.tick - placedTick < PLACE_TICKS) return { seat, input: 0 }
        placedFor = state.turnNumber
        placedTick = state.tick
        const place = choosePlace(state, team, random)
        // Nowhere at all: let the time run out, and the mole goes where it was scattered.
        return { seat, input: place ? packInput({ left: false, right: false, up: false, down: false, jump: false, flip: false, fire: false, weapon: -1, place }) : 0 }
      }
      if (state.rules.mode !== MODE_TURNS || state.phase === PHASE_OVER) {
        reset()
        return null
      }
      if (job && job.turn !== state.turnNumber) {
        thinker.stop()
        job = null
      }
      if (!job) {
        const level = players()[state.activeTeam] ?? CPU_PERSON
        if (state.phase !== PHASE_TURN || level === CPU_PERSON || state.activeCritter < 0) return null
        job = begin(state, level)
      }
      const playing = (state.phase === PHASE_TURN || state.phase === PHASE_RETREAT) && state.activeTeam === job.team
      if (state.tick < job.start) return { seat: job.seat, input: 0 }

      if (!job.inputs) {
        let plan = thinker.plan(true)
        if (!plan && state.tick - job.start >= PATIENCE && playing) {
          thinker.stop()
          plan = quickPlan(state, job.team, players()[job.team] ?? CPU_PERSON)
          if (!plan) plan = { inputs: [], score: 0, raw: 0, label: 'nothing to do' }
        }
        if (!plan) return playing ? { seat: job.seat, input: 0 } : null
        if (state.tick === job.start && fingerprint(state) !== job.expect) {
          // Cannot happen while the inputs are as promised. Played anyway.
          console.warn('Burrow Brawl: the CPU planned for a different match than the one it is in.')
        }
        job.inputs = plan.inputs
        job.offset = state.tick
        last = plan
      }
      const k = state.tick - job.offset
      if (k < job.inputs.length) return { seat: job.seat, input: job.inputs[k]! }
      return playing ? { seat: job.seat, input: 0 } : null
    },
    frame() {
      thinker.frame?.()
    },
    reset,
    get last() {
      return last
    },
  }
}

/**
 * A thinker on this thread: searches in slices when lent time (`frame`), and
 * at once to the end when `sliceMs` is 0, which is what tests want.
 */
export function createLocalThinker(random: () => number, sliceMs = 4): Thinker {
  let search: ReturnType<typeof createSearch> | null = null
  let done = false
  let spent = 0
  let budget = 0
  return {
    start(state, team, level) {
      search = createSearch(state, team, level, random)
      done = false
      spent = 0
      budget = levelOf(level).budgetMs
      if (sliceMs <= 0) {
        while (!search.run(1000)) {
          /* to the end */
        }
        done = true
      }
    },
    plan(due) {
      if (!search || (!done && !due)) return null
      const plan = search.decide()
      search = null
      return plan
    },
    stop() {
      search = null
    },
    frame() {
      if (!search || done || sliceMs <= 0) return
      const t = globalThis.performance.now()
      done = search.run(sliceMs) || (spent += globalThis.performance.now() - t) >= budget
    },
  }
}
