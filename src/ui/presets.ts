// RULE PRESETS: one-click sets of rules, on the Advanced rules page.
//
// A preset is every rule at its default but for the few it names, so picking
// one is "Reset all rules" with a twist. What the player chose on the home
// screen is kept whatever the preset: the mode, the number of teams and
// whether the moles are placed by hand.

import { DEFAULT_RULES, FORTS_ON, GOAL_HILL, GOAL_QUEEN, GOAL_TRUFFLES, MIRROR_ON, WEAPONS, WEAPON_SHOTGUN, normalizeRules, type Rules } from '../sim/index.js'

export interface RulePreset {
  readonly name: string
  /** One line on what it is, for its tooltip. */
  readonly blurb: string
  readonly rules: Partial<Rules>
}

export const RULE_PRESETS: readonly RulePreset[] = [
  { name: 'Standard', blurb: 'Every rule at its default.', rules: {} },
  {
    name: 'Quick match',
    blurb: 'Three moles each, 30 s turns, supply drops, and the sea rises after 12 turns.',
    rules: { crittersPerTeam: 3, turnSeconds: 30, suddenDeath: 12, suddenDeathSeconds: 120, crates: 30 },
  },
  { name: 'Forts', blurb: 'A tower each, mirrored, with the sea between: all aiming. Supply drops.', rules: { forts: FORTS_ON, mirrored: MIRROR_ON, crates: 25 } },
  { name: 'Hold the Hill', blurb: 'Be alone on the glowing patch as a turn ends for a point; five points win. Mirrored land.', rules: { goal: GOAL_HILL, mirrored: MIRROR_ON } },
  { name: 'Truffle hunt', blurb: 'Dig out five buried truffles: the team that claims the most wins. Diggers to spare.', rules: { goal: GOAL_TRUFFLES, mirrored: MIRROR_ON, ammo: WEAPONS.map((weapon) => (weapon.kind === 'dig' ? 4 : weapon.ammo)) } },
  { name: 'Guard the Queen', blurb: 'Each team has a crowned Queen with 200 health. Lose her and the team is out.', rules: { goal: GOAL_QUEEN } },
  { name: 'Fair fight', blurb: 'Mirrored land, and both sides start in the same places.', rules: { mirrored: MIRROR_ON } },
  { name: 'Sudden death', blurb: 'The sea rises 40 px a turn after 6 turns (a minute in free-for-all).', rules: { suddenDeath: 6, suddenDeathSeconds: 60, seaRise: 40 } },
  { name: 'Supply drops', blurb: 'A crate at the start of most turns: health, or a rare weapon.', rules: { crates: 60 } },
  { name: 'Low gravity', blurb: 'Half gravity: long throws, high jumps, slow falls.', rules: { gravity: 50 } },
  { name: 'Gale', blurb: 'Twice the strongest wind.', rules: { windMax: 20 } },
  {
    name: 'Shotguns only',
    blurb: 'Nothing but the shotgun, as many as you like.',
    rules: { ammo: WEAPONS.map((weapon) => (weapon.id === WEAPON_SHOTGUN ? -1 : 0)) },
  },
  { name: 'One mole each', blurb: 'One mole a team, with 300 health.', rules: { crittersPerTeam: 1, health: 300 } },
]

/** The whole rules a preset makes, keeping the mode, teams and placing of `current`. */
export function presetRules(preset: RulePreset, current: Rules): Rules {
  return normalizeRules({
    ...DEFAULT_RULES,
    ammo: DEFAULT_RULES.ammo.slice(),
    damage: DEFAULT_RULES.damage.slice(),
    blast: DEFAULT_RULES.blast.slice(),
    ...preset.rules,
    mode: current.mode,
    teams: current.teams,
    placing: current.placing,
  })
}

/** Does `rules` play exactly as the preset would? */
export function isPreset(preset: RulePreset, rules: Rules): boolean {
  return JSON.stringify(presetRules(preset, rules)) === JSON.stringify(normalizeRules(rules))
}
