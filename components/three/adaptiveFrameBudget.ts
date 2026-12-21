import type { RenderQuality } from './sceneLighting'
import type { GpuSample } from './gpuFrameTimer'
import {
  QUALITY_LADDER,
  boostUseful,
  findRung,
  rungCpuCost,
  rungGpuCost,
  type QualityRung,
  type QualityView,
} from './qualityLadder'

/**
 * Picks the best looking rung of the quality ladder (qualityLadder.ts) that
 * holds 55 to 60 fps, from what frames really cost.
 *
 * - It judges windows of about a second by their AVERAGE frame time, not the
 *   median: a machine at 34 fps shows a mix of 16.7 and 33.3 ms frames whose
 *   median can read a perfect 60.
 * - It knows what is slow. The room feeds the main-thread time and, where the
 *   browser has GPU timers, the GPU time of the frames. A slow GPU gets fewer
 *   pixels and samples; a slow main thread gets fewer draw calls (AO pass,
 *   shadow refreshes, tiers), never a pointless blur; a display that simply
 *   runs at 30 Hz is left alone. A GPU time that is no longer than the main
 *   thread took to hand the work over is not evidence of a slow GPU: it was
 *   waiting. Without a GPU timer it infers (long frames, short main thread).
 * - It checks. A cut that bought no speed is taken back and not repeated.
 * - It jumps. The ladder carries a cost per rung, so it goes straight to the
 *   rung that should fit instead of walking there; the costs are corrected by
 *   what was measured on each rung visited.
 * - It does not flip-flop: it climbs only when the better rung is predicted to
 *   fit with room to spare, and a rung that failed is left alone for a minute,
 *   then two, four...
 * - A machine that cannot hold about 42 fps on the last rung gets a steady 30
 *   (`capFps`) and the best picture that fits THAT.
 * - What held is remembered per device (GPU and pixel count) for next time.
 */

/** Frame time (ms) over which a window is slow (under about 55 fps), and clearly slow. */
const SLOW_MS = 18.3
const VERY_SLOW_MS = 23
/** A window at or under this (ms) is holding its rate. */
const FAST_MS = 17.8
/** What a frame may cost the GPU, and the main thread, to make every 60 Hz refresh. */
const GPU_BUDGET_MS = 13.5
const CPU_BUDGET_MS = 14.5
/** The same at a steady 30. */
const CAP_BUDGET_MS = 26
/** Climb only to a rung predicted under this share of the budget. */
const CLIMB_SHARE = 0.86
/** Over this (ms, under about 42 fps) with nothing left to cut, the room goes to a steady 30. */
const CAP_FROM_MS = 24
const WINDOW_SECONDS = 1
/** Frames longer than this (ms) are pauses (a tab switch, a debugger), not slow frames. */
const PAUSE_MS = 1000
/** While a room is new it settles fast: shorter holds. */
const CONVERGE_SECONDS = 30
/** Under about 15 fps for this long: the room offers the 2D table. */
const HOPELESS_MS = 66
const HOPELESS_SECONDS = 10
const REMEMBER_AFTER_SECONDS = 10
const STORAGE_KEY = 'poker-night:render-step'
const PIN_KEY = 'poker-night:render-pin'
/** Verdicts about a device ("cutting pixels bought nothing", "the realtime room was too much") are tried again after this long. */
export const STORED_VERDICT_MS = 14 * 24 * 3600 * 1000

export interface FrameLoad {
  /** Main-thread time spent on the frame (ms). */
  cpuMs?: number
  /** GPU times that arrived since the last frame, for frames drawn on the current rung. */
  gpu?: readonly GpuSample[]
}

interface StoredRung {
  v: 2
  level: RenderQuality
  fine: number
  cap: boolean
  baked: boolean
  /** What the rung costs on the screen it held on (rungGpuCost), so a bigger screen starts lower. */
  cost: number
  device: string
  /** Date.now() of the verdicts. */
  pixelsFutileAt?: number
  liveRoomFailedAt?: number
}

const wallClock = () => Date.now()
const recent = (at: unknown): at is number => {
  const now = wallClock()
  return typeof at === 'number' && Number.isFinite(at) && now - at < STORED_VERDICT_MS && at <= now + 60_000
}

function readStored(key: string, device: string): StoredRung | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<StoredRung> | null
    if (!value || value.v !== 2 || value.device !== device) return null
    const { level, fine } = value
    if (level !== 0 && level !== 1 && level !== 2 && level !== 3) return null
    if (!QUALITY_LADDER.some(rung => rung.level === level && rung.fine === fine)) return null
    return {
      v: 2,
      level,
      fine: fine!,
      cap: value.cap === true,
      baked: value.baked === true,
      cost: typeof value.cost === 'number' && Number.isFinite(value.cost) ? value.cost : Number.POSITIVE_INFINITY,
      device,
      pixelsFutileAt: recent(value.pixelsFutileAt) ? value.pixelsFutileAt : undefined,
      liveRoomFailedAt: recent(value.liveRoomFailedAt) ? value.liveRoomFailedAt : undefined,
    }
  } catch {
    return null
  }
}

/** The tier that held last visit (null: none yet). Read before there is a WebGL context, so the GPU is not checked. */
export function rememberedLevel(): number | null {
  try {
    const pin = readPin()
    if (pin !== null) return QUALITY_LADDER[pin]!.level
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<StoredRung> | null
    return value?.v === 2 && typeof value.level === 'number' ? value.level : null
  } catch {
    return null
  }
}

/** Support and probes: localStorage 'poker-night:render-pin' = "1.0" holds that rung. */
function readPin(): number | null {
  try {
    return parsePin(localStorage.getItem(PIN_KEY))
  } catch {
    return null
  }
}
function readLivePin(): number | null {
  return parsePin((globalThis as { __pokerRenderPin?: string }).__pokerRenderPin)
}
function parsePin(value: string | null | undefined): number | null {
  const match = /^([0-3])\.(-?\d)$/.exec(value ?? '')
  return match ? findRung(Number(match[1]), Number(match[2])) : null
}

export interface FrameBudgetOptions {
  remember?: boolean
  /** Where to start with nothing remembered (deviceTier.ts). */
  startLevel?: RenderQuality
  startFine?: number
  view?: QualityView
  /** Identifies the GPU: a rung remembered on another one does not count. */
  device?: string
  storageKey?: string
  warmupSeconds?: number
}

const median = (values: number[]) => values.length ? values.slice().sort((a, b) => a - b)[values.length >> 1]! : null

export class AdaptiveFrameBudget {
  level: RenderQuality
  fine: number
  /** The last change should not wait long for a still table. */
  urgent = false
  /** Draw at most 30 frames a second. */
  capFps = false
  /** Under about 15 fps with nothing left to cut: the room offers the 2D table. */
  hopeless = false
  /** Whether to build the baked room (bakedRoom.ts): decided before the first frame, kept for the visit. */
  readonly baked: boolean = false
  /** Last window, for the debug readout. */
  stats = ''

  private view: QualityView
  private readonly key: string
  private readonly device: string
  private readonly remember: boolean
  private readonly pinned: boolean
  private startedAt: number
  private settleUntil: number
  private frames: number[] = []
  private cpu: number[] = []
  private gpu: number[] = []
  private submit: number[] = []
  private windowSeconds = 0
  private slowScore = 0
  private otherWindows = 0
  private fastWindows = 0
  private capWindows = 0
  private hopelessSeconds = 0
  private pauses = 0
  private pausedAt = Number.NEGATIVE_INFINITY
  private holdUntil = 0
  private changedAt: number
  private climbedAt = Number.NEGATIVE_INFINITY
  private climbedFrom = 0
  private readonly blockedUntil = new Map<number, number>()
  private readonly failures = new Map<number, number>()
  /** Measured GPU cost of a rung over the ladder's own number, relative to the other rungs. */
  private readonly correction = new Map<number, number>()
  /** GPU milliseconds per unit of rungGpuCost on this machine, from windows where the GPU was the busy one. */
  private unit: number | null = null
  /** The last cut made for the main thread, until it is known whether it helped. */
  private cpuCut: { index: number; frame: number; windows: number } | null = null
  private cpuFutileUntil = Number.NEGATIVE_INFINITY
  private cpuFutile = 0
  private gpuBudget = GPU_BUDGET_MS
  private cpuBudget = CPU_BUDGET_MS
  private uncapBlockedUntil = 0
  private uncapFailures = 0
  private uncappedAt = Number.NEGATIVE_INFINITY
  /** Without a GPU timer: where the cuts started, to tell whether they bought anything. */
  private descent: { index: number; frame: number } | null = null
  private pixelsFutileAt: number | undefined
  private liveRoomFailedAt: number | undefined
  private saved = ''

  constructor(startTime = 0, options: FrameBudgetOptions = {}) {
    this.view = options.view ?? { width: 1920, height: 1080, dpr: 1 }
    this.key = options.storageKey ?? STORAGE_KEY
    this.device = options.device ?? ''
    this.remember = options.remember !== false
    this.startedAt = startTime
    this.changedAt = startTime
    this.settleUntil = startTime + (options.warmupSeconds ?? 3)
    let index = findRung(options.startLevel ?? 0, options.startFine ?? 0)
    let baked = QUALITY_LADDER[index]!.level >= 2
    const stored = this.remember ? readStored(this.key, this.device) : null
    if (stored) {
      index = findRung(stored.level, stored.fine)
      this.capFps = stored.cap
      this.pixelsFutileAt = stored.pixelsFutileAt
      this.liveRoomFailedAt = stored.liveRoomFailedAt
      // A bigger screen than last time: start on the rung that costs the same there.
      while (index < QUALITY_LADDER.length - 1 && this.cost(index) > stored.cost * 1.12) index += 1
      // The baked room stays until this device held the very top with it (then the realtime room gets a try).
      baked = stored.level >= 2 || (stored.baked && (stored.level > 0 || stored.fine > 0 || recent(stored.liveRoomFailedAt)))
      // The boost waits until the room is up and running.
      if (index === 0) index = 1
    }
    const pin = readPin()
    this.pinned = pin !== null
    if (pin !== null) {
      index = pin
      baked = QUALITY_LADDER[index]!.level >= 2
      this.capFps = false
    }
    this.baked = baked
    this.level = QUALITY_LADDER[index]!.level
    this.fine = QUALITY_LADDER[index]!.fine
    if (!boostUseful(this.view)) this.blockedUntil.set(0, Number.POSITIVE_INFINITY)
  }

  /** The settings of the rung asked for. */
  get rung(): QualityRung {
    return QUALITY_LADDER[this.index]!
  }

  private get index() {
    return findRung(this.level, this.fine)
  }

  /** The canvas or the screen changed size. */
  setView(view: QualityView) {
    if (view.width === this.view.width && view.height === this.view.height && view.dpr === this.view.dpr) return
    this.view = view
    this.cpuCut = null
    if (boostUseful(view)) {
      if (this.blockedUntil.get(0) === Number.POSITIVE_INFINITY) this.blockedUntil.delete(0)
    } else this.blockedUntil.set(0, Number.POSITIVE_INFINITY)
  }

  /** Ignore frames until `time + seconds` (loads, resumes, resizes). */
  settle(time: number, seconds = 2.5) {
    this.settleUntil = Math.max(this.settleUntil, time + seconds)
    this.clearWindow()
  }

  /**
   * Feed one real (unclamped) frame time. Under the 30 fps cap feed the capped interval too.
   * @returns the new tier when the tier changes, otherwise null. A step inside a tier changes `fine` only.
   */
  push(deltaSeconds: number, time: number, load: FrameLoad = {}): RenderQuality | null {
    const ms = deltaSeconds * 1000
    if (!(ms > 0) || ms > PAUSE_MS) {
      this.clearWindow()
      // One is a pause; one after the other is a machine at under a frame a second.
      this.pauses = ms > PAUSE_MS && time - ms / 1000 - this.pausedAt < 1 ? this.pauses + 1 : 0
      this.pausedAt = time
      if (this.pauses > 0 && time > this.settleUntil) {
        this.hopelessSeconds += Math.min(ms / 1000, 4)
        if (this.hopelessSeconds >= HOPELESS_SECONDS) this.hopeless = true
      }
      return null
    }
    if (time < this.settleUntil) return null
    this.frames.push(ms)
    this.windowSeconds += deltaSeconds
    if (load.cpuMs !== undefined) this.cpu.push(load.cpuMs)
    if (load.gpu) {
      for (const sample of load.gpu) {
        this.gpu.push(sample.gpuMs)
        this.submit.push(sample.submitMs)
      }
    }
    const enough = this.windowSeconds >= WINDOW_SECONDS && this.frames.length >= 20
    if (!enough && !(this.windowSeconds >= WINDOW_SECONDS * 1.6 && this.frames.length >= 4)) return null

    // The average without the odd hitch (a GC, a link, a React commit): the worst 4% are left out.
    const sorted = this.frames.slice().sort((a, b) => a - b)
    const kept = sorted.slice(0, Math.max(1, sorted.length - Math.max(1, Math.round(sorted.length * 0.04))))
    const frame = kept.reduce((sum, value) => sum + value, 0) / kept.length
    const steady = kept[kept.length - 1]! - kept[0]! < kept[0]! * 0.15
    const cpu = median(this.cpu)
    const gpu = median(this.gpu)
    // Longer than handing the work over took: this is the GPU's own time.
    const gpuBusy = gpu !== null && gpu > (median(this.submit) ?? 0) * 1.2 + 0.5
    const seconds = this.windowSeconds
    this.clearWindow()
    this.stats = `fps=${Math.round(1000 / frame)} cpu=${cpu?.toFixed(1) ?? '?'} gpu=${gpu === null ? '?' : `${gpuBusy ? '' : '<'}${gpu.toFixed(1)}`}${this.capFps ? ' cap30' : ''}`
    // Probes sweep the ladder in one page: window.__pokerRenderPin = '2.1'.
    const live = readLivePin()
    if (live !== null) {
      const before = this.level
      this.go(live)
      this.urgent = true
      return this.level !== before ? this.level : null
    }
    if (this.pinned) return null

    const before = this.level
    const from = this.index
    const capBefore = this.capFps
    this.judge(frame, steady, cpu, gpu, gpuBusy, seconds, time)
    const now = this.index
    if (now !== from) {
      this.changedAt = time
      this.settleUntil = Math.max(this.settleUntil, time + 0.4)
    }
    if (now !== from || capBefore !== this.capFps) {
      this.slowScore = 0
      this.otherWindows = 0
      this.fastWindows = 0
    } else if (this.remember && time - this.changedAt >= REMEMBER_AFTER_SECONDS) this.save()
    return this.level !== before ? this.level : null
  }

  private clearWindow() {
    this.frames.length = 0
    this.cpu.length = 0
    this.gpu.length = 0
    this.submit.length = 0
    this.windowSeconds = 0
  }

  private cost(index: number) {
    return rungGpuCost(QUALITY_LADDER[index]!, this.view, this.baked) * (this.correction.get(index) ?? 1)
  }

  private go(index: number) {
    this.level = QUALITY_LADDER[index]!.level
    this.fine = QUALITY_LADDER[index]!.fine
  }

  private judge(frame: number, steady: boolean, cpu: number | null, gpu: number | null, gpuBusy: boolean, seconds: number, time: number) {
    const from = this.index
    const converging = time - this.startedAt < CONVERGE_SECONDS
    if (gpuBusy) this.learn(from, gpu!)
    /** What this rung costs the GPU, or an upper limit when it was waiting for work. */
    const work = gpu === null ? null : gpuBusy || this.unit === null ? gpu : Math.min(gpu, this.unit * this.cost(from))

    this.hopelessSeconds = frame > HOPELESS_MS ? this.hopelessSeconds + seconds : 0
    if (this.hopelessSeconds >= HOPELESS_SECONDS) this.hopeless = true

    if (this.capFps) {
      this.judgeCapped(from, frame, cpu, work, time)
      return
    }

    // A cut made for the main thread: two windows later it has to show.
    if (this.cpuCut) {
      this.cpuCut.windows += 1
      if (this.cpuCut.windows < 2) return
      const cut = this.cpuCut
      this.cpuCut = null
      if (frame > SLOW_MS && frame > cut.frame * 0.93) {
        this.cpuFutile += 1
        this.cpuFutileUntil = time + 600 * 2 ** (this.cpuFutile - 1)
        this.go(cut.index)
        this.urgent = false
        this.holdUntil = time + 20
        return
      }
    }

    if (frame <= SLOW_MS) {
      this.slowScore = 0
      this.otherWindows = 0
      this.capWindows = 0
      if (frame > FAST_MS) {
        this.fastWindows = 0
        return
      }
      this.fastWindows += 1
      // It holds at this load after all: give the learned limits back.
      if (gpuBusy && gpu! > this.gpuBudget * 0.9) this.gpuBudget = Math.min(GPU_BUDGET_MS, gpu! * 1.05)
      if (cpu !== null && cpu > this.cpuBudget * 0.9) this.cpuBudget = Math.min(CPU_BUDGET_MS, cpu * 1.05)
      this.tryClimb(from, cpu, work, gpuBusy, time, converging)
      return
    }

    this.fastWindows = 0
    this.slowScore += frame > VERY_SLOW_MS ? 2 : 1
    // One busy second while a room is new (models arriving, another program) is not a slow machine.
    if (this.slowScore < 2 || (this.changedAt === this.startedAt && this.slowScore < 3)) return
    // Straight after a climb: that rung does not hold here, the one before it did.
    if (time - this.climbedAt < 20) {
      this.blockFrom(from, time)
      this.go(this.climbedFrom)
      this.urgent = frame > VERY_SLOW_MS
      this.holdUntil = time + 10
      return
    }

    let cpuMs = cpu ?? 0
    let gpuMs = work ?? 0
    // Cutting draw calls did not help here before: only the pixels are left to work with.
    const cpuCuts = time >= this.cpuFutileUntil
    /** Only a guess that the GPU is in the way: worth a few pixels, not a tier. */
    let guess = false
    let gpuSlow = gpuBusy && gpuMs > this.gpuBudget
    const cpuSlow = cpuMs > this.cpuBudget
    if (gpu !== null) {
      if (!gpuSlow && !cpuSlow) {
        // Neither is over its budget. A perfectly even beat is the display's own rate (30 Hz, battery saver).
        if (steady && frame > VERY_SLOW_MS) return
        // Otherwise the two get in each other's way (or another program does): after a while, trim a busy GPU.
        this.otherWindows += 1
        if (this.otherWindows < 4 || !gpuBusy || gpuMs < 7) return
        this.otherWindows = 0
        this.gpuBudget = Math.max(7, gpuMs * 0.88)
        gpuSlow = true
        guess = true
      }
    } else if (this.pixelsFutileAt === undefined && cpuMs < frame * 0.7) {
      // No timer: a long frame with a short main thread is the GPU's.
      if (this.descent && this.cost(from) < this.cost(this.descent.index) * 0.45 && frame > this.descent.frame * 0.9) {
        // More than half the work gone and no faster: it never was the pixels. Give the picture back.
        this.go(this.descent.index)
        this.descent = null
        this.pixelsFutileAt = wallClock()
        this.urgent = true
        return
      }
      this.descent ??= { index: from, frame }
      gpuMs = frame
      gpuSlow = true
    }
    // The main thread is the limit and the GPU waits for it: blur buys nothing, so give the tier its resolution back.
    if (gpu !== null && !gpuBusy && this.fine > 0 && time >= this.holdUntil) {
      let best = from
      while (best > 0 && QUALITY_LADDER[best - 1]!.level === this.level && gpu * this.cost(best - 1) / this.cost(from) < this.gpuBudget && time >= (this.blockedUntil.get(best - 1) ?? 0)) best -= 1
      if (best < from) {
        this.go(best)
        this.holdUntil = time + 10
        return
      }
    }
    if (!gpuSlow && (!cpuSlow || !cpuCuts)) {
      this.considerCap(frame, time)
      return
    }
    if (!cpuCuts) cpuMs = 0

    let target = this.pick(from, cpuMs, gpuMs, this.gpuBudget, this.cpuBudget)
    // One tier at a time unless it is a slide show: the next window says whether more is needed.
    if (frame < 55 && QUALITY_LADDER[target]!.level > this.level + 1) target = findRung(this.level + 1, gpuSlow ? 9 : 0)
    if (guess && QUALITY_LADDER[target]!.level > this.level) target = findRung(this.level, 9)
    if (target > from) {
      if (!gpuSlow) this.cpuCut = { index: from, frame, windows: 0 }
      this.go(target)
      this.urgent = converging || frame > VERY_SLOW_MS
      this.holdUntil = time + (converging ? 6 : 25)
      return
    }
    this.considerCap(frame, time)
  }

  /** Nothing cheaper helps. A machine this slow looks better at an even 30 than at a ragged 38. */
  private considerCap(frame: number, time: number) {
    this.capWindows = frame > CAP_FROM_MS ? this.capWindows + 1 : 0
    if (this.capWindows < 4) return
    this.capWindows = 0
    this.capFps = true
    if (time - this.uncappedAt < 60) this.uncapFailures += 1
    this.uncapBlockedUntil = time + 60 * 2 ** this.uncapFailures
    this.holdUntil = time + 2
  }

  /** At a steady 30: the best picture that fits it, and the way back to 60. */
  private judgeCapped(from: number, frame: number, cpu: number | null, gpu: number | null, time: number) {
    const cpuMs = cpu ?? 0
    const holds = frame < 36
    const gpuMs = gpu ?? (holds ? 0 : frame)
    if (!holds) {
      this.fastWindows = 0
      this.slowScore += 1
      if (this.slowScore < 2) return
      if (time - this.climbedAt < 20) {
        this.blockFrom(from, time)
        this.go(this.climbedFrom)
        this.holdUntil = time + 20
        return
      }
      const target = this.pick(from, cpuMs, gpuMs, CAP_BUDGET_MS, CAP_BUDGET_MS)
      if (target > from) {
        this.go(target)
        this.urgent = true
      }
      this.holdUntil = time + 20
      return
    }
    this.slowScore = 0
    this.fastWindows += 1
    if (time < this.holdUntil || this.fastWindows < 3) return
    const last = QUALITY_LADDER.length - 1
    const lowestGpu = gpuMs * this.cost(last) / this.cost(from)
    if (time >= this.uncapBlockedUntil && gpu !== null && lowestGpu < GPU_BUDGET_MS * 0.85 && cpuMs < CPU_BUDGET_MS * 0.85) {
      this.capFps = false
      this.uncappedAt = time
      this.go(Math.max(from, this.pick(from, cpuMs, gpuMs, GPU_BUDGET_MS * CLIMB_SHARE, CPU_BUDGET_MS)))
      return
    }
    // The pretty tiers stay off here: they would only heat a machine that is already at its limit.
    const next = from - 1
    if (gpu === null || QUALITY_LADDER[next]!.level < 2 || time < (this.blockedUntil.get(next) ?? 0)) return
    if (gpuMs * this.cost(next) / this.cost(from) < CAP_BUDGET_MS * 0.8 && cpuMs * this.cpuRatio(from, next) < CAP_BUDGET_MS * 0.9) {
      this.climb(next, time)
      this.holdUntil = time + 8
    }
  }

  private cpuRatio(from: number, to: number) {
    return rungCpuCost(QUALITY_LADDER[to]!) / rungCpuCost(QUALITY_LADDER[from]!)
  }

  /** The best looking rung below `from` that should fit both budgets; failing that, the best looking of the fastest ones (a few draw calls less are not worth a tier). */
  private pick(from: number, cpuMs: number, gpuMs: number, gpuBudget: number, cpuBudget: number): number {
    let fastest = Number.POSITIVE_INFINITY
    const predicted: number[] = []
    for (let index = from; index < QUALITY_LADDER.length; index += 1) {
      const gpu = gpuMs * this.cost(index) / this.cost(from)
      const cpu = cpuMs * this.cpuRatio(from, index)
      if (index > from && gpu <= gpuBudget && cpu <= cpuBudget) return index
      predicted[index] = Math.max(gpu, cpu)
      fastest = Math.min(fastest, predicted[index]!)
    }
    for (let index = from; index < QUALITY_LADDER.length; index += 1) if (predicted[index]! <= fastest * (gpuMs > gpuBudget ? 1.08 : 1.2)) return index
    return from
  }

  private tryClimb(from: number, cpu: number | null, gpu: number | null, gpuBusy: boolean, time: number, converging: boolean) {
    if (from === 0 || time < this.holdUntil) return
    const open = (index: number) =>
      time >= (this.blockedUntil.get(index) ?? 0)
      && (cpu ?? 0) * this.cpuRatio(from, index) <= this.cpuBudget
      // The boost is a luxury: not while people are still sitting down.
      && (index > 0 || time - this.startedAt >= 12)
    if (gpu !== null && this.fastWindows >= (converging ? 3 : 8)) {
      // As far up as should fit, but only a couple of rungs at a time once the room is running.
      for (let index = converging ? 0 : Math.max(0, from - 2); index < from; index += 1) {
        if (!open(index) || gpu * this.cost(index) / this.cost(from) > this.gpuBudget * CLIMB_SHARE) continue
        this.climb(index, time)
        return
      }
    }
    // Nothing known about the GPU, only that it keeps up: one careful step, soon when it was seen waiting for work.
    if (gpu !== null && (gpuBusy || this.unit !== null)) return
    if (this.fastWindows >= (gpu !== null ? 4 : converging ? 6 : 15) && open(from - 1)) this.climb(from - 1, time)
  }

  private climb(index: number, time: number) {
    this.climbedFrom = this.index
    this.go(index)
    this.climbedAt = time
    this.descent = null
    this.urgent = false
    this.holdUntil = time + 5
  }

  /** The rung just climbed to did not hold: it and everything above it wait, longer each time. */
  private blockFrom(index: number, time: number) {
    const failures = (this.failures.get(index) ?? 0) + 1
    this.failures.set(index, failures)
    for (let above = 0; above <= index; above += 1) {
      this.blockedUntil.set(above, Math.max(this.blockedUntil.get(above) ?? 0, time + Math.min(1800, 60 * 2 ** (failures - 1))))
    }
    this.climbedAt = Number.NEGATIVE_INFINITY
  }

  /** What a unit of the ladder's cost table takes on this machine, and what this rung costs against the table. */
  private learn(index: number, gpu: number) {
    const unit = gpu / rungGpuCost(QUALITY_LADDER[index]!, this.view, this.baked)
    if (this.unit === null) {
      this.unit = unit
      return
    }
    // Half way each time: one window is a noisy measure.
    this.correction.set(index, Math.min(1.8, Math.max(0.55, Math.sqrt((this.correction.get(index) ?? 1) * (unit / this.unit)))))
  }

  private save() {
    const index = this.index
    if (this.level >= 2 && !this.baked) this.liveRoomFailedAt = wallClock()
    const stored: StoredRung = {
      v: 2,
      level: this.level,
      fine: this.fine,
      cap: this.capFps,
      baked: this.baked,
      cost: Math.round(rungGpuCost(QUALITY_LADDER[index]!, this.view, this.baked) * 100) / 100,
      device: this.device,
      ...(this.pixelsFutileAt !== undefined ? { pixelsFutileAt: this.pixelsFutileAt } : {}),
      ...(this.liveRoomFailedAt !== undefined ? { liveRoomFailedAt: this.liveRoomFailedAt } : {}),
    }
    const key = `${stored.level}.${stored.fine}.${stored.cap}.${stored.cost}.${this.pixelsFutileAt ?? 0}`
    if (key === this.saved) return
    this.saved = key
    try {
      localStorage.setItem(this.key, JSON.stringify(stored))
    } catch {
      // Private mode or quota: the next visit works it out again.
    }
  }
}
