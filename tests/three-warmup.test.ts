import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { collectTextures, ProgramGate, startOverrideCompile, uploadTextures } from '@/components/three/shaderWarmup'
import {
  beginDeferredTexturePaint,
  endDeferredTexturePaint,
  flushTexturePaints,
  isTexturePaintDeferred,
  pendingTexturePaints,
  queueTexturePaint,
  runTexturePaints,
  trackAsyncTexturePaint,
} from '@/components/three/texturePaintQueue'
import { computeNamedPbrPixels } from '@/components/three/themeTextures'

/** A stand-in for three's WebGLProgram: `linked` flips when the driver would report the link done. */
function fakeProgram(linked: boolean) {
  const program = {
    linked,
    statusAsks: 0,
    firstUses: 0,
    isReady() {
      program.statusAsks += 1
      return program.linked
    },
    getUniforms() {
      program.firstUses += 1
      return {}
    },
  }
  return program
}

function fakeRenderer(programs: unknown[]) {
  return { info: { programs } } as unknown as THREE.WebGLRenderer
}

describe('ProgramGate (background shader links)', () => {
  it('reports every unlinked program and opens only when all are linked', () => {
    const programs = [fakeProgram(true), fakeProgram(false), fakeProgram(false)]
    const gate = new ProgramGate(fakeRenderer(programs), 100)
    expect(gate.poll(0)).toBe(2)
    programs[1]!.linked = true
    programs[2]!.linked = true
    expect(gate.poll(200)).toBe(0)
  })

  it('does the first-use work of a linked program exactly once', () => {
    const programs = [fakeProgram(true), fakeProgram(true)]
    const gate = new ProgramGate(fakeRenderer(programs), 100)
    expect(gate.poll(0)).toBe(0)
    expect(gate.poll(500)).toBe(0)
    expect(gate.poll(1000)).toBe(0)
    expect(programs.map(program => program.firstUses)).toEqual([1, 1])
    // A finished program is never asked about again.
    expect(programs.map(program => program.statusAsks)).toEqual([1, 1])
  })

  it('asks rarely and stops at the first program still linking (each ask is a GPU round trip)', () => {
    const programs = [fakeProgram(false), fakeProgram(false), fakeProgram(false), fakeProgram(false)]
    const gate = new ProgramGate(fakeRenderer(programs), 100)
    expect(gate.poll(0)).toBe(4)
    // Only the oldest unfinished program was asked about.
    expect(programs.map(program => program.statusAsks)).toEqual([1, 0, 0, 0])
    // Inside the interval nothing is asked at all.
    expect(gate.poll(50)).toBe(4)
    expect(gate.poll(99)).toBe(4)
    expect(programs.map(program => program.statusAsks)).toEqual([1, 0, 0, 0])
    programs[0]!.linked = true
    expect(gate.poll(100)).toBe(3)
    expect(programs.map(program => program.statusAsks)).toEqual([2, 1, 0, 0])
  })

  it('picks up programs added later (a new avatar) and never draws with one that is not ready', () => {
    const programs = [fakeProgram(true)]
    const gate = new ProgramGate(fakeRenderer(programs), 100)
    expect(gate.poll(0)).toBe(0)
    const late = fakeProgram(false)
    programs.push(late)
    expect(gate.poll(1000)).toBe(1)
    expect(late.firstUses).toBe(0)
    late.linked = true
    expect(gate.poll(2000)).toBe(0)
    expect(late.firstUses).toBe(1)
  })

  it('treats a renderer without link status (no KHR_parallel_shader_compile) as ready', () => {
    const gate = new ProgramGate(fakeRenderer([{ getUniforms: () => ({}) }, {}]), 100)
    expect(gate.poll(0)).toBe(0)
  })

  it('a program whose first use throws does not hold the gate shut', () => {
    const broken = { isReady: () => true, getUniforms: () => { throw new Error('link failed') } }
    const gate = new ProgramGate(fakeRenderer([broken]), 100)
    expect(gate.poll(0)).toBe(0)
  })
})

describe('startOverrideCompile', () => {
  it('lends the override to every mesh for the compile and always gives the materials back', () => {
    const scene = new THREE.Scene()
    const own = new THREE.MeshStandardMaterial()
    const pair = [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()]
    const plain = new THREE.Mesh(new THREE.BoxGeometry(), own)
    const multi = new THREE.Mesh(new THREE.BoxGeometry(), pair)
    const skipped = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.2 }))
    skipped.name = 'glow'
    scene.add(plain, multi, skipped)
    const override = new THREE.MeshNormalMaterial()
    const seen: unknown[] = []
    const renderer = {
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      compile: (root: THREE.Object3D) => {
        root.traverse(object => { if ((object as THREE.Mesh).isMesh) seen.push((object as THREE.Mesh).material) })
        throw new Error('context lost mid-compile')
      },
    } as unknown as THREE.WebGLRenderer
    expect(() => startOverrideCompile(renderer, scene, new THREE.PerspectiveCamera(), scene, null, override, object => object.name === 'glow')).toThrow()
    // During the compile the two drawn meshes carried the override; the skipped one kept its own.
    expect(seen.filter(material => material === override)).toHaveLength(2)
    expect(plain.material).toBe(own)
    expect(multi.material).toBe(pair)
  })
})

describe('texture warm-up uploads', () => {
  it('collects the maps and shader-uniform textures of every material once', () => {
    const map = new THREE.Texture()
    const normal = new THREE.Texture()
    const noise = new THREE.Texture()
    const scene = new THREE.Scene()
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map, normalMap: normal })))
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), [new THREE.MeshStandardMaterial({ map }), new THREE.ShaderMaterial({ uniforms: { tNoise: { value: noise }, amount: { value: 1 } } })]))
    const textures = new Set<THREE.Texture>()
    collectTextures(scene, textures)
    expect([...textures].sort((a, b) => a.id - b.id)).toEqual([map, normal, noise].sort((a, b) => a.id - b.id))
  })

  it('leaves out decor the theme never shows', () => {
    const shown = new THREE.Texture()
    const hidden = new THREE.Texture()
    const scene = new THREE.Scene()
    const poster = new THREE.Group()
    poster.userData.themeHidden = true
    poster.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ map: hidden })))
    scene.add(poster, new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ map: shown })))
    const textures = new Set<THREE.Texture>()
    collectTextures(scene, textures)
    expect([...textures]).toEqual([shown])
  })

  it('uploads within the budget and skips what cannot be uploaded yet', () => {
    const ready = new THREE.Texture({ width: 4, height: 4 } as unknown as HTMLImageElement)
    const loading = new THREE.Texture({ width: 4, height: 4, complete: false } as unknown as HTMLImageElement)
    const empty = new THREE.Texture()
    empty.image = null
    const uploaded: THREE.Texture[] = []
    const renderer = { initTexture: (texture: THREE.Texture) => { uploaded.push(texture) } } as unknown as THREE.WebGLRenderer
    const pending = [ready, loading, empty]
    expect(uploadTextures(renderer, pending, 1000)).toBe(0)
    expect(uploaded).toEqual([ready])
  })
})

describe('texture paint queue', () => {
  afterEach(() => {
    while (isTexturePaintDeferred()) endDeferredTexturePaint()
    flushTexturePaints()
    vi.useRealTimers()
  })

  it('paints at once when no room is warming up (tests, tools, the 2D table)', () => {
    const job = vi.fn()
    queueTexturePaint(job)
    expect(job).toHaveBeenCalledTimes(1)
    expect(pendingTexturePaints()).toBe(0)
  })

  it('queues bakes while a room warms up and drains them one per task', () => {
    vi.useFakeTimers()
    beginDeferredTexturePaint()
    const order: string[] = []
    queueTexturePaint(() => order.push('felt'), 'felt')
    queueTexturePaint(() => order.push('leather'), 'leather')
    expect(order).toEqual([])
    expect(pendingTexturePaints()).toBe(2)
    vi.runOnlyPendingTimers()
    expect(order).toEqual(['felt'])
    vi.runOnlyPendingTimers()
    expect(order).toEqual(['felt', 'leather'])
    expect(pendingTexturePaints()).toBe(0)
  })

  it('a frame that cannot wait flushes the whole queue synchronously', () => {
    vi.useFakeTimers()
    beginDeferredTexturePaint()
    const job = vi.fn()
    queueTexturePaint(job)
    queueTexturePaint(job)
    queueTexturePaint(job)
    flushTexturePaints()
    expect(job).toHaveBeenCalledTimes(3)
    expect(pendingTexturePaints()).toBe(0)
  })

  it('a started job always finishes; the budget only stops the next one from starting', () => {
    vi.useFakeTimers()
    beginDeferredTexturePaint()
    const job = vi.fn()
    queueTexturePaint(job)
    queueTexturePaint(job)
    expect(runTexturePaints(0)).toBe(1)
    expect(job).toHaveBeenCalledTimes(1)
  })

  it('paints whatever is left when the last room goes away (the canvases are shared caches)', () => {
    vi.useFakeTimers()
    beginDeferredTexturePaint()
    beginDeferredTexturePaint()
    const job = vi.fn()
    queueTexturePaint(job)
    endDeferredTexturePaint()
    expect(job).not.toHaveBeenCalled()
    endDeferredTexturePaint()
    expect(job).toHaveBeenCalledTimes(1)
    expect(isTexturePaintDeferred()).toBe(false)
  })

  it('a failing bake does not stop the ones behind it', () => {
    vi.useFakeTimers()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    beginDeferredTexturePaint()
    const after = vi.fn()
    queueTexturePaint(() => { throw new Error('no 2d context') })
    queueTexturePaint(after)
    flushTexturePaints()
    expect(after).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('counts a bake that is out with a worker as pending until it reports back, once', () => {
    const finish = trackAsyncTexturePaint()
    expect(pendingTexturePaints()).toBe(1)
    finish()
    finish()
    expect(pendingTexturePaints()).toBe(0)
  })
})

describe('named PBR bakes (what the texture worker runs)', () => {
  it('bakes a named recipe to RGBA buffers of the recipe size with no DOM', () => {
    const pixels = computeNamedPbrPixels('basement-trim')
    expect(pixels).not.toBeNull()
    expect(pixels!.albedo.length).toBe(512 * 512 * 4)
    expect(pixels!.normal.length).toBe(512 * 512 * 4)
    expect(pixels!.roughness?.length).toBe(512 * 512 * 4)
    // Opaque, and an actual normal map (blue-ish, not blank).
    expect(pixels!.albedo[3]).toBe(255)
    expect(pixels!.normal[2]).toBeGreaterThan(127)
  })

  it('hands back half-size maps where a recipe asks for them', () => {
    const floor = computeNamedPbrPixels('basement-floor')!
    expect(floor.albedo.length).toBe(512 * 512 * 4)
    expect(floor.normal.length).toBe(512 * 512 * 4)
    expect(floor.roughness?.length).toBe(512 * 512 * 4)
    expect(floor.albedo[3]).toBe(255)
  }, 30_000)

  it('is deterministic: the worker and the main thread paint the same pixels', () => {
    const first = computeNamedPbrPixels('basement-trim')!
    const second = computeNamedPbrPixels('basement-trim')!
    let differences = 0
    for (let index = 0; index < first.albedo.length; index += 997) if (first.albedo[index] !== second.albedo[index]) differences += 1
    expect(differences).toBe(0)
  })

  it('returns null for a name it does not know', () => {
    expect(computeNamedPbrPixels('not-a-recipe')).toBeNull()
  })
})
