// THE MOLES, and everything drawn on or over them: the hard hat in the team's
// colour, the name and health above, the marker on whoever is in control, and
// that mole's aim and power.
//
// "In control" is per team: `state.selected[team]`. Taking turns only the
// active team has one; in free-for-all every team does, and each shows its own
// marker, aim and power at once — plus, on a shared keyboard, a tag under the
// mole naming the weapon it holds, and while a team reloads, a ring filling
// round its crosshair.
//
// The design is this game's own: a round, short-furred digger with a pink
// snout, spade-like front paws and a miner's hard hat with a lamp. Flat
// shading — a fill per part and a dark outline on the body — because at nine
// pixels of radius anything subtler turns to mush once the canvas is scaled.
//
// Nothing here holds on to a critter object between frames: the state can be
// replaced wholesale (a rematch, a rollback) and a kept reference would be
// drawing a ghost. What little is remembered — when a mole was last hurt, last
// moved, and its health as text — is keyed by `critter.id`.
//
// Kin (moles that never take a turn, `Rules.kin`) wear a knitted cap with a
// bobble in the team's colour instead of the hard hat, and go by "Kin 1",
// "Kin 2"...
//
// A shielded mole sits in a translucent bubble in its team's colour. Taking
// turns, a small badge on the bubble says how many of its team's turns the
// shield still lasts; in free-for-all a ring round the bubble drains as its
// seconds run out, and the bubble flickers in the last few. The bubble pops
// in with a ring closing on the mole, and pops out with one spreading away.

import {
  CHARGE_TICKS,
  CRITTER_R,
  WORLD_W,
  MODE_FREE,
  PHASE_FREE,
  PHASE_RETREAT,
  PHASE_TURN,
  TPS,
  WEAPONS,
  WEAPON_CLUSTER,
  WEAPON_DIGGER,
  WEAPON_GRENADE,
  WEAPON_ROCKET,
  WEAPON_SHIELD,
  WEAPON_SHOTGUN,
  WEAPON_ZOMBIE,
  aimVector,
  isKin,
  isQueen,
  placeSpot,
  seatOf,
  type Critter,
  type State,
} from '../sim/index.js'
import { critterName, teamTheme, type TeamTheme } from '../theme.js'
import { FONT_STACK, TEXT_OUTLINE, clamp, outlinedText, roundRectPath, withAlpha } from './canvas-util.js'
import { drawWeaponIcon } from './weapon-icons.js'

const TAU = Math.PI * 2

const FUR = '#56473f'
const FUR_BELLY = '#7d695c'
const OUTLINE = '#1f1713'
const PAW = '#efb3a5'
const PAW_EDGE = '#b5746a'
const SNOUT = '#f29aa7'
const NOSE = '#cc5266'
const EYE = '#120c0a'
const LAMP = '#ffe27a'
/** A zombie's fur, belly, staring eye and the pale grey its snout goes. */
const ZOMBIE_FUR = '#61784a'
const ZOMBIE_BELLY = '#88a067'
const ZOMBIE_EYE = '#eaff8a'
const ZOMBIE_SNOUT = '#b9b0a2'

const LABEL_FONT = `700 12px ${FONT_STACK}`
const TAG_FONT = `700 10px ${FONT_STACK}`
/** Where the weapon tag's middle sits, below the mole's centre. */
const TAG_Y = 22
const TAG_H = 13
/** Seconds a mole flashes after it is hurt. */
const HURT_FLASH = 0.35
/** Seconds the ring round a newly selected mole takes to spread and fade. */
const SELECT_RING = 0.45
/** Online, the other player's marker and aim, quieter than this player's. */
const DIM_ALPHA = 0.55
/** More teams than any rules allow, for the per-team memory below. */
const TEAM_SLOTS = 8
/** Seconds after the last step that a mole still counts as walking. */
const WALK_LINGER = 0.15

/** Where the crosshair sits along the aim, and the power meter's dots before it. */
const CROSSHAIR_AT = 76
const POWER_DOTS = 14
const POWER_FROM = 15
const POWER_STEP = 3.4
/** Yellow through orange to red, one colour per dot. */
const POWER_COLOURS: readonly string[] = Array.from({ length: POWER_DOTS }, (_, k) => {
  const t = k / (POWER_DOTS - 1)
  const g = Math.round(222 - 170 * t)
  const b = Math.round(80 - 50 * t)
  return `rgb(255, ${g}, ${b})`
})
const DOTTED: number[] = [2, 5]
const SOLID: number[] = []

/** More than any rules allow (four teams of six); ids past it are drawn but not remembered. */
const MAX_IDS = 64

/** The shield bubble: its radius, and where its centre sits above the mole's. */
const BUBBLE_R = 17
const BUBBLE_UP = 2
/** Seconds a bubble takes to pop in, and to pop out. */
const SHIELD_IN = 0.35
const SHIELD_OUT = 0.45
/** Free-for-all: the bubble flickers for this many last ticks. */
const SHIELD_FLICKER_TICKS = 3 * TPS
const BADGE_FONT = `800 9px ${FONT_STACK}`
/** Turns-left badges, made once. */
const BADGE_TEXT: readonly string[] = Array.from({ length: 21 }, (_, n) => String(n))
/** Labels go under a mole this close to the top of the world, so they stay on screen. */
const LABELS_BELOW_Y = 46

/** A team colour's see-through shades for the bubble, made once per colour. */
interface BubbleShades {
  fill: string
  rim: string
  glow: string
}

export interface CritterPainter {
  /** The moles themselves, and the weapon in each controlled one's paws. Under the water. */
  drawBodies(ctx: CanvasRenderingContext2D, state: State, clock: number): void
  /**
   * Names, health, the markers, the aim and the power meters. Over everything.
   * `localSeat` is the seat this screen plays, or null at a shared keyboard;
   * a team is this screen's when its seat is (`seatOf`).
   */
  drawOverlays(ctx: CanvasRenderingContext2D, state: State, clock: number, localSeat: number | null): void
  /** A mole was hurt at `clock`: flash it. */
  hurt(id: number, clock: number): void
  /** A mole's shield went up (`on`) or wore off at `clock`. */
  shield(id: number, on: boolean, clock: number): void
  /** A mole was just selected at `clock`: ring it. */
  highlight(id: number, clock: number): void
  /** Forget everything remembered per mole. */
  clear(): void
}

/** The critter `team` controls, or -1. Reads nothing out of range. */
function selectedOf(state: State, team: number): number {
  const selected = state.selected
  return selected ? (selected[team] ?? -1) : -1
}

/** May `team` aim and fire right now? */
function mayAct(state: State, team: number): boolean {
  return state.phase === PHASE_FREE || (state.phase === PHASE_TURN && team === state.activeTeam)
}

/** A per-team number from a field that is an array per team. */
function perTeam(values: readonly number[] | undefined, team: number): number {
  const value = values ? values[team] : undefined
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function createCritterPainter(): CritterPainter {
  const hurtAt = new Float64Array(MAX_IDS).fill(-Infinity)
  const selectedAt = new Float64Array(MAX_IDS).fill(-Infinity)
  const movedAt = new Float64Array(MAX_IDS).fill(-Infinity)
  const lastX = new Float64Array(MAX_IDS).fill(NaN)
  // Health as text, redone only when the number changes.
  const hpShown = new Float64Array(MAX_IDS).fill(NaN)
  const hpText: string[] = new Array<string>(MAX_IDS).fill('')
  // The weapon tag per team, redone only when the weapon or its ammo changes.
  const tagWeapon = new Int32Array(TEAM_SLOTS).fill(-2)
  const tagAmmo = new Int32Array(TEAM_SLOTS).fill(-2)
  const tagText: string[] = new Array<string>(TEAM_SLOTS).fill('')
  const tagWidth = new Float64Array(TEAM_SLOTS).fill(-1)
  // The longest reload seen since each team's cooldown last started, so the
  // ring fills from empty whatever the simulation's numbers are.
  const reloadFrom = new Float64Array(TEAM_SLOTS)
  // When each mole's shield last went up or came down, and which.
  const shieldAt = new Float64Array(MAX_IDS).fill(-Infinity)
  const shieldUp = new Uint8Array(MAX_IDS)
  // Bubble shades by colour: teams are the players' own, so they are made as met.
  const shades = new Map<string, BubbleShades>()

  function shadesOf(color: string): BubbleShades {
    let found = shades.get(color)
    if (!found) {
      found = { fill: withAlpha(color, 0.16), rim: withAlpha(color, 0.85), glow: withAlpha(color, 0.35) }
      shades.set(color, found)
    }
    return found
  }

  function healthText(critter: Critter): string {
    const id = critter.id
    if (id < 0 || id >= MAX_IDS) return String(Math.max(0, critter.hp))
    if (hpShown[id] !== critter.hp) {
      hpShown[id] = critter.hp
      hpText[id] = String(Math.max(0, Math.round(critter.hp)))
    }
    return hpText[id]!
  }

  function weaponTag(state: State, team: number): string {
    if (team < 0 || team >= TEAM_SLOTS) return ''
    const weaponId = state.weapon[team] ?? WEAPON_ROCKET
    const rounds = state.ammo[team]?.[weaponId] ?? -1
    if (tagWeapon[team] !== weaponId || tagAmmo[team] !== rounds) {
      tagWeapon[team] = weaponId
      tagAmmo[team] = rounds
      const name = WEAPONS[weaponId]?.name ?? ''
      tagText[team] = rounds >= 0 ? `${name} ×${rounds}` : name
      tagWidth[team] = -1
    }
    return tagText[team]!
  }

  return {
    drawBodies(ctx, state, clock) {
      for (const critter of state.critters) {
        if (!critter.alive) continue
        const id = critter.id
        const known = id >= 0 && id < MAX_IDS
        let walking = false
        let flash = 0
        if (known) {
          if (critter.grounded && lastX[id] !== critter.x) movedAt[id] = clock
          lastX[id] = critter.x
          walking = clock - movedAt[id]! < WALK_LINGER
          const since = clock - hurtAt[id]!
          if (since < HURT_FLASH) flash = 1 - since / HURT_FLASH
        }
        // Thrown through the air, a mole leans with its sideways speed.
        const tilt = critter.grounded ? 0 : clamp(critter.vx * 0.09, -0.6, 0.6)
        // Breathing: a slow squash, out of step from mole to mole.
        const breathe = critter.grounded && !walking ? 1 + Math.sin(clock * 3.1 + id * 1.7) * 0.025 : 1
        // A hurt mole jolts sideways for a moment.
        const jolt = flash > 0 ? Math.sin(clock * 90) * 1.4 * flash : 0
        // The weapon goes in first, behind the mole, so it never hides the face.
        const holding = critter.grounded && selectedOf(state, critter.team) === id && mayAct(state, critter.team)
        const held = holding ? (state.weapon[critter.team] ?? WEAPON_ROCKET) : -1
        if (held >= 0 && held !== WEAPON_SHIELD) drawHeldWeapon(ctx, critter, held)
        drawMole(
          ctx,
          critter.x + jolt,
          critter.y,
          critter.facing,
          teamTheme(critter.team),
          !critter.grounded,
          walking ? clock * 16 : -1,
          breathe,
          flash,
          // A zombie lurches as it walks.
          critter.zombie > 0 && critter.grounded && walking ? Math.sin(clock * 7 + id) * 0.12 : tilt,
          isKin(critter),
          critter.zombie > 0,
          isQueen(state, critter),
        )
        // The shield crest is held up in front, not along the aim.
        if (held === WEAPON_SHIELD) {
          drawWeaponIcon(ctx, WEAPON_SHIELD, critter.x + critter.facing * 11, critter.y + 1, 12)
        }
        if (critter.shield > 0) {
          const since = known && shieldUp[id] === 1 ? clock - shieldAt[id]! : Infinity
          drawBubble(ctx, critter, state, clock, since, shadesOf(teamTheme(critter.team).color))
        }
      }
    },

    drawOverlays(ctx, state, clock, localSeat) {
      ctx.font = LABEL_FONT
      ctx.textAlign = 'center'
      ctx.textBaseline = 'alphabetic'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 3.5
      ctx.strokeStyle = TEXT_OUTLINE
      for (const critter of state.critters) {
        if (!critter.alive) continue
        const theme = teamTheme(critter.team)
        const x = Math.round(critter.x)
        const y = Math.round(critter.y)
        const below = y < LABELS_BELOW_Y
        // A Queen's labels sit a little higher, clear of her crown.
        const queen = isQueen(state, critter)
        const lift = queen && !below ? 5 : 0
        outlinedText(ctx, queen ? `Queen ${critterName(critter.team, critter.slot)}` : critterName(critter.team, critter.slot), x, below ? y + 38 : y - 30 - lift, theme.color)
        if (critter.zombie > 0) outlinedText(ctx, 'Zombie', x, below ? y + 25 : y - 17 - lift, ZOMBIE_EYE)
        else outlinedText(ctx, healthText(critter), x, below ? y + 25 : y - 17 - lift, theme.color)
      }

      // What is left of each shield: a badge of turns, or a draining ring.
      const free = state.phase === PHASE_FREE
      // A shield counts ticks in free-for-all and turns otherwise, whatever the phase.
      const ticking = state.rules.mode === MODE_FREE
      const shieldTicks = Math.max(1, (state.rules.shieldSeconds | 0) * TPS)
      for (const critter of state.critters) {
        if (!critter.alive || critter.shield <= 0) continue
        const theme = teamTheme(critter.team)
        const bx = critter.x
        const by = critter.y - BUBBLE_UP
        if (ticking) {
          const left = clamp(critter.shield / shieldTicks, 0, 1)
          ctx.beginPath()
          ctx.arc(bx, by, BUBBLE_R + 3, 0, TAU)
          ctx.lineWidth = 3.4
          ctx.strokeStyle = 'rgba(22, 15, 10, 0.55)'
          ctx.stroke()
          ctx.beginPath()
          ctx.arc(bx, by, BUBBLE_R + 3, -Math.PI / 2, -Math.PI / 2 + TAU * left)
          ctx.lineWidth = 2
          ctx.strokeStyle = theme.color
          ctx.stroke()
        } else {
          const turns = Math.max(0, Math.round(critter.shield))
          const cx = bx + 13
          const cy = by + 10
          ctx.beginPath()
          ctx.arc(cx, cy, 6, 0, TAU)
          ctx.fillStyle = theme.dark
          ctx.fill()
          ctx.lineWidth = 1.4
          ctx.strokeStyle = theme.color
          ctx.stroke()
          ctx.font = BADGE_FONT
          ctx.textBaseline = 'middle'
          ctx.fillStyle = '#ffffff'
          ctx.fillText(turns < BADGE_TEXT.length ? BADGE_TEXT[turns]! : String(turns), cx, cy + 0.5)
          ctx.textBaseline = 'alphabetic'
        }
      }

      // A shield coming up: a ring closing in on the bubble. Going down: one spreading away.
      for (const critter of state.critters) {
        const id = critter.id
        if (!critter.alive || id < 0 || id >= MAX_IDS) continue
        const since = clock - shieldAt[id]!
        const up = shieldUp[id] === 1
        const life = up ? SHIELD_IN : SHIELD_OUT
        if (!(since >= 0 && since < life)) continue
        const t = since / life
        const color = teamTheme(critter.team).color
        const r = up ? BUBBLE_R + 20 * (1 - t) * (1 - t) : BUBBLE_R + 16 * (1 - (1 - t) * (1 - t))
        ctx.globalAlpha = up ? 0.35 + 0.65 * (1 - t) : 1 - t
        ctx.beginPath()
        ctx.arc(critter.x, critter.y - BUBBLE_UP, r, 0, TAU)
        ctx.lineWidth = up ? 3 : 2.2
        ctx.strokeStyle = up ? '#ffffff' : color
        ctx.stroke()
        if (up) {
          ctx.beginPath()
          ctx.arc(critter.x, critter.y - BUBBLE_UP, r + 2.5, 0, TAU)
          ctx.lineWidth = 1.5
          ctx.strokeStyle = color
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }
      ctx.font = LABEL_FONT

      // A ring spreading from a mole that was just selected.
      for (const critter of state.critters) {
        const id = critter.id
        if (!critter.alive || id < 0 || id >= MAX_IDS) continue
        const since = clock - selectedAt[id]!
        if (!(since >= 0 && since < SELECT_RING)) continue
        const t = since / SELECT_RING
        ctx.globalAlpha = 1 - t
        ctx.beginPath()
        ctx.arc(critter.x, critter.y, 12 + 16 * (1 - (1 - t) * (1 - t)), 0, TAU)
        ctx.lineWidth = 3
        ctx.strokeStyle = teamTheme(critter.team).color
        ctx.stroke()
        ctx.globalAlpha = 1
      }

      const phase = state.phase
      if (!free && phase !== PHASE_TURN && phase !== PHASE_RETREAT) return
      const teams = state.selected ? Math.min(state.selected.length, state.rules.teams | 0, TEAM_SLOTS) : 0
      const chargeTicks = Math.max(1, (state.rules.chargeTicks | 0) || CHARGE_TICKS)
      for (let team = 0; team < teams; team += 1) {
        // Taking turns, only the active team is in control, whatever else is set.
        if (!free && team !== state.activeTeam) continue
        const critter = state.critters[selectedOf(state, team)]
        if (!critter || !critter.alive) continue
        const theme = teamTheme(team)
        // Online, the other player's mole is marked, but more quietly than this one's.
        const mine = localSeat === null || seatOf(team) === localSeat
        if (!mine) ctx.globalAlpha = DIM_ALPHA
        const bob = (Math.sin(clock * 6.5 + team * 1.9) * 0.5 + 0.5) * 7
        // Never off the top of the world: at worst it sits on the mole's hat.
        const tip = Math.max(critter.y - 44 - (mine ? bob : bob * 0.4), 20)
        drawMarker(ctx, critter.x, tip, theme, mine ? 1 : 0.72)
        if (mayAct(state, team)) {
          const cooldown = free ? perTeam(state.cooldown, team) : 0
          if (cooldown > reloadFrom[team]!) reloadFrom[team] = cooldown
          else if (cooldown <= 0) reloadFrom[team] = 0
          const reload = cooldown > 0 ? 1 - cooldown / Math.max(reloadFrom[team]!, 1) : 1
          drawAim(ctx, critter, perTeam(state.charge, team) / chargeTicks, theme, reload, mine ? 1 : DIM_ALPHA)
        }
        ctx.globalAlpha = 1
        // At a shared keyboard in free-for-all, a tag says which weapon each mole holds.
        if (free && localSeat === null) {
          const text = weaponTag(state, team)
          if (text) {
            ctx.font = TAG_FONT
            if (tagWidth[team]! < 0) tagWidth[team] = ctx.measureText(text).width
            const icon = TAG_H - 1
            const w = tagWidth[team]! + 12 + icon
            const x = Math.round(critter.x)
            const y = Math.round(critter.y) + (critter.y < LABELS_BELOW_Y ? TAG_Y + 28 : TAG_Y)
            // Nothing left of it: the tag greys out, as the weapon bar does.
            if (tagAmmo[team] === 0) ctx.globalAlpha = 0.5
            roundRectPath(ctx, x - w / 2, y - TAG_H / 2, w, TAG_H, TAG_H / 2)
            ctx.fillStyle = 'rgba(14, 10, 8, 0.74)'
            ctx.fill()
            ctx.lineWidth = 1
            ctx.strokeStyle = theme.color
            ctx.stroke()
            drawWeaponIcon(ctx, tagWeapon[team]!, x - w / 2 + 4 + icon / 2, y, icon)
            ctx.textBaseline = 'middle'
            ctx.fillStyle = theme.color
            ctx.fillText(text, x + (icon + 2) / 2, y + 0.5)
            ctx.textBaseline = 'alphabetic'
            ctx.globalAlpha = 1
          }
        }
      }
    },

    hurt(id, clock) {
      if (id >= 0 && id < MAX_IDS) hurtAt[id] = clock
    },

    shield(id, on, clock) {
      if (id < 0 || id >= MAX_IDS) return
      shieldAt[id] = clock
      shieldUp[id] = on ? 1 : 0
    },

    highlight(id, clock) {
      if (id >= 0 && id < MAX_IDS) selectedAt[id] = clock
    },

    clear() {
      hurtAt.fill(-Infinity)
      selectedAt.fill(-Infinity)
      movedAt.fill(-Infinity)
      lastX.fill(NaN)
      hpShown.fill(NaN)
      tagWeapon.fill(-2)
      tagAmmo.fill(-2)
      tagWidth.fill(-1)
      reloadFrom.fill(0)
      shieldAt.fill(-Infinity)
      shieldUp.fill(0)
      shades.clear()
    },
  }
}

/** An ellipse as its own closed subpath, so several can share one fill. */
function oval(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, rotation = 0): void {
  ctx.moveTo(x + rx * Math.cos(rotation), y + rx * Math.sin(rotation))
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU)
}

/**
 * One mole, drawn facing right in its own frame and mirrored for the left.
 * `walk` is a stride phase in radians, or negative when standing.
 */
function drawMole(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  facing: number,
  team: TeamTheme,
  airborne: boolean,
  walk: number,
  breathe: number,
  flash: number,
  tilt: number,
  kin = false,
  zombie = false,
  queen = false,
): void {
  ctx.save()
  ctx.translate(x, y)
  if (tilt !== 0) ctx.rotate(tilt)
  ctx.scale(facing < 0 ? -1 : 1, 1)
  if (breathe !== 1) {
    // Squash about the feet, so breathing never lifts the mole off the ground.
    ctx.translate(0, CRITTER_R)
    ctx.scale(2 - breathe, breathe)
    ctx.translate(0, -CRITTER_R)
  }

  // Feet, behind the body. They shuffle when walking and dangle in the air.
  const stride = walk >= 0 ? Math.sin(walk) * 1.8 : 0
  const drop = airborne ? 1.8 : 0
  ctx.fillStyle = PAW
  ctx.beginPath()
  oval(ctx, -4.6 + stride, 8.5 + drop, 2.9, 1.5)
  oval(ctx, 2.4 - stride, 8.7 + drop - (walk >= 0 ? Math.max(0, Math.cos(walk)) * 0.8 : 0), 2.9, 1.5)
  ctx.fill()

  // Body and belly.
  ctx.beginPath()
  ctx.ellipse(0, 1, 9.2, 8.4, 0, 0, TAU)
  ctx.fillStyle = zombie ? ZOMBIE_FUR : FUR
  ctx.fill()
  ctx.lineWidth = 1.3
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  ctx.ellipse(3.2, 3.8, 5.2, 4.3, -0.2, 0, TAU)
  ctx.fillStyle = zombie ? ZOMBIE_BELLY : FUR_BELLY
  ctx.fill()

  if (flash > 0) {
    ctx.globalAlpha = flash * 0.85
    ctx.beginPath()
    ctx.ellipse(0, 1, 9.2, 8.4, 0, 0, TAU)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.globalAlpha = 1
  }

  // The big digging paw: tucked in front of the belly, or flung up in the
  // air. A zombie's reaches straight out ahead.
  ctx.beginPath()
  if (zombie) ctx.ellipse(11.6, 3.2, 3.6, 2.1, 0.1, 0, TAU)
  else if (airborne) ctx.ellipse(8, -0.8, 3.3, 2.3, -1.0, 0, TAU)
  else ctx.ellipse(7.4, 5.2 + (walk >= 0 ? Math.cos(walk) * 0.7 : 0), 3.3, 2.3, -0.35, 0, TAU)
  ctx.fillStyle = PAW
  ctx.fill()
  ctx.lineWidth = 0.8
  ctx.strokeStyle = PAW_EDGE
  ctx.stroke()

  // Snout, nose and whiskers.
  ctx.beginPath()
  ctx.ellipse(10.2, -0.6, 4.7, 2.5, -0.12, 0, TAU)
  ctx.fillStyle = zombie ? ZOMBIE_SNOUT : SNOUT
  ctx.fill()
  ctx.lineWidth = 0.8
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(14.4, -1.2, 1.7, 0, TAU)
  ctx.fillStyle = NOSE
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(11.8, 0.6)
  ctx.lineTo(16.9, -0.8)
  ctx.moveTo(11.8, 1.2)
  ctx.lineTo(16.6, 2.7)
  ctx.lineWidth = 0.6
  ctx.strokeStyle = 'rgba(32, 22, 18, 0.75)'
  ctx.stroke()

  // A small eye with a glint, just under the brim; a zombie's stares, glowing.
  ctx.beginPath()
  ctx.arc(5.6, -2.9, zombie ? 1.7 : 1.35, 0, TAU)
  ctx.fillStyle = zombie ? ZOMBIE_EYE : EYE
  ctx.fill()
  ctx.beginPath()
  if (zombie) ctx.arc(5.9, -2.9, 0.45, 0, TAU)
  else ctx.arc(6, -3.3, 0.5, 0, TAU)
  ctx.fillStyle = zombie ? EYE : '#ffffff'
  ctx.fill()

  if (kin) {
    drawCap(ctx, team)
    ctx.restore()
    return
  }

  // The hard hat: dome in the team colour, a shine, the brim, the lamp.
  ctx.beginPath()
  ctx.arc(-0.4, -5.4, 7, Math.PI, 0)
  ctx.closePath()
  ctx.fillStyle = team.color
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(-0.4, -5.4, 4.6, Math.PI * 1.12, Math.PI * 1.42)
  ctx.lineWidth = 1.5
  ctx.strokeStyle = team.light
  ctx.stroke()
  roundRectPath(ctx, -8.6, -6.4, 19.6, 2.4, 1.2)
  ctx.fillStyle = team.dark
  ctx.fill()
  ctx.lineWidth = 0.8
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(5, -9.4, 1.9, 0, TAU)
  ctx.fillStyle = LAMP
  ctx.fill()
  ctx.lineWidth = 0.7
  ctx.strokeStyle = '#5e4c16'
  ctx.stroke()
  if (queen) drawCrown(ctx)

  ctx.restore()
}

/** A Queen's crown, on top of her hard hat: a gold band and three points with jewels. */
function drawCrown(ctx: CanvasRenderingContext2D): void {
  ctx.beginPath()
  ctx.moveTo(-5.6, -11)
  ctx.lineTo(-6.2, -18)
  ctx.lineTo(-3, -14.4)
  ctx.lineTo(-0.4, -19.6)
  ctx.lineTo(2.2, -14.4)
  ctx.lineTo(5.4, -18)
  ctx.lineTo(4.8, -11)
  ctx.closePath()
  ctx.fillStyle = '#ffcf3f'
  ctx.fill()
  ctx.lineWidth = 0.9
  ctx.strokeStyle = '#7a5a0e'
  ctx.stroke()
  ctx.fillStyle = '#e0503a'
  for (const [x, y] of [[-6.2, -18], [-0.4, -19.6], [5.4, -18]] as const) {
    ctx.beginPath()
    ctx.arc(x, y, 1.1, 0, TAU)
    ctx.fill()
  }
}

/** A kin's knitted cap: a soft dome in the team colour, a ribbed band, a bobble. */
function drawCap(ctx: CanvasRenderingContext2D, team: TeamTheme): void {
  ctx.beginPath()
  ctx.moveTo(-7.4, -4.6)
  ctx.bezierCurveTo(-7.6, -12.6, 6.6, -13.4, 7.2, -4.6)
  ctx.closePath()
  ctx.fillStyle = team.color
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  // The knit: two soft lines down the dome.
  ctx.beginPath()
  ctx.moveTo(-2.6, -5)
  ctx.quadraticCurveTo(-3, -9, -1.2, -11.2)
  ctx.moveTo(2.4, -5)
  ctx.quadraticCurveTo(2.8, -9, 1.6, -11.2)
  ctx.lineWidth = 0.7
  ctx.strokeStyle = team.dark
  ctx.stroke()
  // The turned-up band, ribbed.
  roundRectPath(ctx, -8.2, -6.2, 16.2, 3.4, 1.6)
  ctx.fillStyle = team.dark
  ctx.fill()
  ctx.lineWidth = 0.8
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  for (let rx = -6.4; rx <= 6.4; rx += 2.1) {
    ctx.moveTo(rx, -5.7)
    ctx.lineTo(rx, -3.3)
  }
  ctx.lineWidth = 0.6
  ctx.strokeStyle = team.color
  ctx.stroke()
  // The bobble.
  ctx.beginPath()
  ctx.arc(-0.6, -12.8, 2.6, 0, TAU)
  ctx.fillStyle = team.light
  ctx.fill()
  ctx.lineWidth = 0.8
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
}

/**
 * The selected weapon, held along the aim so the aim reads before the crosshair
 * does. Drawn behind the mole, so it is sized to reach well past the body.
 */
function drawHeldWeapon(ctx: CanvasRenderingContext2D, critter: Critter, weapon: number): void {
  const aim = aimVector(critter)
  ctx.save()
  ctx.translate(critter.x + critter.facing * 1.5, critter.y + 2.5)
  ctx.rotate(Math.atan2(aim.y, aim.x))
  // Keep the weapon's underside down whichever way the mole faces.
  if (critter.facing < 0) ctx.scale(1, -1)
  ctx.lineWidth = 0.9
  ctx.strokeStyle = OUTLINE
  if (weapon === WEAPON_SHOTGUN) {
    ctx.fillStyle = '#7a4a26'
    ctx.fillRect(2, -1.2, 8, 3.4)
    ctx.fillStyle = '#3b3c42'
    ctx.fillRect(9, -1.6, 14, 2.4)
    ctx.strokeRect(9, -1.6, 14, 2.4)
  } else if (weapon === WEAPON_DIGGER) {
    // The digger itself, nose out along the aim.
    drawWeaponIcon(ctx, WEAPON_DIGGER, 13, 0, 15)
  } else if (weapon === WEAPON_ZOMBIE) {
    // The bomb in the paw, upright whatever the aim.
    ctx.translate(12.5, 0)
    if (critter.facing < 0) ctx.scale(1, -1)
    ctx.rotate(-Math.atan2(aim.y, aim.x))
    drawWeaponIcon(ctx, WEAPON_ZOMBIE, 0, -1, 12)
  } else if (weapon === WEAPON_GRENADE || weapon === WEAPON_CLUSTER) {
    ctx.beginPath()
    ctx.arc(12.5, 0, 3.6, 0, TAU)
    ctx.fillStyle = weapon === WEAPON_GRENADE ? '#4a7a3a' : '#c2452f'
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#b9bfc6'
    ctx.fillRect(11.5, -5.6, 2, 2.2)
  } else {
    // The rocket tube.
    ctx.fillStyle = '#556341'
    ctx.fillRect(0, -2.3, 22, 4.6)
    ctx.strokeRect(0, -2.3, 22, 4.6)
    ctx.fillStyle = '#c9b458'
    ctx.fillRect(13, -2.3, 1.8, 4.6)
    ctx.fillStyle = '#262c1c'
    ctx.fillRect(21, -2.8, 2.4, 5.6)
  }
  ctx.restore()
}

/**
 * The shield bubble round a mole: a see-through tint of its team's colour, a
 * rim, and a glint that drifts round it. `since` is seconds since it went up
 * (Infinity when unknown), for the pop-in; in free-for-all it flickers in its
 * last seconds.
 */
function drawBubble(
  ctx: CanvasRenderingContext2D,
  critter: Critter,
  state: State,
  clock: number,
  since: number,
  shade: BubbleShades,
): void {
  const ticking = state.rules.mode === MODE_FREE
  if (ticking && critter.shield < SHIELD_FLICKER_TICKS && Math.floor(clock * 9) % 2 === 1) return
  // Pops in with a little overshoot.
  let grow = 1
  if (since < SHIELD_IN) {
    const t = since / SHIELD_IN
    grow = 1 + Math.sin(t * Math.PI) * 0.18 - (1 - t) * (1 - t) * 0.6
  }
  const r = BUBBLE_R * grow + Math.sin(clock * 2.4 + critter.id) * 0.5
  const x = critter.x
  const y = critter.y - BUBBLE_UP
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.fillStyle = shade.fill
  ctx.fill()
  ctx.lineWidth = 3.5
  ctx.strokeStyle = shade.glow
  ctx.stroke()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = shade.rim
  ctx.stroke()
  // The glint, drifting slowly round the top.
  const a = -2.2 + Math.sin(clock * 0.9 + critter.id) * 0.35
  ctx.beginPath()
  ctx.arc(x, y, r - 3, a, a + 0.85)
  ctx.lineCap = 'round'
  ctx.lineWidth = 2
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(x + Math.cos(a + 1.2) * (r - 4), y + Math.sin(a + 1.2) * (r - 4), 1.1, 0, TAU)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.7)'
  ctx.fill()
  ctx.lineCap = 'butt'
}

/**
 * Placing moles: the mole being placed, drawn see-through where it would land
 * if put down at (px, py), with its name, a marker over it and a ring at the
 * point itself. Where it cannot go, a red cross at the point instead.
 */
export function drawPlacing(ctx: CanvasRenderingContext2D, state: State, clock: number, px: number, py: number): void {
  const critter = state.critters[state.activeCritter]
  if (!critter) return
  const theme = teamTheme(critter.team)
  const spot = placeSpot(state, px, py)
  ctx.save()
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  if (!spot) {
    ctx.strokeStyle = TEXT_OUTLINE
    ctx.lineWidth = 5
    crossAt(ctx, px, py)
    ctx.strokeStyle = '#ff5d5d'
    ctx.lineWidth = 2.5
    crossAt(ctx, px, py)
    ctx.restore()
    return
  }
  // The point, and a dotted drop line from it to where the mole will stand.
  ctx.strokeStyle = withAlpha(theme.color, 0.9)
  ctx.beginPath()
  ctx.arc(px, py, 6, 0, TAU)
  ctx.stroke()
  if (spot.y - py > 14) {
    ctx.setLineDash([3, 5])
    ctx.beginPath()
    ctx.moveTo(px, py + 6)
    ctx.lineTo(spot.x, spot.y - CRITTER_R - 4)
    ctx.stroke()
    ctx.setLineDash([])
  }
  ctx.globalAlpha = 0.55 + Math.sin(clock * 5) * 0.15
  drawMole(ctx, spot.x, spot.y, spot.x < WORLD_W / 2 ? 1 : -1, theme, false, -1, 1, 0, 0, false)
  ctx.globalAlpha = 1
  drawMarker(ctx, spot.x, spot.y - 34 - Math.abs(Math.sin(clock * 4)) * 4, theme, 0.8)
  ctx.font = LABEL_FONT
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3.5
  ctx.strokeStyle = TEXT_OUTLINE
  outlinedText(ctx, critterName(critter.team, critter.slot), spot.x, spot.y - 17, theme.color)
  ctx.restore()
}

function crossAt(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.beginPath()
  ctx.moveTo(x - 7, y - 7)
  ctx.lineTo(x + 7, y + 7)
  ctx.moveTo(x + 7, y - 7)
  ctx.lineTo(x - 7, y + 7)
  ctx.stroke()
}

/** A downward arrow in the team colour, white-edged so it reads on any ground. `s` scales it about its tip. */
function drawMarker(ctx: CanvasRenderingContext2D, x: number, tip: number, team: TeamTheme, s = 1): void {
  ctx.beginPath()
  ctx.moveTo(x, tip)
  ctx.lineTo(x - 9 * s, tip - 10 * s)
  ctx.lineTo(x - 3.5 * s, tip - 10 * s)
  ctx.lineTo(x - 3.5 * s, tip - 18 * s)
  ctx.lineTo(x + 3.5 * s, tip - 18 * s)
  ctx.lineTo(x + 3.5 * s, tip - 10 * s)
  ctx.lineTo(x + 9 * s, tip - 10 * s)
  ctx.closePath()
  ctx.lineJoin = 'round'
  ctx.lineWidth = 4
  ctx.strokeStyle = TEXT_OUTLINE
  ctx.stroke()
  ctx.lineWidth = 1.6
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.fillStyle = team.color
  ctx.fill()
}

/**
 * The crosshair, a dotted guide to it, and — while charging — the power meter
 * along it (`power` 0 to 1, the charge against the rules' time to full power). `reload` below 1 is a team reloading: the crosshair fades and a
 * ring fills round it. `alpha` is the caller's opacity, kept throughout.
 */
function drawAim(
  ctx: CanvasRenderingContext2D,
  critter: Critter,
  power: number,
  team: TeamTheme,
  reload: number,
  alpha: number,
): void {
  const aim = aimVector(critter)
  const x = critter.x
  const y = critter.y
  const cx = x + aim.x * CROSSHAIR_AT
  const cy = y + aim.y * CROSSHAIR_AT
  ctx.lineCap = 'round'

  if (power > 0) {
    power = clamp(power, 0, 1)
    // The whole track faintly, so the player can see how far there is to go.
    ctx.beginPath()
    for (let k = 0; k < POWER_DOTS; k += 1) {
      const d = POWER_FROM + k * POWER_STEP
      const r = 1.4 + k * 0.3
      ctx.moveTo(x + aim.x * d + r, y + aim.y * d)
      ctx.arc(x + aim.x * d, y + aim.y * d, r, 0, TAU)
    }
    ctx.fillStyle = 'rgba(20, 14, 10, 0.35)'
    ctx.fill()
    const lit = Math.ceil(power * POWER_DOTS)
    for (let k = 0; k < lit; k += 1) {
      const d = POWER_FROM + k * POWER_STEP
      ctx.beginPath()
      ctx.arc(x + aim.x * d, y + aim.y * d, 1.4 + k * 0.3, 0, TAU)
      ctx.fillStyle = POWER_COLOURS[k]!
      ctx.fill()
    }
  } else {
    ctx.setLineDash(DOTTED)
    ctx.beginPath()
    ctx.moveTo(x + aim.x * 17, y + aim.y * 17)
    ctx.lineTo(x + aim.x * (CROSSHAIR_AT - 9), y + aim.y * (CROSSHAIR_AT - 9))
    ctx.lineWidth = 1.6
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)'
    ctx.stroke()
    ctx.setLineDash(SOLID)
  }

  const reloading = reload < 1
  if (reloading) {
    // The ring: a dark track, then the reload so far in the team colour, from twelve o'clock.
    ctx.beginPath()
    ctx.arc(cx, cy, 14, 0, TAU)
    ctx.lineWidth = 4.5
    ctx.strokeStyle = TEXT_OUTLINE
    ctx.stroke()
    const done = clamp(reload, 0, 1)
    if (done > 0) {
      ctx.beginPath()
      ctx.arc(cx, cy, 14, -Math.PI / 2, -Math.PI / 2 + TAU * done)
      ctx.lineWidth = 2.6
      ctx.strokeStyle = team.color
      ctx.stroke()
    }
    ctx.globalAlpha = alpha * 0.45
  }

  // Crosshair: dark under light, so it reads over sky and soil.
  for (let pass = 0; pass < 2; pass += 1) {
    ctx.beginPath()
    ctx.moveTo(cx + 6, cy)
    ctx.arc(cx, cy, 6, 0, TAU)
    ctx.moveTo(cx - 11, cy)
    ctx.lineTo(cx - 3, cy)
    ctx.moveTo(cx + 3, cy)
    ctx.lineTo(cx + 11, cy)
    ctx.moveTo(cx, cy - 11)
    ctx.lineTo(cx, cy - 3)
    ctx.moveTo(cx, cy + 3)
    ctx.lineTo(cx, cy + 11)
    ctx.lineWidth = pass === 0 ? 3.6 : 1.6
    ctx.strokeStyle = pass === 0 ? TEXT_OUTLINE : '#ffffff'
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.arc(cx, cy, 1.8, 0, TAU)
  ctx.fillStyle = team.color
  ctx.fill()
  ctx.lineCap = 'butt'
  ctx.globalAlpha = alpha
}
