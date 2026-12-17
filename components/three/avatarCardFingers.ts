import * as THREE from 'three'
import type { CardHoldFingers, CardPoint } from './avatarCardHold'

/**
 * Reads where a seated avatar's fingertips are, relative to the resting centre of their hole cards
 * (seat space), for followFingers (avatarCardHold.ts): each hand's point is the mean of the index
 * and middle fingertip bones. Called by the room after the fingers are posed for the frame, and
 * only while the cards are asked to lift (it walks the finger bones' parent chains).
 */
const tipA = new THREE.Vector3()
const tipB = new THREE.Vector3()
const rightTip: CardPoint = { x: 0, y: 0, z: 0 }
const leftTip: CardPoint = { x: 0, y: 0, z: 0 }
const fingers: CardHoldFingers = { right: null, left: null }

function readHand(root: THREE.Object3D, bones: ReadonlyMap<string, THREE.Bone>, side: 'R' | 'L', rest: readonly [number, number, number], out: CardPoint): CardPoint | null {
  const index = bones.get(`Index4${side}`) ?? bones.get(`Index3${side}`)
  const middle = bones.get(`Middle4${side}`) ?? bones.get(`Middle3${side}`)
  if (!index || !middle) return null
  index.getWorldPosition(tipA)
  middle.getWorldPosition(tipB)
  tipA.add(tipB).multiplyScalar(0.5)
  root.worldToLocal(tipA)
  out.x = tipA.x - rest[0]
  out.y = tipA.y - rest[1]
  out.z = tipA.z - rest[2]
  return out
}

/** The seat's fingertips relative to its cards' resting centre `rest` (seat space), or null without a finger rig. */
export function measureCardFingers(root: THREE.Object3D, bones: ReadonlyMap<string, THREE.Bone>, rest: readonly [number, number, number]): CardHoldFingers | null {
  fingers.right = readHand(root, bones, 'R', rest, rightTip)
  fingers.left = readHand(root, bones, 'L', rest, leftTip)
  return fingers.right || fingers.left ? fingers : null
}
