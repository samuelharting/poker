import type { AvatarPose } from './avatarAnimator'

/**
 * Sitting down and getting up. A new player walks in behind their chair, steps round it, sits and
 * pulls the chair up to the table; one who leaves pushes back, stands and walks off the same way.
 * Pure curves of time, laid over the animator's pose in the seat's own space (-Z faces the table).
 * The walk uses the standing legs and the step cycle the animator already has for a player on
 * their feet (pose.stand, strideAngle, strideSwing).
 */

/** After the walk: down onto the seat, then the chair drawn up to the table. */
const SIT_SECONDS = 0.5
const SCOOT_SECONDS = 0.65
/** Walking pace (seat units a second: an unhurried 1.5 m/s for these bodies) and the length of a step. */
const WALK_SPEED = 3.3
const STEP_LENGTH = 1.45
/** How far each leg swings (radians), and how much the step is evened out: a planted foot goes back at a steady pace, as the floor does. */
const LEG_SWING = 0.48
const STEP_EVEN = 0.12
/** How much higher the body rides on its feet than on the seat (the animator's own figure for a walk). */
const STAND_RISE = 0.4
/** In from the door side they reach a point behind the chair, go round it, and stop in front of it (x: on the side they come from). */
const BEHIND = { x: 1.3, z: 1.8 }
const TURN = { x: 1.2, z: 0.3 }
const SPOT = { x: 0, z: 0.42 }
const CHAIR_OUT = 1
const SEATED_BACK = 0.42
/** The chair goes this far ahead of the one pushing it, one hand on its back; it swings into (or out of) its place over this much of the walk. */
const CHAIR_AHEAD = 1.55
const CHAIR_TURN_IN = 1.5
/** Where a hand holds the chair, in the chair's own space (tableArt createTubShell): over the top of its back, and on its arms. */
const CHAIR_BACK_GRIP = { x: 0.27, y: 1.56, z: 0.93 }
const CHAIR_ARM_GRIP = { x: 0.6, y: 0.47, z: 0.02 }
/** How far from the shoulder (seen from above) a hand still keeps to the chair's back. */
const CHAIR_GRIP_NEAR = 0.95
const CHAIR_GRIP_FAR = 1.25

/** The way round the chair, by distance walked (x for a right-hand approach). */
const ROUND: Array<{ d: number; x: number; z: number }> = []
for (let index = 0; index <= 24; index += 1) {
  const s = index / 24
  const x = (1 - s) ** 2 * BEHIND.x + 2 * s * (1 - s) * TURN.x + s * s * SPOT.x
  const z = (1 - s) ** 2 * BEHIND.z + 2 * s * (1 - s) * TURN.z + s * s * SPOT.z
  const last = ROUND[index - 1]
  ROUND.push({ d: last ? last.d + Math.hypot(x - last.x, z - last.z) : 0, x, z })
}
const ROUND_LENGTH = ROUND[24]!.d

/** Where the walk starts (or ends): somewhere out of sight, in the seat's own space. */
export interface SeatMoveStart { x: number; z: number }

/**
 * The side of the chair they pass: coming in, the side they come from, so the chair they push goes ahead
 * of them into its place. Going out, the far side: that puts the chair between them and the way out, and
 * they take it by its back and push it off ahead of them.
 */
function getSide(start: SeatMoveStart, leaving: boolean) {
  return (start.x < 0 ? -1 : 1) * (leaving ? -1 : 1)
}

function getWalkLength(start: SeatMoveStart, side: number) {
  return Math.hypot(start.x - side * BEHIND.x, start.z - BEHIND.z) + ROUND_LENGTH
}

/** Seconds the whole move takes. */
export function getSeatMoveSeconds(start: SeatMoveStart, leaving = false) {
  return getWalkLength(start, getSide(start, leaving)) / WALK_SPEED + 0.15 + SIT_SECONDS + SCOOT_SECONDS
}

const at = { x: 0, z: 0 }
function walkPoint(start: SeatMoveStart, side: number, distance: number) {
  const straight = getWalkLength(start, side) - ROUND_LENGTH
  if (distance < straight) {
    const k = Math.max(0, distance) / straight
    at.x = start.x + (side * BEHIND.x - start.x) * k
    at.z = start.z + (BEHIND.z - start.z) * k
    return at
  }
  const d = Math.min(ROUND_LENGTH, distance - straight)
  let index = 1
  while (index < 24 && ROUND[index]!.d < d) index += 1
  const a = ROUND[index - 1]!
  const b = ROUND[index]!
  const k = (d - a.d) / (b.d - a.d)
  at.x = side * (a.x + (b.x - a.x) * k)
  at.z = a.z + (b.z - a.z) * k
  return at
}

export interface SeatMove {
  /** Scene time it starts (NaN: still waiting for the player's body to load). */
  startedAt: number
  /** Scene time it was asked for. */
  askedAt: number
  leaving: boolean
  start: SeatMoveStart
}

export interface SeatMoveFrame {
  x: number
  y: number
  z: number
  yaw: number
  /** 0 seated .. 1 on their feet. */
  stand: number
  /** 0..1 walking (steps and swinging arms). */
  walk: number
  phase: number
  /** Where the chair is from its place at the table, and its turn. */
  chairX: number
  chairZ: number
  chairYaw: number
  /** Leaning in as they sit or stand. */
  lean: number
  /** The hand next to the chair (1 right, -1 left), and 0..1 both hands on the chair's arms. */
  chairHand: number
  chairArms: number
  done: boolean
}

export function createSeatMoveFrame(): SeatMoveFrame {
  return { x: 0, y: 0, z: 0, yaw: 0, stand: 0, walk: 0, phase: 0, chairX: 0, chairZ: 0, chairYaw: 0, lean: 0, chairHand: 1, chairArms: 0, done: true }
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smooth = (value: number) => {
  const x = clamp01(value)
  return x * x * (3 - 2 * x)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** The move `elapsed` seconds in. Exactly the seated pose (all zero) at the end of an arrival and the start of a leave. */
export function sampleSeatMove(elapsed: number, leaving: boolean, start: SeatMoveStart, out: SeatMoveFrame): SeatMoveFrame {
  const side = getSide(start, leaving)
  const total = getSeatMoveSeconds(start, leaving)
  const length = getWalkLength(start, side)
  const walkEnd = total - SIT_SECONDS - SCOOT_SECONDS
  // Leaving is the arrival played back, except that they face the way they go.
  const t = leaving ? Math.max(0, total - elapsed) : Math.min(total, Math.max(0, elapsed))
  out.done = elapsed >= total
  // An even walk that eases to a stop by the chair (its last 0.3 s takes half the distance).
  const left = walkEnd - t
  const distance = left <= 0 ? length : left < 0.3 ? length - (WALK_SPEED * left * left) / 0.6 : length - WALK_SPEED * (left - 0.15)
  const sit = smooth((t - walkEnd) / SIT_SECONDS)
  const scoot = smooth((t - walkEnd - SIT_SECONDS + 0.08) / SCOOT_SECONDS)
  const ahead = walkPoint(start, side, Math.min(length, distance + 0.65))
  const ax = ahead.x
  const az = ahead.z
  const behind = walkPoint(start, side, Math.min(distance - 0.65, length - 1))
  const heading = Math.atan2(-(ax - behind.x), -(az - behind.z))
  const here = walkPoint(start, side, distance)
  const hereX = here.x
  const hereZ = here.z
  out.x = hereX * (1 - scoot)
  out.z = lerp(hereZ, SEATED_BACK, sit) * (1 - scoot)
  // Round to face the table over the last steps.
  const face = smooth(1 - (length - distance) / 1.3)
  out.yaw = (leaving ? heading - Math.PI * side : heading) * (1 - face)
  out.walk = smooth(left / 0.3)
  const step = (Math.PI * distance) / STEP_LENGTH
  out.phase = (step - STEP_EVEN * Math.sin(2 * step)) * (leaving ? -1 : 1)
  out.stand = 1 - sit
  const swing = LEG_SWING * Math.sin(out.phase) * out.walk
  out.y = STAND_RISE * (1 - sit) - 0.75 * (1 - Math.cos(swing))
  // Down onto the seat with the chest forward, then upright.
  out.lean = Math.sin(clamp01((t - walkEnd + 0.05) / (SIT_SECONDS + 0.2)) * Math.PI)
  // The chair goes ahead of them, by its back; it swings into its place as they get there, stands half
  // turned while they step round it, is drawn in under them by its arms, then up to the table.
  const under = smooth((t - walkEnd + 0.1) / 0.45)
  const straight = length - ROUND_LENGTH
  const wayX = side * BEHIND.x - start.x
  const wayZ = BEHIND.z - start.z
  const way = Math.hypot(wayX, wayZ)
  const reach = (leaving ? -CHAIR_AHEAD : CHAIR_AHEAD) / way
  const placed = smooth((distance - straight + CHAIR_TURN_IN) / CHAIR_TURN_IN)
  const along = Math.min(distance, straight) / straight
  const ridesX = start.x + wayX * along + wayX * reach
  const ridesZ = start.z + wayZ * along + wayZ * reach
  out.chairX = ridesX * (1 - placed)
  out.chairZ = lerp(lerp(ridesZ, CHAIR_OUT, placed), SEATED_BACK, under) * (1 - scoot)
  // (Its back is always toward the one pushing.)
  const riding = Math.atan2(-wayX * reach, -wayZ * reach)
  out.chairYaw = lerp(riding, side * 0.45, placed) * (1 - under)
  out.chairHand = leaving === side > 0 ? 1 : -1
  out.chairArms = smooth((t - walkEnd + 0.22) / 0.36)
  if (out.done && !leaving) {
    out.x = 0; out.y = 0; out.z = 0; out.yaw = 0; out.stand = 0; out.walk = 0; out.phase = 0; out.chairX = 0; out.chairZ = 0; out.chairYaw = 0; out.lean = 0; out.chairHand = 1; out.chairArms = 0
  }
  return out
}

const mix = (value: number, to: number, w: number) => value + (to - value) * w
/** Shoulder to wrist with the arm hanging easy, and how far it swings ahead and behind (radians). */
const ARM_HANG = 1.3
const ARM_SWING_AHEAD = 0.46
const ARM_SWING_BEHIND = 0.32

/** Lays the move over the frame's pose: the body on its feet, legs and arms walking, a hand for the chair, hands off the table until they sit. */
export function applySeatMove(pose: AvatarPose, frame: SeatMoveFrame, shoulder: readonly [number, number, number], bodyZ: number) {
  const step = Math.sin(frame.phase)
  const cos = Math.cos(frame.yaw)
  const sin = Math.sin(frame.yaw)
  const up = frame.stand
  for (let axis = 0; axis < 3; axis += 1) {
    pose.bodyPosition[axis] = mix(pose.bodyPosition[axis]!, 0, up)
    pose.bodyRotation[axis] = mix(pose.bodyRotation[axis]!, 0, up)
  }
  // The weight goes over whichever foot is on the ground, and the hips tip with it.
  const sway = 0.05 * Math.cos(frame.phase) * frame.walk
  pose.bodyPosition[0] += frame.x - sway * cos
  pose.bodyPosition[1] += frame.y
  pose.bodyPosition[2] += frame.z + sway * sin
  pose.bodyRotation[1] += frame.yaw + 0.09 * step * frame.walk
  pose.bodyRotation[2] += 0.5 * sway * cos
  pose.bodyRotation[0] -= 0.24 * frame.lean + 0.5 * sway * sin
  for (const bone of ['Torso', 'Chest', 'Neck', 'Head'] as const) {
    for (let axis = 0; axis < 3; axis += 1) pose.bones[bone][axis] = mix(pose.bones[bone][axis]!, 0, up * 0.85)
  }
  // The shoulders turn against the hips, and the head stays level and ahead.
  pose.bones.Torso[1] -= 0.08 * step * frame.walk
  pose.bones.Chest[1] -= 0.1 * step * frame.walk
  pose.bones.Head[1] += 0.09 * step * frame.walk
  pose.bones.Chest[0] += 0.05 * frame.walk
  pose.stand = Math.max(pose.stand, up)
  pose.strideAngle = frame.phase
  pose.strideSwing = Math.max(pose.strideSwing, LEG_SWING * frame.walk)
  // Hands: hanging and swinging on their feet, on the chair when it is theirs to move, on the table again once they are at it.
  const off = Math.max(up, smooth(frame.z / 0.3))
  const chairCos = Math.cos(frame.chairYaw)
  const chairSin = Math.sin(frame.chairYaw)
  const chairZ = frame.chairZ + bodyZ - 0.03
  for (const side of [1, -1] as const) {
    const hand = side > 0 ? pose.handR : pose.handL
    const gesture = side > 0 ? pose.frameR : pose.frameL
    // (Turned about the body's own place, a little ahead of the shoulder.)
    const ahead = shoulder[2] - bodyZ
    const wide = side * Math.abs(shoulder[0])
    const shoulderX = frame.x + wide * cos + ahead * sin
    const shoulderZ = bodyZ + frame.z - wide * sin + ahead * cos
    // The arm swings from the shoulder with the leg across from it, and bends a little as it comes forward.
    const swing = -side * step * frame.walk
    const angle = 0.06 + (swing > 0 ? ARM_SWING_AHEAD : ARM_SWING_BEHIND) * swing
    const long = ARM_HANG * (1 - 0.05 * Math.max(0, swing))
    const x = wide + side * 0.05
    const z = ahead - Math.sin(angle) * long
    let toX = frame.x + x * cos + z * sin
    let toY = shoulder[1] + frame.y - Math.cos(angle) * long
    let toZ = bodyZ + frame.z - x * sin + z * cos
    // On the chair: its back while they walk with it, its arms to draw it in and to get up by.
    let hold = 0
    let facing = frame.yaw
    if (side === frame.chairHand) {
      const gripX = frame.chairX + side * CHAIR_BACK_GRIP.x * chairCos + CHAIR_BACK_GRIP.z * chairSin
      const gripZ = chairZ - side * CHAIR_BACK_GRIP.x * chairSin + CHAIR_BACK_GRIP.z * chairCos
      hold = (1 - smooth((Math.hypot(gripX - shoulderX, gripZ - shoulderZ) - CHAIR_GRIP_NEAR) / (CHAIR_GRIP_FAR - CHAIR_GRIP_NEAR))) * (1 - frame.chairArms)
      // (The fingers lie along the arm, wherever the chair is round them.)
      const turn = Math.atan2(shoulderX - gripX, shoulderZ - gripZ) - frame.yaw
      facing += Math.atan2(Math.sin(turn), Math.cos(turn)) * hold
      toX = mix(toX, gripX, hold)
      toY = mix(toY, CHAIR_BACK_GRIP.y, hold)
      toZ = mix(toZ, gripZ, hold)
    }
    const arms = frame.chairArms
    toX = mix(toX, frame.chairX + side * CHAIR_ARM_GRIP.x * chairCos + CHAIR_ARM_GRIP.z * chairSin, arms)
    toY = mix(toY, CHAIR_ARM_GRIP.y, arms)
    toZ = mix(toZ, chairZ - side * CHAIR_ARM_GRIP.x * chairSin + CHAIR_ARM_GRIP.z * chairCos, arms)
    hand[0] = mix(hand[0], toX, off)
    hand[1] = mix(hand[1], toY, off)
    hand[2] = mix(hand[2], toZ, off)
    const touch = Math.max(hold, arms)
    // Hanging: fingers down along the forearm, palm in. On the chair: palm down, the fingers over its edge.
    gesture[0] = mix(gesture[0]!, 1, off)
    gesture[1] = mix(gesture[1]!, side * facing + 0.05, off)
    gesture[2] = mix(gesture[2]!, mix(angle + 0.12 + 0.2 * Math.max(0, swing) - 1.5, -0.35, touch), off)
    gesture[3] = mix(gesture[3]!, mix(1.35, 0.15, touch), off)
    const curl = mix(0.42, 0.5, touch)
    if (side > 0) {
      pose.fingerCurlR = mix(pose.fingerCurlR, curl, off)
      pose.hangR = off * (1 - hold)
    } else {
      pose.fingerCurlL = mix(pose.fingerCurlL, curl, off)
      pose.hangL = off * (1 - hold)
    }
  }
  pose.elbowOut = mix(pose.elbowOut, 0, off)
  pose.elbowUp = mix(pose.elbowUp, 0, off)
  pose.cardLift = mix(pose.cardLift, 0, off)
}
