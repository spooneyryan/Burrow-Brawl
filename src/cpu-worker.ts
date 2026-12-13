// THE CPU THINKS HERE: a worker, so a long search never costs a frame.
//
// Told what to think about (`think`: a copy of the match, the team, the
// level), it searches in slices until it has finished or its level's time is
// up, then sends back its plan. Asked early (`decide`), it sends the best so
// far at once; told to `stop`, it drops the search. Every answer carries the
// id of the question, so a late answer to an old turn is recognised and
// ignored (src/ui/cpuThinker.ts).

import { createSearch, levelOf, type Search } from './cpu/index.js'
import type { State } from './sim/index.js'

type Ask =
  | { type: 'think'; id: number; state: State; team: number; level: number }
  | { type: 'decide'; id: number }
  | { type: 'stop'; id: number }

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Ask>) => void) | null
  postMessage(message: unknown): void
}

let search: Search | null = null
let id = -1
let until = 0

// A message to itself is the quickest way to let questions in between slices;
// a timer would be held back to a few milliseconds a turn.
const tick = new MessageChannel()
tick.port1.onmessage = work

function work(): void {
  if (!search) return
  const done = search.run(8)
  if (done || performance.now() >= until) finish()
  else tick.port2.postMessage(null)
}

function finish(): void {
  if (!search) return
  const plan = search.decide()
  search = null
  scope.postMessage({ id, plan })
}

scope.onmessage = (event) => {
  const ask = event.data
  if (ask.type === 'think') {
    id = ask.id
    search = createSearch(ask.state, ask.team, ask.level, Math.random)
    until = performance.now() + levelOf(ask.level).budgetMs
    tick.port2.postMessage(null)
  } else if (ask.id === id) {
    if (ask.type === 'decide') finish()
    else search = null
  }
}
