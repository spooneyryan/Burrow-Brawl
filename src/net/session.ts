// THE ONLINE MATCH: GameBase's lockstep session around the simulation.
//
// The session owns the clock while it runs. It steps the simulation through
// the hooks below — on a guess of the other player's input, and again when
// the truth disagrees — so everything here has to be safe to run twice for
// the same tick. The simulation is built for that (src/sim); what it REPORTS
// is not, and that is most of what this file is about:
//
//   events wait for `settled`. `step` files each tick's events under that
//   tick; `restore` throws away the ticks it undoes; and once a frame, after
//   `pump`, the events of every tick that will never be simulated again go to
//   the renderer, in order, once. A crater heard on a guessed tick is then
//   never heard twice, nor heard at all when the correction says it did not
//   happen. (GameBase docs/INTEGRATION.md, "Sounds and effects wait for
//   `settled`".)
//
// The menus never read events. Whose turn it is and who won are read from the
// state, so dropping a cosmetic event — the backlog rule below — loses a bang,
// never a fact.

import { createCoop, type CoopLobby, type CoopSession, type DesyncReport } from '@ccllc/coop'
import { coopUrl, mintSeed } from '@ccllc/coop/determinism'
import type { Renderer, ViewInfo } from '../render/api.js'
import { buildMatch, describeSetup, normalizeSetup, type MatchSetup } from '../setup.js'
import {
  RULES_VERSION,
  TPS,
  drainEvents,
  fingerprint,
  isFinished,
  restore,
  snapshot,
  step,
  type GameEvent,
  type Input,
  type Snap,
  type State,
} from '../sim/index.js'

export type StatusKind = 'info' | 'error' | 'mismatch'
export type EndReason = 'peer-gone' | 'no-connection' | 'left'
export type DesyncDetail = 'too-late' | 'fingerprint'

/** Everything the session has to say, for the UI to show. */
export interface SessionEvents {
  /** The session's own running commentary: "waiting for a player…" and so on. */
  status(text: string, kind: StatusKind): void
  /** Open games this build can join, and how many others the relay listed. */
  lobbies(joinable: readonly CoopLobby[], others: number): void
  /**
   * A match was built: the first one, or a rematch. `sim` and `setup` are
   * already the new match's by the time this is called.
   */
  match(seat: number): void
  /** Paired with the other player; the first match is about to begin. */
  started(seat: number): void
  /** The session is over. `left` is our own doing and usually needs nothing. */
  ended(reason: EndReason): void
  /** The two machines no longer agree. Supposed to be impossible; say so. */
  desync(tick: number, detail: DesyncDetail, report: DesyncReport): void
  /** The other player paused or resumed. */
  paused(paused: boolean): void
  /** A socket dropped and the seat is being held (true), or play resumed (false). */
  interrupted(interrupted: boolean, ms: number): void
}

export interface SessionOptions {
  renderer: Renderer
  /** This seat's controls for one tick. Live keys: the tick number is not needed. */
  localInput(): Input
  /** What the renderer is told about this screen, for the seat being played. */
  view(seat: number): ViewInfo
  on: SessionEvents
}

export interface HostOptions {
  name: string
  /** Rules, teams and land: the joiner plays by all of it. */
  setup: MatchSetup
  /** Keep the lobby out of the list and mint a code to read out instead. */
  private: boolean
}

export interface OnlineSession {
  /** GameBase's session itself: stats, lagMs, hostedCode. */
  readonly coop: CoopSession
  /** The match being played, or the last one; null before the first. */
  readonly sim: State | null
  /** What `sim` was built from, as both machines normalized it; null before the first. */
  readonly setup: MatchSetup | null
  /** 0 when hosting, 1 when joined. Also this screen's team. */
  readonly seat: number
  readonly running: boolean
  /** The last tick that will never be simulated again. */
  readonly settled: number
  /** How far the session's clock is into the next tick, 0 to 1, for drawing between ticks. */
  readonly alpha: number
  readonly paused: boolean
  host(options: HostOptions): void
  list(): void
  join(id: string): void
  joinByCode(code: string): void
  /** Take down the lobby being hosted, or stop trying to open one. */
  cancel(): void
  rematch(): void
  leave(): void
  setPaused(paused: boolean): void
  /** Once per animation frame: step what is due, then play what has settled. */
  frame(now: number): void
  dispose(): void
}


/**
 * The backlog rule. A frame that comes this long after the last one means the
 * tab was in the background, where the session kept stepping on its heartbeat
 * and nobody was watching. What settled meanwhile arrives all at once, and
 * playing a minute of explosions in one frame helps nobody: only the last
 * half second of it is played.
 */
const BACKLOG_GAP_MS = 250
const BACKLOG_TICKS = Math.round(TPS / 2)

export function createSession(options: SessionOptions): OnlineSession {
  const { renderer, on } = options

  let sim: State | null = null
  let setup: MatchSetup | null = null
  let seat = 0
  /** True from a match's start until the session ends: tells a rematch from a first match. */
  let inMatch = false

  /** Events by the tick that produced them, until that tick has settled. */
  const heard = new Map<number, GameEvent[]>()
  const due: number[] = []
  let lastFrame = -1

  const live = (): State => {
    if (!sim) throw new Error('Burrow Brawl: the session stepped before a match was built.')
    return sim
  }

  const coop = createCoop<Input>({
    // Resolved against the page, so the game also works under a virtual
    // directory; a root-absolute "/ws/mp" would leave the application.
    url: coopUrl('ws/mp'),
    // Two builds pair only if this matches exactly, and RULES_VERSION moves
    // whenever the simulation does.
    token: `burrow-brawl-r${RULES_VERSION}`,
    tps: TPS,

    hooks: {
      localInput: () => options.localInput(),

      start: (ctx) => {
        seat = ctx.seat
        // Both machines get the same seed and payload, and normalizeSetup
        // clamps the payload the same way on both: the same match, built twice.
        setup = normalizeSetup(ctx.payload)
        const fresh = buildMatch(ctx.seed, setup)
        sim = fresh
        heard.clear()
        lastFrame = -1
        renderer.reset()
        // Building a match reports its first turn. It belongs to no tick, and
        // `settled` starts at -1, so it plays on the first frame.
        const opening = drainEvents(fresh)
        if (opening.length > 0) heard.set(-1, opening)
        inMatch = true
        on.match(seat)
      },

      step: (inputs) => {
        const state = live()
        step(state, inputs)
        // Its poses, for drawing between ticks; a rollback re-runs this hook,
        // so the corrected ones replace the guessed.
        renderer.capture(state)
        // Filed under the tick just stepped. A re-simulated tick files again,
        // after `restore` has thrown the first filing away.
        const events = drainEvents(state)
        if (events.length > 0) heard.set(state.tick - 1, events)
      },

      isFinished: () => sim !== null && isFinished(sim),

      // The three that buy rollback. The snapshot shares the terrain array by
      // reference and the simulation copies before it digs (src/sim/snapshot.ts).
      snapshot: (reuse) => snapshot(live(), reuse as Snap | undefined),
      restore: (snap) => {
        const state = live()
        restore(state, snap as Snap)
        // Everything from the restored tick on is about to be simulated again,
        // and may not happen the same way.
        for (const tick of heard.keys()) if (tick >= state.tick) heard.delete(tick)
      },
      fingerprint: () => fingerprint(live()),
    },

    on: {
      status: (text, kind) => on.status(text, kind),
      lobbies: (list) => {
        // One relay serves every game built on GameBase, and older builds of
        // this one; `joinable` is the session comparing pairing tokens.
        const joinable = list.filter((lobby) => lobby.joinable)
        on.lobbies(joinable, list.length - joinable.length)
      },
      started: (ctx) => on.started(ctx.seat),
      ended: (reason) => {
        inMatch = false
        heard.clear()
        on.ended(reason)
      },
      desync: (tick, detail, report) => on.desync(tick, detail, report),
      paused: (paused) => on.paused(paused),
      interrupted: (interrupted, ms) => on.interrupted(interrupted, ms),
    },
  })

  /** Hand the renderer every settled tick's events, oldest first, once. */
  function playSettled(now: number): void {
    const backlog = lastFrame >= 0 && now - lastFrame > BACKLOG_GAP_MS
    lastFrame = now
    const state = sim
    if (!state || heard.size === 0) return
    const settled = coop.settled
    due.length = 0
    for (const tick of heard.keys()) if (tick <= settled) due.push(tick)
    if (due.length === 0) return
    due.sort((a, b) => a - b)
    const oldest = backlog ? settled - BACKLOG_TICKS : -Infinity
    const view = options.view(seat)
    for (const tick of due) {
      const events = heard.get(tick)
      heard.delete(tick)
      if (!events || tick < oldest) continue
      renderer.handleEvents(events, state, view)
    }
  }

  return {
    coop,
    get sim() {
      return sim
    },
    get setup() {
      return setup
    },
    get seat() {
      return seat
    },
    get running() {
      return coop.running
    },
    get alpha() {
      return coop.alpha
    },
    get settled() {
      return coop.settled
    },
    get paused() {
      return coop.paused
    },

    host({ name, setup: chosen, private: isPrivate }) {
      // The lobby list shows `levelName` beside the host's name.
      coop.host({ name, levelName: describeSetup(chosen), payload: chosen, seed: mintSeed(), private: isPrivate })
    },
    list: () => coop.list(),
    join: (id) => coop.join(id),
    joinByCode: (code) => coop.joinByCode(code),

    cancel() {
      // `cancel` needs the lobby's id, which arrives with the relay's answer.
      // Pressed before that, there is nothing to name yet, and closing the
      // socket is what takes the half-made lobby down instead.
      if (coop.hostedLobbyId) coop.cancel()
      else coop.leave()
    },

    rematch: () => coop.rematch(),
    leave: () => coop.leave(),
    setPaused: (paused) => coop.setPaused(paused),

    frame(now) {
      if (!coop.running) return
      coop.pump(now)
      if (inMatch) playSettled(now)
    },

    dispose() {
      coop.dispose()
      heard.clear()
      sim = null
      setup = null
    },
  }
}
