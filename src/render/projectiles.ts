// THE THINGS IN FLIGHT. Each kind drawn a little larger than its physical
// radius (PROJECTILE_R is 3 px, which is a speck once the canvas is scaled),
// so a player can follow it across the sky.

import { PROJ_BOMBLET, PROJ_CLUSTER, PROJ_GRENADE, PROJ_ROCKET, TPS, type Projectile, type State } from '../sim/index.js'
import { FONT_STACK, TEXT_OUTLINE, outlinedText, roundRectPath } from './canvas-util.js'

const TAU = Math.PI * 2
const OUTLINE = '#1a1512'
const FUSE_FONT = `700 13px ${FONT_STACK}`
/** Fuse readouts, so a countdown never builds a string per frame. */
const FUSE_TEXT: readonly string[] = Array.from({ length: 10 }, (_, n) => String(n))

export function drawProjectiles(ctx: CanvasRenderingContext2D, state: State): void {
  const list = state.projectiles
  if (list.length === 0) return
  for (const p of list) {
    if (p.kind === PROJ_ROCKET) drawRocket(ctx, p)
    else if (p.kind === PROJ_GRENADE) drawGrenade(ctx, p, '#4a7a3a', false)
    else if (p.kind === PROJ_CLUSTER) drawGrenade(ctx, p, '#c2452f', true)
    else if (p.kind === PROJ_BOMBLET) drawBomblet(ctx, p)
  }
  // Fuse countdowns last, on top of every body, in one batch of text state.
  ctx.font = FUSE_FONT
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3.5
  ctx.strokeStyle = TEXT_OUTLINE
  for (const p of list) {
    if (p.kind !== PROJ_GRENADE && p.kind !== PROJ_CLUSTER) continue
    const seconds = Math.max(0, Math.min(9, Math.ceil(p.fuse / TPS)))
    outlinedText(ctx, FUSE_TEXT[seconds]!, p.x, p.y - 11, seconds <= 1 ? '#ff6b5b' : '#ffffff')
  }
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
