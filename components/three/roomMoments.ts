/**
 * Room moments: what the table's big beats do to the basement around it.
 *
 * Once per frame the room hands in what the table is doing (the hand number,
 * how big the pot got, an all-in, a winner, a showdown reveal). Out come a few
 * eased 0..1 levels the room's living bits read, and latched cues for the dog:
 *
 * - `tension`: an all-in is live this hand. The room hushes: the edges dim a
 *   hair (vignette, the bulb's spill on the back wall), the neon stops its
 *   chatter, the TV glow drops. Eases in over about a second and back out once
 *   the hand is over.
 * - `swell`: a huge pot (BIG_POT_BLINDS or more, the players' own "big" in
 *   avatarEventReactions) was just won. The lamp lifts a touch (bulb glow,
 *   haze), then settles over a few seconds.
 * - cues (`cueSerial` counts them): 'allin', 'bigpot', 'showdown', each at
 *   most once per hand (one all-in cue per hand however many shove). The dog
 *   reads them (roomDog.ts); which way it reacts comes from `momentHash` of the
 *   hand number, so every client's dog does the same thing for the same hand.
 *
 * Edges are found here every frame, never inside a lazy or skipped update.
 * Pure and allocation-free; no camera, no lights touched.
 */

/** A pot this big (big blinds) or more is a big pot (avatarEventReactions BIG_POT_BLINDS). */
export const ROOM_BIG_POT_BLINDS = 24
/** Seconds for the hush to come in and to let go. */
export const TENSION_IN_SECONDS = 1.1
export const TENSION_OUT_SECONDS = 2.4
/** The big-pot swell: rise, hold, fall (seconds). */
export const SWELL_RISE = 0.7
export const SWELL_HOLD = 2.6
export const SWELL_FALL = 3.2
export const SWELL_SECONDS = SWELL_RISE + SWELL_HOLD + SWELL_FALL

export type RoomCue = 'allin' | 'bigpot' | 'showdown'

export interface RoomMomentsInput {
  time: number
  /** Server hand number (undefined before the first hand). */
  handNumber: number | undefined
  /** 'in_hand' while cards are out. */
  inHand: boolean
  /** The hand's peak pot in big blinds. */
  potBlinds: number
  /** The latest all-in's action key this hand, or null. */
  allInKey: string | null
  /** Someone is shown as the winner. */
  winner: boolean
  /** Opponents' cards are face up between hands. */
  showdown: boolean
  reducedMotion: boolean
}

function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function smooth(value: number) {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

/** 0..1 from a hand number and a salt (murmur3 finaliser): the same on every client. */
export function momentHash(hand: number, salt: number) {
  let h = (Math.imul((hand | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt | 0, 0xc2b2ae35)) >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** The big-pot swell envelope, `seconds` after it began (0 outside it). */
export function swellEnvelope(seconds: number) {
  if (!(seconds >= 0) || seconds >= SWELL_SECONDS) return 0
  return smooth(seconds / SWELL_RISE) * (1 - smooth((seconds - SWELL_RISE - SWELL_HOLD) / SWELL_FALL))
}

export class RoomMoments {
  /** 0..1: an all-in is live this hand. */
  tension = 0
  /** 0..1: a huge pot was just won. */
  swell = 0
  /** The latest cue and the hand it belongs to. */
  cue: RoomCue | null = null
  cueHand = 0
  /** Room time of the latest cue. */
  cueAt = Number.NEGATIVE_INFINITY
  /** Goes up by one with every new cue (readers compare it with the last one they saw). */
  cueSerial = 0
  private hand: number | undefined = undefined
  private allInHand = Number.NaN
  private bigPotHand = Number.NaN
  private showdownHand = Number.NaN
  private swellAt = Number.NEGATIVE_INFINITY
  private lastTime = Number.NaN
  private allInLive = false
  /** Dev: a forced all-in hush holds until this room time. */
  private forcedUntil = Number.NEGATIVE_INFINITY

  private fire(cue: RoomCue, hand: number, time: number) {
    this.cue = cue
    this.cueHand = hand
    this.cueAt = time
    this.cueSerial += 1
  }

  update(input: RoomMomentsInput) {
    const time = input.time
    if (!Number.isFinite(time)) return this
    const dt = Number.isFinite(this.lastTime) ? Math.min(0.25, Math.max(0, time - this.lastTime)) : 0
    this.lastTime = time
    const hand = typeof input.handNumber === 'number' && Number.isFinite(input.handNumber) ? input.handNumber : -1
    if (hand !== this.hand) {
      this.hand = hand
      this.allInLive = false
    }
    // An all-in: once per hand, while the hand is still being played out.
    if (input.inHand && input.allInKey) {
      this.allInLive = true
      if (this.allInHand !== hand) {
        this.allInHand = hand
        this.fire('allin', hand, time)
      }
    }
    if (!input.inHand) this.allInLive = false
    // A huge pot won: once per hand.
    if (input.winner && input.potBlinds >= ROOM_BIG_POT_BLINDS && this.bigPotHand !== hand) {
      this.bigPotHand = hand
      this.swellAt = time
      this.fire('bigpot', hand, time)
    }
    // A showdown reveal: once per hand (after the big-pot cue, which already wakes the dog).
    if (input.showdown && this.showdownHand !== hand) {
      this.showdownHand = hand
      if (this.bigPotHand !== hand) this.fire('showdown', hand, time)
    }
    // The hush: all-in live and nobody has won yet.
    const target = (this.allInLive && !input.winner) || time < this.forcedUntil ? 1 : 0
    const rate = target > this.tension ? 1 / TENSION_IN_SECONDS : 1 / TENSION_OUT_SECONDS
    const step = dt * rate
    this.tension = target > this.tension ? Math.min(target, this.tension + step) : Math.max(target, this.tension - step)
    this.swell = swellEnvelope(time - this.swellAt)
    if (input.reducedMotion) {
      // Still told (the dog only breathes anyway), never shown as a change in the room.
      this.tension = 0
      this.swell = 0
    }
    return this
  }

  /** Eased tension (smoothstep of the linear ramp). */
  get hush() {
    return smooth(this.tension)
  }

  /** Dev and captures: play a moment now as if the table had done it. */
  force(cue: RoomCue, time: number, hand = this.cueHand + 1, holdSeconds = 8) {
    if (cue === 'bigpot') this.swellAt = time
    if (cue === 'allin') this.forcedUntil = time + holdSeconds
    this.fire(cue, hand, time)
  }

  /** Dev: end a forced all-in hush. */
  release() {
    this.forcedUntil = Number.NEGATIVE_INFINITY
  }
}
