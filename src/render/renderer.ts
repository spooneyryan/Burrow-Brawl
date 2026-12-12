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
//   camera            zoom and pan, eased, following the action
//   camera-input      the wheel, pinch and drags that move the camera
//
// One frame, back to front: sky, ground, rocket smoke, moles, projectiles,
// water, bursts and tracers, labels and aim, damage numbers — all of that
// shaken together and seen through the camera — then the banner, which
// belongs to the screen, as does the HUD.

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
import { createCamera, type DesignPoint } from './camera.js'
import { attachCameraInput } from './camera-input.js'
import { createCritterPainter } from './critters.js'
import { createEffects } from './effects.js'
import { createGameHud } from './hud.js'
import { drawProjectiles } from './projectiles.js'
import { createScene } from './scene.js'
import { createSounds } from './sounds.js'
import { createTerrainLayer } from './terrain-painter.js'

/** The longest step any effect takes in one frame: a hidden tab should not fast-forward a burst. */
const MAX_DT = 0.1
/** Terrain drawn this far past the camera's view, so a screen shake never shows its edge. */
const TERRAIN_MARGIN = 16
/** The banner and sound for the start of a free-for-all. */
const BEGIN_TEXT = 'Free-for-all — go!'
const BEGIN_COLOR = '#ffd166'
const BEGIN_DARK = '#6b4a12'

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

  // Client coordinates (CSS pixels, as a pointer event has them) to design
  // space: the letterboxed world at zoom 1. Correct at any letterbox size,
  // since it reads the canvas's box and the display's viewport each time.
  function toDesign(clientX: number, clientY: number, out: DesignPoint): void {
    const box = display.canvas.getBoundingClientRect()
    const viewport = display.viewport
    const scale = viewport.scale || 1
    out.x = (clientX - box.left - viewport.offsetX) / scale
    out.y = (clientY - box.top - viewport.offsetY) / scale
  }
  const camera = createCamera(toDesign)
  // The arena holds the canvas and the HUD layer over it. The layer must let
  // pointer events through to reach the arena's canvas; its CSS says so, and
  // so does this, in case a stylesheet ever does not.
  options.hud.style.pointerEvents = 'none'
  const inputHost = options.canvas.parentElement ?? options.canvas
  const detachInput = attachCameraInput(inputHost, camera, toDesign, () => 1 / (display.viewport.scale || 1))

  let lastNow = Number.NaN
  let disposed = false

  function draw(state: State, view: ViewInfo, nowMs: number): void {
    if (disposed) return
    const dt = Number.isFinite(lastNow) ? Math.min(MAX_DT, Math.max(0, (nowMs - lastNow) / 1000)) : 0
    lastNow = nowMs

    terrain.sync(state.terrain, state.terrainHash)
    effects.advance(dt)
    scene.advance(dt, state.wind)
    camera.update(dt, state, view)
    const clock = effects.clock
    for (let i = 0; i < state.projectiles.length; i += 1) {
      const p = state.projectiles[i]!
      if (p.kind === PROJ_ROCKET) effects.trail(i, p.x, p.y)
    }

    // Cleared, not filled: the letterbox bars show whatever the shell puts
    // behind the canvas.
    display.clear()
    ctx.save()
    // Keep the world inside its letterbox, shaking or not, zoomed or not.
    ctx.beginPath()
    ctx.rect(0, 0, WORLD_W, WORLD_H)
    ctx.clip()
    // The shake is in screen terms, so a blast rattles the view the same at any zoom.
    const shake = effects.shake
    if (shake > 0) ctx.translate((Math.random() * 2 - 1) * shake, (Math.random() * 2 - 1) * shake)
    const viewport = display.viewport
    camera.apply(ctx, viewport.scale * viewport.dpr)

    scene.drawSky(ctx)
    // The ground is a bitmap at world resolution; scaled up, crisp edges read
    // as deliberate where smoothing would read as blur. Only the part in view
    // is drawn, so a close zoom does not pay for the whole field.
    const sx = Math.max(0, Math.floor(camera.left) - TERRAIN_MARGIN)
    const sy = Math.max(0, Math.floor(camera.top) - TERRAIN_MARGIN)
    const sw = Math.min(WORLD_W, Math.ceil(camera.right) + TERRAIN_MARGIN) - sx
    const sh = Math.min(WORLD_H, Math.ceil(camera.bottom) + TERRAIN_MARGIN) - sy
    ctx.imageSmoothingEnabled = false
    if (sw > 0 && sh > 0) ctx.drawImage(terrain.canvas, sx, sy, sw, sh, sx, sy, sw, sh)
    ctx.imageSmoothingEnabled = true
    effects.drawBehind(ctx)
    critters.drawBodies(ctx, state, clock)
    drawProjectiles(ctx, state)
    scene.drawWater(ctx, clock)
    effects.drawFront(ctx)
    critters.drawOverlays(ctx, state, clock, view.localTeam)
    effects.drawFloaters(ctx)
    ctx.restore()

    effects.drawBanner(ctx)
    hud.update(state, view)
  }

  function handleEvents(events: readonly GameEvent[], state: State, view: ViewInfo): void {
    if (disposed) return
    // A turn or a match beginning has its own sound; a selection that comes
    // with it stays quiet.
    let announced = false
    for (const event of events) if (event.type === 'turn' || event.type === 'begin') announced = true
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
        case 'begin':
          effects.banner(BEGIN_TEXT, BEGIN_COLOR, BEGIN_DARK)
          sounds.go()
          break
        case 'select':
          critters.highlight(event.critter, effects.clock)
          // Online, the other player's switch is quieter than this player's own.
          if (!announced) sounds.select(view.localTeam === null || event.team === view.localTeam ? 1 : 0.5)
          break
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
      camera.snapHome()
    },
    camera: {
      zoomBy(factor: number, clientX?: number, clientY?: number) {
        if (!disposed) camera.zoomBy(factor, clientX, clientY)
      },
      reset() {
        camera.reset()
      },
      get zoom() {
        return camera.zoom
      },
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
      detachInput()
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
