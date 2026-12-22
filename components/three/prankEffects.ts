import * as THREE from 'three'
import type { PrankEvent } from '@/lib/pranks'
import { popIconMarkup, type PopIconKind } from './popIcons'
import { createGripHand, disposeGripHand, setGripInk, setGripPose, type GripHand } from './firstPersonGripHand'
import {
  buildHandGeometry,
  createHandHullMaterial,
  createHandMaterial,
  getHandShapePoses,
  getHullWidth,
  HAND_MORPH,
  HAND_SCALE,
  handSkinColor,
  type HandColors,
  type HandHullMaterial,
} from './firstPersonHandMesh'
import {
  buildRealisticHandGeometry,
  createRealisticHandMaterial,
  getActiveRealisticHand,
  realisticHandShapes,
  realisticShapeReference,
} from './firstPersonHandRealistic'
import { ROCKETBOX_BODY_SKIN_TONE, type RocketboxAvatarModelId } from './avatarModelCatalog'
import { setAvatarSkinTone } from './avatarStyle'
import { FELT_TOP_Y } from './tableArt'
import {
  CHIP_BONK_REACT_SECONDS,
  CHIP_FLICK_GESTURE_SECONDS,
  CHIP_FLIGHT_SECONDS,
  CHIP_IMPACT_AT,
  CHIP_LAUNCH_AT,
  CHIP_TOTAL_SECONDS,
  getCheersRaise,
  getPunchChairBack,
  getPunchBeatTime,
  getPunchGestureSeconds,
  getPunchImpactAt,
  getPunchWalkSecondsForLength,
  planPunchWalkWorld,
  type PunchWalk,
  getShotLocalTime,
  getShotTotalSeconds,
  PUNCH_IMPACT_AT,
  PUNCH_IMPACT_HOLD_END,
  PUNCH_WINDUP_END,
  PUNCH_TARGET_REACT_SECONDS,
  PUNCH_CONTACT_LAG,
  PUNCH_CHEEK_DROP,
  PUNCH_CHEEK_IN,
  SPOT_ALONG_HERO,
  SPOT_PUNCH_OUT_HERO,
  PUNCH_TOTAL_SECONDS,
  SHOT_ARRIVE_AT,
  SHOT_DOWN_AT,
  SHOT_MOUTH_AT,
  SHOT_SHUDDER_END,
  SHOT_SLAM_AT,
} from './prankTimeline'

/**
 * Desktop 3D presentation of the table pranks, pictures only:
 * - a shot glass slides across the felt (from the buyer, or from the middle
 *   for a house shot), the target grabs it, throws it back, slams it upside
 *   down and shudders; the hero gets it first-person with a jolt and a warm
 *   flash;
 * - a flicked chip arcs from the flicker's fingers, bonks the target on the
 *   head (💥), bounces, spins and settles on the felt; aimed at the hero it
 *   flies at the lens with a jolt and a star-crack flash (kept small and in
 *   the corner while it is the hero's turn);
 * - icon pops over a seat for house-rule drinks (beer, double beer, water,
 *   shot), drawn as SVG (see popIcons.ts) so they never depend on emoji fonts.
 * Everything is driven by server events; nothing here changes game state.
 */

type Vec3 = [number, number, number]

/** The subset of a seat runtime the pranks need. */
export interface PrankSeat {
  playerId: string
  isHero: boolean
  root: THREE.Group
  anchors: { drinkRest: Vec3; stack: Vec3 }
  avatar: { bones: ReadonlyMap<string, THREE.Bone> } | null
  passedOut: boolean
  lastPose: { drinkLift: number } | null
  /** The lips in the Head bone's local space, when the rig has been measured. */
  mouthInHead?: THREE.Vector3
}

export interface SeatPrankInput {
  shotElapsed: number | null
  cheersRaise: number
  bonkElapsed: number | null
  chipFlick: { elapsed: number; target: Vec3 } | null
  /** elapsed: real seconds; beat: the PUNCH_* clock (paused while a far-seat puncher walks). */
  /** `toHero`: thrown at the viewer (first person: its own choreography). */
  punch: { elapsed: number; beat: number; target: Vec3; targetId: string; walk: PunchWalk | null; toHero?: boolean } | null
  punchedElapsed: number | null
  /** The viewer threw it (seen in first person). */
  punchedByHero?: boolean
  punchedSide: number
  /** Where the puncher's head is, in the punched seat's space (for the glare back). */
  punchedFrom: [number, number, number] | null
  chairBack: number
}

interface ShotGlass {
  group: THREE.Group
  liquid: THREE.Mesh
  shadow: THREE.Mesh
  /** Soft halo that helps the glass read on the felt (off in a fist). */
  glow: THREE.Object3D
}

interface ShotPrank {
  id: string
  targetId: string
  startedAt: number
  cheers: boolean
  glass: ShotGlass
  from: THREE.Vector3
  to: THREE.Vector3
  toHero: boolean
  popped: boolean
  flashed: boolean
}

interface FlickPrank {
  id: string
  fromId: string
  targetId: string
  startedAt: number
  chip: THREE.Mesh
  launch: THREE.Vector3 | null
  position: THREE.Vector3
  velocity: THREE.Vector3
  impacted: boolean
  resting: boolean
  toHero: boolean
  fromHero: boolean
  peripheral: boolean
}

interface PunchPrank {
  id: string
  fromId: string
  targetId: string
  startedAt: number
  impacted: boolean
  fromHero: boolean
  toHero: boolean
  peripheral: boolean
  /** The far-seat walk round the table (null: a side step will do); planned on first use. */
  walk?: PunchWalk | null
}

const walkA = new THREE.Vector3()
const walkB = new THREE.Vector3()
const walkC = new THREE.Vector3()

/**
 * Round 11: a far target is reached by getting up and hustling round the outside of the
 * table, behind the other chairs. Planned once per punch (the seats do not move), in the
 * puncher's seat space. The hero never walks (first person). (Round 12: they do walk to the hero, so
 * the hero sees them get up and come round the table before the fist comes in from their side.)
 */
function ensurePunchWalk(punch: PunchPrank, seats: ReadonlyMap<string, PrankSeat>): PunchWalk | null {
  if (punch.walk !== undefined) return punch.walk
  const sender = seats.get(punch.fromId)
  const target = seats.get(punch.targetId)
  if (!sender || !target || !sender.avatar) return null
  punch.walk = null
  if (punch.fromHero || sender.isHero) return null
  sender.root.getWorldPosition(walkA)
  target.root.getWorldPosition(walkB)
  const others: Array<[number, number]> = []
  for (const other of seats.values()) {
    if (other === sender || other === target) continue
    other.root.getWorldPosition(walkC)
    others.push([walkC.x, walkC.z])
  }
  const atHero = target.isHero && !target.avatar
  const plan = planPunchWalkWorld([walkA.x, walkA.z], [walkB.x, walkB.z], others, atHero ? SPOT_PUNCH_OUT_HERO : undefined, atHero ? SPOT_ALONG_HERO : undefined)
  if (!plan) return null
  // (Players round 2) At the hero they turn to face the hero's seat (the camera is just behind it),
  // not the table: facing the table the camera was behind their shoulder, past the turn limit.
  if (atHero) plan.facing = Math.atan2(walkB.z - plan.spot[1], walkB.x - plan.spot[0])
  const y = walkA.y
  const toLocal = (x: number, z: number): [number, number] => {
    const v = sender.root.worldToLocal(walkB.set(x, y, z))
    return [v.x, v.z]
  }
  const path = plan.path.map(([x, z]) => toLocal(x, z))
  const lengths = [0]
  for (let i = 1; i < path.length; i += 1) {
    lengths.push(lengths[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]))
  }
  const total = lengths[lengths.length - 1]!
  const spot = toLocal(plan.spot[0], plan.spot[1])
  const ahead = toLocal(plan.spot[0] + Math.cos(plan.facing), plan.spot[1] + Math.sin(plan.facing))
  const spotYaw = Math.atan2(-(ahead[0] - spot[0]), -(ahead[1] - spot[1]))
  punch.walk = { seconds: getPunchWalkSecondsForLength(total), path, lengths, total, spot, spotYaw }
  return punch.walk
}

function punchWalkSeconds(punch: PunchPrank): number {
  return punch.walk?.seconds ?? 0
}

interface Pop {
  element: HTMLElement
  startedAt: number
  life: number
  /** Follow a seat's head, a fixed world point, or a fixed screen spot. */
  seatId: string | null
  world: THREE.Vector3 | null
  screen: { x: number; y: number } | null
}

interface HeroShot {
  startedAt: number
  cheers: boolean
}

export interface PrankRuntime {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  host: HTMLElement
  shots: Map<string, ShotPrank>
  flicks: Map<string, FlickPrank>
  punches: Map<string, PunchPrank>
  bursts: { group: THREE.Group; startedAt: number }[]
  burstWarmed: boolean
  lastTime: number
  pops: Pop[]
  flashes: Array<{ element: HTMLElement; removeAt: number }>
  seen: Set<string>
  heroShot: HeroShot | null
  heroPunch: { startedAt: number; targetId: string } | null
  /** The hero's own arm throws the punch (firstPersonHands sets this while its hands are drawn): no stand-in fist. */
  heroHandsPunch?: boolean
  firstPerson: FirstPersonShot
  firstPersonPunch: FirstPersonPunch
  /** The puncher's fist flying at the hero's view when the hero is the target. */
  incomingPunch: FirstPersonPunch
  shake: { startedAt: number; strength: number; duration: number }
  /** Chip hit you: head snaps back, then you glare at whoever threw it. */
  glare: { startedAt: number; yaw: number; pitch: number; cancelledAt?: number; cancelFrom?: number }
  createChip: () => THREE.Mesh
  glassMaterials: THREE.Material[]
  glassGeometries: THREE.BufferGeometry[]
}

/** Stale events (e.g. replayed on reconnect) are ignored. */
const STALE_EVENT_MS = 6_000
const POP_SECONDS = 1.3
/** Where house shots are poured from: the middle of the felt. */
const HOUSE_POUR_FROM = new THREE.Vector3(0, FELT_TOP_Y, -0.7)

/** Props are drawn larger than life so they read from the hero's chair across the table. */
const GLASS_SCALE = 2
// A real-sized chip: small enough to read as a flicked chip, not a frisbee.
const CHIP_SCALE = 1

const scratch = new THREE.Vector3()
const shotMouth = new THREE.Vector3()
const shotRim = new THREE.Vector3()
/** Rim height of the shot glass model, and its size in a fist. */
const SHOT_RIM_HEIGHT = 0.16
const SHOT_IN_HAND_SCALE = 1.45

let glowTexture: THREE.CanvasTexture | null = null
/** Soft round glow shared by the flying chip and the shot glass. */
function getGlowTexture() {
  if (glowTexture) return glowTexture
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.45)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  glowTexture = new THREE.CanvasTexture(canvas)
  return glowTexture
}

function createGlow(color: string, size: number) {
  const material = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  })
  const sprite = new THREE.Sprite(material)
  sprite.scale.setScalar(size)
  sprite.renderOrder = 2
  return sprite
}
const scratchB = new THREE.Vector3()
const scratchC = new THREE.Vector3()
const scratchQ = new THREE.Quaternion()

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

function createGlassMaterials() {
  const glass = new THREE.MeshStandardMaterial({
    color: '#f6fbff',
    // Not mirror-smooth: a hard glint blooms into a white flash at the lips.
    roughness: 0.24,
    metalness: 0,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    emissive: '#8fb5c9',
    emissiveIntensity: 0.18,
  })
  const base = new THREE.MeshStandardMaterial({ color: '#e8f3f7', roughness: 0.12, transparent: true, opacity: 0.7 })
  // Whiskey: warm amber with a glow so it reads from across the table.
  const liquid = new THREE.MeshStandardMaterial({ color: '#d8861c', emissive: '#b85b00', emissiveIntensity: 0.4, roughness: 0.25 })
  const shadow = new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.32, depthWrite: false })
  return { glass, base, liquid, shadow }
}

function createShotGlass(runtime: PrankRuntime): ShotGlass {
  if (runtime.glassMaterials.length === 0) {
    const materials = createGlassMaterials()
    runtime.glassMaterials.push(materials.glass, materials.base, materials.liquid, materials.shadow)
    runtime.glassGeometries.push(
      new THREE.CylinderGeometry(0.085, 0.066, 0.16, 20, 1, true),
      new THREE.CylinderGeometry(0.066, 0.066, 0.035, 20),
      new THREE.CylinderGeometry(0.075, 0.064, 0.1, 20),
      new THREE.CircleGeometry(0.12, 20)
    )
  }
  const [glassMaterial, baseMaterial, liquidMaterial, shadowMaterial] = runtime.glassMaterials as [
    THREE.Material, THREE.Material, THREE.Material, THREE.Material,
  ]
  const [wallGeometry, baseGeometry, liquidGeometry, shadowGeometry] = runtime.glassGeometries as [
    THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry,
  ]
  const group = new THREE.Group()
  group.name = 'prank-shot-glass'
  const wall = new THREE.Mesh(wallGeometry, glassMaterial)
  wall.position.y = 0.08
  const base = new THREE.Mesh(baseGeometry, baseMaterial)
  base.position.y = 0.0175
  const liquid = new THREE.Mesh(liquidGeometry, liquidMaterial)
  liquid.position.y = 0.085
  group.add(wall, base, liquid)
  const glow = createGlow('#ffb347', 0.34)
  glow.position.y = 0.09
  glow.material.opacity = 0.45
  group.add(glow)
  group.traverse(object => { object.castShadow = false; object.receiveShadow = false })
  const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial)
  shadow.rotation.x = -Math.PI / 2
  shadow.renderOrder = 1
  runtime.scene.add(group, shadow)
  return { group, liquid, shadow, glow }
}

function removeShotGlass(glass: ShotGlass) {
  glass.group.removeFromParent()
  glass.shadow.removeFromParent()
}

// ---------------------------------------------------------------------------
// First-person shot (the hero's own)
// ---------------------------------------------------------------------------

interface FirstPersonShot {
  root: THREE.Group
  liquid: THREE.Mesh | null
  /** The hand that holds the glass: the resting hands' mesh in a grip (two draw calls). */
  grip: GripHand | null
  colorKey: string
  materials: THREE.Material[]
  geometries: THREE.BufferGeometry[]
}

function createFirstPersonShot(camera: THREE.Camera): FirstPersonShot {
  const root = new THREE.Group()
  root.name = 'first-person-shot'
  root.visible = false
  root.renderOrder = 11
  camera.add(root)
  return { root, liquid: null, grip: null, colorKey: '', materials: [], geometries: [] }
}

/** The first-person shot glass (metres, rim at the origin, hanging down) and the hand that holds it. */
const FP_SHOT = { top: 0.038, bottom: 0.03, height: 0.1 }
/** Hand space -> camera space for the shot hand (the shot is held in the left hand, mirrored). */
const FP_SHOT_HAND_SCALE = 0.78
const FP_SHOT_GRIP = {
  spec: {
    radius: (FP_SHOT.top + FP_SHOT.bottom) / 2 / FP_SHOT_HAND_SCALE,
    axis: [-((FP_SHOT.top + FP_SHOT.bottom) / 2 / FP_SHOT_HAND_SCALE + 0.021), -0.07] as const,
    thumb: { yaw: [0.8, -0.25, 0] as [number, number, number], curl: [0.6, 0.45, 0.3] as [number, number, number] },
    wristBend: 0.5,
  },
  scale: FP_SHOT_HAND_SCALE,
  yaw: 0.45,
  height: FP_SHOT.height * 0.5,
}

function buildFirstPersonShot(fp: FirstPersonShot, skinColor: string, sleeveColor: string) {
  fp.root.clear()
  disposeGripHand(fp.grip)
  fp.grip = null
  fp.materials.forEach(material => material.dispose())
  fp.geometries.forEach(geometry => geometry.dispose())
  fp.materials = []
  fp.geometries = []
  fp.colorKey = `${skinColor}|${sleeveColor}`
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, position: Vec3) => {
    fp.geometries.push(geometry)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(...position)
    fp.root.add(mesh)
    return mesh
  }
  const lit = (color: string, glow: number, extra: THREE.MeshStandardMaterialParameters = {}) => {
    const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.6, ...extra })
    fp.materials.push(material)
    return material
  }
  // A clear, slightly smoky glass: a white one is lit bright by the table lights and washes the whiskey out to peach,
  // the colour of the skin tones around it (the rim and the walls still read as glass against the felt and the rail).
  const glass = lit('#7f98a6', 0, { transparent: true, opacity: 0.22, depthWrite: false, roughness: 0.1, side: THREE.DoubleSide })
  // Whiskey: a deep amber (not the bright yellow-orange of the skin tones) that still glows a little between the fingers.
  // (Mostly emissive on a dark base: the table lights would otherwise wash a lit amber out to peach, the colour of the skin around it.)
  const liquid = lit('#2a1304', 0.8, { emissive: '#c46c0e', roughness: 0.5 })
  // Glass rim sits at the origin so tipping pivots at the lips; the whiskey shows between the fingers.
  const { top, bottom, height } = FP_SHOT
  add(new THREE.CylinderGeometry(top, bottom, height, 20, 1, true), glass, [0, -height / 2, 0])
  add(new THREE.CylinderGeometry(bottom, bottom, 0.02, 20), glass, [0, -height + 0.01, 0])
  fp.liquid = add(new THREE.CylinderGeometry(top - 0.004, bottom - 0.003, height * 0.62, 20), liquid, [0, -height * 0.5 - 0.005, 0])
  // The resting hands' own hand, wrapped around the glass (built as a right hand; the root mirrors it).
  const grip = createGripHand({ ...FP_SHOT_GRIP, skin: skinColor, sleeve: sleeveColor })
  const hand = new THREE.Group()
  hand.position.y = -height
  hand.add(grip.group)
  fp.root.add(hand)
  fp.grip = grip
  fp.root.traverse(object => { object.castShadow = false; object.receiveShadow = false })
}

// Screen anchors for the glass rim: (x, y in -1..1 of the view, camera-space depth), turned into
// camera space every frame from the lens so the framing holds at any aspect. Like the beer and the
// water, the shot is held in the LEFT hand over the empty near rail left of the hole cards and above
// the Beer / Water / Shot buttons (clear of the cards, the pot and the action tray), and comes in and
// goes out through the bottom left.
const FP_OFF = new THREE.Vector3(-0.46, -1.45, -0.62)
const FP_HOLD = new THREE.Vector3(-0.36, -0.4, -0.62)
const FP_MOUTH = new THREE.Vector3(-0.33, -0.38, -0.52)
// Raised toward the middle but kept left of centre and below the board line.
const FP_CHEERS = new THREE.Vector3(-0.16, 0.04, -0.75)
const FP_SLAM = new THREE.Vector3(-0.4, -1.2, -0.55)
const shotAt = { off: new THREE.Vector3(), hold: new THREE.Vector3(), mouth: new THREE.Vector3(), cheers: new THREE.Vector3(), slam: new THREE.Vector3() }

function shotAnchor(anchor: THREE.Vector3, camera: THREE.PerspectiveCamera, out: THREE.Vector3) {
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  const depth = -anchor.z
  return out.set(anchor.x * depth * tanHalf * camera.aspect, anchor.y * depth * tanHalf, anchor.z)
}

const smooth = (value: number) => {
  const t = Math.min(1, Math.max(0, value))
  return t * t * (3 - 2 * t)
}
const easeOutCubic = (value: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, value)), 3)

/** Poses the hero's first-person shot; returns how far the head tips back (0..1). */
function updateFirstPersonShot(runtime: PrankRuntime, time: number, colors: { skin: string; sleeve: string }, renderHeight: number, tanHalf: number): number {
  const fp = runtime.firstPerson
  const shot = runtime.heroShot
  if (!shot) {
    fp.root.visible = false
    return 0
  }
  const elapsed = time - shot.startedAt
  const local = getShotLocalTime(elapsed, shot.cheers)
  const raise = getCheersRaise(elapsed, shot.cheers)
  if (local < SHOT_ARRIVE_AT - 0.05 || local > SHOT_SLAM_AT + 0.15) {
    fp.root.visible = false
    if (elapsed > getShotTotalSeconds(shot.cheers)) runtime.heroShot = null
    return 0
  }
  const key = `${colors.skin}|${colors.sleeve}`
  if (fp.colorKey !== key) buildFirstPersonShot(fp, colors.skin, colors.sleeve)
  fp.root.visible = true
  shotAnchor(FP_OFF, runtime.camera, shotAt.off)
  shotAnchor(FP_HOLD, runtime.camera, shotAt.hold)
  shotAnchor(FP_MOUTH, runtime.camera, shotAt.mouth)
  shotAnchor(FP_CHEERS, runtime.camera, shotAt.cheers)
  shotAnchor(FP_SLAM, runtime.camera, shotAt.slam)
  const position = fp.root.position
  let tip = 0
  let tilt = 0
  if (local < SHOT_MOUTH_AT - 0.25) {
    position.lerpVectors(shotAt.off, shotAt.hold, easeOutCubic((local - SHOT_ARRIVE_AT + 0.05) / 0.3))
  } else if (local < SHOT_MOUTH_AT) {
    const t = smooth((local - (SHOT_MOUTH_AT - 0.25)) / 0.25)
    position.lerpVectors(shotAt.hold, shotAt.mouth, t)
    tip = t * 1.2
    tilt = t * 0.5
  } else if (local < SHOT_DOWN_AT) {
    const t = smooth((local - SHOT_MOUTH_AT) / (SHOT_DOWN_AT - SHOT_MOUTH_AT))
    position.copy(shotAt.mouth)
    position.y += 0.05 * t
    tip = 1.2 + 0.7 * t
    tilt = 0.5 + 0.5 * t
  } else {
    // Slam: the empty glass comes down hard and out of view.
    const t = smooth((local - SHOT_DOWN_AT) / (SHOT_SLAM_AT - SHOT_DOWN_AT + 0.1))
    position.lerpVectors(shotAt.mouth, shotAt.slam, t)
    tip = 1.9 * (1 - t) + 0.15 * t
    tilt = 1 - t
  }
  if (raise > 0) {
    position.lerp(shotAt.cheers, raise)
    tip *= 1 - raise
  }
  // Mirrored: a left hand, like the beer and the water (three flips the winding for a negative scale).
  fp.root.scale.set(-1, 1, 1)
  fp.root.rotation.set(tip, 0, -0.15 * (1 - Math.min(1, tip)))
  if (fp.grip) {
    // Fingers settle on the glass as it arrives, squeeze as it is thrown back, let go in the slam.
    const arriving = local < SHOT_MOUTH_AT - 0.25 ? 1 - easeOutCubic((local - SHOT_ARRIVE_AT + 0.05) / 0.3) : 0
    const slam = local > SHOT_DOWN_AT ? smooth((local - SHOT_DOWN_AT) / (SHOT_SLAM_AT - SHOT_DOWN_AT + 0.1)) : 0
    setGripPose(fp.grip, { loose: 0.5 * arriving + 0.35 * slam, tight: 0.55 * tilt })
    setGripInk(fp.grip, fp.grip.scale, renderHeight, -position.z, tanHalf)
  }
  if (fp.liquid) fp.liquid.visible = local < SHOT_DOWN_AT - 0.1
  return tilt
}

// ---------------------------------------------------------------------------
// First-person punch (hero's right clenched fist, zero camera movement)
// ---------------------------------------------------------------------------

interface PunchFist {
  group: THREE.Group
  mesh: THREE.Mesh
  ink: THREE.Mesh
  geometry: THREE.BufferGeometry
  /** Set when the geometry is shared with the other fist. */
  shared: SharedFistGeometry | null
  material: THREE.MeshStandardMaterial
  hull: HandHullMaterial
  colors: HandColors
  scale: number
}

export interface FirstPersonPunch {
  root: THREE.Group
  fist: PunchFist | null
  colorKey: string
  /** Built and drawn once (invisibly small) at load, so its shader never compiles mid-punch. */
  warmed: boolean
  /** Scene time from which it may be built ahead of the first punch. */
  warmAt: number | null
}

const FP_PUNCH_DURATION = PUNCH_IMPACT_HOLD_END + 0.75
const FP_PUNCH_HAND_SCALE = 1.05
/** Hand space -> fist frame (same rotZ(-pi/2) as GLASS_FRAME): thumb +Y, knuckles -Z, forearm +Z. */
const FP_PUNCH_FRAME = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2)

/**
 * The punch fist thumb: wrapped across the outside of the index and middle fingers. (The
 * shared realistic fist bends the thumb back, which reads as a thumbs-up when punching.)
 */
const PUNCH_FIST_THUMB: { yaw: [number, number, number]; curl: [number, number, number] } = { yaw: [0.15, -0.62, -0.42], curl: [0.34, 0.7, 0.85] }

/**
 * The fist's shape is worked out from the real hand (about 40 ms on a laptop)
 * and the two fists (yours, and the one coming at you) are the same shape: one geometry.
 */
interface SharedFistGeometry {
  source: unknown
  occlusion: unknown
  geometry: THREE.BufferGeometry
  users: number
}
let sharedFist: SharedFistGeometry | null = null

function takeFistGeometry(realistic: NonNullable<ReturnType<typeof getActiveRealisticHand>>): SharedFistGeometry {
  if (!sharedFist || sharedFist.source !== realistic.source || sharedFist.occlusion !== realistic.occlusion) {
    const shapes = getHandShapePoses()
    const realShapes = realisticHandShapes(shapes)
    sharedFist = {
      source: realistic.source,
      occlusion: realistic.occlusion,
      geometry: buildRealisticHandGeometry(
        realistic.source,
        [realShapes[0]!, { ...realShapes[1]!, thumb: PUNCH_FIST_THUMB }],
        realisticShapeReference(shapes),
        realistic.occlusion
      ),
      users: 0,
    }
  }
  sharedFist.users += 1
  return sharedFist
}

function createPunchFist(skin: THREE.ColorRepresentation, sleeve: THREE.ColorRepresentation): PunchFist {
  const colors: HandColors = {
    skin: handSkinColor(skin),
    sleeve: new THREE.Color(sleeve),
    cuff: new THREE.Color('#f4efe6'),
  }
  const realistic = getActiveRealisticHand()
  let geometry: THREE.BufferGeometry
  let material: THREE.MeshStandardMaterial
  let shared: SharedFistGeometry | null = null
  if (realistic) {
    shared = takeFistGeometry(realistic)
    geometry = shared.geometry
    material = createRealisticHandMaterial(realistic.source)
    if (realistic.person in ROCKETBOX_BODY_SKIN_TONE) {
      setAvatarSkinTone(material, ROCKETBOX_BODY_SKIN_TONE[realistic.person as RocketboxAvatarModelId])
    }
  } else {
    geometry = buildHandGeometry()
    material = createHandMaterial(colors)
  }
  const hull = createHandHullMaterial()
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'first-person-punch-fist'
  const ink = new THREE.Mesh(geometry, hull.material)
  ink.name = 'first-person-punch-fist-ink'
  for (const part of [mesh, ink]) {
    part.frustumCulled = false
    part.castShadow = false
    part.receiveShadow = false
  }
  mesh.renderOrder = 9
  ink.renderOrder = 8
  ink.visible = false
  if (mesh.morphTargetInfluences) {
    mesh.morphTargetInfluences[HAND_MORPH.fist] = 1
  }
  if (ink.morphTargetInfluences && mesh.morphTargetInfluences) {
    for (let i = 0; i < mesh.morphTargetInfluences.length; i += 1) {
      ink.morphTargetInfluences[i] = mesh.morphTargetInfluences[i]!
    }
  }
  mesh.add(ink)
  const group = new THREE.Group()
  group.name = 'first-person-punch-hand'
  group.add(mesh)
  group.quaternion.copy(FP_PUNCH_FRAME)
  group.scale.setScalar(FP_PUNCH_HAND_SCALE)
  return { group, mesh, ink, geometry, shared, material, hull, colors, scale: FP_PUNCH_HAND_SCALE }
}

function disposePunchFist(fist: PunchFist | null) {
  if (!fist) return
  fist.group.removeFromParent()
  if (fist.shared) {
    fist.shared.users -= 1
    if (fist.shared.users === 0) {
      fist.geometry.dispose()
      if (sharedFist === fist.shared) sharedFist = null
    }
  } else {
    fist.geometry.dispose()
  }
  fist.material.dispose()
  fist.hull.material.dispose()
}

function createFirstPersonPunch(camera: THREE.Camera): FirstPersonPunch {
  const root = new THREE.Group()
  root.name = 'first-person-punch'
  root.visible = false
  root.renderOrder = 11
  camera.add(root)
  return { root, fist: null, colorKey: '', warmed: false, warmAt: null }
}

/** The first deal is over by then. A punch before that builds its own fist at once. */
const PUNCH_WARM_DELAY_SECONDS = 3

function buildFirstPersonPunch(fp: FirstPersonPunch, skinColor: string, sleeveColor: string, realisticKey: string) {
  fp.colorKey = `${skinColor}|${sleeveColor}|${realisticKey}`
  // Right-hand real clenched fist (HAND_MORPH.fist = 1) in FP_PUNCH_FRAME: knuckles -Z, forearm +Z, thumb +Y.
  const fist = createPunchFist(skinColor, sleeveColor)
  // The old one goes after the new one is made, so a shared shape is not worked out again.
  disposePunchFist(fp.fist)
  fp.root.clear()
  fp.root.add(fist.group)
  fp.root.traverse(object => { object.castShadow = false; object.receiveShadow = false })
  fp.fist = fist
}

const FP_PUNCH_OFF = new THREE.Vector3(0.55, -1.15, -0.58)
const FP_PUNCH_READY = new THREE.Vector3(0.46, -0.45, -0.34)
// (Lower right but inside the view, clear of the action panel in the corner.)
const FP_PUNCH_COCK = new THREE.Vector3(0.36, -0.5, -0.3)
const FP_PUNCH_WITHDRAW = new THREE.Vector3(0.55, -1.20, -0.58)
const FP_PUNCH_SHOULDER = new THREE.Vector3(0.88, -1.25, -0.18)
const punchAt = {
  off: new THREE.Vector3(),
  ready: new THREE.Vector3(),
  cock: new THREE.Vector3(),
  hitAnchor: new THREE.Vector3(),
  hit: new THREE.Vector3(),
  recoil: new THREE.Vector3(),
  withdraw: new THREE.Vector3(),
  shoulder: new THREE.Vector3(),
  aim: new THREE.Vector3(),
}

const easeOutQuart = (value: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, value)), 4)

function updateFirstPersonPunch(runtime: PrankRuntime, frame: PrankFrame, renderHeight: number, tanHalf: number) {
  const fp = runtime.firstPersonPunch
  const heroPunch = runtime.heroPunch
  // Warm-up: the first punch used to freeze the page for seconds while the fist's
  // shader compiled. Build it as soon as the real hand is loaded and draw it once, tiny.
  if (!fp.warmed && !heroPunch) {
    const realisticKey = getActiveRealisticHand()?.person
    // Not in the frames where the hands themselves arrive and the first deal starts.
    if (realisticKey) fp.warmAt ??= frame.time + PUNCH_WARM_DELAY_SECONDS
    if (realisticKey && fp.warmAt !== null && frame.time >= fp.warmAt) {
      buildFirstPersonPunch(fp, frame.heroColors.skin, frame.heroColors.sleeve, realisticKey)
      fp.root.visible = true
      fp.root.scale.setScalar(0.0001)
      fp.root.position.set(0, 0, -0.5)
      fp.warmed = true
      return
    }
  }
  if (!heroPunch || frame.reducedMotion || runtime.heroHandsPunch) {
    fp.root.visible = false
    if (heroPunch && frame.time - heroPunch.startedAt > FP_PUNCH_DURATION) runtime.heroPunch = null
    return
  }
  for (const seat of frame.seats.values()) {
    if (seat.isHero && seat.passedOut) {
      runtime.heroPunch = null
      fp.root.visible = false
      return
    }
  }
  const elapsed = frame.time - heroPunch.startedAt
  if (elapsed < 0 || elapsed > FP_PUNCH_DURATION) {
    fp.root.visible = false
    if (elapsed > FP_PUNCH_DURATION) runtime.heroPunch = null
    return
  }
  const realisticKey = getActiveRealisticHand()?.person ?? 'drawn'
  const key = `${frame.heroColors.skin}|${frame.heroColors.sleeve}|${realisticKey}`
  if (fp.colorKey !== key || !fp.fist) {
    buildFirstPersonPunch(fp, frame.heroColors.skin, frame.heroColors.sleeve, realisticKey)
  }

  // Project the target's face into NDC so the fist drives directly toward them.
  let tx = 0
  let ty = 0.14
  const targetSeat = frame.seats.get(heroPunch.targetId)
  if (targetSeat) {
    headWorld(targetSeat, scratch, 0.06)
    scratchB.copy(scratch).project(runtime.camera)
    if (Number.isFinite(scratchB.x) && Number.isFinite(scratchB.y) && scratchB.z > -1 && scratchB.z < 1) {
      tx = THREE.MathUtils.clamp(scratchB.x, -0.72, 0.72)
      ty = THREE.MathUtils.clamp(scratchB.y, -0.25, 0.55)
    }
  }

  shotAnchor(FP_PUNCH_OFF, runtime.camera, punchAt.off)
  shotAnchor(FP_PUNCH_READY, runtime.camera, punchAt.ready)
  shotAnchor(FP_PUNCH_COCK, runtime.camera, punchAt.cock)
  // Close enough that the fist reads big over the face (it covers the target, never the near plane).
  punchAt.hitAnchor.set(tx, ty, -0.36)
  shotAnchor(punchAt.hitAnchor, runtime.camera, punchAt.hit)
  punchAt.recoil.lerpVectors(punchAt.hit, punchAt.cock, 0.18)
  shotAnchor(FP_PUNCH_WITHDRAW, runtime.camera, punchAt.withdraw)
  shotAnchor(FP_PUNCH_SHOULDER, runtime.camera, punchAt.shoulder)

  // Forearm aim direction from lower-right shoulder toward the target's face.
  punchAt.aim.subVectors(punchAt.hit, punchAt.shoulder)
  const aimYaw = Math.atan2(-punchAt.aim.x, -punchAt.aim.z)
  const aimPitch = Math.atan2(punchAt.aim.y, Math.hypot(punchAt.aim.x, punchAt.aim.z))

  const pos = fp.root.position
  let roll = 0.15
  let aimWeight = 0
  let cockPitch = 0
  // Round 11 timing, matched to the third-person punch: up and clenched at the lower
  // right edge of the view, a visible wind-up (pulled back and down, knuckles turned
  // in), a fast drive at the face, a short hold on contact, recoil, then away.
  const raiseEnd = 0.4
  const driveEnd = PUNCH_IMPACT_AT - 0.03
  if (elapsed < raiseEnd) {
    const u = easeOutCubic(elapsed / raiseEnd)
    pos.lerpVectors(punchAt.off, punchAt.ready, u)
    roll = 0.15
    aimWeight = 0.2 * smooth(elapsed / raiseEnd)
  } else if (elapsed < PUNCH_WINDUP_END) {
    const u = smooth((elapsed - raiseEnd) / (PUNCH_WINDUP_END - raiseEnd))
    pos.lerpVectors(punchAt.ready, punchAt.cock, u)
    // A small settle in the cocked fist (never a rigid freeze).
    pos.y += 0.006 * Math.sin(elapsed * 9) * u
    roll = 0.15 + 0.2 * u
    aimWeight = 0.2 + 0.3 * u
    cockPitch = -0.18 * u
  } else if (elapsed < driveEnd) {
    // Accelerates into the face: fastest at contact.
    const x = (elapsed - PUNCH_WINDUP_END) / (driveEnd - PUNCH_WINDUP_END)
    const u = x * x * (2 - x * 0.6) / 1.4
    pos.lerpVectors(punchAt.cock, punchAt.hit, u)
    roll = 0.35 + 0.8 * u
    aimWeight = 0.5 + 0.5 * u
    cockPitch = -0.18 * (1 - u)
  } else if (elapsed < PUNCH_IMPACT_HOLD_END) {
    // Contact: hold on the face for a few frames.
    pos.copy(punchAt.hit)
    roll = 1.15
    aimWeight = 1
  } else if (elapsed < PUNCH_IMPACT_HOLD_END + 0.2) {
    const u = easeOutCubic((elapsed - PUNCH_IMPACT_HOLD_END) / 0.2)
    pos.lerpVectors(punchAt.hit, punchAt.recoil, u)
    roll = 1.15 - 0.2 * u
    aimWeight = 1 - 0.15 * u
    cockPitch = 0.08 * Math.sin(u * Math.PI)
  } else {
    const start = PUNCH_IMPACT_HOLD_END + 0.2
    const u = smooth((elapsed - start) / (FP_PUNCH_DURATION - start))
    pos.lerpVectors(punchAt.recoil, punchAt.withdraw, u)
    roll = 0.95 * (1 - u)
    aimWeight = 0.85 * (1 - u)
    cockPitch = -0.15 * u
  }

  fp.root.visible = true
  fp.root.scale.set(1, 1, 1)
  fp.root.rotation.order = 'YXZ'
  fp.root.rotation.set(aimPitch * aimWeight + cockPitch, aimYaw * aimWeight, roll)
  if (fp.fist) {
    fp.fist.hull.width.value = (getHullWidth(1.5, renderHeight, -pos.z, tanHalf) * HAND_SCALE) / Math.max(1e-4, fp.fist.scale)
  }
}

/** The last stretch of a punch at the hero, seen from their seat. Round 12: a real swing, not a
 * dot growing in the middle. The puncher's arm comes into view from their side (from where they
 * stand on screen if they are in view, else from the edge on their side), cocks back with the fist
 * clear and readable, then drives into the face, stopping well short of the lens as the flash
 * hits, and is pulled back out the way it came. The camera never moves. */
const INCOMING_LEAD = 0.55
const INCOMING_DRIVE = 0.17
const INCOMING_TAIL = 0.3
const incomingAt = { from: new THREE.Vector3(), cock: new THREE.Vector3(), to: new THREE.Vector3(), anchor: new THREE.Vector3(), cam: new THREE.Vector3() }
/** Where the incoming fist is, in view units (x, y in -1..1 of the view, z depth), at `since` seconds from impact. Exported for tests. */
export function getIncomingPunchPath(since: number, side: number, start: { x: number; y: number } | null) {
  const sx = start ? start.x : side * 1.35
  const sy = start ? start.y : -0.18
  const sz = start ? -2.6 : -1.1
  // Cocked: big and clear on the puncher's side, fist turned in, a little below the eye line.
  const cx = side * 0.62
  const cy = 0.02
  const cz = -1.05
  // Impact: just off centre, stopping short of the lens.
  const hx = side * 0.05
  const hy = 0.05
  const hz = -0.42
  if (since < -INCOMING_DRIVE) {
    // Comes in and draws back (eases out into the cock).
    const u = Math.min(1, Math.max(0, (since + INCOMING_LEAD) / (INCOMING_LEAD - INCOMING_DRIVE)))
    const e = 1 - (1 - u) * (1 - u)
    return { x: sx + (cx - sx) * e, y: sy + (cy - sy) * e, z: sz + (cz - sz) * e, phase: 'cock' as const, u }
  }
  if (since <= 0) {
    // The drive accelerates all the way into the face.
    const u = Math.min(1, Math.max(0, (since + INCOMING_DRIVE) / INCOMING_DRIVE))
    const e = u * u
    return { x: cx + (hx - cx) * e, y: cy + (hy - cy) * e, z: cz + (hz - cz) * e, phase: 'drive' as const, u }
  }
  // Pulled back out toward the puncher's side.
  const u = Math.min(1, since / INCOMING_TAIL)
  const e = u * u
  return { x: hx + (side * 1.4 - hx) * e, y: hy + (-0.3 - hy) * e, z: hz + (-0.9 - hz) * e, phase: 'back' as const, u }
}

function isSenderOnScreen(runtime: PrankRuntime, frame: PrankFrame, punch: PunchPrank) {
  const sender = frame.seats.get(punch.fromId)
  if (!sender?.avatar) return false
  headWorld(sender, scratch, -0.2)
  scratchB.copy(scratch).project(runtime.camera)
  return Number.isFinite(scratchB.x) && scratchB.z < 1 && Math.abs(scratchB.x) < 1 && Math.abs(scratchB.y) < 1
}

function updateIncomingPunch(runtime: PrankRuntime, frame: PrankFrame) {
  const fp = runtime.incomingPunch
  let active: PunchPrank | null = null
  if (!fp.warmed) {
    const person = getActiveRealisticHand()?.person
    // A little after the hero's own fist (same shape, already worked out), never in the same frame.
    const own = runtime.firstPersonPunch
    if (person && own.warmed) fp.warmAt ??= frame.time + 0.25
    if (person && fp.warmAt !== null && frame.time >= fp.warmAt) {
      buildFirstPersonPunch(fp, frame.heroColors.skin, frame.heroColors.sleeve, person)
      fp.colorKey = `incoming|${person}`
      fp.warmed = true
    }
  }
  for (const punch of runtime.punches.values()) {
    if (!punch.toHero || punch.fromHero) continue
    const since = frame.time - punch.startedAt - getPunchImpactAt(punchWalkSeconds(punch))
    if (since >= -INCOMING_LEAD && since <= INCOMING_TAIL) active = punch
  }
  if (!active || frame.reducedMotion || isSenderOnScreen(runtime, frame, active)) {
    // (Round 12: a puncher who walked round into view swings their own arm at the lens;
    // the stand-in fist, in the hero's own sleeve, is only for one who is out of view.)
    fp.root.visible = false
    return
  }
  const realisticKey = getActiveRealisticHand()?.person ?? 'drawn'
  const sender = frame.seats.get(active.fromId)
  const key = `incoming|${realisticKey}`
  if (fp.colorKey !== key || !fp.fist) buildFirstPersonPunch(fp, frame.heroColors.skin, frame.heroColors.sleeve, realisticKey)
  fp.colorKey = key
  // Which side the puncher is on, and where on screen if they are in view.
  let side = 1
  let start: { x: number; y: number } | null = null
  if (sender) {
    headWorld(sender, scratch, -0.05)
    incomingAt.cam.copy(scratch).applyMatrix4(runtime.camera.matrixWorldInverse)
    side = incomingAt.cam.x < 0 ? -1 : 1
    scratchB.copy(scratch).project(runtime.camera)
    if (Number.isFinite(scratchB.x) && scratchB.z < 1 && Math.abs(scratchB.x) < 0.95 && Math.abs(scratchB.y) < 0.95) {
      start = { x: scratchB.x, y: THREE.MathUtils.clamp(scratchB.y, -0.4, 0.7) }
    }
  }
  const since = frame.time - active.startedAt - getPunchImpactAt(punchWalkSeconds(active))
  const at = getIncomingPunchPath(since, side, start)
  incomingAt.anchor.set(at.x, at.y, at.z)
  shotAnchor(incomingAt.anchor, runtime.camera, incomingAt.from)
  fp.root.position.copy(incomingAt.from)
  // Knuckles toward the viewer, the forearm trailing back toward the puncher's side (a hook
  // from the side turns in more; it straightens as it lands).
  const turn = at.phase === 'drive' ? 0.55 * (1 - at.u) + 0.2 : at.phase === 'back' ? 0.35 : 0.55
  fp.root.rotation.order = 'YXZ'
  fp.root.rotation.set(0.08, Math.PI + side * turn, side * 0.3)
  fp.root.scale.setScalar(1)
  fp.root.visible = true
}

// ---------------------------------------------------------------------------
// DOM overlays: icon pops and hit flashes (pictures only, no words)
// ---------------------------------------------------------------------------

/**
 * Pops and flashes are short-lived DOM nodes; each one also bumps a counter on
 * the stage (`data-pops-bonk="2"`) so tests can check that it played without
 * racing its fade-out.
 */
function countOnHost(runtime: PrankRuntime, key: string) {
  const dataset = runtime.host.dataset
  dataset[key] = String(Number(dataset[key] ?? 0) + 1)
}

function addPop(runtime: PrankRuntime, kind: PopIconKind, time: number, anchor: Pick<Pop, 'seatId' | 'world' | 'screen'>) {
  const element = document.createElement('div')
  const cssKind = kind === 'beer2' ? 'beer is-double' : kind
  element.className = `prank-pop-3d is-${cssKind}`
  element.setAttribute('aria-hidden', 'true')
  const inner = document.createElement('span')
  inner.innerHTML = popIconMarkup(kind)
  element.append(inner)
  countOnHost(runtime, `pops${kind[0].toUpperCase()}${kind.slice(1)}`)
  element.style.setProperty('--pop-x', '-999px')
  element.style.setProperty('--pop-y', '-999px')
  runtime.host.append(element)
  runtime.pops.push({ element, startedAt: time, life: POP_SECONDS, ...anchor })
}

function addFlash(runtime: PrankRuntime, kind: 'shot' | 'bonk', time: number, point?: { x: number; y: number }, peripheral = false) {
  const element = document.createElement('div')
  element.className = `prank-hit-flash is-${kind}${peripheral ? ' is-peripheral' : ''}`
  element.setAttribute('aria-hidden', 'true')
  countOnHost(runtime, kind === 'shot' ? 'flashesShot' : 'flashesBonk')
  if (point && !peripheral) {
    element.style.setProperty('--hit-x', `${(point.x * 100).toFixed(1)}%`)
    element.style.setProperty('--hit-y', `${(point.y * 100).toFixed(1)}%`)
  }
  runtime.host.append(element)
  runtime.flashes.push({ element, removeAt: time + (kind === 'shot' ? 1.7 : 0.8) })
}

function headWorld(seat: PrankSeat | undefined, out: THREE.Vector3, lift = 0.12): THREE.Vector3 {
  const head = seat?.avatar?.bones.get('Head')
  if (head) {
    head.getWorldPosition(out)
    out.y += lift
    return out
  }
  if (seat) {
    seat.root.getWorldPosition(out)
    out.y += 1.6 * seat.root.scale.y + lift
    return out
  }
  return out.set(0, FELT_TOP_Y + 1.4, 0)
}

function seatLocalToWorld(seat: PrankSeat, local: Vec3, out: THREE.Vector3) {
  out.set(local[0], local[1], local[2])
  seat.root.updateMatrixWorld()
  return seat.root.localToWorld(out)
}

function handWorld(seat: PrankSeat, out: THREE.Vector3): THREE.Vector3 | null {
  const wrist = seat.avatar?.bones.get('WristR')
  if (!wrist) return null
  wrist.getWorldPosition(out)
  const knuckle = seat.avatar?.bones.get('Middle1R')
  if (knuckle) {
    knuckle.getWorldPosition(scratchB)
    out.lerp(scratchB, 0.75)
  }
  return out
}

function heroCameraPoint(runtime: PrankRuntime, local: Vec3, out: THREE.Vector3) {
  out.set(local[0], local[1], local[2])
  runtime.camera.updateMatrixWorld()
  return runtime.camera.localToWorld(out)
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function createPrankRuntime(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  host: HTMLElement,
  createChip: () => THREE.Mesh
): PrankRuntime {
  return {
    scene,
    camera,
    host,
    shots: new Map(),
    flicks: new Map(),
    punches: new Map(),
    pops: [],
    flashes: [],
    seen: new Set(),
    heroShot: null,
    heroPunch: null,
    bursts: [],
    burstWarmed: false,
    lastTime: 0,
    firstPerson: createFirstPersonShot(camera),
    firstPersonPunch: createFirstPersonPunch(camera),
    incomingPunch: createFirstPersonPunch(camera),
    shake: { startedAt: Number.NEGATIVE_INFINITY, strength: 0, duration: 0 },
    glare: { startedAt: Number.NEGATIVE_INFINITY, yaw: 0, pitch: 0 },
    createChip,
    glassMaterials: [],
    glassGeometries: [],
  }
}

export interface PrankQueueContext {
  time: number
  reducedMotion: boolean
  seats: ReadonlyMap<string, PrankSeat>
  /** The hero is acting right now: a flick at them stays peripheral. */
  heroActing: boolean
}

/** Starts the presentation for a new server prank event (each id once). */
export function queuePrank(runtime: PrankRuntime, event: PrankEvent, context: PrankQueueContext) {
  if (runtime.seen.has(event.id)) return
  runtime.seen.add(event.id)
  if (Date.now() - event.at > STALE_EVENT_MS) return
  if (event.kind === 'shot_queued') return
  const target = context.seats.get(event.targetId)
  if (!target) return
  const { time } = context

  if (event.kind === 'shot' || event.kind === 'house_shot') {
    const cheers = event.kind === 'house_shot' && event.rule === 'cheers'
    if (context.reducedMotion) {
      // Reduced motion: no flying glass and no big 🥃 pop either.
      return
    }
    const sender = event.kind === 'shot' ? context.seats.get(event.fromId) : undefined
    const from = new THREE.Vector3()
    if (sender) {
      seatLocalToWorld(sender, sender.anchors.stack, from)
    } else {
      from.copy(HOUSE_POUR_FROM)
    }
    const to = seatLocalToWorld(target, target.anchors.drinkRest, new THREE.Vector3())
    from.y = FELT_TOP_Y + 0.005
    to.y = FELT_TOP_Y + 0.005
    runtime.shots.set(event.id, {
      id: event.id,
      targetId: target.playerId,
      startedAt: time,
      cheers,
      glass: createShotGlass(runtime),
      from,
      to,
      toHero: target.isHero,
      popped: false,
      flashed: false,
    })
    if (target.isHero) runtime.heroShot = { startedAt: time, cheers }
    return
  }

  if (event.kind === 'punch') {
    const sender = context.seats.get(event.fromId)
    if (sender?.passedOut) return
    if (context.reducedMotion) {
      countOnHost(runtime, 'popsPunch')
      return
    }
    runtime.punches.set(event.id, {
      id: event.id,
      fromId: event.fromId,
      targetId: target.playerId,
      startedAt: time,
      impacted: false,
      fromHero: Boolean(sender?.isHero),
      toHero: target.isHero,
      peripheral: target.isHero && context.heroActing,
    })
    if (sender?.isHero) {
      runtime.heroPunch = { startedAt: time, targetId: target.playerId }
    }
    return
  }

  // Chip flick.
  const peripheral = target.isHero && context.heroActing
  if (context.reducedMotion) {
    // No emoji burst (owner): the hit is the chip and the flinch. Keep the test counter.
    countOnHost(runtime, 'popsBonk')
    return
  }
  const sender = context.seats.get(event.fromId)
  const chip = runtime.createChip()
  chip.scale.setScalar(CHIP_SCALE)
  // A little glint so the chip reads in flight against the dark room.
  chip.add(createGlow('#fff2c4', 0.22))
  chip.visible = false
  runtime.scene.add(chip)
  runtime.flicks.set(event.id, {
    id: event.id,
    fromId: event.fromId,
    targetId: target.playerId,
    startedAt: time,
    chip,
    launch: null,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    impacted: false,
    resting: false,
    toHero: target.isHero,
    fromHero: Boolean(sender?.isHero) || !sender,
    peripheral,
  })
}

/** Icon pop over a seat for house-rule drinks (beer, double beer, water). */
export function queueSeatPop(runtime: PrankRuntime, id: string, playerId: string, kind: PopIconKind, context: PrankQueueContext) {
  if (runtime.seen.has(id)) return
  runtime.seen.add(id)
  const seat = context.seats.get(playerId)
  if (!seat) return
  addPop(runtime, kind, context.time, seat.isHero
    ? { seatId: null, world: null, screen: { x: 0.5, y: 0.6 } }
    : { seatId: playerId, world: null, screen: null })
}

/** Animator input for one seat this frame. */
export function getSeatPrankInput(runtime: PrankRuntime, seat: PrankSeat, time: number, seats: ReadonlyMap<string, PrankSeat>): SeatPrankInput | null {
  let input: SeatPrankInput | null = null
  const ensure = () => (input ??= { shotElapsed: null, cheersRaise: 0, bonkElapsed: null, chipFlick: null, punch: null, punchedElapsed: null, punchedSide: 1, punchedFrom: null, chairBack: 0 })
  for (const shot of runtime.shots.values()) {
    if (shot.targetId !== seat.playerId) continue
    const elapsed = time - shot.startedAt
    const local = getShotLocalTime(elapsed, shot.cheers)
    if (local >= 0 && local <= SHOT_SHUDDER_END + 0.2) {
      ensure().shotElapsed = local
      ensure().cheersRaise = getCheersRaise(elapsed, shot.cheers)
    }
  }
  for (const flick of runtime.flicks.values()) {
    const elapsed = time - flick.startedAt
    if (flick.targetId === seat.playerId) {
      const bonk = elapsed - CHIP_IMPACT_AT
      if (bonk >= 0 && bonk <= CHIP_BONK_REACT_SECONDS) ensure().bonkElapsed = bonk
    }
    if (flick.fromId === seat.playerId && elapsed <= CHIP_FLICK_GESTURE_SECONDS) {
      headWorld(seats.get(flick.targetId), scratch)
      const local = seat.root.worldToLocal(scratch.clone())
      ensure().chipFlick = { elapsed, target: [local.x, local.y, local.z] }
    }
  }
  for (const punch of runtime.punches.values()) {
    const elapsed = time - punch.startedAt
    const walk = ensurePunchWalk(punch, seats)
    const walkSeconds = walk?.seconds ?? 0
    if (punch.fromId === seat.playerId && !seat.passedOut && elapsed >= 0 && elapsed <= getPunchGestureSeconds(walkSeconds)) {
      const targetSeat = seats.get(punch.targetId)
      if (targetSeat?.isHero && !targetSeat.avatar) {
        // (Round 12: the hero has no body in their own view. Aim at the eye, a fist short of
        // the lens, so the swing comes straight at the viewer instead of past them.)
        // (Round 13: the knuckles stop in the middle of the view, an arm's width in front of the
        // lens; the old point sat toward the puncher's seat, so the fist ended low at the edge of
        // the screen. The animator lands the fist PUNCH_CHEEK_IN short of this point on the
        // puncher's side and PUNCH_CHEEK_DROP below it, so both are added back here.)
        runtime.camera.getWorldPosition(scratch)
        headWorld(seat, scratchB)
        scratchB.sub(scratch).setY(0)
        if (scratchB.lengthSq() > 1e-6) scratchB.normalize()
        // The fist comes AT the lens down the line from the puncher, as far round toward them
        // as still sits inside the view (they stand beside the hero, at the edge of the screen).
        runtime.camera.getWorldDirection(scratchC).setY(0)
        scratchC.multiplyScalar(0.8).addScaledVector(scratchB, 0.42).normalize()
        scratch.addScaledVector(scratchC, 0.46).addScaledVector(scratchB, -PUNCH_CHEEK_IN)
        scratch.y += PUNCH_CHEEK_DROP - 0.04
      } else {
        // (Round 13: aimed a little toward the front of the face, so a fist from beside or
        // behind the shoulder lands on the cheek, not on the ear or the back of the head.)
        headWorld(targetSeat, scratch)
        if (targetSeat) scratch.add(scratchC.set(0, 0, -0.07).applyQuaternion(targetSeat.root.getWorldQuaternion(scratchQ)))
      }
      const local = seat.root.worldToLocal(scratch.clone())
      const entry = ensure()
      entry.punch = { elapsed, beat: getPunchBeatTime(elapsed, walkSeconds), target: [local.x, local.y, local.z], targetId: punch.targetId, walk, toHero: Boolean(targetSeat?.isHero) }
      entry.chairBack = Math.max(entry.chairBack, getPunchChairBack(elapsed, walkSeconds))
    }
    if (punch.targetId === seat.playerId) {
      // (The rendered fist arrives a frame or two after the pose asks for it.)
      // (People round, measured on the rig: between two other players the head left the fist five or six
      // frames late. Its springs get that head start.)
      const between = !punch.fromHero && !seat.isHero
      const sinceImpact = elapsed - getPunchImpactAt(walkSeconds) - (between ? -0.035 : PUNCH_CONTACT_LAG)
      if (sinceImpact >= 0 && sinceImpact <= PUNCH_TARGET_REACT_SECONDS) {
        const entry = ensure()
        entry.punchedElapsed = sinceImpact
        entry.punchedByHero = Boolean(punch.fromHero || seats.get(punch.fromId)?.isHero)
        const sender = seats.get(punch.fromId)
        if (sender) {
          headWorld(sender, scratch)
          const local = seat.root.worldToLocal(scratch.clone())
          // Sender on target's left (local.x < 0) snaps head to target's right (side = 1), and vice versa.
          entry.punchedSide = local.x >= 0 ? -1 : 1
          entry.punchedFrom = [local.x, local.y, local.z]
        }
      }
    }
  }
  return input
}

export interface PrankFrame {
  time: number
  delta: number
  width: number
  height: number
  reducedMotion: boolean
  seats: ReadonlyMap<string, PrankSeat>
  heroColors: { skin: string; sleeve: string }
  /** The hero's turn: any glare lets go so they can see the table. */
  heroActing?: boolean
}

export interface PrankCameraKick {
  /** Head tipped back for the hero's own shot (0..1). */
  headTilt: number
  pitch: number
  yaw: number
  roll: number
}

const NO_KICK: PrankCameraKick = { headTilt: 0, pitch: 0, yaw: 0, roll: 0 }

function project(runtime: PrankRuntime, world: THREE.Vector3, width: number, height: number) {
  scratchB.copy(world).project(runtime.camera)
  return {
    x: (scratchB.x * 0.5 + 0.5) * width,
    y: (-scratchB.y * 0.5 + 0.5) * height,
    visible: scratchB.z < 1 && scratchB.z > -1,
  }
}

function startShake(runtime: PrankRuntime, time: number, strength: number, duration: number) {
  runtime.shake = { startedAt: time, strength, duration }
}

function updateShot(runtime: PrankRuntime, shot: ShotPrank, frame: PrankFrame) {
  const { time } = frame
  const elapsed = time - shot.startedAt
  const local = getShotLocalTime(elapsed, shot.cheers)
  const total = getShotTotalSeconds(shot.cheers)
  const { group, liquid, shadow, glow } = shot.glass
  const seat = frame.seats.get(shot.targetId)
  if (elapsed > total || !seat) {
    removeShotGlass(shot.glass)
    runtime.shots.delete(shot.id)
    return
  }

  let scale = 1
  let inHand = false
  group.rotation.set(0, 0, 0)
  if (local < SHOT_ARRIVE_AT) {
    // Slides across the felt with a little wobble, decelerating into place.
    const t = easeOutCubic(local / SHOT_ARRIVE_AT)
    group.position.lerpVectors(shot.from, shot.to, t)
    const wobble = Math.sin(local * 26) * (1 - t) * 0.12
    group.rotation.set(wobble, local * 9 * (1 - t), wobble * 0.6)
    scale = Math.min(1, local / 0.12)
  } else if (!shot.toHero && seat.root.visible && local < SHOT_SLAM_AT) {
    const grab = smooth((local - (SHOT_ARRIVE_AT + 0.12)) / 0.22)
    const hand = handWorld(seat, scratch)
    group.position.copy(shot.to)
    if (hand && grab > 0) {
      // In the fist, tipping back with the throw.
      scratch.y -= 0.07
      group.position.lerp(scratch, grab)
      const lift = seat.lastPose?.drinkLift ?? 0
      group.rotation.set(0, seat.root.rotation.y, 0)
      group.rotateX(lift * 2.1)
      const head = seat.avatar?.bones.get('Head')
      if (lift > 0.001 && head && seat.mouthInHead) {
        // The rim goes to the actual lips as it is thrown back.
        head.localToWorld(shotMouth.copy(seat.mouthInHead))
        shotRim.set(0, SHOT_RIM_HEIGHT * SHOT_IN_HAND_SCALE, 0).applyQuaternion(group.quaternion)
        group.position.lerp(shotMouth.sub(shotRim), smooth((lift - 0.15) / 0.6))
      }
      inHand = grab > 0.5
    }
  } else if (shot.toHero && local < SHOT_SLAM_AT + 0.1) {
    // Picked up first-person: the table glass hides as the camera one rises.
    group.position.copy(shot.to)
    scale = 1 - smooth((local - SHOT_ARRIVE_AT) / 0.15)
  } else {
    // Slammed upside down on the felt, a hop on impact, then it fades away.
    const since = local - SHOT_SLAM_AT
    group.position.copy(shot.to)
    group.position.y += 0.16 + Math.max(0, Math.sin(Math.min(1, since / 0.18) * Math.PI)) * 0.03
    group.rotation.set(Math.PI, seat.root.rotation.y, 0)
    scale = shot.toHero ? smooth(since / 0.3) : 1
    const fadeFrom = total - 0.7 - (shot.cheers ? 1 : 0)
    if (local > fadeFrom) scale *= 1 - smooth((local - fadeFrom) / 0.6)
  }
  if (!shot.popped && local >= SHOT_SLAM_AT) {
    shot.popped = true
    // No big 🥃 over the seat (owner): the glass and the slam are the tell.
  }
  if (shot.toHero && !shot.flashed && local >= SHOT_SLAM_AT) {
    shot.flashed = true
    startShake(runtime, time, 1, 0.45)
    addFlash(runtime, 'shot', time)
  }
  liquid.visible = local < (inHand ? SHOT_DOWN_AT - 0.1 : SHOT_SLAM_AT)
  // In a fist it is hand-sized; on the felt it is drawn big enough to read.
  const size = inHand ? SHOT_IN_HAND_SCALE : GLASS_SCALE
  group.scale.setScalar(Math.max(0.001, scale * size))
  group.visible = scale > 0.01
  shadow.visible = group.visible && !inHand
  glow.visible = !inHand
  shadow.position.set(group.position.x, FELT_TOP_Y + 0.004, group.position.z)
  shadow.scale.setScalar(Math.max(0.001, scale * size))
}

function updateFlick(runtime: PrankRuntime, flick: FlickPrank, frame: PrankFrame) {
  const { time, delta } = frame
  const elapsed = time - flick.startedAt
  const chip = flick.chip
  if (elapsed > CHIP_TOTAL_SECONDS) {
    chip.removeFromParent()
    runtime.flicks.delete(flick.id)
    return
  }
  const sender = frame.seats.get(flick.fromId)
  const target = frame.seats.get(flick.targetId)
  const impactPoint = (out: THREE.Vector3) => {
    if (flick.toHero) return heroCameraPoint(runtime, flick.peripheral ? [0.55, 0.32, -1.1] : [0.03, 0.06, -0.8], out)
    // Hit the skull's surface on the side facing the flicker (never fly
    // into the middle of the head through the face).
    headWorld(target, out, 0.16)
    if (flick.launch) {
      scratchC.subVectors(flick.launch, out).setY(0)
      if (scratchC.lengthSq() > 1e-6) out.addScaledVector(scratchC.normalize(), 0.17 * (target?.root.scale.x ?? 1))
    }
    out.y += 0.08 * (target?.root.scale.x ?? 1)
    return out
  }

  if (elapsed < CHIP_LAUNCH_AT) {
    // Balanced on the flicker's fingertips while they cock the flick.
    const hand = !flick.fromHero && sender ? handWorld(sender, scratch) : null
    chip.visible = Boolean(hand) && elapsed > 0.12
    if (hand) {
      chip.position.copy(hand).add(scratchB.set(0, 0.05, 0))
      chip.rotation.set(0.4, 0, 0)
    }
    chip.scale.setScalar(CHIP_SCALE)
    return
  }
  if (!flick.launch) {
    flick.launch = new THREE.Vector3()
    const hand = !flick.fromHero && sender ? handWorld(sender, flick.launch) : null
    if (hand) flick.launch.y += 0.05
    else heroCameraPoint(runtime, [0.08, -0.3, -0.8], flick.launch)
  }
  chip.visible = true
  if (!flick.impacted) {
    const t = Math.min(1, (elapsed - CHIP_LAUNCH_AT) / CHIP_FLIGHT_SECONDS)
    const end = impactPoint(scratch)
    const distance = flick.launch.distanceTo(end)
    const control = scratchB.copy(flick.launch).lerp(end, 0.5)
    control.y += 0.5 + distance * 0.14
    // Quadratic bezier arc.
    const a = (1 - t) * (1 - t)
    const b = 2 * (1 - t) * t
    const c = t * t
    flick.position.set(
      flick.launch.x * a + control.x * b + end.x * c,
      flick.launch.y * a + control.y * b + end.y * c,
      flick.launch.z * a + control.z * b + end.z * c
    )
    chip.position.copy(flick.position)
    // Flying at you: big enough to see coming, capped only right at the lens.
    if (flick.toHero) chip.scale.setScalar(Math.min(CHIP_SCALE * 1.6, 2.4 * runtime.camera.position.distanceTo(flick.position)))
    chip.rotation.x += delta * 30
    chip.rotation.z += delta * 8
    if (t >= 1) {
      flick.impacted = true
      if (flick.toHero) {
        const screen = project(runtime, end, 1, 1)
        addFlash(runtime, 'bonk', time, { x: screen.x, y: screen.y }, flick.peripheral)
        startShake(runtime, time, flick.peripheral ? 0.35 : 1.6, flick.peripheral ? 0.25 : 0.55)
        if (!flick.peripheral && sender) {
          // Look daggers at whoever threw it (never while you're deciding).
          headWorld(sender, scratchC)
          runtime.camera.updateMatrixWorld()
          const local = runtime.camera.worldToLocal(scratchC)
          const yaw = Math.atan2(-local.x, -local.z)
          runtime.glare = {
            startedAt: time,
            // A glance, not a head turn: the table stays in view.
            yaw: THREE.MathUtils.clamp(yaw, -GLARE_MAX_YAW, GLARE_MAX_YAW),
            pitch: THREE.MathUtils.clamp(Math.atan2(local.y, Math.hypot(local.x, local.z)), -GLARE_MAX_PITCH, GLARE_MAX_PITCH),
          }
        }
        countOnHost(runtime, 'popsBonk')
        // Drops away out of view, down onto the felt in front of the hero.
        runtime.camera.getWorldDirection(flick.velocity).multiplyScalar(0.6)
        flick.velocity.y = 0.4
      } else {
        countOnHost(runtime, 'popsBonk')
        // Ricochet off the skull back toward the middle of the table.
        flick.velocity.set(-flick.position.x, 0, -flick.position.z).setY(0)
        if (flick.velocity.lengthSq() < 1e-6) flick.velocity.set(0, 0, -1)
        flick.velocity.normalize().multiplyScalar(1.6)
        flick.velocity.y = 1.7
      }
    }
    return
  }
  if (!flick.resting) {
    const dt = Math.min(0.05, delta)
    flick.velocity.y -= 9.8 * dt
    flick.position.addScaledVector(flick.velocity, dt)
    chip.rotation.x += delta * 18
    chip.rotation.y += delta * 6
    const floor = FELT_TOP_Y + 0.03
    const overFelt = Math.abs(flick.position.x) < 5.2 && Math.abs(flick.position.z + 0.3) < 3.6
    if (overFelt && flick.position.y <= floor && flick.velocity.y < 0) {
      flick.position.y = floor
      flick.velocity.y *= -0.38
      flick.velocity.x *= 0.55
      flick.velocity.z *= 0.55
      if (Math.abs(flick.velocity.y) < 0.5) {
        flick.resting = true
        flick.velocity.set(0, 0, 0)
      }
    }
    if (flick.position.y < -1) chip.visible = false
    chip.position.copy(flick.position)
  } else {
    // Settles flat on the felt, then fades.
    chip.rotation.x += (0 - chip.rotation.x) * Math.min(1, delta * 10)
    chip.rotation.z += (0 - chip.rotation.z) * Math.min(1, delta * 10)
    chip.position.y = FELT_TOP_Y + 0.025
  }
  const fadeFrom = CHIP_TOTAL_SECONDS - 0.5
  const baseScale = flick.toHero ? Math.min(CHIP_SCALE, 0.55 * runtime.camera.position.distanceTo(chip.position)) : CHIP_SCALE
  chip.scale.setScalar(baseScale * (elapsed > fadeFrom ? Math.max(0.001, 1 - (elapsed - fadeFrom) / 0.5) : 1))
}

/** A dark-edged, slightly blurred vignette that eases in and out over ~1.6 s after the hero is punched. */
function addDazedVignette(runtime: PrankRuntime) {
  const element = document.createElement('div')
  element.className = 'prank-hit-flash is-dazed'
  element.setAttribute('aria-hidden', 'true')
  element.style.background = 'radial-gradient(ellipse at 50% 46%, transparent 38%, rgba(40, 10, 30, 0.55) 78%, rgba(10, 0, 10, 0.85) 100%)'
  element.style.opacity = '0'
  runtime.host.append(element)
  const life = 1.7
  if (typeof element.animate === 'function') {
    element.animate(
      [{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 0.75, offset: 0.45 }, { opacity: 0.85, offset: 0.6 }, { opacity: 0 }],
      { duration: life * 1000, easing: 'ease-out', fill: 'forwards' }
    )
  }
  runtime.flashes.push({ element, removeAt: runtime.lastTime + life })
}

/** Which side of the hero's view the puncher is on (+1 right). */
function getIncomingSide(runtime: PrankRuntime, frame: PrankFrame, punch: PunchPrank) {
  const sender = frame.seats.get(punch.fromId)
  if (!sender) return 1
  headWorld(sender, scratch, -0.05)
  scratch.applyMatrix4(runtime.camera.matrixWorldInverse)
  return scratch.x < 0 ? -1 : 1
}

const STAR_PATH = 'M12 1 L14.6 8.6 L22.6 8.8 L16.2 13.6 L18.5 21.4 L12 16.8 L5.5 21.4 L7.8 13.6 L1.4 8.8 L9.4 8.6 Z'
/** Overlay element filling the view, removed after `life` seconds. */
function addOverlay(runtime: PrankRuntime, life: number, style: Partial<CSSStyleDeclaration>) {
  const element = document.createElement('div')
  element.className = 'prank-hit-flash is-punch-overlay'
  element.setAttribute('aria-hidden', 'true')
  Object.assign(element.style, { position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '6', opacity: '0' }, style)
  runtime.host.append(element)
  runtime.flashes.push({ element, removeAt: runtime.lastTime + life })
  return element
}

/**
 * Round 12, the hero punched: a short white-hot flash with a red rim, a drawn impact burst
 * where the fist landed, a blur that clears, and little stars circling for a moment. All of it
 * is drawn over the view; the camera does not move. Reduced motion: the flash and stars fade
 * in and out where they are, nothing travels.
 */
function addPunchImpactOverlay(runtime: PrankRuntime, side: number, reducedMotion: boolean) {
  if (typeof document === 'undefined') return
  countOnHost(runtime, 'punchImpact')
  const hitX = 50 + side * 4
  const hitY = 45
  const flash = addOverlay(runtime, 0.35, {
    background: `radial-gradient(circle at ${hitX}% ${hitY}%, rgba(255,255,255,0.95) 0%, rgba(255,240,220,0.75) 18%, rgba(220,40,30,0.45) 55%, rgba(120,0,0,0.6) 100%)`,
  })
  flash.animate?.([{ opacity: 1 }, { opacity: 0.55, offset: 0.25 }, { opacity: 0 }], { duration: 300, easing: 'ease-out', fill: 'forwards' })
  // The drawn burst: a spiky star with a ring, where the knuckles hit.
  const burst = addOverlay(runtime, 0.5, {})
  burst.innerHTML = `<svg viewBox="-50 -50 100 100" style="position:absolute;left:${hitX}%;top:${hitY}%;width:34vmin;height:34vmin;transform:translate(-50%,-50%)"><polygon points="${Array.from({ length: 24 }, (_, k) => { const a = (k / 24) * Math.PI * 2; const r = k % 2 === 0 ? 46 : 20; return `${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}` }).join(' ')}" fill="#fff6d8" stroke="#ff5a2a" stroke-width="3"/><circle r="13" fill="#ffffff"/></svg>`
  burst.animate?.(
    reducedMotion
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ opacity: 1, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1.05)', offset: 0.3 }, { opacity: 0, transform: 'scale(1.25)' }],
    { duration: 450, easing: 'ease-out', fill: 'forwards' }
  )
  // Seeing fuzzy for a second: a blur over the view that clears.
  const blur = addOverlay(runtime, 1.4, { backdropFilter: 'blur(3px)', webkitBackdropFilter: 'blur(3px)' } as Partial<CSSStyleDeclaration>)
  blur.animate?.([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 0.8, offset: 0.5 }, { opacity: 0 }], { duration: 1300, easing: 'ease-out', fill: 'forwards' })
  // Stars circling round the top of the view.
  const stars = addOverlay(runtime, 2.1, {})
  stars.animate?.([{ opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 2000, fill: 'forwards' })
  for (let k = 0; k < 5; k += 1) {
    const star = document.createElement('div')
    Object.assign(star.style, { position: 'absolute', left: '50%', top: '24%', width: '4.2vmin', height: '4.2vmin', marginLeft: '-2.1vmin', marginTop: '-2.1vmin' })
    star.innerHTML = `<svg viewBox="0 0 24 24" style="width:100%;height:100%"><path d="${STAR_PATH}" fill="#ffe36a" stroke="#a8620a" stroke-width="1.2"/></svg>`
    const frames: Keyframe[] = []
    for (let i = 0; i <= 12; i += 1) {
      const a = (k / 5 + i / 12) * Math.PI * 2
      frames.push({ transform: `translate(${(Math.cos(a) * 16).toFixed(2)}vmin, ${(Math.sin(a) * 4).toFixed(2)}vmin) scale(${(0.8 + 0.25 * Math.sin(a)).toFixed(2)})` })
    }
    if (reducedMotion) star.style.transform = frames[0]!.transform as string
    else star.animate?.(frames, { duration: 1100, iterations: 2 })
    stars.append(star)
  }
}

const BURST_LIFE = 0.42
let burstTexture: THREE.Texture | null = null
/** A drawn four-point star with a soft glow (canvas, made once). */
function getBurstTexture() {
  if (burstTexture) return burstTexture
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const g = canvas.getContext('2d')
  if (g) {
    const glow = g.createRadialGradient(32, 32, 0, 32, 32, 30)
    glow.addColorStop(0, 'rgba(255, 250, 220, 0.9)')
    glow.addColorStop(0.35, 'rgba(255, 220, 140, 0.35)')
    glow.addColorStop(1, 'rgba(255, 200, 120, 0)')
    g.fillStyle = glow
    g.fillRect(0, 0, 64, 64)
    g.fillStyle = 'rgba(255, 255, 240, 1)'
    g.beginPath()
    for (let k = 0; k < 8; k += 1) {
      const a = (k * Math.PI) / 4
      const rr = k % 2 === 0 ? 30 : 6
      g.lineTo(32 + Math.cos(a) * rr, 32 + Math.sin(a) * rr)
    }
    g.closePath()
    g.fill()
  }
  burstTexture = new THREE.CanvasTexture(canvas)
  return burstTexture
}

/** Six small stars that fly out from the hit point and fade, plus one bright flash star. */
function spawnPunchBurst(runtime: PrankRuntime, at: THREE.Vector3, time: number, size = 1) {
  const group = new THREE.Group()
  group.userData.k = size
  group.position.copy(at)
  const texture = getBurstTexture()
  for (let k = 0; k < 7; k += 1) {
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false })
    const sprite = new THREE.Sprite(material)
    const a = (k / 6) * Math.PI * 2 + 0.4
    sprite.userData.dir = k === 0 ? new THREE.Vector3() : new THREE.Vector3(Math.cos(a), Math.sin(a) * 0.8 + 0.2, Math.sin(a * 1.7) * 0.3)
    sprite.userData.size = k === 0 ? 0.28 : 0.07 + 0.03 * ((k * 37) % 3)
    sprite.renderOrder = 12
    group.add(sprite)
  }
  runtime.scene.add(group)
  runtime.bursts.push({ group, startedAt: time })
}

function updateBursts(runtime: PrankRuntime, time: number) {
  runtime.bursts = runtime.bursts.filter(burst => {
    const age = time - burst.startedAt
    if (age > BURST_LIFE) {
      burst.group.removeFromParent()
      for (const child of burst.group.children) ((child as THREE.Sprite).material as THREE.Material).dispose()
      return false
    }
    const u = age / BURST_LIFE
    const out = 1 - Math.pow(1 - u, 3)
    for (const child of burst.group.children) {
      const sprite = child as THREE.Sprite
      const dir = sprite.userData.dir as THREE.Vector3
      const size = sprite.userData.size as number
      sprite.position.copy(dir).multiplyScalar(0.22 * out)
      const flashStar = dir.lengthSq() === 0
      sprite.scale.setScalar((burst.group.userData.k as number) * size * (flashStar ? 1 + 0.6 * u : 1 - 0.5 * u))
      ;(sprite.material as THREE.SpriteMaterial).opacity = flashStar ? Math.max(0, 1 - u * 2.2) : 1 - u
    }
    return true
  })
}

function updatePunch(runtime: PrankRuntime, punch: PunchPrank, frame: PrankFrame) {
  const { time } = frame
  const elapsed = time - punch.startedAt
  const sender = frame.seats.get(punch.fromId)
  if (sender?.passedOut) {
    runtime.punches.delete(punch.id)
    if (punch.fromHero) runtime.heroPunch = null
    return
  }
  const walkSeconds = ensurePunchWalk(punch, frame.seats)?.seconds ?? 0
  if (elapsed > PUNCH_TOTAL_SECONDS + 2 * walkSeconds) {
    runtime.punches.delete(punch.id)
    return
  }
  if (!punch.impacted && elapsed >= getPunchImpactAt(walkSeconds)) {
    punch.impacted = true
    countOnHost(runtime, 'popsPunch')
    // Only the punched player gets a hit flash and a short dazed vignette. No camera
    // shake or kick at all (the owner gets motion sick): the hit is drawn, not felt.
    if (punch.toHero && !punch.fromHero) {
      addFlash(runtime, 'bonk', time, { x: 0.5, y: 0.42 }, punch.peripheral)
      if (!punch.peripheral) {
        addDazedVignette(runtime)
        addPunchImpactOverlay(runtime, getIncomingSide(runtime, frame, punch), frame.reducedMotion)
      }
    }
    // A small drawn burst at the point of contact (stars and dust, no emoji).
    if (!punch.toHero) {
      const target = frame.seats.get(punch.targetId)
      if (target && sender) {
        headWorld(target, scratch, 0.02)
        headWorld(sender, scratchB, 0.02)
        scratchB.sub(scratch).setY(0).normalize()
        scratch.addScaledVector(scratchB, 0.12)
        spawnPunchBurst(runtime, scratch, time)
      }
    }
  }
}

function updatePops(runtime: PrankRuntime, frame: PrankFrame) {
  runtime.pops = runtime.pops.filter(pop => {
    const age = frame.time - pop.startedAt
    if (age > pop.life) {
      pop.element.remove()
      return false
    }
    let x = -999
    let y = -999
    if (pop.screen) {
      x = pop.screen.x * frame.width
      y = pop.screen.y * frame.height
    } else {
      const world = pop.seatId ? headWorld(frame.seats.get(pop.seatId), scratch, 0.66) : pop.world
      if (world) {
        const screen = project(runtime, world, frame.width, frame.height)
        if (screen.visible) {
          x = screen.x
          y = screen.y
        }
      }
    }
    pop.element.style.setProperty('--pop-x', `${x.toFixed(1)}px`)
    pop.element.style.setProperty('--pop-y', `${y.toFixed(1)}px`)
    return true
  })
  runtime.flashes = runtime.flashes.filter(flash => {
    if (frame.time < flash.removeAt) return true
    flash.element.remove()
    return false
  })
}

const GLARE_MAX_YAW = 0.2
const GLARE_MAX_PITCH = 0.08
const GLARE_DELAY = 0.18
const GLARE_IN = 0.3
const GLARE_HOLD = 0.5
const GLARE_OUT = 0.45
const GLARE_CANCEL = 0.3

/**
 * Glare after a chip hit: once the head has snapped back, glance toward the
 * thrower (easeOutCubic), hold briefly, ease back (easeInOutSine). Letting go
 * early, over GLARE_CANCEL, as soon as it is the hero's turn to act.
 */
function getGlareAmount(glare: PrankRuntime['glare'], time: number, heroActing: boolean) {
  const since = time - glare.startedAt - GLARE_DELAY
  let amount = 0
  if (since >= 0 && since <= GLARE_IN + GLARE_HOLD + GLARE_OUT) {
    if (since < GLARE_IN) amount = 1 - Math.pow(1 - since / GLARE_IN, 3)
    else if (since < GLARE_IN + GLARE_HOLD) amount = 1
    else amount = 0.5 * (1 + Math.cos(Math.PI * (since - GLARE_IN - GLARE_HOLD) / GLARE_OUT))
  }
  if (heroActing && amount > 0 && glare.cancelledAt === undefined) {
    glare.cancelledAt = time
    glare.cancelFrom = amount
  }
  if (glare.cancelledAt !== undefined) {
    const u = (time - glare.cancelledAt) / GLARE_CANCEL
    amount = u >= 1 ? 0 : Math.min(amount, (glare.cancelFrom ?? 1) * 0.5 * (1 + Math.cos(Math.PI * Math.max(0, u))))
  }
  return amount
}

/** Advances every prank; returns the camera kick for this frame. */
export function updatePranks(runtime: PrankRuntime, frame: PrankFrame): PrankCameraKick {
  for (const shot of Array.from(runtime.shots.values())) updateShot(runtime, shot, frame)
  for (const flick of Array.from(runtime.flicks.values())) updateFlick(runtime, flick, frame)
  runtime.lastTime = frame.time
  if (!runtime.burstWarmed) {
    // Draw one invisible-small burst at load so its texture and shader are ready before the first hit.
    runtime.burstWarmed = true
    runtime.camera.getWorldDirection(scratch)
    scratch.multiplyScalar(2).add(runtime.camera.getWorldPosition(scratchB))
    spawnPunchBurst(runtime, scratch, frame.time, 0.0001)
  }
  for (const punch of Array.from(runtime.punches.values())) updatePunch(runtime, punch, frame)
  updateBursts(runtime, frame.time)
  updatePops(runtime, frame)
  const renderHeight = frame.height * (typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 1.35))
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(runtime.camera.fov / 2))
  const headTilt = updateFirstPersonShot(runtime, frame.time, frame.heroColors, renderHeight, tanHalf)
  updateFirstPersonPunch(runtime, frame, renderHeight, tanHalf)
  updateIncomingPunch(runtime, frame)
  if (frame.reducedMotion) return headTilt > 0 ? { ...NO_KICK, headTilt } : NO_KICK
  const glareEase = getGlareAmount(runtime.glare, frame.time, Boolean(frame.heroActing))
  const glareYaw = runtime.glare.yaw * glareEase
  const glarePitch = runtime.glare.pitch * glareEase
  const shake = runtime.shake
  const since = frame.time - shake.startedAt
  if (since < 0 || since > shake.duration) {
    if (glareEase > 0) return { headTilt, pitch: glarePitch, yaw: glareYaw, roll: 0 }
    return headTilt > 0 ? { ...NO_KICK, headTilt } : NO_KICK
  }
  const decay = Math.pow(1 - since / shake.duration, 2) * shake.strength
  // A hit snaps the head back (pitch up) before the wobble settles.
  const snap = since < 0.35 ? Math.sin((since / 0.35) * Math.PI) * 0.09 * Math.min(1, shake.strength) : 0
  return {
    headTilt,
    pitch: Math.sin(since * 57) * 0.022 * decay + 0.02 * decay + snap + glarePitch,
    yaw: Math.sin(since * 43 + 1.3) * 0.016 * decay + glareYaw,
    roll: Math.sin(since * 38 + 0.5) * 0.02 * decay,
  }
}

export function disposePrankRuntime(runtime: PrankRuntime) {
  for (const shot of runtime.shots.values()) removeShotGlass(shot.glass)
  for (const flick of runtime.flicks.values()) flick.chip.removeFromParent()
  runtime.shots.clear()
  runtime.flicks.clear()
  runtime.punches.clear()
  for (const burst of runtime.bursts) burst.group.removeFromParent()
  runtime.bursts = []
  runtime.heroPunch = null
  runtime.pops.forEach(pop => pop.element.remove())
  runtime.flashes.forEach(flash => flash.element.remove())
  runtime.pops = []
  runtime.flashes = []
  runtime.glassMaterials.forEach(material => material.dispose())
  runtime.glassGeometries.forEach(geometry => geometry.dispose())
  const fp = runtime.firstPerson
  disposeGripHand(fp.grip)
  fp.grip = null
  fp.materials.forEach(material => material.dispose())
  fp.geometries.forEach(geometry => geometry.dispose())
  fp.root.removeFromParent()
  const fpPunch = runtime.firstPersonPunch
  disposePunchFist(fpPunch.fist)
  fpPunch.fist = null
  fpPunch.root.removeFromParent()
  disposePunchFist(runtime.incomingPunch.fist)
  runtime.incomingPunch.fist = null
  runtime.incomingPunch.root.removeFromParent()
}
