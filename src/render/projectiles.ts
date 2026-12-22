// THE THINGS IN FLIGHT. Each kind drawn a little larger than its physical
// radius (PROJECTILE_R is 3 px, which is a speck once the canvas is scaled),
// so a player can follow it across the sky.
//
// The digger is the one that spends most of its life inside the ground. It is
// drawn on top of the painted earth with a pale halo, so it reads in its
// tunnel: tumbling a little while it falls, shivering while it tunnels, and,
// taking turns, dimmed with a slow ring in its team's colour while it lies
// waiting for the next turn. Broken out into the open, it tumbles as it drops.
//
// The roller turns as it rolls, carries a ring in its team's colour so both
// players know whose it is, and blinks faster as its fuse runs down.
//
// Fire and poison stay about: flames flicker where they lie, and a poison
// cloud swirls, with the turns it has left on it.

import {
  MODE_FREE,
  PROJ_BOMBLET,
  PROJ_CLOUD,
  PROJ_CLUSTER,
  PROJ_CRATE,
  PROJ_TRUFFLE,
  TRUFFLE_R,
  CRATE_HALF,
  PROJ_DIGBOMB,
  PROJ_DIGGER,
  PROJ_FLAME,
  PROJ_GRENADE,
  PROJ_MOLOTOV,
  PROJ_POISON,
  PROJ_ZOMBIE,
  PROJ_ROCKET,
  PROJ_ROLLER,
  TPS,
  WEAPON_DIGGER,
  WEAPON_MOLOTOV,
  WEAPON_POISON,
  WEAPON_ZOMBIE,
  type Projectile,
  type State,
} from '../sim/index.js'
import { teamTheme } from '../theme.js'
import { diggerResting } from './camera.js'
import { FONT_STACK, TEXT_OUTLINE, outlinedText, roundRectPath } from './canvas-util.js'
import { drawWeaponIcon } from './weapon-icons.js'

const TAU = Math.PI * 2
const OUTLINE = '#1a1512'
const FUSE_FONT = `700 13px ${FONT_STACK}`
/** Fuse readouts, so a countdown never builds a string per frame. */
const FUSE_TEXT: readonly string[] = Array.from({ length: 31 }, (_, n) => String(n))

/** The digger, drawn this many world pixels long. */
const DIGGER_SIZE = 18
/** Seconds between the rings a waiting digger sends out. */
const DIGGER_PULSE = 1.4
/**
 * The roller's physical circle is 3 px; it is drawn twice that, so it is
 * lifted to sit on the ground rather than sink into it.
 */
const PROJECTILE_LIFT = -3

export function drawProjectiles(ctx: CanvasRenderingContext2D, state: State, clock: number): void {
  const list = state.projectiles
  if (list.length === 0) return
  // Clouds first, behind everything else in flight.
  for (const p of list) if (p.kind === PROJ_CLOUD) drawCloud(ctx, p, state.rules.poisonRadius, clock)
  for (const p of list) {
    if (p.kind === PROJ_ROCKET) drawRocket(ctx, p)
    else if (p.kind === PROJ_FLAME) drawFlame(ctx, p, clock)
    else if (p.kind === PROJ_MOLOTOV) drawWeaponIcon(ctx, WEAPON_MOLOTOV, p.x, p.y, 14, p.age * 0.3)
    else if (p.kind === PROJ_POISON) drawWeaponIcon(ctx, WEAPON_POISON, p.x, p.y, 14, Math.sin(p.age * 0.2) * 0.4)
    else if (p.kind === PROJ_ZOMBIE) drawWeaponIcon(ctx, WEAPON_ZOMBIE, p.x, p.y, 14, Math.sin(p.age * 0.25) * 0.5)
    else if (p.kind === PROJ_DIGGER) drawDigger(ctx, p, diggerResting(state, p), clock)
    else if (p.kind === PROJ_DIGBOMB) drawDigger(ctx, p, false, clock)
    else if (p.kind === PROJ_ROLLER) drawRoller(ctx, p, clock)
    else if (p.kind === PROJ_GRENADE) drawGrenade(ctx, p, '#4a7a3a', false)
    else if (p.kind === PROJ_CLUSTER) drawGrenade(ctx, p, '#c2452f', true)
    else if (p.kind === PROJ_BOMBLET) drawBomblet(ctx, p)
    else if (p.kind === PROJ_CRATE) drawCrate(ctx, p, clock)
    else if (p.kind === PROJ_TRUFFLE) drawTruffle(ctx, p, clock)
  }
  // Fuse countdowns last, on top of every body, in one batch of text state.
  ctx.font = FUSE_FONT
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3.5
  ctx.strokeStyle = TEXT_OUTLINE
  for (const p of list) {
    if (p.kind !== PROJ_GRENADE && p.kind !== PROJ_CLUSTER && p.kind !== PROJ_ROLLER) continue
    const seconds = Math.max(0, Math.min(FUSE_TEXT.length - 1, Math.ceil(p.fuse / TPS)))
    outlinedText(ctx, FUSE_TEXT[seconds]!, p.x, p.y - (p.kind === PROJ_ROLLER ? 13 : 11), seconds <= 1 ? '#ff6b5b' : '#ffffff')
  }
  // A cloud's turns left (its seconds in free-for-all), on its top edge.
  const free = state.rules.mode === MODE_FREE
  for (const p of list) {
    if (p.kind !== PROJ_CLOUD) continue
    const left = free ? Math.ceil(p.fuse / TPS) : p.fuse
    const text = free ? `${left}s` : left === 1 ? 'last turn' : `${left} turns`
    outlinedText(ctx, text, p.x, p.y - state.rules.poisonRadius * 0.55, '#d8f7b8')
  }
}

/**
 * A supply crate: a wooden box with a red cross (health) or the weapon in it
 * on its face, under a striped parachute while it is coming down.
 */
/**
 * A truffle: a knobbly dark lump, seen through the earth it is buried in so
 * everybody knows where to dig, with a ring that pulses and a glint.
 */
function drawTruffle(ctx: CanvasRenderingContext2D, p: Projectile, clock: number): void {
  const r = TRUFFLE_R
  const pulse = (clock * 0.8 + p.x * 0.013) % 1
  ctx.save()
  ctx.translate(p.x, p.y)
  // A soft light behind it, so it reads against the earth.
  const light = ctx.createRadialGradient(0, 0, r * 0.5, 0, 0, r * 2.8)
  light.addColorStop(0, 'rgba(255, 236, 170, 0.85)')
  light.addColorStop(1, 'rgba(255, 236, 170, 0)')
  ctx.fillStyle = light
  ctx.beginPath()
  ctx.arc(0, 0, r * 2.8, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(0, 0, r + 3 + pulse * 11, 0, Math.PI * 2)
  ctx.globalAlpha = 0.8 * (1 - pulse)
  ctx.lineWidth = 2
  ctx.strokeStyle = '#ffe9a8'
  ctx.stroke()
  ctx.globalAlpha = 1
  ctx.beginPath()
  for (let k = 0; k < 9; k += 1) {
    const a = (k / 9) * Math.PI * 2
    const bump = r + (k % 2 === 0 ? 1.2 : -0.4)
    if (k === 0) ctx.moveTo(Math.cos(a) * bump, Math.sin(a) * bump)
    else ctx.lineTo(Math.cos(a) * bump, Math.sin(a) * bump)
  }
  ctx.closePath()
  ctx.fillStyle = '#3d2a22'
  ctx.fill()
  ctx.lineWidth = 1.2
  ctx.strokeStyle = '#1c120d'
  ctx.stroke()
  ctx.fillStyle = '#6b4a3a'
  for (const [dx, dy] of [[-2, -2], [2, 1], [-1, 2.5], [2.5, -2.5]] as const) {
    ctx.beginPath()
    ctx.arc(dx, dy, 0.9, 0, Math.PI * 2)
    ctx.fill()
  }
  const glint = Math.max(0, Math.sin(clock * 2 + p.x))
  if (glint > 0.6) {
    ctx.globalAlpha = (glint - 0.6) * 2.5
    ctx.fillStyle = '#fff6d8'
    ctx.beginPath()
    ctx.arc(-2.2, -2.6, 1.4, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function drawCrate(ctx: CanvasRenderingContext2D, p: Projectile, clock: number): void {
  const h = CRATE_HALF
  const sway = p.dug > 0 ? 0 : Math.sin(clock * 2.2 + p.x * 0.05) * 0.12
  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.rotate(sway)
  if (p.dug === 0) {
    // The canopy, and its four lines down to the box's corners.
    const top = -h - 30
    ctx.strokeStyle = 'rgba(70, 50, 30, 0.8)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const [from, to] of [[-20, -h], [-7, -h + 1], [7, -h + 1], [20, -h]] as const) {
      ctx.moveTo(from, top + 6)
      ctx.lineTo(from < 0 ? -h + 1 : h - 1, to)
    }
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-21, top + 7)
    ctx.quadraticCurveTo(0, top - 16, 21, top + 7)
    ctx.quadraticCurveTo(10.5, top + 3, 0, top + 7)
    ctx.quadraticCurveTo(-10.5, top + 3, -21, top + 7)
    ctx.fillStyle = '#f4efe2'
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(-7, top + 5)
    ctx.quadraticCurveTo(0, top - 10, 7, top + 5)
    ctx.quadraticCurveTo(0, top + 3, -7, top + 5)
    ctx.fillStyle = '#e0503a'
    ctx.fill()
  }
  // The box: planks, a darker rim, and what is in it on the front.
  roundRectPath(ctx, -h, -h, h * 2, h * 2, 2)
  ctx.fillStyle = '#b9824a'
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = '#6e4521'
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(-h, -h * 0.33)
  ctx.lineTo(h, -h * 0.33)
  ctx.moveTo(-h, h * 0.33)
  ctx.lineTo(h, h * 0.33)
  ctx.lineWidth = 0.8
  ctx.stroke()
  if (p.budget === 0) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(-5.5, -5.5, 11, 11)
    ctx.fillStyle = '#d8332a'
    ctx.fillRect(-1.6, -4.5, 3.2, 9)
    ctx.fillRect(-4.5, -1.6, 9, 3.2)
  } else {
    ctx.fillStyle = 'rgba(255, 244, 220, 0.9)'
    ctx.beginPath()
    ctx.arc(0, 0, 6.5, 0, TAU)
    ctx.fill()
    ctx.restore()
    drawWeaponIcon(ctx, p.budget - 1, p.x, p.y, 11, sway)
    return
  }
  ctx.restore()
}

/** A flame: three tongues of fire that flicker, with a glow on the ground. */
function drawFlame(ctx: CanvasRenderingContext2D, p: Projectile, clock: number): void {
  // Each flame its own rhythm, from where it is; the same every frame.
  const seed = p.x * 0.37 + p.y * 0.11
  const flicker = (k: number): number => 0.75 + 0.25 * Math.sin(clock * (9 + k) + seed * (k + 1))
  const base = p.y + 2
  ctx.beginPath()
  ctx.ellipse(p.x, base, 7, 2.6, 0, 0, TAU)
  ctx.fillStyle = 'rgba(255, 150, 60, 0.28)'
  ctx.fill()
  const tongue = (dx: number, h: number, w: number, colour: string): void => {
    ctx.beginPath()
    ctx.moveTo(p.x + dx - w, base)
    ctx.quadraticCurveTo(p.x + dx - w, base - h * 0.55, p.x + dx + Math.sin(clock * 7 + seed) * 1.2, base - h)
    ctx.quadraticCurveTo(p.x + dx + w, base - h * 0.55, p.x + dx + w, base)
    ctx.closePath()
    ctx.fillStyle = colour
    ctx.fill()
  }
  tongue(-2.4, 7 * flicker(0), 2.4, '#e0401e')
  tongue(2.2, 8 * flicker(1), 2.4, '#e0401e')
  tongue(0, 11 * flicker(2), 3.2, '#ff8a2a')
  tongue(0, 6.5 * flicker(3), 1.8, '#ffd84a')
}

/** A poison cloud: soft green puffs turning slowly about its centre. */
function drawCloud(ctx: CanvasRenderingContext2D, p: Projectile, radius: number, clock: number): void {
  const PUFFS = 7
  for (let i = 0; i < PUFFS; i += 1) {
    const a = (i / PUFFS) * TAU + clock * 0.25 + p.team
    const d = radius * (0.42 + 0.08 * Math.sin(clock * 0.9 + i))
    const r = radius * (0.5 + 0.06 * Math.sin(clock * 1.3 + i * 2))
    const x = p.x + Math.cos(a) * d
    const y = p.y + Math.sin(a) * d * 0.7
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'rgba(150, 215, 90, 0.34)')
    g.addColorStop(1, 'rgba(120, 190, 70, 0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // Where it reaches, so a player can judge it.
  ctx.beginPath()
  ctx.arc(p.x, p.y, radius, 0, TAU)
  ctx.setLineDash([5, 6])
  ctx.lineWidth = 1.2
  ctx.strokeStyle = 'rgba(190, 240, 140, 0.5)'
  ctx.stroke()
  ctx.setLineDash([])
}

function drawRocket(ctx: CanvasRenderingContext2D, p: Projectile): void {
  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.rotate(Math.atan2(p.vy, p.vx))
  // Exhaust: a flickering flame, longer and shorter frame to frame.
  const flame = 5 + Math.random() * 5
  ctx.beginPath()
  ctx.moveTo(-7, -2.4)
  ctx.lineTo(-7 - flame, 0)
  ctx.lineTo(-7, 2.4)
  ctx.fillStyle = '#ff9f2e'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(-7, -1.2)
  ctx.lineTo(-7 - flame * 0.55, 0)
  ctx.lineTo(-7, 1.2)
  ctx.fillStyle = '#fff1a8'
  ctx.fill()
  // Fins.
  ctx.beginPath()
  ctx.moveTo(-7.5, -5)
  ctx.lineTo(-3, -2.2)
  ctx.lineTo(-3, 2.2)
  ctx.lineTo(-7.5, 5)
  ctx.closePath()
  ctx.fillStyle = '#8c2f26'
  ctx.fill()
  // Body, then the red nose.
  roundRectPath(ctx, -7, -2.6, 11.5, 5.2, 1.4)
  ctx.fillStyle = '#d8dde2'
  ctx.fill()
  ctx.lineWidth = 0.9
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(4.2, -2.6)
  ctx.quadraticCurveTo(9.5, -1.2, 9.8, 0)
  ctx.quadraticCurveTo(9.5, 1.2, 4.2, 2.6)
  ctx.closePath()
  ctx.fillStyle = '#d9483b'
  ctx.fill()
  ctx.stroke()
  ctx.restore()
}

/** A grenade turns as it rolls: its angle follows how far it has travelled. */
function drawGrenade(ctx: CanvasRenderingContext2D, p: Projectile, colour: string, banded: boolean): void {
  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.rotate(p.x * 0.2)
  const r = banded ? 5.2 : 4.8
  ctx.fillStyle = '#b9bfc6'
  ctx.fillRect(-1.3, -r - 2.4, 2.6, 3)
  ctx.beginPath()
  ctx.arc(0, 0, r, 0, TAU)
  ctx.fillStyle = colour
  ctx.fill()
  if (banded) {
    ctx.fillStyle = '#f2c94c'
    ctx.fillRect(-r + 0.4, -1.1, r * 2 - 0.8, 2.2)
  }
  ctx.lineWidth = 1
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(-1.6, -1.7, 1.4, 0, TAU)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.38)'
  ctx.fill()
  ctx.restore()
}

function drawBomblet(ctx: CanvasRenderingContext2D, p: Projectile): void {
  ctx.beginPath()
  ctx.arc(p.x, p.y, 3.6, 0, TAU)
  ctx.fillStyle = '#3a3433'
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  // A fizzing spark on top, so the five of them read as live.
  ctx.beginPath()
  ctx.arc(p.x, p.y - 4, 1 + Math.random() * 1.2, 0, TAU)
  ctx.fillStyle = Math.random() < 0.5 ? '#ffcf4a' : '#ff8a3a'
  ctx.fill()
}

/**
 * The digger: the weapon bar's icon, turned along its heading. Falling, it
 * tumbles; tunnelling, it shivers; lying still, it is dimmed and pulses.
 */
function drawDigger(ctx: CanvasRenderingContext2D, p: Projectile, resting: boolean, clock: number): void {
  const heading = p.dx !== 0 || p.dy !== 0 ? Math.atan2(p.dy, p.dx) : Math.atan2(p.vy, p.vx)
  let angle = heading
  let x = p.x
  let y = p.y
  if (p.kind === PROJ_DIGBOMB && p.dug <= 0) {
    // Dropping through: it tumbles faster, about the way it is falling.
    angle = Math.atan2(p.vy, p.vx) + Math.sin(p.age * 0.5) * 0.9
  } else if (p.dug <= 0) {
    // In the air: a lazy tumble about its heading.
    angle += Math.sin(p.age * 0.22) * 0.55
  } else if (!resting) {
    // Tunnelling: it shivers as it grinds.
    x += (Math.random() - 0.5) * 0.9
    y += (Math.random() - 0.5) * 0.9
  }

  if (resting) {
    // A ring in the team's colour, sent out every so often, so players can find it.
    const t = (clock % DIGGER_PULSE) / DIGGER_PULSE
    ctx.globalAlpha = 0.7 * (1 - t)
    ctx.beginPath()
    ctx.arc(p.x, p.y, 9 + 16 * t, 0, TAU)
    ctx.lineWidth = 2
    ctx.strokeStyle = teamTheme(p.team).color
    ctx.stroke()
    ctx.globalAlpha = 0.5 + 0.15 * Math.sin(clock * 4)
  }

  // A pale halo, so it reads against dark soil as well as sky.
  ctx.beginPath()
  ctx.arc(x, y, DIGGER_SIZE * 0.55, 0, TAU)
  ctx.fillStyle = 'rgba(255, 240, 214, 0.3)'
  ctx.fill()
  // Mirrored when heading left, so the legs stay underneath.
  if (Math.cos(heading) < 0) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(1, -1)
    drawWeaponIcon(ctx, WEAPON_DIGGER, 0, 0, DIGGER_SIZE, -angle)
    ctx.restore()
  } else {
    drawWeaponIcon(ctx, WEAPON_DIGGER, x, y, DIGGER_SIZE, angle)
  }
  ctx.globalAlpha = 1
}

/** Roller drawn this many world pixels across. */
const ROLLER_R = 6

/** The roller: a ball that turns with the distance rolled, its lamp blinking faster as the fuse runs down. */
function drawRoller(ctx: CanvasRenderingContext2D, p: Projectile, clock: number): void {
  const y = p.y + PROJECTILE_LIFT
  // Whose it is: a thin ring in the team's colour.
  ctx.beginPath()
  ctx.arc(p.x, y, ROLLER_R + 2.4, 0, TAU)
  ctx.lineWidth = 1.6
  ctx.strokeStyle = teamTheme(p.team).color
  ctx.stroke()
  ctx.save()
  ctx.translate(p.x, y)
  ctx.rotate(p.x / ROLLER_R)
  ctx.beginPath()
  ctx.arc(0, 0, ROLLER_R, 0, TAU)
  ctx.fillStyle = '#7d4a8c'
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = OUTLINE
  ctx.stroke()
  // The band shows it turning.
  ctx.fillStyle = '#efe3c4'
  ctx.fillRect(-ROLLER_R + 0.6, -1, ROLLER_R * 2 - 1.2, 2)
  ctx.restore()
  // The lamp, on top whatever the ball is doing: twice a second, then faster.
  const seconds = p.fuse / TPS
  const rate = seconds > 3 ? 2 : seconds > 1 ? 5 : 10
  const lit = Math.floor(clock * rate * 2) % 2 === 0
  ctx.beginPath()
  ctx.arc(p.x, y - ROLLER_R - 0.6, 1.8, 0, TAU)
  ctx.fillStyle = lit ? '#ff6b4a' : '#5a2a22'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(p.x - 2, y - 2.2, 1.6, 0, TAU)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)'
  ctx.fill()
}
