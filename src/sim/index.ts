// The simulation's public face. Everything outside src/sim imports from here.
//
//   createSim(seed, rules?, land?)  a fresh match: terrain, critters, first turn
//   step(state, inputs)       advance exactly one tick; inputs[seat]
//   drainEvents(state)        what just happened, for the presentation
//   isFinished(state)         the match is decided
//   snapshot / restore        the whole state, for rollback
//   fingerprint(state)        the desync alarm
//   solidAt(terrain, x, y)    is there earth at this pixel
//   aimVector(critter)        unit vector of a critter's aim, y pointing down
//   isKin / teamStands        a kin, and a team still in the match (Rules.kin)
//   placeSpot(state, x, y)    where a mole placed there lands (Rules.placing)
//   RULE_FIELDS, WEAPON_RULES every setting, for the settings menu
//   encodeLand / decodeLand   a painted map to text and back, for the payload
//   generateLand(seed)        a generated landscape, for the land painter
//   growLand(seed, ...)       grown land from a land seed: hills or forts, mirrored or not

export * from './constants.js'
export * from './types.js'
export * from './input.js'
export * from './rules.js'
export { aimVector, createSim, drainEvents, isFinished, isKin, isQueen, onHill, placeSpot, seaLevel, step, teamStands } from './sim.js'
export { MAX_LAND_TEXT, decodeLand, encodeLand, generateLand, growLand, solidAt, towerOf, towerSpan } from './terrain.js'
export { fingerprint, restore, snapshot, type Snap } from './snapshot.js'
