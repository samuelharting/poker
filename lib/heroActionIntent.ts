import type { TableState } from '@/lib/poker/types'

/**
 * The hero's own action, the moment the button is pressed (fold, check, call, raise, all in).
 *
 * The 3D room only learns of an action when the server's snapshot comes back (a round trip). The
 * first-person hands read this instead, so the hand starts to move on the click itself; the server's
 * answer then carries the same gesture on (see heroActionClock.ts). Nothing waits on it: the message
 * is sent first, this is only a note of what was pressed and when.
 *
 * Module state, one page: a sequence number tells a new press from the last one.
 */
export type HeroIntentCue = 'fold' | 'check' | 'call' | 'raise' | 'all_in'

export interface HeroActionIntent {
  /** 0: nothing pressed yet this page. */
  seq: number
  cue: HeroIntentCue
  /** performance.now() at the press. */
  atMs: number
  /** The same 0..1 size the room gives a wager (getWagerIntensity in tableViewModel.ts). */
  intensity: number
  /** How much of the hero's stack the action puts in (0..1; 1 = all in). */
  share: number
}

const intent: HeroActionIntent = { seq: 0, cue: 'check', atMs: Number.NEGATIVE_INFINITY, intensity: 0, share: 0 }

/** The latest press (the same object every call: read it, do not keep it). */
export function readHeroActionIntent(): Readonly<HeroActionIntent> {
  return intent
}

/** The wager size the room derives from an amount (kept in step with getWagerIntensity). */
export function estimateWagerIntensity(cue: HeroIntentCue, amount: number, bigBlind: number): number {
  if (cue === 'all_in') return 1
  if (cue !== 'call' && cue !== 'raise') return 0
  const ratio = Math.max(0, amount) / Math.max(1, bigBlind)
  return Math.max(0.12, Math.min(1, Math.log2(ratio + 1) / 3.5))
}

/**
 * Notes a press of the hero's own action button. Only on the hero's turn (a click that cannot act
 * moves no hand). A raise or call that takes the whole stack is an all in, as the server will call it.
 */
export function noteHeroActionIntent(
  action: 'fold' | 'check' | 'call' | 'raise' | 'all_in',
  amount: number | undefined,
  state: TableState | null,
  yourId: string,
  nowMs: number = typeof performance === 'undefined' ? Date.now() : performance.now(),
) {
  if (!state || !yourId || state.actingPlayerId !== yourId) return
  const hero = state.players.find(player => player.id === yourId)
  if (!hero) return
  const toCall = Math.max(0, state.currentBet - hero.bet)
  let cue: HeroIntentCue = action
  let put = 0
  if (action === 'call') {
    put = Math.min(hero.stack, toCall)
    if (hero.stack <= toCall) cue = 'all_in'
  } else if (action === 'raise') {
    put = Math.max(0, (amount ?? 0) - hero.bet)
    if (put >= hero.stack) cue = 'all_in'
  } else if (action === 'all_in') {
    put = hero.stack
  }
  intent.seq += 1
  intent.cue = cue
  intent.atMs = nowMs
  // (The room reads a call's size as what went in, a raise's as the total it raised to.)
  intent.intensity = estimateWagerIntensity(cue, action === 'raise' ? amount ?? 0 : put, state.bigBlind)
  intent.share = cue === 'all_in' ? 1 : hero.stack > 0 ? Math.min(1, put / hero.stack) : 0
}

/** Dev and tests: a press as if made now (the room's capture scripts step it on a frozen clock). */
export function setHeroActionIntentForTest(cue: HeroIntentCue, atMs: number, intensity = 0.4, share = 0.2) {
  intent.seq += 1
  intent.cue = cue
  intent.atMs = atMs
  intent.intensity = intensity
  intent.share = share
}
