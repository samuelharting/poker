import { readFileSync } from 'node:fs'
import path from 'node:path'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  buildRealisticHandGeometry,
  createRealisticHandSource,
  measureRealisticHandSites,
  realisticFlipShapes,
  realisticHandShapes,
  realisticPropShapes,
  realisticShapeReference,
  type RealisticHandSource,
} from '@/components/three/firstPersonHandRealistic'
import { getHandShapePoses } from '@/components/three/firstPersonHandMesh'

/**
 * The hero's fist and raised middle finger, measured on each hero body's own mesh: the thumb's
 * last segment lies across the curled fingers (not buried in them, not stuck out), and the fist's
 * fingertips are rolled into the palm. Hand frame: fingers along -Z, little finger +X, back +Y.
 */
const PEOPLE = ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05', 'female-party-01', 'female-party-02'] as const
const bodies = new Map<string, { source: RealisticHandSource; groups: Record<string, number[]>; solid: number[] }>()

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  for (const person of PEOPLE) {
    const buffer = readFileSync(path.resolve(__dirname, `../public/models/avatars/rocketbox/${person}.glb`))
    const data = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => new GLTFLoader().parse(data, '', resolve, reject))
    const source = createRealisticHandSource(gltf.scene)!
    const names = new Map([...source.boneIndex].map(([name, index]) => [index, name.replace('Bip01_R_', '')]))
    const count = source.position.length / 3
    const owner: string[] = []
    for (let vertex = 0; vertex < count; vertex += 1) {
      let best = ''
      let weight = 0
      for (let slot = 0; slot < 4; slot += 1) {
        const w = source.skinWeight[vertex * 4 + slot]!
        if (w > weight) { weight = w; best = names.get(source.skinIndex[vertex * 4 + slot]!) ?? '' }
      }
      owner.push(weight > 0.5 ? best : '')
    }
    const of = (bone: string) => owner.flatMap((name, index) => (name === bone ? [index] : []))
    bodies.set(person, {
      source,
      groups: { thumbEnd: of('Finger02'), thumbMid: of('Finger01'), indexMid: of('Finger11'), middleMid: of('Finger21'), indexTip: of('Finger12'), middleTip: of('Finger22'), palm: of('Hand') },
      solid: owner.flatMap((name, index) => (/^Finger[1-4]/.test(name) || name === 'Hand' ? [index] : [])),
    })
  }
}, 60_000)

afterAll(() => {
  vi.unstubAllGlobals()
})

/** The drawn hand's shapes in the game's order: [resting, fist, half way up, middle finger up]. */
function handShapes(person: string) {
  const shapes = getHandShapePoses()
  const real = realisticHandShapes(shapes, person)
  const [half, up] = realisticFlipShapes(shapes, person)
  return { list: [real[0]!, real[1]!, half, up], reference: realisticShapeReference(shapes) }
}

/** Measure a blend of the shapes (weights on [fist, half, up] over the resting hand, as the morphs mix them in the room). */
function measure(person: string, which: 'fist' | 'flip' | [number, number, number]) {
  const body = bodies.get(person)!
  const { list, reference } = handShapes(person)
  const weights = which === 'fist' ? [1, 0, 0] : which === 'flip' ? [0, 0, 1] : which
  const geometry = buildRealisticHandGeometry(body.source, list, reference, new Float32Array(body.source.position.length / 3).fill(1))
  const p = Float32Array.from(geometry.getAttribute('position').array as Float32Array)
  const n = Float32Array.from(geometry.getAttribute('normal').array as Float32Array)
  weights.forEach((w, k) => {
    const dp = geometry.morphAttributes.position![k]!.array as Float32Array
    const dn = geometry.morphAttributes.normal![k]!.array as Float32Array
    for (let i = 0; i < p.length; i += 1) { p[i] += w * dp[i]!; n[i] += w * dn[i]! }
  })
  const centre = (ids: number[]) => ids.reduce((sum, i) => sum.add(new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])), new THREE.Vector3()).divideScalar(ids.length)
  const g = body.groups
  const thumbEnd = centre(g.thumbEnd!)
  const along = thumbEnd.clone().sub(centre(g.thumbMid!)).normalize()
  // Thumb vertices that sit inside a finger or the palm (behind the nearest surface point).
  let buried = 0
  for (const t of [...g.thumbEnd!, ...g.thumbMid!]) {
    let best = Infinity
    let near = -1
    for (const q of body.solid) {
      const d = (p[t * 3]! - p[q * 3]!) ** 2 + (p[t * 3 + 1]! - p[q * 3 + 1]!) ** 2 + (p[t * 3 + 2]! - p[q * 3 + 2]!) ** 2
      if (d < best) { best = d; near = q }
    }
    const side = (p[t * 3]! - p[near * 3]!) * n[near * 3]! + (p[t * 3 + 1]! - p[near * 3 + 1]!) * n[near * 3 + 1]! + (p[t * 3 + 2]! - p[near * 3 + 2]!) * n[near * 3 + 2]!
    if (side < -0.0015 && Math.sqrt(best) < 0.02) buried += 1
  }
  const result = {
    // From the thumb's last segment to the nearer middle segment of the index / middle finger (m).
    onFingers: Math.min(thumbEnd.distanceTo(centre(g.indexMid!)), thumbEnd.distanceTo(centre(g.middleMid!))),
    across: along.x,
    buried,
    tipToPalm: (centre(g.indexTip!).distanceTo(centre(g.palm!)) + centre(g.middleTip!).distanceTo(centre(g.palm!))) / 2,
  }
  geometry.dispose()
  return result
}

describe('hero fist and middle finger, on every hero body', () => {
  for (const person of PEOPLE) {
    it(`${person}: a closed fist, the thumb across the index and middle fingers`, () => {
      const fist = measure(person, 'fist')
      expect(fist.buried).toBeLessThanOrEqual(2)
      // The thumb's end lies on a finger's middle segment (two finger radii apart, about).
      expect(fist.onFingers).toBeLessThan(0.03)
      // It runs across the fingers, toward the little finger, not up along them.
      expect(fist.across).toBeGreaterThan(0.5)
      // Fingertips rolled into the palm.
      expect(fist.tipToPalm).toBeLessThan(0.04)
    })

    it(`${person}: the middle finger's thumb holds the index down, not stuck out`, () => {
      const flip = measure(person, 'flip')
      expect(flip.buried).toBeLessThanOrEqual(4)
      expect(flip.onFingers).toBeLessThan(0.035)
      expect(flip.across).toBeGreaterThan(0.5)
    })

    it(`${person}: the thumb never passes through the fingers on the way into a fist or up to the finger`, () => {
      const path: Array<[number, number, number]> = []
      // Resting into a fist; then (bird 0..1 in the room) the fist gives way to half up, half up to up.
      for (const t of [0.25, 0.5, 0.75]) path.push([t, 0, 0], [1 - t, t, 0], [0, 1 - t, t])
      // (Morphs blend in straight lines, so the thumb grazes the index for a moment as the fist closes:
      // measured at most 6 vertices, 1.5 mm in, around 0.6 to 0.7 closed. The old thumb ended 32 deep.)
      for (const weights of path) expect(measure(person, weights).buried, `blend ${weights.join(',')}`).toBeLessThanOrEqual(8)
    })
  }
})

describe('the smoke\'s hand shapes and the prop sites, on every hero body', () => {
  /** A site's place with the morph `slot` fully on (the packed sites: base, then each morph's change). */
  const at = (packed: Float32Array, slot: number) => new THREE.Vector3(packed[0]! + packed[3 + slot * 3]!, packed[1]! + packed[4 + slot * 3]!, packed[2]! + packed[5 + slot * 3]!)
  for (const person of PEOPLE) {
    it(`${person}: a cigarette fits between index and middle, the lighter thumb sits on the index`, () => {
      const body = bodies.get(person)!
      const shapes = getHandShapePoses()
      const [smoke, lighter] = realisticPropShapes(shapes, person)
      const rest = realisticHandShapes(shapes, person)[0]!
      const geometry = buildRealisticHandGeometry(body.source, [rest, smoke, lighter], realisticShapeReference(shapes), new Float32Array(body.source.position.length / 3).fill(1))
      const sites = measureRealisticHandSites(body.source, geometry)!
      expect(sites).not.toBeNull()
      // Middle joints a cigarette's width (8 mm) and a bit apart, not splayed.
      const gap = at(sites.indexMid, 0).distanceTo(at(sites.middleMid, 0))
      expect(gap).toBeGreaterThan(0.015)
      expect(gap).toBeLessThan(0.035)
      // 'between' is their middle; the palm is behind the knuckles (+Z, toward the wrist).
      expect(at(sites.between, 0).distanceTo(at(sites.indexMid, 0).add(at(sites.middleMid, 0)).multiplyScalar(0.5))).toBeLessThan(1e-4)
      expect(at(sites.palm, 0).z).toBeGreaterThan(at(sites.indexMid, 0).z)
      // The lighter: a loose fist, the thumb tip near the index finger's middle joint.
      expect(at(sites.thumbTip, 1).distanceTo(at(sites.indexMid, 1))).toBeLessThan(0.045)
      geometry.dispose()
    })
  }
})
