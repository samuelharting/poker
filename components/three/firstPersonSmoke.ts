import * as THREE from 'three'
import {
  createSeatSmokeRig,
  disposeSeatSmokeRig,
  dressCigarette,
  emitSmokeExhale,
  emitSmokeThread,
  getCigaretteLength,
  SMOKE_LIGHTER_WICK,
  SMOKE_TUNE,
  type SeatSmokeRig,
  type SmokeTable,
} from './avatarSmoke'
import {
  getHeroHandsBusy,
  getHeroHandSite,
  getHeroHandSiteFrame,
  placeOnHeroRail,
  type FirstPersonHands,
  type HandOverride,
} from './firstPersonHands'
import type { HandPose } from './firstPersonHandPose'
import { RAIL_PEAK_Y } from './tableArt'

/**
 * The local player's own win smoke, seen first-person.
 *
 * After the win reaction the left hand dips below the view and comes back up with a cigarette
 * between the index and middle fingers; the right hand brings a lighter to it, the left palm turned
 * in round the small flame. The lighter goes away and the cigarette goes down to the mouth (just
 * under the view, off to the left) in an arc for a drag; it comes away, and a beat later the smoke is
 * let out slowly, past the left of the board. Then it is simply held, its thin line of smoke going up,
 * the ash is tapped off in the ashtray on the rail, there is a second drag, and it is stubbed out.
 * It burns down all the while.
 *
 * It is never in the way: the hand keeps to the left of the hole cards, and the moment it is the
 * player's turn (or the game needs that hand) both hands go down with their props. The same timing as
 * the other seats' (avatarSmoke.ts): the hand up 0.8 s, a drag 0.95 s, the breath out 0.35 s after the
 * filter leaves the lips.
 *
 * The camera never moves: only the hands (through FirstPersonHands.override), the props and the shared
 * smoke do. Cigarette and lighter appear and vanish only while their hand is below the view, or as a
 * butt left in the tray. Reduced motion: nothing happens at all.
 */

/** Live-tunable (dev: window.__fpSmokeTune). Poses are HandPose fields: x, y NDC, depth, angles rad. */
export const FP_SMOKE_TUNE = {
  /** Below the view: where a hand picks up and puts away its prop. */
  downL: { x: -0.44, y: -1.7, depth: 0.58, pitch: 0.35, yaw: 0.32, roll: -0.35, tilt: 0.08 },
  /** Cigarette held up to be lit: forearm from bottom-left, cigarette tip angled up-right toward the lighter. */
  lightL: { x: -0.49, y: -0.76, depth: 0.58, pitch: 0.4, yaw: 0.62, roll: -0.3, tilt: 0.2 },
  /** At the mouth: wrist turns palm-toward-mouth (filter toward lips, lit tip outward), forearm from bottom-left. */
  mouthL: { x: -0.42, y: -1.13, depth: 0.43, pitch: 0.72, yaw: 0.5, roll: -1.9, tilt: 0.12 },
  /** Held away casually after the drag, relaxed to the left. */
  awayL: { x: -0.44, y: -0.68, depth: 0.62, pitch: 0.5, yaw: 0.3, roll: -1.0, tilt: 0.06 },
  /** Over the ashtray, the lit end turned down into it (the last centimetres are measured: see `fixL`). */
  trayL: { x: -0.5, y: -0.6, depth: 0.7, pitch: 0.62, yaw: 0.3, roll: -1.95, tilt: 0.1 },
  /** The ashtray: where on the rail (m right of the hole cards, m forward). */
  tray: { right: -0.36, forward: 0.055 },
  downR: { x: 0.2, y: -1.75, depth: 0.56, pitch: 0.35, yaw: 0.28, roll: -1.15, tilt: 0.06 },
  /** Lighter in a natural thumb-up fist from bottom-right, clear of the left hand (fine-aligned by `fix`). */
  flameR: { x: -0.1, y: -0.8, depth: 0.6, pitch: 0.32, yaw: 0.5, roll: -1.28, tilt: 0.12 },
  /** The lighter's elbow, tucked in to the player's middle (the lens's space, m): the sleeve passes left of the hole cards, not over them. */
  flameElbow: [-0.02, -0.62, -0.2] as [number, number, number],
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
  flameSide: 0.1,
  /** The breath out: from just under the view, away to the left of the board and up. */
  exhaleFrom: [-0.08, -0.25, -0.34] as [number, number, number],
  exhaleDir: [-0.72, 0.42, -1] as [number, number, number],
  puffAlpha: 0.028,
}

/** Whole sequence, seconds. */
export const FP_SMOKE_SECONDS = 14
/** The hero's win reaction owns the hands this long first. */
export const FP_SMOKE_AFTER_WIN = 4
const L_LEAVE = 13.2
const R_LEAVE = 2.05
/** The two drags (the hand sets off, s), the taps on the ashtray, and the stubbing out. */
const DRAGS = [2.2, 8.5] as const
const DRAG_REACH = 0.8
const DRAG_HOLD = 0.95
const DRAG_BACK = 0.65
/** The filter leaves the lips about here in the way back; the breath comes this long after. */
const EXHALE_BEAT = 0.35 + 0.12
const EXHALE_SECONDS = 1.15
const TAP_AT = 6.1
const TAPS = [6.78, 7.02] as const
const STUB_AT = 11.7
/** The end is pressed out here, and let go of. */
const STUB_DOWN = 12.35
const STUBBED = 13.05

export interface FirstPersonSmokeFrame {
  /** Override weights for the left (cigarette) and right (lighter) hand. */
  left: number
  right: number
  /** Left hand: how far toward each pose, applied in order down -> light -> mouth -> away -> down. */
  toLight: number
  toMouth: number
  toAway: number
  leaveL: number
  /** Over the ashtray (tapping or stubbing), a tap's dip (0..1), and the press and twist of stubbing it out. */
  toTray: number
  tap: number
  stub: number
  /** On the way to or from the mouth (0..1..0): the hand goes round in an arc. */
  arc: number
  /** It has been put out and left in the tray. */
  stubbed: boolean
  /** How far down it has burnt (0..1). */
  burn: number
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
  /** 0..1 through the breath out. */
  breath: number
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
  // (`toAway`: held off to the side is where the hand lives from the first drag on; `toMouth`: each drag, over that.)
  out.toMouth = 0
  out.arc = 0
  out.exhale = false
  out.breath = 0
  let drag = 0
  for (const from of DRAGS) {
    const there = from + DRAG_REACH
    const off = there + DRAG_HOLD
    const near = seg(t, from, there) * (1 - seg(t, off, off + DRAG_BACK))
    out.toMouth = Math.max(out.toMouth, near)
    drag = Math.max(drag, seg(t, there, there + 0.3) * (1 - seg(t, off - 0.12, off + 0.75)))
    const breath = (t - off - EXHALE_BEAT) / EXHALE_SECONDS
    if (breath >= 0 && breath < 1 && t - breath * EXHALE_SECONDS < abortAt) {
      out.exhale = true
      out.breath = breath
    }
  }
  out.arc = 4 * out.toMouth * (1 - out.toMouth)
  out.toAway = seg(t, DRAGS[0] + 0.2, DRAGS[0] + DRAG_REACH)
  out.toTray = Math.max(seg(t, TAP_AT, TAP_AT + 0.6) * (1 - seg(t, TAPS[1] + 0.22, TAPS[1] + 0.85)), seg(t, STUB_AT, STUB_AT + 0.6))
  out.tap = 0
  for (const at of TAPS) out.tap = Math.max(out.tap, seg(t, at - 0.07, at) * (1 - seg(t, at, at + 0.14)))
  out.stub = seg(t, STUB_DOWN, STUB_DOWN + 0.16) * (1 - seg(t, STUBBED, STUBBED + 0.12))
  out.leaveL = seg(t, leaveL, leaveL + 0.45)
  out.toFlame = seg(t, 0.6, 1.05)
  out.leaveR = seg(t, leaveR, leaveR + 0.45)
  out.stubbed = t >= STUBBED && abortAt > STUBBED
  out.cig = t >= 0.4 && t < leaveL + 0.45 && !out.stubbed
  out.lighter = t >= 0.55 && t < leaveR + 0.45
  out.flame = seg(t, 1.25, 1.33) * (1 - seg(t, 1.95, 2.05)) * (1 - seg(t, leaveR, leaveR + 0.1))
  out.lit = t >= 1.45 && t < STUB_DOWN + 0.25
  const lighting = seg(t, 1.45, 1.65) * (1 - seg(t, 1.9, 2.2))
  out.glow = out.lit ? Math.max(lighting, drag) * (1 - out.leaveL) : 0
  // A little by itself, a good bit on each drag.
  out.burn = t < 1.45 ? 0 : Math.min(0.75, 0.02 * (Math.min(t, STUB_DOWN) - 1.45) + 0.24 * (seg(t, DRAGS[0] + DRAG_REACH, DRAGS[0] + DRAG_REACH + DRAG_HOLD) + seg(t, DRAGS[1] + DRAG_REACH, DRAGS[1] + DRAG_REACH + DRAG_HOLD)))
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
  /** The same for the cigarette's end over the ashtray (left hand). */
  fixL: [number, number, number]
  buttAt: number
  /** World units per cigarette-model unit (from the size of the drawn hand). */
  scale: number
  puffOwed: number
  random: () => number
}

function zeroKey(): Key {
  return { x: 0, y: 0, depth: 0.5, pitch: 0, yaw: 0, roll: 0, tilt: 0 }
}

export function createFirstPersonSmoke(table: SmokeTable, hands: FirstPersonHands): FirstPersonSmoke {
  const rig = createSeatSmokeRig(table)
  // The cigarette, the lighter, and an ashtray that stands on the rail beyond the left hand; no pack.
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
    right: { weight: 0, pose: {}, shape: 'lighter', elbow: FP_SMOKE_TUNE.flameElbow },
    poseL: zeroKey(),
    poseR: zeroKey(),
    fix: [0, 0, 0],
    fixL: [0, 0, 0],
    buttAt: -1,
    scale: 0,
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
  /** It is the player's turn to act: no smoking, and one under way goes down at once. */
  turn?: boolean
  /** The next hand is about to be dealt, or just was: do not light up now (the cards would cut it short). */
  dealing?: boolean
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
    else if ((due || input.force) && !input.reducedMotion && ((!busy.left && !busy.right && !input.turn && !input.dealing) || input.force)) {
      smoke.startedAt = time
      smoke.abortAt = Number.POSITIVE_INFINITY
      smoke.dueAt = Number.POSITIVE_INFINITY
      smoke.buttAt = -1
      smoke.rig.thread.on = false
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
  if (smoke.abortAt === Number.POSITIVE_INFINITY && !input.force && (input.reducedMotion || input.turn || (t > 0.4 && (busy.left || (busy.right && t < R_LEAVE + 0.45))))) smoke.abortAt = t
  const frame = firstPersonSmokeFrame(t, smoke.abortAt, smoke.frame)
  if (frame.done) {
    smoke.startedAt = -1
    hands.override.left = null
    hands.override.right = null
    return false
  }
  mixPose(smoke.poseL, T.downL, T.lightL, frame.toLight)
  mixPose(smoke.poseL, smoke.poseL, T.awayL, frame.toAway)
  if (frame.toTray > 0) {
    mixPose(keyA, T.trayL, T.trayL, 0)
    keyA.x += smoke.fixL[0]
    keyA.y += smoke.fixL[1] - 0.012 * frame.tap - 0.014 * frame.stub
    keyA.depth += smoke.fixL[2]
    // A flick of the wrist for the tap, a slow twist to grind it out.
    keyA.pitch -= 0.09 * frame.tap
    keyA.roll += 0.13 * frame.stub * Math.sin((t - STUB_DOWN) * 13)
    mixPose(smoke.poseL, smoke.poseL, keyA, frame.toTray)
  }
  mixPose(smoke.poseL, smoke.poseL, T.mouthL, frame.toMouth)
  // Round and up on the way to the mouth and back, the wrist turning ahead of the arm.
  smoke.poseL.x -= 0.045 * frame.arc
  smoke.poseL.y += 0.05 * frame.arc
  smoke.poseL.pitch += 0.1 * frame.arc
  // Held, it is never quite still.
  const idle = frame.toAway * (1 - frame.toMouth) * (1 - frame.toTray) * (1 - frame.leaveL)
  smoke.poseL.y += idle * (0.007 * Math.sin(time * 1.15) + 0.004 * Math.sin(time * 0.47 + 1))
  smoke.poseL.x += idle * 0.005 * Math.sin(time * 0.39)
  smoke.poseL.roll += idle * (0.05 * Math.sin(time * 0.61 + 2) + 0.03 * Math.sin(time * 1.3))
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
const vTray = new THREE.Vector3()
const qA = new THREE.Quaternion()
const UP = new THREE.Vector3(0, 1, 0)

/** Call AFTER updateHeroHands: seats the cigarette and lighter on the drawn fingers, flame, ember and smoke. */
export function updateFirstPersonSmoke(smoke: FirstPersonSmoke, hands: FirstPersonHands, table: SmokeTable, input: FirstPersonSmokeInput) {
  const { rig, frame } = smoke
  const running = smoke.startedAt >= 0 && !frame.done
  // (The ashtray and what lies in it stay on the rail as long as the hands are there.)
  rig.group.visible = hands.root.visible && !input.reducedMotion
  if (!rig.group.visible) return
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
  // (As it is now: burnt down from the tip, the filter where it was in the fingers.)
  const liveLength = getCigaretteLength(frame.burn) * scale
  rig.group.scale.setScalar(scale)

  // The ashtray, standing on the rail.
  placeOnHeroRail(T.tray.right, T.tray.forward, 0.001, vTray, qA)
  rig.tray.visible = smoke.scale > 0
  // (The hands are drawn small and near, over everything. A thing left standing on the rail has to be out
  // where the rail really is, so whoever stands in front of it hides it: the same picture, further off.)
  vB.copy(vTray).applyMatrix4(root.matrixWorld)
  vC.setFromMatrixPosition(root.matrixWorld)
  const out = 0.985 * THREE.MathUtils.clamp((vC.y - RAIL_PEAK_Y) / Math.max(0.05, vC.y - vB.y), 1, 8)
  rig.tray.position.copy(vTray).multiplyScalar(out / scale)
  rig.tray.scale.setScalar(out)
  rig.tray.quaternion.copy(qA)
  vTray.addScaledVector(vB.set(0, 1, 0).applyQuaternion(qA), 0.03 * scale)
  if (!running) {
    rig.cig.visible = false
    rig.lighter.visible = false
    rig.flame.visible = false
    rig.flameGlow.visible = false
    rig.thread.on = false
    return
  }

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
    vTip.copy(vPos).addScaledVector(vAxis, liveLength)
    haveCig = true
  }
  // Put out: it stays behind as a butt, exactly where it was pressed down.
  if (frame.stubbed && smoke.buttAt < 0) {
    smoke.buttAt = input.time
    const butt = rig.butts[rig.buttCursor]!
    rig.buttCursor = (rig.buttCursor + 1) % rig.butts.length
    butt.position.copy(rig.cig.position).multiplyScalar(out)
    butt.scale.setScalar(out)
    butt.quaternion.copy(rig.cig.quaternion)
    butt.visible = true
  }
  rig.cig.visible = haveCig
  dressCigarette(rig, frame.burn, frame.lit, frame.glow, input.time, 0.37, input.delta, frame.tap > 0.5 || frame.stub > 0.3)
  rig.emberGlow.visible = frame.lit
  rig.emberGlow.material.opacity = frame.lit ? Math.min(1, 0.05 + 0.5 * frame.glow) : 0
  rig.emberGlow.scale.setScalar(0.035 + 0.055 * frame.glow)
  // Over the tray: nudge the hand until the burning end is in it, as the lighter is brought to the tip.
  if (haveCig && frame.toTray > 0.9 && frame.leaveL <= 0) {
    const camera = root.parent as THREE.PerspectiveCamera | null
    const tanHalf = camera?.isPerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) : 0.58
    const aspect = camera?.isPerspectiveCamera ? camera.aspect : 1.6
    const depth = Math.max(0.2, smoke.poseL.depth)
    const gain = 1 - Math.exp(-11 * Math.min(0.05, input.delta))
    const above = 0.05 * scale * (1 - frame.tap) * (1 - frame.stub)
    smoke.fixL[0] = THREE.MathUtils.clamp(smoke.fixL[0] + (gain * (vTray.x - vTip.x)) / (depth * tanHalf * aspect), -0.5, 0.5)
    smoke.fixL[1] = THREE.MathUtils.clamp(smoke.fixL[1] + (gain * (vTray.y + above - vTip.y)) / (depth * tanHalf), -0.5, 0.5)
    smoke.fixL[2] = THREE.MathUtils.clamp(smoke.fixL[2] - gain * (vTray.z - vTip.z), -0.25, 0.25)
  }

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

  // Smoke: a thin line off the tip, and the breath out drifting away past the left of the board.
  vB.copy(vTip).applyMatrix4(root.matrixWorld)
  // (Thinner than the others' across the table: it is an arm's length from the eye.)
  emitSmokeThread(table, rig.thread, vB.x, vB.y, vB.z, scale, input.delta, frame.lit && haveCig ? 0.75 * (1 - 0.7 * frame.glow) * (1 - frame.leaveL) : 0)
  if (frame.exhale) {
    smoke.puffOwed += input.delta
    vC.set(T.exhaleDir[0], T.exhaleDir[1], T.exhaleDir[2]).normalize().transformDirection(root.matrixWorld)
    while (smoke.puffOwed >= 0.034) {
      smoke.puffOwed -= 0.034
      vB.set(T.exhaleFrom[0], T.exhaleFrom[1], T.exhaleFrom[2]).applyMatrix4(root.matrixWorld)
      emitSmokeExhale(table, vB.x, vB.y, vB.z, vC.x, vC.y, vC.z, frame.breath, true, scale * 2.2, T.puffAlpha)
    }
  } else smoke.puffOwed = 0
}
