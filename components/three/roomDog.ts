import * as THREE from 'three'
import { markFarDetail } from './drawBudget'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { DOG_MODEL_SCALE, DOG_STEP_CYCLE, loadRoomDogModel, poseRoomDogModel, type RoomDogModel } from './roomDogModel'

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
 * The dog is a realistic labrador model (roomDogModel.ts: "Labrador Dog" by
 * kenchoo, CC-BY 4.0), posed from its bones every frame by the brain below:
 * paws placed first, legs reach them by two-bone IK, so paws do not slide
 * while it stands up or lies down. Here: where it lies, when it gets up, the
 * bed and the soft shadows. No lights, no cast shadows, no camera motion.
 * The behaviour is a pure function of the room clock, so it can be tested
 * and captured frame by frame.
 */

// ---------------------------------------------------------------------------
// Placement (world units; one unit is about 0.37 m)

const FLOOR_Y = -2
/**
 * The bed: mattress on two pallets against the right wall. A thick old
 * mattress (about 25 cm): from the seat the table's far rail cuts across the
 * bed, and the extra height lifts the lying dog's back and head clear of it.
 */
export const DOG_BED = { x: 10.7, z: -5.85, width: 3.2, length: 5.1, palletLayer: 0.37, mattress: 0.68, blanket: 0.06 } as const
/** Height of the surface the dog stands on. */
export const DOG_GROUND_Y = FLOOR_Y + DOG_BED.palletLayer * 2 + DOG_BED.mattress + DOG_BED.blanket
/** Where the dog lies at first (facing +z, toward the hero's end of the room). */
export const DOG_START = { x: 10.81, z: -6.35, yaw: 0 } as const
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
export const DOG_CIRCLE_RADIUS = 0.34
/** One full circle (about 0.93 m of steps): it lies down again where it started, in view of the hero seat. */
export const DOG_CIRCLE_TURNS = 1
export const DOG_ROUTINE = { up: 1.4, pause: 0.4, move: 4.6, settle: 0.3, down: 1.5 } as const
export const DOG_ROUTINE_SECONDS = DOG_ROUTINE.up + DOG_ROUTINE.pause + DOG_ROUTINE.move + DOG_ROUTINE.settle + DOG_ROUTINE.down
/** Slow breathing while lying, seconds per breath. */
export const DOG_BREATH_SECONDS = 3.6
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
  out.phase = (s / DOG_STEP_CYCLE) * Math.PI * 2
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
// The bed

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
      if (name !== 'position' && name !== 'normal' && name !== 'color' && name !== 'uv') next.deleteAttribute(name)
    }
    return next
  })
  const geometry = mergeGeometries(flat, false)
  flat.forEach(part => part.dispose())
  if (!geometry) throw new Error('room dog: geometry merge failed')
  return geometry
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
  brain: DogBrain
  /** The labrador (roomDogModel.ts), null until its GLB is in. */
  model: RoomDogModel | null
  shadow: THREE.Mesh
  shadowMaterial: THREE.MeshBasicMaterial
  disposables: Array<{ dispose: () => void }>
  /** Set once the model failed to load: the bed stays, with no dog on it. */
  failed: boolean
  /** Fade-in after the reveal: room time it started (null = not started), done once past DOG_FADE_SECONDS. */
  fade: { start: number | null; done: boolean; base: DogMaterialBase[] } | null
}

/** A dog material's lit values, so the fade-in can scale them up from dark (uniforms only: no new shader). */
interface DogMaterialBase {
  material: THREE.MeshPhysicalMaterial
  color: THREE.Color
  sheenColor: THREE.Color
  specularIntensity: number
  envMapIntensity: number
}

/** The dog comes up out of the dark corner over this long once it is in. */
const DOG_FADE_SECONDS = 0.8

export interface RoomDogOptions {
  /**
   * Hands the loaded dog to the room's shader warm-up (DesktopPokerRoom3D's
   * `shaders`): `reveal` is called once its programs are linked. Without
   * one, the dog shows as soon as it is in.
   */
  link?: (root: THREE.Object3D, reveal: () => void) => void
  /** GLB to load (tests). */
  url?: string
  /** Dev and tests: skip the download (the dog never appears). */
  load?: boolean
}

/**
 * The bed and its shadows now, the dog once its GLB has loaded (about 0.6 MB).
 * Nothing stands in for the dog while it loads; if it fails, the bed stays
 * empty. The room's first frame does not wait for it (on a slow link that
 * megabyte would hold the whole room): it fades in from the dark once loaded
 * and linked.
 */
export function createRoomDog(options: RoomDogOptions = {}): RoomDog {
  const group = new THREE.Group()
  group.name = 'room-dog-set'
  const disposables: Array<{ dispose: () => void }> = []

  const bedGeometry = createDogBedGeometry()
  const bedMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 })
  bedMaterial.name = 'room-dog-bed'
  const bed = new THREE.Mesh(bedGeometry, bedMaterial)
  bed.name = 'room-dog-bed'
  bed.receiveShadow = true
  bed.matrixAutoUpdate = false
  group.add(bed)
  disposables.push(bedGeometry, bedMaterial)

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
  // Low tiers: the blob shades under the bed and the dog are far detail (see drawBudget).
  markFarDetail(under)
  // The dog's own soft shadow on the blanket: hidden until the dog is in.
  const shadow = new THREE.Mesh(plane, shadowMaterial)
  shadow.position.y = DOG_GROUND_Y + 0.008
  shadow.renderOrder = 1
  shadow.visible = false
  group.add(shadow)
  markFarDetail(shadow)

  const dog: RoomDog = { group, brain: new DogBrain(), model: null, shadow, shadowMaterial, disposables, failed: false, fade: null }
  updateRoomDog(dog, 0, true)
  if (options.load !== false) loadDog(dog, options)
  return dog
}

function loadDog(dog: RoomDog, options: RoomDogOptions) {
  let disposed = false
  dog.disposables.push({ dispose: () => { disposed = true } })
  loadRoomDogModel(options.url)
    .then(model => {
      if (disposed) {
        model.dispose()
        return
      }
      dog.model = model
      dog.disposables.push(model)
      model.root.visible = false
      model.root.position.y = DOG_GROUND_Y
      dog.group.add(model.root)
      placeModel(model, dog.brain.pose, 0, true)
      const reveal = () => {
        if (disposed) return
        dog.fade = {
          start: null,
          done: false,
          base: model.materials.map(material => ({
            material,
            color: material.color.clone(),
            sheenColor: material.sheenColor.clone(),
            specularIntensity: material.specularIntensity,
            envMapIntensity: material.envMapIntensity,
          })),
        }
        applyDogFade(dog, 0)
        model.root.visible = true
        dog.shadow.visible = true
      }
      if (options.link) {
        // Hidden objects still link (the warm-up shows them for its compile).
        options.link(model.root, reveal)
      } else {
        reveal()
      }
    })
    .catch(error => {
      if (disposed) return
      dog.failed = true
      console.warn('Room dog: model failed to load; the bed stays empty.', error)
    })
}

/** 0 = dark, 1 = as tuned. At 1 the exact tuned values are restored. */
function applyDogFade(dog: RoomDog, amount: number) {
  for (const base of dog.fade?.base ?? []) {
    base.material.color.copy(base.color).multiplyScalar(amount)
    base.material.sheenColor.copy(base.sheenColor).multiplyScalar(amount)
    base.material.specularIntensity = base.specularIntensity * amount
    base.material.envMapIntensity = base.envMapIntensity * amount
  }
}

/** Call once per frame with the room clock. Under reduced motion the dog only breathes. */
export function updateRoomDog(dog: RoomDog, time: number, reducedMotion: boolean) {
  const pose = dog.brain.update(time, reducedMotion)
  const stand = Math.min(pose.front, pose.rear)
  dog.shadow.position.x = pose.x
  dog.shadow.position.z = pose.z
  dog.shadow.rotation.y = pose.heading
  dog.shadow.scale.set(lerp(1.7, 1.25, stand) * DOG_SHADOW_SCALE, 1, lerp(3.0, 2.5, stand) * DOG_SHADOW_SCALE)
  let fade = 1
  if (dog.fade && !dog.fade.done) {
    dog.fade.start ??= time
    fade = Math.min(1, Math.max(0, (time - dog.fade.start) / DOG_FADE_SECONDS))
    fade = fade * fade * (3 - 2 * fade)
    applyDogFade(dog, fade)
    if (fade >= 1) dog.fade.done = true
  }
  dog.shadowMaterial.opacity = lerp(0.5, 0.3, stand) * fade
  if (dog.model) placeModel(dog.model, pose, time, reducedMotion)
}

function placeModel(model: RoomDogModel, pose: DogWorldPose, time: number, reducedMotion: boolean) {
  model.root.position.x = pose.x
  model.root.position.z = pose.z
  model.root.rotation.y = pose.heading
  poseRoomDogModel(model, pose, time, reducedMotion)
}

/** The blob shadow was sized for the old dog (scale 0.9 of its own units); match the labrador. */
const DOG_SHADOW_SCALE = DOG_MODEL_SCALE / 0.62

export function disposeRoomDog(dog: RoomDog) {
  dog.group.removeFromParent()
  dog.disposables.forEach(item => item.dispose())
  dog.disposables.length = 0
  dog.model = null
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
