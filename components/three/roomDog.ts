import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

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

const COAT = '#a87a40'
const COAT_DARK = '#7a5028'
const COAT_LIGHT = '#c4a06c'
const PAW = '#c9ad84'
const NOSE = '#15110f'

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
      if (name !== 'position' && name !== 'normal' && name !== 'color') next.deleteAttribute(name)
    }
    return next
  })
  const geometry = mergeGeometries(flat, false)
  flat.forEach(part => part.dispose())
  if (!geometry) throw new Error('room dog: geometry merge failed')
  return geometry
}

function limb(top: number, bottom: number, length: number, color: string, jointRadius: number) {
  return merged([
    tint(new THREE.CylinderGeometry(top, bottom, length, 9, 1).translate(0, -length / 2, 0), color),
    tint(new THREE.SphereGeometry(jointRadius, 9, 7), color),
  ])
}

function lowerLimb(top: number, bottom: number, length: number, jointRadius: number) {
  return merged([
    tint(new THREE.CylinderGeometry(top, bottom, length, 8, 1).translate(0, -length / 2, 0), COAT),
    tint(new THREE.SphereGeometry(jointRadius, 8, 6), COAT),
    tint(new THREE.SphereGeometry(0.115, 9, 7).scale(1.1, 0.85, 1.25).translate(0, -length, 0.02), PAW),
  ])
}

interface DogLegRig {
  upper: THREE.Group
  lower: THREE.Group
  side: number
}

export interface DogRig {
  root: THREE.Group
  body: THREE.Group
  /** The whole dog: one skinned mesh, each rigid part riding its own joint (one draw, not twelve). */
  skin: THREE.SkinnedMesh
  skeleton: THREE.Skeleton
  /** The torso's joint (it swells with each breath). */
  torso: THREE.Object3D
  neck: THREE.Group
  head: THREE.Group
  tail: THREE.Group
  legs: DogLegRig[]
  parts: number
}

export function createDogRig(material: THREE.Material): DogRig {
  const root = new THREE.Group()
  root.name = 'room-dog'
  root.scale.setScalar(DOG_SCALE)
  const body = new THREE.Group()
  root.add(body)
  let parts = 0
  // Every part is rigid: its geometry stays in its own joint's space and follows that joint
  // alone, so the merged skin moves exactly as the twelve separate meshes did.
  const joints: THREE.Object3D[] = []
  const pieces: THREE.BufferGeometry[] = []
  const mesh = (geometry: THREE.BufferGeometry, parent: THREE.Object3D) => {
    const joint = new THREE.Object3D()
    parent.add(joint)
    const count = geometry.getAttribute('position').count
    const skinIndex = new Uint8Array(count * 4)
    const skinWeight = new Uint8Array(count * 4)
    for (let index = 0; index < count; index += 1) {
      skinIndex[index * 4] = joints.length
      skinWeight[index * 4] = 255
    }
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4))
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4, true))
    joints.push(joint)
    pieces.push(geometry)
    parts += 1
    return joint
  }

  // Torso: a deep chest, a tucked waist, a round rump. Paler under the belly.
  const profile = [
    [0, -1.08], [0.2, -1.05], [0.33, -0.9], [0.36, -0.55], [0.34, -0.1], [0.4, 0.4], [0.44, 0.72], [0.38, 1.0], [0.24, 1.12], [0, 1.15],
  ].map(([r, y]) => new THREE.Vector2(r!, y!))
  const torsoGeometry = merged([
    tint(new THREE.LatheGeometry(profile, 14).rotateX(Math.PI / 2).scale(0.98, 1.18, 1), COAT, (_x, y) => (y < -0.15 ? 1.16 : y > 0.25 ? 0.9 : 1)),
  ])
  const torso = mesh(torsoGeometry, body)

  const neck = new THREE.Group()
  neck.position.set(0, 0.16, 0.85)
  body.add(neck)
  mesh(merged([tint(new THREE.CylinderGeometry(0.21, 0.32, 0.72, 10, 1).rotateX(Math.PI / 2).translate(0, 0, 0.26), COAT)]), neck)
  const head = new THREE.Group()
  head.position.set(0, 0, 0.58)
  head.scale.setScalar(1.12)
  neck.add(head)
  const ear = (side: number) =>
    tint(new THREE.SphereGeometry(0.16, 8, 6).scale(0.32, 1.3, 0.85).rotateZ(side * 0.22).translate(side * 0.26, -0.07, 0.0), COAT_DARK)
  mesh(merged([
    tint(new THREE.SphereGeometry(0.27, 12, 9).scale(0.95, 0.92, 1.08).translate(0, 0.03, 0.1), COAT),
    tint(new THREE.CylinderGeometry(0.105, 0.16, 0.42, 9, 1).rotateX(Math.PI / 2).translate(0, -0.05, 0.45), COAT_LIGHT),
    tint(new THREE.SphereGeometry(0.065, 8, 6).translate(0, -0.02, 0.67), NOSE),
    tint(new THREE.SphereGeometry(0.036, 6, 5).translate(0.135, 0.11, 0.3), NOSE),
    tint(new THREE.SphereGeometry(0.036, 6, 5).translate(-0.135, 0.11, 0.3), NOSE),
    ear(1),
    ear(-1),
  ]), head)

  const tail = new THREE.Group()
  tail.position.set(0, 0.16, -0.98)
  body.add(tail)
  mesh(merged([
    tint(new THREE.CylinderGeometry(0.03, 0.09, 0.85, 7, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.4), COAT, (_x, _y, z) => (z < -0.6 ? 1.15 : 1)),
  ]), tail)

  const legs: DogLegRig[] = []
  for (let index = 0; index < 4; index += 1) {
    const front = index < 2
    const spec = front ? FRONT : HIND
    const side = index % 2 === 0 ? 1 : -1
    const upper = new THREE.Group()
    upper.position.set(side * spec.x, spec.jointY, spec.jointZ)
    body.add(upper)
    mesh(front ? limb(0.17, 0.115, spec.upper, COAT, 0.19) : limb(0.23, 0.125, spec.upper, COAT, 0.24), upper)
    const lower = new THREE.Group()
    lower.position.set(0, -spec.upper, 0)
    upper.add(lower)
    mesh(lowerLimb(front ? 0.11 : 0.115, 0.08, spec.lower, 0.115), lower)
    legs.push({ upper, lower, side })
  }
  const skinGeometry = mergeGeometries(pieces, false)
  pieces.forEach(piece => piece.dispose())
  if (!skinGeometry) throw new Error('room dog: skin merge failed')
  // The joints are plain objects, not Bones: a Skeleton only reads their world matrices.
  const skeleton = new THREE.Skeleton(joints as unknown as THREE.Bone[], joints.map(() => new THREE.Matrix4()))
  const skin = new THREE.SkinnedMesh(skinGeometry, material)
  skin.name = 'room-dog-skin'
  skin.bind(skeleton, new THREE.Matrix4())
  // Culled with the dog as a whole: a sphere round the body that covers every pose.
  skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 2.4)
  skin.raycast = () => {}
  root.add(skin)
  return { root, body, skin, skeleton, torso, neck, head, tail, legs, parts }
}

/** Puts a solved skeleton on the rig. `breath` is -1..1, `wagAngle` and `headYaw` in radians. */
export function applyDogSkeleton(rig: DogRig, skeleton: DogSkeleton, pose: DogPose, breath: number, wagAngle: number) {
  const { pitch } = skeleton
  rig.body.position.y = skeleton.bodyY
  rig.body.rotation.x = -pitch
  // Lying, the ribs rise and fall; standing it barely shows.
  const lying = 1 - Math.min(pose.front, pose.rear)
  const swell = breath * (0.012 + 0.022 * lying)
  rig.torso.scale.set(1 + swell, 1 + swell * 1.2, 1)
  rig.neck.rotation.x = -skeleton.neck + pitch
  rig.neck.position.y = 0.16 + breath * 0.006 * lying
  rig.head.rotation.x = -(skeleton.headPitch - skeleton.neck)
  rig.tail.rotation.x = skeleton.tail + pitch
  rig.tail.rotation.y = wagAngle
  for (let index = 0; index < 4; index += 1) {
    const leg = rig.legs[index]!
    const angles = skeleton.legs[index]!
    const stand = index < 2 ? pose.front : pose.rear
    leg.upper.rotation.x = -angles.upper + pitch
    // Lying, the legs lie a little out from the chest and hips.
    leg.upper.rotation.z = leg.side * 0.2 * (1 - stand)
    leg.lower.rotation.x = -(angles.lower - angles.upper)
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
  const coat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 })
  const bedMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 })
  disposables.push(coat, bedMaterial)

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

  const rig = createDogRig(coat)
  rig.root.position.y = DOG_GROUND_Y
  group.add(rig.root)
  disposables.push(rig.skin.geometry, rig.skeleton)

  const dog: RoomDog = { group, rig, brain: new DogBrain(), skeleton: createDogSkeleton(), shadow, shadowMaterial, disposables }
  updateRoomDog(dog, 0, true)
  return dog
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
  rig.head.rotation.y = lying * pose.head * 0.5 * Math.sin(time * 0.55 + 1)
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
