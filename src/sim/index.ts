// The simulation's public face. Everything outside src/sim imports from here.
//
//   createSim(seed, rules?)   a fresh match: terrain, critters, first turn
//   step(state, inputs)       advance exactly one tick; inputs[team]
//   drainEvents(state)        what just happened, for the presentation
//   isFinished(state)         the match is decided
//   snapshot / restore        the whole state, for rollback
//   fingerprint(state)        the desync alarm
//   solidAt(terrain, x, y)    is there earth at this pixel
//   aimVector(critter)        unit vector of a critter's aim, y pointing down

export * from './constants.js'
export * from './types.js'
export * from './input.js'
export { DEFAULT_RULES, aimVector, createSim, drainEvents, isFinished, normalizeRules, step } from './sim.js'
export { solidAt } from './terrain.js'
export { fingerprint, restore, snapshot, type Snap } from './snapshot.js'
