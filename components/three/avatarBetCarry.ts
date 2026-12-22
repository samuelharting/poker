/**
 * How an opponent's bet travels, for the chips and the hand together.
 *
 * (Filmed and measured, people round: the bet used to slide out of the foot of the stack while the
 * hand rode the air over its top, about 8 cm from the nearest chip the whole way; the taller the
 * stack, the wider the gap.) Now the chips come off the top of the near column, in the hand: over
 * and round the rest of the stack, down to the felt a forearm ahead of the cards, and let go still
 * moving, so they slide the rest of the way. One curve: the room puts the chips on it
 * (DesktopPokerRoom3D animateWagers) and the animator the hand (avatarAnimator, the bet cues).
 *
 * All positions are seat space (+x the player's right, -z toward the table) and mean the middle of
 * the underside of the carried chips. Pure and allocation free.
 */
type Vec3 = [number, number, number]

export interface BetCarryPlan {
  /** On top of the column they come off. */
  from: Vec3
  /** Where they come to rest. */
  to: Vec3
  /** The felt. (`to` is higher when the chips go on top of a bet already out.) */
  floor: number
  /** Height of the carried chips. */
  height: number
  /** Half the width of the carried chips beyond a single column (0 for one). */
  spread: number
  /** 0..1, the size of the bet. */
  size: number
  /** Seconds from the start of the action to the chips leaving the stack, and from there to rest. */
  depart: number
  travel: number
  /** An all-in: the whole pile is pushed along the felt by both hands. Its reach either side of its middle, and back toward the player. */
  shove?: { left: number; right: number; back: number }
}

/** Share of the travel the chips are in the hand; the rest they slide alone. */
export const BET_CARRY_SHARE = 0.54
/** How far the chips come up off the column, and how the carry gathers speed (1 = steady). */
const LIFT = 0.045
const SWING = 1.75

/** An all-in's hands start for the chips at once and are round the pile by here (s); the push then takes this long, the slide after it included. */
export const SHOVE_DEPART_SECONDS = 0.46
export const SHOVE_TRAVEL_SECONDS = 1.12
/** Share of it the hands are on the pile, how the push gathers speed, and how far it goes (an arm and a lean's length). */
const SHOVE_SHARE = 0.46
const SHOVE_SWING = 1.7
const SHOVE_REACH = 0.44

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)
const smooth = (x: number) => {
  const c = clamp01(x)
  return c * c * (3 - 2 * c)
}

function hash01(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

/** Everyone bets at their own pace: some snap it out, some take their time (the same on every client). */
export function getBetTempo(playerId: string): { depart: number; pace: number } {
  const slow = hash01(`bet-tempo:${playerId}`)
  return { depart: 0.36 + 0.14 * slow, pace: 0.9 + 0.2 * slow }
}

/**
 * How much longer than the shared action clock (0.98 s) this player takes over a fold or a check. On one
 * clock for everybody seven players folded like one machine, and a whole fold in a second is a twitch.
 */
export function getActionPace(playerId: string, cue: string): number {
  if (cue !== 'fold' && cue !== 'check') return 1
  const slow = hash01(`action-pace:${playerId}`)
  return cue === 'fold' ? 1.25 + 0.4 * slow : 1.05 + 0.3 * slow
}

/** Where the hand lets go. */
function letGo(plan: BetCarryPlan, out: Vec3): Vec3 {
  out[0] = Math.max(plan.from[0] - 0.34, plan.to[0])
  out[2] = Math.max(plan.from[2] - 0.4 - 0.1 * plan.size, plan.to[2])
  out[1] = plan.floor
  return out
}

const end: Vec3 = [0, 0, 0]

/** The chips `e` seconds after they left the stack. */
export function sampleBetCarry(plan: BetCarryPlan, e: number, out: Vec3): Vec3 {
  const { from, to } = plan
  if (plan.shove) return sampleShove(plan, e, out)
  letGo(plan, end)
  const u = clamp01(e / plan.travel)
  const carry = Math.min(1, u / BET_CARRY_SHARE)
  if (u < BET_CARRY_SHARE) {
    // Out to the side first, clear of the columns behind, then forward and down.
    const s = Math.pow(carry, SWING)
    const a = 2 * s * (1 - s)
    const b = s * s
    const sideX = end[0] - from[0] - 0.02
    out[0] = from[0] + a * sideX + b * (end[0] - from[0])
    out[2] = from[2] - a * 0.06 + b * (end[2] - from[2])
    const high = from[1] + LIFT * smooth(carry / 0.3)
    out[1] = high + (end[1] - high) * smooth((s - 0.2) / 0.8)
    return out
  }
  // Let go still moving: it slides on at the speed the hand gave it, and the felt stops it. Chips
  // that go on top of a bet already out skip up onto it.
  const y = (u - BET_CARRY_SHARE) / (1 - BET_CARRY_SHARE)
  const slide = 1 - Math.pow(1 - y, 1.75)
  out[0] = end[0] + (to[0] - end[0]) * slide
  out[2] = end[2] + (to[2] - end[2]) * slide
  const rise = to[1] - plan.floor
  out[1] = rise > 0.01 ? plan.floor + rise * smooth(y / 0.5) + 0.03 * Math.sin(Math.PI * y) : to[1]
  return out
}

/**
 * The all-in: straight ahead off the player's place with a slowly turning push, let go at arm's length
 * still moving, and on along the same line to the betting spot at the speed the hands gave it.
 */
function sampleShove(plan: BetCarryPlan, e: number, out: Vec3): Vec3 {
  const { from, to } = plan
  const u = clamp01(e / plan.travel)
  // Where the hands let go, and the line from there to the spot.
  const endZ = from[2] - SHOVE_REACH
  const endX = from[0] + 0.05 * (to[0] - from[0])
  const midX = endX + (endX - to[0]) * (SHOVE_REACH * 0.5) / Math.max(0.2, endZ - to[2])
  const midZ = from[2] - SHOVE_REACH * 0.5
  out[1] = plan.floor
  if (u < SHOVE_SHARE) {
    const s = Math.pow(u / SHOVE_SHARE, SHOVE_SWING)
    const a = 2 * s * (1 - s)
    const b = s * s
    out[0] = (1 - a - b) * from[0] + a * midX + b * endX
    out[2] = (1 - a - b) * from[2] + a * midZ + b * endZ
    return out
  }
  // Slides on: starts at the push's own last speed, then the felt stops it.
  const y = (u - SHOVE_SHARE) / (1 - SHOVE_SHARE)
  const speed = (SHOVE_SWING * Math.hypot(endX - midX, endZ - midZ) * 2 / SHOVE_SHARE) * (1 - SHOVE_SHARE) / Math.hypot(to[0] - endX, to[2] - endZ)
  const slide = 1 - Math.pow(1 - y, Math.min(3, Math.max(1.5, speed)))
  out[0] = endX + (to[0] - endX) * slide
  out[2] = endZ + (to[2] - endZ) * slide
  return out
}

/** The bet's `e` at which the hand has let go. */
export function getBetLetGoAt(plan: BetCarryPlan) {
  return plan.travel * (plan.shove ? SHOVE_SHARE : BET_CARRY_SHARE)
}
