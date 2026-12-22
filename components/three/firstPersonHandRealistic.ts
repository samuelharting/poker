import * as THREE from 'three'
import { applyAvatarSurfaceLook, setAvatarSurfaceRole } from './avatarStyle'
import type { HandRigShape } from './firstPersonHandRig'
import type { HandPoseSpec } from './firstPersonHandMesh'
import { bakeHandOcclusion, weldByPosition } from './handOcclusion'
import { bakeHandOcclusionInWorker } from './themeTextureWorkerClient'

export { bakeHandOcclusion }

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
  /** The vertices up to here are the hand and arm themselves; the ones after only round off the sleeve's end. */
  plainCount?: number
  /** Per vertex: fingernail weight and knuckle / finger-joint weight (0..1), from the bones (pose independent). */
  detail: Float32Array
  /** Per vertex: how far along its digit (0 knuckle, 1 and 2 the finger joints, 3 the tip; -0.5 off the digits) and whether it is on one (0..1). */
  crease: Float32Array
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
  // The body is a game-resolution mesh (about a thousand triangles for the whole arm): one level of
  // curved subdivision rounds the fingers, the wrist and the sleeve's opening, which are seen from a
  // forearm's length away.
  const describe = (arm: ArmArrays): RealisticHandSource => {
    const crease = new Float32Array((arm.position.length / 3) * 2)
    return {
      ...arm,
      detail: bakeHandDetail(arm, bind, boneIndex, axisY, crease),
      crease,
      bind,
      boneIndex,
      toHand: frame.clone().invert(),
      axisX,
      axisY,
      axisZ,
      material: (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material,
    }
  }
  let arm = tessellateArm({ ...out, index: Uint32Array.from(triangles.map(vertex => keep[vertex]!)) })
  let result = describe(arm)
  const plainCount = arm.position.length / 3
  // The sleeve's end is the one hard outline on the arm: still a polygon at that size. Two more levels
  // there (a few centimetres of it) make it a round opening with room for a rolled edge.
  for (const reach of [[0.02, 0.05], [0.009, 0.022]] as const) {
    const sleeve = measureSleeve(result)
    if (!sleeve) break
    const inverse = result.toHand
    const band = new Uint8Array(arm.position.length / 3)
    for (let vertex = 0; vertex < band.length; vertex += 1) {
      const z = v.fromArray(arm.position, vertex * 3).applyMatrix4(inverse).z - sleeve.hemZ
      band[vertex] = z > -reach[0] && z < reach[1] ? 1 : 0
    }
    arm = tessellateArm(arm, band, 1)
    result = describe(arm)
  }
  return { ...result, plainCount }
}

interface ArmArrays {
  position: Float32Array
  normal: Float32Array
  uv: Float32Array | null
  skinIndex: Uint16Array
  skinWeight: Float32Array
  index: Uint32Array
}

/** How far a new edge midpoint moves from the flat triangle onto the curved surface its normals describe (0 = flat). */
const TESSELLATION_CURVE = 0.72

/**
 * One level of Phong tessellation: every triangle becomes four, and each new
 * edge midpoint is pushed onto the tangent planes of the edge's two ends, so
 * round forms (fingers, wrist, the sleeve's opening) become rounder without the
 * original vertices moving or the form shrinking. Midpoints inherit the mean
 * uv, normal and skin weights of their edge; seams stay closed because the
 * push uses position-welded normals.
 * With `splits` (per vertex) only the edges between two marked vertices are split, and the triangles
 * around them cut to fit (no cracks): the sleeve's end is refined this way, where its outline is seen.
 */
function tessellateArm(arm: ArmArrays, splits?: Uint8Array, curve = TESSELLATION_CURVE): ArmArrays {
  const count = arm.position.length / 3
  const weld = weldByPosition(arm.position)
  const smooth = new Float32Array(count * 3)
  {
    const sum = new Map<number, [number, number, number]>()
    for (let vertex = 0; vertex < count; vertex += 1) {
      const at = sum.get(weld[vertex]!) ?? [0, 0, 0]
      at[0] += arm.normal[vertex * 3]!
      at[1] += arm.normal[vertex * 3 + 1]!
      at[2] += arm.normal[vertex * 3 + 2]!
      sum.set(weld[vertex]!, at)
    }
    for (let vertex = 0; vertex < count; vertex += 1) {
      const at = sum.get(weld[vertex]!)!
      const length = Math.hypot(at[0], at[1], at[2]) || 1
      smooth.set([at[0] / length, at[1] / length, at[2] / length], vertex * 3)
    }
  }
  const position: number[] = Array.from(arm.position)
  const normal: number[] = Array.from(arm.normal)
  const uv: number[] | null = arm.uv ? Array.from(arm.uv) : null
  const skinIndex: number[] = Array.from(arm.skinIndex)
  const skinWeight: number[] = Array.from(arm.skinWeight)
  const midpoints = new Map<number, number>()
  const midpoint = (a: number, b: number) => {
    if (splits && !(splits[a] && splits[b])) return -1
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    const key = lo * count + hi
    const known = midpoints.get(key)
    if (known !== undefined) return known
    const id = position.length / 3
    midpoints.set(key, id)
    const m = [0, 0, 0]
    for (let axis = 0; axis < 3; axis += 1) m[axis] = (arm.position[lo * 3 + axis]! + arm.position[hi * 3 + axis]!) / 2
    const curved = [0, 0, 0]
    for (const end of [lo, hi]) {
      let off = 0
      for (let axis = 0; axis < 3; axis += 1) off += (m[axis]! - arm.position[end * 3 + axis]!) * smooth[end * 3 + axis]!
      for (let axis = 0; axis < 3; axis += 1) curved[axis] = curved[axis]! + (m[axis]! - off * smooth[end * 3 + axis]!) / 2
    }
    let nx = arm.normal[lo * 3]! + arm.normal[hi * 3]!
    let ny = arm.normal[lo * 3 + 1]! + arm.normal[hi * 3 + 1]!
    let nz = arm.normal[lo * 3 + 2]! + arm.normal[hi * 3 + 2]!
    const length = Math.hypot(nx, ny, nz) || 1
    nx /= length
    ny /= length
    nz /= length
    for (let axis = 0; axis < 3; axis += 1) position.push(m[axis]! + (curved[axis]! - m[axis]!) * curve)
    normal.push(nx, ny, nz)
    if (uv && arm.uv) uv.push((arm.uv[lo * 2]! + arm.uv[hi * 2]!) / 2, (arm.uv[lo * 2 + 1]! + arm.uv[hi * 2 + 1]!) / 2)
    // The mean of the two ends' skin weights, the four strongest kept.
    const weights = new Map<number, number>()
    for (const end of [lo, hi]) {
      for (let slot = 0; slot < 4; slot += 1) {
        const weight = arm.skinWeight[end * 4 + slot]!
        const bone = arm.skinIndex[end * 4 + slot]!
        if (weight > 0) weights.set(bone, (weights.get(bone) ?? 0) + weight / 2)
      }
    }
    const top = [...weights.entries()].sort((left, right) => right[1] - left[1]).slice(0, 4)
    const total = top.reduce((sum, entry) => sum + entry[1], 0) || 1
    for (let slot = 0; slot < 4; slot += 1) {
      skinIndex.push(top[slot]?.[0] ?? 0)
      skinWeight.push((top[slot]?.[1] ?? 0) / total)
    }
    return id
  }
  const index: number[] = []
  for (let triangle = 0; triangle < arm.index.length; triangle += 3) {
    const a = arm.index[triangle]!
    const b = arm.index[triangle + 1]!
    const c = arm.index[triangle + 2]!
    const ab = midpoint(a, b)
    const bc = midpoint(b, c)
    const ca = midpoint(c, a)
    if (ab >= 0 && bc >= 0 && ca >= 0) index.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca)
    else if (ab < 0 && bc < 0 && ca < 0) index.push(a, b, c)
    else {
      // One or two edges split: a fan round the outline from a corner that has a split edge beside it.
      const ring = [a, ab, b, bc, c, ca].filter(vertex => vertex >= 0)
      const from = ring.findIndex((vertex, at) => vertex >= 0 && vertex !== a && vertex !== b && vertex !== c && at >= 0)
      const turned = [...ring.slice(from), ...ring.slice(0, from)]
      for (let at = 1; at + 1 < turned.length; at += 1) index.push(turned[0]!, turned[at]!, turned[at + 1]!)
    }
  }
  return {
    position: Float32Array.from(position),
    normal: Float32Array.from(normal),
    uv: uv ? Float32Array.from(uv) : null,
    skinIndex: Uint16Array.from(skinIndex),
    skinWeight: Float32Array.from(skinWeight),
    index: Uint32Array.from(index),
  }
}

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * Where the nails and the knuckles are, per vertex (bind space, from the bones):
 * the nail is the back of the last half of each tip bone, a knuckle the back of
 * the hand or finger around a joint. The body texture has them painted; these
 * masks let the shader give the nail its gloss and the joints their redder
 * skin (see HAND_DETAIL_FRAGMENT).
 */
function bakeHandDetail(arm: ArmArrays, bind: THREE.Matrix4[], boneIndex: Map<string, number>, axisY: THREE.Vector3, crease?: Float32Array): Float32Array {
  const count = arm.position.length / 3
  const detail = new Float32Array(count * 2)
  // Off the digits the crease coordinate sits between joints (no fold is drawn at -0.5).
  if (crease) for (let vertex = 0; vertex < count; vertex += 1) crease[vertex * 2] = -0.5
  const joint = (name: string) => posOf(bind[boneIndex.get(name)!]!)
  const indexKnuckle = joint(FINGER_BONES[0]![0])
  const v = new THREE.Vector3()
  const n = new THREE.Vector3()
  const chains: Array<{ bones: readonly string[]; thumb: boolean }> = [...FINGER_BONES.map(bones => ({ bones, thumb: false })), { bones: THUMB_BONES, thumb: true }]
  for (const { bones, thumb } of chains) {
    const ids = bones.map(name => boneIndex.get(name)!)
    const joints = bones.map(joint)
    const tipDir = joints[2]!.clone().sub(joints[1]!).normalize()
    // The back of the digit: away from the palm (for the thumb, away from the index finger it closes on).
    const back = thumb ? joints[2]!.clone().sub(indexKnuckle) : axisY.clone()
    back.addScaledVector(tipDir, -back.dot(tipDir)).normalize()
    const owned = (vertex: number, bone: number) => {
      let weight = 0
      for (let slot = 0; slot < 4; slot += 1) if (arm.skinIndex[vertex * 4 + slot] === bone) weight += arm.skinWeight[vertex * 4 + slot]!
      return weight
    }
    let tipLength = 0.012
    for (let vertex = 0; vertex < count; vertex += 1) {
      if (owned(vertex, ids[2]!) < 0.5) continue
      tipLength = Math.max(tipLength, v.fromArray(arm.position, vertex * 3).sub(joints[2]!).dot(tipDir))
    }
    const radii = [thumb ? 0.011 : 0.014, 0.0095, 0.008]
    // The digit as three straight runs: knuckle, middle joint, last joint, fingertip.
    const chain = [joints[0]!, joints[1]!, joints[2]!, joints[2]!.clone().addScaledVector(tipDir, tipLength)]
    for (let vertex = 0; vertex < count; vertex += 1) {
      const onDigit = owned(vertex, ids[0]!) + owned(vertex, ids[1]!) + owned(vertex, ids[2]!)
      v.fromArray(arm.position, vertex * 3)
      n.fromArray(arm.normal, vertex * 3)
      if (crease && onDigit >= 0.5) {
        // How far along the digit this vertex is, in joints: 0 at the knuckle, 1 and 2 at the finger
        // joints, 3 at the tip. Linear along each bone, so the shader can draw a fold exactly at a
        // joint however coarse the mesh is there.
        let best = Number.POSITIVE_INFINITY
        let along = 0
        for (let run = 0; run < 3; run += 1) {
          const from = chain[run]!
          const span = chain[run + 1]!.clone().sub(from)
          const length = Math.max(1e-5, span.length())
          const t = v.clone().sub(from).dot(span) / (length * length)
          const clamped = Math.min(1, Math.max(0, t))
          const off = v.clone().sub(from).addScaledVector(span, -clamped).lengthSq()
          if (off < best) {
            best = off
            // Past either end of the chain the coordinate runs on (no pile-up of folds at the tip).
            along = run + (run === 0 ? Math.min(1, t) : run === 2 ? Math.max(0, t) : clamped)
          }
        }
        crease[vertex * 2] = along
        crease[vertex * 2 + 1] = onDigit
      }
      const facing = n.dot(back)
      if (owned(vertex, ids[2]!) >= 0.5) {
        const along = v.clone().sub(joints[2]!).dot(tipDir) / tipLength
        const nail = smoothstep(0.4, 0.56, along) * smoothstep(0.35, 0.75, facing)
        detail[vertex * 2] = Math.max(detail[vertex * 2]!, nail)
      }
      // The big knuckle sits on the hand bone too; the finger joints only on their own finger.
      for (let at = 0; at < 3; at += 1) {
        if (at > 0 && onDigit < 0.5) continue
        const distance = v.distanceTo(joints[at]!) / radii[at]!
        if (distance > 2.2) continue
        const knuckle = Math.exp(-distance * distance) * smoothstep(0.05, 0.6, facing) * (at === 0 ? 1 : 0.85)
        detail[vertex * 2 + 1] = Math.max(detail[vertex * 2 + 1]!, knuckle)
      }
    }
  }
  return detail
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
 * What the opening, pinching and other loose shapes have of a real hand's fan and thumb (the hand at
 * rest is REAL_LIE). `fan`: the sideways turn of each finger (rad about the back-of-hand axis, index to
 * little finger); `thumbOut`, `thumbYaw`, `thumbCurl`: the thumb against the drawn hand's relaxed one.
 */
export const REAL_REST = {
  fan: [-0.03, -0.02, 0.02, 0.05] as [number, number, number, number],
  thumbOut: -0.02,
  thumbYaw: [0, 0, 0] as [number, number, number],
  thumbCurl: [-0.36, 0.08, 0.1] as [number, number, number],
}

/**
 * The hand as it lies on the rail with nothing to do, and so what is on screen most of the time: the
 * heel against the near edge, the fingers over the crest with their pads down on the leather, one soft
 * even curl from the index to the little finger, close together, the thumb down beside the index.
 * Searched against the real rail's own profile (measured in the room) and all four people's hands at
 * once, together with how the hand lies there (REST_* in firstPersonHandPose.ts): fingertips on the
 * rail to about a millimetre, nothing through it.
 */
export const REAL_LIE: Omit<HandPoseSpec, 'wristBend'> = {
  curls: [[0.208, 0.208, 0.15], [0.267, 0.273, 0.15], [0.269, 0.325, 0.211], [0.172, 0.326, 0.187]],
  spreads: [-0.14, -0.021, 0.019, 0.14],
  thumb: { yaw: [-0.134, 0.049, -0.011], curl: [-0.06, 0.099, 0.157] },
}

/** A thumb's angles for one shape (as HandPoseSpec.thumb, against the relaxed thumb). */
export interface RealThumb {
  thumbYaw: [number, number, number]
  thumbCurl: [number, number, number]
}

/**
 * The Rocketbox men and women have differently built thumbs (the same angles bury a woman's thumb
 * in her fingers): a shape keeps its own thumb for each. Every hero body is one of the two.
 */
export function isFemaleBody(person: string | null | undefined) {
  return Boolean(person && /^female/.test(person))
}

const thumbOf = (tune: RealThumb & { female: RealThumb }, person: string | null | undefined): HandPoseSpec['thumb'] => {
  const own = isFemaleBody(person) ? tune.female : tune
  return { yaw: [...own.thumbYaw], curl: [...own.thumbCurl] }
}

/**
 * A real fist: fingers rolled tight into the palm, knuckles forward, the thumb's base swung in
 * across the palm and its last segment lying across the curled index and middle fingers. The
 * thumb angles were searched against each body's own mesh (2026-12-15): the end segment on the
 * fingers' middle segments, no thumb vertex inside a finger (the old [-0.8, -0.6, -0.3] /
 * [0.6, -0.5, -0.8] buried the thumb in the fingers; [1.2, 0, 0] before that was a thumbs-up).
 */
export const REAL_FIST = {
  /**
   * Per finger (index to little; knuckle, middle, tip joints). Index and middle roll their middle
   * segments forward a touch so the thumb has a shelf to lie on (searched against the mesh: the
   * thumb's last segment lies on them without passing through, 2026-12-15).
   */
  curls: [
    [1.5, 1.77, 1.32],
    [1.8, 1.65, 1.45],
    [1.5, 1.8, 1.1],
    [1.5, 1.8, 1.1],
  ] as Array<[number, number, number]>,
  /** Men (male-adult-04, -12, -18, business-male-05). */
  thumbYaw: [0.1, -0.63, -0.52] as [number, number, number],
  thumbCurl: [0.17, 0.41, -0.98] as [number, number, number],
  /** Women (female-party-01, -02). */
  female: { thumbYaw: [0.4, -0.97, -0.83], thumbCurl: [0.2, 0.57, -0.97] } as RealThumb,
}

/**
 * The hand shapes for a real arm, from the drawn hand's ([relaxed, fist, open,
 * pinch, flutter], see getHandShapePoses): the same gestures with a real hand's
 * resting fan, curl cascade and thumb, and the fingers spreading when the hand
 * opens and closing up in a fist. Pose them with `realisticShapeReference`.
 */
export function realisticHandShapes(allShapes: readonly HandPoseSpec[], person?: string | null): HandPoseSpec[] {
  // (The five HAND_MORPH shapes, relaxed first; the raised middle finger has its own, see realisticFlipShapes.)
  const shapes = allShapes.slice(0, 5)
  const relaxed = shapes[0]!
  const fan = (amount: number) => REAL_REST.fan.map(value => value * amount)
  const rest = REAL_REST
  const thumbOut = (thumb: HandPoseSpec['thumb'], amount: number, own: number): HandPoseSpec['thumb'] => ({
    yaw: [thumb.yaw[0] + rest.thumbOut * amount + rest.thumbYaw[0] * own, thumb.yaw[1] + rest.thumbYaw[1] * own, thumb.yaw[2] + rest.thumbYaw[2] * own],
    curl: [thumb.curl[0] + rest.thumbCurl[0] * own, thumb.curl[1] + rest.thumbCurl[1] * own, thumb.curl[2] + rest.thumbCurl[2] * own],
  })
  const restCurls = REAL_LIE.curls
  // (How much of the resting thumb's own lift each shape keeps: relaxed and flutter all of it.)
  const owns = [1, 0, 0.5, 0.3, 1]
  const amounts = [1, 0.12, 1.9, 0.55, 1.15]
  const thumbs = [1, 0, 1.5, 0.2, 1]
  return shapes.map((shape, index) => (index === 0 ? { ...shape, ...REAL_LIE } : {
    ...shape,
    // Flutter is the relaxed hand with a few fingers lifted: keep its lift on the real resting curls.
    curls: index === 4
        ? shape.curls.map((curl, finger) => [0, 1, 2].map(joint => restCurls[finger]![joint]! + curl[joint]! - relaxed.curls[finger]![joint]!) as unknown as readonly [number, number, number])
        : index === 1
          ? REAL_FIST.curls.map(curl => [curl[0], curl[1], curl[2]] as const)
          : shape.curls,
    spreads: index === 4 ? REAL_LIE.spreads : fan(amounts[index] ?? 1),
    thumb: index === 4 ? REAL_LIE.thumb : index === 1 ? thumbOf(REAL_FIST, person) : thumbOut(shape.thumb, thumbs[index] ?? 1, owns[index] ?? 0),
  }))
}

/** Morph target of the card-hold shape on a realistic hand (after the four of HAND_MORPH). */
export const HAND_HOLD_MORPH = 4
/** Morph targets on every realistic hand geometry (the resting hands use them all: hold, two flips, two props). */
export const HAND_MORPH_SLOTS = HAND_HOLD_MORPH + 5

/**
 * Gripping the hole cards to look at them (angles as in HandPoseSpec). Searched, with where the hand
 * goes (GRIP and the rest in firstPersonHands.ts), against the real hands' own skin and the cards as
 * they are bent or held: the thumb's pad on the printed side, the fingers on the backs, none through
 * a card and none over an index the player is reading.
 *  - here: the thumb bends the near end up, the fingers hold the cards down behind it;
 *  - `side` (Sideways): the thumb under the near-left corner of the long edge, the fingers behind it;
 *  - `up` (Pick up): both cards held by their lower right corner, the thumb across the front.
 */
export const REAL_HOLD = {
  curls: [[0.322, 0.468, 0.425], [0.378, 0.313, 0.529], [0.384, 0.342, 0.324], [0.454, 0.427, 0.319]] as Array<[number, number, number]>,
  spreads: [-0.084, 0.032, 0.072, -0.06] as [number, number, number, number],
  thumbYaw: [-0.062, -0.033, -0.24] as [number, number, number],
  thumbCurl: [-0.213, 0.46, -0.043] as [number, number, number],
  side: {
    curls: [[0.576, 0.713, 0.348], [0.489, 0.955, 0.513], [0.501, 0.686, 0.375], [0.502, 0.617, 0.297]] as Array<[number, number, number]>,
    spreads: [0.142, -0.092, -0.048, 0.005] as [number, number, number, number],
    thumbYaw: [-0.228, 0.19, -0.01] as [number, number, number],
    thumbCurl: [0.12, 0.372, 0.13] as [number, number, number],
  },
  up: {
    curls: [[0.231, 1.024, 0.37], [0.432, 0.932, 0.32], [0.59, 0.675, 0.36], [0.616, 0.629, 0.391]] as Array<[number, number, number]>,
    spreads: [0.053, 0.092, 0.091, -0.046] as [number, number, number, number],
    thumbYaw: [-0.561, 0.208, 0.001] as [number, number, number],
    thumbCurl: [0.055, 0.063, 0.33] as [number, number, number],
  },
}

const holdShape = (shapes: readonly HandPoseSpec[], tune: Pick<typeof REAL_HOLD, 'curls' | 'spreads' | 'thumbYaw' | 'thumbCurl'>): HandPoseSpec => ({
  ...shapes[0]!,
  curls: tune.curls.map(curl => [curl[0], curl[1], curl[2]] as const),
  spreads: tune.spreads.slice(),
  thumb: { yaw: [...tune.thumbYaw], curl: [...tune.thumbCurl] },
})
export function realisticHoldShape(shapes: readonly HandPoseSpec[]): HandPoseSpec {
  return holdShape(shapes, REAL_HOLD)
}
/** [side, up] (see REAL_HOLD). */
export function realisticHoldShapes(shapes: readonly HandPoseSpec[]): [HandPoseSpec, HandPoseSpec] {
  return [holdShape(shapes, REAL_HOLD.side), holdShape(shapes, REAL_HOLD.up)]
}

/**
 * The raised middle finger on a real hand: the real fist (fingers closed up, the thumb across them)
 * with the middle finger straight up out of it, and half way up (see HAND_FLIP_MORPH: the finger
 * rises in two steps so it never folds through the palm). Angles as in HandPoseSpec.
 */
export const REAL_FLIP = {
  /**
   * Index, ring and little finger: closed as in the real fist (REAL_FIST), the base knuckles at about a
   * right angle so the fingers lie folded into the palm, nails down (bent further, past 1.9, the fingertips
   * stood out of the palm as round lumps; half folded they read as claws beside the raised finger).
   */
  curls: [[1.5, 1.77, 1.32], [0.04, 0.06, 0.03], [1.5, 1.8, 1.1], [1.5, 1.8, 1.1]] as Array<[number, number, number]>,
  half: [0.8, 0.95, 0.5] as [number, number, number],
  /** Fingers closed up; the middle one stands straight between them. */
  spreads: [0.02, 0, -0.01, -0.03] as [number, number, number, number],
  /**
   * The thumb folded in over the curled index finger, holding it down (searched against each body's
   * mesh, 2026-12-15; the old [0, -1, -0.6] / [0.4, 0.6, 0.6] stuck the thumb straight out sideways).
   * Men here, women in `female`.
   */
  thumbYaw: [0.24, -0.63, -1.17] as [number, number, number],
  thumbCurl: [0, 0.56, -1.21] as [number, number, number],
  female: { thumbYaw: [0.83, -0.6, -0.71], thumbCurl: [1, -0.55, -1.03] } as RealThumb,
}

export function realisticFlipShapes(shapes: readonly HandPoseSpec[], person?: string | null): [HandPoseSpec, HandPoseSpec] {
  const tune = REAL_FLIP
  const make = (middle: readonly [number, number, number]): HandPoseSpec => ({
    ...shapes[0]!,
    curls: tune.curls.map((curl, finger) => (finger === 1 ? [middle[0], middle[1], middle[2]] as const : [curl[0], curl[1], curl[2]] as const)),
    spreads: tune.spreads.slice(),
    thumb: thumbOf(tune, person),
  })
  return [make(tune.half), make(tune.curls[1]!)]
}

/**
 * Holding things for the first-person smoke (components/three/firstPersonSmoke.ts): the cigarette
 * between the index and middle fingers (both easily bent, a cigarette's width apart, ring and little
 * finger hanging loose below them, the thumb at rest), and the lighter in a loose fist with
 * the thumb along the top of the index finger, on the wheel. Angles as in HandPoseSpec.
 */
export const REAL_SMOKE = {
  curls: [[0.35, 0.5, 0.25], [0.42, 0.56, 0.28], [0.75, 0.95, 0.5], [0.85, 1.0, 0.55]] as Array<[number, number, number]>,
  spreads: [0.07, -0.02, -0.03, -0.02] as [number, number, number, number],
}
export const REAL_LIGHTER = {
  curls: [[1.15, 1.35, 0.8], [1.3, 1.45, 0.9], [1.35, 1.5, 0.9], [1.4, 1.5, 0.9]] as Array<[number, number, number]>,
  spreads: [0.02, 0, -0.02, -0.05] as [number, number, number, number],
  thumbYaw: [0.15, -0.25, 0] as [number, number, number],
  thumbCurl: [0.1, 0.15, 0.05] as [number, number, number],
}

/** The smoke's two hand shapes on a real hand: [cigarette, lighter] (see REAL_SMOKE). */
export function realisticPropShapes(shapes: readonly HandPoseSpec[], person?: string | null): [HandPoseSpec, HandPoseSpec] {
  const rest = shapes[0]!
  // (The thumb hangs loose, a little lifted.)
  const thumb = { yaw: [rest.thumb.yaw[0] + REAL_REST.thumbOut, rest.thumb.yaw[1], rest.thumb.yaw[2]] as [number, number, number], curl: [0, 1, 2].map(joint => rest.thumb.curl[joint]! + REAL_REST.thumbCurl[joint]!) as [number, number, number] }
  const relaxed: HandPoseSpec = { ...realisticHandShapes(shapes, person)[0]!, thumb }
  return [
    { ...relaxed, curls: REAL_SMOKE.curls.map(curl => [curl[0], curl[1], curl[2]] as const), spreads: REAL_SMOKE.spreads.slice() },
    {
      ...relaxed,
      curls: REAL_LIGHTER.curls.map(curl => [curl[0], curl[1], curl[2]] as const),
      spreads: REAL_LIGHTER.spreads.slice(),
      thumb: { yaw: [...REAL_LIGHTER.thumbYaw], curl: [...REAL_LIGHTER.thumbCurl] },
    },
  ]
}

/**
 * The hands that touch things on the table (angles as in HandPoseSpec):
 *  - `chip`: over a column of chips, the fingers bent down round its far side, the thumb round the near
 *    one, the gap between them a chip's width;
 *  - `card`: the cards pinched, the thumb under their near edge and the first two fingers flat on top;
 *  - `rake`: a loose cup on its edge, the fingers bent together, for pushing or drawing a heap.
 */
export const REAL_TOUCH = {
  chip: {
    curls: [[0.62, 0.62, 0.3], [0.7, 0.66, 0.32], [0.78, 0.74, 0.36], [0.86, 0.82, 0.4]] as Array<[number, number, number]>,
    spreads: [0.04, 0, 0.0, 0.0] as [number, number, number, number],
    thumbYaw: [-0.1, 0.05, 0.1] as [number, number, number],
    thumbCurl: [0.35, 0.1, 0.15] as [number, number, number],
  },
  card: {
    curls: [[0.5, 0.42, 0.12], [0.55, 0.46, 0.14], [0.72, 0.7, 0.34], [0.86, 0.86, 0.44]] as Array<[number, number, number]>,
    spreads: [-0.03, -0.01, 0.02, 0.06] as [number, number, number, number],
    thumbYaw: [-0.35, -0.1, 0] as [number, number, number],
    thumbCurl: [0.3, 0.1, 0.05] as [number, number, number],
  },
  rake: {
    curls: [[0.42, 0.5, 0.24], [0.46, 0.54, 0.26], [0.52, 0.6, 0.3], [0.6, 0.66, 0.34]] as Array<[number, number, number]>,
    spreads: [-0.06, -0.02, 0.03, 0.08] as [number, number, number, number],
    thumbYaw: [0.05, 0, 0] as [number, number, number],
    thumbCurl: [0.05, 0.1, 0.1] as [number, number, number],
  },
}

/** [chip, card, rake] (see REAL_TOUCH). */
export function realisticTouchShapes(shapes: readonly HandPoseSpec[], person?: string | null): [HandPoseSpec, HandPoseSpec, HandPoseSpec] {
  const relaxed = realisticHandShapes(shapes, person)[0]!
  const make = (tune: (typeof REAL_TOUCH)[keyof typeof REAL_TOUCH]): HandPoseSpec => ({
    ...relaxed,
    curls: tune.curls.map(curl => [curl[0], curl[1], curl[2]] as const),
    spreads: tune.spreads.slice(),
    thumb: { yaw: [...tune.thumbYaw], curl: [...tune.thumbCurl] },
  })
  return [make(REAL_TOUCH.chip), make(REAL_TOUCH.card), make(REAL_TOUCH.rake)]
}

/**
 * The hands on the deck (angles as in HandPoseSpec; `turn`: the hand's pitch, yaw and roll in the deck's
 * frame). Searched against the real hands' own skin and the cards as they are bent at that moment: each
 * fingertip on the card it works, no finger through one, on every person.
 *  - deck: over a packet, the thumb on its near long edge, the first finger curled on top, the others down
 *    its far edge;
 *  - riffle: the same with the thumb hooked under the packet's inner end, bending it up;
 *  - bridge: thumbs together on the crown, fingers under the ends.
 */
export const REAL_SHUFFLE = {
  deck: { turn: [0.118, 0.463, -0.406], curls: [[0.764, 0.951, 0.781], [0.763, 0.793, 0.234], [0.547, 1.113, 0.423], [0.778, 0.513, 0.224]], spreads: [-0.15, 0.076, -0.08, 0.15], thumbYaw: [0.467, 0.455, 0.254], thumbCurl: [0.319, 0.446, 0.665] },
  riffle: { turn: [0.137, 0.469, -0.404], curls: [[0.609, 1.093, 0.747], [0.759, 0.693, 0.158], [0.534, 1.122, 0.198], [0.78, 0.674, 0.108]], spreads: [-0.149, -0.05, 0.031, 0.15], thumbYaw: [0.397, 0.276, -0.049], thumbCurl: [0.299, 0.251, 0.542] },
  bridge: { turn: [-0.075, 0.287, -0.846], curls: [[0.9, 1.077, 0.766], [0.829, 0.891, 0.272], [0.735, 1.076, 0.361], [0.949, 1.087, 0.382]], spreads: [-0.15, -0.1, 0.066, 0.004], thumbYaw: [0.41, 0.46, 0.14], thumbCurl: [0.215, 0.442, 0.478] },
} satisfies Record<string, { turn: number[]; curls: number[][]; spreads: number[]; thumbYaw: number[]; thumbCurl: number[] }>

/** [deck, riffle, bridge]: the hands on the deck (see REAL_SHUFFLE). */
export function realisticShuffleShapes(shapes: readonly HandPoseSpec[], person?: string | null): [HandPoseSpec, HandPoseSpec, HandPoseSpec] {
  const relaxed = realisticHandShapes(shapes, person)[0]!
  const make = (tune: (typeof REAL_SHUFFLE)[keyof typeof REAL_SHUFFLE]): HandPoseSpec => ({
    ...relaxed,
    curls: tune.curls.map(curl => [curl[0]!, curl[1]!, curl[2]!] as const),
    spreads: tune.spreads.slice(),
    thumb: { yaw: [tune.thumbYaw[0]!, tune.thumbYaw[1]!, tune.thumbYaw[2]!], curl: [tune.thumbCurl[0]!, tune.thumbCurl[1]!, tune.thumbCurl[2]!] },
  })
  return [make(REAL_SHUFFLE.deck), make(REAL_SHUFFLE.riffle), make(REAL_SHUFFLE.bridge)]
}

/** Points on a real hand that props are seated on (see getHeroHandSite in firstPersonHands.ts). */
export type HandSite = 'palm' | 'indexMid' | 'middleMid' | 'between' | 'indexTip' | 'thumbTip' | 'middleTip' | 'ringTip' | 'littleTip'

/** Which bone's skin each site is the middle of ('between' is the mean of indexMid and middleMid). */
const SITE_BONES: Record<Exclude<HandSite, 'between'>, RegExp> = {
  palm: /_Hand$/,
  indexMid: /Finger11$/,
  middleMid: /Finger21$/,
  indexTip: /Finger12$/,
  thumbTip: /Finger02$/,
  middleTip: /Finger22$/,
  ringTip: /Finger32$/,
  littleTip: /Finger42$/,
}

/**
 * Each site's place on a built hand geometry: the middle of the vertices its bone mostly carries,
 * in the base shape and each morph's (relative) change to it, packed [base xyz, morph 0 xyz, ...].
 * A site's place in any blend is then base + the influences times the changes (a mean is linear).
 */
export function measureRealisticHandSites(source: RealisticHandSource, geometry: THREE.BufferGeometry): Record<HandSite, Float32Array> | null {
  const position = geometry.getAttribute('position')
  const morphs = geometry.morphAttributes.position ?? []
  const names = new Map<number, string>()
  for (const [name, index] of source.boneIndex) names.set(index, name)
  const groups = new Map<string, number[]>()
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    let best = -1
    let weight = 0
    for (let k = 0; k < 4; k += 1) {
      const w = source.skinWeight[vertex * 4 + k]!
      if (w > weight) { weight = w; best = source.skinIndex[vertex * 4 + k]! }
    }
    if (weight < 0.5) continue
    const name = names.get(best) ?? ''
    for (const [site, pattern] of Object.entries(SITE_BONES)) if (pattern.test(name)) (groups.get(site) ?? groups.set(site, []).get(site)!).push(vertex)
  }
  const out = {} as Record<HandSite, Float32Array>
  for (const site of Object.keys(SITE_BONES) as Array<Exclude<HandSite, 'between'>>) {
    const ids = groups.get(site)
    if (!ids?.length) return null
    const packed = new Float32Array(3 * (1 + morphs.length))
    for (const id of ids) {
      packed[0] += position.getX(id); packed[1] += position.getY(id); packed[2] += position.getZ(id)
      morphs.forEach((morph, m) => {
        packed[3 + m * 3] += morph.getX(id); packed[4 + m * 3] += morph.getY(id); packed[5 + m * 3] += morph.getZ(id)
      })
    }
    for (let k = 0; k < packed.length; k += 1) packed[k] /= ids.length
    out[site] = packed
  }
  out.between = out.indexMid.map((value, k) => (value + out.middleMid[k]!) / 2)
  return out
}

/** The shape `realisticHandShapes` are measured from: the drawn relaxed thumb, and no fan (the body's own bind fan). */
export function realisticShapeReference(shapes: readonly HandPoseSpec[]): HandPoseSpec {
  return { ...shapes[0]!, spreads: [0, 0, 0, 0] }
}

/** The resting hand's baked occlusion from the texture worker, for buildRiggedHandGeometry. Undefined: no worker, bake it there. */
export async function bakeRestingHandOcclusion(source: RealisticHandSource, rest: HandPoseSpec, relaxed: HandPoseSpec) {
  const shape = shapeOf(source, rest, relaxed)
  return (await bakeHandOcclusionInWorker(shape.position, shape.normal, source.index)) ?? undefined
}

/**
 * A hand geometry with `shapes[0]` as the base and the rest as relative morph
 * targets (same layout as the procedural hand and grip geometries). `handFx`
 * carries the baked occlusion, nail and knuckle masks the hand material reads;
 * pass `occlusion` (from another geometry of the same arm, see
 * `geometry.userData.occlusion`) to skip the bake.
 */
export function buildRealisticHandGeometry(source: RealisticHandSource, shapes: readonly HandPoseSpec[], relaxed: HandPoseSpec, occlusion?: Float32Array) {
  const built = shapes.map(spec => shapeOf(source, spec, relaxed))
  const base = built[0]!
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(base.position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(base.normal, 3))
  if (source.uv) geometry.setAttribute('uv', new THREE.BufferAttribute(source.uv.slice(), 2))
  geometry.setIndex(new THREE.BufferAttribute(source.index.slice(), 1))
  const count = base.position.length / 3
  const shade = occlusion && occlusion.length === count ? occlusion : bakeHandOcclusion(base.position, base.normal, source.index)
  const fx = new Float32Array(count * 3)
  for (let vertex = 0; vertex < count; vertex += 1) {
    fx[vertex * 3] = shade[vertex]!
    fx[vertex * 3 + 1] = source.detail[vertex * 2]!
    fx[vertex * 3 + 2] = source.detail[vertex * 2 + 1]!
  }
  geometry.setAttribute('handFx', new THREE.BufferAttribute(fx, 3))
  geometry.setAttribute('handCrease', new THREE.BufferAttribute(source.crease.slice(), 2))
  geometry.userData.occlusion = shade
  const deltas = (a: Float32Array, b: Float32Array) => {
    const out = new Float32Array(a.length)
    for (let i = 0; i < a.length; i += 1) out[i] = a[i]! - b[i]!
    return new THREE.BufferAttribute(out, 3)
  }
  geometry.morphAttributes.position = built.slice(1).map(shape => deltas(shape.position, base.position))
  geometry.morphAttributes.normal = built.slice(1).map(shape => deltas(shape.normal, base.normal))
  // The number of morphs is part of the shader: a fist or a glass grip with fewer shapes than the
  // resting hands would link a second copy of the heaviest program in the room (seconds). Pad them.
  if (built.length - 1 < HAND_MORPH_SLOTS) {
    const still = new THREE.BufferAttribute(new Float32Array(count * 3), 3)
    while (geometry.morphAttributes.position.length < HAND_MORPH_SLOTS) {
      geometry.morphAttributes.position.push(still)
      geometry.morphAttributes.normal.push(still)
    }
  }
  geometry.morphTargetsRelative = true
  // The sleeve's hem is a real edge, not paint: its rolled cloth stands out from the wrist and the
  // wrist tucks in just under it (every shape moves with the base: the morphs are relative).
  const sleeve = measureSleeve(source)
  if (sleeve && sleeve.cloth.length === count) {
    const p = new THREE.Vector3()
    for (let vertex = 0; vertex < count; vertex += 1) {
      p.fromArray(source.position, vertex * 3).applyMatrix4(source.toHand)
      const { push, along } = getHemShape(sleeve.cloth[vertex]!, p.z - sleeve.hemZ, p.x, p.y)
      if (push === 0) continue
      for (let axis = 0; axis < 3; axis += 1) base.position[vertex * 3 + axis] = base.position[vertex * 3 + axis]! + base.normal[vertex * 3 + axis]! * push
      base.position[vertex * 3 + 2]! += along
    }
    geometry.userData.hemZ = sleeve.hemZ
  }
  geometry.computeBoundingSphere()
  return geometry
}

/**
 * The same arm for the jointed hand (firstPersonHandRig.ts): the body's own bind shape with its skin
 * weights on the rig's joints, the masks the hand material reads, and where each vertex is in the
 * resting shape (`handRest`, `handRestN`: the material's patterns, the hem and the cast shadow's fade
 * are laid out on the resting hand, so they stay put as the joints move).
 */
export function buildRiggedHandGeometry(source: RealisticHandSource, rest: HandPoseSpec, relaxed: HandPoseSpec, jointNames: readonly string[], occlusion?: Float32Array) {
  const count = source.position.length / 3
  const base = shapeOf(source, rest, relaxed)
  const shade = occlusion && occlusion.length === count ? occlusion : bakeHandOcclusion(base.position, base.normal, source.index)
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const fx = new Float32Array(count * 3)
  const joints = new Uint8Array(count * 4)
  const turn = new THREE.Matrix3().setFromMatrix4(source.toHand)
  const v = new THREE.Vector3()
  const jointOf = new Map(jointNames.map((name, joint) => [source.boneIndex.get(name)!, joint]))
  const upperArm = jointNames.indexOf(`${ARM}UpperArm`)
  const sleeve = measureSleeve(source)
  for (let vertex = 0; vertex < count; vertex += 1) {
    v.fromArray(source.normal, vertex * 3).applyMatrix3(turn).normalize().toArray(normal, vertex * 3)
    v.fromArray(source.position, vertex * 3).applyMatrix4(source.toHand)
    // The sleeve's hem is a real edge (see buildRealisticHandGeometry).
    if (sleeve && sleeve.cloth.length === count) {
      const { push, along } = getHemShape(sleeve.cloth[vertex]!, v.z - sleeve.hemZ, v.x, v.y)
      if (push !== 0) {
        for (let axis = 0; axis < 3; axis += 1) base.position[vertex * 3 + axis]! += base.normal[vertex * 3 + axis]! * push
        v.x += normal[vertex * 3]! * push
        v.y += normal[vertex * 3 + 1]! * push
        v.z += normal[vertex * 3 + 2]! * push + along
        base.position[vertex * 3 + 2]! += along
      }
    }
    v.toArray(position, vertex * 3)
    fx[vertex * 3] = shade[vertex]!
    fx[vertex * 3 + 1] = source.detail[vertex * 2]!
    fx[vertex * 3 + 2] = source.detail[vertex * 2 + 1]!
    // (A shoulder bone's small share of the sleeve's far end goes with the upper arm: it is out of view.)
    for (let slot = 0; slot < 4; slot += 1) joints[vertex * 4 + slot] = jointOf.get(source.skinIndex[vertex * 4 + slot]!) ?? upperArm
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  if (source.uv) geometry.setAttribute('uv', new THREE.BufferAttribute(source.uv.slice(), 2))
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(joints, 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(source.skinWeight.slice(), 4))
  geometry.setAttribute('handFx', new THREE.BufferAttribute(fx, 3))
  geometry.setAttribute('handCrease', new THREE.BufferAttribute(source.crease.slice(), 2))
  geometry.setAttribute('handRest', new THREE.BufferAttribute(base.position, 3))
  geometry.setAttribute('handRestN', new THREE.BufferAttribute(base.normal, 3))
  geometry.setIndex(new THREE.BufferAttribute(source.index.slice(), 1))
  geometry.userData.occlusion = shade
  geometry.userData.plainCount = source.plainCount ?? count
  if (sleeve) geometry.userData.hemZ = sleeve.hemZ
  geometry.computeBoundingSphere()
  return geometry
}

const HAND_DETAIL_VERTEX_PARS = '#ifdef USE_SKINNING\nattribute vec3 handRest;\nattribute vec3 handRestN;\n#endif\nattribute vec3 handFx;\nattribute vec2 handCrease;\nvarying vec3 vHandFx;\nvarying vec3 vHandP;\nvarying vec3 vHandN;\nvarying vec2 vHandCrease;'
const HAND_DETAIL_VERTEX = 'vHandFx = handFx;\n#ifdef USE_SKINNING\nvHandP = handRest;\nvHandN = handRestN;\n#else\nvHandP = position;\nvHandN = normal;\n#endif\nvHandCrease = handCrease;'
const HAND_DETAIL_FRAGMENT_PARS = 'varying vec3 vHandFx;\nvarying vec3 vHandP;\nvarying vec3 vHandN;\nvarying vec2 vHandCrease;\nuniform vec3 uHandSkinRef;\nuniform vec3 uHandBackRef;\nuniform float uPaleFix;\nuniform float uHemZ;\nuniform vec3 uShirtCuff;\nuniform float uClothHem;'

/**
 * What a hand seen from a forearm's length needs on top of the avatars' body
 * look (runs after it, before the lights; hand space is metres):
 *  - skin: mottled tone, pores, a soft oily sheen, redder knuckles and joints,
 *    glossy nails;
 *  - the baked occlusion, red-brown on skin (light bleeding through fingers)
 *    and neutral on cloth: the fingers separate, the wrist sits inside the cuff;
 *  - the folds across the two joints of every finger (drawn from the per-vertex joint coordinate,
 *    so they are thin lines even on this coarse mesh), a nail with an edge, a free tip and a gloss;
 *  - the cuff: the wrist is in its shadow just inside the sleeve, and the hem itself catches the lamp;
 *  - the sleeve: its fine pattern (a tweed check shimmers when it is minified at
 *    a grazing angle) blurred a little, matte, and falling into shadow toward
 *    the bottom of the view so the eye stays on the hands.
 */
const HAND_DETAIL_FRAGMENT = /* glsl */ `
  {
    // Nails are painted pale and unsaturated, which the body look reads as cloth: they are hand, not sleeve.
    // The body look takes any warm, mid-saturated texel for skin, and a brown sleeve is one: from the
    // wrist back, cloth is whatever is much darker than this person's own skin (read off the back of
    // the hand's texels a few mips down, see uHandSkinRef).
    #ifdef USE_MAP
      vec3 hB0 = texture2D( map, vMapUv, 2.0 ).rgb;
      float hRefMax = max(uHandSkinRef.r, max(uHandSkinRef.g, uHandSkinRef.b));
      float hUnlike = smoothstep(0.16, 0.34, distance(hB0, uHandSkinRef) / max(hRefMax, 0.05));
      avatarSkinMask *= 1.0 - hUnlike * smoothstep(-0.02, 0.012, vHandP.z);
    #endif
    float hNail = clamp(vHandFx.y, 0.0, 1.0) * step(vHandP.z, -0.05);
    // A dark hand's light palm colour runs round onto the back of the fingers and knuckles in some
    // bodies' textures: pale streaks over the back of the hand (which the nail rule below then took
    // for nails missed by the bake). On the back (the hand frame's +Y), skin far lighter than this
    // person's own back of the hand is brought down to it, keeping its hue, and is not a nail.
    float hPale = 0.0;
    float hBright = 1.0;
    vec3 hOwnTone = vec3(0.0);
    float hOwn = 0.0;
    {
      vec3 hLumW = vec3(0.2126, 0.7152, 0.0722);
      float hRefLum = max(dot(uHandBackRef * uAvatarSkinTone, hLumW), 0.002);
      float hLum = max(dot(diffuseColor.rgb, hLumW), 0.0001);
      // (Down past the outer edge of the hand, which the eye sees from above at rest: ending on that edge left a pink stripe along it.)
      float hBack = smoothstep(-0.8, -0.35, normalize(vHandN).y);
      hBright = hLum / hRefLum;
      hPale = uPaleFix * smoothstep(1.02, 1.3, hLum / hRefLum) * hBack * (1.0 - smoothstep(0.3, 0.55, hNail)) * (1.0 - smoothstep(-0.045, -0.03, vHandP.z));
      // To the back of the hand's own colour (its texture detail kept as a little of its brightness).
      vec3 hBackTone = uHandBackRef * uAvatarSkinTone * (0.9 + 0.2 * clamp(hLum / hRefLum - 1.0, 0.0, 1.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, hBackTone, hPale);
      hOwnTone = hBackTone;
      hOwn = uPaleFix * hBack;
    }
    // Past the heel of the hand there is no cloth: whatever the body look does not take for skin
    // there is a nail the baked mask missed (the thumb's, seen from the side), not sleeve. Without
    // this it was shaded as cloth and drew as a grey-blue cap on the thumb.
    // Not along the middle of a finger though: the pale texels there are the texture's own
    // crease lines, and as "nail" they drew as glossy white specks across each joint.
    float hU = vHandCrease.x;
    // Nor anywhere short of the last joint: a very dark hand's folds between the fingers and over the
    // knuckles are too dark for the body look to know as skin, and as "nail" they drew as red streaks.
    float hMid = 1.0 - clamp(vHandCrease.y, 0.0, 1.0) * smoothstep(2.05, 2.35, hU);
    float hMissed = (1.0 - avatarSkinMask) * (1.0 - smoothstep(-0.05, -0.034, vHandP.z)) * (1.0 - hPale);
    hNail = max(hNail, hMissed * (1.0 - hMid));
    // The baked mask is per vertex and soft: give the nail an edge, and keep the soft part for the fold of skin around it.
    float hNailSoft = hNail;
    hNail = smoothstep(0.3, 0.55, hNail);
    float hNailFold = hNailSoft * (1.0 - hNail);
    // The seam where the cuff ends and the wrist begins: a soft shadow line under the hem, so
    // the sleeve reads as cloth lying over the wrist and not as paint on the arm.
    // (Only at the wrist: a strongly coloured back of the hand is half skin, half not to the body look
    // all over, and drew as dark blotches.)
    float hHem = 4.0 * avatarSkinMask * (1.0 - avatarSkinMask) * (1.0 - hNail) * smoothstep(-0.05, -0.03, vHandP.z);
    float hSkin = max(max(min(avatarSkinMask + hMissed, 1.0), smoothstep(0.1, 0.5, hNail)), hPale);
    // A strip of shirt cuff between the sleeve's hem and the wrist (uHemZ < -0.5: none). It is cloth.
    float hShirt = 0.0;
    float hShirtEdge = 0.0;
    if (uHemZ > -0.5) {
      float hW = 0.015; // SHIRT_CUFF.width
      hShirt = smoothstep(uHemZ - hW - 0.0012, uHemZ - hW + 0.0004, vHandP.z) * (1.0 - smoothstep(uHemZ + 0.001, uHemZ + 0.004, vHandP.z));
      hShirt *= hSkin * (1.0 - hNail);
      // Its edge on the wrist: a fine shadow line under the shirt's own hem.
      hShirtEdge = (1.0 - smoothstep(0.0, 0.0016, abs(vHandP.z - (uHemZ - hW)))) * smoothstep(0.2, 0.6, hSkin);
      hSkin *= 1.0 - hShirt;
    }
    float hCloth = 1.0 - hSkin;
    float hOpen = clamp(vHandFx.x, 0.0, 1.0);
    float hKnuckle = clamp(vHandFx.z, 0.0, 1.0) * hSkin;
    vec3 hP = vHandP;
    #ifdef USE_MAP
      vec3 hSoft = texture2D( map, vMapUv, 1.6 ).rgb;
      diffuseColor.rgb = mix(diffuseColor.rgb, hSoft, 0.6 * hCloth);
      // (A fold darker than the skin round it is just a fold: only the pale ones are smoothed over. A few
      // mips down the back of a dark hand has the pale palm beside it bled in, so it takes its own tone.)
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(texture2D( map, vMapUv, 3.0 ).rgb, hOwnTone, hOwn), hMissed * hMid * smoothstep(1.0, 1.25, hBright));
    #endif
    diffuseColor.rgb *= 1.0 - 0.55 * hCloth * smoothstep(0.06, 0.5, hP.z);
    // Skin tone: warm and cool patches, redder over the joints, paler nails.
    float hM = fabricNoise(hP * 48.0) * 0.6 + fabricNoise(hP * 150.0 + 4.3) * 0.4;
    diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.95, 0.985, 1.0), vec3(1.06, 0.975, 0.95), hM), hSkin);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.07, 0.9, 0.86), hKnuckle * 0.6);
    // Living skin under a warm lamp is not beige: a little more blood in it everywhere.
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.05, 0.955, 0.89), hSkin * (1.0 - hNail));
    diffuseColor.rgb *= 1.0 - 0.5 * hHem;
    // The cuff. How near cloth a skin pixel is (and the other way round) comes from the body texture a
    // few mips down: the wrist just inside the sleeve is in the cuff's shadow, and the hem's own rolled
    // edge is the brightest cloth there is. Without both the sleeve read as paint on the arm.
    #ifdef USE_MAP
      vec3 hB = texture2D( map, vMapUv, 3.2 ).rgb;
      float hBMax = max(hB.r, max(hB.g, hB.b));
      float hBSat = (hBMax - min(hB.r, min(hB.g, hB.b))) / max(hBMax, 1e-3);
      float hNearSkin = step(hB.b, hB.g) * step(hB.g, hB.r) * smoothstep(0.12, 0.26, hBSat) * (1.0 - smoothstep(0.72, 0.88, hBSat));
      // Only around the wrist (the texture has other skin-coloured places; the fingers have none of the sleeve's).
      float hWrist = smoothstep(-0.03, 0.0, hP.z);
      float hCuffShade = hSkin * (1.0 - hNail) * (1.0 - hNearSkin) * hWrist;
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.5, 0.4, 0.36), clamp(hCuffShade * 1.6, 0.0, 1.0));
      float hCuffRim = hCloth * hNearSkin * hWrist;
      diffuseColor.rgb *= 1.0 + 0.55 * clamp(hCuffRim * 2.0, 0.0, 1.0);
    #endif
    // The shirt cuff: plain cotton, a little shaded toward the sleeve's hem that overhangs it.
    diffuseColor.rgb = mix(diffuseColor.rgb, uShirtCuff * (0.92 + 0.08 * hM) * (1.0 - 0.3 * smoothstep(uHemZ - 0.004, uHemZ + 0.002, vHandP.z)), hShirt);
    diffuseColor.rgb *= 1.0 - 0.45 * hShirtEdge;
    // Finger joints: one fold across each, a finer one either side of it, faded by their own screen footprint.
    float hJoint = abs(hU - floor(hU + 0.5));
    float hUW = fwidth(hU);
    float hFoldOn = clamp(vHandCrease.y, 0.0, 1.0) * step(0.5, hU) * (1.0 - step(2.5, hU)) * hSkin * (1.0 - hNail) * (1.0 - smoothstep(0.05, 0.14, hUW));
    float hFold = 1.0 - smoothstep(0.008, 0.03 + hUW, hJoint);
    hFold += 0.4 * (1.0 - smoothstep(0.004, 0.028 + hUW, abs(hJoint - 0.085)));
    hFold = clamp(hFold, 0.0, 1.0) * hFoldOn;
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.74, 0.63, 0.59), hFold * 0.62);
    // The fold of skin around the nail, and the nail's free tip.
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.78, 0.62, 0.58), hNailFold * 1.4 * step(vHandP.z, -0.05));
    // Nails: the body texture paints them a cold grey-white, which under the room's cool fill drew
    // as a blue-grey cap (worst on the thumb, whose nail faces the ceiling). A nail is pink nail
    // bed seen through keratin: a warm pink as bright as the skin around it.
    // (Kept a shade under the skin's own brightness and only semi-gloss: brighter or glossier, ten
    // nails under the lamp read as white chips stuck on the fingers.)
    // The colour is this person's own skin (uHandSkinRef, linear) turned a little pinker. A fixed
    // pale pink was the cause of the white nails: written as if it were a display colour, it is far
    // paler than skin once the lights are on it, and it did not follow the person's skin tone.
    // (Between the palm's colour and the back of the hand's: on a dark hand the palm reference alone
    // drew the nails, and any texel the bake missed, as bright orange flecks over the knuckles.)
    vec3 hNailBed = mix(uHandSkinRef, uHandBackRef, 0.45) * vec3(1.0, 0.84, 0.88) * uAvatarSkinTone;
    diffuseColor.rgb = mix(diffuseColor.rgb, hNailBed, hNail);
    float hTip = hNail * smoothstep(2.8, 2.9, hU) * clamp(vHandCrease.y, 0.0, 1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, hNailBed * vec3(1.15, 1.18, 1.18), hTip * 0.25);
    // Pores, faded by their own screen footprint.
    vec3 hQ = hP * 720.0;
    float hFine = 1.0 - smoothstep(0.2, 0.7, length(fwidth(hQ)));
    vec4 hPore = fabricNoiseD(hQ);
    normal = avatarBump(normal, hPore.yzw * (720.0 * 0.0001 * hFine) * hSkin * (1.0 - hNail), hP);
    // Knuckles and finger joints: loose skin, wrinkled across the finger (a coarser, stretched grain).
    vec3 hKQ = hP * vec3(150.0, 150.0, 420.0);
    float hKFine = 1.0 - smoothstep(0.25, 0.8, length(fwidth(hKQ)));
    vec4 hWrinkle = fabricNoiseD(hKQ);
    normal = avatarBump(normal, hWrinkle.yzw * vec3(150.0, 150.0, 420.0) * (0.00022 * hKFine) * hKnuckle * (1.0 - hNail), hP);
    // The sleeve's weave: a fine grain in the cloth's own normal, so the lamp picks out threads.
    vec3 hWQ = hP * 1500.0;
    float hWFine = 1.0 - smoothstep(0.25, 0.9, length(fwidth(hWQ)));
    vec4 hWeave = fabricNoiseD(hWQ);
    normal = avatarBump(normal, hWeave.yzw * (1500.0 * 0.00005 * hWFine) * hCloth, hP);
    // The end of the sleeve (uClothHem < -0.5: none found): a rolled edge with a line of stitching behind
    // it, and the cloth above it pushed up into soft folds across the arm.
    if (uClothHem > -0.5) {
      float hD = hP.z - uClothHem;
      float hGroove = exp(-pow((hD - 0.0105) / 0.0011, 2.0));
      float hRoll = exp(-pow((hD - 0.0045) / 0.0034, 2.0));
      // (Heights in metres; their slope along the arm.)
      float hSlope = -0.0011 * hRoll * 2.0 * (hD - 0.0045) / (0.0034 * 0.0034) + 0.0005 * hGroove * 2.0 * (hD - 0.0105) / (0.0011 * 0.0011);
      vec3 hFQ = hP * vec3(15.0, 15.0, 46.0) + 3.1;
      vec4 hFolds = fabricNoiseD(hFQ);
      float hFoldBand = smoothstep(0.012, 0.03, hD) * (1.0 - 0.6 * smoothstep(0.12, 0.3, hD));
      vec3 hFoldSlope = hFolds.yzw * vec3(15.0, 15.0, 46.0) * (0.0075 * hFoldBand);
      normal = avatarBump(normal, (hFoldSlope + vec3(0.0, 0.0, hSlope)) * hCloth, hP);
      float hStitch = smoothstep(-0.2, 0.5, sin(atan(hP.y, hP.x) * 46.0));
      diffuseColor.rgb *= 1.0 - hCloth * hGroove * (0.3 + 0.3 * hStitch);
      diffuseColor.rgb *= 1.0 + hCloth * (0.35 * hRoll + 0.5 * (hFolds.x - 0.5) * hFoldBand);
      // Near-black cloth still shows its nap under a lamp.
      diffuseColor.rgb = max(diffuseColor.rgb, vec3(0.021, 0.019, 0.018) * hCloth * (0.8 + 0.4 * hFolds.x));
    }
    handCloth = hCloth;
    // Skin is not evenly shiny: oilier patches, drier knuckles; a nail is smooth with a soft gloss.
    float hRough = clamp(0.4 + 0.24 * hM + 0.1 * hKnuckle - 0.06 * hWrinkle.x * hKnuckle, 0.3, 0.9);
    roughnessFactor = mix(max(roughnessFactor, 0.9), mix(hRough + 0.2 * hFold, 0.62, hNail), hSkin);
    // Occlusion: deep red-brown between fingers, neutral on cloth.
    float hShut = 1.0 - hOpen;
    hShut = hShut * (1.35 - 0.35 * hShut);
    diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.34, 0.17, 0.13), vec3(0.2), hCloth), clamp(hShut * 1.5, 0.0, 1.0));
    // The nail's own skin-ness also feeds the lights (wrap, fill, soft sheen).
    avatarSkinMask = hSkin;
    // (Most of it: the nail of a thumb that lies on its side faces away from the lamp, and without it went grey.)
    avatarSkinLobe = max(avatarSkinLobe, hSkin * (1.0 - 0.3 * hNail));
    handOpen = mix(1.0, hOpen, 0.75);
    handSkin = hSkin * (1.0 - 0.3 * hNail);
  }
`

const HAND_SKIN_FALLBACK: [number, number, number] = [0.58, 0.34, 0.25]

/**
 * This person's own skin colour (linear RGB), read from the body texture at the back and palm of
 * the hand (not the fingers: their nails and creases are pale or dark). The hand shader builds
 * the nail colour from it and tells sleeve from wrist by it. A plain default where there is no
 * canvas to read the picture with.
 */
/**
 * How much of the pale-palm fix a hand needs (0..1): by how much its whole-hand skin (back and palm)
 * is lighter than the back alone. Even-toned hands (palm about as light as the back) get none.
 */
export function getPalePalmFix(skin: THREE.Vector3, back: THREE.Vector3): number {
  const lum = (v: THREE.Vector3) => v.x * 0.2126 + v.y * 0.7152 + v.z * 0.0722
  const ratio = lum(skin) / Math.max(lum(back), 1e-4)
  const k = Math.min(1, Math.max(0, (ratio - 1.4) / 0.4))
  return k * k * (3 - 2 * k)
}

export function measureHandSkin(source: RealisticHandSource, backOnly = false): [number, number, number] {
  const map = (source.material as THREE.MeshStandardMaterial).map
  const image = map?.image as CanvasImageSource | undefined
  if (!map || !image || !source.uv || typeof document === 'undefined') return HAND_SKIN_FALLBACK
  try {
    const size = 256
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return HAND_SKIN_FALLBACK
    context.drawImage(image, 0, 0, size, size)
    const data = context.getImageData(0, 0, size, size).data
    const samples: Array<[number, number, number]> = []
    const p = new THREE.Vector3()
    const n = new THREE.Vector3()
    const turn = new THREE.Matrix3().setFromMatrix4(source.toHand)
    for (let vertex = 0; vertex < source.position.length / 3; vertex += 1) {
      if (source.crease[vertex * 2 + 1]! > 0.5) continue
      p.fromArray(source.position, vertex * 3).applyMatrix4(source.toHand)
      if (p.z < -0.085 || p.z > -0.025) continue
      // The back of the hand only (the hand frame's +Y): a dark hand's palm is much lighter.
      if (backOnly && n.fromArray(source.normal, vertex * 3).applyMatrix3(turn).normalize().y < 0.4) continue
      const u = source.uv[vertex * 2]!
      const v = source.uv[vertex * 2 + 1]!
      const x = Math.min(size - 1, Math.floor((u - Math.floor(u)) * size))
      const row = map.flipY ? 1 - (v - Math.floor(v)) : v - Math.floor(v)
      const y = Math.min(size - 1, Math.floor(row * size))
      const at = (y * size + x) * 4
      samples.push([data[at]! / 255, data[at + 1]! / 255, data[at + 2]! / 255])
    }
    if (samples.length < 8) return HAND_SKIN_FALLBACK
    // The middle half by brightness: no shadowed creases, no highlights.
    samples.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]))
    const middle = samples.slice(Math.floor(samples.length * 0.25), Math.ceil(samples.length * 0.75))
    const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4))
    const out: [number, number, number] = [0, 0, 0]
    for (const sample of middle) for (let channel = 0; channel < 3; channel += 1) out[channel] = out[channel]! + linear(sample[channel]!) / middle.length
    return out
  } catch {
    return HAND_SKIN_FALLBACK
  }
}

/**
 * The sleeve's hem on this arm: `hemZ` is where along the forearm (hand frame, m from the wrist
 * joint toward the elbow) the cloth begins, and `cloth` says per vertex how sure it is cloth
 * (0..1), both read from the body texture against this person's own skin (as the hand shader does).
 * Null when no hem is in view (bare forearms, or a texture that cannot be read).
 */
export interface SleeveHem { hemZ: number; cloth: Float32Array }
const sleeveCache = new WeakMap<RealisticHandSource, SleeveHem | null>()
/** Dev: the last measured arm's cloth share per 5 mm along the forearm (from 5 cm before the wrist). */
export const sleeveDebug: { bins: string; pale?: string } = { bins: '' }
/** The sleeve's rolled edge (m): how far the cloth at the hem stands out from the wrist, and over how much of the sleeve it eases back. */
export const SLEEVE_LIP = { out: 0.0034, width: 0.013, tuck: 0.0016, tuckWidth: 0.009, wave: 0.0016 }

/**
 * The hem as cloth: how far a vertex `d` metres up the sleeve from the hem stands out along its normal
 * (a rolled edge: full just inside the end, easing back up the sleeve, the wrist tucked in under it),
 * and how far the end itself wanders along the arm at this place round it (never a perfect circle).
 */
function getHemShape(cloth: number, d: number, x: number, y: number): { push: number; along: number } {
  const lip = SLEEVE_LIP
  const round = Math.atan2(y, x)
  const loose = 0.5 + 0.5 * Math.sin(round * 2 + 0.7) * Math.cos(round * 3 - 1.1)
  if (cloth > 0.5 && d > -0.003 && d < lip.width) {
    const k = Math.max(0, d) / lip.width
    const roll = Math.sqrt(Math.max(0, 1 - Math.pow(1 - Math.min(1, (Math.max(0, d) + 0.0012) / 0.004), 2)))
    return { push: lip.out * (0.72 + 0.5 * loose) * (0.55 + 0.45 * roll) * (1 - k * k * (3 - 2 * k)), along: lip.wave * (Math.sin(round * 3 + 0.4) * 0.6 + Math.sin(round * 5 + 2) * 0.4) * (1 - k) }
  }
  if (cloth <= 0.5 && d <= 0 && d > -lip.tuckWidth) return { push: -lip.tuck * (1 + d / lip.tuckWidth), along: 0 }
  return NO_HEM
}
const NO_HEM = { push: 0, along: 0 }
/** The strip of shirt cuff showing under the sleeve: its width (m) and colour (linear RGB). */
export const SHIRT_CUFF = { width: 0.015, color: [0.62, 0.62, 0.6] as [number, number, number] }
/**
 * The outfits worn over a shirt (a jacket or a cardigan): only these show a shirt cuff. A shirt or a
 * blouse is its own cuff; a hoodie or a track jacket ends in a knit band at the wrist.
 */
export const SHIRT_UNDER = new Set(['male-adult-03', 'male-adult-04', 'male-adult-12', 'business-male-05', 'female-adult-09'])
const outfitOf = new WeakMap<RealisticHandSource, string>()
/** Says whose arm a source is (firstPersonHands, before it makes the material): it decides the shirt cuff. */
export function setSleeveOutfit(source: RealisticHandSource, person: string) {
  outfitOf.set(source, person)
}

export function measureSleeve(source: RealisticHandSource): SleeveHem | null {
  if (sleeveCache.has(source)) return sleeveCache.get(source)!
  let result: SleeveHem | null = null
  const map = (source.material as THREE.MeshStandardMaterial).map
  const image = map?.image as CanvasImageSource | undefined
  if (map && image && source.uv && typeof document !== 'undefined') {
    try {
      const size = 256
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (context) {
        context.drawImage(image, 0, 0, size, size)
        const data = context.getImageData(0, 0, size, size).data
        const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4))
        const count = source.position.length / 3
        const cloth = new Float32Array(count)
        const z = new Float32Array(count)
        const p = new THREE.Vector3()
        const bins = new Array(52).fill(0).map(() => [0, 0])
        // Each vertex's colour as hue (red and green shares) and log brightness.
        const colourAt = (vertex: number): [number, number, number] => {
          const u = source.uv![vertex * 2]!
          const v = source.uv![vertex * 2 + 1]!
          const x = Math.min(size - 1, Math.floor((u - Math.floor(u)) * size))
          const row = map.flipY ? 1 - (v - Math.floor(v)) : v - Math.floor(v)
          const y = Math.min(size - 1, Math.floor(row * size))
          const at = (y * size + x) * 4
          const r = linear(data[at]! / 255)
          const g = linear(data[at + 1]! / 255)
          const b = linear(data[at + 2]! / 255)
          const sum = Math.max(r + g + b, 0.003)
          return [r / sum, g / sum, Math.log(sum)]
        }
        // This hand's own skin, back and palm (a dark hand's palm is much lighter than its back).
        const skin: Array<[number, number, number]> = []
        for (let vertex = 0; vertex < count; vertex += 1) {
          p.fromArray(source.position, vertex * 3).applyMatrix4(source.toHand)
          z[vertex] = p.z
          if (p.z > -0.085 && p.z < -0.045 && vertex % 2 === 0) skin.push(colourAt(vertex))
        }
        for (let vertex = 0; vertex < count; vertex += 1) {
          if (z[vertex]! < -0.05 || z[vertex]! > 0.21) continue
          const [cr, cg, cl] = colourAt(vertex)
          // Cloth: far from every skin colour on the hand, by hue and by brightness ratio.
          let d = Infinity
          for (const [sr, sg, sl] of skin) d = Math.min(d, Math.hypot(cr - sr, cg - sg) * 6 + Math.abs(cl - sl) * 0.5)
          const k = Math.min(1, Math.max(0, (d - 0.12) / 0.18))
          cloth[vertex] = k * k * (3 - 2 * k)
          const bin = Math.floor((z[vertex]! + 0.05) / 0.005)
          if (bin >= 0 && bin < bins.length) {
            bins[bin]![0] += cloth[vertex]! > 0.5 ? 1 : 0
            bins[bin]![1] += 1
          }
        }
        sleeveDebug.bins = bins.map(([c, n]) => (n ? Math.round((c / n) * 9) : '-')).join('')
        // The hem: the first place up the forearm where most of the way round is cloth, and stays cloth.
        // (Bins with too few vertices to say are skipped: the mesh is coarse up the forearm.)
        const known = bins.map((bin, at) => ({ at, share: bin[1]! >= 3 ? bin[0]! / bin[1]! : -1 })).filter(bin => bin.share >= 0)
        for (let k = 0; k + 2 < known.length; k += 1) {
          if (known[k]!.share > 0.5 && known[k + 1]!.share > 0.5 && known[k + 2]!.share > 0.5) {
            // From where the cloth takes over in that bin (its share of it).
            const hemZ = known[k]!.at * 0.005 - 0.05 + 0.005 * (1 - known[k]!.share)
            if (hemZ > -0.045 && hemZ < 0.16) result = { hemZ, cloth }
            break
          }
        }
      }
    } catch {
      result = null
    }
  }
  sleeveCache.set(source, result)
  return result
}

/** Adds the hand detail pass to a material already in the shared avatar look (its own program: the avatars stay untouched). */
function applyHandDetail(material: THREE.MeshStandardMaterial, source: RealisticHandSource) {
  const avatarLook = material.onBeforeCompile
  const skinRef = { value: new THREE.Vector3().fromArray(measureHandSkin(source)) }
  const backRef = { value: new THREE.Vector3().fromArray(measureHandSkin(source, true)) }
  // Only a hand whose palm is much lighter than its back has the palm's colour running onto the back.
  const paleFix = { value: getPalePalmFix(skinRef.value, backRef.value) }
  sleeveDebug.pale = `${paleFix.value.toFixed(2)} skin ${skinRef.value.toArray().map(v => v.toFixed(3))} back ${backRef.value.toArray().map(v => v.toFixed(3))}`
  material.userData.handSkinRef = skinRef.value
  const sleeve = measureSleeve(source)
  // (A sleeve that reaches over the back of the hand leaves no room for a shirt cuff.)
  const hemZ = { value: sleeve && sleeve.hemZ > -0.014 && SHIRT_UNDER.has(outfitOf.get(source) ?? '') ? sleeve.hemZ : -1 }
  const clothHem = { value: sleeve ? sleeve.hemZ : -1 }
  const shirt = { value: new THREE.Vector3().fromArray(SHIRT_CUFF.color) }
  material.userData.hemZ = hemZ
  material.onBeforeCompile = (shader, renderer) => {
    avatarLook.call(material, shader, renderer)
    shader.uniforms.uHandSkinRef = skinRef
    shader.uniforms.uHandBackRef = backRef
    shader.uniforms.uPaleFix = paleFix
    shader.uniforms.uHemZ = hemZ
    shader.uniforms.uShirtCuff = shirt
    shader.uniforms.uClothHem = clothHem
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${HAND_DETAIL_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${HAND_DETAIL_VERTEX}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${HAND_DETAIL_FRAGMENT_PARS}\nfloat handOpen = 1.0;\nfloat handSkin = 0.0;\nfloat handCloth = 0.0;`)
      .replace('#include <emissivemap_fragment>', `${HAND_DETAIL_FRAGMENT}\n#include <emissivemap_fragment>`)
      // Shut-in skin gets less of the room's fill and no sheen, not only a darker tone.
      // Light bleeding through thin skin: a warm red edge where the hand turns away from the eye.
      .replace('#include <opaque_fragment>', 'outgoingLight *= mix(0.72, 1.0, handOpen);\noutgoingLight += diffuseColor.rgb * vec3(0.62, 0.19, 0.08) * pow(1.0 - saturate(dot(normal, geometryViewDir)), 2.2) * handSkin * handOpen * 0.7;\noutgoingLight += (diffuseColor.rgb * 0.55 + vec3(0.0045, 0.0038, 0.0032)) * pow(1.0 - saturate(dot(normal, geometryViewDir)), 3.0) * handCloth * handOpen;\n#include <opaque_fragment>')
  }
  material.customProgramCacheKey = () => 'first-person-hand-realistic-v28'
  material.needsUpdate = true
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
  applyHandDetail(material, source)
  return material
}

/**
 * The hero's realistic hand, once loaded (firstPersonHands sets it): the glass
 * grip (firstPersonGripHand) builds its geometry from the same arm.
 */
export interface ActiveRealisticHand {
  person: string
  source: RealisticHandSource
  relaxed: HandPoseSpec
  /** The resting hands' baked occlusion (per vertex of the arm): the glass grip reuses it instead of baking again mid-game. */
  occlusion?: Float32Array
  /** The hands as drawn: their jointed geometry, what their rigs share, and their material. A punch's fist is one more hand on them, so it costs nothing to make. */
  geometry: THREE.BufferGeometry
  shape: HandRigShape
  material: THREE.MeshStandardMaterial
}

let activeHand: ActiveRealisticHand | null = null

export function setActiveRealisticHand(hand: ActiveRealisticHand | null) {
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
