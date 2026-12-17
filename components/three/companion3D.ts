import * as THREE from 'three'
import type { ThreeActionCue, ThreeTableViewModel } from './tableViewModel'
import { FELT_TOP_Y, RAIL_WIDTH, getFeltEdgeToward } from './tableArt'
import { TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z } from './tableWagerLayout'
import {
  getLadyLuckMoodContext,
  hashLadyLuckSeed,
  pickLadyLuckLine,
  type LadyLuckLineContext,
} from '@/lib/ladyLuckLines'
import {
  COMPANION_BODY_MODELS,
  createCompanionBody,
  disposeCompanionBody,
  driveCompanionBody,
  getCompanionBodyAnchor,
  getCompanionBodyHeadPoint,
  loadCompanionBodyTemplate,
  type CompanionBody,
  type CompanionBodyArm,
  type CompanionBodyFrame,
} from './companionRig'

/**
 * "Lady Luck": a cocktail waitress (a grown woman) who attaches herself to
 * whoever is on a winning streak, with a silver tray and a tropical cocktail.
 *
 * What you see in the room is a realistic, physically shaded adult woman: the
 * Microsoft Rocketbox avatar "Female_Party_01" (MIT; public/models/avatars/
 * rocketbox/female-party-01.glb): curly blonde hair, white camisole, denim
 * shorts and white boots, her own PBR textures, skin in the players' wrapped
 * subsurface skin program, alpha-tested hair with a blended fringe pass, lit
 * by the room lights and casting shadows like the seated players. She is a
 * skinned mesh on a 3ds Max Biped skeleton with ARKit-style face morphs; see
 * companionRig.ts for the loader, the bone / morph mapping and the tunables.
 *
 * Everything below the public API is her animation brain, unchanged in what
 * it does: a bone-free rig of nested Groups (hips / torso / head / shoulder /
 * elbow / hand, plus thigh / knee legs) driven by springs, analytic two-bone
 * IK and a gesture library (wink, finger guns, blown kiss, hair flip, lean,
 * fan, cha-ching, cheek kiss, cheer, eye roll, serve, shoulder rub), entrance
 * twirl and sulky exit, reactions to her owner's actions, all-ins and folds.
 * Each frame companionRig.ts retargets that brain onto the real bones (world
 * space IK, planted feet, look-at glances, blink / gaze / smile / smirk / pout
 * / kiss / brow / viseme morphs). The brain's own toon body (procedural
 * geometry and textures) is the fallback: it shows while the GLB loads, if it
 * fails, without WebGL (tests), and when the realistic model is not enabled
 * (createCompanion(scene, { realisticModel: true }) opts in).
 *
 * Model space: feet on y = 0, facing +Z, ~2.55 units tall at scale 1.
 */

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type CompanionState = ThreeTableViewModel['companion']

/** Optional table context so she can react to the game (all fields optional). */
export interface CompanionTableContext {
  /** Changes whenever her owner acts (e.g. ThreePlayerView.actionKey). */
  ownerActionKey?: string
  /** What the owner just did (e.g. ThreePlayerView.actionCue). */
  ownerActionCue?: ThreeActionCue
  /** Other seated players' nicknames, for sassy remarks. */
  otherPlayerNames?: readonly string[]
  /** view.allInAnnouncement — she reacts to all-ins. */
  allIn?: { actionKey: string; playerId: string; nickname: string } | null
}

export interface CompanionUpdateInput {
  /** Seconds (monotonic clock). */
  time: number
  /** Seconds since the previous frame. */
  delta: number
  reducedMotion: boolean
  state: CompanionState
  /** World transform of the owner's seat root (seat faces -Z toward table center); null if owner not found. */
  ownerSeat: THREE.Object3D | null
  /** True when the owner is the local player: she stands in the lower-left foreground of the camera view instead. */
  ownerIsHero: boolean
  camera: THREE.Camera
  /** Optional: true while the owner has folded the current hand (she rolls her eyes once). */
  ownerFolded?: boolean
  /** Optional game context for her reactions and chatter. */
  table?: CompanionTableContext
}

export type CompanionGesture =
  | 'wink'
  | 'fingerGuns'
  | 'blowKiss'
  | 'hairFlip'
  | 'lean'
  | 'fan'
  | 'chaChing'
  | 'cheekKiss'
  | 'cheer'
  | 'eyeRoll'
  | 'serve'
  | 'shoulderRub'
  | 'wave'
  | 'hipSway'
  | 'peekCards'

export interface CompanionRuntime {
  group: THREE.Group
  /** @internal */
  rig: CompanionRig
  /** @internal */
  anim: CompanionAnimState
  /** @internal */
  fx: CompanionFx
  /** @internal Realistic GLB body (null / loading / live / failed). */
  body: CompanionBodySlot
}

export interface CompanionOptions {
  /**
   * Load the realistic Rocketbox body (true = female-party-01.glb, or a GLB
   * URL). Browser only: the toon rig shows until it is ready, and stays if the
   * load fails. Off by default so node tests never touch the network.
   */
  realisticModel?: boolean | string
  /**
   * Do not download the realistic body yet: it loads on the first summon, or when
   * requestCompanionBody is called (the room calls it in idle time once it is warm).
   * Until it is ready a summoned Lady Luck waits off screen (up to BODY_WAIT_SECONDS)
   * instead of walking in as the toon and swapping bodies on the way.
   */
  deferBody?: boolean
}

interface CompanionBodySlot {
  status: 'off' | 'loading' | 'live' | 'failed'
  body: CompanionBody | null
  disposed: boolean
  /** Toon parts hidden while the real body shows. */
  hidden: THREE.Object3D[]
  restoreProps: (() => void) | null
  /** Deferred body: the GLB still to load (null once started, or when there is none). */
  pendingUrl?: string | null
  /** Companion time a summon started waiting for the deferred body (-1: not waiting). */
  waitSince?: number
  /**
   * Set by the room: links the body's shaders before it is shown. `attach` must run once
   * (it shows the body); without a hook the body attaches at once.
   */
  linkBeforeAttach?: ((root: THREE.Object3D, attach: () => void) => void) | null
}

/** Longest a summon waits off screen for the deferred body before she enters as the toon. */
const BODY_WAIT_SECONDS = 4

// ---------------------------------------------------------------------------
// Pure helpers (unit tested)
// ---------------------------------------------------------------------------

/** Where she stands in seat-root space: beside the chair back. x sign is chosen per seat. */
/**
 * Behind his chair's back corner, clear of the armchair and of the neighbour's
 * chair (seats sit ~1.9-2.3 apart; at x 0.92 / z 0.36 she stood in the gap
 * between two chairs, overlapping a chair back).
 */
export const COMPANION_SEAT_OFFSET = { x: 0.5, y: 0, z: 0.98 } as const
/** Where she stands for the shoulder squeeze: just behind the chair back. */
export const COMPANION_BEHIND_OFFSET = { x: 0, y: 0, z: 0.9 } as const
/** Where she steps in for the cheek kiss: beside the chair, outside its armrest, level with the player's head. */
export const COMPANION_KISS_OFFSET = { x: 1.0, y: 0, z: 0.05 } as const
/** Seated player's head / shoulders in seat-root space (matches the avatar default anchors). */
export const COMPANION_PLAYER_HEAD = { x: 0, y: 1.52, z: -0.26 } as const
export const COMPANION_PLAYER_SHOULDER = { x: 0.24, y: 1.2, z: -0.1 } as const
/** Top of his club chair's back near his shoulder (seat-root space): where her hand rests when she leans on it. */
export const COMPANION_CHAIR_TOP = { x: 0.26, y: 1.5, z: 0.52 } as const
/**
 * Hero placement (first-person view: the camera is the hero's eyes). She
 * stands on the floor beside the hero's chair, off to the left of the view
 * (clear of the DOM action tray bottom-right), turned 3/4 toward the lens.
 * `x` is the NDC x of her chest, `distance` her preferred ground distance in
 * front of the lens (she steps closer when the table is in the way) and
 * `scale` her size relative to the hero's seat.
 */
export const HERO_COMPANION_SCREEN = { x: -0.6, distance: 2.3, minDistance: 1.3, maxDistance: 9, scale: 0.85, turn: 0.22 } as const
/** Outer edge of the rail (felt + padded rail): she never steps inside it. */
export const TABLE_KEEP_OUT = { x: TABLE_FELT_SEMI_AXIS_X + RAIL_WIDTH, z: TABLE_FELT_SEMI_AXIS_Z + RAIL_WIDTH } as const
/** Model height in local units at scale 1. */
export const COMPANION_HEIGHT = 2.6
/** Her left arm carries the tray; her right arm does the gestures. */
const TRAY_ARM = 0
const GESTURE_ARM = 1

/** Shortest signed angle from a to b. */
export function angleDelta(a: number, b: number): number {
  let delta = (b - a) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return delta
}

/** Yaw (rotation about +Y, model faces +Z) that points `from` toward `to` on the ground plane. */
export function yawToward(from: THREE.Vector3, to: THREE.Vector3): number {
  return Math.atan2(to.x - from.x, to.z - from.z)
}

/** Faces mostly toward the player she is flirting with, partly toward the camera so her face reads. */
export function computeCompanionYaw(
  position: THREE.Vector3,
  playerHead: THREE.Vector3,
  cameraPosition: THREE.Vector3,
  cameraWeight = 0.45
): number {
  const towardPlayer = yawToward(position, playerHead)
  const towardCamera = yawToward(position, cameraPosition)
  return towardPlayer + angleDelta(towardPlayer, towardCamera) * cameraWeight
}

function projectToNdc(point: THREE.Vector3, camera: THREE.Camera) {
  return point.clone().project(camera)
}

/**
 * Picks which side of the chair she stands on (+1 = seat-local +X) so that, on
 * screen, she is as far as possible from the seated player's head and stays
 * inside the view.
 */
export function chooseCompanionSide(seat: THREE.Object3D, camera: THREE.Camera): 1 | -1 {
  seat.updateWorldMatrix(true, false)
  camera.updateMatrixWorld()
  const head = projectToNdc(
    seat.localToWorld(new THREE.Vector3(COMPANION_PLAYER_HEAD.x, COMPANION_PLAYER_HEAD.y, COMPANION_PLAYER_HEAD.z)),
    camera
  )
  const score = (side: 1 | -1) => {
    const chest = seat.localToWorld(
      new THREE.Vector3(COMPANION_SEAT_OFFSET.x * side, 1.6, COMPANION_SEAT_OFFSET.z)
    )
    const ndc = projectToNdc(chest, camera)
    // Horizontal screen separation matters most: side-by-side, not stacked.
    const separation = Math.abs(ndc.x - head.x)
    const offscreen = Math.max(0, Math.abs(ndc.x) - 0.9) * 6
    // Mild preference for standing behind (less chance of hiding his face).
    const behind = ndc.z > head.z ? 0.02 : 0
    return separation - offscreen + behind
  }
  return score(1) >= score(-1) ? 1 : -1
}

export interface CompanionPlacement {
  position: THREE.Vector3
  yaw: number
  scale: number
  /** Player's nearer shoulder in world space (hand-on-shoulder lean), when beside a seat. */
  shoulder: THREE.Vector3 | null
  /** Both of the player's shoulders (shoulder rub), when beside a seat. */
  shoulders: [THREE.Vector3, THREE.Vector3] | null
  /** Spot right behind the chair (shoulder rub) and the yaw she uses there. */
  behind: THREE.Vector3 | null
  behindYaw: number
  /** Spot beside the chair for the cheek kiss and the yaw she uses there (null: kiss in place). */
  kiss: THREE.Vector3 | null
  kissYaw: number
  /** Player's head in world space, when known. */
  head: THREE.Vector3 | null
  /** Top of his chair back on her side (her hand rests there), when beside a seat. */
  chairTop?: THREE.Vector3 | null
  /** Snap to the target every frame instead of easing toward it. */
  screenLocked: boolean
}

export function computeSeatCompanionPlacement(
  seat: THREE.Object3D,
  camera: THREE.Camera,
  side: 1 | -1
): CompanionPlacement {
  seat.updateWorldMatrix(true, false)
  const local = (x: number, y: number, z: number) => seat.localToWorld(new THREE.Vector3(x, y, z))
  const position = local(COMPANION_SEAT_OFFSET.x * side, COMPANION_SEAT_OFFSET.y, COMPANION_SEAT_OFFSET.z)
  const head = local(COMPANION_PLAYER_HEAD.x, COMPANION_PLAYER_HEAD.y, COMPANION_PLAYER_HEAD.z)
  const { x: sx, y: sy, z: sz } = COMPANION_PLAYER_SHOULDER
  const shoulder = local(sx * side, sy, sz)
  const shoulders: [THREE.Vector3, THREE.Vector3] = [local(sx, sy, sz), local(-sx, sy, sz)]
  const behind = local(COMPANION_BEHIND_OFFSET.x, COMPANION_BEHIND_OFFSET.y, COMPANION_BEHIND_OFFSET.z)
  const kiss = local(COMPANION_KISS_OFFSET.x * side, COMPANION_KISS_OFFSET.y, COMPANION_KISS_OFFSET.z)
  const chairTop = local(COMPANION_CHAIR_TOP.x * side, COMPANION_CHAIR_TOP.y, COMPANION_CHAIR_TOP.z)
  const cameraPosition = camera.getWorldPosition(new THREE.Vector3())
  const scale = seat.getWorldScale(new THREE.Vector3()).x
  return {
    position,
    yaw: computeCompanionYaw(position, head, cameraPosition),
    scale,
    shoulder,
    shoulders,
    behind,
    behindYaw: yawToward(behind, head),
    kiss,
    kissYaw: yawToward(kiss, head),
    head,
    chairTop,
    screenLocked: false,
  }
}

/** True when a ground point is outside the table rail by at least `margin`. */
export function isClearOfTable(point: THREE.Vector3, margin: number): boolean {
  return (point.x / (TABLE_KEEP_OUT.x + margin)) ** 2 + (point.z / (TABLE_KEEP_OUT.z + margin)) ** 2 >= 1
}

/**
 * Hero placement: the hero's own seat is hidden and the camera is their eyes,
 * so she stands on the floor beside their chair, to the left of the view,
 * at a believable size, facing the lens 3/4 and leaning in. Derived from the
 * live camera (any height, fov, aspect) and, when known, the hero's seat.
 */
export function computeHeroCompanionPlacement(
  camera: THREE.Camera,
  heroSeat: THREE.Object3D | null = null,
  screen: typeof HERO_COMPANION_SCREEN = HERO_COMPANION_SCREEN
): CompanionPlacement {
  camera.updateMatrixWorld()
  const perspective = camera as THREE.PerspectiveCamera
  const tanHalf = perspective.isPerspectiveCamera ? Math.tan(THREE.MathUtils.degToRad(perspective.fov) / 2) : 0.5
  const aspect = perspective.isPerspectiveCamera ? perspective.aspect : 1.6
  const origin = camera.getWorldPosition(new THREE.Vector3())
  const look = camera.getWorldDirection(new THREE.Vector3())
  const forward = new THREE.Vector3(look.x, 0, look.z)
  if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1)
  forward.normalize()
  const right = new THREE.Vector3(-forward.z, 0, forward.x)

  let floorY = 0
  let seatScale = 1
  let seatPosition: THREE.Vector3 | null = null
  if (heroSeat) {
    heroSeat.updateWorldMatrix(true, false)
    seatPosition = heroSeat.getWorldPosition(new THREE.Vector3())
    seatScale = heroSeat.getWorldScale(new THREE.Vector3()).x
    floorY = seatPosition.y
  }
  const scale = seatScale * screen.scale
  const margin = 0.45 * scale
  const chestHeight = 1.6 * scale

  // Ground point `distance` ahead of the lens, shifted sideways so her chest
  // lands at the target NDC x (exact for a camera without roll).
  const place = (distance: number) => {
    const point = origin.clone().addScaledVector(forward, distance)
    point.y = floorY
    const depth = Math.max(0.3, forward.dot(look) * distance + (floorY + chestHeight - origin.y) * look.y)
    return point.addScaledVector(right, screen.x * depth * tanHalf * aspect)
  }
  const clearOfSeat = (point: THREE.Vector3) =>
    !seatPosition || Math.hypot(point.x - seatPosition.x, point.z - seatPosition.z) >= 0.85 * seatScale
  const ndcY = (point: THREE.Vector3, height: number) => point.clone().setY(floorY + height).project(camera).y
  // Nearest distance to the preferred one where she is clear of the table and
  // the hero's chair, with her chest and head on screen (a high camera pushes
  // her further out; a table in the way pulls her in).
  let position: THREE.Vector3 | null = null
  let fallback: THREE.Vector3 | null = null
  let best = Infinity
  let bestFallback = Infinity
  for (let distance = screen.minDistance; distance <= screen.maxDistance + 1e-6; distance += 0.05) {
    const candidate = place(distance)
    if (!isClearOfTable(candidate, margin) || !clearOfSeat(candidate)) continue
    const miss = Math.abs(distance - screen.distance)
    if (miss < bestFallback) {
      bestFallback = miss
      fallback = candidate
    }
    const framed = ndcY(candidate, chestHeight) >= -0.72 && ndcY(candidate, 2.5 * scale) <= 0.95
    if (framed && miss < best) {
      best = miss
      position = candidate
    }
  }
  position ??= fallback ?? place(screen.minDistance)

  const towardCamera = yawToward(position, origin)
  const towardView = yawToward(position, origin.clone().addScaledVector(forward, 6))
  const yaw = towardCamera + angleDelta(towardCamera, towardView) * screen.turn
  // "You" are the lens.
  const head = origin.clone().add(new THREE.Vector3(0, -0.12, 0))
  return {
    position,
    yaw,
    scale,
    shoulder: null,
    shoulders: null,
    behind: null,
    behindYaw: yaw,
    kiss: null,
    kissYaw: yaw,
    head,
    screenLocked: false,
  }
}

/** Hero serve spot without a seat: where the lens looks at the felt, lower-left of centre. */
function heroFeltSpot(camera: THREE.Camera): THREE.Vector3 {
  camera.updateMatrixWorld()
  const origin = camera.getWorldPosition(new THREE.Vector3())
  const through = new THREE.Vector3(-0.3, -0.45, 0.5).unproject(camera).sub(origin)
  if (through.y < -1e-4) {
    const spot = origin.addScaledVector(through, (FELT_TOP_Y - origin.y) / through.y)
    const reach = Math.hypot(spot.x / (TABLE_FELT_SEMI_AXIS_X * 0.85), spot.z / (TABLE_FELT_SEMI_AXIS_Z * 0.85))
    if (reach > 1) spot.set(spot.x / reach, FELT_TOP_Y, spot.z / reach)
    return spot.setY(FELT_TOP_Y)
  }
  return camera.localToWorld(new THREE.Vector3(-0.35, -0.6, -2.4))
}

/** Where she sets the served cocktail: on the felt just inside the rail by the owner's seat, on her side. */
export function computeServeSpot(seatWorld: THREE.Vector3, companionWorld: THREE.Vector3): THREE.Vector3 {
  const { edge, normal } = getFeltEdgeToward(seatWorld.x, seatWorld.z)
  const tangent = new THREE.Vector2(-normal.y, normal.x)
  const toward = new THREE.Vector2(companionWorld.x - seatWorld.x, companionWorld.z - seatWorld.z)
  const lateral = toward.dot(tangent) >= 0 ? 1 : -1
  const spot = edge.clone().addScaledVector(normal, -0.42).addScaledVector(tangent, lateral * 0.42)
  return new THREE.Vector3(spot.x, FELT_TOP_Y, spot.y)
}

/** Deterministic PRNG. */
export function createCompanionRandom(seed: number) {
  let state = seed >>> 0 || 0x9e3779b9
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FLIRT_GESTURES: readonly CompanionGesture[] = [
  'wink', 'serve', 'hairFlip', 'shoulderRub', 'blowKiss', 'fingerGuns', 'lean', 'wave', 'hipSway', 'peekCards', 'cheekKiss', 'shoulderRub', 'fan',
]
const CHEER_GESTURES: readonly CompanionGesture[] = ['fingerGuns', 'chaChing', 'cheer', 'serve', 'hairFlip', 'shoulderRub', 'wave', 'hipSway']
const REDUCED_GESTURES: readonly CompanionGesture[] = ['wink']
/** Gestures that need a real seat next to her (not for the hero's foreground placement). */
export const SEAT_ONLY_GESTURES: readonly CompanionGesture[] = ['shoulderRub', 'lean']

/** Picks the next idle gesture for a mood, never repeating the previous one. */
export function pickCompanionGesture(
  mood: NonNullable<CompanionState>['mood'],
  random: () => number,
  previous: CompanionGesture | null,
  reducedMotion = false,
  exclude: readonly CompanionGesture[] = []
): CompanionGesture {
  const base = reducedMotion ? REDUCED_GESTURES : mood === 'cheer' ? CHEER_GESTURES : FLIRT_GESTURES
  const pool = base.filter(gesture => !exclude.includes(gesture))
  const usable = pool.length > 0 ? pool : REDUCED_GESTURES
  const choices = usable.length > 1 ? usable.filter(gesture => gesture !== previous) : usable
  return choices[Math.floor(random() * choices.length) % choices.length]!
}

export const GESTURE_DURATIONS: Record<CompanionGesture, number> = {
  /** Her face is fixed, so this is a coy dip of the head and shoulder toward him. */
  wink: 1.8,
  /** Now a raised-glass toast (the name is kept for the API). */
  fingerGuns: 3.4,
  blowKiss: 2.7,
  /** Now tucking a curl behind her ear, then a small toss of the head. */
  hairFlip: 2.8,
  lean: 3.8,
  /** Now a flustered hand-to-chest laugh. */
  fan: 2.8,
  /** Now a shoulder shimmy. */
  chaChing: 2.4,
  cheekKiss: 3.4,
  cheer: 2.6,
  /** Her face is fixed, so this is a slow "oh, please": head rolls up and away, shoulders drop. */
  eyeRoll: 2.4,
  serve: 3.6,
  shoulderRub: 4.6,
  /** A little wave of the fingers at her player. */
  wave: 2.8,
  /** Sways her hips to music only she hears. */
  hipSway: 4.4,
  /** Leans in for a look at her player's cards, a small approving nod, and back up. */
  peekCards: 3.8,
}

/** Smooth keyframe interpolation: keys are [u, value] pairs sorted by u. */
export function keyframe(u: number, keys: ReadonlyArray<readonly [number, number]>): number {
  if (keys.length === 0) return 0
  if (u <= keys[0]![0]) return keys[0]![1]
  for (let index = 1; index < keys.length; index += 1) {
    const [u1, v1] = keys[index]!
    if (u <= u1) {
      const [u0, v0] = keys[index - 1]!
      const t = u1 === u0 ? 1 : (u - u0) / (u1 - u0)
      const s = t * t * (3 - 2 * t)
      return v0 + (v1 - v0) * s
    }
  }
  return keys[keys.length - 1]![1]
}

/** 0 → 1 → 0 envelope with eased attack/release, for blending a gesture over the idle pose. */
export function gestureEnvelope(u: number, attack = 0.16, release = 0.2): number {
  if (u <= 0 || u >= 1) return 0
  const a = THREE.MathUtils.smoothstep(u, 0, attack)
  const r = 1 - THREE.MathUtils.smoothstep(u, 1 - release, 1)
  return Math.min(a, r)
}

/** Critically-damped-ish spring step for a scalar. Returns [value, velocity]. */
export function springStep(
  value: number,
  velocity: number,
  target: number,
  dt: number,
  stiffness = 120,
  damping = 16
): [number, number] {
  const steps = Math.max(1, Math.ceil(dt / (1 / 120)))
  const h = dt / steps
  let x = value
  let v = velocity
  for (let step = 0; step < steps; step += 1) {
    const accel = (target - x) * stiffness - v * damping
    v += accel * h
    x += v * h
  }
  return [x, v]
}

/**
 * Analytic two-bone IK. Given the shoulder at the origin, bone lengths, a
 * target and a pole hint, returns the elbow position (in the same space).
 */
export function solveTwoBoneElbow(
  target: THREE.Vector3,
  pole: THREE.Vector3,
  upperLength: number,
  lowerLength: number,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const reach = upperLength + lowerLength
  const distance = THREE.MathUtils.clamp(target.length(), Math.abs(upperLength - lowerLength) + 1e-3, reach - 1e-3)
  const direction = target.lengthSq() > 1e-8 ? target.clone().normalize() : new THREE.Vector3(0, -1, 0)
  const cosAngle = THREE.MathUtils.clamp(
    (upperLength * upperLength + distance * distance - lowerLength * lowerLength) / (2 * upperLength * distance),
    -1,
    1
  )
  const sinAngle = Math.sqrt(1 - cosAngle * cosAngle)
  const perpendicular = pole.clone().sub(direction.clone().multiplyScalar(pole.dot(direction)))
  if (perpendicular.lengthSq() < 1e-8) {
    perpendicular.set(0, 0, -1).sub(direction.clone().multiplyScalar(-direction.z))
    if (perpendicular.lengthSq() < 1e-8) perpendicular.set(1, 0, 0)
  }
  perpendicular.normalize()
  return out
    .copy(direction)
    .multiplyScalar(cosAngle * upperLength)
    .addScaledVector(perpendicular, sinAngle * upperLength)
}

/** Current speech-bubble line for a context, deterministic per companion id + counter. */
export function companionLineFor(context: LadyLuckLineContext, companionId: string, counter: number, name?: string): string {
  return pickLadyLuckLine(context, hashLadyLuckSeed(`${companionId}:${context}`) + counter, name)
}

/** Seconds between her unprompted quips (min + random spread). */
const CHAT_GAP_MIN = 5
const CHAT_GAP_SPREAD = 5

// ---------------------------------------------------------------------------
// Procedural textures (pure data, no canvas — works in tests and workers)
// ---------------------------------------------------------------------------

function makeDataTexture(size: number, pixel: (u: number, v: number, x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x + 0.5) / size * 2 - 1
      const v = (y + 0.5) / size * 2 - 1
      const [r, g, b, a] = pixel(u, v, x, y)
      const index = (y * size + x) * 4
      data[index] = r
      data[index + 1] = g
      data[index + 2] = b
      data[index + 3] = a
    }
  }
  return data
}

function toTexture(data: Uint8Array, size: number, repeat = false) {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
  }
  texture.needsUpdate = true
  return texture
}

/** Heart alpha: 1 inside, soft edge, plus a faint glow halo. v points up. */
export function heartTextureData(size = 64): Uint8Array {
  return makeDataTexture(size, (u, v) => {
    const x = u * 1.28
    const y = v * 1.28 + 0.18
    const a = x * x + y * y - 1
    const f = a * a * a - x * x * y * y * y
    const inside = 1 - THREE.MathUtils.smoothstep(f, -0.02, 0.03)
    const r = Math.hypot(u, v)
    const halo = Math.max(0, 1 - r) ** 2 * 0.35
    const alpha = Math.min(1, inside + halo)
    const core = inside > 0.5 ? 255 : 230
    return [255, core, core, Math.round(alpha * 255)]
  })
}

export function sparkleTextureData(size = 64): Uint8Array {
  return makeDataTexture(size, (u, v) => {
    const ax = Math.abs(u)
    const ay = Math.abs(v)
    const star = Math.exp(-ax * 16) * Math.exp(-ay * 2.4) + Math.exp(-ay * 16) * Math.exp(-ax * 2.4)
    const diag = Math.exp(-Math.abs(ax - ay) * 14) * Math.exp(-(ax + ay) * 3.2) * 0.45
    const core = Math.exp(-(u * u + v * v) * 30)
    const alpha = Math.min(1, star + diag + core)
    return [255, 255, 255, Math.round(alpha * 255)]
  })
}

function smokeTextureData(size = 64): Uint8Array {
  const random = createCompanionRandom(7)
  const lumps = Array.from({ length: 7 }, () => ({
    x: (random() - 0.5) * 0.8,
    y: (random() - 0.5) * 0.8,
    r: 0.35 + random() * 0.3,
  }))
  return makeDataTexture(size, (u, v) => {
    let density = 0
    for (const lump of lumps) {
      const d = Math.hypot(u - lump.x, v - lump.y) / lump.r
      density += Math.max(0, 1 - d * d)
    }
    const alpha = Math.min(1, density * 0.55) * Math.max(0, 1 - Math.hypot(u, v))
    return [255, 255, 255, Math.round(alpha * 255)]
  })
}

function lipsTextureData(size = 64): Uint8Array {
  return makeDataTexture(size, (u, v) => {
    // Upper lip: two lobes with a cupid's bow notch; lower lip: one wide lobe.
    const upperLeft = ((u + 0.3) / 0.42) ** 2 + ((v - 0.12) / 0.22) ** 2
    const upperRight = ((u - 0.3) / 0.42) ** 2 + ((v - 0.12) / 0.22) ** 2
    const lower = (u / 0.72) ** 2 + ((v + 0.12) / 0.28) ** 2
    const inside = Math.min(upperLeft, upperRight, lower)
    const seam = Math.abs(v - 0.0) < 0.035 && Math.abs(u) < 0.6 ? 0.45 : 1
    const alpha = (1 - THREE.MathUtils.smoothstep(inside, 0.85, 1)) * seam
    return [255, 255, 255, Math.round(alpha * 255)]
  })
}

/** 5x7 bitmap glyphs for the "LUCKY" lettering on her waistband. */
const LUCKY_GLYPHS: Record<string, readonly string[]> = {
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
}

/** True when (u, v) hits a lit pixel of `text` laid out in the box (u: -w/2..w/2, v: v0..v1). */
export function hitsLuckyText(text: string, u: number, v: number, width: number, v0: number, v1: number): boolean {
  const columns = text.length * 6 - 1
  const column = Math.floor(((u + width / 2) / width) * columns)
  const row = Math.floor(((v1 - v) / (v1 - v0)) * 7)
  if (column < 0 || column >= columns || row < 0 || row >= 7) return false
  const letter = text[Math.floor(column / 6)] ?? ''
  const glyph = LUCKY_GLYPHS[letter]
  const within = column % 6
  return Boolean(glyph && within < 5 && glyph[row]![within] === '1')
}

export const WAISTBAND_COLORS = {
  black: [34, 32, 40],
  pink: [255, 79, 154],
} as const

/**
 * Gym-shorts waistband: black elastic with hot-pink edge trim and pink
 * "LUCKY" lettering centred on the front (u = 0.5 is +Z, v runs upward).
 */
export function waistbandTextureData(width = 1024, height = 48): Uint8Array {
  const data = new Uint8Array(width * height * 4)
  const { black, pink } = WAISTBAND_COLORS
  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) / width - 0.5
      let color: readonly number[] = black
      if (v < 0.14 || v > 0.86) color = pink
      else if (Math.abs(u) < 0.07 && hitsLuckyText('LUCKY', u, v, 0.105, 0.28, 0.72)) color = pink
      const index = (y * width + x) * 4
      data[index] = color[0]!
      data[index + 1] = color[1]!
      data[index + 2] = color[2]!
      data[index + 3] = 255
    }
  }
  return data
}

/** Iris disc: aqua-to-sapphire iris, limbal ring, pupil, lid shadow and two catchlights (v up). */
export function irisTextureData(size = 64): Uint8Array {
  return makeDataTexture(size, (u, v) => {
    const r = Math.hypot(u, v)
    if (r > 1) return [0, 0, 0, 255]
    const angle = Math.atan2(v, u)
    const streak = 0.86 + 0.14 * Math.sin(angle * 23) * Math.sin(angle * 7 + r * 9)
    const t = THREE.MathUtils.clamp((r - 0.36) / 0.56, 0, 1)
    let color = [
      (96 + (28 - 96) * t) * streak,
      (190 + (92 - 190) * t) * streak,
      (205 + (168 - 205) * t) * streak,
    ]
    if (r > 0.84) color = color.map(value => value * 0.32)
    if (r < 0.36) color = [16, 10, 20]
    const lid = 1 - 0.5 * THREE.MathUtils.smoothstep(v, 0.05, 0.85)
    color = color.map(value => value * lid)
    const big = Math.hypot(u + 0.3, v - 0.36) < 0.17
    const small = Math.hypot(u - 0.32, v + 0.3) < 0.08
    if (big || small) color = [255, 255, 255]
    return [Math.round(color[0]!), Math.round(color[1]!), Math.round(color[2]!), 255]
  })
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

let sharedRamp: THREE.DataTexture | null = null
function getRamp() {
  if (sharedRamp) return sharedRamp
  const steps = new Uint8Array([84, 150, 214, 255])
  sharedRamp = new THREE.DataTexture(steps, steps.length, 1, THREE.RedFormat)
  sharedRamp.minFilter = THREE.NearestFilter
  sharedRamp.magFilter = THREE.NearestFilter
  sharedRamp.generateMipmaps = false
  sharedRamp.needsUpdate = true
  return sharedRamp
}

const PALETTE = {
  skin: '#f6c7a3',
  skinShade: '#eab091',
  blush: '#ff7f8f',
  hair: '#fad77e',
  hairDeep: '#e2ae52',
  hairLight: '#fff0b8',
  fabric: '#2a2731',
  pink: '#ff4f9a',
  gold: '#ffc93c',
  sneaker: '#f1ede8',
  silver: '#d8dee9',
  lips: '#cf1038',
  pupil: '#141018',
  lash: '#140a10',
  brow: '#8f5f28',
  eyeshadow: '#c27878',
  cherry: '#e2162c',
  straw: '#ff3d6e',
  cream: '#fff1dc',
  glass: '#e6f6ff',
  drinkTop: '#ffa531',
  drinkBottom: '#ff2f6d',
  umbrella: '#19c6b3',
  white: '#fffaf6',
  ink: '#1a0d12',
} as const

interface MaterialSet {
  skin: THREE.MeshToonMaterial
  skinShade: THREE.MeshToonMaterial
  hair: THREE.MeshToonMaterial
  hairDeep: THREE.MeshToonMaterial
  hairLight: THREE.MeshToonMaterial
  fabric: THREE.MeshToonMaterial
  waistband: THREE.MeshToonMaterial
  pink: THREE.MeshToonMaterial
  gold: THREE.MeshToonMaterial
  sneaker: THREE.MeshToonMaterial
  silver: THREE.MeshToonMaterial
  lips: THREE.MeshToonMaterial
  gloss: THREE.MeshBasicMaterial
  eyeWhite: THREE.MeshBasicMaterial
  iris: THREE.MeshBasicMaterial
  eyeshadow: THREE.MeshToonMaterial
  pupil: THREE.MeshBasicMaterial
  glint: THREE.MeshBasicMaterial
  lash: THREE.MeshBasicMaterial
  brow: THREE.MeshBasicMaterial
  cherry: THREE.MeshToonMaterial
  straw: THREE.MeshToonMaterial
  cream: THREE.MeshToonMaterial
  glass: THREE.MeshToonMaterial
  drinkTop: THREE.MeshToonMaterial
  drinkBottom: THREE.MeshToonMaterial
  umbrella: THREE.MeshToonMaterial
  blush: THREE.MeshBasicMaterial
  outline: THREE.MeshBasicMaterial
  outlineThin: THREE.MeshBasicMaterial
  textures: THREE.Texture[]
  all: THREE.Material[]
}

function toon(color: THREE.ColorRepresentation, lift = 0.2, extra: THREE.MeshToonMaterialParameters = {}) {
  const base = new THREE.Color(color)
  const material = new THREE.MeshToonMaterial({
    color: base,
    gradientMap: getRamp(),
    emissive: base.clone().multiplyScalar(lift),
    ...extra,
  })
  return material
}

function createOutlineMaterial(width: number) {
  const material = new THREE.MeshBasicMaterial({ color: PALETTE.ink, side: THREE.BackSide })
  material.name = 'companion-outline'
  material.onBeforeCompile = shader => {
    shader.uniforms.outlineWidth = { value: width }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float outlineWidth;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  transformed += normalize(normal) * outlineWidth;'
      )
  }
  material.customProgramCacheKey = () => `companion-outline-${width}`
  return material
}

function createMaterials(): MaterialSet {
  const bandTexture = new THREE.DataTexture(waistbandTextureData(1024, 48), 1024, 48, THREE.RGBAFormat)
  bandTexture.colorSpace = THREE.SRGBColorSpace
  bandTexture.wrapS = THREE.RepeatWrapping
  bandTexture.magFilter = THREE.LinearFilter
  bandTexture.minFilter = THREE.LinearMipmapLinearFilter
  bandTexture.generateMipmaps = true
  bandTexture.anisotropy = 4
  bandTexture.needsUpdate = true
  const irisTexture = toTexture(irisTextureData(64), 64)
  const set = {
    skin: toon(PALETTE.skin, 0.3),
    skinShade: toon(PALETTE.skinShade, 0.26),
    hair: toon(PALETTE.hair, 0.24),
    hairDeep: toon(PALETTE.hairDeep, 0.2),
    hairLight: toon(PALETTE.hairLight, 0.22),
    // Matte black performance fabric (a little lift so the toon steps still read).
    fabric: toon(PALETTE.fabric, 0.16),
    waistband: toon('#ffffff', 0, { map: bandTexture, emissive: new THREE.Color(0.16, 0.16, 0.16), emissiveMap: bandTexture }),
    pink: toon(PALETTE.pink, 0.35),
    gold: toon(PALETTE.gold, 0.4),
    sneaker: toon(PALETTE.sneaker, 0.14),
    silver: toon(PALETTE.silver, 0.36),
    lips: toon(PALETTE.lips, 0.28),
    gloss: new THREE.MeshBasicMaterial({ color: '#ffd9e2', transparent: true, opacity: 0.85, depthWrite: false }),
    eyeWhite: new THREE.MeshBasicMaterial({ color: PALETTE.white }),
    iris: new THREE.MeshBasicMaterial({ map: irisTexture }),
    eyeshadow: toon(PALETTE.eyeshadow, 0.3),
    pupil: new THREE.MeshBasicMaterial({ color: PALETTE.pupil }),
    glint: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.2), toneMapped: false }),
    lash: new THREE.MeshBasicMaterial({ color: PALETTE.lash }),
    brow: new THREE.MeshBasicMaterial({ color: PALETTE.brow }),
    cherry: toon(PALETTE.cherry, 0.25),
    straw: toon(PALETTE.straw, 0.3),
    cream: toon(PALETTE.cream, 0.3),
    glass: toon(PALETTE.glass, 0.4, { transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }),
    drinkTop: toon(PALETTE.drinkTop, 0.4),
    drinkBottom: toon(PALETTE.drinkBottom, 0.35),
    umbrella: toon(PALETTE.umbrella, 0.3, { side: THREE.DoubleSide }),
    blush: new THREE.MeshBasicMaterial({ color: PALETTE.blush, transparent: true, opacity: 0.22, depthWrite: false }),
    outline: createOutlineMaterial(0.011),
    outlineThin: createOutlineMaterial(0.0065),
  }
  return {
    ...set,
    textures: [bandTexture, irisTexture],
    all: (Object.values(set) as unknown[]).filter((value): value is THREE.Material => value instanceof THREE.Material),
  }
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

interface Part {
  geometry: THREE.BufferGeometry
  matrix: THREE.Matrix4
}

function part(
  geometry: THREE.BufferGeometry,
  position: [number, number, number] = [0, 0, 0],
  rotation: [number, number, number] = [0, 0, 0],
  scale: [number, number, number] = [1, 1, 1]
): Part {
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation)),
    new THREE.Vector3(...scale)
  )
  return { geometry, matrix }
}

/** A part already built in its final coordinates. */
function asIs(geometry: THREE.BufferGeometry): Part {
  return { geometry, matrix: new THREE.Matrix4() }
}

/** A flattened blob lying on a surface: its local +Z is aligned to `normal`. */
function partOnSurface(
  geometry: THREE.BufferGeometry,
  position: THREE.Vector3,
  normal: THREE.Vector3,
  spin = 0,
  scale: [number, number, number] = [1, 1, 1]
): Part {
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal.clone().normalize())
  quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), spin))
  const matrix = new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(...scale))
  return { geometry, matrix }
}

/** Merges transformed parts into one geometry (position + normal + uv), baking scale so outlines stay even. */
function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const normalMatrix = new THREE.Matrix3()
  const vertex = new THREE.Vector3()
  const normal = new THREE.Vector3()
  let offset = 0
  for (const { geometry, matrix } of parts) {
    const position = geometry.getAttribute('position') as THREE.BufferAttribute
    const normalAttribute = geometry.getAttribute('normal') as THREE.BufferAttribute | undefined
    const uv = geometry.getAttribute('uv') as THREE.BufferAttribute | undefined
    normalMatrix.getNormalMatrix(matrix)
    for (let index = 0; index < position.count; index += 1) {
      vertex.fromBufferAttribute(position, index).applyMatrix4(matrix)
      positions.push(vertex.x, vertex.y, vertex.z)
      if (normalAttribute) {
        normal.fromBufferAttribute(normalAttribute, index).applyMatrix3(normalMatrix).normalize()
        normals.push(normal.x, normal.y, normal.z)
      } else {
        normals.push(0, 1, 0)
      }
      if (uv) uvs.push(uv.getX(index), uv.getY(index))
      else uvs.push(0, 0)
    }
    if (geometry.index) {
      for (let index = 0; index < geometry.index.count; index += 1) indices.push(geometry.index.getX(index) + offset)
    } else {
      for (let index = 0; index < position.count; index += 1) indices.push(index + offset)
    }
    offset += position.count
    geometry.dispose()
  }
  const merged = new THREE.BufferGeometry()
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  merged.setIndex(indices)
  merged.computeBoundingSphere()
  return merged
}

function sphere(radius: number, w = 20, h = 14) {
  return new THREE.SphereGeometry(radius, w, h)
}

function lathe(points: Array<[number, number]>, segments = 28) {
  // LatheGeometry normals face outward only when the profile runs bottom -> top.
  const ordered = points[0]![1] > points[points.length - 1]![1] ? [...points].reverse() : points
  return new THREE.LatheGeometry(ordered.map(([r, y]) => new THREE.Vector2(r, y)), segments)
}

/**
 * Indexed grid surface. `s` runs across (toward +X at the front), `t` runs
 * upward, so front faces point outward. `wrapS` welds the normals of the
 * s = 0 / s = 1 seam of a closed ring.
 */
function gridSurface(
  rows: number,
  cols: number,
  point: (s: number, t: number, out: THREE.Vector3) => void,
  wrapS = false
): THREE.BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const p = new THREE.Vector3()
  for (let i = 0; i <= rows; i += 1) {
    const t = i / rows
    for (let j = 0; j <= cols; j += 1) {
      const s = j / cols
      point(s, t, p)
      positions.push(p.x, p.y, p.z)
      uvs.push(s, t)
    }
  }
  const row = cols + 1
  for (let i = 0; i < rows; i += 1) {
    for (let j = 0; j < cols; j += 1) {
      const a = i * row + j
      const b = a + 1
      const c = a + row
      const d = c + 1
      indices.push(a, b, c, b, d, c)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  if (wrapS) {
    const normal = geometry.getAttribute('normal') as THREE.BufferAttribute
    const n = new THREE.Vector3()
    const m = new THREE.Vector3()
    for (let i = 0; i <= rows; i += 1) {
      const a = i * row
      const b = a + cols
      n.fromBufferAttribute(normal, a).add(m.fromBufferAttribute(normal, b))
      if (n.lengthSq() > 1e-12) n.normalize()
      normal.setXYZ(a, n.x, n.y, n.z)
      normal.setXYZ(b, n.x, n.y, n.z)
    }
  }
  return geometry
}

/**
 * Tube along a smooth curve with a radius profile. `squash` flattens it toward
 * `center(point)` (1 = round, 0.4 = a flat strap lying on that surface).
 */
function shapedTube(
  points: ReadonlyArray<readonly [number, number, number]>,
  radius: (t: number) => number,
  options: { segments?: number; radial?: number; squash?: number; center?: (p: THREE.Vector3) => THREE.Vector3; closed?: boolean } = {}
): THREE.BufferGeometry {
  const { segments = 24, radial = 8, squash = 1, center, closed = false } = options
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)), closed, 'centripetal')
  const tube = new THREE.TubeGeometry(curve, segments, 1, radial, closed)
  const position = tube.getAttribute('position') as THREE.BufferAttribute
  const offset = new THREE.Vector3()
  const toward = new THREE.Vector3()
  const c = new THREE.Vector3()
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments
    curve.getPointAt(closed ? t % 1 : t, c)
    const r = radius(t)
    const flatten = squash !== 1 && center
    if (flatten) toward.copy(c).sub(center(c)).normalize()
    for (let j = 0; j <= radial; j += 1) {
      const index = i * (radial + 1) + j
      offset.fromBufferAttribute(position, index).sub(c)
      if (flatten) offset.addScaledVector(toward, offset.dot(toward) * (squash - 1))
      position.setXYZ(index, c.x + offset.x * r, c.y + offset.y * r, c.z + offset.z * r)
    }
  }
  tube.computeVertexNormals()
  return tube
}

/** Radius profile for a lock of hair: fat root, slim wavy end, rounded tip. */
function lockRadius(r0: number, r1: number) {
  return (t: number) => {
    const base = r0 + (r1 - r0) * Math.pow(t, 0.85)
    const tip = t > 0.86 ? Math.sqrt(Math.max(0, 1 - ((t - 0.86) / 0.14) ** 2)) : 1
    const root = t < 0.06 ? 0.55 + 0.45 * Math.sqrt(t / 0.06) : 1
    return Math.max(0.0015, base * tip * root)
  }
}

/** Uniform Catmull-Rom through (y, value) keys (clamped outside). */
function sampleCurve(keys: ReadonlyArray<readonly [number, number]>, y: number): number {
  if (y <= keys[0]![0]) return keys[0]![1]
  const last = keys.length - 1
  if (y >= keys[last]![0]) return keys[last]![1]
  let index = 0
  while (index < last - 1 && y > keys[index + 1]![0]) index += 1
  const [y1, p1] = keys[index]!
  const [y2, p2] = keys[index + 1]!
  const p0 = keys[Math.max(0, index - 1)]![1]
  const p3 = keys[Math.min(last, index + 2)]![1]
  const t = (y - y1) / (y2 - y1)
  const t2 = t * t
  const t3 = t2 * t
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
}

/** Adds a mesh (and optional ink outline, optionally with its own hull geometry) to a parent. */
function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  outline: THREE.Material | null,
  position: [number, number, number] = [0, 0, 0],
  hull: THREE.BufferGeometry = geometry
) {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(...position)
  mesh.castShadow = true
  parent.add(mesh)
  if (outline) {
    const shell = new THREE.Mesh(hull, outline)
    shell.name = 'outline'
    shell.castShadow = false
    mesh.add(shell)
  }
  return mesh
}

// ---------------------------------------------------------------------------
// Body shape (model space: feet on y = 0, facing +Z)
// ---------------------------------------------------------------------------

/** Body silhouette: [y, x-radius] from the crotch to the base of the neck. */
const BODY_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [1.12, 0.0], [1.135, 0.075], [1.165, 0.132], [1.21, 0.17], [1.27, 0.186], [1.33, 0.181],
  [1.4, 0.162], [1.46, 0.139], [1.52, 0.127], [1.58, 0.129], [1.65, 0.14], [1.72, 0.15],
  [1.8, 0.156], [1.87, 0.153], [1.92, 0.141], [1.955, 0.108], [1.985, 0.0],
]
/** Front-to-back depth as a fraction of the width, by height. */
const BODY_DEPTH: ReadonlyArray<readonly [number, number]> = [
  [1.12, 0.82], [1.3, 0.78], [1.5, 0.73], [1.7, 0.67], [1.9, 0.63], [1.985, 0.6],
]
const WAIST_Y = 1.5

function bodyRadius(y: number) {
  return Math.max(0, sampleCurve(BODY_PROFILE, y))
}
function bodyDepth(y: number) {
  return sampleCurve(BODY_DEPTH, y)
}
/** Pelvis and torso overlap around the waist pivot; each tucks just inside the other past it. */
function pelvisRadius(y: number) {
  return bodyRadius(y) - (y > WAIST_Y ? Math.min(0.012, (y - WAIST_Y) * 0.6) : 0)
}
function torsoRadius(y: number) {
  return bodyRadius(y) - (y < WAIST_Y ? Math.min(0.012, (WAIST_Y - y) * 0.6) : 0)
}

function bodyPoint(phi: number, y: number, offset: number, radius: (y: number) => number, out: THREE.Vector3) {
  const r = radius(y)
  return out.set((r + offset) * Math.sin(phi), y, (r * bodyDepth(y) + offset) * Math.cos(phi))
}

/** A closed ring of body surface between two heights (optionally varying with phi), shifted by -pivotY. */
function bodyShell(
  yFrom: number | ((phi: number) => number),
  yTo: number | ((phi: number) => number),
  radius: (y: number) => number,
  offset: number,
  pivotY: number,
  rows = 18,
  cols = 40
) {
  const from = typeof yFrom === 'number' ? () => yFrom : yFrom
  const to = typeof yTo === 'number' ? () => yTo : yTo
  return gridSurface(rows, cols, (s, t, out) => {
    const phi = -Math.PI + Math.PI * 2 * s
    const y = from(phi) + (to(phi) - from(phi)) * t
    bodyPoint(phi, y, offset, radius, out)
    out.y -= pivotY
  }, true)
}

/** The bust: two soft ellipsoids on the chest (model space). */
const BUST = { x: 0.068, y: 1.786, z: 0.082, r: 0.071, sx: 1, sy: 0.92, sz: 0.9 } as const

/** Distance from the body axis (0, y, 0) along the horizontal direction of `phi` to the far side of a bust ellipsoid. */
function bustReach(phi: number, y: number): number {
  const base = bodyPoint(phi, y, 0, torsoRadius, new THREE.Vector3())
  const direction = new THREE.Vector3(base.x, 0, base.z)
  if (direction.lengthSq() < 1e-10) return 0
  direction.normalize()
  let reach = 0
  for (const side of [1, -1] as const) {
    const ax = BUST.r * BUST.sx
    const ay = BUST.r * BUST.sy
    const az = BUST.r * BUST.sz
    const ox = (0 - side * BUST.x) / ax
    const oy = (y - BUST.y) / ay
    const oz = (0 - BUST.z) / az
    const dx = direction.x / ax
    const dz = direction.z / az
    const a = dx * dx + dz * dz
    const b = ox * dx + oz * dz
    const c = ox * ox + oy * oy + oz * oz - 1
    const disc = b * b - a * c
    if (disc > 0) reach = Math.max(reach, (-b + Math.sqrt(disc)) / a)
  }
  return reach
}

/** Sports-bra surface radius: hugs the ribs and smooths across the bust like compression fabric. */
function braReach(phi: number, y: number): number {
  const raw = (angle: number) => {
    const base = bodyPoint(angle, y, 0, torsoRadius, new THREE.Vector3())
    return Math.max(Math.hypot(base.x, base.z), bustReach(angle, y))
  }
  let best = raw(phi)
  for (let step = 1; step <= 10; step += 1) {
    const delta = step * 0.05
    best = Math.max(best, raw(phi + delta) * Math.cos(delta), raw(phi - delta) * Math.cos(delta))
  }
  return best
}

function braPoint(phi: number, y: number, offset: number, out: THREE.Vector3) {
  const reach = braReach(phi, y) + offset
  const base = bodyPoint(phi, y, 0, torsoRadius, out)
  const length = Math.hypot(base.x, base.z) || 1
  return out.set((base.x / length) * reach, y, (base.z / length) * reach)
}

const BRA_BOTTOM_Y = 1.695
/** Scooped front neckline, a touch higher under the arms, low racer-back. */
function braTopY(phi: number) {
  return 1.872 - 0.024 * Math.exp(-((phi / 0.34) ** 2)) - 0.036 * ((1 - Math.cos(phi)) / 2) ** 2
}
const SHORTS_TOP_Y = 1.432
const WAISTBAND_TOP_Y = 1.476

// ---------------------------------------------------------------------------
// Rig
// ---------------------------------------------------------------------------

interface ArmRig {
  side: 1 | -1
  shoulder: THREE.Group
  elbow: THREE.Group
  hand: THREE.Group
  upperLength: number
  lowerLength: number
}

interface LegRig {
  side: 1 | -1
  thigh: THREE.Group
  knee: THREE.Group
  foot: THREE.Group
  /** Hip joint in hips-group space. */
  hip: THREE.Vector3
  /** Ankle in model space (her heels stay planted). */
  ankle: THREE.Vector3
  pole: THREE.Vector3
  upperLength: number
  lowerLength: number
}

interface EyeRig {
  group: THREE.Group
  iris: THREE.Group
  lid: THREE.Group
}

interface CompanionRig {
  model: THREE.Group
  hips: THREE.Group
  torso: THREE.Group
  head: THREE.Group
  hairLeft: THREE.Group
  hairRight: THREE.Group
  hairBack: THREE.Group
  bangs: THREE.Group
  eyes: [EyeRig, EyeRig]
  brows: [THREE.Group, THREE.Group]
  mouth: THREE.Group
  upperLip: THREE.Mesh
  lowerLip: THREE.Mesh
  earrings: THREE.Group[]
  arms: [ArmRig, ArmRig]
  legs: [LegRig, LegRig]
  /** Round silver tray (model space, placed each frame). */
  tray: THREE.Group
  /** The tropical cocktail normally riding on the tray (model space, placed each frame). */
  cocktail: THREE.Group
  materials: MaterialSet
}

/** Model-space pivots. */
const PIVOT = {
  hips: new THREE.Vector3(0, 1.3, 0),
  torso: new THREE.Vector3(0, WAIST_Y, 0),
  neck: new THREE.Vector3(0, 2.025, -0.005),
  shoulder: new THREE.Vector3(0.188, 1.952, -0.012),
} as const

const HEAD_CENTER_Y = 0.2 // above the neck pivot
const HEAD_RADIUS = 0.155

/** Leg layout: hip joints (hips space), planted ankles (model space), knee poles. */
const LEG_LAYOUT = {
  hipX: 0.094,
  thigh: 0.63,
  shin: 0.585,
  /** Her left leg (+X) takes the weight; her right knee pops forward, heel up. */
  support: { ankle: [0.082, 0.1, -0.01], yaw: 0.3, pitch: 0, pole: [0.1, 0, 1] },
  relaxed: { ankle: [-0.03, 0.126, 0.1], yaw: -0.08, pitch: 0.22, pole: [0.45, 0, 1] },
} as const

function buildLeg(model: THREE.Group, materials: MaterialSet, side: 1 | -1): LegRig {
  const layout = side === 1 ? LEG_LAYOUT.support : LEG_LAYOUT.relaxed
  const upperLength = LEG_LAYOUT.thigh
  const lowerLength = LEG_LAYOUT.shin
  const thigh = new THREE.Group()
  thigh.name = 'thigh'
  model.add(thigh)
  const thighProfile: Array<[number, number]> = [
    [0.0, 0.085],
    [0.07, 0.07],
    [0.092, 0.0],
    [0.091, -0.1],
    [0.083, -0.27],
    [0.068, -0.45],
    [0.052, -0.59],
    [0.047, -upperLength],
    [0.0, -upperLength - 0.03],
  ]
  const thighSkin = lathe(thighProfile, 20)
  thighSkin.scale(1, 1, 0.94)
  addMesh(thigh, thighSkin, materials.skin, materials.outlineThin)

  // Bike-shorts leg with a hot-pink hem.
  const hem = -0.19
  const sleeve = lathe(
    [
      [0.078, 0.085],
      [0.098, 0.0],
      [0.097, -0.08],
      [0.095, hem + 0.02],
      [0.096, hem],
    ],
    24
  )
  sleeve.scale(1, 1, 0.95)
  addMesh(thigh, sleeve, materials.fabric, materials.outlineThin)
  const hemBand = new THREE.TorusGeometry(0.0955, 0.006, 6, 28)
  hemBand.rotateX(Math.PI / 2)
  hemBand.scale(1, 1, 0.95)
  hemBand.translate(0, hem + 0.004, 0)
  addMesh(thigh, hemBand, materials.pink, null)

  const knee = new THREE.Group()
  knee.position.set(0, -upperLength, 0)
  thigh.add(knee)
  const shin = lathe(
    [
      [0.0, 0.035],
      [0.05, 0.012],
      [0.051, -0.06],
      [0.053, -0.15],
      [0.043, -0.3],
      [0.03, -0.47],
      [0.026, -lowerLength],
      [0.0, -lowerLength - 0.02],
    ],
    18
  )
  // Calf: fuller at the back.
  const shinPosition = shin.getAttribute('position') as THREE.BufferAttribute
  for (let index = 0; index < shinPosition.count; index += 1) {
    const y = shinPosition.getY(index)
    const z = shinPosition.getZ(index)
    const calf = Math.exp(-(((y + 0.16) / 0.11) ** 2))
    shinPosition.setZ(index, z < 0 ? z * (1 + 0.28 * calf) : z * 0.94)
  }
  shin.computeVertexNormals()
  addMesh(knee, shin, materials.skin, materials.outlineThin)

  // Clean white sneaker + ankle sock; pink swoosh accents.
  const foot = new THREE.Group()
  foot.name = 'sneaker'
  foot.position.set(layout.ankle[0], layout.ankle[1], layout.ankle[2])
  foot.rotation.set(layout.pitch, layout.yaw, 0, 'YXZ')
  model.add(foot)
  const ground = -0.1
  const shoe = mergeParts([
    part(new THREE.CylinderGeometry(0.034, 0.037, 0.055, 16, 1, true), [0, -0.004, -0.004]),
    part(sphere(0.05, 18, 12), [0, ground + 0.047, 0.032], [0.08, 0, 0], [1.02, 0.9, 2.05]),
    part(new THREE.CapsuleGeometry(0.052, 0.12, 4, 14), [0, ground + 0.016, 0.03], [Math.PI / 2, 0, 0], [1.08, 1, 0.34]),
  ])
  addMesh(foot, shoe, materials.sneaker, materials.outlineThin)
  const accents = mergeParts(([1, -1] as const).flatMap(s => [
    part(sphere(0.03, 12, 8), [s * 0.05, ground + 0.045, 0.035], [0, s * 0.12, s * -0.35], [0.2, 0.34, 1.35]),
  ]).concat([
    part(new THREE.TorusGeometry(0.035, 0.006, 6, 18), [0, 0.02, -0.004], [Math.PI / 2, 0, 0]),
  ]))
  addMesh(foot, accents, materials.pink, null)

  return {
    side,
    thigh,
    knee,
    foot,
    hip: new THREE.Vector3(side * LEG_LAYOUT.hipX, 0, 0),
    ankle: new THREE.Vector3(layout.ankle[0], layout.ankle[1], layout.ankle[2]),
    pole: new THREE.Vector3(layout.pole[0], layout.pole[1], layout.pole[2]),
    upperLength,
    lowerLength,
  }
}

function buildHips(hips: THREE.Group, materials: MaterialSet) {
  const pivotY = PIVOT.hips.y
  // Skin (only the upper edge ever shows, above the waistband); its outline stops at the waist.
  const pelvis = bodyShell(1.12, 1.57, pelvisRadius, 0, pivotY, 22, 40)
  const pelvisHull = bodyShell(1.12, WAIST_Y, pelvisRadius, 0, pivotY, 18, 40)
  addMesh(hips, pelvis, materials.skin, materials.outline, [0, 0, 0], pelvisHull)

  // High-waisted black bike shorts.
  const shorts = bodyShell(1.12, SHORTS_TOP_Y + 0.004, pelvisRadius, 0.006, pivotY, 16, 40)
  addMesh(hips, shorts, materials.fabric, materials.outline)
  // Wide waistband with "LUCKY" across the front.
  const band = bodyShell(SHORTS_TOP_Y - 0.004, WAISTBAND_TOP_Y, pelvisRadius, 0.0095, pivotY, 3, 72)
  addMesh(hips, band, materials.waistband, materials.outlineThin)
}

function buildTorso(torso: THREE.Group, materials: MaterialSet) {
  const pivotY = PIVOT.torso.y
  const bust = ([1, -1] as const).map(side => part(
    sphere(BUST.r, 20, 14),
    [side * BUST.x, BUST.y - pivotY, BUST.z],
    [0, side * 0.12, 0],
    [BUST.sx, BUST.sy, BUST.sz]
  ))
  const shoulders = ([1, -1] as const).map(side => part(
    new THREE.CapsuleGeometry(0.047, 0.12, 6, 14),
    [side * 0.122, 1.962 - pivotY, -0.012],
    [0, 0, Math.PI / 2 - side * 0.2],
    [1, 1, 0.82]
  ))
  const neck = part(lathe([[0.0, 1.9], [0.052, 1.92], [0.044, 1.98], [0.041, 2.06], [0.043, 2.13], [0.0, 2.14]], 18), [0, -pivotY, -0.006])
  const skinParts = () => [
    asIs(bodyShell(1.44, 1.985, torsoRadius, 0, pivotY, 24, 40)),
    ...bust.map(entry => ({ geometry: entry.geometry.clone(), matrix: entry.matrix })),
    ...shoulders.map(entry => ({ geometry: entry.geometry.clone(), matrix: entry.matrix })),
    { geometry: neck.geometry.clone(), matrix: neck.matrix },
  ]
  const body = mergeParts(skinParts())
  const hullParts = skinParts()
  hullParts[0] = asIs(bodyShell(WAIST_Y, 1.985, torsoRadius, 0, pivotY, 20, 40))
  const hull = mergeParts(hullParts)
  ;[...bust, ...shoulders, neck].forEach(entry => entry.geometry.dispose())
  addMesh(torso, body, materials.skin, materials.outline, [0, 0, 0], hull)

  // Navel.
  const navelY = 1.555
  const navelZ = torsoRadius(navelY) * bodyDepth(navelY)
  const navel = sphere(0.008, 10, 6)
  navel.scale(0.75, 1.3, 0.35)
  addMesh(torso, navel, materials.skinShade, null, [0, navelY - pivotY, navelZ - 0.0005])

  // Black sports-bra crop top: compression shell, rolled neckline, racer-back straps.
  const shell = gridSurface(14, 56, (s, t, out) => {
    const phi = -Math.PI + Math.PI * 2 * s
    const y = BRA_BOTTOM_Y + (braTopY(phi) - BRA_BOTTOM_Y) * t
    braPoint(phi, y, 0.006, out)
    out.y -= pivotY
  }, true)
  const neckline: Array<[number, number, number]> = []
  for (let index = 0; index < 48; index += 1) {
    const phi = -Math.PI + (index / 48) * Math.PI * 2
    const p = braPoint(phi, braTopY(phi) - 0.002, 0.004, new THREE.Vector3())
    neckline.push([p.x, p.y - pivotY, p.z])
  }
  const trim = shapedTube(neckline, () => 0.0065, { segments: 96, radial: 6, closed: true })
  // Wide straps: up the chest, over the shoulder by the neck, crossing into a racer-back.
  const straps = ([1, -1] as const).map(side => {
    const on = (phi: number, y: number, offset = 0.011) => {
      const p = bodyPoint(side * phi, y, offset, torsoRadius, new THREE.Vector3())
      return [p.x, p.y - pivotY, p.z] as [number, number, number]
    }
    const start = braPoint(side * 0.62, braTopY(side * 0.62) - 0.012, 0.005, new THREE.Vector3())
    const points: Array<[number, number, number]> = [
      [start.x, start.y - pivotY, start.z],
      on(0.66, 1.91),
      [side * 0.086, 1.972 - pivotY, 0.043],
      [side * 0.082, 2.03 - pivotY, -0.012],
      [side * 0.078, 1.975 - pivotY, -0.07],
      on(Math.PI - 0.62, 1.915),
      on(Math.PI - 0.3, 1.87),
      on(Math.PI, braTopY(Math.PI) + 0.004, 0.01),
    ]
    // Flatten against the chest/back, and against the top of the shoulder where it goes over.
    const lay = (p: THREE.Vector3) => new THREE.Vector3(0, p.y - Math.max(0, p.y - (1.93 - pivotY)) * 4, 0)
    return asIs(shapedTube(points, () => 0.0135, { segments: 32, radial: 8, squash: 0.45, center: lay }))
  })
  addMesh(torso, mergeParts([asIs(shell), asIs(trim), ...straps]), materials.fabric, materials.outlineThin)

  // Hot-pink underband.
  const underband = gridSurface(2, 56, (s, t, out) => {
    const phi = -Math.PI + Math.PI * 2 * s
    braPoint(phi, BRA_BOTTOM_Y - 0.003 + 0.024 * t, 0.0095, out)
    out.y -= pivotY
  }, true)
  addMesh(torso, underband, materials.pink, materials.outlineThin)
}

function buildArm(torso: THREE.Group, materials: MaterialSet, side: 1 | -1): ArmRig {
  const upperLength = 0.33
  const lowerLength = 0.3
  const shoulder = new THREE.Group()
  shoulder.position.set(PIVOT.shoulder.x * side, PIVOT.shoulder.y - PIVOT.torso.y, PIVOT.shoulder.z)
  torso.add(shoulder)

  const upper = lathe(
    [
      [0.0, 0.034],
      [0.034, 0.024],
      [0.046, 0.0],
      [0.045, -0.07],
      [0.038, -0.2],
      [0.033, -upperLength],
      [0.0, -upperLength - 0.03],
    ],
    16
  )
  addMesh(shoulder, upper, materials.skin, materials.outlineThin)

  const elbow = new THREE.Group()
  elbow.position.set(0, -upperLength, 0)
  shoulder.add(elbow)
  const fore = lathe(
    [
      [0.0, 0.022],
      [0.032, 0.0],
      [0.032, -0.08],
      [0.027, -0.18],
      [0.021, -lowerLength + 0.01],
      [0.0, -lowerLength - 0.012],
    ],
    14
  )
  addMesh(elbow, fore, materials.skin, materials.outlineThin)
  // Gold bangle on the tray wrist, a hot-pink hair tie on the other.
  if (side === 1) {
    const bangles = mergeParts([
      part(new THREE.TorusGeometry(0.029, 0.0055, 6, 18), [0, -0.235, 0], [Math.PI / 2, 0, 0.1]),
      part(new THREE.TorusGeometry(0.028, 0.0045, 6, 18), [0, -0.255, 0], [Math.PI / 2, 0.15, 0]),
    ])
    addMesh(elbow, bangles, materials.gold, null)
  } else {
    const scrunchie = new THREE.TorusGeometry(0.03, 0.0105, 8, 20)
    scrunchie.rotateX(Math.PI / 2)
    scrunchie.translate(0, -0.25, 0)
    addMesh(elbow, scrunchie, materials.pink, null)
  }

  const hand = new THREE.Group()
  hand.position.set(0, -lowerLength, 0)
  elbow.add(hand)
  // Slim hand: palm, tapered fingers and a thumb.
  const palm = mergeParts([
    part(sphere(0.031, 14, 10), [0, -0.034, 0], [0, 0, 0], [0.78, 1.1, 0.42]),
    part(new THREE.CapsuleGeometry(0.0105, 0.058, 4, 8), [side * -0.011, -0.088, 0.002], [0, 0, side * 0.05]),
    part(new THREE.CapsuleGeometry(0.0105, 0.062, 4, 8), [side * 0.011, -0.091, 0.002], [0, 0, side * -0.04]),
    part(new THREE.CapsuleGeometry(0.0095, 0.034, 4, 8), [side * -0.027, -0.042, 0.016], [0.3, 0, side * 0.7]),
  ])
  addMesh(hand, palm, materials.skin, materials.outlineThin)

  return { side, shoulder, elbow, hand, upperLength, lowerLength }
}

/** Adult oval face: longer, slimmer jaw, soft cheekbones (applied to points around the head centre). */
function shapeHead(v: THREE.Vector3): THREE.Vector3 {
  const ny = v.y / HEAD_RADIUS
  const down = THREE.MathUtils.clamp(-ny, 0, 1)
  const taper = 1 - down * down * 0.36
  const cheek = 1 + 0.05 * Math.exp(-(((ny + 0.18) / 0.24) ** 2))
  const chin = v.z > 0 ? down * down * 0.014 : 0
  return v.set(v.x * 0.87 * taper * cheek, v.y * 1.12, v.z * 0.93 * (1 - down * 0.06) + chin)
}

/** A point on (or `lift` above) her head: `alpha` turns toward +X from the front, `theta` is down from the crown. */
function onHead(alpha: number, theta: number, lift: number): [number, number, number] {
  const r = HEAD_RADIUS + lift
  const v = shapeHead(new THREE.Vector3(Math.sin(theta) * Math.sin(alpha) * r, Math.cos(theta) * r, Math.sin(theta) * Math.cos(alpha) * r))
  return [v.x, v.y + HEAD_CENTER_Y, v.z]
}

function buildEye(head: THREE.Group, materials: MaterialSet, side: 1 | -1): EyeRig {
  const group = new THREE.Group()
  group.position.set(side * 0.056, HEAD_CENTER_Y + 0.006, 0.121)
  group.rotation.set(0, side * 0.36, side * 0.1)
  head.add(group)

  // Almond eye white (a small ellipsoid), iris disc, then an eyeshadow lid that
  // covers the top third of the iris for a relaxed, grown-up look.
  const axes = new THREE.Vector3(0.034, 0.0185, 0.013)
  const white = sphere(1, 20, 12)
  white.scale(axes.x, axes.y, axes.z)
  addMesh(group, white, materials.eyeWhite, materials.outlineThin)

  const iris = new THREE.Group()
  iris.position.set(0, -0.002, axes.z * 0.97)
  group.add(iris)
  addMesh(iris, new THREE.CircleGeometry(0.0172, 24), materials.iris, null)

  const lid = new THREE.Group()
  group.add(lid)
  const lidEdge = (alpha: number) => 1.3 + 0.32 * Math.sin(alpha) ** 2
  const lidScale = 1.16
  const lidPoint = (alpha: number, theta: number, extra: number, out: THREE.Vector3) => out.set(
    Math.sin(theta) * Math.sin(alpha) * axes.x * (lidScale + extra),
    Math.cos(theta) * axes.y * (lidScale + extra) + 0.0005,
    Math.sin(theta) * Math.cos(alpha) * axes.z * (lidScale + extra * 3) + 0.0012
  )
  const shadow = gridSurface(6, 20, (s, t, out) => {
    const alpha = -Math.PI * 0.62 + Math.PI * 1.24 * s
    lidPoint(alpha, lidEdge(alpha) * (1 - t), 0, out)
  })
  addMesh(lid, shadow, materials.eyeshadow, null)
  // Winged liner along the lid edge, flicking up at the outer corner, plus lashes.
  const liner: Array<[number, number, number]> = []
  const p = new THREE.Vector3()
  for (let index = 0; index <= 12; index += 1) {
    const alpha = side * (-Math.PI / 2 + (index / 12) * Math.PI)
    lidPoint(alpha, lidEdge(alpha), 0.02, p)
    liner.push([p.x, p.y, p.z])
  }
  const outer = liner[liner.length - 1]!
  liner.push([outer[0] + side * 0.011, outer[1] + 0.006, outer[2] - 0.004])
  liner.push([outer[0] + side * 0.019, outer[1] + 0.012, outer[2] - 0.008])
  const lashes = mergeParts([
    asIs(shapedTube(liner, t => 0.0017 + 0.0016 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.85), { segments: 30, radial: 5 })),
    ...[0.45, 0.62, 0.78, 0.92].map((u, index) => {
      const alpha = side * (-Math.PI / 2 + u * Math.PI)
      lidPoint(alpha, lidEdge(alpha) - 0.1, 0.04, p)
      return part(new THREE.ConeGeometry(0.0028, 0.013 + index * 0.002, 5), [p.x + side * 0.002, p.y + 0.005, p.z], [0.25, 0, side * (-0.5 - index * 0.22)])
    }),
  ])
  addMesh(lid, lashes, materials.lash, null)
  return { group, iris, lid }
}

function buildHead(head: THREE.Group, materials: MaterialSet) {
  const face = sphere(HEAD_RADIUS, 32, 24)
  const facePosition = face.getAttribute('position') as THREE.BufferAttribute
  const v = new THREE.Vector3()
  for (let index = 0; index < facePosition.count; index += 1) {
    shapeHead(v.fromBufferAttribute(facePosition, index))
    facePosition.setXYZ(index, v.x, v.y, v.z)
  }
  face.computeVertexNormals()
  face.translate(0, HEAD_CENTER_Y, 0)
  const faceMesh = addMesh(head, face, materials.skin, materials.outline)
  faceMesh.name = 'face'

  // Slim, defined nose.
  const nose = mergeParts([
    part(sphere(0.008, 10, 8), [0, HEAD_CENTER_Y - 0.028, 0.139], [-0.3, 0, 0], [0.7, 2.1, 0.7]),
    part(sphere(0.0085, 10, 8), [0, HEAD_CENTER_Y - 0.052, 0.143], [0, 0, 0], [1.2, 0.72, 0.9]),
  ])
  addMesh(head, nose, materials.skinShade, null)

  // Soft sculpted blush along the cheekbones.
  const blush = mergeParts(([1, -1] as const).map(side => part(
    new THREE.CircleGeometry(0.03, 16),
    [side * 0.083, HEAD_CENTER_Y - 0.04, 0.104],
    [0, side * 0.62, side * 0.25],
    [1.55, 0.62, 1]
  )))
  const cheeks = addMesh(head, blush, materials.blush, null)
  cheeks.castShadow = false

  // Beauty mark above her lip.
  addMesh(head, sphere(0.0036, 8, 6), materials.pupil, null, [0.04, HEAD_CENTER_Y - 0.074, 0.13])
}

function buildMouth(head: THREE.Group, materials: MaterialSet) {
  const mouth = new THREE.Group()
  mouth.position.set(0, HEAD_CENTER_Y - 0.092, 0.132)
  mouth.rotation.x = -0.14
  head.add(mouth)
  // Full cupid's-bow upper lip and a plump lower lip, glossy red.
  const upper = mergeParts([
    part(sphere(0.0125, 14, 10), [-0.0098, 0.004, 0], [0, 0.25, 0.3], [1.45, 0.46, 0.5]),
    part(sphere(0.0125, 14, 10), [0.0098, 0.004, 0], [0, -0.25, -0.3], [1.45, 0.46, 0.5]),
  ])
  const upperLip = addMesh(mouth, upper, materials.lips, null)
  const lowerGeometry = sphere(0.016, 16, 10)
  lowerGeometry.scale(1.36, 0.6, 0.52)
  const lowerLip = addMesh(mouth, lowerGeometry, materials.lips, null, [0, -0.011, 0.001])
  const gloss = sphere(0.006, 10, 6)
  gloss.scale(1.5, 0.45, 0.4)
  addMesh(lowerLip, gloss, materials.gloss, null, [0.005, 0.003, 0.0075])
  return { mouth, upperLip, lowerLip }
}

function buildBrows(head: THREE.Group, materials: MaterialSet): [THREE.Group, THREE.Group] {
  const brows = ([1, -1] as const).map(side => {
    const brow = new THREE.Group()
    brow.position.set(side * 0.058, HEAD_CENTER_Y + 0.066, 0.132)
    brow.rotation.y = side * 0.36
    head.add(brow)
    // Arched, tapering brow: thick at the inner end, fine tail.
    const points: Array<[number, number, number]> = [
      [side * -0.03, -0.008, 0.004],
      [side * -0.01, 0.004, 0.003],
      [side * 0.012, 0.009, 0.0],
      [side * 0.03, 0.002, -0.004],
      [side * 0.04, -0.01, -0.008],
    ]
    addMesh(brow, shapedTube(points, t => 0.0043 * (1 - t * 0.7), { segments: 14, radial: 5, squash: 0.5, center: () => new THREE.Vector3(0, 0, -1) }), materials.brow, null)
    return brow
  })
  return [brows[0]!, brows[1]!]
}

function buildHair(head: THREE.Group, materials: MaterialSet) {
  const y = HEAD_CENTER_Y
  const headCenter = new THREE.Vector3(0, y, 0)

  // Crown: a glossy shell over the skull with a side part and a lifted crown.
  const hairline = (alpha: number) => 0.8 + (2.34 - 0.8) * Math.pow((1 - Math.cos(alpha)) / 2, 0.75)
  const crownLift = (alpha: number, theta: number) =>
    0.024 + 0.05 * Math.max(0, Math.cos(theta)) ** 1.5 + 0.018 * Math.max(0, Math.sin(alpha)) * Math.sin(theta)
  const crown = gridSurface(16, 48, (s, t, out) => {
    const alpha = -Math.PI + Math.PI * 2 * s
    const theta = hairline(alpha) * (1 - t)
    out.set(...onHead(alpha, theta, crownLift(alpha, theta)))
  }, true)
  const volume = part(sphere(0.12, 20, 14), [0.012, y + 0.118, -0.045], [0, 0, -0.12], [1.18, 0.72, 1.18])
  addMesh(head, mergeParts([asIs(crown), volume]), materials.hair, materials.outline)

  // Shine band across the crown, with a zig-zag lower edge.
  const band = gridSurface(3, 40, (s, t, out) => {
    const alpha = -1.25 + 2.5 * s
    const theta = 0.52 + (0.07 + 0.025 * Math.sin(alpha * 11)) * (1 - t)
    out.set(...onHead(alpha, theta, crownLift(alpha, theta) + 0.004))
  })

  // Side-parted swoop across the forehead, falling past her left cheek.
  const bangs = new THREE.Group()
  bangs.position.copy(headCenter)
  head.add(bangs)
  // Sits on top of the crown where it crosses it, and hugs the forehead below the hairline.
  const swoopAt = (alpha: number, theta: number) =>
    onHead(alpha, theta, theta < hairline(alpha) ? crownLift(alpha, theta) + 0.014 : 0.036)
  const swoop: Array<[number, number, number]> = [
    swoopAt(-0.75, 0.42),
    swoopAt(-0.28, 0.6),
    swoopAt(0.18, 0.84),
    swoopAt(0.6, 1.0),
    swoopAt(0.98, 1.2),
    swoopAt(1.28, 1.5),
    [0.152, y - 0.1, 0.072],
    [0.16, y - 0.18, 0.082],
  ].map(([px, py, pz]) => [px, py - y, pz] as [number, number, number])
  const swoopShine: Array<[number, number, number]> = swoop.slice(0, 5).map(([px, py, pz]) => {
    const push = new THREE.Vector3(px, py, pz).normalize().multiplyScalar(0.03)
    return [px + push.x, py + push.y + 0.006, pz + push.z]
  })
  addMesh(bangs, shapedTube(swoop, lockRadius(0.05, 0.034), { segments: 30, radial: 10, squash: 0.62, center: () => new THREE.Vector3() }), materials.hair, materials.outlineThin)
  band.translate(0, -y, 0)
  addMesh(bangs, mergeParts([
    asIs(band),
    asIs(shapedTube(swoopShine, t => 0.011 * Math.sin(Math.PI * t), { segments: 16, radial: 6, squash: 0.35, center: () => new THREE.Vector3() })),
  ]), materials.hairLight, null)

  // Long glam waves down each side: over her left shoulder in front, tucked behind the right ear.
  const sideLocks = {
    [1]: [
      { r: [0.052, 0.03], points: [[0.118, 0.06, 0.035], [0.15, -0.04, 0.06], [0.168, -0.14, 0.075], [0.19, -0.24, 0.088], [0.176, -0.34, 0.1], [0.198, -0.43, 0.098], [0.186, -0.52, 0.108]] },
      { r: [0.05, 0.028], points: [[0.13, 0.08, -0.03], [0.17, -0.02, -0.02], [0.2, -0.12, -0.01], [0.228, -0.2, -0.03], [0.232, -0.28, -0.075], [0.222, -0.38, -0.09], [0.236, -0.47, -0.085]] },
      { r: [0.046, 0.024], points: [[0.11, 0.12, 0.0], [0.155, 0.03, 0.02], [0.182, -0.06, 0.035], [0.2, -0.15, 0.03], [0.214, -0.23, 0.045], [0.21, -0.3, 0.06]] },
    ],
    [-1]: [
      { r: [0.05, 0.028], points: [[-0.12, 0.06, -0.06], [-0.15, -0.04, -0.078], [-0.165, -0.14, -0.088], [-0.2, -0.22, -0.1], [-0.19, -0.32, -0.128], [-0.21, -0.42, -0.122], [-0.196, -0.5, -0.132]] },
      { r: [0.046, 0.024], points: [[-0.1, 0.12, -0.02], [-0.15, 0.04, -0.035], [-0.17, -0.05, -0.05], [-0.19, -0.13, -0.075], [-0.21, -0.2, -0.105], [-0.2, -0.28, -0.13]] },
    ],
  } as const
  const sides = ([1, -1] as const).map(side => {
    const group = new THREE.Group()
    const origin = new THREE.Vector3(side * 0.13, y - 0.02, -0.02)
    group.position.copy(origin)
    head.add(group)
    // Lock points are relative to the head centre; re-express them in this group.
    const center = headCenter.clone().sub(origin)
    const locks = sideLocks[side].map(lock => asIs(shapedTube(
      lock.points.map(([px, py, pz]) => [px - origin.x, py + y - origin.y, pz - origin.z] as [number, number, number]),
      lockRadius(lock.r[0], lock.r[1]),
      { segments: 30, radial: 10, squash: 0.78, center: () => center }
    )))
    addMesh(group, mergeParts(locks), materials.hair, materials.outlineThin)
    return group
  })

  // Back: long waves down to her shoulder blades.
  const hairBack = new THREE.Group()
  const backOrigin = new THREE.Vector3(0, y - 0.1, -0.1)
  hairBack.position.copy(backOrigin)
  head.add(hairBack)
  const backLocks = [-0.125, -0.062, 0, 0.062, 0.125].map((x, index) => {
    const wave = index % 2 === 0 ? 1 : -1
    const length = 0.56 + (index === 2 ? 0.06 : index % 2 === 0 ? 0.02 : 0)
    const points: Array<[number, number, number]> = [
      [x * 0.8, 0.14, -0.02],
      [x + wave * 0.012, 0.0, -0.06],
      [x - wave * 0.014, -0.14, -0.075],
      [x + wave * 0.016, -0.28, -0.07],
      [x - wave * 0.012, -0.42, -0.076],
      [x * 1.05 + wave * 0.014, -length, -0.066],
    ]
    return asIs(shapedTube(points, lockRadius(0.07, 0.034), { segments: 28, radial: 10, squash: 0.7, center: p => new THREE.Vector3(0, p.y, 0.1) }))
  })
  addMesh(hairBack, mergeParts(backLocks), materials.hairDeep, materials.outlineThin)

  // Gold hair clip above her right ear.
  const clip = mergeParts([
    part(new THREE.CapsuleGeometry(0.0065, 0.05, 4, 8), [0, 0, 0], [0, 0, 1.2]),
    part(sphere(0.009, 10, 8), [-0.018, -0.009, 0.004]),
  ])
  const clipAt = onHead(-1.05, 0.92, 0.05)
  const clipMesh = addMesh(head, clip, materials.gold, null, clipAt)
  clipMesh.rotation.set(0, -0.9, 0)

  return { hairLeft: sides[0]!, hairRight: sides[1]!, hairBack, bangs }
}

function buildEarrings(head: THREE.Group, materials: MaterialSet) {
  return ([1, -1] as const).map(side => {
    const group = new THREE.Group()
    group.position.set(side * 0.128, HEAD_CENTER_Y - 0.045, 0.012)
    head.add(group)
    const hoop = new THREE.TorusGeometry(0.03, 0.0042, 6, 28)
    hoop.translate(0, -0.03, 0)
    hoop.rotateY(side * 1.15)
    addMesh(group, hoop, materials.gold, null)
    return group
  })
}

/** A tropical cocktail (hurricane glass, layered sunrise, umbrella, cherry). Base at y = 0. */
function buildCocktail(materials: MaterialSet) {
  const group = new THREE.Group()
  group.name = 'cocktail'
  const glass = lathe(
    [
      [0.0, 0.0],
      [0.045, 0.0],
      [0.042, 0.012],
      [0.013, 0.02],
      [0.013, 0.045],
      [0.045, 0.08],
      [0.056, 0.135],
      [0.046, 0.19],
      [0.054, 0.25],
    ],
    20
  )
  const glassMesh = addMesh(group, glass, materials.glass, null)
  glassMesh.renderOrder = 3
  glassMesh.castShadow = false
  const bottom = lathe([[0.0, 0.05], [0.036, 0.075], [0.05, 0.12], [0.0, 0.121]], 18)
  addMesh(group, bottom, materials.drinkBottom, null)
  // Sunrise top layer + an orange wheel on the rim; cherry, straw and a little umbrella.
  const top = mergeParts([
    asIs(lathe([[0.0, 0.12], [0.05, 0.12], [0.049, 0.16], [0.043, 0.19], [0.048, 0.225], [0.0, 0.226]], 18)),
    part(new THREE.CylinderGeometry(0.034, 0.034, 0.01, 16), [0.05, 0.245, 0], [0, 0, 1.2]),
  ])
  addMesh(group, top, materials.drinkTop, null)
  addMesh(group, sphere(0.018, 10, 8), materials.cherry, null, [-0.02, 0.238, 0.02])
  addMesh(group, mergeParts([part(new THREE.CylinderGeometry(0.006, 0.006, 0.2, 6), [-0.015, 0.29, -0.012], [0.12, 0, 0.18])]), materials.straw, null)
  const umbrella = new THREE.Group()
  umbrella.position.set(0.018, 0.25, -0.01)
  umbrella.rotation.set(-0.35, 0, -0.4)
  group.add(umbrella)
  addMesh(umbrella, new THREE.CylinderGeometry(0.004, 0.004, 0.16, 5).translate(0, 0.08, 0), materials.cream, null)
  const canopy = new THREE.ConeGeometry(0.08, 0.035, 10, 1, true)
  canopy.translate(0, 0.16, 0)
  addMesh(umbrella, canopy, materials.umbrella, materials.outlineThin)
  return group
}

function buildTray(materials: MaterialSet) {
  const tray = new THREE.Group()
  tray.name = 'tray'
  const disc = mergeParts([
    part(new THREE.CylinderGeometry(0.2, 0.18, 0.014, 36), [0, -0.007, 0]),
    part(new THREE.TorusGeometry(0.198, 0.011, 8, 40), [0, 0.0, 0], [Math.PI / 2, 0, 0]),
  ])
  addMesh(tray, disc, materials.silver, materials.outlineThin)
  // A bright glint strip that catches the bloom.
  const glint = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.004, 4, 20, Math.PI * 0.35), materials.glint)
  glint.rotation.set(Math.PI / 2, 0, 0.6)
  glint.position.y = 0.006
  tray.add(glint)
  return tray
}

function buildRig(): CompanionRig {
  const materials = createMaterials()
  const model = new THREE.Group()
  model.name = 'lady-luck-model'

  const legs: [LegRig, LegRig] = [buildLeg(model, materials, 1), buildLeg(model, materials, -1)]

  const hips = new THREE.Group()
  hips.name = 'hips'
  hips.position.copy(PIVOT.hips)
  model.add(hips)
  buildHips(hips, materials)

  const torso = new THREE.Group()
  torso.name = 'torso'
  torso.position.set(0, PIVOT.torso.y - PIVOT.hips.y, 0)
  hips.add(torso)
  buildTorso(torso, materials)

  const head = new THREE.Group()
  head.name = 'head'
  head.position.set(0, PIVOT.neck.y - PIVOT.torso.y, PIVOT.neck.z)
  torso.add(head)
  buildHead(head, materials)
  const eyes: [EyeRig, EyeRig] = [buildEye(head, materials, 1), buildEye(head, materials, -1)]
  const brows = buildBrows(head, materials)
  const { mouth, upperLip, lowerLip } = buildMouth(head, materials)
  const hair = buildHair(head, materials)
  const earrings = buildEarrings(head, materials)

  const arms: [ArmRig, ArmRig] = [buildArm(torso, materials, 1), buildArm(torso, materials, -1)]

  const tray = buildTray(materials)
  model.add(tray)
  const cocktail = buildCocktail(materials)
  model.add(cocktail)

  return {
    model,
    hips,
    torso,
    head,
    hairLeft: hair.hairLeft,
    hairRight: hair.hairRight,
    hairBack: hair.hairBack,
    bangs: hair.bangs,
    eyes,
    brows,
    mouth,
    upperLip,
    lowerLip,
    earrings,
    arms,
    legs,
    tray,
    cocktail,
    materials,
  }
}

// ---------------------------------------------------------------------------
// Pose + animation
// ---------------------------------------------------------------------------

const BODY_CHANNELS = [
  'bob', 'hipX', 'hipRz', 'hipRy', 'hipRx', 'torRx', 'torRz', 'torRy',
  'headRx', 'headRy', 'headRz', 'hairFlip',
  'smile', 'pout', 'kiss', 'browUp', 'browAngry', 'gazeX', 'gazeY', 'squint', 'surprise',
] as const
type BodyChannel = (typeof BODY_CHANNELS)[number]
type BodyPose = Record<BodyChannel, number>

interface ArmTarget {
  target: THREE.Vector3
  pole: THREE.Vector3
  handX: number
  handZ: number
  /** 1 when the target is a real point in the world (player's shoulder, the glass, the felt): the realistic body hits it exactly. */
  contact: number
}

interface PoseTargets {
  body: BodyPose
  arms: [ArmTarget, ArmTarget]
  blink: [number, number]
}

function zeroBody(): BodyPose {
  const pose = {} as BodyPose
  for (const channel of BODY_CHANNELS) pose[channel] = 0
  return pose
}

function createArmTarget(): ArmTarget {
  return { target: new THREE.Vector3(), pole: new THREE.Vector3(), handX: 0, handZ: 0, contact: 0 }
}

type Phase = 'hidden' | 'entering' | 'present' | 'leaving'

interface ActiveGesture {
  name: CompanionGesture
  start: number
  duration: number
  fired: Set<string>
}

interface CompanionAnimState {
  phase: Phase
  phaseStart: number
  current: NonNullable<CompanionState> | null
  pending: NonNullable<CompanionState> | null
  lastMood: NonNullable<CompanionState>['mood'] | null
  lastSince: number
  gesture: ActiveGesture | null
  lastGesture: CompanionGesture | null
  nextGestureAt: number
  nextBlinkAt: number
  blinkStart: number
  /** Last frame's eyelid closure (her left, her right), for the realistic face. */
  blink: [number, number]
  random: () => number
  body: BodyPose
  bodyVelocity: BodyPose
  arms: [ArmTarget, ArmTarget]
  armVelocity: [{ target: THREE.Vector3; pole: THREE.Vector3 }, { target: THREE.Vector3; pole: THREE.Vector3 }]
  side: 1 | -1
  sideForOwner: string | null
  placement: CompanionPlacement | null
  position: THREE.Vector3
  positionReady: boolean
  yaw: number
  line: string | null
  lineUntil: number
  lineCounter: number
  time: number
  ownerFolded: boolean
  exitFast: boolean
  enteredBurst: boolean
  fxPuffed: boolean
  /** x sign (in her own frame) of the side the player is on. */
  playerSide: 1 | -1
  queuedGesture: CompanionGesture | null
  trayOnHead: number
  trayOnHeadTarget: number
  standBehind: number
  standBehindTarget: number
  stepIn: number
  stepInTarget: number
  cocktailInHand: boolean
  cocktailServedUntil: number
  serveSpot: THREE.Vector3 | null
  muted: boolean
  lineIsMute: boolean
  recentLines: string[]
  nextChatAt: number
  lastOwnerActionKey: string | null
  lastAllInKey: string | null
  /** A short "oh!" (eyes wide, brows up, lips part) started at this time; -10 = none. */
  surpriseStart: number
  /** A second blink queued right behind the last one (people often blink twice), or -1. */
  blinkAgainAt: number
  otherNames: readonly string[]
  heroCache: {
    seat: THREE.Object3D | null
    position: THREE.Vector3
    direction: THREE.Vector3
    lens: string
    placement: CompanionPlacement
  } | null
}

const REST_ARM_TARGET = (side: 1 | -1): ArmTarget => ({
  target: new THREE.Vector3(side * 0.27, -0.2, 0.03),
  pole: new THREE.Vector3(side * 0.4, 0, -1),
  handX: 0,
  handZ: 0.1,
  contact: 0,
})

function setArm(arm: ArmTarget, x: number, y: number, z: number, px: number, py: number, pz: number, handX = 0, handZ = 0, contact = 0) {
  arm.target.set(x, y, z)
  arm.pole.set(px, py, pz)
  arm.handX = handX
  arm.handZ = handZ
  arm.contact = contact
}

function blendArm(arm: ArmTarget, into: ArmTarget, weight: number) {
  if (weight <= 0) return
  arm.target.lerp(into.target, weight)
  arm.pole.lerp(into.pole, weight)
  arm.handX += (into.handX - arm.handX) * weight
  arm.handZ += (into.handZ - arm.handZ) * weight
  arm.contact += (into.contact - arm.contact) * weight
}

function blendBody(pose: BodyPose, channel: BodyChannel, value: number, weight: number) {
  pose[channel] += (value - pose[channel]) * weight
}


// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

type ParticleKind = 'heart' | 'sparkle' | 'smoke' | 'confetti' | 'coin' | 'lips'

interface Particle {
  object: THREE.Sprite | THREE.Mesh
  kind: ParticleKind
  velocity: THREE.Vector3
  spin: THREE.Vector3
  age: number
  life: number
  size: number
  active: boolean
  color: THREE.Color
  wobble: number
}

interface CompanionFx {
  group: THREE.Group
  sprites: Particle[]
  served: ServedDrink[]
  confetti: Particle[]
  textures: THREE.Texture[]
  heartTexture: THREE.Texture
  sparkleTexture: THREE.Texture
  smokeTexture: THREE.Texture
  lipsTexture: THREE.Texture
  confettiGeometry: THREE.PlaneGeometry
}

const SPRITE_POOL = 64
const CONFETTI_POOL = 48

function createFx(scene: THREE.Scene): CompanionFx {
  const group = new THREE.Group()
  group.name = 'lady-luck-fx'
  group.renderOrder = 5
  scene.add(group)
  const heartTexture = toTexture(heartTextureData(64), 64)
  const sparkleTexture = toTexture(sparkleTextureData(64), 64)
  const smokeTexture = toTexture(smokeTextureData(64), 64)
  const lipsTexture = toTexture(lipsTextureData(64), 64)
  const sprites: Particle[] = []
  for (let index = 0; index < SPRITE_POOL; index += 1) {
    const material = new THREE.SpriteMaterial({
      map: heartTexture,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
    const sprite = new THREE.Sprite(material)
    sprite.visible = false
    sprite.renderOrder = 6
    group.add(sprite)
    sprites.push({
      object: sprite, kind: 'heart', velocity: new THREE.Vector3(), spin: new THREE.Vector3(),
      age: 0, life: 1, size: 0.2, active: false, color: new THREE.Color(), wobble: 0,
    })
  }
  const confettiGeometry = new THREE.PlaneGeometry(0.05, 0.028)
  const confetti: Particle[] = []
  for (let index = 0; index < CONFETTI_POOL; index += 1) {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false, transparent: true })
    const mesh = new THREE.Mesh(confettiGeometry, material)
    mesh.visible = false
    group.add(mesh)
    confetti.push({
      object: mesh, kind: 'confetti', velocity: new THREE.Vector3(), spin: new THREE.Vector3(),
      age: 0, life: 1, size: 1, active: false, color: new THREE.Color(), wobble: 0,
    })
  }
  return {
    group,
    sprites,
    confetti,
    textures: [heartTexture, sparkleTexture, smokeTexture, lipsTexture],
    heartTexture,
    sparkleTexture,
    smokeTexture,
    lipsTexture,
    confettiGeometry,
    served: [],
  }
}

const HEART_COLORS = [new THREE.Color(2.4, 0.55, 1.2), new THREE.Color(2.6, 0.35, 0.7), new THREE.Color(2.0, 0.8, 1.9)]
const SPARKLE_COLORS = [new THREE.Color(2.6, 2.2, 1.3), new THREE.Color(2.2, 1.6, 2.6), new THREE.Color(2.8, 2.8, 2.6)]
const CONFETTI_COLORS = ['#ff4fa3', '#ffd23f', '#8a5bff', '#35e0c2', '#ff7a3d', '#ffffff'].map(color => new THREE.Color(color))

function spawnSprite(
  fx: CompanionFx,
  kind: Exclude<ParticleKind, 'confetti'>,
  origin: THREE.Vector3,
  velocity: THREE.Vector3,
  life: number,
  size: number,
  color: THREE.Color
) {
  const particle = fx.sprites.find(entry => !entry.active) ?? fx.sprites.reduce((oldest, entry) => (
    entry.age / entry.life > oldest.age / oldest.life ? entry : oldest
  ))
  const sprite = particle.object as THREE.Sprite
  const material = sprite.material
  material.map = kind === 'heart' ? fx.heartTexture
    : kind === 'smoke' ? fx.smokeTexture
      : kind === 'lips' ? fx.lipsTexture
        : fx.sparkleTexture
  material.blending = kind === 'smoke' || kind === 'lips' ? THREE.NormalBlending : THREE.AdditiveBlending
  material.needsUpdate = true
  particle.kind = kind
  particle.active = true
  particle.age = 0
  particle.life = life
  particle.size = size
  particle.color.copy(color)
  particle.velocity.copy(velocity)
  particle.wobble = Math.random() * Math.PI * 2
  particle.spin.set(0, 0, (Math.random() - 0.5) * (kind === 'sparkle' ? 5 : 1.2))
  sprite.position.copy(origin)
  sprite.visible = true
  material.rotation = kind === 'heart' ? (Math.random() - 0.5) * 0.5 : Math.random() * Math.PI
  sprite.scale.setScalar(0.001)
}

function spawnConfetti(fx: CompanionFx, origin: THREE.Vector3, count: number, scale: number) {
  let spawned = 0
  for (const particle of fx.confetti) {
    if (spawned >= count) break
    if (particle.active) continue
    const mesh = particle.object as THREE.Mesh
    const material = mesh.material as THREE.MeshBasicMaterial
    const color = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)]!
    material.color.copy(color)
    material.opacity = 1
    particle.active = true
    particle.age = 0
    particle.life = 1.8 + Math.random() * 0.9
    const angle = Math.random() * Math.PI * 2
    const speed = (0.8 + Math.random() * 1.4) * scale
    particle.velocity.set(Math.cos(angle) * speed * 0.4, (2.0 + Math.random() * 1.4) * scale, Math.sin(angle) * speed * 0.4)
    particle.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14)
    mesh.position.copy(origin)
    mesh.scale.setScalar(scale * (0.8 + Math.random() * 0.6))
    mesh.visible = true
    spawned += 1
  }
}

function updateParticles(fx: CompanionFx, dt: number, time: number) {
  for (const particle of fx.sprites) {
    if (!particle.active) continue
    particle.age += dt
    const sprite = particle.object as THREE.Sprite
    if (particle.age >= particle.life) {
      particle.active = false
      sprite.visible = false
      continue
    }
    const u = particle.age / particle.life
    const material = sprite.material
    if (particle.kind === 'heart') {
      // Drag keeps them floating around her instead of sailing off screen.
      particle.velocity.multiplyScalar(Math.max(0, 1 - dt * 1.4))
      particle.velocity.y += 0.18 * dt
      sprite.position.addScaledVector(particle.velocity, dt)
      sprite.position.x += Math.sin(time * 3.2 + particle.wobble) * 0.25 * dt
      const pop = u < 0.15 ? THREE.MathUtils.smoothstep(u, 0, 0.15) * 1.25 : 1.25 - Math.min(0.25, (u - 0.15) * 1.4)
      const pulse = 1 + Math.sin(particle.age * 9) * 0.06
      sprite.scale.setScalar(particle.size * pop * pulse)
      material.color.copy(particle.color).multiplyScalar(1 - THREE.MathUtils.smoothstep(u, 0.6, 1))
    } else if (particle.kind === 'sparkle' || particle.kind === 'coin') {
      particle.velocity.multiplyScalar(Math.max(0, 1 - dt * 2.4))
      particle.velocity.y -= (particle.kind === 'coin' ? 2.2 : 0.2) * dt
      sprite.position.addScaledVector(particle.velocity, dt)
      const twinkle = 0.65 + 0.35 * Math.sin(particle.age * 26 + particle.wobble)
      sprite.scale.setScalar(particle.size * (1 - u * 0.6) * twinkle)
      material.rotation += particle.spin.z * dt
      material.color.copy(particle.color).multiplyScalar(1 - THREE.MathUtils.smoothstep(u, 0.55, 1))
    } else if (particle.kind === 'smoke') {
      particle.velocity.multiplyScalar(Math.max(0, 1 - dt * 1.6))
      sprite.position.addScaledVector(particle.velocity, dt)
      sprite.scale.setScalar(particle.size * (0.5 + u * 1.1))
      material.rotation += particle.spin.z * dt
      material.color.copy(particle.color)
      material.opacity = 0.75 * (1 - u) * THREE.MathUtils.smoothstep(u, 0, 0.08)
    } else if (particle.kind === 'lips') {
      sprite.position.addScaledVector(particle.velocity, dt)
      const pop = u < 0.1 ? THREE.MathUtils.smoothstep(u, 0, 0.1) * 1.3 : 1.3 - Math.min(0.3, (u - 0.1) * 3)
      sprite.scale.set(particle.size * pop, particle.size * pop * 0.72, 1)
      material.color.copy(particle.color)
      material.opacity = 1 - THREE.MathUtils.smoothstep(u, 0.7, 1)
    }
    if (particle.kind !== 'smoke' && particle.kind !== 'lips') material.opacity = 1
  }
  for (const particle of fx.confetti) {
    if (!particle.active) continue
    particle.age += dt
    const mesh = particle.object as THREE.Mesh
    if (particle.age >= particle.life) {
      particle.active = false
      mesh.visible = false
      continue
    }
    particle.velocity.y -= 5.2 * dt
    particle.velocity.multiplyScalar(Math.max(0, 1 - dt * 1.5))
    mesh.position.addScaledVector(particle.velocity, dt)
    mesh.position.x += Math.sin(time * 5 + particle.age * 3) * 0.1 * dt
    mesh.rotation.x += particle.spin.x * dt
    mesh.rotation.y += particle.spin.y * dt
    mesh.rotation.z += particle.spin.z * dt
    const material = mesh.material as THREE.MeshBasicMaterial
    material.opacity = 1 - THREE.MathUtils.smoothstep(particle.age / particle.life, 0.75, 1)
  }
}

function clearParticles(fx: CompanionFx) {
  for (const particle of [...fx.sprites, ...fx.confetti]) {
    particle.active = false
    particle.object.visible = false
  }
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

export function createCompanion(scene: THREE.Scene, options: CompanionOptions = {}): CompanionRuntime {
  const rig = buildRig()
  const group = new THREE.Group()
  group.name = 'lady-luck'
  group.visible = false
  group.add(rig.model)
  scene.add(group)
  const fx = createFx(scene)

  const anim: CompanionAnimState = {
    phase: 'hidden',
    phaseStart: 0,
    current: null,
    pending: null,
    lastMood: null,
    lastSince: 0,
    gesture: null,
    lastGesture: null,
    nextGestureAt: 0,
    nextBlinkAt: 1.5,
    blinkStart: -10,
    blink: [0, 0],
    random: createCompanionRandom(20260926),
    body: zeroBody(),
    bodyVelocity: zeroBody(),
    arms: [REST_ARM_TARGET(1), REST_ARM_TARGET(-1)],
    armVelocity: [
      { target: new THREE.Vector3(), pole: new THREE.Vector3() },
      { target: new THREE.Vector3(), pole: new THREE.Vector3() },
    ],
    side: 1,
    sideForOwner: null,
    placement: null,
    position: new THREE.Vector3(),
    positionReady: false,
    yaw: 0,
    line: null,
    lineUntil: 0,
    lineCounter: 0,
    time: 0,
    ownerFolded: false,
    exitFast: false,
    enteredBurst: false,
    fxPuffed: false,
    playerSide: -1,
    queuedGesture: null,
    trayOnHead: 0,
    trayOnHeadTarget: 0,
    standBehind: 0,
    standBehindTarget: 0,
    stepIn: 0,
    stepInTarget: 0,
    cocktailInHand: false,
    cocktailServedUntil: 0,
    serveSpot: null,
    muted: false,
    lineIsMute: false,
    recentLines: [],
    nextChatAt: 0,
    lastOwnerActionKey: null,
    lastAllInKey: null,
    surpriseStart: -10,
    blinkAgainAt: -1,
    otherNames: [],
    heroCache: null,
  }

  const runtime: CompanionRuntime = {
    group,
    rig,
    anim,
    fx,
    body: { status: 'off', body: null, disposed: false, hidden: [], restoreProps: null },
  }
  if (options.realisticModel) {
    const url = typeof options.realisticModel === 'string' ? options.realisticModel : COMPANION_BODY_MODELS.primary
    if (options.deferBody) runtime.body.pendingUrl = url
    else startRealisticBody(runtime, url)
  }
  return runtime
}

/**
 * The room's shader gate: the realistic body is attached only once `link` has its programs
 * linked (so its first frame on screen never blocks on a shader link).
 */
export function setCompanionBodyLinker(
  runtime: CompanionRuntime,
  link: ((root: THREE.Object3D, attach: () => void) => void) | null
): void {
  runtime.body.linkBeforeAttach = link
}

/** Starts the deferred realistic body's download (idle-time preload). Safe to call any number of times. */
export function requestCompanionBody(runtime: CompanionRuntime): void {
  const slot = runtime.body
  const url = slot.pendingUrl
  if (!url || slot.disposed || slot.status !== 'off') return
  slot.pendingUrl = null
  startRealisticBody(runtime, url)
}

export function disposeCompanion(runtime: CompanionRuntime): void {
  // The GLB body first (restores the toon props so their materials are found below).
  runtime.body.disposed = true
  detachRealisticBody(runtime)
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const collect = (object: THREE.Object3D) => {
    object.traverse(child => {
      const mesh = child as THREE.Mesh | THREE.Sprite
      if ((mesh as THREE.Mesh).geometry) geometries.add((mesh as THREE.Mesh).geometry)
      const material = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(material)) material.forEach(entry => materials.add(entry))
      else if (material) materials.add(material)
    })
  }
  collect(runtime.group)
  collect(runtime.fx.group)
  runtime.group.removeFromParent()
  runtime.fx.group.removeFromParent()
  geometries.forEach(geometry => geometry.dispose())
  materials.forEach(material => material.dispose())
  runtime.rig.materials.textures.forEach(texture => texture.dispose())
  runtime.fx.textures.forEach(texture => texture.dispose())
}

export function getCompanionLine(runtime: CompanionRuntime): string | null {
  const { anim } = runtime
  if (!anim.line || anim.time > anim.lineUntil) return null
  if (anim.muted && !anim.lineIsMute) return null
  return anim.line
}

/** World-space point just above her head, for anchoring a DOM speech bubble. Returns false when hidden. */
export function getCompanionBubbleAnchor(runtime: CompanionRuntime, out: THREE.Vector3): boolean {
  if (!runtime.group.visible) return false
  runtime.rig.head.updateWorldMatrix(true, false)
  headPoint(runtime, 0, HEAD_CENTER_Y + 0.36, 0, out)
  return true
}

// ---------------------------------------------------------------------------
// Realistic body (companionRig.ts): loading, fallback and anchors
// ---------------------------------------------------------------------------

/** @internal Test hook: shows an already-built realistic body now (node tests parse the GLB from disk). */
export function attachCompanionBody(runtime: CompanionRuntime, body: CompanionBody): void {
  if (runtime.body.body) detachRealisticBody(runtime)
  attachRealisticBody(runtime, body)
}

function liveBody(runtime: CompanionRuntime): CompanionBody | null {
  return runtime.body.status === 'live' ? runtime.body.body : null
}

/** Palm centre (world) of hand 0 (her left, tray) or 1 (her right). */
function handPoint(runtime: CompanionRuntime, index: 0 | 1, out: THREE.Vector3) {
  const body = liveBody(runtime)
  if (body) return getCompanionBodyAnchor(body, index === 0 ? 'palmLeft' : 'palmRight', out)
  return runtime.rig.arms[index].hand.localToWorld(out.set(0, -0.06, 0.02))
}

/** A point in the toon head's frame (head pivot space, as the gestures were authored) on whichever head is showing. */
function headPoint(runtime: CompanionRuntime, x: number, y: number, z: number, out: THREE.Vector3) {
  const body = liveBody(runtime)
  if (body) return getCompanionBodyHeadPoint(body, x, y - HEAD_CENTER_Y, z, out)
  return runtime.rig.head.localToWorld(out.set(x, y, z))
}

function mouthPoint(runtime: CompanionRuntime, out: THREE.Vector3) {
  const body = liveBody(runtime)
  if (body) return getCompanionBodyAnchor(body, 'mouth', out)
  return runtime.rig.mouth.localToWorld(out.set(0, 0, 0.04))
}

function eyePoint(runtime: CompanionRuntime, index: 0 | 1, out: THREE.Vector3) {
  const body = liveBody(runtime)
  if (body) return getCompanionBodyAnchor(body, index === 0 ? 'eyeLeft' : 'eyeRight', out)
  return runtime.rig.eyes[index].group.localToWorld(out.set(0.02, 0.03, 0.05))
}

function startRealisticBody(runtime: CompanionRuntime, url: string) {
  const slot = runtime.body
  slot.status = 'loading'
  loadCompanionBodyTemplate(url)
    .then(template => {
      if (slot.disposed) return
      const body = createCompanionBody(template)
      const attach = () => {
        if (slot.disposed || slot.body) {
          // Disposed (or another body went live) while the links ran: this one is never shown.
          disposeCompanionBody(body)
          return
        }
        attachRealisticBody(runtime, body)
      }
      const link = slot.linkBeforeAttach
      if (!link) {
        attach()
        return
      }
      try {
        link(body.root, attach)
      } catch {
        attach()
      }
    })
    .catch(error => {
      if (slot.disposed) return
      slot.status = 'failed'
      console.warn('Lady Luck: realistic model unavailable, keeping the toon body.', error)
    })
}

function attachRealisticBody(runtime: CompanionRuntime, body: CompanionBody) {
  const { rig, group } = runtime
  const slot = runtime.body
  try {
    group.add(body.root)
    slot.body = body
    // The brain keeps solving the toon rig (anchors, tests); only its meshes hide.
    slot.hidden = rig.model.children.filter(child => child !== rig.tray && child !== rig.cocktail && child.visible)
    slot.hidden.forEach(child => { child.visible = false })
    slot.restoreProps = applyRealisticProps(rig)
    slot.status = 'live'
  } catch (error) {
    detachRealisticBody(runtime, error)
  }
}

/** Drops the GLB body and shows the toon body again (load or runtime failure, dispose). */
function detachRealisticBody(runtime: CompanionRuntime, error?: unknown) {
  const slot = runtime.body
  slot.hidden.forEach(child => { child.visible = true })
  slot.hidden = []
  slot.restoreProps?.()
  slot.restoreProps = null
  if (slot.body) {
    try {
      disposeCompanionBody(slot.body)
    } catch {
      slot.body.root.removeFromParent()
    }
  }
  slot.body = null
  if (error !== undefined) {
    slot.status = 'failed'
    console.warn('Lady Luck: realistic body failed, back to the toon body.', error)
  } else if (slot.status === 'live') {
    slot.status = 'off'
  }
}

/** Physical (metal / glass) looks for the tray and the cocktail next to the realistic body; returns a restore. */
function applyRealisticProps(rig: CompanionRig): () => void {
  const m = rig.materials
  const made = new Map<THREE.Material, THREE.Material>()
  const swaps: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[]; visible: boolean }> = []
  const physical = (source: THREE.Material): THREE.Material => {
    const cached = made.get(source)
    if (cached) return cached
    let next: THREE.Material = source
    if (source === m.silver) {
      next = new THREE.MeshStandardMaterial({ color: '#dfe3ea', metalness: 1, roughness: 0.2 })
    } else if (source === m.gold) {
      next = new THREE.MeshStandardMaterial({ color: '#f2c45a', metalness: 1, roughness: 0.28 })
    } else if (source === m.glass) {
      next = new THREE.MeshStandardMaterial({
        color: '#f2fbff', metalness: 0, roughness: 0.05, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide,
      })
    } else if (source instanceof THREE.MeshToonMaterial) {
      next = new THREE.MeshStandardMaterial({
        color: source.color, roughness: source === m.drinkTop || source === m.drinkBottom || source === m.cherry ? 0.25 : 0.55,
        metalness: 0, side: source.side, transparent: source.transparent, opacity: source.opacity, depthWrite: source.depthWrite,
      })
    }
    made.set(source, next)
    return next
  }
  for (const root of [rig.tray, rig.cocktail]) {
    root.traverse(object => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh || Array.isArray(mesh.material)) return
      swaps.push({ mesh, material: mesh.material, visible: mesh.visible })
      // No ink outlines next to a physically shaded woman.
      if (mesh.material === m.outline || mesh.material === m.outlineThin) mesh.visible = false
      else mesh.material = physical(mesh.material)
    })
  }
  return () => {
    for (const swap of swaps) {
      swap.mesh.material = swap.material
      swap.mesh.visible = swap.visible
    }
    made.forEach((material, source) => { if (material !== source) material.dispose() })
  }
}

function buildBodyFrame(runtime: CompanionRuntime, input: CompanionUpdateInput, dt: number): CompanionBodyFrame {
  const { anim, rig, group } = runtime
  const b = anim.body
  const arm = (index: 0 | 1): CompanionBodyArm => {
    const target = anim.arms[index]
    const rigArm = rig.arms[index]
    return {
      target: rig.torso.localToWorld(target.target.clone()),
      shoulder: rig.torso.localToWorld(rigArm.shoulder.position.clone()),
      reach: (rigArm.upperLength + rigArm.lowerLength) * group.scale.x,
      pole: target.pole.clone().transformDirection(rig.torso.matrixWorld),
      contact: target.contact,
      handX: target.handX,
      handZ: target.handZ,
    }
  }
  const gesture = anim.gesture
  const camera = input.camera.getWorldPosition(new THREE.Vector3())
  let cards: THREE.Vector3 | null = null
  if (input.ownerIsHero) {
    cards = heroFeltSpot(input.camera)
  } else if (input.ownerSeat) {
    const seat = input.ownerSeat.getWorldPosition(new THREE.Vector3())
    const { edge, normal } = getFeltEdgeToward(seat.x, seat.z)
    const spot = edge.clone().addScaledVector(normal, -0.45)
    cards = new THREE.Vector3(spot.x, FELT_TOP_Y, spot.y)
  }
  return {
    time: anim.time,
    dt,
    reducedMotion: input.reducedMotion,
    hips: rig.hips,
    torso: rig.torso,
    head: rig.head,
    hipX: rig.hips.position.x,
    bob: rig.model.position.y,
    headRx: rig.head.rotation.x,
    headRy: rig.head.rotation.y,
    headRz: rig.head.rotation.z,
    face: {
      smile: b.smile,
      pout: b.pout,
      kiss: b.kiss,
      browUp: b.browUp,
      browAngry: b.browAngry,
      squint: b.squint,
      surprise: b.surprise,
      gazeX: b.gazeX,
      gazeY: b.gazeY,
      blink: anim.blink,
    },
    arms: [arm(0), arm(1)],
    gesture: gesture?.name ?? null,
    gestureU: gesture ? (anim.time - gesture.start) / gesture.duration : 0,
    trayHold: 1 - THREE.MathUtils.smoothstep(anim.trayOnHead, 0, 1),
    cocktailInHand: anim.cocktailInHand,
    talking: getCompanionLine(runtime),
    // Feet stay planted (and step) while she stands, walks in and turns to leave.
    planted: anim.phase === 'present' || anim.phase === 'entering' ||
      (anim.phase === 'leaving' && group.scale.x > 0.9 * (anim.placement?.scale ?? 1)),
    playerSide: anim.playerSide,
    look: {
      camera,
      player: input.ownerIsHero ? null : anim.placement?.head ?? null,
      cards,
      weight: anim.phase !== 'present' ? 0 : gesture ? 0.3 : 1,
    },
  }
}

function driveRealisticBody(runtime: CompanionRuntime, input: CompanionUpdateInput, dt: number) {
  const body = liveBody(runtime)
  if (!body) return
  try {
    driveCompanionBody(body, buildBodyFrame(runtime, input, dt))
  } catch (error) {
    // Never take the room down: fall back to the toon body for good.
    detachRealisticBody(runtime, error)
  }
}

/**
 * Development builds only: `window.__pokerDev.companion(playerId)` (hooks/useRoom)
 * stands her by that player for screenshots, overriding the server's state on
 * this client's render only. Returns `state` unchanged otherwise.
 */
export function resolveCompanionDevState(state: CompanionState): CompanionState {
  if (process.env.NODE_ENV !== 'development' || typeof window === 'undefined') return state
  const owner = (window as unknown as { __ladyLuckDevOwner?: string | null }).__ladyLuckDevOwner
  if (owner === undefined || owner === null) return state
  return { id: `dev-${owner}`, ownerId: owner, reason: 'streak', streak: 3, mood: 'flirt', since: 0, muted: false }
}

/** Force a gesture right now (dev harness / debugging). */
export function triggerCompanionGesture(runtime: CompanionRuntime, name: CompanionGesture): void {
  const { anim } = runtime
  if (anim.phase !== 'present') return
  startGesture(anim, name, anim.time)
}

/** Owner: Lady Luck never talks (no lines, no bubble, no talking mouth). */
const LADY_LUCK_SPEAKS = false

function say(anim: CompanionAnimState, context: LadyLuckLineContext, duration: number, name?: string) {
  if (!LADY_LUCK_SPEAKS) return
  // Once told to shut up she only gets her one pouty "Fine." in.
  if (anim.muted && context !== 'muted') return
  const id = anim.current?.id ?? 'lady-luck'
  let line = ''
  for (let attempt = 0; attempt < 6; attempt += 1) {
    anim.lineCounter += 1
    line = companionLineFor(context, id, anim.lineCounter, name)
    if (!anim.recentLines.includes(line)) break
  }
  anim.recentLines = [line, ...anim.recentLines].slice(0, 4)
  anim.line = line
  anim.lineIsMute = context === 'muted'
  anim.lineUntil = anim.time + duration
  anim.nextChatAt = Math.max(anim.nextChatAt, anim.time + duration + CHAT_GAP_MIN + anim.random() * CHAT_GAP_SPREAD)
}

function startGesture(anim: CompanionAnimState, name: CompanionGesture, time: number) {
  anim.gesture = { name, start: time, duration: GESTURE_DURATIONS[name], fired: new Set() }
  anim.lastGesture = name
}

function setPhase(anim: CompanionAnimState, phase: Phase, time: number) {
  anim.phase = phase
  anim.phaseStart = time
}

function beginEntrance(runtime: CompanionRuntime, state: NonNullable<CompanionState>, time: number) {
  const { anim } = runtime
  anim.current = state
  anim.pending = null
  anim.lastMood = state.mood
  anim.lastSince = state.since
  anim.gesture = null
  anim.positionReady = false
  anim.random = createCompanionRandom(hashLadyLuckSeed(state.id))
  anim.nextGestureAt = time + 4 + anim.random() * 2
  anim.lineCounter = 0
  anim.ownerFolded = false
  anim.exitFast = false
  anim.queuedGesture = null
  anim.muted = Boolean(state.muted)
  anim.lineIsMute = false
  anim.nextChatAt = time + 5 + anim.random() * 3
  anim.lastOwnerActionKey = null
  anim.lastAllInKey = null
  anim.surpriseStart = -10
  anim.standBehindTarget = 0
  anim.stepInTarget = 0
  anim.trayOnHeadTarget = 0
  anim.cocktailInHand = false
  anim.cocktailServedUntil = 0
  if (anim.sideForOwner !== state.ownerId) anim.sideForOwner = null
  setPhase(anim, 'entering', time)
  anim.line = null
}

function beginExit(runtime: CompanionRuntime, time: number, fast: boolean) {
  const { anim } = runtime
  if (anim.phase === 'hidden' || anim.phase === 'leaving') return
  anim.gesture = null
  anim.exitFast = fast
  setPhase(anim, 'leaving', time)
  if (!fast) say(anim, 'sulk_leave', 3)
}

function handleState(runtime: CompanionRuntime, input: CompanionUpdateInput) {
  const { anim } = runtime
  const state = input.state
  const time = anim.time
  const visible = anim.phase === 'entering' || anim.phase === 'present'

  if (!state || state.mood === 'sulk_leave') {
    anim.pending = null
    if (visible && (!state || state.id === anim.current?.id || state.mood === 'sulk_leave')) {
      beginExit(runtime, time, false)
    }
    return
  }

  if (!anim.current || state.id !== anim.current.id) {
    if (visible) {
      // Switching owner: quick huff at the old one, then reappear by the new one.
      anim.pending = state
      beginExit(runtime, time, true)
      return
    }
    if (anim.phase === 'leaving') {
      anim.pending = state
      return
    }
    beginEntrance(runtime, state, time)
    return
  }

  // Same companion: react to mood edges.
  const moodChanged = state.mood !== anim.lastMood || state.since !== anim.lastSince
  anim.current = state
  const present = anim.phase === 'present'
  if (moodChanged) {
    anim.lastMood = state.mood
    anim.lastSince = state.since
    if (state.mood === 'cheer' && present) {
      // Owner won again: wink + finger-guns, then a victory cheer.
      startGesture(anim, input.reducedMotion ? 'wink' : 'fingerGuns', time)
      anim.queuedGesture = input.reducedMotion ? null : 'cheer'
      say(anim, 'cheer', 3)
      anim.nextGestureAt = time + GESTURE_DURATIONS.fingerGuns + 0.3
    } else if (state.mood === 'cheer' && anim.phase === 'entering' && !input.reducedMotion) {
      // He won again while she was still walking in: she cheers as soon as she has settled.
      anim.queuedGesture = 'cheer'
    }
  }

  // Told to shut up: one pout, then silence (gestures carry on).
  const muted = Boolean(state.muted)
  if (muted && !anim.muted) {
    anim.muted = true
    say(anim, 'muted', 2.2)
    if (present) {
      startGesture(anim, 'eyeRoll', time)
      anim.nextGestureAt = time + GESTURE_DURATIONS.eyeRoll + 2.5
    }
  } else if (!muted && anim.muted) {
    anim.muted = false
  }

  // React to the owner's own actions and to all-ins.
  const table = input.table
  const folded = Boolean(input.ownerFolded) || table?.ownerActionCue === 'fold'
  const actionKey = table?.ownerActionKey ?? null
  if (present && actionKey && actionKey !== anim.lastOwnerActionKey && anim.lastOwnerActionKey !== null) {
    const cue = table?.ownerActionCue
    if (cue === 'all_in') {
      say(anim, 'owner_all_in', 2.8)
      if (!anim.gesture) startGesture(anim, 'fan', time)
    } else if (cue === 'bet' || cue === 'raise' || cue === 'call') {
      say(anim, 'owner_bet', 2.6)
    } else if (cue === 'check') {
      say(anim, 'owner_check', 2.4)
    }
  }
  anim.lastOwnerActionKey = actionKey ?? anim.lastOwnerActionKey ?? ''

  if (folded && !anim.ownerFolded && present) {
    startGesture(anim, 'eyeRoll', time)
    say(anim, 'owner_folded', 2.6)
    anim.nextGestureAt = time + GESTURE_DURATIONS.eyeRoll + 3
  }
  anim.ownerFolded = folded

  const allIn = table?.allIn ?? null
  if (present && allIn && allIn.actionKey !== anim.lastAllInKey && anim.lastAllInKey !== null && allIn.playerId !== state.ownerId) {
    say(anim, 'other_all_in', 2.6, allIn.nickname)
    anim.surpriseStart = time
  }
  anim.lastAllInKey = allIn?.actionKey ?? anim.lastAllInKey ?? ''
  anim.otherNames = table?.otherPlayerNames ?? anim.otherNames
}

function resolvePlacement(runtime: CompanionRuntime, input: CompanionUpdateInput): CompanionPlacement | null {
  const { anim } = runtime
  const ownerId = anim.current?.ownerId ?? null
  if (input.ownerIsHero) {
    // World-space spot by the hero's chair; only re-derived when the view really
    // changes, so idle camera drift doesn't make her slide around.
    const camera = input.camera as THREE.PerspectiveCamera
    const position = camera.getWorldPosition(new THREE.Vector3())
    const direction = camera.getWorldDirection(new THREE.Vector3())
    const cache = anim.heroCache
    if (
      !cache ||
      cache.seat !== input.ownerSeat ||
      cache.position.distanceTo(position) > 0.3 ||
      cache.direction.dot(direction) < 0.985 ||
      cache.lens !== `${camera.fov ?? 0}:${(camera.aspect ?? 0).toFixed(3)}`
    ) {
      anim.heroCache = {
        seat: input.ownerSeat,
        position,
        direction,
        lens: `${camera.fov ?? 0}:${(camera.aspect ?? 0).toFixed(3)}`,
        placement: computeHeroCompanionPlacement(input.camera, input.ownerSeat),
      }
    }
    return anim.heroCache!.placement
  }
  if (!input.ownerSeat) return null
  if (anim.sideForOwner !== ownerId) {
    anim.side = chooseCompanionSide(input.ownerSeat, input.camera)
    anim.sideForOwner = ownerId
  }
  return computeSeatCompanionPlacement(input.ownerSeat, input.camera, anim.side)
}

const tmpVector = new THREE.Vector3()
const tmpVector2 = new THREE.Vector3()
const tmpQuat = new THREE.Quaternion()
const tmpQuat2 = new THREE.Quaternion()
const DOWN = new THREE.Vector3(0, -1, 0)

function worldToTorso(rig: CompanionRig, world: THREE.Vector3, out: THREE.Vector3) {
  rig.torso.updateWorldMatrix(true, false)
  return rig.torso.worldToLocal(out.copy(world))
}

function buildTargets(runtime: CompanionRuntime, input: CompanionUpdateInput): PoseTargets {
  const { anim } = runtime
  const t = anim.time
  const reduced = input.reducedMotion
  const motion = reduced ? 0.25 : 1
  const body = zeroBody()
  const arms: [ArmTarget, ArmTarget] = [REST_ARM_TARGET(1), REST_ARM_TARGET(-1)]
  const blink: [number, number] = [0, 0]
  const side = anim.side
  anim.trayOnHeadTarget = 0
  anim.standBehindTarget = 0
  anim.stepInTarget = 0
  anim.cocktailInHand = false

  // --- Idle: relaxed contrapposto (weight on her left leg, that hip up), a slow
  // weight drift, breathing, and small unhurried head moves. Layered slow sines
  // with unrelated periods, so nothing reads as a loop.
  const drift = 0.6 * Math.sin(t * 0.41) + 0.4 * Math.sin(t * 0.17 + 1.3)
  const breath = Math.sin(t * 1.7)
  body.hipX = (0.03 + 0.012 * drift) * motion
  body.hipRz = (0.075 + 0.02 * drift) * motion
  body.hipRy = (0.04 * Math.sin(t * 0.23 + 0.5)) * motion
  body.torRz = -body.hipRz * 0.75
  body.torRx = 0.015 + 0.006 * breath * motion
  body.torRy = -body.hipRy * 0.6
  body.headRz = -0.06 + 0.025 * Math.sin(t * 0.31 + 0.6) * motion
  body.headRx = 0.02 + 0.012 * Math.sin(t * 0.37) * motion
  body.headRy = 0.05 * Math.sin(t * 0.19) * motion
  body.bob = -0.004 * Math.max(0, drift) * motion
  body.smile = 0.75
  body.browUp = 0.15
  body.gazeX = 0.12 * Math.sin(t * 0.29)
  body.gazeY = -0.03

  // First-person hero view: she leans in toward "you" (the lens).
  if (input.ownerIsHero) {
    // Body stays 3/4; her head and shoulders turn to meet your eyes.
    const lens = input.camera.getWorldPosition(new THREE.Vector3())
    const toLens = angleDelta(anim.yaw, yawToward(anim.position, lens))
    body.headRy += THREE.MathUtils.clamp(toLens * 0.75, -0.7, 0.7)
    body.torRy += THREE.MathUtils.clamp(toLens * 0.25, -0.3, 0.3)
    body.torRx += 0.04
    body.hipRx -= 0.02
    body.torRz -= 0.05 * anim.playerSide
    body.headRz -= 0.08 * anim.playerSide
    body.headRx += 0.04
  }

  // Left hand carries the tray waiter-style; right hand sits sassily on the hip.
  setArm(arms[TRAY_ARM], 0.34, 0.1, 0.2, 1, -0.8, -0.3, 0, 0)
  setArm(arms[GESTURE_ARM], -0.215, -0.03, -0.03, -1, 0.1, -0.35, 0.2, 1.1)

  // --- Blink: uneven gaps (2 to 6 s), now and then a quick second blink, lids shut fast,
  // stay shut a moment (fully closed on any frame rate) and open a little slower.
  if (anim.blinkAgainAt >= 0 && t >= anim.blinkAgainAt) {
    anim.blinkStart = t
    anim.blinkAgainAt = -1
  } else if (t >= anim.nextBlinkAt) {
    anim.blinkStart = t
    anim.nextBlinkAt = t + getNextBlinkGap(anim.random())
    anim.blinkAgainAt = anim.random() < BLINK.doubleChance ? t + BLINK.doubleGap : -1
  }
  const closed = getBlinkClosure(t - anim.blinkStart)
  blink[0] = closed
  blink[1] = closed

  // --- Surprise (someone else shoves all in): a small "oh!", eyes wide, brows up, lips part.
  const surprise = getSurpriseAmount(t - anim.surpriseStart)
  if (surprise > 0) {
    body.surprise = surprise
    blendBody(body, 'smile', 0.35, surprise)
    blendBody(body, 'headRx', body.headRx - 0.05, surprise * motion)
  }

  // --- Entrance: she walks in from beside the seat, tray steady, then settles
  // her weight onto one hip, chin up, and gives him a slow smile.
  if (anim.phase === 'entering') {
    const u = (t - anim.phaseStart) / ENTRANCE_DURATION
    const walk = keyframe(u, [[0, 1], [0.65, 1], [0.8, 0]])
    const settle = keyframe(u, [[0.62, 0], [0.78, 1.1], [0.9, 1]])
    const into = createArmTarget()
    setArm(into, -0.2, 0.0, 0.08, -1, 0.2, -0.3, 0.1, 0.4)
    blendArm(arms[GESTURE_ARM], into, walk * 0.7)
    blendBody(body, 'hipRz', body.hipRz * (1 - walk) + 0.04 * Math.sin(t * 9) * walk, 1)
    blendBody(body, 'torRz', -0.02 * Math.sin(t * 9) * walk, walk)
    blendBody(body, 'hipRz', body.hipRz + 0.03 * settle, 1)
    blendBody(body, 'headRx', body.headRx - 0.06 * settle, 1)
    blendBody(body, 'smile', 1, settle)
    blendBody(body, 'browUp', 0.5, settle)
    // The spin: she draws herself up tall, her head and shoulders lead the turn (and come back
    // round with her as it slows), her free hand floats off her hip and the tray rides a little
    // higher. As she comes back round to face him she drops onto one hip with a tilt of the head.
    const sinceEntrance = t - anim.phaseStart
    const turning = getEntranceSpinRate(sinceEntrance, reduced)
    const turned = getEntranceSpin(sinceEntrance, reduced) / (Math.PI * 2)
    if (turning > 0) {
      const lead = turning * side
      blendBody(body, 'headRy', body.headRy + 0.3 * lead, 1)
      blendBody(body, 'torRy', body.torRy + 0.12 * lead, 1)
      blendBody(body, 'hipRz', 0.02, turning * 0.8)
      blendBody(body, 'torRz', 0, turning * 0.8)
      blendBody(body, 'hipX', 0, turning * 0.8)
      blendBody(body, 'torRx', -0.02, turning * 0.7)
      blendBody(body, 'headRx', -0.07, turning * 0.8)
      blendBody(body, 'headRz', -0.05 * side, turning * 0.8)
      setArm(into, -0.4, -0.02, 0.1, -1, 0.15, -0.7, 0.25, 0.5)
      blendArm(arms[GESTURE_ARM], into, turning * 0.9)
      setArm(into, 0.36, 0.17, 0.2, 1, -0.8, -0.3, 0, 0)
      blendArm(arms[TRAY_ARM], into, turning)
    }
    const finish = keyframe(turned, [[0.84, 0], [0.98, 1]]) * (1 - turning)
    blendBody(body, 'hipRz', body.hipRz + 0.045 * finish, 1)
    blendBody(body, 'hipX', body.hipX + 0.012 * finish, 1)
    blendBody(body, 'headRz', body.headRz - 0.07 * finish, 1)
    blendBody(body, 'headRx', body.headRx - 0.03 * finish, 1)
  }

  // --- Sulky exit: hand on hip, chin up, head turned away, pout, stomp.
  if (anim.phase === 'leaving' && !anim.exitFast) {
    const u = (t - anim.phaseStart) / EXIT_DURATION
    const w = keyframe(u, [[0, 0], [0.12, 1], [1, 1]])
    const toss = keyframe(u, [[0, 0], [0.15, 1], [0.32, 0.6], [0.45, 1]])
    const into = createArmTarget()
    setArm(into, -0.17, 0.02, 0.02, -1, 0.3, -0.2, 0.3, 1.2)
    blendArm(arms[GESTURE_ARM], into, w)
    blendBody(body, 'headRy', -0.75 * side, w)
    blendBody(body, 'headRx', -0.2 * toss, w)
    blendBody(body, 'headRz', 0.1 * side, w)
    blendBody(body, 'torRy', -0.3 * side, w)
    blendBody(body, 'hipRz', -0.05, w)
    blendBody(body, 'smile', 0, w)
    blendBody(body, 'pout', 1, w)
    blendBody(body, 'browAngry', 1, w)
    blendBody(body, 'browUp', 0, w)
    blendBody(body, 'squint', 0.55, w)
    blink[0] = Math.max(blink[0], 0.45 * w)
    blink[1] = Math.max(blink[1], 0.45 * w)
  }

  // --- Gestures.
  const gesture = anim.gesture
  if (gesture) {
    const u = (t - gesture.start) / gesture.duration
    if (u >= 1) {
      anim.gesture = null
    } else {
      applyGesture(runtime, input, gesture, u, body, arms, blink)
    }
  }

  return { body, arms, blink }
}

function fireOnce(gesture: ActiveGesture, key: string, when: boolean) {
  if (!when || gesture.fired.has(key)) return false
  gesture.fired.add(key)
  return true
}

function applyGesture(
  runtime: CompanionRuntime,
  input: CompanionUpdateInput,
  gesture: ActiveGesture,
  u: number,
  body: BodyPose,
  arms: [ArmTarget, ArmTarget],
  blink: [number, number]
) {
  const { anim, rig, fx } = runtime
  const reduced = input.reducedMotion
  const scale = runtime.group.scale.x
  const w = gestureEnvelope(u)
  const into = createArmTarget()
  const elapsed = anim.time - gesture.start
  // Her right hand (the free one) is on -X; `ps` is the side the player is on.
  const ps = anim.playerSide
  const winkEye: 0 | 1 = ps === 1 ? 0 : 1

  const mouthWorld = () => mouthPoint(runtime, new THREE.Vector3())
  const handWorld = (index: 0 | 1) => handPoint(runtime, index, new THREE.Vector3())
  const sparkleAt = (origin: THREE.Vector3, count: number, speed = 1) => {
    if (reduced) return
    for (let index = 0; index < count; index += 1) {
      const velocity = new THREE.Vector3((Math.random() - 0.5) * 1.2, Math.random() * 0.9, (Math.random() - 0.5) * 1.2)
        .multiplyScalar(scale * speed)
      spawnSprite(fx, 'sparkle', origin, velocity, 0.7 + Math.random() * 0.4, (0.08 + Math.random() * 0.08) * scale, SPARKLE_COLORS[index % 3]!)
    }
  }

  // Weighted, eased motion for a real body: every move has a small
  // anticipation, an eased travel, a touch of overshoot and a settle; torso,
  // shoulders and head follow the arm; the face sells the moment.
  const playerToward = (amount: number, weight: number) => {
    blendBody(body, 'torRy', body.torRy + 0.12 * ps * amount, weight)
    blendBody(body, 'headRy', body.headRy + 0.22 * ps * amount, weight)
  }
  switch (gesture.name) {
    case 'wink': {
      // A slow, sure wink at her player: head dips toward him, chin down a touch, smirk.
      const tilt = keyframe(u, [[0, 0], [0.1, -0.1], [0.4, 1], [0.7, 1], [1, 0]])
      const closed = keyframe(u, [[0.3, 0], [0.38, 1], [0.58, 1], [0.68, 0]])
      blink[winkEye] = Math.max(blink[winkEye], closed)
      blink[winkEye === 0 ? 1 : 0] = Math.max(blink[winkEye === 0 ? 1 : 0], closed * 0.18)
      playerToward(tilt, 1)
      blendBody(body, 'headRz', body.headRz + 0.13 * ps * tilt, 1)
      blendBody(body, 'headRx', body.headRx + 0.07 * tilt, 1)
      // Her near shoulder comes up toward her chin and her weight drops onto the far hip.
      blendBody(body, 'torRz', body.torRz + 0.05 * ps * tilt, 1)
      blendBody(body, 'hipRz', body.hipRz + 0.03 * tilt, 1)
      blendBody(body, 'bob', body.bob - 0.004 * tilt * (reduced ? 0 : 1), 1)
      blendBody(body, 'smile', 1, w)
      blendBody(body, 'browUp', 0.5, w)
      blendBody(body, 'squint', 0.25, w)
      if (fireOnce(gesture, 'spark', u > 0.4)) sparkleAt(eyePoint(runtime, winkEye, new THREE.Vector3()), 1, 0.25)
      break
    }
    case 'fingerGuns': {
      // A toast: lifts the cocktail off her tray, raises it to him, "cheers", sets it back.
      const grab = keyframe(u, [[0, 0], [0.16, 1], [0.24, 0]])
      const raise = keyframe(u, [[0.16, 0], [0.38, 1.04], [0.46, 1], [0.74, 1], [0.9, 0]])
      const back = keyframe(u, [[0.74, 0], [0.86, 1], [0.95, 0]])
      const glassOnTray = worldToTorso(rig, rig.tray.localToWorld(new THREE.Vector3(0.05, 0.12, -0.02)), new THREE.Vector3())
      setArm(into, glassOnTray.x, glassOnTray.y, glassOnTray.z, -1, -1, -0.2, -0.3, 0, 1)
      blendArm(arms[GESTURE_ARM], into, Math.max(grab, back))
      const clink = keyframe(u, [[0.5, 0], [0.55, 1], [0.62, 0]])
      setArm(into, -0.13 + 0.06 * ps, 0.5 - clink * 0.035, 0.36 + clink * 0.03, -1, -1, -0.1, -0.35, 0.1)
      blendArm(arms[GESTURE_ARM], into, raise)
      anim.cocktailInHand = u > 0.17 && u < 0.88
      playerToward(raise, 1)
      blendBody(body, 'torRx', body.torRx + 0.04 * clink, 1)
      blendBody(body, 'headRx', body.headRx - 0.05 * raise + 0.06 * clink, 1)
      blendBody(body, 'smile', 1, w)
      blendBody(body, 'browUp', 0.6, raise)
      blink[winkEye] = Math.max(blink[winkEye], keyframe(u, [[0.52, 0], [0.57, 1], [0.66, 1], [0.72, 0]]))
      if (fireOnce(gesture, 'clink', u > 0.55)) sparkleAt(handWorld(GESTURE_ARM).add(new THREE.Vector3(0, 0.25 * scale, 0)), 3, 0.4)
      break
    }
    case 'blowKiss': {
      // Fingertips to her lips, eyes half closed, then a small open-palm send toward him.
      const toLips = keyframe(u, [[0, 0], [0.28, 1], [0.46, 1], [0.6, 0]])
      const send = keyframe(u, [[0.48, 0], [0.68, 1], [0.84, 1], [1, 0]])
      const lips = worldToTorso(rig, mouthWorld().add(new THREE.Vector3(0, -0.01 * scale, 0)), new THREE.Vector3())
      lips.z += 0.07
      setArm(into, lips.x - 0.03, lips.y - 0.15, lips.z + 0.05, -1, -1.2, 0.1, -0.9, -0.2, 1)
      blendArm(arms[GESTURE_ARM], into, toLips)
      setArm(into, -0.22 + 0.06 * ps, 0.46, 0.36, -0.7, -1, -0.1, -0.5, -0.4)
      blendArm(arms[GESTURE_ARM], into, send)
      blendBody(body, 'kiss', 1, keyframe(u, [[0.12, 0], [0.26, 1], [0.56, 1], [0.66, 0]]))
      blendBody(body, 'smile', 1, send)
      playerToward(Math.max(toLips * 0.5, send), 1)
      blendBody(body, 'headRx', body.headRx + 0.06 * toLips - 0.05 * send, 1)
      blendBody(body, 'torRx', body.torRx - 0.02 * toLips + 0.07 * send, 1)
      blendBody(body, 'hipRx', body.hipRx + 0.03 * send, 1)
      blendBody(body, 'headRz', body.headRz + 0.06 * ps * toLips, 1)
      blendBody(body, 'hipRz', body.hipRz + 0.025 * send, 1)
      blink[0] = Math.max(blink[0], 0.6 * toLips)
      blink[1] = Math.max(blink[1], 0.6 * toLips)
      if (fireOnce(gesture, 'heart', u > 0.64)) {
        const origin = handWorld(GESTURE_ARM)
        const direction = tmpVector2.set(Math.sin(runtime.group.rotation.y + 0.4 * ps), 0.5, Math.cos(runtime.group.rotation.y + 0.4 * ps))
          .normalize()
          .multiplyScalar(0.7 * scale)
        spawnSprite(fx, 'heart', origin, direction, 1.6, 0.16 * scale, HEART_COLORS[0]!)
      }
      break
    }
    case 'hairFlip': {
      // Tucks a curl behind her ear: hand rises along her cheek, slides back, head tilts into it.
      const lift = keyframe(u, [[0, 0], [0.08, -0.05], [0.32, 1], [0.58, 1], [0.8, 0]])
      const slide = keyframe(u, [[0.3, 0], [0.56, 1], [0.7, 1]])
      // As her hand comes away: a small toss of the head, chin up and round, and back.
      const toss = keyframe(u, [[0.58, 0], [0.74, 1], [0.96, 0]])
      const ear = worldToTorso(rig, headPoint(runtime, -0.17, HEAD_CENTER_Y + 0.02, 0.02 - 0.08 * slide, new THREE.Vector3()), new THREE.Vector3())
      setArm(into, ear.x - 0.01, ear.y - 0.17, ear.z + 0.02, -0.3, -1, 0.4, -0.9, 0.3, 1)
      blendArm(arms[GESTURE_ARM], into, lift)
      blendBody(body, 'headRz', body.headRz - 0.12 * lift + 0.09 * toss, 1)
      blendBody(body, 'headRx', body.headRx + 0.05 * lift - 0.1 * toss, 1)
      blendBody(body, 'headRy', body.headRy + 0.14 * toss, 1)
      blendBody(body, 'torRx', body.torRx - 0.025 * toss, 1)
      playerToward(lift, 1)
      blendBody(body, 'torRz', body.torRz - 0.04 * lift, 1)
      blendBody(body, 'hipRz', body.hipRz + 0.03 * lift, 1)
      blendBody(body, 'smile', 1, w)
      blendBody(body, 'gazeY', -0.35 * keyframe(u, [[0.1, 0], [0.3, 1], [0.55, 1], [0.7, -0.3], [0.9, 0]]), w)
      blendBody(body, 'browUp', 0.4, w)
      break
    }
    case 'lean': {
      // Leans on the chair back with a hand on the player's shoulder.
      const lean = keyframe(u, [[0, 0], [0.22, 1], [0.8, 1], [1, 0]])
      blendBody(body, 'hipRz', 0.1 * ps, lean)
      blendBody(body, 'hipX', 0.03 * ps, lean)
      blendBody(body, 'torRz', 0.08 * ps, lean)
      blendBody(body, 'torRx', 0.12, lean)
      blendBody(body, 'torRy', 0.18 * ps, lean)
      blendBody(body, 'headRz', 0.12 * ps, lean)
      blendBody(body, 'headRx', 0.08, lean)
      blendBody(body, 'smile', 1, lean)
      blendBody(body, 'browUp', 0.5, lean)
      blendBody(body, 'squint', 0.25, lean)
      // Her hand rests on the top of his chair back (his shoulder is behind it).
      const rest = anim.placement?.chairTop ?? anim.placement?.shoulder
      if (rest) {
        const local = worldToTorso(rig, rest, new THREE.Vector3())
        setArm(into, local.x, local.y + 0.03, local.z, -0.8, -0.4, -0.5, 0.4, 0.4, 1)
      } else {
        setArm(into, -0.4, 0.1, 0.32, -0.8, -0.4, -0.5, 0.4, 0.4)
      }
      blendArm(arms[GESTURE_ARM], into, lean)
      if (!reduced && fireOnce(gesture, 'heart', u > 0.4)) {
        const origin = headPoint(runtime, 0, HEAD_CENTER_Y + 0.25, 0.1, new THREE.Vector3())
        spawnSprite(fx, 'heart', origin, new THREE.Vector3(0, 0.4, 0).multiplyScalar(scale), 1.8, 0.18 * scale, HEART_COLORS[1]!)
      }
      break
    }
    case 'fan': {
      // Flustered by the winner: hand to her chest, a little laugh, two flutters of the lashes.
      const up = keyframe(u, [[0, 0], [0.08, -0.05], [0.3, 1], [0.78, 1], [1, 0]])
      const laugh = keyframe(u, [[0.28, 0], [0.37, 1], [0.46, 0.3], [0.55, 0.9], [0.68, 0]])
      setArm(into, -0.05, 0.3, 0.27, -1, -1, -0.3, -0.9, 0.2)
      blendArm(arms[GESTURE_ARM], into, up)
      blendBody(body, 'headRx', body.headRx - 0.1 * up + 0.05 * laugh, 1)
      blendBody(body, 'headRz', body.headRz + 0.06 * up, 1)
      blendBody(body, 'torRx', body.torRx - 0.03 * up + 0.07 * laugh, 1)
      blendBody(body, 'torRz', body.torRz - 0.03 * up, 1)
      blendBody(body, 'hipRz', body.hipRz + 0.03 * up, 1)
      blendBody(body, 'bob', body.bob - 0.008 * laugh, 1)
      blendBody(body, 'smile', 1, up)
      blendBody(body, 'browUp', 0.9, up)
      const flutter = keyframe(u, [[0.3, 0], [0.34, 0.85], [0.38, 0], [0.43, 0.85], [0.47, 0]])
      blink[0] = Math.max(blink[0], flutter)
      blink[1] = Math.max(blink[1], flutter)
      if (!reduced && fireOnce(gesture, 'hearts', u > 0.34)) {
        const origin = headPoint(runtime, 0, HEAD_CENTER_Y + 0.3, 0.05, new THREE.Vector3())
        for (let index = 0; index < 2; index += 1) {
          spawnSprite(fx, 'heart', origin, new THREE.Vector3((index - 0.5) * 0.25, 0.45, 0).multiplyScalar(scale), 1.5, 0.13 * scale, HEART_COLORS[index]!)
        }
      }
      break
    }
    case 'chaChing': {
      // A shoulder shimmy: shoulders roll in counter-phase over steady hips, chin up, big grin.
      const on = keyframe(u, [[0, 0], [0.12, 1], [0.82, 1], [1, 0]])
      const beat = Math.sin(elapsed * 9.5) * on * (reduced ? 0.3 : 1)
      blendBody(body, 'torRz', body.torRz + 0.06 * beat, 1)
      blendBody(body, 'torRy', body.torRy + 0.05 * beat, 1)
      blendBody(body, 'hipRz', body.hipRz - 0.015 * beat, 1)
      blendBody(body, 'headRz', body.headRz - 0.04 * beat, 1)
      blendBody(body, 'headRx', body.headRx - 0.06 * on, 1)
      playerToward(on, 1)
      blendBody(body, 'smile', 1, on)
      blendBody(body, 'browUp', 0.7, on)
      blendBody(body, 'squint', 0.2, on)
      if (!reduced && fireOnce(gesture, 'coins', u > 0.5)) {
        for (let index = 0; index < 3; index += 1) {
          const velocity = new THREE.Vector3((index - 1) * 0.3, 1.1, 0.2).multiplyScalar(scale)
          spawnSprite(fx, 'coin', handWorld(TRAY_ARM).add(new THREE.Vector3(0, 0.2 * scale, 0)), velocity, 1, 0.12 * scale, SPARKLE_COLORS[0]!)
        }
      }
      break
    }
    case 'cheekKiss': {
      // Steps in beside the chair, bends to the player's cheek, then back out.
      const stepsIn = Boolean(anim.placement?.kiss)
      anim.stepInTarget = stepsIn && u > 0.02 && u < 0.72 ? 1 : 0
      const lean = keyframe(u, [[0, 0], [0.12, 0], [0.32, 1], [0.6, 1], [0.8, 0]])
      if (stepsIn) {
        blendBody(body, 'hipRx', 0.12, lean)
        blendBody(body, 'torRx', 0.32, lean)
        blendBody(body, 'torRy', 0.1 * ps, lean)
        blendBody(body, 'headRz', 0.22 * ps, lean)
        blendBody(body, 'headRx', 0.1, lean)
        setArm(into, 0.3, 0.42, 0.2, 1, -0.6, -0.4, 0, 0)
        blendArm(arms[TRAY_ARM], into, keyframe(u, [[0.05, 0], [0.25, 1], [0.66, 1], [0.84, 0]]))
      } else {
        blendBody(body, 'hipRz', 0.12 * ps, lean)
        blendBody(body, 'torRz', 0.14 * ps, lean)
        blendBody(body, 'torRx', 0.26, lean)
        blendBody(body, 'torRy', 0.25 * ps, lean)
        blendBody(body, 'headRz', 0.2 * ps, lean)
        blendBody(body, 'headRx', 0.18, lean)
      }
      blendBody(body, 'kiss', 1, keyframe(u, [[0.22, 0], [0.36, 1], [0.58, 1], [0.68, 0]]))
      blendBody(body, 'smile', 1, keyframe(u, [[0.6, 0], [0.76, 1], [1, 1]]))
      blink[0] = Math.max(blink[0], lean * 0.9)
      blink[1] = Math.max(blink[1], lean * 0.9)
      const shoulder = anim.placement?.shoulder
      if (shoulder) {
        const local = worldToTorso(rig, shoulder, new THREE.Vector3())
        setArm(into, local.x, local.y + 0.03, local.z, -0.8, -0.4, -0.5, 0.4, 0.4, 1)
        blendArm(arms[GESTURE_ARM], into, lean)
      }
      if (fireOnce(gesture, 'mark', u > 0.45)) {
        let origin: THREE.Vector3
        let size = 0.2 * scale
        if (input.ownerIsHero) {
          input.camera.updateMatrixWorld()
          origin = input.camera.localToWorld(new THREE.Vector3(0.28, -0.1, -1.6))
          size = 0.22
        } else {
          const head = anim.placement?.head
          origin = head ? head.clone().lerp(mouthWorld(), 0.3) : mouthWorld()
          const cameraPosition = input.camera.getWorldPosition(new THREE.Vector3())
          origin.add(cameraPosition.sub(origin).normalize().multiplyScalar(0.25 * scale))
        }
        spawnSprite(fx, 'lips', origin, new THREE.Vector3(0, 0.03, 0), 2.6, size, new THREE.Color(PALETTE.lips))
        if (!reduced) {
          spawnSprite(fx, 'heart', origin.clone().add(new THREE.Vector3(0, 0.1 * scale, 0)), new THREE.Vector3(0, 0.45, 0).multiplyScalar(scale), 1.8, 0.18 * scale, HEART_COLORS[1]!)
        }
      }
      break
    }
    case 'cheer': {
      // Small and confident: tray lifted a little, a "yes" fist by her chest with two
      // short pumps, a happy bounce through the knees, chin up, open smile, confetti.
      const up = keyframe(u, [[0, 0], [0.07, -0.06], [0.24, 1], [0.82, 1], [1, 0]])
      const pump = keyframe(u, [[0.22, 0], [0.31, 1], [0.41, 0], [0.51, 1], [0.63, 0]])
      setArm(into, 0.35, 0.17, 0.2, 1, -0.9, -0.3, 0, 0)
      blendArm(arms[TRAY_ARM], into, up)
      setArm(into, -0.165, 0.3 - pump * 0.06, 0.25, -1, -1, -0.4, -0.5, 0.2)
      blendArm(arms[GESTURE_ARM], into, up)
      blendBody(body, 'bob', body.bob - (reduced ? 0 : 0.018) * pump, 1)
      blendBody(body, 'torRx', body.torRx + 0.05 * pump, 1)
      blendBody(body, 'headRx', body.headRx - 0.1 * up, 1)
      blendBody(body, 'hipRz', body.hipRz + 0.04 * up, 1)
      playerToward(up, 1)
      blendBody(body, 'smile', 1, up)
      blendBody(body, 'browUp', 0.9, up)
      if (!reduced && fireOnce(gesture, 'burst', u > 0.24)) {
        const origin = headPoint(runtime, 0, HEAD_CENTER_Y + 0.35, 0, new THREE.Vector3())
        spawnConfetti(fx, origin, 28, scale)
      }
      break
    }
    case 'eyeRoll': {
      const roll = keyframe(u, [[0, 0], [0.24, 1], [0.7, 1], [1, 0]])
      blendBody(body, 'gazeY', 0.9 * Math.sin(u * Math.PI), roll)
      blendBody(body, 'gazeX', Math.cos(u * Math.PI * 1.6) * 0.8, roll)
      // Her head rolls up and away from him in one arc, her shoulders drop in a small sigh
      // and her weight shifts off the near hip.
      const arc = keyframe(u, [[0.05, 0], [0.4, 1], [0.75, 0.2], [1, 0]])
      const sigh = keyframe(u, [[0.36, 0], [0.6, 1], [1, 0]])
      blendBody(body, 'headRx', -0.14 * arc + 0.05 * sigh, roll)
      blendBody(body, 'headRy', -0.34 * ps, roll)
      blendBody(body, 'headRz', -0.08 * ps * arc, roll)
      blendBody(body, 'torRy', body.torRy - 0.1 * ps * roll, 1)
      blendBody(body, 'torRx', body.torRx + 0.045 * sigh, 1)
      blendBody(body, 'hipRz', body.hipRz - 0.035 * roll, 1)
      blendBody(body, 'bob', body.bob - 0.005 * sigh * (reduced ? 0 : 1), 1)
      blendBody(body, 'pout', 0.8, roll)
      blendBody(body, 'smile', 0, roll)
      blendBody(body, 'browAngry', 0.5, roll)
      break
    }
    case 'serve': {
      // Takes the cocktail off her tray and sets it down by the owner's seat.
      const spot = anim.serveSpot
      const reach = keyframe(u, [[0, 0], [0.18, 1], [0.3, 1], [0.55, 1], [0.72, 0]])
      const grab = keyframe(u, [[0, 0], [0.16, 1], [0.26, 0]])
      const glassOnTray = worldToTorso(rig, rig.tray.localToWorld(new THREE.Vector3(0.05, 0.12, -0.02)), new THREE.Vector3())
      setArm(into, glassOnTray.x, glassOnTray.y, glassOnTray.z, -1, -1, -0.2, -0.3, 0, 1)
      blendArm(arms[GESTURE_ARM], into, grab)
      const outU = keyframe(u, [[0.24, 0], [0.4, 1], [0.58, 1], [0.72, 0]])
      if (spot) {
        const local = worldToTorso(rig, spot, new THREE.Vector3())
        local.y = Math.max(local.y + 0.2, -0.1)
        setArm(into, local.x, local.y, local.z, -1, -0.6, -0.4, 0.3, 0)
      } else {
        setArm(into, -0.3, 0.1, 0.5, -1, -0.6, -0.4, 0.3, 0)
      }
      blendArm(arms[GESTURE_ARM], into, outU)
      blendBody(body, 'torRx', 0.22, outU)
      blendBody(body, 'hipRx', 0.08, outU)
      blendBody(body, 'torRy', -0.18, outU)
      blendBody(body, 'headRx', 0.14, outU)
      blendBody(body, 'smile', 1, reach)
      blendBody(body, 'browUp', 0.6, reach)
      anim.cocktailInHand = u > 0.18 && u < 0.46
      if (fireOnce(gesture, 'release', u > 0.46)) {
        const from = handPoint(runtime, GESTURE_ARM, new THREE.Vector3())
        serveCocktail(runtime, from, spot, scale)
        anim.cocktailServedUntil = anim.time + gesture.duration * 0.5
      }
      blink[winkEye] = Math.max(blink[winkEye], keyframe(u, [[0.5, 0], [0.56, 1], [0.7, 1], [0.76, 0]]))
      if (fireOnce(gesture, 'refill', u > 0.94)) {
        sparkleAt(rig.cocktail.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.15 * scale, 0)), 3, 0.4)
      }
      break
    }
    case 'shoulderRub': {
      // Steps behind his chair, tray held up clear in her left hand, her right hand
      // gives his shoulder a gentle squeeze; she leans in and winks.
      const on = keyframe(u, [[0, 0], [0.2, 1], [0.8, 1], [1, 0]])
      anim.standBehindTarget = on
      const squeeze = keyframe(u, [[0.34, 0], [0.4, 1], [0.48, 0], [0.56, 1], [0.64, 0]])
      // Over the club chair's high back her hand finds the top of the back by his shoulder.
      const shoulder = anim.placement?.chairTop ?? anim.placement?.shoulder ?? anim.placement?.shoulders?.[0] ?? null
      if (shoulder) {
        const local = worldToTorso(rig, shoulder, new THREE.Vector3())
        setArm(into, local.x, local.y + 0.035 - squeeze * 0.015, local.z, -0.9, 0.1, 0.3, 0.6, 0, 1)
        blendArm(arms[GESTURE_ARM], into, keyframe(u, [[0.12, 0], [0.3, 1], [0.76, 1], [0.9, 0]]))
      }
      setArm(into, 0.32, 0.36, 0.12, 1, -0.7, -0.4, 0, 0)
      blendArm(arms[TRAY_ARM], into, on)
      blendBody(body, 'hipRx', 0.06, on)
      blendBody(body, 'torRx', 0.18, on)
      blendBody(body, 'torRy', 0.12 * ps, on)
      blendBody(body, 'headRx', 0.08, on)
      blendBody(body, 'headRz', 0.14 * ps, on)
      blendBody(body, 'smile', 1, on)
      blendBody(body, 'browUp', 0.5, on)
      blink[winkEye] = Math.max(blink[winkEye], keyframe(u, [[0.5, 0], [0.55, 1], [0.66, 1], [0.71, 0]]))
      if (!reduced && fireOnce(gesture, 'hearts', u > 0.55)) {
        const origin = headPoint(runtime, 0, HEAD_CENTER_Y + 0.2, 0.2, new THREE.Vector3())
        spawnSprite(fx, 'heart', origin, new THREE.Vector3(0, 0.45, 0).multiplyScalar(scale), 1.6, 0.15 * scale, HEART_COLORS[0]!)
      }
      break
    }
    case 'wave': {
      // A little wave at her player: hand up by her shoulder, palm out, the forearm rocks from the
      // elbow while her head tips toward him and her weight settles on one hip.
      const up = keyframe(u, [[0, 0], [0.07, -0.05], [0.32, 1], [0.76, 1], [1, 0]])
      const going = keyframe(u, [[0.26, 0], [0.4, 1], [0.7, 1], [0.84, 0]])
      const swing = Math.sin(elapsed * Math.PI * 2 * 1.9) * going * (reduced ? 0.3 : 1)
      setArm(into, -0.33 + 0.04 * ps + 0.075 * swing, 0.64 - 0.015 * Math.abs(swing), 0.2, -0.5, -1, -0.25, -0.2, 0.25 + 0.8 * swing)
      blendArm(arms[GESTURE_ARM], into, up)
      playerToward(up, 1)
      blendBody(body, 'headRz', body.headRz + 0.1 * ps * up - 0.025 * swing, 1)
      blendBody(body, 'headRx', body.headRx - 0.03 * up, 1)
      blendBody(body, 'torRz', body.torRz - 0.035 * up + 0.012 * swing, 1)
      blendBody(body, 'hipRz', body.hipRz + 0.035 * up, 1)
      blendBody(body, 'hipX', body.hipX + 0.008 * up, 1)
      blendBody(body, 'smile', 1, up)
      blendBody(body, 'browUp', 0.6, up)
      break
    }
    case 'hipSway': {
      // Music only she hears: her hips swing side to side over planted feet, her shoulders
      // answer a beat later the other way, her head a beat after that, her free hand slips
      // off her hip and swings with it.
      const on = keyframe(u, [[0, 0], [0.2, 1], [0.78, 1], [1, 0]]) * (reduced ? 0.3 : 1)
      const beat = elapsed * Math.PI * 2 * 0.62
      const sway = Math.sin(beat) * on
      const shoulders = Math.sin(beat - 0.7) * on
      const head = Math.sin(beat - 1.3) * on
      const dip = (0.5 - 0.5 * Math.cos(beat * 2)) * on
      blendBody(body, 'hipX', body.hipX + 0.042 * sway, 1)
      blendBody(body, 'hipRz', body.hipRz * (1 - 0.6 * on) + 0.115 * sway, 1)
      blendBody(body, 'hipRy', body.hipRy + 0.05 * shoulders, 1)
      blendBody(body, 'torRz', body.torRz * (1 - 0.6 * on) - 0.085 * shoulders, 1)
      blendBody(body, 'torRy', body.torRy - 0.07 * shoulders, 1)
      blendBody(body, 'headRz', body.headRz + 0.075 * head, 1)
      blendBody(body, 'headRx', body.headRx - 0.03 * on, 1)
      blendBody(body, 'bob', body.bob - 0.008 * dip, 1)
      setArm(into, -0.29 - 0.03 * shoulders, -0.14, 0.05 + 0.07 * shoulders, -1, 0.1, -0.5, 0.1, 0.4)
      blendArm(arms[GESTURE_ARM], into, on * 0.85)
      playerToward(on * 0.5, 1)
      blendBody(body, 'smile', 1, on)
      break
    }
    case 'peekCards': {
      // Leans in over his shoulder for a look at his cards: a slow bend from the hips, free hand
      // to her thigh, tray lifted clear and kept level, a small approving nod, then back up.
      const lean = keyframe(u, [[0, 0], [0.07, -0.04], [0.36, 1], [0.66, 1], [1, 0]])
      const nod = keyframe(u, [[0.46, 0], [0.54, 1], [0.63, 0]])
      blendBody(body, 'hipRx', body.hipRx + 0.07 * lean, 1)
      blendBody(body, 'torRx', body.torRx + 0.2 * lean, 1)
      blendBody(body, 'torRy', body.torRy + 0.2 * ps * lean, 1)
      blendBody(body, 'torRz', body.torRz + 0.05 * ps * lean, 1)
      blendBody(body, 'hipX', body.hipX + 0.014 * ps * lean, 1)
      blendBody(body, 'headRy', body.headRy + 0.28 * ps * lean, 1)
      blendBody(body, 'headRx', body.headRx + 0.13 * lean + 0.08 * nod, 1)
      blendBody(body, 'headRz', body.headRz + 0.06 * ps * lean, 1)
      setArm(into, -0.15, -0.27, 0.17, -1, 0, -0.5, 0.3, 0.2)
      blendArm(arms[GESTURE_ARM], into, lean)
      setArm(into, 0.37, 0.22, 0.14, 1, -0.8, -0.3, 0, 0)
      blendArm(arms[TRAY_ARM], into, lean)
      blendBody(body, 'smile', 1, w)
      blendBody(body, 'browUp', 0.6, lean)
      break
    }
  }
}

/** Blink shape (seconds) and rhythm. */
export const BLINK = { close: 0.075, hold: 0.05, open: 0.15, gap: [2.1, 5.8] as const, doubleChance: 0.16, doubleGap: 0.36 } as const

/** Eyelid closure (0 open .. 1 shut) `elapsed` seconds after a blink starts: quick down, a held close, slower up. */
export function getBlinkClosure(elapsed: number): number {
  if (!(elapsed >= 0)) return 0
  if (elapsed < BLINK.close) return THREE.MathUtils.smoothstep(elapsed / BLINK.close, 0, 1)
  if (elapsed <= BLINK.close + BLINK.hold) return 1
  const u = (elapsed - BLINK.close - BLINK.hold) / BLINK.open
  return u >= 1 ? 0 : 1 - THREE.MathUtils.smoothstep(u, 0, 1)
}

/** Seconds to the next blink for a random roll (0..1); skewed so short gaps are more common than long stares. */
export function getNextBlinkGap(roll: number): number {
  const r = THREE.MathUtils.clamp(roll, 0, 1)
  return BLINK.gap[0] + (BLINK.gap[1] - BLINK.gap[0]) * r * r
}

/** Surprise (0..1) `elapsed` seconds after it starts: up in a fifth of a second, held briefly, eased away by 1.5 s. */
export function getSurpriseAmount(elapsed: number): number {
  if (!(elapsed >= 0) || elapsed >= 1.5) return 0
  return keyframe(elapsed, [[0, 0], [0.18, 1], [0.75, 1], [1.5, 0]])
}

/** Walk-in part of the entrance (seconds). */
const ENTRANCE_DURATION = 1.9
/**
 * Entrance spin (owner: "make it so Evelyn does a full spin when she appears"): once she has
 * walked in, squared up and stood still for a beat, one slow full 360 in place, ending facing
 * the same way. `ramp` is the share of the turn spent easing in (and again easing out); between
 * the ramps she turns at one steady rate, so her back shows for as long as her front does (a
 * plain cosine ease whipped through the back half in under half a second and read as a flick).
 * Her feet stay planted and re-step under her (companionRig). The camera never moves.
 */
export const ENTRANCE_SPIN = { start: 2.15, seconds: 3.5, ramp: 0.3 } as const

/** Whole entrance (walk-in plus spin); reduced motion skips the spin. */
export function getEntranceDuration(reducedMotion: boolean): number {
  return reducedMotion ? ENTRANCE_DURATION : Math.max(ENTRANCE_DURATION, ENTRANCE_SPIN.start + ENTRANCE_SPIN.seconds)
}

/** Spin angle (rad, 0 to a full turn) `elapsed` seconds into the entrance. Always 0 with reduced motion. */
export function getEntranceSpin(elapsed: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0
  const u = THREE.MathUtils.clamp((elapsed - ENTRANCE_SPIN.start) / ENTRANCE_SPIN.seconds, 0, 1)
  const ramp = ENTRANCE_SPIN.ramp
  // Integral of the turn rate below: x^3 - x^4 / 2 is the integral of smoothstep.
  const eased = (x: number) => ramp * (x * x * x - (x * x * x * x) / 2)
  const half = ramp / 2
  const travelled = u < ramp ? eased(u / ramp) : u <= 1 - ramp ? half + (u - ramp) : 1 - ramp - eased((1 - u) / ramp)
  return (Math.PI * 2 * travelled) / (1 - ramp)
}

/** How fast she is turning (0 still .. 1 the steady middle of the spin) `elapsed` seconds into the entrance. */
export function getEntranceSpinRate(elapsed: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0
  const u = (elapsed - ENTRANCE_SPIN.start) / ENTRANCE_SPIN.seconds
  if (!(u > 0 && u < 1)) return 0
  const x = Math.min(u, 1 - u) / ENTRANCE_SPIN.ramp
  return x >= 1 ? 1 : x * x * (3 - 2 * x)
}
const EXIT_DURATION = 1.8
const FAST_EXIT_DURATION = 0.6

function applyPose(runtime: CompanionRuntime, targets: PoseTargets, dt: number) {
  const { anim, rig } = runtime
  // Springs for the body channels (lively, slightly under-damped).
  for (const channel of BODY_CHANNELS) {
    const fast = channel === 'smile' || channel === 'pout' || channel === 'kiss' || channel === 'browUp' || channel === 'browAngry' || channel === 'gazeX' || channel === 'gazeY' || channel === 'squint' || channel === 'surprise'
    const [value, velocity] = springStep(
      anim.body[channel],
      anim.bodyVelocity[channel],
      targets.body[channel],
      dt,
      fast ? 260 : channel === 'hairFlip' ? 180 : 95,
      fast ? 28 : channel === 'hairFlip' ? 14 : 15
    )
    anim.body[channel] = value
    anim.bodyVelocity[channel] = velocity
  }
  for (const index of [0, 1] as const) {
    const current = anim.arms[index]
    const target = targets.arms[index]
    const velocity = anim.armVelocity[index]
    for (const axis of ['x', 'y', 'z'] as const) {
      const [tx, tv] = springStep(current.target[axis], velocity.target[axis], target.target[axis], dt, 140, 19)
      current.target[axis] = tx
      velocity.target[axis] = tv
      const [px, pv] = springStep(current.pole[axis], velocity.pole[axis], target.pole[axis], dt, 90, 16)
      current.pole[axis] = px
      velocity.pole[axis] = pv
    }
    current.handX += (target.handX - current.handX) * Math.min(1, dt * 10)
    current.handZ += (target.handZ - current.handZ) * Math.min(1, dt * 10)
    current.contact += (target.contact - current.contact) * Math.min(1, dt * 10)
  }

  const b = anim.body
  rig.model.position.y = b.bob
  rig.hips.position.x = b.hipX
  rig.hips.rotation.set(b.hipRx, b.hipRy, b.hipRz)
  rig.torso.rotation.set(b.torRx, b.torRy, b.torRz)
  rig.head.rotation.set(b.headRx, b.headRy, b.headRz)

  // Hair follows with lag + flip.
  const time = anim.time
  const headVelocity = anim.bodyVelocity.headRz
  rig.hairLeft.rotation.z = 0.06 * Math.sin(time * 2.5) - headVelocity * 0.08 + b.hairFlip * 0.5
  rig.hairRight.rotation.z = -0.06 * Math.sin(time * 2.5 + 0.8) - headVelocity * 0.08 - b.hairFlip * 0.5
  rig.hairLeft.rotation.x = -b.hairFlip * 0.4
  rig.hairRight.rotation.x = -b.hairFlip * 0.4
  rig.hairBack.rotation.x = 0.04 * Math.sin(time * 1.9) - anim.bodyVelocity.headRx * 0.06 - b.hairFlip * 0.35
  rig.bangs.rotation.z = b.hairFlip * 0.06
  rig.earrings.forEach((earring, index) => {
    earring.rotation.z = Math.sin(time * 3.1 + index) * 0.25 - headVelocity * 0.3
    earring.rotation.x = Math.sin(time * 2.3 + index * 2) * 0.15
  })

  // Face.
  targets.blink.forEach((closed, index) => {
    const eye = rig.eyes[index]!
    const lidClosed = Math.max(closed, b.squint * 0.45)
    eye.group.scale.y = 1 - lidClosed * 0.88
    eye.iris.position.x = THREE.MathUtils.clamp(b.gazeX, -1, 1) * 0.014
    eye.iris.position.y = -0.004 + THREE.MathUtils.clamp(b.gazeY, -1, 1) * 0.014
  })
  rig.brows.forEach((brow, index) => {
    const side = index === 0 ? 1 : -1
    brow.position.y = HEAD_CENTER_Y + 0.1 + b.browUp * 0.016 - b.browAngry * 0.012
    brow.rotation.z = side * (b.browAngry * 0.35 - b.browUp * 0.12)
  })
  const kiss = THREE.MathUtils.clamp(b.kiss, 0, 1)
  const pout = THREE.MathUtils.clamp(b.pout, 0, 1)
  const smile = THREE.MathUtils.clamp(b.smile, 0, 1)
  rig.mouth.scale.set(1 + smile * 0.25 - kiss * 0.45 - pout * 0.2, 1 + kiss * 0.35 + pout * 0.1, 1 + kiss * 0.8 + pout * 0.4)
  rig.upperLip.position.y = pout * 0.004
  rig.lowerLip.position.y = -0.012 - smile * 0.004 + pout * 0.004
  rig.lowerLip.rotation.x = -pout * 0.3
  rig.upperLip.rotation.z = 0
  rig.mouth.rotation.z = 0

  // Arms: two-bone IK in torso space.
  rig.torso.updateMatrix()
  for (const index of [0, 1] as const) {
    solveArm(rig.arms[index], anim.arms[index])
  }
  // Legs: two-bone IK from the swaying hip joints down to her planted heels.
  rig.hips.updateMatrix()
  for (const leg of rig.legs) solveLeg(leg, rig.hips.matrix)
}

/** Aims a two-bone limb (root group + its middle joint) from `local` (root -> end, in the root's parent space). */
function aimLimb(root: THREE.Object3D, joint: THREE.Object3D, local: THREE.Vector3, pole: THREE.Vector3, upperLength: number, lowerLength: number) {
  const elbow = solveTwoBoneElbow(local, pole, upperLength, lowerLength, tmpVector2)
  // Upper bone: rotate rest direction (-Y) onto the joint direction.
  const upperDirection = elbow.clone().normalize()
  tmpQuat.setFromUnitVectors(DOWN, upperDirection)
  root.quaternion.copy(tmpQuat)
  // Lower bone in the upper bone's frame.
  const reach = Math.min(local.length(), upperLength + lowerLength - 1e-3)
  const endPoint = local.clone().normalize().multiplyScalar(Math.max(reach, Math.abs(upperLength - lowerLength) + 1e-3))
  const lowerDirection = endPoint.sub(elbow).normalize()
  tmpQuat2.copy(tmpQuat).invert()
  lowerDirection.applyQuaternion(tmpQuat2)
  joint.quaternion.setFromUnitVectors(DOWN, lowerDirection)
}

function solveArm(arm: ArmRig, target: ArmTarget) {
  const local = tmpVector.copy(target.target).sub(arm.shoulder.position)
  aimLimb(arm.shoulder, arm.elbow, local, target.pole, arm.upperLength, arm.lowerLength)
  arm.hand.rotation.set(target.handX, 0, arm.side * target.handZ)
}

function solveLeg(leg: LegRig, hipsMatrix: THREE.Matrix4) {
  leg.thigh.position.copy(leg.hip).applyMatrix4(hipsMatrix)
  const local = tmpVector.copy(leg.ankle).sub(leg.thigh.position)
  aimLimb(leg.thigh, leg.knee, local, leg.pole, leg.upperLength, leg.lowerLength)
}

function updateRootTransform(runtime: CompanionRuntime, input: CompanionUpdateInput, dt: number) {
  const { anim, group, rig, fx } = runtime
  const placement = anim.placement
  if (!placement) return
  const t = anim.time
  const scaleBase = placement.scale

  if (!anim.positionReady || placement.screenLocked) {
    anim.position.copy(placement.position)
    anim.yaw = placement.yaw
    anim.positionReady = true
  } else {
    anim.position.lerp(placement.position, Math.min(1, dt * 6))
    anim.yaw += angleDelta(anim.yaw, placement.yaw) * Math.min(1, dt * 5)
  }

  // Step behind the chair for the shoulder rub.
  const behindTarget = placement.behind ? anim.standBehindTarget : 0
  anim.standBehind += (behindTarget - anim.standBehind) * Math.min(1, dt * 4.5)
  const base = tmpVector2.copy(anim.position)
  let yaw = anim.yaw
  if (placement.behind && anim.standBehind > 1e-3) {
    base.lerp(placement.behind, anim.standBehind)
    yaw += angleDelta(yaw, placement.behindYaw) * anim.standBehind
  }
  // Step in beside the chair for the cheek kiss.
  const stepTarget = placement.kiss ? anim.stepInTarget : 0
  anim.stepIn += (stepTarget - anim.stepIn) * Math.min(1, dt * 5)
  if (placement.kiss && anim.stepIn > 1e-3) {
    const w = THREE.MathUtils.smoothstep(anim.stepIn, 0, 1)
    base.lerp(placement.kiss, w)
    yaw += angleDelta(yaw, placement.kissYaw) * w
  }

  let spin = 0
  let scale = 1
  let offsetSide = 0
  let sink = 0

  if (anim.phase === 'entering') {
    const u = THREE.MathUtils.clamp((t - anim.phaseStart) / ENTRANCE_DURATION, 0, 1)
    if (input.reducedMotion) {
      scale = THREE.MathUtils.smoothstep(u, 0, 0.3)
    } else {
      // Walks in from beside the seat (her feet step it: companionRig plants them),
      // turned a little toward where she is heading, then squares up to him.
      const travel = keyframe(u, [[0, 1], [0.7, 0]])
      offsetSide = travel * 0.9
      spin = -anim.side * 0.5 * keyframe(u, [[0, 1], [0.55, 1], [0.8, 0]])
      // Then the slow full spin, on round in the direction she squared up in.
      spin += anim.side * getEntranceSpin(t - anim.phaseStart, false)
      scale = keyframe(u, [[0, 0.92], [0.15, 1]])
    }
  } else if (anim.phase === 'leaving') {
    const duration = anim.exitFast ? FAST_EXIT_DURATION : EXIT_DURATION
    const u = THREE.MathUtils.clamp((t - anim.phaseStart) / duration, 0, 1)
    if (input.reducedMotion) {
      scale = 1 - THREE.MathUtils.smoothstep(u, 0.5, 1)
    } else if (anim.exitFast) {
      // Quick turn on her heel and gone in the puff.
      spin = anim.side * keyframe(u, [[0, 0], [0.6, 1.2]])
      scale = keyframe(u, [[0, 1], [0.55, 1], [0.85, 0.05], [1, 0]])
    } else {
      // "Hmph": a little foot stomp, she turns her back on him and walks off,
      // vanishing into the puff of smoke.
      const stomp = keyframe(u, [[0.05, 0], [0.12, 1], [0.2, 0]])
      sink = -stomp * 0.012
      spin = anim.side * keyframe(u, [[0.3, 0], [0.62, Math.PI * 0.85]])
      offsetSide = keyframe(u, [[0.55, 0], [0.9, 0.55]])
      scale = keyframe(u, [[0, 1], [0.76, 1], [0.92, 0.05], [1, 0]])
    }
  }

  const sideVector = tmpVector.set(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(-anim.side * offsetSide * scaleBase)
  group.position.copy(base).add(sideVector)
  group.position.y += sink * scaleBase
  group.rotation.set(0, yaw + spin, 0)
  group.scale.setScalar(Math.max(1e-3, scale * scaleBase))
  fx.group.visible = true
}

/** Places the tray (hand or balanced on her head) and the cocktail, in model space. */
function placeTrayAndCocktail(runtime: CompanionRuntime, dt: number) {
  const { anim, rig } = runtime
  anim.trayOnHead += (anim.trayOnHeadTarget - anim.trayOnHead) * Math.min(1, dt * 7)
  const w = THREE.MathUtils.smoothstep(anim.trayOnHead, 0, 1)
  rig.model.updateMatrixWorld(true)
  const toModel = (object: THREE.Object3D, x: number, y: number, z: number) =>
    rig.model.worldToLocal(object.localToWorld(new THREE.Vector3(x, y, z)))
  const body = liveBody(runtime)
  const fromWorld = (point: THREE.Vector3) => rig.model.worldToLocal(point)
  // Realistic body: the tray's underside sits on her upturned left palm, or on her curls.
  const hand = body
    ? fromWorld(getCompanionBodyAnchor(body, 'palmLeft', new THREE.Vector3())).add(new THREE.Vector3(0.06, 0.016, 0.02))
    : toModel(rig.arms[TRAY_ARM].hand, 0, -0.045, 0).add(new THREE.Vector3(0.05, 0.035, 0.06))
  // Resting on the crown of her hair (not hovering a hand's width above it).
  const head = body
    ? fromWorld(getCompanionBodyAnchor(body, 'crown', new THREE.Vector3())).add(new THREE.Vector3(0, 0.016, 0))
    : toModel(rig.head, 0, HEAD_CENTER_Y + 0.27, -0.03)
  rig.tray.position.copy(hand).lerp(head, w)
  rig.tray.position.y += Math.sin(w * Math.PI) * 0.18
  const wobble = w * Math.sin(anim.time * 3.4) * 0.07
  rig.tray.rotation.set(wobble * 0.6, 0, wobble)

  const cocktail = rig.cocktail
  if (anim.cocktailInHand) {
    cocktail.visible = true
    if (body) {
      // Glass in her fingers: its middle just off her right palm.
      const grip = fromWorld(getCompanionBodyAnchor(body, 'palmRightOut', new THREE.Vector3()))
      cocktail.position.copy(grip).add(new THREE.Vector3(0, -0.11, 0))
    } else {
      cocktail.position.copy(toModel(rig.arms[GESTURE_ARM].hand, 0, -0.07, 0.02)).add(new THREE.Vector3(0, -0.06, 0))
    }
    cocktail.rotation.set(0, 0, 0)
    cocktail.scale.setScalar(1)
  } else if (anim.time < anim.cocktailServedUntil) {
    cocktail.visible = false
  } else {
    // On the tray (pops back in after a serve).
    const refill = THREE.MathUtils.clamp((anim.time - anim.cocktailServedUntil) / 0.3, 0, 1)
    cocktail.visible = true
    cocktail.position.copy(rig.tray.position).add(new THREE.Vector3(0.05, 0.004, -0.02))
    cocktail.rotation.copy(rig.tray.rotation)
    cocktail.scale.setScalar(anim.cocktailServedUntil > 0 ? keyframe(refill, [[0, 0.2], [0.7, 1.15], [1, 1]]) : 1)
  }
}

interface ServedDrink {
  object: THREE.Group
  from: THREE.Vector3
  to: THREE.Vector3
  age: number
  scale: number
}

const SERVED_FLIGHT = 0.45
const SERVED_LIFE = 7

/** Launches a copy of her cocktail from her hand to the serve spot on the felt. */
function serveCocktail(runtime: CompanionRuntime, from: THREE.Vector3, to: THREE.Vector3 | null, scale: number) {
  const { fx, rig } = runtime
  const object = rig.cocktail.clone(true)
  object.visible = true
  object.rotation.set(0, 0, 0)
  fx.group.add(object)
  const target = to ? to.clone() : from.clone().add(new THREE.Vector3(0, -0.5 * scale, 0))
  fx.served.push({ object, from: from.clone(), to: target, age: 0, scale })
  while (fx.served.length > 3) {
    fx.served.shift()!.object.removeFromParent()
  }
}

function updateServedDrinks(fx: CompanionFx, dt: number, reducedMotion: boolean) {
  for (let index = fx.served.length - 1; index >= 0; index -= 1) {
    const drink = fx.served[index]!
    drink.age += dt
    const object = drink.object
    if (drink.age >= SERVED_LIFE) {
      object.removeFromParent()
      fx.served.splice(index, 1)
      continue
    }
    const flight = THREE.MathUtils.clamp(drink.age / SERVED_FLIGHT, 0, 1)
    object.position.copy(drink.from).lerp(drink.to, flight)
    object.position.y += Math.sin(flight * Math.PI) * 0.35 * drink.scale
    const land = flight >= 1 ? keyframe(drink.age - SERVED_FLIGHT, [[0, 1.2], [0.15, 0.92], [0.3, 1]]) : 1
    const fade = 1 - THREE.MathUtils.smoothstep(drink.age, SERVED_LIFE - 0.6, SERVED_LIFE)
    object.scale.setScalar(Math.max(1e-3, drink.scale * land * fade))
    if (!reducedMotion && flight >= 1 && drink.age - dt < SERVED_FLIGHT) {
      spawnSprite(fx, 'sparkle', drink.to.clone().add(new THREE.Vector3(0, 0.2 * drink.scale, 0)), new THREE.Vector3(0, 0.4 * drink.scale, 0), 0.8, 0.16 * drink.scale, SPARKLE_COLORS[0]!)
    }
    if (!reducedMotion && drink.age >= SERVED_LIFE - 0.6 && drink.age - dt < SERVED_LIFE - 0.6) {
      spawnSprite(fx, 'sparkle', object.position.clone().add(new THREE.Vector3(0, 0.15 * drink.scale, 0)), new THREE.Vector3(0, 0.3 * drink.scale, 0), 0.6, 0.14 * drink.scale, SPARKLE_COLORS[2]!)
    }
  }
}

function spawnEntranceBurst(runtime: CompanionRuntime, input: CompanionUpdateInput) {
  const { fx, anim } = runtime
  if (!anim.placement || input.reducedMotion) return
  const scale = anim.placement.scale
  const origin = anim.placement.position.clone().add(new THREE.Vector3(0, 1.3 * scale, 0))
  for (let index = 0; index < 14; index += 1) {
    const angle = (index / 14) * Math.PI * 2
    const velocity = new THREE.Vector3(Math.cos(angle) * 1.6, (Math.random() - 0.2) * 1.4, Math.sin(angle) * 1.6).multiplyScalar(scale)
    spawnSprite(fx, 'sparkle', origin, velocity, 0.9 + Math.random() * 0.5, (0.12 + Math.random() * 0.12) * scale, SPARKLE_COLORS[index % 3]!)
  }
  for (let index = 0; index < 4; index += 1) {
    const velocity = new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.6 + Math.random() * 0.4, (Math.random() - 0.5) * 0.6).multiplyScalar(scale)
    spawnSprite(fx, 'heart', origin.clone().add(new THREE.Vector3(0, 0.8 * scale, 0)), velocity, 2, (0.14 + Math.random() * 0.1) * scale, HEART_COLORS[index % 3]!)
  }
}

function spawnSmokePuff(runtime: CompanionRuntime, strength: number) {
  const { fx, group } = runtime
  const scale = runtime.anim.placement?.scale ?? 1
  const origin = group.position.clone().add(new THREE.Vector3(0, 0.9 * scale, 0))
  const grey = new THREE.Color('#cbbbd6')
  for (let index = 0; index < Math.round(7 * strength); index += 1) {
    const angle = (index / 7) * Math.PI * 2
    const velocity = new THREE.Vector3(Math.cos(angle) * 0.9, 0.3 + Math.random() * 0.5, Math.sin(angle) * 0.9).multiplyScalar(scale)
    const start = origin.clone().add(new THREE.Vector3(0, (Math.random() - 0.3) * 0.9 * scale, 0))
    spawnSprite(fx, 'smoke', start, velocity, 1.2 + Math.random() * 0.5, (0.7 + Math.random() * 0.4) * scale, grey)
  }
  for (let index = 0; index < Math.round(3 * strength); index += 1) {
    const velocity = new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.8, (Math.random() - 0.5) * 0.4).multiplyScalar(scale)
    spawnSprite(fx, 'heart', origin.clone().add(new THREE.Vector3(0, 0.6 * scale, 0)), velocity, 1.4, 0.16 * scale, new THREE.Color(1.0, 0.35, 0.6))
  }
}

export function updateCompanion(runtime: CompanionRuntime, input: CompanionUpdateInput): void {
  const { anim, group, rig, fx } = runtime
  const dt = THREE.MathUtils.clamp(Number.isFinite(input.delta) ? input.delta : 0, 0, 0.1)
  anim.time = input.time

  // Deferred body: a summon starts its download, and she stays off screen until it is
  // ready (or BODY_WAIT_SECONDS pass), so she never walks in as the toon and swaps.
  const slot = runtime.body
  if (input.state && input.state.mood !== 'sulk_leave' && anim.phase === 'hidden') {
    requestCompanionBody(runtime)
    if (slot.status === 'loading') {
      if ((slot.waitSince ?? -1) < 0) slot.waitSince = anim.time
      if (anim.time - slot.waitSince! < BODY_WAIT_SECONDS) {
        group.visible = false
        updateParticles(fx, dt, anim.time)
        updateServedDrinks(fx, dt, input.reducedMotion)
        return
      }
    }
  }
  slot.waitSince = -1

  handleState(runtime, input)

  // Phase transitions driven by time.
  if (anim.phase === 'entering' && anim.time - anim.phaseStart >= getEntranceDuration(input.reducedMotion)) {
    setPhase(anim, 'present', anim.time)
    // She settles for a moment after the spin before her first gesture.
    anim.nextGestureAt = Math.max(anim.nextGestureAt, anim.time + 1.8)
  }
  if (anim.phase === 'leaving') {
    const duration = anim.exitFast ? FAST_EXIT_DURATION : EXIT_DURATION
    const elapsed = anim.time - anim.phaseStart
    const puffAt = anim.exitFast ? 0.4 : 1.35
    if (elapsed >= puffAt && !anim.fxPuffed) {
      anim.fxPuffed = true
      if (!input.reducedMotion) spawnSmokePuff(runtime, anim.exitFast ? 0.6 : 1)
    }
    if (elapsed >= duration) {
      anim.fxPuffed = false
      setPhase(anim, 'hidden', anim.time)
      group.visible = false
      const pending = anim.pending
      anim.current = null
      if (pending && input.state && input.state.id === pending.id && pending.mood !== 'sulk_leave') {
        beginEntrance(runtime, input.state, anim.time)
      }
    }
  }

  if (anim.phase === 'hidden') {
    group.visible = false
    updateParticles(fx, dt, anim.time)
    updateServedDrinks(fx, dt, input.reducedMotion)
    return
  }

  const placement = resolvePlacement(runtime, input)
  if (!placement) {
    // Owner seat not found: hide quietly (keep state so she can come back).
    group.visible = false
    updateParticles(fx, dt, anim.time)
    updateServedDrinks(fx, dt, input.reducedMotion)
    return
  }
  anim.placement = placement
  if (placement.head) {
    // Which of her sides the player is on, in her own (yawed) frame.
    const dx = placement.head.x - placement.position.x
    const dz = placement.head.z - placement.position.z
    const localX = dx * Math.cos(placement.yaw) - dz * Math.sin(placement.yaw)
    anim.playerSide = localX >= 0 ? 1 : -1
  }
  if (input.ownerSeat) {
    anim.serveSpot = computeServeSpot(input.ownerSeat.getWorldPosition(new THREE.Vector3()), placement.position)
  } else if (input.ownerIsHero) {
    // "Your" drink lands on the felt in front of the lens.
    anim.serveSpot = heroFeltSpot(input.camera)
  } else {
    anim.serveSpot = null
  }

  if (anim.phase === 'entering' && !anim.enteredBurst) {
    anim.enteredBurst = true
    spawnEntranceBurst(runtime, input)
  }
  if (anim.phase === 'entering' && anim.time - anim.phaseStart > 0.9 && !anim.line) {
    const context = anim.current ? getLadyLuckMoodContext({ mood: 'arrive', reason: anim.current.reason }) : 'arrive_streak'
    say(anim, context, 3.2)
  }
  if (anim.phase !== 'entering') anim.enteredBurst = false

  // Gesture scheduler.
  if (anim.phase === 'present' && !anim.gesture && anim.time >= anim.nextGestureAt && anim.current) {
    const name = anim.queuedGesture ?? pickCompanionGesture(
      anim.current.mood,
      anim.random,
      anim.lastGesture,
      input.reducedMotion,
      // (No look at his cards once he has folded them.)
      [...(input.ownerIsHero || !placement.behind ? SEAT_ONLY_GESTURES : []), ...(anim.ownerFolded ? (['peekCards'] as const) : [])]
    )
    anim.queuedGesture = null
    startGesture(anim, name, anim.time)
    if (name === 'serve') say(anim, 'serve', 2.4)
    anim.nextGestureAt = anim.time + GESTURE_DURATIONS[name] + 6 + anim.random() * 7
  }

  // Chatter: a short quip every ~6-12 s (flirty to her owner, sassy about others).
  if (anim.phase === 'present' && !anim.muted && anim.time >= anim.nextChatAt && anim.time > anim.lineUntil) {
    const names = anim.otherNames.filter(Boolean)
    if (names.length > 0 && anim.random() < 0.35) {
      say(anim, 'sass_other', 2.8, names[Math.floor(anim.random() * names.length) % names.length])
    } else {
      say(anim, anim.current?.mood === 'cheer' ? 'cheer' : 'flirt', 2.8)
    }
  }

  group.visible = true
  group.updateMatrixWorld(true)
  const targets = buildTargets(runtime, input)
  anim.blink = targets.blink
  applyPose(runtime, targets, dt)
  updateRootTransform(runtime, input, dt)
  group.updateMatrixWorld(true)
  driveRealisticBody(runtime, input, dt)
  placeTrayAndCocktail(runtime, dt)

  updateParticles(fx, dt, anim.time)
  updateServedDrinks(fx, dt, input.reducedMotion)
}

