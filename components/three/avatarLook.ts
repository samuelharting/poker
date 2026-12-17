import * as THREE from 'three'
import { GAZE } from './avatarFaceGaze'

/**
 * Head follows the eyes (players round 3).
 *
 * Every seated player wears dark glasses, so from the hero's seat the eyes say nothing: the head
 * and neck have to carry the attention. The animator only turns the head by a rough seat-count
 * table toward whoever is acting, while the eyes (avatarFaceGaze) pick their own real targets
 * (the board, the pot, the bettor's chips, the actor, a neighbour, the camera). This layer turns
 * the head, neck and a little of the chest toward the point the eyes are on, so the two agree.
 *
 *   - Only the residual is added: the bearing to the eye target minus the turn the animator has
 *     already given the head, times a share (the eyes cover the rest). So the animator's own
 *     reactions, nods and slumps stay, and the follow-the-actor turn is never doubled.
 *   - The head lags the eyes: each seat notices a beat late, then a critically damped spring with
 *     a speed cap carries it over (a turn takes about half a second, never a pop).
 *   - Head, neck, chest and torso only. The arms are solved after this (the hands stay planted).
 *   - The room eases `enabled` (weight), never steps it; reduced motion and the hero get nothing.
 *
 * Pure math, allocation-free per frame. Offsets use the animator's convention:
 * [pitch (+ down), yaw, roll] added to the bone rotations.
 */

export interface AvatarLookState {
  seed: number
  initialized: boolean
  /** Current offsets (radians): total head yaw and pitch carried by this layer, and their speeds. */
  yaw: number
  yawVelocity: number
  pitch: number
  pitchVelocity: number
  /** The goal the head is going to (latched after the notice delay). */
  goalYaw: number
  goalPitch: number
  /** The goal the eyes want right now, and when the head will take it up. */
  pendingYaw: number
  pendingPitch: number
  takeAt: number
  lastKind: number
  /** 0..1 eased gate. */
  weight: number
}

export interface AvatarLookInput {
  time: number
  delta: number
  /** The layer is allowed this frame (the room's gates: not hero, not reduced motion, not punching ...). */
  enabled: boolean
  /** Chill room: a little slower and smaller (defaults to the room setting, see setAvatarLookCalm). */
  calm?: boolean
  /** This seat's root world matrix, inverted (seat space: the player faces -z). */
  seatInverse: THREE.Matrix4
  /** The chin anchor (seat space). */
  chin: readonly [number, number, number]
  /** What the eyes are on (GAZE kind) and its world point (null for none / away). */
  gazeKind: number
  target: THREE.Vector3 | null
  /** The "away" look in head space (radians, eye convention: + pitch up). */
  awayYaw: number
  awayPitch: number
  /** The turn the animator already gave the head this frame (sum of Torso, Chest, Neck, Head yaw; Neck + Head pitch). */
  animYaw: number
  animPitch: number
}

/** Bone offsets written by stepAvatarLook: [pitch, yaw, roll] each. */
export interface AvatarLookOffsets {
  torso: [number, number, number]
  chest: [number, number, number]
  neck: [number, number, number]
  head: [number, number, number]
}

export function createAvatarLookOffsets(): AvatarLookOffsets {
  return { torso: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0] }
}

export function createAvatarLookState(seed: number): AvatarLookState {
  return {
    seed,
    initialized: false,
    yaw: 0,
    yawVelocity: 0,
    pitch: 0,
    pitchVelocity: 0,
    goalYaw: 0,
    goalPitch: 0,
    pendingYaw: 0,
    pendingPitch: 0,
    takeAt: 0,
    lastKind: -1,
    weight: 0,
  }
}

/** Share of the residual turn the head takes (the eyes cover the rest). */
export const LOOK_YAW_SHARE = 0.78
export const LOOK_PITCH_SHARE = 0.5
/** Most this layer adds, and the most the whole head turn may reach with it. */
export const LOOK_MAX_YAW = 0.8
export const LOOK_MAX_PITCH = 0.24
export const LOOK_MAX_TOTAL_YAW = 1.05
/** Spring speed (rad/s natural frequency) and the head's top turning speed (rad/s). */
export const LOOK_OMEGA = 6.2
export const LOOK_MAX_SPEED = 2.2
/** How the layer's turn is shared down the spine (sums to 1). */
const YAW_SPLIT = { torso: 0.08, chest: 0.17, neck: 0.3, head: 0.45 }
const PITCH_SPLIT = { chest: 0.08, neck: 0.36, head: 0.56 }

const local = new THREE.Vector3()

let calmRoom = false
/** Chill room: head turns are a little slower and smaller. Set once per frame by the room. */
export function setAvatarLookCalm(on: boolean) {
  calmRoom = on
}

function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v
}

function hash01(n: number) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

/**
 * Head yaw / pitch (radians, + pitch down) from the seat's eyes to a world point, in the seat's
 * own space (same bearing as avatarSocialFeed). Writes into out[0], out[1].
 */
export function lookBearing(seatInverse: THREE.Matrix4, chin: readonly [number, number, number], world: THREE.Vector3, out: [number, number]) {
  local.copy(world).applyMatrix4(seatInverse)
  const dx = local.x
  const dz = local.z - (chin[2] + 0.26)
  out[0] = Math.atan2(-dx, -dz)
  out[1] = Math.atan2(chin[1] + 0.11 - local.y, Math.hypot(dx, dz))
  return out
}

const bearing: [number, number] = [0, 0]

/** Advances one seat's head-follows-eyes layer and writes the bone offsets (already weighted). */
export function stepAvatarLook(state: AvatarLookState, input: AvatarLookInput, out: AvatarLookOffsets): AvatarLookOffsets {
  const calm = input.calm ?? calmRoom
  const dt = clamp(Number.isFinite(input.delta) ? input.delta : 0.016, 0, 0.1)
  const time = input.time

  // Where the eyes want the head.
  let wantYaw = 0
  let wantPitch = 0
  if (input.gazeKind === GAZE.away) {
    // Head-relative look away: the head goes some of the way (eye + pitch up = bone - pitch).
    wantYaw = -input.awayYaw * 0.55
    wantPitch = -input.awayPitch * 0.45
  } else if (input.target) {
    lookBearing(input.seatInverse, input.chin, input.target, bearing)
    const totalYaw = clamp(bearing[0], -LOOK_MAX_TOTAL_YAW / LOOK_YAW_SHARE, LOOK_MAX_TOTAL_YAW / LOOK_YAW_SHARE)
    wantYaw = (totalYaw - input.animYaw) * LOOK_YAW_SHARE
    wantPitch = (bearing[1] - input.animPitch) * LOOK_PITCH_SHARE
  }
  if (!Number.isFinite(wantYaw)) wantYaw = 0
  if (!Number.isFinite(wantPitch)) wantPitch = 0
  // The whole head turn (animator + this layer) stays in a human range.
  const room = Math.max(0, LOOK_MAX_TOTAL_YAW - Math.abs(input.animYaw))
  wantYaw = clamp(wantYaw, -Math.min(LOOK_MAX_YAW, wantYaw < 0 && input.animYaw < 0 ? room : LOOK_MAX_YAW), Math.min(LOOK_MAX_YAW, wantYaw > 0 && input.animYaw > 0 ? room : LOOK_MAX_YAW))
  wantPitch = clamp(wantPitch, -LOOK_MAX_PITCH, LOOK_MAX_PITCH)

  if (!state.initialized) {
    state.initialized = true
    state.yaw = state.goalYaw = state.pendingYaw = wantYaw
    state.pitch = state.goalPitch = state.pendingPitch = wantPitch
    state.lastKind = input.gazeKind
    state.weight = input.enabled ? 1 : 0
  }

  // The eyes lead: a new fixation (or a big move of the target) is taken up a beat later, each
  // seat at its own pace. Small moves (breathing, the target drifting) are followed at once.
  const jump = input.gazeKind !== state.lastKind || Math.abs(wantYaw - state.pendingYaw) > 0.12
  state.lastKind = input.gazeKind
  if (jump) state.takeAt = time + 0.07 + 0.12 * hash01(state.seed * 13 + Math.floor(time * 3))
  state.pendingYaw = wantYaw
  state.pendingPitch = wantPitch
  if (time >= state.takeAt) {
    state.goalYaw = state.pendingYaw
    state.goalPitch = state.pendingPitch
  }

  // Critically damped spring with a speed cap, in small steps (no overshoot, no pop).
  const omega = LOOK_OMEGA * (calm ? 0.8 : 1) * (0.9 + 0.2 * state.seed)
  const maxSpeed = LOOK_MAX_SPEED * (calm ? 0.8 : 1)
  let left = dt
  while (left > 1e-6) {
    const h = Math.min(left, 1 / 60)
    left -= h
    const ay = omega * omega * (state.goalYaw - state.yaw) - 2 * omega * state.yawVelocity
    const ap = omega * omega * (state.goalPitch - state.pitch) - 2 * omega * state.pitchVelocity
    state.yawVelocity = clamp(state.yawVelocity + ay * h, -maxSpeed, maxSpeed)
    state.pitchVelocity = clamp(state.pitchVelocity + ap * h, -maxSpeed * 0.7, maxSpeed * 0.7)
    state.yaw += state.yawVelocity * h
    state.pitch += state.pitchVelocity * h
  }

  // Eased gate (about a third of a second either way). Dev review: window.__lookOff = true eases it out.
  const devOff = process.env.NODE_ENV !== 'production' && Boolean((globalThis as { __lookOff?: boolean }).__lookOff)
  const goalWeight = input.enabled && !devOff ? 1 : 0
  state.weight += (goalWeight - state.weight) * (1 - Math.exp(-dt / 0.33))
  const w = state.weight * (calm ? 0.85 : 1)
  const yaw = state.yaw * w
  const pitch = state.pitch * w

  out.torso[0] = 0
  out.torso[1] = yaw * YAW_SPLIT.torso
  out.torso[2] = 0
  out.chest[0] = pitch * PITCH_SPLIT.chest
  out.chest[1] = yaw * YAW_SPLIT.chest
  out.chest[2] = 0
  out.neck[0] = pitch * PITCH_SPLIT.neck
  out.neck[1] = yaw * YAW_SPLIT.neck
  out.neck[2] = 0
  out.head[0] = pitch * PITCH_SPLIT.head
  out.head[1] = yaw * YAW_SPLIT.head
  // A turned head tips a little toward the side it turns to.
  out.head[2] = -yaw * 0.07
  return out
}
