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

import {
  CHARGE_TICKS,
  CRITTER_R,
  PHASE_FREE,
  PHASE_RETREAT,
  PHASE_TURN,
  WEAPONS,
  WEAPON_CLUSTER,
  WEAPON_GRENADE,
  WEAPON_ROCKET,
  WEAPON_SHOTGUN,
  aimVector,
  type Critter,
  type State,
} from '../sim/index.js'
import { critterName, teamTheme, type TeamTheme } from '../theme.js'
import { FONT_STACK, TEXT_OUTLINE, clamp, outlinedText, roundRectPath } from './canvas-util.js'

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
const MAX_TEAMS = 8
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

/** More than any rules allow (two teams of six); ids past it are drawn but not remembered. */
const MAX_IDS = 64

export interface CritterPainter {
  /** The moles themselves, and the weapon in each controlled one's paws. Under the water. */
  drawBodies(ctx: CanvasRenderingContext2D, state: State, clock: number): void
  /**
   * Names, health, the markers, the aim and the power meters. Over everything.
   * `localTeam` is the team this screen plays, or null at a shared keyboard.
   */
  drawOverlays(ctx: CanvasRenderingContext2D, state: State, clock: number, localTeam: number | null): void
  /** A mole was hurt at `clock`: flash it. */
  hurt(id: number, clock: number): void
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
  const tagWeapon = new Int32Array(MAX_TEAMS).fill(-2)
  const tagAmmo = new Int32Array(MAX_TEAMS).fill(-2)
  const tagText: string[] = new Array<string>(MAX_TEAMS).fill('')
  const tagWidth = new Float64Array(MAX_TEAMS).fill(-1)
  // The longest reload seen since each team's cooldown last started, so the
  // ring fills from empty whatever the simulation's numbers are.
  const reloadFrom = new Float64Array(MAX_TEAMS)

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
    if (team < 0 || team >= MAX_TEAMS) return ''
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
        if (critter.grounded && selectedOf(state, critter.team) === id && mayAct(state, critter.team)) {
          drawHeldWeapon(ctx, critter, state.weapon[critter.team] ?? WEAPON_ROCKET)
        }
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
          tilt,
        )
      }
    },

    drawOverlays(ctx, state, clock, localTeam) {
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
        outlinedText(ctx, critterName(critter.team, critter.slot), x, y - 30, theme.color)
        outlinedText(ctx, healthText(critter), x, y - 17, theme.color)
      }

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
      const free = phase === PHASE_FREE
      if (!free && phase !== PHASE_TURN && phase !== PHASE_RETREAT) return
      const teams = state.selected ? Math.min(state.selected.length, MAX_TEAMS) : 0
      for (let team = 0; team < teams; team += 1) {
        // Taking turns, only the active team is in control, whatever else is set.
        if (!free && team !== state.activeTeam) continue
        const critter = state.critters[selectedOf(state, team)]
        if (!critter || !critter.alive) continue
        const theme = teamTheme(team)
        // Online, the other player's mole is marked, but more quietly than this one's.
        const mine = localTeam === null || localTeam === team
        if (!mine) ctx.globalAlpha = DIM_ALPHA
        const bob = (Math.sin(clock * 6.5 + team * 1.9) * 0.5 + 0.5) * 7
        drawMarker(ctx, critter.x, critter.y - 44 - (mine ? bob : bob * 0.4), theme, mine ? 1 : 0.72)
        if (mayAct(state, team)) {
          const cooldown = free ? perTeam(state.cooldown, team) : 0
          if (cooldown > reloadFrom[team]!) reloadFrom[team] = cooldown
          else if (cooldown <= 0) reloadFrom[team] = 0
          const reload = cooldown > 0 ? 1 - cooldown / Math.max(reloadFrom[team]!, 1) : 1
          drawAim(ctx, critter, perTeam(state.charge, team), theme, reload, mine ? 1 : DIM_ALPHA)
        }
        ctx.globalAlpha = 1
        // At a shared keyboard in free-for-all, a tag says which weapon each mole holds.
        if (free && localTeam === null) {
          const text = weaponTag(state, team)
          if (text) {
            ctx.font = TAG_FONT
            if (tagWidth[team]! < 0) tagWidth[team] = ctx.measureText(text).width
            const w = tagWidth[team]! + 10
            const x = Math.round(critter.x)
            const y = Math.round(critter.y) + TAG_Y
            roundRectPath(ctx, x - w / 2, y - TAG_H / 2, w, TAG_H, TAG_H / 2)
            ctx.fillStyle = 'rgba(14, 10, 8, 0.74)'
            ctx.fill()
            ctx.lineWidth = 1
            ctx.strokeStyle = theme.color
            ctx.stroke()
            ctx.textBaseline = 'middle'
            ctx.fillStyle = theme.color
            ctx.fillText(text, x, y + 0.5)
            ctx.textBaseline = 'alphabetic'
          }
        }
      }
    },

    hurt(id, clock) {
      if (id >= 0 && id < MAX_IDS) hurtAt[id] = clock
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
  ctx.fillStyle = FUR
  ctx.fill()
  ctx.lineWidth = 1.3
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  ctx.ellipse(3.2, 3.8, 5.2, 4.3, -0.2, 0, TAU)
  ctx.fillStyle = FUR_BELLY
  ctx.fill()

  if (flash > 0) {
    ctx.globalAlpha = flash * 0.85
    ctx.beginPath()
    ctx.ellipse(0, 1, 9.2, 8.4, 0, 0, TAU)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.globalAlpha = 1
  }

  // The big digging paw: tucked in front of the belly, or flung up in the air.
  ctx.beginPath()
  if (airborne) ctx.ellipse(8, -0.8, 3.3, 2.3, -1.0, 0, TAU)
  else ctx.ellipse(7.4, 5.2 + (walk >= 0 ? Math.cos(walk) * 0.7 : 0), 3.3, 2.3, -0.35, 0, TAU)
  ctx.fillStyle = PAW
  ctx.fill()
  ctx.lineWidth = 0.8
  ctx.strokeStyle = PAW_EDGE
  ctx.stroke()

  // Snout, nose and whiskers.
  ctx.beginPath()
  ctx.ellipse(10.2, -0.6, 4.7, 2.5, -0.12, 0, TAU)
  ctx.fillStyle = SNOUT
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

  // A small eye with a glint, just under the brim.
  ctx.beginPath()
  ctx.arc(5.6, -2.9, 1.35, 0, TAU)
  ctx.fillStyle = EYE
  ctx.fill()
  ctx.beginPath()
  ctx.arc(6, -3.3, 0.5, 0, TAU)
  ctx.fillStyle = '#ffffff'
  ctx.fill()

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

  ctx.restore()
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
 * along it. `reload` below 1 is a team reloading: the crosshair fades and a
 * ring fills round it. `alpha` is the caller's opacity, kept throughout.
 */
function drawAim(
  ctx: CanvasRenderingContext2D,
  critter: Critter,
  charge: number,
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

  if (charge > 0) {
    const power = clamp(charge / CHARGE_TICKS, 0, 1)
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
