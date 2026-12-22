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
import type { ArmLayer, CompanionPose, FootPose, HandShape } from './companionMotion'
// Head / body: applyAvatarLightingPatch with a per-pixel skin mask; hair: the
// players' shared program (setAvatarSurfaceRole 'hair' + applyAvatarSurfaceLook).

/**
 * Lady Luck's realistic body: a Microsoft Rocketbox avatar (MIT) converted to
 * GLB (scripts/convert-rocketbox.mjs), skinned to a 3ds Max Biped skeleton
 * ("Bip01_*" after three's name sanitising) with ARKit-style facial morph
 * targets on the Head and Hair meshes (the Hair mesh also carries the lashes
 * and brows, so every face morph is written to both).
 *
 * companionPerformance.ts decides how she moves. Each frame it hands this module
 * a CompanionPose and this module poses the real bones in world space:
 *  - spine / neck / head: model-axis deltas on the bind pose (never Euler on
 *    Biped bone axes), spread over Spine..Spine2 and Neck/Head;
 *  - Biped quirks handled: the thighs hang off Bip01_Spine and the clavicles off
 *    Bip01_Neck, so both are re-pinned to the pelvis / Spine2 frame every frame;
 *  - arms and legs: analytic two-bone IK with full bases (bone +X along the
 *    limb, hinge = bone Z, flexion = child toward bone -Y; verified on the file);
 *  - feet: placed in world space by their ball, rolling over ball or heel, toes flat;
 *  - arms: blended round the shoulder, elbow kept on its natural side and off her body,
 *    hands by where the palm and fingers point, within what a wrist and forearm can do.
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
  /** Cumulative share of the brain's torso rotation on Bip01_Spine, Spine1, Spine2. */
  spine: [0.3, 0.65, 1] as const,
  /** Share of the head rotation taken by the neck (the rest goes on Bip01_Head). */
  neckShare: 0.35,
  /** Clavicle lift (rad) as a hand goes from her side to above her shoulder. */
  shrug: 0.3,
  /** Heel behind the ankle (metres): the point a foot lands on. */
  heel: 0.045,
  /**
   * What her arms may do: nearest / farthest hand (share of the arm's length; never quite straight),
   * how fast the elbow may swing round (rad / s), how far a wrist bends and a forearm turns over from
   * its natural hang (rad), and how thick the forearm is (metres) when it keeps off her body.
   */
  arm: { nearest: 0.34, farthest: 0.985, elbowRate: 7, wristBend: 1.05, forearmTurn: 1.45, radius: 0.03 },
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
  /** Her loose hair hangs on this one (scripts/lady-luck-hair.mjs): the old tongue bone, free since her face is one fixed smile. */
  hair: 'Bip01_MTongue',
  eyes: ['Bip01_LEye', 'Bip01_REye'] as const,
}
const SIDES = ['L', 'R'] as const
const limbBone = (side: 'L' | 'R', name: string) => `Bip01_${side}_${name}`
const FINGERS = ['Finger0', 'Finger1', 'Finger2', 'Finger3', 'Finger4'] as const
/** Per-phalanx share of a finger's curl (base, middle, tip). */
const PHALANX = [1, 1.1, 0.8] as const

export function getCompanionRequiredBones(): string[] {
  const names: string[] = [BONE.root, BONE.pelvis, ...BONE.spine, BONE.neck, BONE.head, BONE.hair, ...BONE.eyes]
  for (const side of SIDES) {
    for (const part of ['Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Thigh', 'Calf', 'Foot', 'Toe0']) names.push(limbBone(side, part))
    for (const finger of FINGERS) for (const suffix of ['', '1', '2']) names.push(limbBone(side, `${finger}${suffix}`))
  }
  return names
}

// ---------------------------------------------------------------------------
// Brain -> body frame
// ---------------------------------------------------------------------------

export interface CompanionBodyFrame {
  time: number
  dt: number
  /** Everything from the neck down, and the head's turn (companionPerformance.ts). */
  pose: CompanionPose
  /** Face channels (0..1 unless noted); only the stock heads can show them (see GENERATED_FACE_MESH). */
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
  gesture: string | null
  /** Line currently shown (visemes), or null. */
  talking: string | null
  /** x sign (her frame) of the side her player is on. */
  playerSide: 1 | -1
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
/** Her height in the file (m), crown of her head to the floor; her hair may rise a little above it. */
const COMPANION_BIND_HEIGHT = 1.7531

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
  // Her size goes by her own height: hair that stands a little higher must not make her smaller.
  return { url, scene, sourceHeight: Math.min(sourceHeight, COMPANION_BIND_HEIGHT) }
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

interface SoftPart { last: THREE.Vector3; speed: THREE.Vector3; offset: THREE.Vector3; velocity: THREE.Vector3 }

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
    /** The back of each hip (where the slap lands), on the pelvis. */
    seat: [THREE.Vector3, THREE.Vector3]
    mouth: THREE.Vector3
    crown: THREE.Vector3
    headCenter: THREE.Vector3
    eye: [THREE.Vector3, THREE.Vector3]
  }
  toes: [THREE.Bone, THREE.Bone]
  /** Bind foot: ankle behind and above the ball (metres), and how far each foot turns out (rad). */
  foot: { back: number; up: number; yaw: number }
  /** Fading (setCompanionPresence): the shared dissolve uniform, the hair materials, and what casts or shows whole. */
  fade: { value: number }
  /** Soft follow-through of her chest (xyz, metres, chest frame) and seat, for the body shader; and the tucked bills. */
  sway: { chest: { value: THREE.Vector3 }; seat: { value: THREE.Vector3 } }
  bills: { mesh: THREE.SkinnedMesh; bind: THREE.Matrix4 } | null
  faded: Array<{ material: THREE.MeshStandardMaterial; kind: 'hair' | 'fringe' }>
  casters: THREE.Mesh[]
  gold: THREE.Mesh[]
  state: {
    curls: [number[], number[]]
    morph: Partial<Record<MorphName, number>>
    /** Side each elbow bent to last frame (bind-frame direction). */
    elbow: [THREE.Vector3, THREE.Vector3]
    presence: number
    /** Follow-through springs: where each soft part's anchor was, its speed, and the offset and its speed (metres, body frame). */
    soft: [SoftPart, SoftPart]
    /** Her hair behind her head: turn, nod and tilt off it (rad), their speeds, and her head last frame. */
    hair: { angle: THREE.Vector3; speed: THREE.Vector3; head: THREE.Quaternion; at: THREE.Vector3; drift: THREE.Vector3 }
    /** frame.time of the last drive: after a gap (she was hidden) her arms start fresh. */
    lastTime: number
    /** Diagnostics, last frame: ankle miss (metres), hand target out of reach (metres), wrist bend and forearm turn (rad). */
    footGap: [number, number]
    armGap: [number, number]
    wrist: [number, number]
    forearm: [number, number]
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
  const fade = { value: 1 }
  const sway = { chest: { value: new THREE.Vector3() }, seat: { value: new THREE.Vector3() } }
  let bills: CompanionBody['bills'] = null
  const faded: CompanionBody['faded'] = []
  const casters: THREE.Mesh[] = []
  const morphs: MorphBinding[] = []
  const skeletons = new Set<THREE.Skeleton>()
  const fringes: THREE.SkinnedMesh[] = []
  let generatedFace = false
  let crown = new THREE.Vector3(0, template.sourceHeight, 0)
  scene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isMesh || Array.isArray(mesh.material)) return
    if (mesh.name === GENERATED_FACE_MESH) generatedFace = true
    mesh.castShadow = true
    casters.push(mesh)
    mesh.receiveShadow = AVATAR_RECEIVE_SHADOWS
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton)
    const source = mesh.material as THREE.MeshStandardMaterial
    const role = surfaceRoleFor(mesh.name, source)
    const material = createSurfaceMaterial(source, role, fade, sway)
    if (mesh.name === 'Bills' && mesh.isSkinnedMesh) bills = { mesh, bind: mesh.bindMatrix.clone() }
    if (role === 'hair') faded.push({ material, kind: 'hair' })
    mesh.material = material
    materials.push(material)
    if (role === 'hair') {
      crown = topVertex(mesh.geometry) ?? crown
      if (mesh.isSkinnedMesh) {
        const fringeMaterial = createSurfaceMaterial(source, 'fringe', fade, sway)
        faded.push({ material: fringeMaterial, kind: 'fringe' })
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
    seat: [1, -1].map(side => toLocal(BONE.pelvis, backOfHip(scene, side as 1 | -1))) as [THREE.Vector3, THREE.Vector3],
    mouth: toLocal(BONE.head, new THREE.Vector3(0, eyeRest[0]!.y - 0.057, (eyeRest[0]!.z + 0.045))),
    crown: toLocal(BONE.head, crown.clone().add(new THREE.Vector3(0, -0.012, 0))),
    headCenter: toLocal(BONE.head, headCenter),
    eye: BONE.eyes.map(name => toLocal(name, rest.get(bone(name))!.modelPosition.clone().add(new THREE.Vector3(0, 0, 0.012)))) as [THREE.Vector3, THREE.Vector3],
  }

  // A gold bangle on her right wrist (real metal; the room's environment reflects in it).
  const gold = new THREE.MeshStandardMaterial({ name: 'lady-luck-gold', color: '#e8b84e', metalness: 1, roughness: 0.24 })
  materials.push(gold)
  const accessoryGeometries: THREE.BufferGeometry[] = []
  let bangle: THREE.Mesh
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
    const mesh = bangle = accessory(ring, limbBone('R', 'Forearm'), hand.clone().addScaledVector(axis, -0.03), new THREE.Euler())
    // Torus axis (+Z) onto the forearm axis, in the forearm's frame.
    const local = axis.clone().applyQuaternion(rest.get(bone(limbBone('R', 'Forearm')))!.modelQuaternion.clone().invert())
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), local)
  }

  const modelScale = COMPANION_BODY_TUNING.height / template.sourceHeight
  const root = new THREE.Group()
  root.name = 'lady-luck-body'
  root.scale.setScalar(modelScale)
  root.add(scene)

  const toes = SIDES.map(side => bone(limbBone(side, 'Toe0'))) as [THREE.Bone, THREE.Bone]
  const ankleRest = rest.get(legs[0].end)!.modelPosition
  const toeRest = rest.get(toes[0])!.modelPosition
  const foot = {
    back: Math.hypot(toeRest.x - ankleRest.x, toeRest.z - ankleRest.z),
    up: ankleRest.y - toeRest.y,
    yaw: Math.atan2(toeRest.x - ankleRest.x, toeRest.z - ankleRest.z),
  }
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
    toes,
    foot,
    fade,
    sway,
    bills,
    faded,
    casters,
    gold: [bangle],
    state: {
      curls: [[0.2, 0.25, 0.3, 0.35, 0.4], [0.2, 0.25, 0.3, 0.35, 0.4]],
      morph: {},
      elbow: [new THREE.Vector3(), new THREE.Vector3()],
      presence: 1,
      soft: [makeSoftPart(), makeSoftPart()],
      hair: { angle: new THREE.Vector3(), speed: new THREE.Vector3(), head: new THREE.Quaternion(), at: new THREE.Vector3(), drift: new THREE.Vector3() },
      lastTime: -Infinity,
      footGap: [0, 0],
      armGap: [0, 0],
      wrist: [0, 0],
      forearm: [0, 0],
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

/**
 * Bind-pose falloff of the two soft parts (metres): strongest where they stand out, nothing at the ribs,
 * the band of her top, her back or the waist. The offsets are millimetres.
 */
const SOFT_SURFACE = /* glsl */ `
  {
    vec3 llChest = vec3(abs(position.x) - 0.072, position.y - 1.225, position.z - 0.135) / vec3(0.055, 0.05, 0.055);
    vec3 llSeat = vec3(abs(position.x) - 0.082, position.y - 0.88, position.z + 0.17) / vec3(0.065, 0.06, 0.06);
    transformed += ladyLuckChest * exp(-dot(llChest, llChest)) + ladyLuckSeat * exp(-dot(llSeat, llSeat));
  }
`

/** Dissolves her in and out (setCompanionPresence) by a fine even noise. */
const FADE_SURFACE = /* glsl */ `
  if (ladyLuckFade < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= ladyLuckFade) discard;
`

function createSurfaceMaterial(source: THREE.MeshStandardMaterial, kind: SurfaceKind, fade: { value: number }, sway: CompanionBody['sway']): THREE.MeshStandardMaterial {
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
        shader.uniforms.ladyLuckFade = fade
        shader.uniforms.ladyLuckChest = sway.chest
        shader.uniforms.ladyLuckSeat = sway.seat
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nuniform vec3 ladyLuckChest;\nuniform vec3 ladyLuckSeat;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n${SOFT_SURFACE}`)
        shader.fragmentShader = applyAvatarLightingPatch(
          shader.fragmentShader.replace('#include <common>', '#include <common>\nfloat ladyLuckSkin = 0.0;\nuniform float ladyLuckFade;'),
          fill
        ).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${BODY_SURFACE}`)
          .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${FADE_SURFACE}`)
      }
      material.customProgramCacheKey = () => 'lady-luck-body-pbr-v4'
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

/** The surface at the back of one hip in the bind pose, read off her body mesh. */
function backOfHip(scene: THREE.Object3D, side: 1 | -1): THREE.Vector3 {
  const point = new THREE.Vector3(side * 0.08, 0.88, -0.16)
  let nearest = Infinity
  scene.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || mesh.name !== 'Body') return
    const position = mesh.geometry.getAttribute('position')
    for (let index = 0; index < position.count; index += 1) {
      const z = position.getZ(index)
      if (z > -0.08) continue
      const off = Math.hypot(position.getX(index) - side * 0.08, position.getY(index) - 0.88)
      if (off < nearest) {
        nearest = off
        point.z = z
      }
    }
  })
  return point
}

// ---------------------------------------------------------------------------
// Anchors (world space)
// ---------------------------------------------------------------------------

export type CompanionBodyAnchor =
  | 'palmLeft' | 'palmRight' | 'seatLeft' | 'seatRight' | 'mouth' | 'crown' | 'headCenter' | 'eyeLeft' | 'eyeRight'

export function getCompanionBodyAnchor(body: CompanionBody, anchor: CompanionBodyAnchor, out: THREE.Vector3): THREE.Vector3 {
  const { anchors } = body
  switch (anchor) {
    case 'palmLeft': return out.copy(anchors.palm[0]).applyMatrix4(body.arms[0].end.matrixWorld)
    case 'palmRight': return out.copy(anchors.palm[1]).applyMatrix4(body.arms[1].end.matrixWorld)
    case 'seatLeft': return out.copy(anchors.seat[0]).applyMatrix4(body.bones.get(BONE.pelvis)!.matrixWorld)
    case 'seatRight': return out.copy(anchors.seat[1]).applyMatrix4(body.bones.get(BONE.pelvis)!.matrixWorld)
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

/** World point / direction of something fixed to a bone, given in bind-pose coordinates. */
function carryPoint(body: CompanionBody, bone: THREE.Bone, bind: THREE.Vector3, out: THREE.Vector3) {
  return out.copy(bind).applyMatrix4(body.rest.get(bone)!.modelInverse).applyMatrix4(bone.matrixWorld)
}
function carryTurn(body: CompanionBody, bone: THREE.Bone, out: THREE.Quaternion) {
  return worldQuaternion(bone, out).multiply(_q3.copy(body.rest.get(bone)!.modelQuaternion).invert())
}

/** Shortest-arc turn of unit vector `from` toward `to` by share `t` (in place). */
function slerpDirection(from: THREE.Vector3, to: THREE.Vector3, t: number) {
  const dot = THREE.MathUtils.clamp(from.dot(to), -1, 1)
  const angle = Math.acos(dot)
  if (angle < 1e-4) return from.lerp(to, t).normalize()
  const s = Math.sin(angle)
  if (s < 1e-3) return from.lerp(to, t).normalize()
  const a = Math.sin((1 - t) * angle) / s
  const b = Math.sin(t * angle) / s
  return from.multiplyScalar(a).addScaledVector(to, b).normalize()
}

/**
 * Where the hand goes, once the layers are blended: from the shoulder (metres), the elbow's side, and
 * how the hand sits on its forearm (wrist bend, forearm turn: relative, so a blend can never wring it).
 */
interface ArmGoal {
  direction: THREE.Vector3
  length: number
  elbow: THREE.Vector3
  bend: THREE.Quaternion
  twist: number
}
const armGoal: ArmGoal = { direction: new THREE.Vector3(), length: 0, elbow: new THREE.Vector3(), bend: new THREE.Quaternion(), twist: 0 }
const layerWrist: { bend: THREE.Quaternion; twist: number } = { bend: new THREE.Quaternion(), twist: 0 }
const wristRoot = new THREE.Vector3()
const wristSide = new THREE.Vector3()
const wristX = new THREE.Vector3()
const wristY = new THREE.Vector3()
const wristZ = new THREE.Vector3()
const wristJoint = new THREE.Vector3()
const wristEnd = new THREE.Vector3()
const wristTurn = new THREE.Quaternion()

/** How a hand turned like `hand` sits on the forearm of an arm that reaches `direction` * `length` with its elbow to `elbow`: within a wrist's range. */
function wristFor(body: CompanionBody, limb: Limb, direction: THREE.Vector3, length: number, elbow: THREE.Vector3, hand: THREE.Quaternion) {
  const { arm: limits } = COMPANION_BODY_TUNING
  const reach = limb.upperLength + limb.lowerLength
  wristSide.copy(elbow).addScaledVector(direction, -elbow.dot(direction)).normalize()
  wristRoot.set(0, 0, 0)
  const target = wristEnd.copy(direction).multiplyScalar(THREE.MathUtils.clamp(length, reach * limits.nearest, reach * limits.farthest)).clone()
  solveCompanionJoint(wristRoot, target, limb.upperLength, limb.lowerLength, wristSide, wristJoint, wristEnd)
  // The hinge is square to the plane of the arm; the forearm bone runs along the forearm.
  wristX.copy(wristJoint).normalize()
  wristY.copy(wristSide).addScaledVector(wristX, -wristSide.dot(wristX)).normalize()
  wristZ.crossVectors(wristX, wristY)
  wristX.subVectors(wristEnd, wristJoint).normalize()
  wristY.crossVectors(wristZ, wristX)
  const relative = wristTurn.setFromRotationMatrix(_m1.makeBasis(wristX, wristY, wristZ)).multiply(body.rest.get(limb.end)!.localQuaternion).invert().multiply(hand)
  // Forearm turn (about the fingers' axis) and what is left for the wrist to bend.
  let twist = 2 * Math.atan2(relative.x, relative.w)
  twist = angleDelta(0, twist)
  const bend = layerWrist.bend.copy(relative).multiply(_q3.setFromAxisAngle(X_AXIS, -twist))
  if (bend.w < 0) bend.set(-bend.x, -bend.y, -bend.z, -bend.w)
  const angle = 2 * Math.acos(THREE.MathUtils.clamp(bend.w, -1, 1))
  if (angle > limits.wristBend) bend.slerp(IDENTITY, 1 - limits.wristBend / angle)
  layerWrist.twist = THREE.MathUtils.clamp(twist, -limits.forearmTurn, limits.forearmTurn)
  return layerWrist
}

const layerPoint = new THREE.Vector3()
const layerElbow = new THREE.Vector3()
const layerFingers = new THREE.Vector3()
const layerPalm = new THREE.Vector3()
const layerSide = new THREE.Vector3()
const layerHand = new THREE.Quaternion()
const frameTurn = new THREE.Quaternion()
const chestTurn = new THREE.Quaternion()
const shoulderAt = new THREE.Vector3()

/**
 * Blends an arm's layers. Positions blend round the shoulder (direction and distance), so a hand on
 * its way from her hip to her hair goes round the front of her, never through her.
 */
function blendArmLayers(body: CompanionBody, limb: Limb, layers: readonly ArmLayer[], count: number, shoulder: THREE.Vector3, worldScale: number, side: 1 | -1): ArmGoal {
  const chest = body.bones.get(BONE.spine[2])!
  carryTurn(body, chest, chestTurn)
  for (let index = 0; index < count; index += 1) {
    const layer = layers[index]!
    if (layer.frame === 'world') {
      layerPoint.copy(layer.wrist)
      frameTurn.copy(chestTurn)
    } else {
      const bone = layer.frame === 'chest' ? chest : body.bones.get(layer.frame === 'pelvis' ? BONE.pelvis : BONE.head)!
      carryPoint(body, bone, layer.wrist, layerPoint)
      if (layer.frame === 'chest') frameTurn.copy(chestTurn)
      else carryTurn(body, bone, frameTurn)
    }
    layerPoint.sub(shoulder).multiplyScalar(1 / worldScale)
    const length = layerPoint.length()
    layerPoint.multiplyScalar(1 / Math.max(length, 1e-6))
    layerElbow.copy(layer.elbow).normalize().applyQuaternion(chestTurn)
    // Hand bone: +X along the fingers, +Y out of the palm.
    layerFingers.copy(layer.fingers).normalize()
    layerPalm.copy(layer.palm).addScaledVector(layerFingers, -layer.palm.dot(layerFingers)).normalize()
    layerSide.crossVectors(layerFingers, layerPalm)
    layerHand.setFromRotationMatrix(_m1.makeBasis(layerFingers, layerPalm, layerSide)).premultiply(frameTurn)
    const wrist = wristFor(body, limb, layerPoint, length, layerElbow, layerHand)
    if (index === 0) {
      armGoal.direction.copy(layerPoint)
      armGoal.length = length
      armGoal.elbow.copy(layerElbow)
      armGoal.bend.copy(wrist.bend)
      armGoal.twist = wrist.twist
      continue
    }
    const w = THREE.MathUtils.clamp(layer.weight, 0, 1)
    const swung = armGoal.direction.angleTo(layerPoint)
    slerpDirection(armGoal.direction, layerPoint, w)
    // On a long way up or down the hand goes out to her side and round, not up her front.
    const wide = Math.sin(Math.PI * w) * THREE.MathUtils.smoothstep(swung, 0.9, 2.2) * 0.75
    if (wide > 1e-3) armGoal.direction.addScaledVector(layerSide.set(side, 0, 0.25).applyQuaternion(chestTurn), wide).normalize()
    armGoal.length += (length - armGoal.length) * w
    armGoal.elbow.lerp(layerElbow, w)
    armGoal.bend.slerp(wrist.bend, w)
    armGoal.twist += (wrist.twist - armGoal.twist) * w
  }
  return armGoal
}

/** Her outline at a height (bind pose, metres): half width, front, back. Arms keep off it. */
const BODY_OUTLINE: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.8, 0.2, 0.088, -0.16], [0.88, 0.19, 0.086, -0.188], [0.94, 0.15, 0.08, -0.165], [1.0, 0.124, 0.07, -0.116], [1.08, 0.1, 0.074, -0.09],
  [1.16, 0.108, 0.1, -0.093], [1.22, 0.13, 0.16, -0.11], [1.28, 0.14, 0.146, -0.137], [1.34, 0.142, 0.07, -0.147],
]

/** How far (metres) a bind-frame point is inside her outline plus `margin`, or 0. */
export function insideCompanionOutline(point: THREE.Vector3, margin: number): number {
  const rows = BODY_OUTLINE
  if (point.y < rows[0]![0] || point.y > rows[rows.length - 1]![0]) return 0
  let index = 0
  while (index < rows.length - 2 && rows[index + 1]![0] < point.y) index += 1
  const a = rows[index]!
  const b = rows[index + 1]!
  const t = (point.y - a[0]) / (b[0] - a[0])
  const at = (k: 1 | 2 | 3) => a[k] + (b[k] - a[k]) * t
  const half = at(1) + margin
  const front = at(2) + margin
  const back = at(3) - margin
  const middle = (front + back) / 2
  const r = Math.hypot(point.x / half, (point.z - middle) / ((front - back) / 2))
  return r >= 1 ? 0 : (1 - r) * half
}

const elbowSide = new THREE.Vector3()
const elbowTry = new THREE.Vector3()
const forearmPoint = new THREE.Vector3()
const ELBOW_TRIES = [0, 0.2, -0.2, 0.4, -0.4, 0.65, -0.65, 0.95, -0.95, 1.3, -1.3] as const

/** Solves one arm to its goal: elbow on its natural side and off her body, wrist and forearm within what a wrist does. */
function solveArm(body: CompanionBody, limb: Limb, index: 0 | 1, goal: ArmGoal, shoulder: THREE.Vector3, worldScale: number, dt: number, fresh: boolean) {
  const { arm: limits } = COMPANION_BODY_TUNING
  const reach = limb.upperLength + limb.lowerLength
  const distance = THREE.MathUtils.clamp(goal.length, reach * limits.nearest, reach * limits.farthest)
  const target = new THREE.Vector3().copy(goal.direction).multiplyScalar(distance * worldScale).add(shoulder)
  body.state.armGap[index] = Math.abs(goal.length - distance)
  const chest = body.bones.get(BONE.spine[2])!
  const chestRest = body.rest.get(chest)!
  const toChest = _m1.copy(chest.matrixWorld).invert().premultiply(chestRest.model).clone()

  // The elbow's side: the wanted one, swung clear of her body if the arm would cut into it.
  elbowSide.copy(goal.elbow).addScaledVector(goal.direction, -goal.elbow.dot(goal.direction))
  if (elbowSide.lengthSq() < 1e-6) elbowSide.set(0, -1, 0).addScaledVector(goal.direction, goal.direction.y)
  elbowSide.normalize()
  const joint = new THREE.Vector3()
  const end = new THREE.Vector3()
  let best = elbowSide
  let bestDepth = Infinity
  for (const swing of ELBOW_TRIES) {
    const candidate = elbowTry.copy(elbowSide).applyAxisAngle(goal.direction, swing).clone()
    solveCompanionJoint(shoulder, target, limb.upperLength * worldScale, limb.lowerLength * worldScale, candidate, joint, end)
    let depth = 0
    for (const share of [0, 0.35, 0.7] as const) {
      forearmPoint.copy(joint).lerp(end, share).applyMatrix4(toChest)
      depth = Math.max(depth, insideCompanionOutline(forearmPoint, limits.radius))
    }
    if (depth < bestDepth - 0.004) {
      bestDepth = depth
      best = candidate
    }
    if (depth <= 0) break
  }
  // Swung round at a human pace: the side it bends to can never flip in a frame.
  const memory = body.state.elbow[index]
  carryTurn(body, chest, chestTurn)
  if (fresh || memory.lengthSq() < 0.5) memory.copy(best).applyQuaternion(_q3.copy(chestTurn).invert())
  else {
    const last = _v5.copy(memory).applyQuaternion(chestTurn)
    last.addScaledVector(goal.direction, -last.dot(goal.direction))
    if (last.lengthSq() > 1e-4) {
      last.normalize()
      const angle = last.angleTo(best)
      const most = limits.elbowRate * dt
      if (angle > most) best = slerpDirection(last.clone(), best, most / angle)
    }
    memory.copy(best).applyQuaternion(_q3.copy(chestTurn).invert())
  }
  solveCompanionJoint(shoulder, target, limb.upperLength * worldScale, limb.lowerLength * worldScale, best, joint, end)
  // Straight arms keep the bend plane of the elbow's side, so the upper arm never spins on its axis.
  orientChain(limb, shoulder, joint, end, best)

  // Turning the palm over is the forearm's work: the bone takes half of the turn, so neither the
  // elbow nor the wrist wrings.
  const lower = worldQuaternion(limb.lower, new THREE.Quaternion())
  const hand = lower.clone().multiply(body.rest.get(limb.end)!.localQuaternion).multiply(goal.bend).multiply(_q3.setFromAxisAngle(X_AXIS, goal.twist))
  body.state.wrist[index] = 2 * Math.acos(THREE.MathUtils.clamp(Math.abs(goal.bend.w), -1, 1))
  body.state.forearm[index] = goal.twist
  setWorldQuaternion(limb.lower, lower.multiply(_q3.setFromAxisAngle(X_AXIS, goal.twist * 0.5)))
  setWorldQuaternion(limb.end, hand)
}

const ankleAt = new THREE.Vector3()

/**
 * Ankle (world) for a foot rolling on its ball (heel up) or its heel (toes up). `ball` is the toe
 * joint on the floor; the bind foot's ankle sits behind and above it.
 */
function footAnkle(foot: FootPose, pitch: number, back: number, up: number, heel: number, worldScale: number, out: THREE.Vector3) {
  const c = Math.cos(pitch)
  const s = Math.sin(pitch)
  let along: number
  let height: number
  if (pitch >= 0) {
    along = -(back * c - up * s)
    height = up * c + back * s
  } else {
    // Toes up: turning on the heel, which stays where the flat foot has it.
    along = -(back + heel) + heel * c + up * s
    height = up * c - heel * s
  }
  out.copy(foot.ball)
  out.x += Math.sin(foot.yaw) * along * worldScale
  out.z += Math.cos(foot.yaw) * along * worldScale
  out.y += (height + foot.lift) * worldScale
  return out
}

/** Poses every driven bone and face morph for one frame. */
export function driveCompanionBody(body: CompanionBody, frame: CompanionBodyFrame): void {
  if (body.state.disposed) return
  const tuning = COMPANION_BODY_TUNING
  const { scene } = body
  const { pose } = frame
  body.root.updateMatrixWorld(true)
  const sceneQuaternion = worldQuaternion(scene, _qs).clone()
  const worldScale = scene.matrixWorld.getMaxScaleOnAxis()
  const bone = (name: string) => body.bones.get(name)!
  const fresh = frame.time - body.state.lastTime > 0.25 || frame.time < body.state.lastTime
  body.state.lastTime = frame.time

  // --- Pelvis: its place over the feet and its turn.
  const root = bone(BONE.root)
  const rootRest = body.rest.get(root)!
  root.position.copy(rootRest.localPosition).add(pose.pelvisOffset)
  root.quaternion.copy(rootRest.localQuaternion)
  refresh(root)
  const hips = pose.pelvis
  const torso = pose.chest
  const hipsTorso = new THREE.Quaternion().copy(hips).multiply(torso)
  setWorldQuaternion(bone(BONE.pelvis), modelDelta(body, bone(BONE.pelvis), hips, sceneQuaternion, _q1))

  // --- Spine, neck and head: turns in model axes, spread over the bones.
  BONE.spine.forEach((name, index) => {
    const share = _q2.copy(IDENTITY).slerp(torso, tuning.spine[index]!)
    const delta = share.premultiply(hips)
    setWorldQuaternion(bone(name), modelDelta(body, bone(name), delta, sceneQuaternion, _q1))
  })
  const neckDelta = _q2.copy(IDENTITY).slerp(pose.head, tuning.neckShare).premultiply(hipsTorso)
  setWorldQuaternion(bone(BONE.neck), modelDelta(body, bone(BONE.neck), neckDelta, sceneQuaternion, _q1))
  const fullHead = _q2.copy(hipsTorso).multiply(pose.head)
  setWorldQuaternion(bone(BONE.head), modelDelta(body, bone(BONE.head), fullHead, sceneQuaternion, _q1))

  // --- Thighs hang off Bip01_Spine: pin the hip joints to the pelvis.
  const pelvis = bone(BONE.pelvis)
  for (const leg of body.legs) setWorldPosition(leg.upper, carryPoint(body, pelvis, body.rest.get(leg.upper)!.modelPosition, _v4))

  // --- Legs: from the hip joints to feet that are really on the floor.
  const pelvisYaw = yawOf(_q2.copy(sceneQuaternion).multiply(hips))
  body.legs.forEach((leg, index) => {
    const foot = pose.feet[index]!
    const { back, up, yaw: bindYaw } = body.foot
    const side = index === 0 ? 1 : -1
    const hip = new THREE.Vector3().setFromMatrixPosition(leg.upper.matrixWorld)
    // A leg at full stretch rolls up onto the ball of the foot; it never pulls the foot off its place.
    const legLength = (leg.upperLength + leg.lowerLength) * 0.9995 * worldScale
    let pitch = foot.pitch
    const ankle = footAnkle(foot, pitch, back, up, tuning.heel, worldScale, ankleAt)
    for (let tries = 0; tries < 12 && ankle.distanceTo(hip) > legLength; tries += 1) {
      pitch += 0.06
      footAnkle(foot, pitch, back, up, tuning.heel, worldScale, ankle)
    }
    // The knee points between her hips and her toes, a touch outward.
    const kneeYaw = pelvisYaw + angleDelta(pelvisYaw, foot.yaw) * 0.55 + side * 0.04
    const pole = new THREE.Vector3(Math.sin(kneeYaw), 0, Math.cos(kneeYaw))
    const joint = new THREE.Vector3()
    const end = new THREE.Vector3()
    solveCompanionJoint(hip, ankle, leg.upperLength * worldScale, leg.lowerLength * worldScale, pole, joint, end)
    // Bone -Y is the way the shin bends (back), so +Y is the kneecap.
    orientChain(leg, hip, joint, end, pole)
    const footYaw = angleDelta(yawOf(sceneQuaternion), foot.yaw) - side * bindYaw
    // Heel up / toes up about the foot's own side axis, then its yaw.
    const across = new THREE.Vector3(Math.cos(side * bindYaw), 0, -Math.sin(side * bindYaw))
    const footDelta = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, footYaw).multiply(_q3.setFromAxisAngle(across, pitch))
    setWorldQuaternion(leg.end, modelDelta(body, leg.end, footDelta, sceneQuaternion, _q1))
    // The toes stay flat while the heel comes up, and trail when the foot is off the floor.
    const toes = Math.min(pitch, 0) + Math.max(pitch, 0) * THREE.MathUtils.clamp(foot.lift / 0.03, 0, 1) * 0.7
    const toeDelta = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, footYaw).multiply(_q3.setFromAxisAngle(across, toes))
    const toe = body.toes[index]!
    setWorldQuaternion(toe, modelDelta(body, toe, toeDelta, sceneQuaternion, _q1))
    body.state.footGap[index] = _v1.setFromMatrixPosition(leg.end.matrixWorld).distanceTo(ankle) / worldScale
  })

  // --- Arms. Clavicles hang off the neck in a Biped: they ride the Spine2 frame, lifting with the hand.
  const spine2 = bone(BONE.spine[2])
  body.arms.forEach((limb, at) => {
    const index = at as 0 | 1
    const side = index === 0 ? 1 : -1
    setWorldPosition(limb.clavicle, carryPoint(body, spine2, body.rest.get(limb.clavicle)!.modelPosition, _v4))
    carryPoint(body, spine2, body.rest.get(limb.upper)!.modelPosition, shoulderAt)
    const rough = blendArmLayers(body, limb, pose.arms[index], pose.armCount[index], shoulderAt, worldScale, side)
    const raised = THREE.MathUtils.clamp((rough.direction.y * rough.length) / 0.45 + 0.25, 0, 1)
    const forward = THREE.MathUtils.clamp(rough.length / 0.49 - 0.9, 0, 0.1) * 1.5
    const lift = _q2.setFromEuler(_euler.set(0, -side * forward, side * (raised * tuning.shrug + pose.shrug[index]), 'YXZ')).premultiply(hipsTorso)
    setWorldQuaternion(limb.clavicle, modelDelta(body, limb.clavicle, lift, sceneQuaternion, _q1))
    refresh(limb.upper)
    const shoulder = new THREE.Vector3().setFromMatrixPosition(limb.upper.matrixWorld)
    const goal = blendArmLayers(body, limb, pose.arms[index], pose.armCount[index], shoulder, worldScale, side)
    solveArm(body, limb, index, goal, shoulder, worldScale, frame.dt, fresh)
  })

  followThrough(body, frame.dt, worldScale, fresh)
  swingHair(body, frame, sceneQuaternion, worldScale, fresh)
  poseFingers(body, frame, fresh)
  body.root.updateMatrixWorld(true)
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

/** The slap lands: a small ripple through her seat (it rings out in a third of a second). */
export function rippleSeat(body: CompanionBody) {
  body.state.soft[1].velocity.add(softPush.set(0, 0.07, 0.24))
}

/** The point the hair turns about, inside her skull (bind pose). */
const HAIR_PIVOT = new THREE.Vector3(0, 1.62, -0.06)
/** Spring of the loose hair, how far it may trail (rad: nod, turn, tilt), and how much of her head's own lean gravity takes back. */
const HAIR = { stiffness: 58, damping: 8.5, most: [0.22, 0.42, 0.2] as const, hang: 0.45, sway: 0.028 }
const hairTurn = new THREE.Quaternion()
const hairLag = new THREE.Quaternion()
const hairPush = new THREE.Vector3()
const hairAt = new THREE.Vector3()
const hairJolt = new THREE.Vector3()
const hairWhole = new THREE.Quaternion()

/**
 * Her loose hair trails her head and settles after it: as the head turns it stays behind, as she moves
 * off or lands it swings, and when she tips her head it hangs rather than sticking to it.
 */
function swingHair(body: CompanionBody, frame: CompanionBodyFrame, sceneQuaternion: THREE.Quaternion, worldScale: number, fresh: boolean) {
  const head = body.bones.get(BONE.head)!
  const bone = body.bones.get(BONE.hair)!
  const rest = body.rest.get(bone)!
  const { hair } = body.state
  const { dt } = frame
  // Her head's turn in the world, from its bind pose.
  carryTurn(body, head, hairTurn)
  carryPoint(body, head, HAIR_PIVOT, hairAt).multiplyScalar(1 / worldScale)
  if (fresh || dt <= 0) {
    hair.angle.set(0, 0, 0)
    hair.speed.set(0, 0, 0)
    hair.drift.set(0, 0, 0)
  } else {
    // How far the head turned this frame, in its own axes: the hair is left behind by that much.
    hairLag.copy(hairTurn).invert().multiply(hair.head)
    if (hairLag.w < 0) hairLag.set(-hairLag.x, -hairLag.y, -hairLag.z, -hairLag.w)
    hair.angle.x += hairLag.x * 2
    hair.angle.y += hairLag.y * 2
    hair.angle.z += hairLag.z * 2
    // Setting off, stopping, landing: the ends swing the other way.
    hairPush.subVectors(hairAt, hair.at).multiplyScalar(1 / dt)
    const jolt = hairJolt.subVectors(hairPush, hair.drift).multiplyScalar(1 / dt).clampLength(0, 14).applyQuaternion(hairLag.copy(hairTurn).invert())
    hair.drift.lerp(hairPush, Math.min(1, dt * 20))
    // Hanging straight: what is left of her head's nod and tilt against her shoulders is let go of.
    hairLag.copy(sceneQuaternion).invert().multiply(hairTurn)
    const nod = 2 * hairLag.x * hairLag.w
    const tilt = 2 * hairLag.z * hairLag.w
    const goal = [-nod * HAIR.hang + jolt.z * HAIR.sway, 0, -tilt * HAIR.hang - jolt.x * HAIR.sway] as const
    const steps = Math.max(1, Math.ceil(dt * 120))
    for (let step = 0; step < steps; step += 1) {
      for (let axis = 0 as 0 | 1 | 2; axis < 3; axis += 1) {
        const key = (['x', 'y', 'z'] as const)[axis]!
        hair.speed[key] += ((goal[axis]! - hair.angle[key]) * HAIR.stiffness * dt) / steps
        hair.speed[key] *= Math.exp((-HAIR.damping * dt) / steps)
        hair.angle[key] += (hair.speed[key] * dt) / steps
      }
    }
    hair.angle.set(
      THREE.MathUtils.clamp(hair.angle.x, -HAIR.most[0], HAIR.most[0]),
      THREE.MathUtils.clamp(hair.angle.y, -HAIR.most[1], HAIR.most[1]),
      THREE.MathUtils.clamp(hair.angle.z, -HAIR.most[2], HAIR.most[2]),
    )
  }
  hair.head.copy(hairTurn)
  hair.at.copy(hairAt)
  // On her shoulders hair gives way less than her head turns: a part of the turn stays with her chest.
  const against = 2 * Math.atan2(frame.pose.head.y, frame.pose.head.w)
  const lag = hairLag.setFromEuler(_euler.set(hair.angle.x, THREE.MathUtils.clamp(hair.angle.y - against * 0.16, -0.5, 0.5), hair.angle.z, 'YXZ'))
  const whole = hairWhole.copy(hairTurn).multiply(lag)
  // Turned about the middle of her head, wherever the bone itself sits.
  const from = hairPush.copy(rest.modelPosition).sub(HAIR_PIVOT).applyQuaternion(whole).multiplyScalar(worldScale)
  setWorldPosition(bone, from.add(hairAt.multiplyScalar(worldScale)))
  setWorldQuaternion(bone, whole.multiply(rest.modelQuaternion))
}

const makeSoftPart = (): SoftPart => ({ last: new THREE.Vector3(), speed: new THREE.Vector3(), offset: new THREE.Vector3(), velocity: new THREE.Vector3() })
const SOFT_PARTS = [
  { point: new THREE.Vector3(0, 1.22, 0.1), bone: () => BONE.spine[2], stiffness: 260, damping: 15, give: 0.45, most: 0.009 },
  { point: new THREE.Vector3(0, 0.88, -0.12), bone: () => BONE.pelvis, stiffness: 420, damping: 17, give: 0.2, most: 0.009 },
] as const
const softAt = new THREE.Vector3()
const softSpeed = new THREE.Vector3()
const softPush = new THREE.Vector3()
const softTurn = new THREE.Quaternion()
const billTilt = new THREE.Matrix4()
const billPivot = new THREE.Vector3(0.128, 0.915, 0.058)

/** A very small, soft lag of her chest and seat behind the body that carries them (a few millimetres at most), and a flutter of the bills. */
function followThrough(body: CompanionBody, dt: number, worldScale: number, fresh: boolean) {
  SOFT_PARTS.forEach((part, index) => {
    const soft = body.state.soft[index as 0 | 1]
    const bone = body.bones.get(part.bone())!
    carryPoint(body, bone, part.point, softAt).multiplyScalar(1 / worldScale)
    if (fresh || dt <= 0) {
      soft.last.copy(softAt)
      soft.speed.set(0, 0, 0)
      soft.offset.set(0, 0, 0)
      soft.velocity.set(0, 0, 0)
    } else {
      // What her body does to it (its acceleration), as a push the other way, in her own axes.
      softSpeed.subVectors(softAt, soft.last).multiplyScalar(1 / dt)
      softPush.subVectors(softSpeed, soft.speed).multiplyScalar(-part.give / dt).clampLength(0, 5)
      soft.last.copy(softAt)
      soft.speed.lerp(softSpeed, Math.min(1, dt * 25))
      softPush.applyQuaternion(carryTurn(body, bone, softTurn).invert())
      const steps = Math.max(1, Math.ceil(dt * 120))
      for (let step = 0; step < steps; step += 1) {
        soft.velocity.addScaledVector(softPush, dt / steps).addScaledVector(soft.offset, (-part.stiffness * dt) / steps).multiplyScalar(Math.exp((-part.damping * dt) / steps))
        soft.offset.addScaledVector(soft.velocity, dt / steps)
      }
      soft.offset.clampLength(0, part.most)
    }
    ;(index === 0 ? body.sway.chest : body.sway.seat).value.copy(soft.offset)
  })
  if (body.bills) {
    // Tipped about the band they are tucked under by how fast her hips move and turn.
    const seat = body.state.soft[1]
    const tip = THREE.MathUtils.clamp(seat.velocity.z * -1.1 + seat.velocity.x * 0.7, -0.05, 0.12)
    billTilt.makeRotationAxis(X_AXIS, tip)
    softAt.copy(billPivot).applyMatrix4(billTilt)
    billTilt.setPosition(billPivot.x - softAt.x, billPivot.y - softAt.y, billPivot.z - softAt.z)
    body.bills.mesh.bindMatrix.multiplyMatrices(billTilt, body.bills.bind)
  }
}

/** Curl (rad) of thumb, index .. little finger. */
type FingerPose = readonly [number, number, number, number, number]
const FINGER_POSES: Record<HandShape, FingerPose> = {
  relaxed: [0.18, 0.24, 0.32, 0.38, 0.44],
  open: [0.02, 0.05, 0.06, 0.09, 0.14],
  hip: [-0.12, 0.2, 0.24, 0.28, 0.34],
  comb: [0.1, 0.26, 0.3, 0.32, 0.36],
  cup: [0.15, 0.4, 0.44, 0.48, 0.54],
  kiss: [0.3, 0.12, 0.16, 0.26, 0.4],
}

function poseFingers(body: CompanionBody, frame: CompanionBodyFrame, fresh: boolean) {
  const rate = fresh ? 1 : 1 - Math.exp(-frame.dt * 7)
  for (const index of [0, 1] as const) {
    const pose = FINGER_POSES[frame.pose.hands[index]]
    const curls = body.state.curls[index]!
    body.fingers[index]!.forEach((chain, finger) => {
      curls[finger] = curls[finger]! + (pose[finger]! - curls[finger]!) * rate
      chain.forEach((phalanx, joint) => {
        // Every digit curls toward the palm about its local +Z (measured on the file).
        phalanx.quaternion.copy(body.rest.get(phalanx)!.localQuaternion).multiply(_q1.setFromAxisAngle(Z_AXIS, curls[finger]! * PHALANX[joint]!))
      })
    })
  }
}

/** Fades her in and out (0..1): her skin and clothes dissolve per pixel, her hair with them. No program ever changes. */
export function setCompanionPresence(body: CompanionBody, presence: number) {
  const value = THREE.MathUtils.clamp(presence, 0, 1)
  if (body.state.presence === value) return
  body.state.presence = value
  body.fade.value = value
  const { hairCutoff } = COMPANION_BODY_TUNING
  for (const { material, kind } of body.faded) {
    if (kind === 'hair') material.alphaTest = hairCutoff + (1.01 - hairCutoff) * (1 - value) ** 2
    else material.opacity = value
  }
  const solid = value > 0.6
  for (const mesh of body.casters) mesh.castShadow = solid
  for (const mesh of body.gold) mesh.visible = solid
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
  const open = frame.gesture === 'cheer' ? 0.22 : 0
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
  const gazeX = THREE.MathUtils.clamp(face.gazeX, -1, 1)
  const gazeY = THREE.MathUtils.clamp(face.gazeY, -1, 1)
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

