/**
 * How an opponent's two hole cards move under their hands (seat space: -Z faces the table, +Y up,
 * the cards group centred on its resting spot on the felt).
 *
 * The cards stay on the felt, as real players keep them, and are only ever lifted the way a hand
 * lifts them:
 *  - a peek raises the near edge (the owner's side), hinged on the far edge, so the far edge stays
 *    on the felt instead of sinking into it;
 *  - a corner peek raises the near corner on one side, hinged on the far corner of the other side;
 *  - a tap lifts the near edge a little and lets it fall back (squaring by feel).
 * Whatever is asked for, the lift is scaled so the lifted edge sits under the fingertips that are
 * really there (see followFingers): if the hand lags, the cards wait for it, and if the hand is
 * away the cards stay down. Nothing floats.
 *
 * The face of a card only ever tips toward its owner (up and back toward their chest), never
 * toward the table or the other seats: pitch is limited and the corner roll stays small (see the
 * peek-rule test in tests/three-avatar-card-hold.test.ts).
 */

/** One opponent hole card's long side (seat units): the room's HOLE_CARD_WIDTH 0.48 × 88/63. */
export const HOLE_CARD_LENGTH = 0.48 * 88 / 63
/** Half the width of the pair as dealt (cards at x ±0.17, 0.48 wide). */
export const HOLE_PAIR_HALF_WIDTH = 0.17 + 0.24
/**
 * The hinge sits just past the pair's far edge and outer side: each card lies turned a little
 * (yaw up to about 0.16), so its far corner reaches about 0.035 past the half length, and the pair
 * about 0.05 past its half width. Hinged any nearer, those corners dipped into the felt.
 */
export const HINGE_Z = -(HOLE_CARD_LENGTH / 2 + 0.035)
export const HINGE_X = HOLE_PAIR_HALF_WIDTH + 0.05
/** Where the hands hold the cards (relative to the pair's centre): each peeking hand, a corner, a tap. */
export const PEEK_GRIP_X = HOLE_PAIR_HALF_WIDTH * 0.45
export const CORNER_GRIP_X = HOLE_PAIR_HALF_WIDTH - 0.06
export const TAP_GRIP_X = 0.12
export const NEAR_GRIP_Z = HOLE_CARD_LENGTH / 2 - 0.04
/** The most the pair may pitch up (rad). Beyond this a side-on neighbour could glimpse a face. */
export const MAX_CARD_PITCH = 0.5
/** The most a corner may roll up (rad). */
export const MAX_CARD_ROLL = 0.14
/** A two-hand peek's pitch (rad). Near edge about 0.22 up. */
export const PEEK_PITCH = 0.34
/** A corner peek: pitch and roll at full lift (the near corner comes up about 0.1). */
export const CORNER_PITCH = 0.09
export const CORNER_ROLL = 0.1
/** A tap: how far the near edge pitches up at the top of each tap (rad). */
export const TAP_PITCH = 0.12
/** How far the lifted edge sits under the fingertip bone (the finger's own thickness). */
export const FINGER_PAD = 0.018

export interface HoleCardsLift {
  /** Near edge up (rad), hinged on the far edge. */
  pitch: number
  /** Corner up (rad): positive raises the seat's +x side, hinged on the -x side (and vice versa). */
  roll: number
}

export interface HoleCardsPose {
  /** Offset of the cards group from its resting centre (seat units). */
  offset: [number, number, number]
  /** The group's rotation (XYZ Euler, rad). */
  rotation: [number, number, number]
}

/** A point or direction (seat units). */
export interface CardPoint {
  x: number
  y: number
  z: number
}

function clampLift(lift: HoleCardsLift) {
  clampedLift.roll = Math.max(-MAX_CARD_ROLL, Math.min(MAX_CARD_ROLL, lift.roll))
  // A rolled pair also tips its face sideways: the more roll, the less pitch it may have.
  clampedLift.pitch = Math.max(0, Math.min(MAX_CARD_PITCH - 2 * Math.abs(clampedLift.roll), lift.pitch))
  return clampedLift
}
const clampedLift: HoleCardsLift = { pitch: 0, roll: 0 }

/**
 * Turns (x, y, z) (relative to the resting centre) by the lift about its hinge: the far edge, at
 * the far corner opposite a raised corner. The rotation is Rx(-pitch) * Rz(roll), which is exactly
 * the XYZ Euler (-pitch, 0, roll).
 */
function turn(lift: HoleCardsLift, x: number, y: number, z: number, out: CardPoint): CardPoint {
  const a = -lift.pitch
  const ca = Math.cos(a)
  const sa = Math.sin(a)
  const cr = Math.cos(lift.roll)
  const sr = Math.sin(lift.roll)
  const px = lift.roll >= 0 ? -HINGE_X : HINGE_X
  const pz = HINGE_Z
  const vx = x - px
  const vy = y
  const vz = z - pz
  out.x = cr * vx - sr * vy + px
  out.y = ca * sr * vx + ca * cr * vy - sa * vz
  out.z = sa * sr * vx + sa * cr * vy + ca * vz + pz
  return out
}

const centre: CardPoint = { x: 0, y: 0, z: 0 }

/**
 * The cards group's offset and rotation for a lift, turning about the hinge so the far edge
 * (and the far corner opposite a raised corner) stays on the felt. Writes into `out`.
 */
export function getHoleCardsPose(lift: HoleCardsLift, out: HoleCardsPose): HoleCardsPose {
  const l = clampLift(lift)
  turn(l, 0, 0, 0, centre)
  out.offset[0] = centre.x
  out.offset[1] = centre.y
  out.offset[2] = centre.z
  out.rotation[0] = -l.pitch
  out.rotation[1] = 0
  out.rotation[2] = l.roll
  return out
}

/** Where a point of the resting pair (x, z on the felt, relative to its centre) is after a lift. */
export function getLiftedPoint(lift: HoleCardsLift, x: number, z: number, out: CardPoint): CardPoint {
  return turn(clampLift(lift), x, 0, z, out)
}

/** The face-down cards' face normal (the face looks at the felt at rest) after a lift. */
export function getLiftedFaceNormal(lift: HoleCardsLift, out: CardPoint): CardPoint {
  const l = clampLift(lift)
  const ca = Math.cos(-l.pitch)
  const sa = Math.sin(-l.pitch)
  const cr = Math.cos(l.roll)
  const sr = Math.sin(l.roll)
  out.x = sr
  out.y = -ca * cr
  out.z = -sa * cr
  return out
}

export interface CardHoldRequest {
  /** 0..1 two-hand peek (both hands on the near edge). */
  peek: number
  /** -1..1 one-hand corner peek: the sign is the side (+ the seat's +x, the right hand). */
  corner: number
  /** -1..1 the near edge tapped up off the felt: the sign is the hand (+ the right). */
  tap: number
}

/** The lift the animator asks for, before the fingers are checked. */
export function getRequestedLift(request: CardHoldRequest, out: HoleCardsLift): HoleCardsLift {
  const corner = Math.max(-1, Math.min(1, request.corner))
  out.pitch = PEEK_PITCH * Math.max(0, request.peek) + CORNER_PITCH * Math.abs(corner) + TAP_PITCH * Math.min(1, Math.abs(request.tap))
  out.roll = CORNER_ROLL * corner
  return out
}

/** Fingertips (seat space, relative to the cards' resting centre on the felt) the room measured this frame. */
export interface CardHoldFingers {
  /** Right hand: the mean of the index and middle tips, or null when the rig has none. */
  right: CardPoint | null
  left: CardPoint | null
}

const contact: CardPoint = { x: 0, y: 0, z: 0 }
const contactL: CardPoint = { x: 0, y: 0, z: 0 }

/**
 * How close (horizontally) a fingertip must be to the point it lifts for the lift to happen, and
 * the most the measured height may scale the requested lift.
 */
const REACH_NEAR = 0.1
const REACH_FAR = 0.22
const MAX_SCALE = 1.2

function reachWeight(tip: CardPoint | null, point: CardPoint) {
  if (!tip) return 0
  const d = Math.hypot(tip.x - point.x, tip.z - point.z)
  if (d <= REACH_NEAR) return 1
  if (d >= REACH_FAR) return 0
  const t = (d - REACH_NEAR) / (REACH_FAR - REACH_NEAR)
  return 1 - t * t * (3 - 2 * t)
}

/**
 * Scales a requested lift so its lifted point (the near edge for a peek or a tap, the near corner
 * for a corner peek) sits just under the fingertips that are really there. A hand that has not
 * arrived yet, or has gone, leaves the cards down; a hand a little low lifts them a little less.
 * `fingers` null (no finger rig) keeps the request as it is.
 */
export function followFingers(request: CardHoldRequest, fingers: CardHoldFingers | null, out: HoleCardsLift): HoleCardsLift {
  getRequestedLift(request, out)
  if (!fingers || (out.pitch <= 1e-4 && Math.abs(out.roll) <= 1e-4)) return out
  // Each hold: where on the near edge, which hand, and how much of the lift it carries.
  const peek = Math.max(0, Math.min(1, request.peek)) / 2
  const corner = Math.min(1, Math.abs(request.corner))
  const tap = Math.min(1, Math.abs(request.tap))
  holds[0]!.x = PEEK_GRIP_X; holds[0]!.side = 1; holds[0]!.share = peek
  holds[1]!.x = -PEEK_GRIP_X; holds[1]!.side = -1; holds[1]!.share = peek
  const cornerSide = request.corner < 0 ? -1 : 1
  holds[2]!.x = cornerSide * CORNER_GRIP_X; holds[2]!.side = cornerSide; holds[2]!.share = corner
  const tapSide = request.tap < 0 ? -1 : 1
  holds[3]!.x = tapSide * TAP_GRIP_X; holds[3]!.side = tapSide; holds[3]!.share = tap
  let total = 0
  let scaleSum = 0
  let reachSum = 0
  let main = holds[0]!
  for (const hold of holds) {
    if (hold.share <= 1e-4) continue
    total += hold.share
    if (hold.share > main.share) main = hold
    const tip = hold.side > 0 ? fingers.right : fingers.left
    getLiftedPoint(out, hold.x, NEAR_GRIP_Z, contact)
    const w = reachWeight(tip, contact)
    if (w <= 1e-4 || !tip) continue
    const scale = contact.y > 1e-4 ? Math.max(0, Math.min(MAX_SCALE, (tip.y - FINGER_PAD) / contact.y)) : 1
    scaleSum += scale * w * hold.share
    reachSum += w * hold.share
  }
  // The lift scaled to the fingers' height, and faded out by how far the hands are from their holds.
  const scale = total > 1e-4 && reachSum > 1e-4 ? (scaleSum / reachSum) * Math.min(1, reachSum / total) : 0
  const asked = getLiftedPoint(out, main.x, NEAR_GRIP_Z, contact).y
  out.pitch *= scale
  out.roll *= scale
  // The heights go with the sine of the angles, not the angles: one step puts the main hold back on
  // the height the scale asked for.
  if (scale > 1e-4 && scale < 1 - 1e-4) {
    const now = getLiftedPoint(out, main.x, NEAR_GRIP_Z, contactL).y
    if (now > 1e-5) {
      const k = (asked * scale) / now
      out.pitch *= k
      out.roll *= k
    }
  }
  return out
}

const holds = Array.from({ length: 4 }, () => ({ x: 0, side: 1 as 1 | -1, share: 0 }))
