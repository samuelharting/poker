/**
 * (Hands round 4) How an opponent folds. Five styles, each a whole little performance inside the
 * fold cue (0..1 of its 0.98 s): what the hand does (avatarAnimator.ts, the 'fold' cue) and how
 * the cards travel (DesktopPokerRoom3D.tsx getFoldTossPose, from sampleFoldStyleToss here).
 *
 *  - flick:     pinch both cards, cock the wrist, a low snap toss that skids into the muck.
 *  - slap:      the hand comes up and slaps flat down on the cards, shoves them forward on the felt.
 *  - slide:     two fingers on the backs push the cards slowly away. Disgusted, head turned.
 *  - spin:      pinched and lifted, a sideways frisbee flick: the pair spins flat through the air.
 *  - reluctant: a slow reach, a hover and a head shake, then a soft short toss.
 *
 * Folded cards stay face down the whole way (PEEK RULE): no style tips a face toward anyone; the
 * spin turns the pair about the vertical only.
 */

export const FOLD_STYLES = ['flick', 'slap', 'slide', 'spin', 'reluctant'] as const
export type FoldStyleName = (typeof FOLD_STYLES)[number]
export const FOLD_FLICK = 0
export const FOLD_SLAP = 1
export const FOLD_SLIDE = 2
export const FOLD_SPIN = 3
export const FOLD_RELUCTANT = 4

export interface FoldStyleTiming {
  /** The cards come up off the felt into the fingers over this window (pinch styles). */
  grab: readonly [number, number]
  /** Palm or fingers on the cards (push styles): from here the cards ride the hand along the felt. */
  contact: number
  /** Let go. */
  release: number
  /** Touch down (the same as release for a push: the cards never leave the felt). */
  land: number
  /** Stopped in the muck. */
  stop: number
  /** Height of the flight's arc (seat units). */
  arc: number
  /** Turn of the pair about the vertical from release to stop (radians, before the seed's sign). */
  turn: number
  /** How far toward the board the cards touch down and stop (fractions of the way). */
  landReach: number
  stopReach: number
  /** Sideways offset of the muck spot (the dealer puck sits front-right). */
  side: number
  /** True: the cards fly. False: they are pushed and slide on the felt. */
  airborne: boolean
}

export const FOLD_STYLE_TIMING: readonly FoldStyleTiming[] = [
  // flick (the original toss, unchanged)
  { grab: [0.17, 0.27], contact: 0.17, release: 0.42, land: 0.66, stop: 0.9, arc: 0.09, turn: 1.3, landReach: 0.13, stopReach: 0.2, side: -0.3, airborne: true },
  // slap: palm down by 0.22, shove 0.24 to 0.44, the cards skid on alone
  { grab: [0.2, 0.22], contact: 0.21, release: 0.44, land: 0.44, stop: 0.78, arc: 0, turn: 0.35, landReach: 0.12, stopReach: 0.22, side: -0.12, airborne: false },
  // slide: fingertips on the backs by 0.26, a slow push to 0.64, a short glide
  { grab: [0.24, 0.27], contact: 0.26, release: 0.64, land: 0.64, stop: 0.84, arc: 0, turn: 0.15, landReach: 0.12, stopReach: 0.17, side: -0.06, airborne: false },
  // spin: pinched and lifted by 0.26, flung at 0.4, a high flat spin
  { grab: [0.14, 0.26], contact: 0.14, release: 0.4, land: 0.7, stop: 0.9, arc: 0.17, turn: 2 * Math.PI + 1.1, landReach: 0.15, stopReach: 0.2, side: -0.34, airborne: true },
  // reluctant: hover until 0.45, pinch, a soft short toss at 0.62
  { grab: [0.44, 0.54], contact: 0.44, release: 0.62, land: 0.78, stop: 0.92, arc: 0.045, turn: 0.6, landReach: 0.1, stopReach: 0.15, side: -0.22, airborne: true },
]

export function getFoldStyleTiming(style: number): FoldStyleTiming {
  return FOLD_STYLE_TIMING[style] ?? FOLD_STYLE_TIMING[0]!
}

export function foldStyleIndex(name: string): number {
  const index = (FOLD_STYLES as readonly string[]).indexOf(name)
  return index
}

function hash(text: string) {
  let h = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index)
    h = Math.imul(h, 16777619)
  }
  // Final avalanche (murmur3 fmix): nearby keys ('k1', 'k2') land far apart.
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** How often each style is dealt out: flick, slap, slide, spin, reluctant. The spin is only there for the dev hook. */
const FOLD_WEIGHTS = [1.3, 0.35, 1.3, 0, 0.8] as const

/**
 * Which style this fold gets. The same on every client (from the player and the fold's own action
 * key). Each player has a favourite (three times as likely) and a style they never use; a hot table
 * (a big bet faced) makes the slap and the reluctant fold likelier. Never the same style twice in a
 * row for one player (`previous`, -1 for none).
 */
export function pickFoldStyle(playerId: string, actionKey: string, tableHeat: number, previous: number): number {
  const favourite = Math.floor(hash(`fold-fav:${playerId}`) * FOLD_STYLES.length)
  const never = (favourite + 1 + Math.floor(hash(`fold-never:${playerId}`) * (FOLD_STYLES.length - 1))) % FOLD_STYLES.length
  const heat = Math.max(0, Math.min(1, tableHeat))
  const weights = FOLD_STYLES.map((_, style) => {
    if (style === previous || style === never) return 0
    // (People round: no frisbee throws, and a slap is for a hot table only.)
    let weight = FOLD_WEIGHTS[style]! * (style === favourite ? 3 : 1)
    if (style === FOLD_SLAP || style === FOLD_RELUCTANT) weight *= 1 + 1.5 * heat
    return weight
  })
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  if (total <= 0) return (Math.max(0, previous) + 1) % FOLD_STYLES.length
  let roll = hash(`fold:${playerId}:${actionKey}`) * total
  for (let style = 0; style < weights.length; style += 1) {
    roll -= weights[style]!
    if (roll < 0) return style
  }
  return weights.findIndex(weight => weight > 0)
}

/**
 * Push styles (slap, slide): how far the cards have been pushed toward the middle (seat units) at
 * cue progress `t`. One curve for both: the hand rides it until the release, the cards ride it to
 * the stop, so they leave the hand at its speed and glide on, braking. 0 for the other styles.
 */
export function getFoldPushDistance(style: number, t: number): number {
  const push = FOLD_PUSH[style]
  if (!push) return 0
  return push.distance * smooth((t - push.from) / (push.to - push.from))
}

/** Where the hand lets go along the push (the hand holds this after the release). */
export function getFoldPushHand(style: number, t: number): number {
  const timing = getFoldStyleTiming(style)
  return getFoldPushDistance(style, Math.min(t, timing.release))
}

const FOLD_PUSH: Record<number, { distance: number; from: number; to: number }> = {
  [FOLD_SLAP]: { distance: 0.36, from: 0.23, to: 0.78 },
  [FOLD_SLIDE]: { distance: 0.26, from: 0.27, to: 0.86 },
}

export interface FoldStyleTossSample {
  /** 0..1 from the release point to where the cards touch down (1 at once for a push). */
  flight: number
  /** 0..1 of the skid from the touch-down to where they stop. */
  skid: number
  /** Height above the straight line while in the air. */
  arc: number
  /** Yaw of the pair (radians). */
  yaw: number
  /** 0..1 how far the two cards have drifted apart. */
  spread: number
  /** 0 = solid, 1 = gone (they fade once they have stopped in the muck). */
  fade: number
}

export function createFoldStyleTossSample(): FoldStyleTossSample {
  return { flight: 0, skid: 0, arc: 0, yaw: 0, spread: 0, fade: 0 }
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smooth = (value: number) => {
  const x = clamp01(value)
  return x * x * (3 - 2 * x)
}

/** The cards from the moment they leave the hand (`t` the fold cue's 0..1, valid from the style's release). `seed` 0..1. */
export function sampleFoldStyleToss(style: number, t: number, seed: number, out: FoldStyleTossSample): FoldStyleTossSample {
  const timing = getFoldStyleTiming(style)
  const direction = seed < 0.5 ? -1 : 1
  const turn = timing.turn * (0.8 + 0.4 * ((seed * 5.17) % 1)) * direction
  const f = timing.airborne ? clamp01((t - timing.release) / Math.max(0.01, timing.land - timing.release)) : 1
  const k = clamp01((t - timing.land) / Math.max(0.01, timing.stop - timing.land))
  // A pushed pair leaves the hand at its speed and brakes; a thrown one hits and skids.
  const slide = 1 - (1 - k) * (1 - k) * (1 - k)
  out.flight = f
  out.skid = slide
  out.arc = timing.airborne ? Math.sin(f * Math.PI) * timing.arc : 0
  // The spin carries on through the air and brakes in the skid.
  out.yaw = timing.airborne ? turn * (f * 0.75 + slide * 0.25) : turn * slide
  out.spread = slide * (timing.airborne ? 1 : 0.6)
  out.fade = smooth((t - (timing.stop - 0.06)) / 0.14)
  return out
}
