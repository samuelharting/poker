import { describe, expect, it } from 'vitest'
import {
  CHECK_RAPS,
  createHandVelocity,
  createHeroHandsAnchors,
  createHeroHandsPose,
  evaluateHeroHands,
  FOLD_RELEASE_AT,
  followHandPose,
  getHeroFoldTempo,
  getHeroPace,
  WAGER_DEPART_SECONDS,
  getWagerBothHands,
  getRestX,
  type HeroHandsInput,
  type HeroHandsPose,
} from '@/components/three/firstPersonHandPose'
import {
  createHeroActionClock,
  createHeroActionClockOut,
  getIntentHoldSeconds, getIntentSyncSeconds,
  HERO_INTENT_TIMEOUT,
  isIntentAnswer,
  stepHeroActionClock,
} from '@/components/three/heroActionClock'
import { getPokerActionMotionProfile } from '@/components/three/pokerActionPose'
import type { ThreeActionCue } from '@/components/three/tableViewModel'
import { estimateWagerIntensity, noteHeroActionIntent, readHeroActionIntent, type HeroActionIntent, type HeroIntentCue } from '@/lib/heroActionIntent'
import type { TableState } from '@/lib/poker/types'

const DT = 1 / 60

function intentOf(seq: number, cue: HeroIntentCue, share = 0.2): HeroActionIntent {
  return { seq, cue, atMs: 0, intensity: 0.5, share }
}

describe('hero action clock: the hand starts on the press', () => {
  it('drifts to the hold point on the press alone, slowing as it nears it, and never past it', () => {
    const clock = createHeroActionClock()
    const out = createHeroActionClockOut()
    const intent = intentOf(1, 'raise')
    const hold = getIntentHoldSeconds('raise')
    let last = 0
    let step = DT
    for (let t = 1; t < 2; t += DT) {
      stepHeroActionClock(clock, intent, 1, 'k0', 'call', 0, t, out)
      expect(out.cue).toBe('raise')
      expect(out.pending).toBe(true)
      expect(out.elapsed).toBeLessThan(hold)
      if (t > 1) {
        expect(out.elapsed - last).toBeGreaterThan(0)
        expect(out.elapsed - last).toBeLessThanOrEqual(step + 1e-9)
        step = out.elapsed - last
      }
      last = out.elapsed
    }
  })

  for (const latency of [0, 0.03, 0.08, 0.25, 0.6]) {
    it(`answered after ${latency * 1000} ms: never restarts, never goes back, and keeps the table's clock after`, () => {
      const clock = createHeroActionClock()
      const out = createHeroActionClockOut()
      const intent = intentOf(1, 'check')
      const press = 2
      let last = -1
      for (let t = press; t < press + 2; t += DT) {
        const answered = t >= press + latency
        stepHeroActionClock(clock, intent, press, answered ? 'k1' : 'k0', answered ? 'check' : 'call', answered ? press + latency : 0.5, t, out)
        expect(out.cue).toBe('check')
        expect(out.elapsed).toBeGreaterThanOrEqual(last - 1e-9)
        // One frame never jumps the gesture more than a frame's time.
        if (last >= 0) expect(out.elapsed - last).toBeLessThanOrEqual(DT + 1e-6)
        // A quick answer never stops the hand on its way (it once stood still as long as it had been ahead).
        if (last >= 0 && latency < 0.1) expect(out.elapsed - last).toBeGreaterThan(DT * 0.4)
        last = out.elapsed
        // By the first rap it is exactly the table's own clock.
        if (answered && t - (press + latency) > getIntentSyncSeconds('check')) expect(out.elapsed).toBeCloseTo(t - (press + latency), 6)
      }
    })
  }

  it('is on the table\'s clock before anything the table must agree with', () => {
    expect(getIntentSyncSeconds('raise')).toBeLessThanOrEqual(WAGER_DEPART_SECONDS)
    expect(getIntentSyncSeconds('check')).toBeLessThanOrEqual(CHECK_RAPS.first)
    // (At the quickest a fold runs: a snap, at the quickest pace.)
    expect(getIntentSyncSeconds('fold')).toBeLessThanOrEqual(FOLD_RELEASE_AT / getHeroFoldTempo({ foldStyle: 'snap', pace: getHeroPace(0, 0) }))
    for (const cue of ['raise', 'check', 'fold'] as const) expect(getIntentHoldSeconds(cue)).toBeLessThan(getIntentSyncSeconds(cue))
  })

  it('with no latency it is exactly the old (server) clock', () => {
    const clock = createHeroActionClock()
    const out = createHeroActionClockOut()
    const intent = intentOf(1, 'fold')
    for (let t = 3; t < 4.5; t += DT) {
      stepHeroActionClock(clock, intent, 3, 'k1', 'fold', 3, t, out)
      expect(out.elapsed).toBeCloseTo(t - 3, 6)
    }
  })

  it('a press the server never answers lets go after the timeout', () => {
    const clock = createHeroActionClock()
    const out = createHeroActionClockOut()
    const intent = intentOf(1, 'call')
    stepHeroActionClock(clock, intent, 1, 'k0', 'check', 0.2, 1, out)
    expect(out.pending).toBe(true)
    stepHeroActionClock(clock, intent, 1, 'k0', 'check', 0.2, 1 + HERO_INTENT_TIMEOUT + 0.01, out)
    expect(out.local).toBe(false)
    expect(out.cue).toBe('check')
    expect(out.elapsed).toBeGreaterThan(1)
  })

  it('a different answer (a timeout fold, a new hand) drops the press', () => {
    const clock = createHeroActionClock()
    const out = createHeroActionClockOut()
    const intent = intentOf(1, 'check')
    stepHeroActionClock(clock, intent, 1, 'k0', 'call', 0, 1.05, out)
    stepHeroActionClock(clock, intent, 1, 'k1', 'fold', 1.1, 1.1, out)
    expect(out.local).toBe(false)
    expect(out.cue).toBe('fold')
    expect(out.elapsed).toBe(0)
  })

  it('a raise can come back as an all in (any wager answers a wager)', () => {
    expect(isIntentAnswer('raise', 'all_in')).toBe(true)
    expect(isIntentAnswer('call', 'raise')).toBe(true)
    expect(isIntentAnswer('check', 'call')).toBe(false)
    const clock = createHeroActionClock()
    const out = createHeroActionClockOut()
    const intent = intentOf(1, 'raise')
    stepHeroActionClock(clock, intent, 1, 'k0', 'call', 0, 1.1, out)
    stepHeroActionClock(clock, intent, 1, 'k1', 'all_in', 1.15, 1.15, out)
    expect(out.local).toBe(true)
    expect(out.cue).toBe('all_in')
  })

  it('a stale press (from before the rig looked) never starts a gesture', () => {
    const clock = createHeroActionClock()
    const out = createHeroActionClockOut()
    stepHeroActionClock(clock, intentOf(4, 'fold'), 1, 'k0', 'call', 0, 1 + HERO_INTENT_TIMEOUT + 0.5, out)
    expect(out.local).toBe(false)
  })
})

describe('hero action press: noting the press', () => {
  const state = (over: Partial<TableState> = {}) => ({
    actingPlayerId: 'me', currentBet: 40, bigBlind: 20,
    players: [{ id: 'me', bet: 20, stack: 500 }, { id: 'b', bet: 40, stack: 900 }],
    ...over,
  }) as unknown as TableState

  it('only on the hero\'s turn', () => {
    const before = readHeroActionIntent().seq
    noteHeroActionIntent('check', undefined, state({ actingPlayerId: 'b' }), 'me', 10)
    expect(readHeroActionIntent().seq).toBe(before)
    noteHeroActionIntent('call', undefined, state(), 'me', 11)
    expect(readHeroActionIntent().seq).toBe(before + 1)
    expect(readHeroActionIntent().cue).toBe('call')
    expect(readHeroActionIntent().intensity).toBeCloseTo(estimateWagerIntensity('call', 20, 20), 6)
    expect(readHeroActionIntent().share).toBeCloseTo(20 / 500, 6)
  })

  it('a raise of the whole stack is an all in', () => {
    noteHeroActionIntent('raise', 520, state(), 'me', 12)
    expect(readHeroActionIntent().cue).toBe('all_in')
    expect(readHeroActionIntent().share).toBe(1)
    noteHeroActionIntent('raise', 320, state(), 'me', 13)
    expect(readHeroActionIntent().cue).toBe('raise')
    expect(readHeroActionIntent().share).toBeCloseTo(300 / 500, 6)
  })
})

/**
 * The whole path, as the rig runs it: the press, the server's answer `latency` later (or none), the
 * gesture through the spring. Returns the worst one-frame change of the drawn wrists and fingers.
 */
function runPress(cue: ThreeActionCue, latency: number | null, share = 0.15, seconds = 3.2) {
  const anchors = createHeroHandsAnchors()
  const target = createHeroHandsPose()
  const shown = createHeroHandsPose()
  const velocity = { right: createHandVelocity(), left: createHandVelocity() }
  const clock = createHeroActionClock()
  const out = createHeroActionClockOut()
  const intent = intentOf(1, cue as HeroIntentCue, share)
  const press = 0.6
  let previous: HeroHandsPose | null = null
  const worst = { wrist: 0, finger: 0, wristAt: 0, fingerAt: 0 }
  let movedBy = Infinity
  let elapsedLast = -1
  for (let frame = 0; frame * DT < seconds; frame += 1) {
    const t = frame * DT
    const answered = latency !== null && t >= press + latency
    const pressSeen = t >= press ? intent : intentOf(0, 'check')
    stepHeroActionClock(clock, pressSeen, press, answered ? 'k1' : 'k0', answered ? cue : 'ready', answered ? press + latency! : Number.NEGATIVE_INFINITY, t, out)
    if (out.local) {
      expect(out.elapsed).toBeGreaterThanOrEqual(elapsedLast - 1e-9)
      elapsedLast = out.elapsed
    }
    const profile = getPokerActionMotionProfile(out.cue, { variant: 1, wagerIntensity: cue === 'all_in' ? 1 : 0.5 })
    const input: HeroHandsInput = {
      cue: out.cue, elapsedMs: out.elapsed * 1000, profile, peeking: false, winnerSeconds: -1, flickSeconds: -1,
      deal: null, time: t, drunkLevel: 0, reducedMotion: false, anchors, turn: t < press, wagerShare: share,
      pileless: false,
    }
    evaluateHeroHands(input, target)
    followHandPose(shown.right, target.right, DT, frame === 0, velocity.right)
    followHandPose(shown.left, target.left, DT, frame === 0, velocity.left)
    if (previous) {
      for (const side of ['right', 'left'] as const) {
        const d = Math.hypot(shown[side].x - previous[side].x, shown[side].y - previous[side].y)
        if (d > worst.wrist) { worst.wrist = d; worst.wristAt = t }
        for (const channel of ['fist', 'open', 'pinch', 'flutter'] as const) {
          const f = Math.abs(shown[side][channel] - previous[side][channel])
          if (f > worst.finger) { worst.finger = f; worst.fingerAt = t }
        }
      }
      // The first frame the working hand is seen to move after the press.
      if (t >= press && movedBy === Infinity && Math.hypot(shown.right.x - previous.right.x, shown.right.y - previous.right.y) > 0.002) movedBy = t - press
    }
    previous = structuredClone(shown)
  }
  return { ...worst, movedBy }
}

describe('hero action press: the hand moves on the click, with no pops or jumps', () => {
  // The same bounds the server-only path keeps (a gesture through the spring at 60 fps).
  const FINGER_LIMIT = 0.16
  const baseline = new Map<ThreeActionCue, number>()
  for (const cue of ['check', 'fold', 'call', 'raise', 'all_in'] as const) {
    baseline.set(cue, runPress(cue, 0).wrist)
  }
  for (const cue of ['check', 'fold', 'call', 'raise', 'all_in'] as const) {
    for (const latency of [0, 0.04, 0.12, 0.3, 0.7, null] as const) {
      it(`${cue}, answered ${latency === null ? 'never' : `after ${latency * 1000} ms`}`, () => {
        const result = runPress(cue, latency)
        expect(result.finger, JSON.stringify(result)).toBeLessThan(FINGER_LIMIT)
        // No faster lurch of a wrist than the gesture makes when the answer is instant.
        expect(result.wrist, JSON.stringify(result)).toBeLessThan(baseline.get(cue)! * 1.15 + 0.004)
        // The hand is seen to move within two frames of the press, whatever the latency.
        expect(result.movedBy, JSON.stringify(result)).toBeLessThanOrEqual(2 * DT + 1e-6)
      })
    }
  }
})

describe('hero wagers: a big bet takes both hands', () => {
  it('the left hand helps by the share of the stack that goes in', () => {
    expect(getWagerBothHands('raise', 0.1)).toBe(0)
    expect(getWagerBothHands('raise', 0.8)).toBe(1)
    expect(getWagerBothHands('all_in', 0)).toBe(1)
    expect(getWagerBothHands('check', 1)).toBe(0)
    const mid = getWagerBothHands('bet', 0.42)
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(1)
  })

  const leftAt = (share: number, e: number) => {
    const anchors = createHeroHandsAnchors()
    const out = createHeroHandsPose()
    evaluateHeroHands({
      cue: 'raise', elapsedMs: e * 1000, profile: getPokerActionMotionProfile('raise', { variant: 0, wagerIntensity: 0.6 }),
      peeking: false, winnerSeconds: -1, flickSeconds: -1, deal: null, time: 3, drunkLevel: 0, reducedMotion: false,
      anchors, wagerShare: share,
    }, out)
    return out.left.x - getRestX(-1, anchors)
  }

  it('a small bet leaves the left hand by the cards; a big one brings it over to the pile', () => {
    expect(Math.abs(leftAt(0.1, 0.6))).toBeLessThan(0.03)
    expect(leftAt(0.7, 0.6)).toBeGreaterThan(0.15)
  })

  for (const share of [0.3, 0.42, 0.55, 0.9]) {
    it(`no pops at a two-handed share of ${share}`, () => {
      const result = runPress('raise', 0.1, share)
      expect(result.finger, JSON.stringify(result)).toBeLessThan(0.16)
    })
  }
})
