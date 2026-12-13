// Where the CPU thinks in the browser: a worker (src/cpu-worker.ts), and on
// this thread, a few milliseconds a frame, if a worker cannot be had.

import { createLocalThinker, type Plan, type Thinker } from '../cpu/index.js'

export function createBrowserThinker(): Thinker {
  let worker: Worker | null = null
  try {
    worker = new Worker(new URL('../cpu-worker.ts', import.meta.url), { type: 'module' })
  } catch {
    worker = null
  }
  const local = createLocalThinker(Math.random, 4)
  if (!worker) return local

  let broken = false
  let id = 0
  let answer: Plan | null = null
  let asked = false
  worker.onmessage = (event: MessageEvent<{ id: number; plan: Plan | null }>) => {
    if (event.data.id === id) answer = event.data.plan ?? { inputs: [], score: 0, raw: 0, label: 'nothing to do' }
  }
  worker.onerror = (event) => {
    // From here on, this thread thinks; the pilot searches on the spot for the turn at hand.
    event.preventDefault()
    if (!broken) console.warn('Burrow Brawl: the CPU worker failed; the CPU thinks on the main thread instead.', event.message)
    broken = true
  }

  return {
    start(state, team, level) {
      if (broken) return local.start(state, team, level)
      id += 1
      answer = null
      asked = false
      // A copy goes across; `events` never need to.
      worker!.postMessage({ type: 'think', id, state: { ...state, events: [] }, team, level })
    },
    plan(due) {
      if (broken) return local.plan(due)
      if (answer) {
        const plan = answer
        answer = null
        return plan
      }
      if (due && !asked) {
        asked = true
        worker!.postMessage({ type: 'decide', id })
      }
      return null
    },
    stop() {
      local.stop()
      if (broken) return
      worker!.postMessage({ type: 'stop', id })
      id += 1
      answer = null
    },
    frame() {
      local.frame?.()
    },
  }
}
