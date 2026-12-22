import type { Vec3 } from './pokerActionPose'

/**
 * The dealer's deal as a pure, testable timeline.
 *
 * A schedule lists every card the dealer pitches (hole cards one round at a
 * time clockwise, or burn + board cards) with its release time and where it is
 * headed, all in the DEALER'S seat space (-Z faces the table, +X is their
 * right). getDealerPose turns a point on that timeline into hand targets, wrist
 * and head offsets and a finger-shape mix; getDealCardRelease says where the
 * card leaves the hand. Nothing here touches three.js or allocates per call, so
 * the same timeline can drive an avatar's IK targets (avatarAnimator), the
 * moment a card launches (the room) and the hero's first-person hands.
 */

/** The anchors the gesture reads; AvatarAnchors satisfies this structurally. */
export interface DealerAnchors {
  chin: Vec3
  chest: Vec3
  shoulderR: Vec3
  shoulderL: Vec3
  railR: Vec3
  railL: Vec3
  tap: Vec3
  cards: Vec3
  board: Vec3
}

export type DealCardKind = 'hole' | 'burn' | 'flop' | 'turn' | 'river'

export interface DealerCard {
  kind: DealCardKind
  /** Seconds after the schedule start that the card leaves the hand. */
  releaseAt: number
  /** Where it is headed, in the dealer's seat space (unused for a burn card). */
  target: Vec3
  /** Hole: the round (0 or 1). Board: the board slot (0..4). Burn: -1. */
  slot: number
}

export interface DealerSchedule {
  /** Scene time (seconds) the gesture starts; releaseAt is relative to it. */
  startedAt: number
  /** In release order. */
  cards: DealerCard[]
  /** Seconds until the hands are back on the rail. */
  duration: number
  /** Not a deal: both hands take the cards in and riffle the deck (seconds after the start). */
  shuffle?: { from: number; seconds: number }
}

/** The next dealer's hands while the last hand's cards come in: reaching for them, then the riffle, then holding the deck. */
export function buildShuffleSchedule(startedAt: number, gatherSeconds: number, shuffleSeconds: number, holdSeconds: number): DealerSchedule {
  return { startedAt, cards: [], duration: gatherSeconds + shuffleSeconds + holdSeconds, shuffle: { from: gatherSeconds, seconds: shuffleSeconds } }
}

/** Today's stagger when nobody physically deals (seconds between hole cards). */
export const DEAL_DEFAULT_STEP_SECONDS = 0.05
/** Seconds the dealer takes to reach for the deck before the first hole card. */
export const DEAL_HOLE_LEAD_SECONDS = 0.26
/**
 * Hole cards take about this long in all, then the step is clamped. (Was 2.4: the first player was
 * already acting while the last cards were still being pitched.)
 */
const HOLE_DEAL_TARGET_SECONDS = 1.3
const HOLE_STEP_MIN = 0.085
const HOLE_STEP_MAX = 0.16
/** Seconds from reaching to the first burn card (board deals). */
export const DEAL_BOARD_LEAD_SECONDS = 0.3
/** Burn card to the first card of its street, and the gap between flop cards. */
const BURN_TO_CARD_SECONDS = 0.22
const FLOP_CARD_GAP_SECONDS = 0.24
/** Last card of a street to the next street's burn card (all-in runouts). */
const STREET_GAP_SECONDS = 0.66
/** Hands stay out this long after the last release before heading back. */
const FOLLOW_THROUGH_SECONDS = 0.14
const RETURN_SECONDS = 0.42
/**
 * The animator's springs lag the target by about this much, so the pose is
 * evaluated this far ahead: the visible flick then lands as the card launches.
 * Pass 0 for hands that track the timeline exactly (first-person hands).
 */
export const DEAL_POSE_LEAD_SECONDS = 0.09
/**
 * The hero's first-person hands follow the pose through a quicker spring (about 0.05 s
 * of lag, measured on real deals: the fingers' peak opening landed ~40 ms before the
 * card left), so they need less lead for the flick to land on the release.
 */
export const DEAL_POSE_LEAD_FIRST_PERSON_SECONDS = 0.05

export interface DealTiming {
  /** Seconds before the first card leaves the hand. */
  lead: number
  /** Seconds between consecutive hole cards. */
  step: number
}

/** Hole-card timing: a dealer pitching by hand, or today's quick fan from the deck. */
export function getHoleDealTiming(dealtSeats: number, avatarDeals: boolean): DealTiming {
  if (!avatarDeals) return { lead: 0, step: DEAL_DEFAULT_STEP_SECONDS }
  const cards = Math.max(1, dealtSeats) * 2
  return { lead: DEAL_HOLE_LEAD_SECONDS, step: clamp(HOLE_DEAL_TARGET_SECONDS / cards, HOLE_STEP_MIN, HOLE_STEP_MAX) }
}

/** Seconds (from the deal start) hole card `round` of the seat at `order` leaves the hand. */
export function getHoleCardDelay(order: number, round: number, dealtSeats: number, timing: DealTiming): number {
  return timing.lead + (round * Math.max(1, dealtSeats) + order) * timing.step
}

/** A card thrown across the table flies longer the further it goes. */
export function getDealFlightSeconds(distance: number, baseSeconds: number): number {
  if (!(distance > 0)) return baseSeconds
  return clamp(0.24 + distance * 0.055, baseSeconds, 0.72)
}

// ---------------------------------------------------------------------------
// How a dealt card moves. Pure curves of the card's own 0..1 progress (the
// flight times above are unchanged), seeded so every client sees the same
// spin, and written into a caller-owned sample (nothing allocated per frame).
// ---------------------------------------------------------------------------

/** Share of a dealt card's time spent in the air; the rest is its slide on the felt. */
export const DEAL_TOUCHDOWN = 0.64
/** Share of the distance covered when it touches down. */
export const DEAL_TOUCHDOWN_TRAVEL = 0.86
/** Peak loft above the straight hand-to-felt line (it is pitched low and flat). */
export const DEAL_LOFT = 0.07
/** In-plane turns (of PI) a pitched card makes on its way: least and extra. */
export const DEAL_SPIN_TURNS_MIN = 1.1
export const DEAL_SPIN_TURNS_EXTRA = 0.9

export interface DealtCardSample {
  /** 0..1 of the way from the hand to the card's resting spot (horizontal). */
  travel: number
  /** 1 at the hand's height, 0 once it is down on the felt. */
  height: number
  /** Extra lift above that line (the loft, then one small skip as it lands). */
  lift: number
  /** In-plane yaw still to unwind (radians); exactly 0 at rest. */
  spin: number
  /** Paper bend across the card's width (sagitta in card widths, + = edges toward the printed face); 0 at rest. */
  bend: number
  /** Paper bend along its length, the same way; 0 at rest. */
  flex: number
  /** The spinning card's wobble out of its own plane (radians, about the two level axes); 0 once it is down. */
  tiltX: number
  tiltZ: number
}

export function createDealtCardSample(): DealtCardSample {
  return { travel: 0, height: 1, lift: 0, spin: 0, bend: 0, flex: 0, tiltX: 0, tiltZ: 0 }
}

/** How far the stock whips along its length as it leaves the fingers, and how far it wobbles as it spins. */
export const DEAL_FLEX = 0.085
export const DEAL_WOBBLE = 0.13

/**
 * A pitched card at `progress` (0 = leaving the hand, 1 = at rest): it flies
 * low and flat while spinning, touches down short of its spot, then slides the
 * rest of the way against the felt's friction and rocks a hair past square
 * before it stops. `seed` is any 0..1 value fixed for this card; `spinScale`
 * scales the number of turns (board cards barely turn).
 */
export function sampleDealtCard(progress: number, seed: number, spinScale: number, out: DealtCardSample): DealtCardSample {
  const p = clamp01(progress)
  const direction = seed < 0.5 ? -1 : 1
  const turns = (DEAL_SPIN_TURNS_MIN + DEAL_SPIN_TURNS_EXTRA * ((seed * 7.31) % 1)) * Math.PI * spinScale
  out.bend = 0
  out.flex = 0
  out.tiltX = 0
  out.tiltZ = 0
  if (p >= 1) {
    out.travel = 1
    out.height = 0
    out.lift = 0
    out.spin = 0
    return out
  }
  // The spin bleeds off all the way in: most of it in the air, the last of it against the cloth.
  const unwound = Math.pow(1 - p, 1.6)
  if (p < DEAL_TOUCHDOWN) {
    const a = p / DEAL_TOUCHDOWN
    out.travel = DEAL_TOUCHDOWN_TRAVEL * a
    out.height = 1 - a * a
    out.lift = DEAL_LOFT * Math.sin(a * Math.PI)
    out.spin = direction * turns * unwound
    // Thin stock: snapped off the thumb it whips once along its length, then flutters less and
    // less; and like any spun disc it does not fly quite level. (Always clear of the felt: both
    // die out with its height.)
    const air = Math.sin(a * Math.PI)
    out.flex = DEAL_FLEX * Math.cos(a * Math.PI * 2.6 + seed * 1.4) * (1 - a) * (0.35 + 0.65 * smooth(a / 0.12))
    const phase = seed * 6.283 + a * Math.PI * 3 * direction
    out.tiltX = DEAL_WOBBLE * air * Math.cos(phase)
    out.tiltZ = DEAL_WOBBLE * air * Math.sin(phase)
    return out
  }
  const s = (p - DEAL_TOUCHDOWN) / (1 - DEAL_TOUCHDOWN)
  out.travel = DEAL_TOUCHDOWN_TRAVEL + (1 - DEAL_TOUCHDOWN_TRAVEL) * (1 - (1 - s) * (1 - s))
  out.height = 0
  // One low skip off the felt as the leading edge bites.
  out.lift = s < 0.3 ? 0.012 * Math.sin((s / 0.3) * Math.PI) : 0
  // The nose digs into the cloth and the card bows for a blink, then the slide flattens it.
  out.flex = s < 0.55 ? 0.045 * Math.sin((s / 0.55) * Math.PI) * (1 - s) : 0
  out.spin = direction * (turns * unwound - 0.07 * Math.sin(s * Math.PI) * (1 - s))
  return out
}

/**
 * Seconds from a board card leaving the hand to lying at rest (slide, turn,
 * rock: see sampleBoardCardTurn). cardMeshes re-exports it as BOARD_DEAL_SECONDS.
 */
export const BOARD_CARD_DEAL_SECONDS = 0.62

/** The deepest bow (sagitta in card widths) of a card peeled off the felt and turned over by one edge. */
export const TURN_BEND = 0.17

/**
 * The paper's bend while a card is turned over sideways, `f` 0..1 of the turn. The lifted edge
 * leads and the middle trails after it, so the stock is bowed the same way round the whole turn:
 * most of all just after it is peeled off the felt, easing as it comes over. Returned as the
 * sagitta across the card (negative: the printed face bulges out).
 */
export function getTurnBend(f: number): number {
  const u = clamp01(f)
  if (u <= 0 || u >= 1) return 0
  return -TURN_BEND * Math.sin(Math.PI * Math.pow(u, 0.62))
}

/** After it slaps down the stock springs once the other way and lies flat: `u` 0..1 of that time. */
export function getSlapBend(u: number): number {
  if (!(u > 0) || u >= 1) return 0
  return 0.05 * Math.sin(u * Math.PI * 2) * (1 - u) * (1 - u)
}

/** A board card's time: slid out face down, turned up on its far edge, then rocking onto its prop. */
export const BOARD_TURN_SLIDE_END = 0.42
export const BOARD_TURN_FLIP_END = 0.88
/** How far (radians) the turned card rocks past its resting lean before it settles. */
export const BOARD_TURN_ROCK = 0.13

export interface BoardTurnSample extends DealtCardSample {
  /** 0 = lying face down, 1 = turned up at its resting lean. */
  turn: number
  /** Extra lean past the resting angle (radians) while it rocks to a stop; 0 at rest. */
  rock: number
}

export function createBoardTurnSample(): BoardTurnSample {
  return { ...createDealtCardSample(), turn: 0, rock: 0 }
}

/** On the felt at its spot: every flight field at rest. */
function setDown(out: DealtCardSample) {
  out.travel = 1
  out.height = 0
  out.lift = 0
  out.spin = 0
  out.bend = 0
  out.flex = 0
  out.tiltX = 0
  out.tiltZ = 0
}

/**
 * A community card at `progress` of its deal: it slides out face down (as
 * sampleDealtCard), then its near edge is lifted and it turns over on its far
 * edge, slow off the felt and quick onto its prop, and rocks once before it is
 * still. At progress 1 it is exactly at rest (travel 1, turn 1, everything else 0).
 */
export function sampleBoardCardTurn(progress: number, seed: number, out: BoardTurnSample): BoardTurnSample {
  const p = clamp01(progress)
  if (p < BOARD_TURN_SLIDE_END) {
    sampleDealtCard(p / BOARD_TURN_SLIDE_END, seed, 0.22, out)
    out.turn = 0
    out.rock = 0
    return out
  }
  setDown(out)
  if (p < BOARD_TURN_FLIP_END) {
    const f = (p - BOARD_TURN_SLIDE_END) / (BOARD_TURN_FLIP_END - BOARD_TURN_SLIDE_END)
    out.bend = getTurnBend(f)
    // Picked up gently, then it falls onto its prop: it arrives still moving.
    out.turn = 0.45 * smooth(f) + 0.55 * Math.pow(f, 2.4)
    out.rock = 0
    return out
  }
  const u = (p - BOARD_TURN_FLIP_END) / (1 - BOARD_TURN_FLIP_END)
  out.turn = 1
  out.bend = getSlapBend(u)
  out.rock = p >= 1 ? 0 : BOARD_TURN_ROCK * Math.sin(u * Math.PI) * (1 - u)
  return out
}

// ---------------------------------------------------------------------------
// Settling curves shared by the board, the showdown flip and the burn pile.
// Pure functions of time (frame-rate independent), exact at both ends.
// ---------------------------------------------------------------------------

/**
 * A damped spring's step response, 0 -> 1 over `u` 0..1 of its time: a quick
 * rise, one overshoot (about e^(-pi z / sqrt(1 - z^2)) for damping z: 0.6 is
 * ~9%), a faint ring, and exactly 1 from u = 1 on (the last of the ring is
 * blended out over the final quarter, so nothing pops when it stops).
 */
export function springStep(u: number, damping = 0.6, frequency = 11): number {
  if (!(u > 0)) return 0
  if (u >= 1) return 1
  const z = clamp(damping, 0.05, 0.95)
  const wd = frequency * Math.sqrt(1 - z * z)
  const decay = Math.exp(-z * frequency * u)
  const x = 1 - decay * (Math.cos(wd * u) + (z / Math.sqrt(1 - z * z)) * Math.sin(wd * u))
  const w = smooth((u - 0.75) / 0.25)
  return x + (1 - x) * w
}

/**
 * Frame-rate independent chase: where `current` is after `dt` seconds of
 * closing on `target` at `rate` per second (1 - e^(-rate dt) of the gap).
 */
export function expApproach(current: number, target: number, rate: number, dt: number): number {
  if (!(dt > 0)) return current
  return target + (current - target) * Math.exp(-rate * dt)
}

// ---------------------------------------------------------------------------
// The flop: three cards pitched out together as one face-down pile, turned
// over as one, then spread left to right with a finger (the bottom card stays
// on the first spot, the top card runs furthest), each settling onto its lean.
// ---------------------------------------------------------------------------

/** Seconds from the pile leaving the hand to the third card lying still on its lean. */
export const FLOP_SPREAD_SECONDS = 1.3
/** Shares of that time: the pile stops, the pile is face up, the spread starts and ends, the lean begins. */
export const FLOP_PILE_LAND = 0.22
export const FLOP_FLIP_END = 0.46
export const FLOP_SPREAD_START = 0.52
export const FLOP_SPREAD_END = 0.8
const FLOP_LEAN_START = 0.7
/** Card 1 (the middle card) is dragged out this share of the spread after the top card starts. */
const FLOP_MIDDLE_LAG = 0.14

export interface FlopSpreadSample extends BoardTurnSample {
  /** 0 = in the pile on the first card's spot, 1 = on its own spot. */
  spread: number
  /** 0..1 how much of its resting lean it has (a spring: briefly a little past 1). */
  lean: number
  /** 1 while it lies on the pile (above the cards under it), 0 once it is spread clear. */
  stacked: number
}

export function createFlopSpreadSample(): FlopSpreadSample {
  return { ...createDealtCardSample(), turn: 0, rock: 0, spread: 0, lean: 0, stacked: 1 }
}

/** How far a flop card has been run out (0..1), as a felt-braked slide. */
function flopSpreadTravel(s: number, index: number) {
  // (The bottom card does not move: its pile spot is its own spot. It runs the same curve
  // so nothing about it jumps.)
  const start = index === 1 ? FLOP_MIDDLE_LAG : 0
  const k = clamp01((s - start) / (1 - start))
  return 1 - Math.pow(1 - k, 2.4)
}

/**
 * Flop card `index` (0..2, its board slot) at `progress` of FLOP_SPREAD_SECONDS.
 * `seed` is the PILE's seed (the same for all three, so they fly as one).
 * At progress 1 every field is exactly at rest: travel 1, turn 1, spread 1,
 * lean 1, everything else 0.
 */
export function sampleFlopSpread(progress: number, index: number, seed: number, out: FlopSpreadSample): FlopSpreadSample {
  const p = clamp01(progress)
  out.rock = 0
  if (p >= 1) {
    setDown(out)
    out.turn = 1
    out.spread = 1
    out.lean = 1
    out.stacked = 0
    return out
  }
  if (p < FLOP_PILE_LAND) {
    // Pitched low and flat as one squared pile, it lands short and slides to a stop.
    sampleDealtCard(p / FLOP_PILE_LAND, seed, 0.22, out)
    out.turn = 0
    out.spread = 0
    out.lean = 0
    out.stacked = 1
    return out
  }
  setDown(out)
  if (p < FLOP_FLIP_END) {
    // Turned over as one: picked up gently by the near edge, it falls face up still moving.
    const f = (p - FLOP_PILE_LAND) / (FLOP_FLIP_END - FLOP_PILE_LAND)
    out.turn = 0.45 * smooth(f) + 0.55 * Math.pow(f, 2.4)
    // (Three cards together are stiffer than one.)
    out.bend = getTurnBend(f) * 0.8
    out.spread = 0
    out.lean = 0
    out.stacked = 1
    return out
  }
  out.turn = 1
  // The face-up pile slaps down: one small hop that dies before the spread.
  const h = clamp01((p - FLOP_FLIP_END) / (FLOP_SPREAD_START - FLOP_FLIP_END))
  out.lift = h < 1 ? 0.012 * Math.sin(h * Math.PI) * (1 - h) : 0
  out.bend = getSlapBend(h)
  const s = clamp01((p - FLOP_SPREAD_START) / (FLOP_SPREAD_END - FLOP_SPREAD_START))
  out.spread = flopSpreadTravel(s, index)
  // It drops off the card under it as it clears it.
  out.stacked = 1 - smooth(out.spread)
  // Once clear of its neighbours, each card falls back onto its lean (the bottom card first).
  const leanStart = FLOP_LEAN_START + index * 0.03
  out.lean = springStep((p - leanStart) / (1 - leanStart), 0.6, 7.4)
  return out
}

/** When (seconds into the flop) the pile lands, is turned face up, and starts to spread: for the sounds. */
export const FLOP_SPREAD_BEATS = {
  land: FLOP_PILE_LAND * FLOP_SPREAD_SECONDS,
  flip: FLOP_FLIP_END * FLOP_SPREAD_SECONDS,
  spread: FLOP_SPREAD_START * FLOP_SPREAD_SECONDS,
} as const

// ---------------------------------------------------------------------------
// A burn card: pitched face down onto the burn pile beside the deck. Seconds
// from leaving the hand to lying still; it is a dealt card (sampleDealtCard)
// with less spin.
// ---------------------------------------------------------------------------

export const BURN_DEAL_SECONDS = 0.46
export const BURN_SPIN_SCALE = 0.4

// ---------------------------------------------------------------------------
// The showdown flip: a hole card is picked up by its near edge, turned over on
// its long edge, and dropped face up with one small bounce.
// ---------------------------------------------------------------------------

/** Seconds one card takes to turn over at showdown, and the gap before the second card starts. */
export const SHOWDOWN_FLIP_SECONDS = 0.52
/** Share of the flip at which the card slaps down on the felt. */
export const SHOWDOWN_FLIP_SLAP_AT = 0.82
export const SHOWDOWN_FLIP_STAGGER_SECONDS = 0.09
/** Peak height (table units) the card is lifted to while it turns, and its landing bounce. */
export const SHOWDOWN_FLIP_LIFT = 0.03
const SHOWDOWN_FLIP_BOUNCE = 0.012

export interface ShowdownFlipSample {
  /** 0 = as it was, 1 = fully turned over. */
  turn: number
  /** Height above its resting spot (table units). Never below 0. */
  lift: number
  /** Paper bend across the card (see getTurnBend); 0 at rest. */
  bend: number
}

export function createShowdownFlipSample(): ShowdownFlipSample {
  return { turn: 0, lift: 0, bend: 0 }
}

/** The flip at `t` 0..1 of SHOWDOWN_FLIP_SECONDS. Exactly turned over and at rest from t = 1. */
export function sampleShowdownFlip(t: number, out: ShowdownFlipSample): ShowdownFlipSample {
  const p = clamp01(t)
  out.bend = 0
  if (p >= 1) {
    out.turn = 1
    out.lift = 0
    return out
  }
  // Peeled slowly off the felt, then snapped over: still speeding up as it hits its face.
  const r = clamp01((p - 0.04) / (SHOWDOWN_FLIP_SLAP_AT - 0.04))
  out.turn = 0.35 * smooth(r) + 0.65 * Math.pow(r, 2.8)
  // Peeled up by one edge from the first moment, bowed through the turn, sprung flat by the slap.
  out.bend = p < SHOWDOWN_FLIP_SLAP_AT ? getTurnBend(p / SHOWDOWN_FLIP_SLAP_AT) : getSlapBend((p - SHOWDOWN_FLIP_SLAP_AT) / (1 - SHOWDOWN_FLIP_SLAP_AT))
  if (p < 0.3) {
    // Picked up: the near edge rises first.
    out.lift = SHOWDOWN_FLIP_LIFT * smooth(p / 0.3)
  } else if (p < 0.82) {
    // Held up through the turn, then let fall (it accelerates onto the felt).
    const d = (p - 0.3) / 0.52
    out.lift = SHOWDOWN_FLIP_LIFT * (1 - d * d)
  } else {
    // One small bounce as it slaps down, dead by the end.
    const b = (p - 0.82) / 0.18
    out.lift = SHOWDOWN_FLIP_BOUNCE * Math.sin(b * Math.PI) * (1 - b)
  }
  return out
}

// ---------------------------------------------------------------------------
// Winning board cards: lifted a hair on a soft spring, one after another.
// ---------------------------------------------------------------------------

/** How high (table units) a board card in the winning hand rises, how long it takes, and the stagger along the board. */
export const WINNER_LIFT = 0.035
export const WINNER_LIFT_SECONDS = 0.5
export const WINNER_LIFT_STAGGER_SECONDS = 0.07

/** Lift of a winning board card `since` seconds after the winners were lit (`order` = its place among them). */
export function getWinnerLift(since: number, order: number): number {
  return WINNER_LIFT * springStep((since - order * WINNER_LIFT_STAGGER_SECONDS) / WINNER_LIFT_SECONDS, 0.5, 10)
}

/** A folded hand's toss, as fractions of the fold cue: let go, touch down, stopped. */
export const FOLD_RELEASE_AT = 0.42
export const FOLD_LAND_AT = 0.66
export const FOLD_STOP_AT = 0.9

export interface FoldTossSample {
  /** 0..1 from the release point to where the cards touch down. */
  flight: number
  /** 0..1 of the skid from the touch-down to where they stop. */
  skid: number
  /** Height above the straight line while in the air. */
  arc: number
  /** Yaw of the pair (radians): it keeps turning through the skid and stops. */
  yaw: number
  /** 0..1 how far the two cards have drifted apart. */
  spread: number
  /** 0 = solid, 1 = gone (they fade once they have stopped in the muck). */
  fade: number
}

export function createFoldTossSample(): FoldTossSample {
  return { flight: 0, skid: 0, arc: 0, yaw: 0, spread: 0, fade: 0 }
}

/**
 * Mucked cards from the moment they leave the fingers (`t` is the fold cue's
 * 0..1 progress, valid from FOLD_RELEASE_AT): a low spinning toss, then a skid
 * that dies against the felt while the two cards slip apart. `seed` 0..1.
 */
export function sampleFoldToss(t: number, seed: number, out: FoldTossSample): FoldTossSample {
  const direction = seed < 0.5 ? -1 : 1
  const turn = (0.9 + 0.8 * ((seed * 5.17) % 1)) * direction
  const f = clamp01((t - FOLD_RELEASE_AT) / (FOLD_LAND_AT - FOLD_RELEASE_AT))
  const k = clamp01((t - FOLD_LAND_AT) / (FOLD_STOP_AT - FOLD_LAND_AT))
  const slide = 1 - (1 - k) * (1 - k) * (1 - k)
  out.flight = f
  out.skid = slide
  out.arc = Math.sin(f * Math.PI) * 0.09
  // Constant spin in the air, braking with the skid.
  out.yaw = turn * (f * 0.7 + slide * 0.3)
  out.spread = slide
  out.fade = smooth((t - 0.8) / 0.18)
  return out
}

/** Who may deal with their hands: a seated, awake, in-hand player (or the hero, via first-person hands), no reduced motion. */
export function canDealerDeal(options: {
  reducedMotion: boolean
  isHero: boolean
  hasRig: boolean
  away: boolean
  passedOut: boolean
  folded: boolean
}): boolean {
  if (options.reducedMotion || options.away || options.passedOut || options.folded) return false
  return options.isHero || options.hasRig
}

/**
 * Hole-card deal: `targets` are where each dealt seat's cards lie, in dealing
 * order (clockwise from the button; the dealer's own seat last). Two rounds.
 */
export function buildHoleDealSchedule(startedAt: number, targets: readonly Vec3[], timing: DealTiming): DealerSchedule {
  const count = targets.length
  const cards: DealerCard[] = []
  for (let round = 0; round < 2; round += 1) {
    for (let order = 0; order < count; order += 1) {
      cards.push({
        kind: 'hole',
        releaseAt: getHoleCardDelay(order, round, count, timing),
        target: [targets[order]![0], targets[order]![1], targets[order]![2]],
        slot: round,
      })
    }
  }
  return finishSchedule(startedAt, cards)
}

export interface BoardDealEntry {
  kind: DealCardKind
  /** Board slot (0..4), or -1 for a burn card. */
  slot: number
  /** Seconds after the board deal starts. */
  offset: number
}

export interface BoardDealOptions {
  /** Seconds before the first burn card (the dealer's reach). Default DEAL_BOARD_LEAD_SECONDS; 0 when the deck deals itself. */
  lead?: number
  /** A whole flop (slots 0, 1 and 2 together) goes out as one pile at one moment, to be turned and spread (sampleFlopSpread). */
  flopPile?: boolean
}

/** True when `slots` holds the whole flop, so it can go out as one pile. */
export function isWholeFlop(slots: readonly number[]): boolean {
  return slots.includes(0) && slots.includes(1) && slots.includes(2)
}

/**
 * Burn-then-deal plan for the board slots about to be dealt (ascending): a
 * burn before the flop, the turn and the river, the flop in a quick spread
 * (or, with `flopPile`, as one pile released at one moment).
 */
export function planBoardDeal(slots: readonly number[], options: BoardDealOptions = {}): BoardDealEntry[] {
  const plan: BoardDealEntry[] = []
  let at = options.lead ?? DEAL_BOARD_LEAD_SECONDS
  let lastStreet = -1
  let first = true
  const pile = options.flopPile === true && isWholeFlop(slots)
  for (const slot of slots) {
    const street = slot < 3 ? 0 : slot - 2
    if (street !== lastStreet) {
      if (!first) at += STREET_GAP_SECONDS
      plan.push({ kind: 'burn', slot: -1, offset: at })
      at += BURN_TO_CARD_SECONDS
      lastStreet = street
    } else if (!(pile && street === 0)) {
      at += FLOP_CARD_GAP_SECONDS
    }
    plan.push({ kind: street === 0 ? 'flop' : street === 1 ? 'turn' : 'river', slot, offset: at })
    first = false
  }
  // A flop that goes out as one pile still takes its time on the felt (turn, spread) before the next street.
  if (pile) {
    const flopAt = plan.find(entry => entry.kind === 'flop')!.offset
    // (The pile goes at the first flop card's moment, so the later streets already moved up by
    // the two flop gaps; they wait as long after the spread as they used to after the third card.)
    const extra = FLOP_SPREAD_SECONDS - BOARD_CARD_DEAL_SECONDS
    for (const entry of plan) if (entry.offset > flopAt && extra > 0) entry.offset += extra
  }
  return plan
}

/** Burn cards only, in deal order (their offsets). */
export function getBurnOffsets(plan: readonly BoardDealEntry[]): number[] {
  const offsets: number[] = []
  for (const entry of plan) if (entry.kind === 'burn') offsets.push(entry.offset)
  return offsets
}

/** Board cards only (no burn cards), in deal order, as the room's slots need them. */
export function getBoardCardOffsets(plan: readonly BoardDealEntry[]): number[] {
  const offsets: number[] = []
  for (const entry of plan) if (entry.slot >= 0) offsets.push(entry.offset)
  return offsets
}

/** `slotTargets[slot]` is where board slot `slot` lies, in the dealer's seat space. */
export function buildBoardDealSchedule(startedAt: number, plan: readonly BoardDealEntry[], slotTargets: readonly Vec3[]): DealerSchedule {
  const cards: DealerCard[] = []
  plan.forEach((entry, index) => {
    // Cards let go at the same moment (the flop as one pile) are one stroke of the hand, aimed
    // at the first of them; the others leave with it (their launch asks for the first card's release).
    const before = index > 0 ? plan[index - 1]! : null
    if (before && entry.kind !== 'burn' && before.kind === entry.kind && before.offset === entry.offset) return
    const target = entry.slot >= 0 ? slotTargets[entry.slot] ?? [0, 0, 0] : [0, 0, 0]
    cards.push({ kind: entry.kind, releaseAt: entry.offset, target: [target[0], target[1], target[2]], slot: entry.slot })
  })
  return finishSchedule(startedAt, cards)
}

function finishSchedule(startedAt: number, cards: DealerCard[]): DealerSchedule {
  const last = cards.length > 0 ? cards[cards.length - 1]!.releaseAt : 0
  return { startedAt, cards, duration: last + FOLLOW_THROUGH_SECONDS + RETURN_SECONDS + 0.1 }
}

/** The hole card for `order`/`round` or the board card for `slot`: its index in schedule.cards (-1 when absent). */
export function findDealCard(schedule: DealerSchedule, kind: 'hole' | 'board', order: number, round: number, count: number): number {
  if (kind === 'hole') {
    const index = round * count + order
    return index >= 0 && index < schedule.cards.length && schedule.cards[index]!.kind === 'hole' ? index : -1
  }
  // `order` is the board slot.
  for (let index = 0; index < schedule.cards.length; index += 1) {
    const card = schedule.cards[index]!
    if (card.kind !== 'burn' && card.kind !== 'hole' && card.slot === order) return index
  }
  return -1
}

export interface DealerPose {
  /** 0..1 how much of the gesture is in force (eased in over the reach, out after the last card). */
  weight: number
  /** Seat-space wrist targets. */
  handR: Vec3
  handL: Vec3
  /** Head-turn offsets (radians): yaw toward the recipient, pitch down toward the deck / cards. */
  headYaw: number
  headPitch: number
  /** WristR additive rotation (x cock / snap, y, z). */
  wristR: Vec3
  /** Right hand frame: yaw toward the midline, pitch (fingers up), roll. */
  frameYaw: number
  framePitch: number
  frameRoll: number
  /** Right hand shape mix (already scaled by nothing: apply with `weight`). */
  pinch: number
  cock: number
  snap: number
  /** Legacy 0..1 finger curls. */
  curlR: number
  curlL: number
  /** The left hand holds the deck (0..1). */
  holdL: number
  /** Index (in schedule.cards) of the next card to leave the hand. */
  index: number
  /** Cards already released. */
  released: number
}

export function createDealerPose(): DealerPose {
  return {
    weight: 0,
    handR: [0, 0, 0],
    handL: [0, 0, 0],
    headYaw: 0,
    headPitch: 0,
    wristR: [0, 0, 0],
    frameYaw: 0,
    framePitch: 0,
    frameRoll: 0,
    pinch: 0,
    cock: 0,
    snap: 0,
    curlR: 0,
    curlL: 0,
    holdL: 0,
    index: 0,
    released: 0,
  }
}

function clamp(value: number, min: number, max: number) {
  return value < min ? min : value > max ? max : value
}

function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function smooth(value: number) {
  const x = clamp01(value)
  return x * x * (3 - 2 * x)
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

/** First card of an interval has no earlier release: it starts this long before. */
const FIRST_INTERVAL_SECONDS = 0.3
const BURN_DIRECTION: readonly [number, number] = [-0.5, -0.87]

const deck: Vec3 = [0, 0, 0]
const spotNext: Vec3 = [0, 0, 0]
const spotPrev: Vec3 = [0, 0, 0]
const cockSpot: Vec3 = [0, 0, 0]
const direction: [number, number] = [0, -1]

/** Where the deck sits: just inside the felt edge in front of the dealer, a touch to the right of centre. */
export function getDealerDeckSpot(anchors: DealerAnchors, out: Vec3): Vec3 {
  out[0] = anchors.tap[0] * 0.3
  out[1] = anchors.tap[1] + 0.09
  out[2] = anchors.tap[2] + 0.1
  return out
}

/** Horizontal unit direction (x, z) from the deck toward a card's target. */
function directionTo(card: DealerCard, from: Vec3, out: [number, number]) {
  let dx: number
  let dz: number
  if (card.kind === 'burn') {
    dx = BURN_DIRECTION[0]
    dz = BURN_DIRECTION[1]
  } else {
    dx = card.target[0] - from[0]
    dz = card.target[2] - from[2]
  }
  const length = Math.hypot(dx, dz)
  if (length < 1e-4) {
    out[0] = 0
    out[1] = -1
  } else {
    out[0] = dx / length
    out[1] = dz / length
  }
}

/** How far past the deck the hand carries a card on the way out (seat units). */
function pitchReach(card: DealerCard, interval: number) {
  if (card.kind === 'burn') return 0.12
  if (card.kind === 'hole') return 0.1 + 0.08 * clamp01((interval - HOLE_STEP_MIN) / (HOLE_STEP_MAX - HOLE_STEP_MIN))
  return 0.3
}

/** How hard the wrist snaps on release. */
function snapScale(card: DealerCard) {
  return card.kind === 'burn' ? 0.35 : card.kind === 'hole' ? 1 : 0.7
}

/** The hand's spot at the moment `card` is released (the wrist), written to `out`. */
function releaseSpot(card: DealerCard, interval: number, anchors: DealerAnchors, out: Vec3) {
  getDealerDeckSpot(anchors, deck)
  directionTo(card, deck, direction)
  const reach = pitchReach(card, interval)
  out[0] = deck[0] + direction[0] * reach
  out[1] = deck[1] + (card.kind === 'hole' ? 0.045 : 0.09)
  out[2] = deck[2] + direction[1] * reach
  return out
}

function intervalBefore(cards: readonly DealerCard[], index: number) {
  return index > 0 ? cards[index]!.releaseAt - cards[index - 1]!.releaseAt : FIRST_INTERVAL_SECONDS
}

/**
 * Where card `index` leaves the hand, in the dealer's seat space: the fingertips
 * at the flick (a little past the wrist). Used when there is no rig to read.
 */
export function getDealCardRelease(schedule: DealerSchedule, index: number, anchors: DealerAnchors, out: Vec3): Vec3 {
  const card = schedule.cards[index]
  if (!card) {
    getDealerDeckSpot(anchors, out)
    return out
  }
  releaseSpot(card, intervalBefore(schedule.cards, index), anchors, out)
  directionTo(card, deck, direction)
  out[0] += direction[0] * 0.1
  out[1] -= 0.015
  out[2] += direction[1] * 0.1
  return out
}

function yawToward(card: DealerCard, anchors: DealerAnchors) {
  if (card.kind === 'burn') return 0.12
  const dx = card.target[0] - anchors.chin[0]
  const dz = card.target[2] - anchors.chin[2]
  const yaw = Math.atan2(-dx, -dz)
  return Number.isFinite(yaw) ? clamp(yaw, -1.15, 1.15) : 0
}

function pitchToward(card: DealerCard, anchors: DealerAnchors) {
  if (card.kind === 'burn') return 0.2
  const dx = card.target[0] - anchors.chin[0]
  const dz = card.target[2] - anchors.chin[2]
  const distance = Math.hypot(dx, dz)
  const drop = anchors.chin[1] - card.target[1]
  const pitch = Math.atan2(drop, Math.max(0.3, distance)) * 0.5
  // The board is a glance up from the deck; a seat's cards are a look down at them.
  return clamp(pitch - (card.kind === 'hole' ? 0 : 0.05), -0.05, 0.36)
}

const DECK_LOOK_PITCH = 0.22

/**
 * The dealer's pose `elapsed` seconds into `schedule`. Allocation-free: writes
 * into (and returns) `out`. Weight is 0 outside the gesture.
 *
 * Each card is one stroke: the hand comes back to the deck (fingers closing in
 * a relaxed pinch), draws back and cocks (fingers curl behind the thumb), then
 * snaps out toward the recipient and lets the card go. The head swings from the
 * deck to the recipient and is on them as the card leaves.
 */
export function getDealerPose(
  elapsed: number,
  schedule: DealerSchedule | null,
  anchors: DealerAnchors,
  out: DealerPose,
  poseLead = DEAL_POSE_LEAD_SECONDS
): DealerPose {
  out.weight = 0
  out.released = 0
  out.index = 0
  if (schedule?.shuffle) return getShufflePose(elapsed, schedule, anchors, out)
  if (!schedule || schedule.cards.length === 0 || !Number.isFinite(elapsed) || elapsed < 0 || elapsed > schedule.duration) return out
  const cards = schedule.cards
  const count = cards.length
  const t = elapsed + poseLead
  const first = cards[0]!.releaseAt
  const last = cards[count - 1]!.releaseAt

  let index = 0
  while (index < count && cards[index]!.releaseAt < t) index += 1
  const done = index >= count
  const target = cards[done ? count - 1 : index]!
  const prev = index > 0 ? cards[index - 1]! : null

  const intervalEnd = target.releaseAt
  const interval = done ? intervalBefore(cards, count - 1) : intervalBefore(cards, index)
  const intervalStart = done ? last : prev ? prev.releaseAt : intervalEnd - FIRST_INTERVAL_SECONDS
  const u = done ? 1 : clamp01((t - intervalStart) / Math.max(0.05, intervalEnd - intervalStart))

  // Envelope: eased in over the reach, out after the last card.
  // (On the real clock, not the led one: the hands set off from rest however short the reach.)
  const wIn = smooth(elapsed / Math.max(0.12, first * 0.85))
  const wOut = 1 - smooth((t - last - FOLLOW_THROUGH_SECONDS) / RETURN_SECONDS)
  out.weight = Math.min(wIn, wOut)
  out.index = done ? count : index
  out.released = index

  getDealerDeckSpot(anchors, deck)

  // Right hand path: previous pitch spot -> deck (pick up) -> cocked back -> out.
  releaseSpot(target, interval, anchors, spotNext)
  if (prev) releaseSpot(prev, intervalBefore(cards, index - 1), anchors, spotPrev)
  else { spotPrev[0] = deck[0]; spotPrev[1] = deck[1] + 0.05; spotPrev[2] = deck[2] }
  directionTo(target, deck, direction)
  const reach = pitchReach(target, interval)
  cockSpot[0] = deck[0] - direction[0] * reach * 0.55
  cockSpot[1] = deck[1] + 0.07
  cockSpot[2] = deck[2] - direction[1] * reach * 0.55
  let x: number
  let y: number
  let z: number
  if (done) {
    x = spotNext[0]; y = spotNext[1]; z = spotNext[2]
  } else if (u < 0.4) {
    const s = smooth(u / 0.4)
    x = lerp(spotPrev[0], deck[0], s); y = lerp(spotPrev[1], deck[1], s); z = lerp(spotPrev[2], deck[2], s)
  } else if (u < 0.72) {
    const s = smooth((u - 0.4) / 0.32)
    x = lerp(deck[0], cockSpot[0], s); y = lerp(deck[1], cockSpot[1], s); z = lerp(deck[2], cockSpot[2], s)
  } else {
    // Accelerates into the snap.
    const s = (u - 0.72) / 0.28
    const e = s * s
    x = lerp(cockSpot[0], spotNext[0], e); y = lerp(cockSpot[1], spotNext[1], e); z = lerp(cockSpot[2], spotNext[2], e)
  }
  out.handR[0] = x
  out.handR[1] = y
  out.handR[2] = z

  // Left hand holds the deck, a hand's width to the left of the pick-up spot.
  out.handL[0] = deck[0] - 0.2
  out.handL[1] = deck[1] - 0.025
  out.handL[2] = deck[2] + 0.06
  out.holdL = 1
  out.curlL = 0.45

  // Fingers: open after the flick, a relaxed pinch on the deck, cocked behind the thumb, then the snap.
  const cock = done ? 0 : smooth((u - 0.4) / 0.32)
  // (A quick deal has no room for the whole flick: both halves shrink with the gap between cards.)
  const opening = Math.min(0.07, interval * 0.4)
  const closing = Math.min(0.16, interval * 0.7)
  const approach = done ? 0 : smooth((t - (intervalEnd - opening)) / opening)
  const tail = prev || done ? 1 - smooth((t - (done ? last : prev!.releaseAt)) / closing) : 0
  const scale = snapScale(done ? target : tail > approach && prev ? prev : target)
  const snap = Math.max(approach, tail) * scale
  out.cock = cock
  out.snap = snap
  out.pinch = done ? 0 : smooth((u - 0.12) / 0.25) * (1 - cock)
  out.curlR = 0.3 * (1 - snap) + 0.12 * snap
  out.wristR[0] = -0.3 * cock * (1 - snap) + 0.55 * snap
  out.wristR[1] = 0
  out.wristR[2] = 0
  out.frameYaw = 0.05
  out.framePitch = -0.1 + 0.2 * cock - 0.12 * snap
  out.frameRoll = 0.1

  // Head: down at the deck while picking up, then round to the recipient by the release.
  const yawNext = yawToward(target, anchors)
  const pitchNext = pitchToward(target, anchors)
  const yawPrev = prev ? yawToward(prev, anchors) : 0
  const pitchPrev = prev ? pitchToward(prev, anchors) : DECK_LOOK_PITCH
  const swing = done ? 1 : smooth((u - 0.3) / 0.45)
  // Eyes dip to the deck in the middle of each stroke.
  const dip = done ? 0 : Math.sin(clamp01((u - 0.1) / 0.45) * Math.PI) * 0.07
  out.headYaw = lerp(yawPrev, yawNext, swing)
  out.headPitch = lerp(pitchPrev, pitchNext, swing) + dip
  return out
}

/** Both hands round the deck on the felt: they draw the cards in, cut, riffle with the thumbs, push together and tap square. */
function getShufflePose(elapsed: number, schedule: DealerSchedule, anchors: DealerAnchors, out: DealerPose): DealerPose {
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > schedule.duration) return out
  const { from, seconds } = schedule.shuffle!
  getDealerDeckSpot(anchors, deck)
  // Reach out over the felt and pull the cards in, twice.
  const reaching = elapsed < from ? Math.sin(clamp01(elapsed / (from * 0.9)) * Math.PI) ** 2 : 0
  const u = clamp01((elapsed - from) / seconds)
  const cut = smooth(u / 0.2) * (1 - smooth((u - 0.68) / 0.18))
  // The thumbs let the cards go in a quick patter.
  const patter = u > 0.24 && u < 0.66 ? Math.sin(elapsed * 55) * 0.006 : 0
  const tap = u > 0.86 && u < 1 ? Math.abs(Math.sin(((u - 0.86) / 0.14) * Math.PI * 2)) * 0.02 : 0
  const half = 0.15 + 0.1 * cut - tap
  const y = deck[1] - 0.02 + 0.03 * cut + patter
  out.handR[0] = deck[0] + half
  out.handR[1] = y + 0.03 * reaching
  out.handR[2] = deck[2] + 0.07 - 0.34 * reaching
  out.handL[0] = deck[0] - half
  out.handL[1] = y + 0.03 * reaching
  out.handL[2] = deck[2] + 0.07 - 0.22 * reaching
  out.weight = smooth(elapsed / 0.3) * (1 - smooth((elapsed - schedule.duration + 0.3) / 0.3))
  out.holdL = 0.6
  out.pinch = 0
  out.cock = 0
  out.snap = 0
  out.curlR = 0.35
  out.curlL = 0.35
  out.wristR[0] = 0
  out.wristR[1] = 0
  out.wristR[2] = 0
  out.frameYaw = 0.35
  out.framePitch = -0.05
  out.frameRoll = 0.1
  out.headYaw = 0
  out.headPitch = DECK_LOOK_PITCH + 0.08
  return out
}
