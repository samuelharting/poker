import { describe, expect, it } from 'vitest'
import {
  firstPersonSmokeFrame,
  FP_SMOKE_SECONDS,
  FP_SMOKE_TUNE,
  type FirstPersonSmokeFrame,
} from '@/components/three/firstPersonSmoke'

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
  it('runs about six seconds and ends with both hands handed back', () => {
    const frames = sample()
    expect(FP_SMOKE_SECONDS).toBeGreaterThanOrEqual(4)
    expect(FP_SMOKE_SECONDS).toBeLessThanOrEqual(6.5)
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
        if (a.cig !== b.cig) expect(leftDown, `cig at ${b.t} abort ${abortAt}`).toBe(true)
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
