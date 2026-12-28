import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { parseGltf } from '@/components/three/gltfLoader'
import { attachCompanionBody, createCompanion, disposeCompanion, followCompanionLook, type CompanionLookSource } from '@/components/three/companion3D'
import { prepareCompanionLook, type CompanionLook } from '@/components/three/companionLook'
import { createCompanionBody, prepareCompanionBodyTemplate, type CompanionBody, type CompanionBodyTemplate } from '@/components/three/companionRig'
import { noteLadyLuckGame, readLadyLuckLook, setLadyLuckLook, subscribeLadyLuckLook } from '@/lib/ladyLuckLook'

const DIR = path.resolve(__dirname, '../public/models/avatars/rocketbox')
const parse = async (file: string) => {
  const buffer = readFileSync(path.join(DIR, file))
  return (await parseGltf(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))).scene
}
let template: CompanionBodyTemplate
let old: CompanionLook
const drawImage = vi.fn()

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', {
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage }) }),
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2048, height: 2048, close() {} }))
  template = prepareCompanionBodyTemplate(await parse('lady-luck.glb'))
  old = prepareCompanionLook(await parse('lady-luck-old-look.glb'))
}, 30_000)
afterAll(() => { vi.unstubAllGlobals() })
beforeEach(() => { setLadyLuckLook('new') })


const settle = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve() }

function worn(body: CompanionBody) {
  const out: Record<string, { geometry: THREE.BufferGeometry; map: THREE.Texture | null; normalMap: THREE.Texture | null; sheen: THREE.Texture | null; material: THREE.Material; skeleton: THREE.Skeleton }> = {}
  body.scene.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!mesh.isSkinnedMesh) return
    const material = mesh.material as THREE.MeshStandardMaterial
    out[mesh.name] = { geometry: mesh.geometry, map: material.map, normalMap: material.normalMap, sheen: material.roughnessMap, material, skeleton: mesh.skeleton }
  })
  return out
}

function dressed(source: Partial<CompanionLookSource> = {}) {
  const runtime = createCompanion(new THREE.Scene())
  const body = createCompanionBody(template)
  const load = vi.fn(async () => old)
  const failed = vi.fn(() => setLadyLuckLook('new'))
  followCompanionLook(runtime, { read: readLadyLuckLook, subscribe: subscribeLadyLuckLook, failed, load, ...source })
  return { runtime, body, load, failed }
}

describe("Lady Luck's look: the pick", () => {
  it('is Sugar by itself, and a pick is written down nowhere', async () => {
    const setItem = vi.fn()
    vi.stubGlobal('localStorage', { setItem, getItem: () => 'new' })
    vi.resetModules()
    const page = await import('@/lib/ladyLuckLook')
    expect(page.readLadyLuckLook()).toBe('old')
    page.setLadyLuckLook('new')
    expect(page.readLadyLuckLook()).toBe('new')
    expect(setItem).not.toHaveBeenCalled()
  })

  it('goes back to Sugar when a new game starts, and only then', () => {
    noteLadyLuckGame('abcd', 0)
    setLadyLuckLook('new')
    noteLadyLuckGame('abcd', 1) // The first hand: the game starts.
    expect(readLadyLuckLook()).toBe('old')
    setLadyLuckLook('new')
    noteLadyLuckGame('abcd', 1)
    noteLadyLuckGame('abcd', 2)
    noteLadyLuckGame('abcd', 3)
    expect(readLadyLuckLook()).toBe('new')
    noteLadyLuckGame('abcd', 0) // The table starts over.
    expect(readLadyLuckLook()).toBe('old')
    setLadyLuckLook('new')
    noteLadyLuckGame('wxyz', 0) // Another room.
    expect(readLadyLuckLook()).toBe('old')
  })
})

describe("Lady Luck's look: the change", () => {
  it('downloads the other look only once it is picked, then changes face and hair together, and back', async () => {
    const { runtime, body, load } = dressed()
    attachCompanionBody(runtime, body)
    const before = worn(body)
    await settle()
    expect(load).not.toHaveBeenCalled()

    setLadyLuckLook('old')
    // Still herself while it loads: never without a face.
    expect(worn(body)).toEqual(before)
    await settle()
    const after = worn(body)
    for (const name of ['Face', 'Head', 'Hair']) expect(after[name]!.geometry, name).toBe(old.parts.get(name)!.geometry)
    for (const name of ['Face', 'Hair']) {
      expect(after[name]!.map, name).toBe(old.parts.get(name)!.map)
      expect(after[name]!.normalMap, name).toBe(old.parts.get(name)!.normalMap)
    }
    expect(after['Hair-fringe']!.geometry).toBe(after.Hair!.geometry)
    expect(after['Hair-fringe']!.map).toBe(after.Hair!.map)
    // The body is shared, and so are the bones and materials (no shader is built for the change).
    expect(after.Body!.geometry).toBe(before.Body!.geometry)
    expect(after.Body!.normalMap).toBe(before.Body!.normalMap)
    expect(after.Body!.sheen).toBe(before.Body!.sheen)
    // Her skin's own sheen comes with the face.
    expect(after.Face!.sheen).toBe(old.parts.get('Face')!.sheen)
    expect(after.Face!.sheen).not.toBe(before.Face!.sheen)
    expect(after.Bills).toEqual(before.Bills)
    for (const name of Object.keys(before)) {
      expect(after[name]!.material, name).toBe(before[name]!.material)
      expect(after[name]!.skeleton, name).toBe(before[name]!.skeleton)
    }

    setLadyLuckLook('new')
    expect(worn(body)).toEqual(before)
    setLadyLuckLook('old')
    expect(worn(body).Face!.geometry).toBe(old.parts.get('Face')!.geometry)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('has its own tattoo: one small piece of the body picture changes, the shared picture stays as it is', async () => {
    // (A copy of its own, so its picture is made here and not by an earlier test.)
    const fresh = prepareCompanionLook(await parse('lady-luck-old-look.glb'))
    drawImage.mockClear()
    const { runtime, body } = dressed({ load: async () => fresh })
    attachCompanionBody(runtime, body)
    const shared = worn(body).Body!.map!
    setLadyLuckLook('old')
    await settle()
    const inked = worn(body).Body!.map!
    expect(inked).not.toBe(shared)
    expect([inked.colorSpace, inked.flipY, inked.wrapS, inked.channel]).toEqual([shared.colorSpace, shared.flipY, shared.wrapS, shared.channel])
    const { tattoo } = fresh
    expect(tattoo!.width * tattoo!.height).toBeLessThan(0.02)
    expect(drawImage.mock.calls).toEqual([[shared.image, 0, 0], [tattoo!.image, 816, 32, 368, 160]])
    setLadyLuckLook('new')
    expect(worn(body).Body!.map).toBe(shared)
    // Picked again: nothing is drawn a second time.
    const drawn = drawImage.mock.calls.length
    setLadyLuckLook('old')
    expect(worn(body).Body!.map).toBe(inked)
    expect(drawImage).toHaveBeenCalledTimes(drawn)
  })

  it('waits for its pictures to be on the GPU, and forgets it when the pick changed meanwhile', async () => {
    let ready = () => {}
    const prepare = vi.fn((_textures: THREE.Texture[], done: () => void) => { ready = done })
    const { runtime, body } = dressed({ prepare })
    attachCompanionBody(runtime, body)
    const before = worn(body)
    setLadyLuckLook('old')
    await settle()
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(prepare.mock.calls[0]![0]).toHaveLength(6)
    expect(worn(body)).toEqual(before)
    setLadyLuckLook('new')
    ready()
    await settle()
    expect(worn(body)).toEqual(before)
  })

  it('keeps the new look and says so in the menu when the download fails; the next try works', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const load = vi.fn(async () => old).mockRejectedValueOnce(new Error('offline'))
    const { runtime, body, failed } = dressed({ load })
    attachCompanionBody(runtime, body)
    const before = worn(body)
    setLadyLuckLook('old')
    await settle()
    expect(failed).toHaveBeenCalledTimes(1)
    expect(readLadyLuckLook()).toBe('new')
    expect(worn(body)).toEqual(before)
    setLadyLuckLook('old')
    await settle()
    expect(worn(body).Face!.geometry).toBe(old.parts.get('Face')!.geometry)
    warn.mockRestore()
  })

  it('is already on her when her body arrives after the pick, and lets go when the room closes', async () => {
    const { runtime, body } = dressed()
    setLadyLuckLook('old')
    await settle()
    attachCompanionBody(runtime, body)
    expect(worn(body).Hair!.geometry).toBe(old.parts.get('Hair')!.geometry)
    disposeCompanion(runtime)
    expect(() => setLadyLuckLook('new')).not.toThrow()
  })
})

describe('the old look file', () => {
  it('is small, and holds only her face, head and hair', () => {
    expect(statSync(path.join(DIR, 'lady-luck-old-look.glb')).size).toBeLessThanOrEqual(1_217_800)
    // The file everybody gets did not grow for it.
    expect(statSync(path.join(DIR, 'lady-luck.glb')).size).toBeLessThan(2_955_000)
    expect([...old.parts.keys()].sort()).toEqual(['Face', 'Hair', 'Head'])
  })

  it('meets the shared body exactly where the new look does', () => {
    // The rim of both faces (the open edge of the mesh at the jaw, the neck and the temples) is the same line.
    const body = createCompanionBody(template)
    const { geometry } = worn(body).Face!
    const now = geometry.getAttribute('position')
    const then = old.parts.get('Face')!.geometry.getAttribute('position')
    expect(then.count).toBe(now.count)
    const place = (at: number) => [now.getX(at), now.getY(at), now.getZ(at)].map(value => value.toFixed(5)).join()
    const uses = new Map<string, number[]>()
    const index = geometry.index!
    for (let t = 0; t < index.count; t += 3) {
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
        const ends = [index.getX(t + a), index.getX(t + b)]
        const key = ends.map(place).sort().join('|')
        uses.set(key, uses.has(key) ? [] : ends)
      }
    }
    const apart = (at: number) => Math.hypot(now.getX(at) - then.getX(at), now.getY(at) - then.getY(at), now.getZ(at) - then.getZ(at))
    // (Not her eyes and mouth, which are open too; nor her hairline, which each hair covers its own way.)
    const rim = [...new Set([...uses.values()].flat())].filter(at => now.getY(at) < 1.64 && (Math.abs(now.getX(at)) > 0.045 || now.getY(at) < 1.5))
    expect(rim.length).toBeGreaterThan(20)
    expect(Math.max(...rim.map(apart))).toBeLessThan(0.0012)
    let moved = 0
    for (let at = 0; at < now.count; at += 1) moved = Math.max(moved, apart(at))
    // And it really is another face.
    expect(moved).toBeGreaterThan(0.002)
  })
})
