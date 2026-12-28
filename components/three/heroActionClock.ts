import type { HeroActionIntent, HeroIntentCue } from '@/lib/heroActionIntent'
import type { ThreeActionCue } from './tableViewModel'

/**
 * The clock the hero's own action gesture runs on.
 *
 * Without it the hand only moves once the server's snapshot with the new action is back (a round
 * trip after the click). With it the hand starts on the press itself (lib/heroActionIntent.ts) and
 * goes as far as it can without the server: the reach to the chips, the lift before a knock, the
 * fingers closing on the cards (`getIntentHoldSeconds`). There it waits. When the server's action
 * arrives the same gesture carries on from where the hand is, never restarted, and from then on it
 * keeps the server's own timing (the chips leave the stack, the knock and the card sounds play on
 * it): the hand's lead runs out evenly by getIntentSyncSeconds, so it never stops. With no latency that is
 * exactly the old clock. A press the server never answers (a refused action) lets the hand go back.
 *
 * Pure and allocation-free: the rig keeps one state and one output object.
 */

/** Seconds without the server's answer before a pressed gesture is given up and the hand goes home. */
export const HERO_INTENT_TIMEOUT = 1.1

/**
 * How far into each gesture (its own clock, s) the hand may go on the press alone: everything up to
 * the part the table must agree with. A wager reaches and takes hold of the chips (they leave the
 * stack WAGER_DEPART_SECONDS after the server's action), a check lifts and cocks the hand over the rail (the
 * first rap is at CHECK_RAPS.first), a fold closes the fingers on the cards (they are let go at FOLD_RELEASE_AT, at
 * tempo; never before the server agrees: the muck cannot be undone).
 */
export function getIntentHoldSeconds(cue: ThreeActionCue): number {
  switch (cue) {
    case 'call':
    case 'bet':
    case 'raise':
    case 'all_in':
      return 0.3
    case 'check':
      return 0.2
    case 'fold':
      return 0.14
    default:
      return 0
  }
}

/** By here (gesture s) the hand is on the table's own clock again: just before the chips leave, the first rap, the cards let go. */
export function getIntentSyncSeconds(cue: ThreeActionCue): number {
  return cue === 'check' ? 0.31 : cue === 'fold' ? 0.37 : 0.36
}

/**
 * The gesture's clock on the press alone: it sets off at full speed and slows as it nears the hold, so
 * the hand drifts to where it waits. (It used to run up to the hold, or to the answer, and stop dead.)
 */
export function getPendingSeconds(cue: ThreeActionCue, since: number): number {
  const hold = getIntentHoldSeconds(cue)
  return hold > 0 ? hold * (1 - Math.exp(-Math.max(0, since) / hold)) : 0
}

const WAGERS: ReadonlySet<ThreeActionCue> = new Set<ThreeActionCue>(['call', 'bet', 'raise', 'all_in'])

/** The press's cue as the room names actions (a raise with nothing to raise is the room's 'raise' or 'bet' alike). */
export function intentCueToActionCue(cue: HeroIntentCue): ThreeActionCue {
  return cue
}

/** The server's action is the one that was pressed (any wager answers any wager: a raise can come back as an all in). */
export function isIntentAnswer(pressed: ThreeActionCue, answer: ThreeActionCue): boolean {
  if (pressed === answer) return true
  return WAGERS.has(pressed) && WAGERS.has(answer)
}

/** 0: no press in play, 1: pressed (waiting for the server), 2: answered. */
export const HeroClockState = { None: 0, Pending: 1, Confirmed: 2 } as const
export type HeroClockState = typeof HeroClockState[keyof typeof HeroClockState]

export interface HeroActionClock {
  /** The last press seen (HeroActionIntent.seq). */
  seq: number
  state: HeroClockState
  /** What was pressed, and when (scene s). */
  cue: ThreeActionCue
  at: number
  /** The press's wager size and share of the stack (see HeroActionIntent). */
  intensity: number
  share: number
  /** The server's action key when it was pressed: a new key is its answer. */
  priorKey: string
  /** The answer: its key, when it arrived (scene s), and where the hand had got to then (gesture s). */
  confirmKey: string
  confirmAt: number
  held: number
}

export interface HeroActionClockOut {
  cue: ThreeActionCue
  /** Seconds into the gesture (large when none is running). */
  elapsed: number
  /** The gesture started on the press (pending or answered): its styles are the press's own. */
  local: boolean
  /** Pressed, not answered yet: the table has not agreed (no pile, no muck, no sound). */
  pending: boolean
  /** Seconds since the server's own action (the chips' and the sounds' clock; large when none). */
  serverElapsed: number
}

export function createHeroActionClock(): HeroActionClock {
  return { seq: 0, state: HeroClockState.None, cue: 'ready', at: Number.NEGATIVE_INFINITY, intensity: 0, share: 0, priorKey: '', confirmKey: '', confirmAt: 0, held: 0 }
}

export function createHeroActionClockOut(): HeroActionClockOut {
  return { cue: 'ready', elapsed: 1e6, local: false, pending: false, serverElapsed: 1e6 }
}

/** Forgets any press (a hidden rig, a forced gesture). The next press still counts. */
export function resetHeroActionClock(clock: HeroActionClock, intent: Readonly<HeroActionIntent>) {
  clock.seq = intent.seq
  clock.state = HeroClockState.None
}

/**
 * One frame. `intentAt` is the press's scene time (the intent's performance.now() mapped onto the
 * room's clock); `serverKey`, `serverCue`, `serverStartedAt` are the hero seat's action playback
 * (startedAt in scene s); `now` is the scene time.
 */
export function stepHeroActionClock(
  clock: HeroActionClock,
  intent: Readonly<HeroActionIntent>,
  intentAt: number,
  serverKey: string,
  serverCue: ThreeActionCue,
  serverStartedAt: number,
  now: number,
  out: HeroActionClockOut,
): HeroActionClockOut {
  if (intent.seq !== clock.seq) {
    clock.seq = intent.seq
    // A fresh press (not one from before this rig was looking, nor one from the future of a stepped clock).
    if (intent.seq > 0 && now - intentAt < HERO_INTENT_TIMEOUT && intentAt <= now + 0.05) {
      clock.state = HeroClockState.Pending
      clock.cue = intentCueToActionCue(intent.cue)
      clock.at = Math.min(intentAt, now)
      clock.intensity = intent.intensity
      clock.share = intent.share
      // (On a fast link the answer can be in by the first frame that sees the press: a key that
      // started after the press is already its answer.)
      clock.priorKey = serverKey && serverStartedAt >= clock.at - 1e-4 ? '' : serverKey
    }
  }
  if (clock.state === HeroClockState.Pending) {
    if (serverKey !== clock.priorKey) {
      if (serverKey && isIntentAnswer(clock.cue, serverCue)) {
        clock.state = HeroClockState.Confirmed
        clock.confirmKey = serverKey
        // (The server's action can be stamped a hair before the press on a stepped clock: never before it.)
        clock.confirmAt = Math.max(serverStartedAt, clock.at)
        clock.held = getPendingSeconds(clock.cue, clock.confirmAt - clock.at)
        // The answer names the action for good (a raise that went all in is an all in).
        clock.cue = serverCue
      } else {
        // Something else happened (a new hand, a timeout fold): the table's own action plays.
        clock.state = HeroClockState.None
      }
    } else if (now - clock.at > HERO_INTENT_TIMEOUT) {
      clock.state = HeroClockState.None
    }
  } else if (clock.state === HeroClockState.Confirmed && serverKey !== clock.confirmKey) {
    clock.state = HeroClockState.None
  }

  const serverElapsed = serverKey && Number.isFinite(serverStartedAt) ? Math.max(0, now - serverStartedAt) : 1e6
  out.serverElapsed = serverElapsed
  if (clock.state === HeroClockState.Pending) {
    out.cue = clock.cue
    out.elapsed = getPendingSeconds(clock.cue, now - clock.at)
    out.local = true
    out.pending = true
  } else if (clock.state === HeroClockState.Confirmed) {
    out.cue = clock.cue
    // The hand is `held` ahead of the table: it goes on, a little slower, until the table has caught up.
    const since = Math.max(0, now - clock.confirmAt)
    out.elapsed = since + clock.held * Math.max(0, 1 - since / getIntentSyncSeconds(clock.cue))
    out.local = true
    out.pending = false
  } else {
    out.cue = serverKey ? serverCue : 'ready'
    out.elapsed = serverElapsed
    out.local = false
    out.pending = false
  }
  return out
}
