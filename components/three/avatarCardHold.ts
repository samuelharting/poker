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

/**
 * One opponent hole card's short side (seat units; a seat unit is about 0.48 m, an avatar's hand
 * from wrist to fingertip is 0.39). Real cards are 63 x 88 mm, under half a hand long; these are
 * about 1.6x real, so they still read across the table but sit under one hand and can be held in
 * two. (Before the hands round 2 they were 0.48 wide, longer than one and a half hands.)
 */
export const HOLE_CARD_WIDTH = 0.22
/** One opponent hole card's long side (seat units), poker proportions. */
export const HOLE_CARD_LENGTH = HOLE_CARD_WIDTH * 88 / 63
/** Each card's centre sits this far either side of the pair's centre (the pair overlaps by 40%). */
export const HOLE_CARD_SPREAD = HOLE_CARD_WIDTH * 0.3
/** The second card lies this far above the first (seat units), so the two never fight for depth. */
export const HOLE_CARD_STACK_GAP = 0.006
/** Half the width of the pair as dealt. */
export const HOLE_PAIR_HALF_WIDTH = HOLE_CARD_SPREAD + HOLE_CARD_WIDTH / 2
/**
 * How far the cards' near edge (the owner's side) sits inside the felt's edge, seat units. The
 * pair is placed from this, so smaller or larger cards keep their near edge where the hands reach.
 */
export const HOLE_CARD_NEAR_EDGE_INSET = 0.09
/**
 * The hinge sits just past the pair's far edge and outer side: each card lies turned a little
 * (yaw up to about 0.16), so its far corner reaches past the half length, and the pair past its
 * half width. Hinged any nearer, those corners dipped into the felt.
 */
export const HINGE_Z = -(HOLE_CARD_LENGTH / 2 + HOLE_CARD_WIDTH * 0.075)
export const HINGE_X = HOLE_PAIR_HALF_WIDTH + HOLE_CARD_WIDTH * 0.1
/** Where the hands hold the cards (relative to the pair's centre): each peeking hand, a corner, a tap. */
export const PEEK_GRIP_X = HOLE_PAIR_HALF_WIDTH * 0.55
export const CORNER_GRIP_X = HOLE_PAIR_HALF_WIDTH - HOLE_CARD_WIDTH * 0.12
export const TAP_GRIP_X = HOLE_CARD_WIDTH * 0.22
export const NEAR_GRIP_Z = HOLE_CARD_LENGTH / 2 - 0.025
/** The most the pair may pitch up (rad). Beyond this a side-on neighbour could glimpse a face. */
export const MAX_CARD_PITCH = 0.5
/** The most a corner may roll up (rad). */
export const MAX_CARD_ROLL = 0.14
/** A two-hand peek's pitch (rad). Near edge about 0.12 up (6 cm). */
export const PEEK_PITCH = 0.38
/** A corner peek: pitch and roll at full lift (the near corner comes up about 0.07, 3 cm). */
export const CORNER_PITCH = 0.13
export const CORNER_ROLL = 0.13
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

/**
 * A two-hand pick-up (hold): both hands take the pair by its long sides, thumbs under the near
 * half, fingers over the backs, and bring it up off the felt and a little toward the chest, near
 * edge up, the two cards fanned a touch. The faces look down and back at the owner's lap, never
 * up at the table: the pitch stays under 45 degrees, so the face normal points more down than back
 * (see the peek-rule test).
 */
export const HOLD_UP = 0.15
export const HOLD_BACK = 0.08
export const HOLD_PITCH = 0.62
/** Each card turns this far from the other in the hold (rad, about its own face, so the faces stay hidden). */
export const HOLD_FAN = 0.09
/** Where each hand holds the pair (relative to its centre, before the lift): the long sides, a little to the near end. */
export const HOLD_GRIP_X = HOLE_PAIR_HALF_WIDTH - 0.02
export const HOLD_GRIP_Z = HOLE_CARD_LENGTH * 0.12

/** Where a point of the resting pair (x, z on the felt, relative to its centre) is at hold weight `hold` (0..1). */
export function getHeldPoint(hold: number, x: number, z: number, out: CardPoint): CardPoint {
  const h = Math.max(0, Math.min(1, hold))
  const a = HOLD_PITCH * h
  const c = Math.cos(a)
  const s = Math.sin(a)
  // Rx(-a): the near edge (+z) comes up.
  out.x = x
  out.y = s * z + HOLD_UP * h
  out.z = c * z + HOLD_BACK * h
  return out
}

/** The face-down cards' face normal at hold weight `hold` (the fan turns each card about this normal, so it is shared). */
export function getHeldFaceNormal(hold: number, out: CardPoint): CardPoint {
  const a = HOLD_PITCH * Math.max(0, Math.min(1, hold))
  out.x = 0
  out.y = -Math.cos(a)
  out.z = Math.sin(a)
  return out
}

const heldGrip: CardPoint = { x: 0, y: 0, z: 0 }
/** Where the fingertips lie on the held pair's backs: on the centre line, toward the near end. */
export const HOLD_TIP_Z = HOLE_CARD_LENGTH * 0.18
/** The pair's backs sit this far above its centre (the second card's gap and the stock). */
const HOLD_BACK_TOP = HOLE_CARD_STACK_GAP + 0.004
/** How far (horizontally) the fingertips may wander from the cards before they let go. */
const HOLD_REACH_NEAR = 0.16
const HOLD_REACH_FAR = 0.28

function holdReach(tip: CardPoint | null) {
  if (!tip) return 0
  const d = Math.hypot(tip.x, tip.z - HOLD_TIP_Z)
  if (d <= HOLD_REACH_NEAR) return 1
  if (d >= HOLD_REACH_FAR) return 0
  const t = (d - HOLD_REACH_NEAR) / (HOLD_REACH_FAR - HOLD_REACH_NEAR)
  return 1 - t * t * (3 - 2 * t)
}

/**
 * How far the pair really comes up for a requested hold: only while both hands are at the cards
 * (the weaker hand decides). `fingers` null (no finger rig) keeps the request.
 */
export function followHoldFingers(hold: number, fingers: CardHoldFingers | null): number {
  const h = Math.max(0, Math.min(1, hold))
  if (h <= 1e-4 || !fingers) return h
  return h * Math.min(holdReach(fingers.right), holdReach(fingers.left))
}

/**
 * Where the held pair's centre goes so its backs lie just under the fingertips (`fingers`, both
 * hands; null keeps the authored HOLD_UP / HOLD_BACK spot). Never so low that the far edge would
 * touch the felt. Writes into `out`.
 */
export function getHeldCentre(hold: number, fingers: CardHoldFingers | null, out: CardPoint): CardPoint {
  const h = Math.max(0, Math.min(1, hold))
  const a = HOLD_PITCH * h
  if (!fingers || !fingers.right || !fingers.left) return getHeldPoint(h, 0, 0, out)
  const c = Math.cos(a)
  const sn = Math.sin(a)
  // The tip spot on the backs, local (0, top + pad, HOLD_TIP_Z), turned by Rx(-a).
  const ly = HOLD_BACK_TOP + FINGER_PAD
  const lz = HOLD_TIP_Z
  const tx = (fingers.right.x + fingers.left.x) / 2
  const ty = (fingers.right.y + fingers.left.y) / 2
  const tz = (fingers.right.z + fingers.left.z) / 2
  out.x = tx * 0.5
  out.y = Math.max(ty - (c * ly + sn * lz), sn * (HOLE_CARD_LENGTH / 2 + 0.02) + 0.004)
  out.z = tz - (-sn * ly + c * lz)
  return out
}

/**
 * Blends a hinge pose (a peek, a corner, a tap) with a hold of weight `hold` whose centre is
 * `centre` (getHeldCentre): the hold takes the pair off its hinge into the hands. Writes into
 * `out` (which may be `hinge`).
 */
export function blendHeldPose(hinge: HoleCardsPose, hold: number, centre: CardPoint | null, out: HoleCardsPose): HoleCardsPose {
  const h = Math.max(0, Math.min(1, hold))
  const k = 1 - h
  const target = centre ?? getHeldPoint(1, 0, 0, heldGrip)
  out.offset[0] = hinge.offset[0] * k + target.x * h
  out.offset[1] = hinge.offset[1] * k + target.y * h
  out.offset[2] = hinge.offset[2] * k + target.z * h
  out.rotation[0] = hinge.rotation[0] * k - HOLD_PITCH * h
  out.rotation[1] = hinge.rotation[1] * k
  out.rotation[2] = hinge.rotation[2] * k
  return out
}
