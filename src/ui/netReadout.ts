// THE NET READOUT: one small line of how the connection is doing.
//
// Off until asked for (F3 or backtick), and shown only while an online match
// runs. It is for the two players wondering whether the lag is the game or
// the wire, and for whoever is testing with `coop.lagMs` set from a console:
// `rollbacks` climbing and `checked` climbing is rollback working with the
// desync alarm armed.

import type { CoopSession } from '@ccllc/coop'
import type { DirectState } from '@ccllc/coop/direct'

export interface NetReadout {
  readonly enabled: boolean
  /** Turn it on or off. Returns the new setting. */
  toggle(): boolean
  /** Call every frame; it rewrites itself a few times a second. */
  update(now: number, coop: CoopSession | null, direct?: DirectState | null): void
}

const REFRESH_MS = 250

export function createNetReadout(root: HTMLElement): NetReadout {
  let enabled = false
  let last = Number.NEGATIVE_INFINITY

  return {
    get enabled() {
      return enabled
    },

    toggle() {
      enabled = !enabled
      last = Number.NEGATIVE_INFINITY
      return enabled
    },

    update(now, coop, direct) {
      const show = enabled && coop !== null && coop.running
      if (root.hidden === show) root.hidden = !show
      if (!show || now - last < REFRESH_MS) return
      last = now
      const stats = coop.stats
      // No round trip has been measured until the first pong comes back.
      const ping = Number.isFinite(stats.rtt) && stats.rtt > 0 ? `${Math.round(stats.rtt)} ms` : '–'
      // Which path the other player's frames arrive by, and why not direct.
      const path = direct ? ` · ${direct.path}${direct.reason ? ` (${direct.reason})` : ''}` : ''
      root.textContent = `ping ${ping} · ahead ${stats.ahead} · rollbacks ${stats.rollbacks} · checked ${stats.checked}${path}`
    },
  }
}
