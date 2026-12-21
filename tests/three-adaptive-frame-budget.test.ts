import { beforeEach, describe, expect, it } from 'vitest'
import { AdaptiveFrameBudget, STORED_VERDICT_MS, rememberedLevel, type FrameBudgetOptions } from '@/components/three/adaptiveFrameBudget'
import { guessDeviceTier, guessStartRung } from '@/components/three/deviceTier'
import { QUALITY_LADDER, findRung, rungCpuCost, rungGpuCost, rungPixelRatio, type QualityView } from '@/components/three/qualityLadder'

const KEY = 'poker-night:render-step'
const HD: QualityView = { width: 1920, height: 1080, dpr: 1 }

/** A pretend computer: what a frame costs it on the rung it is on. */
interface Machine {
  /** GPU ms at 0.0 (scaled down the ladder by the real cost table). */
  gpu: number
  /** Main-thread ms at 0.0. */
  cpu: number
  /** The main thread's time does not fall with the tier. */
  flatCpu?: boolean
  /** Without EXT_disjoint_timer_query. */
  noTimer?: boolean
  hz?: number
  view?: QualityView
}

function costs(machine: Machine, budget: AdaptiveFrameBudget) {
  const view = machine.view ?? HD
  const rung = QUALITY_LADDER[findRung(budget.level, budget.fine)]!
  const top = QUALITY_LADDER[1]!
  return {
    gpu: machine.gpu * rungGpuCost(rung, view, budget.baked) / rungGpuCost(top, view),
    cpu: machine.flatCpu ? machine.cpu : machine.cpu * rungCpuCost(rung) / rungCpuCost(top),
  }
}

/** Runs the budget on a machine with a vsynced display; returns every change with its time. */
function run(budget: AdaptiveFrameBudget, clock: { time: number }, machine: Machine, seconds: number) {
  const changes: Array<{ at: number; to: string }> = []
  const end = clock.time + seconds
  const vsync = 1000 / (machine.hz ?? 60)
  let last = `${budget.level}.${budget.fine}`
  let owed = 0
  let frames = 0
  const from = clock.time
  while (clock.time < end) {
    const { gpu, cpu } = costs(machine, budget)
    // Frames land on refreshes; the work left over carries to the next one, so 20 ms shows as 16.7 and 33.3 mixed.
    const interval = budget.capFps ? 1000 / 30 : vsync
    owed += Math.max(gpu, cpu)
    const ticks = Math.max(1, Math.ceil(owed / interval - 0.02))
    const frame = ticks * interval
    owed = Math.max(0, Math.min(owed - (ticks - 1) * interval - interval, 0)) + (ticks > 1 ? owed - ticks * interval : 0)
    clock.time += frame / 1000
    frames += 1
    budget.push(frame / 1000, clock.time, { cpuMs: cpu, gpu: machine.noTimer ? [] : [{ gpuMs: Math.max(gpu, cpu * 0.6), submitMs: cpu * 0.6 }] })
    const now = `${budget.level}.${budget.fine}`
    if (now !== last) {
      changes.push({ at: clock.time, to: now })
      last = now
    }
  }
  return { changes, fps: frames / (clock.time - from) }
}

const make = (options: FrameBudgetOptions = {}) => new AdaptiveFrameBudget(0, { view: HD, device: 'gpu', ...options })
const rungOf = (budget: AdaptiveFrameBudget) => `${budget.level}.${budget.fine}`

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
  it('leaves a fast machine at the top', () => {
    const budget = make()
    expect(run(budget, { time: 0 }, { gpu: 8, cpu: 6 }, 120).changes).toEqual([])
    expect(rungOf(budget)).toBe('0.0')
  })

  it('gets a laptop at 20 ms GPU to 55+ fps within a few seconds, inside the top tier or next to it', () => {
    const budget = make()
    const clock = { time: 0 }
    const { changes } = run(budget, clock, { gpu: 20, cpu: 11 }, 8)
    expect(changes.length).toBeGreaterThan(0)
    expect(changes.length).toBeLessThanOrEqual(2)
    expect(changes[0]!.at).toBeLessThan(6)
    expect(budget.level).toBeLessThanOrEqual(1)
    const after = run(budget, clock, { gpu: 20, cpu: 11 }, 600)
    expect(after.fps).toBeGreaterThan(55)
    // No flip-flop: hardly anything moves in ten minutes.
    expect(after.changes.length).toBeLessThanOrEqual(3)
  })

  it('does the same without a GPU timer, and does not hunt', () => {
    const budget = make()
    const clock = { time: 0 }
    run(budget, clock, { gpu: 24, cpu: 7, noTimer: true }, 20)
    const after = run(budget, clock, { gpu: 24, cpu: 7, noTimer: true }, 900)
    expect(after.fps).toBeGreaterThan(54)
    expect(after.changes.length).toBeLessThanOrEqual(12)
  })

  it('jumps straight down on a very slow GPU instead of walking', () => {
    const budget = make()
    const { changes } = run(budget, { time: 0 }, { gpu: 70, cpu: 10 }, 12)
    expect(changes.length).toBeLessThanOrEqual(3)
    expect(budget.level).toBeGreaterThanOrEqual(2)
    expect(budget.urgent).toBe(true)
  })

  it('does not blur the picture for a slow main thread', () => {
    const budget = make()
    run(budget, { time: 0 }, { gpu: 6, cpu: 18 }, 30)
    // Cuts draw calls (a tier), and lands on that tier at its full resolution.
    expect(budget.level).toBeGreaterThanOrEqual(1)
    expect(budget.fine).toBe(0)
  })

  it('takes a cut back when the main thread did not get faster for it', () => {
    const budget = make()
    const clock = { time: 0 }
    const machine = { gpu: 6, cpu: 20, flatCpu: true }
    const { changes } = run(budget, clock, machine, 120)
    expect(rungOf(budget)).toBe('0.0')
    expect(changes.length).toBeLessThanOrEqual(2)
  })

  it('does not take a GPU that waits for the main thread for a slow one', () => {
    const budget = make()
    // 15 ms of GPU time, but the draw calls took 14 ms to arrive.
    for (let time = 0; time < 40; time += 0.0167) budget.push(0.0167, time, { cpuMs: 13, gpu: [{ gpuMs: 15, submitMs: 14 }] })
    expect(rungOf(budget)).toBe('0.0')
  })

  it('gives a true potato a steady 30, at the best picture that fits it', () => {
    const budget = make({ startLevel: 3 })
    const clock = { time: 0 }
    run(budget, clock, { gpu: 250, cpu: 20 }, 40)
    expect(budget.capFps).toBe(true)
    expect(budget.level).toBeGreaterThanOrEqual(2)
    const after = run(budget, clock, { gpu: 250, cpu: 20 }, 300)
    expect(after.fps).toBeGreaterThan(28)
    expect(after.changes.length).toBeLessThanOrEqual(3)
    expect(budget.hopeless).toBe(false)
  })

  it('leaves a 30 Hz display (or a battery saver) alone', () => {
    const budget = make()
    expect(run(budget, { time: 0 }, { gpu: 8, cpu: 6, hz: 30 }, 60).changes).toEqual([])
    expect(budget.capFps).toBe(false)
  })

  it('takes the cuts back without a timer when they bought nothing (30 Hz display), and remembers it', () => {
    const budget = make()
    const clock = { time: 0 }
    run(budget, clock, { gpu: 8, cpu: 6, hz: 30, noTimer: true }, 60)
    expect(rungOf(budget)).toBe('0.0')
    expect(JSON.parse(store.get(KEY)!).pixelsFutileAt).toBeGreaterThan(Date.now() - 60_000)
    const next = make()
    expect(run(next, { time: 0 }, { gpu: 8, cpu: 6, hz: 30, noTimer: true }, 60).changes).toEqual([])
  })

  it('uses the full resolution of a HiDPI screen only when it fits', () => {
    const view = { width: 1440, height: 900, dpr: 2 }
    const strong = make({ view })
    run(strong, { time: 0 }, { gpu: 5, cpu: 5, view }, 40)
    expect(rungOf(strong)).toBe('0.-1')
    store.clear()
    const middling = make({ view })
    run(middling, { time: 0 }, { gpu: 11, cpu: 5, view }, 300)
    expect(rungOf(middling)).toBe('0.0')
  })

  it('climbs from a careful start when there is room', () => {
    const budget = make({ startLevel: 1 })
    const clock = { time: 0 }
    run(budget, clock, { gpu: 7, cpu: 6 }, 16)
    expect(rungOf(budget)).toBe('0.0')
  })

  it('offers the way out only after a long spell under 15 fps', () => {
    const budget = make({ startLevel: 3 })
    const clock = { time: 0 }
    run(budget, clock, { gpu: 600, cpu: 300 }, 9)
    expect(budget.hopeless).toBe(false)
    run(budget, clock, { gpu: 600, cpu: 300 }, 15)
    expect(budget.hopeless).toBe(true)
    // Even when every frame takes seconds.
    const frozen = make({ startLevel: 3 })
    for (let time = 2; time < 30; time += 2) frozen.push(2, time)
    expect(frozen.hopeless).toBe(true)
  })

  it('ignores pauses and single hitches', () => {
    const budget = make()
    const clock = { time: 0 }
    for (let second = 0; second < 40; second += 1) {
      run(budget, clock, { gpu: 8, cpu: 6 }, 1)
      clock.time += second % 2 ? 5 : 0.3
      budget.push(second % 2 ? 5 : 0.3, clock.time)
    }
    expect(rungOf(budget)).toBe('0.0')
  })
})

describe('what a device remembers', () => {
  const settled = () => {
    const budget = make()
    run(budget, { time: 0 }, { gpu: 26, cpu: 8 }, 60)
    return budget
  }

  it('starts on the rung that held last visit', () => {
    const first = settled()
    const next = make()
    expect(rungOf(next)).toBe(rungOf(first))
    expect(rememberedLevel()).toBe(first.level)
    expect(run(next, { time: 0 }, { gpu: 26, cpu: 8 }, 60).changes.length).toBeLessThanOrEqual(1)
  })

  it('does not trust it on another GPU, and starts lower on a bigger screen', () => {
    const first = settled()
    expect(rungOf(make({ device: 'another' }))).toBe('0.0')
    const bigger = make({ view: { width: 2560, height: 1440, dpr: 1 } })
    const cost = (budget: AdaptiveFrameBudget, view: QualityView) => rungGpuCost(budget.rung, view)
    expect(cost(bigger, { width: 2560, height: 1440, dpr: 1 })).toBeLessThanOrEqual(cost(first, HD) * 1.12)
  })

  it('keeps the baked room for a device whose realtime room ended on a low tier', () => {
    const budget = make()
    run(budget, { time: 0 }, { gpu: 60, cpu: 8 }, 60)
    expect(budget.baked).toBe(false)
    expect(budget.level).toBeGreaterThanOrEqual(2)
    const next = make()
    expect(next.baked).toBe(true)
    // The baked room is cheaper, so it climbs; the visit after still builds the baked one.
    run(next, { time: 0 }, { gpu: 14, cpu: 6 }, 90)
    expect(next.level).toBeLessThan(2)
    expect(make().baked).toBe(true)
  })

  it('drops old verdicts, old formats and rubbish', () => {
    const stored = { v: 2, level: 1, fine: 0, cap: false, baked: false, cost: 99, device: 'gpu', pixelsFutileAt: Date.now() - STORED_VERDICT_MS - 1000 }
    store.set(KEY, JSON.stringify(stored))
    const old = make()
    expect(rungOf(old)).toBe('1.0')
    run(old, { time: 0 }, { gpu: 40, cpu: 6, noTimer: true }, 15)
    expect(rungOf(old)).not.toBe('1.0')
    for (const bad of ['{"level":3,"fine":3,"boostFailed":false}', '{"v":2,"level":7,"fine":"x","device":"gpu"}', 'nope']) {
      store.set(KEY, bad)
      expect(rungOf(make())).toBe('0.0')
    }
  })

  it('holds a pinned rung', () => {
    store.set('poker-night:render-pin', '2.1')
    const budget = make()
    expect(run(budget, { time: 0 }, { gpu: 200, cpu: 8 }, 30).changes).toEqual([])
    expect(rungOf(budget)).toBe('2.1')
    expect(budget.baked).toBe(true)
  })
})

describe('the quality ladder', () => {
  const pixels = (index: number, view: QualityView) => view.width * view.height * rungPixelRatio(QUALITY_LADDER[index]!, view) ** 2

  it('caps the picture by pixels, not by pixel ratio alone', () => {
    const laptop4k = { width: 1536, height: 864, dpr: 2.5 }
    const monitor4k = { width: 3840, height: 2160, dpr: 1 }
    const between = { width: 1920, height: 1080, dpr: 2 }
    for (const view of [laptop4k, monitor4k, between]) {
      expect(pixels(1, view)).toBeLessThanOrEqual(2560 * 1440 * 1.001)
      expect(pixels(0, view)).toBeLessThanOrEqual(3840 * 2160 * 1.001)
      expect(pixels(findRung(3, 3), view)).toBeLessThanOrEqual(1920 * 1080)
    }
    expect(rungPixelRatio(QUALITY_LADDER[1]!, HD)).toBe(1)
    expect(rungPixelRatio(QUALITY_LADDER[1]!, { width: 1280, height: 720, dpr: 3 })).toBe(1.5)
    expect(rungPixelRatio(QUALITY_LADDER[1]!, { ...HD, dpr: Number.NaN })).toBe(1)
  })

  it('gets cheaper on every step for every screen, and never smaller than readable', () => {
    for (const view of [HD, { width: 1366, height: 768, dpr: 1 }, { width: 1280, height: 720, dpr: 1.5 }, { width: 3840, height: 2160, dpr: 1 }, { width: 1536, height: 864, dpr: 2.5 }]) {
      for (let index = 1; index < QUALITY_LADDER.length; index += 1) {
        expect(rungGpuCost(QUALITY_LADDER[index]!, view)).toBeLessThanOrEqual(rungGpuCost(QUALITY_LADDER[index - 1]!, view) * 1.02)
        expect(pixels(index, view)).toBeGreaterThan(325_000)
      }
    }
  })

  it('keeps each step inside a tier small enough not to pop', () => {
    for (let index = 2; index < QUALITY_LADDER.length; index += 1) {
      const rung = QUALITY_LADDER[index]!
      const before = QUALITY_LADDER[index - 1]!
      if (rung.level === before.level) expect(before.scale - rung.scale).toBeLessThanOrEqual(0.121)
    }
  })
})

describe('device guess', () => {
  const desktop = { cores: 16, memory: 8, renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11)', userAgent: 'Windows NT 10.0' }
  const arc = 'ANGLE (Intel, Intel(R) Arc(TM) Graphics (0x00007D55) Direct3D11 vs_5_0 ps_5_0, D3D11)'

  it('guesses the start tier from cores, memory, GPU and platform', () => {
    expect(guessDeviceTier(desktop)).toBe(0)
    expect(guessDeviceTier({ ...desktop, renderer: arc })).toBe(0)
    expect(guessDeviceTier({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)' })).toBe(0)
    expect(guessDeviceTier({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)' })).toBe(2)
    expect(guessDeviceTier({ cores: 4, memory: 8, renderer: 'ANGLE (Intel, Intel(R) HD Graphics 520 Direct3D11)', userAgent: 'Windows NT 10.0' })).toBe(3)
    expect(guessDeviceTier({ cores: 4, memory: 4, renderer: 'Mali-G52', userAgent: 'X11; CrOS aarch64' })).toBe(3)
    expect(guessDeviceTier({ ...desktop, renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' })).toBe(3)
    expect(guessDeviceTier({ ...desktop, cores: 2 })).toBe(3)
    expect(guessDeviceTier({})).toBe(0)
  })

  it('starts current integrated graphics a little down, discrete cards at the top', () => {
    expect(guessStartRung(desktop)).toEqual({ level: 0, fine: 0 })
    expect(guessStartRung({ ...desktop, renderer: arc })).toEqual({ level: 0, fine: 2 })
    expect(guessStartRung({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11)' })).toEqual({ level: 0, fine: 0 })
    expect(guessStartRung({ ...desktop, renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)' }).level).toBe(1)
    expect(guessStartRung({ ...desktop, renderer: 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)' }).level).toBe(1)
    expect(guessStartRung({ ...desktop, renderer: 'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11)' })).toEqual({ level: 0, fine: 0 })
  })
})
