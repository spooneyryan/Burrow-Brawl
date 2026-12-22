// THE 3D VIEW: the same match, seen in three dimensions.
//
// The simulation is flat — everything in it has an x and a y and nothing
// else — so this stands the flat world up as a long slab of land in a sea:
// its two faces are the painted ground (the 2D view's own picture), its rim
// is turf and soil (./rim.ts), and the moles, the shots and the bursts all
// live on the plane through its middle. Nothing here feeds back into the
// match; it reads the state the 2D view reads, so the two can be swapped
// from one frame to the next.
//
// Two cameras:
//   third person   behind and to the side of the mole in control, looking
//                  the way it faces; the wheel moves it in and out and a
//                  drag swings it round. It follows a shot in flight and
//                  lingers on the blast, as the 2D camera does (it is given
//                  the 2D camera's own focus).
//   first person   out of the mole's eyes, along its aim.
//
// What belongs to the screen rather than the world (names and health,
// damage numbers, the crosshair and the power bar in first person) is drawn
// on the 2D canvas, which lies over this one; so is the banner and the HUD.
//
// Space: x is the world's x; y is UP (the world's y negated); z is depth,
// 0 in the middle of the slab. Units are world pixels.
//
// This file and its neighbours are the only ones that import three.js, and
// the renderer loads them only when a 3D view is first asked for.

import * as THREE from 'three'
import {
  CHARGE_TICKS,
  CRITTER_R,
  PHASE_FREE,
  PHASE_PLACE,
  PHASE_RETREAT,
  PHASE_TURN,
  PROJ_BOMBLET,
  PROJ_CLOUD,
  PROJ_CLUSTER,
  PROJ_CRATE,
  PROJ_TRUFFLE,
  HILL_DOWN,
  HILL_HALF,
  HILL_UP,
  TRUFFLE_R,
  PROJ_DIGBOMB,
  PROJ_DIGGER,
  PROJ_FLAME,
  PROJ_GRENADE,
  PROJ_MOLOTOV,
  PROJ_POISON,
  PROJ_ROCKET,
  PROJ_ROLLER,
  PROJ_ZOMBIE,
  WATER_Y,
  WEAPONS,
  WEAPON_ROCKET,
  WEAPON_SHOTGUN,
  WORLD_H,
  WORLD_W,
  aimVector,
  isKin,
  isQueen,
  placeSpot,
  seatOf,
  type Critter,
  type GameEvent,
  type State,
} from '../../sim/index.js'
import { critterName, teamTheme } from '../../theme.js'
import type { ViewInfo } from '../api.js'
import { FONT_STACK, TEXT_OUTLINE, outlinedText, roundRectPath } from '../canvas-util.js'
import { hillColor } from '../goals.js'
import { createMole3d, type Mole3d } from './mole3d.js'
import { createParticles } from './particles.js'
import { createRimBuilder } from './rim.js'

/** Half the slab's depth. */
const HALF = 60
const DEG = Math.PI / 180

// -- the third-person camera
const DIST_DEFAULT = 380
const DIST_MIN = 110
const DIST_MAX = 1700
/** How far round behind the mole the camera sits, and how high. */
const BEHIND = 38 * DEG
const RAISE = 19 * DEG
const FOV_THIRD = 48
const FOV_FIRST = 78
/** How far above its middle a mole's eyes are. */
const EYE_UP = 4.5
/** First person: how much of the aim's rise the eyes follow. */
const LOOK_SHARE = 0.55

const LABEL_FONT = `700 12px ${FONT_STACK}`
const FLOAT_FONT = `800 17px ${FONT_STACK}`
const HURT_FLASH = 0.35
const WALK_LINGER = 0.15
const CROSSHAIR_AT = 76
const POWER_DOTS = 14
const POWER_FROM = 15
const POWER_STEP = 3.4

export type Mode3d = 'third' | 'first'

export interface Frame3d {
  /** The state to draw, moles and shots already blended between ticks. */
  state: State
  view: ViewInfo
  mode: Mode3d
  /** Seconds since the last frame, and seconds in all. */
  dt: number
  clock: number
  /** What the 2D camera would follow, in world pixels, if anything. */
  focus: { has: boolean; x: number; y: number }
  /** The painted ground, and whether it was repainted this frame. */
  ground: HTMLCanvasElement
  groundChanged: boolean
  /** The blast shake, in screen pixels. */
  shake: number
  /** The 2D canvas over this one: cleared, and in CSS pixels. */
  overlay: CanvasRenderingContext2D
  /** The sea's surface as drawn, in world pixels: WATER_Y until sudden death raises it. */
  sea: number
  /** Placing moles: this screen's pointer over the world, or null. */
  hover: { x: number; y: number } | null
}

export interface World3d {
  draw(frame: Frame3d): void
  handleEvents(events: readonly GameEvent[], state: State): void
  /** The world point under a pointer: where its ray crosses the plane the match is played on. */
  worldAt(clientX: number, clientY: number): { x: number; y: number }
  /** Show or hide the canvas, and listen (or not) to the wheel and drags. */
  setActive(on: boolean): void
  zoomBy(factor: number): void
  resetView(): void
  /** A new match: drop what is in flight and look afresh. */
  reset(): void
  dispose(): void
}

const hex = (color: string): number => {
  const value = parseInt(color.slice(1, 7), 16)
  return Number.isFinite(value) ? value : 0xffffff
}

/** A soft round blob, white, for clouds and the sun. */
function blobTexture(lumps: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  for (let i = 0; i < lumps; i += 1) {
    const x = lumps === 1 ? 128 : 50 + (i / (lumps - 1)) * 156
    const y = lumps === 1 ? 64 : 70 - Math.sin((i / (lumps - 1)) * Math.PI) * 18
    const r = lumps === 1 ? 62 : 34 + Math.sin((i / (lumps - 1)) * Math.PI) * 14
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.55, 'rgba(255,255,255,0.9)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 256, 128)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/**
 * Speckle for the rim: near white, with lighter and darker flecks and the odd
 * pebble, as the painted ground has. It multiplies the rim's own colour, so
 * turf and soil are both broken up by it and a cliff is not flat stripes.
 */
function speckleTexture(): THREE.CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = 'rgb(226, 226, 226)'
  ctx.fillRect(0, 0, size, size)
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const roll = Math.random()
      if (roll < 0.2) ctx.fillStyle = 'rgb(255, 255, 255)'
      else if (roll < 0.42) ctx.fillStyle = 'rgb(190, 190, 190)'
      else if (roll < 0.47) ctx.fillStyle = 'rgb(160, 160, 160)'
      else continue
      ctx.fillRect(x, y, 2, 2)
    }
  }
  for (let i = 0; i < 9; i += 1) {
    ctx.fillStyle = 'rgb(250, 244, 232)'
    ctx.fillRect(Math.floor(Math.random() * 60), Math.floor(Math.random() * 60), 3, 3)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  return texture
}

/** What a shot looks like: a shape, a size and a colour, by PROJ_ kind. */
const SHOT: Record<number, { shape: 'ball' | 'rocket' | 'drill'; r: number; color: number; glow?: boolean }> = {
  [PROJ_ROCKET]: { shape: 'rocket', r: 2.6, color: 0xd9dde2 },
  [PROJ_GRENADE]: { shape: 'ball', r: 3.4, color: 0x3f7a3a },
  [PROJ_CLUSTER]: { shape: 'ball', r: 3.6, color: 0xd07030 },
  [PROJ_BOMBLET]: { shape: 'ball', r: 2.2, color: 0xe08a3a },
  [PROJ_DIGGER]: { shape: 'drill', r: 3.2, color: 0x8b95a1 },
  [PROJ_ROLLER]: { shape: 'ball', r: 4.2, color: 0x8a5ad0 },
  [PROJ_DIGBOMB]: { shape: 'ball', r: 3.4, color: 0x6c7682 },
  [PROJ_MOLOTOV]: { shape: 'ball', r: 3, color: 0xc8a050 },
  [PROJ_FLAME]: { shape: 'ball', r: 4.2, color: 0xff8a1e, glow: true },
  [PROJ_POISON]: { shape: 'ball', r: 3.2, color: 0x6ac040 },
  [PROJ_CLOUD]: { shape: 'ball', r: 1, color: 0x76c043, glow: true },
  [PROJ_ZOMBIE]: { shape: 'ball', r: 3.6, color: 0x7fae4a },
}

export function createWorld3d(host: HTMLElement, before: HTMLCanvasElement): World3d {
  const canvas = document.createElement('canvas')
  canvas.className = 'arena-canvas arena-canvas-3d'
  canvas.setAttribute('aria-hidden', 'true')
  canvas.hidden = true
  host.insertBefore(canvas, before)

  // Throws when the browser has no WebGL: the renderer catches it and stays flat.
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  gl.setClearColor(0xbfe3f5)

  const scene = new THREE.Scene()
  const HORIZON = new THREE.Color(0xc4e6f6)
  scene.fog = new THREE.Fog(HORIZON, 2600, 7800)
  const camera = new THREE.PerspectiveCamera(FOV_THIRD, 16 / 9, 1, 14000)

  scene.add(new THREE.HemisphereLight(0xe6f4ff, 0x77664f, 1.25))
  const sun = new THREE.DirectionalLight(0xfff1cf, 1.5)
  sun.position.set(-0.45, 1, 0.75)
  scene.add(sun)

  // -- sky: a dome that goes where the camera goes, the sun, and clouds on the wind
  const domeGeometry = new THREE.SphereGeometry(9000, 24, 14)
  {
    const position = domeGeometry.getAttribute('position')
    const colors = new Float32Array(position.count * 3)
    const top = new THREE.Color(0x3486d8)
    const mix = new THREE.Color()
    for (let i = 0; i < position.count; i += 1) {
      const h = Math.max(0, Math.min(1, position.getY(i) / 9000))
      mix.copy(HORIZON).lerp(top, Math.pow(h, 0.55))
      colors[i * 3] = mix.r
      colors[i * 3 + 1] = mix.g
      colors[i * 3 + 2] = mix.b
    }
    domeGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  }
  const dome = new THREE.Mesh(
    domeGeometry,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }),
  )
  dome.renderOrder = -10
  scene.add(dome)

  const puff = blobTexture(5)
  const disc = blobTexture(1)
  const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: disc, color: 0xfff3c4, fog: false, depthWrite: false }))
  sunSprite.scale.set(1500, 750, 1)
  sunSprite.renderOrder = -9
  scene.add(sunSprite)
  const cloudMaterial = new THREE.SpriteMaterial({ map: puff, fog: false, depthWrite: false, opacity: 0.95 })
  const clouds: THREE.Sprite[] = []
  for (let i = 0; i < 18; i += 1) {
    const cloud = new THREE.Sprite(cloudMaterial)
    const angle = (i / 18) * Math.PI * 2 + Math.random() * 0.3
    const radius = 2300 + Math.random() * 2600
    const size = 620 + Math.random() * 700
    cloud.position.set(WORLD_W / 2 + Math.cos(angle) * radius, -80 + Math.random() * 900, Math.sin(angle) * radius)
    cloud.scale.set(size, size * 0.5, 1)
    cloud.renderOrder = -8
    clouds.push(cloud)
    scene.add(cloud)
  }

  // -- the sea
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(26000, 26000),
    new THREE.MeshLambertMaterial({ color: 0x2c7fbd, transparent: true, opacity: 0.88 }),
  )
  sea.rotation.x = -Math.PI / 2
  sea.position.set(WORLD_W / 2, -WATER_Y, 0)
  sea.renderOrder = 2
  scene.add(sea)

  // -- the land: the painted picture on both faces, the rim between them
  let groundTexture: THREE.CanvasTexture | null = null
  const faceMaterial = new THREE.MeshBasicMaterial({ alphaTest: 0.5 })
  const face = (z: number): THREE.Mesh => {
    const geometry = new THREE.BufferGeometry()
    // Both faces show the picture the right way round: u is the world's x.
    const s = z > 0 ? 1 : -1
    const corners = s > 0 ? [0, WORLD_W, WORLD_W, 0] : [WORLD_W, 0, 0, WORLD_W]
    const position = new Float32Array([
      corners[0]!, -WORLD_H, z, corners[1]!, -WORLD_H, z, corners[2]!, 0, z,
      corners[0]!, -WORLD_H, z, corners[2]!, 0, z, corners[3]!, 0, z,
    ])
    const u = (x: number): number => x / WORLD_W
    const uv = new Float32Array([
      u(corners[0]!), 0, u(corners[1]!), 0, u(corners[2]!), 1,
      u(corners[0]!), 0, u(corners[2]!), 1, u(corners[3]!), 1,
    ])
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    const mesh = new THREE.Mesh(geometry, faceMaterial)
    mesh.frustumCulled = false
    scene.add(mesh)
    return mesh
  }
  const faces = [face(HALF), face(-HALF)]

  const rimBuilder = createRimBuilder(WORLD_W, WORLD_H, HALF)
  const rimGeometry = new THREE.BufferGeometry()
  const rim = new THREE.Mesh(rimGeometry, new THREE.MeshLambertMaterial({ vertexColors: true, map: speckleTexture() }))
  rim.frustumCulled = false
  scene.add(rim)
  let rimArray: Float32Array | null = null
  let rimBuilt: Uint8Array | null = null
  let rimHash = Number.NaN

  function buildRim(state: State): void {
    const mesh = rimBuilder.build(state.terrain)
    if (mesh.positions !== rimArray) {
      // First build, or the arrays grew: new attributes over them.
      rimArray = mesh.positions
      for (const [name, array, size] of [
        ['position', mesh.positions, 3],
        ['normal', mesh.normals, 3],
        ['color', mesh.colors, 3],
        ['uv', mesh.uvs, 2],
      ] as const) {
        const attribute = new THREE.BufferAttribute(array, size)
        attribute.setUsage(THREE.DynamicDrawUsage)
        rimGeometry.setAttribute(name, attribute)
      }
    }
    for (const name of ['position', 'normal', 'color', 'uv'] as const) {
      const attribute = rimGeometry.getAttribute(name) as THREE.BufferAttribute
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, mesh.vertices * attribute.itemSize)
      attribute.needsUpdate = true
    }
    rimGeometry.setDrawRange(0, mesh.vertices)
  }

  // -- moles, their shadows, the marker, the aim
  const moles = new Map<number, Mole3d>()
  const hurtAt = new Map<number, number>()
  const movedAt = new Map<number, number>()
  const lastX = new Map<number, number>()
  const shadowGeometry = new THREE.CircleGeometry(1, 20)
  const shadowMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false })
  const shadows: THREE.Mesh[] = []
  const unit = new THREE.SphereGeometry(1, 16, 12)
  const coneGeometry = new THREE.ConeGeometry(1, 1, 14)
  const ringGeometry = new THREE.TorusGeometry(1, 0.16, 8, 28)
  /** A marker over a mole in control, the ring it aims at, and the dots of its power. One set a team that needs it. */
  interface AimSet {
    marker: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>
    reticle: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>
    dots: THREE.Mesh[]
  }
  const aimSets: AimSet[] = []
  function aimSet(index: number): AimSet {
    let set = aimSets[index]
    if (set) return set
    const marker = new THREE.Mesh(coneGeometry, new THREE.MeshBasicMaterial({ color: 0xffffff }))
    marker.rotation.z = Math.PI
    marker.scale.set(6, 14, 6)
    const reticle = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }))
    reticle.renderOrder = 8
    reticle.scale.setScalar(6)
    scene.add(marker, reticle)
    const dots: THREE.Mesh[] = []
    for (let k = 0; k < POWER_DOTS; k += 1) {
      const t = k / (POWER_DOTS - 1)
      const dot = new THREE.Mesh(
        unit,
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1, (222 - 170 * t) / 255, (80 - 50 * t) / 255), depthTest: false, transparent: true }),
      )
      dot.renderOrder = 8
      dot.scale.setScalar(1.5 + t * 0.9)
      dots.push(dot)
      scene.add(dot)
    }
    set = { marker, reticle, dots }
    aimSets[index] = set
    return set
  }

  // -- placing moles: where the cursor is, and the mole it would put down
  const placeRing = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }))
  placeRing.renderOrder = 8
  placeRing.scale.setScalar(7)
  scene.add(placeRing)
  const ghost = createMole3d(0)
  scene.add(ghost.group)

  // -- shots
  const rocketGeometry = new THREE.CylinderGeometry(1, 1, 4, 10)
  const shots: { mesh: THREE.Mesh; kind: number }[] = []
  const shotMaterials = new Map<number, THREE.Material>()
  function shotMaterial(kind: number): THREE.Material {
    let material = shotMaterials.get(kind)
    if (!material) {
      const look = SHOT[kind] ?? SHOT[PROJ_GRENADE]!
      material = look.glow
        ? new THREE.MeshBasicMaterial({ color: look.color, transparent: true, opacity: kind === PROJ_CLOUD ? 0.26 : 0.85, depthWrite: false })
        : new THREE.MeshLambertMaterial({ color: look.color })
      shotMaterials.set(kind, material)
    }
    return material
  }

  // -- supply crates: a box marked with what is in it, under a parachute while it falls
  const crateBox = new THREE.BoxGeometry(16, 16, 16)
  const crateMark = new THREE.BoxGeometry(1, 1, 16.6)
  const crateChute = new THREE.SphereGeometry(22, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2.6)
  const crateWood = new THREE.MeshLambertMaterial({ color: 0xb9824a })
  const crateWhite = new THREE.MeshLambertMaterial({ color: 0xf1ede4 })
  const crateRed = new THREE.MeshBasicMaterial({ color: 0xd8332a })
  const crateGold = new THREE.MeshBasicMaterial({ color: 0xffc94a })
  const crateCloth = new THREE.MeshLambertMaterial({ color: 0xf4efe2, side: THREE.DoubleSide })
  const crates: { group: THREE.Group; box: THREE.Mesh; across: THREE.Mesh; down: THREE.Mesh; chute: THREE.Mesh }[] = []
  function crateLook(i: number): (typeof crates)[number] {
    let look = crates[i]
    if (!look) {
      const group = new THREE.Group()
      const box = new THREE.Mesh(crateBox, crateWood)
      const across = new THREE.Mesh(crateMark, crateRed)
      const down = new THREE.Mesh(crateMark, crateRed)
      const chute = new THREE.Mesh(crateChute, crateCloth)
      chute.position.y = 22
      group.add(box, across, down, chute)
      scene.add(group)
      look = { group, box, across, down, chute }
      crates[i] = look
    }
    return look
  }

  // -- the goals: the hill's column of light and its flag; truffles, each a
  // dark lump with a halo that shows through the earth it is buried in
  const hillGroup = new THREE.Group()
  const hillGlow = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide })
  const hillColumn = new THREE.Mesh(new THREE.BoxGeometry(HILL_HALF * 2, HILL_UP + HILL_DOWN, HALF * 2 + 6), hillGlow)
  hillColumn.position.y = (HILL_UP - HILL_DOWN) / 2
  hillColumn.renderOrder = 3
  const hillPole = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 48, 6), new THREE.MeshLambertMaterial({ color: 0x5b4632 }))
  hillPole.position.y = 24
  const hillCloth = new THREE.MeshLambertMaterial({ color: 0xffd166, side: THREE.DoubleSide })
  const hillFlag = new THREE.Mesh(new THREE.PlaneGeometry(20, 13), hillCloth)
  hillFlag.position.set(10, 41, 0)
  hillGroup.add(hillColumn, hillPole, hillFlag)
  hillGroup.visible = false
  scene.add(hillGroup)
  const truffleShape = new THREE.DodecahedronGeometry(TRUFFLE_R + 0.5, 0)
  const truffleSkin = new THREE.MeshLambertMaterial({ color: 0x3d2a22 })
  const truffles: { mesh: THREE.Mesh; halo: THREE.Sprite }[] = []
  function truffleLook(i: number): (typeof truffles)[number] {
    let look = truffles[i]
    if (!look) {
      const mesh = new THREE.Mesh(truffleShape, truffleSkin)
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: disc, color: 0xffe08a, transparent: true, depthTest: false, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }),
      )
      halo.renderOrder = 6
      scene.add(mesh, halo)
      look = { mesh, halo }
      truffles[i] = look
    }
    return look
  }

  // -- bursts: a flash that swells and fades, shotgun tracers, and the particles
  const particles = createParticles()
  scene.add(particles.object)
  const flashes: { mesh: THREE.Sprite; age: number; radius: number }[] = []
  for (let i = 0; i < 8; i += 1) {
    const mesh = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: disc, color: 0xffc766, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }),
    )
    mesh.visible = false
    mesh.renderOrder = 6
    scene.add(mesh)
    flashes.push({ mesh, age: 99, radius: 1 })
  }
  let nextFlash = 0
  const tracerGeometry = new THREE.BoxGeometry(1, 1, 1)
  const tracers: { mesh: THREE.Mesh; age: number }[] = []
  for (let i = 0; i < 6; i += 1) {
    const mesh = new THREE.Mesh(tracerGeometry, new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, depthWrite: false }))
    mesh.visible = false
    scene.add(mesh)
    tracers.push({ mesh, age: 99 })
  }
  let nextTracer = 0
  /** Damage numbers, in the world, drawn on the overlay. */
  const floaters: { x: number; y: number; text: string; color: string; age: number }[] = []

  const rand = (spread: number): number => (Math.random() * 2 - 1) * spread

  function puffAt(x: number, y: number, count: number, r: number, g: number, b: number, speed: number, size: number, weight: number, life: number): void {
    for (let i = 0; i < count; i += 1) {
      particles.emit({
        x: x + rand(3), y: -y + rand(3), z: rand(HALF * 0.35),
        vx: rand(speed), vy: Math.random() * speed, vz: rand(speed * 0.6),
        life: life * (0.6 + Math.random() * 0.6), size: size * (0.7 + Math.random() * 0.6), grow: 0.8, weight,
        r: r * (0.85 + Math.random() * 0.3), g: g * (0.85 + Math.random() * 0.3), b: b * (0.85 + Math.random() * 0.3), alpha: 0.85,
      })
    }
  }

  function explosion(x: number, y: number, radius: number): void {
    const flash = flashes[nextFlash]!
    nextFlash = (nextFlash + 1) % flashes.length
    flash.age = 0
    flash.radius = radius
    flash.mesh.position.set(x, -y, 0)
    flash.mesh.visible = true
    const fire = Math.min(46, 10 + Math.round(radius))
    for (let i = 0; i < fire; i += 1) {
      const angle = Math.random() * Math.PI * 2
      const out = (0.3 + Math.random()) * radius * 3.2
      const lift = Math.random()
      particles.emit({
        x: x + rand(radius * 0.2), y: -y + rand(radius * 0.2), z: rand(radius * 0.4),
        vx: Math.cos(angle) * out, vy: Math.sin(angle) * out * 0.8 + radius * 1.4, vz: rand(out * 0.7),
        life: 0.3 + Math.random() * 0.45, size: radius * (0.35 + Math.random() * 0.4), grow: 1.2,
        r: 1, g: 0.45 + lift * 0.5, b: 0.08 + lift * 0.25, alpha: 0.95,
      })
    }
    for (let i = 0; i < 9; i += 1) {
      const grey = 0.22 + Math.random() * 0.2
      particles.emit({
        x: x + rand(radius * 0.5), y: -y + rand(radius * 0.4), z: rand(radius * 0.5),
        vx: rand(radius * 0.9), vy: radius * (0.8 + Math.random()), vz: rand(radius * 0.7),
        life: 0.9 + Math.random() * 0.8, size: radius * (0.55 + Math.random() * 0.5), grow: 1.1, weight: -0.04,
        r: grey, g: grey * 0.95, b: grey * 0.9, alpha: 0.55,
      })
    }
    if (radius > 12) puffAt(x, y, 16, 0.45, 0.3, 0.18, radius * 4.2, 3.6, 1, 1.1)
  }

  // -- the cameras
  let dist = DIST_DEFAULT
  let yawOff = 0
  let raiseOff = 0
  /** The way the mole in control faces, -1 to 1, eased, so a turn swings the camera round. */
  let face3 = 1
  let behind = BEHIND
  let raise = RAISE
  const focusPoint = new THREE.Vector3(WORLD_W / 2, -WORLD_H / 2, 0)
  let placed = false
  /** The sea as drawn this frame. */
  let seaLevel = WATER_Y
  const wantPosition = new THREE.Vector3()
  const wantLook = new THREE.Vector3()
  const look = new THREE.Vector3()
  const wantQuaternion = new THREE.Quaternion()
  const lookMatrix = new THREE.Matrix4()
  const UP = new THREE.Vector3(0, 1, 0)
  const scratch = new THREE.Vector3()

  /** The mole this screen should be looking at, or through the eyes of. */
  function controlled(state: State, view: ViewInfo): Critter | null {
    const selected = state.selected
    if (!selected || state.phase === PHASE_PLACE) return null
    if (state.phase === PHASE_FREE) {
      for (let team = 0; team < selected.length; team += 1) {
        if (view.localSeat !== null && seatOf(team) !== view.localSeat) continue
        const critter = state.critters[selected[team] ?? -1]
        if (critter && critter.alive) return critter
      }
      return null
    }
    const critter = state.critters[selected[state.activeTeam] ?? -1]
    return critter && critter.alive ? critter : null
  }

  function solid(state: State, x: number, y: number): boolean {
    const px = Math.round(x)
    const py = Math.round(y)
    if (px < 0 || px >= WORLD_W || py < 0 || py >= WORLD_H) return false
    return state.terrain[py * WORLD_W + px] === 1
  }

  /** Can a camera `behindAngle` round and `raiseAngle` up see the point (x, y), or is the slab's near face in the way? */
  function clear(state: State, x: number, y: number, behindAngle: number, raiseAngle: number): boolean {
    const dz = Math.cos(behindAngle) * Math.cos(raiseAngle)
    if (dz <= 0.05) return false
    // Where the line of sight leaves the slab, in the world's own x and y.
    const t = HALF / dz
    const ex = x - face3 * Math.sin(behindAngle) * Math.cos(raiseAngle) * t
    const ey = y - Math.sin(raiseAngle) * t
    for (let k = 1; k <= 6; k += 1) {
      const s = k / 6
      if (Math.hypot((ex - x) * s, (ey - y) * s) < CRITTER_R + 2) continue
      if (solid(state, x + (ex - x) * s, y + (ey - y) * s)) return false
    }
    return true
  }

  /** Is there open air all the way from one mole to another? */
  function sees(state: State, from: Critter, to: Critter): boolean {
    const dx = to.x - from.x
    const dy = to.y - from.y
    const steps = Math.ceil(Math.hypot(dx, dy) / 4)
    for (let k = 3; k < steps - 2; k += 1) {
      if (solid(state, from.x + (dx * k) / steps, from.y - EYE_UP + ((dy + EYE_UP) * k) / steps)) return false
    }
    return true
  }

  /** The angles to try, best first: as wanted, then less far round, then lower, then from the other side. */
  const TRIES: readonly (readonly [number, number])[] = [
    [1, 1], [0.55, 1], [0.15, 1], [0.15, 0.45], [-0.5, 1], [0, 0.2],
  ]

  let active = false
  let dragging = false
  let dragX = 0
  let dragY = 0
  let mode: Mode3d = 'third'

  const onWheel = (event: WheelEvent): void => {
    if (!active || mode !== 'third') return
    dist = Math.max(DIST_MIN, Math.min(DIST_MAX, dist * Math.exp(event.deltaY * 0.0014)))
  }
  const onDown = (event: PointerEvent): void => {
    if (!active || event.button !== 0) return
    dragging = true
    dragX = event.clientX
    dragY = event.clientY
  }
  const onMove = (event: PointerEvent): void => {
    if (!active || !dragging || mode !== 'third') return
    yawOff = Math.max(-1.5, Math.min(1.5, yawOff - (event.clientX - dragX) * 0.005))
    raiseOff = Math.max(-0.5, Math.min(1.1, raiseOff + (event.clientY - dragY) * 0.004))
    dragX = event.clientX
    dragY = event.clientY
  }
  const onUp = (): void => {
    dragging = false
  }
  host.addEventListener('wheel', onWheel, { passive: true })
  host.addEventListener('pointerdown', onDown)
  host.addEventListener('pointermove', onMove)
  host.addEventListener('pointerup', onUp)
  host.addEventListener('pointercancel', onUp)

  let width = 0
  let height = 0
  function fit(): void {
    const w = host.clientWidth
    const h = host.clientHeight
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    if (w === width && h === height && gl.getPixelRatio() === ratio) return
    width = w
    height = h
    gl.setPixelRatio(ratio)
    gl.setSize(Math.max(1, w), Math.max(1, h), false)
    camera.aspect = Math.max(1, w) / Math.max(1, h)
  }

  /** A world point (x, y, on the plane) to CSS pixels; false when it is behind the camera. */
  const screen = { x: 0, y: 0 }
  function project(x: number, y: number): boolean {
    scratch.set(x, -y, 0).project(camera)
    if (scratch.z > 1 || scratch.z < -1) return false
    screen.x = (scratch.x * 0.5 + 0.5) * width
    screen.y = (-scratch.y * 0.5 + 0.5) * height
    return true
  }

  function mayAct(state: State, team: number): boolean {
    return state.phase === PHASE_FREE || (state.phase === PHASE_TURN && team === state.activeTeam)
  }

  function draw(frame: Frame3d): void {
    const { state, view, dt, clock } = frame
    mode = frame.mode
    fit()

    // -- the land
    if (groundTexture === null || groundTexture.image !== frame.ground) {
      groundTexture?.dispose()
      groundTexture = new THREE.CanvasTexture(frame.ground)
      groundTexture.colorSpace = THREE.SRGBColorSpace
      groundTexture.magFilter = THREE.NearestFilter
      groundTexture.anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy())
      faceMaterial.map = groundTexture
      faceMaterial.needsUpdate = true
    } else if (frame.groundChanged) {
      groundTexture.needsUpdate = true
    }
    if (rimBuilt !== state.terrain || rimHash !== state.terrainHash) {
      rimBuilt = state.terrain
      rimHash = state.terrainHash
      buildRim(state)
    }

    // -- moles
    const mine = controlled(state, view)
    const free = state.phase === PHASE_FREE
    // First person lasts while the mole has something to do: its turn, and the
    // scramble after its shot. Once the world is settling (or the match is
    // over) the camera steps back out to watch, as in third person, or the
    // blast and whatever it throws about would go unseen.
    // And it needs one mole to be: in a free-for-all at one keyboard two
    // players share the screen, so both 3D views frame the pair of them.
    const shared = free && view.localSeat === null
    const eyes =
      mode === 'first' && !shared && (free || state.phase === PHASE_TURN || state.phase === PHASE_RETREAT) ? mine : null
    let shadowCount = 0
    const seenIds = new Set<number>()
    for (const critter of state.critters) {
      if (!critter.alive) continue
      seenIds.add(critter.id)
      let mole = moles.get(critter.id)
      if (!mole) {
        mole = createMole3d(critter.id)
        moles.set(critter.id, mole)
        scene.add(mole.group)
      }
      if (critter.grounded && lastX.get(critter.id) !== critter.x) movedAt.set(critter.id, clock)
      lastX.set(critter.id, critter.x)
      const walking = clock - (movedAt.get(critter.id) ?? -9) < WALK_LINGER
      const since = clock - (hurtAt.get(critter.id) ?? -9)
      const selected = state.selected?.[critter.team] === critter.id
      const holding = critter.grounded && selected && mayAct(state, critter.team) && !isKin(critter) && critter.zombie <= 0
      const aim = aimVector(critter)
      mole.group.visible = true
      mole.update(
        {
          x: critter.x, y: critter.y, facing: critter.facing, grounded: critter.grounded, vx: critter.vx, walking,
          flash: since < HURT_FLASH ? 1 - since / HURT_FLASH : 0,
          kin: isKin(critter), zombie: critter.zombie > 0, queen: isQueen(state, critter), color: hex(teamTheme(critter.team).color),
          held: holding ? (state.weapon[critter.team] ?? WEAPON_ROCKET) : -1,
          aimX: aim.x, aimY: aim.y, shield: critter.shield > 0, eyes: critter === eyes,
        },
        clock,
        dt,
      )
      // A blob of shadow on the ground under it, fainter the higher it is.
      if (critter !== eyes) {
        let drop = -1
        for (let d = 0; d < 170; d += 2) {
          if (solid(state, critter.x, critter.y + CRITTER_R + d)) {
            drop = d
            break
          }
        }
        if (drop >= 0) {
          let shadow = shadows[shadowCount]
          if (!shadow) {
            shadow = new THREE.Mesh(shadowGeometry, shadowMaterial)
            shadow.rotation.x = -Math.PI / 2
            shadow.renderOrder = 1
            shadows.push(shadow)
            scene.add(shadow)
          }
          const size = (CRITTER_R + 2) * (1 - drop / 230)
          shadow.visible = true
          shadow.scale.set(size, size * 0.9, 1)
          shadow.position.set(critter.x, -(critter.y + CRITTER_R + drop) + 0.7, 0)
          shadowCount += 1
        }
      }
    }
    for (let i = shadowCount; i < shadows.length; i += 1) shadows[i]!.visible = false
    for (const [id, mole] of moles) if (!seenIds.has(id)) mole.group.visible = false

    // -- the marker, the aim and the power, for whoever is in control: the
    // team whose turn it is, or in a free-for-all every team this screen plays
    // (both of them, at one keyboard).
    let sets = 0
    let charge = 0
    if (free || state.phase === PHASE_TURN || state.phase === PHASE_RETREAT) {
      const teams = state.selected ? Math.min(state.selected.length, state.rules.teams | 0) : 0
      const chargeTicks = Math.max(1, (state.rules.chargeTicks | 0) || CHARGE_TICKS)
      for (let team = 0; team < teams; team += 1) {
        if (!free && team !== state.activeTeam) continue
        if (free && view.localSeat !== null && seatOf(team) !== view.localSeat) continue
        const critter = state.critters[state.selected![team] ?? -1]
        if (!critter || !critter.alive) continue
        const color = hex(teamTheme(team).color)
        const power = Math.max(0, Math.min(1, (state.charge?.[team] ?? 0) / chargeTicks))
        if (critter === eyes) {
          charge = power
          continue
        }
        const set = aimSet(sets)
        sets += 1
        set.marker.visible = true
        set.marker.material.color.setHex(color)
        set.marker.position.set(critter.x, -(critter.y - 30 - (Math.sin(clock * 6.5) * 0.5 + 0.5) * 6), 0)
        set.marker.rotation.y = clock * 2
        const acting = mayAct(state, team)
        set.reticle.visible = acting
        const lit = acting ? Math.round(power * POWER_DOTS) : 0
        if (acting) {
          const aim = aimVector(critter)
          set.reticle.material.color.setHex(color)
          set.reticle.position.set(critter.x + aim.x * CROSSHAIR_AT, -(critter.y + aim.y * CROSSHAIR_AT), 0)
          set.reticle.quaternion.copy(camera.quaternion)
          for (let k = 0; k < lit; k += 1) {
            const at = POWER_FROM + k * POWER_STEP
            set.dots[k]!.visible = true
            set.dots[k]!.position.set(critter.x + aim.x * at, -(critter.y + aim.y * at), 0)
          }
        }
        for (let k = lit; k < POWER_DOTS; k += 1) set.dots[k]!.visible = false
      }
    }
    for (let i = sets; i < aimSets.length; i += 1) {
      const set = aimSets[i]!
      set.marker.visible = false
      set.reticle.visible = false
      for (const dot of set.dots) dot.visible = false
    }

    // -- placing moles
    const placing = state.phase === PHASE_PLACE ? state.critters[state.activeCritter] : undefined
    const at = frame.hover ?? { x: state.cursorX, y: state.cursorY }
    const spot = placing ? placeSpot(state, at.x, at.y) : null
    placeRing.visible = !!placing
    ghost.group.visible = !!placing && !!spot
    if (placing) {
      const color = hex(teamTheme(placing.team).color)
      placeRing.position.set(at.x, -at.y, 0)
      // From far off the ring is drawn bigger, so it can still be found.
      placeRing.scale.setScalar(Math.max(7, camera.position.distanceTo(placeRing.position) * 0.011))
      placeRing.quaternion.copy(camera.quaternion)
      ;(placeRing.material as THREE.MeshBasicMaterial).color.setHex(spot ? color : 0xff5d5d)
      if (spot) {
        ghost.update(
          {
            x: spot.x, y: spot.y - Math.abs(Math.sin(clock * 4)) * 3, facing: spot.x < WORLD_W / 2 ? 1 : -1, grounded: true, vx: 0,
            walking: false, flash: 0.25 + Math.sin(clock * 5) * 0.15, kin: false, zombie: false, queen: false, color, held: -1, aimX: 1, aimY: 0,
            shield: false, eyes: false,
          },
          clock,
          dt,
        )
      }
    }

    // -- the goals
    hillGroup.visible = state.hillX >= 0
    if (hillGroup.visible) {
      hillGroup.position.set(state.hillX, -state.hillY, 0)
      const color = hillColor(state)
      hillGlow.color.set(color)
      hillGlow.opacity = 0.12 + Math.sin(clock * 2.4) * 0.05
      hillCloth.color.set(color)
      hillFlag.rotation.y = Math.sin(clock * 5) * 0.25
    }

    // -- shots
    let crateCount = 0
    let truffleCount = 0
    for (let i = 0; i < state.projectiles.length; i += 1) {
      const p = state.projectiles[i]!
      if (p.kind === PROJ_TRUFFLE) {
        if (shots[i]) shots[i]!.mesh.visible = false
        const look = truffleLook(truffleCount)
        truffleCount += 1
        look.mesh.visible = look.halo.visible = true
        look.mesh.position.set(p.x, -p.y, 0)
        look.mesh.rotation.set(p.x, p.y, 0)
        const pulse = (clock * 0.8 + p.x * 0.013) % 1
        look.halo.position.set(p.x, -p.y, 0)
        look.halo.scale.setScalar(30 + pulse * 16)
        look.halo.material.opacity = 0.95 - 0.45 * pulse
        continue
      }
      if (p.kind === PROJ_CRATE) {
        if (shots[i]) shots[i]!.mesh.visible = false
        const look = crateLook(crateCount)
        crateCount += 1
        const health = p.budget === 0
        look.group.visible = true
        look.group.position.set(p.x, -p.y, 0)
        look.group.rotation.z = p.dug > 0 ? 0 : Math.sin(clock * 2.2 + p.x * 0.05) * 0.12
        look.group.rotation.y = 0.5
        look.box.material = health ? crateWhite : crateWood
        // A red cross for health; a gold band for a weapon.
        look.across.material = look.down.material = health ? crateRed : crateGold
        look.across.scale.set(health ? 10 : 16.4, 3, 1)
        look.down.scale.set(3, health ? 10 : 0.01, 1)
        look.chute.visible = p.dug === 0
        continue
      }
      const look3 = SHOT[p.kind] ?? SHOT[PROJ_GRENADE]!
      let slot = shots[i]
      if (!slot || slot.kind !== p.kind) {
        if (slot) scene.remove(slot.mesh)
        const geometry = look3.shape === 'rocket' ? rocketGeometry : look3.shape === 'drill' ? coneGeometry : unit
        slot = { mesh: new THREE.Mesh(geometry, shotMaterial(p.kind)), kind: p.kind }
        if (p.kind === PROJ_CLOUD) slot.mesh.renderOrder = 4
        shots[i] = slot
        scene.add(slot.mesh)
      }
      const mesh = slot.mesh
      mesh.visible = true
      mesh.position.set(p.x, -p.y, 0)
      if (look3.shape === 'ball') {
        let r = look3.r
        if (p.kind === PROJ_CLOUD) r = state.rules.poisonRadius * (0.92 + Math.sin(clock * 1.7 + i) * 0.05)
        else if (p.kind === PROJ_FLAME) r *= 0.8 + Math.random() * 0.5
        mesh.scale.setScalar(r)
        if (p.kind === PROJ_ROLLER) mesh.rotation.z -= p.vx * 0.2
      } else {
        // Nose first: along its flight, or a digger along its heading.
        const dx = look3.shape === 'drill' && (p.dx !== 0 || p.dy !== 0) ? p.dx : p.vx
        const dy = look3.shape === 'drill' && (p.dx !== 0 || p.dy !== 0) ? p.dy : p.vy
        mesh.rotation.z = Math.atan2(-dy, dx) - Math.PI / 2
        if (look3.shape === 'drill') {
          mesh.scale.set(look3.r, 11, look3.r)
          mesh.rotation.y = 0
        } else {
          mesh.scale.set(look3.r, 2.6, look3.r)
        }
      }
      // What it leaves behind it.
      if (p.kind === PROJ_ROCKET) {
        particles.emit({ x: p.x - p.vx, y: -(p.y - p.vy), z: rand(1.5), vx: rand(8), vy: 10 + rand(8), vz: rand(8), life: 0.55, size: 6, grow: 1.6, r: 0.86, g: 0.86, b: 0.84, alpha: 0.6 })
        particles.emit({ x: p.x - p.vx * 0.6, y: -(p.y - p.vy * 0.6), z: 0, vx: rand(6), vy: rand(6), vz: rand(6), life: 0.16, size: 6.5, r: 1, g: 0.7, b: 0.2 })
      } else if (p.kind === PROJ_FLAME && Math.random() < 0.4) {
        particles.emit({ x: p.x + rand(3), y: -p.y + 2, z: rand(8), vx: rand(6), vy: 26 + Math.random() * 20, vz: rand(6), life: 0.4, size: 6, r: 1, g: 0.55 + Math.random() * 0.3, b: 0.1, alpha: 0.8 })
      } else if (p.kind === PROJ_CLOUD && Math.random() < 0.3) {
        const r = state.rules.poisonRadius
        particles.emit({ x: p.x + rand(r * 0.7), y: -p.y + rand(r * 0.6), z: rand(r * 0.6), vx: rand(5) + state.wind * 2, vy: 4 + rand(4), vz: rand(5), life: 1.6, size: 13, grow: 0.5, r: 0.5, g: 0.8, b: 0.3, alpha: 0.35 })
      } else if ((p.kind === PROJ_DIGGER || p.kind === PROJ_DIGBOMB) && p.dug > 0 && Math.random() < 0.5) {
        puffAt(p.x - p.dx * 6, p.y - p.dy * 6, 1, 0.45, 0.3, 0.18, 40, 3, 1, 0.6)
      }
    }
    for (let i = state.projectiles.length; i < shots.length; i += 1) shots[i]!.mesh.visible = false
    for (let i = crateCount; i < crates.length; i += 1) crates[i]!.group.visible = false
    for (let i = truffleCount; i < truffles.length; i += 1) truffles[i]!.mesh.visible = truffles[i]!.halo.visible = false

    // -- bursts
    for (const flash of flashes) {
      if (!flash.mesh.visible) continue
      flash.age += dt
      const t = flash.age / 0.3
      if (t >= 1) {
        flash.mesh.visible = false
        continue
      }
      // The blob's picture is twice as wide as it is tall, and the blob fills its height.
      const size = flash.radius * (0.5 + t * 1.3)
      flash.mesh.scale.set(size * 4, size * 2, 1)
      flash.mesh.material.opacity = (1 - t) * (eyes ? 0.5 : 0.85)
    }
    for (const tracer of tracers) {
      if (!tracer.mesh.visible) continue
      tracer.age += dt
      if (tracer.age > 0.14) tracer.mesh.visible = false
      else (tracer.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - tracer.age / 0.14
    }
    for (let i = floaters.length - 1; i >= 0; i -= 1) {
      const floater = floaters[i]!
      floater.age += dt
      floater.y -= 26 * dt
      if (floater.age > 1.15) floaters.splice(i, 1)
    }

    // -- sky and sea
    for (const cloud of clouds) {
      cloud.position.x += state.wind * dt * 9
      if (cloud.position.x > WORLD_W / 2 + 5200) cloud.position.x -= 10400
      else if (cloud.position.x < WORLD_W / 2 - 5200) cloud.position.x += 10400
    }
    seaLevel = frame.sea
    sea.position.y = -seaLevel + Math.sin(clock * 1.3) * 1.2

    // -- the camera
    // Taking turns the camera follows the shot and stays on the blast, as the
    // flat one does. A free-for-all never stops, so there it keeps to the mole
    // (or, shared, the moles) being played: looking away would cost the player.
    let room = 0
    if (shared) {
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (const id of state.selected ?? []) {
        const critter = state.critters[id]
        if (!critter || !critter.alive) continue
        minX = Math.min(minX, critter.x)
        maxX = Math.max(maxX, critter.x)
        minY = Math.min(minY, critter.y)
        maxY = Math.max(maxY, critter.y)
      }
      if (minX <= maxX) {
        focusPoint.set((minX + maxX) / 2, -(minY + maxY) / 2, 0)
        // Far enough back to hold them both, with room to aim.
        const tanHalf = Math.tan((FOV_THIRD * DEG) / 2)
        room = Math.max(((maxX - minX) / 2 + 150) / (tanHalf * camera.aspect), ((maxY - minY) / 2 + 120) / tanHalf)
      }
    } else if (free) {
      if (mine) focusPoint.set(mine.x, -mine.y, 0)
    } else if (frame.focus.has) focusPoint.set(frame.focus.x, -frame.focus.y, 0)
    else if (mine) focusPoint.set(mine.x, -mine.y, 0)
    if (mine) face3 += ((mine.facing >= 0 ? 1 : -1) - face3) * Math.min(1, dt * 2.6)

    if (eyes) {
      const aim = aimVector(eyes)
      wantPosition.set(eyes.x, -(eyes.y - EYE_UP), 0)
      // It looks part of the way up to its aim, not all of it: a mole aiming
      // high would otherwise see nothing but sky. The crosshair shows the rest.
      const pitch = Math.atan2(-aim.y, Math.abs(aim.x)) * LOOK_SHARE
      const way = eyes.facing >= 0 ? 1 : -1
      wantLook.set(eyes.x + way * Math.cos(pitch) * 200, -(eyes.y - EYE_UP) + Math.sin(pitch) * 200, 0)
      camera.fov += (FOV_FIRST - camera.fov) * Math.min(1, dt * 8)
      camera.near = 0.6
    } else {
      // Placing, the camera stands back and nearly square to the land; and
      // square to it for two players, so neither is the one seen from behind.
      const wantBehind = placing ? 0.1 : shared ? 0 : BEHIND
      const wantRaise = placing ? 0.14 : shared ? 0.2 : RAISE
      let pickBehind = wantBehind
      let pickRaise = wantRaise
      if (!placing && !shared) {
        for (const [b, r] of TRIES) {
          if (clear(state, focusPoint.x, -focusPoint.y, wantBehind * b, wantRaise * r)) {
            pickBehind = wantBehind * b
            pickRaise = wantRaise * r
            break
          }
        }
      }
      behind += (pickBehind - behind) * Math.min(1, dt * 3)
      raise += (pickRaise - raise) * Math.min(1, dt * 3)
      const side = shared ? 1 : face3
      const a = behind + yawOff * (side >= 0 ? 1 : -1)
      const e = Math.max(0.03, Math.min(1.35, raise + raiseOff))
      let d = dist
      if (placing) {
        // The whole land at once, so any spot on it can be clicked.
        const tanHalf = Math.tan((FOV_THIRD * DEG) / 2)
        d = (Math.max(WORLD_W / camera.aspect, WORLD_H) / (2 * tanHalf)) * 1.04
        wantLook.set(WORLD_W / 2, -WORLD_H * 0.5, 0)
      } else if (shared) {
        d = Math.max(dist, room)
        wantLook.set(focusPoint.x, focusPoint.y + 8, 0)
      } else {
        wantLook.set(focusPoint.x + face3 * Math.min(46, d * 0.12), focusPoint.y + 8, 0)
      }
      wantPosition.set(
        wantLook.x - side * Math.sin(a) * Math.cos(e) * d,
        Math.max(-seaLevel + 14, wantLook.y + Math.sin(e) * d),
        Math.cos(a) * Math.cos(e) * d,
      )
      camera.fov += (FOV_THIRD - camera.fov) * Math.min(1, dt * 8)
      camera.near = 2
    }
    if (!placed) {
      // The first frame, and the first after a new match: be there at once.
      placed = true
      camera.position.copy(wantPosition)
      look.copy(wantLook)
    }
    const rate = eyes ? 16 : 5.5
    camera.position.lerp(wantPosition, Math.min(1, dt * rate))
    look.lerp(wantLook, Math.min(1, dt * rate * 1.2))
    lookMatrix.lookAt(camera.position, look, UP)
    wantQuaternion.setFromRotationMatrix(lookMatrix)
    camera.quaternion.slerp(wantQuaternion, Math.min(1, dt * (eyes ? 20 : 12)))
    if (frame.shake > 0) {
      const s = frame.shake * (eyes ? 0.12 : 0.35)
      camera.position.x += rand(s)
      camera.position.y += rand(s)
    }
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    dome.position.copy(camera.position)
    sunSprite.position.set(camera.position.x - 3200, camera.position.y + 2500, camera.position.z - 6200)

    const tan = Math.tan((camera.fov * DEG) / 2)
    particles.advance(dt, (gl.domElement.height || 1) / (2 * tan))
    gl.render(scene, camera)

    // -- what belongs to the screen
    const ctx = frame.overlay
    ctx.font = LABEL_FONT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3.5
    ctx.strokeStyle = TEXT_OUTLINE
    for (const critter of state.critters) {
      if (!critter.alive || critter === eyes) continue
      if (!project(critter.x, critter.y - CRITTER_R - 9)) continue
      if (screen.x < -60 || screen.x > width + 60 || screen.y < -30 || screen.y > height + 30) continue
      const theme = teamTheme(critter.team)
      const kin = isKin(critter)
      // Out of a mole's eyes, a mole behind a hill is still named, but faintly.
      ctx.globalAlpha = eyes && !sees(state, eyes, critter) ? 0.4 : 1
      const text = critter.zombie > 0 ? 'Zombie' : String(Math.max(0, Math.round(critter.hp)))
      outlinedText(ctx, text, screen.x, screen.y, critter.zombie > 0 ? '#c9ff8a' : '#ffffff')
      if (!kin) outlinedText(ctx, isQueen(state, critter) ? `Queen ${critterName(critter.team, critter.slot)}` : critterName(critter.team, critter.slot), screen.x, screen.y - 14, theme.color)
    }
    ctx.globalAlpha = 1
    if (placing && spot && project(spot.x, spot.y - CRITTER_R - 16)) {
      outlinedText(ctx, critterName(placing.team, placing.slot), screen.x, screen.y, teamTheme(placing.team).color)
    }
    ctx.font = FLOAT_FONT
    for (const floater of floaters) {
      if (!project(floater.x, floater.y)) continue
      ctx.globalAlpha = Math.min(1, (1.15 - floater.age) * 2.2)
      outlinedText(ctx, floater.text, screen.x, screen.y, floater.color)
    }
    ctx.globalAlpha = 1
    if (eyes && (free || state.phase === PHASE_TURN)) {
      // First person: the crosshair where the aim meets the screen, and the power under it.
      const aim = aimVector(eyes)
      if (project(eyes.x + aim.x * 400, eyes.y - EYE_UP + aim.y * 400)) {
        const cx = screen.x
        const cy = screen.y
        const color = teamTheme(eyes.team).color
        for (const [stroke, w] of [[TEXT_OUTLINE, 4.5], [color, 2]] as const) {
          ctx.strokeStyle = stroke
          ctx.lineWidth = w
          ctx.beginPath()
          ctx.arc(cx, cy, 11, 0, Math.PI * 2)
          ctx.moveTo(cx - 20, cy)
          ctx.lineTo(cx - 6, cy)
          ctx.moveTo(cx + 6, cy)
          ctx.lineTo(cx + 20, cy)
          ctx.moveTo(cx, cy - 20)
          ctx.lineTo(cx, cy - 6)
          ctx.moveTo(cx, cy + 6)
          ctx.lineTo(cx, cy + 20)
          ctx.stroke()
        }
        if (charge > 0) {
          const w = 150
          roundRectPath(ctx, cx - w / 2, cy + 34, w, 10, 5)
          ctx.fillStyle = 'rgba(14, 10, 8, 0.7)'
          ctx.fill()
          roundRectPath(ctx, cx - w / 2 + 2, cy + 36, Math.max(6, (w - 4) * charge), 6, 3)
          ctx.fillStyle = `rgb(255, ${Math.round(222 - 170 * charge)}, ${Math.round(80 - 50 * charge)})`
          ctx.fill()
        }
      }
    }
  }

  function handleEvents(events: readonly GameEvent[], state: State): void {
    for (const event of events) {
      switch (event.type) {
        case 'explosion':
          explosion(event.x, event.y, event.radius)
          break
        case 'ignite':
          explosion(event.x, event.y, 9)
          break
        case 'fire':
          puffAt(event.x, event.y, event.weapon === WEAPON_SHOTGUN ? 8 : 5, 1, 0.85, 0.5, 46, 4, 0, 0.22)
          break
        case 'shot': {
          const tracer = tracers[nextTracer]!
          nextTracer = (nextTracer + 1) % tracers.length
          const dx = event.x1 - event.x0
          const dy = event.y1 - event.y0
          tracer.age = 0
          tracer.mesh.visible = true
          tracer.mesh.position.set((event.x0 + event.x1) / 2, -(event.y0 + event.y1) / 2, 0)
          tracer.mesh.rotation.z = Math.atan2(-dy, dx)
          tracer.mesh.scale.set(Math.max(1, Math.hypot(dx, dy)), 0.9, 0.9)
          break
        }
        case 'dig':
        case 'drop':
        case 'dud':
          puffAt(event.x, event.y, 7, 0.45, 0.3, 0.18, 60, 3.4, 1, 0.8)
          break
        case 'fizzle':
          if (!event.cloud) puffAt(event.x, event.y, 4, 0.4, 0.4, 0.4, 20, 4, -0.03, 0.7)
          break
        case 'zombie':
          puffAt(event.x, event.y, 16, 0.5, 0.85, 0.3, 50, 6, -0.02, 0.9)
          hurtAt.set(event.critter, lastClock)
          break
        case 'bounce':
          puffAt(event.x, event.y, 3, 0.7, 0.62, 0.5, 26, 3, 0, 0.4)
          break
        case 'jump': {
          const critter = state.critters[event.critter]
          if (critter) puffAt(critter.x, critter.y + CRITTER_R, 4, 0.72, 0.64, 0.52, 30, 3.4, 0, 0.45)
          break
        }
        case 'land':
        case 'placed':
          puffAt(event.x, event.y + CRITTER_R, 6, 0.72, 0.64, 0.52, 36, 3.8, 0, 0.5)
          break
        case 'splash':
          for (let i = 0; i < 22; i += 1) {
            particles.emit({ x: event.x + rand(8), y: -event.y, z: rand(10), vx: rand(60), vy: 110 + Math.random() * 150, vz: rand(60), life: 0.9, size: 4.5, weight: 1, r: 0.85, g: 0.94, b: 1, alpha: 0.9 })
          }
          break
        case 'shield':
          if (!event.on) {
            const critter = state.critters[event.critter]
            if (critter) puffAt(critter.x, critter.y, 12, 0.8, 0.9, 1, 70, 3.2, 0, 0.5)
          }
          break
        case 'hill':
          floaters.push({ x: state.hillX, y: state.hillY - 70, text: `${event.score} / ${state.rules.hillPoints}`, color: teamTheme(event.team).color, age: 0 })
          if (floaters.length > 24) floaters.shift()
          break
        case 'truffle':
          floaters.push({ x: event.x, y: event.y - 30, text: `Truffle! ${event.score}`, color: teamTheme(event.team).color, age: 0 })
          if (floaters.length > 24) floaters.shift()
          break
        case 'collect': {
          const name = WEAPONS[event.weapon]?.name ?? ''
          const text = event.weapon < 0 ? `+${event.health}` : event.rounds > 0 ? `+${event.rounds} ${name}` : name
          floaters.push({ x: event.x, y: event.y - 28, text, color: event.weapon < 0 ? '#7ee081' : '#ffd166', age: 0 })
          if (floaters.length > 24) floaters.shift()
          break
        }
        case 'damage': {
          const critter = state.critters[event.critter]
          floaters.push({ x: event.x, y: event.y - 44, text: String(event.amount), color: teamTheme(critter ? critter.team : 0).color, age: 0 })
          if (floaters.length > 24) floaters.shift()
          hurtAt.set(event.critter, lastClock)
          break
        }
      }
    }
  }

  /** The clock of the last frame drawn, for events that arrive between frames. */
  let lastClock = 0
  const ray = new THREE.Vector3()

  return {
    draw(frame) {
      lastClock = frame.clock
      draw(frame)
    },
    handleEvents,
    worldAt(clientX, clientY) {
      const box = canvas.getBoundingClientRect()
      const nx = ((clientX - box.left) / Math.max(1, box.width)) * 2 - 1
      const ny = -(((clientY - box.top) / Math.max(1, box.height)) * 2 - 1)
      ray.set(nx, ny, 0.5).unproject(camera).sub(camera.position)
      // Where the ray crosses the plane the match is played on. A ray that
      // runs along the plane never does: then the point the camera looks at.
      if (Math.abs(ray.z) < 1e-4) return { x: look.x, y: -look.y }
      const t = -camera.position.z / ray.z
      if (t <= 0) return { x: look.x, y: -look.y }
      return { x: camera.position.x + ray.x * t, y: -(camera.position.y + ray.y * t) }
    },
    setActive(on) {
      active = on
      canvas.hidden = !on
      if (!on) dragging = false
    },
    zoomBy(factor) {
      dist = Math.max(DIST_MIN, Math.min(DIST_MAX, dist / factor))
    },
    resetView() {
      dist = DIST_DEFAULT
      yawOff = 0
      raiseOff = 0
    },
    reset() {
      particles.clear()
      floaters.length = 0
      for (const flash of flashes) flash.mesh.visible = false
      for (const tracer of tracers) tracer.mesh.visible = false
      hurtAt.clear()
      movedAt.clear()
      lastX.clear()
      rimBuilt = null
      placed = false
      yawOff = 0
      raiseOff = 0
    },
    dispose() {
      host.removeEventListener('wheel', onWheel)
      host.removeEventListener('pointerdown', onDown)
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerup', onUp)
      host.removeEventListener('pointercancel', onUp)
      for (const mole of moles.values()) mole.dispose()
      ghost.dispose()
      particles.dispose()
      groundTexture?.dispose()
      for (const material of shotMaterials.values()) material.dispose()
      rimGeometry.dispose()
      for (const mesh of faces) mesh.geometry.dispose()
      gl.dispose()
      canvas.remove()
    },
  }
}
