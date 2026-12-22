import * as THREE from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createGltfLoader, loadGltf } from './gltfLoader'
import type { CompanionBody } from './companionRig'

/**
 * Lady Luck's other look (scripts/lady-luck-old-look.mjs): her face, her hair and the head they sit on, in one
 * small file of its own. It goes onto the body that is already there: same bones, same materials (so no shader
 * is ever built for it), only the shapes and the pictures change hands. All in one go, between two frames.
 */
export const COMPANION_OLD_LOOK_URL = '/models/avatars/rocketbox/lady-luck-old-look.glb'
const LOAD_TIMEOUT_MS = 45_000
const PARTS = ['Face', 'Head', 'Hair'] as const

interface LookPart {
  geometry: THREE.BufferGeometry
  map: THREE.Texture | null
  normalMap: THREE.Texture | null
}

export interface CompanionLook {
  parts: Map<string, LookPart>
  /** The bones its skin weights count on, in order. */
  bones: string[]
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
  scene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh || !(PARTS as readonly string[]).includes(mesh.name)) return
    const material = mesh.material as THREE.MeshStandardMaterial
    parts.set(mesh.name, { geometry: mesh.geometry, map: material.map ?? null, normalMap: material.normalMap ?? null })
    bones = mesh.skeleton.bones.map(bone => bone.name)
  })
  const missing = PARTS.filter(name => !parts.has(name))
  if (missing.length > 0) throw new Error(`Lady Luck look is missing: ${missing.join(', ')}`)
  return { parts, bones }
}

export function getCompanionLookTextures(look: CompanionLook): THREE.Texture[] {
  return [...look.parts.values()].flatMap(part => [part.map, part.normalMap]).filter((texture): texture is THREE.Texture => texture !== null)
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
      kept.set(mesh, { geometry: mesh.geometry, map: material.map, normalMap: material.normalMap })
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
  }
}

/** The hair is drawn twice (its solid part, then its soft ends): both wear the same hair. */
function partOf(mesh: THREE.Mesh) {
  return mesh.name.replace(/-fringe$/, '')
}
