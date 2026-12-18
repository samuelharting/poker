import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { BAKED_ROOM_MANIFEST_URL, sceneKey, wantsBakedRoom, type BakedRoomManifest } from '@/components/three/bakedRoom'
import { createStageLights } from '@/components/three/sceneLighting'

const publicDir = path.resolve(__dirname, '..', 'public')

describe('baked room', () => {
  it('is used from tier 2 down, decided by the starting tier', () => {
    expect(wantsBakedRoom(0)).toBe(false)
    expect(wantsBakedRoom(1)).toBe(false)
    expect(wantsBakedRoom(2)).toBe(true)
    expect(wantsBakedRoom(3)).toBe(true)
  })

  it('keys meshes by their scene path like the dump script', () => {
    const scene = new THREE.Scene()
    const table = new THREE.Group()
    table.name = 'stylized-poker-table'
    scene.add(new THREE.Group(), table)
    const felt = new THREE.Mesh()
    felt.name = 'printed-felt'
    const loose = new THREE.Mesh()
    table.add(felt, loose)
    expect(sceneKey(felt, scene)).toBe('stylized-poker-table/printed-felt.0')
    expect(sceneKey(loose, scene)).toBe('stylized-poker-table/_.1')
    const wallA = new THREE.Mesh()
    const wallB = new THREE.Mesh()
    wallA.name = wallB.name = 'room-side-wall'
    scene.add(wallA, wallB)
    expect(sceneKey(wallA, scene)).toBe('room-side-wall')
    expect(sceneKey(wallB, scene)).toBe('room-side-wall#1')
  })

  it('adds only the cheap light set, with no shadow, to a baked room', () => {
    const scene = new THREE.Scene()
    const lights = createStageLights(scene, { baked: true })
    const added = new Set(scene.children)
    expect(added.has(lights.key)).toBe(true)
    expect(added.has(lights.fill)).toBe(true)
    expect(added.has(lights.front)).toBe(true)
    for (const light of [lights.rimLeft, lights.rimRight, lights.bounce, lights.accent, lights.wash]) expect(added.has(light)).toBe(false)
    expect(lights.key.castShadow).toBe(false)

    const full = new THREE.Scene()
    const all = createStageLights(full)
    expect(all.key.castShadow).toBe(true)
    expect(full.children.includes(all.rimLeft)).toBe(true)
  })

  it('ships a small, consistent asset set', () => {
    const manifestFile = path.join(publicDir, BAKED_ROOM_MANIFEST_URL)
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as BakedRoomManifest
    const dir = path.dirname(manifestFile)
    expect(existsSync(path.join(dir, manifest.glb))).toBe(true)
    expect(existsSync(path.join(dir, manifest.lightmap))).toBe(true)
    const bytes = statSync(path.join(dir, manifest.glb)).size + statSync(path.join(dir, manifest.lightmap)).size
    expect(bytes).toBeLessThan(2 * 1024 * 1024)
    expect(manifest.intensity).toBeGreaterThan(0)
    const keys = manifest.groups.flatMap(group => group.members.map(member => member.key))
    expect(new Set(keys).size).toBe(keys.length)
    expect(manifest.groups.some(group => group.rep.endsWith('printed-felt.0'))).toBe(true)
  })
})
