import * as THREE from 'three'
import {
  createSeatSmokeRig,
  disposeSeatSmokeRig,
  emitSmokePuff,
  SMOKE_LIGHTER_WICK,
  SMOKE_TUNE,
  type SeatSmokeRig,
  type SmokeTable,
} from './avatarSmoke'
import {
  getHeroHandsBusy,
  getHeroHandSite,
  getHeroHandSiteFrame,
  type FirstPersonHands,
  type HandOverride,
} from './firstPersonHands'
import type { HandPose } from './firstPersonHandPose'

/**
 * The local player's own win smoke, seen first-person.
 *
 * After the win reaction the left hand dips below the view and comes back up with a cigarette
 * between the index and middle fingers; the right hand brings a lighter to it, the flame lights
 * the tip, the lighter goes away, the cigarette goes down to the mouth (just under the view) for
 * a drag, comes away, and a soft puff of smoke drifts up past the view. Then the hand takes the
 * cigarette away below the view again. About six seconds.
 *
 * The camera never moves: only the hands (through FirstPersonHands.override), the two props and
 * the shared smoke sprites do. Props appear and vanish only while their hand is below the view.
 * Reduced motion: nothing happens at all.
 */

/** Live-tunable (dev: window.__fpSmokeTune). Poses are HandPose fields: x, y NDC, depth, angles rad. */
export const FP_SMOKE_TUNE = {
  /** Below the view: where a hand picks up and puts away its prop. */
  downL: { x: -0.44, y: -1.7, depth: 0.58, pitch: 0.35, yaw: 0.32, roll: -0.35, tilt: 0.08 },
  /** Cigarette held up to be lit: forearm from bottom-left, cigarette tip angled up-right toward the lighter. */
  lightL: { x: -0.35, y: -0.74, depth: 0.58, pitch: 0.36, yaw: 0.48, roll: 0.42, tilt: 0.16 },
  /** At the mouth: wrist turns palm-toward-mouth (filter toward lips, lit tip outward), forearm from bottom-left. */
  mouthL: { x: -0.2, y: -0.98, depth: 0.42, pitch: 0.72, yaw: 0.48, roll: -1.95, tilt: 0.16 },
  /** Held away casually after the drag, relaxed to the left. */
  awayL: { x: -0.38, y: -0.66, depth: 0.58, pitch: 0.52, yaw: 0.32, roll: -1.05, tilt: 0.1 },
  downR: { x: 0.46, y: -1.7, depth: 0.56, pitch: 0.35, yaw: 0.28, roll: -1.15, tilt: 0.06 },
  /** Lighter in a natural thumb-up fist from bottom-right, clear of the left hand (fine-aligned by `fix`). */
  flameR: { x: 0.14, y: -0.76, depth: 0.6, pitch: 0.32, yaw: 0.5, roll: -1.28, tilt: 0.12 },
  /** Cigarette: which way along the 'between' frame's Y the lit end points, and how far the filter tip is from the fingers (in cigarette lengths). */
  cigFlip: 1,
  /** Slight natural lean of the cigarette between the fingers. */
  cigLean: 0.08,
  cigGrip: 0.36,
  /** Cigarette length as a share of the palm-to-index-tip distance. */
  cigSize: 0.62,
  /** Lighter in the thumb-up fist: up toward the thumb/index side (-X in palm frame), seated cleanly in the curled fingers. */
  lighterUp: [-1, 0.18, -0.15] as [number, number, number],
  lighterAt: [-0.22, -0.32, -0.72] as [number, number, number],
  /** The lighter turned about its own up axis (rad): the open lid away from the cigarette. */
  lighterTurn: -Math.PI * 0.35,
  /** Wick this far under the tip (cigarette lengths). */
  flameGap: 0.08,
  /** ...and this far to the lighter hand's side of it, so the lighter does not hide the cigarette. */
  flameSide: 0.28,
  exhaleFrom: [0, -0.24, -0.3] as [number, number, number],
  exhaleDir: [0, 0.3, -1] as [number, number, number],
  puffAlpha: 0.12,
  wispAlpha: 0.14,
}

/** Whole sequence, seconds. */
export const FP_SMOKE_SECONDS = 6
/** The hero's win reaction owns the hands this long first. */
export const FP_SMOKE_AFTER_WIN = 3.4
const L_LEAVE = 5.2
const R_LEAVE = 2.05

export interface FirstPersonSmokeFrame {
  /** Override weights for the left (cigarette) and right (lighter) hand. */
  left: number
  right: number
  /** Left hand: how far toward each pose, applied in order down -> light -> mouth -> away -> down. */
  toLight: number
  toMouth: number
  toAway: number
  leaveL: number
  /** Right hand: down -> flame -> down. */
  toFlame: number
  leaveR: number
  cig: boolean
  lighter: boolean
  flame: number
  lit: boolean
  /** Ember heat 0..1 (flares while lighting and on the drag). */
  glow: number
  exhale: boolean
  done: boolean
}

function seg(t: number, a: number, b: number) {
  const u = t <= a ? 0 : t >= b ? 1 : (t - a) / (b - a)
  return u * u * (3 - 2 * u)
}

/**
 * The whole sequence as a pure function of its clock. `abortAt` (seconds on the same clock, or
 * Infinity) sends both hands down early: the game needs them.
 */
export function firstPersonSmokeFrame(t: number, abortAt: number, out: FirstPersonSmokeFrame): FirstPersonSmokeFrame {
  const leaveL = Math.min(L_LEAVE, abortAt)
  const leaveR = Math.min(R_LEAVE, abortAt)
  out.left = seg(t, 0, 0.35) * (1 - seg(t, leaveL + 0.45, leaveL + 0.8))
  out.right = seg(t, 0.15, 0.5) * (1 - seg(t, leaveR + 0.5, leaveR + 0.85))
  out.toLight = seg(t, 0.45, 0.95)
  out.toMouth = seg(t, 2.3, 2.9)
  out.toAway = seg(t, 3.7, 4.2)
  out.leaveL = seg(t, leaveL, leaveL + 0.45)
  out.toFlame = seg(t, 0.6, 1.05)
  out.leaveR = seg(t, leaveR, leaveR + 0.45)
  out.cig = t >= 0.4 && t < leaveL + 0.45
  out.lighter = t >= 0.55 && t < leaveR + 0.45
  out.flame = seg(t, 1.25, 1.33) * (1 - seg(t, 1.95, 2.05)) * (1 - seg(t, leaveR, leaveR + 0.1))
  out.lit = t >= 1.45
  const lighting = seg(t, 1.45, 1.65) * (1 - seg(t, 1.9, 2.2))
  const drag = seg(t, 2.9, 3.1) * (1 - seg(t, 3.5, 3.8))
  out.glow = out.lit ? Math.max(lighting, drag) * (1 - out.leaveL) : 0
  out.exhale = t >= 4.05 && t < 4.95 && abortAt > 4.05
  out.done = t >= leaveL + 0.8
  return out
}

type PoseKeys = 'x' | 'y' | 'depth' | 'pitch' | 'yaw' | 'roll' | 'tilt'
const POSE_KEYS: PoseKeys[] = ['x', 'y', 'depth', 'pitch', 'yaw', 'roll', 'tilt']
type Key = Record<PoseKeys, number>

function mixPose(out: Key, a: Key, b: Key, t: number) {
  for (const key of POSE_KEYS) out[key] = a[key] + (b[key] - a[key]) * t
}

export interface FirstPersonSmoke {
  rig: SeatSmokeRig
  /** Sequence clock start (room time), or -1 when idle. */
  startedAt: number
  abortAt: number
  /** Start no earlier than this (room time); Infinity when no win is waiting. */
  dueAt: number
  seenWin: number
  frame: FirstPersonSmokeFrame
  left: HandOverride
  right: HandOverride
  poseL: Key
  poseR: Key
  /** Measured correction of the lighter hand (x, y NDC; depth) so the flame meets the tip. */
  fix: [number, number, number]
  /** World units per cigarette-model unit (from the size of the drawn hand). */
  scale: number
  wispOwed: number
  puffOwed: number
  random: () => number
}

function zeroKey(): Key {
  return { x: 0, y: 0, depth: 0.5, pitch: 0, yaw: 0, roll: 0, tilt: 0 }
}

export function createFirstPersonSmoke(table: SmokeTable, hands: FirstPersonHands): FirstPersonSmoke {
  const rig = createSeatSmokeRig(table)
  // Only the cigarette and the lighter: no ashtray, pack or butts in the first-person view.
  rig.tray.visible = false
  rig.pack.visible = false
  rig.cig.visible = false
  rig.lighter.visible = false
  rig.group.visible = false
  rig.group.renderOrder = 10
  // In the hero's own hand the halos are close up: drawn on every tier (seat rigs drop them low down).
  rig.emberGlow.layers.set(0)
  rig.flameGlow.layers.set(0)
  hands.root.add(rig.group)
  let seed = 0x9e3779b9
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    rig,
    startedAt: -1,
    abortAt: Number.POSITIVE_INFINITY,
    dueAt: Number.POSITIVE_INFINITY,
    seenWin: -1,
    frame: firstPersonSmokeFrame(-1, Number.POSITIVE_INFINITY, {} as FirstPersonSmokeFrame),
    left: { weight: 0, pose: {}, shape: 'smoke' },
    right: { weight: 0, pose: {}, shape: 'lighter' },
    poseL: zeroKey(),
    poseR: zeroKey(),
    fix: [0, 0, 0],
    scale: 0,
    wispOwed: 0,
    puffOwed: 0,
    random,
  }
}

export function disposeFirstPersonSmoke(smoke: FirstPersonSmoke | null | undefined) {
  if (!smoke) return
  disposeSeatSmokeRig(smoke.rig)
}

export interface FirstPersonSmokeInput {
  time: number
  delta: number
  reducedMotion: boolean
  /** Dev review: start now. */
  force?: boolean
}

const keyA = zeroKey()

/**
 * Call BEFORE updateHeroHands: decides whether the sequence runs and sets hands.override.
 * Returns true while it holds the hands.
 */
export function stepFirstPersonSmoke(smoke: FirstPersonSmoke, hands: FirstPersonHands, input: FirstPersonSmokeInput): boolean {
  const T = FP_SMOKE_TUNE
  if (process.env.NODE_ENV !== 'production') {
    // Dev review: window.__fpSmokeTune = { ...overrides }.
    const tune = (globalThis as { __fpSmokeTune?: Partial<typeof FP_SMOKE_TUNE> }).__fpSmokeTune
    if (tune) Object.assign(T, tune)
  }
  const { time } = input
  const busy = getHeroHandsBusy(hands)
  // A new win: light up once the win reaction is over.
  if (hands.winnerSince >= 0 && hands.winnerSince !== smoke.seenWin) {
    smoke.seenWin = hands.winnerSince
    if (smoke.startedAt < 0) smoke.dueAt = hands.winnerSince + FP_SMOKE_AFTER_WIN
  }
  if (hands.winnerSince < 0) smoke.seenWin = -1
  if (smoke.startedAt < 0) {
    const due = time >= smoke.dueAt
    if (due && time > smoke.dueAt + 40) smoke.dueAt = Number.POSITIVE_INFINITY
    else if ((due || input.force) && !input.reducedMotion && ((!busy.left && !busy.right) || input.force)) {
      smoke.startedAt = time
      smoke.abortAt = Number.POSITIVE_INFINITY
      smoke.dueAt = Number.POSITIVE_INFINITY
      smoke.wispOwed = 0
      smoke.puffOwed = 0
    }
  }
  if (smoke.startedAt < 0) {
    if (hands.override.left === smoke.left) hands.override.left = null
    if (hands.override.right === smoke.right) hands.override.right = null
    smoke.frame.done = true
    smoke.frame.cig = false
    smoke.frame.lighter = false
    return false
  }
  const t = time - smoke.startedAt
  // The game needs a hand (or motion was just turned down): both go down now.
  if (smoke.abortAt === Number.POSITIVE_INFINITY && !input.force && (input.reducedMotion || ((busy.left || busy.right) && t > 0.4))) smoke.abortAt = t
  const frame = firstPersonSmokeFrame(t, smoke.abortAt, smoke.frame)
  if (frame.done) {
    smoke.startedAt = -1
    hands.override.left = null
    hands.override.right = null
    return false
  }
  mixPose(smoke.poseL, T.downL, T.lightL, frame.toLight)
  mixPose(smoke.poseL, smoke.poseL, T.mouthL, frame.toMouth)
  mixPose(smoke.poseL, smoke.poseL, T.awayL, frame.toAway)
  mixPose(smoke.poseL, smoke.poseL, T.downL, frame.leaveL)
  mixPose(keyA, T.flameR, T.flameR, 0)
  keyA.x += smoke.fix[0]
  keyA.y += smoke.fix[1]
  keyA.depth += smoke.fix[2]
  mixPose(smoke.poseR, T.downR, keyA, frame.toFlame)
  mixPose(smoke.poseR, smoke.poseR, T.downR, frame.leaveR)
  smoke.left.weight = frame.left
  smoke.left.pose = smoke.poseL as Partial<HandPose>
  smoke.right.weight = frame.right
  smoke.right.pose = smoke.poseR as Partial<HandPose>
  hands.override.left = frame.left > 0 ? smoke.left : null
  hands.override.right = frame.right > 0 ? smoke.right : null
  return true
}

const siteM = new THREE.Matrix4()
const rootInverse = new THREE.Matrix4()
const vPos = new THREE.Vector3()
const vAxis = new THREE.Vector3()
const vB = new THREE.Vector3()
const vC = new THREE.Vector3()
const vTip = new THREE.Vector3()
const vWick = new THREE.Vector3()
const qA = new THREE.Quaternion()
const UP = new THREE.Vector3(0, 1, 0)

/** Call AFTER updateHeroHands: seats the cigarette and lighter on the drawn fingers, flame, ember and smoke. */
export function updateFirstPersonSmoke(smoke: FirstPersonSmoke, hands: FirstPersonHands, table: SmokeTable, input: FirstPersonSmokeInput) {
  const { rig, frame } = smoke
  const running = smoke.startedAt >= 0 && (frame.cig || frame.lighter)
  rig.group.visible = running
  if (!running) return
  const T = FP_SMOKE_TUNE
  const root = hands.root
  root.updateWorldMatrix(true, false)
  rootInverse.copy(root.matrixWorld).invert()
  const cigUnits = SMOKE_TUNE.cigLength

  // Size everything from the drawn hand (measured once per sequence, with the hand at rest).
  if (smoke.scale <= 0 && getHeroHandSite(hands, -1, 'palm', vB) && getHeroHandSite(hands, -1, 'indexTip', vC)) {
    smoke.scale = (vB.distanceTo(vC) * T.cigSize) / cigUnits
  }
  const scale = smoke.scale > 0 ? smoke.scale : 0.3
  const cigLength = cigUnits * scale
  rig.group.scale.setScalar(scale)

  // Cigarette: through the gap between the index and middle fingers, filter on the palm side.
  let haveCig = false
  if (frame.cig && getHeroHandSiteFrame(hands, -1, 'between', siteM)) {
    siteM.premultiply(rootInverse)
    vPos.setFromMatrixPosition(siteM)
    vAxis.setFromMatrixColumn(siteM, 1).multiplyScalar(T.cigFlip)
    vB.setFromMatrixColumn(siteM, 0)
    vAxis.addScaledVector(vB, T.cigLean).normalize()
    vPos.addScaledVector(vAxis, -T.cigGrip * cigLength)
    rig.cig.position.copy(vPos).multiplyScalar(1 / scale)
    rig.cig.quaternion.setFromUnitVectors(UP, vAxis)
    vTip.copy(vPos).addScaledVector(vAxis, cigLength)
    haveCig = true
  }
  rig.cig.visible = haveCig
  rig.paper.scale.y = cigUnits - SMOKE_TUNE.filterLength
  rig.ash.position.y = cigUnits
  rig.ember.position.y = cigUnits - 0.008
  rig.emberGlow.position.y = cigUnits
  const flicker = 0.06 * Math.sin(input.time * 9.1) + 0.04 * Math.sin(input.time * 23.7)
  const heat = frame.lit ? 0.34 + 0.66 * frame.glow + flicker * (0.4 + frame.glow) : 0
  rig.emberMaterial.color.setRGB(heat, 0.3 * heat * heat + 0.04 * heat, 0.02 * heat)
  rig.ember.visible = frame.lit
  rig.ash.visible = frame.lit && heat < 0.6
  rig.emberGlow.visible = frame.lit
  rig.emberGlow.material.opacity = frame.lit ? Math.min(1, 0.08 + 0.55 * frame.glow) : 0
  rig.emberGlow.scale.setScalar(0.04 + 0.06 * frame.glow)

  // Lighter: upright in the right fist.
  let haveLighter = false
  if (frame.lighter && getHeroHandSiteFrame(hands, 1, 'palm', siteM)) {
    siteM.premultiply(rootInverse)
    qA.setFromRotationMatrix(siteM)
    vAxis.set(T.lighterUp[0], T.lighterUp[1], T.lighterUp[2]).normalize().applyQuaternion(qA)
    vPos.set(T.lighterAt[0], T.lighterAt[1], T.lighterAt[2]).multiplyScalar(cigLength).applyQuaternion(qA)
    vPos.add(vB.setFromMatrixPosition(siteM))
    rig.lighter.position.copy(vPos).multiplyScalar(1 / scale)
    rig.lighter.quaternion.setFromUnitVectors(UP, vAxis).multiply(qA.setFromAxisAngle(UP, T.lighterTurn))
    vWick.set(SMOKE_LIGHTER_WICK[0], SMOKE_LIGHTER_WICK[1], SMOKE_LIGHTER_WICK[2]).multiplyScalar(scale).applyQuaternion(rig.lighter.quaternion).add(vPos)
    haveLighter = true
  }
  rig.lighter.visible = haveLighter
  rig.lid.rotation.z = 1.95 * seg(input.time - smoke.startedAt, 0.95, 1.2)

  // Close the last gap: nudge the lighter hand until the wick sits just under the tip.
  if (haveCig && haveLighter && frame.toFlame > 0.97 && frame.leaveR <= 0 && frame.toMouth <= 0) {
    const camera = root.parent as THREE.PerspectiveCamera | null
    const tanHalf = camera?.isPerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) : 0.58
    const aspect = camera?.isPerspectiveCamera ? camera.aspect : 1.6
    const depth = Math.max(0.2, smoke.poseR.depth)
    const ex = vTip.x + T.flameSide * cigLength - vWick.x
    const ey = vTip.y - T.flameGap * cigLength - vWick.y
    const ez = vTip.z - vWick.z
    const gain = 1 - Math.exp(-9 * Math.min(0.05, input.delta))
    smoke.fix[0] = THREE.MathUtils.clamp(smoke.fix[0] + (gain * ex) / (depth * tanHalf * aspect), -0.7, 0.7)
    smoke.fix[1] = THREE.MathUtils.clamp(smoke.fix[1] + (gain * ey) / (depth * tanHalf), -0.7, 0.7)
    smoke.fix[2] = THREE.MathUtils.clamp(smoke.fix[2] - gain * ez, -0.2, 0.2)
  }

  const flameOn = haveLighter ? frame.flame : 0
  rig.flame.visible = flameOn > 0.01
  rig.flameGlow.visible = flameOn > 0.01
  if (flameOn > 0.01) {
    const t = input.time
    const lick = 1 + 0.12 * Math.sin(t * 31) + 0.08 * Math.sin(t * 47.3) + 0.05 * Math.sin(t * 13.1)
    rig.flame.scale.set(0.062 * flameOn, 0.14 * flameOn * lick, 1)
    rig.flame.material.rotation = 0.06 * Math.sin(t * 17.7 + 1)
    rig.flame.material.opacity = flameOn
    rig.flameGlow.material.opacity = 0.16 * flameOn * (0.85 + 0.6 * (lick - 1))
    rig.flameGlow.scale.setScalar(0.55)
  }

  // Smoke: a thin curl off the tip, and the exhale drifting up past the view.
  if (frame.lit && haveCig) {
    smoke.wispOwed += input.delta
    if (smoke.wispOwed >= 0.14) {
      smoke.wispOwed = Math.min(0.14, smoke.wispOwed - 0.14)
      vB.copy(vTip).applyMatrix4(root.matrixWorld)
      vC.set((smoke.random() - 0.5) * 0.02 * scale, (0.16 + 0.05 * smoke.random()) * scale, (smoke.random() - 0.5) * 0.02 * scale)
      emitSmokePuff(table, vB, vC, 0.022 * scale, 0.12 * scale, 1.4 + 0.5 * smoke.random(), T.wispAlpha, 0.035 * scale)
    }
  }
  if (frame.exhale) {
    smoke.puffOwed += input.delta
    while (smoke.puffOwed >= 0.07) {
      smoke.puffOwed -= 0.07
      vB.set(T.exhaleFrom[0] + (smoke.random() - 0.5) * 0.05, T.exhaleFrom[1], T.exhaleFrom[2]).applyMatrix4(root.matrixWorld)
      vC.set(T.exhaleDir[0] + (smoke.random() - 0.5) * 0.35, T.exhaleDir[1] + (smoke.random() - 0.5) * 0.2, T.exhaleDir[2])
        .normalize().transformDirection(root.matrixWorld).multiplyScalar((0.9 + 0.5 * smoke.random()) * scale * 3)
      emitSmokePuff(table, vB, vC, 0.25 * scale, (1.3 + 0.8 * smoke.random()) * scale, 2 + 0.8 * smoke.random(), T.puffAlpha, 0.05 * scale)
    }
  } else smoke.puffOwed = 0
}
