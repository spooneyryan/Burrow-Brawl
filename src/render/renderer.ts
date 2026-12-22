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
//                     (the wheel, pinch and drags are GameBase's attachCameraGestures)
//   three/            the 3D views: the same state as a slab of land in a sea,
//                     drawn with three.js on a canvas of its own under this
//                     one. Loaded when first asked for (`view`).
//
// In a 3D view everything above still runs — the sounds, the HUD, the banner,
// the ground's picture (the slab's faces wear it) — and only the painting of
// the world is the 3D canvas's; this canvas is left clear over it for what
// belongs to the screen.
//
// One frame, back to front: sky, ground, rocket smoke, moles, projectiles,
// water, bursts and tracers, labels and aim, damage numbers — all of that
// shaken together and seen through the camera — then the banner, which
// belongs to the screen, as does the HUD.

import { attachCameraGestures, createDisplay } from '@ccllc/arcade/platform'
import { createPoseBuffer } from './poses.js'
import {
  CRITTER_R,
  PHASE_PLACE,
  PROJECTILE_R,
  PROJ_DIGBOMB,
  PROJ_DIGGER,
  PROJ_ROCKET,
  WEAPON_SHIELD,
  WEAPON_SHOTGUN,
  WORLD_H,
  WATER_Y,
  WEAPONS,
  WORLD_W,
  isQueen,
  seatOf,
  type GameEvent,
  type State,
} from '../sim/index.js'
import { critterName, teamTheme } from '../theme.js'
import type { Renderer, RendererOptions, ViewInfo, ViewMode } from './api.js'
import type { World3d } from './three/world3d.js'
import { createCamera, diggerResting, type DesignPoint } from './camera.js'
import { createCritterPainter, drawPlacing } from './critters.js'
import { createEffects } from './effects.js'
import { createGameHud } from './hud.js'
import { drawHill } from './goals.js'
import { drawProjectiles } from './projectiles.js'
import { createScene } from './scene.js'
import { createSounds } from './sounds.js'
import { createTerrainLayer } from './terrain-painter.js'

/** The longest step any effect takes in one frame: a hidden tab should not fast-forward a burst. */
const MAX_DT = 0.1
/** How fast the drawn sea climbs to where sudden death has put it, in pixels a second. */
const SEA_CLIMB = 45
/** Terrain drawn this far past the camera's view, so a screen shake never shows its edge. */
const TERRAIN_MARGIN = 16
/** The banner and sound for the start of a free-for-all. */
const BEGIN_TEXT = 'Free-for-all — go!'
const BEGIN_COLOR = '#ffd166'
const BEGIN_DARK = '#6b4a12'
/** Sudden death's first rise of the sea. */
const SEA_TEXT = 'Sudden death — the sea is rising!'
const SEA_COLOR = '#7fd3f5'
const SEA_DARK = '#123a5c'
/** The floating word over a crate taken: health, or a weapon. */
const QUEEN_DARK = '#4a3608'
const COLLECT_HEALTH = '#7ee081'
const COLLECT_WEAPON = '#ffd166'
/** Projectile slots remembered for the digger's grit (the list is short; more are drawn, not remembered). */
const DIG_SLOTS = 8
/** A digger whose tunnel has not grown for this long (seconds) is not grinding. */
const DIG_STILL = 0.12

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
  const poses = createPoseBuffer()
  /** The world in view, out to the window's edges (past the world's own, when the window is not 16:9). */
  const seen = { left: 0, top: 0, right: WORLD_W, bottom: WORLD_H }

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
  // The wheel, a pinch and a drag move whichever camera is showing: in a 3D
  // view a pinch is its distance (the wheel and the drag are its own), and the
  // flat camera is left as it was, to come back to.
  const in3d = (): boolean => world3d !== null && view3d !== '2d'
  const gestured = {
    get viewWidth() {
      return camera.viewWidth
    },
    get viewHeight() {
      return camera.viewHeight
    },
    zoomBy(factor: number, x?: number, y?: number): void {
      if (!in3d()) camera.zoomBy(factor, x, y)
    },
    pinch(ax: number, ay: number, bx: number, by: number, ratio: number): void {
      if (in3d()) world3d?.zoomBy(ratio)
      else camera.pinch(ax, ay, bx, by, ratio)
    },
    panBy(dx: number, dy: number): void {
      if (!in3d()) camera.panBy(dx, dy)
    },
    hold(on: boolean): void {
      if (!in3d() || !on) camera.hold(on)
    },
  }
  const detachInput = attachCameraGestures(inputHost, gestured, {
    toView: toDesign,
    unitsPerPixel: () => 1 / (display.viewport.scale || 1),
  })

  let lastNow = Number.NaN
  /** The sea as drawn: climbs to `state.sea`, and drops back at once (a new match, a rollback). */
  let shownSea = WATER_Y
  let disposed = false
  // Per projectile slot: how far its digger had tunnelled, and when that last grew.
  const dugSeen = new Float64Array(DIG_SLOTS).fill(-1)
  const dugGrewAt = new Float64Array(DIG_SLOTS).fill(-Infinity)

  function draw(live: State, view: ViewInfo, nowMs: number, alpha = 1): void {
    if (disposed) return
    const state = poses.blend(live, alpha)
    const dt = Number.isFinite(lastNow) ? Math.min(MAX_DT, Math.max(0, (nowMs - lastNow) / 1000)) : 0
    lastNow = nowMs

    shownSea = state.sea >= shownSea ? state.sea : Math.max(state.sea, shownSea - SEA_CLIMB * dt)
    const groundChanged = terrain.sync(state.terrain, state.terrainHash)
    effects.advance(dt)
    scene.advance(dt, state.wind)
    camera.update(dt, state, view)
    const clock = effects.clock
    let grinding = false
    for (let i = 0; i < state.projectiles.length; i += 1) {
      const p = state.projectiles[i]!
      if (p.kind === PROJ_ROCKET) effects.trail(i, p.x, p.y)
      else if ((p.kind === PROJ_DIGGER || p.kind === PROJ_DIGBOMB) && i < DIG_SLOTS) {
        if (p.dug !== dugSeen[i]) {
          if (p.dug > dugSeen[i]! && dugSeen[i]! >= 0) dugGrewAt[i] = clock
          dugSeen[i] = p.dug
        }
        // Tunnelling right now: dirt thrown back, and now and then a grind.
        if (p.dug > 0 && !diggerResting(state, p) && clock - dugGrewAt[i]! < DIG_STILL) {
          effects.grit(i, p.x, p.y, p.dx, p.dy)
          grinding = true
        }
      }
    }
    for (let i = state.projectiles.length; i < DIG_SLOTS; i += 1) dugSeen[i] = -1
    if (grinding) sounds.grind()

    // The display fits the world into the window, and what that leaves over
    // (above and below in a tall window, at the sides in a wide one) is drawn
    // too: more sky, more sea, more of the world when zoomed in. The window
    // is filled whatever its shape, and nothing of the world is cut off.
    display.clear()
    if (state.phase === PHASE_PLACE && (state.cursorX !== cursorSeenX || state.cursorY !== cursorSeenY)) {
      // The pointer shows where the mole would land until the keys move the cursor; then the cursor does.
      cursorSeenX = state.cursorX
      cursorSeenY = state.cursorY
      hover = null
    }
    if (world3d && view3d !== '2d') {
      // The world is the 3D canvas's. This one, clear, is for the screen's own.
      ctx.save()
      const dpr = display.viewport.dpr || 1
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      focus.has = camera.hasFocus
      focus.x = camera.focusX
      focus.y = camera.focusY
      world3d.draw({
        state,
        view,
        mode: view3d,
        dt,
        clock,
        focus,
        ground: terrain.canvas,
        groundChanged,
        shake: effects.shake,
        overlay: ctx,
        hover: state.phase === PHASE_PLACE ? hover : null,
        sea: shownSea,
      })
      ctx.restore()
      effects.drawBanner(ctx)
      hud.update(state, view)
      return
    }
    ctx.save()
    // The shake is in screen terms, so a blast rattles the view the same at any zoom.
    const shake = effects.shake
    if (shake > 0) ctx.translate((Math.random() * 2 - 1) * shake, (Math.random() * 2 - 1) * shake)
    const viewport = display.viewport
    camera.apply(ctx, viewport.scale * viewport.dpr)
    const scale = viewport.scale || 1
    const perDesign = (camera.right - camera.left) / WORLD_W
    seen.left = camera.left - (viewport.offsetX / scale) * perDesign
    seen.top = camera.top - (viewport.offsetY / scale) * perDesign
    seen.right = seen.left + (viewport.cssWidth / scale) * perDesign
    seen.bottom = seen.top + (viewport.cssHeight / scale) * perDesign

    scene.drawSky(ctx, seen)
    // The ground is a bitmap at world resolution; scaled up, crisp edges read
    // as deliberate where smoothing would read as blur. Only the part in view
    // is drawn, so a close zoom does not pay for the whole field.
    const sx = Math.max(0, Math.floor(seen.left) - TERRAIN_MARGIN)
    const sy = Math.max(0, Math.floor(seen.top) - TERRAIN_MARGIN)
    const sw = Math.min(WORLD_W, Math.ceil(seen.right) + TERRAIN_MARGIN) - sx
    const sh = Math.min(WORLD_H, Math.ceil(seen.bottom) + TERRAIN_MARGIN) - sy
    ctx.imageSmoothingEnabled = false
    if (sw > 0 && sh > 0) ctx.drawImage(terrain.canvas, sx, sy, sw, sh, sx, sy, sw, sh)
    ctx.imageSmoothingEnabled = true
    effects.drawBehind(ctx)
    drawHill(ctx, state, clock)
    critters.drawBodies(ctx, state, clock)
    drawProjectiles(ctx, state, clock)
    scene.drawWater(ctx, clock, seen, shownSea)
    if (state.phase === PHASE_PLACE) {
      if (hover) drawPlacing(ctx, state, clock, hover.x, hover.y)
      else drawPlacing(ctx, state, clock, state.cursorX, state.cursorY)
    }
    effects.drawFront(ctx)
    critters.drawOverlays(ctx, state, clock, view.localSeat)
    effects.drawFloaters(ctx)
    ctx.restore()

    effects.drawBanner(ctx)
    hud.update(state, view)
  }

  function handleEvents(events: readonly GameEvent[], state: State, view: ViewInfo): void {
    if (disposed) return
    // The 3D view's own bursts, while it is the one showing.
    if (world3d && view3d !== '2d') world3d.handleEvents(events, state)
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
          // Raising a shield is not a shot: its own event answers it.
          if (event.weapon !== WEAPON_SHIELD) effects.muzzle(event.x, event.y, event.weapon === WEAPON_SHOTGUN)
          break
        case 'shield': {
          const critter = state.critters[event.critter]
          critters.shield(event.critter, event.on, effects.clock)
          sounds.shield(event.on)
          if (critter && !event.on) effects.shieldPop(critter.x, critter.y - 2)
          break
        }
        case 'dig':
          effects.dig(event.x, event.y)
          sounds.dig()
          break
        case 'drop':
          // A digger breaking through into the open: a spray of earth.
          effects.dig(event.x, event.y)
          sounds.bounce()
          break
        case 'ignite':
          // A bottle breaking: a small flash and a whump.
          effects.explosion(event.x, event.y, 9)
          sounds.boom(10)
          break
        case 'zombie': {
          // A sickly puff, and the groan.
          effects.turn(event.x, event.y)
          critters.hurt(event.critter, effects.clock)
          sounds.groan()
          break
        }
        case 'dud':
          effects.dig(event.x, event.y)
          sounds.dud()
          break
        case 'fizzle':
          // Burnt out, or put out: no sound, a last puff.
          if (!event.cloud) effects.dig(event.x, event.y)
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
          effects.splash(event.x, event.y)
          break
        case 'crate':
          sounds.select(0.6)
          break
        case 'collect': {
          const text = event.weapon < 0 ? `+${event.health}` : event.rounds > 0 ? `+${event.rounds} ${WEAPONS[event.weapon]?.name ?? ''}` : (WEAPONS[event.weapon]?.name ?? '')
          effects.floater(event.x, event.y - 28, text, event.weapon < 0 ? COLLECT_HEALTH : COLLECT_WEAPON)
          sounds.chime()
          break
        }
        case 'sea':
          // Sudden death: the first rise is announced; every rise is heard.
          if (event.first) effects.banner(SEA_TEXT, SEA_COLOR, SEA_DARK)
          sounds.splash()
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
        case 'death': {
          sounds.death()
          // Guard the Queen: her team is out, and everybody should know.
          const critter = state.critters[event.critter]
          if (critter && isQueen(state, critter)) {
            effects.banner(`${nameOf(view, critter.team)} has lost its Queen!`, teamTheme(critter.team).color, QUEEN_DARK)
          }
          break
        }
        case 'hill': {
          const theme = teamTheme(event.team)
          effects.floater(state.hillX, state.hillY - 70, `${event.score} / ${state.rules.hillPoints}`, theme.color)
          sounds.chime()
          break
        }
        case 'truffle': {
          const theme = teamTheme(event.team)
          effects.floater(event.x, event.y - 30, `Truffle! ${event.score}`, theme.color)
          effects.shieldPop(event.x, event.y)
          sounds.chime()
          break
        }
        case 'turn': {
          const theme = teamTheme(event.team)
          effects.banner(turnBanner(event.team, event.critter, state, view), theme.color, theme.dark)
          sounds.chime()
          break
        }
        case 'place': {
          const theme = teamTheme(event.team)
          effects.banner(placeBanner(event.team, event.critter, state, view), theme.color, theme.dark)
          if (!announced) sounds.select(isMine(view, event.team) ? 1 : 0.5)
          break
        }
        case 'placed':
          effects.dust(event.x, event.y + CRITTER_R, 1)
          sounds.land()
          break
        case 'refused':
          sounds.dud()
          break
        case 'begin':
          effects.banner(BEGIN_TEXT, BEGIN_COLOR, BEGIN_DARK)
          sounds.go()
          break
        case 'select':
          critters.highlight(event.critter, effects.clock)
          // Online, the other player's switch is quieter than this player's own.
          if (!announced) sounds.select(isMine(view, event.team) ? 1 : 0.5)
          break
        case 'over':
          sounds.fanfare()
          break
      }
    }
  }

  // Placing moles: this screen's pointer over the world. Whichever moved
  // last, the pointer or the cursor, is where the mole is shown landing.
  let hover: { x: number; y: number } | null = null
  let cursorSeenX = Number.NaN
  let cursorSeenY = Number.NaN
  const designPoint: DesignPoint = { x: 0, y: 0 }

  // The 3D views. `wanted` is what was asked for; `view3d` is what is shown,
  // which is '2d' until the 3D world has loaded (and for good if it cannot).
  let wanted: ViewMode = '2d'
  let view3d: ViewMode = '2d'
  let world3d: World3d | null = null
  let loading = false
  let broken = false
  const focus = { has: false, x: 0, y: 0 }

  function showView(): void {
    view3d = world3d && !broken ? wanted : '2d'
    world3d?.setActive(view3d !== '2d')
  }

  function setView(mode: ViewMode): void {
    wanted = mode
    if (mode !== '2d' && !world3d && !loading && !broken) {
      loading = true
      import('./three/world3d.js')
        .then((module) => {
          if (disposed) return
          world3d = module.createWorld3d(inputHost as HTMLElement, options.canvas)
        })
        .catch((error: unknown) => {
          // No WebGL, or the 3D code did not arrive: the flat view carries on.
          broken = true
          console.warn('3D view unavailable', error)
          options.notice?.('This browser could not start the 3D view, so the match stays in 2D.')
        })
        .finally(() => {
          loading = false
          showView()
        })
    }
    showView()
  }

  return {
    draw,
    handleEvents,
    get view() {
      return broken ? '2d' : wanted
    },
    set view(mode: ViewMode) {
      setView(mode)
    },
    worldAt(clientX, clientY) {
      if (world3d && view3d !== '2d') return world3d.worldAt(clientX, clientY)
      toDesign(clientX, clientY, designPoint)
      const perDesign = (camera.right - camera.left) / WORLD_W
      return { x: camera.left + designPoint.x * perDesign, y: camera.top + designPoint.y * perDesign }
    },
    placeHover(point) {
      hover = point
    },
    capture: (state) => poses.capture(state),
    reset() {
      poses.reset()
      effects.clear()
      critters.clear()
      sounds.stop()
      dugSeen.fill(-1)
      dugGrewAt.fill(-Infinity)
      terrain.invalidate()
      camera.snapHome()
      world3d?.reset()
    },
    camera: {
      zoomBy(factor: number, clientX?: number, clientY?: number) {
        if (disposed) return
        if (world3d && view3d !== '2d') world3d.zoomBy(factor)
        else camera.zoomBy(factor, clientX, clientY)
      },
      reset() {
        if (world3d && view3d !== '2d') world3d.resetView()
        else camera.reset()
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
    get volume() {
      return sounds.volume
    },
    set volume(value: number) {
      sounds.volume = value
    },
    sampleSound() {
      sounds.resume()
      sounds.chime()
    },
    dispose() {
      if (disposed) return
      disposed = true
      detachInput()
      world3d?.dispose()
      hud.dispose()
      sounds.dispose()
      display.destroy()
    },
  }
}

/** Is `team` played from this screen? Every team is, at a shared keyboard. */
function isMine(view: ViewInfo, team: number): boolean {
  return view.localSeat === null || seatOf(team) === view.localSeat
}

/**
 * Who is up: by team and mole on a shared keyboard, from this player's side
 * online. A player with two teams (three or four in the match) is told which.
 */
/** Who is to place which mole, as the banner says it. */
function placeBanner(team: number, critterId: number, state: State, view: ViewInfo): string {
  const given = view.teamNames[team]
  const teamName = given && /\S/.test(given) ? given : teamTheme(team).name
  const critter = state.critters[critterId]
  const mole = critter ? critterName(team, critter.slot) : 'a mole'
  if (view.localSeat === null) return `${teamName}: place ${mole}`
  if (!isMine(view, team)) return `${teamName} is placing`
  return `Place ${mole}`
}

/** A team's name: the shell's, or the theme's. */
function nameOf(view: ViewInfo, team: number): string {
  const given = view.teamNames[team]
  return given && /\S/.test(given) ? given : teamTheme(team).name
}

function turnBanner(team: number, critterId: number, state: State, view: ViewInfo): string {
  const teamName = nameOf(view, team)
  if (view.localSeat === null) {
    const critter = state.critters[critterId]
    return critter ? `${teamName} — ${critterName(team, critter.slot)}` : teamName
  }
  if (!isMine(view, team)) return `${teamName}'s turn`
  return state.rules.teams > 2 ? `Your turn — ${teamTheme(team).name}` : 'Your turn'
}
