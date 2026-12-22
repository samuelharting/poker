import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { parseGltf } from '@/components/three/gltfLoader'
import { createAvatarAssetInstanceFromTemplate, getAvatarClipSet, type AvatarAssetInstance } from '@/components/three/avatarAssetLoader'
import { getAvatarModelConfig, type RocketboxAvatarModelId } from '@/components/three/avatarModelCatalog'
import { ANIMATED_BONES, createAvatarAnimatorState, updateAvatarAnimator, type AvatarAnchors, type AvatarAnimatorInput, type AvatarPose } from '@/components/three/avatarAnimator'
import { keepFingersOut, solveAvatarArms, type ArmSolveContext } from '@/components/three/avatarBodyArms'
import { updateAvatarHands } from '@/components/three/avatarHands'
import { adaptRocketboxRig } from '@/components/three/avatarRigAdapter'
import seats from './armSeats.json'

/**
 * The room's per-seat arm pipeline (DesktopPokerRoom3D animateSeat) on the real bodies, without a
 * renderer: idle clip, animator pose, body and bone offsets, arm solve, fingers. The seat layouts
 * (armSeats.json) were read out of the running room.
 */
export const PEOPLE = ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05'] as const satisfies readonly RocketboxAvatarModelId[]
export type Person = (typeof PEOPLE)[number]
type Vec3 = [number, number, number]
export const DT = 1 / 60

const templates = new Map<Person, Parameters<typeof createAvatarAssetInstanceFromTemplate>[0]>()
const shells = new Map<Person, { chest: Shell; head: Shell }>()

async function loadGlb(file: string) {
  const buffer = readFileSync(path.resolve(__dirname, `../../public/models/avatars/${file}`))
  return parseGltf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer)
}

/** Loads the four bodies once (call in beforeAll, after stubbing what the GLB loader wants of a browser). */
export async function loadArmRigs() {
  const template = await loadGlb('business-man.glb')
  const config = getAvatarModelConfig('business_man')
  for (const person of PEOPLE) {
    const source = await loadGlb(`rocketbox/${person}.glb`)
    const { scene, animations } = adaptRocketboxRig(source.scene, template.scene, template.animations)
    const entry = { modelKey: 'business_man' as const, path: person, config, scene, animations, clips: getAvatarClipSet(animations) }
    templates.set(person, entry)
  }
}

/** A body part's outside, seen from its bone: the farthest vertex per height band and direction (seat units). */
interface Shell { low: number; step: number; radius: Float32Array; centre: Float32Array }
const BANDS = 26
const SECTORS = 24

function measureShell(asset: AvatarAssetInstance, root: THREE.Object3D, bone: THREE.Bone, names: readonly string[], low: number, high: number): Shell {
  const step = (high - low) / BANDS
  const shell: Shell = { low, step, radius: new Float32Array(BANDS * SECTORS), centre: new Float32Array(BANDS * 2) }
  const points: THREE.Vector3[][] = Array.from({ length: BANDS }, () => [])
  const frame = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const origin = bone.getWorldPosition(new THREE.Vector3()).applyMatrix4(frame)
  const wanted = new Set(names.map(name => asset.bones.get(name)).filter(Boolean))
  asset.model.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh || /hair/i.test(mesh.name)) return
    mesh.skeleton.update()
    const index = mesh.geometry.getAttribute('skinIndex')
    const weight = mesh.geometry.getAttribute('skinWeight')
    const count = mesh.geometry.getAttribute('position').count
    const v = new THREE.Vector3()
    for (let i = 0; i < count; i += 1) {
      let own = 0
      for (let k = 0; k < 4; k += 1) if (wanted.has(mesh.skeleton.bones[index.getComponent(i, k)]!)) own += weight.getComponent(i, k)
      if (own < 0.6) continue
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).applyMatrix4(frame).sub(origin)
      const band = Math.floor((v.y - low) / step)
      if (band >= 0 && band < BANDS) points[band]!.push(v.clone())
    }
  })
  for (let band = 0; band < BANDS; band += 1) {
    const own = points[band]!
    if (own.length < 6) continue
    let x = 0
    let zMin = Infinity
    let zMax = -Infinity
    for (const p of own) { x += p.x / own.length; zMin = Math.min(zMin, p.z); zMax = Math.max(zMax, p.z) }
    shell.centre[band * 2] = x
    const z = (zMin + zMax) / 2
    shell.centre[band * 2 + 1] = z
    for (const p of own) {
      const sector = Math.floor(((Math.atan2(p.z - z, p.x - x) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS
      const at = band * SECTORS + sector
      shell.radius[at] = Math.max(shell.radius[at]!, Math.hypot(p.x - x, p.z - z))
    }
  }
  return shell
}

/** How deep a point (seat space, relative to the bone, in the bone's rest orientation) is inside the shell. */
function depthIn(shell: Shell, p: THREE.Vector3) {
  const band = Math.floor((p.y - shell.low) / shell.step)
  if (band < 0 || band >= BANDS) return 0
  const dx = p.x - shell.centre[band * 2]!
  const dz = p.z - shell.centre[band * 2 + 1]!
  const sector = Math.floor(((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS
  const r = shell.radius[band * SECTORS + sector]!
  return r > 0 ? Math.max(0, r - Math.hypot(dx, dz)) : 0
}

export interface ArmFrame {
  shoulder: THREE.Vector3
  elbow: THREE.Vector3
  wrist: THREE.Vector3
  knuckles: THREE.Vector3
  /** Degrees. */
  elbowAngle: number
  /** Elbow direction round the shoulder-wrist line: 0 hangs straight down, + is out to the side (degrees); null when the arm is too straight to say. */
  swivel: number | null
  /** Hand off the forearm line (degrees). */
  bend: number
  /** Forearm roll from thumb-toward-the-upper-arm: + palm down (degrees); null when the arm is too straight. */
  roll: number | null
  /** Shoulder to wrist over arm length. */
  stretch: number
  /** How deep the forearm and hand sit inside the chest and the head (seat units). */
  inChest: number
  inHead: number
  /** How far the forearm or hand is under the top of the rail while over it. */
  inRail: number
}

export interface SeatFixture { seat: number; id: string; person: string; pos: number[]; rotY: number; scale: number; shiftZ: number; lift: number; anchors: AvatarAnchors; mouth: number[] | null }
export const SEATS = seats as unknown as readonly SeatFixture[]

export class ArmSeat {
  readonly root = new THREE.Group()
  readonly body = new THREE.Group()
  readonly asset: AvatarAssetInstance
  readonly anchors: AvatarAnchors
  readonly state
  readonly mixer: THREE.AnimationMixer
  readonly fixture: SeatFixture
  readonly shells: { chest: Shell; head: Shell }
  time = 20
  pose!: AvatarPose
  /** Laid over the animator's pose before the arm solve (the smoke break). */
  overlay: ((pose: AvatarPose) => void) | null = null
  private readonly offsets = new Map<THREE.Bone, THREE.Vector3>()
  private readonly context: ArmSolveContext
  private readonly restChest = new THREE.Quaternion()
  private readonly restHead = new THREE.Quaternion()
  private readonly rootInverse = new THREE.Matrix4()

  constructor(person: Person, seat: number, seedName = `${person}-${seat}`) {
    this.fixture = SEATS.find(entry => entry.seat === seat)!
    const f = this.fixture
    this.asset = createAvatarAssetInstanceFromTemplate(templates.get(person)!)
    this.anchors = structuredClone(f.anchors)
    this.anchors.bodyZ = 0.03 + f.shiftZ
    this.state = createAvatarAnimatorState(seedName)
    this.root.position.fromArray(f.pos)
    this.root.rotation.y = f.rotY
    this.root.scale.setScalar(f.scale)
    this.body.position.set(0, 0.12, 0.03 + f.shiftZ)
    this.body.rotation.x = -0.035
    const mount = new THREE.Group()
    mount.position.y = f.lift
    this.root.add(this.body)
    this.body.add(mount)
    mount.add(this.asset.root)
    this.mixer = new THREE.AnimationMixer(this.asset.model)
    if (this.asset.clips.idleNeutral) this.mixer.clipAction(this.asset.clips.idleNeutral, this.asset.model).play()
    this.mixer.update(0)
    this.root.updateMatrixWorld(true)
    this.measureAnchors()
    const chest = this.bone('Chest')
    const head = this.bone('Head')
    let own = shells.get(person)
    if (!own) {
      own = {
        chest: measureShell(this.asset, this.root, chest, ['Chest', 'Torso', 'Abdomen', 'Hips', 'Body'], -0.75, 0.42),
        head: measureShell(this.asset, this.root, head, ['Head'], -0.06, 0.6),
      }
      shells.set(person, own)
    }
    this.shells = own
    this.rootInverse.copy(this.root.matrixWorld).invert()
    this.quaternionInSeat(chest, this.restChest).invert()
    this.quaternionInSeat(head, this.restHead).invert()
    this.context = {
      root: this.root, bones: this.asset.bones, anchors: this.anchors, model: this.asset.model, body: this.body, cardsVisible: true,
      applyOffset: (bone, x, y, z) => this.offset(bone, x, y, z),
    }
  }

  bone(name: string) { return this.asset.bones.get(name)! }

  private quaternionInSeat(bone: THREE.Object3D, out: THREE.Quaternion) {
    return bone.getWorldQuaternion(out).premultiply(this.root.getWorldQuaternion(new THREE.Quaternion()).invert())
  }

  private measureAnchors() {
    const local = (name: string, forward: number, up: number): Vec3 => {
      const p = this.root.worldToLocal(this.bone(name).getWorldPosition(new THREE.Vector3()))
      return [p.x, p.y + up, p.z - forward]
    }
    this.anchors.chest = local('Chest', 0.2, 0.05)
    this.anchors.chin = local('Head', 0.26, 0.02)
    this.anchors.shoulderR = local('UpperArmR', 0, 0)
    this.anchors.shoulderL = local('UpperArmL', 0, 0)
  }

  private offset(bone: THREE.Bone | undefined, x: number, y: number, z: number) {
    if (!bone) return
    bone.rotation.set(bone.rotation.x + x, bone.rotation.y + y, bone.rotation.z + z)
    const own = this.offsets.get(bone) ?? new THREE.Vector3()
    own.x += x; own.y += y; own.z += z
    this.offsets.set(bone, own)
  }

  step(overrides: Partial<AvatarAnimatorInput> = {}, flipTarget: Vec3 | null = null, dt = DT) {
    this.time += dt
    const pose = updateAvatarAnimator(this.state, {
      time: this.time, delta: dt, reducedMotion: false, acting: false, folded: false, winner: false, loser: false, hasCards: true,
      cue: 'ready', cueElapsedMs: 0, cueActive: false, actionKey: 'x', playerId: this.fixture.id, wagerIntensity: 0.4, lookYaw: 0, lookPitch: -0.035,
      tableHeat: 0, idleTell: 'calm', celebration: 'victory', realistic: true, stackHeight: 0.12 / this.fixture.scale, anchors: this.anchors, ...overrides,
    })
    this.overlay?.(pose)
    this.pose = pose
    this.body.position.set(pose.bodyPosition[0], 0.12 + pose.bodyPosition[1], 0.03 + this.fixture.shiftZ + pose.bodyPosition[2])
    this.body.rotation.set(-0.035 + pose.bodyRotation[0], pose.bodyRotation[1], pose.bodyRotation[2])
    for (const [bone, own] of this.offsets) bone.rotation.set(bone.rotation.x - own.x, bone.rotation.y - own.y, bone.rotation.z - own.z)
    this.offsets.clear()
    this.mixer.update(dt)
    for (const name of ANIMATED_BONES) this.offset(this.asset.bones.get(name), ...pose.bones[name])
    this.root.updateMatrixWorld(true)
    this.context.cardsVisible = overrides.hasCards !== false
    solveAvatarArms(this.context, pose, { flipTarget, delta: dt })
    updateAvatarHands(this.state.hands, this.asset.bones, pose.handShapeR, pose.handShapeL, { time: this.time, delta: dt, reducedMotion: false, seed: this.state.seed })
    this.root.updateMatrixWorld(true)
    keepFingersOut(this.context, pose, dt)
    return pose
  }

  /** A bone in seat space. */
  at(name: string) {
    return this.bone(name).getWorldPosition(new THREE.Vector3()).applyMatrix4(this.rootInverse)
  }

  measure(side: 'R' | 'L'): ArmFrame {
    this.rootInverse.copy(this.root.matrixWorld).invert()
    const out = side === 'R' ? 1 : -1
    const shoulder = this.at(`UpperArm${side}`)
    const elbow = this.at(`LowerArm${side}`)
    const wrist = this.at(`Wrist${side}`)
    const knuckles = this.at(`Middle2${side}`)
    const index = this.at(`Index2${side}`)
    const pinky = this.at(`Pinky2${side}`)
    const upper = shoulder.clone().sub(elbow)
    const fore = wrist.clone().sub(elbow)
    const hand = knuckles.clone().sub(wrist)
    const deg = THREE.MathUtils.radToDeg
    const elbowAngle = deg(upper.angleTo(fore))
    const line = wrist.clone().sub(shoulder).normalize()
    const flat = (v: THREE.Vector3, axis: THREE.Vector3) => v.addScaledVector(axis, -v.dot(axis))
    let swivel: number | null = null
    let roll: number | null = null
    if (elbowAngle < 155) {
      const bendDir = flat(elbow.clone().sub(shoulder), line)
      // "Down" across the arm line; for a hanging arm that vanishes, so lean the reference back a little.
      const down = flat(new THREE.Vector3(0, -1, 0.35), line).normalize()
      const side_ = new THREE.Vector3().crossVectors(line, down)
      if (side_.x * out < 0) side_.negate()
      swivel = deg(Math.atan2(bendDir.dot(side_), bendDir.dot(down)))
      const along = fore.clone().normalize()
      const thumb = flat(index.clone().sub(pinky), along).normalize()
      const reference = flat(upper.clone(), along).normalize()
      const cross = new THREE.Vector3().crossVectors(along, reference)
      roll = deg(Math.atan2(thumb.dot(cross), thumb.dot(reference))) * out
    }
    // Forearm and hand against the chest, the head and the rail (from a third of the way down the forearm).
    let inChest = 0
    let inHead = 0
    let inRail = 0
    const chest = this.at('Chest')
    const head = this.at('Head')
    const chestQ = this.quaternionInSeat(this.bone('Chest'), new THREE.Quaternion()).multiply(this.restChest).invert()
    const headQ = this.quaternionInSeat(this.bone('Head'), new THREE.Quaternion()).multiply(this.restHead).invert()
    const rail = this.anchors.railR
    for (let i = 0; i <= 8; i += 1) {
      const p = i <= 5 ? elbow.clone().lerp(wrist, 0.3 + 0.14 * i) : wrist.clone().lerp(knuckles, (i - 5) / 3)
      inChest = Math.max(inChest, depthIn(this.shells.chest, p.clone().sub(chest).applyQuaternion(chestQ)))
      inHead = Math.max(inHead, depthIn(this.shells.head, p.clone().sub(head).applyQuaternion(headQ)))
      if (p.z < rail[2] + 0.02 && p.z > rail[2] - 0.22) inRail = Math.max(inRail, rail[1] - 0.1 - p.y)
    }
    return { shoulder, elbow, wrist, knuckles, elbowAngle, swivel, bend: deg(hand.angleTo(fore)), roll, stretch: shoulder.distanceTo(wrist) / (upper.length() + fore.length()), inChest, inHead, inRail }
  }
}

export interface ArmReport {
  frames: number
  /** Worst elbow swivel speed (deg/s), worst wrist speed (units/s) and its jerkiest frame (units/s^2). */
  swivelRate: number
  /** Worst elbow speed (units/s). */
  elbowSpeed: number
  speed: number
  accel: number
  bend: number
  roll: [number, number]
  swivel: [number, number]
  stretch: number
  inChest: number
  inHead: number
  inRail: number
  minElbow: number
  /** Time (s) and side of each worst value. */
  when: Record<string, string>
}

export class ArmRecorder {
  readonly report: ArmReport = { frames: 0, swivelRate: 0, elbowSpeed: 0, speed: 0, accel: 0, bend: 0, roll: [180, -180], swivel: [180, -180], stretch: 0, inChest: 0, inHead: 0, inRail: 0, minElbow: 180, when: {} }
  private last: Partial<Record<'R' | 'L', [ArmFrame, ArmFrame | null]>> = {}
  constructor(private readonly seat: ArmSeat) {}
  add(t: number, sides: ReadonlyArray<'R' | 'L'> = ['R', 'L']) {
    const r = this.report
    r.frames += 1
    for (const side of sides) {
      const now = this.seat.measure(side)
      const worst = (key: keyof ArmReport, value: number) => {
        if (value > (r[key] as number)) { (r[key] as number) = value; r.when[key] = `${side}@${t.toFixed(2)}` }
      }
      worst('bend', now.bend); worst('stretch', now.stretch); worst('inChest', now.inChest); worst('inHead', now.inHead); worst('inRail', now.inRail)
      if (now.elbowAngle < r.minElbow) { r.minElbow = now.elbowAngle; r.when.minElbow = `${side}@${t.toFixed(2)}` }
      for (const key of ['roll', 'swivel'] as const) {
        const value = now[key]
        if (value === null) continue
        if (value < r[key][0]) { r[key][0] = value; r.when[`${key}-`] = `${side}@${t.toFixed(2)}` }
        if (value > r[key][1]) { r[key][1] = value; r.when[`${key}+`] = `${side}@${t.toFixed(2)}` }
      }
      const before = this.last[side]
      if (before) {
        const [a, b] = before
        worst('elbowSpeed', now.elbow.distanceTo(a.elbow) / DT)
        worst('speed', now.wrist.distanceTo(a.wrist) / DT)
        if (b) worst('accel', now.wrist.clone().addScaledVector(a.wrist, -2).add(b.wrist).length() / (DT * DT))
        if (now.swivel !== null && a.swivel !== null && now.elbowAngle < 150) {
          let d = Math.abs(now.swivel - a.swivel)
          if (d > 180) d = 360 - d
          worst('swivelRate', d / DT)
        }
      }
      this.last[side] = [now, before ? before[0] : null]
    }
  }
}

/** A body's lips in its head bone's space (from the room: the face rig's own measurement). */
export function mouthOf(person: Person) {
  const own = SEATS.find(entry => entry.person === person)?.mouth
  return own ? new THREE.Vector3().fromArray(own) : null
}
