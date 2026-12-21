/**
 * Secondary motion: the follow-through that makes bodies and the things on them feel physical
 * (chains and pendants lagging the torso, chip stacks wobbling, cards hopping on a slap).
 *
 * Everything here is one damped spring, stepped in closed form: for a frame of length dt the spring
 * goes exactly where the continuous spring would go, so the motion is the same at 20 fps and at
 * 144 fps and no frame time, however long, can make it blow up. Drives come in as velocity kicks
 * (a hanging thing keeps its own velocity while its support changes speed), which needs only the
 * support's position, never a noisy second difference.
 *
 * Pure math, no allocation: the room calls these for every seat every frame.
 */

/** The exact step of y'' = -w^2 y - 2 zeta w y' over dt: y1 = k1 y0 + k2 v0, v1 = k3 y0 + k4 v0. */
export interface SpringStep {
  k1: number
  k2: number
  k3: number
  k4: number
}

export function createSpringStep(): SpringStep {
  return { k1: 1, k2: 0, k3: 0, k4: 1 }
}

/** Fills `out` with the closed-form step of a spring of angular frequency `omega` (rad/s) and damping ratio `zeta`. */
export function springStep(omega: number, zeta: number, dt: number, out: SpringStep): SpringStep {
  if (!(dt > 0) || !(omega > 0) || !Number.isFinite(dt)) {
    out.k1 = 1
    out.k2 = 0
    out.k3 = 0
    out.k4 = 1
    return out
  }
  const z = zeta > 0 ? zeta : 0
  const a = z * omega
  if (z < 0.999) {
    // Under-damped: y = e^(-a t) (y0 cos(wd t) + (v0 + a y0) / wd sin(wd t)).
    const e = Math.exp(-a * dt)
    const wd = omega * Math.sqrt(1 - z * z)
    const c = Math.cos(wd * dt)
    const s = Math.sin(wd * dt)
    out.k1 = e * (c + (a / wd) * s)
    out.k2 = e * (s / wd)
    out.k3 = -e * ((omega * omega) / wd) * s
    out.k4 = e * (c - (a / wd) * s)
  } else if (z <= 1.001) {
    // Critically damped: y = e^(-w t) (y0 (1 + w t) + v0 t).
    const e = Math.exp(-omega * dt)
    out.k1 = e * (1 + omega * dt)
    out.k2 = e * dt
    out.k3 = -e * omega * omega * dt
    out.k4 = e * (1 - omega * dt)
  } else {
    // Over-damped: two real roots r1 > r2.
    const q = omega * Math.sqrt(z * z - 1)
    const r1 = -a + q
    const r2 = -a - q
    const e1 = Math.exp(r1 * dt)
    const e2 = Math.exp(r2 * dt)
    const d = r1 - r2
    out.k1 = (r1 * e2 - r2 * e1) / d
    out.k2 = (e1 - e2) / d
    out.k3 = (r1 * r2 * (e2 - e1)) / d
    out.k4 = (r1 * e1 - r2 * e2) / d
  }
  return out
}

/** A 1-D spring about a goal: position, velocity. */
export interface Spring1 {
  x: number
  v: number
}

/** Steps one spring toward `goal` with precomputed coefficients. */
export function applySpringStep(spring: Spring1, goal: number, step: SpringStep) {
  const y = spring.x - goal
  const v = spring.v
  spring.x = goal + step.k1 * y + step.k2 * v
  spring.v = step.k3 * y + step.k4 * v
}

// ---------------------------------------------------------------------------
// A hanging swing (chains, pendants): two hinge angles off a support.

export interface SwingTuning {
  /** Natural frequency (rad/s) and damping ratio of the swing. */
  omega: number
  zeta: number
  /** Most it swings off the chest (out), how far it may press into it (outMin <= 0), and sideways (rad). */
  outMax: number
  outMin: number
  sideMax: number
  /** What is left of the speed it hits the chest with (0 = dead stop). */
  bounce: number
  /** Share of the chest's tip, past `hangDeadZone` (rad), that the swing hangs toward gravity. */
  hang: number
  hangDeadZone: number
}

export interface SwingState {
  /** Off the chest (+ = away from it) and sideways (+ = toward the wearer's right), with speeds. */
  out: number
  outV: number
  side: number
  sideV: number
  /** At rest: nothing to step until the next kick. */
  asleep: boolean
}

export function createSwingState(): SwingState {
  return { out: 0, outV: 0, side: 0, sideV: 0, asleep: true }
}

/** Below these the swing is at rest and snaps to its goal (no endless micro-motion, and exact rest). */
const SLEEP_ANGLE = 2e-4
const SLEEP_SPEED = 2e-3

const swingStepScratch = createSpringStep()
const outSpring: Spring1 = { x: 0, v: 0 }
const sideSpring: Spring1 = { x: 0, v: 0 }

/**
 * One frame of a swing. `kickOut` / `kickSide` (rad/s) are what the support's change of speed
 * this frame throws it by (see SupportTracker); `goalOut` / `goalSide` where it hangs at rest.
 * Exact spring, then the chest stop: it lies on the chest, never sinks in.
 */
export function stepSwing(
  state: SwingState,
  tuning: SwingTuning,
  dt: number,
  kickOut: number,
  kickSide: number,
  goalOut: number,
  goalSide: number
): SwingState {
  if (!(dt > 0)) return state
  outSpring.x = state.out
  outSpring.v = state.outV + kickOut
  sideSpring.x = state.side
  sideSpring.v = state.sideV + kickSide
  const step = springStep(tuning.omega, tuning.zeta, dt, swingStepScratch)
  applySpringStep(outSpring, goalOut, step)
  applySpringStep(sideSpring, goalSide, step)
  let out = outSpring.x
  let outV = outSpring.v
  let side = sideSpring.x
  let sideV = sideSpring.v
  if (out < tuning.outMin) {
    out = tuning.outMin
    if (outV < 0) outV = -outV * tuning.bounce
  } else if (out > tuning.outMax) {
    out = tuning.outMax
    if (outV > 0) outV = 0
  }
  if (side > tuning.sideMax) {
    side = tuning.sideMax
    if (sideV > 0) sideV = 0
  } else if (side < -tuning.sideMax) {
    side = -tuning.sideMax
    if (sideV < 0) sideV = 0
  }
  if (!Number.isFinite(out + outV + side + sideV)) {
    out = 0
    outV = 0
    side = 0
    sideV = 0
  }
  const restOut = Math.min(tuning.outMax, Math.max(tuning.outMin, goalOut))
  const restSide = Math.min(tuning.sideMax, Math.max(-tuning.sideMax, goalSide))
  const asleep = Math.abs(out - restOut) < SLEEP_ANGLE && Math.abs(side - restSide) < SLEEP_ANGLE &&
    Math.abs(outV) < SLEEP_SPEED && Math.abs(sideV) < SLEEP_SPEED
  if (asleep) {
    out = restOut
    side = restSide
    outV = 0
    sideV = 0
  }
  state.out = out
  state.outV = outV
  state.side = side
  state.sideV = sideV
  state.asleep = asleep
  return state
}

/** The rest pose: straight down its rest line, still. */
export function restSwing(state: SwingState) {
  state.out = 0
  state.outV = 0
  state.side = 0
  state.sideV = 0
  state.asleep = true
}

// ---------------------------------------------------------------------------
// The support's motion, as velocity kicks.

/**
 * Follows a support point (where the swing hangs from, in any fixed frame) and hands back how much
 * its velocity changed this frame. A hanging thing keeps its own velocity, so relative to the
 * support it moves by minus that change. Between frames the support is taken to move in a straight
 * line at constant speed, so the sum of the kicks is the same at any frame rate.
 */
export interface SupportTracker {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  primed: boolean
  /** The velocity change of the last update (same units as position / s). */
  dvx: number
  dvy: number
  dvz: number
}

export function createSupportTracker(): SupportTracker {
  return { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, primed: false, dvx: 0, dvy: 0, dvz: 0 }
}

/**
 * Feeds the support's position at the end of a frame of length dt. Returns false (and kicks
 * nothing) on the first frame, after a gap longer than `maxGap` seconds or a jump faster than
 * `maxSpeed` (a seat moved, an avatar re-loaded): the swing must not be thrown by a teleport.
 */
export function trackSupport(
  tracker: SupportTracker,
  x: number,
  y: number,
  z: number,
  dt: number,
  maxSpeed: number,
  maxGap = 0.5
): boolean {
  tracker.dvx = 0
  tracker.dvy = 0
  tracker.dvz = 0
  if (!tracker.primed || !(dt > 0) || dt > maxGap || !Number.isFinite(x + y + z)) {
    tracker.x = x
    tracker.y = y
    tracker.z = z
    tracker.vx = 0
    tracker.vy = 0
    tracker.vz = 0
    tracker.primed = Number.isFinite(x + y + z)
    return false
  }
  const vx = (x - tracker.x) / dt
  const vy = (y - tracker.y) / dt
  const vz = (z - tracker.z) / dt
  tracker.x = x
  tracker.y = y
  tracker.z = z
  if (vx * vx + vy * vy + vz * vz > maxSpeed * maxSpeed) {
    tracker.vx = 0
    tracker.vy = 0
    tracker.vz = 0
    return false
  }
  tracker.dvx = vx - tracker.vx
  tracker.dvy = vy - tracker.vy
  tracker.dvz = vz - tracker.vz
  tracker.vx = vx
  tracker.vy = vy
  tracker.vz = vz
  return true
}

// ---------------------------------------------------------------------------
// Where it runs.

/**
 * Secondary motion runs on the two top render tiers only (0 and 1). From tier 2 down it is off
 * and everything rests in its modelled pose. Dev: window.__secondaryOff = true turns it off,
 * window.__secondaryGain scales every drive (1 = as tuned).
 */
let qualityTier = 0

export function setSecondaryMotionTier(tier: number) {
  qualityTier = tier
}

export function secondaryMotionEnabled(): boolean {
  if (qualityTier >= 2) return false
  if (process.env.NODE_ENV !== 'production') {
    const flags = globalThis as { __secondaryOff?: boolean }
    if (flags.__secondaryOff) return false
  }
  return true
}

/** Dev scale on every secondary drive (1 in production). */
export function secondaryMotionGain(): number {
  if (process.env.NODE_ENV === 'production') return 1
  const gain = (globalThis as { __secondaryGain?: number }).__secondaryGain
  return typeof gain === 'number' && Number.isFinite(gain) ? Math.max(0, gain) : 1
}

// ---------------------------------------------------------------------------
// Dev cost meter: window.__secondaryStats = { ms, calls, frames } (real clock; reset by setting ms = 0).

export const secondaryStats = { ms: 0, calls: 0, frames: 0 }

if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
  ;(window as unknown as { __secondaryStats?: typeof secondaryStats }).__secondaryStats = secondaryStats
}

/** A real-clock timestamp in dev builds (0 in production, so the meter costs nothing there). */
export function secondaryClock(): number {
  if (process.env.NODE_ENV === 'production') return 0
  const realNow = (globalThis as { __realNow?: () => number }).__realNow
  return realNow ? realNow() : performance.now()
}

/** Adds the time since `startedAt` (from secondaryClock) to the meter. */
export function secondaryMeter(startedAt: number) {
  if (process.env.NODE_ENV === 'production') return
  secondaryStats.ms += secondaryClock() - startedAt
  secondaryStats.calls += 1
}
