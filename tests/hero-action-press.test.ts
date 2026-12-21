import { describe, expect, it } from 'vitest'
import {
  createHandVelocity,
  createHeroHandsAnchors,
  createHeroHandsPose,
  evaluateHeroHands,
  followHandPose,
  getWagerBothHands,
  getRestX,
  HERO_CHIP_TRICK_SECONDS,
  type HeroHandsInput,
  type HeroHandsPose,
} from '@/components/three/firstPersonHandPose'
import {
  createHeroActionClock,
  createHeroActionClockOut,
  getIntentHoldSeconds,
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
  it('runs to the hold point on the press alone, then waits there', () => {
    const clock = createHeroActionClock()
    const out = createHeroActionClockOut()
    const intent = intentOf(1, 'raise')
    for (let t = 1; t < 1.6; t += DT) {
      stepHeroActionClock(clock, intent, 1, 'k0', 'call', 0, t, out)
      expect(out.cue).toBe('raise')
      expect(out.pending).toBe(true)
      expect(out.elapsed).toBeCloseTo(Math.min(t - 1, getIntentHoldSeconds('raise')), 6)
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
        last = out.elapsed
        // Once the table's own clock has passed where the hand waited, it is exactly that clock.
        if (answered && t - (press + latency) > getIntentHoldSeconds('check')) expect(out.elapsed).toBeCloseTo(t - (press + latency), 6)
      }
    })
  }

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

describe('hero idle chip trick: the right hand works one stack column', () => {
  // `cut`: seconds into the trick when something calls it off (then `after` drives the hands).
  const run = (kind: number, lift: (t: number) => number, cut = Infinity, after: Partial<HeroHandsInput> = {}) => {
    const anchors = createHeroHandsAnchors()
    const target = createHeroHandsPose()
    const shown = createHeroHandsPose()
    const velocity = { right: createHandVelocity(), left: createHandVelocity() }
    const length = HERO_CHIP_TRICK_SECONDS[kind]!
    let previous: HeroHandsPose | null = null
    const worst = { wrist: 0, finger: 0 }
    let farthest = 0
    let worstAt = 0
    for (let frame = 0; frame * DT < length + 1.2; frame += 1) {
      const t = frame * DT
      const s = t - 0.4
      const cutOff = s >= cut
      const chipTrick = s >= 0 && s < length && !cutOff ? { seconds: s, kind, x: 0.25, y: -0.32 + lift(s) } : null
      evaluateHeroHands({
        cue: 'ready', elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0 }), peeking: false,
        winnerSeconds: -1, flickSeconds: -1, deal: null, time: 7 + t, drunkLevel: 0, reducedMotion: false, anchors, chipTrick,
        ...(cutOff ? { ...after, elapsedMs: (s - cut) * 1000 } : {}),
      }, target)
      followHandPose(shown.right, target.right, DT, frame === 0, velocity.right)
      followHandPose(shown.left, target.left, DT, frame === 0, velocity.left)
      if (previous) {
        const step = Math.hypot(shown.right.x - previous.right.x, shown.right.y - previous.right.y)
        if (step > worst.wrist) worstAt = +(t - 0.4).toFixed(3)
        worst.wrist = Math.max(worst.wrist, step)
        for (const channel of ['fist', 'open', 'pinch', 'flutter'] as const) worst.finger = Math.max(worst.finger, Math.abs(shown.right[channel] - previous.right[channel]))
      }
      farthest = Math.max(farthest, Math.hypot(shown.right.x - getRestX(1, anchors), shown.right.y + 0.58))
      previous = structuredClone(shown)
    }
    return { ...worst, worstAt, farthest, end: { x: shown.right.x - getRestX(1, anchors), pinch: shown.right.pinch } }
  }

  for (const kind of [0, 1]) {
    it(`kind ${kind}: goes to the column and home with no pops`, () => {
      const result = run(kind, s => 0.03 * Math.max(0, Math.sin(s * 2)))
      expect(result.finger, JSON.stringify(result)).toBeLessThan(0.16)
      expect(result.wrist, JSON.stringify(result)).toBeLessThan(0.03)
      // It really goes over to the stack (the real room's top chip is about (0.25, -0.32))...
      expect(result.farthest).toBeGreaterThan(0.06)
      // ...and is back at rest, fingers loose, when it is over.
      expect(Math.abs(result.end.x)).toBeLessThan(0.02)
      expect(result.end.pinch).toBeLessThan(0.02)
    })
  }

  const call = getPokerActionMotionProfile('call', { variant: 0, wagerIntensity: 0.3 })
  for (const [name, after] of [
    ['a call', { cue: 'call', profile: call }],
    ['a look at the cards', { peeking: true }],
    ['a fold', { cue: 'fold', profile: getPokerActionMotionProfile('fold', { variant: 0 }) }],
  ] as Array<[string, Partial<HeroHandsInput>]>) {
    for (const cut of [1.2, 2.2]) {
      it(`cut off mid-lift (${cut} s) by ${name}: no pops`, () => {
        const result = run(0, s => 0.03 * Math.max(0, Math.sin(s * 2)), cut, after)
        expect(result.finger, JSON.stringify(result)).toBeLessThan(0.16)
        // The hand is about 0.15 from home when it is called off: the spring takes it back over
        // several frames (a jump would be the whole 0.15 in one).
        expect(result.wrist, JSON.stringify(result)).toBeLessThan(0.035)
        expect(result.farthest).toBeGreaterThan(0.1)
      })
    }
  }

  it('never while looking at the cards or on the hero\'s turn', () => {
    const anchors = createHeroHandsAnchors()
    const base = {
      cue: 'ready' as const, elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0 }), peeking: false,
      winnerSeconds: -1, flickSeconds: -1, deal: null, time: 9, drunkLevel: 0, reducedMotion: false, anchors,
      chipTrick: { seconds: 2, kind: 0, x: 0.36, y: -0.38 },
    }
    const idle = evaluateHeroHands({ ...base, chipTrick: null }, createHeroHandsPose())
    const turn = evaluateHeroHands({ ...base, turn: true, chipTrick: base.chipTrick }, createHeroHandsPose())
    const look = evaluateHeroHands({ ...base, peeking: true }, createHeroHandsPose())
    const busy = evaluateHeroHands({ ...base }, createHeroHandsPose())
    expect(busy.right.pinch).toBeGreaterThan(0.3)
    expect(turn.right.pinch).toBe(0)
    expect(look.right.pinch).toBe(0)
    expect(idle.right.pinch).toBe(0)
  })
})
