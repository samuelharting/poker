import * as THREE from 'three'
import { ENTRANCE_SPIN, hold, smooth } from './companionMotion'

/**
 * The playful slap: half way through her entrance spin, as her back comes round to the player she is
 * visiting, he gives her a light smack and she hops. Timing, whether it happens, and where the hand
 * goes are decided here once; companionPerformance.ts plays her hop, firstPersonSlap.ts the hero's own
 * hand and avatarSlap.ts any other player's arm. Purely for show: no game state, no input is held.
 */
export const SLAP = {
  /** Contact (s into her entrance): her back is to him exactly half way round. */
  contact: ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds / 2,
  /** Seconds before contact it is settled whether his hand is free: once, from what everyone can see. */
  decide: 0.7,
  /** Seconds before contact the hand sets off, and after it that it is back. */
  reach: 0.62,
  home: 0.55,
  /** The swing in, the contact, and the bounce off her (s). */
  swing: 0.14,
  touch: 0.03,
  bounce: 0.15,
  /** Seconds a called-off hand takes to go home. */
  withdraw: 0.22,
} as const

/** What the arm needs this frame. All world space. */
export interface SlapCue {
  /** Seconds since contact (negative: still on its way). */
  since: number
  /** 0..1 how much of the arm the slap has. */
  weight: number
  /** Where the palm lands, and the way it is moving as it does. */
  point: THREE.Vector3
  push: THREE.Vector3
  /** Which hand: +1 his right, -1 his left. */
  side: 1 | -1
  ownerId: string
  /** The player she visits is the one looking (his own hands do it, not a seated body). */
  hero: boolean
}

export interface SlapState {
  /** Settled for this visit: null not yet, true on, false off. */
  on: boolean | null
  /** When it was called off on the way (s into the entrance), or -1. */
  offAt: number
  sounded: boolean
  cue: SlapCue
  active: boolean
}

export function createSlapState(): SlapState {
  return {
    on: null, offAt: -1, sounded: false, active: false,
    cue: { since: 0, weight: 0, point: new THREE.Vector3(), push: new THREE.Vector3(0, 0, 1), side: 1, ownerId: '', hero: false },
  }
}

export function resetSlap(slap: SlapState) {
  slap.on = null
  slap.offAt = -1
  slap.sounded = false
  slap.active = false
}

/** Public table facts about the player she visits (the same on every client). */
export interface SlapOwner {
  isActing: boolean
  isPeeking: boolean
  passedOut: boolean
  /** Drinking, dealing, betting, throwing or taking a prank: his hands have something to do. */
  handsBusy: boolean
  /** Cards are being dealt to or flying for this player. */
  cardsMoving: boolean
}

export function isSlapFree(owner: SlapOwner): boolean {
  return !owner.isActing && !owner.isPeeking && !owner.passedOut && !owner.handsBusy && !owner.cardsMoving
}

/** Advances the slap; returns the seconds since it landed (for her hop), or null while it has not. */
export function stepSlap(slap: SlapState, elapsed: number, free: boolean, possible: boolean): number | null {
  const since = elapsed - SLAP.contact
  if (slap.on === null && since >= -SLAP.decide) slap.on = possible && free && since < -SLAP.reach + 0.1
  if (slap.on !== true) {
    slap.active = false
    return null
  }
  // His turn came, or he picked something up: the hand goes home and she just finishes her spin.
  if (slap.offAt < 0 && since < 0 && !(free && possible)) slap.offAt = elapsed
  let weight = hold(since, -SLAP.reach, -0.24, 0.16, SLAP.home)
  if (slap.offAt >= 0) weight *= 1 - smooth(elapsed, slap.offAt, slap.offAt + SLAP.withdraw)
  slap.cue.since = since
  slap.cue.weight = weight
  slap.active = weight > 0.001
  return slap.offAt < 0 && since >= 0 ? since : null
}

/**
 * How far the hand is drawn back from the contact point (along the push, world units) and lifted,
 * `since` contact: it waits well off her, one fast swing still speeding up as it lands, about two
 * frames of contact, and it bounces straight off.
 */
export function slapSwing(since: number, out: { back: number; up: number }) {
  const { swing, touch, bounce } = SLAP
  if (since < -swing) {
    const cock = smooth(since, -SLAP.reach, -swing - 0.04)
    out.back = 0.24 + 0.12 * cock
    out.up = 0.11 * cock
  } else if (since < 0) {
    const u = (since + swing) / swing
    out.back = 0.36 * (1 - u * u * u)
    out.up = 0.11 * (1 - u * u)
  } else {
    const u = Math.min(1, Math.max(0, (since - touch) / bounce))
    const off = 1 - (1 - u) ** 3
    out.back = 0.3 * off
    out.up = 0.05 * off
  }
  return out
}
