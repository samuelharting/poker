import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { computeDogTexturePixels, createDogMaterials, fillDogTexture, isDogTextureBlank } from './roomDogMaterials'
import { bakeDogInWorker, canBakeDogInWorker } from './roomDogWorkerClient'
import { queueTexturePaint, trackAsyncTexturePaint } from './texturePaintQueue'

/**
 * The basement dog. All it does is lie on its bed and breathe; every 40 to 90
 * seconds it gets up, walks one small circle (under a metre of steps) and lies
 * back down on the same spot, facing the room again.
 *
 * Where it lies: from the hero seat the table hides the whole floor, so a dog
 * on the bare floor would never be seen. It lies on an old mattress on two
 * pallets by the right wall, the one place a low thing shows from the seat
 * (right of the last player).
 *
 * Built from rigid low-poly parts with one vertex-coloured standard material
 * (the same shader the room props already use, so nothing new is linked). The
 * legs are placed by two-bone IK from planted paws, so paws never slide while
 * it stands up or lies down. No lights, no cast shadows, no camera motion.
 * Everything here is a pure function of the room clock, so it can be tested
 * and captured frame by frame.
 */

// ---------------------------------------------------------------------------
// Placement (world units; one unit is about 0.37 m)

const FLOOR_Y = -2
/** The bed: mattress on two pallets against the right wall. */
export const DOG_BED = { x: 10.7, z: -5.85, width: 3.2, length: 5.1, palletLayer: 0.37, mattress: 0.5, blanket: 0.06 } as const
/** Height of the surface the dog stands on. */
export const DOG_GROUND_Y = FLOOR_Y + DOG_BED.palletLayer * 2 + DOG_BED.mattress + DOG_BED.blanket
/** Dog model units to world units (withers about 0.6 m). */
export const DOG_SCALE = 0.9
/** Where the dog lies at first (facing +z, toward the hero's end of the room). */
export const DOG_START = { x: 10.93, z: -6.35, yaw: 0 } as const
/** The right wall: no part of the dog may reach it while it circles. */
export const DOG_WALL_X = 12.38

// ---------------------------------------------------------------------------
// Behaviour timing

/** Seconds between getting up (owner: "sometimes"). */
export const DOG_REST_MIN_SECONDS = 40
export const DOG_REST_MAX_SECONDS = 90
/** Straight steps before the circle, world units. 0: the circle itself is the few steps. */
export const DOG_WALK_DISTANCE = 0
/** Radius of the circle it turns before lying down, world units. */
export const DOG_CIRCLE_RADIUS = 0.4
/** One full circle (about 0.93 m of steps): it lies down again where it started, in view of the hero seat. */
export const DOG_CIRCLE_TURNS = 1
export const DOG_ROUTINE = { up: 1.4, pause: 0.4, move: 4.6, settle: 0.3, down: 1.5 } as const
export const DOG_ROUTINE_SECONDS = DOG_ROUTINE.up + DOG_ROUTINE.pause + DOG_ROUTINE.move + DOG_ROUTINE.settle + DOG_ROUTINE.down
/** Slow breathing while lying, seconds per breath. */
export const DOG_BREATH_SECONDS = 3.6
/** Body travel per full step cycle, world units. */
const STEP_CYCLE = 1.15
const MOVE_RAMP = 0.5

export interface DogPose {
  /** Offset from where the routine started, in that start's own frame (u right, v forward), world units. */
  u: number
  v: number
  /** Turn from the start heading, radians (unwrapped). */
  yaw: number
  /** 0 lying, 1 standing, for the front and the back end. */
  front: number
  rear: number
  /** Step cycle phase (radians) and how much of the gait is showing (0..1). */
  phase: number
  gait: number
  /** 0 head down asleep, 1 head up. */
  head: number
  /** Tail wag amount (0..1). */
  wag: number
}

function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function smooth(value: number) {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

/** Length of the walked path: the straight part plus the circle. */
export function getDogPathLength() {
  return DOG_WALK_DISTANCE + DOG_CIRCLE_TURNS * Math.PI * 2 * DOG_CIRCLE_RADIUS
}

/** Distance along the path after `t` seconds of the move: eased in and out, steady in the middle. */
function pathDistance(t: number) {
  const total = getDogPathLength()
  const T = DOG_ROUTINE.move
  const a = MOVE_RAMP
  const speed = total / (T - a)
  if (t <= 0) return 0
  if (t >= T) return total
  if (t < a) return (speed * t * t) / (2 * a)
  if (t > T - a) return total - (speed * (T - t) * (T - t)) / (2 * a)
  return speed * (t - a / 2)
}

function pathSpeedShare(t: number) {
  const T = DOG_ROUTINE.move
  if (t <= 0 || t >= T) return 0
  return Math.min(1, t / MOVE_RAMP, (T - t) / MOVE_RAMP)
}

/**
 * The whole get-up routine as a pure function of the seconds since it began.
 * `side` is 1 or -1: which way it circles. Before 0 and after the end it is
 * the lying pose (at the start and at the end spot).
 */
export function getDogRoutinePose(seconds: number, side: number, out: DogPose): DogPose {
  const R = DOG_CIRCLE_RADIUS
  const tau = Math.max(0, Math.min(DOG_ROUTINE_SECONDS, seconds))
  const moveStart = DOG_ROUTINE.up + DOG_ROUTINE.pause
  const downStart = moveStart + DOG_ROUTINE.move + DOG_ROUTINE.settle
  const s = pathDistance(tau - moveStart)
  if (s <= DOG_WALK_DISTANCE) {
    out.u = 0
    out.v = s
    out.yaw = 0
  } else {
    const theta = (s - DOG_WALK_DISTANCE) / R
    out.u = -side * R * (1 - Math.cos(theta))
    out.v = DOG_WALK_DISTANCE + R * Math.sin(theta)
    out.yaw = -side * theta
  }
  // Up: the front end rises first, then the back. Down: it sits, then the front folds.
  const down = tau - downStart
  out.front = smooth(tau / 0.95) * (1 - smooth((down - 0.45) / 1.05))
  out.rear = smooth((tau - 0.45) / 0.95) * (1 - smooth(down / 0.95))
  out.phase = (s / STEP_CYCLE) * Math.PI * 2
  out.gait = pathSpeedShare(tau - moveStart)
  out.head = smooth(tau / 0.6) * (1 - smooth((down - 0.7) / 0.8))
  out.wag = smooth((tau - 0.9) / 0.6) * (1 - smooth((down + 0.2) / 0.6))
  return out
}

export function createDogPose(): DogPose {
  return { u: 0, v: 0, yaw: 0, front: 0, rear: 0, phase: 0, gait: 0, head: 0, wag: 0 }
}

// ---------------------------------------------------------------------------
// The brain: when it gets up, where it is

export interface DogWorldPose extends DogPose {
  x: number
  z: number
  /** World heading: 0 faces +z. */
  heading: number
  /** -1..1, the breath. */
  breath: number
}

export class DogBrain {
  /** Where it lies now (or where the running routine started). */
  x: number = DOG_START.x
  z: number = DOG_START.z
  heading: number = DOG_START.yaw
  /** Room time of the next get-up. */
  nextAt: number
  /** Room time the running routine began, or null while lying. */
  startedAt: number | null = null
  /** Head lifts while lying: start time of the current one. */
  private lookAt = Number.NEGATIVE_INFINITY
  private nextLook: number
  private seed: number
  private local = createDogPose()
  readonly pose: DogWorldPose = { ...createDogPose(), x: DOG_START.x, z: DOG_START.z, heading: DOG_START.yaw, breath: 0 }

  constructor(seed = 0xd06) {
    this.seed = seed >>> 0
    this.nextAt = this.restSeconds() * 0.5
    this.nextLook = 9 + this.random() * 8
  }

  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 0x100000000
  }

  private restSeconds() {
    return DOG_REST_MIN_SECONDS + this.random() * (DOG_REST_MAX_SECONDS - DOG_REST_MIN_SECONDS)
  }

  /** Dev and capture: get up now. */
  force(time: number) {
    if (this.startedAt === null) this.nextAt = time
  }

  /** Ends the trip: the lying spot becomes the end of the path. */
  finish(endTime: number) {
    // Step the lying spot to the end of the path (with one full circle that is the start again).
    const end = getDogRoutinePose(DOG_ROUTINE_SECONDS, 1, this.local)
    const cos = Math.cos(this.heading)
    const sin = Math.sin(this.heading)
    this.x += end.u * cos + end.v * sin
    this.z += -end.u * sin + end.v * cos
    const heading = this.heading + end.yaw
    this.heading = Math.atan2(Math.sin(heading), Math.cos(heading))
    this.startedAt = null
    this.nextAt = endTime + this.restSeconds()
    this.nextLook = endTime + 8 + this.random() * 8
  }

  update(time: number, reducedMotion: boolean): DogWorldPose {
    const pose = this.pose
    if (!Number.isFinite(time)) return pose
    const lookSeconds = 4.6
    if (reducedMotion) {
      // Just breathing: a routine in flight ends at once, lying where it began.
      if (this.startedAt !== null) {
        this.startedAt = null
        this.nextAt = time + this.restSeconds()
      }
      this.lookAt = Number.NEGATIVE_INFINITY
    } else {
      if (this.startedAt !== null && time - this.startedAt >= DOG_ROUTINE_SECONDS) this.finish(this.startedAt + DOG_ROUTINE_SECONDS)
      // A long pause (hidden tab): do not replay a backlog, just rest again.
      if (this.startedAt === null && time - this.nextAt > 5) this.nextAt = time + this.restSeconds() * 0.5
      const looking = time - this.lookAt < lookSeconds
      if (this.startedAt === null && time >= this.nextAt && !looking) this.startedAt = time
      if (this.startedAt === null && !looking && time >= this.nextLook && this.nextAt - time > lookSeconds + 1) {
        this.lookAt = time
        this.nextLook = time + 14 + this.random() * 12
      }
    }
    const local = this.local
    if (this.startedAt !== null) {
      getDogRoutinePose(time - this.startedAt, 1, local)
    } else {
      getDogRoutinePose(0, 1, local)
      const look = time - this.lookAt
      local.head = look < lookSeconds ? smooth(look / 0.9) * (1 - smooth((look - (lookSeconds - 1.1)) / 1.1)) * 0.8 : 0
    }
    const cos = Math.cos(this.heading)
    const sin = Math.sin(this.heading)
    pose.u = local.u
    pose.v = local.v
    pose.yaw = local.yaw
    pose.front = local.front
    pose.rear = local.rear
    pose.phase = local.phase
    pose.gait = local.gait
    pose.head = local.head
    pose.wag = local.wag
    pose.x = this.x + local.u * cos + local.v * sin
    pose.z = this.z - local.u * sin + local.v * cos
    pose.heading = this.heading + local.yaw
    pose.breath = Math.sin((time / DOG_BREATH_SECONDS) * Math.PI * 2)
    return pose
  }
}

// ---------------------------------------------------------------------------
// Skeleton maths (dog units, side view: y up, z forward)

const FRONT = { upper: 0.5, lower: 0.74, jointY: -0.2, jointZ: 0.72, x: 0.28, stand: 1.26, lie: 0.34, reachStand: 0.04, reachLie: 0.28 }
const HIND = { upper: 0.62, lower: 0.66, jointY: -0.2, jointZ: -0.78, x: 0.26, stand: 1.22, lie: 0.3, reachStand: 0, reachLie: -0.06 }
const PAW_RADIUS = 0.08
/** Paw swing either side of rest, and lift, at a full walk (dog units). */
const STEP_REACH = (STEP_CYCLE / DOG_SCALE / Math.PI) * 0.5
const STEP_LIFT = 0.13

export interface DogLegAngles {
  /** Forward swing of the upper leg from straight down, radians. */
  upper: number
  /** The lower leg's own forward angle from straight down (absolute, not relative). */
  lower: number
  /** Where the paw ended up (height over the ground, forward of the body origin). */
  pawY: number
  pawZ: number
}

export interface DogSkeleton {
  bodyY: number
  /** Nose-up tilt of the body, radians. */
  pitch: number
  /** fl, fr, hl, hr. */
  legs: [DogLegAngles, DogLegAngles, DogLegAngles, DogLegAngles]
  /** Neck angle above level, head angle above level, tail lift above level (radians, absolute). */
  neck: number
  headPitch: number
  tail: number
}

export function createDogSkeleton(): DogSkeleton {
  const leg = (): DogLegAngles => ({ upper: 0, lower: 0, pawY: 0, pawZ: 0 })
  return { bodyY: 0, pitch: 0, legs: [leg(), leg(), leg(), leg()], neck: 0, headPitch: 0, tail: 0 }
}

function solveLeg(
  spec: typeof FRONT | typeof HIND,
  kneeForward: boolean,
  bodyY: number,
  pitch: number,
  targetY: number,
  targetZ: number,
  out: DogLegAngles
) {
  const cos = Math.cos(pitch)
  const sin = Math.sin(pitch)
  const jointY = bodyY + spec.jointY * cos + spec.jointZ * sin
  const jointZ = spec.jointZ * cos - spec.jointY * sin
  const dy = jointY - targetY
  const dz = targetZ - jointZ
  const reach = Math.hypot(dy, dz)
  const d = Math.max(Math.abs(spec.upper - spec.lower) + 0.02, Math.min(spec.upper + spec.lower - 0.005, reach))
  const line = Math.atan2(dz, dy)
  const inner = Math.acos(Math.max(-1, Math.min(1, (spec.upper * spec.upper + d * d - spec.lower * spec.lower) / (2 * spec.upper * d))))
  const upper = kneeForward ? line + inner : line - inner
  const kneeY = jointY - spec.upper * Math.cos(upper)
  const kneeZ = jointZ + spec.upper * Math.sin(upper)
  // Aim the lower leg at the paw along the solved length (exact unless the reach was clamped).
  const scale = reach > 1e-6 ? d / reach : 1
  const pawY = jointY - dy * scale
  const pawZ = jointZ + dz * scale
  out.upper = upper
  out.lower = Math.atan2(pawZ - kneeZ, kneeY - pawY)
  out.pawY = pawY
  out.pawZ = pawZ
}

/** Joint angles for a pose. Paws stay planted while the body rises and sinks. */
export function solveDogSkeleton(pose: DogPose, out: DogSkeleton): DogSkeleton {
  const bob = pose.gait * 0.025 * Math.abs(Math.sin(pose.phase))
  const shoulder = lerp(FRONT.lie, FRONT.stand, pose.front) + bob
  const hip = lerp(HIND.lie, HIND.stand, pose.rear) + bob
  const span = FRONT.jointZ - HIND.jointZ
  const pitch = Math.asin(Math.max(-0.9, Math.min(0.9, (shoulder - hip - (FRONT.jointY - HIND.jointY)) / span)))
  const bodyY = shoulder - (FRONT.jointY * Math.cos(pitch) + FRONT.jointZ * Math.sin(pitch))
  out.pitch = pitch
  out.bodyY = bodyY
  // A four-beat walk: diagonal pairs half a cycle apart, the hind paw a little behind its partner.
  const offsets = [0, Math.PI, Math.PI + 0.6, 0.6]
  for (let index = 0; index < 4; index += 1) {
    const front = index < 2
    const spec = front ? FRONT : HIND
    const stand = front ? pose.front : pose.rear
    const cycle = pose.phase + offsets[index]!
    const reach = lerp(spec.reachLie, spec.reachStand, stand) + pose.gait * STEP_REACH * Math.cos(cycle)
    const lift = pose.gait * STEP_LIFT * Math.max(0, -Math.sin(cycle))
    solveLeg(spec, !front, bodyY, pitch, PAW_RADIUS + lift, spec.jointZ + reach, out.legs[index]!)
  }
  const lieNeck = lerp(-0.42, 0.5, pose.head)
  out.neck = lerp(lieNeck, 0.85, Math.min(pose.front, pose.head))
  out.headPitch = lerp(lerp(0.02, -0.05, pose.head), -0.18, pose.front)
  out.tail = lerp(-0.42, -0.55 + 0.45 * pose.wag, pose.rear)
  return out
}

// ---------------------------------------------------------------------------
// Meshes

function tint(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, shade?: (x: number, y: number, z: number) => number) {
  const base = new THREE.Color(color)
  const position = geometry.getAttribute('position')
  const colors = new Float32Array(position.count * 3)
  for (let index = 0; index < position.count; index += 1) {
    const k = shade ? shade(position.getX(index), position.getY(index), position.getZ(index)) : 1
    colors[index * 3] = base.r * k
    colors[index * 3 + 1] = base.g * k
    colors[index * 3 + 2] = base.b * k
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

function merged(parts: THREE.BufferGeometry[]) {
  const flat = parts.map(part => {
    const next = part.index ? part.toNonIndexed() : part
    if (next !== part) part.dispose()
    for (const name of Object.keys(next.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color' && name !== 'uv') next.deleteAttribute(name)
    }
    return next
  })
  const geometry = mergeGeometries(flat, false)
  flat.forEach(part => part.dispose())
  if (!geometry) throw new Error('room dog: geometry merge failed')
  return geometry
}

/*
 * The dog's look. The body is one continuous, sculpted surface: a set of
 * ellipsoids and round cones, each riding a bone, are blended with a smooth
 * union into a signed distance field and meshed once at start-up (surface
 * nets). Every vertex is skinned to the bones whose shapes it came from, with
 * soft weights, so joints bend like flesh instead of showing ball joints.
 * Ears, tail, eyes, lids and nose are small extra pieces in the same skin.
 *
 * The coat lives in the vertex colours: a yellow lab mix with a darker saddle,
 * cream belly, chest, muzzle and paws, black lips and eye rims, a fine fur
 * grain, and ambient occlusion baked from the distance field (creases under
 * the ears, between the legs, round the neck). The coat material has a soft
 * sheen for the fuzzy rim light of fur; eyes and nose use a wet, glossy one.
 * One skinned mesh, three draws (coat, eyes, nose), about 12k triangles.
 */

type Vec3 = readonly [number, number, number]

/** Bone names, in skeleton order. */
export const DOG_BONES = [
  'chest', 'ribs', 'pelvis', 'neck', 'head', 'earL', 'earR', 'lidL', 'lidR', 'tail0', 'tail1', 'tail2',
  'flUpper', 'flLower', 'flPaw', 'frUpper', 'frLower', 'frPaw', 'hlUpper', 'hlLower', 'hlPaw', 'hrUpper', 'hrLower', 'hrPaw',
] as const
type BoneName = (typeof DOG_BONES)[number]
const BONE = Object.fromEntries(DOG_BONES.map((name, index) => [name, index])) as Record<BoneName, number>

interface Shape {
  bone: BoneName
  /** Ellipsoid: centre and radii (in the bone's own frame). */
  c?: Vec3
  r?: Vec3
  /** Round cone: two ends and their radii. */
  a?: Vec3
  b?: Vec3
  ra?: number
  rb?: number
  /** How softly it melts into what is already there. */
  k: number
}

/** Eye centres in the head's frame (x is mirrored for the right eye). */
const EYE = { x: 0.118, y: 0.1, z: 0.288, radius: 0.038, yaw: 0.36 } as const
const EAR_ROOT: Vec3 = [0.19, 0.17, -0.01]
const TAIL_SEGMENTS = [0.3, 0.28, 0.27] as const

function dogShapes(): Shape[] {
  const shapes: Shape[] = [
    // Ribcage and belly ride the ribs bone (it swells with each breath).
    { bone: 'ribs', c: [0, 0.02, 0.24], r: [0.33, 0.46, 0.58], k: 0.1 },
    { bone: 'ribs', a: [0, 0.0, -0.05], b: [0, 0.1, -0.62], ra: 0.3, rb: 0.24, k: 0.22 },
    // Withers, back and shoulder blades stay with the chest.
    { bone: 'chest', a: [0, 0.2, 0.72], b: [0, 0.22, -0.4], ra: 0.19, rb: 0.2, k: 0.18 },
    { bone: 'chest', c: [0.19, 0.02, 0.68], r: [0.15, 0.3, 0.23], k: 0.12 },
    { bone: 'chest', c: [-0.19, 0.02, 0.68], r: [0.15, 0.3, 0.23], k: 0.12 },
    // Forechest (the prosternum) between the front legs.
    { bone: 'chest', c: [0, -0.12, 0.84], r: [0.21, 0.27, 0.17], k: 0.2 },
    // Rump, hips and the root of the tail.
    { bone: 'pelvis', c: [0, 0.08, -0.32], r: [0.29, 0.33, 0.38], k: 0.2 },
    { bone: 'pelvis', c: [0.15, 0.04, -0.35], r: [0.15, 0.28, 0.25], k: 0.12 },
    { bone: 'pelvis', c: [-0.15, 0.04, -0.35], r: [0.15, 0.28, 0.25], k: 0.12 },
    { bone: 'pelvis', a: [0, 0.14, -0.4], b: [0, 0.15, -0.6], ra: 0.12, rb: 0.08, k: 0.1 },
    // Neck: thick at the shoulders, a soft throat.
    { bone: 'neck', a: [0, -0.02, -0.25], b: [0, 0.01, 0.52], ra: 0.28, rb: 0.21, k: 0.16 },
    { bone: 'neck', c: [0, -0.1, 0.22], r: [0.18, 0.16, 0.32], k: 0.14 },
    // Head: a broad, flat-topped skull, a clear stop, a long square muzzle with soft flews.
    { bone: 'head', c: [0, 0.06, 0.02], r: [0.24, 0.215, 0.27], k: 0.12 },
    { bone: 'head', c: [0, 0.13, 0.13], r: [0.19, 0.1, 0.2], k: 0.09 },
    { bone: 'head', c: [0.115, -0.03, 0.13], r: [0.125, 0.14, 0.16], k: 0.08 },
    { bone: 'head', c: [-0.115, -0.03, 0.13], r: [0.125, 0.14, 0.16], k: 0.08 },
    { bone: 'head', a: [0, -0.005, 0.24], b: [0, -0.025, 0.55], ra: 0.135, rb: 0.098, k: 0.08 },
    { bone: 'head', a: [0, 0.055, 0.26], b: [0, 0.03, 0.54], ra: 0.085, rb: 0.068, k: 0.06 },
    { bone: 'head', c: [0.06, -0.085, 0.43], r: [0.074, 0.072, 0.155], k: 0.05 },
    { bone: 'head', c: [-0.06, -0.085, 0.43], r: [0.074, 0.072, 0.155], k: 0.05 },
    { bone: 'head', a: [0, -0.12, 0.12], b: [0, -0.13, 0.46], ra: 0.09, rb: 0.055, k: 0.06 },
  ]
  for (const side of ['l', 'r'] as const) {
    // Front: upper arm with an elbow point, forearm, pastern, paw.
    shapes.push(
      { bone: `f${side}Upper` as BoneName, a: [0, 0.06, 0.01], b: [0, -0.48, -0.02], ra: 0.19, rb: 0.112, k: 0.14 },
      { bone: `f${side}Upper` as BoneName, c: [0, -0.47, -0.06], r: [0.095, 0.095, 0.1], k: 0.05 },
      { bone: `f${side}Lower` as BoneName, a: [0, 0, 0], b: [0, -0.62, 0.0], ra: 0.1, rb: 0.068, k: 0.06 },
      { bone: `f${side}Lower` as BoneName, a: [0, -0.62, 0], b: [0, -0.73, 0.03], ra: 0.066, rb: 0.07, k: 0.04 },
      { bone: `f${side}Paw` as BoneName, c: [0, -0.008, 0.055], r: [0.09, 0.066, 0.12], k: 0.05 },
      // Hind: a muscular thigh, a lean shank with the hock behind the line, paw.
      { bone: `h${side}Upper` as BoneName, a: [0, 0.04, 0], b: [0, -0.56, 0.06], ra: 0.24, rb: 0.112, k: 0.15 },
      { bone: `h${side}Upper` as BoneName, c: [0, -0.18, 0.03], r: [0.17, 0.32, 0.25], k: 0.08 },
      { bone: `h${side}Lower` as BoneName, a: [0, 0, 0], b: [0, -0.4, -0.1], ra: 0.11, rb: 0.07, k: 0.06 },
      { bone: `h${side}Lower` as BoneName, a: [0, -0.4, -0.1], b: [0, -0.65, -0.005], ra: 0.064, rb: 0.064, k: 0.04 },
      { bone: `h${side}Paw` as BoneName, c: [0, -0.008, 0.05], r: [0.086, 0.064, 0.114], k: 0.05 },
    )
  }
  return shapes
}

// --- distance field --------------------------------------------------------

interface CompiledShape {
  bone: number
  /** World to bone-local: rotation rows and translation. */
  m: Float64Array
  ellipsoid: boolean
  p: Float64Array
  k: number
  /** Bounding sphere in rest space. */
  cx: number
  cy: number
  cz: number
  cr: number
}

function compileShapes(shapes: Shape[], bones: THREE.Object3D[]): CompiledShape[] {
  const inverse = new THREE.Matrix4()
  const centre = new THREE.Vector3()
  const end = new THREE.Vector3()
  return shapes.map(shape => {
    const bone = bones[BONE[shape.bone]]!
    inverse.copy(bone.matrixWorld).invert()
    const e = inverse.elements
    const m = new Float64Array([e[0]!, e[4]!, e[8]!, e[12]!, e[1]!, e[5]!, e[9]!, e[13]!, e[2]!, e[6]!, e[10]!, e[14]!])
    if (shape.c && shape.r) {
      centre.set(...shape.c).applyMatrix4(bone.matrixWorld)
      return {
        bone: BONE[shape.bone], m, ellipsoid: true, p: new Float64Array([...shape.c, ...shape.r]), k: shape.k,
        cx: centre.x, cy: centre.y, cz: centre.z, cr: Math.max(...shape.r),
      }
    }
    const a = shape.a!
    const b = shape.b!
    centre.set(...a).applyMatrix4(bone.matrixWorld)
    end.set(...b).applyMatrix4(bone.matrixWorld)
    const length = centre.distanceTo(end)
    centre.add(end).multiplyScalar(0.5)
    return {
      bone: BONE[shape.bone], m, ellipsoid: false, p: new Float64Array([...a, ...b, shape.ra!, shape.rb!]), k: shape.k,
      cx: centre.x, cy: centre.y, cz: centre.z, cr: length / 2 + Math.max(shape.ra!, shape.rb!),
    }
  })
}

/** Distance from a rest-space point to one shape (in its bone's frame). */
function shapeDistance(s: CompiledShape, x: number, y: number, z: number) {
  const m = s.m
  const lx = m[0]! * x + m[1]! * y + m[2]! * z + m[3]!
  const ly = m[4]! * x + m[5]! * y + m[6]! * z + m[7]!
  const lz = m[8]! * x + m[9]! * y + m[10]! * z + m[11]!
  const p = s.p
  if (s.ellipsoid) {
    // Inigo Quilez's ellipsoid bound.
    const px = lx - p[0]!
    const py = ly - p[1]!
    const pz = lz - p[2]!
    const qx = px / p[3]!
    const qy = py / p[4]!
    const qz = pz / p[5]!
    const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz)
    const wx = qx / p[3]!
    const wy = qy / p[4]!
    const wz = qz / p[5]!
    const k1 = Math.sqrt(wx * wx + wy * wy + wz * wz)
    return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(p[3]!, p[4]!, p[5]!)
  }
  // Inigo Quilez's exact round cone.
  const bax = p[3]! - p[0]!
  const bay = p[4]! - p[1]!
  const baz = p[5]! - p[2]!
  const r1 = p[6]!
  const r2 = p[7]!
  const l2 = bax * bax + bay * bay + baz * baz
  const rr = r1 - r2
  const a2 = l2 - rr * rr
  const il2 = 1 / l2
  const pax = lx - p[0]!
  const pay = ly - p[1]!
  const paz = lz - p[2]!
  const yy = pax * bax + pay * bay + paz * baz
  const zz = yy - l2
  const xvx = pax * l2 - bax * yy
  const xvy = pay * l2 - bay * yy
  const xvz = paz * l2 - baz * yy
  const x2 = xvx * xvx + xvy * xvy + xvz * xvz
  const y2 = yy * yy * l2
  const z2 = zz * zz * l2
  const k = Math.sign(rr) * rr * rr * x2
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1
}

function fieldAt(shapes: CompiledShape[], x: number, y: number, z: number) {
  let d = Infinity
  for (let index = 0; index < shapes.length; index += 1) {
    const s = shapes[index]!
    const dx = x - s.cx
    const dy = y - s.cy
    const dz = z - s.cz
    // Too far to change the blend: skip the exact distance.
    const reach = d + s.k + s.cr
    if (reach > 0 && dx * dx + dy * dy + dz * dz > reach * reach) continue
    const di = shapeDistance(s, x, y, z)
    const h = Math.max(s.k - Math.abs(d - di), 0) / s.k
    d = Math.min(d, di) - h * h * s.k * 0.25
  }
  return d
}

/** Surface nets over the field: smooth, evenly spaced vertices and quads. */
function meshField(shapes: CompiledShape[], cell: number) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (const s of shapes) {
    minX = Math.min(minX, s.cx - s.cr); maxX = Math.max(maxX, s.cx + s.cr)
    minY = Math.min(minY, s.cy - s.cr); maxY = Math.max(maxY, s.cy + s.cr)
    minZ = Math.min(minZ, s.cz - s.cr); maxZ = Math.max(maxZ, s.cz + s.cr)
  }
  const pad = cell * 2
  minX -= pad; minY -= pad; minZ -= pad
  const nx = Math.ceil((maxX + pad - minX) / cell) + 1
  const ny = Math.ceil((maxY + pad - minY) / cell) + 1
  const nz = Math.ceil((maxZ + pad - minZ) / cell) + 1
  const values = new Float32Array(nx * ny * nz)
  // A coarse pass first: blocks far from the surface only need the sign.
  const step = 4
  const bx = Math.ceil((nx - 1) / step) + 1
  const by = Math.ceil((ny - 1) / step) + 1
  const bz = Math.ceil((nz - 1) / step) + 1
  const coarse = new Float32Array(bx * by * bz)
  for (let k = 0; k < bz; k += 1) {
    for (let j = 0; j < by; j += 1) {
      for (let i = 0; i < bx; i += 1) {
        coarse[i + bx * (j + by * k)] = fieldAt(shapes, minX + i * step * cell, minY + j * step * cell, minZ + k * step * cell)
      }
    }
  }
  const margin = step * cell * 1.8
  for (let K = 0; K < bz - 1; K += 1) {
    for (let J = 0; J < by - 1; J += 1) {
      for (let I = 0; I < bx - 1; I += 1) {
        let far = true
        let sum = 0
        let negative = 0
        for (let c = 0; c < 8; c += 1) {
          const v = coarse[I + (c & 1) + bx * (J + ((c >> 1) & 1) + by * (K + (c >> 2)))]!
          sum += v
          if (v < 0) negative += 1
          if (Math.abs(v) < margin) far = false
        }
        if (negative !== 0 && negative !== 8) far = false
        const fill = sum / 8
        // Each block fills its own samples; the last block in a row also takes the far edge.
        const k1 = K === bz - 2 ? nz - 1 : Math.min(nz - 1, (K + 1) * step - 1)
        const j1 = J === by - 2 ? ny - 1 : Math.min(ny - 1, (J + 1) * step - 1)
        const i1 = I === bx - 2 ? nx - 1 : Math.min(nx - 1, (I + 1) * step - 1)
        for (let k = K * step; k <= k1; k += 1) {
          for (let j = J * step; j <= j1; j += 1) {
            for (let i = I * step; i <= i1; i += 1) {
              values[i + nx * (j + ny * k)] = far ? fill : fieldAt(shapes, minX + i * cell, minY + j * cell, minZ + k * cell)
            }
          }
        }
      }
    }
  }
  const cx = nx - 1
  const cy = ny - 1
  const cellVertex = new Int32Array(cx * cy * (nz - 1)).fill(-1)
  const positions: number[] = []
  const corner = new Float32Array(8)
  for (let k = 0; k < nz - 1; k += 1) {
    for (let j = 0; j < cy; j += 1) {
      for (let i = 0; i < cx; i += 1) {
        let mask = 0
        for (let c = 0; c < 8; c += 1) {
          const v = values[i + (c & 1) + nx * (j + ((c >> 1) & 1) + ny * (k + (c >> 2)))]!
          corner[c] = v
          if (v < 0) mask |= 1 << c
        }
        if (mask === 0 || mask === 255) continue
        let sx = 0, sy = 0, sz = 0, count = 0
        for (let c = 0; c < 8; c += 1) {
          for (let bit = 1; bit < 8; bit <<= 1) {
            const o = c | bit
            if (o === c) continue
            const a = corner[c]!
            const b = corner[o]!
            if (a < 0 === b < 0) continue
            const t = a / (a - b)
            sx += (c & 1) + (((o & 1) - (c & 1)) * t)
            sy += ((c >> 1) & 1) + ((((o >> 1) & 1) - ((c >> 1) & 1)) * t)
            sz += (c >> 2) + (((o >> 2) - (c >> 2)) * t)
            count += 1
          }
        }
        cellVertex[i + cx * (j + cy * k)] = positions.length / 3
        positions.push(minX + (i + sx / count) * cell, minY + (j + sy / count) * cell, minZ + (k + sz / count) * cell)
      }
    }
  }
  const quads: number[] = []
  const cellAt = (i: number, j: number, k: number) => cellVertex[i + cx * (j + cy * k)]!
  const quad = (inside: boolean, a: number, b: number, c: number, d: number) => {
    if (inside) quads.push(a, b, c, d)
    else quads.push(d, c, b, a)
  }
  for (let k = 1; k < nz - 1; k += 1) {
    for (let j = 1; j < ny - 1; j += 1) {
      for (let i = 1; i < nx - 1; i += 1) {
        const inside = values[i + nx * (j + ny * k)]! < 0
        // Edges along +x, +y and +z from this grid point; each crossing makes one quad
        // from the four cells around that edge.
        if (inside !== values[i + 1 + nx * (j + ny * k)]! < 0) {
          quad(inside, cellAt(i, j - 1, k - 1), cellAt(i, j, k - 1), cellAt(i, j, k), cellAt(i, j - 1, k))
        }
        if (inside !== values[i + nx * (j + 1 + ny * k)]! < 0) {
          quad(inside, cellAt(i - 1, j, k - 1), cellAt(i - 1, j, k), cellAt(i, j, k), cellAt(i, j, k - 1))
        }
        if (inside !== values[i + nx * (j + ny * (k + 1))]! < 0) {
          quad(inside, cellAt(i - 1, j - 1, k), cellAt(i, j - 1, k), cellAt(i, j, k), cellAt(i - 1, j, k))
        }
      }
    }
  }
  return { positions, quads }
}

// --- coat ------------------------------------------------------------------

function hash3(x: number, y: number, z: number) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1103515245)
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000
}

/** Smooth value noise, 0..1. */
function noise3(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  const fx = x - ix, fy = y - iy, fz = z - iz
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz)
  let total = 0
  for (let c = 0; c < 8; c += 1) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = c >> 2
    total += hash3(ix + dx, iy + dy, iz + dz) * (dx ? ux : 1 - ux) * (dy ? uy : 1 - uy) * (dz ? uz : 1 - uz)
  }
  return total
}

const COAT = new THREE.Color('#b8884c')
const COAT_DARK = new THREE.Color('#7e4f24')
const COAT_CREAM = new THREE.Color('#e0c79f')
const EAR_COLOR = new THREE.Color('#8a5a2d')
const LIP = new THREE.Color('#2b1e18')
const NOSE_COLOR = new THREE.Color('#161110')
const IRIS = new THREE.Color('#3a2010')
const PUPIL = new THREE.Color('#080605')

interface CoatSample {
  /** Rest-space position and the same point in a few bone frames. */
  body: THREE.Vector3
  neck: THREE.Vector3
  head: THREE.Vector3
  bone: number
  side: number
}

function coatColor(sample: CoatSample, out: THREE.Color) {
  const { body, neck, head, bone } = sample
  out.copy(COAT)
  const torso = bone <= BONE.pelvis || bone === BONE.neck
  if (torso || bone >= BONE.flUpper) {
    // Darker along the top line, cream underneath.
    const saddle = smooth((body.y - 0.12) / 0.32)
    const belly = smooth((-body.y - 0.12) / 0.3)
    out.lerp(COAT_DARK, 0.68 * saddle).lerp(COAT_CREAM, 0.65 * belly)
  }
  if (bone === BONE.neck) out.lerp(COAT_CREAM, 0.5 * smooth((-neck.y - 0.05) / 0.15))
  if (bone >= BONE.flUpper) {
    const part = (bone - BONE.flUpper) % 3
    out.lerp(COAT_CREAM, part === 0 ? 0.05 : part === 1 ? 0.18 : 0.4)
  }
  if (bone === BONE.head || bone === BONE.lidL || bone === BONE.lidR) {
    out.lerp(COAT_DARK, 0.3 * smooth((head.y - 0.12) / 0.12))
    out.lerp(COAT_CREAM, 0.35 * smooth((head.z - 0.25) / 0.12))
    // Black lips along the flews, dark rims round the eyes.
    out.lerp(LIP, 0.85 * smooth((head.z - 0.3) / 0.06) * smooth((-head.y - 0.085) / 0.025))
    const ex = Math.abs(head.x) - EYE.x
    const eye = Math.sqrt(ex * ex + (head.y - EYE.y) ** 2 + (head.z - EYE.z) ** 2)
    out.lerp(LIP, 0.75 * (1 - smooth((eye - EYE.radius - 0.004) / 0.018)))
  }
  if (bone === BONE.earL || bone === BONE.earR) out.copy(EAR_COLOR)
  if (bone >= BONE.tail0 && bone <= BONE.tail2) {
    out.lerp(COAT_DARK, 0.3 * smooth((body.y - 0.1) / 0.3)).lerp(COAT_CREAM, 0.3 * smooth((-body.y + 0.0) / 0.3))
  }
  return out
}

/** Fur: soft blotches and a fine grain running along the body. */
function furShade(x: number, y: number, z: number) {
  const blotch = noise3(x * 5, y * 5, z * 5) * 0.6 + noise3(x * 13 + 7, y * 13, z * 13) * 0.4
  const grain = noise3(x * 42, y * 42, z * 9)
  return 0.88 + blotch * 0.18 + (grain - 0.5) * 0.12
}

// --- rig -------------------------------------------------------------------

interface DogLegRig {
  upper: THREE.Bone
  lower: THREE.Bone
  paw: THREE.Bone
  side: number
}

export interface DogRig {
  root: THREE.Group
  body: THREE.Bone
  /** The whole dog: one skinned mesh with smooth weights (groups: 0 coat, 1 eyes, 2 nose). */
  skin: THREE.SkinnedMesh
  skeleton: THREE.Skeleton
  /** The ribcage's bone (it swells with each breath). */
  torso: THREE.Bone
  pelvis: THREE.Bone
  neck: THREE.Bone
  head: THREE.Bone
  ears: [THREE.Bone, THREE.Bone]
  lids: [THREE.Bone, THREE.Bone]
  tail: THREE.Bone
  tailChain: [THREE.Bone, THREE.Bone, THREE.Bone]
  legs: DogLegRig[]
  /** Bones in the skeleton. */
  parts: number
  /** Triangles in the mesh. */
  triangles: number
}

/**
 * UVs of the sculpted surface, in dog units (1 is about 0.4 m) so a tiling fur
 * texture keeps one density everywhere. Body, neck and head: around the long
 * axis (u = angle x 0.35, v = rest z). Legs: around each leg (u offset per leg,
 * v = rest height). The direction of v follows the lie of the fur.
 */
function sculptUv(bone: number, point: THREE.Vector3, inverses: THREE.Matrix4[]): [number, number] {
  if (bone >= BONE.flUpper) {
    const leg = Math.floor((bone - BONE.flUpper) / 3)
    const local = point.clone().applyMatrix4(inverses[BONE.flUpper + leg * 3]!)
    return [Math.atan2(local.x, local.z) * 0.1 + 6 + leg, point.y]
  }
  const local = point.clone().applyMatrix4(inverses[BONE.chest]!)
  return [Math.atan2(local.x, local.y) * 0.35, local.z]
}

/** Sculpt resolution (dog units). */
const SCULPT_CELL = 0.042

interface Builder {
  positions: number[]
  normals: number[]
  colors: number[]
  uvs: number[]
  skinIndex: number[]
  skinWeight: number[]
  coatIndex: number[]
  eyeIndex: number[]
  noseIndex: number[]
}

/** Adds a rigid piece (built in `bone`'s frame) to the skin. */
function addPiece(
  builder: Builder,
  geometry: THREE.BufferGeometry,
  bone: THREE.Object3D,
  boneIndex: number,
  group: 'coat' | 'eye' | 'nose',
  color: (local: THREE.Vector3, normal: THREE.Vector3, out: THREE.Color) => void,
  weights?: (local: THREE.Vector3) => Array<[number, number]>,
  uv?: (local: THREE.Vector3) => [number, number]
) {
  const uvAttribute = geometry.getAttribute('uv')
  const position = geometry.getAttribute('position')
  geometry.computeVertexNormals()
  const normal = geometry.getAttribute('normal')
  const base = builder.positions.length / 3
  const local = new THREE.Vector3()
  const n = new THREE.Vector3()
  const world = new THREE.Vector3()
  const out = new THREE.Color()
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(bone.matrixWorld)
  for (let index = 0; index < position.count; index += 1) {
    local.fromBufferAttribute(position, index)
    n.fromBufferAttribute(normal, index)
    color(local, n, out)
    world.copy(local).applyMatrix4(bone.matrixWorld)
    builder.positions.push(world.x, world.y, world.z)
    n.applyMatrix3(normalMatrix).normalize()
    builder.normals.push(n.x, n.y, n.z)
    builder.colors.push(out.r, out.g, out.b)
    if (uv) builder.uvs.push(...uv(local))
    else if (uvAttribute) builder.uvs.push(uvAttribute.getX(index), uvAttribute.getY(index))
    else builder.uvs.push(0, 0)
    const list = weights ? weights(local) : [[boneIndex, 1] as [number, number]]
    for (let slot = 0; slot < 4; slot += 1) {
      builder.skinIndex.push(list[slot]?.[0] ?? 0)
      builder.skinWeight.push(list[slot]?.[1] ?? 0)
    }
  }
  const target = group === 'eye' ? builder.eyeIndex : group === 'nose' ? builder.noseIndex : builder.coatIndex
  const indices = geometry.index
  if (indices) for (let index = 0; index < indices.count; index += 1) target.push(base + indices.getX(index))
  else for (let index = 0; index < position.count; index += 1) target.push(base + index)
  geometry.dispose()
}

/** A rounded, tapering tube along -z (the tail), `rings` around, closed at the tip. */
function tailGeometry(length: number, rings: number, around: number) {
  const positions: number[] = []
  const indices: number[] = []
  const start = 0.12
  for (let ring = 0; ring <= rings; ring += 1) {
    const t = ring / rings
    const z = start - t * (length + start)
    // Thick "otter" root, slim tip, rounded off at the end.
    const radius = (0.085 - 0.055 * t) * Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, t - 0.86) / 0.14, 2)))
    for (let step = 0; step < around; step += 1) {
      const angle = (step / around) * Math.PI * 2
      positions.push(Math.cos(angle) * radius * 1.05, Math.sin(angle) * radius * 0.95, z)
    }
  }
  for (let ring = 0; ring < rings; ring += 1) {
    for (let step = 0; step < around; step += 1) {
      const a = ring * around + step
      const b = ring * around + ((step + 1) % around)
      const c = a + around
      const d = b + around
      indices.push(a, c, b, b, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  return geometry
}

/** A soft, drooping lab ear flap hanging from its root (in the ear bone's frame). */
function earGeometry(side: number) {
  const geometry = new THREE.SphereGeometry(1, 14, 10)
  const position = geometry.getAttribute('position')
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index)
    const y = position.getY(index)
    const z = position.getZ(index)
    // A flat flap: wide at the fold, narrowing to a rounded tip; thin edges.
    const down = (1 - y) / 2
    const width = 0.14 * (1 - 0.55 * Math.pow(down, 1.5))
    const thick = 0.028 * (1 - 0.6 * Math.abs(z)) + 0.006
    position.setXYZ(index, side * (x * thick + 0.03 + down * 0.012), -down * 0.38 + 0.03, z * width + 0.015 + down * 0.02)
  }
  geometry.rotateZ(-side * 0.06)
  return geometry
}

type DogBones = Omit<DogRig, 'skin' | 'skeleton' | 'parts' | 'triangles'> & { bones: THREE.Bone[] }

/**
 * The dog's mesh as plain arrays (what createDogRig turns into one skinned
 * geometry). Building it is the slow part of the dog (about 0.25 s), so the
 * room has a worker do it (roomDogWorker.ts) and hands the arrays over.
 */
export interface DogMeshData {
  position: Float32Array
  normal: Float32Array
  color: Float32Array
  uv: Float32Array
  skinIndex: Uint8Array
  skinWeight: Float32Array
  index: Uint16Array | Uint32Array
  /** Index counts of the coat, eye and nose groups, in that order. */
  groups: [number, number, number]
}

/** The bones in their rest pose (standing, head up): the mesh is sculpted on this and binds to it. */
function createDogBones(): DogBones {
  const root = new THREE.Group()
  root.name = 'room-dog'
  const bones = DOG_BONES.map(name => {
    const bone = new THREE.Bone()
    bone.name = `dog-${name}`
    return bone
  })
  const b = (name: BoneName) => bones[BONE[name]]!
  const attach = (child: BoneName, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const bone = b(child)
    bone.position.set(x, y, z)
    parent.add(bone)
    return bone
  }
  const body = b('chest')
  root.add(body)
  const torso = attach('ribs', body, 0, -0.05, 0.2)
  const pelvis = attach('pelvis', body, 0, 0, -0.45)
  const neck = attach('neck', body, 0, 0.16, 0.85)
  const head = attach('head', neck, 0, 0, 0.58)
  // A lab's head is about as wide as its neck.
  head.scale.setScalar(1.14)
  const ears: [THREE.Bone, THREE.Bone] = [attach('earL', head, EAR_ROOT[0], EAR_ROOT[1], EAR_ROOT[2]), attach('earR', head, -EAR_ROOT[0], EAR_ROOT[1], EAR_ROOT[2])]
  const lids: [THREE.Bone, THREE.Bone] = [attach('lidL', head, EYE.x, EYE.y, EYE.z), attach('lidR', head, -EYE.x, EYE.y, EYE.z)]
  lids.forEach((lid, index) => {
    lid.rotation.order = 'YXZ'
    lid.rotation.y = (index === 0 ? 1 : -1) * EYE.yaw
  })
  const tail = attach('tail0', pelvis, 0, 0.16, -0.53)
  const tailChain: [THREE.Bone, THREE.Bone, THREE.Bone] = [tail, attach('tail1', tail, 0, 0, -TAIL_SEGMENTS[0]), b('tail2')]
  attach('tail2', tailChain[1], 0, 0, -TAIL_SEGMENTS[1])
  const legs: DogLegRig[] = []
  const legNames = ['fl', 'fr', 'hl', 'hr'] as const
  legNames.forEach((name, index) => {
    const front = index < 2
    const spec = front ? FRONT : HIND
    const side = index % 2 === 0 ? 1 : -1
    const upper = attach(`${name}Upper`, front ? body : pelvis, side * spec.x, spec.jointY, front ? spec.jointZ : spec.jointZ + 0.45)
    const lower = attach(`${name}Lower`, upper, 0, -spec.upper, 0)
    const paw = attach(`${name}Paw`, lower, 0, -spec.lower, 0)
    legs.push({ upper, lower, paw, side })
  })

  // Rest pose: standing, head up. The mesh is sculpted here and this is what it binds to.
  const rest = createDogSkeleton()
  const standing: DogPose = { ...createDogPose(), front: 1, rear: 1, head: 1 }
  solveDogSkeleton(standing, rest)
  const partial = { root, body, torso, pelvis, neck, head, ears, lids, tail, tailChain, legs } as DogRig
  applyDogSkeleton(partial, rest, standing, 0, 0)
  lids.forEach(lid => { lid.rotation.x = 0 })
  root.updateMatrixWorld(true)
  return { root, body, torso, pelvis, neck, head, ears, lids, tail, tailChain, legs, bones }
}

/** Sculpts the dog (pure math, no DOM: it runs in a worker too). */
export function buildDogMeshData(): DogMeshData {
  const { bones, head, ears, lids, tail } = createDogBones()
  const builder: Builder = { positions: [], normals: [], colors: [], uvs: [], skinIndex: [], skinWeight: [], coatIndex: [], eyeIndex: [], noseIndex: [] }
  const shapes = compileShapes(dogShapes(), bones)
  const field = (x: number, y: number, z: number) => fieldAt(shapes, x, y, z)
  const { positions, quads } = meshField(shapes, SCULPT_CELL)

  // Pull each vertex onto the true surface, then take its normal from the field.
  const vertexCount = positions.length / 3
  const normals = new Float32Array(positions.length)
  const e = 0.003
  const gradient = (x: number, y: number, z: number, out: number[]) => {
    const a = field(x + e, y - e, z - e)
    const bb = field(x - e, y - e, z + e)
    const c = field(x - e, y + e, z - e)
    const d = field(x + e, y + e, z + e)
    out[0] = a - bb - c + d
    out[1] = -a - bb + c + d
    out[2] = -a + bb - c + d
    return out
  }
  const g = [0, 0, 0]
  for (let index = 0; index < vertexCount; index += 1) {
    let x = positions[index * 3]!, y = positions[index * 3 + 1]!, z = positions[index * 3 + 2]!
    for (let step = 0; step < 1; step += 1) {
      const d = field(x, y, z)
      gradient(x, y, z, g)
      const length = Math.hypot(g[0]!, g[1]!, g[2]!) / (4 * e)
      if (length < 1e-6) break
      const move = d / length
      x -= (g[0]! / (4 * e) / length) * move
      y -= (g[1]! / (4 * e) / length) * move
      z -= (g[2]! / (4 * e) / length) * move
    }
    positions[index * 3] = x
    positions[index * 3 + 1] = y
    positions[index * 3 + 2] = z
    gradient(x, y, z, g)
    const length = Math.hypot(g[0]!, g[1]!, g[2]!) || 1
    normals[index * 3] = g[0]! / length
    normals[index * 3 + 1] = g[1]! / length
    normals[index * 3 + 2] = g[2]! / length
  }

  // Weights, colour and baked occlusion for every sculpted vertex.
  const inverses = bones.map(bone => bone.matrixWorld.clone().invert())
  const point = new THREE.Vector3()
  const sample: CoatSample = { body: new THREE.Vector3(), neck: new THREE.Vector3(), head: new THREE.Vector3(), bone: 0, side: 1 }
  const color = new THREE.Color()
  const part = new THREE.Color()
  const boneDistance = new Float64Array(bones.length)
  for (let index = 0; index < vertexCount; index += 1) {
    const x = positions[index * 3]!, y = positions[index * 3 + 1]!, z = positions[index * 3 + 2]!
    boneDistance.fill(Infinity)
    for (const s of shapes) {
      // Shapes well away from this point get no weight: skip them.
      const dx = x - s.cx, dy = y - s.cy, dz = z - s.cz
      const reach = s.cr + 0.35
      if (dx * dx + dy * dy + dz * dz > reach * reach) continue
      boneDistance[s.bone] = Math.min(boneDistance[s.bone]!, shapeDistance(s, x, y, z))
    }
    let nearest = 0
    for (let bone = 1; bone < bones.length; bone += 1) if (boneDistance[bone]! < boneDistance[nearest]!) nearest = bone
    const ranked: Array<[number, number]> = []
    for (let bone = 0; bone < bones.length; bone += 1) {
      const d = boneDistance[bone]!
      if (Number.isFinite(d)) ranked.push([bone, Math.exp(-(d - boneDistance[nearest]!) / 0.045)])
    }
    ranked.sort((p, q) => q[1] - p[1])
    const top = ranked.slice(0, 4)
    const sum = top.reduce((total, entry) => total + entry[1], 0)
    for (let slot = 0; slot < 4; slot += 1) {
      builder.skinIndex.push(top[slot]?.[0] ?? 0)
      builder.skinWeight.push(top[slot] ? top[slot]![1] / sum : 0)
    }
    point.set(x, y, z)
    sample.body.copy(point).applyMatrix4(inverses[BONE.chest]!)
    sample.neck.copy(point).applyMatrix4(inverses[BONE.neck]!)
    sample.head.copy(point).applyMatrix4(inverses[BONE.head]!)
    // Colour blends across bones like the weights do, so no seams where parts meet.
    color.setRGB(0, 0, 0)
    for (const [bone, w] of top) {
      sample.bone = bone
      coatColor(sample, part)
      color.r += part.r * (w / sum)
      color.g += part.g * (w / sum)
      color.b += part.b * (w / sum)
    }
    // Ambient occlusion from the field: how much the surface closes in along the normal.
    const nx = normals[index * 3]!, ny = normals[index * 3 + 1]!, nz = normals[index * 3 + 2]!
    let occlusion = 0
    let weight = 1
    for (const h of [0.05, 0.12, 0.22]) {
      occlusion += (h - field(x + nx * h, y + ny * h, z + nz * h)) * weight
      weight *= 0.6
    }
    // The ground under a standing dog does not count; the body's own folds do.
    const ao = Math.max(0, Math.min(1, 1 - occlusion * 3.4))
    const shade = furShade(x, y, z) * (0.34 + 0.66 * ao)
    builder.positions.push(x, y, z)
    builder.normals.push(nx, ny, nz)
    builder.colors.push(color.r * shade, color.g * shade, color.b * shade)
    builder.uvs.push(...sculptUv(nearest, point, inverses))
  }
  for (let index = 0; index < quads.length; index += 4) {
    const [a, bq, c, d] = [quads[index]!, quads[index + 1]!, quads[index + 2]!, quads[index + 3]!]
    if (a < 0 || bq < 0 || c < 0 || d < 0) continue
    // Split along the shorter diagonal; face the field's outward normal.
    const ax = positions[a * 3]!, ay = positions[a * 3 + 1]!, az = positions[a * 3 + 2]!
    const cx = positions[c * 3]!, cy = positions[c * 3 + 1]!, cz = positions[c * 3 + 2]!
    const bx = positions[bq * 3]!, by = positions[bq * 3 + 1]!, bz = positions[bq * 3 + 2]!
    const ux = bx - ax, uy = by - ay, uz = bz - az
    const vx = cx - ax, vy = cy - ay, vz = cz - az
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx
    const outward = fx * normals[a * 3]! + fy * normals[a * 3 + 1]! + fz * normals[a * 3 + 2]! > 0
    const tris = (Math.hypot(ax - cx, ay - cy, az - cz) <= Math.hypot(bx - positions[d * 3]!, by - positions[d * 3 + 1]!, bz - positions[d * 3 + 2]!))
      ? [a, bq, c, a, c, d]
      : [a, bq, d, bq, c, d]
    if (!outward) for (let t = 0; t < 6; t += 3) [tris[t + 1], tris[t + 2]] = [tris[t + 2]!, tris[t + 1]!]
    builder.coatIndex.push(...tris)
  }

  // Ears: soft flaps, darker than the coat, a little lighter on the inside fold.
  ears.forEach((ear, index) => {
    const side = index === 0 ? 1 : -1
    addPiece(builder, earGeometry(side), ear, BONE[index === 0 ? 'earL' : 'earR'], 'coat', (local, _n, out) => {
      out.copy(EAR_COLOR).multiplyScalar(furShade(local.x * 3, local.y * 3, local.z * 3) * (0.8 + 0.25 * smooth((local.y + 0.25) / 0.25)))
    }, undefined, local => [local.z + side * 2, local.y])
  })
  // Tail: one tube over three bones, weights blended across each joint.
  {
    const length = TAIL_SEGMENTS[0] + TAIL_SEGMENTS[1] + TAIL_SEGMENTS[2]
    const ends = [0, TAIL_SEGMENTS[0], TAIL_SEGMENTS[0] + TAIL_SEGMENTS[1]]
    const chain = [BONE.tail0, BONE.tail1, BONE.tail2]
    addPiece(builder, tailGeometry(length, 18, 10), tail, BONE.tail0, 'coat', (local, _n, out) => {
      out.copy(COAT).lerp(COAT_DARK, 0.4 * smooth(local.y / 0.06)).lerp(COAT_CREAM, 0.35 * smooth(-local.y / 0.06))
      out.multiplyScalar(furShade(local.x * 2, local.y * 2, local.z * 2) * (0.55 + 0.45 * smooth((-local.z - 0.02) / 0.12)))
    }, local => {
      const along = -local.z
      const list: Array<[number, number]> = []
      for (let segment = 0; segment < 3; segment += 1) {
        const centre = ends[segment]! + TAIL_SEGMENTS[segment]! / 2
        const w = Math.max(0, 1 - Math.abs(along - centre) / (TAIL_SEGMENTS[segment]! * 0.85))
        if (w > 0) list.push([chain[segment]!, w])
      }
      if (list.length === 0) list.push([along < 0.1 ? BONE.tail0 : BONE.tail2, 1])
      const sum = list.reduce((total, entry) => total + entry[1], 0)
      return list.map(([bone, w]) => [bone, w / sum] as [number, number])
    }, local => [Math.atan2(local.x, local.y) * 0.08, 4 - local.z])
  }
  // Eyes: dark brown, glossy, a black pupil looking forward and a little out.
  lids.forEach((lid, index) => {
    const eye = new THREE.SphereGeometry(EYE.radius, 14, 10)
    addPiece(builder, eye, lid, BONE[index === 0 ? 'lidL' : 'lidR'], 'eye', (_local, n, out) => {
      out.copy(IRIS).lerp(PUPIL, smooth((n.z - 0.78) / 0.1))
    })
    // Bone index for eyes: the eyeball rides the head, not the lid.
    const start = builder.skinIndex.length - eye.getAttribute('position').count * 4
    for (let slot = start; slot < builder.skinIndex.length; slot += 4) builder.skinIndex[slot] = BONE.head
  })
  // Eyelids: a coat-coloured cap over the front of each eye; open, it folds up into the brow.
  lids.forEach((lid, index) => {
    const cap = new THREE.SphereGeometry(EYE.radius * 1.12, 14, 6, 0, Math.PI * 2, 0, Math.PI * 0.5).rotateX(Math.PI / 2)
    addPiece(builder, cap, lid, BONE[index === 0 ? 'lidL' : 'lidR'], 'coat', (_local, n, out) => {
      out.copy(COAT).lerp(LIP, 0.8 * smooth((0.25 - n.z) / 0.25)).multiplyScalar(0.8)
    })
  })
  // Nose: leathery and wet, with two dark nostrils.
  {
    const nose = new THREE.SphereGeometry(1, 16, 12)
    const p = nose.getAttribute('position')
    for (let index = 0; index < p.count; index += 1) {
      const x = p.getX(index), y = p.getY(index), z = p.getZ(index)
      const flat = y > 0 ? 0.85 : 1
      p.setXYZ(index, x * 0.066 * (1 + 0.15 * y), y * 0.05 * flat, z * 0.048)
    }
    nose.translate(0, -0.005, 0.63)
    addPiece(builder, nose, head, BONE.head, 'nose', (local, _n, out) => {
      out.copy(NOSE_COLOR)
      for (const side of [1, -1]) {
        const d = Math.hypot(local.x - side * 0.03, local.y + 0.018, (local.z - 0.67) * 0.6)
        if (d < 0.02) out.multiplyScalar(0.25)
      }
    })
  }

  const indices = [...builder.coatIndex, ...builder.eyeIndex, ...builder.noseIndex]
  const meshVertices = builder.positions.length / 3
  return {
    position: new Float32Array(builder.positions),
    normal: new Float32Array(builder.normals),
    color: new Float32Array(builder.colors),
    uv: new Float32Array(builder.uvs),
    skinIndex: new Uint8Array(builder.skinIndex),
    skinWeight: new Float32Array(builder.skinWeight),
    // Same index width three picks for a plain array.
    index: meshVertices >= 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
    groups: [builder.coatIndex.length, builder.eyeIndex.length, builder.noseIndex.length],
  }
}

/** Every array a DogMeshData carries (to hand it between threads without a copy). */
export function dogMeshBuffers(data: DogMeshData): ArrayBuffer[] {
  return [data.position, data.normal, data.color, data.uv, data.skinIndex, data.skinWeight, data.index].map(array => array.buffer as ArrayBuffer)
}

/** No triangles, but the same attributes as the real mesh, so the room links the very shader it will draw with. */
const EMPTY_DOG_MESH: DogMeshData = {
  position: new Float32Array(0),
  normal: new Float32Array(0),
  color: new Float32Array(0),
  uv: new Float32Array(0),
  skinIndex: new Uint8Array(0),
  skinWeight: new Float32Array(0),
  index: new Uint16Array(0),
  groups: [0, 0, 0],
}

function dogGeometry(data: DogMeshData) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normal, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(data.color, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(data.uv, 2))
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(data.skinIndex, 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(data.skinWeight, 4))
  geometry.setIndex(new THREE.BufferAttribute(data.index, 1))
  const [coatCount, eyeCount, noseCount] = data.groups
  geometry.addGroup(0, coatCount, 0)
  geometry.addGroup(coatCount, eyeCount, 1)
  geometry.addGroup(coatCount + eyeCount, noseCount, 2)
  return geometry
}

/**
 * The dog rig: bones plus one skinned mesh. `data` is the sculpted mesh
 * (default: built here, synchronously). Pass null to start with an empty mesh
 * of the same layout and fill it later with setDogMeshData.
 */
export function createDogRig(
  coat: THREE.Material,
  eyes: THREE.Material = coat,
  nose: THREE.Material = eyes,
  data: DogMeshData | null = buildDogMeshData()
): DogRig {
  const { root, body, torso, pelvis, neck, head, ears, lids, tail, tailChain, legs, bones } = createDogBones()
  const geometry = dogGeometry(data ?? EMPTY_DOG_MESH)
  const skeleton = new THREE.Skeleton(bones)
  const skin = new THREE.SkinnedMesh(geometry, [coat, eyes, nose])
  skin.name = 'room-dog-skin'
  root.add(skin)
  root.updateMatrixWorld(true)
  skin.bind(skeleton, skin.matrixWorld)
  // Culled with the dog as a whole: a sphere round the body that covers every pose.
  skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.7, 0), 2.5)
  skin.raycast = () => {}
  root.scale.setScalar(DOG_SCALE)
  const triangles = geometry.index!.count / 3
  return { root, body, skin, skeleton, torso, pelvis, neck, head, ears, lids, tail, tailChain, legs, parts: bones.length, triangles }
}

/** Puts the sculpted mesh on a rig made with `data: null` (the bind and the bones are unchanged). */
export function setDogMeshData(rig: DogRig, data: DogMeshData) {
  const previous = rig.skin.geometry
  rig.skin.geometry = dogGeometry(data)
  previous.dispose()
  rig.triangles = data.index.length / 3
}

/** Puts a solved skeleton on the rig. `breath` is -1..1, `wagAngle` in radians. */
export function applyDogSkeleton(rig: DogRig, skeleton: DogSkeleton, pose: DogPose, breath: number, wagAngle: number) {
  const { pitch } = skeleton
  rig.body.position.y = skeleton.bodyY
  rig.body.rotation.x = -pitch
  // Lying, the ribs rise and fall; standing it barely shows.
  const lying = 1 - Math.min(pose.front, pose.rear)
  const lyingRear = 1 - pose.rear
  const swell = breath * (0.012 + 0.022 * lying)
  rig.torso.scale.set(1 + swell, 1 + swell * 1.2, 1 + swell * 0.3)
  // Lying, it rests on its left hip: the hind legs fall out to its right, toward the room.
  rig.pelvis.rotation.z = -0.3 * lyingRear
  rig.pelvis.position.y = 0.04 * lyingRear
  rig.neck.rotation.x = -skeleton.neck + pitch
  rig.neck.position.y = 0.16 + breath * 0.006 * lying
  rig.head.rotation.x = -(skeleton.headPitch - skeleton.neck)
  // Tail: hangs, wags with a whip down the chain; lying, it curls round toward the hind legs.
  const [t0, t1, t2] = rig.tailChain
  t0.rotation.x = skeleton.tail + pitch
  t0.rotation.y = wagAngle + 0.45 * lyingRear
  t1.rotation.x = -0.42 * lyingRear + 0.08 * pose.rear
  t1.rotation.y = wagAngle * 0.5 + 0.4 * lyingRear
  t2.rotation.x = -0.3 * lyingRear + 0.1 * pose.rear
  t2.rotation.y = wagAngle * 0.35 + 0.35 * lyingRear
  // Ears: soft and hanging; they lift a little when the head comes up.
  rig.ears.forEach((ear, index) => {
    const side = index === 0 ? 1 : -1
    ear.rotation.z = side * 0.07 * pose.head
    ear.rotation.x = -0.12 * pose.head
  })
  // Eyes shut while it sleeps (lying, head down); open once the head comes up.
  const asleep = lying * (1 - smooth(pose.head / 0.3))
  rig.lids.forEach(lid => { lid.rotation.x = lerp(-2.0, 0, asleep) })
  for (let index = 0; index < 4; index += 1) {
    const leg = rig.legs[index]!
    const angles = skeleton.legs[index]!
    const stand = index < 2 ? pose.front : pose.rear
    leg.upper.rotation.x = -angles.upper + pitch
    // Lying, the legs lie a little out from the chest and hips.
    leg.upper.rotation.z = leg.side * (index < 2 ? 0.08 : 0.2) * (1 - stand)
    leg.lower.rotation.x = -(angles.lower - angles.upper)
    // Paws stay flat to the ground (lying, the front paws point forward).
    leg.paw.rotation.x = angles.lower
  }
}

/** The bed: two pallets, a mattress, a plaid blanket, a tennis ball. One mesh. */
export function createDogBedGeometry() {
  const bed = DOG_BED
  const parts: THREE.BufferGeometry[] = []
  let seed = 0xbed
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000
  }
  const wood = () => new THREE.Color('#a48558').multiplyScalar(0.8 + random() * 0.35)
  const board = 0.05
  const stringer = bed.palletLayer - board * 2
  for (let layer = 0; layer < 2; layer += 1) {
    const y0 = FLOOR_Y + layer * bed.palletLayer
    for (let index = 0; index < 5; index += 1) {
      const z = bed.z - bed.length / 2 + 0.25 + (index * (bed.length - 0.5)) / 4
      parts.push(tint(new THREE.BoxGeometry(bed.width, board, 0.4).translate(bed.x, y0 + board / 2, z), wood()))
    }
    for (const dx of [-bed.width / 2 + 0.1, 0, bed.width / 2 - 0.1]) {
      parts.push(tint(new THREE.BoxGeometry(0.14, stringer, bed.length).translate(bed.x + dx, y0 + board + stringer / 2, bed.z), wood()))
    }
    for (let index = 0; index < 10; index += 1) {
      const z = bed.z - bed.length / 2 + 0.22 + (index * (bed.length - 0.44)) / 9
      parts.push(tint(new THREE.BoxGeometry(bed.width, board, 0.4).translate(bed.x, y0 + board + stringer + board / 2, z), wood()))
    }
  }
  const mattressY = FLOOR_Y + bed.palletLayer * 2
  parts.push(tint(
    new RoundedBoxGeometry(bed.width - 0.1, bed.mattress, bed.length - 0.1, 3, 0.11).translate(bed.x, mattressY + bed.mattress / 2, bed.z),
    '#bdb6a4',
    (_x, y) => (y < mattressY + 0.1 ? 0.8 : 1)
  ))
  // Plaid blanket: a slab with a striped top (stripes live in the vertex colours).
  const bw = bed.width - 0.36
  const bl = bed.length - 0.7
  const topY = mattressY + bed.mattress + bed.blanket
  const stripe = (t: number, period: number) => {
    const local = Math.abs(((t / period) % 1 + 1) % 1 - 0.5) * 2
    return local < 0.22 ? 0.42 : local > 0.9 ? 1.5 : 1
  }
  const plaid = (x: number, _y: number, z: number) => stripe(x - bed.x, 0.9) * stripe(z - bed.z, 0.9)
  parts.push(tint(new THREE.BoxGeometry(bw, bed.blanket, bl).translate(bed.x, topY - bed.blanket / 2 - 0.004, bed.z), '#5e2320'))
  parts.push(tint(new THREE.PlaneGeometry(bw, bl, 28, 44).rotateX(-Math.PI / 2).translate(bed.x, topY, bed.z), '#96332c', plaid))
  // A corner of the blanket hangs over the room side.
  parts.push(tint(
    new THREE.PlaneGeometry(2.2, 0.42, 20, 3).rotateY(-Math.PI / 2).translate(bed.x - bed.width / 2 + 0.03, topY - 0.24, bed.z + 0.9),
    '#96332c',
    plaid
  ))
  parts.push(tint(new THREE.SphereGeometry(0.09, 10, 8).translate(bed.x - 1.2, topY + 0.09, bed.z + 2.1), '#b9c93a'))
  return merged(parts)
}

function createBlobTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(0,0,0,1)')
    gradient.addColorStop(0.55, 'rgba(0,0,0,0.55)')
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export interface RoomDog {
  group: THREE.Group
  rig: DogRig
  brain: DogBrain
  skeleton: DogSkeleton
  shadow: THREE.Mesh
  shadowMaterial: THREE.MeshBasicMaterial
  disposables: Array<{ dispose: () => void }>
}

export function createRoomDog(): RoomDog {
  const group = new THREE.Group()
  group.name = 'room-dog-set'
  const disposables: Array<{ dispose: () => void }> = []
  // In a page, the slow parts (sculpting, texture bakes) run in a worker; elsewhere right here.
  const deferred = canBakeDogInWorker()
  const look = createDogMaterials({ mapping: 'triplanar', deferBakes: deferred })
  const { coat, eyes, nose, bed: bedMaterial } = look
  disposables.push(look)

  const bedGeometry = createDogBedGeometry()
  const bed = new THREE.Mesh(bedGeometry, bedMaterial)
  bed.name = 'room-dog-bed'
  bed.receiveShadow = true
  bed.matrixAutoUpdate = false
  group.add(bed)
  disposables.push(bedGeometry)

  const blob = createBlobTexture()
  const floorShade = new THREE.MeshBasicMaterial({ map: blob, color: '#000000', transparent: true, opacity: 0.5, depthWrite: false })
  const shadowMaterial = new THREE.MeshBasicMaterial({ map: blob, color: '#000000', transparent: true, opacity: 0.45, depthWrite: false })
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  disposables.push(blob, floorShade, shadowMaterial, plane)
  const under = new THREE.Mesh(plane, floorShade)
  under.position.set(DOG_BED.x - 0.15, FLOOR_Y + 0.012, DOG_BED.z)
  under.scale.set(DOG_BED.width + 1.5, 1, DOG_BED.length + 1.5)
  under.updateMatrix()
  under.matrixAutoUpdate = false
  under.renderOrder = 1
  group.add(under)
  const shadow = new THREE.Mesh(plane, shadowMaterial)
  shadow.position.y = DOG_GROUND_Y + 0.008
  shadow.renderOrder = 1
  group.add(shadow)

  const rig = createDogRig(coat, eyes, nose, deferred ? null : undefined)
  rig.root.position.y = DOG_GROUND_Y
  group.add(rig.root)
  disposables.push({ dispose: () => rig.skin.geometry.dispose() }, rig.skeleton)

  const dog: RoomDog = { group, rig, brain: new DogBrain(), skeleton: createDogSkeleton(), shadow, shadowMaterial, disposables }
  updateRoomDog(dog, 0, true)
  if (deferred) bakeRoomDogOffThread(dog, look.blankKeys)
  return dog
}

/**
 * Sculpts the mesh and paints the blank textures in a worker. Until both are
 * in, the set stays hidden (the room still links its shaders: its warm-up shows
 * hidden objects) and the room's first frame waits for it like any other
 * texture bake. If the worker fails, the rest is done on the main thread.
 */
function bakeRoomDogOffThread(dog: RoomDog, keys: readonly string[]) {
  const parts = dog.group.children.slice()
  parts.forEach(part => { part.visible = false })
  const finish = trackAsyncTexturePaint()
  const startedAt = performance.now()
  let meshIn = false
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    finish()
  }
  const reveal = () => {
    if (ended) return
    parts.forEach(part => { part.visible = true })
    end()
  }
  const cancel = bakeDogInWorker({ keys, mesh: true }, {
    onMesh: data => {
      if (ended) return
      setDogMeshData(dog.rig, data)
      meshIn = true
    },
    onTexture: (key, pixels) => {
      if (!ended) fillDogTexture(key, pixels)
    },
    onDone: () => {
      try {
        // Wall time in the worker, read by scripts/probe-perf.mjs (no main-thread cost).
        performance.measure('p3d-bake-worker:dog', { start: startedAt, end: performance.now() })
      } catch {
        // Timeline entries are a diagnostic nicety only.
      }
      reveal()
    },
    onFail: reason => {
      if (ended) return
      console.warn('Room dog: bake worker unavailable; building it on the main thread.', reason)
      // One piece per task (the paint queue), so the page stays responsive between them.
      if (!meshIn) queueTexturePaint(() => { if (!ended) setDogMeshData(dog.rig, buildDogMeshData()) }, 'dog-mesh')
      for (const key of keys) {
        queueTexturePaint(() => { if (!ended && isDogTextureBlank(key)) fillDogTexture(key, computeDogTexturePixels(key)) }, `dog-${key}`)
      }
      queueTexturePaint(reveal, 'dog-reveal')
    },
  })
  dog.disposables.push({ dispose: () => { cancel(); end() } })
}

/** Call once per frame with the room clock. Under reduced motion the dog only breathes. */
export function updateRoomDog(dog: RoomDog, time: number, reducedMotion: boolean) {
  const pose = dog.brain.update(time, reducedMotion)
  const { rig } = dog
  rig.root.position.x = pose.x
  rig.root.position.z = pose.z
  rig.root.rotation.y = pose.heading
  solveDogSkeleton(pose, dog.skeleton)
  const wag = reducedMotion ? 0 : pose.wag * 0.55 * Math.sin(time * 9.5)
  applyDogSkeleton(rig, dog.skeleton, pose, pose.breath, wag)
  // The head turns a little toward the table while it is up and looking.
  const lying = 1 - Math.min(pose.front, pose.rear)
  // Asleep, the head rests turned a little toward the room.
  rig.head.rotation.y = lying * (pose.head * 0.5 * Math.sin(time * 0.55 + 1) - 0.18 * (1 - pose.head))
  const stand = Math.min(pose.front, pose.rear)
  dog.shadow.position.x = pose.x
  dog.shadow.position.z = pose.z
  dog.shadow.rotation.y = pose.heading
  dog.shadow.scale.set(lerp(1.7, 1.25, stand), 1, lerp(3.0, 2.5, stand))
  dog.shadowMaterial.opacity = lerp(0.5, 0.3, stand)
}

export function disposeRoomDog(dog: RoomDog) {
  dog.group.removeFromParent()
  dog.disposables.forEach(item => item.dispose())
  dog.disposables.length = 0
}

/** Development handle for capture scripts: window.__roomDog.force() makes it get up now. */
export function exposeRoomDogDev(dog: RoomDog, clock: () => number) {
  if (typeof window === 'undefined' || process.env.NODE_ENV === 'production') return
  ;(window as unknown as { __roomDog?: unknown }).__roomDog = {
    dog,
    force: () => dog.brain.force(clock()),
    /** Lie still for ten minutes (stills). */
    rest: () => {
      dog.brain.startedAt = null
      dog.brain.nextAt = clock() + 600
    },
  }
}
