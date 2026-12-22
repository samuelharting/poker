import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js'
import {
  getAvatarModelConfig,
  pickRocketboxModel,
  ROCKETBOX_AVATAR_MODELS,
  ROCKETBOX_BODY_SKIN_TONE,
  ROCKETBOX_TEMPLATE_KEY,
  type RealisticAvatarModelConfig,
  type RealisticAvatarModelKey,
  type RocketboxAvatarModelId,
} from './avatarModelCatalog'
import { adaptRocketboxRig, REALISTIC_RIG_KEY } from './avatarRigAdapter'
import { attachHairSway, prepareHairSwayTemplate } from './avatarBodyHair'
import { withFullMaps } from './glbImageSizes'
import { createGltfLoader, loadGltf } from './gltfLoader'
import { avatarLodPath, avatarLodWanted } from './avatarLod'
import { versionedAssetUrl } from '@/lib/assetVersion'

export const AVATAR_CLIP_NAMES = {
  idleNeutral: 'CharacterArmature|Idle_Neutral',
  interact: 'CharacterArmature|Interact',
  wave: 'CharacterArmature|Wave',
  hitReceive: 'CharacterArmature|HitRecieve',
} as const

export type AvatarClipRole = keyof typeof AVATAR_CLIP_NAMES

export type AvatarClipSet = Readonly<Record<AvatarClipRole, THREE.AnimationClip | undefined>>

export interface AvatarAssetTemplate {
  modelKey: RealisticAvatarModelKey
  path: string
  config: RealisticAvatarModelConfig
  scene: THREE.Group
  animations: readonly THREE.AnimationClip[]
  clips: AvatarClipSet
}

export interface AvatarAssetInstance {
  modelKey: RealisticAvatarModelKey
  path: string
  /** Catalog-calibrated root. Add this group to a seat or another animation pivot. */
  root: THREE.Group
  /** Skeleton-safe clone of the cached GLTF scene. Geometry remains shared. */
  model: THREE.Object3D
  animations: readonly THREE.AnimationClip[]
  clips: AvatarClipSet
  bones: ReadonlyMap<string, THREE.Bone>
  /** Materials cloned specifically for this instance and safe to mutate or dispose. */
  materials: readonly THREE.Material[]
}

export interface DisposeAvatarAssetInstanceOptions {
  mixer?: THREE.AnimationMixer
  /** Defaults to the catalog-calibrated instance root. */
  mixerRoot?: THREE.Object3D
}

const avatarLoader = createGltfLoader()
const avatarTemplateCache = new Map<string, Promise<AvatarAssetTemplate>>()
const disposedAvatarRoots = new WeakSet<THREE.Object3D>()
const AVATAR_LOAD_TIMEOUT_MS = 20_000

export function getAvatarAssetCacheKey(modelKey: RealisticAvatarModelKey): string {
  const { path } = getAvatarModelConfig(modelKey)
  return `${modelKey}:${path}`
}

export function loadAvatarAssetTemplate(
  modelKey: RealisticAvatarModelKey
): Promise<AvatarAssetTemplate> {
  const cacheKey = getAvatarAssetCacheKey(modelKey)
  const cached = avatarTemplateCache.get(cacheKey)
  if (cached) return cached

  const config = getAvatarModelConfig(modelKey)
  let request: Promise<AvatarAssetTemplate>

  request = withTimeout(
    loadGltf(avatarLoader, versionedAssetUrl(config.path)),
    AVATAR_LOAD_TIMEOUT_MS,
    `Timed out loading avatar asset ${config.path}`
  )
    .then(gltf => createAvatarAssetTemplate(modelKey, config, gltf))
    .catch(error => {
      // Failed requests must be retryable. Only remove the exact request that failed,
      // because a test or future cache reset may already have installed a replacement.
      if (avatarTemplateCache.get(cacheKey) === request) {
        avatarTemplateCache.delete(cacheKey)
      }
      throw error
    })

  avatarTemplateCache.set(cacheKey, request)
  return request
}

export async function createAvatarAssetInstance(
  modelKey: RealisticAvatarModelKey
): Promise<AvatarAssetInstance> {
  const template = await loadAvatarAssetTemplate(modelKey)
  return createAvatarAssetInstanceFromTemplate(template)
}

const rocketboxSourceCache = new Map<string, Promise<GLTF>>()

/**
 * The Rocketbox GLB for the hero's own hands: the seat's (below), with the body's pictures at full
 * size, because the hands are seen close up (glbImageSizes.ts).
 */
export async function loadRocketboxSource(modelId: RocketboxAvatarModelId): Promise<GLTF> {
  const gltf = await loadRocketboxSeatSource(modelId, false)
  const scene = await withFullMaps(gltf.scene, /^Body/, cloneSkeleton) as THREE.Group
  return scene === gltf.scene ? gltf : { ...gltf, scene }
}

/**
 * The Rocketbox GLB as loaded (shared, never mutated). `lod` loads the low-poly
 * copy (avatarLod.ts); the hands never ask for it.
 */
function loadRocketboxSeatSource(modelId: RocketboxAvatarModelId, lod: boolean): Promise<GLTF> {
  const key = lod ? `${modelId}:lod1` : modelId
  const cached = rocketboxSourceCache.get(key)
  if (cached) return cached
  const fullPath = ROCKETBOX_AVATAR_MODELS[modelId].path
  const path = lod ? avatarLodPath(fullPath) : fullPath
  const request = withTimeout(loadGltf(avatarLoader, versionedAssetUrl(path)), AVATAR_LOAD_TIMEOUT_MS, `Timed out loading avatar asset ${path}`)
    .then(gltf => {
      sharpenAvatarTextures(gltf.scene)
      return gltf
    })
  request.catch(() => {
    if (rocketboxSourceCache.get(key) === request) rocketboxSourceCache.delete(key)
  })
  rocketboxSourceCache.set(key, request)
  return request
}

/**
 * Anisotropic filtering for a realistic player's maps (the renderer clamps it to
 * what the GPU offers). GLTFLoader leaves every texture at 1, so a cheek, jaw,
 * ear or sleeve that turns away from the camera fell to a blurry, smaller mip.
 * Trilinear mipmaps stay on. Only the Rocketbox players load through here, so
 * Lady Luck (companionRig) is not affected.
 */
export const AVATAR_TEXTURE_ANISOTROPY = 16

export function sharpenAvatarTextures(root: THREE.Object3D) {
  root.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    for (const material of [mesh.material].flat()) {
      if (!material) continue
      for (const value of Object.values(material)) {
        const texture = value as THREE.Texture | null
        if (!texture?.isTexture || texture.anisotropy >= AVATAR_TEXTURE_ANISOTROPY) continue
        texture.anisotropy = AVATAR_TEXTURE_ANISOTROPY
        texture.minFilter = THREE.LinearMipmapLinearFilter
        texture.generateMipmaps = true
        texture.needsUpdate = true
      }
    }
  })
}

const rocketboxRigCache = new Map<string, Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>>()

function fitRocketboxRig(modelId: RocketboxAvatarModelId, lod: boolean) {
  const key = lod ? `${modelId}:lod1` : modelId
  const cached = rocketboxRigCache.get(key)
  if (cached) return cached
  const request = Promise.all([
    loadRocketboxSeatSource(modelId, lod),
    loadAvatarAssetTemplate(ROCKETBOX_TEMPLATE_KEY),
  ]).then(([gltf, template]) => adaptRocketboxRig(gltf.scene, template.scene, template.animations))
  // A failed load or fit must be retryable.
  request.catch(() => {
    if (rocketboxRigCache.get(key) === request) rocketboxRigCache.delete(key)
  })
  rocketboxRigCache.set(key, request)
  return request
}

/**
 * A realistic (Rocketbox) person fitted to the template Quaternius rig (see
 * avatarRigAdapter), cached per person and LOD; the template carries the
 * profile's model key so seat bookkeeping is unchanged. `lod` (default: the
 * device's start tier, avatarLod.ts) picks the low-poly body; if that file
 * fails, the full one is used.
 */
export async function loadRocketboxAvatarTemplate(
  modelKey: RealisticAvatarModelKey,
  modelId: RocketboxAvatarModelId,
  lod: boolean = avatarLodWanted()
): Promise<AvatarAssetTemplate> {
  let rig: { scene: THREE.Group; animations: THREE.AnimationClip[] }
  let usedLod = lod
  try {
    rig = await fitRocketboxRig(modelId, lod)
  } catch (error) {
    if (!lod) throw error
    console.warn(`Low-poly avatar ${modelId} unavailable; using the full one.`, error)
    rig = await fitRocketboxRig(modelId, false)
    usedLod = false
  }
  const { scene, animations } = rig
  scene.userData.avatarSkinTone = [...ROCKETBOX_BODY_SKIN_TONE[modelId]]
  scene.userData.avatarLod = usedLod ? 1 : 0
  const base = getAvatarModelConfig(ROCKETBOX_TEMPLATE_KEY)
  const model = ROCKETBOX_AVATAR_MODELS[modelId]
  const path = usedLod ? avatarLodPath(model.path) : model.path
  const config: RealisticAvatarModelConfig = { ...base, label: model.label, path }
  return { modelKey, path, config, scene, animations, clips: getAvatarClipSet(animations) }
}

/**
 * The seat's avatar: the realistic person for this profile key and player, or
 * the Quaternius model of the same key when the realistic one fails to load or fit.
 */
export async function createAvatarAssetInstanceForSeat(
  modelKey: RealisticAvatarModelKey,
  seed: string,
  person?: RocketboxAvatarModelId
): Promise<AvatarAssetInstance> {
  try {
    const template = await loadRocketboxAvatarTemplate(modelKey, person ?? pickRocketboxModel(modelKey, seed))
    return createAvatarAssetInstanceFromTemplate(template)
  } catch (error) {
    console.warn(`Realistic avatar for ${modelKey} unavailable; using the stylised model.`, error)
    return createAvatarAssetInstance(modelKey)
  }
}

/**
 * SkeletonUtils.clone gives every skinned mesh its own Skeleton copy, even when
 * the GLB's meshes shared one. Each Skeleton recomputes its bone matrices and
 * re-uploads its bone texture every frame, so an avatar of a dozen skinned
 * parts cost a dozen uploads a frame (~86 texture uploads per frame at a full
 * table). Meshes bound to the same bones with the same bind inverses get one
 * shared Skeleton again.
 */
export function shareClonedSkeletons(model: THREE.Object3D) {
  const shared: THREE.Skeleton[] = []
  model.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh || !mesh.skeleton) return
    const skeleton = mesh.skeleton
    const match = shared.find(candidate => (
      candidate.bones.length === skeleton.bones.length &&
      candidate.bones.every((bone, index) => bone === skeleton.bones[index]) &&
      candidate.boneInverses.every((inverse, index) => inverse.equals(skeleton.boneInverses[index]!))
    ))
    if (match) {
      if (match !== skeleton) {
        mesh.skeleton = match
        skeleton.dispose()
      }
    } else {
      shared.push(skeleton)
    }
  })
}

export function createAvatarAssetInstanceFromTemplate(
  template: AvatarAssetTemplate
): AvatarAssetInstance {
  const model = cloneSkeleton(template.scene)
  shareClonedSkeletons(model)
  // Hair secondary motion: one extra joint on the shared skeleton (see avatarBodyHair).
  attachHairSway(model)
  const materialClones = new Map<THREE.Material, THREE.Material>()

  model.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return

    mesh.castShadow = true
    mesh.receiveShadow = true
    // Animated limbs can leave the bind-pose bounds supplied by a GLB. Avoid
    // characters popping out when the camera moves toward another player.
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(material => cloneInstanceMaterial(material, materialClones))
    } else if (mesh.material) {
      mesh.material = cloneInstanceMaterial(mesh.material, materialClones)
    }
  })

  const root = new THREE.Group()
  root.name = `avatar-${template.modelKey}`
  if (template.scene.userData[REALISTIC_RIG_KEY]) root.userData[REALISTIC_RIG_KEY] = template.scene.userData[REALISTIC_RIG_KEY]
  root.position.set(...template.config.position)
  root.rotation.set(...template.config.rotation)
  root.scale.set(...template.config.scale)
  root.add(model)

  return {
    modelKey: template.modelKey,
    path: template.path,
    root,
    model,
    animations: template.animations,
    clips: template.clips,
    bones: indexAvatarBones(model),
    materials: [...materialClones.values()],
  }
}

export function findAvatarClip(
  animations: readonly THREE.AnimationClip[],
  role: AvatarClipRole
): THREE.AnimationClip | undefined {
  const expectedName = AVATAR_CLIP_NAMES[role]
  const exact = animations.find(clip => clip.name === expectedName)
  if (exact) return exact

  const separatorIndex = expectedName.lastIndexOf('|')
  const suffix = separatorIndex >= 0 ? expectedName.slice(separatorIndex) : expectedName
  return animations.find(clip => clip.name.endsWith(suffix))
}

export function getAvatarClipSet(
  animations: readonly THREE.AnimationClip[]
): AvatarClipSet {
  return {
    idleNeutral: findAvatarClip(animations, 'idleNeutral'),
    interact: findAvatarClip(animations, 'interact'),
    wave: findAvatarClip(animations, 'wave'),
    hitReceive: findAvatarClip(animations, 'hitReceive'),
  }
}

export function indexAvatarBones(root: THREE.Object3D): ReadonlyMap<string, THREE.Bone> {
  const bones = new Map<string, THREE.Bone>()

  root.traverse(object => {
    const bone = object as THREE.Bone
    if (bone.isBone && bone.name && !bones.has(bone.name)) {
      bones.set(bone.name, bone)
    }
  })

  return bones
}

export function findAvatarBone(
  bones: ReadonlyMap<string, THREE.Bone>,
  name: string
): THREE.Bone | undefined {
  return bones.get(name)
}

export function disposeAvatarAssetInstance(
  instance: AvatarAssetInstance,
  options: DisposeAvatarAssetInstanceOptions = {}
): void {
  if (disposedAvatarRoots.has(instance.root)) return
  disposedAvatarRoots.add(instance.root)

  if (options.mixer) {
    options.mixer.stopAllAction()
    options.mixer.uncacheRoot(options.mixerRoot ?? instance.root)
  }

  instance.root.removeFromParent()

  // Instance materials are the only GPU resources owned by a seat. GLTF geometry
  // and animation clips are shared by the cache and deliberately remain alive.
  for (const material of instance.materials) {
    material.dispose()
  }
}

export function isAvatarAssetInstanceDisposed(instance: AvatarAssetInstance): boolean {
  return disposedAvatarRoots.has(instance.root)
}

/** Drops cache references without disposing shared geometry that live instances may use. */
export function clearAvatarAssetCache(): void {
  avatarTemplateCache.clear()
}

/** Read-only cache diagnostics for focused tests and development tooling. */
export function getAvatarAssetCacheKeys(): readonly string[] {
  return [...avatarTemplateCache.keys()]
}

function createAvatarAssetTemplate(
  modelKey: RealisticAvatarModelKey,
  config: RealisticAvatarModelConfig,
  gltf: GLTF
): AvatarAssetTemplate {
  validateAvatarScene(modelKey, gltf.scene)
  stripFingerTracks(gltf.animations)
  prepareHairSwayTemplate(modelKey, gltf.scene)

  return {
    modelKey,
    path: config.path,
    config,
    scene: gltf.scene,
    animations: gltf.animations,
    clips: getAvatarClipSet(gltf.animations),
  }
}

const FINGER_TRACK_PATTERN = /^(Thumb|Index|Middle|Ring|Pinky)\d[LR]\./

/**
 * The stock idle clip animates a few finger bones (one hand more than the
 * other). The procedural hands (avatarHands.ts) own every finger bone, so the
 * clip must not fight them.
 */
export function stripFingerTracks(animations: readonly THREE.AnimationClip[]) {
  for (const clip of animations) {
    if (clip.tracks.some(track => FINGER_TRACK_PATTERN.test(track.name))) {
      clip.tracks = clip.tracks.filter(track => !FINGER_TRACK_PATTERN.test(track.name))
    }
  }
}

function validateAvatarScene(modelKey: RealisticAvatarModelKey, scene: THREE.Group) {
  let meshCount = 0
  scene.traverse(object => {
    if ((object as THREE.Mesh).isMesh) meshCount += 1
  })

  if (meshCount === 0) {
    throw new Error(`Avatar asset ${modelKey} does not contain a renderable mesh`)
  }

  scene.updateMatrixWorld(true)
  const bounds = new THREE.Box3().setFromObject(scene)
  const size = bounds.getSize(new THREE.Vector3())
  const values = [...bounds.min.toArray(), ...bounds.max.toArray(), ...size.toArray()]
  const hasFiniteBounds = values.every(Number.isFinite)
  const isUsefulScale = size.lengthSq() > 0.0001 && size.lengthSq() < 1_000_000

  if (bounds.isEmpty() || !hasFiniteBounds || !isUsefulScale) {
    throw new Error(`Avatar asset ${modelKey} has invalid scene bounds`)
  }
}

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

function cloneInstanceMaterial(
  source: THREE.Material,
  materialClones: Map<THREE.Material, THREE.Material>
): THREE.Material {
  const cached = materialClones.get(source)
  if (cached) return cached

  const clone = source.clone()
  materialClones.set(source, clone)
  return clone
}
