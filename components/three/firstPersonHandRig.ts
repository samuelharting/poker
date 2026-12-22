import * as THREE from 'three'
import type { HandPoseSpec } from './firstPersonHandMesh'
import type { HandSite, RealisticHandSource } from './firstPersonHandRealistic'

/**
 * The hero's real hand as a jointed hand: sixteen joints (each finger's three, the thumb's three, the
 * wrist's forearm) driven straight from joint angles, on the graphics card's own skinning. It takes the
 * place of a stack of whole-hand morph shapes: fingers now turn about their knuckles on the way between
 * two shapes (a morph cut straight across and shrank them), each finger can move by itself, and the
 * wrist bends (see `aimForearm`), so a hand can cock and dip without the whole arm tipping with it.
 *
 * A shape is still a HandPoseSpec and shapes are still mixed by weight, but it is their angles that are
 * mixed. At a full weight the hand is exactly the shape buildRealisticHandGeometry would build.
 * Everything per frame is allocation-free.
 */

const ARM = 'Bip01_R_'
/** Forearm, upper arm, hand, then finger 1..4 (three joints each), then the thumb. */
export const HAND_JOINTS: readonly string[] = [
  `${ARM}Forearm`, `${ARM}UpperArm`, `${ARM}Hand`,
  ...[1, 2, 3, 4].flatMap(finger => [`${ARM}Finger${finger}`, `${ARM}Finger${finger}1`, `${ARM}Finger${finger}2`]),
  `${ARM}Finger0`, `${ARM}Finger01`, `${ARM}Finger02`,
]
const FOREARM = 0
const UPPER = 1
const HAND = 2
const FINGER = 3
const THUMB = 15
const COUNT = HAND_JOINTS.length

/** The angles of one shape, flat: 12 curls (finger by finger), 4 spreads, 3 thumb yaws, 3 thumb curls. */
export const HAND_ANGLES = 22
export const ANGLE = { curl: 0, spread: 12, thumbYaw: 16, thumbCurl: 19 } as const

export function flattenHandSpec(spec: HandPoseSpec): Float32Array {
  const out = new Float32Array(HAND_ANGLES)
  for (let finger = 0; finger < 4; finger += 1) {
    for (let joint = 0; joint < 3; joint += 1) out[finger * 3 + joint] = spec.curls[finger]?.[joint] ?? 0
    out[ANGLE.spread + finger] = spec.spreads[finger] ?? 0
  }
  for (let joint = 0; joint < 3; joint += 1) {
    out[ANGLE.thumbYaw + joint] = spec.thumb.yaw[joint] ?? 0
    out[ANGLE.thumbCurl + joint] = spec.thumb.curl[joint] ?? 0
  }
  return out
}

/** What both hands of one person share: the joints' places and the shapes. */
export interface HandRigShape {
  /** Joints in the hand's frame (wrist at the origin), bind pose. */
  joints: THREE.Vector3[]
  /** The arm laid straight back along +Z (constant): forearm and upper arm. */
  forearm: THREE.Quaternion
  upper: { q: THREE.Quaternion; t: THREE.Vector3 }
  /** The angles the bind thumb and fan are measured from. */
  relaxed: Float32Array
  /** The shapes: the resting one, then the others in morph-slot order (their weights drive them). */
  shapes: Float32Array[]
  /** Skin sites (mean of the vertices a joint carries), bind pose. */
  sites: Record<Exclude<HandSite, 'between'>, { joint: number; at: THREE.Vector3 }>
}

const SITE_JOINTS: Record<Exclude<HandSite, 'between'>, number> = { palm: HAND, indexMid: FINGER + 1, middleMid: FINGER + 4, indexTip: FINGER + 2, thumbTip: THUMB + 2, middleTip: FINGER + 5, ringTip: FINGER + 8, littleTip: FINGER + 11 }

/** One drawn hand's own state. */
export interface HandRig {
  shape: HandRigShape
  /** Shape weights (the mesh's morphTargetInfluences: the pose code writes them, as it does a morph's). */
  weights: number[]
  /** Angles added on top of the mix (rad): idle finger life, a tap, a riffle. Cleared by whoever sets it. */
  extra: Float32Array
  /** The angles as drawn: each finger chases the mix a hair behind the one before it (`settle`). */
  angles: Float32Array
  fresh: boolean
  /** Which way the forearm runs from the wrist (the hand's frame, unit; +Z = straight back). */
  forearm: THREE.Vector3
  q: THREE.Quaternion[]
  t: THREE.Vector3[]
}

/** A skeleton whose matrices the rig writes itself (no bone objects to walk every frame). */
class DirectSkeleton extends THREE.Skeleton {
  override update() {
    if (this.boneTexture) this.boneTexture.needsUpdate = true
  }
}

export function createDirectSkeleton(): THREE.Skeleton {
  const bones = Array.from({ length: COUNT }, () => new THREE.Bone())
  const skeleton = new DirectSkeleton(bones, bones.map(() => new THREE.Matrix4()))
  resetSkeleton(skeleton)
  return skeleton
}

/** Every joint still (what an unjointed geometry is drawn with). */
export function resetSkeleton(skeleton: THREE.Skeleton) {
  const matrices = skeleton.boneMatrices!
  matrices.fill(0)
  for (let joint = 0; joint < COUNT; joint += 1) for (let axis = 0; axis < 4; axis += 1) matrices[joint * 16 + axis * 5] = 1
}

/** Gives an unjointed geometry (the drawn fallback hand) the attributes a skinned draw needs: all of it on one still joint. */
export function addStillSkin(geometry: THREE.BufferGeometry) {
  const count = geometry.getAttribute('position').count
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(count * 4), 4))
  const weights = new Uint8Array(count * 4)
  for (let vertex = 0; vertex < count; vertex += 1) weights[vertex * 4] = 255
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true))
  geometry.setAttribute('handRest', geometry.getAttribute('position'))
}

export function createHandRigShape(source: RealisticHandSource, shapes: readonly HandPoseSpec[], relaxed: HandPoseSpec): HandRigShape {
  const joints = HAND_JOINTS.map(name => new THREE.Vector3().setFromMatrixPosition(source.bind[source.boneIndex.get(name)!]!).applyMatrix4(source.toHand))
  const back = new THREE.Vector3(0, 0, 1)
  const forearm = new THREE.Quaternion().setFromUnitVectors(joints[FOREARM]!.clone().normalize(), back)
  const elbow = joints[FOREARM]!.clone().applyQuaternion(forearm)
  const shoulder = joints[UPPER]!.clone().applyQuaternion(forearm)
  const straighten = new THREE.Quaternion().setFromUnitVectors(shoulder.sub(elbow).normalize(), back)
  const upper = { q: straighten.clone().multiply(forearm), t: elbow.clone().sub(elbow.clone().applyQuaternion(straighten)) }
  const map = new Map(HAND_JOINTS.map((name, joint) => [source.boneIndex.get(name)!, joint]))
  const sums = HAND_JOINTS.map(() => ({ at: new THREE.Vector3(), n: 0 }))
  const v = new THREE.Vector3()
  for (let vertex = 0; vertex < source.position.length / 3; vertex += 1) {
    let best = -1
    let weight = 0
    for (let slot = 0; slot < 4; slot += 1) {
      const w = source.skinWeight[vertex * 4 + slot]!
      if (w > weight) { weight = w; best = source.skinIndex[vertex * 4 + slot]! }
    }
    const joint = map.get(best)
    if (joint === undefined || weight < 0.5) continue
    sums[joint]!.at.add(v.fromArray(source.position, vertex * 3).applyMatrix4(source.toHand))
    sums[joint]!.n += 1
  }
  const sites = {} as HandRigShape['sites']
  for (const [site, joint] of Object.entries(SITE_JOINTS) as Array<[Exclude<HandSite, 'between'>, number]>) {
    const sum = sums[joint]!
    sites[site] = { joint, at: sum.n ? sum.at.clone().divideScalar(sum.n) : joints[joint]!.clone() }
  }
  return { joints, forearm, upper, relaxed: flattenHandSpec(relaxed), shapes: shapes.map(flattenHandSpec), sites }
}

export function createHandRig(shape: HandRigShape): HandRig {
  return {
    shape,
    weights: shape.shapes.slice(1).map(() => 0),
    extra: new Float32Array(HAND_ANGLES),
    angles: new Float32Array(HAND_ANGLES),
    fresh: true,
    forearm: new THREE.Vector3(0, 0, 1),
    q: HAND_JOINTS.map(() => new THREE.Quaternion()),
    t: HAND_JOINTS.map(() => new THREE.Vector3()),
  }
}

const Y_AXIS = new THREE.Vector3(0, 1, 0)
const Z_AXIS = new THREE.Vector3(0, 0, 1)
const turn = new THREE.Quaternion()
const at = new THREE.Vector3()
const before = new THREE.Vector3()
const after = new THREE.Vector3()
const axis = new THREE.Vector3()
const cross = new THREE.Vector3()
const fresh = new THREE.Vector3()
const tip = new THREE.Vector3()

const placed = (rig: HandRig, joint: number, out: THREE.Vector3) => out.copy(rig.shape.joints[joint]!).applyQuaternion(rig.q[joint]!).add(rig.t[joint]!)

/** Turns joints `first`..`last` (a run of one digit) about `pivot`. */
function turnRun(rig: HandRig, first: number, last: number, pivot: THREE.Vector3, by: THREE.Quaternion) {
  for (let joint = first; joint <= last; joint += 1) {
    rig.q[joint]!.premultiply(by)
    rig.t[joint]!.sub(pivot).applyQuaternion(by).add(pivot)
  }
}

/** How far behind the hand each digit settles (s: index, middle, ring, little, thumb): the fingers close one after another, never as one plate. */
const DIGIT_LAG = [0.014, 0.022, 0.032, 0.042, 0.018]
const digitOf = (angle: number) => (angle < 12 ? Math.floor(angle / 3) : angle < 16 ? angle - 12 : 4)

/**
 * Mixes the shapes by their weights into the drawn angles. `dt` lets each finger settle a hair after
 * the one before it; `snap` (or the first call) takes the mix straight.
 */
export function mixHandAngles(rig: HandRig, dt: number, snap: boolean) {
  const { shapes } = rig.shape
  const base = shapes[0]!
  for (let index = 0; index < HAND_ANGLES; index += 1) {
    let value = base[index]!
    for (let shape = 1; shape < shapes.length; shape += 1) {
      const weight = rig.weights[shape - 1]!
      if (weight) value += weight * (shapes[shape]![index]! - base[index]!)
    }
    value += rig.extra[index]!
    rig.angles[index] = snap || rig.fresh ? value : rig.angles[index]! + (value - rig.angles[index]!) * (1 - Math.exp(-dt / DIGIT_LAG[digitOf(index)]!))
  }
  rig.fresh = false
}

/** The sleeve above the elbow is drawn out this much further (m): a hand reaching right over the table still has its arm run out of the view, never its cut end in it. */
const ARM_RUN = 0.2

/** Works the joints out from the drawn angles and the forearm's direction, and writes the skeleton's matrices. */
export function poseHandRig(rig: HandRig, skeleton: THREE.Skeleton) {
  const { shape, q, t, angles } = rig
  for (let joint = HAND; joint < COUNT; joint += 1) {
    q[joint]!.identity()
    t[joint]!.set(0, 0, 0)
  }
  // The arm: straight back from the wrist, then swung at the wrist.
  turn.setFromUnitVectors(Z_AXIS, rig.forearm)
  q[FOREARM]!.copy(shape.forearm).premultiply(turn)
  t[FOREARM]!.set(0, 0, 0)
  q[UPPER]!.copy(shape.upper.q).premultiply(turn)
  t[UPPER]!.copy(shape.upper.t).applyQuaternion(turn).addScaledVector(rig.forearm, ARM_RUN)

  for (let finger = 0; finger < 4; finger += 1) {
    const first = FINGER + finger * 3
    const last = first + 2
    const spread = angles[ANGLE.spread + finger]! - shape.relaxed[ANGLE.spread + finger]!
    if (spread) turnRun(rig, first, last, shape.joints[first]!, turn.setFromAxisAngle(Y_AXIS, spread))
    for (let joint = 0; joint < 3; joint += 1) {
      placed(rig, first + joint, at)
      if (joint === 0) before.copy(at)
      else before.copy(at).sub(placed(rig, first + joint - 1, cross))
      if (joint < 2) placed(rig, first + joint + 1, after)
      else {
        tip.copy(shape.joints[last]!).addScaledVector(cross.subVectors(shape.joints[last]!, shape.joints[last - 1]!), 0.9)
        after.copy(tip).applyQuaternion(q[last]!).add(t[last]!)
      }
      after.sub(at).normalize()
      before.normalize()
      // One bend axis per finger, across it, fixed through the curl.
      if (joint === 0) axis.crossVectors(after, Y_AXIS).normalize()
      if (axis.lengthSq() < 0.5) break
      const current = -Math.atan2(axis.dot(cross.crossVectors(before, after)), before.dot(after))
      turnRun(rig, first + joint, last, at, turn.setFromAxisAngle(axis, current - angles[finger * 3 + joint]!))
    }
  }

  let haveAxis = false
  for (let joint = 0; joint < 3; joint += 1) {
    placed(rig, THUMB + joint, at)
    const yaw = angles[ANGLE.thumbYaw + joint]! - shape.relaxed[ANGLE.thumbYaw + joint]!
    if (yaw) turnRun(rig, THUMB + joint, THUMB + 2, at, turn.setFromAxisAngle(Y_AXIS, yaw))
    if (joint < 2) placed(rig, THUMB + joint + 1, after).sub(at)
    else after.copy(at).sub(placed(rig, THUMB + 1, cross))
    after.normalize()
    fresh.crossVectors(after, Y_AXIS)
    if (fresh.lengthSq() > 0.04 || !haveAxis) axis.copy(fresh).normalize()
    haveAxis = true
    const curl = angles[ANGLE.thumbCurl + joint]! - shape.relaxed[ANGLE.thumbCurl + joint]!
    if (curl && axis.lengthSq() > 0.5) turnRun(rig, THUMB + joint, THUMB + 2, at, turn.setFromAxisAngle(axis, -curl))
  }

  const out = skeleton.boneMatrices!
  for (let joint = 0; joint < COUNT; joint += 1) {
    const { x, y, z, w } = q[joint]!
    const o = joint * 16
    out[o] = 1 - 2 * (y * y + z * z)
    out[o + 1] = 2 * (x * y + w * z)
    out[o + 2] = 2 * (x * z - w * y)
    out[o + 4] = 2 * (x * y - w * z)
    out[o + 5] = 1 - 2 * (x * x + z * z)
    out[o + 6] = 2 * (y * z + w * x)
    out[o + 8] = 2 * (x * z + w * y)
    out[o + 9] = 2 * (y * z - w * x)
    out[o + 10] = 1 - 2 * (x * x + y * y)
    out[o + 12] = t[joint]!.x
    out[o + 13] = t[joint]!.y
    out[o + 14] = t[joint]!.z
  }
}

/** A skin site in the hand mesh's own space, as posed. */
export function getRigSite(rig: HandRig, site: HandSite, out: THREE.Vector3): THREE.Vector3 {
  if (site === 'between') {
    getRigSite(rig, 'middleMid', tip)
    fresh.copy(tip)
    return getRigSite(rig, 'indexMid', out).add(fresh).multiplyScalar(0.5)
  }
  const { joint, at: place } = rig.shape.sites[site]
  return out.copy(place).applyQuaternion(rig.q[joint]!).add(rig.t[joint]!)
}

/** One vertex of a rigged geometry in the hand mesh's own space, as posed (the seating on the rail). */
export function skinVertex(geometry: THREE.BufferGeometry, matrices: ArrayLike<number>, vertex: number, out: THREE.Vector3): THREE.Vector3 {
  const position = geometry.getAttribute('position').array
  const joints = geometry.getAttribute('skinIndex').array
  const weights = geometry.getAttribute('skinWeight').array
  const x = position[vertex * 3]!
  const y = position[vertex * 3 + 1]!
  const z = position[vertex * 3 + 2]!
  let ox = 0
  let oy = 0
  let oz = 0
  for (let slot = vertex * 4; slot < vertex * 4 + 4; slot += 1) {
    const w = weights[slot]!
    if (!w) continue
    const m = joints[slot]! * 16
    ox += w * (matrices[m]! * x + matrices[m + 4]! * y + matrices[m + 8]! * z + matrices[m + 12]!)
    oy += w * (matrices[m + 1]! * x + matrices[m + 5]! * y + matrices[m + 9]! * z + matrices[m + 13]!)
    oz += w * (matrices[m + 2]! * x + matrices[m + 6]! * y + matrices[m + 10]! * z + matrices[m + 14]!)
  }
  return out.set(ox, oy, oz)
}

/** The most the wrist bends (rad): past it the skin of the wrist folds. */
export const WRIST_BEND_MAX = 0.75

/**
 * Points the forearm (the hand's frame) from the wrist toward an elbow, `weight` of the way, never
 * bending the wrist past WRIST_BEND_MAX. `elbow` is in the hand's own frame, from the wrist.
 */
export function aimForearm(rig: HandRig, elbow: THREE.Vector3, weight: number) {
  const length = elbow.length()
  if (length < 1e-4 || weight <= 0) {
    rig.forearm.set(0, 0, 1)
    return
  }
  after.copy(elbow).divideScalar(length)
  const bend = Math.acos(Math.min(1, Math.max(-1, after.z)))
  if (bend < 1e-4) {
    rig.forearm.set(0, 0, 1)
    return
  }
  // (A soft limit: it eases into the stop.)
  const limited = WRIST_BEND_MAX * Math.tanh(bend / WRIST_BEND_MAX) * Math.min(1, weight)
  const side = Math.hypot(after.x, after.y) || 1
  rig.forearm.set((after.x / side) * Math.sin(limited), (after.y / side) * Math.sin(limited), Math.cos(limited))
}
