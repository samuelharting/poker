import type { AvatarPose } from './avatarAnimator'

/**
 * Sitting down and getting up. A new player walks in behind their chair, steps round it, sits and
 * pulls the chair up to the table; one who leaves pushes back, stands and walks off the same way.
 * Pure curves of time, laid over the animator's pose in the seat's own space (-Z faces the table).
 * The walk uses the standing legs and the step cycle the animator already has for a player on
 * their feet (pose.stand, strideAngle, strideSwing).
 */

export const ARRIVE_SECONDS = 2.5
export const LEAVE_SECONDS = 2.3
const WALK_END = 1.35
const SIT_END = 1.85
/** How much higher the body rides on its feet than on the seat (the animator's own figure for a walk). */
const STAND_RISE = 0.4
/** Where the walk starts and turns, and where they stand in front of the pulled-out chair. */
const START = { x: 1.5, z: 3 }
const TURN = { x: 1.15, z: 0.35 }
const SPOT = { x: 0, z: 0.42 }
const CHAIR_OUT = 1
const SEATED_BACK = 0.42
const STEPS = 7

export interface SeatMove {
  /** Scene time it starts (NaN: still waiting for the player's body to load). */
  startedAt: number
  /** Scene time it was asked for. */
  askedAt: number
  leaving: boolean
  /** Which way round the chair: 1 = by the player's right. */
  side: number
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
  /** The chair's own way back from the table, and its turn. */
  chairZ: number
  chairYaw: number
  /** Leaning in as they sit or stand. */
  lean: number
  done: boolean
}

export function createSeatMoveFrame(): SeatMoveFrame {
  return { x: 0, y: 0, z: 0, yaw: 0, stand: 0, walk: 0, phase: 0, chairZ: 0, chairYaw: 0, lean: 0, done: true }
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smooth = (value: number) => {
  const x = clamp01(value)
  return x * x * (3 - 2 * x)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** The move `elapsed` seconds in. Exactly the seated pose (all zero) at the end of an arrival and the start of a leave. */
export function sampleSeatMove(elapsed: number, leaving: boolean, side: number, out: SeatMoveFrame): SeatMoveFrame {
  // Leaving is the arrival played back (a touch quicker), except that they turn to walk away.
  const t = leaving ? ARRIVE_SECONDS * (1 - clamp01(elapsed / LEAVE_SECONDS)) : Math.min(ARRIVE_SECONDS, Math.max(0, elapsed))
  out.done = leaving ? elapsed >= LEAVE_SECONDS : elapsed >= ARRIVE_SECONDS
  const w = clamp01(t / WALK_END)
  // An even walk that eases to a stop by the chair.
  const s = w < 0.75 ? w * 1.143 : 0.857 + 0.143 * (1 - (1 - (w - 0.75) / 0.25) ** 2)
  const a = (1 - s) * (1 - s)
  const b = 2 * s * (1 - s)
  const c = s * s
  const sit = smooth((t - WALK_END) / (SIT_END - WALK_END))
  const scoot = smooth((t - SIT_END + 0.08) / (ARRIVE_SECONDS - SIT_END))
  out.x = side * (a * START.x + b * TURN.x + c * SPOT.x)
  out.z = lerp(a * START.z + b * TURN.z + c * SPOT.z, SEATED_BACK, sit) * (1 - scoot)
  const vx = side * (2 * (1 - s) * (TURN.x - START.x) + 2 * s * (SPOT.x - TURN.x))
  const vz = 2 * (1 - s) * (TURN.z - START.z) + 2 * s * (SPOT.z - TURN.z)
  const heading = Math.atan2(-vx, -vz)
  // Round to face the table over the last steps.
  const face = smooth((w - 0.72) / 0.28)
  if (leaving) {
    const away = heading + Math.PI * (heading > 0 ? -1 : 1)
    out.yaw = away * (1 - face)
  } else out.yaw = heading * (1 - face)
  out.walk = w >= 1 ? 0 : smooth((1 - w) / 0.12)
  out.phase = (Math.PI * STEPS * s) * (leaving ? -1 : 1)
  out.stand = 1 - sit
  const swing = 0.42 * Math.sin(out.phase) * out.walk
  out.y = STAND_RISE * (1 - sit) - 0.75 * (1 - Math.cos(swing))
  // Down onto the seat with the chest forward, then upright.
  out.lean = Math.sin(clamp01((t - WALK_END + 0.05) / (SIT_END - WALK_END + 0.2)) * Math.PI)
  // The chair stands pulled out and half turned; they draw it in under them, then up to the table.
  const under = smooth((t - WALK_END + 0.1) / 0.45)
  out.chairZ = lerp(CHAIR_OUT, SEATED_BACK, under) * (1 - scoot)
  out.chairYaw = side * 0.45 * (1 - under)
  if (out.done && !leaving) {
    out.x = 0; out.y = 0; out.z = 0; out.yaw = 0; out.stand = 0; out.walk = 0; out.phase = 0; out.chairZ = 0; out.chairYaw = 0; out.lean = 0
  }
  return out
}

const mix = (value: number, to: number, w: number) => value + (to - value) * w

/** Lays the move over the frame's pose: the body on its feet, legs and arms walking, hands off the table until they sit. */
export function applySeatMove(pose: AvatarPose, frame: SeatMoveFrame, shoulder: readonly [number, number, number], bodyZ: number) {
  const step = Math.sin(frame.phase)
  const cos = Math.cos(frame.yaw)
  const sin = Math.sin(frame.yaw)
  const up = frame.stand
  for (let axis = 0; axis < 3; axis += 1) {
    pose.bodyPosition[axis] = mix(pose.bodyPosition[axis]!, 0, up)
    pose.bodyRotation[axis] = mix(pose.bodyRotation[axis]!, 0, up)
  }
  pose.bodyPosition[0] += frame.x
  pose.bodyPosition[1] += frame.y
  pose.bodyPosition[2] += frame.z
  pose.bodyRotation[1] += frame.yaw + 0.08 * step * frame.walk
  pose.bodyRotation[0] -= 0.24 * frame.lean
  for (const bone of ['Torso', 'Chest', 'Neck', 'Head'] as const) {
    for (let axis = 0; axis < 3; axis += 1) pose.bones[bone][axis] = mix(pose.bones[bone][axis]!, 0, up * 0.85)
  }
  pose.stand = Math.max(pose.stand, up)
  pose.strideAngle = frame.phase
  pose.strideSwing = Math.max(pose.strideSwing, 0.42 * frame.walk)
  // Hands: down by the sides and swinging on their feet; on the table again once they are at it.
  const off = Math.max(up, smooth(frame.z / 0.3))
  const wide = Math.abs(shoulder[0]) * 1.2
  const hang = (hand: [number, number, number], side: number) => {
    const x = side * wide
    // (Turned about the body's own place, a little ahead of the shoulder; the arm across from each leg swings with it.)
    const z = shoulder[2] - bodyZ - 0.14 + side * 0.2 * step * frame.walk - 0.25 * (1 - up)
    const y = shoulder[1] + frame.y - 1 + 0.1 * Math.max(0, side * step) * frame.walk + 0.1 * (1 - up)
    hand[0] = mix(hand[0], frame.x + x * cos + z * sin, off)
    hand[1] = mix(hand[1], y, off)
    hand[2] = mix(hand[2], bodyZ + frame.z - x * sin + z * cos, off)
  }
  hang(pose.handR, 1)
  hang(pose.handL, -1)
  pose.fingerCurlR = mix(pose.fingerCurlR, 0.5, off)
  pose.fingerCurlL = mix(pose.fingerCurlL, 0.5, off)
  // Palms in, fingers down.
  for (const hand of [pose.frameR, pose.frameL]) {
    hand[0] = mix(hand[0]!, 1, off)
    hand[1] = mix(hand[1]!, 0.1, off)
    hand[2] = mix(hand[2]!, -0.9, off)
    hand[3] = mix(hand[3]!, 1.3, off)
  }
  pose.elbowOut = mix(pose.elbowOut, 0, off)
  pose.elbowUp = mix(pose.elbowUp, 0, off)
  pose.cardLift = mix(pose.cardLift, 0, off)
}
