import * as THREE from 'three'
import { applyAvatarSurfaceLook, setAvatarSurfaceRole } from './avatarStyle'
import type { HandPoseSpec } from './firstPersonHandMesh'

/**
 * The hero's own realistic hands and forearms, cut from their Rocketbox body:
 * the right arm's vertices (upper arm, forearm, hand, fingers) re-posed on the
 * CPU into the first-person hand frame (wrist at the origin, fingers along -Z,
 * thumb toward -X, back of the hand +Y, forearm straight back along +Z) for
 * each hand shape, stored as a base shape plus relative morph targets, exactly
 * like the procedural hand (firstPersonHandMesh.buildHandGeometry), so the pose
 * code, the mirrored left hand and the glass grip work unchanged. The material
 * is the person's own body material (skin and sleeve textures), in the avatars'
 * physical look.
 */

const ARM = 'Bip01_R_'
const FINGER_BONES = [1, 2, 3, 4].map(n => [`${ARM}Finger${n}`, `${ARM}Finger${n}1`, `${ARM}Finger${n}2`] as const)
const THUMB_BONES = [`${ARM}Finger0`, `${ARM}Finger01`, `${ARM}Finger02`] as const

export interface RealisticHandSource {
  /** Arm vertices in world (bind) space, normals, uvs, skin data, triangles (compacted). */
  position: Float32Array
  normal: Float32Array
  uv: Float32Array | null
  skinIndex: Uint16Array
  skinWeight: Float32Array
  index: Uint32Array
  /** Bind world matrices of the body's bones, by bone index. */
  bind: THREE.Matrix4[]
  boneIndex: Map<string, number>
  /** World -> hand frame (see the file comment). */
  toHand: THREE.Matrix4
  /** Hand-frame axes in world space. */
  axisX: THREE.Vector3
  axisY: THREE.Vector3
  axisZ: THREE.Vector3
  material: THREE.Material
}

const posOf = (m: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(m)

/** The right arm of a loaded Rocketbox scene, ready to pose (null when the rig is not a Biped body). */
export function createRealisticHandSource(scene: THREE.Object3D): RealisticHandSource | null {
  scene.updateMatrixWorld(true)
  let body: THREE.SkinnedMesh | null = null
  scene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!body && mesh.isSkinnedMesh && /^body$/i.test(mesh.name)) body = mesh
  })
  if (!body) return null
  const mesh = body as THREE.SkinnedMesh
  const bones = mesh.skeleton.bones
  const boneIndex = new Map(bones.map((bone, index) => [bone.name, index]))
  const required = [`${ARM}UpperArm`, `${ARM}Forearm`, `${ARM}Hand`, ...THUMB_BONES, ...FINGER_BONES.flat()]
  if (required.some(name => !boneIndex.has(name))) return null
  const meshWorld = mesh.matrixWorld.clone().multiply(mesh.bindMatrix)
  const bind = mesh.skeleton.boneInverses.map(inverse => mesh.matrixWorld.clone().multiply(inverse.clone().invert()))
  const armBones = new Set(required.map(name => boneIndex.get(name)!))

  const geometry = mesh.geometry
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  const skinIndex = geometry.getAttribute('skinIndex')
  const skinWeight = geometry.getAttribute('skinWeight')
  const keep = new Int32Array(position.count).fill(-1)
  const isArm = (vertex: number) => {
    let weight = 0
    for (let slot = 0; slot < 4; slot += 1) if (armBones.has(skinIndex.getComponent(vertex, slot))) weight += skinWeight.getComponent(vertex, slot)
    return weight >= 0.6
  }
  const source = geometry.getIndex()
  const triangles: number[] = []
  const triangleCount = source ? source.count / 3 : position.count / 3
  const at = (i: number) => (source ? source.getX(i) : i)
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const a = at(triangle * 3)
    const b = at(triangle * 3 + 1)
    const c = at(triangle * 3 + 2)
    if (isArm(a) && isArm(b) && isArm(c)) triangles.push(a, b, c)
  }
  if (triangles.length === 0) return null
  let count = 0
  for (const vertex of triangles) if (keep[vertex]! < 0) keep[vertex] = count++
  const out = {
    position: new Float32Array(count * 3),
    normal: new Float32Array(count * 3),
    uv: uv ? new Float32Array(count * 2) : null,
    skinIndex: new Uint16Array(count * 4),
    skinWeight: new Float32Array(count * 4),
  }
  const v = new THREE.Vector3()
  const normalMatrix = new THREE.Matrix3().setFromMatrix4(meshWorld)
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    const k = keep[vertex]!
    if (k < 0) continue
    v.fromBufferAttribute(position, vertex).applyMatrix4(meshWorld)
    out.position.set([v.x, v.y, v.z], k * 3)
    v.fromBufferAttribute(normal, vertex).applyMatrix3(normalMatrix).normalize()
    out.normal.set([v.x, v.y, v.z], k * 3)
    if (uv && out.uv) out.uv.set([uv.getX(vertex), uv.getY(vertex)], k * 2)
    for (let slot = 0; slot < 4; slot += 1) {
      out.skinIndex[k * 4 + slot] = skinIndex.getComponent(vertex, slot)
      out.skinWeight[k * 4 + slot] = skinWeight.getComponent(vertex, slot)
    }
  }

  // Hand frame: wrist origin, fingers (wrist -> middle knuckle) along -Z, index -> little finger along +X.
  const wrist = posOf(bind[boneIndex.get(`${ARM}Hand`)!]!)
  const middle = posOf(bind[boneIndex.get(`${ARM}Finger2`)!]!)
  const index = posOf(bind[boneIndex.get(`${ARM}Finger1`)!]!)
  const little = posOf(bind[boneIndex.get(`${ARM}Finger4`)!]!)
  const axisZ = wrist.clone().sub(middle).normalize()
  const axisX = little.clone().sub(index)
  axisX.addScaledVector(axisZ, -axisX.dot(axisZ)).normalize()
  const axisY = new THREE.Vector3().crossVectors(axisZ, axisX).normalize()
  const frame = new THREE.Matrix4().makeBasis(axisX, axisY, axisZ).setPosition(wrist)
  return {
    ...out,
    index: Uint32Array.from(triangles.map(vertex => keep[vertex]!)),
    bind,
    boneIndex,
    toHand: frame.clone().invert(),
    axisX,
    axisY,
    axisZ,
    material: Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material,
  }
}

/** Rotates `m` (a world transform) about a world pivot. */
function rotateAbout(m: THREE.Matrix4, pivot: THREE.Vector3, q: THREE.Quaternion) {
  const r = new THREE.Matrix4().makeRotationFromQuaternion(q)
  m.premultiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))
    .premultiply(r)
    .premultiply(new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z))
}

/** Signed angle (rad) from a to b about axis. */
function angleAbout(a: THREE.Vector3, b: THREE.Vector3, axis: THREE.Vector3) {
  return Math.atan2(axis.dot(new THREE.Vector3().crossVectors(a, b)), a.dot(b))
}

/**
 * Bone transforms (world, applied on top of the bind pose) that put the arm
 * into this hand shape: forearm and upper arm straight back from the wrist
 * (bent at the wrist by `wristBend`), each finger and the thumb posed by the
 * spec's joint angles relative to the `relaxed` spec (the body's own bind hand
 * is taken as the relaxed shape for the thumb; finger curls are absolute).
 */
function poseBones(source: RealisticHandSource, spec: HandPoseSpec, relaxed: HandPoseSpec): THREE.Matrix4[] {
  const pose = source.bind.map(() => new THREE.Matrix4())
  const id = (name: string) => source.boneIndex.get(name)!
  const p = (name: string) => posOf(source.bind[id(name)]!)
  const apply = (names: readonly string[], pivot: THREE.Vector3, q: THREE.Quaternion) => {
    for (const name of names) rotateAbout(pose[id(name)]!, pivot, q)
  }
  const posed = (name: string) => p(name).applyMatrix4(pose[id(name)]!)
  const wrist = p(`${ARM}Hand`)

  // Arm straight back from the wrist along +Z, then the wrist bend.
  const forearmGroup = [`${ARM}Forearm`, `${ARM}UpperArm`]
  const elbow = p(`${ARM}Forearm`)
  apply(forearmGroup, wrist, new THREE.Quaternion().setFromUnitVectors(elbow.clone().sub(wrist).normalize(), source.axisZ))
  const elbowPosed = posed(`${ARM}Forearm`)
  const shoulderPosed = posed(`${ARM}UpperArm`)
  apply([`${ARM}UpperArm`], elbowPosed, new THREE.Quaternion().setFromUnitVectors(shoulderPosed.sub(elbowPosed).normalize(), source.axisZ))
  if (spec.wristBend) apply(forearmGroup, wrist, new THREE.Quaternion().setFromAxisAngle(source.axisY, spec.wristBend))

  // Fingers: fan about the back-of-hand axis, then curl each joint toward the palm.
  FINGER_BONES.forEach((bones, finger) => {
    const knuckle = p(bones[0])
    const spread = (spec.spreads[finger] ?? 0) - (relaxed.spreads[finger] ?? 0)
    if (spread) apply(bones, knuckle, new THREE.Quaternion().setFromAxisAngle(source.axisY, spread))
    const joints = bones.map(name => p(name))
    const tip = joints[2]!.clone().add(joints[2]!.clone().sub(joints[1]!).multiplyScalar(0.9))
    const points = [wrist, ...joints, tip]
    // One bend axis per finger, across it on the back-of-hand side, fixed through the curl (a
    // curled segment points down, so a per-joint cross with the back axis would vanish).
    let axis: THREE.Vector3 | null = null
    for (let joint = 0; joint < 3; joint += 1) {
      // Current (posed) segment directions around this joint.
      const at = posed(bones[joint]!)
      const before = joint === 0 ? at.clone().sub(wrist) : at.clone().sub(posed(bones[joint - 1]!))
      const nextPoint = joint < 2 ? posed(bones[joint + 1]!) : points[4]!.clone().applyMatrix4(pose[id(bones[2])]!)
      const after = nextPoint.sub(at)
      before.normalize()
      after.normalize()
      // Flexing about this axis turns the tip toward -Y.
      if (!axis) axis = new THREE.Vector3().crossVectors(after, source.axisY).normalize()
      if (axis.lengthSq() < 0.5) break
      const current = -angleAbout(before, after, axis)
      const want = spec.curls[finger]?.[joint] ?? 0
      apply(bones.slice(joint), at, new THREE.Quaternion().setFromAxisAngle(axis, -(want - current)))
    }
  })

  // Thumb: changes from the relaxed shape (yaw about the back-of-hand axis, curl toward the palm).
  let thumbAxis: THREE.Vector3 | null = null
  THUMB_BONES.forEach((name, joint) => {
    const at = posed(name)
    const yaw = (spec.thumb.yaw[joint] ?? 0) - (relaxed.thumb.yaw[joint] ?? 0)
    if (yaw) apply(THUMB_BONES.slice(joint), at, new THREE.Quaternion().setFromAxisAngle(source.axisY, yaw))
    const next = joint < 2 ? posed(THUMB_BONES[joint + 1]!) : at.clone().add(at.clone().sub(posed(THUMB_BONES[joint - 1]!)).multiplyScalar(0.8))
    const dir = next.sub(at).normalize()
    const fresh = new THREE.Vector3().crossVectors(dir, source.axisY)
    const axis = fresh.lengthSq() > 0.04 || !thumbAxis ? fresh.normalize() : thumbAxis
    thumbAxis = axis
    const curl = (spec.thumb.curl[joint] ?? 0) - (relaxed.thumb.curl[joint] ?? 0)
    if (curl && axis.lengthSq() > 0.5) apply(THUMB_BONES.slice(joint), at, new THREE.Quaternion().setFromAxisAngle(axis, -curl))
  })
  return pose
}

/** Positions and normals (hand frame) of the arm in one shape. */
function shapeOf(source: RealisticHandSource, spec: HandPoseSpec, relaxed: HandPoseSpec) {
  const pose = poseBones(source, spec, relaxed).map(m => new THREE.Matrix4().multiplyMatrices(source.toHand, m))
  const count = source.position.length / 3
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const blended = new THREE.Matrix4()
  const normalMatrix = new THREE.Matrix3()
  const v = new THREE.Vector3()
  for (let vertex = 0; vertex < count; vertex += 1) {
    blended.elements.fill(0)
    for (let slot = 0; slot < 4; slot += 1) {
      const weight = source.skinWeight[vertex * 4 + slot]!
      if (weight <= 0) continue
      const m = pose[source.skinIndex[vertex * 4 + slot]!]!.elements
      for (let e = 0; e < 16; e += 1) blended.elements[e] += m[e]! * weight
    }
    v.fromArray(source.position, vertex * 3).applyMatrix4(blended)
    v.toArray(position, vertex * 3)
    normalMatrix.setFromMatrix4(blended)
    v.fromArray(source.normal, vertex * 3).applyMatrix3(normalMatrix).normalize()
    v.toArray(normal, vertex * 3)
  }
  return { position, normal }
}

/**
 * A hand geometry with `shapes[0]` as the base and the rest as relative morph
 * targets (same layout as the procedural hand and grip geometries).
 */
export function buildRealisticHandGeometry(source: RealisticHandSource, shapes: readonly HandPoseSpec[], relaxed: HandPoseSpec) {
  const built = shapes.map(spec => shapeOf(source, spec, relaxed))
  const base = built[0]!
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(base.position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(base.normal, 3))
  if (source.uv) geometry.setAttribute('uv', new THREE.BufferAttribute(source.uv.slice(), 2))
  geometry.setIndex(new THREE.BufferAttribute(source.index.slice(), 1))
  const deltas = (a: Float32Array, b: Float32Array) => {
    const out = new Float32Array(a.length)
    for (let i = 0; i < a.length; i += 1) out[i] = a[i]! - b[i]!
    return new THREE.BufferAttribute(out, 3)
  }
  geometry.morphAttributes.position = built.slice(1).map(shape => deltas(shape.position, base.position))
  geometry.morphAttributes.normal = built.slice(1).map(shape => deltas(shape.normal, base.normal))
  geometry.morphTargetsRelative = true
  geometry.computeBoundingSphere()
  return geometry
}

/** The person's body material (skin and sleeve textures) in the avatars' physical look, for a camera-attached hand. */
export function createRealisticHandMaterial(source: RealisticHandSource): THREE.MeshStandardMaterial {
  const base = source.material as THREE.MeshStandardMaterial
  const material = new THREE.MeshStandardMaterial({
    name: 'first-person-hand-realistic',
    color: '#ffffff',
    map: base.map ?? null,
    normalMap: base.normalMap ?? null,
    roughnessMap: base.roughnessMap ?? null,
    metalnessMap: base.metalnessMap ?? null,
    roughness: base.roughnessMap ? base.roughness : 0.7,
    metalness: 0,
    fog: false,
  })
  if (base.normalScale) material.normalScale.copy(base.normalScale)
  // Skin picked per pixel from the body texture: the hands shade like the face, the sleeves like cloth.
  setAvatarSurfaceRole(material, 'body')
  applyAvatarSurfaceLook(material)
  return material
}

/**
 * The hero's realistic hand, once loaded (firstPersonHands sets it): the glass
 * grip (firstPersonGripHand) builds its geometry from the same arm.
 */
let activeHand: { person: string; source: RealisticHandSource; relaxed: HandPoseSpec } | null = null

export function setActiveRealisticHand(hand: { person: string; source: RealisticHandSource; relaxed: HandPoseSpec } | null) {
  activeHand = hand
}

export function getActiveRealisticHand() {
  return activeHand
}

/** Finger joint centres in the hand's (y, z) plane for these curls, from the knuckle (headings from -Z toward -Y). */
function chainPoints(start: readonly [number, number], heading0: number, lengths: readonly number[], curl: readonly number[]) {
  const points: Array<[number, number]> = [[start[0], start[1]]]
  let heading = heading0
  for (let joint = 0; joint < 3; joint += 1) {
    heading += curl[joint]!
    const last = points[joint]!
    points.push([last[0] - Math.sin(heading) * lengths[joint]!, last[1] - Math.cos(heading) * lengths[joint]!])
  }
  return points
}

/** Same search as the drawn hand's grip (firstPersonHandMesh wrapFinger), on this arm's own finger bones. */
function wrapRealFinger(start: readonly [number, number], heading0: number, lengths: readonly number[], center: readonly [number, number], distance: number) {
  const loss = (curl: readonly number[]) => {
    const points = chainPoints(start, heading0, lengths, curl)
    let total = 0
    for (let joint = 1; joint <= 3; joint += 1) {
      const error = Math.hypot(points[joint]![0] - center[0], points[joint]![1] - center[1]) - distance
      total += (error < 0 ? 4 : 1) * error * error
    }
    return total + 1e-6 * (curl[0]! * curl[0]! + curl[1]! * curl[1]! + curl[2]! * curl[2]!)
  }
  let best: [number, number, number] = [0.9, 0.9, 0.6]
  let bestLoss = Number.POSITIVE_INFINITY
  for (let c0 = 0; c0 <= 1.9; c0 += 0.1) {
    for (let c1 = 0; c1 <= 1.9; c1 += 0.1) {
      for (let c2 = 0; c2 <= 1.5; c2 += 0.1) {
        const value = loss([c0, c1, c2])
        if (value < bestLoss) { bestLoss = value; best = [c0, c1, c2] }
      }
    }
  }
  for (let step = 0.05; step > 0.0004; step *= 0.6) {
    for (let pass = 0; pass < 6; pass += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        for (const sign of [-1, 1]) {
          const next: [number, number, number] = [best[0], best[1], best[2]]
          next[axis] = Math.max(0, next[axis] + sign * step)
          const value = loss(next)
          if (value < bestLoss) { bestLoss = value; best = next }
        }
      }
    }
  }
  return best
}

/** Finger thickness of the realistic hands (radius, metres). */
const REAL_FINGER_RADIUS = 0.0085

/**
 * The glass grip shapes re-solved for this arm: the drawn hand's grip poses
 * (`procedural`: grip first, then the GRIP_MORPH variants) carry the thumb,
 * fan and wrist; the finger curls are solved again against the cylinder with
 * this hand's own knuckles and bone lengths (the drawn hand's lengths made the
 * real fingers cut into the glass), and each variant keeps the drawn hand's
 * looser / tighter / lifted ratio per joint.
 */
export function realisticGripPoses(
  source: RealisticHandSource,
  grip: { radius: number; axis: readonly [number, number] },
  procedural: readonly HandPoseSpec[]
): HandPoseSpec[] {
  const base = procedural[0]!
  const toHand = (name: string) => posOf(source.bind[source.boneIndex.get(name)!]!).applyMatrix4(source.toHand)
  const wraps = FINGER_BONES.map(bones => {
    const [j0, j1, j2] = bones.map(toHand) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]
    const lengths = [j0.distanceTo(j1), j1.distanceTo(j2), j1.distanceTo(j2) * 0.9]
    // The knuckle's own heading off the wrist (the pose measures joint 0 from that line).
    const heading0 = Math.atan2(-j0.y, -j0.z)
    return wrapRealFinger([j0.y, j0.z], heading0, lengths, grip.axis, grip.radius + REAL_FINGER_RADIUS * 0.9 + 0.0008)
  })
  return procedural.map(spec => ({
    ...spec,
    curls: wraps.map((wrap, finger) => {
      const ratio = (joint: number) => {
        const from = base.curls[finger]?.[joint] ?? 0
        const to = spec.curls[finger]?.[joint] ?? 0
        return Math.abs(from) > 1e-4 ? to / from : 1
      }
      return [wrap[0] * ratio(0), wrap[1] * ratio(1), wrap[2] * ratio(2)] as const
    }),
  }))
}

/**
 * The glass axis for this arm: the drawn hand's axis, moved off the palm (toward
 * -Y) as far as this hand's thicker palm and knuckles need, so the glass sits in
 * the hand instead of through it. Use it both to build and to place the grip.
 */
export function fitRealisticGripAxis(source: RealisticHandSource, grip: { radius: number; axis: readonly [number, number] }): [number, number] {
  const hand = source.boneIndex.get(`${ARM}Hand`)!
  const knuckles = new Set(FINGER_BONES.map(bones => source.boneIndex.get(bones[0])!))
  const v = new THREE.Vector3()
  const points: Array<[number, number]> = []
  const count = source.position.length / 3
  for (let vertex = 0; vertex < count; vertex += 1) {
    let weight = 0
    for (let slot = 0; slot < 4; slot += 1) {
      const bone = source.skinIndex[vertex * 4 + slot]!
      if (bone === hand || knuckles.has(bone)) weight += source.skinWeight[vertex * 4 + slot]!
    }
    if (weight < 0.5) continue
    v.fromArray(source.position, vertex * 3).applyMatrix4(source.toHand)
    // The palm and the base of the fingers (not the wrist or the backs of the knuckles).
    if (v.z < -0.11 || v.z > -0.02 || v.y > 0) continue
    points.push([v.y, v.z])
  }
  const clearance = grip.radius + 0.003
  for (let shift = 0; shift <= 0.05; shift += 0.001) {
    const y = grip.axis[0] - shift
    if (points.every(([py, pz]) => Math.hypot(py - y, pz - grip.axis[1]) >= clearance)) return [y, grip.axis[1]]
  }
  return [grip.axis[0] - 0.05, grip.axis[1]]
}
