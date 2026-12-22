/**
 * Shared timing for the table pranks (seconds since the server event lands),
 * so the avatar poses, the flying props and the first-person view stay in sync.
 */

/** Shot glass slides across the felt and stops in front of the target. */
export const SHOT_ARRIVE_AT = 1.15
/** Glass reaches the lips. */
export const SHOT_MOUTH_AT = 1.62
/** Head is all the way back, glass empty. */
export { SHOT_DOWN_AT } from '@/lib/pranks'
/** Empty glass slammed upside down on the felt. */
export const SHOT_SLAM_AT = 2.18
/** Shudder / face scrunch ends. */
export const SHOT_SHUDDER_END = 3.25
/** Everything (glass fade included) is gone. */
export const SHOT_TOTAL_SECONDS = 4.4

/** The sender's flick releases the chip. */
export const CHIP_LAUNCH_AT = 0.36
/** Chip flight time to the target's head. */
export const CHIP_FLIGHT_SECONDS = 0.6
export const CHIP_IMPACT_AT = CHIP_LAUNCH_AT + CHIP_FLIGHT_SECONDS
/** Sender's flick gesture length. */
export const CHIP_FLICK_GESTURE_SECONDS = 1.05
/** Target's flinch and head rub, from impact. */
export const CHIP_BONK_REACT_SECONDS = 2.7
export const CHIP_TOTAL_SECONDS = CHIP_IMPACT_AT + 2.2

/** Cheers (house rule): everyone holds their glass up to the middle before drinking. */
export const CHEERS_RAISE_AT = SHOT_ARRIVE_AT + 0.25
export const CHEERS_RAISE_SECONDS = 1.0
/** The glasses meet (clink) this far into the raise. */
export const CHEERS_CLINK_AT = CHEERS_RAISE_AT + 0.55

/**
 * Maps real seconds-since-delivery onto the plain shot timeline. A cheers
 * shot pauses the timeline while the glass is raised, then carries on.
 */
export function getShotLocalTime(elapsed: number, cheers: boolean): number {
  if (!cheers || elapsed < CHEERS_RAISE_AT) return elapsed
  if (elapsed < CHEERS_RAISE_AT + CHEERS_RAISE_SECONDS) return CHEERS_RAISE_AT
  return elapsed - CHEERS_RAISE_SECONDS
}

/** 0..1 how far the glass is raised for the cheers (0 for a plain shot). */
export function getCheersRaise(elapsed: number, cheers: boolean): number {
  if (!cheers) return 0
  const t = elapsed - CHEERS_RAISE_AT
  if (t <= 0 || t >= CHEERS_RAISE_SECONDS) return 0
  const up = Math.min(1, t / 0.25)
  const down = Math.min(1, (CHEERS_RAISE_SECONDS - t) / 0.25)
  const eased = (value: number) => value * value * (3 - 2 * value)
  return Math.min(eased(up), eased(down))
}

export function getShotTotalSeconds(cheers: boolean): number {
  return SHOT_TOTAL_SECONDS + (cheers ? CHEERS_RAISE_SECONDS : 0)
}

/** Punch prank: chair slides back, avatar stands, leans over and punches target's face, then sits back down. */
// Round 11 retime: a readable beat instead of a 0.78 s blur. Chair scrapes back, the
// puncher rises, squares up and coils (shoulder turned away), then a fast drive (0.13 s),
// a short hold on the jaw, follow-through, a satisfied shake of the hand, and sits.
export const PUNCH_CHAIR_BACK_END = 0.42
export const PUNCH_STAND_START = 0.1
export const PUNCH_STAND_END = 0.72
/** Wind-up starts once the puncher is nearly up: shoulder turns back, fist by the cheek. */
export const PUNCH_WINDUP_START = 0.62
export const PUNCH_WINDUP_END = 1.1
export const PUNCH_IMPACT_AT = 1.23
/** The fist rests on the jaw until here (two to three frames of hold). */
export const PUNCH_IMPACT_HOLD_END = 1.35
export const PUNCH_FOLLOW_END = 1.65
/** A satisfied shake of the punching hand, wrist loose, before sitting. */
export const PUNCH_SHAKE_START = 1.7
export const PUNCH_SHAKE_END = 2.4
export const PUNCH_SIT_START = 2.25
export const PUNCH_SIT_END = 3.0
export const PUNCH_CHAIR_IN_START = 2.8
export const PUNCH_CHAIR_IN_END = 3.35
export const PUNCH_GESTURE_SECONDS = 3.35
/** How far (seat units, shoulder to jaw along the floor) a standing lean and side step can still land a punch. */
export const PUNCH_LAND_REACH = 2.75
/** Target head snap-back / shock window after impact. */
export const PUNCH_TARGET_IMPACT_SECONDS = 0.5
/** End of target's dazed wobble phase (seconds after impact). */
export const PUNCH_TARGET_DAZED_END = 2.3
/** The target glares back at the puncher from here to the end of the reaction. */
export const PUNCH_TARGET_GLARE_START = 2.35
/** Full target reaction (snap + dazed + jaw rub + glare + recovery, seconds after impact). */
export const PUNCH_TARGET_REACT_SECONDS = 3.6
/** The target reacts this long after PUNCH_IMPACT_AT: the rendered fist trails the pose by a frame or two. */
export const PUNCH_CONTACT_LAG = 0.02
/**
 * Round 13 (measured on the rig: upper arm 0.70, forearm 0.66, wrist to knuckles 0.23 seat
 * units). The old stand-off (0.5 from shoulder to jaw) was sized for a body half this big, so
 * the punch landed with the elbow folded to 40 degrees and the knuckles inside the head.
 */
/** Wrist to the face of the knuckles: the wrist stops this far short of the cheek. */
export const PUNCH_FIST_LENGTH = 0.27
/** Shoulder to wrist at contact: a long arm just short of the solver's full stretch (1.22). */
export const PUNCH_ARM_REACH = 1.16
/** The contact point is on the near cheek: this far in from the head anchor toward the fist, and this far below it. */
export const PUNCH_CHEEK_IN = 0.12
export const PUNCH_CHEEK_DROP = 0.03
export const PUNCH_TOTAL_SECONDS = PUNCH_IMPACT_AT + PUNCH_CONTACT_LAG + PUNCH_TARGET_REACT_SECONDS + 0.2

/** 0..1 how far the puncher's chair is pushed back at `elapsed` seconds. */
export function getPunchChairBack(elapsedIn: number, walk = 0): number {
  // (Round 11: on a far-seat walk the beat clock pauses while they are away; the chair stays out.)
  const elapsed = getPunchBeatTime(elapsedIn, walk)
  if (elapsedIn <= 0 || elapsed >= PUNCH_CHAIR_IN_END) return 0
  const smooth = (value: number) => {
    const t = Math.min(1, Math.max(0, value))
    return t * t * (3 - 2 * t)
  }
  if (elapsed < PUNCH_CHAIR_BACK_END) return smooth(elapsed / PUNCH_CHAIR_BACK_END)
  if (elapsed <= PUNCH_CHAIR_IN_START) return 1
  return 1 - smooth((elapsed - PUNCH_CHAIR_IN_START) / (PUNCH_CHAIR_IN_END - PUNCH_CHAIR_IN_START))
}

/** Seats further apart than this (seat root to seat root, metres) are reached by walking round the outside of the table. */
export const PUNCH_WALK_FROM = 3.0

/** When the walk out starts (the puncher is nearly up). */
export const PUNCH_WALK_OUT_AT = PUNCH_STAND_END - 0.1
/** The beat clock pauses here for the walk back (they have stepped back from the target). */
export const PUNCH_WALK_BACK_AT = PUNCH_SIT_START - 0.05

/**
 * The punch beat clock: real seconds with the walk out and the walk back taken out, so every
 * PUNCH_* time above means the same moment whether or not the puncher walked.
 */
export function getPunchBeatTime(elapsed: number, walk: number): number {
  if (!(walk > 0)) return elapsed
  const out = Math.min(1, Math.max(0, (elapsed - PUNCH_WALK_OUT_AT) / walk))
  const back = Math.min(1, Math.max(0, (elapsed - (PUNCH_WALK_BACK_AT + walk)) / walk))
  return elapsed - walk * out - walk * back
}

/** 0 at the own seat, 1 at the spot beside the target: progress of the walk out and back. */
export function getPunchWalkProgress(elapsed: number, walk: number): number {
  if (!(walk > 0)) return 0
  const out = Math.min(1, Math.max(0, (elapsed - PUNCH_WALK_OUT_AT) / walk))
  const back = Math.min(1, Math.max(0, (elapsed - (PUNCH_WALK_BACK_AT + walk)) / walk))
  return out - back
}

/** Seconds after the start that the fist lands, walk included. */
export function getPunchImpactAt(walk: number): number {
  return PUNCH_IMPACT_AT + Math.max(0, walk)
}

/** The puncher's whole gesture, walks included. */
export function getPunchGestureSeconds(walk: number): number {
  return PUNCH_GESTURE_SECONDS + 2 * Math.max(0, walk)
}

/** A far-seat walk round the outside of the table, in the puncher's seat space (floor points). */
export interface PunchWalk {
  /** Seconds each way. */
  seconds: number
  /** Floor points (x, z) from the own seat out behind the chairs, round, and in to the spot. */
  path: Array<[number, number]>
  /** Running length along the path at each point. */
  lengths: number[]
  total: number
  /** Where they stand to punch: a spot beside the target, between chairs, facing the table. */
  spot: [number, number]
  spotYaw: number
}

/** The table's seat ring (world, seen from above): an ellipse through the seat roots. */
const RING_A = 5.45
const RING_B = 4.12
/** How far outside the seat ring the walk goes (clear of the chair backs). */
const RING_OUT = 1.15
/** How far along the ring from the target's seat they stop (between two chairs). */
const SPOT_ALONG = 1.08
/** And a little further out than the seats (beside the chair backs, not on the target's chair). */
const SPOT_OUT = 0.12
/**
 * (Round 13) The punching spot itself is a step further out than the chairs: from level with
 * the chairs there was no room for the arm to extend (the fist landed with a folded elbow).
 */
const SPOT_PUNCH_OUT = 0.4
/** Punching the hero they stand in level with the chairs instead: further out is behind the camera. */
/**
 * (Players round 2) Punching the hero they stand a step in from the chairs and further along,
 * turned to face the hero: right beside the hero's chair they filled a third of the view in
 * profile and the fist left the frame. From here the whole upper body is in view, facing the
 * camera, and the fist drives straight at the lens.
 */
export const SPOT_PUNCH_OUT_HERO = -0.45
export const SPOT_ALONG_HERO = 1.5

/**
 * The walk round the outside of the table in world xz (the table centre at the origin),
 * or null when the seats are close enough for the side step. The caller maps it into the
 * puncher's seat space.
 */
export function planPunchWalkWorld(from: [number, number], to: [number, number], others: ReadonlyArray<[number, number]> = [], spotOut = SPOT_PUNCH_OUT, spotAlong = SPOT_ALONG): {
  path: Array<[number, number]>
  spot: [number, number]
  /** World facing at the spot (toward the table centre), as an angle in xz: atan2(dz, dx). */
  facing: number
} | null {
  if (Math.hypot(to[0] - from[0], to[1] - from[1]) <= PUNCH_WALK_FROM) return null
  const param = (p: [number, number]) => Math.atan2(p[1] / RING_B, p[0] / RING_A)
  const scale = (p: [number, number]) => Math.hypot(p[0] / RING_A, p[1] / RING_B)
  const phiS = param(from)
  const phiT = param(to)
  let d = phiT - phiS
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  const kT = scale(to)
  // Step back along the ring toward the puncher's side by SPOT_ALONG metres.
  const speed = kT * Math.hypot(RING_A * Math.sin(phiT), RING_B * Math.cos(phiT)) || 1
  // Stop in the middle of the gap between the target and the next chair on this side
  // (or a chair's width along when nobody sits there).
  let along = spotAlong
  for (const seat of others) {
    const gap = Math.hypot(seat[0] - to[0], seat[1] - to[1])
    if (gap < 0.3 || gap > 2 * spotAlong + 0.4) continue
    let side = param(seat) - phiT
    while (side > Math.PI) side -= 2 * Math.PI
    while (side < -Math.PI) side += 2 * Math.PI
    if (Math.sign(side) === -Math.sign(d)) along = Math.min(along, gap / 2)
  }
  const phiV = phiT - Math.sign(d) * (along / speed)
  const spot: [number, number] = [(kT * RING_A + spotOut) * Math.cos(phiV), (kT * RING_B + spotOut) * Math.sin(phiV)]
  const outer = (phi: number): [number, number] => [(RING_A + RING_OUT) * Math.cos(phi), (RING_B + RING_OUT) * Math.sin(phi)]
  // Out of the chair sideways first (the chair is pushed back behind them), into the gap
  // beside it, then out behind the chairs.
  const kS = scale(from)
  const speedS = kS * Math.hypot(RING_A * Math.sin(phiS), RING_B * Math.cos(phiS)) || 1
  const phiS2 = phiS + Math.sign(d) * (0.62 / speedS)
  const beside: [number, number] = [(kS * RING_A + SPOT_OUT) * Math.cos(phiS2), (kS * RING_B + SPOT_OUT) * Math.sin(phiS2)]
  const path: Array<[number, number]> = [[from[0], from[1]], beside]
  let span = phiV - phiS2
  while (span > Math.PI) span -= 2 * Math.PI
  while (span < -Math.PI) span += 2 * Math.PI
  const steps = Math.max(4, Math.ceil(Math.abs(span) / 0.12))
  for (let i = 0; i <= steps; i += 1) path.push(outer(phiS2 + (span * i) / steps))
  path.push(spot)
  // The normal of the ring at the spot points out; they face the other way.
  const nx = Math.cos(phiV) / RING_A
  const nz = Math.sin(phiV) / RING_B
  return { path, spot, facing: Math.atan2(-nz, -nx) }
}

/** Seconds for one way of the walk: a quick comedic hustle, longer paths a little longer. */
export function getPunchWalkSecondsForLength(length: number): number {
  return Math.min(1.45, Math.max(0.8, 0.55 + length * 0.065))
}
