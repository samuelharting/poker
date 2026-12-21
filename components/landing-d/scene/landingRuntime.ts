/**
 * The landing hero: the game's basement back room, rebuilt from the game's own
 * exported modules (theme, lighting, table, chairs, TV, chips, cards) plus the
 * landing's dressing (back bar, sconces, posters, haze) and its title: HOME
 * GAME in real neon tubes, centred high on the back wall. The table is framed
 * whole and centred; every chair is in frame and an open one can be clicked to
 * join (seats / onSeatClick), with small name tags over taken seats.
 *
 * Nothing here imports DesktopPokerRoom3D (that would pull the whole room into
 * the landing chunk). The basement look comes from applyTableTheme('basement')
 * running against a small shell built here with the names the theme layer
 * looks for. The landing drops the theme's bare bulb (it hung in front of the
 * title) and its old off-centre sign.
 *
 * Load: the reflections bake once the scene is built (before the room's own
 * links, so the bake never waits behind them), every program then starts
 * linking, and the frame loop waits (without blocking) for paints, links and
 * uploads before the first draw.
 *
 * Motion: a slow, damped camera parallax toward the pointer (a few centimetres,
 * fixed look-at, never roll or shake), a very slow idle drift, the neon's
 * power-on, the TV, and a gentle peek on hovered hole cards. Reduced motion
 * freezes all of it and draws only when something must be redrawn.
 */
import * as THREE from 'three'
import {
  applyEnvironmentLighting,
  applyRenderProfile,
  createPostFx,
  createStageLights,
  setKeyShadowQuality,
  type EnvironmentLibrary,
  type PostFx,
  type RenderQuality,
} from '@/components/three/sceneLighting'
import { applyTableTheme, disposeTableTheme, getThemeBloomScale, setThemeQuality, type ThemeHost } from '@/components/three/themeApply'
import { createStylizedChair, createStylizedTable, FELT_TOP_Y } from '@/components/three/tableArt'
import { TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'
import { BULB_PART_NAMES, createLightCone, disposeLightCone } from '@/components/three/sceneEffects'
import { collectTextures, ProgramGate, uploadTextures } from '@/components/three/shaderWarmup'
import { beginDeferredTexturePaint, endDeferredTexturePaint, flushTexturePaints, pendingTexturePaints } from '@/components/three/texturePaintQueue'
import { setPbrWorkerBaker } from '@/components/three/themeTextures'
import { bakePbrInWorker, bakeScenePixelsInWorker, prebakeBasementPbr, prebakeScenePixels } from '@/components/three/themeTextureWorkerClient'
import { disposeSceneTextures, setScenePixelBaker } from '@/components/three/sceneTextures'
import { disposeChipTextures } from '@/components/three/tableChipGeometry'
import { disposeCardTextures } from '@/components/three/cardMeshes'
import { createChipStacks, createHeroCards } from './landingProps'
import { createBackRoom, RESERVED, ROOM, SIGN_BOARD_FRONT } from '../environment'
import { createNeonSign } from '../props'
import { createLandingTv } from './landingTv'
import { createRoomLeaderboardBoard } from '@/components/three/roomLeaderboardBoard'
import { AdaptiveFrameBudget } from '@/components/three/adaptiveFrameBudget'
import { getDeviceTier, getStartRung, gpuName } from '@/components/three/deviceTier'
import { GpuFrameTimer } from '@/components/three/gpuFrameTimer'
import { applyLowTierPolish } from '@/components/three/lowTierPolish'
import { QUALITY_LADDER, findRung, rungPixelRatio, type QualityView } from '@/components/three/qualityLadder'
import { FAR_DETAIL_LAYER } from '@/components/three/drawBudget'

export interface LandingRuntimeOptions {
  reducedMotion: boolean
  onReady: () => void
  /** Seat states in the game's seat order (0 = the near seat the camera sits in, 1..7 round from the left). */
  seats?: readonly SeatState[]
  /** Called with the seat index when an open seat is clicked. No handler = no picking. */
  onSeatClick?: (seat: number) => void
  /** Player names, indexed like `seats`; a small tag shows over each taken seat that has one. */
  seatNames?: readonly (string | null)[]
}

export interface LandingRuntime {
  setReducedMotion: (reduced: boolean) => void
  setSeats: (seats: readonly SeatState[] | undefined) => void
  setOnSeatClick: (handler: ((seat: number) => void) | undefined) => void
  setSeatNames: (names: readonly (string | null)[] | undefined) => void
  dispose: () => void
}

// ---------------------------------------------------------------------------
// Framing

interface Shot {
  position: THREE.Vector3
  lookAt: THREE.Vector3
  /** Vertical lens of the full (taller) virtual image; the screen is a window into it (setViewOffset). */
  fov: number
  fullHeight: number
  offsetY: number
}

/**
 * Points the frame must hold: every chair (top of the back and the seat, a
 * little outside its seat position) and the title sign. Wide screens also hold
 * the TV on the left wall.
 */
const FRAME_POINTS: readonly THREE.Vector3[] = (() => {
  const points: THREE.Vector3[] = []
  for (let seat = 1; seat <= 7; seat += 1) {
    const [x, , z] = TABLE_SEAT_POSITIONS[seat as 1 | 2 | 3 | 4 | 5 | 6 | 7]
    const out = 1 + 1.1 / Math.hypot(x, z)
    points.push(new THREE.Vector3(x * out, 1.55, z * out), new THREE.Vector3(x * out, -0.7, z * out))
  }
  const { x, y, w, h } = RESERVED.neon
  points.push(new THREE.Vector3(x - w / 2, y + h / 2 + 0.25, ROOM.backZ), new THREE.Vector3(x + w / 2, y + h / 2 + 0.25, ROOM.backZ))
  return points
})()
/** The hero's cards: kept above the page's bottom pill (CARDS_CLEAR_PX). */
const CARD_POINT = new THREE.Vector3(0.68, FELT_TOP_Y, 2.62)
const CARDS_CLEAR_PX = 150
const TV_POINTS: readonly THREE.Vector3[] = [
  new THREE.Vector3(RESERVED.tv.x - 2.0, RESERVED.tv.y + 1.2, ROOM.backZ),
  new THREE.Vector3(RESERVED.tv.x - 2.0, RESERVED.tv.y - 1.2, ROOM.backZ),
]

const DESK_POSITION = new THREE.Vector3(0, 3.1, 8.6)
const DESK_LOOK = new THREE.Vector3(0, 1.0, -1.0)
/** Portrait phones: higher and further back, looking down over the near rail. */
const PHONE_POSITION = new THREE.Vector3(0, 7.15, 8.6)
const PHONE_LOOK = new THREE.Vector3(0, -0.6, -1.6)

const fitMatrix = new THREE.Matrix4()
const fitPoint = new THREE.Vector3()

/**
 * The whole table, centred, full width, with the title sign above: the pose
 * eases from a seat behind the near rail (landscape) to a higher view
 * (portrait). The frustum is fitted to the frame points (asymmetric
 * vertically, through a view offset), so every chair stays in frame and
 * clickable and the hole cards sit clear of the bottom pill.
 */
function getShot(width: number, height: number, out: Shot): Shot {
  const aspect = width / Math.max(1, height)
  const t = THREE.MathUtils.clamp((1.35 - aspect) / 0.85, 0, 1)
  const eased = t * t * (3 - 2 * t)
  out.position.lerpVectors(DESK_POSITION, PHONE_POSITION, eased)
  out.lookAt.lerpVectors(DESK_LOOK, PHONE_LOOK, eased)
  fitMatrix.lookAt(out.position, out.lookAt, THREE.Object3D.DEFAULT_UP).setPosition(out.position).invert()
  let maxX = 0
  let top = -Infinity
  let bottom = Infinity
  const tangent = (point: THREE.Vector3) => {
    fitPoint.copy(point).applyMatrix4(fitMatrix)
    const depth = Math.max(0.5, -fitPoint.z)
    return { x: fitPoint.x / depth, y: fitPoint.y / depth }
  }
  const visit = (point: THREE.Vector3) => {
    const { x, y } = tangent(point)
    maxX = Math.max(maxX, Math.abs(x) * 1.04)
    top = Math.max(top, y)
    bottom = Math.min(bottom, y)
  }
  FRAME_POINTS.forEach(visit)
  if (aspect > 1.2) TV_POINTS.forEach(visit)
  top += 0.02
  bottom -= 0.02
  // The cards must sit CARDS_CLEAR_PX above the bottom edge.
  const card = tangent(CARD_POINT).y
  const margin = Math.min(0.3, CARDS_CLEAR_PX / Math.max(1, height))
  bottom = Math.min(bottom, (card - margin * top) / (1 - margin))
  // Wide enough for every chair: grow the span evenly when the width needs it.
  const needed = (2 * maxX) / aspect
  if (top - bottom < needed) {
    // Tall screens: the extra goes mostly below the table (floor), keeping the sign near the top.
    const grow = needed - (top - bottom)
    top += grow * 0.4
    bottom -= grow * 0.6
  }
  const half = Math.max(Math.abs(top), Math.abs(bottom))
  const span = top - bottom
  out.fov = THREE.MathUtils.clamp(2 * THREE.MathUtils.radToDeg(Math.atan(half)), 20, 110)
  out.fullHeight = Math.max(height, Math.round((height * 2 * half) / span))
  out.offsetY = Math.round(((half - top) / (2 * half)) * out.fullHeight)
  return out
}

/** Parallax reach (world units) at full pointer deflection. Small on purpose: the owner gets motion sick. */
const PARALLAX_X = 0.14
const PARALLAX_Y = 0.06
/** Seconds for the camera to close most of the gap to the pointer target. Long = calm. */
const PARALLAX_TAU = 2.2
/** Idle drift: a very slow figure of eight, a couple of centimetres. */
const DRIFT_X = 0.025
const DRIFT_Y = 0.012
const DRIFT_PERIOD = 38

/** Which tier a weak GPU starts on (frame budget can still step it either way). */
function guessStartTier(renderer: THREE.WebGLRenderer): RenderQuality {
  const gl = renderer.getContext()
  let name = ''
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    if (info) name = String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '')
  } catch {
    // Unknown GPU: start at the top and let the frame budget decide.
  }
  if (/swiftshader|llvmpipe|software|basic render/i.test(name)) return 3
  // Weak laptops and Chromebooks (deviceTier.ts: cores, memory, GPU, platform) start low too.
  const device = getDeviceTier(gl)
  if (device >= 2) return device
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8
  if (coarse || memory <= 4 || renderer.capabilities.maxTextureSize < 8192) return 1
  return 0
}

function disposeObject(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  root.traverse(object => {
    const mesh = object as THREE.Mesh
    if (mesh.geometry) geometries.add(mesh.geometry)
    const list = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    list.forEach(material => materials.add(material))
  })
  geometries.forEach(geometry => geometry.dispose())
  materials.forEach(material => {
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture) value.dispose()
    }
    material.dispose()
  })
}

/**
 * The room shell the basement theme dresses: floor disc, back wall and two
 * side walls, with the same geometry and names the game's lounge uses, so
 * collectRoomParts finds them and paints the basement slab and paneling on.
 */
function createShell(scene: THREE.Scene) {
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(20, 64),
    new THREE.MeshStandardMaterial({ color: '#3a2a20', roughness: 0.9, metalness: 0 })
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.set(0, -2, 0)
  floor.name = 'lounge-carpet'
  floor.receiveShadow = true
  scene.add(floor)

  const panel = new THREE.MeshStandardMaterial({ color: '#5a3a26', roughness: 0.85, metalness: 0 })
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(32, 14, 0.2), panel)
  backWall.position.set(0, 5, -9.55)
  backWall.name = 'visible-back-wall'
  scene.add(backWall)

  const sidePanel = panel.clone()
  for (const x of [-12.5, 12.5]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.24, 14, 22), sidePanel)
    wall.position.set(x, 5, 0)
    // Unnamed on purpose: collectRoomParts names direct-child boxes of this size 'room-side-wall'.
    scene.add(wall)
  }
}

/** A chair round the table, with what the seat picker needs. */
interface SeatChair {
  seat: number
  group: THREE.Group
  /** Materials that take the hover glow (emissive is a uniform: no recompile). */
  glowMaterials: THREE.MeshStandardMaterial[]
  /** Picking volume in world space (cheaper than raycasting the meshes). */
  box: THREE.Box3
  /** Where the "Sit here" tag points (top of the back). */
  top: THREE.Vector3
  glow: number
}

/**
 * The seven chairs round the table (seat 0 is the camera's own seat). Open
 * seats sit pushed back and turned, as if someone just got up; taken seats are
 * tucked in square to the table.
 */
function createChairs(scene: THREE.Scene) {
  const group = new THREE.Group()
  group.name = 'landing-chairs'
  const colors = [
    ['#4b1830', '#d9b56d'], ['#1e2c46', '#c79a4d'], ['#14382f', '#e2c77e'], ['#3a2418', '#c79a4d'],
    ['#4b1830', '#e2c77e'], ['#14382f', '#d9b56d'], ['#1e2c46', '#e2c77e'],
  ] as const
  const chairs: SeatChair[] = []
  for (let seat = 1; seat <= 7; seat += 1) {
    const [upholstery, trim] = colors[seat - 1]!
    const chair = createStylizedChair(upholstery, trim)
    const glowMaterials: THREE.MeshStandardMaterial[] = []
    chair.group.traverse(object => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = true
      mesh.receiveShadow = true
      const material = mesh.material as THREE.MeshStandardMaterial
      if (material && 'emissive' in material && !glowMaterials.includes(material)) glowMaterials.push(material)
    })
    group.add(chair.group)
    chairs.push({ seat, group: chair.group, glowMaterials, box: new THREE.Box3(), top: new THREE.Vector3(), glow: 0 })
  }
  scene.add(group)
  return { group, chairs }
}

/** Puts a chair at its seat: open = pushed back and turned, taken = tucked in. */
function poseChair(chair: SeatChair, open: boolean) {
  const position = TABLE_SEAT_POSITIONS[chair.seat as 1 | 2 | 3 | 4 | 5 | 6 | 7]
  const out = open ? 0.28 : -0.05
  const scale = 1 + out / Math.max(0.001, Math.hypot(position[0], position[2]))
  chair.group.position.set(position[0] * scale, position[1], position[2] * scale)
  chair.group.rotation.y = Math.atan2(position[0], position[2]) + (open ? Math.sin(chair.seat * 2.3) * 0.16 : 0)
  chair.group.updateMatrixWorld(true)
  chair.box.setFromObject(chair.group)
  chair.top.set((chair.box.min.x + chair.box.max.x) / 2, chair.box.max.y + 0.02, (chair.box.min.z + chair.box.max.z) / 2)
}

export type SeatState = 'open' | 'taken' | 'bot'

/** Seats shown when the page passes none: a game in progress with a few gaps. */
const DECOR_SEATS: readonly SeatState[] = ['taken', 'taken', 'open', 'taken', 'taken', 'open', 'taken', 'open']

/** Hover glow on an open chair: warm, soft, well under the key light. */
const SEAT_GLOW = new THREE.Color('#ff9a4a').multiplyScalar(0.34)

/** Things over the scene that keep their own clicks (the join panel, brand, buttons). */
const UI_SELECTOR = 'button, a, input, select, textarea, label, summary, [role="button"], [role="menu"], [role="dialog"], section, form, [data-scene-ui]'

/** Longest name drawn in full; longer ones end in an ellipsis (CSS clips too, as a backstop). */
const NAME_MAX_CHARS = 14

/** A player's name over a taken seat: small, quiet, like the game's nameplates. */
function createNameTag(host: HTMLElement) {
  const tag = document.createElement('div')
  tag.style.cssText = [
    'position:absolute', 'left:0', 'top:0', 'pointer-events:none', 'display:none',
    'transform:translate(-50%,-100%)', 'padding:3px 8px', 'border-radius:6px', 'max-width:120px',
    'overflow:hidden', 'text-overflow:ellipsis', 'white-space:nowrap',
    'font:600 11px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif', 'letter-spacing:0.02em', 'color:#f3e6d0',
    'background:rgba(14,10,8,0.62)', 'border:1px solid rgba(255,214,160,0.18)', 'box-shadow:0 2px 8px rgba(0,0,0,0.3)',
  ].join(';')
  tag.setAttribute('aria-hidden', 'true')
  host.appendChild(tag)
  return tag
}

function createSeatTag(host: HTMLElement) {
  const tag = document.createElement('div')
  tag.textContent = 'Sit here'
  tag.style.cssText = [
    'position:absolute', 'left:0', 'top:0', 'pointer-events:none', 'z-index:1', 'opacity:0',
    'transform:translate(-50%,-100%)', 'padding:6px 12px', 'border-radius:999px',
    'font:600 13px/1 system-ui,-apple-system,"Segoe UI",sans-serif', 'letter-spacing:0.02em', 'color:#fff7ea',
    'background:rgba(24,16,10,0.58)', 'border:1px solid rgba(255,214,160,0.38)',
    'box-shadow:0 4px 18px rgba(0,0,0,0.35)', 'backdrop-filter:blur(6px)', '-webkit-backdrop-filter:blur(6px)',
    'white-space:nowrap', 'transition:opacity 220ms ease',
  ].join(';')
  tag.setAttribute('aria-hidden', 'true')
  host.appendChild(tag)
  return tag
}

// ---------------------------------------------------------------------------

export function createLandingRuntime(host: HTMLDivElement, options: LandingRuntimeOptions): LandingRuntime {
  let reducedMotion = options.reducedMotion
  let disposed = false

  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;outline:none'
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' })
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production'
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  // Nothing that casts a shadow moves: draw the shadow maps once (and on tier changes).
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.setClearColor('#0b0705', 1)

  // Texture bakes go off the main thread (workers) or into small queued jobs,
  // so building the scene never freezes the page.
  markLoad('renderer')
  const deferLinks = renderer.extensions.has('KHR_parallel_shader_compile')
  beginDeferredTexturePaint()
  setPbrWorkerBaker(bakePbrInWorker)
  setScenePixelBaker(bakeScenePixelsInWorker)
  // Usually already running (LandingScene starts them as its chunk loads).
  prebakeScenePixels()
  prebakeBasementPbr()

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#0b0705')
  scene.fog = new THREE.FogExp2('#0b0705', 0.02)

  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 60)
  // The room's far detail (the TV's bracket and power light) is always drawn here (see drawBudget).
  camera.layers.enable(FAR_DETAIL_LAYER)
  const shot: Shot = { position: new THREE.Vector3(), lookAt: new THREE.Vector3(), fov: 42, fullHeight: 900, offsetY: 0 }
  getShot(1600, 900, shot)
  camera.position.copy(shot.position)
  camera.lookAt(shot.lookAt)

  // Reflections: the game's basement environment, baked just before the links
  // start (see below). Until then a stand-in with the same cube-UV shape keeps
  // the theme's own compiles on the same programs.
  const envStandIn = new THREE.Texture()
  envStandIn.mapping = THREE.CubeUVReflectionMapping
  envStandIn.image = { width: 768, height: 1024 }
  scene.environment = envStandIn
  let environment: EnvironmentLibrary | null = null
  const lights = createStageLights(scene)
  createShell(scene)
  const table = createStylizedTable()
  scene.add(table.group)
  // Dressing over the game's basement: sconces, faint haze and the board for
  // the title sign. No back bar, posters or pennants (owner: the walls keep
  // only the TV, the neon, the dartboard, the fridge and the chalkboard).
  const dressing = createBackRoom({
    shell: false, couch: false, chairs: false, stools: false,
    bar: false, sconces: true, art: false, haze: true, signBoard: true,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  })
  scene.add(dressing.group)
  const seatChairs = createChairs(scene)
  const chairs = seatChairs.group

  // The title: HOME GAME in real neon tubes, centred high on the back wall on
  // its own board (the game's smaller off-centre sign is hidden behind it).
  const sign = createNeonSign({ text: 'HOME GAME', color: '#ff8a3c', letterHeight: 1, tubeRadius: 0.07, intensity: 1.55, halo: 0.22, light: false })
  const signScale = (RESERVED.neon.w * 0.78) / Math.max(0.01, sign.width)
  sign.object.scale.setScalar(Math.min(signScale, (RESERVED.neon.h * 0.6) / Math.max(0.01, sign.height)))
  sign.object.position.set(RESERVED.neon.x, RESERVED.neon.y, ROOM.backZ + SIGN_BOARD_FRONT)
  // Not 'neon-sign': the theme layer hides lounge decor by that name.
  sign.object.name = 'landing-title-neon'
  sign.object.traverse(object => {
    object.castShadow = false
    object.receiveShadow = false
  })
  scene.add(sign.object)

  // The game's TV, on and flipping channels, off to the far left of the title.
  const roomTv = createLandingTv(new THREE.Vector3(RESERVED.tv.x, RESERVED.tv.y, ROOM.backZ))
  scene.add(roomTv.group)
  // The all-time leaderboard chalkboard, right of the game's dartboard (x 7).
  const leaderboardBoard = createRoomLeaderboardBoard({ center: new THREE.Vector3(9.2, 5.2, ROOM.backZ), width: 2.3, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()) })
  scene.add(leaderboardBoard.mesh)
  const chips = createChipStacks()
  scene.add(chips.group)
  const heroCards = createHeroCards()
  scene.add(heroCards.group)

  // Seats: open chairs are pushed back and empty; taken seats are tucked in with chips in front.
  let seats: SeatState[] = []
  const heroSeatBox = new THREE.Box3(new THREE.Vector3(-1.45, FELT_TOP_Y - 0.05, 1.95), new THREE.Vector3(1.4, FELT_TOP_Y + 0.45, 2.85))
  const heroSeatTop = new THREE.Vector3(0.68, FELT_TOP_Y + 0.42, 2.3)
  const baseEmissive = new Map<THREE.MeshStandardMaterial, THREE.Color>()
  for (const chair of seatChairs.chairs) for (const material of chair.glowMaterials) baseEmissive.set(material, material.emissive.clone())
  const applySeats = (next: readonly SeatState[] | undefined) => {
    seats = Array.from({ length: 8 }, (_, index) => next?.[index] ?? DECOR_SEATS[index]!)
    for (const chair of seatChairs.chairs) poseChair(chair, seats[chair.seat] === 'open')
    // The hero's own stacks always stay: chips waiting at the near seat invite you to sit.
    chips.showSeats(new Set([0, ...seats.flatMap((state, index) => (state === 'open' ? [] : [index]))]))
    renderer.shadowMap.needsUpdate = true
  }
  applySeats(options.seats)
  // Static set: only the table, chairs and chips cast (as in the game).
  scene.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    const caster = isInside(object, table.group) || isInside(object, chairs) || object.name.startsWith('landing-chips-')
    if (!caster) mesh.castShadow = false
  })

  const cone = createLightCone(scene, new THREE.Vector3(0, 7.2, -0.35), FELT_TOP_Y, 3.6)
  // The theme host needs a cone; the landing never shows it (the game parks it on an unused layer).
  cone.mesh.traverse(object => object.layers.set(31))

  let postFx: PostFx | null = null
  try {
    postFx = createPostFx(renderer, scene, camera)
  } catch (error) {
    console.warn('Landing post effects unavailable; rendering directly.', error)
  }
  // Size every target before any shader warm-up touches them, at the size and
  // with the buffers the first frame will use: a composer target first bound
  // at another size keeps a stale depth attachment (incomplete framebuffer, black frame).
  const readView = (): QualityView => ({
    width: Math.max(1, Math.round(host.clientWidth || window.innerWidth)),
    height: Math.max(1, Math.round(host.clientHeight || window.innerHeight)),
    dpr: window.devicePixelRatio,
  })
  // The same controller as the table's room, remembering its own rung (this scene costs less).
  const guessedTier = guessStartTier(renderer)
  const frameBudget = new AdaptiveFrameBudget(0, {
    startLevel: guessedTier,
    startFine: guessedTier === 0 ? getStartRung(renderer.getContext()).fine : 0,
    view: readView(),
    device: gpuName(renderer.getContext()),
    storageKey: 'poker-night:landing-render-step',
  })
  const gpuTimer = new GpuFrameTimer(renderer.getContext())
  const startTier = frameBudget.level
  {
    const { width: w, height: h } = readView()
    const pr = rungPixelRatio(frameBudget.rung, readView())
    renderer.setPixelRatio(pr)
    renderer.setSize(w, h, false)
    postFx?.setMultisample(frameBudget.rung.msaa)
    postFx?.setAmbientOcclusionDetail(frameBudget.rung.ao)
    postFx?.setReducedBloom(startTier >= 1)
    postFx?.setEffectsEnabled(startTier < 2)
    postFx?.setAmbientOcclusion(startTier === 0)
    postFx?.setSize(w, h, pr)
  }

  const programGate = new ProgramGate(renderer)
  const themeHost: ThemeHost = {
    scene,
    renderer,
    camera,
    lights,
    feltMaterial: table.feltMaterial,
    neonMaterials: [],
    postFx,
    effects: { cone },
    disposed: false,
    theme: null,
    shaders: {
      deferred: deferLinks,
      start: root => {
        try {
          if (postFx) postFx.startCompile(root)
        } catch {
          // Compiles on first draw instead.
        }
      },
      hold: () => {},
    },
  }
  applyTableTheme(themeHost, 'basement', { chill: false })
  // Landing grade: a moodier, more photographic room than the game's (which
  // keeps faces readable): a hotter pool on the felt, darker walls and edges.
  // Applied with the render profile once the environment is baked (warmUp).
  const applyLandingLook = () => {
    renderer.toneMappingExposure = 1.22
    lights.fill.intensity = 0.3
    lights.rimLeft.intensity = 48
    lights.rimRight.intensity = 54
    lights.wash.intensity = 10
    lights.front.intensity = 7.5
  }
  // The game's own sign (off-centre, smaller) sits behind the title board: drop its tubes.
  const oldSign: THREE.Mesh[] = []
  scene.traverse(object => {
    if (object.name === 'theme-neon-sign' || object.name === 'theme-neon-glass') oldSign.push(object as THREE.Mesh)
  })
  oldSign.forEach(mesh => mesh.removeFromParent())
  // Its light on the boards belongs to the title sign here.
  const spill = themeHost.theme?.build?.neonSpill
  if (spill) {
    spill.center.value.set(RESERVED.neon.x, RESERVED.neon.y, ROOM.backZ)
    spill.halfLength.value = RESERVED.neon.w * 0.42
  }
  // The bare bulb hangs right in front of the title sign from this camera, and
  // its bloom blob sat over the words: the landing drops it (and its dust and
  // beam). The key spot above still pools light on the felt, as from a lamp
  // just out of frame.
  const bulbParts: THREE.Object3D[] = []
  scene.traverse(object => {
    if ((BULB_PART_NAMES as readonly string[]).includes(object.name) || object.name === 'theme-dust') bulbParts.push(object)
  })
  bulbParts.forEach(object => object.removeFromParent())

  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy()
  if (table.feltMaterial.map) {
    table.feltMaterial.map.anisotropy = Math.min(16, maxAnisotropy)
    table.feltMaterial.map.needsUpdate = true
  }

  // Reflections first: the bake links its own few programs synchronously, so
  // it must not queue behind the room's links (baked a frame later, it waited
  // for all of them: a second-long freeze on a cold visit).
  try {
    environment = applyEnvironmentLighting(renderer, scene, 'basement')
    applyRenderProfile('basement', renderer, environment, postFx, lights)
  } catch (error) {
    console.warn('Landing reflections unavailable.', error)
  }
  applyLandingLook()
  markLoad('environment')

  // Start every shader link now; the first frame waits (without blocking) until they finish.
  try {
    if (postFx) postFx.startCompile(scene)
    else renderer.compile(scene, camera)
  } catch {
    // Links on first draw.
  }
  markLoad('precompile')

  // ---------------------------------------------------------------------------
  // Quality

  let quality: RenderQuality = startTier
  let fine = frameBudget.fine
  let width = 1
  let height = 1
  const resize = () => {
    const view = readView()
    const w = view.width
    const h = view.height
    width = w
    height = h
    frameBudget.setView(view)
    const step = QUALITY_LADDER[findRung(quality, fine)]!
    const pixelRatio = rungPixelRatio(step, view)
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(w, h, false)
    // Every buffer switch first, then one setSize, so all attachments come out the same size.
    postFx?.setMultisample(step.msaa)
    postFx?.setAmbientOcclusionDetail(step.ao)
    postFx?.setReducedBloom(quality >= 1)
    postFx?.setEffectsEnabled(quality < 2)
    postFx?.setAmbientOcclusion(quality === 0)
    postFx?.setLensEnabled(quality === 0)
    postFx?.setSize(w, h, pixelRatio)
    applyLowTierPolish(postFx, quality)
    if (setKeyShadowQuality(lights.key, quality)) renderer.shadowMap.needsUpdate = true
    setThemeQuality(themeHost, quality)

    getShot(w, h, shot)
    camera.fov = shot.fov
    camera.aspect = w / shot.fullHeight
    camera.setViewOffset(w, shot.fullHeight, 0, shot.offsetY, w, h)
    camera.updateProjectionMatrix()
    gpuTimer.drop()
    frameBudget.settle(clock(), 0.5)
    dirty = true
  }

  // ---------------------------------------------------------------------------
  // Pointer: parallax target and card hover. The UI sits over the canvas, so
  // listen on the window and map into the host's rectangle.

  const pointer = new THREE.Vector2(0, 0)
  const pointerNdc = new THREE.Vector2(2, 2)
  let pointerInside = false
  let pointerOverUi = false
  const raycaster = new THREE.Raycaster()
  let onSeatClick = options.onSeatClick
  let hoveredSeat: number | null = null
  let pickPending = false
  let lastPickAt = Number.NEGATIVE_INFINITY
  const seatTag = createSeatTag(host)
  const nameTags = Array.from({ length: 8 }, () => createNameTag(host))
  let seatNames: readonly (string | null)[] = options.seatNames ?? []
  const nameTagAt: Array<{ x: number; y: number; on: boolean }> = nameTags.map(() => ({ x: NaN, y: NaN, on: false }))
  const applyNames = () => {
    nameTags.forEach((tag, seat) => {
      const raw = (seatNames[seat] ?? '').trim()
      const text = raw.length > NAME_MAX_CHARS ? `${raw.slice(0, NAME_MAX_CHARS - 1)}…` : raw
      if (tag.textContent !== text) tag.textContent = text
      tag.title = raw
    })
  }
  applyNames()
  const namePoint = new THREE.Vector3()
  /** Keeps each name tag over its seat (only taken seats with a name show one). */
  const updateNameTags = () => {
    nameTags.forEach((tag, seat) => {
      const on = seats[seat] !== undefined && seats[seat] !== 'open' && Boolean(tag.textContent) && readyCalled
      const state = nameTagAt[seat]!
      if (on !== state.on) {
        state.on = on
        tag.style.display = on ? 'block' : 'none'
      }
      if (!on) return
      namePoint.copy(seat === 0 ? heroSeatTop : seatChairs.chairs[seat - 1]!.top).project(camera)
      const x = Math.round(((namePoint.x + 1) / 2) * width)
      const y = Math.round(((1 - namePoint.y) / 2) * height)
      if (x === state.x && y === state.y) return
      state.x = x
      state.y = y
      tag.style.left = `${x}px`
      tag.style.top = `${y}px`
    })
  }
  if (reducedMotion) seatTag.style.transition = 'none'
  const hitPoint = new THREE.Vector3()
  const overUi = (target: EventTarget | null) => target instanceof Element && target.closest(UI_SELECTOR) !== null

  /** The open seat under a point in normalised device coordinates (null when none). */
  const pickSeat = (ndc: THREE.Vector2) => {
    raycaster.setFromCamera(ndc, camera)
    let best: number | null = null
    let bestDistance = Infinity
    const consider = (seat: number, box: THREE.Box3) => {
      if (seats[seat] !== 'open' || !raycaster.ray.intersectBox(box, hitPoint)) return
      const distance = hitPoint.distanceToSquared(raycaster.ray.origin)
      if (distance < bestDistance) {
        bestDistance = distance
        best = seat
      }
    }
    consider(0, heroSeatBox)
    for (const chair of seatChairs.chairs) consider(chair.seat, chair.box)
    return best
  }

  const toNdc = (clientX: number, clientY: number, out: THREE.Vector2) => {
    const rect = host.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return false
    const u = (clientX - rect.left) / rect.width
    const v = (clientY - rect.top) / rect.height
    out.set(u * 2 - 1, 1 - v * 2)
    return u >= 0 && u <= 1 && v >= 0 && v <= 1
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return
    pointerInside = toNdc(event.clientX, event.clientY, pointerNdc)
    pointer.set(THREE.MathUtils.clamp(pointerNdc.x, -1, 1), THREE.MathUtils.clamp(pointerNdc.y, -1, 1))
    pointerOverUi = overUi(event.target)
    if (onSeatClick) {
      pickPending = true
      dirty = true
    }
  }
  const handlePointerLeave = () => {
    pointerInside = false
    pointer.set(0, 0)
    if (onSeatClick) {
      pickPending = true
      dirty = true
    }
  }
  const clickNdc = new THREE.Vector2()
  const handleClick = (event: MouseEvent) => {
    if (!onSeatClick || !readyCalled || overUi(event.target)) return
    if (!toNdc(event.clientX, event.clientY, clickNdc)) return
    const seat = pickSeat(clickNdc)
    if (seat === null) return
    try {
      onSeatClick(seat)
    } catch (error) {
      console.error('Seat click handler failed.', error)
    }
  }
  window.addEventListener('pointermove', handlePointerMove, { passive: true })
  window.addEventListener('click', handleClick)
  document.documentElement.addEventListener('pointerleave', handlePointerLeave)

  const setHoveredSeat = (seat: number | null) => {
    if (seat === hoveredSeat) return
    hoveredSeat = seat
    document.documentElement.style.cursor = seat === null ? '' : 'pointer'
    seatTag.style.opacity = seat === null ? '0' : '1'
  }

  /** Throttled seat hover (at most 20 picks a second, only after the pointer moved). */
  const updateSeatHover = (time: number) => {
    if (!onSeatClick) {
      setHoveredSeat(null)
      return
    }
    if (pickPending && time - lastPickAt >= 0.05) {
      pickPending = false
      lastPickAt = time
      setHoveredSeat(pointerInside && !pointerOverUi && readyCalled ? pickSeat(pointerNdc) : null)
    } else if (pickPending) {
      dirty = true
    }
  }

  const tagPoint = new THREE.Vector3()
  /** Eases each chair's glow toward its hover state and keeps the tag on the hovered seat. */
  const updateSeatGlow = (delta: number) => {
    let moving = false
    for (const chair of seatChairs.chairs) {
      const target = chair.seat === hoveredSeat ? 1 : 0
      if (chair.glow === target) continue
      chair.glow = reducedMotion ? target : chair.glow + (target - chair.glow) * (1 - Math.exp(-delta / 0.16))
      if (Math.abs(chair.glow - target) < 0.004) chair.glow = target
      for (const material of chair.glowMaterials) material.emissive.copy(SEAT_GLOW).multiplyScalar(chair.glow).add(baseEmissive.get(material)!)
      moving = true
    }
    if (hoveredSeat !== null) {
      tagPoint.copy(hoveredSeat === 0 ? heroSeatTop : seatChairs.chairs[hoveredSeat - 1]!.top).project(camera)
      seatTag.style.left = `${((tagPoint.x + 1) / 2) * width}px`
      seatTag.style.top = `${((1 - tagPoint.y) / 2) * height}px`
    }
    return moving
  }

  const updateHover = () => {
    let hovered: (typeof heroCards.cards)[number] | null = null
    if (pointerInside && !reducedMotion) {
      raycaster.setFromCamera(pointerNdc, camera)
      const hit = raycaster.intersectObjects(heroCards.pickables, false)[0]
      hovered = hit ? heroCards.ownerOf.get(hit.object) ?? null : null
    }
    for (const entry of heroCards.cards) entry.hover = entry === hovered
  }

  // ---------------------------------------------------------------------------
  // Loop

  const startedAt = performance.now()
  const clock = () => (performance.now() - startedAt) / 1000
  let dirty = true
  let warm = !deferLinks
  let warmUploads: THREE.Texture[] | null = null
  let earlyUploads: THREE.Texture[] | null = null
  let uploadsMarked = false
  let readyFrames = 0
  let readyCalled = false
  let frame = 0
  let running = false
  let visible = !document.hidden
  let onScreen = true
  let lastTime = clock()
  const camOffset = new THREE.Vector2(0, 0)
  const camTarget = new THREE.Vector2(0, 0)
  const lookTarget = new THREE.Vector3()

  const warmUp = (now: number) => {
    if (warm) return true
    const linking = programGate.poll(now)
    if (pendingTexturePaints() > 0) {
      // While the bakes run, the textures already painted go up (never a blank canvas).
      if (earlyUploads === null) {
        const textures = new Set<THREE.Texture>()
        collectTextures(scene, textures)
        earlyUploads = [...textures]
      }
      uploadTextures(renderer, earlyUploads, 6, true)
      return false
    }
    if (warmUploads === null) {
      markLoad('paints-done')
      const textures = new Set<THREE.Texture>()
      collectTextures(scene, textures)
      warmUploads = [...textures]
    }
    const uploading = uploadTextures(renderer, warmUploads, 6)
    if (uploading === 0 && !uploadsMarked) {
      uploadsMarked = true
      markLoad('uploads-done')
    }
    if (linking > 0 || uploading > 0) return false
    markLoad('links-done')
    warm = true
    try {
      postFx?.precompile(false)
    } catch {
      // AO programs link on first draw.
    }
    return true
  }

  /** Power-on: two quick catches, then full. Played once after the first frame; never under reduced motion. */
  const SIGN_KEYS: ReadonlyArray<readonly [number, number]> = [[0, 0], [0.35, 0], [0.4, 0.65], [0.47, 0.06], [0.62, 0.85], [0.68, 0.25], [0.9, 1]]
  let signStartedAt: number | null = null
  let signLevel = -1
  const updateSignLevel = (time: number) => {
    let level = 1
    if (!reducedMotion) {
      if (!readyCalled) level = 0
      else {
        signStartedAt ??= time
        const t = time - signStartedAt
        for (let index = 1; index < SIGN_KEYS.length; index += 1) {
          const [t1, v1] = SIGN_KEYS[index]!
          const [t0, v0] = SIGN_KEYS[index - 1]!
          if (t < t1) {
            level = v0 + (v1 - v0) * ((t - t0) / (t1 - t0))
            break
          }
        }
      }
    }
    if (level !== signLevel) {
      signLevel = level
      sign.setLevel(level)
    }
  }

  const renderFrame = (time: number, delta: number) => {
    // Camera: damped pointer parallax plus a barely-there idle drift. Fixed look-at, no roll.
    if (reducedMotion) {
      camOffset.set(0, 0)
    } else {
      camTarget.set(pointer.x * PARALLAX_X, pointer.y * PARALLAX_Y)
      const phase = (time / DRIFT_PERIOD) * Math.PI * 2
      camTarget.x += Math.sin(phase) * DRIFT_X
      camTarget.y += Math.sin(phase * 2) * DRIFT_Y
      camOffset.lerp(camTarget, 1 - Math.exp(-delta / PARALLAX_TAU))
    }
    camera.position.set(shot.position.x + camOffset.x, shot.position.y + camOffset.y, shot.position.z)
    lookTarget.copy(shot.lookAt)
    camera.lookAt(lookTarget)
    camera.updateMatrixWorld()

    updateSignLevel(time)
    updateNameTags()
    if (roomTv.update(time, reducedMotion) && reducedMotion) dirty = true
    if (leaderboardBoard.takeChanged() && reducedMotion) dirty = true
    updateHover()
    updateSeatHover(time)
    if (updateSeatGlow(delta) && reducedMotion) dirty = true
    heroCards.update(reducedMotion ? 10 : delta)


    if (postFx && quality < 2) {
      // No depth of field: the back wall carries the title sign, and it must stay crisp.
      postFx.setFocusPull(0, 10)
      postFx.bloom.strength = 0.3 * getThemeBloomScale(themeHost)
      postFx.composer.render(delta)
    } else if (postFx) {
      postFx.composer.render(delta)
    } else {
      renderer.render(scene, camera)
    }
  }

  let lastDrawnAt = Number.NEGATIVE_INFINITY
  let lastCpuMs: number | undefined
  const tick = () => {
    if (disposed || !running) return
    frame = requestAnimationFrame(tick)
    const now = performance.now()
    const time = clock()
    if (!warmUp(now)) {
      lastTime = time
      return
    }
    if (pendingTexturePaints() > 0) flushTexturePaints()

    // Reduced motion: nothing moves, so draw only when something changed.
    if (reducedMotion && !dirty && readyCalled) return
    dirty = false
    // A machine that cannot hold about 45 fps on the last rung draws an even 30.
    if (frameBudget.capFps && now - lastDrawnAt < 1000 / 30 - 4) return
    lastDrawnAt = now
    const frameSeconds = time - lastTime
    lastTime = time

    const delta = Math.min(0.05, Math.max(0.001, frameSeconds))
    gpuTimer.begin()
    try {
      renderFrame(time, delta)
    } catch (error) {
      console.error('Landing scene frame failed.', error)
    } finally {
      gpuTimer.end()
    }
    const cpuMs = performance.now() - now
    if (readyFrames === 0 && !readyCalled) markLoad('first-frame')

    if (!readyCalled) {
      readyFrames += 1
      // Two real frames on screen (the shadow pass and the full chain have both run).
      if (readyFrames >= 2) {
        readyCalled = true
        host.dataset.sceneReady = 'true'
        frameBudget.settle(time, 2)
        try {
          options.onReady()
        } catch {
          // The page's handler must not break the scene.
        }
      }
      return
    }

    if (!reducedMotion) {
      const next = frameBudget.push(frameSeconds, time, { cpuMs: lastCpuMs, gpu: gpuTimer.take() })
      lastCpuMs = cpuMs
      if (next !== null || frameBudget.fine !== fine) {
        if (next !== null) quality = next
        fine = frameBudget.fine
        resize()
      }
    }
    host.dataset.quality = `${quality}.${fine}`
    // Under about 15 fps with nothing left to cut: the drawn room looks better than a slide show.
    if (frameBudget.hopeless) host.dataset.sceneFailed = 'true'
  }

  const updateRunning = () => {
    const should = !disposed && visible && onScreen
    if (should === running) return
    running = should
    if (running) {
      lastTime = clock()
      frameBudget.settle(lastTime, 2)
      dirty = true
      frame = requestAnimationFrame(tick)
    } else {
      cancelAnimationFrame(frame)
    }
  }

  const handleVisibility = () => {
    visible = !document.hidden
    updateRunning()
  }
  document.addEventListener('visibilitychange', handleVisibility)
  const intersection = typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(entries => {
        onScreen = entries.some(entry => entry.isIntersecting)
        updateRunning()
      })
    : null
  intersection?.observe(host)
  const resizeObserver = new ResizeObserver(() => resize())
  resizeObserver.observe(host)

  const handleContextLost = (event: Event) => {
    event.preventDefault()
    running = false
    cancelAnimationFrame(frame)
    // The page swaps in its drawn room (LandingD), never a black box.
    host.dataset.sceneFailed = 'true'
  }
  canvas.addEventListener('webglcontextlost', handleContextLost)

  resize()
  updateRunning()

  return {
    setReducedMotion(reduced) {
      if (reduced === reducedMotion) return
      reducedMotion = reduced
      seatTag.style.transition = reduced ? 'none' : 'opacity 220ms ease'
      dirty = true
    },
    setSeats(next) {
      applySeats(next)
      if (hoveredSeat !== null && seats[hoveredSeat] !== 'open') setHoveredSeat(null)
      pickPending = true
      dirty = true
    },
    setSeatNames(names) {
      seatNames = names ?? []
      applyNames()
      dirty = true
    },
    setOnSeatClick(handler) {
      onSeatClick = handler
      pickPending = true
      dirty = true
    },
    dispose() {
      if (disposed) return
      disposed = true
      running = false
      cancelAnimationFrame(frame)
      themeHost.disposed = true
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('click', handleClick)
      if (hoveredSeat !== null) document.documentElement.style.cursor = ''
      seatTag.remove()
      nameTags.forEach(tag => tag.remove())
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave)
      document.removeEventListener('visibilitychange', handleVisibility)
      canvas.removeEventListener('webglcontextlost', handleContextLost)
      intersection?.disconnect()
      resizeObserver.disconnect()
      dressing.dispose()
      sign.dispose()
      roomTv.dispose()
      leaderboardBoard.dispose()
      oldSign.forEach(mesh => disposeObject(mesh))
      chips.dispose()
      heroCards.dispose()
      disposeLightCone(cone)
      bulbParts.forEach(object => disposeObject(object))
      postFx?.dispose()
      environment?.dispose()
      envStandIn.dispose()
      disposeTableTheme(themeHost)
      disposeObject(scene)
      disposeSceneTextures()
      disposeChipTextures()
      disposeCardTextures()
      setPbrWorkerBaker(null)
      setScenePixelBaker(null)
      endDeferredTexturePaint()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}

/** Load-phase marks (performance.mark 'p3d:<name>'), as the room sets them; read by the perf probes. */
function markLoad(name: string) {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(`p3d:${name}`)
}

function isInside(object: THREE.Object3D, root: THREE.Object3D) {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node === root) return true
  return false
}
