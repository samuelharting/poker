/**
 * How the landing's live room is framed. The still picture (../stillPlacement.ts)
 * mirrors this so the live view fades in exactly over it; tests/landing-still.test.ts
 * keeps the two in step.
 */
import * as THREE from 'three'
import { FELT_TOP_Y } from '@/components/three/tableArt'
import { TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'
import { RESERVED, ROOM } from '../environment/roomLayout'

export interface Shot {
  position: THREE.Vector3
  lookAt: THREE.Vector3
  /** Vertical lens of the full (taller) virtual image; the screen is a window into it (setViewOffset). */
  fov: number
  fullHeight: number
  offsetY: number
}

/**
 * Points the frame must hold: every chair (top of the back and the seat, a
 * little outside its seat position) and the title sign. Wide screens also hold
 * the TV on the left wall.
 */
const FRAME_POINTS: readonly THREE.Vector3[] = (() => {
  const points: THREE.Vector3[] = []
  for (let seat = 1; seat <= 7; seat += 1) {
    const [x, , z] = TABLE_SEAT_POSITIONS[seat as 1 | 2 | 3 | 4 | 5 | 6 | 7]
    const out = 1 + 1.1 / Math.hypot(x, z)
    points.push(new THREE.Vector3(x * out, 1.55, z * out), new THREE.Vector3(x * out, -0.7, z * out))
  }
  const { x, y, w, h } = RESERVED.neon
  points.push(new THREE.Vector3(x - w / 2, y + h / 2 + 0.25, ROOM.backZ), new THREE.Vector3(x + w / 2, y + h / 2 + 0.25, ROOM.backZ))
  return points
})()
/** The hero's cards: kept above the page's bottom pill (CARDS_CLEAR_PX). */
const CARD_POINT = new THREE.Vector3(0.68, FELT_TOP_Y, 2.62)
const CARDS_CLEAR_PX = 150
const TV_POINTS: readonly THREE.Vector3[] = [
  new THREE.Vector3(RESERVED.tv.x - 2.0, RESERVED.tv.y + 1.2, ROOM.backZ),
  new THREE.Vector3(RESERVED.tv.x - 2.0, RESERVED.tv.y - 1.2, ROOM.backZ),
]

const DESK_POSITION = new THREE.Vector3(0, 3.1, 8.6)
const DESK_LOOK = new THREE.Vector3(0, 1.0, -1.0)
/** Portrait phones: higher and further back, looking down over the near rail. */
const PHONE_POSITION = new THREE.Vector3(0, 7.15, 8.6)
const PHONE_LOOK = new THREE.Vector3(0, -0.6, -1.6)

const fitMatrix = new THREE.Matrix4()
const fitPoint = new THREE.Vector3()

/**
 * The whole table, centred, full width, with the title sign above: the pose
 * eases from a seat behind the near rail (landscape) to a higher view
 * (portrait). The frustum is fitted to the frame points (asymmetric
 * vertically, through a view offset), so every chair stays in frame and
 * clickable and the hole cards sit clear of the bottom pill.
 */
export function getShot(width: number, height: number, out: Shot): Shot {
  const aspect = width / Math.max(1, height)
  const t = THREE.MathUtils.clamp((1.35 - aspect) / 0.85, 0, 1)
  const eased = t * t * (3 - 2 * t)
  out.position.lerpVectors(DESK_POSITION, PHONE_POSITION, eased)
  out.lookAt.lerpVectors(DESK_LOOK, PHONE_LOOK, eased)
  fitMatrix.lookAt(out.position, out.lookAt, THREE.Object3D.DEFAULT_UP).setPosition(out.position).invert()
  let maxX = 0
  let top = -Infinity
  let bottom = Infinity
  const tangent = (point: THREE.Vector3) => {
    fitPoint.copy(point).applyMatrix4(fitMatrix)
    const depth = Math.max(0.5, -fitPoint.z)
    return { x: fitPoint.x / depth, y: fitPoint.y / depth }
  }
  const visit = (point: THREE.Vector3) => {
    const { x, y } = tangent(point)
    maxX = Math.max(maxX, Math.abs(x) * 1.04)
    top = Math.max(top, y)
    bottom = Math.min(bottom, y)
  }
  FRAME_POINTS.forEach(visit)
  if (aspect > 1.2) TV_POINTS.forEach(visit)
  top += 0.02
  bottom -= 0.02
  // The cards must sit CARDS_CLEAR_PX above the bottom edge.
  const card = tangent(CARD_POINT).y
  const margin = Math.min(0.3, CARDS_CLEAR_PX / Math.max(1, height))
  bottom = Math.min(bottom, (card - margin * top) / (1 - margin))
  // Wide enough for every chair: grow the span evenly when the width needs it.
  const needed = (2 * maxX) / aspect
  if (top - bottom < needed) {
    // Tall screens: the extra goes mostly below the table (floor), keeping the sign near the top.
    const grow = needed - (top - bottom)
    top += grow * 0.4
    bottom -= grow * 0.6
  }
  // scripts/capture-landing-still.mjs only: the wider window the still picture is shot through.
  const still = (globalThis as { __landingStill?: { top: number; bottom: number } }).__landingStill
  if (still) {
    top = still.top
    bottom = still.bottom
  }
  const half = Math.max(Math.abs(top), Math.abs(bottom))
  const span = top - bottom
  out.fov = THREE.MathUtils.clamp(2 * THREE.MathUtils.radToDeg(Math.atan(half)), 20, 110)
  out.fullHeight = Math.max(height, Math.round((height * 2 * half) / span))
  out.offsetY = Math.round(((half - top) / (2 * half)) * out.fullHeight)
  return out
}
