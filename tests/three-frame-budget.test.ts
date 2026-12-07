import { describe, expect, it } from 'vitest'
import {
  FINE_QUALITY_MAX,
  FINE_QUALITY_STEPS,
  FRAME_BUDGET_FUTILE_SECONDS,
  FrameBudget,
  QualityChangeGate,
  getAmbientOcclusionScale,
} from '@/components/three/sceneLighting'

/** Feeds `seconds` of frames at a steady frame time; returns every change of (tier, fine step) seen. */
function run(budget: FrameBudget, clock: { time: number }, frameMs: number | ((time: number) => number), seconds: number) {
  const changes: string[] = []
  const end = clock.time + seconds
  let last = `${budget.level}.${budget.fine}`
  while (clock.time < end) {
    const ms = typeof frameMs === 'number' ? frameMs : frameMs(clock.time)
    clock.time += ms / 1000
    budget.push(ms / 1000, clock.time)
    const now = `${budget.level}.${budget.fine}`
    if (now !== last) {
      changes.push(now)
      last = now
    }
  }
  return changes
}

describe('automatic 3D quality (FrameBudget)', () => {
  it('holds full quality at 60 fps and through a single slow spell', () => {
    const budget = new FrameBudget(0)
    const clock = { time: 0 }
    expect(run(budget, clock, 16.7, 60)).toEqual([])
    // One slow window (120 frames) between fast ones is not a slow machine.
    expect(run(budget, clock, 30, 3.5)).toEqual([])
    expect(run(budget, clock, 16.7, 30)).toEqual([])
    expect(budget.level).toBe(0)
    expect(budget.fine).toBe(0)
  })

  it('ignores hitches over a quarter second and the warm-up', () => {
    const budget = new FrameBudget(0)
    const clock = { time: 0 }
    // Slow frames during warm-up never count.
    expect(run(budget, clock, 40, 4.5)).toEqual([])
    expect(run(budget, clock, time => (Math.floor(time * 10) % 20 === 0 ? 400 : 16.7), 60)).toEqual([])
  })

  it('steps down one small rung at a time when it stays under about 45 fps', () => {
    const budget = new FrameBudget(0)
    const clock = { time: 0 }
    const changes = run(budget, clock, 30, 26)
    // Fine rungs of the top tier first, each one rung, never a whole tier at once.
    expect(changes.slice(0, 2)).toEqual(['0.1', '0.2'])
    for (const [index, change] of changes.entries()) {
      const [tier, fine] = change.split('.').map(Number) as [number, number]
      const [prevTier, prevFine] = (index === 0 ? '0.0' : changes[index - 1]!).split('.').map(Number) as [number, number]
      expect(tier - prevTier + (fine - prevFine)).toBe(1)
    }
  })

  it('stops stepping as soon as the frame rate is back, and does not flicker between rungs', () => {
    const budget = new FrameBudget(0)
    const clock = { time: 0 }
    // Slow at full quality, fine (20 ms: inside the dead band) one rung down.
    const frame = () => (budget.fine === 0 && budget.level === 0 ? 30 : 20)
    const changes = run(budget, clock, frame, 600)
    expect(changes).toEqual(['0.1'])
  })

  it('steps back up when there is headroom, only after a hold, and backs off when the upgrade does not stick', () => {
    const budget = new FrameBudget(0)
    const clock = { time: 0 }
    // A machine that is slow at the top rung and fast one rung down: the worst case for flicker.
    const frame = () => (budget.fine === 0 && budget.level === 0 ? 30 : 16.7)
    const stamps: Array<{ at: number; to: string }> = []
    let last = '0.0'
    while (clock.time < 900) {
      const ms = frame()
      clock.time += ms / 1000
      budget.push(ms / 1000, clock.time)
      const now = `${budget.level}.${budget.fine}`
      if (now !== last) {
        stamps.push({ at: clock.time, to: now })
        last = now
      }
    }
    expect(stamps[0]!.to).toBe('0.1')
    const ups = stamps.filter(stamp => stamp.to === '0.0')
    const downs = stamps.filter(stamp => stamp.to === '0.1')
    // The first try back up waits at least 45 s after the step down.
    expect(ups[0]!.at - downs[0]!.at).toBeGreaterThan(45)
    // It did not hold, so the next try waits about three minutes.
    expect(ups[1]!.at - downs[1]!.at).toBeGreaterThan(170)
    // At most a handful of changes in 15 minutes.
    expect(ups[2]!.at - downs[2]!.at).toBeGreaterThan(350)
    expect(stamps.length).toBeLessThanOrEqual(8)
  })

  it('walks back up the whole ladder when the machine gets fast again', () => {
    const budget = new FrameBudget(0)
    const clock = { time: 0 }
    const down = run(budget, clock, time => (budget.level < 1 ? 30 : 20), 120)
    expect(down[down.length - 1]).toBe(`1.${FINE_QUALITY_MAX}`)
    const up = run(budget, clock, 12, 400)
    expect(up[0]).toBe(`0.${FINE_QUALITY_MAX}`)
    expect(up[up.length - 1]).toBe('0.0')
  })

  it('gives the picture back when lower quality buys no frame rate (CPU or display bound)', () => {
    const budget = new FrameBudget(0)
    const clock = { time: 0 }
    const changes = run(budget, clock, 33.3, 120)
    expect(changes).toContain('2.' + FINE_QUALITY_MAX)
    expect(changes[changes.length - 1]).toBe('0.0')
    // And it does not try the ladder again for a long while.
    expect(run(budget, clock, 33.3, FRAME_BUDGET_FUTILE_SECONDS - 60)).toEqual([])
  })

  it('keeps tier pinning working (scripts replace push and set level)', () => {
    const budget = new FrameBudget(0)
    let sent = false
    budget.push = () => {
      if (sent) return null
      sent = true
      budget.level = 1
      return 1
    }
    expect(budget.push(0.03, 10)).toBe(1)
    expect(budget.push(0.03, 11)).toBeNull()
    expect(budget.fine).toBe(0)
  })

  it('fine steps only shrink buffers: fewer samples, a coarser AO buffer and pixel ratio, in small steps', () => {
    expect(FINE_QUALITY_STEPS[0]).toEqual({ msaa: 4, ao: 1, pixelRatio: 1 })
    for (let index = 1; index < FINE_QUALITY_STEPS.length; index += 1) {
      const step = FINE_QUALITY_STEPS[index]!
      const before = FINE_QUALITY_STEPS[index - 1]!
      expect(step.msaa).toBeLessThanOrEqual(before.msaa)
      expect(step.ao).toBeLessThanOrEqual(before.ao)
      expect(step.pixelRatio).toBeLessThanOrEqual(before.pixelRatio)
      expect(before.pixelRatio - step.pixelRatio).toBeLessThanOrEqual(0.08)
      // Still sharper than the whole-tier step (0.85).
      expect(step.pixelRatio).toBeGreaterThan(0.85)
    }
    expect(getAmbientOcclusionScale(1280, 720, 1, 0.8)).toBeCloseTo(getAmbientOcclusionScale(1280, 720, 1) * 0.8)
  })
})

describe('quality change gate', () => {
  it('holds a change while the table is moving and applies it once it is still', () => {
    const gate = new QualityChangeGate(14)
    expect(gate.release(0, false)).toBe(false)
    gate.request(10)
    expect(gate.release(10.1, true)).toBe(false)
    expect(gate.release(12, true)).toBe(false)
    expect(gate.pending).toBe(true)
    expect(gate.release(12.5, false)).toBe(true)
    expect(gate.pending).toBe(false)
    expect(gate.release(12.6, false)).toBe(false)
  })

  it('does not wait for ever', () => {
    const gate = new QualityChangeGate(14)
    gate.request(10)
    expect(gate.release(23.9, true)).toBe(false)
    expect(gate.release(24.1, true)).toBe(true)
  })

  it('lets a whole-tier change wait longer than a small step', () => {
    const gate = new QualityChangeGate(14)
    gate.request(10)
    expect(gate.release(24.1, true, 45)).toBe(false)
    expect(gate.release(54.9, true, 45)).toBe(false)
    expect(gate.release(40, false, 45)).toBe(true)
    gate.request(100)
    expect(gate.release(145.1, true, 45)).toBe(true)
  })
})
