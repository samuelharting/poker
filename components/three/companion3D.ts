import * as THREE from 'three'
import type { ThreeActionCue, ThreeTableViewModel } from './tableViewModel'
import { FELT_TOP_Y, RAIL_WIDTH } from './tableArt'
import { TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z } from './tableWagerLayout'
import { applyCompanionLook, getCompanionLookTextures, loadCompanionLook, prepareCompanionBodyPicture, type CompanionLook } from './companionLook'
import {
  getLadyLuckMoodContext,
  hashLadyLuckSeed,
  pickLadyLuckLine,
  type LadyLuckLineContext,
} from '@/lib/ladyLuckLines'
import {
  COMPANION_BODY_MODELS,
  COMPANION_BODY_TUNING,
  createCompanionBody,
  disposeCompanionBody,
  driveCompanionBody,
  getCompanionBodyAnchor,
  getCompanionBodyHeadPoint,
  loadCompanionBodyTemplate,
  rippleSeat,
  setCompanionPresence,
  type CompanionBody,
  type CompanionBodyFrame,
} from './companionRig'
import { GESTURE_DURATIONS, getEntranceDuration, hold, type CompanionGesture, type CompanionPose } from './companionMotion'
import {
  CALM_EXIT_SECONDS,
  createCompanionMotion,
  EXIT_SECONDS,
  HURRIED_EXIT_SECONDS,
  resetCompanionMotion,
  updateCompanionMotion,
  type CompanionMotion,
} from './companionPerformance'
import { createSlapState, resetSlap, SLAP, stepSlap, type SlapCue, type SlapState } from './companionSlap'
import { emitTableSound } from '@/lib/audio/tableSoundBus'
export { ENTRANCE_SPIN, GESTURE_DURATIONS, getEntranceDuration, getEntranceSpin, type CompanionGesture } from './companionMotion'

/**
 * "Lady Luck" (Evelyn): a grown woman who attaches herself to whoever is on a winning streak.
 * She walks up to him, turns once on the spot, and stays by his chair until the streak breaks.
 * Her hands are empty: no tray, no drinks, no props; and nothing flies about when she comes or goes.
 *
 * Three parts:
 *  - this file: when she comes, whom she stands by and where, and which gesture she does when;
 *  - companionPerformance.ts / companionMotion.ts: how she walks, turns, stands and gestures;
 *  - companionRig.ts: her realistic body (GLB) and how a pose is put on its bones.
 * The toon body built below is the stand-in: it shows if the GLB fails to load, and in tests
 * without WebGL (createCompanion(scene, { realisticModel: true }) asks for the real one).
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
  /** His hands are free for the slap right now (companionSlap.ts isSlapFree); left out: no slap. */
  slapFree?: boolean
  /** Optional game context for her reactions and chatter. */
  table?: CompanionTableContext
}

export interface CompanionRuntime {
  group: THREE.Group
  /** @internal */
  rig: CompanionRig
  /** @internal */
  anim: CompanionAnimState
  /** @internal */
  motion: CompanionMotion
  /** @internal */
  slap: SlapState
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

/** Where the picked look comes from (lib/ladyLuckLook.ts). */
export interface CompanionLookSource {
  read: () => 'new' | 'old'
  subscribe: (listener: () => void) => () => void
  /** The other look could not be loaded: she keeps the one she has. */
  failed: () => void
  /** Gets the look's pictures onto the GPU a bit per frame, then calls `ready`. Left out: they go up on first draw. */
  prepare?: (textures: THREE.Texture[], ready: () => void) => void
  load?: () => Promise<CompanionLook>
}

interface CompanionBodySlot {
  status: 'off' | 'loading' | 'live' | 'failed'
  body: CompanionBody | null
  disposed: boolean
  /** Toon parts hidden while the real body shows. */
  hidden: THREE.Object3D[]
  /** Deferred body: the GLB still to load (null once started, or when there is none). */
  pendingUrl?: string | null
  /** Companion time a summon started waiting for the deferred body (-1: not waiting). */
  waitSince?: number
  /**
   * Set by the room: links the body's shaders before it is shown. `attach` must run once
   * (it shows the body); without a hook the body attaches at once.
   */
  linkBeforeAttach?: ((root: THREE.Object3D, attach: () => void) => void) | null
  /** The look the player picked, and the other look once it is loaded and ready to show. */
  look?: { source: CompanionLookSource; stop: () => void; old: CompanionLook | null; loading: boolean }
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
/** Where she turns for him: beside his chair, a little behind his shoulder (seat-root space). */
export const COMPANION_ARRIVAL_OFFSET = { x: 0.98, y: 0, z: 0.42 } as const
/** How square his palm meets her: the angle (rad) between his arm and the way his hand swings, seated and first person. */
const SLAP_TURN = { seat: 0.78, hero: 0.1 } as const

/** Facing at the start of the turn so that half way round her back is square to a hand swung by that arm. */
function arrivalYaw(shoulder: THREE.Vector3, spot: THREE.Vector3, side: 1 | -1, turn: number): number {
  return yawToward(shoulder, spot) + side * turn + Math.PI
}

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
export type HeroCompanionScreen = { readonly [K in keyof typeof HERO_COMPANION_SCREEN]: number }
/** Where she turns for the hero: closer, within his arm's reach, still left of the cards. */
export const HERO_ARRIVAL_SCREEN: HeroCompanionScreen = { ...HERO_COMPANION_SCREEN, x: -0.4, distance: 1.65, minDistance: 1.4 }
/** Outer edge of the rail (felt + padded rail): she never steps inside it. */
export const TABLE_KEEP_OUT = { x: TABLE_FELT_SEMI_AXIS_X + RAIL_WIDTH, z: TABLE_FELT_SEMI_AXIS_Z + RAIL_WIDTH } as const
/** Model height in local units at scale 1. */
export const COMPANION_HEIGHT = 2.6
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
  /** Where she comes to and turns, beside him within his arm's reach, and which way she faces there. */
  arrival: { position: THREE.Vector3; yaw: number }
  /** His hand on that side (+1 right, -1 left) and that shoulder (world). */
  slapSide: 1 | -1
  slapShoulder: THREE.Vector3
  /** Which way she walks in from (a direction on the floor, world). */
  from: THREE.Vector3
  /** Player's head in world space, when known. */
  head: THREE.Vector3 | null
  /** Top of his chair back on her side (her hand rests there), when beside a seat. */
  chairTop?: THREE.Vector3 | null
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
  const arrival = local(COMPANION_ARRIVAL_OFFSET.x * side, COMPANION_ARRIVAL_OFFSET.y, COMPANION_ARRIVAL_OFFSET.z)
  // Out of the back of the room, round behind the neighbour's chair.
  const from = local(0.85 * side, 0, 0.55).sub(local(0, 0, 0)).setY(0).normalize()
  const chairTop = local(COMPANION_CHAIR_TOP.x * side, COMPANION_CHAIR_TOP.y, COMPANION_CHAIR_TOP.z)
  const cameraPosition = camera.getWorldPosition(new THREE.Vector3())
  const scale = seat.getWorldScale(new THREE.Vector3()).x
  return {
    position,
    yaw: computeCompanionYaw(position, head, cameraPosition),
    scale,
    shoulder,
    arrival: { position: arrival, yaw: arrivalYaw(shoulder, arrival, side, SLAP_TURN.seat) },
    slapSide: side,
    slapShoulder: shoulder,
    from,
    head,
    chairTop,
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
  screen: HeroCompanionScreen = HERO_COMPANION_SCREEN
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
    arrival: { position, yaw },
    // (His left hand, the near one: up off the rail and onto her as her back is square to him.)
    slapSide: -1,
    slapShoulder: origin.clone().addScaledVector(right, -0.24).setY(origin.y - 0.35),
    // Into the picture from the left.
    from: right.clone().multiplyScalar(screen.x < 0 ? -1 : 1),
    head,
  }
}

function heroPlacementWithArrival(camera: THREE.Camera, seat: THREE.Object3D | null): CompanionPlacement {
  const placement = computeHeroCompanionPlacement(camera, seat)
  const position = computeHeroCompanionPlacement(camera, seat, HERO_ARRIVAL_SCREEN).position
  placement.arrival = { position, yaw: arrivalYaw(placement.slapShoulder, position, placement.slapSide, SLAP_TURN.hero) }
  return placement
}

/** The felt in front of the hero (lower-left of centre in the lens): what she glances at. */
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
  'hairFlip', 'lean', 'wink', 'hipSway', 'blowKiss', 'wave',
]
const CHEER_GESTURES: readonly CompanionGesture[] = ['cheer', 'hairFlip', 'hipSway', 'blowKiss', 'lean']
const REDUCED_GESTURES: readonly CompanionGesture[] = ['wink']
/** Gestures that need a chair next to her (not for the hero's foreground placement). */
export const SEAT_ONLY_GESTURES: readonly CompanionGesture[] = ['lean']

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

/** A soft four-point star (chip stacks and the room's own effects use it; she does not). */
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
  hair: '#b8905f',
  hairDeep: '#86623f',
  hairLight: '#d8b686',
  fabric: '#2a2731',
  pink: '#ff4f9a',
  gold: '#ffc93c',
  sneaker: '#f1ede8',
  lips: '#cf1038',
  pupil: '#141018',
  lash: '#140a10',
  brow: '#8f5f28',
  eyeshadow: '#c27878',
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
  lips: THREE.MeshToonMaterial
  gloss: THREE.MeshBasicMaterial
  eyeWhite: THREE.MeshBasicMaterial
  iris: THREE.MeshBasicMaterial
  eyeshadow: THREE.MeshToonMaterial
  pupil: THREE.MeshBasicMaterial
  glint: THREE.MeshBasicMaterial
  lash: THREE.MeshBasicMaterial
  brow: THREE.MeshBasicMaterial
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
    lips: toon(PALETTE.lips, 0.28),
    gloss: new THREE.MeshBasicMaterial({ color: '#ffd9e2', transparent: true, opacity: 0.85, depthWrite: false }),
    eyeWhite: new THREE.MeshBasicMaterial({ color: PALETTE.white }),
    iris: new THREE.MeshBasicMaterial({ map: irisTexture }),
    eyeshadow: toon(PALETTE.eyeshadow, 0.3),
    pupil: new THREE.MeshBasicMaterial({ color: PALETTE.pupil }),
    glint: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.2, 2.2), toneMapped: false }),
    lash: new THREE.MeshBasicMaterial({ color: PALETTE.lash }),
    brow: new THREE.MeshBasicMaterial({ color: PALETTE.brow }),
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
    materials,
  }
}

// ---------------------------------------------------------------------------
// Pose + animation
// ---------------------------------------------------------------------------

type Phase = 'hidden' | 'entering' | 'present' | 'leaving'

interface ActiveGesture {
  name: CompanionGesture
  start: number
  duration: number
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
  /** Last frame's eyelid closure (her left, her right), for a face that can blink. */
  blink: [number, number]
  /** A second blink queued right behind the last one (people often blink twice), or -1. */
  blinkAgainAt: number
  random: () => number
  side: 1 | -1
  sideForOwner: string | null
  placement: CompanionPlacement | null
  line: string | null
  lineUntil: number
  lineCounter: number
  time: number
  ownerFolded: boolean
  exitFast: boolean
  /** x sign (in her own frame) of the side the player is on. */
  playerSide: 1 | -1
  queuedGesture: CompanionGesture | null
  muted: boolean
  lineIsMute: boolean
  recentLines: string[]
  nextChatAt: number
  lastOwnerActionKey: string | null
  lastAllInKey: string | null
  /** A short "oh!" (stock faces only) started at this time; -10 = none. */
  surpriseStart: number
  otherNames: readonly string[]
  heroCache: {
    seat: THREE.Object3D | null
    position: THREE.Vector3
    direction: THREE.Vector3
    lens: string
    placement: CompanionPlacement
  } | null
}

export function createCompanion(scene: THREE.Scene, options: CompanionOptions = {}): CompanionRuntime {
  const rig = buildRig()
  const group = new THREE.Group()
  group.name = 'lady-luck'
  group.visible = false
  group.add(rig.model)
  scene.add(group)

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
    blinkAgainAt: -1,
    random: createCompanionRandom(20260926),
    side: 1,
    sideForOwner: null,
    placement: null,
    line: null,
    lineUntil: 0,
    lineCounter: 0,
    time: 0,
    ownerFolded: false,
    exitFast: false,
    playerSide: -1,
    queuedGesture: null,
    muted: false,
    lineIsMute: false,
    recentLines: [],
    nextChatAt: 0,
    lastOwnerActionKey: null,
    lastAllInKey: null,
    surpriseStart: -10,
    otherNames: [],
    heroCache: null,
  }

  const runtime: CompanionRuntime = {
    group,
    rig,
    anim,
    motion: createCompanionMotion(),
    slap: createSlapState(),
    body: { status: 'off', body: null, disposed: false, hidden: [] },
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

/** The picked look, fetched along with her body and ready to wear: she never shows up as one girl and turns into the other. */
async function dressBeforeAttach(runtime: CompanionRuntime, loading: Promise<CompanionLook> | null, body: CompanionBody) {
  const { look } = runtime.body
  if (!look || !loading) return
  try {
    const old = await loading
    await prepareCompanionBodyPicture(old, body)
    const { prepare } = look.source
    if (prepare) await new Promise<void>(resolve => prepare(getCompanionLookTextures(old, body), resolve))
    look.old = old
  } catch {
    // (attachRealisticBody asks for it once more, and says so if it still fails.)
  }
}

/** She wears the picked look from now on, and changes on the spot when the pick changes. */
export function followCompanionLook(runtime: CompanionRuntime, source: CompanionLookSource): void {
  runtime.body.look?.stop()
  runtime.body.look = { source, stop: source.subscribe(() => syncCompanionLook(runtime)), old: null, loading: false }
  syncCompanionLook(runtime)
}

function syncCompanionLook(runtime: CompanionRuntime) {
  const slot = runtime.body
  const { look } = slot
  if (!look || slot.disposed) return
  const fail = (error: unknown) => {
    console.warn('Lady Luck: the other look is unavailable, she keeps this one.', error)
    if (slot.body) applyCompanionLook(slot.body, null)
    look.source.failed()
  }
  if (look.source.read() === 'new') {
    if (slot.body) applyCompanionLook(slot.body, null)
    return
  }
  if (look.old) {
    if (!slot.body) return
    try {
      applyCompanionLook(slot.body, look.old)
    } catch (error) {
      fail(error)
    }
    return
  }
  // Her body is not here yet: the look comes with it (dressBeforeAttach), not while the room is still loading.
  if (look.loading || slot.pendingUrl || slot.status === 'loading') return
  look.loading = true
  // She stays as she is until all of it is here and on the GPU.
  ;(look.source.load ?? loadCompanionLook)()
    .then(async old => {
      await prepareCompanionBodyPicture(old, slot.body)
      return old
    })
    .then(old => new Promise<CompanionLook>(resolve => {
      if (look.source.prepare) look.source.prepare(getCompanionLookTextures(old, slot.body), () => resolve(old))
      else resolve(old)
    }))
    .then(old => {
      look.old = old
      look.loading = false
      if (slot.look === look) syncCompanionLook(runtime)
    })
    .catch(error => {
      look.loading = false
      if (!slot.disposed && slot.look === look) fail(error)
    })
}

export function disposeCompanion(runtime: CompanionRuntime): void {
  runtime.body.look?.stop()
  // The GLB body first (its geometry and textures stay with the loader's cache).
  runtime.body.disposed = true
  detachRealisticBody(runtime)
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  runtime.group.traverse(child => {
    const mesh = child as THREE.Mesh
    if (mesh.geometry) geometries.add(mesh.geometry)
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(material)) material.forEach(entry => materials.add(entry))
    else if (material) materials.add(material)
  })
  runtime.group.removeFromParent()
  geometries.forEach(geometry => geometry.dispose())
  materials.forEach(material => material.dispose())
  runtime.rig.materials.textures.forEach(texture => texture.dispose())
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
  const body = liveBody(runtime)
  if (body) getCompanionBodyHeadPoint(body, 0, 0.36, 0, out)
  else {
    runtime.rig.head.updateWorldMatrix(true, false)
    runtime.rig.head.localToWorld(out.set(0, HEAD_CENTER_Y + 0.36, 0))
  }
  return true
}

// ---------------------------------------------------------------------------
// Realistic body (companionRig.ts): loading and fallback
// ---------------------------------------------------------------------------

/** @internal Test hook: shows an already-built realistic body now (node tests parse the GLB from disk). */
export function attachCompanionBody(runtime: CompanionRuntime, body: CompanionBody): void {
  if (runtime.body.body) detachRealisticBody(runtime)
  attachRealisticBody(runtime, body)
}

function liveBody(runtime: CompanionRuntime): CompanionBody | null {
  return runtime.body.status === 'live' ? runtime.body.body : null
}

function startRealisticBody(runtime: CompanionRuntime, url: string) {
  const slot = runtime.body
  slot.status = 'loading'
  const source = slot.look?.source
  const look = source?.read() === 'old' ? (source.load ?? loadCompanionLook)() : null
  look?.catch(() => {})
  loadCompanionBodyTemplate(url)
    .then(async template => {
      if (slot.disposed) return
      const body = createCompanionBody(template)
      await dressBeforeAttach(runtime, look, body)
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
    slot.status = 'live'
    syncCompanionLook(runtime)
    slot.hidden = rig.model.children.filter(child => child.visible)
    slot.hidden.forEach(child => { child.visible = false })
  } catch (error) {
    detachRealisticBody(runtime, error)
  }
}

/** Drops the GLB body and shows the toon body again (load or runtime failure, dispose). */
function detachRealisticBody(runtime: CompanionRuntime, error?: unknown) {
  const slot = runtime.body
  slot.hidden.forEach(child => { child.visible = true })
  slot.hidden = []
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

/** Her face while she is around: a smile, softer blinks, an "oh!" now and then. Her own generated face is fixed and ignores it. */
function faceFor(anim: CompanionAnimState): CompanionBodyFrame['face'] {
  const surprise = getSurpriseAmount(anim.time - anim.surpriseStart)
  const sulking = anim.phase === 'leaving' && !anim.exitFast
  return {
    smile: sulking ? 0 : 0.8 - 0.4 * surprise,
    pout: sulking ? 0.8 : 0,
    kiss: anim.gesture?.name === 'blowKiss' ? hold(anim.time - anim.gesture.start, 0.4, 0.8, 1.35, 1.6) : 0,
    browUp: 0.2,
    browAngry: sulking ? 0.6 : 0,
    squint: 0,
    surprise,
    gazeX: 0,
    gazeY: 0,
    blink: anim.blink,
  }
}

const toonWrist = new THREE.Vector3()
const toonTarget = new THREE.Vector3()
const toonPole = new THREE.Vector3()

/** The stand-in toon body (no WebGL, or the model failed to load) strikes the same pose, simply. */
function driveToon(rig: CompanionRig, pose: CompanionPose, anim: CompanionAnimState) {
  const metre = COMPANION_BODY_TUNING.height / 1.7531
  rig.hips.position.set(pose.pelvisOffset.x * metre, PIVOT.hips.y + pose.pelvisOffset.y * metre, PIVOT.hips.z)
  rig.hips.quaternion.copy(pose.pelvis)
  rig.torso.quaternion.copy(pose.chest)
  rig.head.quaternion.copy(pose.head)
  for (const index of [0, 1] as const) {
    const arm = rig.arms[index]
    const side = index === 0 ? 1 : -1
    toonTarget.set(0, 0, 0)
    toonPole.set(0, 0, 0)
    for (let at = 0; at < pose.armCount[index]; at += 1) {
      const layer = pose.arms[index][at]!
      const weight = at === 0 ? 1 : layer.weight
      if (layer.frame === 'world') continue
      // Shoulder-relative, scaled to the toon's arm.
      toonWrist.copy(layer.wrist).sub(BIND_SHOULDER_LEFT)
      if (side === -1) toonWrist.x = layer.wrist.x + BIND_SHOULDER_LEFT.x
      toonTarget.lerp(toonWrist, weight)
      toonPole.lerp(layer.elbow, weight)
    }
    toonTarget.multiplyScalar((arm.upperLength + arm.lowerLength) / 0.493)
    aimLimb(arm.shoulder, arm.elbow, toonTarget, toonPole, arm.upperLength, arm.lowerLength)
  }
  anim.blink.forEach((closed, index) => { rig.eyes[index]!.group.scale.y = 1 - closed * 0.88 })
  // Legs: two-bone IK from the swaying hip joints down to her planted heels.
  rig.hips.updateMatrix()
  for (const leg of rig.legs) solveLeg(leg, rig.hips.matrix)
}
const BIND_SHOULDER_LEFT = new THREE.Vector3(0.172, 1.38, -0.061)

const tmpVector = new THREE.Vector3()
const tmpVector2 = new THREE.Vector3()
const tmpQuat = new THREE.Quaternion()
const tmpQuat2 = new THREE.Quaternion()
const DOWN = new THREE.Vector3(0, -1, 0)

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

function solveLeg(leg: LegRig, hipsMatrix: THREE.Matrix4) {
  leg.thigh.position.copy(leg.hip).applyMatrix4(hipsMatrix)
  const local = tmpVector.copy(leg.ankle).sub(leg.thigh.position)
  aimLimb(leg.thigh, leg.knee, local, leg.pole, leg.upperLength, leg.lowerLength)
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
  anim.gesture = { name, start: time, duration: GESTURE_DURATIONS[name] }
  anim.lastGesture = name
}

/** After her entrance she steps across to her spot by his chair before she does anything else (s). */
const SETTLE_SECONDS = 3

/** Asks for a gesture: now if she is free, else as soon as the one she is in has finished (nothing is ever cut off). */
function wantGesture(anim: CompanionAnimState, name: CompanionGesture, time: number) {
  if (anim.phase === 'present' && !anim.gesture && anim.time - anim.phaseStart > SETTLE_SECONDS) startGesture(anim, name, time)
  else anim.queuedGesture = name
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
  const seed = hashLadyLuckSeed(state.id)
  anim.random = createCompanionRandom(seed)
  resetCompanionMotion(runtime.motion, seed)
  resetSlap(runtime.slap)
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
  if (anim.sideForOwner !== state.ownerId) anim.sideForOwner = null
  setPhase(anim, 'entering', time)
  anim.line = null
}

function beginExit(runtime: CompanionRuntime, time: number, fast: boolean) {
  const { anim } = runtime
  if (anim.phase === 'hidden' || anim.phase === 'leaving') return
  anim.gesture = null
  anim.queuedGesture = null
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
      // Switching owner: off she goes, then she walks up to the new one.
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
    if (state.mood === 'cheer') {
      // He won again. (If she is still walking in, she cheers as soon as she has settled.)
      wantGesture(anim, input.reducedMotion ? 'wink' : 'cheer', time)
      if (present) say(anim, 'cheer', 3)
    }
  }

  // Told to shut up: one look, then silence (gestures carry on).
  const muted = Boolean(state.muted)
  if (muted && !anim.muted) {
    anim.muted = true
    say(anim, 'muted', 2.2)
    if (present) wantGesture(anim, 'eyeRoll', time)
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
      if (!anim.gesture) startGesture(anim, 'hairFlip', time)
    } else if (cue === 'bet' || cue === 'raise' || cue === 'call') {
      say(anim, 'owner_bet', 2.6)
    } else if (cue === 'check') {
      say(anim, 'owner_check', 2.4)
    }
  }
  anim.lastOwnerActionKey = actionKey ?? anim.lastOwnerActionKey ?? ''

  if (folded && !anim.ownerFolded && present) {
    wantGesture(anim, 'eyeRoll', time)
    say(anim, 'owner_folded', 2.6)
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
        placement: heroPlacementWithArrival(input.camera, input.ownerSeat),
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

function updateBlink(anim: CompanionAnimState) {
  const t = anim.time
  if (anim.blinkAgainAt >= 0 && t >= anim.blinkAgainAt) {
    anim.blinkStart = t
    anim.blinkAgainAt = -1
  } else if (t >= anim.nextBlinkAt) {
    anim.blinkStart = t
    anim.nextBlinkAt = t + getNextBlinkGap(anim.random())
    anim.blinkAgainAt = anim.random() < BLINK.doubleChance ? t + BLINK.doubleGap : -1
  }
  const closed = getBlinkClosure(t - anim.blinkStart)
  anim.blink[0] = closed
  anim.blink[1] = closed
}

/** Surprise (0..1) `elapsed` seconds after it starts: up in a fifth of a second, held briefly, eased away by 1.5 s. */
export function getSurpriseAmount(elapsed: number): number {
  if (!(elapsed >= 0) || elapsed >= 1.5) return 0
  return keyframe(elapsed, [[0, 0], [0.18, 1], [0.75, 1], [1.5, 0]])
}

/** The slap during her entrance: settles whether it happens, sounds it, and says how long ago it landed. */
function stepSlapFor(runtime: CompanionRuntime, input: CompanionUpdateInput, placement: CompanionPlacement): number | null {
  const { anim, slap } = runtime
  if (anim.phase !== 'entering' || input.reducedMotion) {
    slap.active = false
    return null
  }
  const elapsed = anim.time - anim.phaseStart
  const landed = stepSlap(slap, elapsed, input.slapFree ?? false, liveBody(runtime) !== null)
  slap.cue.side = placement.slapSide
  slap.cue.ownerId = anim.current?.ownerId ?? ''
  slap.cue.hero = input.ownerIsHero
  // The cue's snap comes a moment into the sound: it starts that much early to land on the beat.
  if (slap.on && slap.offAt < 0 && !slap.sounded && elapsed >= SLAP.contact - SLAP_SOUND_LEAD) {
    slap.sounded = true
    emitTableSound('card_board', 0, placement.arrival.position.x, placement.arrival.position.z, 0, 0, SLAP_SOUND_SECONDS)
    // (A single soft knock under the snap gives the smack some body.)
    emitTableSound('check_tap', SLAP_SOUND_LEAD, placement.arrival.position.x, placement.arrival.position.z, 1)
  }
  const body = liveBody(runtime)
  if (landed !== null && !slap.rippled && body) {
    slap.rippled = true
    rippleSeat(body)
  }
  return landed
}
/** The board card's flat snap (tableSoundSynth.ts), cut short: its slap sits at SOUND_BOARD_FLIP_END of its length. */
const SLAP_SOUND_SECONDS = 0.1
export const SLAP_SOUND_LEAD = 0.088

const slapSpots = [new THREE.Vector3(), new THREE.Vector3()] as const

/** After she is posed: where the palm lands on her (it rides with her until it has landed) and which way it swings. */
function aimSlap(runtime: CompanionRuntime, body: CompanionBody, placement: CompanionPlacement) {
  const { slap } = runtime
  if (!slap.active || slap.cue.since > SLAP.touch) return
  getCompanionBodyAnchor(body, 'seatLeft', slapSpots[0])
  getCompanionBodyAnchor(body, 'seatRight', slapSpots[1])
  const near = slapSpots[0].distanceTo(placement.slapShoulder) <= slapSpots[1].distanceTo(placement.slapShoulder) ? 0 : 1
  slap.cue.point.copy(slapSpots[near])
  // Square to her back as it will be at the moment of contact.
  const { yaw } = placement.arrival
  slap.cue.push.set(-Math.sin(yaw), 0, -Math.cos(yaw))
}

/** The slap's arm this frame, or null: the room hands it to the hero's hands or that player's seat. */
export function getCompanionSlap(runtime: CompanionRuntime | null): SlapCue | null {
  return runtime?.slap.active ? runtime.slap.cue : null
}

const clearOfTable = (point: THREE.Vector3) => isClearOfTable(point, 0.3)
const lens = new THREE.Vector3()

export function updateCompanion(runtime: CompanionRuntime, input: CompanionUpdateInput): void {
  const { anim, group, rig, motion } = runtime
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
    anim.nextGestureAt = Math.max(anim.nextGestureAt, anim.time + 4)
  }
  if (anim.phase === 'leaving') {
    const seconds = input.reducedMotion ? CALM_EXIT_SECONDS : anim.exitFast ? HURRIED_EXIT_SECONDS : EXIT_SECONDS
    if (anim.time - anim.phaseStart >= seconds) {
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
    return
  }

  const placement = resolvePlacement(runtime, input)
  if (!placement) {
    // Owner seat not found: hide quietly (keep state so she can come back).
    group.visible = false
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

  if (anim.phase === 'entering' && anim.time - anim.phaseStart > 0.9 && !anim.line) {
    const context = anim.current ? getLadyLuckMoodContext({ mood: 'arrive', reason: anim.current.reason }) : 'arrive_streak'
    say(anim, context, 3.2)
  }

  // Gesture scheduler: what was asked for first, else one of her few moves after a good pause.
  if (anim.gesture && anim.time - anim.gesture.start >= anim.gesture.duration) anim.gesture = null
  if (anim.phase === 'present' && !anim.gesture && anim.current) {
    const asked = anim.queuedGesture
    if (asked ? anim.time - anim.phaseStart > SETTLE_SECONDS : anim.time >= anim.nextGestureAt) {
      const name = asked ?? pickCompanionGesture(
        anim.current.mood, anim.random, anim.lastGesture, input.reducedMotion,
        input.ownerIsHero || !placement.chairTop ? SEAT_ONLY_GESTURES : []
      )
      anim.queuedGesture = null
      startGesture(anim, name, anim.time)
      anim.nextGestureAt = anim.time + GESTURE_DURATIONS[name] + 7 + anim.random() * 8
    }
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

  const slapped = stepSlapFor(runtime, input, placement)
  const arriving = anim.phase === 'entering' && !input.reducedMotion

  updateBlink(anim)
  input.camera.getWorldPosition(lens)
  let glance: THREE.Vector3 | null = lens
  if (input.ownerIsHero) glance = heroFeltSpot(input.camera)
  const pose = updateCompanionMotion(motion, {
    time: anim.time,
    dt,
    phase: anim.phase,
    elapsed: anim.time - anim.phaseStart,
    reducedMotion: input.reducedMotion,
    spot: arriving ? placement.arrival.position : placement.position,
    yaw: arriving ? placement.arrival.yaw : placement.yaw,
    unit: (placement.scale * COMPANION_BODY_TUNING.height) / 1.7531,
    from: placement.from,
    clear: clearOfTable,
    spinDir: anim.side,
    playerSide: anim.playerSide,
    gesture: anim.gesture ? { name: anim.gesture.name, elapsed: anim.time - anim.gesture.start } : null,
    look: input.ownerIsHero ? lens : placement.head,
    glance,
    chairTop: placement.chairTop ?? null,
    slapped,
    hurried: anim.exitFast,
  })
  group.visible = true
  group.position.copy(motion.position)
  group.rotation.set(0, motion.yaw, 0)
  group.scale.setScalar(placement.scale)
  group.updateMatrixWorld(true)

  const body = liveBody(runtime)
  if (!body) {
    driveToon(rig, pose, anim)
    group.updateMatrixWorld(true)
    return
  }
  try {
    setCompanionPresence(body, pose.presence)
    driveCompanionBody(body, {
      time: anim.time,
      dt,
      pose,
      face: faceFor(anim),
      gesture: anim.gesture?.name ?? null,
      talking: getCompanionLine(runtime),
      playerSide: anim.playerSide,
    })
    aimSlap(runtime, body, placement)
  } catch (error) {
    // Never take the room down: fall back to the toon body for good.
    detachRealisticBody(runtime, error)
  }
}
