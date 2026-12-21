import * as THREE from 'three'

/**
 * Seated legs for the realistic (Rocketbox, Biped-boned) avatars.
 *
 * The Biped thigh and calf bones run along their own local X, so the old fixed
 * "rotate about x" seat offsets twisted the shins about their length and swung
 * them out sideways (white shoes sticking out under the table). Here each leg is
 * aimed by direction instead, which does not depend on the bones' local axes:
 * a two-bone solve puts the ankle where the foot rests on the front of the bar
 * stool's brass foot ring (heel or arch on the ring), the knee forward (the thigh
 * slopes down a little under the table apron), then the foot is pitched toes-down.
 *
 * Everything is worked out in the seat root's space (-Z faces the table) and
 * written as Euler offsets through `applyOffset`, so the seat's usual
 * restore-before-mixer pass undoes it each frame.
 */

export interface SeatedLegContext {
  /** The seat root (seat space). */
  root: THREE.Object3D
  /** The chair group (its local space holds the stretcher). */
  chair: THREE.Object3D
  bones: ReadonlyMap<string, THREE.Bone>
  applyOffset: (bone: THREE.Bone | undefined, x: number, y: number, z: number) => void
}

/** True for rigs this solver can drive (Biped feet under the calves). */
export function hasSeatedLegRig(bones: ReadonlyMap<string, THREE.Bone>): boolean {
  return bones.has('Bip01_R_Foot') && bones.has('Bip01_L_Foot') && bones.has('UpperLegR') && bones.has('LowerLegR')
}

/**
 * The stool's brass foot ring (chair-group space, tableArt createStylizedChair): an ellipse
 * round the legs at this height, centred at z FOOT_RING_Z, half sizes RX (across) and RZ.
 */
export const FOOT_RING_Y = -1.25
export const FOOT_RING_Z = 0.13
export const FOOT_RING_RX = 0.52
export const FOOT_RING_RZ = 0.43
const FOOT_RING_TUBE = 0.022
/** The ankle sits this far above the ring's top and this far behind its front edge (negative: in front, the heel hooked against the ring). */
export const ANKLE_OVER_RING = 0.12
export const ANKLE_BEHIND_RING = -0.02

/** The front edge of the foot ring at `x` (chair space). */
export function getFootRingFrontZ(x: number): number {
  const t = Math.min(0.95, Math.abs(x) / FOOT_RING_RX)
  return FOOT_RING_Z - FOOT_RING_RZ * Math.sqrt(1 - t * t)
}

export interface SeatedLegStyle {
  /** Per foot [R, L]: extra height over the ring (one heel hooked, the other foot on its ball). */
  lift: [number, number]
  /** Per foot [R, L]: how far forward (-z) of the resting spot the ankle sits. */
  ahead: [number, number]
  /** Per foot [R, L]: toes-down pitch of the foot (radians; 0 is a level sole). */
  pitch: [number, number]
  /** Feet apart: extra outward offset of each foot (seat units). */
  spread: number
}

/** Small per-seat variation from a 0..1 seed, so the table never looks cloned. */
export function getSeatedLegStyle(seed: number): SeatedLegStyle {
  const a = fract(seed * 7.31 + 0.13)
  const b = fract(seed * 13.7 + 0.41)
  const c = fract(seed * 3.97 + 0.77)
  const highRight = a < 0.5
  const high = 0.05 + 0.06 * b
  return {
    lift: highRight ? [high, 0] : [0, high],
    ahead: highRight ? [0.02, 0.05 + 0.05 * c] : [0.05 + 0.05 * c, 0.02],
    pitch: highRight ? [0.32 + 0.12 * c, 0.14 + 0.1 * b] : [0.14 + 0.1 * b, 0.32 + 0.12 * c],
    spread: 0.02 + 0.05 * c,
  }
}

function fract(v: number) {
  return v - Math.floor(v)
}

const hip = new THREE.Vector3()
const knee = new THREE.Vector3()
const ankle = new THREE.Vector3()
const toe = new THREE.Vector3()
const goalAnkle = new THREE.Vector3()
const goalKnee = new THREE.Vector3()
const ball = new THREE.Vector3()
const axis = new THREE.Vector3()
const pole = new THREE.Vector3()
const from = new THREE.Vector3()
const to = new THREE.Vector3()
const fwd = new THREE.Vector3()
const swing = new THREE.Quaternion()
const worldQ = new THREE.Quaternion()
const parentQ = new THREE.Quaternion()
const localQ = new THREE.Quaternion()
const identity = new THREE.Quaternion()
const euler = new THREE.Euler()
const rootQ = new THREE.Quaternion()

const rootInverse = new THREE.Matrix4()
const chairInverse = new THREE.Matrix4()
const rootQInverse = new THREE.Quaternion()
const unusedPosition = new THREE.Vector3()
const unusedScale = new THREE.Vector3()

// World matrices are read as they stand: solveSeatedLegs brings each leg's chain up to date once
// and aimBone everything below the bone it turned. (getWorldPosition and getWorldQuaternion walk
// the whole chain again on every call: a few hundred matrix products per player per frame.)
function seatPoint(object: THREE.Object3D, out: THREE.Vector3) {
  return out.setFromMatrixPosition(object.matrixWorld).applyMatrix4(rootInverse)
}

/**
 * Turns `bone` (blended by `weight`) so its child joint moves from `fromDir` to
 * `toDir` (both seat space), and writes the change as an Euler offset.
 */
function aimBone(ctx: SeatedLegContext, bone: THREE.Bone, fromDir: THREE.Vector3, toDir: THREE.Vector3, weight: number) {
  if (fromDir.lengthSq() < 1e-10 || toDir.lengthSq() < 1e-10) return
  // The swing in seat space, carried to world space.
  swing.setFromUnitVectors(from.copy(fromDir).normalize(), to.copy(toDir).normalize())
  swing.premultiply(rootQ).multiply(rootQInverse)
  if (weight < 0.999) swing.slerp(identity, 1 - weight)
  // New world rotation, then the bone's local one.
  bone.matrixWorld.decompose(unusedPosition, worldQ, unusedScale)
  worldQ.premultiply(swing)
  const parent = bone.parent
  if (parent) parent.matrixWorld.decompose(unusedPosition, parentQ, unusedScale)
  else parentQ.identity()
  localQ.copy(parentQ).invert().multiply(worldQ)
  euler.setFromQuaternion(localQ, bone.rotation.order)
  let dx = euler.x - bone.rotation.x
  let dy = euler.y - bone.rotation.y
  let dz = euler.z - bone.rotation.z
  // Same rotation, shortest way round.
  dx = Math.atan2(Math.sin(dx), Math.cos(dx))
  dy = Math.atan2(Math.sin(dy), Math.cos(dy))
  dz = Math.atan2(Math.sin(dz), Math.cos(dz))
  ctx.applyOffset(bone, dx, dy, dz)
  bone.updateMatrixWorld(true)
}

/**
 * Seats both legs: thighs forward and down, knees bent, shins down and a little
 * back to the stool's front bar, the balls of the feet resting on it.
 * `weight` 0..1 (1 = fully seated; the punch fades it out as they stand).
 */
export function solveSeatedLegs(ctx: SeatedLegContext, style: SeatedLegStyle, weight: number) {
  if (weight <= 0.001) return
  const { bones, root } = ctx
  root.updateWorldMatrix(true, false)
  ctx.chair.updateWorldMatrix(true, false)
  rootInverse.copy(root.matrixWorld).invert()
  chairInverse.copy(ctx.chair.matrixWorld).invert()
  root.matrixWorld.decompose(unusedPosition, rootQ, unusedScale)
  rootQInverse.copy(rootQ).invert()
  for (let i = 0; i < 2; i += 1) {
    const side = i === 0 ? 'R' : 'L'
    const out = i === 0 ? 1 : -1
    const thigh = bones.get(`UpperLeg${side}`)
    const calf = bones.get(`LowerLeg${side}`)
    const foot = bones.get(`Bip01_${side}_Foot`)
    const toes = bones.get(`Bip01_${side}_Toe0`)
    if (!thigh || !calf || !foot) continue
    foot.updateWorldMatrix(true, false)
    toes?.updateWorldMatrix(false, false)
    seatPoint(thigh, hip)
    seatPoint(calf, knee)
    seatPoint(foot, ankle)
    const thighLength = hip.distanceTo(knee)
    const shinLength = knee.distanceTo(ankle)

    // The ankle just over the front of the foot ring, under this hip (a little wider):
    // the heel or arch rests on the ring, the toes point forward and a little down.
    ball.copy(hip).setX(hip.x + out * style.spread)
    ball.applyMatrix4(root.matrixWorld).applyMatrix4(chairInverse)
    const ringX = ball.x
    goalAnkle.set(ringX, FOOT_RING_Y + FOOT_RING_TUBE + ANKLE_OVER_RING + style.lift[i]!, getFootRingFrontZ(ringX) + ANKLE_BEHIND_RING - style.ahead[i]!)
    goalAnkle.applyMatrix4(ctx.chair.matrixWorld).applyMatrix4(rootInverse)
    const pitch = style.pitch[i]!
    fwd.set(0, -Math.sin(pitch), -Math.cos(pitch))

    // Two-bone solve, knee forward.
    axis.subVectors(goalAnkle, hip)
    let reach = axis.length()
    const minReach = Math.abs(thighLength - shinLength) + 1e-3
    const maxReach = (thighLength + shinLength) * 0.999
    if (reach < 1e-6) continue
    axis.divideScalar(reach)
    reach = Math.min(maxReach, Math.max(minReach, reach))
    const along = (thighLength * thighLength - shinLength * shinLength + reach * reach) / (2 * reach)
    const lift = Math.sqrt(Math.max(0, thighLength * thighLength - along * along))
    // Knees forward and a touch outward.
    pole.set(out * 0.12, 0, -1)
    pole.addScaledVector(axis, -pole.dot(axis))
    if (pole.lengthSq() < 1e-8) pole.set(0, 0, -1)
    pole.normalize()
    goalKnee.copy(hip).addScaledVector(axis, along).addScaledVector(pole, lift)
    goalAnkle.copy(hip).addScaledVector(axis, reach)

    aimBone(ctx, thigh, from.subVectors(knee, hip).clone(), to.subVectors(goalKnee, hip).clone(), weight)
    // Re-read the moved knee and ankle, then aim the shin.
    seatPoint(calf, knee)
    seatPoint(foot, ankle)
    aimBone(ctx, calf, from.subVectors(ankle, knee).clone(), to.subVectors(goalAnkle, knee).clone(), weight)
    if (toes) {
      seatPoint(foot, ankle)
      seatPoint(toes, toe)
      const want = fwd.clone()
      // Toes splay out a little, like real feet.
      want.x += out * 0.12
      aimBone(ctx, foot, from.subVectors(toe, ankle).clone(), want, weight)
    }
  }
}
