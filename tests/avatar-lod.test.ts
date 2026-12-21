import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { parseGltf } from '@/components/three/gltfLoader'
import { adaptRocketboxRig } from '@/components/three/avatarRigAdapter'
import { AVATAR_LOD_MIN_TIER, avatarLodForTier, avatarLodPath, isAvatarFileOf } from '@/components/three/avatarLod'

/**
 * The low-poly players (scripts/blender/build-avatar-lods.mjs) must be drop-in:
 * same skeleton (names, order, bind), same meshes and materials (bling and the
 * avatar shader find them by name), the face shapes intact, and every finger
 * joint still carrying its own vertices (the card hold bends them).
 */
const PEOPLE = ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05'] as const
const dir = path.resolve(__dirname, '../public/models/avatars/rocketbox')
const loaded = new Map<string, GLTF>()
let template: GLTF

async function parse(file: string) {
  const buffer = readFileSync(file)
  return parseGltf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))
}

function skinned(root: THREE.Object3D) {
  const meshes: THREE.SkinnedMesh[] = []
  root.traverse(object => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(object as THREE.SkinnedMesh)
  })
  return meshes
}

const triangles = (mesh: THREE.Mesh) => (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute('position').count) / 3

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  for (const person of PEOPLE) {
    loaded.set(person, await parse(path.join(dir, `${person}.glb`)))
    loaded.set(`${person}-lod1`, await parse(path.join(dir, `${person}-lod1.glb`)))
  }
  template = await parse(path.resolve(__dirname, '../public/models/avatars/business-man.glb'))
}, 60_000)

describe('avatar LOD choice', () => {
  it('loads the LOD on tiers 2 and 3 only', () => {
    expect(AVATAR_LOD_MIN_TIER).toBe(2)
    // The seat sync asks this on every table update: a "no" for the low-poly file rebuilt every player each time.
    expect(isAvatarFileOf('/a/male-adult-04-lod1.glb', '/a/male-adult-04.glb')).toBe(true)
    expect(isAvatarFileOf('/a/male-adult-04.glb', '/a/male-adult-04.glb')).toBe(true)
    expect(isAvatarFileOf('/a/male-adult-12-lod1.glb', '/a/male-adult-04.glb')).toBe(false)
    expect([0, 1, 2, 3].map(tier => avatarLodForTier(tier as 0 | 1 | 2 | 3))).toEqual([false, false, true, true])
    expect(avatarLodPath('/models/avatars/rocketbox/male-adult-04.glb')).toBe('/models/avatars/rocketbox/male-adult-04-lod1.glb')
  })
})

describe.each(PEOPLE)('%s-lod1', person => {
  it('keeps the skeleton, meshes, materials and face shapes', () => {
    const full = skinned(loaded.get(person)!.scene)
    const lod = skinned(loaded.get(`${person}-lod1`)!.scene)
    expect(lod.map(mesh => mesh.name)).toEqual(full.map(mesh => mesh.name))
    expect(lod.map(mesh => (mesh.material as THREE.Material).name)).toEqual(full.map(mesh => (mesh.material as THREE.Material).name))
    lod.forEach((mesh, index) => {
      const other = full[index]!
      expect(mesh.skeleton.bones.map(bone => bone.name)).toEqual(other.skeleton.bones.map(bone => bone.name))
      mesh.skeleton.boneInverses.forEach((inverse, bone) => {
        expect(inverse.elements).toEqual(other.skeleton.boneInverses[bone]!.elements)
      })
      expect(mesh.morphTargetDictionary).toEqual(other.morphTargetDictionary)
      if (mesh.name !== 'Body') expect(triangles(mesh)).toBe(triangles(other))
    })
    const body = lod.find(mesh => mesh.name === 'Body')!
    const share = triangles(body) / triangles(full.find(mesh => mesh.name === 'Body')!)
    expect(share).toBeGreaterThan(0.25)
    expect(share).toBeLessThan(0.4)
  })

  it('fits the template rig like the full body, every finger joint still skinned', () => {
    const full = adaptRocketboxRig(loaded.get(person)!.scene, template.scene, template.animations)
    const lod = adaptRocketboxRig(loaded.get(`${person}-lod1`)!.scene, template.scene, template.animations)
    const fullMeshes = skinned(full.scene)
    const lodMeshes = skinned(lod.scene)
    const fullBones = fullMeshes[0]!.skeleton.bones
    const lodBones = lodMeshes[0]!.skeleton.bones
    expect(lodBones.map(bone => bone.name)).toEqual(fullBones.map(bone => bone.name))
    full.scene.updateMatrixWorld(true)
    lod.scene.updateMatrixWorld(true)
    lodBones.forEach((bone, index) => {
      const a = bone.matrixWorld.elements
      const b = fullBones[index]!.matrixWorld.elements
      a.forEach((value, e) => expect(value).toBeCloseTo(b[e]!, 5))
    })
    expect(lod.animations.map(clip => clip.name)).toEqual(full.animations.map(clip => clip.name))
    const head = lodMeshes.find(mesh => mesh.name === 'Head')!
    expect(Object.keys(head.morphTargetDictionary ?? {}).length).toBe(Object.keys(fullMeshes.find(mesh => mesh.name === 'Head')!.morphTargetDictionary ?? {}).length)

    // Each hand and finger bone owns (main weight) vertices on the LOD body, about as many as before or a fair share.
    const owners = (mesh: THREE.SkinnedMesh) => {
      const counts = new Map<string, number>()
      const index = mesh.geometry.getAttribute('skinIndex')
      const weight = mesh.geometry.getAttribute('skinWeight')
      for (let vertex = 0; vertex < index.count; vertex += 1) {
        let best = -1
        let top = 0
        for (let slot = 0; slot < 4; slot += 1) {
          if (weight.getComponent(vertex, slot) > top) { top = weight.getComponent(vertex, slot); best = index.getComponent(vertex, slot) }
        }
        const name = mesh.skeleton.bones[best]?.name ?? ''
        counts.set(name, (counts.get(name) ?? 0) + 1)
      }
      return counts
    }
    const before = owners(fullMeshes.find(mesh => mesh.name === 'Body')!)
    const after = owners(lodMeshes.find(mesh => mesh.name === 'Body')!)
    const fingers = [...before.keys()].filter(name => /^(Wrist|Thumb[123]|(Index|Middle|Ring|Pinky)[234])[LR]$/.test(name))
    expect(fingers.length).toBeGreaterThanOrEqual(30)
    for (const name of fingers) expect(after.get(name) ?? 0, name).toBeGreaterThanOrEqual(Math.max(3, Math.floor(before.get(name)! * 0.3)))
  })
})
