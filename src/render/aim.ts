// THE AIM AND POWER METER, as both views draw them: the same distances along
// the aim, the same yellow-to-red, and the same rule for whose aim shows.

import { PHASE_FREE, PHASE_TURN, type State } from '../sim/index.js'

/** Where the crosshair sits along the aim, and the power meter's dots before it. */
export const CROSSHAIR_AT = 76
export const POWER_DOTS = 14
export const POWER_FROM = 15
export const POWER_STEP = 3.4

/** The meter's colour at `t` (0 to 1) of full power: yellow through orange to red. */
export const powerCss = (t: number): string => `rgb(255, ${Math.round(222 - 170 * t)}, ${Math.round(80 - 50 * t)})`

/** The meter's colour at `t` as 0..1 channels, for the 3D view. */
export const powerRgb = (t: number): readonly [number, number, number] => [1, Math.round(222 - 170 * t) / 255, Math.round(80 - 50 * t) / 255]

/** May `team` aim and fire right now? */
export const mayAct = (state: State, team: number): boolean =>
  state.phase === PHASE_FREE || (state.phase === PHASE_TURN && team === state.activeTeam)
