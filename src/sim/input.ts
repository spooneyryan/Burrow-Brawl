// THE INPUT: what one player does in one tick, as one integer.
//
// Sent every tick, so it is small; compared with `===` by the session's
// prediction check, so it is a primitive. Everything here is a button — aim
// and power are simulation state that the buttons move — which is exactly the
// kind of input the session's default "they are still doing what they were
// doing" prediction gets right.
//
// This file is the layout. The keys are read in src/controls.ts, at the
// browser edge, and never inside the simulation.

import { bitAt, packBits } from '@ccllc/coop/determinism'
import type { Input } from './types.js'

export const BIT_LEFT = 0
export const BIT_RIGHT = 1
export const BIT_UP = 2
export const BIT_DOWN = 3
export const BIT_JUMP = 4
export const BIT_FLIP = 5
export const BIT_FIRE = 6
/** Bits 7 to 10 carry a weapon choice: 0 is "no change", n is weapon n - 1 (room for fifteen). */
const WEAPON_SHIFT = 7
const WEAPON_MASK = 15
/** Free-for-all: control the team's next mole. */
export const BIT_SWITCH = 11
/** Bits 12 to 14 carry a fuse choice: 0 is "no change", n is n seconds (room for seven). */
const FUSE_SHIFT = 12
const FUSE_MASK = 7

export interface Controls {
  left: boolean
  right: boolean
  /** Raise the aim. */
  up: boolean
  /** Lower the aim. */
  down: boolean
  jump: boolean
  /** The high backward jump. */
  flip: boolean
  /** Held to charge a thrown weapon, pressed to fire an instant one. */
  fire: boolean
  /** Weapon id to switch to, or -1 to keep the current one. */
  weapon: number
  /** Free-for-all: take control of the team's next mole. */
  switchMole?: boolean
  /** Seconds to set the held weapon's fuse to (1 to 7), or 0 / absent to leave it. */
  fuse?: number
}

export const NO_INPUT: Input = 0

export function packInput(c: Controls): Input {
  const select = c.weapon >= 0 && c.weapon < WEAPON_MASK ? c.weapon + 1 : 0
  return (
    packBits([c.left, c.right, c.up, c.down, c.jump, c.flip, c.fire]) |
    (select << WEAPON_SHIFT) |
    (c.switchMole ? 1 << BIT_SWITCH : 0) |
    ((c.fuse && c.fuse > 0 && c.fuse <= FUSE_MASK ? c.fuse : 0) << FUSE_SHIFT)
  )
}

export const held = (input: Input, bit: number): boolean => bitAt(input, bit)

/** The seconds this input sets the held weapon's fuse to, or 0. */
export const fuseChoice = (input: Input): number => (input >> FUSE_SHIFT) & FUSE_MASK

/** The weapon id this input asks for, or -1. */
export const weaponChoice = (input: Input): number => ((input >> WEAPON_SHIFT) & WEAPON_MASK) - 1
