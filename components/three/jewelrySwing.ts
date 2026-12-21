import * as THREE from 'three'
import {
  createSupportTracker,
  createSwingState,
  restSwing,
  stepSwing,
  trackSupport,
  type SupportTracker,
  type SwingState,
  type SwingTuning,
} from './secondarySpring'

/**
 * A piece of jewelry hung from a hinge (a chain from the back of the neck, a pendant from its
 * bail): it lags the torso. When the player leans in, shoves chips or jolts back, the piece keeps
 * going a moment, swings a little off the chest and settles. Gravity pulls it off the chest only
 * when the chest tips past where the piece rests on it.
 *
 * The hinge is a plain group (`pivot`) whose position is the hinge point in its parent's space and
 * whose quaternion is the swing: the piece's vertices ride it as a bling mount (consolidateBling),
 * so a swing costs no draw call, only one more joint in the set's bone texture.
 */
export interface JewelrySwing {
  pivot: THREE.Object3D
  /** Hinge axes in the parent's space: right, and forward (off the chest). */
  right: THREE.Vector3
  forward: THREE.Vector3
  /** Where the piece hangs to at rest (its weight), in the parent's space. */
  bob: THREE.Vector3
  /** Unit direction from the hinge to `bob` (parent space), and the swing's own axes about it. */
  hangDir: THREE.Vector3
  outDir: THREE.Vector3
  sideDir: THREE.Vector3
  /**
   * The length (parent units) a change of the support's speed is divided by to give the swing's
   * change of angular speed. The real length makes a free pendulum; longer swings less.
   */
  reach: number
  tuning: SwingTuning
  state: SwingState
  support: SupportTracker
  lastTime: number
}

export function createJewelrySwing(
  pivot: THREE.Object3D,
  right: THREE.Vector3,
  forward: THREE.Vector3,
  bob: THREE.Vector3,
  reach: number,
  tuning: SwingTuning
): JewelrySwing {
  const hangDir = bob.clone().sub(pivot.position)
  if (hangDir.lengthSq() < 1e-20) hangDir.copy(forward).cross(right)
  hangDir.normalize()
  // +out moves the weight along hangDir x right (off the chest); +side along forward x hangDir.
  const outDir = new THREE.Vector3().crossVectors(hangDir, right).normalize()
  const sideDir = new THREE.Vector3().crossVectors(forward, hangDir).normalize()
  return {
    pivot,
    right: right.clone().normalize(),
    forward: forward.clone().normalize(),
    bob: bob.clone(),
    hangDir,
    outDir,
    sideDir,
    reach,
    tuning,
    state: createSwingState(),
    support: createSupportTracker(),
    lastTime: Number.NaN,
  }
}

const bobWorld = new THREE.Vector3()
const kick = new THREE.Vector3()
const down = new THREE.Vector3()
const parentQuat = new THREE.Quaternion()
const parentScale = new THREE.Vector3()
const parentPos = new THREE.Vector3()
const outQuat = new THREE.Quaternion()
const sideQuat = new THREE.Quaternion()

/**
 * Steps the swing to `time` (seconds) and poses its pivot. Call once the parent's world matrix is
 * final for the frame. `gain` scales the drive (1 = as tuned). No allocation.
 */
export function updateJewelrySwing(swing: JewelrySwing, time: number, gain = 1) {
  const parent = swing.pivot.parent
  if (!parent) return
  const dt = Number.isFinite(swing.lastTime) ? time - swing.lastTime : 0
  swing.lastTime = time
  if (!(dt > 0)) return
  parent.matrixWorld.decompose(parentPos, parentQuat, parentScale)
  const scale = Math.max(1e-12, (Math.abs(parentScale.x) + Math.abs(parentScale.y) + Math.abs(parentScale.z)) / 3)
  bobWorld.copy(swing.bob).applyMatrix4(parent.matrixWorld)
  // A support that moves faster than ~70 reach-lengths a second has teleported (seat change, reload).
  const thrown = trackSupport(swing.support, bobWorld.x, bobWorld.y, bobWorld.z, dt, swing.reach * scale * 70)
  let kickOut = 0
  let kickSide = 0
  if (thrown) {
    // The support's change of speed, in the parent's own frame and units.
    parentQuat.invert()
    kick.set(swing.support.dvx, swing.support.dvy, swing.support.dvz).applyQuaternion(parentQuat).divideScalar(scale)
    const k = -gain / swing.reach
    kickOut = kick.dot(swing.outDir) * k
    kickSide = kick.dot(swing.sideDir) * k
  } else {
    parentQuat.invert()
  }
  // Gravity, in the parent's frame: past the dead zone the weight hangs off the chest.
  down.set(0, -1, 0).applyQuaternion(parentQuat)
  const along = down.dot(swing.hangDir)
  const tuning = swing.tuning
  const leanOut = Math.atan2(down.dot(swing.outDir), Math.max(0.2, along))
  const leanSide = Math.atan2(down.dot(swing.sideDir), Math.max(0.2, along))
  const goalOut = Math.max(0, leanOut - tuning.hangDeadZone) * tuning.hang
  const goalSide = Math.sign(leanSide) * Math.max(0, Math.abs(leanSide) - tuning.hangDeadZone) * tuning.hang
  const state = swing.state
  if (state.asleep && kickOut === 0 && kickSide === 0 &&
      Math.abs(goalOut - state.out) < 2e-4 && Math.abs(goalSide - state.side) < 2e-4) return
  stepSwing(state, tuning, dt, kickOut, kickSide, goalOut, goalSide)
  poseSwing(swing)
}

function poseSwing(swing: JewelrySwing) {
  outQuat.setFromAxisAngle(swing.right, -swing.state.out)
  sideQuat.setFromAxisAngle(swing.forward, swing.state.side)
  swing.pivot.quaternion.copy(outQuat).multiply(sideQuat)
}

/** Back to the modelled pose, still (reduced motion, low tiers). */
export function restJewelrySwing(swing: JewelrySwing) {
  restSwing(swing.state)
  swing.support.primed = false
  swing.lastTime = Number.NaN
  swing.pivot.quaternion.identity()
}

/** Is this swing in its modelled pose? */
export function isJewelrySwingAtRest(swing: JewelrySwing) {
  const q = swing.pivot.quaternion
  return q.x === 0 && q.y === 0 && q.z === 0 && q.w === 1
}
