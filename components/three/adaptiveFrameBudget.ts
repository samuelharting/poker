import { FINE_QUALITY_MAX, FrameBudget, LOWEST_RENDER_QUALITY, type RenderQuality } from './sceneLighting'

/**
 * The room's frame budget: FrameBudget's ladder plus three things it lacks.
 *
 * - Fast drop. FrameBudget judges 120-frame windows and moves one rung per two
 *   slow ones, so a GPU at 15 fps walks five rungs for about a minute before it
 *   reaches tier 2. Here frame times are also judged over short windows of
 *   wall time: three seconds clearly under 30 fps skips the fine rungs and
 *   drops a whole tier at once. A tier reached that way is held for a while
 *   (doubling each time it has to happen again), so it does not bounce.
 * - Boost ("4K"). Tier 0 renders at a capped pixel ratio (getSafePixelRatio).
 *   A device that holds its frame rate there for a while gets one more rung on
 *   top: the full device pixel ratio (fine step -1, see boostPixelRatio). If the
 *   frame rate slips, it goes straight back, and is not tried again on this
 *   device.
 * - Memory. The last rung that held is kept in localStorage, so the next visit
 *   starts on it instead of walking the ladder again. The two "do not try
 *   again" verdicts (boost failed, fast drops bought nothing) expire after a
 *   few days: one bad stretch (a hot laptop, a busy tab) must not cost a strong
 *   machine its 4K rung for good.
 * - Very slow frames. FrameBudget ignores frames over 250 ms (a hiccup, a tab
 *   switch); a device that never gets under that would never step down. The
 *   short windows count them as they are (a median shrugs off one hiccup), and
 *   skip only real pauses (over 1 s).
 * - Weak devices start low. The room passes the tier deviceTier.ts guessed
 *   (cores, memory, GPU, ChromeOS / phone); with nothing stored, the budget
 *   starts there, and "cutting bought nothing" goes back there, not to tier 0.
 *   It still climbs when the frames say there is headroom.
 * - 30 fps cap. On the bottom tier (and on tier 2 while it cannot hold about
 *   48 fps) the room draws every other vsync for an even cadence (`capFps`).
 *   It then feeds `push` the time from a drawn frame to the next vsync, which
 *   is what that frame cost (the uncapped frame time), so the budget can still
 *   see headroom and step back up.
 */

/** Wall-time window of the fast checks (seconds). */
const SHORT_WINDOW_SECONDS = 1.5
/** Median frame time (ms) over a short window that counts as clearly too slow (under about 28 fps; a 30 Hz cap is not it). */
const VERY_SLOW_MS = 36
/** Short windows in a row that must be very slow before a whole tier is dropped. */
const VERY_SLOW_WINDOWS = 2
/** How long a fast-dropped tier is held before FrameBudget may climb again (doubles on each repeat). */
const FAST_DROP_HOLD_SECONDS = 60
/** Boost: steady seconds at tier 0 before it is tried, and the frame times that count as steady. */
const BOOST_STEADY_SECONDS = 15
/**
 * A boost that held last visit is not switched on at load (the first seconds
 * of a room are its busiest: uploads, people arriving, links), where a slip
 * would wrongly mark it failed. It comes back after this much steady time.
 */
const BOOST_RESUME_SECONDS = 6
const BOOST_FAST_MS = 17.5
const BOOST_FAST_P80_MS = 18.5
/** While boosted: short windows whose p80 is over this (ms) undo the boost (the median hides missed vsyncs). */
const BOOST_SLOW_MS = 17.8
const BOOST_SLOW_WINDOWS = 2
/** A rung is remembered once it has held this long (seconds). */
const REMEMBER_AFTER_SECONDS = 20
const STORAGE_KEY = 'poker-night:render-step'
/** Never render more than about a 4K frame's pixels, and never above 2x. */
const BOOST_MAX_PIXELS = 3840 * 2160
const BOOST_MAX_DPR = 2
/** How long a stored "boost failed" or "fast drops bought nothing" verdict holds (ms): then it is tried again. */
export const STORED_VERDICT_MS = 3 * 24 * 3600 * 1000
/** Short-window frames over this (ms) are pauses (a tab switch, a debugger), not slow frames. */
const PAUSE_MS = 1000
/** Tier 2: a short-window median over this (ms, about 48 fps) turns the 30 fps cap on; under CAP_OFF_MS (a frame that fits one 60Hz vsync: while capped, what a frame costs never reads under the vsync) turns it off. */
const CAP_ON_MS = 21
const CAP_OFF_MS = 17.5

interface StoredStep {
  level: RenderQuality
  fine: number
  boostFailed: boolean
  /** Fast drops bought nothing on this device (it is CPU-bound or capped). */
  noFastDrop?: boolean
  /** When (Date.now()) each verdict was reached: they expire after STORED_VERDICT_MS. */
  boostFailedAt?: number
  noFastDropAt?: number
}

const wallClock = () => (typeof Date !== 'undefined' ? Date.now() : 0)

/** A stored verdict still holds: it has a time, and that time is recent (a missing time is an old format: try again). */
function verdictHolds(flag: boolean | undefined, at: unknown, now: number) {
  return flag === true && typeof at === 'number' && Number.isFinite(at) && now - at < STORED_VERDICT_MS && at <= now + 60_000
}

function readStored(): StoredStep | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<StoredStep>
    const level = value.level
    const fine = value.fine
    if (level !== 0 && level !== 1 && level !== 2 && level !== 3) return null
    if (typeof fine !== 'number' || !Number.isInteger(fine) || fine < -1 || fine > FINE_QUALITY_MAX) return null
    const now = wallClock()
    const boostFailed = verdictHolds(value.boostFailed, value.boostFailedAt, now)
    const noFastDrop = verdictHolds(value.noFastDrop, value.noFastDropAt, now)
    return {
      level,
      fine: level === 0 ? fine : FINE_QUALITY_MAX,
      boostFailed,
      noFastDrop,
      boostFailedAt: boostFailed ? value.boostFailedAt : undefined,
      noFastDropAt: noFastDrop ? value.noFastDropAt : undefined,
    }
  } catch {
    return null
  }
}

function writeStored(step: StoredStep) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(step))
  } catch {
    // Private mode or quota: the next visit walks the ladder again.
  }
}

/**
 * The pixel ratio of the boost rung: the device's own, up to 2x and about a 4K
 * frame's pixels, and never below the capped tier-0 ratio it replaces.
 */
export function boostPixelRatio(devicePixelRatio: number, cssWidth: number, cssHeight: number, cappedRatio: number) {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1
  const area = Math.max(1, cssWidth * cssHeight)
  return Math.max(cappedRatio, Math.min(dpr, BOOST_MAX_DPR, Math.sqrt(BOOST_MAX_PIXELS / area)))
}

export class AdaptiveFrameBudget extends FrameBudget {
  /** Whether the boost rung would render more pixels than tier 0 already does (the room sets it on resize). */
  boostAvailable = false
  /** True when the last change was a fast drop: the room applies it without the long wait for a still table. */
  urgent = false
  /** Tier 2 only: the last short windows could not hold about 48 fps (see capFps). */
  private capLatched = false
  private ownSettleUntil: number
  private short: number[] = []
  private shortStart = Number.NaN
  private verySlowWindows = 0
  private holdUntil = Number.NEGATIVE_INFINITY
  private heldLevel: RenderQuality = 0
  private fastDrops = 0
  /** Short-window median at full quality when the first fast drop was taken (0: none). */
  private fastDropFrom = 0
  /** Fast drops are off until then (they bought nothing last time). */
  private fastDropBlockedUntil = Number.NEGATIVE_INFINITY
  /** FrameBudget's own slow walk down is held off until then (same reason, this session only). */
  private walkBlockedUntil = Number.NEGATIVE_INFINITY
  private steadySince = Number.NaN
  /** The boost held last visit: it resumes after BOOST_RESUME_SECONDS of steady frames. */
  private boostHeldBefore = false
  private boostSlowWindows = 0
  private boostFailed = false
  private boostFailedAt: number | undefined
  private noFastDropAt: number | undefined
  private lastKey: string
  private changedAt = 0
  private savedKey = ''
  private readonly remember: boolean

  constructor(startTime = 0, options: { remember?: boolean; startLevel?: RenderQuality } = {}) {
    super(startTime)
    this.ownSettleUntil = startTime + 5
    this.remember = options.remember !== false
    const startLevel = options.startLevel ?? 0
    this.restLevel = startLevel
    if (startLevel > 0) {
      this.level = startLevel
      this.fine = FINE_QUALITY_MAX
    }
    const stored = this.remember ? readStored() : null
    if (stored) {
      this.level = stored.level
      this.fine = stored.fine
      this.boostFailed = stored.boostFailed
      this.boostFailedAt = stored.boostFailedAt
      this.noFastDropAt = stored.noFastDropAt
      if (stored.noFastDrop) this.fastDropBlockedUntil = Number.POSITIVE_INFINITY
      if (this.fine < 0) {
        this.boostHeldBefore = !this.boostFailed
        this.fine = 0
      }
      this.savedKey = this.key()
    }
    this.lastKey = this.key()
    this.changedAt = startTime
  }

  private stored(): StoredStep {
    const noFastDrop = this.fastDropBlockedUntil === Number.POSITIVE_INFINITY
    return {
      level: this.level,
      fine: this.fine,
      boostFailed: this.boostFailed,
      noFastDrop,
      ...(this.boostFailed ? { boostFailedAt: this.boostFailedAt ?? wallClock() } : {}),
      ...(noFastDrop ? { noFastDropAt: this.noFastDropAt ?? wallClock() } : {}),
    }
  }

  /** Draw at most 30 frames a second (bottom tier, or tier 2 while it is slow); see the module comment. */
  get capFps() {
    return this.level >= LOWEST_RENDER_QUALITY || (this.level === 2 && this.capLatched)
  }

  private key() {
    return `${this.level}.${this.fine}`
  }

  settle(time: number, seconds = 2.5) {
    super.settle(time, seconds)
    this.ownSettleUntil = Math.max(this.ownSettleUntil, time + seconds)
    this.short.length = 0
    this.shortStart = Number.NaN
    this.steadySince = Number.NaN
  }

  push(deltaSeconds: number, time: number): RenderQuality | null {
    const before = this.level
    const fineBefore = this.fine
    let result = super.push(deltaSeconds, time)
    // After drops that bought nothing, the picture stays: FrameBudget may not walk down again either.
    if (time < this.walkBlockedUntil && (this.level > before || (this.level === before && this.fine > fineBefore))) {
      this.level = before
      this.fine = fineBefore
      result = null
    }
    // FrameBudget gave up (the bottom of the ladder bought nothing): full quality, no hold.
    if (before === LOWEST_RENDER_QUALITY && result !== null && result === this.restLevel && result < before) this.holdUntil = Number.NEGATIVE_INFINITY
    // A tier reached by a fast drop is held: FrameBudget may not climb out of it yet.
    if (result !== null && result < this.heldLevel && time < this.holdUntil) {
      this.level = this.heldLevel
      this.fine = FINE_QUALITY_MAX
      result = null
    }
    if (result !== null) this.urgent = false
    const fast = this.pushShort(deltaSeconds * 1000, time)
    if (fast !== null) result = fast
    const key = this.key()
    if (key !== this.lastKey) {
      this.lastKey = key
      this.changedAt = time
      this.steadySince = Number.NaN
    } else if (this.remember && key !== this.savedKey && time - this.changedAt >= REMEMBER_AFTER_SECONDS) {
      this.savedKey = key
      writeStored(this.stored())
    }
    return result
  }

  /** The short-window checks; returns a new tier when it drops one. */
  private pushShort(ms: number, time: number): RenderQuality | null {
    if (time < this.ownSettleUntil || ms > PAUSE_MS) return null
    if (Number.isNaN(this.shortStart)) this.shortStart = time
    this.short.push(ms)
    if (time - this.shortStart < SHORT_WINDOW_SECONDS || this.short.length < 8) return null
    const sorted = this.short.slice().sort((a, b) => a - b)
    this.short.length = 0
    this.shortStart = time
    const median = sorted[sorted.length >> 1]!
    const p80 = sorted[Math.floor(sorted.length * 0.8)]!
    if (median > CAP_ON_MS) this.capLatched = true
    else if (median < CAP_OFF_MS) this.capLatched = false

    // Boosted and slipping: back to the capped ratio, and never again on this device.
    if (this.level === 0 && this.fine < 0) {
      this.boostSlowWindows = p80 > BOOST_SLOW_MS ? this.boostSlowWindows + 1 : 0
      if (this.boostSlowWindows >= BOOST_SLOW_WINDOWS) {
        this.boostSlowWindows = 0
        this.boostFailed = true
        this.boostFailedAt = wallClock()
        this.fine = 0
        this.settle(time, 1.5)
        if (this.remember) {
          this.savedKey = this.key()
          writeStored(this.stored())
        }
      }
      return null
    }

    this.verySlowWindows = median > VERY_SLOW_MS ? this.verySlowWindows + 1 : 0
    // At the bottom after fast drops and no faster: the pixels were never the
    // cost (a CPU-bound or capped device). Give the picture back and stop.
    if (this.verySlowWindows >= VERY_SLOW_WINDOWS && this.level === LOWEST_RENDER_QUALITY && this.fastDropFrom > 0) {
      this.verySlowWindows = 0
      if (median > this.fastDropFrom * 0.9) {
        this.fastDropFrom = 0
        // For good on this device (kept with the stored rung): the frame time is not the pixels'.
        this.fastDropBlockedUntil = Number.POSITIVE_INFINITY
        this.noFastDropAt = wallClock()
        this.walkBlockedUntil = time + 1800
        this.holdUntil = Number.NEGATIVE_INFINITY
        this.heldLevel = 0
        this.level = this.restLevel
        this.fine = this.restLevel === 0 ? 0 : FINE_QUALITY_MAX
        this.urgent = true
        this.settle(time, 1.5)
        return this.level
      }
    }
    if (this.verySlowWindows >= VERY_SLOW_WINDOWS && this.level < LOWEST_RENDER_QUALITY && time >= this.fastDropBlockedUntil) {
      this.verySlowWindows = 0
      if (this.level === this.restLevel && this.fastDropFrom === 0) this.fastDropFrom = median
      this.level = (this.level + 1) as RenderQuality
      this.fine = FINE_QUALITY_MAX
      this.fastDrops += 1
      this.heldLevel = this.level
      this.holdUntil = time + FAST_DROP_HOLD_SECONDS * 2 ** (this.fastDrops - 1)
      this.urgent = true
      this.settle(time, 1.5)
      return this.level
    }

    // Steady at full quality: try the boost rung once.
    if (this.level === 0 && this.fine === 0 && this.boostAvailable && !this.boostFailed) {
      if (median < BOOST_FAST_MS && p80 < BOOST_FAST_P80_MS) {
        if (Number.isNaN(this.steadySince)) this.steadySince = time
        const wait = this.boostHeldBefore ? BOOST_RESUME_SECONDS : BOOST_STEADY_SECONDS
        if (time - this.steadySince >= wait && time - this.changedAt >= wait) {
          this.boostHeldBefore = false
          this.fine = -1
          this.boostSlowWindows = 0
          this.settle(time, 1.5)
        }
      } else {
        this.steadySince = Number.NaN
      }
    }
    return null
  }
}
