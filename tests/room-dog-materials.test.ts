import * as THREE from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bedDetailAlbedoPixels,
  bedPlaidAlbedoPixels,
  coatAlbedoPixels,
  coatNormalPixels,
  coatRoughnessPixels,
  computeDogTexturePixels,
  createDogMaterials,
  fillDogTexture,
  dogMappingFor,
  getDogTextureCacheSize,
  noseNormalPixels,
  noseRoughnessPixels,
  type DogMaterials,
} from '@/components/three/roomDogMaterials'

/**
 * The dog's surfaces. Textures are pure pixel bakes (DataTexture), so this runs
 * in plain node with no canvas or DOM stubs. Checks: the materials exist and
 * work with the mesh contract, the bakes tile and stay in range, and dispose
 * frees every texture (shared bakes only when the last user lets go).
 */

const SIZE = 512
const live: DogMaterials[] = []

function make(opts?: Parameters<typeof createDogMaterials>[0]) {
  const look = createDogMaterials(opts)
  live.push(look)
  return look
}

afterEach(() => {
  live.splice(0).forEach(look => look.dispose())
})

function countDisposals(textures: readonly THREE.Texture[]) {
  const counts = new Map<THREE.Texture, number>()
  for (const texture of textures) {
    counts.set(texture, 0)
    texture.addEventListener('dispose', () => counts.set(texture, counts.get(texture)! + 1))
  }
  return counts
}

function channelMean(pixels: Uint8ClampedArray, channel: number) {
  let sum = 0
  for (let i = channel; i < pixels.length; i += 4) sum += pixels[i]!
  return sum / (pixels.length / 4)
}

/** Mean absolute step across the wrap seam vs. across an inner column, per pixel. */
function seamJump(pixels: Uint8ClampedArray, size: number) {
  let seam = 0
  let inner = 0
  for (let y = 0; y < size; y += 1) {
    const row = y * size * 4
    seam += Math.abs(pixels[row + (size - 1) * 4]! - pixels[row]!)
    inner += Math.abs(pixels[row + (size / 2 - 1) * 4]! - pixels[row + (size / 2) * 4]!)
  }
  return { seam: seam / size, inner: inner / size }
}

describe('room dog materials', () => {
  it('creates physical coat, eyes, nose and bed for the skinned dog', () => {
    const look = make()
    for (const material of [look.coat, look.eyes, look.nose, look.bed]) {
      expect(material).toBeInstanceOf(THREE.MeshPhysicalMaterial)
      expect(material.customProgramCacheKey()).toMatch(/^dog-/)
    }
    // Coat: vertex colours carry the pattern, a near-white detail map multiplies on top.
    expect(look.coat.vertexColors).toBe(true)
    expect(look.coat.color.getHex()).toBe(0xffffff)
    expect(look.coat.map).toBeInstanceOf(THREE.Texture)
    expect(look.coat.normalMap).toBeInstanceOf(THREE.Texture)
    expect(look.coat.roughnessMap).toBeInstanceOf(THREE.Texture)
    expect(look.coat.sheen).toBeGreaterThan(0)
    expect(look.coat.map!.wrapS).toBe(THREE.RepeatWrapping)
    expect(look.coat.map!.wrapT).toBe(THREE.RepeatWrapping)
    expect(look.coat.map!.colorSpace).toBe(THREE.SRGBColorSpace)
    expect(look.coat.map!.repeat.x).toBeCloseTo(5 / (2 * Math.PI * 0.35))
    expect(look.eyes.userData.dogUniforms.uCatchStrength.value).toBeLessThan(0.97)
    expect(look.coat.normalMap!.colorSpace).toBe(THREE.NoColorSpace)
    // Eyes are wet and glossy; nose is damp leather with bumps; bed is soft fabric.
    expect(look.eyes.clearcoat).toBe(1)
    expect(look.eyes.roughness).toBeLessThan(0.2)
    expect(look.nose.normalMap).toBeInstanceOf(THREE.Texture)
    expect(look.nose.clearcoat).toBeGreaterThan(0)
    expect(look.bed.vertexColors).toBe(true)
    expect(look.bed.sheen).toBeGreaterThan(0)
    expect(look.textures).toHaveLength(9)
  })

  it('compiles its shader tweaks for skinned and triplanar programs', () => {
    for (const mapping of ['uv', 'triplanar'] as const) {
      const look = make({ mapping })
      for (const material of [look.coat, look.eyes, look.nose, look.bed]) {
        const shader = {
          uniforms: {},
          vertexShader: THREE.ShaderLib.physical.vertexShader,
          fragmentShader: THREE.ShaderLib.physical.fragmentShader,
        } as unknown as THREE.WebGLProgramParametersWithUniforms
        material.onBeforeCompile(shader, {} as THREE.WebGLRenderer)
        expect(shader.vertexShader).toContain('vDogRestNormal = objectNormal;')
        expect(shader.vertexShader).toContain('vDogRestPos = transformed;')
        // Rest-frame capture must come before skinning, or triplanar fur swims.
        expect(shader.vertexShader.indexOf('vDogRestNormal = objectNormal;'))
          .toBeLessThan(shader.vertexShader.indexOf('#include <skinnormal_vertex>'))
        expect(shader.vertexShader.indexOf('vDogRestPos = transformed;'))
          .toBeLessThan(shader.vertexShader.indexOf('#include <skinning_vertex>'))
        if (material === look.coat) {
          // Fur rim and countershade survive in both mappings.
          expect(shader.fragmentShader).toContain('dogRim')
          expect(shader.fragmentShader).toContain('dogBelly')
          expect(shader.fragmentShader).not.toMatch(/smoothstep\(\s*-0\.1\s*,\s*-0\.85/)
        }
        if (material === look.eyes) {
          expect(shader.fragmentShader).toContain('mirror for the -x eye')
          expect(shader.fragmentShader).toContain('totalEmissiveRadiance +=')
        }
        if (material !== look.eyes && mapping === 'triplanar') {
          expect(material.defines).toHaveProperty('DOG_TRIPLANAR')
          expect(shader.fragmentShader).not.toContain('#include <map_fragment>')
          expect(shader.fragmentShader).toContain('dogTri(map')
        }
      }
      expect(look.coat.customProgramCacheKey()).toBe(`dog-coat-${mapping === 'triplanar' ? 'tri' : 'uv'}`)
    }
  })

  it('picks triplanar only when the geometry has no UVs', () => {
    const sphere = new THREE.SphereGeometry(1, 8, 6)
    expect(dogMappingFor(sphere)).toBe('uv')
    sphere.deleteAttribute('uv')
    expect(dogMappingFor(sphere)).toBe('triplanar')
    sphere.dispose()
  })

  it('uses a coloured coat and a painted plaid bed without vertex colours', () => {
    const look = make({ vertexColors: false })
    expect(look.coat.vertexColors).toBe(false)
    expect(look.coat.color.getHex()).not.toBe(0xffffff)
    expect(look.bed.vertexColors).toBe(false)
  })

  it('bakes tileable, in-range fur maps', () => {
    const albedo = coatAlbedoPixels(SIZE)
    const normal = coatNormalPixels(SIZE)
    const rough = coatRoughnessPixels(SIZE)
    expect(albedo.length).toBe(SIZE * SIZE * 4)
    // Near-white detail: bright on average, warm (r >= g >= b), with real variation.
    const r = channelMean(albedo, 0)
    const g = channelMean(albedo, 1)
    const b = channelMean(albedo, 2)
    expect(r).toBeGreaterThan(200)
    expect(r).toBeGreaterThanOrEqual(g)
    expect(g).toBeGreaterThanOrEqual(b)
    let min = 255
    for (let i = 0; i < albedo.length; i += 4) min = Math.min(min, albedo[i]!)
    expect(255 - min).toBeGreaterThan(20)
    // Normal map averages to "flat".
    expect(Math.abs(channelMean(normal, 0) - 128)).toBeLessThan(6)
    expect(Math.abs(channelMean(normal, 1) - 128)).toBeLessThan(6)
    expect(channelMean(normal, 2)).toBeGreaterThan(220)
    // Fur is rough, guard hairs a bit less.
    const roughMean = channelMean(rough, 1) / 255
    expect(roughMean).toBeGreaterThan(0.7)
    expect(roughMean).toBeLessThanOrEqual(1)
    // No visible seam where the tile wraps.
    for (const pixels of [albedo, normal]) {
      const { seam, inner } = seamJump(pixels, SIZE)
      expect(seam).toBeLessThan(inner * 1.5 + 2)
    }
  })

  it('bakes nose bumps and bed fabric', () => {
    const noseNormal = noseNormalPixels()
    expect(Math.abs(channelMean(noseNormal, 0) - 128)).toBeLessThan(8)
    const noseRough = channelMean(noseRoughnessPixels(), 1) / 255
    expect(noseRough).toBeGreaterThan(0.3)
    expect(noseRough).toBeLessThan(0.75)
    // Detail bed tile stays near white so baked plaid shows through; plaid is dark and red.
    const detail = bedDetailAlbedoPixels(SIZE)
    expect(channelMean(detail, 0)).toBeGreaterThan(210)
    const plaid = bedPlaidAlbedoPixels(SIZE)
    expect(channelMean(plaid, 0)).toBeGreaterThan(channelMean(plaid, 2))
    const { seam, inner } = seamJump(detail, SIZE)
    expect(seam).toBeLessThan(inner * 1.5 + 2)
  })

  it('shares cached bakes between dogs and frees them on the last dispose', () => {
    expect(getDogTextureCacheSize()).toBe(0)
    const first = createDogMaterials()
    const cached = getDogTextureCacheSize()
    expect(cached).toBe(9)
    const second = createDogMaterials()
    expect(getDogTextureCacheSize()).toBe(cached)
    // Same pixels (one GPU upload), separate texture objects.
    expect(second.coat.map!.source).toBe(first.coat.map!.source)
    expect(second.coat.map).not.toBe(first.coat.map)

    const firstCounts = countDisposals(first.textures)
    const materialDisposals = { count: 0 }
    for (const material of [first.coat, first.eyes, first.nose, first.bed]) {
      material.addEventListener('dispose', () => { materialDisposals.count += 1 })
    }
    first.dispose()
    first.dispose() // idempotent
    expect([...firstCounts.values()].every(count => count === 1)).toBe(true)
    expect(materialDisposals.count).toBe(4)
    expect(getDogTextureCacheSize()).toBe(cached) // second dog still uses them

    second.dispose()
    expect(getDogTextureCacheSize()).toBe(0)
  })

  it('disposes every texture it made, then works again after a full teardown', () => {
    const look = createDogMaterials()
    const counts = countDisposals(look.textures)
    look.dispose()
    expect(counts.size).toBe(9)
    expect([...counts.values()].every(count => count === 1)).toBe(true)
    expect(getDogTextureCacheSize()).toBe(0)

    const again = createDogMaterials({ mapping: 'triplanar' })
    expect(again.coat.map).toBeInstanceOf(THREE.Texture)
    expect(getDogTextureCacheSize()).toBe(9)
    again.dispose()
    expect(getDogTextureCacheSize()).toBe(0)
  })

  it('deferred bakes: blank textures of the right size, painted later to the same pixels', () => {
    const look = createDogMaterials({ mapping: 'triplanar', deferBakes: true })
    expect(look.blankKeys.length).toBe(9)
    const map = look.coat.map!
    const versionBefore = map.version
    expect((map.image as { data: Uint8Array }).data.every(value => value === 0)).toBe(true)
    for (const key of look.blankKeys) expect(fillDogTexture(key, computeDogTexturePixels(key))).toBe(true)
    // Painted once only, and every clone re-uploads.
    expect(fillDogTexture(look.blankKeys[0]!, computeDogTexturePixels(look.blankKeys[0]!))).toBe(false)
    expect(map.version).toBeGreaterThan(versionBefore)
    look.dispose()
    const sync = createDogMaterials({ mapping: 'triplanar' })
    const again = createDogMaterials({ mapping: 'triplanar', deferBakes: true })
    // Cached bakes are shared as usual: nothing left blank.
    expect(again.blankKeys).toEqual([])
    const expected = coatAlbedoPixels(SIZE)
    expect(Buffer.from((sync.coat.map!.image as { data: Uint8Array }).data).equals(Buffer.from(expected.buffer))).toBe(true)
    sync.dispose()
    again.dispose()
    // A deferred bake painted from the worker's recipe matches the main-thread bake.
    const deferred = createDogMaterials({ deferBakes: true })
    for (const key of deferred.blankKeys) fillDogTexture(key, computeDogTexturePixels(key))
    expect(Buffer.from((deferred.coat.map!.image as { data: Uint8Array }).data).equals(Buffer.from(expected.buffer))).toBe(true)
    deferred.dispose()
    expect(getDogTextureCacheSize()).toBe(0)
  })
})
