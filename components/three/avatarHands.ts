import type { Bone } from 'three'

/**
 * Procedural hands for the rigged avatars.
 *
 * Rig facts (all six Quaternius models share them):
 *  - Every finger has bones `F1..F4` (the thumb has `Thumb1..3`). `F1` is the
 *    metacarpal (a palm-length bone: bending it bends the whole palm, so it only
 *    gets a little cupping), `F2` is the knuckle (MCP), `F3` the middle joint
 *    (PIP), `F4` the last joint (DIP). Local X flexes (negative = toward the
 *    palm), local Z splays, local Y is a small twist. The left hand mirrors the
 *    Y and Z signs of the right.
 *  - The idle clip used to animate a few finger bones; those tracks are
 *    stripped at load (avatarAssetLoader), so this module owns every finger
 *    bone outright and writes `bind + delta` rotations each frame.
 *
 * Hands are described as blends of named shapes (relaxed, fist, pinch ...). A
 * shape is a vector of joint angles; the blend of the current shape weights is
 * the per-frame target, and every joint runs through its own critically damped
 * spring (pinky lags index, splay is slower than flex) so hands ease between
 * shapes and the fingers curl in a cascade instead of moving as one piece.
 */

const D = Math.PI / 180

export const HAND_SHAPES = [
  'relaxed',
  'flat',
  'open',
  'fist',
  'loose',
  'pinch',
  'grab',
  'card',
  'peek',
  'tap',
  'point',
  'flickCock',
  'flickSnap',
  'cup',
  'middle',
  'rub',
  'clap',
  'chipRest',
  'foldPinch',
  'cig',
  'lighter',
  'lighterStrike',
  'cupFlame',
  'chipHold',
  'drape',
] as const

export type HandShapeId = (typeof HAND_SHAPES)[number]
export const HAND_SHAPE_COUNT = HAND_SHAPES.length
const SHAPE_INDEX = Object.fromEntries(HAND_SHAPES.map((name, index) => [name, index])) as Record<HandShapeId, number>
const RELAXED = SHAPE_INDEX.relaxed

/** Finger order in the joint vector. */
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const
const DOF = 6
const JOINTS = FINGERS.length * DOF

/*
 * Per finger: [cmc, mcp, pip, dip, splay, twist] (degrees, positive = curl;
 * splay positive = spread apart from the middle finger).
 * Thumb: [opposition (toward the palm), rotate, abduct (out from the hand),
 * mcp flex, ip flex, mcp adduct].
 */
type FingerDof = readonly [number, number, number, number, number, number]
const F = (cmc: number, mcp: number, pip: number, dip: number, splay = 0, twist = 0): FingerDof => [cmc, mcp, pip, dip, splay, twist]

function shape(thumb: FingerDof, index: FingerDof, middle: FingerDof, ring: FingerDof, pinky: FingerDof): Float32Array {
  const out = new Float32Array(JOINTS)
  ;[thumb, index, middle, ring, pinky].forEach((finger, f) => {
    finger.forEach((value, k) => { out[f * DOF + k] = value * D })
  })
  return out
}

const SHAPE_TABLE: Record<HandShapeId, Float32Array> = {
  // A resting hand: gently curled, curl growing from index to pinky, thumb alongside.
  // (Round 11b: deeper middle-joint bends, a real cascade to the pinky and the thumb turned in
  // toward the index; the old set read as straight, stiff fingers at table distance.)
  // (Hands round, close crops at the rail: 24 to 42 degrees at the knuckles stood the fingers straight
  // down off the crown of the rail like a claw. Less at the knuckle, the same soft bend further out:
  // the hand drapes over the padding.)
  // (People round 2, close up in play: they still hung off the crown like hooks, tips well below it. Longer
  // now, and closer together.)
  relaxed: shape(F(20, 10, -14, 16, 18), F(0, 7, 23, 11, 2), F(0, 10, 28, 13, 0), F(1, 14, 32, 15, 1), F(1, 19, 35, 17, 3)),
  // A hand left lying on the table, over the cards or beside them: long easy fingers that come down onto it.
  drape: shape(F(2, 4, -10, 4, 6), F(0, 7, 16, 8, 2), F(0, 9, 18, 9, 0), F(0, 11, 21, 10, 0), F(1, 14, 24, 12, 2)),
  // (Round 11: a hand flat on the felt is never dead straight: a few degrees at each finger
  // joint, a little more toward the pinky, so it lies like a hand and not a board.)
  flat: shape(F(6, 0, -18, 4, 4), F(0, -3, 6, 3, 0), F(0, -3, 7, 3, 0), F(0, -2, 8, 4, 0), F(0, -1, 9, 5, 1)),
  open: shape(F(0, 0, 10, 0, -4), F(0, -6, -2, 0, 7), F(0, -6, -2, 0, 2), F(0, -6, -2, 0, 5), F(0, -6, -2, 0, 10)),
  // (Round 11: the thumb wraps across the outside of the index and middle fingers, not beside them.)
  fist: shape(F(24, 2, -52, 60, 48), F(0, 86, 106, 62, 0), F(0, 86, 108, 62, 0), F(4, 88, 106, 60, 0), F(8, 86, 100, 55, 0)),
  loose: shape(F(30, 10, -40, 40, 40), F(0, 55, 70, 35, 2), F(0, 62, 80, 40, 0), F(3, 68, 85, 42, 0), F(6, 72, 88, 44, 2)),
  // Chip pinch: thumb tip meets index tip, the rest curled out of the way.
  pinch: shape(F(22, 28, -28, 10, 1), F(0, 51, 25, 19, 0), F(0, 55, 65, 30, 0), F(2, 62, 72, 35, 0), F(4, 68, 78, 38, 0)),
  // Claw round a stack of chips.
  // (Round 11b: fingers wrap the chips' edge, the thumb opposes from the near side.)
  grab: shape(F(40, 18, -12, 26, 26), F(0, 44, 62, 30, 2), F(0, 48, 68, 34, 0), F(2, 54, 72, 36, 2), F(4, 60, 76, 38, 4)),
  // Holding a card edge: thumb under, fingers curved over the top.
  card: shape(F(30, 18, -18, 22, 22), F(0, 30, 36, 16, 3), F(0, 36, 44, 20, 0), F(2, 46, 56, 26, 2), F(4, 54, 62, 30, 4)),
  peek: shape(F(32, 18, -16, 22, 20), F(0, 22, 30, 14, 4), F(0, 28, 38, 18, 1), F(2, 38, 46, 20, 3), F(4, 46, 52, 24, 5)),
  // Two-finger tap on the felt: index and middle out, the rest tucked.
  tap: shape(F(30, 16, -26, 24, 26), F(0, 24, 20, 8, 2), F(0, 26, 24, 10, 0), F(2, 84, 98, 55, 0), F(4, 84, 95, 52, 0)),
  point: shape(F(15, 10, 4, 10, 6), F(0, 2, 0, 0, 4), F(0, 86, 106, 60, 0), F(4, 88, 106, 60, 0), F(8, 86, 100, 55, 0)),
  flickCock: shape(F(38, 20, -8, 22, 20), F(0, 72, 108, 30, 0), F(0, 62, 80, 40, 0), F(3, 68, 85, 42, 0), F(6, 72, 88, 44, 2)),
  flickSnap: shape(F(30, 20, 0, 14, 8), F(0, -4, 0, 0, 2), F(0, 62, 80, 40, 0), F(3, 68, 85, 42, 0), F(6, 72, 88, 44, 2)),
  // Round a glass.
  cup: shape(F(44, 12, -26, 22, 20), F(0, 50, 52, 26, 4), F(0, 54, 60, 30, 1), F(2, 58, 66, 32, 3), F(4, 62, 70, 34, 5)),
  // Flick-off: middle finger up, the rest folded, thumb over them.
  middle: shape(F(15, 10, -50, 55, 55), F(0, 84, 105, 60, 0), F(0, -4, 0, 0, 0), F(4, 88, 106, 60, 0), F(8, 86, 100, 55, 0)),
  // Fingertips resting on the temple or head.
  rub: shape(F(10, 6, -18, 8, 8), F(0, 14, 16, 6, 8), F(0, 16, 20, 8, 3), F(0, 22, 26, 10, 6), F(0, 28, 30, 12, 10)),
  clap: shape(F(4, 0, -14, 4, 4), F(0, 8, 8, 4, 0), F(0, 8, 8, 4, 0), F(0, 10, 10, 5, 0), F(0, 12, 12, 6, 1)),
  // Fingers draped over a chip stack: relaxed but a little more spread.
  chipRest: shape(F(26, 12, -18, 20, 22), F(0, 32, 46, 22, 4), F(0, 38, 54, 26, 1), F(2, 44, 60, 28, 3), F(4, 50, 64, 30, 6)),
  // (Round 12) Picking up the two cards to fold: index and middle lie almost flat on top of the
  // cards, the thumb opposed and tucked under the near edge, ring and pinky curled out of the way.
  foldPinch: shape(F(46, 26, 8, 14, 6), F(0, 26, 18, 8, 2), F(0, 30, 24, 12, 0), F(2, 52, 62, 30, 2), F(4, 60, 70, 34, 4)),
  // (Smoke, avatarSmoke.ts) A cigarette pinched between the index and middle fingers: those two lie
  // nearly straight and pressed together, ring and pinky curl loosely out of the way, thumb easy.
  cig: shape(F(30, 14, -18, 22, 20), F(0, 12, 20, 10, -3), F(0, 15, 24, 12, 0), F(2, 46, 60, 30, 2), F(4, 56, 66, 34, 4)),
  // A lighter in the fist, lid side up: the fingers wrap the case, the thumb stands over the wheel...
  lighter: shape(F(16, 8, -8, 8, 4), F(0, 60, 76, 40, 0), F(0, 68, 84, 42, 0), F(3, 74, 88, 44, 0), F(6, 76, 90, 44, 0)),
  // ...and rolls down across it to strike.
  lighterStrike: shape(F(30, 10, -34, 44, 38), F(0, 60, 76, 40, 0), F(0, 68, 84, 42, 0), F(3, 74, 88, 44, 0), F(6, 76, 90, 44, 0)),
  // The other hand cupped round the flame: fingers together in one shallow curve.
  cupFlame: shape(F(24, 12, -16, 18, 14), F(0, 26, 34, 18, -3), F(0, 30, 38, 20, 0), F(1, 34, 40, 21, -2), F(2, 38, 44, 22, -3)),
  // A short stack held from above: the fingers over the far rim, the thumb down the near one.
  chipHold: shape(F(18, 6, 14, 14, 10), F(0, 26, 46, 22, 5), F(0, 26, 48, 24, 0), F(1, 30, 52, 26, 3), F(2, 38, 56, 28, 6)),
}

/** Legacy 0..1 curl: 0 = the relaxed hand, ~0.55 = a loose fist, 1 = a tight fist. */
const CURL_TARGETS = [SHAPE_TABLE.relaxed, SHAPE_TABLE.loose, SHAPE_TABLE.fist]
const CURL_KNEE = 0.55

/** Per-finger speed (the pinky trails the index) and per-joint speed. */
const FINGER_SPEED = [0.9, 1, 0.95, 0.88, 0.8] as const
const DOF_SPEED = [0.8, 1, 1, 0.9, 0.55, 0.45] as const
const BASE_OMEGA = 19

/** Joint limits (radians) for [cmc, mcp, pip, dip]. */
const FLEX_MIN = [-0.15, -0.55, -0.15, -0.3] as const
const FLEX_MAX = [0.7, 1.66, 1.95, 1.4] as const

export interface HandTarget {
  /** Shape weights (always sums to 1; the relaxed hand absorbs the remainder). */
  weights: Float32Array
  /** Legacy 0..1 curl layered on the relaxed part of the hand. */
  curl: number
  /** Extra finger spread (0..1). */
  spread: number
  /** Multiplies the spring speed (snaps for flicks, slow for lazy hands). */
  speed: number
  /** Fingers drumming on the table, index first (0..1). */
  drum: number
}

export function createHandTarget(): HandTarget {
  const target: HandTarget = { weights: new Float32Array(HAND_SHAPE_COUNT), curl: 0, spread: 0, speed: 1, drum: 0 }
  resetHandTarget(target)
  return target
}

export function resetHandTarget(target: HandTarget, curl = 0) {
  target.weights.fill(0)
  target.weights[RELAXED] = 1
  target.curl = curl
  target.spread = 0
  target.speed = 1
  target.drum = 0
}

/** Crossfades toward a shape: `weight` 0 keeps the current mix, 1 replaces it. */
export function blendHandShape(target: HandTarget, id: HandShapeId, weight: number) {
  const w = weight < 0 ? 0 : weight > 1 ? 1 : weight
  if (w <= 0) return
  const weights = target.weights
  for (let index = 0; index < HAND_SHAPE_COUNT; index += 1) weights[index]! *= 1 - w
  weights[SHAPE_INDEX[id]]! += w
  // The legacy curl belongs to the relaxed part only.
}

export function copyHandTarget(from: HandTarget, to: HandTarget) {
  to.weights.set(from.weights)
  to.curl = from.curl
  to.spread = from.spread
  to.speed = from.speed
  to.drum = from.drum
}

interface FingerRig {
  bones: Array<Bone | undefined>
  base: Float32Array
}

export interface HandRig {
  fingers: FingerRig[]
}

const rigCache = new WeakMap<object, { R: HandRig | null; L: HandRig | null }>()

function buildHandRig(bones: ReadonlyMap<string, Bone>, side: 'R' | 'L'): HandRig | null {
  if (!bones.get(`Index2${side}`) || !bones.get(`Thumb2${side}`)) return null
  const fingers: FingerRig[] = FINGERS.map(name => {
    const count = name === 'Thumb' ? 3 : 4
    const list: Array<Bone | undefined> = []
    const base = new Float32Array(4 * 3)
    for (let joint = 1; joint <= count; joint += 1) {
      const bone = bones.get(`${name}${joint}${side}`)
      list.push(bone)
      if (bone) {
        base[(joint - 1) * 3] = bone.rotation.x
        base[(joint - 1) * 3 + 1] = bone.rotation.y
        base[(joint - 1) * 3 + 2] = bone.rotation.z
      }
    }
    return { bones: list, base }
  })
  return { fingers }
}

export function getHandRig(bones: ReadonlyMap<string, Bone>): { R: HandRig | null; L: HandRig | null } {
  let rigs = rigCache.get(bones)
  if (!rigs) {
    rigs = { R: buildHandRig(bones, 'R'), L: buildHandRig(bones, 'L') }
    rigCache.set(bones, rigs)
  }
  return rigs
}

/** Puts every finger bone back on its bind rotation (so the arm solve sees a neutral hand). */
export function neutralizeHand(rig: HandRig | null) {
  if (!rig) return
  for (const finger of rig.fingers) {
    for (let joint = 0; joint < finger.bones.length; joint += 1) {
      const bone = finger.bones[joint]
      if (bone) bone.rotation.set(finger.base[joint * 3]!, finger.base[joint * 3 + 1]!, finger.base[joint * 3 + 2]!)
    }
  }
}

interface HandSpring {
  pos: Float32Array
  vel: Float32Array
  goal: Float32Array
  /** Idle half-rate: time owed since the last update, and whether this frame is skipped. */
  owed: number
  skip: boolean
  /** Fastest joint (rad/s) at the last update. */
  speed: number
  /** This person's own resting finger set (radians, added to the relaxed part): no two hands curl alike. */
  bias: Float32Array
}

/**
 * A person's own finger set (Round 10): each finger rests a few degrees more or less curled and
 * spread than the shape table, fixed per hand (seeded), so seven players at rest never show the
 * same cloned hand. Small on purpose: up to about 7 degrees at the knuckle.
 */
export function fingerBias(seed: number, salt: number): Float32Array {
  const bias = new Float32Array(JOINTS)
  let h = Math.floor((seed * 0.999 + salt * 0.137) * 2147483646) + 1
  const rnd = () => {
    h = (h * 16807) % 2147483647
    return h / 2147483647 - 0.5
  }
  for (let f = 0; f < FINGERS.length; f += 1) {
    const o = f * DOF
    if (f === 0) {
      bias[o] = 0.1 * rnd()
      bias[o + 3] = 0.12 * rnd()
      continue
    }
    // The outer fingers vary most; neighbours share a little of each other's curl.
    const reach = f === 1 ? 0.8 : 1
    bias[o + 1] = 0.24 * reach * rnd()
    bias[o + 2] = 0.22 * reach * rnd()
    bias[o + 3] = 0.12 * rnd()
    bias[o + 4] = 0.07 * rnd()
  }
  return bias
}

function createHandSpring(bias: Float32Array = new Float32Array(JOINTS)): HandSpring {
  const spring = { pos: new Float32Array(JOINTS), vel: new Float32Array(JOINTS), goal: new Float32Array(JOINTS), owed: 0, skip: false, speed: 0, bias }
  spring.pos.set(SHAPE_TABLE.relaxed)
  return spring
}

export interface AvatarHandsState {
  R: HandSpring
  L: HandSpring
  initialized: boolean
  /** Which finger is drumming / thumb rubbing, and when. */
  fidgetAt: number
  fidgetFinger: number
  fidgetHand: 0 | 1
}

export function createAvatarHandsState(seed = 0): AvatarHandsState {
  const state: AvatarHandsState = { R: createHandSpring(fingerBias(seed, 1)), L: createHandSpring(fingerBias(seed, 2)), initialized: false, fidgetAt: 3, fidgetFinger: 1, fidgetHand: 0 }
  // Stagger the idle half-rate: odd players and the left hand start on the other frame.
  state.R.skip = seed >= 0.5
  state.L.skip = seed < 0.5
  return state
}

/** Dev override for shape review: window.__handDebug = { R: 'fist', L: 'pinch' }. */
function debugShape(side: 'R' | 'L'): HandShapeId | null {
  if (process.env.NODE_ENV === 'production') return null
  const debug = (globalThis as { __handDebug?: Partial<Record<'R' | 'L', string>> }).__handDebug
  const name = debug?.[side]
  return name && name in SHAPE_INDEX ? (name as HandShapeId) : null
}

export interface HandLab {
  /** Hands held out in front of the chest (seat units) for close-up review. */
  sep?: number
  forward?: number
  up?: number
  /** Hand frame [yawIn, pitch, rollIn] and wrist offset [flex, roll, dev]. */
  frame?: [number, number, number]
  wrist?: [number, number, number]
}

/** Dev override for close-ups: window.__handLab = { forward: 0.5, frame: [0, 0, 0] }. */
export function getHandLab(): HandLab | null {
  if (process.env.NODE_ENV === 'production') return null
  return (globalThis as { __handLab?: HandLab }).__handLab ?? null
}

/** Legacy curl: the relaxed hand tightening through a loose fist to a full fist. */
function curlAdd(goal: Float32Array, curl: number, weight: number) {
  if (curl <= 0.001 || weight <= 0.001) return
  const c = curl > 1 ? 1 : curl
  const lower = c <= CURL_KNEE
  const from = lower ? CURL_TARGETS[0]! : CURL_TARGETS[1]!
  const to = lower ? CURL_TARGETS[1]! : CURL_TARGETS[2]!
  const t = lower ? c / CURL_KNEE : (c - CURL_KNEE) / (1 - CURL_KNEE)
  const relaxed = CURL_TARGETS[0]!
  for (let index = 0; index < JOINTS; index += 1) {
    const value = from[index]! + (to[index]! - from[index]!) * t
    goal[index]! += (value - relaxed[index]!) * weight
  }
}

const IDLE_FREQ = [0.53, 0.71, 0.63, 0.83, 0.97] as const

function updateOneHand(
  spring: HandSpring,
  target: HandTarget,
  debug: HandShapeId | null,
  dt: number,
  time: number,
  phase: number,
  idle: number,
  snap: boolean
) {
  const { goal, pos, vel } = spring
  goal.fill(0)
  const weights = target.weights
  const vector = process.env.NODE_ENV === 'production' ? undefined : (globalThis as { __handDebugVector?: ArrayLike<number> }).__handDebugVector
  if (vector && vector.length >= JOINTS) {
    // Dev: a raw joint vector (degrees-free radians, see SHAPE_TABLE layout) for shape tuning.
    for (let index = 0; index < JOINTS; index += 1) goal[index] = vector[index]!
  } else if (debug) {
    goal.set(SHAPE_TABLE[debug])
    // Dev: window.__handDebugPatch = { 3: 0.5 } overrides single joints (radians) on the debug shape.
    const patch = process.env.NODE_ENV === 'production' ? undefined : (globalThis as { __handDebugPatch?: Record<string, number> }).__handDebugPatch
    if (patch) for (const key of Object.keys(patch)) goal[Number(key)] = patch[key]!
  } else {
    for (let shapeIndex = 0; shapeIndex < HAND_SHAPE_COUNT; shapeIndex += 1) {
      const w = weights[shapeIndex]!
      if (w < 0.002) continue
      const source = SHAPE_TABLE[HAND_SHAPES[shapeIndex]!]
      for (let index = 0; index < JOINTS; index += 1) goal[index]! += source[index]! * w
    }
    curlAdd(goal, target.curl, weights[RELAXED]!)
    // This person's own finger set, on the resting shapes only (gestures keep their exact shape).
    const own = weights[RELAXED]! + weights[SHAPE_INDEX.chipRest]! + 0.6 * weights[SHAPE_INDEX.loose]! + 0.5 * weights[SHAPE_INDEX.card]! + 0.5 * weights[SHAPE_INDEX.peek]!
    if (own > 0.002) {
      const bias = spring.bias
      for (let index = 0; index < JOINTS; index += 1) goal[index]! += bias[index]! * own
    }
  }
  // Spread: fingers fan out.
  if (target.spread > 0.001) {
    for (let f = 1; f < FINGERS.length; f += 1) goal[f * DOF + 4]! += target.spread * (f === 1 ? 0.22 : f === 2 ? 0.06 : f === 3 ? 0.16 : 0.28)
  }
  // Drumming: a ripple of taps running index to pinky.
  if (target.drum > 0.002) {
    for (let f = 1; f < FINGERS.length; f += 1) {
      const s = Math.sin(time * 12.5 - (f - 1) * 0.85 + phase)
      const tap = s > 0 ? s * Math.sqrt(s) : 0
      goal[f * DOF + 1]! += target.drum * 0.26 * tap
      goal[f * DOF + 2]! += target.drum * 0.2 * tap
    }
  }
  // Idle life: every finger drifts on its own slow cycle, mostly while relaxed.
  const lively = idle * (weights[RELAXED]! + 0.4 * weights[SHAPE_INDEX.chipRest]! + 0.25 * weights[SHAPE_INDEX.loose]!)
  if (lively > 0.002 && !debug && !vector) {
    for (let f = 0; f < FINGERS.length; f += 1) {
      const wave = Math.sin(time * IDLE_FREQ[f]! + phase + f * 1.7)
      const wave2 = Math.sin(time * IDLE_FREQ[f]! * 2.3 + phase * 1.9 + f)
      const base = f * DOF
      if (f === 0) {
        goal[base + 0]! += lively * (0.06 * wave + 0.02 * wave2)
        goal[base + 3]! += lively * 0.05 * wave2
      } else {
        goal[base + 1]! += lively * (0.05 * wave + 0.02 * wave2)
        goal[base + 2]! += lively * 0.06 * wave
        goal[base + 4]! += lively * 0.03 * wave2
      }
    }
  }
  // Springs: pinky lags index, splay and twist are slower than flexion.
  const speed = target.speed
  let fastest = 0
  for (let f = 0; f < FINGERS.length; f += 1) {
    for (let k = 0; k < DOF; k += 1) {
      const index = f * DOF + k
      if (snap || vector) {
        pos[index] = goal[index]!
        vel[index] = 0
        continue
      }
      const omega = BASE_OMEGA * FINGER_SPEED[f]! * DOF_SPEED[k]! * speed
      const y = pos[index]! - goal[index]!
      const e = Math.exp(-omega * dt)
      const t = vel[index]! + omega * y
      pos[index] = goal[index]! + (y + t * dt) * e
      vel[index] = (vel[index]! - omega * t * dt) * e
      if (!Number.isFinite(pos[index]!)) {
        pos[index] = goal[index]!
        vel[index] = 0
      }
      const v = vel[index]! < 0 ? -vel[index]! : vel[index]!
      if (v > fastest) fastest = v
    }
  }
  spring.speed = fastest
}

/**
 * A resting hand (relaxed shape, no drumming, fingers barely moving) only
 * drifts on slow idle cycles, so it is updated every other frame with the
 * time owed (the springs are closed-form, so a double step lands exactly
 * where two single steps would). Anything livelier runs every frame.
 */
function isLazyHand(spring: HandSpring, target: HandTarget) {
  return target.weights[RELAXED]! > 0.97 && target.drum < 0.01 && target.spread < 0.01 &&
    target.speed <= 1 && target.curl < 0.3 && spring.speed < 0.8
}

function clampFlex(value: number, joint: number) {
  return value < FLEX_MIN[joint]! ? FLEX_MIN[joint]! : value > FLEX_MAX[joint]! ? FLEX_MAX[joint]! : value
}

/** Writes the sprung joint vector onto the finger bones (bind + delta). */
function writeHand(rig: HandRig, spring: HandSpring, mirror: 1 | -1) {
  const v = spring.pos
  for (let f = 0; f < FINGERS.length; f += 1) {
    const finger = rig.fingers[f]!
    const b = finger.bones
    const base = finger.base
    const o = f * DOF
    if (f === 0) {
      const t1 = b[0]
      const t2 = b[1]
      const t3 = b[2]
      if (t1) t1.rotation.set(base[0]! - v[o]!, base[1]! - v[o + 1]! * mirror, base[2]! + v[o + 2]! * mirror)
      if (t2) t2.rotation.set(base[3]! - clampFlex(v[o + 3]!, 1), base[4]!, base[5]! + v[o + 5]! * mirror)
      if (t3) t3.rotation.set(base[6]! - clampFlex(v[o + 4]!, 3), base[7]!, base[8]!)
      continue
    }
    // Splay direction: the index and middle fingers spread toward the thumb, the
    // ring and pinky away from it (right-hand +Z is toward the thumb).
    const splaySign = f <= 2 ? 1 : -1
    const c1 = b[0]
    const c2 = b[1]
    const c3 = b[2]
    const c4 = b[3]
    if (c1) c1.rotation.set(base[0]! - clampFlex(v[o]!, 0), base[1]!, base[2]!)
    if (c2) c2.rotation.set(base[3]! - clampFlex(v[o + 1]!, 1), base[4]! + v[o + 5]! * mirror, base[5]! + v[o + 4]! * splaySign * mirror)
    if (c3) c3.rotation.set(base[6]! - clampFlex(v[o + 2]!, 2), base[7]!, base[8]!)
    if (c4) c4.rotation.set(base[9]! - clampFlex(v[o + 3]!, 3), base[10]!, base[11]!)
  }
}

export interface AvatarHandsInput {
  time: number
  delta: number
  reducedMotion: boolean
  /** 0..1 how much idle finger life to add (seeded by player). */
  idle?: number
  seed: number
}

/**
 * Advances both hands' springs toward their targets and writes the finger
 * bones. Call after the arms have been solved (the wrists are final by then).
 */
export function updateAvatarHands(
  state: AvatarHandsState,
  bones: ReadonlyMap<string, Bone>,
  targetR: HandTarget,
  targetL: HandTarget,
  input: AvatarHandsInput
) {
  const profile = process.env.NODE_ENV !== 'production' ? (globalThis as { __animProf?: Record<string, number> }).__animProf : undefined
  const started = profile ? performance.now() : 0
  updateAvatarHandsInner(state, bones, targetR, targetL, input)
  if (profile) profile.hands = (profile.hands ?? 0) + performance.now() - started
}

function updateAvatarHandsInner(
  state: AvatarHandsState,
  bones: ReadonlyMap<string, Bone>,
  targetR: HandTarget,
  targetL: HandTarget,
  input: AvatarHandsInput
) {
  const rigs = getHandRig(bones)
  const dt = Math.min(0.05, Math.max(0.0001, input.delta))
  const snap = input.reducedMotion || !state.initialized
  const idle = input.reducedMotion ? 0 : input.idle ?? 1
  const phase = input.seed * 40
  // (dev A/B switch: window.__handsFullRate = true updates every hand every frame)
  const fullRate = process.env.NODE_ENV !== 'production' && Boolean((globalThis as { __handsFullRate?: boolean }).__handsFullRate)
  for (let side = 0; side < 2; side += 1) {
    const spring = side === 0 ? state.R : state.L
    const target = side === 0 ? targetR : targetL
    const debug = debugShape(side === 0 ? 'R' : 'L')
    const rig = side === 0 ? rigs.R : rigs.L
    const lazy = !snap && !debug && !fullRate && isLazyHand(spring, target)
    spring.owed += dt
    if (lazy && spring.skip) {
      spring.skip = false
      continue
    }
    // Seats (and the two hands) take turns on the skipped frames, never all at once.
    spring.skip = lazy
    const step = Math.min(0.1, spring.owed)
    spring.owed = 0
    updateOneHand(spring, target, debug, step, input.time, side === 0 ? phase : phase + 2.3, idle, snap)
    if (rig) writeHand(rig, spring, side === 0 ? 1 : -1)
  }
  state.initialized = true
}
