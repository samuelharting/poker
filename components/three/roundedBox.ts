import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/**
 * three's RoundedBoxGeometry, number for number, without its cost. three cuts a unit box into
 * separate triangles and works out every corner's angles again for every box (the basement is made
 * of forty of them: 0.15 s of its load). Only the size differs between boxes, so the part that does
 * not depend on it is worked out once per `segments`.
 */
interface BoxTemplate {
  count: number
  /** Which side of the middle each corner is on, per axis. */
  sign: Float32Array
  /** Rounded normals, in full precision (the positions are built from them). */
  normal: Float64Array
  normal32: Float32Array
  /** Per corner, for u and v: position along the corner arc, whether it is on the far side, and whether the result is flipped. */
  arc: Float64Array
  far: Uint8Array
  flip: Uint8Array
  /** Per corner, the axis u and v run along (0 x, 1 y, 2 z). */
  axis: Uint8Array
}

/** RoundedBoxGeometry's six sides: the face's direction, then for u and v [axis, projection axis, flipped]. */
const SIDES: ReadonlyArray<{ face: [number, number, number]; u: [number, number, number]; v: [number, number, number] }> = [
  { face: [1, 0, 0], u: [2, 1, 0], v: [1, 2, 1] },
  { face: [-1, 0, 0], u: [2, 1, 1], v: [1, 2, 1] },
  { face: [0, 1, 0], u: [0, 2, 1], v: [2, 0, 0] },
  { face: [0, -1, 0], u: [0, 2, 1], v: [2, 0, 1] },
  { face: [0, 0, 1], u: [0, 1, 1], v: [1, 0, 1] },
  { face: [0, 0, -1], u: [0, 1, 0], v: [1, 0, 1] },
]

const templates = new Map<number, BoxTemplate>()

function getTemplate(segments: number): BoxTemplate {
  const cached = templates.get(segments)
  if (cached) return cached
  const cells = segments * 2 + 1
  const box = new THREE.BoxGeometry(1, 1, 1, cells, cells, cells)
  const flat = box.toNonIndexed()
  const positions = flat.getAttribute('position').array
  const count = positions.length / 3
  const template: BoxTemplate = {
    count,
    sign: new Float32Array(count * 3),
    normal: new Float64Array(count * 3),
    normal32: new Float32Array(count * 3),
    arc: new Float64Array(count * 2),
    far: new Uint8Array(count * 2),
    flip: new Uint8Array(count * 2),
    axis: new Uint8Array(count * 2),
  }
  const half = 0.5 / cells
  const normal = new THREE.Vector3()
  const projected = new THREE.Vector3()
  const face = new THREE.Vector3()
  const perSide = positions.length / 6
  for (let corner = 0; corner < count; corner += 1) {
    const at = corner * 3
    normal.fromArray(positions, at)
    for (let axis = 0; axis < 3; axis += 1) template.sign[at + axis] = Math.sign(normal.getComponent(axis))
    normal.x -= Math.sign(normal.x) * half
    normal.y -= Math.sign(normal.y) * half
    normal.z -= Math.sign(normal.z) * half
    normal.normalize()
    normal.toArray(template.normal, at)
    normal.toArray(template.normal32, at)
    const side = SIDES[Math.floor(at / perSide)]!
    face.set(...side.face)
    for (const [slot, [axis, projection, flip]] of [side.u, side.v].entries()) {
      projected.copy(normal).setComponent(projection, 0).normalize()
      const index = corner * 2 + slot
      template.arc[index] = 1 - projected.angleTo(face) / (Math.PI / 4)
      template.far[index] = Math.sign(projected.getComponent(axis)) === 1 ? 0 : 1
      template.axis[index] = axis
      template.flip[index] = flip
    }
  }
  box.dispose()
  flat.dispose()
  templates.set(segments, template)
  return template
}

export function roundedBox(width = 1, height = 1, depth = 1, segments = 2, radius = 0.1): THREE.BufferGeometry {
  if (segments < 1) return new RoundedBoxGeometry(width, height, depth, segments, radius)
  const { count, sign, normal, normal32, arc, far, flip, axis } = getTemplate(segments)
  radius = Math.min(width / 2, height / 2, depth / 2, radius)
  const size = [width, height, depth]
  const inner = size.map(side => side / 2 - radius)
  const quarter = 2 * Math.PI * radius / 4
  // Per axis: the share of the texture one corner takes, and the flat part between the corners.
  const arcShare = size.map(side => 0.5 * quarter / (quarter + Math.max(side - 2 * radius, 0)))
  const flatShare = size.map(side => { const flat = Math.max(side - 2 * radius, 0); return flat / (quarter + flat) })
  const position = new Float32Array(count * 3)
  for (let index = 0; index < position.length; index += 1) position[index] = inner[index % 3]! * sign[index]! + normal[index]! * radius
  const uv = new Float32Array(count * 2)
  for (let index = 0; index < uv.length; index += 1) {
    const along = axis[index]!
    const share = arcShare[along]!
    const value = far[index] ? flatShare[along]! + share + share * (1 - arc[index]!) : arc[index]! * share
    uv[index] = flip[index] ? 1 - value : value
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal32.slice(), 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geometry
}
