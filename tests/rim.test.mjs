// The 3D view's land: the rim that joins the slab's two painted faces
// (src/render/three/rim.ts). It is built from the simulation's own terrain
// mask, so these check it against one: turf on top, nothing where there is no
// land, a crater's walls after a blast, and a rebuild fast enough to run on
// every frame a digger digs.

import test from 'node:test'
import assert from 'node:assert/strict'
import { WORLD_H, WORLD_W, createSim } from '../dist/sim/index.js'
import { RIM_CELL, createRimBuilder } from '../dist/render/three/rim.js'

const HALF = 60
const FLOOR = 600

function flatLand() {
  const land = new Uint8Array(WORLD_W * WORLD_H)
  land.fill(1, FLOOR * WORLD_W)
  return land
}

/** The quads of a mesh: for each, its corner extents and its first vertex's normal and colour. */
function quads(mesh) {
  const out = []
  for (let v = 0; v < mesh.vertices; v += 6) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
    for (let k = v; k < v + 6; k += 1) {
      const x = mesh.positions[k * 3], y = mesh.positions[k * 3 + 1], z = mesh.positions[k * 3 + 2]
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
    }
    out.push({
      minX, maxX, minY, maxY, minZ, maxZ,
      ny: mesh.normals[v * 3 + 1],
      r: mesh.colors[v * 3], g: mesh.colors[v * 3 + 1], b: mesh.colors[v * 3 + 2],
    })
  }
  return out
}

test('no land, no rim', () => {
  const mesh = createRimBuilder(WORLD_W, WORLD_H, HALF).build(new Uint8Array(WORLD_W * WORLD_H))
  assert.equal(mesh.vertices, 0)
})

test('flat land has one strip of turf on top, right through the slab', () => {
  const mesh = createRimBuilder(WORLD_W, WORLD_H, HALF).build(flatLand())
  const all = quads(mesh)
  // The land runs off the bottom of the world, where nothing is drawn; at the
  // world's two sides it ends in a wall.
  const sides = all.filter((quad) => quad.minX === quad.maxX)
  const top = all.filter((quad) => quad.minX !== quad.maxX)
  assert.equal(sides.length, 2 * ((WORLD_H - FLOOR) / RIM_CELL))
  for (const quad of sides) assert.ok(quad.minX === 0 || quad.minX === WORLD_W)
  assert.equal(top.length, WORLD_W / RIM_CELL)
  for (const quad of top) {
    assert.equal(quad.minY, -FLOOR, 'at the surface, y up')
    assert.equal(quad.maxY, -FLOOR)
    assert.equal(quad.maxX - quad.minX, RIM_CELL)
    assert.equal(quad.minZ, -HALF)
    assert.equal(quad.maxZ, HALF)
    // (At the world's two ends the air is to the side as well, and the turf leans that way.)
    if (quad.minX >= 20 && quad.maxX <= WORLD_W - 20) assert.ok(quad.ny > 0.9, 'faces up')
    assert.ok(quad.g > quad.r && quad.g > quad.b, 'and is green')
  }
})

test('every normal is a unit vector, and the faces wind to match', () => {
  const state = createSim(11, {})
  const mesh = createRimBuilder(WORLD_W, WORLD_H, HALF).build(state.terrain)
  assert.ok(mesh.vertices > 0 && mesh.vertices % 6 === 0)
  let facing = 0
  for (let v = 0; v < mesh.vertices; v += 3) {
    const p = mesh.positions
    const ax = p[v * 3], ay = p[v * 3 + 1], az = p[v * 3 + 2]
    const ux = p[v * 3 + 3] - ax, uy = p[v * 3 + 4] - ay, uz = p[v * 3 + 5] - az
    const wx = p[v * 3 + 6] - ax, wy = p[v * 3 + 7] - ay, wz = p[v * 3 + 8] - az
    // The triangle's own normal, from its winding (counter-clockwise is the front).
    const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx
    const nx = mesh.normals[v * 3], ny = mesh.normals[v * 3 + 1], nz = mesh.normals[v * 3 + 2]
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-3)
    assert.equal(nz, 0, 'the rim never leans through the slab')
    if (cx * nx + cy * ny + cz * nz > 0) facing += 1
  }
  // A smoothed normal may lean a little the other way at a sharp corner, but not as a rule.
  assert.ok(facing / (mesh.vertices / 3) > 0.97, `${facing} of ${mesh.vertices / 3} triangles face their normal`)
})

test('a hole in the land gets walls all the way round', () => {
  const land = flatLand()
  const builder = createRimBuilder(WORLD_W, WORLD_H, HALF)
  const before = builder.build(land).vertices
  // A square hole well under the surface, on cell boundaries.
  for (let y = 700; y < 740; y += 1) land.fill(0, y * WORLD_W + 400, y * WORLD_W + 440)
  const mesh = builder.build(land)
  const walls = (40 / RIM_CELL) * 4
  assert.equal(mesh.vertices, before + walls * 6)
  const inside = quads(mesh).filter((quad) => quad.minX >= 400 && quad.maxX <= 440 && quad.maxY < -FLOOR)
  assert.equal(inside.length, walls)
  for (const quad of inside) assert.ok(quad.maxY <= -700 && quad.minY >= -740)
})

test('the rim stays inside the land the faces show', () => {
  // A cell that is only part earth has no rim: the painted face covers the
  // rim's edge, never the other way round (which would leave a slit).
  const land = flatLand()
  land.fill(1, (FLOOR - 1) * WORLD_W, FLOOR * WORLD_W) // one more pixel row of earth, half a cell
  const mesh = createRimBuilder(WORLD_W, WORLD_H, HALF).build(land)
  assert.equal(Math.max(...quads(mesh).map((quad) => quad.maxY)), -FLOOR)
})

test('a real hill rebuilds in a few milliseconds', () => {
  const state = createSim(5, {})
  const builder = createRimBuilder(WORLD_W, WORLD_H, HALF)
  builder.build(state.terrain)
  const from = performance.now()
  const rounds = 20
  for (let i = 0; i < rounds; i += 1) builder.build(state.terrain)
  const each = (performance.now() - from) / rounds
  // Generous: a frame at 60 a second is 16 ms, and this must leave most of it.
  assert.ok(each < 12, `${each.toFixed(2)} ms a build`)
  console.log(`rim: ${(builder.build(state.terrain).vertices / 6) | 0} quads, ${each.toFixed(2)} ms a build`)
})
