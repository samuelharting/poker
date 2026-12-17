/**
 * Leather seating: a high-back club sofa on the riser, tall club chairs for
 * the table seats (one geometry, instanced) and two bar stools.
 */
import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Kit } from './kit'
import { BAR, COUCH, RISER_TOP, ROOM } from './roomLayout'
import { WOOD_TILE } from './textures'
import { cylinder, merge, projectUv, tint, type Part } from './util'

const LEATHER_UV = 1 / 1.6
const TRIM_UV = 1 / (WOOD_TILE * 1.7)

function pillow(w: number, h: number, d: number, radius: number, segments = 3) {
  return new RoundedBoxGeometry(w, h, d, segments, Math.min(radius, w / 2, h / 2, d / 2) * 0.999)
}

/** Puffs a rounded box: pushes vertices outward a little toward the middle of each face. */
function puff(geometry: THREE.BufferGeometry, amount: number) {
  geometry.computeBoundingBox()
  const size = geometry.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(0.5)
  const position = geometry.getAttribute('position')
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index) / size.x
    const y = position.getY(index) / size.y
    const z = position.getZ(index) / size.z
    const k = amount * (1 - x * x) * (1 - y * y) * (1 - z * z)
    position.setXYZ(index, position.getX(index) * (1 + k), position.getY(index) * (1 + k * 0.6), position.getZ(index) * (1 + k))
  }
  geometry.computeVertexNormals()
  return geometry
}

function leather(kit: Kit, geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  kit.leather.push(tint(projectUv(geometry, LEATHER_UV), color))
}

// ---------------------------------------------------------------------------
// Sofa

export function buildCouch(kit: Kit) {
  const { x: cx, z: cz, length } = COUCH
  const base = RISER_TOP
  const hide = new THREE.Color('#6a3a20')
  const dark = hide.clone().multiplyScalar(0.8)
  const depth = 2.3
  const backZ = cz - depth / 2 + 0.3

  // Plinth and seat deck.
  leather(kit, pillow(length, 0.7, depth, 0.12).translate(cx, base + 0.55, cz), dark)
  // Three seat cushions, slightly uneven.
  const seatW = (length - 1.0) / 3
  for (let seat = 0; seat < 3; seat += 1) {
    const sx = cx - seatW + seat * seatW
    const sag = seat === 1 ? 0.92 : 1
    const cushion = puff(pillow(seatW - 0.04, 0.36 * sag, depth - 0.6, 0.15, 4), 0.12)
    cushion.rotateZ((seat - 1) * 0.012).translate(sx, base + 1.08 - (1 - sag) * 0.12, cz + 0.2)
    leather(kit, cushion, hide.clone().multiplyScalar(0.95 + seat * 0.04))
    // Back pillows, leaning back, with a rolled top.
    const back = puff(pillow(seatW - 0.06, 1.35, 0.5, 0.2, 4), 0.18)
    back.rotateX(-0.14).translate(sx, base + 1.85, backZ + 0.42)
    leather(kit, back, hide.clone().multiplyScalar(1.02 + ((seat * 7) % 3) * 0.03))
  }
  // Tall frame back with a rolled crest.
  leather(kit, pillow(length, 2.1, 0.42, 0.16).translate(cx, base + 1.55, backZ), dark)
  leather(kit, new THREE.CylinderGeometry(0.24, 0.24, length - 0.1, 20).rotateZ(Math.PI / 2).translate(cx, base + 2.58, backZ + 0.04), hide)
  // Rolled arms.
  for (const side of [-1, 1]) {
    const ax = cx + side * (length / 2 - 0.3)
    leather(kit, pillow(0.55, 1.15, depth, 0.16).translate(ax, base + 0.95, cz), dark)
    leather(kit, new THREE.CylinderGeometry(0.33, 0.33, depth - 0.05, 20).rotateX(Math.PI / 2).translate(ax + side * 0.04, base + 1.6, cz), hide)
  }
  // Turned bun feet.
  for (const fx of [-1, 1]) {
    for (const fz of [-1, 1]) {
      const foot = new THREE.SphereGeometry(0.13, 12, 8).scale(1, 0.9, 1).translate(cx + fx * (length / 2 - 0.3), base + 0.12, cz + fz * (depth / 2 - 0.25))
      kit.wood.push(tint(projectUv(foot, TRIM_UV), '#2a1a10'))
    }
  }
  // A folded wool throw over the left arm.
  const throwColor = '#3d4a3a'
  kit.leather.push(tint(projectUv(pillow(0.7, 0.08, 1.3, 0.04).rotateZ(-0.12).translate(cx - length / 2 + 0.35, base + 1.95, cz + 0.1), 1.2), throwColor))
  kit.leather.push(tint(projectUv(pillow(0.08, 0.8, 1.3, 0.04).rotateZ(0.06).translate(cx - length / 2 - 0.02, base + 1.55, cz + 0.1), 1.2), throwColor))
}

// ---------------------------------------------------------------------------
// Table chairs (instanced)

/**
 * A tall leather club chair, origin on the floor under the seat centre, back
 * toward +z (the instance turns it so +z points away from the table). Seat
 * top is at floor + 1.82 (world y about -0.18), back crest at floor + 4.0.
 */
export function buildChairGeometry(): { leather: THREE.BufferGeometry; wood: THREE.BufferGeometry } {
  const hide: Part[] = []
  const frame: Part[] = []
  const add = (list: Part[], geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, uv = LEATHER_UV) => {
    list.push(tint(projectUv(geometry, uv), color))
  }
  const seatY = 1.62
  add(hide, puff(pillow(1.5, 0.4, 1.4, 0.16, 4), 0.14).translate(0, seatY, -0.05), '#ffffff')
  // Back: tall, slightly reclined, with a rolled crest.
  const back = puff(pillow(1.56, 2.15, 0.42, 0.18, 4), 0.12)
  back.translate(0, 1.07, 0).rotateX(-0.12).translate(0, seatY + 0.15, 0.62)
  add(hide, back, '#e8e8e8')
  add(hide, new THREE.CylinderGeometry(0.22, 0.22, 1.6, 18).rotateZ(Math.PI / 2).translate(0, seatY + 2.32, 0.92), '#f2f2f2')
  // Padded arms.
  for (const side of [-1, 1]) {
    add(hide, pillow(0.28, 0.62, 1.42, 0.12).translate(side * 0.82, seatY + 0.28, 0), '#e0e0e0')
    add(hide, new THREE.CylinderGeometry(0.17, 0.17, 1.42, 14).rotateX(Math.PI / 2).translate(side * 0.84, seatY + 0.62, 0), '#f0f0f0')
  }
  // Walnut frame, tapered legs, stretchers and a brass-shod footrest bar.
  add(frame, pillow(1.7, 0.26, 1.55, 0.05).translate(0, seatY - 0.32, 0), '#5a3a24', TRIM_UV)
  for (const lx of [-0.72, 0.72]) {
    for (const lz of [-0.62, 0.62]) {
      add(frame, cylinder(0.075, 0.05, seatY - 0.4, lx, (seatY - 0.4) / 2, lz, 10), '#4a2e1c', TRIM_UV)
    }
  }
  for (const lz of [-0.62, 0.62]) {
    add(frame, new THREE.CylinderGeometry(0.035, 0.035, 1.44, 8).rotateZ(Math.PI / 2).translate(0, 0.55, lz), lz < 0 ? '#c9a24a' : '#4a2e1c', TRIM_UV)
  }
  for (const lx of [-0.72, 0.72]) add(frame, new THREE.CylinderGeometry(0.035, 0.035, 1.24, 8).rotateX(Math.PI / 2).translate(lx, 0.55, 0), '#4a2e1c', TRIM_UV)
  return { leather: merge(hide)!, wood: merge(frame)! }
}

// ---------------------------------------------------------------------------
// Bar stools

export function buildStools(kit: Kit) {
  const z = ROOM.backZ + BAR.depth + 1.05
  for (const x of [BAR.x0 + 1.1, BAR.x1 - 1.1]) {
    const seatY = BAR.counterY - 0.55
    leather(kit, puff(new THREE.CylinderGeometry(0.5, 0.46, 0.26, 24), 0.05).translate(x, seatY, z), '#5a2a18')
    kit.metal.push(tint(new THREE.TorusGeometry(0.47, 0.03, 6, 24).rotateX(Math.PI / 2).translate(x, seatY - 0.15, z), '#b08a48'))
    for (let leg = 0; leg < 4; leg += 1) {
      const a = (leg / 4) * Math.PI * 2 + Math.PI / 4
      const top = new THREE.Vector3(x + Math.cos(a) * 0.34, seatY - 0.15, z + Math.sin(a) * 0.34)
      const foot = new THREE.Vector3(x + Math.cos(a) * 0.5, ROOM.floorY, z + Math.sin(a) * 0.5)
      const length = top.distanceTo(foot)
      const geometry = new THREE.CylinderGeometry(0.032, 0.032, length, 8)
      geometry.applyMatrix4(new THREE.Matrix4().lookAt(foot, top, new THREE.Vector3(0, 1, 0)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)))
      geometry.translate((top.x + foot.x) / 2, (top.y + foot.y) / 2, (top.z + foot.z) / 2)
      kit.metal.push(tint(geometry, '#2a2622'))
    }
    kit.metal.push(tint(new THREE.TorusGeometry(0.44, 0.025, 6, 24).rotateX(Math.PI / 2).translate(x, ROOM.floorY + 0.75, z), '#b08a48'))
  }
}
