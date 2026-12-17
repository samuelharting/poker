import * as THREE from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import { shareClonedSkeletons } from './avatarAssetLoader'
import { createGltfLoader, loadGltf } from './gltfLoader'
import {
  AVATAR_INDIRECT_FILL,
  AVATAR_RECEIVE_SHADOWS,
  AVATAR_SKIN_WRAP_GLSL,
  applyAvatarLightingPatch,
  applyAvatarSurfaceLook,
  setAvatarSurfaceRole,
} from './avatarStyle'
// Head / body: applyAvatarLightingPatch with a per-pixel skin mask; hair: the
// players' shared program (setAvatarSurfaceRole 'hair' + applyAvatarSurfaceLook).

/**
 * Lady Luck's realistic body: a Microsoft Rocketbox avatar (MIT) converted to
 * GLB (scripts/convert-rocketbox.mjs), skinned to a 3ds Max Biped skeleton
 * ("Bip01_*" after three's name sanitising) with ARKit-style facial morph
 * targets on the Head and Hair meshes (the Hair mesh also carries the lashes
 * and brows, so every face morph is written to both).
 *
 * The procedural rig in companion3D.ts stays the animation brain. Each frame
 * it hands this module a CompanionBodyFrame (its hips / torso / head rotations,
 * arm IK targets in world space, face channels) and this module poses the real
 * bones in world space:
 *  - spine / neck / head: the brain's rotations are model-axis deltas on the
 *    bind pose (never Euler on Biped bone axes), spread over Spine..Spine2 and
 *    Neck/Head, plus a look-at layer (camera, owner, owner's cards) with limits;
 *  - Biped quirks handled: the thighs hang off Bip01_Spine and the clavicles off
 *    Bip01_Neck, so both are re-pinned to the pelvis / Spine2 frame every frame;
 *  - arms and legs: analytic two-bone IK with full bases (bone +X along the
 *    limb, hinge = bone Z, flexion = child toward bone -Y; verified on the file);
 *  - feet: planted in world space with small re-steps when she turns or moves;
 *  - hands: wrist from the brain, palm up under the tray, finger curl (+Z).
 *
 * Verified against female-party-01.glb (see tests/companion-rig.test.ts):
 * unit bone scales, bind pose = rest, feet on y = 0, +Y up, +Z forward,
 * her left = +X = "Left" morphs = Bip01_L_*.
 */

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

export const COMPANION_BODY_MODELS = {
  /**
   * Her own outfit variant of Female_Party_01 (scripts/build-lady-luck.mjs): red
   * satin top, black satin hot pants with a gold "LUCKY" waistband, sheer black
   * stockings, black patent boots, red lips, winged liner, gold hoops.
   */
  primary: '/models/avatars/rocketbox/lady-luck.glb',
  /** The stock look: curly blonde, white camisole, denim shorts, white boots. */
  original: '/models/avatars/rocketbox/female-party-01.glb',
  /** Spare look (same skeleton and morph set). */
  spare: '/models/avatars/rocketbox/female-party-02.glb',
} as const

export const COMPANION_BODY_TUNING = {
  /** Crown height in companion model units (the old toon model's space; matches seated players). */
  height: 2.55,
  /** Metres the pelvis sits below rest: her legs are ~99.6% extended in the bind pose, this gives the knees slack. */
  pelvisDrop: 0.03,
  /** Cumulative share of the brain's torso rotation on Bip01_Spine, Spine1, Spine2. */
  spine: [0.3, 0.65, 1] as const,
  /** Share of the head rotation taken by the neck (the rest goes on Bip01_Head). */
  neckShare: 0.35,
  /** Shoulder shrug (rad) when a hand goes above the shoulder, plus breathing lift. */
  shrug: 0.22,
  breath: 0.018,
  /** Extra forward bend (rad, max) when a contact target is out of reach; lever = metres hips -> shoulders. */
  reachBendMax: 0.4,
  reachLever: 0.5,
  /** Elbow pole (model frame) for the tray arm while it carries the tray. */
  trayElbowPole: [0.25, -1, -0.35] as const,
  /** Stance in skeleton metres (model frame, her left = +X). Her left leg takes the weight. */
  stance: {
    // yaw is added to the bind feet (already ~14 degrees toe-out); + turns a foot toward her left.
    support: { x: 0.085, z: -0.015, yaw: 0.08, pitch: 0 },
    relaxed: { x: -0.055, z: 0.085, yaw: 0.12, pitch: 0.2 },
  },
  /** Knee pole directions (model frame). */
  kneePole: { support: [0.15, 0, 1] as const, relaxed: [0.45, 0, 1] as const },
  /** Re-step when a planted foot is this far (metres / rad) from its stance spot. */
  step: { distance: 0.07, yaw: 0.35, duration: 0.3, lift: 0.05, snap: 0.6 },
  /**
   * Turning on the spot (her entrance twirl): steps get quicker with the turn rate (never under
   * `minDuration` s, about `arc` rad of turn per step) and each one lands `lead` of a step ahead
   * of her hips, so her feet pivot round under her in small steps instead of trailing behind.
   */
  turnStep: { arc: 0.55, minDuration: 0.13, lead: 0.6, from: 0.6 },
  /** Wrist response to the brain's hand angles (gain and limit, rad). */
  wrist: { flexGain: 0.7, flexLimit: 1.0, deviationGain: 0.3, deviationLimit: 0.35 },
  /** Head look-at: limits (rad), glance spacing and hold (s). */
  look: { yawLimit: 0.85, pitchUp: 0.3, pitchDown: 0.5, every: [3.5, 7] as const, hold: [1.1, 2.4] as const, weight: 0.75 },
  /** Hair: alpha-tested core (casts shadows, writes depth) plus a blended fringe pass for the soft strand ends. */
  hairCutoff: 0.5,
  hairFringeCutoff: 0.04,
  /** 'avatar' = the players' physical skin / hair program; 'standard' = plain MeshStandardMaterial (kill switch). */
  shading: 'avatar' as 'avatar' | 'standard',
}

const LOAD_TIMEOUT_MS = 20_000

/** Morph targets she uses (everything else is pruned at load: smaller morph texture, fewer uniforms). */
export const COMPANION_MORPHS = [
  'AK_01_BrowDownLeft', 'AK_02_BrowDownRight', 'AK_03_BrowInnerUp', 'AK_04_BrowOuterUpLeft', 'AK_05_BrowOuterUpRight',
  'AK_07_CheekSquintLeft', 'AK_08_CheekSquintRight',
  'AK_09_EyeBlinkLeft', 'AK_10_EyeBlinkRight',
  'AK_11_EyeLookDownLeft', 'AK_12_EyeLookDownRight', 'AK_13_EyeLookInLeft', 'AK_14_EyeLookInRight',
  'AK_15_EyeLookOutLeft', 'AK_16_EyeLookOutRight', 'AK_17_EyeLookUpLeft', 'AK_18_EyeLookUpRight',
  'AK_19_EyeSquintLeft', 'AK_20_EyeSquintRight', 'AK_21_EyeWideLeft', 'AK_22_EyeWideRight',
  'AK_25_JawOpen', 'AK_28_MouthDimpleLeft', 'AK_29_MouthDimpleRight', 'AK_30_MouthFrownLeft', 'AK_31_MouthFrownRight',
  'AK_32_MouthFunnel', 'AK_34_MouthLowerDownLeft', 'AK_35_MouthLowerDownRight', 'AK_38_MouthPucker',
  'AK_42_MouthShrugLower', 'AK_44_MouthSmileLeft', 'AK_45_MouthSmileRight',
  'AA_VI_00_Sil', 'AA_VI_01_PP', 'AA_VI_02_FF', 'AA_VI_03_TH', 'AA_VI_04_DD', 'AA_VI_05_KK', 'AA_VI_06_CH',
  'AA_VI_07_SS', 'AA_VI_08_nn', 'AA_VI_09_RR', 'AA_VI_10_aa', 'AA_VI_11_E', 'AA_VI_12_I', 'AA_VI_13_O', 'AA_VI_14_U',
] as const
type MorphName = (typeof COMPANION_MORPHS)[number]

/**
 * Her generated face (the "Face" mesh from scripts/lady-luck-head-swap.mjs) is one skin with the
 * eyes and teeth painted on, built from a photo of a natural smile. It keeps that one face: the
 * owner decided she needs no expressions (2026-12-15), so no face morph is ever driven on a model
 * that carries it (not on the Face, nor on what is left of the old Head, whose rim would part from
 * it). Her body gestures stay. The stock Rocketbox heads keep their full expressions.
 */
export const GENERATED_FACE_MESH = 'Face'

const BONE = {
  root: 'Bip01',
  pelvis: 'Bip01_Pelvis',
  spine: ['Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2'] as const,
  neck: 'Bip01_Neck',
  head: 'Bip01_Head',
  eyes: ['Bip01_LEye', 'Bip01_REye'] as const,
}
const SIDES = ['L', 'R'] as const
const limbBone = (side: 'L' | 'R', name: string) => `Bip01_${side}_${name}`
const FINGERS = ['Finger0', 'Finger1', 'Finger2', 'Finger3', 'Finger4'] as const
/** Per-phalanx share of a finger's curl (base, middle, tip). */
const PHALANX = [1, 1.1, 0.8] as const

export function getCompanionRequiredBones(): string[] {
  const names: string[] = [BONE.root, BONE.pelvis, ...BONE.spine, BONE.neck, BONE.head, ...BONE.eyes]
  for (const side of SIDES) {
    for (const part of ['Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Thigh', 'Calf', 'Foot', 'Toe0']) names.push(limbBone(side, part))
    for (const finger of FINGERS) for (const suffix of ['', '1', '2']) names.push(limbBone(side, `${finger}${suffix}`))
  }
  return names
}

// ---------------------------------------------------------------------------
// Brain -> body frame
// ---------------------------------------------------------------------------

export interface CompanionBodyArm {
  /** Brain's hand target (world). */
  target: THREE.Vector3
  /** Brain's shoulder (world) and arm reach (world units): targets are retargeted shoulder-relative. */
  shoulder: THREE.Vector3
  reach: number
  /** Elbow pole direction (world). */
  pole: THREE.Vector3
  /** 1 = the target is a real contact point in the world (player's shoulder, the glass): hit it exactly. */
  contact: number
  handX: number
  handZ: number
}

export interface CompanionBodyFrame {
  time: number
  dt: number
  reducedMotion: boolean
  /** The brain's posed groups (model axes; the body reads their local rotations). */
  hips: THREE.Object3D
  torso: THREE.Object3D
  head: THREE.Object3D
  /** Brain hip slide (x) and bob (y) in companion model units. */
  hipX: number
  bob: number
  /** Brain head Euler channels (for the look-at blend). */
  headRx: number
  headRy: number
  headRz: number
  /** Face channels from the brain (0..1 unless noted). */
  face: {
    smile: number
    pout: number
    kiss: number
    browUp: number
    browAngry: number
    squint: number
    /** 0..1 "oh!": eyes wide, brows up, lips part (optional; older callers leave it out). */
    surprise?: number
    /** -1..1, + = toward her left / up. */
    gazeX: number
    gazeY: number
    blink: readonly [number, number]
  }
  arms: readonly [CompanionBodyArm, CompanionBodyArm]
  gesture: string | null
  gestureU: number
  /** 0..1: her left palm is under the tray. */
  trayHold: number
  cocktailInHand: boolean
  /** Line currently shown (visemes), or null. */
  talking: string | null
  /** Feet stay planted in the world (she is standing, not twirling in or out). */
  planted: boolean
  /** x sign (her frame) of the side her player is on. */
  playerSide: 1 | -1
  look: {
    camera: THREE.Vector3
    player: THREE.Vector3 | null
    cards: THREE.Vector3 | null
    /** 0..1 how much the look-at layer may override the brain's head (gestures lower it). */
    weight: number
  }
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export interface CompanionBodyTemplate {
  url: string
  scene: THREE.Group
  /** Bind-pose crown height (metres). */
  sourceHeight: number
}

let loader: GLTFLoader | null = null
const templateCache = new Map<string, Promise<CompanionBodyTemplate>>()

export function loadCompanionBodyTemplate(url: string = COMPANION_BODY_MODELS.primary): Promise<CompanionBodyTemplate> {
  const cached = templateCache.get(url)
  if (cached) return cached
  loader ??= createGltfLoader()
  let request: Promise<CompanionBodyTemplate>
  request = withTimeout(loadGltf(loader, url), LOAD_TIMEOUT_MS, `Timed out loading ${url}`)
    .then(gltf => prepareCompanionBodyTemplate(gltf.scene, url))
    .catch(error => {
      // Failed requests stay retryable (next room / runtime).
      if (templateCache.get(url) === request) templateCache.delete(url)
      throw error
    })
  templateCache.set(url, request)
  return request
}

/** Validates a parsed GLB scene and prunes its morph targets to COMPANION_MORPHS. Exported for tests. */
export function prepareCompanionBodyTemplate(scene: THREE.Group, url = 'inline'): CompanionBodyTemplate {
  const names = new Set<string>()
  scene.traverse(object => { if ((object as THREE.Bone).isBone) names.add(object.name) })
  const missing = getCompanionRequiredBones().filter(name => !names.has(name))
  if (missing.length > 0) throw new Error(`Lady Luck body is missing bones: ${missing.slice(0, 6).join(', ')}`)

  let sourceHeight = 0
  let meshes = 0
  scene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isMesh) return
    meshes += 1
    // Bind positions only (computeBoundingBox would also add every morph target's reach).
    sourceHeight = Math.max(sourceHeight, topVertex(mesh.geometry)?.y ?? 0)
    pruneMorphTargets(mesh)
  })
  if (meshes === 0 || !(sourceHeight > 0.5 && sourceHeight < 3)) throw new Error('Lady Luck body has no usable meshes')
  return { url, scene, sourceHeight }
}

/** Test hook: drop cached templates. */
export function clearCompanionBodyCache(): void {
  templateCache.clear()
}

const prunedGeometries = new WeakSet<THREE.BufferGeometry>()

function pruneMorphTargets(mesh: THREE.Mesh) {
  const geometry = mesh.geometry
  const dictionary = mesh.morphTargetDictionary
  const positions = geometry.morphAttributes.position
  if (!dictionary || !positions || prunedGeometries.has(geometry)) return
  const keep: Array<[string, number]> = []
  for (const name of COMPANION_MORPHS) {
    const index = dictionary[name]
    if (index !== undefined && positions[index]) keep.push([name, index])
  }
  geometry.morphAttributes.position = keep.map(([, index]) => positions[index]!)
  const normals = geometry.morphAttributes.normal
  if (normals) geometry.morphAttributes.normal = keep.map(([, index]) => normals[index]!)
  if (keep.length === 0) {
    delete geometry.morphAttributes.position
    delete geometry.morphAttributes.normal
  }
  prunedGeometries.add(geometry)
  const next: Record<string, number> = {}
  keep.forEach(([name], index) => { next[name] = index })
  mesh.morphTargetDictionary = next
  mesh.morphTargetInfluences = keep.map(() => 0)
}

// ---------------------------------------------------------------------------
// Instance
// ---------------------------------------------------------------------------

interface Rest {
  /** Bind local transform. */
  localPosition: THREE.Vector3
  localQuaternion: THREE.Quaternion
  /** Bind transform in skeleton-model space (metres). */
  model: THREE.Matrix4
  modelInverse: THREE.Matrix4
  modelQuaternion: THREE.Quaternion
  modelPosition: THREE.Vector3
}

interface FootPlant {
  ready: boolean
  position: THREE.Vector3
  yaw: number
  step: { from: THREE.Vector3; to: THREE.Vector3; fromYaw: number; toYaw: number; t: number } | null
}

interface MorphBinding {
  mesh: THREE.Mesh
  indices: Partial<Record<MorphName, number>>
}

interface Limb {
  side: 'L' | 'R'
  clavicle: THREE.Bone
  upper: THREE.Bone
  lower: THREE.Bone
  end: THREE.Bone
  upperLength: number
  lowerLength: number
}

export interface CompanionBody {
  /** Add to the companion group; carries the metres -> companion-units scale. */
  root: THREE.Group
  scene: THREE.Object3D
  /** Metres -> companion model units. */
  modelScale: number
  bones: Map<string, THREE.Bone>
  rest: Map<THREE.Bone, Rest>
  arms: [Limb, Limb]
  legs: [Limb, Limb]
  fingers: [THREE.Bone[][], THREE.Bone[][]]
  morphs: MorphBinding[]
  /** True when the model carries the generated "Face" mesh: then her face is fixed (see GENERATED_FACE_MESH). */
  generatedFace: boolean
  materials: THREE.Material[]
  /** Geometry this instance owns (the gold accessories); the GLB's stays with the cache. */
  geometries: THREE.BufferGeometry[]
  skeletons: THREE.Skeleton[]
  /** Local-space anchor offsets (metres) on their bones. */
  anchors: {
    palm: [THREE.Vector3, THREE.Vector3]
    mouth: THREE.Vector3
    crown: THREE.Vector3
    headCenter: THREE.Vector3
    eye: [THREE.Vector3, THREE.Vector3]
  }
  state: {
    plants: [FootPlant, FootPlant]
    curls: [number[], number[]]
    morph: Partial<Record<MorphName, number>>
    glance: { target: 'none' | 'camera' | 'player' | 'cards'; until: number; next: number; weight: number }
    seed: number
    yaw: number
    pitch: number
    /** Extra bend (rad, about reachAxis in the torso frame) from the reach assist. */
    reachBend: number
    reachAxis: THREE.Vector3
    /** Diagnostics (metres): ankle miss vs its plant, per leg, last frame. */
    footGap: [number, number]
    /** Body yaw last frame (null before the first) and its smoothed rate (rad/s), for turning steps. */
    bodyYaw: number | null
    yawRate: number
    /** frame.time of the last drive: after a gap (she was hidden) her feet start fresh under her. */
    lastTime: number
    /** Diagnostics (rad): how far each planted foot is turned from her hips, last frame. */
    footTwist: [number, number]
    disposed: boolean
  }
}

/** Builds one posable instance from a prepared template (geometry and textures stay shared with the cache). */
export function createCompanionBody(template: CompanionBodyTemplate): CompanionBody {
  const scene = cloneSkeleton(template.scene) as THREE.Group
  shareClonedSkeletons(scene)
  scene.position.set(0, 0, 0)
  scene.quaternion.identity()
  scene.scale.setScalar(1)
  scene.updateMatrixWorld(true)

  const bones = new Map<string, THREE.Bone>()
  const rest = new Map<THREE.Bone, Rest>()
  scene.traverse(object => {
    const bone = object as THREE.Bone
    if (!bone.isBone || bones.has(bone.name)) return
    bones.set(bone.name, bone)
    const model = bone.matrixWorld.clone()
    const modelPosition = new THREE.Vector3()
    const modelQuaternion = new THREE.Quaternion()
    model.decompose(modelPosition, modelQuaternion, new THREE.Vector3())
    rest.set(bone, {
      localPosition: bone.position.clone(),
      localQuaternion: bone.quaternion.clone(),
      model,
      modelInverse: model.clone().invert(),
      modelQuaternion,
      modelPosition,
    })
  })
  const bone = (name: string) => {
    const found = bones.get(name)
    if (!found) throw new Error(`Lady Luck body is missing ${name}`)
    return found
  }
  const length = (a: THREE.Bone, b: THREE.Bone) => rest.get(a)!.modelPosition.distanceTo(rest.get(b)!.modelPosition)
  const limb = (side: 'L' | 'R', names: [string, string, string, string]): Limb => {
    const [clavicle, upper, lower, end] = names.map(name => bone(limbBone(side, name))) as [THREE.Bone, THREE.Bone, THREE.Bone, THREE.Bone]
    return { side, clavicle, upper, lower, end, upperLength: length(upper, lower), lowerLength: length(lower, end) }
  }
  const arms: [Limb, Limb] = [limb('L', ['Clavicle', 'UpperArm', 'Forearm', 'Hand']), limb('R', ['Clavicle', 'UpperArm', 'Forearm', 'Hand'])]
  // Legs reuse the Limb shape: "clavicle" = the foot, end = the foot too (ankle).
  const legs: [Limb, Limb] = SIDES.map(side => {
    const thigh = bone(limbBone(side, 'Thigh'))
    const calf = bone(limbBone(side, 'Calf'))
    const foot = bone(limbBone(side, 'Foot'))
    return { side, clavicle: foot, upper: thigh, lower: calf, end: foot, upperLength: length(thigh, calf), lowerLength: length(calf, foot) }
  }) as [Limb, Limb]
  const fingers = SIDES.map(side => FINGERS.map(finger => ['', '1', '2'].map(suffix => bone(limbBone(side, `${finger}${suffix}`))))) as [THREE.Bone[][], THREE.Bone[][]]

  // Materials (per instance clones) and render flags, like the seated players.
  const materials: THREE.Material[] = []
  const morphs: MorphBinding[] = []
  const skeletons = new Set<THREE.Skeleton>()
  const fringes: THREE.SkinnedMesh[] = []
  let generatedFace = false
  let crown = new THREE.Vector3(0, template.sourceHeight, 0)
  let hairGeometry: THREE.BufferGeometry | null = null
  scene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isMesh || Array.isArray(mesh.material)) return
    if (mesh.name === GENERATED_FACE_MESH) generatedFace = true
    mesh.castShadow = true
    mesh.receiveShadow = AVATAR_RECEIVE_SHADOWS
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton)
    const source = mesh.material as THREE.MeshStandardMaterial
    const role = surfaceRoleFor(mesh.name, source)
    const material = createSurfaceMaterial(source, role)
    mesh.material = material
    materials.push(material)
    if (role === 'hair') {
      crown = topVertex(mesh.geometry) ?? crown
      hairGeometry = mesh.geometry
      if (mesh.isSkinnedMesh) {
        const fringeMaterial = createSurfaceMaterial(source, 'fringe')
        materials.push(fringeMaterial)
        const fringe = new THREE.SkinnedMesh(mesh.geometry, fringeMaterial)
        fringe.name = `${mesh.name}-fringe`
        fringe.bind(mesh.skeleton, mesh.bindMatrix)
        fringe.castShadow = false
        fringe.receiveShadow = false
        fringe.frustumCulled = false
        fringe.renderOrder = 3
        fringe.morphTargetDictionary = mesh.morphTargetDictionary ? { ...mesh.morphTargetDictionary } : undefined
        fringe.morphTargetInfluences = mesh.morphTargetInfluences ? mesh.morphTargetInfluences.map(() => 0) : undefined
        fringes.push(fringe)
      }
    }
  })
  for (const fringe of fringes) {
    scene.add(fringe)
  }
  scene.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.morphTargetDictionary || !mesh.morphTargetInfluences) return
    // A fixed generated face: every morph stays at rest (and is never bound, so never driven).
    if (generatedFace) { mesh.morphTargetInfluences.fill(0); return }
    const indices: Partial<Record<MorphName, number>> = {}
    for (const name of COMPANION_MORPHS) {
      const index = mesh.morphTargetDictionary[name]
      if (index !== undefined) indices[name] = index
    }
    morphs.push({ mesh, indices })
  })

  // Anchors in bone-local metres.
  const toLocal = (name: string, modelPoint: THREE.Vector3) =>
    modelPoint.clone().applyMatrix4(rest.get(bone(name))!.modelInverse)
  const headRest = rest.get(bone(BONE.head))!
  const eyeRest = BONE.eyes.map(name => rest.get(bone(name))!.modelPosition)
  const headCenter = new THREE.Vector3(0, (eyeRest[0]!.y + crown.y) / 2 - 0.02, headRest.modelPosition.z + 0.03)
  const anchors = {
    // Hand-local: +X along the fingers, +Y out of the palm (verified for both hands).
    palm: [new THREE.Vector3(0.05, 0.014, 0), new THREE.Vector3(0.05, 0.014, 0)] as [THREE.Vector3, THREE.Vector3],
    mouth: toLocal(BONE.head, new THREE.Vector3(0, eyeRest[0]!.y - 0.057, (eyeRest[0]!.z + 0.045))),
    crown: toLocal(BONE.head, crown.clone().add(new THREE.Vector3(0, -0.012, 0))),
    headCenter: toLocal(BONE.head, headCenter),
    eye: BONE.eyes.map(name => toLocal(name, rest.get(bone(name))!.modelPosition.clone().add(new THREE.Vector3(0, 0, 0.012)))) as [THREE.Vector3, THREE.Vector3],
  }

  // Gold accents on bones (real metal; the room's environment reflects in them):
  // a bangle on her right wrist and a barrette in her hair above her left temple.
  const gold = new THREE.MeshStandardMaterial({ name: 'lady-luck-gold', color: '#e8b84e', metalness: 1, roughness: 0.24 })
  materials.push(gold)
  const accessoryGeometries: THREE.BufferGeometry[] = []
  const accessory = (geometry: THREE.BufferGeometry, boneName: string, modelPoint: THREE.Vector3, modelRotation: THREE.Euler) => {
    accessoryGeometries.push(geometry)
    const mesh = new THREE.Mesh(geometry, gold)
    mesh.castShadow = true
    mesh.renderOrder = 2
    const target = bone(boneName)
    const restInfo = rest.get(target)!
    mesh.position.copy(modelPoint).applyMatrix4(restInfo.modelInverse)
    mesh.quaternion.copy(restInfo.modelQuaternion).invert().multiply(new THREE.Quaternion().setFromEuler(modelRotation))
    target.add(mesh)
    return mesh
  }
  {
    // Bangle: around the forearm axis just above the wrist (bind pose: forearm -> hand direction).
    const hand = rest.get(bone(limbBone('R', 'Hand')))!.modelPosition
    const fore = rest.get(bone(limbBone('R', 'Forearm')))!.modelPosition
    const axis = hand.clone().sub(fore).normalize()
    const ring = new THREE.TorusGeometry(0.0275, 0.004, 8, 28)
    const mesh = accessory(ring, limbBone('R', 'Forearm'), hand.clone().addScaledVector(axis, -0.03), new THREE.Euler())
    // Torus axis (+Z) onto the forearm axis, in the forearm's frame.
    const local = axis.clone().applyQuaternion(rest.get(bone(limbBone('R', 'Forearm')))!.modelQuaternion.clone().invert())
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), local)
    // Barrette: a slim gold bar lying front-to-back in her curls above the left temple.
    const clip = new THREE.CapsuleGeometry(0.0045, 0.05, 4, 10)
    clip.rotateX(Math.PI / 2)
    // Sits on the outside of her curls: the outermost hair vertex at that height.
    const clipY = crown.y - 0.075
    const clipZ = 0
    let clipX = 0.085
    // (assigned inside the traverse callback above, which TS cannot see)
    const hair = hairGeometry as THREE.BufferGeometry | null
    if (hair) {
      const position = hair.getAttribute('position')
      for (let index = 0; index < position.count; index += 1) {
        if (Math.abs(position.getY(index) - clipY) < 0.012 && Math.abs(position.getZ(index) - clipZ) < 0.025) {
          clipX = Math.max(clipX, position.getX(index))
        }
      }
    }
    accessory(clip, BONE.head, new THREE.Vector3(clipX + 0.001, clipY, clipZ), new THREE.Euler(-0.25, 0.08, 0.35))
  }

  const modelScale = COMPANION_BODY_TUNING.height / template.sourceHeight
  const root = new THREE.Group()
  root.name = 'lady-luck-body'
  root.scale.setScalar(modelScale)
  root.add(scene)

  const plant = (): FootPlant => ({ ready: false, position: new THREE.Vector3(), yaw: 0, step: null })
  return {
    root,
    scene,
    modelScale,
    bones,
    rest,
    arms,
    legs,
    fingers,
    morphs,
    generatedFace,
    materials,
    geometries: accessoryGeometries,
    skeletons: [...skeletons],
    anchors,
    state: {
      plants: [plant(), plant()],
      curls: [[0.2, 0.25, 0.3, 0.35, 0.4], [0.2, 0.25, 0.3, 0.35, 0.4]],
      morph: {},
      glance: { target: 'none', until: 0, next: 2.5, weight: 0 },
      seed: 0x2f6b1d,
      yaw: 0,
      pitch: 0,
      reachBend: 0,
      reachAxis: new THREE.Vector3(1, 0, 0),
      footGap: [0, 0],
      bodyYaw: null,
      yawRate: 0,
      lastTime: -Infinity,
      footTwist: [0, 0],
      disposed: false,
    },
  }
}

export function disposeCompanionBody(body: CompanionBody): void {
  if (body.state.disposed) return
  body.state.disposed = true
  body.root.removeFromParent()
  // Instance materials and cloned skeletons (bone textures) only; geometry and
  // textures belong to the cached template.
  body.materials.forEach(material => material.dispose())
  body.geometries.forEach(geometry => geometry.dispose())
  body.skeletons.forEach(skeleton => skeleton.dispose())
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

type SurfaceKind = 'skin' | 'body' | 'hair' | 'fringe'

function surfaceRoleFor(meshName: string, material: THREE.Material): Exclude<SurfaceKind, 'fringe'> {
  const name = `${meshName} ${material.name}`.toLowerCase()
  if (name.includes('hair') || name.includes('opacity') || material.alphaTest > 0) return 'hair'
  if (name.includes('head')) return 'skin'
  return 'body'
}

/** Per-pixel skin mask for the one "body" texture (skin, camisole, denim, boots share it). */
const BODY_SURFACE = /* glsl */ `
  {
    vec3 llC = diffuseColor.rgb;
    float llMax = max(llC.r, max(llC.g, llC.b));
    float llMin = min(llC.r, min(llC.g, llC.b));
    float llSat = (llMax - llMin) / max(llMax, 1e-3);
    float llWarm = step(llC.b, llC.g) * step(llC.g, llC.r);
    ladyLuckSkin = llWarm * smoothstep(0.12, 0.26, llSat) * (1.0 - smoothstep(0.72, 0.88, llSat)) * smoothstep(0.03, 0.1, llMax);
    avatarSkinLobe = ladyLuckSkin;
    avatarWrap = mix(vec3(0.12), ${AVATAR_SKIN_WRAP_GLSL}, ladyLuckSkin);
    roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.62, ladyLuckSkin);
  }
`

function createSurfaceMaterial(source: THREE.MeshStandardMaterial, kind: SurfaceKind): THREE.MeshStandardMaterial {
  const material = source.clone()
  const avatar = COMPANION_BODY_TUNING.shading === 'avatar' && material.isMeshStandardMaterial
  if (kind === 'hair' || kind === 'fringe') {
    material.side = THREE.DoubleSide
    material.transparent = kind === 'fringe'
    material.depthWrite = kind !== 'fringe'
    material.alphaTest = kind === 'fringe' ? COMPANION_BODY_TUNING.hairFringeCutoff : COMPANION_BODY_TUNING.hairCutoff
    if (avatar) {
      setAvatarSurfaceRole(material, 'hair')
      applyAvatarSurfaceLook(material)
    }
  } else {
    // Head and body share one recipe so there is no seam where the Head mesh
    // meets the body at her collarbones: the players' wrapped (red-scattering)
    // diffuse and indirect fill, masked per pixel to skin tones, so the
    // camisole, denim, boots, eye whites and teeth stay plain PBR.
    material.roughness = 0.9
    material.metalness = material.metalnessMap ? source.metalness : 0
    if (avatar) {
      const fill = `mix(${AVATAR_INDIRECT_FILL.cloth.toFixed(2)}, ${AVATAR_INDIRECT_FILL.skin.toFixed(2)}, ladyLuckSkin)`
      material.onBeforeCompile = shader => {
        shader.fragmentShader = applyAvatarLightingPatch(
          shader.fragmentShader.replace('#include <common>', '#include <common>\nfloat ladyLuckSkin = 0.0;'),
          fill
        ).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${BODY_SURFACE}`)
      }
      material.customProgramCacheKey = () => 'lady-luck-body-pbr-v2'
    }
  }
  material.needsUpdate = true
  return material
}

function topVertex(geometry: THREE.BufferGeometry): THREE.Vector3 | null {
  const position = geometry.getAttribute('position')
  if (!position) return null
  let best = -1
  for (let index = 0; index < position.count; index += 1) {
    if (best < 0 || position.getY(index) > position.getY(best)) best = index
  }
  return best < 0 ? null : new THREE.Vector3(position.getX(best), position.getY(best), position.getZ(best))
}

// ---------------------------------------------------------------------------
// Anchors (world space)
// ---------------------------------------------------------------------------

export type CompanionBodyAnchor =
  | 'palmLeft' | 'palmRight' | 'palmLeftOut' | 'palmRightOut' | 'mouth' | 'crown' | 'headCenter' | 'eyeLeft' | 'eyeRight'

/** Hand-local metres from the palm surface to the middle of something held in it (a glass). */
const PALM_HOLD = 0.035

export function getCompanionBodyAnchor(body: CompanionBody, anchor: CompanionBodyAnchor, out: THREE.Vector3): THREE.Vector3 {
  const { anchors } = body
  switch (anchor) {
    case 'palmLeft': return out.copy(anchors.palm[0]).applyMatrix4(body.arms[0].end.matrixWorld)
    case 'palmRight': return out.copy(anchors.palm[1]).applyMatrix4(body.arms[1].end.matrixWorld)
    case 'palmLeftOut': return out.copy(anchors.palm[0]).setY(anchors.palm[0].y + PALM_HOLD).applyMatrix4(body.arms[0].end.matrixWorld)
    case 'palmRightOut': return out.copy(anchors.palm[1]).setY(anchors.palm[1].y + PALM_HOLD).applyMatrix4(body.arms[1].end.matrixWorld)
    case 'eyeLeft': return out.copy(anchors.eye[0]).applyMatrix4(body.bones.get(BONE.eyes[0])!.matrixWorld)
    case 'eyeRight': return out.copy(anchors.eye[1]).applyMatrix4(body.bones.get(BONE.eyes[1])!.matrixWorld)
    case 'mouth': return out.copy(anchors.mouth).applyMatrix4(body.bones.get(BONE.head)!.matrixWorld)
    case 'crown': return out.copy(anchors.crown).applyMatrix4(body.bones.get(BONE.head)!.matrixWorld)
    case 'headCenter': return out.copy(anchors.headCenter).applyMatrix4(body.bones.get(BONE.head)!.matrixWorld)
  }
}

/**
 * A point given in the old toon head's frame (companion units, relative to the
 * head centre: +Y up, +Z out of the face) mapped onto the real head.
 */
export function getCompanionBodyHeadPoint(body: CompanionBody, x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const s = 1 / body.modelScale
  return out.set(x * s, y * s, z * s).applyQuaternion(body.rest.get(body.bones.get(BONE.head)!)!.modelQuaternion.clone().invert())
    .add(body.anchors.headCenter)
    .applyMatrix4(body.bones.get(BONE.head)!.matrixWorld)
}

// ---------------------------------------------------------------------------
// Posing
// ---------------------------------------------------------------------------

const _v1 = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _v3 = new THREE.Vector3()
const _v4 = new THREE.Vector3()
const _v5 = new THREE.Vector3()
const _q1 = new THREE.Quaternion()
const _q2 = new THREE.Quaternion()
const _q3 = new THREE.Quaternion()
const _qs = new THREE.Quaternion()
const _m1 = new THREE.Matrix4()
const _scale = new THREE.Vector3()
const _decomposed = new THREE.Vector3()
const IDENTITY = new THREE.Quaternion()
const X_AXIS = new THREE.Vector3(1, 0, 0)
const Y_AXIS = new THREE.Vector3(0, 1, 0)
const Z_AXIS = new THREE.Vector3(0, 0, 1)
const _euler = new THREE.Euler()

function worldQuaternion(object: THREE.Object3D, out: THREE.Quaternion) {
  object.matrixWorld.decompose(_decomposed, out, _scale)
  return out
}

/** Recomputes one bone's matrices from its parent (no subtree walk). */
function refresh(bone: THREE.Object3D) {
  bone.updateMatrix()
  if (bone.parent) bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix)
  else bone.matrixWorld.copy(bone.matrix)
}

function setWorldQuaternion(bone: THREE.Object3D, world: THREE.Quaternion) {
  worldQuaternion(bone.parent!, _q3)
  bone.quaternion.copy(_q3.invert().multiply(world))
  refresh(bone)
}

function setWorldPosition(bone: THREE.Object3D, world: THREE.Vector3) {
  bone.position.copy(world)
  bone.parent!.worldToLocal(bone.position)
  refresh(bone)
}

/** World rotation = scene * delta * rest (delta in the skeleton's model axes). */
function modelDelta(body: CompanionBody, bone: THREE.Bone, delta: THREE.Quaternion, sceneQuaternion: THREE.Quaternion, out: THREE.Quaternion) {
  return out.copy(sceneQuaternion).multiply(delta).multiply(body.rest.get(bone)!.modelQuaternion)
}

/** Two-bone joint position: root..target with bone lengths and a pole hint (all world). */
export function solveCompanionJoint(
  root: THREE.Vector3,
  target: THREE.Vector3,
  upper: number,
  lower: number,
  pole: THREE.Vector3,
  joint: THREE.Vector3,
  end: THREE.Vector3
) {
  const toTarget = _v1.subVectors(target, root)
  const distance = THREE.MathUtils.clamp(toTarget.length(), Math.abs(upper - lower) + 1e-4, (upper + lower) * 0.9995)
  const direction = toTarget.lengthSq() > 1e-12 ? toTarget.normalize() : toTarget.set(0, -1, 0)
  const cos = THREE.MathUtils.clamp((upper * upper + distance * distance - lower * lower) / (2 * upper * distance), -1, 1)
  const sin = Math.sqrt(Math.max(0, 1 - cos * cos))
  const bend = _v2.copy(pole).addScaledVector(direction, -pole.dot(direction))
  if (bend.lengthSq() < 1e-10) {
    bend.set(0, 0, 1).addScaledVector(direction, -direction.z)
    if (bend.lengthSq() < 1e-10) bend.set(1, 0, 0)
  }
  bend.normalize()
  end.copy(root).addScaledVector(direction, distance)
  return joint.copy(root).addScaledVector(direction, cos * upper).addScaledVector(bend, sin * upper)
}

/**
 * Orients a two-bone chain with full bases: bone +X along the limb, the hinge
 * on bone Z shared by both bones, and the child bending toward bone -Y (the
 * Biped convention for this file's elbows and knees). `fallbackY` sets the
 * twist when the limb is nearly straight.
 */
function orientChain(limb: Limb, root: THREE.Vector3, joint: THREE.Vector3, end: THREE.Vector3, fallbackY: THREE.Vector3) {
  const xU = _v3.subVectors(joint, root).normalize()
  const xL = _v4.subVectors(end, joint).normalize()
  const perpendicular = _v1.copy(xL).addScaledVector(xU, -xL.dot(xU))
  const bendAmount = perpendicular.length()
  const yBend = perpendicular.multiplyScalar(-1 / Math.max(bendAmount, 1e-6))
  const fallback = _v2.copy(fallbackY).addScaledVector(xU, -fallbackY.dot(xU)).normalize()
  const w = THREE.MathUtils.smoothstep(bendAmount, 0.03, 0.15)
  const yU = fallback.lerp(yBend, w).addScaledVector(xU, -fallback.dot(xU)).normalize()
  const zU = _v5.crossVectors(xU, yU).normalize()
  _m1.makeBasis(xU, yU, zU)
  setWorldQuaternion(limb.upper, _q1.setFromRotationMatrix(_m1))
  const yL = yU.crossVectors(zU, xL).normalize()
  _m1.makeBasis(xL, yL, zU)
  setWorldQuaternion(limb.lower, _q1.setFromRotationMatrix(_m1))
}

function seeded(body: CompanionBody) {
  let t = (body.state.seed = (body.state.seed + 0x6d2b79f5) >>> 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Poses every driven bone and face morph for one frame. */
export function driveCompanionBody(body: CompanionBody, frame: CompanionBodyFrame): void {
  if (body.state.disposed) return
  const tuning = COMPANION_BODY_TUNING
  const { scene } = body
  body.root.updateMatrixWorld(true)
  const sceneQuaternion = worldQuaternion(scene, _qs).clone()
  const worldScale = scene.matrixWorld.getMaxScaleOnAxis()
  const metres = 1 / body.modelScale
  const bone = (name: string) => body.bones.get(name)!

  // --- Root: brain hip slide and bob, minus the knee slack.
  const root = bone(BONE.root)
  const rootRest = body.rest.get(root)!
  root.position.copy(rootRest.localPosition)
  root.position.x += frame.hipX * metres
  root.position.y += frame.bob * metres - tuning.pelvisDrop
  root.quaternion.copy(rootRest.localQuaternion)
  refresh(root)

  // --- Spine, neck and head: brain deltas in model axes, plus a forward bend
  // when a contact target (his shoulders) sits past her reach.
  const hips = frame.hips.quaternion
  const torso = new THREE.Quaternion().setFromAxisAngle(body.state.reachAxis, body.state.reachBend).premultiply(frame.torso.quaternion)
  const hipsTorso = _q2.copy(hips).multiply(torso).clone()
  setWorldQuaternion(bone(BONE.pelvis), modelDelta(body, bone(BONE.pelvis), hips, sceneQuaternion, _q1))
  BONE.spine.forEach((name, index) => {
    const share = _q2.copy(IDENTITY).slerp(torso, tuning.spine[index]!)
    const delta = share.premultiply(hips)
    setWorldQuaternion(bone(name), modelDelta(body, bone(name), delta, sceneQuaternion, _q1))
  })

  const headDelta = lookDelta(body, frame, hipsTorso, sceneQuaternion)
  const neckDelta = _q2.copy(IDENTITY).slerp(headDelta, tuning.neckShare).premultiply(hipsTorso)
  setWorldQuaternion(bone(BONE.neck), modelDelta(body, bone(BONE.neck), neckDelta, sceneQuaternion, _q1))
  const fullHead = _q2.copy(hipsTorso).multiply(headDelta)
  setWorldQuaternion(bone(BONE.head), modelDelta(body, bone(BONE.head), fullHead, sceneQuaternion, _q1))

  // --- Clavicles hang off the neck in a Biped: pin them to the Spine2 frame (+ shrug, breath).
  const spine2 = bone(BONE.spine[2])
  const spine2Inverse = body.rest.get(spine2)!.modelInverse
  body.arms.forEach((arm, index) => {
    const clavicleRest = body.rest.get(arm.clavicle)!
    const position = _v4.copy(clavicleRest.modelPosition).applyMatrix4(spine2Inverse).applyMatrix4(spine2.matrixWorld)
    setWorldPosition(arm.clavicle, position)
    const brainArm = frame.arms[index]!
    const raise = THREE.MathUtils.clamp((brainArm.target.y - brainArm.shoulder.y) / Math.max(brainArm.reach, 1e-3), 0, 1)
    const breath = Math.sin(frame.time * 2.1) * tuning.breath * (frame.reducedMotion ? 0.3 : 1)
    const side = index === 0 ? 1 : -1
    const shrug = _q2.setFromAxisAngle(Z_AXIS, side * (raise * tuning.shrug + breath)).premultiply(hipsTorso)
    setWorldQuaternion(arm.clavicle, modelDelta(body, arm.clavicle, shrug, sceneQuaternion, _q1))
    refresh(arm.upper)
  })

  // --- Thighs hang off Bip01_Spine: pin the hip joints to the pelvis.
  const pelvis = bone(BONE.pelvis)
  const pelvisInverse = body.rest.get(pelvis)!.modelInverse
  for (const leg of body.legs) {
    const position = _v4.copy(body.rest.get(leg.upper)!.modelPosition).applyMatrix4(pelvisInverse).applyMatrix4(pelvis.matrixWorld)
    setWorldPosition(leg.upper, position)
  }

  // --- Legs: planted feet, two-bone IK, feet flat (or heel up) in the world.
  const bodyYaw = yawOf(sceneQuaternion)
  if (frame.time - body.state.lastTime > 0.25) {
    for (const plant of body.state.plants) { plant.ready = false; plant.step = null }
    body.state.bodyYaw = null
    body.state.yawRate = 0
  }
  body.state.lastTime = frame.time
  const rawRate = body.state.bodyYaw === null || !frame.planted || frame.dt <= 0 ? 0 : angleDelta(body.state.bodyYaw, bodyYaw) / frame.dt
  body.state.yawRate = frame.planted ? body.state.yawRate + (rawRate - body.state.yawRate) * Math.min(1, frame.dt * 18) : 0
  body.state.bodyYaw = bodyYaw
  const turn = turnStepFor(body.state.yawRate)
  const sceneOrigin = new THREE.Vector3().setFromMatrixPosition(scene.matrixWorld)
  const lift = Math.max(0, frame.bob * metres - 0.012) * worldScale
  body.legs.forEach((leg, index) => {
    const stance = index === 0 ? tuning.stance.support : tuning.stance.relaxed
    const desired = stanceAnkle(body, leg, stance, _v4).applyMatrix4(scene.matrixWorld)
    // While she turns, a foot aims a little ahead of her hips (round her own axis).
    if (turn.lead !== 0) desired.sub(sceneOrigin).applyAxisAngle(Y_AXIS, turn.lead).add(sceneOrigin)
    const plant = body.state.plants[index]!
    const hip = new THREE.Vector3().setFromMatrixPosition(leg.upper.matrixWorld)
    const legReach = (leg.upperLength + leg.lowerLength) * worldScale
    const ankle = updatePlant(body, plant, index, desired, bodyYaw + stance.yaw + turn.lead, frame, worldScale, hip, legReach, turn.duration)
    body.state.footTwist[index] = angleDelta(bodyYaw + stance.yaw, plant.yaw)
    ankle.y += lift
    const poleModel = index === 0 ? tuning.kneePole.support : tuning.kneePole.relaxed
    const pole = new THREE.Vector3(poleModel[0], poleModel[1], poleModel[2]).applyQuaternion(_q2.copy(sceneQuaternion).multiply(hips)).normalize()
    const joint = new THREE.Vector3()
    const end = new THREE.Vector3()
    solveCompanionJoint(hip, ankle, leg.upperLength * worldScale, leg.lowerLength * worldScale, pole, joint, end)
    // Twist for a nearly straight leg: the bind thigh carried by the pelvis (not the bent spine).
    const fallback = Y_AXIS.clone().applyQuaternion(modelDelta(body, leg.upper, hips, sceneQuaternion, _q2))
    orientChain(leg, hip, joint, end, fallback)
    const footDelta = _q2.setFromEuler(_euler.set(stance.pitch, angleDelta(bodyYaw, plant.yaw), 0, 'YXZ'))
    setWorldQuaternion(leg.end, modelDelta(body, leg.end, footDelta, sceneQuaternion, _q1))
    body.state.footGap[index] = _v1.setFromMatrixPosition(leg.end.matrixWorld).distanceTo(ankle) / worldScale
  })

  // --- Arms: shoulder-relative retarget (contacts hit exactly), IK, wrists, tray palm.
  let overshoot = 0
  const overshootAxis = new THREE.Vector3()
  body.arms.forEach((arm, index) => {
    const brainArm = frame.arms[index]!
    const shoulder = new THREE.Vector3().setFromMatrixPosition(arm.upper.matrixWorld)
    const reach = (arm.upperLength + arm.lowerLength) * worldScale
    const target = _v4.subVectors(brainArm.target, brainArm.shoulder).multiplyScalar(reach / Math.max(brainArm.reach, 1e-4)).add(shoulder)
    target.lerp(brainArm.target, THREE.MathUtils.clamp(brainArm.contact, 0, 1))
    if (brainArm.contact > 0.5) {
      const gap = (target.distanceTo(shoulder) - reach * 0.96) / worldScale
      if (gap > overshoot) {
        overshoot = gap
        // Bend toward the target's azimuth in the torso frame (axis = up x direction).
        const toward = _v1.subVectors(target, shoulder).applyQuaternion(_q2.copy(sceneQuaternion).multiply(hipsTorso).invert())
        overshootAxis.set(toward.z, 0, -toward.x)
      }
    }
    const joint = new THREE.Vector3()
    const end = new THREE.Vector3()
    const pole = brainArm.pole.clone().normalize()
    if (index === 0 && frame.trayHold > 1e-3) {
      // Waiter's carry: tray elbow tucked down by her side (the toon's pole flares it out on her longer arm).
      const tucked = new THREE.Vector3(...tuning.trayElbowPole).applyQuaternion(_q2.copy(sceneQuaternion).multiply(hipsTorso)).normalize()
      pole.lerp(tucked, THREE.MathUtils.clamp(frame.trayHold, 0, 1) * 0.85).normalize()
    }
    solveCompanionJoint(shoulder, target.clone(), arm.upperLength * worldScale, arm.lowerLength * worldScale, pole, joint, end)
    const fallback = Y_AXIS.clone().applyQuaternion(worldQuaternion(arm.clavicle, _q2).multiply(body.rest.get(arm.upper)!.localQuaternion))
    orientChain(arm, shoulder, joint, end, fallback)

    const { wrist } = tuning
    const side = index === 0 ? 1 : -1
    const flex = THREE.MathUtils.clamp(brainArm.handX * wrist.flexGain, -wrist.flexLimit, wrist.flexLimit)
    const deviation = THREE.MathUtils.clamp(brainArm.handZ * wrist.deviationGain * side, -wrist.deviationLimit, wrist.deviationLimit)
    const hand = worldQuaternion(arm.lower, _q1)
      .multiply(body.rest.get(arm.end)!.localQuaternion)
      .multiply(_q2.setFromAxisAngle(Z_AXIS, flex))
      .multiply(_q3.setFromAxisAngle(Y_AXIS, deviation))
      .clone()
    if (index === 0 && frame.trayHold > 1e-3) {
      // Waiter's palm: fingers carry on along the forearm (levelled), palm (+Y) to the sky.
      const up = Y_AXIS.clone().applyQuaternion(sceneQuaternion)
      const along = _v1.subVectors(end, joint)
      along.addScaledVector(up, -along.dot(up))
      if (along.lengthSq() < 1e-8) along.copy(Z_AXIS).applyQuaternion(sceneQuaternion)
      along.normalize()
      const across = _v2.crossVectors(along, up).normalize()
      _m1.makeBasis(along, up, across)
      hand.slerp(_q2.setFromRotationMatrix(_m1), THREE.MathUtils.clamp(frame.trayHold, 0, 1))
    }
    setWorldQuaternion(arm.end, hand)
  })

  // Reach assist for next frame: bend further while a contact is out of reach, ease back after.
  const bend = body.state.reachBend
  const goalBend = overshoot > 0 ? bend + overshoot / tuning.reachLever : overshoot > -0.04 ? bend : 0
  body.state.reachBend = bend + (THREE.MathUtils.clamp(goalBend, 0, tuning.reachBendMax) - bend) * Math.min(1, frame.dt * 5)
  if (overshoot > 0 && overshootAxis.lengthSq() > 1e-8) {
    body.state.reachAxis.lerp(overshootAxis.normalize(), Math.min(1, frame.dt * 6)).normalize()
  } else if (body.state.reachBend < 0.02) {
    body.state.reachAxis.copy(X_AXIS)
  }

  // --- Fingers.
  poseFingers(body, frame)

  body.root.updateMatrixWorld(true)

  // --- Face.
  driveFace(body, frame)
}

function yawOf(quaternion: THREE.Quaternion) {
  const forward = _v1.set(0, 0, 1).applyQuaternion(quaternion)
  return Math.atan2(forward.x, forward.z)
}

function angleDelta(a: number, b: number) {
  let delta = (b - a) % (Math.PI * 2)
  if (delta > Math.PI) delta -= Math.PI * 2
  if (delta < -Math.PI) delta += Math.PI * 2
  return delta
}

/**
 * Step timing for a turn on the spot at `yawRate` rad/s: the step duration (s) and how far ahead
 * of her hips (rad, signed like the turn) a stepping foot lands. Slow turns keep the normal step.
 */
export function turnStepFor(yawRate: number): { duration: number; lead: number } {
  const { step, turnStep } = COMPANION_BODY_TUNING
  const speed = Math.abs(yawRate)
  if (!(speed > turnStep.from)) return { duration: step.duration, lead: 0 }
  const duration = THREE.MathUtils.clamp(turnStep.arc / speed, turnStep.minDuration, step.duration)
  // Eased in from `from`, so a slow glance round does not make her feet jump ahead.
  const ease = THREE.MathUtils.smoothstep(speed, turnStep.from, turnStep.from * 2.5)
  return { duration, lead: yawRate * duration * turnStep.lead * ease }
}

/** Stance ankle in skeleton-model metres (heel lifted so the toe stays on the floor). */
function stanceAnkle(body: CompanionBody, leg: Limb, stance: { x: number; z: number; yaw: number; pitch: number }, out: THREE.Vector3) {
  const ankle = body.rest.get(leg.end)!.modelPosition
  const toe = body.rest.get(body.bones.get(limbBone(leg.side, 'Toe0'))!)!.modelPosition
  const toeOffset = _v2.subVectors(toe, ankle).applyQuaternion(_q2.setFromEuler(_euler.set(stance.pitch, stance.yaw, 0, 'YXZ')))
  const lift = Math.max(0, toe.y - (ankle.y + toeOffset.y))
  return out.set(stance.x, ankle.y + lift, stance.z)
}

function updatePlant(
  body: CompanionBody,
  plant: FootPlant,
  index: number,
  desired: THREE.Vector3,
  desiredYaw: number,
  frame: CompanionBodyFrame,
  worldScale: number,
  hip: THREE.Vector3,
  legReach: number,
  stepDuration: number = COMPANION_BODY_TUNING.step.duration
): THREE.Vector3 {
  const { step } = COMPANION_BODY_TUNING
  const other = body.state.plants[index === 0 ? 1 : 0]!
  if (!frame.planted || !plant.ready || plant.position.distanceTo(desired) > step.snap * worldScale) {
    plant.position.copy(desired)
    plant.yaw = desiredYaw
    plant.step = null
    plant.ready = frame.planted
    return desired.clone()
  }
  if (plant.step) {
    plant.step.to.copy(desired)
    plant.step.toYaw = desiredYaw
    // An overstretched leg hurries its step.
    const hurry = plant.position.distanceTo(hip) > legReach ? 1.8 : 1
    plant.step.t = Math.min(1, plant.step.t + (frame.dt * hurry) / stepDuration)
    const t = THREE.MathUtils.smoothstep(plant.step.t, 0, 1)
    plant.position.copy(plant.step.from).lerp(plant.step.to, t)
    plant.yaw = plant.step.fromYaw + angleDelta(plant.step.fromYaw, plant.step.toYaw) * t
    const lifted = plant.position.clone()
    lifted.y += Math.sin(plant.step.t * Math.PI) * step.lift * worldScale
    if (plant.step.t >= 1) plant.step = null
    return lifted
  }
  const off = plant.position.distanceTo(desired) / worldScale
  const turned = Math.abs(angleDelta(plant.yaw, desiredYaw))
  // One foot at a time, unless this leg can no longer reach its plant (fast glides).
  const stretched = plant.position.distanceTo(hip) > legReach && off > 0.025
  if (stretched || (!other.step && (off > step.distance || turned > step.yaw))) {
    plant.step = { from: plant.position.clone(), to: desired.clone(), fromYaw: plant.yaw, toYaw: desiredYaw, t: 0 }
  }
  return plant.position.clone()
}

/** Head delta in the torso frame: the brain's head turn blended toward a glance target, within limits. */
function lookDelta(body: CompanionBody, frame: CompanionBodyFrame, hipsTorso: THREE.Quaternion, sceneQuaternion: THREE.Quaternion) {
  const tuning = COMPANION_BODY_TUNING.look
  const state = body.state
  const glance = state.glance
  const time = frame.time
  const brain = new THREE.Quaternion().setFromEuler(_euler.set(frame.headRx, frame.headRy, frame.headRz, 'XYZ'))

  // Glance scheduler: camera, her player, his cards; hold, then back to the brain's pose.
  if (time >= glance.next) {
    const roll = seeded(body)
    const options: Array<'camera' | 'player' | 'cards'> = ['camera']
    if (frame.look.player) options.push('player')
    if (frame.look.cards) options.push('cards', 'cards')
    glance.target = frame.reducedMotion ? 'camera' : options[Math.floor(roll * options.length) % options.length]!
    glance.until = time + tuning.hold[0] + seeded(body) * (tuning.hold[1] - tuning.hold[0])
    glance.next = glance.until + tuning.every[0] + seeded(body) * (tuning.every[1] - tuning.every[0])
  }
  const active = time < glance.until && glance.target !== 'none'
  const goal = active ? frame.look.weight * tuning.weight : 0
  glance.weight += (goal - glance.weight) * Math.min(1, frame.dt * 4)

  const target = glance.target === 'player' ? frame.look.player : glance.target === 'cards' ? frame.look.cards : frame.look.camera
  let yaw = 0
  let pitch = 0
  if (target) {
    const head = body.bones.get(BONE.head)!
    const from = _v1.setFromMatrixPosition(head.matrixWorld)
    const direction = _v2.subVectors(target, from).applyQuaternion(_q3.copy(sceneQuaternion).multiply(hipsTorso).invert())
    yaw = THREE.MathUtils.clamp(Math.atan2(direction.x, direction.z), -tuning.yawLimit, tuning.yawLimit)
    pitch = THREE.MathUtils.clamp(Math.atan2(-direction.y, Math.hypot(direction.x, direction.z)), -tuning.pitchUp, tuning.pitchDown)
  }
  state.yaw = yaw
  state.pitch = pitch
  const look = new THREE.Quaternion().setFromEuler(_euler.set(pitch, yaw, frame.headRz, 'YXZ'))
  return brain.slerp(look, THREE.MathUtils.clamp(glance.weight, 0, 1))
}

type FingerPose = readonly [number, number, number, number, number]
const FINGER_POSES: Record<string, FingerPose> = {
  relaxed: [0.2, 0.22, 0.3, 0.38, 0.46],
  tray: [0.1, 0.08, 0.1, 0.14, 0.2],
  gun: [0.05, 0.02, 1.45, 1.5, 1.5],
  fist: [0.65, 1.5, 1.55, 1.55, 1.5],
  grip: [0.45, 0.85, 0.9, 0.95, 1.0],
  open: [0.05, 0.04, 0.05, 0.07, 0.1],
  pinch: [0.4, 0.55, 0.65, 0.75, 0.85],
  cup: [0.3, 0.42, 0.48, 0.52, 0.58],
}

function fingerPoseFor(frame: CompanionBodyFrame, index: 0 | 1): FingerPose {
  const gesture = frame.gesture
  if (index === 0) {
    if (frame.trayHold > 0.5) return FINGER_POSES.tray!
    if (gesture === 'chaChing') return FINGER_POSES.pinch!
    if (gesture === 'shoulderRub') return FINGER_POSES.cup!
    return FINGER_POSES.relaxed!
  }
  if (frame.cocktailInHand) return FINGER_POSES.grip!
  switch (gesture) {
    case 'cheer': return FINGER_POSES.fist!
    case 'blowKiss': return FINGER_POSES.pinch!
    case 'fan': case 'hairFlip': case 'wave': return FINGER_POSES.open!
    case 'lean': case 'cheekKiss': case 'shoulderRub': case 'peekCards': return FINGER_POSES.cup!
    default: return FINGER_POSES.relaxed!
  }
}

function poseFingers(body: CompanionBody, frame: CompanionBodyFrame) {
  const rate = Math.min(1, frame.dt * 14)
  const rub = frame.gesture === 'chaChing' && !frame.reducedMotion ? Math.sin(frame.time * 22) * 0.25 : 0
  for (const index of [0, 1] as const) {
    const pose = fingerPoseFor(frame, index)
    const curls = body.state.curls[index]!
    body.fingers[index]!.forEach((chain, finger) => {
      const goal = pose[finger]! + (finger <= 1 ? rub : 0)
      curls[finger] = curls[finger]! + (goal - curls[finger]!) * rate
      chain.forEach((phalanx, joint) => {
        // Every digit curls toward the palm about its local +Z (measured on the file).
        phalanx.quaternion.copy(body.rest.get(phalanx)!.localQuaternion).multiply(_q1.setFromAxisAngle(Z_AXIS, curls[finger]! * PHALANX[joint]!))
      })
    })
  }
}

// ---------------------------------------------------------------------------
// Face
// ---------------------------------------------------------------------------

const VISEMES: Record<string, MorphName> = {
  a: 'AA_VI_10_aa', e: 'AA_VI_11_E', i: 'AA_VI_12_I', y: 'AA_VI_12_I', o: 'AA_VI_13_O', u: 'AA_VI_14_U', w: 'AA_VI_14_U',
  p: 'AA_VI_01_PP', b: 'AA_VI_01_PP', m: 'AA_VI_01_PP', f: 'AA_VI_02_FF', v: 'AA_VI_02_FF',
  t: 'AA_VI_04_DD', d: 'AA_VI_04_DD', l: 'AA_VI_04_DD', n: 'AA_VI_08_nn', k: 'AA_VI_05_KK', g: 'AA_VI_05_KK', c: 'AA_VI_05_KK', q: 'AA_VI_05_KK',
  s: 'AA_VI_07_SS', z: 'AA_VI_07_SS', x: 'AA_VI_07_SS', r: 'AA_VI_09_RR', j: 'AA_VI_06_CH', h: 'AA_VI_03_TH',
}

function driveFace(body: CompanionBody, frame: CompanionBodyFrame) {
  // Her generated face is one fixed smile: nothing to drive (see GENERATED_FACE_MESH).
  if (body.generatedFace) return
  const face = frame.face
  const goal: Partial<Record<MorphName, number>> = {}
  const add = (name: MorphName, value: number) => { goal[name] = (goal[name] ?? 0) + value }
  const clamp01 = (value: number) => THREE.MathUtils.clamp(value, 0, 1)
  const smile = clamp01(face.smile)
  const kiss = clamp01(face.kiss)
  const pout = clamp01(face.pout)
  const browUp = clamp01(face.browUp)
  const browAngry = clamp01(face.browAngry)
  const surprise = clamp01(face.surprise ?? 0)
  const squint = clamp01(face.squint) * (1 - surprise)

  // Smile with a slow, one-sided smirk toward her player.
  const smirk = frame.gesture ? 0 : (0.5 + 0.5 * Math.sin(frame.time * 0.31)) * smile
  const near = frame.playerSide === 1 ? 'Left' : 'Right'
  const far = near === 'Left' ? 'Right' : 'Left'
  const smileBase = smile * (1 - kiss) * 0.55
  add('AK_44_MouthSmileLeft', smileBase)
  add('AK_45_MouthSmileRight', smileBase)
  add((near === 'Left' ? 'AK_44_MouthSmileLeft' : 'AK_45_MouthSmileRight'), smirk * 0.28)
  add((far === 'Left' ? 'AK_44_MouthSmileLeft' : 'AK_45_MouthSmileRight'), -smirk * 0.12)
  add('AK_07_CheekSquintLeft', smile * 0.3)
  add('AK_08_CheekSquintRight', smile * 0.3)
  add('AK_28_MouthDimpleLeft', smile * 0.15)
  add('AK_29_MouthDimpleRight', smile * 0.15)
  // Excited: lips part on the cheer and when flustered.
  const open = frame.gesture === 'cheer' ? 0.22 : frame.gesture === 'fan' ? 0.16 : frame.gesture === 'chaChing' ? 0.12 : 0
  add('AK_25_JawOpen', open * smile + surprise * 0.2)
  add('AK_32_MouthFunnel', surprise * 0.12)
  // Kiss and pout.
  add('AK_38_MouthPucker', kiss * 0.9 + pout * 0.35)
  add('AK_32_MouthFunnel', kiss * 0.3)
  add('AK_42_MouthShrugLower', pout * 0.5)
  add('AK_30_MouthFrownLeft', pout * 0.45)
  add('AK_31_MouthFrownRight', pout * 0.45)
  // Brows (smirk side lifts a touch more).
  add('AK_03_BrowInnerUp', Math.max(browUp * 0.55, surprise * 0.6) * (1 - browAngry))
  add('AK_04_BrowOuterUpLeft', Math.max(browUp * 0.6, surprise * 0.55) + (near === 'Left' ? smirk * 0.2 : 0))
  add('AK_05_BrowOuterUpRight', Math.max(browUp * 0.6, surprise * 0.55) + (near === 'Right' ? smirk * 0.2 : 0))
  add('AK_01_BrowDownLeft', browAngry * 0.75)
  add('AK_02_BrowDownRight', browAngry * 0.75)
  // Eyes: blink (index 0 = her left), squint, lids follow a downward look, wide on the cheer.
  const glanceEyes = body.state.glance.weight
  const gazeX = THREE.MathUtils.clamp(face.gazeX + (body.state.yaw / 0.6) * glanceEyes * 0.5, -1, 1)
  const gazeY = THREE.MathUtils.clamp(face.gazeY - (body.state.pitch / 0.4) * glanceEyes * 0.5, -1, 1)
  // A closing lid takes the squint and the wide-eye off with it: on her own face those are lid
  // moves too, and stacked on a full blink or wink they would push the lid past shut.
  const wide = Math.max(frame.gesture === 'cheer' ? 0.3 : 0, surprise * 0.6)
  const lids = [0, 1].map(index => Math.max(clamp01(face.blink[index]!), squint * 0.25 + Math.max(0, -gazeY) * 0.2))
  const eyes = [['AK_09_EyeBlinkLeft', 'AK_19_EyeSquintLeft', 'AK_21_EyeWideLeft'], ['AK_10_EyeBlinkRight', 'AK_20_EyeSquintRight', 'AK_22_EyeWideRight']] as const
  eyes.forEach(([blinkName, squintName, wideName], index) => {
    const open = 1 - lids[index]!
    add(blinkName, lids[index]!)
    add(squintName, (squint * 0.7 + smile * 0.2) * open)
    add(wideName, wide * open)
  })
  // Gaze: + x toward her left = left eye out, right eye in.
  add('AK_15_EyeLookOutLeft', Math.max(0, gazeX))
  add('AK_14_EyeLookInRight', Math.max(0, gazeX))
  add('AK_13_EyeLookInLeft', Math.max(0, -gazeX))
  add('AK_16_EyeLookOutRight', Math.max(0, -gazeX))
  add('AK_17_EyeLookUpLeft', Math.max(0, gazeY))
  add('AK_18_EyeLookUpRight', Math.max(0, gazeY))
  add('AK_11_EyeLookDownLeft', Math.max(0, -gazeY))
  add('AK_12_EyeLookDownRight', Math.max(0, -gazeY))
  // Talk: one viseme per letter at ~13 letters a second while a line shows.
  if (frame.talking) {
    const letters = frame.talking.toLowerCase().replace(/[^a-z ]/g, '')
    const at = frame.time * 13
    const letter = letters[Math.floor(at) % Math.max(1, letters.length)] ?? ' '
    const viseme = VISEMES[letter] ?? 'AA_VI_00_Sil'
    // Softer under a kiss or a pout (those already shape the lips; both at full would fold them).
    const pulse = (0.55 + 0.25 * Math.sin(at * Math.PI)) * (1 - 0.6 * Math.max(kiss, pout))
    add(viseme, pulse)
    if (viseme !== 'AA_VI_00_Sil') add('AK_25_JawOpen', 0.08)
  }

  // Smooth toward the goals (blinks fast, the rest a touch softer) and write to every face mesh.
  const current = body.state.morph
  for (const name of COMPANION_MORPHS) {
    const target = clamp01(goal[name] ?? 0)
    // Lids follow the brain's blink curve as it is (it already eases), so a blink shuts fully
    // on any frame rate; visemes are quick; everything else a touch softer.
    const rate = Math.min(1, frame.dt * (name.includes('Blink') ? 90 : name.startsWith('AA_VI') ? 40 : 14))
    const value = (current[name] ?? 0) + (target - (current[name] ?? 0)) * rate
    current[name] = value
    for (const binding of body.morphs) {
      const index = binding.indices[name]
      if (index !== undefined) binding.mesh.morphTargetInfluences![index] = value
    }
  }
}

// ---------------------------------------------------------------------------

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      value => {
        globalThis.clearTimeout(timeout)
        resolve(value)
      },
      error => {
        globalThis.clearTimeout(timeout)
        reject(error)
      }
    )
  })
}

