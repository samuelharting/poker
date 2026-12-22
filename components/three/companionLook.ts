import * as THREE from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createGltfLoader, loadGltf } from './gltfLoader'
import type { CompanionBody } from './companionRig'

/**
 * Lady Luck's other look (scripts/lady-luck-old-look.mjs): her face, her hair, the head they sit on and her
 * tattoo, in one small file of its own. It goes onto the body that is already there: same bones, same materials (so no shader
 * is ever built for it), only the shapes and the pictures change hands. All in one go, between two frames.
 */
export const COMPANION_OLD_LOOK_URL = '/models/avatars/rocketbox/lady-luck-old-look.glb'
const LOAD_TIMEOUT_MS = 45_000
const PARTS = ['Face', 'Head', 'Hair'] as const

interface LookPart {
  geometry: THREE.BufferGeometry
  map: THREE.Texture | null
  normalMap: THREE.Texture | null
  /** Roughness, metal and shade share one picture. */
  sheen: THREE.Texture | null
}

export interface CompanionLook {
  parts: Map<string, LookPart>
  /** The bones its skin weights count on, in order. */
  bones: string[]
  /** The piece of her body's picture that is another one with this look (her tattoo), and where it goes (0 to 1). */
  tattoo: { image: CanvasImageSource; x: number; y: number; width: number; height: number } | null
}

let loader: GLTFLoader | null = null
const cache = new Map<string, Promise<CompanionLook>>()

/** Loads a look once; a failed download may be tried again. */
export function loadCompanionLook(url: string = COMPANION_OLD_LOOK_URL): Promise<CompanionLook> {
  const known = cache.get(url)
  if (known) return known
  loader ??= createGltfLoader()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`Timed out loading ${url}`)), LOAD_TIMEOUT_MS) })
  const request = Promise.race([loadGltf(loader, url), late])
    .then(gltf => prepareCompanionLook(gltf.scene))
    .catch(error => {
      cache.delete(url)
      throw error
    })
    .finally(() => clearTimeout(timer))
  cache.set(url, request)
  return request
}

/** Reads the parts out of a parsed file. Exported for tests. */
export function prepareCompanionLook(scene: THREE.Object3D): CompanionLook {
  const parts = new Map<string, LookPart>()
  let bones: string[] = []
  let tattoo: CompanionLook['tattoo'] = null
  scene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (mesh.isMesh && mesh.name === 'Tattoo') {
      const { map } = mesh.material as THREE.MeshStandardMaterial
      const uv = mesh.geometry.getAttribute('uv')
      const [us, vs] = [0, 1].map(axis => Array.from({ length: uv.count }, (_, at) => uv.getComponent(at, axis))) as [number[], number[]]
      const [x, y] = [Math.min(...us), Math.min(...vs)]
      if (map?.image) tattoo = { image: map.image as CanvasImageSource, x, y, width: Math.max(...us) - x, height: Math.max(...vs) - y }
      return
    }
    if (!mesh.isSkinnedMesh || !(PARTS as readonly string[]).includes(mesh.name)) return
    const material = mesh.material as THREE.MeshStandardMaterial
    parts.set(mesh.name, { geometry: mesh.geometry, map: material.map ?? null, normalMap: material.normalMap ?? null, sheen: material.roughnessMap ?? null })
    bones = mesh.skeleton.bones.map(bone => bone.name)
  })
  const missing = PARTS.filter(name => !parts.has(name))
  if (missing.length > 0) throw new Error(`Lady Luck look is missing: ${missing.join(', ')}`)
  return { parts, bones, tattoo }
}

/** Every picture the look puts on her (with her body's, once there is a body to make it from). */
export function getCompanionLookTextures(look: CompanionLook, body: CompanionBody | null = null): THREE.Texture[] {
  const skin = body ? bodyPicture(body, look) : null
  return [...look.parts.values()].flatMap(part => [part.map, part.normalMap, part.sheen]).concat(skin).filter((texture): texture is THREE.Texture => texture !== null)
}

const skins = new WeakMap<THREE.Texture, WeakMap<CompanionLook, THREE.Texture>>()

/** Her body's picture with this look's tattoo in it: the shared one, with one small piece laid over. Made once. */
function bodyPicture(body: CompanionBody, look: CompanionLook): THREE.Texture | null {
  const shared = bodyMaterial(body)?.shared
  const { tattoo } = look
  if (!shared?.image || !tattoo) return null
  let made = skins.get(shared)
  if (!made) skins.set(shared, made = new WeakMap())
  const known = made.get(look)
  if (known) return known
  const { width, height } = shared.image as { width: number; height: number }
  const canvas = typeof document.createElement === 'function' ? document.createElement('canvas') : null
  const pen = canvas ? Object.assign(canvas, { width, height }).getContext('2d') : null
  if (!canvas || !pen) return null
  pen.drawImage(shared.image as CanvasImageSource, 0, 0)
  pen.drawImage(tattoo.image, Math.round(tattoo.x * width), Math.round(tattoo.y * height), Math.round(tattoo.width * width), Math.round(tattoo.height * height))
  const picture = shared.clone()
  picture.source = new THREE.Source(canvas)
  picture.needsUpdate = true
  made.set(look, picture)
  return picture
}

/**
 * Makes that picture ahead of time, off the main thread as far as it goes: drawn in one task, turned into a
 * bitmap in the background, so putting it on the GPU later costs no more than any other picture.
 */
export async function prepareCompanionBodyPicture(look: CompanionLook, body: CompanionBody | null): Promise<void> {
  const picture = body ? bodyPicture(body, look) : null
  if (!picture || typeof createImageBitmap !== 'function') return
  const canvas = picture.source.data as HTMLCanvasElement | ImageBitmap
  if (typeof ImageBitmap !== 'undefined' && canvas instanceof ImageBitmap) return
  try {
    const bitmap = await createImageBitmap(canvas, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
    picture.source = new THREE.Source(bitmap)
    picture.needsUpdate = true
  } catch {
    // The drawn canvas does as well, only its upload takes longer.
  }
}

const bodies = new WeakMap<CompanionBody, { material: THREE.MeshStandardMaterial; shared: THREE.Texture | null } | null>()

function bodyMaterial(body: CompanionBody) {
  let found = bodies.get(body)
  if (found === undefined) {
    found = null
    body.scene.traverse(object => {
      const mesh = object as THREE.SkinnedMesh
      if (!mesh.isSkinnedMesh || mesh.name !== 'Body') return
      const material = mesh.material as THREE.MeshStandardMaterial
      found = { material, shared: material.map }
    })
    bodies.set(body, found)
  }
  return found
}

const own = new WeakMap<CompanionBody, Map<THREE.SkinnedMesh, LookPart>>()

/** Puts a look on her body, or her own back (null). Nothing changes unless all of it fits. */
export function applyCompanionLook(body: CompanionBody, look: CompanionLook | null): void {
  let mine = own.get(body)
  if (!mine) {
    if (!look) return
    mine = new Map()
    const kept = mine
    body.scene.traverse(object => {
      const mesh = object as THREE.SkinnedMesh
      if (!mesh.isSkinnedMesh || !(PARTS as readonly string[]).includes(partOf(mesh))) return
      const material = mesh.material as THREE.MeshStandardMaterial
      kept.set(mesh, { geometry: mesh.geometry, map: material.map, normalMap: material.normalMap, sheen: material.roughnessMap })
    })
    own.set(body, mine)
  }
  if (look) {
    for (const mesh of mine.keys()) {
      const { bones } = mesh.skeleton
      if (bones.length !== look.bones.length || bones.some((bone, at) => bone.name !== look.bones[at])) throw new Error('Lady Luck look was made for another skeleton')
    }
  }
  for (const [mesh, before] of mine) {
    const part = look?.parts.get(partOf(mesh)) ?? before
    const material = mesh.material as THREE.MeshStandardMaterial
    mesh.geometry = part.geometry
    // (Never from a picture to none or back: that would be another shader.)
    if (before.map) material.map = part.map ?? before.map
    if (before.normalMap) material.normalMap = part.normalMap ?? before.normalMap
    if (before.sheen) {
      const sheen = part.sheen ?? before.sheen
      if (material.aoMap === material.roughnessMap) material.aoMap = sheen
      if (material.metalnessMap === material.roughnessMap) material.metalnessMap = sheen
      material.roughnessMap = sheen
    }
  }
  const skin = bodyMaterial(body)
  if (skin?.shared) skin.material.map = (look && bodyPicture(body, look)) ?? skin.shared
}

/** The hair is drawn twice (its solid part, then its soft ends): both wear the same hair. */
function partOf(mesh: THREE.Mesh) {
  return mesh.name.replace(/-fringe$/, '')
}
