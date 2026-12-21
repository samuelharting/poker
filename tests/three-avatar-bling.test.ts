import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { parseGltf } from '@/components/three/gltfLoader'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { setSecondaryMotionTier } from '@/components/three/secondarySpring'
import { indexAvatarBones } from '@/components/three/avatarAssetLoader'
import { adaptRocketboxRig } from '@/components/three/avatarRigAdapter'
import {
  BLING_METAL_ROUGHNESS,
  BLING_YELLOW_GOLD,
  GLINT_MAX_PX,
  GLINT_PEAK,
  GLINT_RATE_MAX,
  GLINT_RATE_MIN,
  GLINT_REDUCED_GAIN,
  JEWELRY_DIRECT_CAP_METAL,
  JEWELRY_DIRECT_CAP_STONE,
  createAvatarBling,
  disposeAvatarBling,
  getBlingLook,
  getGlintPulse,
  getJewelryEnvMap,
  updateAvatarBling,
  type AvatarBling,
  type BlingPart,
  type BlingPersonId,
} from '@/components/three/avatarBling'

/**
 * The seated players' jewelry ("like rappers playing poker"): bright polished gold, icy stones,
 * thick chains and big pendants. Built here on the real bodies. The rules that keep it from
 * wrecking the picture or the frame rate: nothing glows on its own, a sparkle is a short flash,
 * each player's set differs, and the whole set stays inside a triangle budget.
 */
const PEOPLE: readonly BlingPersonId[] = ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05']
const SEEDS = ['bot-1', 'bot-2', 'bot-3', 'bot-4', 'bot-5', 'bot-6', 'bot-7', 'p_8f3a', 'sam', 'nicholas']

/** A seed whose player wears every kind of piece (most wear only some). */
const DRESSED = Array.from({ length: 400 }, (_, i) => `full-${i}`).find(seed => {
  const look = getBlingLook('male-adult-12', seed)
  return look.grill && look.shades && look.rings === 2 && look.chains === 'cubanTennis'
})!

const rigs = new Map<string, { root: THREE.Group; bones: ReadonlyMap<string, THREE.Bone> }>()

async function loadGlb(file: string) {
  const buffer = readFileSync(path.resolve(__dirname, `../public/models/avatars/${file}`))
  const data = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
  return parseGltf(data)
}

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', {
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  const template = await loadGlb('business-man.glb')
  for (const person of PEOPLE) {
    const source = await loadGlb(`rocketbox/${person}.glb`)
    const adapted = adaptRocketboxRig(source.scene, template.scene, template.animations)
    rigs.set(person, { root: adapted.scene, bones: indexAvatarBones(adapted.scene) })
  }
}, 120_000)

afterAll(() => {
  vi.unstubAllGlobals()
})

function build(person: BlingPersonId, seed?: string): AvatarBling {
  const rig = rigs.get(person)!
  const bling = createAvatarBling(rig.root, rig.bones, person, seed)
  expect(bling).not.toBeNull()
  return bling!
}

function triangles(bling: AvatarBling): number {
  let total = 0
  for (const group of bling.groups) {
    group.traverse(object => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      const position = mesh.geometry.getAttribute('position')
      total += (mesh.geometry.index ? mesh.geometry.index.count : position.count) / 3
    })
  }
  return total
}

/** One modelled piece of the set (the pieces are drawn merged: see `consolidateBling`). */
function partNamed(bling: AvatarBling, name: string): BlingPart | null {
  return bling.parts.find(part => part.name === name) ?? null
}

// Each case builds full rigs from the real models, which is slow when the whole suite runs at once.
describe('avatar bling', { timeout: 30_000 }, () => {
  it('only dresses the bling bodies', () => {
    const rig = rigs.get('male-adult-04')!
    expect(createAvatarBling(rig.root, rig.bones, 'female-party-01', 'x')).toBeNull()
    expect(createAvatarBling(rig.root, rig.bones, null)).toBeNull()
  })

  it('gives every seed a look, and the same seed the same look', () => {
    const looks = SEEDS.map(seed => getBlingLook('male-adult-12', seed))
    expect(getBlingLook('male-adult-12', 'bot-3')).toEqual(looks[2])
    const distinct = new Set(looks.map(look => JSON.stringify({ ...look, sparklePhase: 0 })))
    expect(distinct.size).toBeGreaterThanOrEqual(8)
    // Every kind of piece turns up across a table's worth of seeds.
    const many = Array.from({ length: 80 }, (_, i) => getBlingLook('male-adult-04', `seat-${i}`))
    expect(new Set(many.map(look => look.tone))).toEqual(new Set(['gold', 'ice', 'rose']))
    expect(new Set(many.map(look => look.pendant)).size).toBe(4)
    expect(new Set(many.map(look => look.chains)).size).toBe(3)
    // Yellow gold is the house metal: about three players in five.
    const gold = many.filter(look => look.tone === 'gold').length
    expect(gold).toBeGreaterThan(30)
    expect(gold).toBeLessThan(66)
    // Shades and grills are for some players, not a uniform: most faces show their eyes.
    const share = (test: (look: (typeof many)[number]) => boolean) => many.filter(test).length / many.length
    expect(share(look => look.shades)).toBeGreaterThan(0.2)
    expect(share(look => look.shades)).toBeLessThan(0.6)
    expect(share(look => look.grill)).toBeGreaterThan(0.08)
    expect(share(look => look.grill)).toBeLessThan(0.45)
    expect(new Set(many.map(look => look.rings))).toEqual(new Set([0, 1, 2]))
    // No seed: each body keeps one fixed look.
    expect(getBlingLook('male-adult-12')).toEqual(getBlingLook('male-adult-12', null))
    expect(getBlingLook('male-adult-12').tone).toBe('gold')
  })

  it('two players on the same body wear different pieces', () => {
    const a = build('male-adult-12', 'bot-1')
    let other: AvatarBling | null = null
    for (const seed of SEEDS.slice(1)) {
      const look = getBlingLook('male-adult-12', seed)
      if (look.pendant !== a.look.pendant && look.chains !== a.look.chains) { other = build('male-adult-12', seed); break }
    }
    expect(other).not.toBeNull()
    const pa = partNamed(a, 'avatar-bling-pendant-diamonds')!
    const pb = partNamed(other!, 'avatar-bling-pendant-diamonds')!
    expect(pa.count).not.toBe(pb.count)
    disposeAvatarBling(a)
    disposeAvatarBling(other)
  })

  it('is polished metal and icy stones that only reflect: nothing glows on its own', () => {
    for (const person of PEOPLE) {
      const bling = build(person, 'bot-2')
      const env = getJewelryEnvMap()
      for (const material of bling.materials as THREE.MeshStandardMaterial[]) {
        // No emissive anywhere: a glow under the bloom is the white blowout this must never be.
        expect(material.emissive.getHex()).toBe(0)
        if (/^bling-metal-/.test(material.name)) {
          expect(material.metalness).toBe(1)
          expect(material.roughness).toBe(BLING_METAL_ROUGHNESS)
          expect(material.envMap).toBe(env)
        }
      }
      expect(BLING_METAL_ROUGHNESS).toBeGreaterThanOrEqual(0.12)
      expect(BLING_METAL_ROUGHNESS).toBeLessThanOrEqual(0.28)
      const stones = bling.diamondMaterials[0]!
      expect(stones.envMap).toBe(env)
      expect(stones.roughness).toBeLessThan(0.15)
      // Both golds ride the metal mesh as vertex colours, each vertex with its own polish.
      const metal = bling.meshes.find(mesh => mesh.name === 'avatar-bling-metal')!
      const colour = metal.geometry.getAttribute('color')
      const surf = metal.geometry.getAttribute('blingSurf')
      const seen = new Set<string>()
      let polished = 0
      for (let i = 0; i < colour.count; i += 97) {
        seen.add([colour.getX(i), colour.getY(i), colour.getZ(i)].map(v => v.toFixed(3)).join())
        if (surf.getY(i) === 1 && Math.abs(surf.getX(i) - BLING_METAL_ROUGHNESS) < 1e-6) polished += 1
      }
      expect(seen.size).toBeGreaterThanOrEqual(2)
      expect(polished).toBeGreaterThan(colour.count / 97 / 2)
      disposeAvatarBling(bling)
    }
    // Bright yellow gold, not brown: strong red and green, little blue.
    const gold = new THREE.Color(BLING_YELLOW_GOLD)
    expect(gold.r).toBeGreaterThan(0.9)
    expect(gold.g).toBeGreaterThan(0.5)
    expect(gold.b).toBeLessThan(0.12)
  })

  it('caps the lamp light a polished surface throws back, so no white flare crosses a face', () => {
    const bling = build('male-adult-12', 'bot-2')
    const source = 'void main() {\n  #include <lights_fragment_begin>\n  #include <lights_fragment_maps>\n  #include <lights_fragment_end>\n  #include <aomap_fragment>\n}'
    const capped = (bling.materials as THREE.MeshStandardMaterial[]).filter(material => /metal-|diamond/.test(material.name))
    expect(capped.length).toBe(2)
    for (const material of capped) {
      const shader = { fragmentShader: source, vertexShader: '', uniforms: {} }
      material.onBeforeCompile(shader as never, null as never)
      // Stones share one cap. Metal carries its cap per vertex (the dial under its crystal has none).
      const stone = /diamond/.test(material.name)
      const cap = stone ? JEWELRY_DIRECT_CAP_STONE.toFixed(2) : 'vBlingSurf.w'
      // The cap sits after the lights are summed and before anything else reads them.
      const at = shader.fragmentShader.indexOf('reflectedLight.directSpecular *= min(1.0, ' + cap)
      expect(at).toBeGreaterThan(shader.fragmentShader.indexOf('#include <lights_fragment_end>'))
      expect(at).toBeLessThan(shader.fragmentShader.indexOf('#include <aomap_fragment>'))
      // Same cap, same program: every player's metal shares one shader.
      expect(material.customProgramCacheKey()).toBe(stone ? 'bling-direct-cap-' + cap : 'bling-surface-per-vertex')
    }
    // The chains, the pendant and the frames are capped at paper white, vertex by vertex.
    const metal = bling.meshes.find(mesh => mesh.name === 'avatar-bling-metal')!
    const surf = metal.geometry.getAttribute('blingSurf')
    let cappedVertices = 0
    for (let i = 0; i < surf.count; i += 1) if (surf.getW(i) === JEWELRY_DIRECT_CAP_METAL) cappedVertices += 1
    expect(cappedVertices / surf.count).toBeGreaterThan(0.95)
    expect(JEWELRY_DIRECT_CAP_METAL).toBeLessThanOrEqual(1)
    expect(JEWELRY_DIRECT_CAP_STONE).toBeLessThanOrEqual(2)
    disposeAvatarBling(bling)
  })

  it('reflects one shared studio with lights brighter than white', () => {
    const env = getJewelryEnvMap()
    expect(getJewelryEnvMap()).toBe(env)
    expect(env.mapping).toBe(THREE.EquirectangularReflectionMapping)
    const data = env.image.data as Uint16Array
    let peak = 0
    let sum = 0
    for (let i = 0; i < data.length; i += 4) {
      const g = THREE.DataUtils.fromHalfFloat(data[i + 1]!)
      peak = Math.max(peak, g)
      sum += g
    }
    const mean = sum / (data.length / 4)
    expect(peak).toBeGreaterThan(3)
    expect(peak).toBeLessThan(12)
    // Mostly dark with a few lights: contrast is what reads as polish, and a bright studio
    // would turn every chain into a white band.
    expect(mean).toBeGreaterThan(0.1)
    expect(mean).toBeLessThan(0.6)
  })

  it('sparkles in short flashes, not a steady glow', () => {
    // One glint over a full turn of its phase: dark most of the time.
    const steps = 4000
    let lit = 0
    let peak = 0
    for (let i = 0; i < steps; i += 1) {
      const level = getGlintPulse((i / steps) * Math.PI * 2)
      peak = Math.max(peak, level)
      if (level > 0.25) lit += 1
    }
    expect(peak).toBeCloseTo(1, 3)
    const duty = lit / steps
    expect(duty).toBeLessThan(0.1)
    // A flash lasts long enough to be seen and to survive a 30 fps clip, and no longer.
    const longest = (duty * Math.PI * 2) / GLINT_RATE_MIN
    const shortest = (duty * Math.PI * 2) / GLINT_RATE_MAX
    expect(shortest).toBeGreaterThan(0.1)
    expect(longest).toBeLessThan(0.9)
    // Small and only just over white at the very centre.
    expect(GLINT_PEAK).toBeLessThanOrEqual(4)
    expect(GLINT_MAX_PX).toBeLessThanOrEqual(36)
  })

  it('puts glints on every piece and runs their clock from one uniform', () => {
    const bling = build('male-adult-12', DRESSED)
    const names = bling.parts.filter(part => part.kind === 'glints').map(part => part.name)
    for (const piece of ['chains', 'pendant', 'head', 'watch', 'bracelet']) {
      expect(names.some(name => name.includes(piece))).toBe(true)
    }
    expect(names.filter(name => name.includes('ring')).length).toBe(2)
    // One Points object draws them all, each star riding its own piece's mount.
    expect(bling.glints.length).toBe(1)
    let count = 0
    for (const points of bling.glints) {
      expect(points.material).toBe(bling.glintMaterial)
      count += points.geometry.getAttribute('position').count
      expect(new Set(points.geometry.getAttribute('aJoint').array as Float32Array).size).toBeGreaterThanOrEqual(7)
      expect(bling.glintMaterial.uniforms.boneTexture!.value).toBe(bling.skeleton!.boneTexture)
    }
    expect(count).toBeGreaterThan(30)
    expect(count).toBeLessThan(160)
    const uniforms = bling.glintMaterial.uniforms
    updateAvatarBling(bling, 0, 3, false)
    const t3 = uniforms.uTime!.value as number
    updateAvatarBling(bling, 0, 5, false)
    expect((uniforms.uTime!.value as number) - t3).toBeCloseTo(2, 6)
    expect(uniforms.uGain!.value).toBe(1)
    disposeAvatarBling(bling)
  })

  it('holds still under reduced motion', () => {
    const bling = build('male-adult-04', 'bot-4')
    const stones = bling.diamondMaterials[0]!
    updateAvatarBling(bling, 0, 3, true)
    const time = bling.glintMaterial.uniforms.uTime!.value
    const turn = stones.envMapRotation.y
    updateAvatarBling(bling, 0, 9, true)
    expect(bling.glintMaterial.uniforms.uTime!.value).toBe(time)
    expect(stones.envMapRotation.y).toBe(turn)
    expect(bling.glintMaterial.uniforms.uGain!.value).toBe(GLINT_REDUCED_GAIN)
    expect(bling.pendant!.pivot.quaternion.w).toBe(1)
    disposeAvatarBling(bling)
  })

  it('dims its glints with a folded player', () => {
    const bling = build('male-adult-04', 'bot-4')
    const stones = bling.diamondMaterials[0]!
    // The room halves every material colour of a folded seat.
    stones.color.multiplyScalar(0.5)
    updateAvatarBling(bling, 0, 1, false)
    expect(bling.glintMaterial.uniforms.uGain!.value).toBeCloseTo(0.25, 3)
    disposeAvatarBling(bling)
  })

  it('the lower grill follows the jaw', () => {
    const bling = build('male-adult-12', DRESSED)
    expect(bling.lowerGrill).not.toBeNull()
    updateAvatarBling(bling, 0, 0, true)
    const shut = bling.lowerGrill!.position.y
    updateAvatarBling(bling, 1, 0, true)
    expect(bling.lowerGrill!.position.y).toBeLessThan(shut)
    disposeAvatarBling(bling)
  })

  it('wears thick chains and a big pendant', () => {
    for (const person of PEOPLE) {
      const rig = rigs.get(person)!
      // Chest-to-head distance in the chest's own units: about 28 cm on these bodies.
      const unit = rig.bones.get('Head')!.getWorldPosition(new THREE.Vector3())
        .distanceTo(rig.bones.get('Chest')!.getWorldPosition(new THREE.Vector3()))
      for (const seed of ['bot-1', 'bot-2', 'bot-3', 'bot-5']) {
        const bling = build(person, seed)
        const scale = bling.group.getWorldScale(new THREE.Vector3()).x
        const cm = (unit / scale) / 28
        const pendant = partNamed(bling, 'avatar-bling-pendant-primary')!.size
        const tall = Math.max(pendant.x, pendant.y, pendant.z) / cm
        // About 8.5 cm of pendant plus its bail (the old one was 5.4).
        expect(tall).toBeGreaterThan(7.5)
        expect(tall).toBeLessThan(13)
        disposeAvatarBling(bling)
      }
    }
  })

  it('stays inside its triangle budget', () => {
    // The old set was about 188,000 triangles a player: seven players made it most of the scene.
    for (const person of PEOPLE) {
      for (const seed of SEEDS) {
        const bling = build(person, seed)
        const count = triangles(bling)
        expect(count).toBeGreaterThan(4_000)
        expect(count).toBeLessThan(30_000)
        disposeAvatarBling(bling)
      }
    }
  })

  it('builds the table set lighter than the close-up set, with the same pieces', () => {
    // Seated (the default): fewer sides on rounds, no eye in a link, no underside where a piece
    // lies on the body. Seen from a seat the picture is the same (same-frame pixel A/B).
    let seatedTotal = 0
    let fullTotal = 0
    for (const person of PEOPLE) {
      const rig = rigs.get(person)!
      const seated = build(person, 'bot-2')
      const full = createAvatarBling(rig.root, rig.bones, person, 'bot-2', { detail: 'full' })!
      seatedTotal += triangles(seated)
      fullTotal += triangles(full)
      expect(seated.parts.map(part => part.name)).toEqual(full.parts.map(part => part.name))
      disposeAvatarBling(seated)
      disposeAvatarBling(full)
    }
    expect(seatedTotal).toBeLessThan(fullTotal * 0.75)
  })

  it('draws a whole set in a handful of calls', () => {
    for (const person of PEOPLE) {
      const bling = build(person, 'bot-3')
      // Metal, stones, temple arms, glass and the glints (the modelled pieces number 10 to 35).
      expect(bling.meshes.length + bling.glints.length).toBeLessThanOrEqual(5)
      expect(bling.parts.length).toBeGreaterThan(10)
      const drawn = new Set<THREE.Object3D>([...bling.meshes, ...bling.glints])
      let objects = 0
      for (const group of bling.groups) {
        group.traverse(object => {
          if ((object as THREE.Mesh).isMesh || (object as THREE.Points).isPoints) {
            objects += 1
            expect(drawn.has(object)).toBe(true)
          }
        })
      }
      expect(objects).toBe(drawn.size)
      // Nothing was lost on the way in: the merged meshes hold every modelled triangle.
      const modelled = bling.parts.filter(part => part.kind === 'mesh').reduce((sum, part) => sum + part.count, 0)
      expect(triangles(bling)).toBe(modelled)
      const joints = bling.skeleton!.bones.length
      for (const mesh of bling.meshes) {
        expect(mesh.skeleton).toBe(bling.skeleton)
        expect(mesh.castShadow).toBe(false)
        const index = mesh.geometry.getAttribute('skinIndex')
        const weight = mesh.geometry.getAttribute('skinWeight')
        for (let i = 0; i < index.count; i += 53) {
          expect(index.getX(i)).toBeLessThan(joints)
          // One mount, full weight: a piece stays rigid.
          expect(weight.getX(i)).toBe(1)
          expect(weight.getY(i) + weight.getZ(i) + weight.getW(i)).toBe(0)
        }
      }
      disposeAvatarBling(bling)
    }
  })

  it('keeps every piece where it was modelled, and the moving ones moving', () => {
    const rig = rigs.get('male-adult-12')!
    const bling = build('male-adult-12', DRESSED)
    rig.root.updateMatrixWorld(true)
    bling.skeleton!.update()
    const metal = bling.meshes.find(mesh => mesh.name === 'avatar-bling-metal')!
    const joints = bling.skeleton!.bones as THREE.Object3D[]
    const pendantJoint = joints.indexOf(bling.pendant!.pivot)
    const grillJoint = joints.indexOf(bling.lowerGrill!)
    expect(pendantJoint).toBeGreaterThanOrEqual(0)
    expect(grillJoint).toBeGreaterThanOrEqual(0)
    const index = metal.geometry.getAttribute('skinIndex')
    const position = metal.geometry.getAttribute('position')
    const first = (joint: number) => { for (let i = 0; i < index.count; i += 1) if (index.getX(i) === joint) return i; return -1 }
    const skinned = (i: number) => metal.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(position, i)).applyMatrix4(metal.matrixWorld)
    for (const joint of [pendantJoint, grillJoint, 0]) {
      const i = first(joint)
      expect(i).toBeGreaterThanOrEqual(0)
      // Skinned, a vertex lands exactly where its mount would have put the separate piece.
      const expected = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(joints[joint]!.matrixWorld)
      expect(skinned(i).distanceTo(expected)).toBeLessThan(1e-4 * expected.length() + 1e-6)
    }
    // The jaw drops: the lower grill's vertices follow, the rest stay.
    const grillVertex = first(grillJoint)
    const chestVertex = first(0)
    const grillBefore = skinned(grillVertex)
    const chestBefore = skinned(chestVertex)
    updateAvatarBling(bling, 1, 0, true)
    rig.root.updateMatrixWorld(true)
    bling.skeleton!.update()
    expect(skinned(grillVertex).distanceTo(grillBefore)).toBeGreaterThan(0)
    expect(skinned(chestVertex).distanceTo(chestBefore)).toBeLessThan(1e-9)
    disposeAvatarBling(bling)
  })

  it('hangs each chain from its own hinge: the chains lag the chest, the pendant rides the longest', () => {
    const rig = rigs.get('male-adult-12')!
    const bling = build('male-adult-12', DRESSED)
    expect(bling.chains.length).toBeGreaterThanOrEqual(2)
    const joints = bling.skeleton!.bones as THREE.Object3D[]
    // Every chain is a mount of the merged set (no extra draws), and the pendant hangs from the last.
    for (const swing of bling.chains) expect(joints.indexOf(swing.pivot)).toBeGreaterThanOrEqual(0)
    expect(bling.pendant!.pivot.parent).toBe(bling.chains[bling.chains.length - 1]!.pivot)
    const start = rig.root.position.clone()
    const swingOf = (object: THREE.Object3D) => 2 * Math.acos(Math.min(1, Math.abs(object.quaternion.w)))
    let peak = 0
    let t = 0
    try {
      // A lean in toward the table, held: the chains are thrown, swing and settle.
      for (let frame = 0; frame < 240; frame += 1) {
        t += 1 / 60
        rig.root.position.z = start.z + 0.25 * Math.min(1, t / 0.3)
        rig.root.updateMatrixWorld(true)
        updateAvatarBling(bling, 0, t, false)
        for (const swing of bling.chains) peak = Math.max(peak, swingOf(swing.pivot))
      }
      expect(peak).toBeGreaterThan(0.005)
      expect(peak).toBeLessThan(0.2)
      // Low render tiers: back in the modelled pose at once, and it stays there.
      setSecondaryMotionTier(2)
      rig.root.position.z = start.z
      rig.root.updateMatrixWorld(true)
      updateAvatarBling(bling, 0, t + 1 / 60, false)
      for (const swing of [...bling.chains, bling.pendant!]) expect(swing.pivot.quaternion.w).toBe(1)
    } finally {
      setSecondaryMotionTier(0)
      rig.root.position.copy(start)
      rig.root.updateMatrixWorld(true)
      disposeAvatarBling(bling)
    }
  })

  it('a player without shades, grill or rings gets none of their pieces', () => {
    const bare = Array.from({ length: 400 }, (_, i) => `bare-${i}`).find(seed => {
      const look = getBlingLook('male-adult-12', seed)
      return !look.grill && !look.shades && look.rings === 0
    })!
    const bling = build('male-adult-12', bare)
    expect(bling.lowerGrill).toBeNull()
    expect(bling.parts.some(part => /glasses|grill|ring/.test(part.name))).toBe(false)
    // The jaw still opens without a grill to carry.
    expect(() => updateAvatarBling(bling, 1, 1, false)).not.toThrow()
    disposeAvatarBling(bling)
  })

  it('leaves nothing behind when disposed', () => {
    const rig = rigs.get('male-adult-12')!
    const bling = build('male-adult-12', 'bot-6')
    const parents = bling.groups.map(group => group.parent)
    expect(parents.every(parent => parent !== null)).toBe(true)
    let disposed = 0
    for (const resource of bling.disposables) {
      const target = resource as unknown as THREE.EventDispatcher<{ dispose: object }>
      if (typeof target.addEventListener === 'function') target.addEventListener('dispose', () => { disposed += 1 })
    }
    disposeAvatarBling(bling)
    expect(bling.groups.every(group => group.parent === null)).toBe(true)
    expect(disposed).toBe(bling.disposables.length)
    let left = 0
    rig.root.traverse(object => { if (object.name.startsWith('avatar-bling')) left += 1 })
    expect(left).toBe(0)
    // The shared studio map outlives every rig.
    expect(bling.disposables.includes(getJewelryEnvMap())).toBe(false)
  })
})
