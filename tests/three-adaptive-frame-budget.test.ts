import { beforeEach, describe, expect, it } from 'vitest'
import { AdaptiveFrameBudget, boostPixelRatio, STORED_VERDICT_MS } from '@/components/three/adaptiveFrameBudget'
import { FINE_QUALITY_MAX, LOWEST_RENDER_QUALITY } from '@/components/three/sceneLighting'
import { guessDeviceTier } from '@/components/three/deviceTier'

type FrameMs = number | ((budget: AdaptiveFrameBudget, frame: number) => number)

function run(budget: AdaptiveFrameBudget, clock: { time: number }, frameMs: FrameMs, seconds: number) {
  const changes: string[] = []
  const end = clock.time + seconds
  let last = `${budget.level}.${budget.fine}`
  let frame = 0
  while (clock.time < end) {
    const ms = typeof frameMs === 'number' ? frameMs : frameMs(budget, frame++)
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

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }
})

describe('AdaptiveFrameBudget', () => {
  it('holds full quality at 60 fps when there is nothing to boost', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    expect(run(budget, clock, 16.7, 90)).toEqual([])
  })

  /** A pixel-bound GPU: each tier down is cheaper. */
  const pixelBound = (budget: AdaptiveFrameBudget) => (budget.level === 0 ? 60 : budget.level === 1 ? 45 : 20)

  it('drops a whole tier within seconds on a GPU far under 30 fps', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    run(budget, clock, 60, 10)
    expect(budget.level).toBe(1)
    expect(budget.fine).toBe(FINE_QUALITY_MAX)
    expect(budget.urgent).toBe(true)
    run(budget, clock, 60, 6)
    expect(budget.level).toBe(2)
  })

  it('gives the picture back when the drops buy nothing (CPU-bound or capped)', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    run(budget, clock, 60, 60)
    expect(`${budget.level}.${budget.fine}`).toBe('0.0')
    // Remembered: the next visit does not try again.
    const next = new AdaptiveFrameBudget(0)
    run(next, { time: 0 }, 60, 12)
    expect(`${next.level}.${next.fine}`).toBe('0.0')
  })

  it('leaves a 30 Hz capped display alone', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    run(budget, clock, 33.4, 12)
    expect(budget.level).toBe(0)
  })

  it('does not climb straight back out of a fast-dropped tier', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    run(budget, clock, 60, 10)
    expect(budget.level).toBe(1)
    run(budget, clock, 16.7, 40)
    expect(budget.level).toBe(1)
  })

  it('boosts a steady device to its full pixel ratio, and backs off for good when it slips', () => {
    const budget = new AdaptiveFrameBudget(0)
    budget.boostAvailable = true
    const clock = { time: 0 }
    expect(run(budget, clock, 16.7, 30)).toEqual(['0.-1'])
    // Every other vsync missed: the median still reads 16.7 ms, the p80 does not.
    expect(run(budget, clock, (_, frame) => (frame % 2 ? 33.4 : 16.7), 6)).toEqual(['0.0'])
    expect(run(budget, clock, 16.7, 60)).toEqual([])
    expect(JSON.parse(store.get('poker-night:render-step')!).boostFailed).toBe(true)
  })

  it('starts on the rung that held last visit', () => {
    const first = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    run(first, clock, pixelBound, 40)
    expect(first.level).toBe(2)
    const next = new AdaptiveFrameBudget(0)
    expect(next.level).toBe(2)
    expect(next.fine).toBe(FINE_QUALITY_MAX)
  })

  it('steps down on a device whose every frame is over 250 ms (FrameBudget alone ignores those)', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    run(budget, clock, 400, 20)
    expect(budget.level).toBeGreaterThan(0)
  })

  it('keeps the lower tier on a very slow device where it helps (no false "bought nothing")', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    // Pixel-bound and far under 4 fps: 400 ms at full quality, 300 ms one tier down, 270 ms at the bottom.
    run(budget, clock, b => (b.level === 0 ? 400 : b.level === 1 ? 300 : 270), 60)
    expect(budget.level).toBe(LOWEST_RENDER_QUALITY)
    expect(JSON.parse(store.get('poker-night:render-step') ?? '{}').noFastDrop ?? false).toBe(false)
  })

  it('does not count a pause (a tab switch) as slow frames', () => {
    const budget = new AdaptiveFrameBudget(0)
    const clock = { time: 0 }
    run(budget, clock, 16.7, 10)
    run(budget, clock, 5000, 30)
    run(budget, clock, 16.7, 10)
    expect(`${budget.level}.${budget.fine}`).toBe('0.0')
  })

  it('tries the boost again once a stored "boost failed" is a few days old', () => {
    const now = Date.now()
    store.set('poker-night:render-step', JSON.stringify({ level: 0, fine: 0, boostFailed: true, boostFailedAt: now - STORED_VERDICT_MS - 1000 }))
    const old = new AdaptiveFrameBudget(0)
    old.boostAvailable = true
    expect(run(old, { time: 0 }, 16.7, 30)).toEqual(['0.-1'])
    store.set('poker-night:render-step', JSON.stringify({ level: 0, fine: 0, boostFailed: true, boostFailedAt: now - 1000 }))
    const recent = new AdaptiveFrameBudget(0)
    recent.boostAvailable = true
    expect(run(recent, { time: 0 }, 16.7, 30)).toEqual([])
    // An old format without a time is tried again too.
    store.set('poker-night:render-step', JSON.stringify({ level: 0, fine: 0, boostFailed: true, noFastDrop: true }))
    const legacy = new AdaptiveFrameBudget(0)
    legacy.boostAvailable = true
    expect(run(legacy, { time: 0 }, 16.7, 30)).toEqual(['0.-1'])
  })

  it('resumes a boost that held last visit after a few steady seconds, not during load', () => {
    store.set('poker-night:render-step', JSON.stringify({ level: 0, fine: -1, boostFailed: false }))
    const budget = new AdaptiveFrameBudget(0)
    budget.boostAvailable = true
    expect(budget.fine).toBe(0)
    const clock = { time: 0 }
    run(budget, clock, 16.7, 10)
    expect(budget.fine).toBe(0)
    run(budget, clock, 16.7, 5)
    expect(budget.fine).toBe(-1)
  })

  it('stamps the verdicts it stores', () => {
    const budget = new AdaptiveFrameBudget(0)
    budget.boostAvailable = true
    const clock = { time: 0 }
    run(budget, clock, 16.7, 30)
    run(budget, clock, (_, frame) => (frame % 2 ? 33.4 : 16.7), 6)
    const stored = JSON.parse(store.get('poker-night:render-step')!)
    expect(stored.boostFailed).toBe(true)
    expect(Math.abs(stored.boostFailedAt - Date.now())).toBeLessThan(60_000)
  })

  it('ignores a corrupt stored rung', () => {
    store.set('poker-night:render-step', '{"level":7,"fine":"x"}')
    const budget = new AdaptiveFrameBudget(0)
    expect(budget.level).toBe(0)
    expect(budget.fine).toBe(0)
  })
})

describe('boostPixelRatio', () => {
  it('is the device ratio up to 2x and a 4K frame, never below the capped ratio', () => {
    expect(boostPixelRatio(2, 1440, 900, 1.35)).toBe(2)
    expect(boostPixelRatio(3, 1440, 900, 1.35)).toBe(2)
    // 2560x1440 CSS at 2x would be 5K: held to about 4K.
    expect(boostPixelRatio(2, 2560, 1440, 1.15)).toBeCloseTo(1.5, 2)
    expect(boostPixelRatio(1, 1920, 1080, 1)).toBe(1)
  })
})

describe('low-end devices', () => {
  it('starts a weak device on its guessed tier, and climbs when the frames have headroom', () => {
    const budget = new AdaptiveFrameBudget(0, { startLevel: 3 })
    expect(budget.level).toBe(3)
    expect(budget.capFps).toBe(true)
    const clock = { time: 0 }
    // Plenty of headroom (the capped room feeds what each drawn frame cost: 9 ms).
    const changes = run(budget, clock, 9, 120)
    expect(changes[0]).toBe(`2.${FINE_QUALITY_MAX}`)
    expect(budget.level).toBe(0)
  })

  it('stays low on a weak device that is slow, and caps it', () => {
    const budget = new AdaptiveFrameBudget(0, { startLevel: 2 })
    const clock = { time: 0 }
    run(budget, clock, b => (b.level <= 2 ? 30 : 24), 60)
    expect(budget.level).toBe(3)
    expect(budget.capFps).toBe(true)
  })

  it('caps tier 2 only while it cannot hold about 48 fps', () => {
    const budget = new AdaptiveFrameBudget(0, { startLevel: 2 })
    const clock = { time: 0 }
    run(budget, clock, 21.5, 8)
    expect(budget.capFps).toBe(true)
    run(budget, clock, 16.7, 4)
    expect(budget.capFps).toBe(false)
  })

  it('gives a CPU-bound weak device back its own start tier, not tier 0', () => {
    const budget = new AdaptiveFrameBudget(0, { startLevel: 1 })
    const clock = { time: 0 }
    // 60 ms on every tier: the pixels never were the cost.
    run(budget, clock, 60, 60)
    expect(budget.level).toBe(1)
  })

  it('prefers the rung that held last visit over the guess', () => {
    store.set('poker-night:render-step', JSON.stringify({ level: 3, fine: FINE_QUALITY_MAX, boostFailed: false }))
    expect(new AdaptiveFrameBudget(0, { startLevel: 1 }).level).toBe(3)
    store.set('poker-night:render-step', JSON.stringify({ level: 0, fine: 0, boostFailed: false }))
    expect(new AdaptiveFrameBudget(0, { startLevel: 2 }).level).toBe(0)
  })

  it('guesses the start tier from cores, memory, GPU and platform', () => {
    const desktop = { cores: 16, memory: 8, renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)', userAgent: 'Windows NT 10.0' }
    expect(guessDeviceTier(desktop)).toBe(0)
    // The headless test GPU is a mid laptop: never demoted.
    expect(guessDeviceTier({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) Arc(TM) Graphics (0x00007D55) Direct3D11 vs_5_0 ps_5_0, D3D11)' })).toBe(0)
    expect(guessDeviceTier({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)' })).toBe(0)
    expect(guessDeviceTier({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' })).toBe(1)
    expect(guessDeviceTier({ cores: 4, memory: 8, renderer: 'ANGLE (Intel, Intel(R) HD Graphics 520 Direct3D11)', userAgent: 'Windows NT 10.0' })).toBe(2)
    expect(guessDeviceTier({ cores: 4, memory: 4, renderer: 'Mali-G52', userAgent: 'X11; CrOS aarch64' })).toBe(3)
    expect(guessDeviceTier({ ...desktop, renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' })).toBe(3)
    expect(guessDeviceTier({ ...desktop, cores: 2 })).toBe(3)
    expect(guessDeviceTier({})).toBe(0)
  })
})
