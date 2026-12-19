// PARTICLES FOR THE 3D VIEW: fire, smoke, dirt and spray, all one draw call.
//
// A fixed pool drawn as points, each a soft disc whose size is in world
// pixels (so it shrinks with distance) and which fades as it ages. The newest
// particle takes the oldest one's place. Presentation only: Math.random and
// the wall clock are fine here.

import * as THREE from 'three'

const MAX = 1400
/** World pixels a second, squared: what "gravity" pulls a heavy particle down by. */
const GRAVITY = 520

const VERTEX = `
attribute float aSize;
attribute vec4 aColor;
varying vec4 vColor;
uniform float uScale;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(1.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`

const FRAGMENT = `
varying vec4 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.22, d);
  if (a * vColor.a < 0.01) discard;
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`

export interface Spark {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  /** Seconds it lasts. */
  life: number
  /** Width in world pixels when it starts. */
  size: number
  /** How much wider it gets, per second, as a share of `size`. */
  grow?: number
  /** 0 to 1: how much gravity pulls it. Negative rises. */
  weight?: number
  /** Colour, 0 to 1 each. */
  r: number
  g: number
  b: number
  alpha?: number
}

export interface Particles {
  readonly object: THREE.Points
  emit(spark: Spark): void
  /** `scale`: the drawing buffer's height over twice the tangent of half the camera's field of view. */
  advance(dt: number, scale: number): void
  clear(): void
  dispose(): void
}

export function createParticles(): Particles {
  const position = new Float32Array(MAX * 3)
  const color = new Float32Array(MAX * 4)
  const size = new Float32Array(MAX)
  const velocity = new Float32Array(MAX * 3)
  const life = new Float32Array(MAX)
  const span = new Float32Array(MAX)
  const size0 = new Float32Array(MAX)
  const grow = new Float32Array(MAX)
  const weight = new Float32Array(MAX)
  const alpha0 = new Float32Array(MAX)
  let next = 0

  const geometry = new THREE.BufferGeometry()
  const positionAttr = new THREE.BufferAttribute(position, 3)
  const colorAttr = new THREE.BufferAttribute(color, 4)
  const sizeAttr = new THREE.BufferAttribute(size, 1)
  positionAttr.setUsage(THREE.DynamicDrawUsage)
  colorAttr.setUsage(THREE.DynamicDrawUsage)
  sizeAttr.setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('position', positionAttr)
  geometry.setAttribute('aColor', colorAttr)
  geometry.setAttribute('aSize', sizeAttr)
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { uScale: { value: 600 } },
    transparent: true,
    depthWrite: false,
  })
  const object = new THREE.Points(geometry, material)
  object.frustumCulled = false
  object.renderOrder = 5

  return {
    object,
    emit(s) {
      const i = next
      next = (next + 1) % MAX
      position[i * 3] = s.x
      position[i * 3 + 1] = s.y
      position[i * 3 + 2] = s.z
      velocity[i * 3] = s.vx
      velocity[i * 3 + 1] = s.vy
      velocity[i * 3 + 2] = s.vz
      life[i] = s.life
      span[i] = s.life
      size0[i] = s.size
      grow[i] = s.grow ?? 0
      weight[i] = s.weight ?? 0
      alpha0[i] = s.alpha ?? 1
      color[i * 4] = s.r
      color[i * 4 + 1] = s.g
      color[i * 4 + 2] = s.b
      color[i * 4 + 3] = alpha0[i]!
      size[i] = s.size
    },
    advance(dt, scale) {
      material.uniforms.uScale!.value = scale
      for (let i = 0; i < MAX; i += 1) {
        if (life[i]! <= 0) continue
        const left = life[i]! - dt
        life[i] = left
        if (left <= 0) {
          size[i] = 0
          color[i * 4 + 3] = 0
          continue
        }
        velocity[i * 3 + 1] = velocity[i * 3 + 1]! - GRAVITY * weight[i]! * dt
        // A little drag, so a burst spreads and hangs rather than flying apart.
        const keep = Math.max(0, 1 - 1.6 * dt)
        velocity[i * 3] = velocity[i * 3]! * keep
        velocity[i * 3 + 2] = velocity[i * 3 + 2]! * keep
        if (weight[i]! <= 0) velocity[i * 3 + 1] = velocity[i * 3 + 1]! * keep
        position[i * 3] = position[i * 3]! + velocity[i * 3]! * dt
        position[i * 3 + 1] = position[i * 3 + 1]! + velocity[i * 3 + 1]! * dt
        position[i * 3 + 2] = position[i * 3 + 2]! + velocity[i * 3 + 2]! * dt
        const age = span[i]! - left
        size[i] = size0[i]! * (1 + grow[i]! * age)
        color[i * 4 + 3] = alpha0[i]! * Math.min(1, (left / span[i]!) * 1.6)
      }
      positionAttr.needsUpdate = true
      colorAttr.needsUpdate = true
      sizeAttr.needsUpdate = true
    },
    clear() {
      life.fill(0)
      size.fill(0)
      sizeAttr.needsUpdate = true
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    },
  }
}
