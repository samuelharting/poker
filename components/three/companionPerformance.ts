import * as THREE from 'three'
import {
  copyFoot, createCompanionPose, getEntranceSpin, hold, makeFoot, planWalk, samplePath, smooth, spinFoot, stanceFoot,
  walkFoot, walkPhase, walkSeconds, wrapAngle,
  ARM_LAYERS, CALM_ENTRANCE, ENTRANCE_SPIN, ENTRANCE_WALK_SECONDS, GESTURE_DURATIONS, WALK,
  type ArmFrame, type ArmLayer, type CompanionGesture, type CompanionPose, type FootPose, type WalkPath,
} from './companionMotion'

/**
 * Lady Luck's performance, one call per frame: which way she walks in, the spin, how she stands, what
 * her arms and head do, and the few gestures over it. The footwork itself is in companionMotion.ts;
 * companionRig.ts puts the pose on her bones.
 */

const clamp = THREE.MathUtils.clamp
const TAU = Math.PI * 2

export type MotionPhase = 'entering' | 'present' | 'leaving'

export interface CompanionMotionInput {
  time: number
  dt: number
  phase: MotionPhase
  /** Seconds since the phase began. */
  elapsed: number
  reducedMotion: boolean
  /** Where she stands (world, on the floor), which way she faces there, and world units per metre of her. */
  spot: THREE.Vector3
  yaw: number
  unit: number
  /** Which way she comes in from and leaves to: a world direction on the floor. */
  from: THREE.Vector3
  /** False where a path point would be inside the table or a chair. */
  clear?: (point: THREE.Vector3) => boolean
  /** Turns to her left (+1) or right (-1) on the spin. */
  spinDir: 1 | -1
  /** x sign (her frame) of the side her player is on. */
  playerSide: 1 | -1
  gesture: { name: CompanionGesture; elapsed: number } | null
  /** World point her eyes are for (his face, or the lens), and one to glance at now and then. */
  look: THREE.Vector3 | null
  glance: THREE.Vector3 | null
  /** Top of his chair back within reach (world), for `lean`. */
  chairTop: THREE.Vector3 | null
  /** Seconds since the slap landed (companionSlap.ts), or null. */
  slapped?: number | null
  /** Leaving because she was called away (quick) rather than sulking. */
  hurried: boolean
}

interface FootStep { from: FootPose; to: FootPose; t: number; seconds: number }

export interface CompanionMotion {
  pose: CompanionPose
  position: THREE.Vector3
  yaw: number
  /** @internal */
  s: {
    started: MotionPhase | null
    path: WalkPath | null
    ends: { rightFirst: boolean; start: [FootPose, FootPose] | undefined; end: [FootPose, FootPose] | undefined }
    walkFor: number
    feet: [FootPose, FootPose]
    steps: [FootStep | null, FootStep | null]
    /** Which leg carries her (true: left) and the smoothed -1..1 of it. */
    weightLeft: boolean
    weight: number
    weightVelocity: number
    nextShift: number
    /** Which hand rests on its hip: 0 left, 1 right, -1 neither; and the eased weight of each. */
    hipHand: -1 | 0 | 1
    hipWeight: [number, number]
    headYaw: number
    headPitch: number
    headYawVelocity: number
    headPitchVelocity: number
    glanceFrom: number
    glanceUntil: number
    seed: number
    from: THREE.Vector3
    fromYaw: number
    /** Stepping across to a new spot: eased from one place and facing to the other. */
    shift: { from: THREE.Vector3; to: THREE.Vector3; fromYaw: number; turn: number; t: number; seconds: number } | null
  }
}

export function createCompanionMotion(): CompanionMotion {
  return {
    pose: createCompanionPose(),
    position: new THREE.Vector3(),
    yaw: 0,
    s: {
      started: null, path: null, ends: { rightFirst: false, start: undefined, end: undefined }, walkFor: 0,
      feet: [makeFoot(), makeFoot()], steps: [null, null],
      weightLeft: true, weight: 1, weightVelocity: 0, nextShift: 0, hipHand: -1, hipWeight: [0, 0],
      headYaw: 0, headPitch: 0, headYawVelocity: 0, headPitchVelocity: 0, glanceFrom: 0, glanceUntil: 0,
      seed: 1, from: new THREE.Vector3(), fromYaw: 0, shift: null,
    },
  }
}

/** Starts her over (a new appearance). `seed` keeps her small choices the same on every screen. */
export function resetCompanionMotion(motion: CompanionMotion, seed: number) {
  const { s } = motion
  s.started = null
  s.seed = seed >>> 0 || 1
  s.steps = [null, null]
  s.shift = null
  s.hipHand = -1
  s.hipWeight = [0, 0]
  s.headYaw = 0
  s.headPitch = 0
  s.headYawVelocity = 0
  s.headPitchVelocity = 0
  s.glanceFrom = 0
  s.glanceUntil = 0
}

function roll(motion: CompanionMotion): number {
  let t = (motion.s.seed = (motion.s.seed + 0x6d2b79f5) >>> 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Critically damped follow (exact for any dt). */
function follow(value: number, velocity: number, goal: number, omega: number, dt: number): [number, number] {
  const x = value - goal
  const k = Math.exp(-omega * dt)
  const c = velocity + omega * x
  return [goal + (x + c * dt) * k, (velocity - omega * c * dt) * k]
}

// ---------------------------------------------------------------------------
// Arm targets
// ---------------------------------------------------------------------------

/** Her left shoulder joint and arm bones in the bind pose (metres). */
const SHOULDER = { x: 0.172, y: 1.38, z: -0.061 }
const UPPER = 0.2527
const FORE = 0.24

type Triple = readonly [number, number, number]

function pushLayer(pose: CompanionPose, index: 0 | 1): ArmLayer | null {
  const count = pose.armCount[index]
  if (count >= ARM_LAYERS) return null
  pose.armCount[index] = count + 1
  return pose.arms[index][count]!
}

/** A loose arm: `swing` forward (rad), `out` away from the side, `bend` at the elbow. */
function hangArm(pose: CompanionPose, index: 0 | 1, swing: number, out: number, bend: number) {
  const layer = pushLayer(pose, index)
  if (!layer) return
  const side = index === 0 ? 1 : -1
  const uy = -Math.cos(out) * Math.cos(swing)
  const ux = side * Math.sin(out)
  const uz = Math.cos(out) * Math.sin(swing)
  const inward = out * 0.35
  const fx = side * Math.sin(inward)
  const fy = -Math.cos(inward) * Math.cos(swing + bend)
  const fz = Math.cos(inward) * Math.sin(swing + bend)
  layer.weight = 1
  layer.frame = 'chest'
  layer.wrist.set(side * SHOULDER.x + ux * UPPER + fx * FORE, SHOULDER.y + uy * UPPER + fy * FORE, SHOULDER.z + uz * UPPER + fz * FORE)
  layer.elbow.set(side * 0.35, 0.05, -1)
  layer.fingers.set(fx * 0.4 - side * 0.05, -Math.cos(swing + bend + 0.12), Math.sin(swing + bend + 0.12))
  layer.palm.set(-side, -0.05, -0.32)
}

/** A hand target written for her left hand; x is mirrored for the right. */
function placeArm(pose: CompanionPose, index: 0 | 1, weight: number, frame: ArmFrame, wrist: Triple, elbow: Triple, fingers: Triple, palm: Triple) {
  const layer = weight > 0.0005 ? pushLayer(pose, index) : null
  if (!layer) return
  const side = index === 0 ? 1 : -1
  layer.weight = Math.min(1, weight)
  layer.frame = frame
  layer.wrist.set(wrist[0] * side, wrist[1], wrist[2])
  layer.elbow.set(elbow[0] * side, elbow[1], elbow[2])
  layer.fingers.set(fingers[0] * side, fingers[1], fingers[2])
  layer.palm.set(palm[0] * side, palm[1], palm[2])
}

function mix3(a: Triple, b: Triple, t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/** Hand on the hip bone: palm on the crest, fingers forward, elbow out and a little back. */
const HIP: { wrist: Triple; elbow: Triple; fingers: Triple; palm: Triple } = {
  wrist: [0.178, 1.028, -0.05], elbow: [1, 0.05, -0.55], fingers: [-0.3, -0.42, 0.86], palm: [-0.92, -0.18, -0.34],
}

/** Body channels summed over the layers: pelvis place and turn, chest, head (metres, rad; model axes). */
interface Channels {
  px: number; py: number; pz: number
  hx: number; hy: number; hz: number
  cx: number; cy: number; cz: number
  nx: number; ny: number; nz: number
}

// ---------------------------------------------------------------------------
// Coming and going
// ---------------------------------------------------------------------------

function startWalkIn(motion: CompanionMotion, input: CompanionMotionInput) {
  const { s } = motion
  const { spot, yaw, unit } = input
  const face = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
  // She comes round onto the way she will face; less of a curve where the table is in the way.
  let back = 1.0
  const bend = new THREE.Vector3()
  for (; back > 0.05; back -= 0.16) {
    bend.copy(spot).addScaledVector(face, -back * unit)
    if (!input.clear || input.clear(bend)) break
  }
  const start = bend.clone().addScaledVector(input.from, (WALK.distance - back * 0.7) * unit)
  const path = planWalk(start, bend, spot, unit)
  s.path = path
  // The last footfall is the foot the spin turns on.
  const standing: 0 | 1 = input.spinDir === 1 ? 0 : 1
  s.ends.rightFirst = (path.steps & 1) !== standing
  s.ends.start = undefined
  s.weightLeft = standing === 0
  s.ends.end = [
    stanceFoot(s.weightLeft, 0, spot, yaw, unit, makeFoot()),
    stanceFoot(s.weightLeft, 1, spot, yaw, unit, makeFoot()),
  ]
  s.weight = s.weightLeft ? 1 : -1
  s.weightVelocity = 0
  s.walkFor = walkSeconds(path.steps, false, true)
  s.from.copy(spot)
  s.fromYaw = yaw
}

function startWalkOut(motion: CompanionMotion, input: CompanionMotionInput) {
  const { s } = motion
  const { unit } = input
  const start = motion.position.clone()
  // Round and away: a step to the side she leaves by, then off with her back to him.
  const away = input.from.clone().normalize()
  const face = new THREE.Vector3(Math.sin(motion.yaw), 0, Math.cos(motion.yaw))
  const bend = start.clone().addScaledVector(away, 0.55 * unit)
  const to = start.clone().addScaledVector(away, 1.7 * unit).addScaledVector(face, -0.9 * unit)
  s.path = planWalk(start, bend, to, unit)
  // (Shorter steps out of the turn.)
  s.path.steps += 1
  // The free foot goes first.
  s.ends.rightFirst = !s.weightLeft
  s.ends.start = [copyFoot(makeFoot(), s.feet[0]), copyFoot(makeFoot(), s.feet[1])]
  s.ends.end = undefined
  s.walkFor = walkSeconds(s.path.steps, true, false)
  s.fromYaw = motion.yaw
  s.from.copy(start)
  s.steps = [null, null]
}

/** How long she takes to leave (s): to turn, walk off and fade. */
export const EXIT_SECONDS = 3.0
export const HURRIED_EXIT_SECONDS = 1.7
export const CALM_EXIT_SECONDS = 0.6
/** Dip of the pelvis that keeps her knees soft (metres). */
const SOFT_KNEES = 0.016

const euler = new THREE.Euler()
const spare = new THREE.Vector3()

export function updateCompanionMotion(motion: CompanionMotion, input: CompanionMotionInput): CompanionPose {
  const { s, pose } = motion
  const { time: t, dt, unit, elapsed } = input
  const calm = input.reducedMotion
  const c: Channels = { px: 0, py: -SOFT_KNEES, pz: 0, hx: 0, hy: 0, hz: 0, cx: 0, cy: 0, cz: 0, nx: 0, ny: 0, nz: 0 }
  pose.armCount[0] = 0
  pose.armCount[1] = 0
  pose.hands[0] = 'relaxed'
  pose.hands[1] = 'relaxed'
  pose.shrug[0] = 0
  pose.shrug[1] = 0
  pose.presence = 1

  if (s.started !== input.phase) {
    const first = s.started === null
    s.started = input.phase
    if (input.phase === 'entering' && !calm) startWalkIn(motion, input)
    else if (input.phase === 'leaving' && !calm) startWalkOut(motion, input)
    if (first && (calm || input.phase !== 'entering')) {
      motion.position.copy(input.spot)
      motion.yaw = input.yaw
      s.weightLeft = true
      s.weight = 1
      stanceFoot(true, 0, input.spot, input.yaw, unit, s.feet[0])
      stanceFoot(true, 1, input.spot, input.yaw, unit, s.feet[1])
    }
    if (input.phase === 'present') {
      s.nextShift = t + 6 + 3 * roll(motion)
      s.hipHand = s.weightLeft ? 0 : 1
    }
  }

  // ---- Where she is: walking, turning or standing. `walk`, `spin`: 0..1 how much of her that is.
  let walk = 0
  let phase = 0
  let evenLeft = 1
  let spin = 0
  let turned = 0
  const dir = input.spinDir
  const path = s.path
  if (input.phase === 'entering' && path && !calm) {
    // She arrives on the beat whatever the path's length came to (a few percent either way).
    const clock = (elapsed / ENTRANCE_WALK_SECONDS) * s.walkFor
    phase = walkPhase(clock, path.steps, false, true)
    walk = 1 - smooth(phase, path.steps - 1.1, path.steps)
    evenLeft = s.ends.rightFirst ? -1 : 1
    if (elapsed < ENTRANCE_SPIN.start) {
      const heading = samplePath(path, (phase / path.steps) * path.length, motion.position)
      motion.yaw = heading + wrapAngle(s.fromYaw - heading) * smooth(phase, path.steps - 2, path.steps)
      const feet = phase + (0.5 - WALK.overlap) * smooth(phase, path.steps - 1, path.steps)
      walkFoot(path, feet, 0, s.feet[0], s.ends)
      walkFoot(path, feet, 1, s.feet[1], s.ends)
      const settled = smooth(phase, path.steps - 0.7, path.steps)
      s.feet.forEach((foot, index) => { foot.pitch += (s.ends.end![index]!.pitch - foot.pitch) * settled })
    } else {
      turned = getEntranceSpin(elapsed) / TAU
      motion.position.copy(s.from)
      if (turned < 0.99999) {
        motion.yaw = s.fromYaw + dir * turned * TAU
        const left = dir === -1
        for (const index of [0, 1] as const) {
          stanceFoot(left, index, s.from, s.fromYaw, unit, wanted)
          spinFoot(turned, dir, index, s.from, s.fromYaw, unit, s.ends.end![index], wanted, s.feet[index])
        }
        s.weightLeft = left
      } else {
        motion.yaw = s.fromYaw
        stand(motion, input)
      }
      // (Off the hip she stands on, level through the middle, then down onto the far one.)
      spin = smooth(turned, 0, 0.12) * (1 - smooth(turned, 0.82, 1))
    }
  } else if (input.phase === 'leaving' && path && !calm) {
    phase = walkPhase(elapsed, path.steps, true, false)
    walk = smooth(phase, 0, 0.9)
    evenLeft = s.ends.rightFirst ? -1 : 1
    const stepLength = path.length / path.steps
    const beyond = (Math.max(0, elapsed - s.walkFor) * WALK.speed) / WALK.step
    phase += beyond
    // (Her weight gathers over the standing foot before it carries her off.)
    const gone = phase < 1 ? phase * phase * (2 - phase) : phase
    const heading = samplePath(path, gone * stepLength, motion.position)
    motion.yaw = s.fromYaw + wrapAngle(heading - s.fromYaw) * smooth(phase, 0, 2.3)
    const feet = phase - (0.5 - WALK.overlap) * (1 - smooth(phase, 0, 1))
    walkFoot(path, feet, 0, s.feet[0], s.ends)
    walkFoot(path, feet, 1, s.feet[1], s.ends)
  } else {
    // Standing. If her spot moves (from where she turned to where she stays, or his seat, or the
    // window), she steps across to it.
    moveAcross(motion, input)
    stand(motion, input)
  }

  // Presence: fades in on her first steps, out on her last.
  if (input.phase === 'entering') pose.presence = smooth(elapsed, 0, calm ? CALM_ENTRANCE : WALK.fade)
  else if (input.phase === 'leaving') {
    const total = calm ? CALM_EXIT_SECONDS : input.hurried ? HURRIED_EXIT_SECONDS : EXIT_SECONDS
    pose.presence = 1 - smooth(elapsed, Math.max(0, total - 0.75), total - 0.05)
  }

  // ---- Standing: weight on one hip, breath, a slow drift.
  const still = (1 - walk) * (1 - spin)
  const goal = s.weightLeft ? 1 : -1
  ;[s.weight, s.weightVelocity] = follow(s.weight, s.weightVelocity, goal, 4.2, dt)
  const w = s.weight
  const quiet = calm ? 0.25 : 1
  const breath = Math.sin(t * 1.45) * quiet
  const drift = (0.6 * Math.sin(t * 0.43) + 0.4 * Math.sin(t * 0.19 + 1.3)) * quiet
  c.px += (0.04 * w + 0.006 * drift) * still
  c.hz += (0.092 * w + 0.012 * drift) * still
  c.hy += 0.1 * w * still
  c.hx += 0.035 * still
  c.cz += (-0.125 * w - 0.01 * drift) * still
  c.cy += (-0.07 * w + 0.02 * Math.sin(t * 0.27) * quiet) * still
  c.cx += (-0.045 + 0.012 * breath) * still
  c.nz += (0.055 * w + 0.015 * Math.sin(t * 0.31) * quiet) * still
  c.py -= 0.006 * still
  pose.shrug[0] += 0.02 * breath
  pose.shrug[1] += 0.02 * breath

  // ---- Walking: the hip over the standing leg goes out and up, the other turns through with its
  // foot; the shoulders answer the other way a moment later, and her head stays level.
  if (walk > 0.001) {
    const beat = Math.PI * phase
    c.px += 0.036 * Math.cos(beat) * evenLeft * walk
    c.hz += 0.125 * Math.cos(beat - 0.2) * evenLeft * walk
    c.hy += 0.17 * Math.sin(beat) * evenLeft * walk
    c.hx += 0.045 * walk
    c.py += (0.01 - 0.034 * (0.5 - 0.5 * Math.cos(2 * beat))) * walk
    c.cy -= 0.29 * Math.sin(beat - 0.18) * evenLeft * walk
    c.cz -= 0.16 * Math.cos(beat - 0.34) * evenLeft * walk
    c.cx += (-0.04 + 0.012 * Math.cos(2 * beat - 0.5)) * walk
    c.nz += 0.025 * Math.cos(beat - 0.6) * evenLeft * walk
    c.nx += (0.01 - 0.012 * Math.cos(2 * beat - 0.9)) * walk
  }

  // ---- Turning: hips first, shoulders a beat later, all of it settling after she has stopped.
  let headLead = 0
  if (input.phase === 'entering' && !calm) {
    const at = (lag: number) => getEntranceSpin(elapsed - lag)
    const body = turned * TAU
    const hips = (at(-0.05) - body) * 0.8
    const chest = at(0.1) - body
    c.hy += dir * hips
    c.cy += dir * (chest - hips)
    headLead = dir * clamp((at(-0.3) - body) * 0.85, 0, 0.8)
    c.py += 0.03 * spin
    const after = elapsed - (ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds - 0.16)
    if (after > 0) {
      const ring = Math.exp(-after * 3.4) * Math.sin(after * 7) * smooth(after, 0, 0.12)
      c.cy += dir * 0.1 * ring
      c.hz -= dir * 0.05 * ring
      c.nz -= dir * 0.05 * ring
    }
  }
  // Leaving in a sulk: chin up.
  if (input.phase === 'leaving' && !input.hurried && !calm) c.nx -= 0.12 * hold(elapsed, 0.05, 0.45, 1.4, 2.2)

  // ---- The slap: a small surprised hop, hips away from it, shoulders up, and on she goes.
  const slapped = input.slapped ?? -1
  let startled = 0
  let air = 0
  if (slapped >= 0 && slapped < 1.1 && !calm) {
    startled = hold(slapped, -0.02, 0.08, 0.2, 0.75)
    const u = clamp(slapped / 0.32, 0, 1)
    air = 4 * u * (1 - u)
    c.py += 0.062 * air - 0.018 * hold(slapped, 0.33, 0.42, 0.44, 0.7)
    c.pz += 0.045 * startled
    c.hx -= 0.17 * startled
    c.cx -= 0.02 * startled
    c.nx -= 0.1 * startled
    pose.shrug[0] += 0.26 * startled
    pose.shrug[1] += 0.26 * startled
  }

  // ---- Arms: loose, or a hand on the hip she stands on.
  const hipHand = calm ? 0 : input.phase === 'present' ? s.hipHand : -1
  for (const index of [0, 1] as const) {
    const to = hipHand === index ? 1 : 0
    const rate = calm ? 1 : dt / 0.85
    s.hipWeight[index] = clamp(s.hipWeight[index]! + clamp(to - s.hipWeight[index]!, -rate, rate), 0, 1)
    const side = index === 0 ? 1 : -1
    const swing = Math.sin(Math.PI * phase - 0.3) * evenLeft * side
    const forward = 0.02 + (swing > 0 ? 0.3 : 0.32) * swing * walk + 0.018 * Math.sin(t * 0.53 + index) * still * quiet
    // On the turn her hands float out and trail a little behind.
    const trail = -dir * side * 0.22 * spin
    hangArm(pose, index, forward + trail * (1 - 0.7 * startled) + 0.1 * startled, 0.15 + 0.17 * spin * (1 - 0.6 * startled) + 0.02 * walk + 0.12 * startled, 0.2 + (0.15 * Math.max(0, swing) - 0.05) * walk + 0.22 * spin + 0.45 * startled)
    const onHip = smooth(s.hipWeight[index]!)
    placeArm(pose, index, onHip, 'pelvis', HIP.wrist, HIP.elbow, HIP.fingers, HIP.palm)
    if (onHip > 0.4) pose.hands[index] = 'hip'
  }

  lookAround(motion, input, c, headLead, walk)
  if (input.gesture) applyGesture(motion, input, c)

  // Up on the balls of both feet (round the end of her turn) her hips go up with her heels: no crouch.
  const tiptoe = THREE.MathUtils.clamp(Math.min(s.feet[0].pitch, s.feet[1].pitch), 0, 0.26)
  c.py += 0.12 * Math.sin(tiptoe) * (1 - walk) * (1 - spin)
  pose.pelvisOffset.set(c.px, c.py, c.pz)
  pose.pelvis.setFromEuler(euler.set(c.hx, c.hy, c.hz, 'YXZ'))
  pose.chest.setFromEuler(euler.set(c.cx, c.cy, c.cz, 'YXZ'))
  pose.head.setFromEuler(euler.set(c.nx, c.ny, c.nz, 'YXZ'))
  for (const index of [0, 1] as const) {
    const foot = copyFoot(pose.feet[index], s.feet[index])
    if (air > 0) {
      foot.lift += 0.045 * air
      foot.pitch += 0.3 * air
      foot.down = false
    }
  }
  return pose
}

const wanted = makeFoot()

/** Moves her root to her spot at a pace her feet can step (see `stand`), eased at both ends. */
function moveAcross(motion: CompanionMotion, input: CompanionMotionInput) {
  const { s, position } = motion
  const { spot, yaw, unit, dt } = input
  const goal = s.shift?.to ?? position
  const goalYaw = s.shift ? s.shift.fromYaw + s.shift.turn : motion.yaw
  const off = goal.distanceTo(spot) / unit
  const turn = wrapAngle(yaw - goalYaw)
  if (input.reducedMotion || position.distanceTo(spot) / unit > 1.6) {
    position.copy(spot)
    motion.yaw = yaw
    s.shift = null
    return
  }
  if (off > 0.03 || Math.abs(turn) > 0.06) {
    const whole = wrapAngle(yaw - motion.yaw)
    s.shift = {
      from: position.clone(), to: spot.clone(), fromYaw: motion.yaw, turn: whole, t: 0,
      seconds: Math.max(0.9, position.distanceTo(spot) / unit / 0.3, Math.abs(whole) / 0.85),
    }
  }
  if (!s.shift) return
  s.shift.t = Math.min(1, s.shift.t + dt / s.shift.seconds)
  motion.yaw = shiftPlace(s.shift, s.shift.t, position)
  if (s.shift.t >= 1) s.shift = null
}

function shiftPlace(shift: NonNullable<CompanionMotion['s']['shift']>, t: number, out: THREE.Vector3): number {
  const e = smooth(t)
  out.copy(shift.from).lerp(shift.to, e)
  return shift.fromYaw + shift.turn * e
}
const ahead = new THREE.Vector3()

/** Standing: changes hip now and then and steps a foot across when its place has moved. One foot at a time. */
function stand(motion: CompanionMotion, input: CompanionMotionInput) {
  const { s } = motion
  const { unit, dt, time } = input
  if (input.phase === 'present' && !input.reducedMotion && time > s.nextShift && !input.gesture && !s.shift) {
    s.weightLeft = !s.weightLeft
    s.nextShift = time + 8 + 6 * roll(motion)
    // A hand on the hip she settles onto, or both arms easy.
    s.hipHand = roll(motion) < 0.62 ? (s.weightLeft ? 0 : 1) : -1
  }
  // Moving across: a foot lands where she will be by the time her weight is on it.
  const { shift } = s
  const placeAt = (seconds: number, foot: 0 | 1) => {
    if (!shift) return stanceFoot(s.weightLeft, foot, motion.position, motion.yaw, unit, wanted)
    const yaw = shiftPlace(shift, Math.min(1, shift.t + seconds / shift.seconds), ahead)
    return stanceFoot(s.weightLeft, foot, ahead, yaw, unit, wanted)
  }
  // The free foot first; the other once her weight is off it.
  const order: ReadonlyArray<0 | 1> = s.weight > 0 ? [1, 0] : [0, 1]
  for (const index of order) {
    const foot = s.feet[index]
    const step = s.steps[index]
    placeAt(step ? (1 - step.t) * step.seconds + 0.2 : 0.45, index)
    if (step) {
      step.t = Math.min(1, step.t + dt / step.seconds)
      copyFoot(step.to, wanted)
      const e = smooth(step.t)
      const arc = Math.sin(Math.PI * step.t) ** 2
      foot.ball.copy(step.from.ball).lerp(step.to.ball, e)
      foot.yaw = step.from.yaw + wrapAngle(step.to.yaw - step.from.yaw) * e
      foot.lift = 0.022 * arc
      foot.pitch = step.from.pitch + (step.to.pitch - step.from.pitch) * e + 0.25 * arc
      foot.down = step.t >= 1
      if (step.t >= 1) {
        foot.lift = 0
        s.steps[index] = null
      }
      continue
    }
    foot.down = true
    const other = index === 0 ? 1 : 0
    const off = foot.ball.distanceTo(wanted.ball) / unit
    const twist = Math.abs(wrapAngle(wanted.yaw - foot.yaw))
    if (off < 0.02 && twist < 0.08) continue
    if (input.reducedMotion) {
      copyFoot(foot, wanted)
      continue
    }
    const bearing = index === 0 ? s.weight : -s.weight
    if (s.steps[other] || (shift ? off < 0.05 && twist < 0.2 : bearing > 0.35 && off < 0.3)) continue
    s.steps[index] = { from: copyFoot(makeFoot(), foot), to: copyFoot(makeFoot(), wanted), t: 0, seconds: shift ? 0.34 : clamp(0.4 + off * 0.5, 0.4, 0.62) }
  }
}

/** Her head: on her player, a glance elsewhere now and then; ahead of the turn while she spins. */
function lookAround(motion: CompanionMotion, input: CompanionMotionInput, c: Channels, lead: number, walk: number) {
  const { s } = motion
  const { time, dt, unit } = input
  if (input.phase === 'present' && input.glance && !input.reducedMotion) {
    if (s.glanceFrom === 0) s.glanceFrom = time + 5 + 4 * roll(motion)
    if (time > s.glanceFrom && s.glanceUntil < s.glanceFrom) s.glanceUntil = time + 1.5 + 1.2 * roll(motion)
    if (s.glanceUntil > s.glanceFrom && time > s.glanceUntil) s.glanceFrom = time + 7 + 6 * roll(motion)
  }
  const glancing = input.phase === 'present' && input.glance && !input.gesture && time > s.glanceFrom && time < s.glanceUntil
  const target = glancing ? input.glance : input.look
  let yaw = 0
  let pitch = 0
  if (target) {
    const dx = target.x - motion.position.x
    const dz = target.z - motion.position.z
    yaw = wrapAngle(Math.atan2(dx, dz) - motion.yaw - c.hy - c.cy)
    const up = target.y - (motion.position.y + 1.6 * unit)
    pitch = clamp(-Math.atan2(up, Math.max(0.6 * unit, Math.hypot(dx, dz))) - c.hx - c.cx, -0.25, 0.42)
    // Someone behind her: she does not crane round, she lets it go.
    const reach = 1 - smooth(Math.abs(yaw), 1.5, 2.3)
    yaw = clamp(yaw, -0.85, 0.85) * reach * (1 - 0.25 * walk)
    pitch *= 0.4 + 0.6 * reach
  }
  if (input.phase === 'leaving') {
    // A last look back over her shoulder, then ahead.
    const back = input.hurried ? 0 : hold(input.elapsed, 0.3, 0.8, 1.3, 1.9)
    yaw *= back
    pitch *= back
  }
  const omega = input.reducedMotion ? 60 : input.phase === 'entering' ? 7 : 4.6
  ;[s.headYaw, s.headYawVelocity] = follow(s.headYaw, s.headYawVelocity, yaw, omega, dt)
  ;[s.headPitch, s.headPitchVelocity] = follow(s.headPitch, s.headPitchVelocity, pitch, omega, dt)
  const { start, seconds } = ENTRANCE_SPIN
  const turning = input.phase === 'entering' && !input.reducedMotion
    ? hold(input.elapsed, start - 0.35, start + 0.15, start + seconds * 0.72, start + seconds)
    : 0
  c.ny += s.headYaw * (1 - turning) + lead * turning
  c.nx += s.headPitch * (1 - turning) - 0.03 * turning
}

// ---------------------------------------------------------------------------
// Gestures
// ---------------------------------------------------------------------------

function applyGesture(motion: CompanionMotion, input: CompanionMotionInput, c: Channels) {
  const { pose } = motion
  const { name, elapsed: t } = input.gesture!
  if (t < 0 || t >= GESTURE_DURATIONS[name]) return
  const quiet = input.reducedMotion ? 0.3 : 1
  const ps = input.playerSide
  /** Her hand and side nearer her player, and the other one. */
  const near: 0 | 1 = ps === 1 ? 0 : 1
  const far: 0 | 1 = near === 0 ? 1 : 0
  // The hand that is free of her hip does the gestures where it does not matter which.
  const free: 0 | 1 = motion.s.hipHand === far ? near : far
  const fs = free === 0 ? 1 : -1
  switch (name) {
    case 'wink': {
      const on = hold(t, 0, 0.55, 1.35, 2.2) * quiet
      c.nz -= 0.16 * ps * on
      c.nx += 0.09 * on
      c.cz -= 0.05 * ps * on
      c.cy += 0.1 * ps * on
      pose.shrug[near] += 0.16 * on
      break
    }
    case 'blowKiss': {
      const both = hold(t, 0.05, 0.8, 2.2, 3.0)
      const across = smooth(t, 1.35, 1.85)
      const lips = both * (1 - across)
      const send = both * across
      placeArm(pose, free, both, 'chest', mix3([0.072, 1.375, 0.135], [0.15, 1.4, 0.33], across), [0.75, -0.8, -0.1],
        mix3([-0.36, 0.9, -0.22], [-0.05, 0.3, 0.95], across), mix3([-0.2, -0.25, -0.95], [-0.35, 0.85, -0.3], across))
      if (both > 0.4) pose.hands[free] = across > 0.5 ? 'open' : 'kiss'
      c.nx += 0.07 * lips - 0.07 * send
      c.nz -= 0.05 * fs * lips
      c.cx += 0.05 * send
      break
    }
    case 'hairFlip': {
      // In at the temple, back through her hair, out behind her ear.
      const on = hold(t, 0.05, 0.95, 2.1, 3.0)
      const through = smooth(t, 0.95, 2.05)
      placeArm(pose, free, on, 'head', mix3([0.176, 1.575, 0.03], [0.18, 1.51, -0.055], through), [0.95, -0.15, 0.35],
        mix3([-0.42, 0.72, -0.55], [-0.45, 0.35, -0.82], through), mix3([-0.75, -0.1, -0.65], [-0.88, 0.1, -0.45], through))
      if (on > 0.35) pose.hands[free] = 'comb'
      pose.shrug[free] += 0.2 * on
      const toss = hold(t, 2.0, 2.45, 2.55, 3.4)
      c.nz -= 0.13 * fs * on - 0.06 * fs * toss
      c.nx += 0.03 * on - 0.12 * toss
      c.ny -= 0.14 * fs * toss
      c.cz += 0.05 * fs * on
      break
    }
    case 'lean': {
      const on = hold(t, 0.1, 1.1, 4.0, 5.2)
      if (input.chairTop && on > 0.0005) {
        const layer = pushLayer(pose, near)
        if (layer) {
          layer.weight = on
          layer.frame = 'world'
          layer.wrist.copy(input.chairTop)
          layer.wrist.y += 0.045 * input.unit
          layer.elbow.set(ps * 0.8, -0.2, -0.6)
          layer.fingers.set(ps * 0.25, -0.28, 0.95)
          layer.palm.set(-ps * 0.1, -1, -0.2)
        }
        if (on > 0.4) pose.hands[near] = 'cup'
      }
      c.hy += 0.06 * ps * on
      c.cz -= 0.07 * ps * on
      c.cx += 0.13 * on
      c.hx += 0.05 * on
      c.nz -= 0.09 * ps * on
      break
    }
    case 'wave': {
      const on = hold(t, 0.05, 0.75, 2.15, 3.0)
      const rock = Math.sin((t - 0.6) * TAU * 1.7) * hold(t, 0.6, 0.9, 1.95, 2.4) * quiet
      placeArm(pose, free, on, 'chest', [0.33 + 0.02 * rock, 1.47, 0.12], [0.45, -1, -0.2], [0.12 + 0.34 * rock, 1, 0.06], [-0.12, 0.02, 1])
      if (on > 0.35) pose.hands[free] = 'open'
      c.nz -= 0.09 * fs * on
      c.cz += 0.03 * fs * on
      break
    }
    case 'hipSway': {
      const on = hold(t, 0, 0.9, 4.0, 5.0) * quiet
      const beat = t * TAU * 0.6
      const answer = Math.sin(beat - 0.65) * on
      c.px += 0.036 * Math.sin(beat) * on
      c.hz += 0.105 * Math.sin(beat) * on
      c.hy += 0.07 * Math.sin(beat - 0.4) * on
      c.cz -= 0.115 * answer
      c.cy -= 0.07 * answer
      c.nz += 0.06 * Math.sin(beat - 1.2) * on
      c.py -= 0.008 * (0.5 - 0.5 * Math.cos(beat * 2)) * on
      break
    }
    case 'cheer': {
      const on = hold(t, 0, 0.5, 1.85, 2.6)
      // Two soft claps: the hands meet at 0.75 and 1.25 s.
      const clap = Math.min(1, Math.exp(-(((t - 0.75) / 0.085) ** 2)) + Math.exp(-(((t - 1.25) / 0.085) ** 2)))
      const apart = 0.095 * (1 - clap)
      for (const index of [0, 1] as const) {
        placeArm(pose, index, on, 'chest', [0.034 + apart, 1.315 - 0.03 * index, 0.262], [0.85, -0.75, -0.15], [-0.05 + apart, 0.74, 0.66], [-1, 0.02, -0.05 + apart])
        if (on > 0.35) pose.hands[index] = 'open'
      }
      c.py -= 0.006 * on + 0.012 * clap * quiet
      c.nx -= 0.07 * on
      c.nz -= 0.06 * ps * on
      break
    }
    case 'eyeRoll': {
      const on = hold(t, 0, 0.65, 1.3, 2.4) * quiet
      const sigh = hold(t, 0.75, 1.25, 1.35, 2.4) * quiet
      c.nx -= 0.16 * on - 0.12 * sigh
      c.ny -= 0.42 * ps * on
      c.nz += 0.08 * ps * on
      c.cx += 0.05 * sigh
      pose.shrug[0] += 0.1 * on - 0.2 * sigh
      pose.shrug[1] += 0.1 * on - 0.2 * sigh
      break
    }
  }
}
