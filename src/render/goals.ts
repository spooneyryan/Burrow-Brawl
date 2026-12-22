// THE GOALS, drawn flat (`Rules.goal`): the hill's glowing patch and its
// flag. Truffles are drawn with what is in flight (projectiles.ts), and a
// Queen's crown on her hard hat (critters.ts).

import { HILL_DOWN, HILL_HALF, HILL_UP, onHill, teamStands, type State } from '../sim/index.js'
import { teamTheme } from '../theme.js'

const HILL_GOLD = '#ffd166'

/** The team alone on the hill right now, or -1. What the flag flies. */
export function hillHolder(state: State): number {
  let holder = -1
  for (const c of state.critters) {
    if (!c.alive || c.hp <= 0 || c.zombie > 0 || !onHill(state, c) || !teamStands(state, c.team)) continue
    if (holder < 0) holder = c.team
    else if (holder !== c.team) return -2
  }
  return holder
}

/** The colour the hill glows: the holder's, or gold when nobody holds it alone. */
export function hillColor(state: State): string {
  const holder = hillHolder(state)
  return holder >= 0 ? teamTheme(holder).color : HILL_GOLD
}

/**
 * A soft column of light over the hill, brightest at the ground it was
 * marked on, with dashed edges; and a flag on a pole at its middle, in the
 * colour of the team alone on it.
 */
export function drawHill(ctx: CanvasRenderingContext2D, state: State, clock: number): void {
  if (state.hillX < 0) return
  const x = state.hillX
  const y = state.hillY
  const color = hillColor(state)
  const pulse = 0.75 + Math.sin(clock * 2.4) * 0.25
  ctx.save()
  const glow = ctx.createLinearGradient(0, y + HILL_DOWN, 0, y - HILL_UP)
  glow.addColorStop(0, 'rgba(255, 255, 255, 0)')
  glow.addColorStop(0.35, color)
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.globalAlpha = 0.42 * pulse
  ctx.fillStyle = glow
  ctx.fillRect(x - HILL_HALF, y - HILL_UP, HILL_HALF * 2, HILL_UP + HILL_DOWN)
  // A bright band along the ground it was marked on.
  const band = ctx.createLinearGradient(x - HILL_HALF, 0, x + HILL_HALF, 0)
  band.addColorStop(0, 'rgba(255, 255, 255, 0)')
  band.addColorStop(0.2, color)
  band.addColorStop(0.8, color)
  band.addColorStop(1, 'rgba(255, 255, 255, 0)')
  ctx.globalAlpha = 0.7 * pulse
  ctx.fillStyle = band
  ctx.fillRect(x - HILL_HALF, y - 3, HILL_HALF * 2, 6)
  ctx.globalAlpha = 0.85 * pulse
  ctx.setLineDash([6, 6])
  ctx.lineDashOffset = -clock * 12
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x - HILL_HALF, y + HILL_DOWN)
  ctx.lineTo(x - HILL_HALF, y - HILL_UP)
  ctx.moveTo(x + HILL_HALF, y + HILL_DOWN)
  ctx.lineTo(x + HILL_HALF, y - HILL_UP)
  ctx.stroke()
  ctx.setLineDash([])
  // The pole and its flag, flapping.
  ctx.globalAlpha = 1
  const top = y - 46
  ctx.strokeStyle = '#5b4632'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x, y + 2)
  ctx.lineTo(x, top)
  ctx.stroke()
  const flap = Math.sin(clock * 5) * 2.5
  ctx.beginPath()
  ctx.moveTo(x + 1, top)
  ctx.quadraticCurveTo(x + 10, top + 3 + flap, x + 20, top + 6 + flap * 0.5)
  ctx.quadraticCurveTo(x + 10, top + 9 + flap, x + 1, top + 13)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(40, 28, 18, 0.8)'
  ctx.stroke()
  ctx.restore()
}
