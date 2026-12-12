// THE RENDERER: draws a State and answers the events the simulation reports.
//
// Everything here is presentation. It reads the state and writes nothing back;
// it may use the wall clock and Math.random; it may differ between the two
// players. The pieces, each in its own file:
//
//   terrain-painter   the ground, repainted whole whenever it changes
//   scene             sky, hills, clouds, and the sea in front of it all
//   critters          the moles, their labels, the marker, aim and power
//   projectiles       what is in flight
//   effects           bursts, smoke, tracers, damage numbers, banner, shake
//   sounds            synthesized effects, from events
//   hud               the screen-anchored readouts, as a HUD document
//
// One frame, back to front: sky, ground, rocket smoke, moles, projectiles,
// water, bursts and tracers, labels and aim, damage numbers — all of that
// shaken together — then the banner, which belongs to the screen.

import { createDisplay } from '@ccllc/arcade/platform'
import {
  CRITTER_R,
  PROJECTILE_R,
  PROJ_ROCKET,
  WEAPON_SHOTGUN,
  WORLD_H,
  WORLD_W,
  type GameEvent,
  type State,
} from '../sim/index.js'
import { critterName, teamTheme } from '../theme.js'
import type { Renderer, RendererOptions, ViewInfo } from './api.js'
import { createCritterPainter } from './critters.js'
import { createEffects } from './effects.js'
import { createGameHud } from './hud.js'
import { drawProjectiles } from './projectiles.js'
import { createScene } from './scene.js'
import { createSounds } from './sounds.js'
import { createTerrainLayer } from './terrain-painter.js'

/** The longest step any effect takes in one frame: a hidden tab should not fast-forward a burst. */
const MAX_DT = 0.1

export function createRenderer(options: RendererOptions): Renderer {
  const display = createDisplay(options.canvas, { designWidth: WORLD_W, designHeight: WORLD_H, mode: 'letterbox' })
  const ctx = display.context

  const calm =
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)').matches : false
  const terrain = createTerrainLayer()
  const scene = createScene(ctx)
  const critters = createCritterPainter()
  const effects = createEffects({ calm })
  const sounds = createSounds()
  const hud = createGameHud(options.hud, display)

  let lastNow = Number.NaN
  let disposed = false

  function draw(state: State, view: ViewInfo, nowMs: number): void {
    if (disposed) return
    const dt = Number.isFinite(lastNow) ? Math.min(MAX_DT, Math.max(0, (nowMs - lastNow) / 1000)) : 0
    lastNow = nowMs

    terrain.sync(state.terrain, state.terrainHash)
    effects.advance(dt)
    scene.advance(dt, state.wind)
    const clock = effects.clock
    for (let i = 0; i < state.projectiles.length; i += 1) {
      const p = state.projectiles[i]!
      if (p.kind === PROJ_ROCKET) effects.trail(i, p.x, p.y)
    }

    // Cleared, not filled: the letterbox bars show whatever the shell puts
    // behind the canvas.
    display.clear()
    ctx.save()
    // Keep the world inside its letterbox, shaking or not.
    ctx.beginPath()
    ctx.rect(0, 0, WORLD_W, WORLD_H)
    ctx.clip()
    const shake = effects.shake
    if (shake > 0) ctx.translate((Math.random() * 2 - 1) * shake, (Math.random() * 2 - 1) * shake)

    scene.drawSky(ctx)
    // The ground is a bitmap at world resolution; scaled up, crisp edges read
    // as deliberate where smoothing would read as blur.
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(terrain.canvas, 0, 0)
    ctx.imageSmoothingEnabled = true
    effects.drawBehind(ctx)
    critters.drawBodies(ctx, state, clock)
    drawProjectiles(ctx, state)
    scene.drawWater(ctx, clock)
    effects.drawFront(ctx)
    critters.drawOverlays(ctx, state, clock)
    effects.drawFloaters(ctx)
    ctx.restore()

    effects.drawBanner(ctx)
    hud.update(state, view)
  }

  function handleEvents(events: readonly GameEvent[], state: State, view: ViewInfo): void {
    if (disposed) return
    for (const event of events) {
      switch (event.type) {
        case 'explosion':
          effects.explosion(event.x, event.y, event.radius)
          sounds.boom(event.radius)
          break
        case 'fire':
          sounds.launch(event.weapon)
          effects.muzzle(event.x, event.y, event.weapon === WEAPON_SHOTGUN)
          break
        case 'shot':
          effects.tracer(event.x0, event.y0, event.x1, event.y1)
          break
        case 'bounce':
          sounds.bounce()
          effects.dust(event.x, event.y + PROJECTILE_R, 0.45)
          break
        case 'splash':
          sounds.splash()
          effects.splash(event.x)
          break
        case 'jump': {
          sounds.jump()
          const critter = state.critters[event.critter]
          if (critter) effects.dust(critter.x, critter.y + CRITTER_R, 0.6)
          break
        }
        case 'land':
          sounds.land()
          effects.dust(event.x, event.y + CRITTER_R, 1)
          break
        case 'damage': {
          const critter = state.critters[event.critter]
          const theme = teamTheme(critter ? critter.team : 0)
          // Starts just above the name label and rises from there.
          effects.floater(event.x, event.y - 44, String(event.amount), theme.color)
          critters.hurt(event.critter, effects.clock)
          sounds.hurt()
          break
        }
        case 'death':
          sounds.death()
          break
        case 'turn': {
          const theme = teamTheme(event.team)
          effects.banner(turnBanner(event.team, event.critter, state, view), theme.color, theme.dark)
          sounds.chime()
          break
        }
        case 'over':
          sounds.fanfare()
          break
      }
    }
  }

  return {
    draw,
    handleEvents,
    reset() {
      effects.clear()
      critters.clear()
      sounds.stop()
      terrain.invalidate()
    },
    resumeAudio() {
      sounds.resume()
    },
    get muted() {
      return sounds.muted
    },
    set muted(value: boolean) {
      sounds.muted = value
    },
    dispose() {
      if (disposed) return
      disposed = true
      hud.dispose()
      sounds.dispose()
      display.destroy()
    },
  }
}

/** Who is up: by team and mole on a shared keyboard, from this player's side online. */
function turnBanner(team: number, critterId: number, state: State, view: ViewInfo): string {
  const given = view.teamNames[team]
  const teamName = given && /\S/.test(given) ? given : teamTheme(team).name
  if (view.localTeam === null) {
    const critter = state.critters[critterId]
    return critter ? `${teamName} — ${critterName(team, critter.slot)}` : teamName
  }
  return team === view.localTeam ? 'Your turn' : `${teamName}'s turn`
}
