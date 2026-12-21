import * as THREE from 'three'

/**
 * How Lady Luck moves (owner: natural, confident, a few good moves, no fidgeting).
 *
 * Everything here is authored for her real skeleton, in metres and in her bind-pose coordinates
 * (+X her left, +Y up, +Z forward, feet on y = 0), and is a function of time plus a little state, so
 * the same moment looks the same on every screen. companionRig.ts puts the result on the bones.
 *
 *  - Walk: footfalls are laid out along the path first and the body travels over them, so a planted
 *    foot cannot slide. The pelvis shifts and tips over the standing leg and turns with the stepping
 *    one, the shoulders answer the other way, the arms swing loosely against the legs.
 *  - Spin: four real steps round one spot. The standing foot pivots on its ball while the other one
 *    travels; the head goes first, then hips, then shoulders, and they settle in that order.
 *  - Standing: weight on one hip, slow breath, a change of hip now and then.
 *  - Arms: a base (hanging, or a hand on the hip) with gestures blended over it. A target is a point
 *    fixed to a part of her body, so a hand on her hip stays on her hip while the hip moves.
 */

export type CompanionGesture =
  /** A coy dip of the head and shoulder toward her player. */
  | 'wink'
  | 'blowKiss'
  /** Runs her fingers back through her hair, then a small toss of the head. */
  | 'hairFlip'
  /** A hand on the back of his chair, leaning on it. */
  | 'lean'
  | 'wave'
  /** Sways to music only she hears. */
  | 'hipSway'
  /** Two small claps by her chest and a bounce. */
  | 'cheer'
  /** Head rolls up and away, shoulders drop. */
  | 'eyeRoll'

export const GESTURE_DURATIONS: Record<CompanionGesture, number> = {
  wink: 2.2,
  blowKiss: 3.0,
  hairFlip: 3.6,
  lean: 5.2,
  wave: 3.0,
  hipSway: 5.0,
  cheer: 2.6,
  eyeRoll: 2.4,
}

// ---------------------------------------------------------------------------
// Small maths
// ---------------------------------------------------------------------------

const clamp = THREE.MathUtils.clamp
const TAU = Math.PI * 2

export function smooth(value: number, from = 0, to = 1): number {
  const t = clamp((value - from) / (to - from), 0, 1)
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/** 0 -> 1 -> 0 over [a, b] and [c, d]. */
export function hold(t: number, a: number, b: number, c: number, d: number): number {
  return smooth(t, a, b) * (1 - smooth(t, c, d))
}

export function wrapAngle(angle: number): number {
  let a = angle % TAU
  if (a > Math.PI) a -= TAU
  if (a < -Math.PI) a += TAU
  return a
}

// ---------------------------------------------------------------------------
// Pose: what the rig reads
// ---------------------------------------------------------------------------

/** One planted or travelling foot. The ball (toe joint) is its anchor: it pivots and rolls on that. */
export interface FootPose {
  ball: THREE.Vector3
  yaw: number
  /** Heel up (+, rolling on the ball) or toes up (-, landing on the heel), rad. */
  pitch: number
  /** Height off the floor (metres). */
  lift: number
  /** Touching the floor. */
  down: boolean
}

export type ArmFrame = 'chest' | 'pelvis' | 'head' | 'world'

/** One hand target. Points and directions are bind-pose coordinates carried by `frame` ('world': world space, palm / fingers in chest). */
export interface ArmLayer {
  weight: number
  frame: ArmFrame
  wrist: THREE.Vector3
  /** Which way the elbow points away from the shoulder-to-wrist line (chest frame). */
  elbow: THREE.Vector3
  /** Along the fingers, and out of the palm. */
  fingers: THREE.Vector3
  palm: THREE.Vector3
}

export type HandShape = 'relaxed' | 'open' | 'hip' | 'comb' | 'cup' | 'kiss'

export interface CompanionPose {
  /** Pelvis: offset (metres) and turn from the group's frame. */
  pelvisOffset: THREE.Vector3
  pelvis: THREE.Quaternion
  /** Chest relative to the pelvis, head relative to the chest. */
  chest: THREE.Quaternion
  head: THREE.Quaternion
  feet: [FootPose, FootPose]
  arms: [ArmLayer[], ArmLayer[]]
  armCount: [number, number]
  hands: [HandShape, HandShape]
  /** Shoulder lift (rad) per side. */
  shrug: [number, number]
  /** 0..1: how much she is there (she fades in as she walks up and out as she leaves). */
  presence: number
}

export const makeFoot = (): FootPose => ({ ball: new THREE.Vector3(), yaw: 0, pitch: 0, lift: 0, down: true })
const makeLayer = (): ArmLayer => ({
  weight: 0, frame: 'chest', wrist: new THREE.Vector3(), elbow: new THREE.Vector3(), fingers: new THREE.Vector3(), palm: new THREE.Vector3(),
})
export const ARM_LAYERS = 4

export function createCompanionPose(): CompanionPose {
  return {
    pelvisOffset: new THREE.Vector3(),
    pelvis: new THREE.Quaternion(),
    chest: new THREE.Quaternion(),
    head: new THREE.Quaternion(),
    feet: [makeFoot(), makeFoot()],
    arms: [Array.from({ length: ARM_LAYERS }, makeLayer), Array.from({ length: ARM_LAYERS }, makeLayer)],
    armCount: [0, 0],
    hands: ['relaxed', 'relaxed'],
    shrug: [0, 0],
    presence: 1,
  }
}

// ---------------------------------------------------------------------------
// Walk
// ---------------------------------------------------------------------------

export const WALK = {
  /** Natural step length and pace (metres, metres / s) at her own size. */
  step: 0.55,
  speed: 0.98,
  /** Share of a step both feet are down, on each side of it. */
  overlap: 0.1,
  /** Each foot lands this far to its side of the line she walks (metres): nearly one line. */
  width: 0.032,
  toeOut: 0.1,
  /** Fade in / out (s). */
  fade: 0.45,
  /** How far off she comes from (metres). */
  distance: 2.3,
} as const

/** A path on the floor with its length, sampled once. */
export interface WalkPath {
  points: THREE.Vector3[]
  lengths: number[]
  length: number
  steps: number
  /** World units per metre of her. */
  unit: number
}

const PATH_SAMPLES = 32

export function planWalk(from: THREE.Vector3, bend: THREE.Vector3, to: THREE.Vector3, unit: number): WalkPath {
  const points: THREE.Vector3[] = []
  const lengths: number[] = []
  let length = 0
  for (let index = 0; index <= PATH_SAMPLES; index += 1) {
    const t = index / PATH_SAMPLES
    const point = new THREE.Vector3()
      .addScaledVector(from, (1 - t) ** 2)
      .addScaledVector(bend, 2 * t * (1 - t))
      .addScaledVector(to, t * t)
    if (index > 0) length += point.distanceTo(points[index - 1]!)
    points.push(point)
    lengths.push(length)
  }
  return { points, lengths, length, steps: Math.max(2, Math.round(length / (WALK.step * unit))), unit }
}

/** Point and heading `s` along the path (carried on straight past either end). */
export function samplePath(path: WalkPath, s: number, out: THREE.Vector3): number {
  const { points, lengths } = path
  const last = points.length - 1
  let index = 0
  while (index < last - 1 && lengths[index + 1]! < s) index += 1
  const a = points[index]!
  const b = points[index + 1]!
  const span = Math.max(1e-6, lengths[index + 1]! - lengths[index]!)
  const t = (s - lengths[index]!) / span
  out.copy(a).lerp(b, t)
  // Heading between segment directions, so it turns smoothly along the curve.
  const heading = (at: number) => {
    const p = points[clamp(at, 0, last - 1)]!
    const q = points[clamp(at, 0, last - 1) + 1]!
    return Math.atan2(q.x - p.x, q.z - p.z)
  }
  const here = heading(index)
  const other = t < 0.5 ? heading(index - 1) : heading(index + 1)
  return here + wrapAngle(other - here) * Math.abs(clamp(t, 0, 1) - 0.5)
}

/** Seconds a walk of `steps` steps takes: already moving at the start (or starting from rest), easing to a stop (or not). */
export function walkSeconds(steps: number, startAtRest: boolean, endAtRest: boolean): number {
  const beat = WALK.step / WALK.speed
  return beat * (steps + (startAtRest ? START_STEPS : 0) + (endAtRest ? STOP_STEPS : 0))
}
/** Steps over which she gets up to speed, and slows down. */
const START_STEPS = 0.7
const STOP_STEPS = 1.1

/** Step phase (0 .. steps) `t` seconds into a walk: constant pace with an even start and stop. */
export function walkPhase(t: number, steps: number, startAtRest: boolean, endAtRest: boolean): number {
  const rate = WALK.speed / WALK.step
  const total = walkSeconds(steps, startAtRest, endAtRest)
  if (t <= 0) return 0
  if (t >= total) return steps
  // Uniform acceleration covers START_STEPS steps in twice the steady time (and the same backwards).
  const up = startAtRest ? (2 * START_STEPS) / rate : 0
  const down = endAtRest ? (2 * STOP_STEPS) / rate : 0
  if (t < up) return (rate * t * t) / (2 * up)
  if (t > total - down) {
    const left = total - t
    return steps - (rate * left * left) / (2 * down)
  }
  return (startAtRest ? START_STEPS : 0) + rate * (t - up)
}

const walkPoint = new THREE.Vector3()

export interface WalkEnds {
  /** Even landings are her right foot (default: her left). */
  rightFirst?: boolean
  /** Where her feet are before the first step / after the last one. */
  start?: readonly [FootPose, FootPose]
  end?: readonly [FootPose, FootPose]
}
const NO_ENDS: WalkEnds = {}

/**
 * One foot of the walk at step phase `p`. Landing `i` (even: her left) is on the path at step i; the
 * foot is down from just before the other lifts to just after it lands.
 */
export function walkFoot(path: WalkPath, p: number, foot: 0 | 1, out: FootPose, ends: WalkEnds = NO_ENDS): FootPose {
  const { overlap } = WALK
  const reach = 0.5 + overlap
  const parity = ends.rightFirst ? 1 - foot : foot
  // The latest landing of this foot whose stance has begun.
  const i = Math.floor((p + reach - parity) / 2) * 2 + parity
  const stepLength = path.length / path.steps
  const place = (landing: number, at: THREE.Vector3) => {
    // The first and last footfalls are where she really stands before and after the walk.
    const fixed = landing <= 0 ? ends.start?.[foot] : landing >= path.steps ? ends.end?.[foot] : undefined
    if (fixed) {
      at.copy(fixed.ball)
      return fixed.yaw
    }
    const yaw = samplePath(path, landing * stepLength, at)
    const side = foot === 0 ? 1 : -1
    const across = side * WALK.width * path.unit
    const ahead = 0.13 * path.unit
    at.x += Math.cos(yaw) * across + Math.sin(yaw) * ahead
    at.z += -Math.sin(yaw) * across + Math.cos(yaw) * ahead
    return yaw + side * WALK.toeOut
  }
  const u = p - i
  if (u <= reach) {
    out.yaw = place(i, out.ball)
    out.lift = 0
    out.down = true
    // Heel first, flat, then the heel peels off as she rolls over the ball.
    out.pitch = -0.2 * (1 - smooth(u, -reach, -reach + 0.2)) + 0.85 * smooth(u, 0.12, reach + 0.25)
    return out
  }
  const from = place(i, out.ball)
  const to = place(i + 2, walkPoint)
  const s = (u - reach) / (2 - 2 * reach)
  const e = s * s * (3 - 2 * s)
  out.ball.lerp(walkPoint, e)
  out.yaw = from + wrapAngle(to - from) * e
  out.lift = 0.035 * Math.sin(Math.PI * Math.min(1, s * 1.05)) ** 2
  out.pitch = 0.85 * smooth(reach, 0.12, reach + 0.25) * (1 - smooth(s, 0.05, 0.75)) + 0.35 * Math.sin(Math.PI * clamp(s / 0.6, 0, 1)) - 0.2 * smooth(s, 0.62, 1)
  out.down = false
  return out
}

// ---------------------------------------------------------------------------
// Spin
// ---------------------------------------------------------------------------

/**
 * The entrance spin: starts once she has arrived, one full turn on four steps. Her back faces the way
 * she was facing exactly half way through (`ENTRANCE_SPIN.seconds / 2`): the slap is timed to that.
 */
export const ENTRANCE_SPIN = { start: 3.0, seconds: 2.9, ramp: 0.36 } as const
/** Walk-in budget (s): she paces herself to arrive by then, however long the path came out. */
export const ENTRANCE_WALK_SECONDS = 2.75
/** Reduced motion: she is simply there after this. */
export const CALM_ENTRANCE = 0.6

export function getEntranceDuration(reducedMotion: boolean): number {
  return reducedMotion ? CALM_ENTRANCE : ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds + 0.35
}

/** Spin angle (0 .. a full turn) `elapsed` seconds into the entrance. */
export function getEntranceSpin(elapsed: number, reducedMotion = false): number {
  if (reducedMotion) return 0
  const u = clamp((elapsed - ENTRANCE_SPIN.start) / ENTRANCE_SPIN.seconds, 0, 1)
  const { ramp } = ENTRANCE_SPIN
  const eased = (x: number) => ramp * (x * x * x - (x * x * x * x) / 2)
  const travelled = u < ramp ? eased(u / ramp) : u <= 1 - ramp ? ramp / 2 + (u - ramp) : 1 - ramp - eased((1 - u) / ramp)
  return (TAU * travelled) / (1 - ramp)
}

/** The spin's footwork: which foot travels (0 = the foot on the side she turns to), over what part of the turn (share), and the facing it lands on. */
const SPIN_STEPS: ReadonlyArray<{ foot: 0 | 1; from: number; to: number; facing: number }> = [
  { foot: 1, from: 0.015, to: 0.2, facing: 0.36 },
  { foot: 0, from: 0.27, to: 0.45, facing: 0.62 },
  { foot: 1, from: 0.52, to: 0.7, facing: 0.88 },
  { foot: 0, from: 0.77, to: 0.95, facing: 1 },
]

/**
 * Feet during the turn. `turn` 0..1, `dir` +1 turns to her left. `centre` and `yaw0` are where she
 * stands and faces. A standing foot turns on its ball with her, heel just off the floor.
 */
export function spinFoot(turn: number, dir: 1 | -1, side: 0 | 1, centre: THREE.Vector3, yaw0: number, unit: number, start: FootPose, end: FootPose, out: FootPose): FootPose {
  // Mirror the footwork when she turns the other way.
  const role = (dir === 1 ? side : 1 - side) as 0 | 1
  const sign = side === 0 ? 1 : -1
  const spot = (facing: number, at: FootPose) => {
    const yaw = yaw0 + dir * facing * TAU
    const across = sign * 0.062 * unit
    const ahead = 0.055 * unit
    at.ball.set(centre.x + Math.cos(yaw) * across + Math.sin(yaw) * ahead, centre.y, centre.z - Math.sin(yaw) * across + Math.cos(yaw) * ahead)
    at.yaw = yaw + sign * 0.14
    at.pitch = 0
    at.lift = 0
    return at
  }
  let from = start
  let pivotFrom = 0
  let landedFacing = 0
  const last = SPIN_STEPS.length - 1
  for (let index = 0; index <= last; index += 1) {
    const step = SPIN_STEPS[index]!
    if (step.foot !== role) continue
    const final = step.facing >= 1
    const target = final ? end : spot(step.facing, spinTo)
    if (turn < step.from) break
    if (turn < step.to) {
      const s = (turn - step.from) / (step.to - step.from)
      const e = smooth(s)
      const fromYaw = pivotYaw(from.yaw, landedFacing, pivotFrom, step.from, dir)
      // Round the standing foot, not through it: the travelling foot swings out a little.
      out.ball.copy(from.ball).lerp(target.ball, e)
      const bow = Math.sin(Math.PI * e) * 0.05 * unit
      const ox = out.ball.x - centre.x
      const oz = out.ball.z - centre.z
      const radius = Math.max(1e-4, Math.hypot(ox, oz))
      out.ball.x += (ox / radius) * bow
      out.ball.z += (oz / radius) * bow
      out.yaw = fromYaw + (target.yaw + (final ? dir * TAU : 0) - fromYaw) * e
      out.lift = 0.032 * Math.sin(Math.PI * s) ** 2
      out.pitch = 0.42 * (1 - smooth(s, 0, 0.9)) + (target.pitch) * smooth(s, 0.5, 1)
      out.down = false
      return out
    }
    if (final) {
      out.ball.copy(end.ball)
      out.yaw = end.yaw
      out.pitch = end.pitch
      out.lift = 0
      out.down = true
      return out
    }
    from = role === 0 ? copyFoot(spinHeld0, target) : copyFoot(spinHeld1, target)
    pivotFrom = step.to
    landedFacing = step.facing
  }
  // Standing: the ball stays put, the foot turns on it with her.
  out.ball.copy(from.ball)
  out.yaw = pivotYaw(from.yaw, landedFacing, pivotFrom, turn, dir)
  const next = SPIN_STEPS.find(step => step.foot === role && step.from > pivotFrom)
  const until = next ? next.from : 1
  const span = smooth(turn, pivotFrom, pivotFrom + 0.06) * (landedFacing === 0 ? smooth(turn, 0, 0.05) : 1)
  out.pitch = from === start ? start.pitch + (0.42 - start.pitch) * smooth(turn, 0, 0.05) : 0.2 * span + 0.22 * smooth(turn, until - 0.09, until)
  out.lift = 0
  out.down = true
  return out
}
const spinTo = makeFoot()
const spinHeld0 = makeFoot()
const spinHeld1 = makeFoot()

export function copyFoot(into: FootPose, from: FootPose): FootPose {
  into.ball.copy(from.ball)
  into.yaw = from.yaw
  into.pitch = from.pitch
  into.lift = from.lift
  into.down = from.down
  return into
}

/** A standing foot's yaw as she turns over it: it follows once she has caught up with where it points. */
function pivotYaw(yaw: number, facing: number, from: number, turn: number, dir: 1 | -1): number {
  // How far her hips are past the foot (rad): up to 0.35 rad is taken in the leg, the rest pivots.
  const past = (turn - facing) * TAU - 0.35
  const soft = past > 0 ? past : 0
  return from >= 0 ? yaw + dir * (soft * soft) / (soft + 0.12) : yaw
}

// ---------------------------------------------------------------------------
// Standing
// ---------------------------------------------------------------------------

/** Standing feet (metres, her own axes) with her weight on her left; the other side is the mirror image. */
const STANCE = {
  support: { x: 0.062, z: 0.07, yaw: 0.16, pitch: 0 },
  relaxed: { x: -0.092, z: 0.185, yaw: -0.34, pitch: 0.24 },
}

export function stanceFoot(weightLeft: boolean, foot: 0 | 1, root: THREE.Vector3, yaw: number, unit: number, out: FootPose): FootPose {
  const mirror = weightLeft ? 1 : -1
  const spot = (foot === 0) === weightLeft ? STANCE.support : STANCE.relaxed
  const x = spot.x * mirror * unit
  const z = spot.z * unit
  out.ball.set(root.x + Math.cos(yaw) * x + Math.sin(yaw) * z, root.y, root.z - Math.sin(yaw) * x + Math.cos(yaw) * z)
  out.yaw = yaw + spot.yaw * mirror
  out.pitch = spot.pitch
  out.lift = 0
  out.down = true
  return out
}
