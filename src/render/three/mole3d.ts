// A MOLE, IN 3D: the same animal the 2D painter draws (src/render/critters.ts)
// built from a dozen spheres. Dark fur, a pale belly, a pink snout and paws,
// and on its head the team's hard hat with its lamp — or, for kin, a knitted
// cap with a bobble. A zombie goes green and holds its paws out.
//
// The model faces +x with its middle at the origin and is CRITTER_R tall
// either way, so it stands where the simulation says the mole is.

import * as THREE from 'three'
import { CRITTER_R, WEAPON_DIGGER, WEAPON_ROCKET, WEAPON_SHIELD, WEAPON_SHOTGUN } from '../../sim/index.js'

const FUR = 0x56473f
const BELLY = 0x7d695c
const PAW = 0xefb3a5
const SNOUT = 0xf29aa7
const NOSE = 0xcc5266
const EYE = 0x120c0a
const LAMP = 0xffe27a
const ZOMBIE_FUR = 0x61784a
const ZOMBIE_BELLY = 0x88a067
const ZOMBIE_EYE = 0xeaff8a
const ZOMBIE_SNOUT = 0xb9b0a2

/** What a thrown weapon looks like in the paws, by weapon id; the tubes are their own. */
const BALL: Record<number, number> = {
  1: 0x4a7a3a, // grenade, as in 2D
  2: 0xc2452f, // cluster, as in 2D
  6: 0x8a5ad0, // roller
  7: 0xc8a050, // molotov
  8: 0x6ac040, // poison
  9: 0x7fae4a, // zombie bomb
}

let shared: {
  sphere: THREE.SphereGeometry
  dome: THREE.SphereGeometry
  brim: THREE.CylinderGeometry
  tube: THREE.CylinderGeometry
  cone: THREE.ConeGeometry
  paw: THREE.MeshLambertMaterial
  snout: THREE.MeshLambertMaterial
  zombieSnout: THREE.MeshLambertMaterial
  nose: THREE.MeshLambertMaterial
  eye: THREE.MeshBasicMaterial
  zombieEye: THREE.MeshBasicMaterial
  lamp: THREE.MeshBasicMaterial
  steel: THREE.MeshLambertMaterial
  wood: THREE.MeshLambertMaterial
} | null = null

function parts(): NonNullable<typeof shared> {
  shared ??= {
    sphere: new THREE.SphereGeometry(1, 20, 14),
    dome: new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    brim: new THREE.CylinderGeometry(1, 1, 1, 22),
    tube: new THREE.CylinderGeometry(1, 1, 1, 12),
    cone: new THREE.ConeGeometry(1, 1, 12),
    paw: new THREE.MeshLambertMaterial({ color: PAW }),
    snout: new THREE.MeshLambertMaterial({ color: SNOUT }),
    zombieSnout: new THREE.MeshLambertMaterial({ color: ZOMBIE_SNOUT }),
    nose: new THREE.MeshLambertMaterial({ color: NOSE }),
    eye: new THREE.MeshBasicMaterial({ color: EYE }),
    zombieEye: new THREE.MeshBasicMaterial({ color: ZOMBIE_EYE }),
    lamp: new THREE.MeshBasicMaterial({ color: LAMP }),
    steel: new THREE.MeshLambertMaterial({ color: 0x4a5560 }),
    wood: new THREE.MeshLambertMaterial({ color: 0x7a5232 }),
  }
  return shared
}

export interface MolePose {
  x: number
  y: number
  facing: number
  grounded: boolean
  vx: number
  walking: boolean
  /** 0 to 1: how lately it was hurt. */
  flash: number
  kin: boolean
  zombie: boolean
  /** A Queen (Guard the Queen): a crown on her hard hat. */
  queen: boolean
  /** The team's colour, as 0xrrggbb. */
  color: number
  /** The weapon in its paws, or -1 for none. */
  held: number
  /** The aim, as the simulation has it: a unit vector, y down. */
  aimX: number
  aimY: number
  shield: boolean
  /** Its own body hidden: the first-person view looks out of this one. */
  eyes: boolean
}

export interface Mole3d {
  readonly group: THREE.Group
  update(pose: MolePose, clock: number, dt: number): void
  dispose(): void
}

export function createMole3d(seed: number): Mole3d {
  const p = parts()
  const group = new THREE.Group()
  /** Leans and breathes; the weapon and the bubble do not. */
  const body = new THREE.Group()
  group.add(body)

  const fur = new THREE.MeshLambertMaterial({ color: FUR })
  const belly = new THREE.MeshLambertMaterial({ color: BELLY })
  const hat = new THREE.MeshLambertMaterial({ color: 0xffffff })

  const ball = (material: THREE.Material, r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.Mesh => {
    const mesh = new THREE.Mesh(p.sphere, material)
    mesh.scale.set(r * sx, r * sy, r * sz)
    mesh.position.set(x, y, z)
    body.add(mesh)
    return mesh
  }

  const R = CRITTER_R
  ball(fur, R, 0, 0, 0, 1, 1, 0.92)
  ball(belly, R * 0.74, 2.3, -2.2, 0, 1, 1, 0.95)
  const snout = ball(p.snout, 3.3, 8.2, -0.6, 0, 1.3, 0.9, 0.95)
  ball(p.nose, 1.35, 12.2, -0.1, 0)
  const eyes = [ball(p.eye, 1.25, 6.4, 3.1, 3.3), ball(p.eye, 1.25, 6.4, 3.1, -3.3)]
  const frontPaws = [ball(p.paw, 2.3, 6.2, -6.2, 4.6), ball(p.paw, 2.3, 6.2, -6.2, -4.6)]
  const feet = [ball(p.paw, 2.4, -1, -8.1, 4.3, 1.5, 0.6, 1), ball(p.paw, 2.4, -1, -8.1, -4.3, 1.5, 0.6, 1)]

  // The hard hat: a dome, a brim and the lamp.
  const dome = new THREE.Mesh(p.dome, hat)
  dome.scale.set(7.7, 6.4, 7.4)
  dome.position.set(-0.4, 4.1, 0)
  body.add(dome)
  const brim = new THREE.Mesh(p.brim, hat)
  brim.scale.set(9.3, 0.9, 8.8)
  brim.position.set(0.8, 4.3, 0)
  body.add(brim)
  const lamp = ball(p.lamp, 1.5, 6.6, 6.6, 0)
  // Kin wear a knitted cap instead: no brim, no lamp, a bobble on top.
  const bobble = ball(p.paw, 2.3, -0.4, 11.4, 0)
  // A Queen's crown on top: a gold band and five points.
  const gold = new THREE.MeshLambertMaterial({ color: 0xffcf3f, emissive: 0x3a2a00 })
  const bandShape = new THREE.CylinderGeometry(4.4, 3.8, 2.6, 12, 1, true)
  const pointShape = new THREE.ConeGeometry(1.1, 3.4, 5)
  const crown = new THREE.Group()
  crown.add(new THREE.Mesh(bandShape, gold))
  for (let k = 0; k < 5; k += 1) {
    const a = (k / 5) * Math.PI * 2
    const point = new THREE.Mesh(pointShape, gold)
    point.position.set(Math.cos(a) * 4, 2.8, Math.sin(a) * 4)
    crown.add(point)
  }
  crown.position.set(-0.4, 10.6, 0)
  body.add(crown)

  // What it holds, turned to the aim.
  const arm = new THREE.Group()
  group.add(arm)
  const tube = new THREE.Mesh(p.tube, p.steel)
  tube.rotation.z = -Math.PI / 2
  arm.add(tube)
  const tip = new THREE.Mesh(p.cone, p.steel)
  tip.rotation.z = -Math.PI / 2
  arm.add(tip)
  const thrown = new THREE.Mesh(p.sphere, new THREE.MeshLambertMaterial({ color: 0xffffff }))
  thrown.scale.setScalar(3.4)
  thrown.position.set(12.5, 0, 0)
  arm.add(thrown)

  const bubble = new THREE.Mesh(
    p.sphere,
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24, depthWrite: false }),
  )
  bubble.scale.setScalar(17)
  bubble.position.set(0, 2, 0)
  bubble.renderOrder = 4
  group.add(bubble)

  let yaw = Number.NaN
  const flashColor = new THREE.Color()

  return {
    group,
    update(pose, clock, dt) {
      group.position.set(pose.x, -pose.y, 0)
      // Turning round is a quick swing, not a flip.
      const want = pose.facing >= 0 ? 0 : Math.PI
      if (!Number.isFinite(yaw)) yaw = want
      yaw += (want - yaw) * Math.min(1, dt * 14)
      body.rotation.y = yaw
      arm.rotation.y = yaw

      // Thrown through the air, it leans with its sideways speed; on the
      // ground it breathes, and bobs as it walks.
      const lean = pose.grounded ? 0 : Math.max(-0.6, Math.min(0.6, pose.vx * 0.09)) * (pose.facing >= 0 ? -1 : 1)
      const lurch = pose.zombie && pose.walking ? Math.sin(clock * 7 + seed) * 0.12 : 0
      body.rotation.z = lean + lurch
      const breathe = pose.grounded && !pose.walking ? 1 + Math.sin(clock * 3.1 + seed * 1.7) * 0.025 : 1
      body.scale.set(1, breathe, 1)
      body.position.y = pose.walking ? Math.abs(Math.sin(clock * 16 + seed)) * 1.1 : 0
      const stride = pose.walking ? Math.sin(clock * 16 + seed) * 2.2 : 0
      feet[0]!.position.x = -1 + stride
      feet[1]!.position.x = -1 - stride
      body.visible = !pose.eyes

      fur.color.setHex(pose.zombie ? ZOMBIE_FUR : FUR)
      belly.color.setHex(pose.zombie ? ZOMBIE_BELLY : BELLY)
      flashColor.setScalar(pose.flash * 0.7)
      fur.emissive.copy(flashColor)
      belly.emissive.copy(flashColor)
      hat.color.setHex(pose.color)
      hat.emissive.copy(flashColor)
      snout.material = pose.zombie ? p.zombieSnout : p.snout
      for (const eye of eyes) eye.material = pose.zombie ? p.zombieEye : p.eye
      // A zombie walks with its paws out in front of it.
      for (const paw of frontPaws) paw.position.set(pose.zombie ? 9.6 : 6.2, pose.zombie ? -0.8 : -6.2, paw.position.z)
      brim.visible = !pose.kin
      lamp.visible = !pose.kin
      bobble.visible = pose.kin
      crown.visible = pose.queen
      dome.scale.set(7.7, pose.kin ? 7.6 : 6.4, 7.4)

      const held = pose.held
      const holding = held >= 0 && held !== WEAPON_SHIELD
      arm.visible = holding
      // Out of its own eyes the weapon is a small thing low in the corner of the view.
      arm.scale.setScalar(pose.eyes ? 0.42 : 1)
      if (holding) {
        // The model faces +x and `yaw` turns it, so the aim is its rise alone.
        arm.rotation.z = Math.atan2(-pose.aimY, Math.abs(pose.aimX))
        const isTube = held === WEAPON_ROCKET || held === WEAPON_SHOTGUN || held === WEAPON_DIGGER
        tube.visible = isTube
        tip.visible = held === WEAPON_DIGGER
        thrown.visible = !isTube
        if (isTube) {
          const length = held === WEAPON_SHOTGUN ? 19 : 16
          const radius = held === WEAPON_SHOTGUN ? 1.2 : held === WEAPON_DIGGER ? 2.2 : 2.5
          tube.material = held === WEAPON_SHOTGUN ? p.wood : p.steel
          tube.scale.set(radius, length, radius)
          tube.position.set(4 + length / 2, pose.eyes ? -5 : 0, pose.eyes ? 7 : 0)
          tip.scale.set(2.6, 6, 2.6)
          tip.position.set(4 + length + 3, tube.position.y, tube.position.z)
        } else {
          ;(thrown.material as THREE.MeshLambertMaterial).color.setHex(BALL[held] ?? 0x888888)
          thrown.position.set(12.5, pose.eyes ? -6 : 0, pose.eyes ? 7.5 : 0)
        }
      }

      bubble.visible = pose.shield && !pose.eyes
      if (bubble.visible) {
        ;(bubble.material as THREE.MeshBasicMaterial).color.setHex(pose.color)
        bubble.scale.setScalar(17 + Math.sin(clock * 4 + seed) * 0.5)
      }
    },
    dispose() {
      fur.dispose()
      belly.dispose()
      hat.dispose()
      gold.dispose()
      bandShape.dispose()
      pointShape.dispose()
      ;(thrown.material as THREE.Material).dispose()
      ;(bubble.material as THREE.Material).dispose()
    },
  }
}
