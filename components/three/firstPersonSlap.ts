import * as THREE from 'three'
import { HAND_MORPH } from './firstPersonHandMesh'
import { getHeroHandSite, type FirstPersonHands } from './firstPersonHands'
import { slapSwing, type SlapCue, type SlapSwing } from './companionSlap'

/**
 * The hero's own hand for the slap (companionSlap.ts). Call right after updateHeroHands: it moves the
 * already drawn hand over from wherever it was, by the cue's eased weight, and back. Only the hand
 * mesh is touched; the hands' own state, the cards and the camera are left alone.
 */
const point = new THREE.Vector3()
const push = new THREE.Vector3()
const along = new THREE.Vector3()
const elbow = new THREE.Vector3()
const backOfHand = new THREE.Vector3()
const across = new THREE.Vector3()
const toCamera = new THREE.Quaternion()
const turned = new THREE.Quaternion()
const basis = new THREE.Matrix4()
const palm = new THREE.Vector3()
const from = new THREE.Vector3()
const swing: SlapSwing = { back: 0, out: 0, up: 0, turn: 0 }

/** The forearm from the hand down (camera space): steeply from below and that side, so the palm meets her and the whole hand is in view. */
const ELBOW = { x: 0.2, y: -0.62, z: 0.42 }

export function applyHeroSlap(hands: FirstPersonHands, cue: SlapCue | null, camera: THREE.PerspectiveCamera) {
  if (!cue || !cue.hero || cue.weight <= 0.001 || !hands.root.visible) return
  const { side, weight } = cue
  const mesh = side === 1 ? hands.right : hands.left
  if (!mesh.visible) return
  camera.getWorldQuaternion(toCamera).invert()
  camera.worldToLocal(point.copy(cue.point))
  push.copy(cue.push).applyQuaternion(toCamera).normalize()
  slapSwing(cue.since, swing)
  point.addScaledVector(push, -swing.back * 0.8)
  // The elbow leads and moves less than the hand: the forearm whips round it.
  elbow.copy(point).add(from.set(ELBOW.x * side, ELBOW.y, ELBOW.z))
  elbow.x += side * swing.out * 0.4
  point.y += swing.up
  point.x += side * swing.out
  // On its way out and home it dips under the rail, in front of her: it never crosses her.
  point.y -= weight < 1 ? 1.1 * Math.sin(Math.PI * weight) : 0
  // The forearm comes up from low at his side to the hand; the palm faces the way it swings.
  along.subVectors(point, elbow).normalize()
  backOfHand.copy(push).negate().addScaledVector(along, push.dot(along)).normalize()
  across.crossVectors(backOfHand, from.copy(along).negate()).normalize()
  turned.setFromRotationMatrix(basis.makeBasis(across, backOfHand, from))
  mesh.quaternion.slerp(turned, weight)
  const influences = mesh.morphTargetInfluences
  if (influences) {
    for (let index = 0; index < influences.length; index += 1) {
      influences[index]! += ((index === HAND_MORPH.open ? 0.3 : 0) - influences[index]!) * weight
    }
  }
  // Put the palm, not the wrist, on the point.
  from.copy(mesh.position)
  mesh.position.copy(point)
  mesh.updateMatrix()
  if (getHeroHandSite(hands, side, 'palm', palm)) {
    camera.worldToLocal(palm)
    mesh.position.add(point).sub(palm)
  } else mesh.position.addScaledVector(along, -0.09)
  // (The palm's own thickness.)
  mesh.position.addScaledVector(push, -0.018)
  from.lerp(mesh.position, weight)
  mesh.position.copy(from)
  mesh.updateMatrixWorld(true)
  // Off the rail, its shadows there go with it.
  const index = side === 1 ? 0 : 1
  if (weight > 0.25) {
    if (hands.shadows[index]) hands.shadows[index]!.visible = false
    if (hands.casts[index]) hands.casts[index]!.visible = false
  }
}
