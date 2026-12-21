import * as THREE from 'three'
import type { AvatarAnchors, AvatarPose } from './avatarAnimator'
import { blendHandShape, copyHandTarget, createHandTarget, type HandTarget } from './avatarHands'
import { slapSwing, type SlapCue, type SlapSwing } from './companionSlap'

/**
 * A seated player's arm for the slap (companionSlap.ts): laid over whatever pose the animator made,
 * by the cue's own eased weight, the way the smoke break is. The arm solver does the rest.
 */

export interface SlapSeat {
  playerId: string
  isHero: boolean
  root: THREE.Object3D
  anchors: AvatarAnchors
  /** Own copy of the hand shape while the slap has it (the animator's is shared between frames). */
  slapHand?: HandTarget
}

const point = new THREE.Vector3()
const push = new THREE.Vector3()
const arm = new THREE.Vector3()
const fingers = new THREE.Vector3()
const turn = new THREE.Quaternion()
const across = new THREE.Vector3()
const upward = new THREE.Vector3()
const swing: SlapSwing = { back: 0, out: 0, up: 0, turn: 0 }
const outward = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)
/** Wrist to the middle of the palm, and the palm's thickness (seat units). */
const PALM_REACH = 0.125
const PALM_DEPTH = 0.03

export function applySlapPose(pose: AvatarPose, seat: SlapSeat, cue: SlapCue | null) {
  if (!cue || cue.hero || seat.isHero || cue.ownerId !== seat.playerId || cue.weight <= 0.001) return
  const { side, weight } = cue
  const scale = Math.max(1e-3, seat.root.scale.x)
  seat.root.updateWorldMatrix(true, false)
  seat.root.worldToLocal(point.copy(cue.point))
  push.copy(cue.push).applyQuaternion(seat.root.getWorldQuaternion(turn).invert()).normalize()
  const shoulder = side === 1 ? seat.anchors.shoulderR : seat.anchors.shoulderL
  arm.set(point.x - shoulder[0], point.y - shoulder[1], point.z - shoulder[2]).normalize()
  // Fingers carry on along the arm, tipped up, flat to what the palm meets.
  fingers.copy(arm).multiplyScalar(0.8)
  fingers.y += 0.5
  fingers.addScaledVector(push, -fingers.dot(push)).normalize()
  slapSwing(cue.since, swing)
  point.addScaledVector(fingers, -PALM_REACH / scale).addScaledVector(push, -(PALM_DEPTH + swing.back) / scale)
  // Out to his side and round (level, along her back), not straight at her.
  outward.crossVectors(push, UP).multiplyScalar(side).normalize()
  point.addScaledVector(outward, (swing.out * 0.62) / scale)
  point.y += swing.up / scale

  const hand = side === 1 ? pose.handR : pose.handL
  hand[0] += (point.x - hand[0]) * weight
  hand[1] += (point.y - hand[1]) * weight
  hand[2] += (point.z - hand[2]) * weight

  // Hand frame: yaw, pitch and roll of palm-down, fingers-at-the-table (see avatarBodyArms gestureFrame).
  const pitch = Math.asin(THREE.MathUtils.clamp(fingers.y, -1, 1))
  const yaw = Math.atan2(-fingers.x, -fingers.z)
  turn.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'))
  across.set(1, 0, 0).applyQuaternion(turn)
  upward.set(0, 1, 0).applyQuaternion(turn)
  const rolled = Math.atan2(push.dot(across), -push.dot(upward))
  const frame = side === 1 ? pose.frameR : pose.frameL
  const wanted = [1, side === 1 ? yaw : -yaw, pitch, side === 1 ? -rolled : rolled] as const
  if (frame[0]! < 0.02) for (let index = 1; index < 4; index += 1) frame[index] = wanted[index]!
  for (let index = 0; index < 4; index += 1) frame[index]! += (wanted[index]! - frame[index]!) * weight

  // An open hand, fingers together.
  const own = (seat.slapHand ??= createHandTarget())
  copyHandTarget(side === 1 ? pose.handShapeR : pose.handShapeL, own)
  blendHandShape(own, 'flat', weight)
  if (side === 1) {
    pose.handShapeR = own
    pose.fingerCurlR *= 1 - weight
  } else {
    pose.handShapeL = own
    pose.fingerCurlL *= 1 - weight
  }
  // His shoulders swing it: wound up, round, and on through; his head is already on her.
  pose.bones.Chest[1] -= side * (0.2 - 0.26 * swing.turn) * weight
  pose.bones.Torso[1] -= side * (0.1 - 0.12 * swing.turn) * weight
  pose.bones.Chest[2] -= side * 0.07 * weight
  pose.bones.Neck[1] -= side * 0.18 * weight
  pose.bones.Head[1] -= side * 0.34 * weight
}
