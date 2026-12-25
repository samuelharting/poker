/**
 * A tiny in-page bus between whatever draws the table and the sound engine.
 *
 * The 3D room knows exactly when a chip leaves a hand or a card touches the
 * felt, so it reports those moments here (with a delay in seconds and a world
 * position) instead of the audio code guessing them from game snapshots.
 * Calls are positional numbers only: nothing is allocated, and with nobody
 * listening an emit is a single length check. Safe to import anywhere (no
 * Web Audio, no DOM).
 */
import type { TableSoundKind } from './tableSoundSynth'

export type TableSoundListener = (
  kind: TableSoundKind,
  /** Seconds from now until the sound's own time zero (e.g. the hand reaching the stack). */
  delay: number,
  /** Where it happens, in the 3D room's world space (x right, z toward the local player). */
  x: number,
  z: number,
  /** Physical chips involved (0 when not a chip sound). */
  chips: number,
  /** 0..1. */
  intensity: number,
  /** Length of the motion the sound follows, seconds (0 = the sound's default). */
  seconds: number
) => void

const listeners: TableSoundListener[] = []

export function emitTableSound(
  kind: TableSoundKind,
  delay = 0,
  x = 0,
  z = 0,
  chips = 0,
  intensity = 0,
  seconds = 0
): void {
  for (let index = 0; index < listeners.length; index += 1) {
    listeners[index]!(kind, delay, x, z, chips, intensity, seconds)
  }
}

export function subscribeTableSound(listener: TableSoundListener): () => void {
  listeners.push(listener)
  return () => {
    const index = listeners.indexOf(listener)
    if (index >= 0) listeners.splice(index, 1)
  }
}

// ---------------------------------------------------------------------------
// Which renderer is voicing the table. While a 3D room is mounted it reports
// chips and cards itself, and the snapshot-derived versions of those sounds
// are held back (see planCueSounds) so nothing plays twice.
// ---------------------------------------------------------------------------

let roomClaims = 0
let roomTheme = ''
let roomClaimedAt = Number.NEGATIVE_INFINITY
const roomListeners: Array<() => void> = []

function notifyRoom(): void {
  for (const listener of [...roomListeners]) listener()
}

/** The 3D room is up (call from an effect; returns its cleanup). */
export function claimTableSoundRoom(theme = ''): () => void {
  roomClaims += 1
  roomTheme = theme
  roomClaimedAt = typeof performance !== 'undefined' ? performance.now() : 0
  notifyRoom()
  let released = false
  return () => {
    if (released) return
    released = true
    roomClaims = Math.max(0, roomClaims - 1)
    if (roomClaims === 0) seatBodies.clear()
    notifyRoom()
  }
}

export function isTableSoundRoomActive(): boolean {
  return roomClaims > 0
}

/** The active room's theme id ('' when no room is mounted). */
export function getTableSoundRoomTheme(): string {
  return roomClaims > 0 ? roomTheme : ''
}

/** performance.now() of the latest claim: a freshly built scene replays its state, which must stay silent. */
export function getTableSoundRoomClaimedAt(): number {
  return roomClaimedAt
}

export function subscribeTableSoundRoom(listener: () => void): () => void {
  roomListeners.push(listener)
  return () => {
    const index = roomListeners.indexOf(listener)
    if (index >= 0) roomListeners.splice(index, 1)
  }
}

// ---------------------------------------------------------------------------
// Body sounds. The room calls noteSeatBody once per seat per frame with plain
// numbers read off the avatar animator; a sound is emitted only on the frame
// something actually changes (a new posture, a big idle starting).
// ---------------------------------------------------------------------------

interface SeatBody {
  posture: number
  idleAt: number
}

const seatBodies = new Map<string, SeatBody>()

/** A posture change at least this big (the animator's targets are -0.9, 0 and 0.75) creaks the chair. */
export const BODY_CREAK_POSTURE_DELTA = 1.2
/** Big idles (avatarAnimator.ts bigIdleKind): which ones make a sound. */
const IDLE_STRETCH = 0
const IDLE_HANDS_BEHIND_HEAD = 1
const IDLE_CHIP_RIFFLE = 4
const IDLE_FIX_HAT = 7
/**
 * A full table shifts and fidgets constantly; heard, that is clutter. At most
 * one body sound, and one chip riffle, per this many milliseconds table-wide.
 */
export const BODY_SOUND_GAP_MS = 2500
export const RIFFLE_SOUND_GAP_MS = 6000
let lastBodySoundAt = Number.NEGATIVE_INFINITY
let lastRiffleSoundAt = Number.NEGATIVE_INFINITY

function bodySoundDue(now: number): boolean {
  if (now - lastBodySoundAt < BODY_SOUND_GAP_MS) return false
  lastBodySoundAt = now
  return true
}

export function noteSeatBody(
  playerId: string,
  postureTarget: number,
  idleStartedAt: number,
  idleKind: number,
  x: number,
  z: number,
  audible: boolean,
  now = typeof performance !== 'undefined' ? performance.now() : 0
): void {
  if (listeners.length === 0) return
  let body = seatBodies.get(playerId)
  if (!body) {
    if (seatBodies.size > 32) seatBodies.clear()
    body = { posture: postureTarget, idleAt: idleStartedAt }
    seatBodies.set(playerId, body)
    return
  }
  if (body.posture !== postureTarget) {
    const delta = Math.abs(postureTarget - body.posture)
    body.posture = postureTarget
    // The lean eases in over about a second: the chair speaks a moment into it.
    // A big swing (forward to back) creaks the chair; settling into a lean rustles; sitting back up is silent.
    if (audible && (delta >= BODY_CREAK_POSTURE_DELTA || postureTarget !== 0) && bodySoundDue(now)) {
      emitTableSound(delta >= BODY_CREAK_POSTURE_DELTA ? 'chair_creak' : 'cloth_rustle', 0.25, x, z)
    }
  }
  if (body.idleAt !== idleStartedAt) {
    body.idleAt = idleStartedAt
    if (!audible || !Number.isFinite(idleStartedAt)) return
    if (idleKind === IDLE_CHIP_RIFFLE) {
      if (now - lastRiffleSoundAt < RIFFLE_SOUND_GAP_MS) return
      lastRiffleSoundAt = now
      emitTableSound('chip_riffle', 0.55, x * 0.8, z * 0.8)
      emitTableSound('chip_riffle', 1.45, x * 0.8, z * 0.8)
    } else if (idleKind === IDLE_STRETCH || idleKind === IDLE_HANDS_BEHIND_HEAD) {
      if (bodySoundDue(now)) emitTableSound('chair_creak', 0.5, x, z)
    } else if (idleKind === IDLE_FIX_HAT) {
      if (bodySoundDue(now)) emitTableSound('cloth_rustle', 0.4, x, z)
    }
  }
}

/** Test helper: forget every listener, claim and seat. */
export function resetTableSoundBus(): void {
  listeners.length = 0
  roomListeners.length = 0
  roomClaims = 0
  roomTheme = ''
  roomClaimedAt = Number.NEGATIVE_INFINITY
  seatBodies.clear()
  lastBodySoundAt = Number.NEGATIVE_INFINITY
  lastRiffleSoundAt = Number.NEGATIVE_INFINITY
  sweepChips = 0
  sweepX = 0
  sweepZ = 0
  sweepCount = 0
}

// ---------------------------------------------------------------------------
// What the 3D room calls. Each is a one-line hook at the spot where the room
// starts a motion; the timing constants below mirror that motion.
// ---------------------------------------------------------------------------

/** Share of the 0.98 s action gesture at which a folded hand leaves the fingers and stops (dealerDeal.ts FOLD_RELEASE_AT / FOLD_STOP_AT). */
const FOLD_RELEASE_SECONDS = 0.42 * 0.98
const FOLD_SLIDE_SECONDS = (0.9 - 0.42) * 0.98
/** Knuckles meet the felt this far into a check (pokerActionPose.ts: first strike peaks at 0.2 of the gesture, a second at 0.49). */
const CHECK_STRIKE_SECONDS = 0.2 * 0.98
const CHECK_SECOND_STRIKE_SECONDS = (0.49 - 0.2) * 0.98
/** A drink is lifted, sipped and set back down over DRINK_DURATION (drinkProps.ts). */
const DRINK_LIFT_SECONDS = 0.25
const DRINK_SET_DOWN_SECONDS = 2.45

/** Chips going in. `style` is the wager's motion ('flick' is thrown; 'slide' and 'shove' are pushed as a stack). */
export function emitWagerSound(
  style: string,
  delay: number,
  x: number,
  z: number,
  chips: number,
  intensity: number,
  pushSeconds: number,
  allIn: boolean,
  instant: boolean
): void {
  if (listeners.length === 0) return
  const count = Math.max(1, chips)
  // Reduced motion: the chips are simply there, so they are simply set down.
  if (instant) emitTableSound('chips_bet', 0, x, z, count, intensity)
  else if (style === 'flick') emitTableSound('chips_splash', delay, x, z, count, intensity)
  else emitTableSound('chips_shove', delay, x, z, count, allIn ? 1 : Math.min(0.7, intensity), pushSeconds)
}

let sweepChips = 0
let sweepX = 0
let sweepZ = 0
let sweepCount = 0
let sweepSeconds = 0
let sweepDelay = 0

/**
 * A bet being raked off the betting line (`delay` seconds from now). Every bet on the table is swept
 * together, so they are gathered into one rattle from the middle of them.
 */
export function emitSweepSound(x: number, z: number, chips: number, seconds: number, delay = 0): void {
  if (listeners.length === 0) return
  sweepChips += chips
  sweepX += x
  sweepZ += z
  sweepSeconds = seconds
  sweepDelay = sweepCount === 0 ? delay : Math.min(sweepDelay, delay)
  sweepCount += 1
  if (sweepCount > 1) return
  queueMicrotask(() => {
    const count = Math.max(1, sweepCount)
    emitTableSound('chips_sweep', sweepDelay, sweepX / count, sweepZ / count, sweepChips, 0, sweepSeconds)
    sweepChips = 0
    sweepX = 0
    sweepZ = 0
    sweepCount = 0
  })
}

/** A seat's two hole cards: when each leaves the dealer's hand, and how long it flies. */
export function emitHoleDealSound(firstDelay: number, secondDelay: number, x: number, z: number, flightSeconds: number): void {
  if (listeners.length === 0) return
  // They land on the felt in front of the player, not in their lap.
  emitTableSound('card_deal', firstDelay, x * 0.78, z * 0.78, 0, 0, flightSeconds)
  emitTableSound('card_deal', secondDelay, x * 0.78, z * 0.78, 0, 0, flightSeconds)
}

/**
 * A folded hand leaving the fingers: `release` seconds from now, sliding for `slide` seconds (the room
 * knows both once the seat has picked how it folds: avatarFoldStyles.ts).
 */
export function emitFoldSound(x: number, z: number, release: number, slide: number): void {
  if (listeners.length === 0) return
  emitTableSound('card_fold', Math.max(0, release), x * 0.7, z * 0.7, 0, 0, slide)
}

/** The card_flip sound's own snap comes this long after its start. */
const FLIP_SNAP_SECONDS = 0.09

/** A hole card turned over at showdown: heard as it slaps down, `slapIn` seconds from now. */
export function emitShowdownFlipSound(x: number, z: number, slapIn: number): void {
  if (listeners.length === 0) return
  emitTableSound('card_flip', Math.max(0, slapIn - FLIP_SNAP_SECONDS), x * 0.78, z * 0.78)
}

/** A fold (the cards are tossed in) or a check (knuckles on the felt, at `raps` when the hand has its own times); bets are heard through emitWagerSound. */
export function emitSeatActionSound(cue: string, x: number, z: number, doubleKnock: boolean, raps?: { first: number; second: number }): void {
  if (listeners.length === 0) return
  if (cue === 'fold') emitTableSound('card_fold', FOLD_RELEASE_SECONDS, x * 0.7, z * 0.7, 0, 0, FOLD_SLIDE_SECONDS)
  else if (cue === 'check') emitTableSound('check_tap', raps?.first ?? CHECK_STRIKE_SECONDS, x * 0.82, z * 0.82, doubleKnock ? 2 : 1, 0, raps ? raps.second - raps.first : CHECK_SECOND_STRIKE_SECONDS)
}

/** Someone takes a drink: the glass leaves the table, ice shifts in a water, and it comes back down. */
export function emitDrinkSound(kind: string, x: number, z: number): void {
  if (listeners.length === 0) return
  emitTableSound('glass_lift', DRINK_LIFT_SECONDS, x * 0.9, z * 0.9)
  if (kind === 'water') emitTableSound('ice_clink', DRINK_LIFT_SECONDS + 0.55, x, z)
  emitTableSound('glass_set', DRINK_SET_DOWN_SECONDS, x * 0.9, z * 0.9)
}
