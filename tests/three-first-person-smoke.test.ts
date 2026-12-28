import { describe, expect, it } from 'vitest'
import {
  firstPersonSmokeFrame,
  FP_SMOKE_SECONDS,
  FP_SMOKE_TUNE,
  type FirstPersonSmoke,
  type FirstPersonSmokeFrame,
  stepFirstPersonSmoke,
} from '@/components/three/firstPersonSmoke'
import { isHeroActing, type FirstPersonHands } from '@/components/three/firstPersonHands'
import { getHeroGestureSeconds } from '@/components/three/firstPersonHandPose'

// The hero's own win smoke: a pure timeline. Props only appear and vanish while their hand is
// below the view, every channel is smooth frame to frame, and an abort sends both hands down.

const DT = 1 / 60
const NONE = Number.POSITIVE_INFINITY

function sample(abortAt = NONE) {
  const frames: Array<FirstPersonSmokeFrame & { t: number }> = []
  for (let t = 0; t <= FP_SMOKE_SECONDS + 0.5; t += DT) {
    frames.push({ ...firstPersonSmokeFrame(t, abortAt, {} as FirstPersonSmokeFrame), t })
  }
  return frames
}

const CHANNELS = ['left', 'right', 'toLight', 'toMouth', 'toAway', 'leaveL', 'toFlame', 'leaveR', 'flame', 'glow'] as const

describe('first-person win smoke timeline', () => {
  it('runs about fourteen seconds (two drags, a tap, stubbed out) and ends with both hands handed back', () => {
    const frames = sample()
    expect(FP_SMOKE_SECONDS).toBeGreaterThanOrEqual(10)
    expect(FP_SMOKE_SECONDS).toBeLessThanOrEqual(16)
    const done = frames.find(frame => frame.done)!
    expect(done.t).toBeCloseTo(FP_SMOKE_SECONDS, 1)
    expect(done.left).toBeLessThan(0.001)
    expect(done.right).toBeLessThan(0.001)
    expect(frames[0]!.left).toBe(0)
    expect(frames[0]!.right).toBe(0)
  })

  it('order: cigarette up, flame, lit, lighter away, drag, exhale', () => {
    const frames = sample()
    const first = (test: (frame: FirstPersonSmokeFrame & { t: number }) => boolean) => frames.find(test)!.t
    const flameOn = first(frame => frame.flame > 0.5)
    const lit = first(frame => frame.lit)
    const lighterGone = first(frame => frame.t > 1 && !frame.lighter)
    const drag = first(frame => frame.toMouth > 0.99 && frame.glow > 0.9)
    const exhale = first(frame => frame.exhale)
    expect(first(frame => frame.toLight > 0.99)).toBeLessThan(flameOn)
    expect(flameOn).toBeLessThan(lit)
    expect(lit).toBeLessThan(lighterGone)
    expect(lighterGone).toBeLessThan(drag)
    expect(drag).toBeLessThan(exhale)
    // The smoke goes out after the hand has come away from the mouth.
    expect(frames.find(frame => frame.exhale)!.toAway).toBeGreaterThan(0.5)
  })

  it('props only appear and vanish while their hand is below the view', () => {
    for (const abortAt of [NONE, 0.7, 1.5, 2.6, 3.3, 4.4]) {
      const frames = sample(abortAt)
      for (let index = 1; index < frames.length; index += 1) {
        const a = frames[index - 1]!
        const b = frames[index]!
        // Below the view = fully held by the override and at the "down" pose.
        const leftDown = b.left > 0.99 && (b.toLight < 0.001 || b.leaveL > 0.999)
        const rightDown = b.right > 0.99 && (b.toFlame < 0.001 || b.leaveR > 0.999)
        // (Or it is put out: from then on it is the butt in the ashtray, in the very same place.)
        if (a.cig !== b.cig && !(b.stubbed && !a.stubbed)) expect(leftDown, `cig at ${b.t} abort ${abortAt}`).toBe(true)
        if (a.lighter !== b.lighter) expect(rightDown, `lighter at ${b.t} abort ${abortAt}`).toBe(true)
        // A hand is only let go of after its prop is gone.
        if (b.left < 0.99 && b.t > 1) expect(b.cig).toBe(false)
        if (b.right < 0.99 && b.t > 1) expect(b.lighter).toBe(false)
        // No flame without the lighter held up.
        if (b.flame > 0.01) expect(b.lighter && b.toFlame > 0.99 && b.leaveR < 0.15).toBe(true)
      }
    }
  })

  it('every channel is smooth: no pops, blends of a quarter second or more', () => {
    for (const abortAt of [NONE, 1.5, 3.3]) {
      const frames = sample(abortAt)
      for (let index = 1; index < frames.length; index += 1) {
        for (const channel of CHANNELS) {
          const step = Math.abs(frames[index]![channel] - frames[index - 1]![channel])
          // The flame snaps on in 0.08 s; everything else takes 0.2 s or more.
          expect(step, `${channel} at ${frames[index]!.t}`).toBeLessThan(channel === 'flame' ? 0.35 : 0.14)
        }
      }
    }
  })

  it('two drags, a breath out after each a beat after the hand comes away; the ash tapped off between them; put out in the tray', () => {
    const frames = sample()
    const starts = (test: (frame: FirstPersonSmokeFrame) => boolean) => frames.filter((frame, index) => index > 0 && test(frame) && !test(frames[index - 1]!)).map(frame => frame.t)
    const away = frames.filter((frame, index) => index > 0 && frame.toMouth < 0.999 && frames[index - 1]!.toMouth >= 0.999).map(frame => frame.t)
    const breaths = starts(frame => frame.exhale)
    const taps = starts(frame => frame.tap > 0.5)
    expect(away).toHaveLength(2)
    expect(breaths).toHaveLength(2)
    breaths.forEach((at, index) => {
      expect(at - away[index]!).toBeGreaterThan(0.3)
      expect(at - away[index]!).toBeLessThan(0.7)
    })
    expect(taps.length).toBeGreaterThanOrEqual(2)
    for (const at of taps) {
      expect(at).toBeGreaterThan(breaths[0]!)
      expect(at).toBeLessThan(away[1]!)
      expect(frames.find(frame => frame.t >= at)!.toTray).toBeGreaterThan(0.99)
    }
    // It only ever gets shorter, and is out before it is left behind.
    for (let index = 1; index < frames.length; index += 1) expect(frames[index]!.burn).toBeGreaterThanOrEqual(frames[index - 1]!.burn - 1e-9)
    const left = frames.find(frame => frame.stubbed)!
    expect(left.lit).toBe(false)
    expect(left.toTray).toBeGreaterThan(0.99)
    expect(left.burn).toBeGreaterThan(0.5)
  })

  it('an abort sends both hands down at once and never exhales late', () => {
    const frames = sample(1.5)
    const done = frames.find(frame => frame.done)!
    expect(done.t).toBeLessThan(1.5 + 0.85)
    expect(frames.some(frame => frame.exhale)).toBe(false)
    expect(frames.filter(frame => frame.t > 1.62).every(frame => frame.flame === 0)).toBe(true)
  })

  it('hand poses stay in the lower part of the view and off-screen poses are really off-screen', () => {
    const T = FP_SMOKE_TUNE
    expect(T.downL.y).toBeLessThan(-1.5)
    expect(T.downR.y).toBeLessThan(-1.5)
    for (const pose of [T.lightL, T.mouthL, T.awayL, T.flameR]) {
      expect(pose.y).toBeLessThan(-0.3)
      expect(Math.abs(pose.x)).toBeLessThan(0.5)
      expect(pose.depth).toBeGreaterThan(0.25)
    }
  })
})

describe('the cigarette waits for the player\'s own action', () => {
  it('counts the hands as taken from the first frame of a press to the end of the gesture', () => {
    for (const cue of ['check', 'call', 'raise', 'all_in', 'fold'] as const) {
      const whole = getHeroGestureSeconds(cue, { wagerStyle: 'slide', wagerIntensity: 0.4 })
      expect(isHeroActing({ cue, elapsedMs: 0 }, whole)).toBe(true)
      expect(isHeroActing({ cue, elapsedMs: 40 }, whole)).toBe(true)
      expect(isHeroActing({ cue, elapsedMs: whole * 1000 - 20 }, whole)).toBe(true)
      expect(isHeroActing({ cue, elapsedMs: whole * 1000 + 20 }, whole)).toBe(false)
    }
    expect(isHeroActing({ cue: 'ready', elapsedMs: 0 }, 1)).toBe(false)
  })

  it('does not light up while they are, though the turn has ended and it is overdue', () => {
    const smoke = { startedAt: -1, abortAt: NONE, dueAt: 9, seenWin: -1, buttAt: -1, puffOwed: 0, rig: { thread: { on: false } }, frame: {}, left: {}, right: {} } as unknown as FirstPersonSmoke
    const hands = { root: { visible: true }, busy: { right: true, left: true }, winnerSince: -1, override: { left: null, right: null } } as unknown as FirstPersonHands
    const input = { time: 10, delta: 1 / 60, reducedMotion: false, turn: false }
    stepFirstPersonSmoke(smoke, hands, input)
    expect(smoke.startedAt).toBe(-1)
    const free = { root: { visible: true }, busy: { right: false, left: false }, winnerSince: -1, override: { left: null, right: null } } as unknown as FirstPersonHands
    try { stepFirstPersonSmoke(smoke, free, { ...input, time: 11 }) } catch { /* (No real rig here: only the start matters.) */ }
    expect(smoke.startedAt).toBe(11)
  })
})
