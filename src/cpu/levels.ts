// HOW HARD THE CPU PLAYS: one row per level, read by the search and the pilot.
//
// Every level plays the same way: it rehearses shots in a copy of the match
// and keeps the one that scores best (src/cpu/search.ts). What changes is how
// long it thinks, how much of the hill and the weapon bar it considers, and
// how far its hands wander from what it meant. At the top level they do not
// wander at all: the shot that was rehearsed is the shot that is fired, to
// the pixel.

import {
  WEAPON_CLUSTER,
  WEAPON_DIGGER,
  WEAPON_GRENADE,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WEAPON_ROCKET,
  WEAPON_ROLLER,
  WEAPON_SHOTGUN,
  WEAPON_ZOMBIE,
} from '../sim/index.js'

/** 0 is a person; 1 to 4 are the CPU's levels. */
export const CPU_PERSON = 0
export const CPU_EASY = 1
export const CPU_NORMAL = 2
export const CPU_HARD = 3
export const CPU_FORMIDABLE = 4
export const CPU_LEVELS = [CPU_EASY, CPU_NORMAL, CPU_HARD, CPU_FORMIDABLE] as const

export const PLAYER_NAMES: readonly string[] = ['Person', 'CPU, easy', 'CPU, normal', 'CPU, hard', 'CPU, formidable']

export interface Level {
  readonly name: string
  /** Ticks the mole stands thinking before it moves: the search's deadline. */
  readonly thinkTicks: number
  /** Milliseconds of searching at most, however much time the deadline would allow. */
  readonly budgetMs: number
  /** Shots rehearsed in full at most. */
  readonly rehearsals: number
  /** The weapons it will pick up. */
  readonly weapons: readonly number[]
  /** Places it will walk or jump to before it fires, beside where it stands. */
  readonly origins: number
  /**
   * The finest the sweep of throws goes: degrees between aims, and ticks of
   * charge between powers. It sweeps at 2 degrees and 4 ticks at the finest,
   * then closes in on its best throws at these.
   */
  readonly aimStep: number
  readonly chargeStep: number
  /** Throws per weapon handed on from the sweep to be rehearsed. */
  readonly shortlist: number
  /** Rounds of nudging the best rehearsals' aim and power. */
  readonly refine: number
  /** How far its hands wander: degrees of aim, and ticks of charge, either way. */
  readonly aimError: number
  readonly chargeError: number
  /** It picks among this many of its best plans, at random. 1: always the best. */
  readonly choice: number
  /** Raises its shield when the mole is hurt and an enemy is near. */
  readonly shields: boolean
  /**
   * Its best plans checked against the next player's best reply, this many
   * each time round (src/cpu/threat.ts). 0: it never looks.
   */
  readonly threatTop: number
  /** Ways of getting away after the shot it tries for its best few plans. 0: it stands where it fired. */
  readonly retreats: number
}

const ALL = [WEAPON_ROCKET, WEAPON_GRENADE, WEAPON_CLUSTER, WEAPON_SHOTGUN, WEAPON_DIGGER, WEAPON_ROLLER, WEAPON_MOLOTOV, WEAPON_POISON, WEAPON_ZOMBIE]

export const LEVELS: Readonly<Record<number, Level>> = {
  [CPU_EASY]: {
    name: 'Easy',
    thinkTicks: 50,
    budgetMs: 250,
    rehearsals: 40,
    weapons: [WEAPON_ROCKET, WEAPON_GRENADE, WEAPON_SHOTGUN],
    origins: 0,
    aimStep: 4,
    chargeStep: 8,
    shortlist: 6,
    refine: 0,
    aimError: 6,
    chargeError: 7,
    choice: 4,
    shields: false,
    threatTop: 0,
    retreats: 0,
  },
  [CPU_NORMAL]: {
    name: 'Normal',
    thinkTicks: 60,
    budgetMs: 600,
    rehearsals: 120,
    weapons: ALL,
    origins: 2,
    aimStep: 2,
    chargeStep: 4,
    shortlist: 10,
    refine: 1,
    aimError: 2,
    chargeError: 3,
    choice: 2,
    shields: true,
    threatTop: 3,
    retreats: 0,
  },
  [CPU_HARD]: {
    name: 'Hard',
    thinkTicks: 75,
    budgetMs: 1100,
    rehearsals: 300,
    weapons: ALL,
    origins: 6,
    aimStep: 1,
    chargeStep: 2,
    shortlist: 14,
    refine: 2,
    aimError: 0.5,
    chargeError: 1,
    choice: 1,
    shields: true,
    threatTop: 5,
    retreats: 4,
  },
  [CPU_FORMIDABLE]: {
    name: 'Formidable',
    thinkTicks: 120,
    budgetMs: 1800,
    rehearsals: 600,
    weapons: ALL,
    origins: 10,
    aimStep: 0.5,
    chargeStep: 1,
    shortlist: 18,
    refine: 3,
    aimError: 0,
    chargeError: 0,
    choice: 1,
    shields: true,
    threatTop: 8,
    retreats: 8,
  },
}

export const levelOf = (level: number): Level => LEVELS[level] ?? LEVELS[CPU_NORMAL]!
