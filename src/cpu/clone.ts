// A COPY OF THE MATCH to rehearse in.
//
// The simulation is deterministic, so a copy fed the same inputs does exactly
// what the real match will. The land is shared, not copied: the simulation
// copies it before its first crater (src/sim/snapshot.ts explains), so a
// rehearsal can dig all it likes without touching the match on screen.

import type { State } from '../sim/index.js'

export function cloneState(state: State): State {
  // From here on both share the land, and whichever digs first copies it.
  state.terrainShared = true
  return {
    ...state,
    rules: state.rules,
    terrain: state.terrain,
    terrainShared: true,
    critters: state.critters.map((c) => ({ ...c })),
    projectiles: state.projectiles.map((p) => ({ ...p })),
    selected: [...state.selected],
    weapon: [...state.weapon],
    ammo: state.ammo.map((rounds) => [...rounds]),
    fuse: state.fuse.map((ticks) => [...ticks]),
    charge: [...state.charge],
    shotsLeft: [...state.shotsLeft],
    cooldown: [...state.cooldown],
    aimHold: [...state.aimHold],
    nextSlot: [...state.nextSlot],
    score: [...state.score],
    prevInput: [...state.prevInput],
    events: [],
  }
}
