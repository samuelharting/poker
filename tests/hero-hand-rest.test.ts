import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { getRailClearance, getRailTop, SEAT } from '@/components/three/firstPersonHands'
import { measureSleeve, REAL_FIST, REAL_REST, SHIRT_UNDER, type RealisticHandSource } from '@/components/three/firstPersonHandRealistic'
import { REST_FIST_LEFT, REST_FIST_RIGHT } from '@/components/three/firstPersonHandPose'

describe('hero hands resting on the rail', () => {
  it('the rail top rises from the cards to a crest and stays nearly flat beyond', () => {
    expect(getRailTop(SEAT.crestF)).toBeCloseTo(SEAT.crest, 6)
    expect(getRailTop(0)).toBeLessThan(getRailTop(SEAT.crestF / 2))
    expect(getRailTop(SEAT.crestF / 2)).toBeLessThan(getRailTop(SEAT.crestF))
    expect(getRailTop(SEAT.crestF + 0.035)).toBeLessThan(SEAT.crest)
    expect(SEAT.crest - getRailTop(SEAT.crestF + 0.035)).toBeLessThan(0.004)
  })

  it('measures the lowest contact point above the rail, with morphs applied', () => {
    const geometry = new THREE.BufferGeometry()
    // Two contact vertices (local z under 0.03; every second vertex is used) and one far up the arm.
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.05, 0, 9, 9, 9, 0, 0.03, 0.02, 9, 9, 9, 0, -1, 0.5, 9, 9, 9], 3))
    geometry.morphAttributes.position = [new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, -0.01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 3)]
    const mesh = new THREE.Mesh(geometry)
    mesh.morphTargetInfluences = [0]
    const up = new THREE.Vector3(0, 1, 0)
    const forward = new THREE.Vector3(0, 0, 1)
    const origin = new THREE.Vector3(0, 0, -SEAT.crestF)
    // At f = crestF + 0.02 the rail top is just under the crest; the lowest contact vertex is at y 0.03.
    const top = getRailTop(SEAT.crestF + 0.02)
    expect(getRailClearance(mesh, origin, up, forward)).toBeCloseTo(0.03 - top, 5)
    mesh.morphTargetInfluences = [1]
    expect(getRailClearance(mesh, origin, up, forward)).toBeCloseTo(0.02 - top, 5)
    // Moving the hand moves the measure (the mesh's own transform is applied).
    mesh.position.y = 0.01
    expect(getRailClearance(mesh, origin, up, forward)).toBeCloseTo(0.03 - top, 5)
  })

  it('a resting hand is calm: long fingers, gently curved, little of the fist', () => {
    for (const curl of REAL_REST.curls) {
      // No joint bent far (more read as a claw), the tip least of all.
      for (const joint of curl) expect(joint).toBeLessThan(0.4)
      expect(curl[2]).toBeLessThan(curl[1])
      expect(curl[0] + curl[1] + curl[2]).toBeLessThan(0.9)
    }
    // Each finger a little different, the little finger curling most.
    const knuckles = REAL_REST.curls.map(curl => curl[0])
    expect(new Set(knuckles).size).toBe(4)
    expect(Math.max(...knuckles)).toBe(knuckles[3])
    // The owner approved the near-flat rest and rejected a clenched one: keep the curl a whisper.
    expect(REST_FIST_LEFT).toBeLessThanOrEqual(0.08)
    expect(REST_FIST_RIGHT).toBeLessThanOrEqual(0.08)
  })
})

describe('hero fist and sleeve', () => {
  it('the real fist folds the thumb in over the fingers, not up like a thumbs-up', () => {
    expect(REAL_FIST.thumbYaw[0]).toBeLessThan(0)
    expect(REAL_FIST.thumbCurl[1]).toBeLessThan(0)
    expect(REAL_FIST.thumbCurl[2]).toBeLessThan(0)
  })

  it('finds no sleeve hem when the arm has no readable texture', () => {
    const source = { material: new THREE.MeshStandardMaterial(), uv: null, position: new Float32Array(0) } as unknown as RealisticHandSource
    expect(measureSleeve(source)).toBeNull()
  })

  it('only outfits worn over a shirt show a shirt cuff', () => {
    expect(SHIRT_UNDER.has('female-adult-01')).toBe(false)
    expect(SHIRT_UNDER.has('female-adult-12')).toBe(false)
    expect(SHIRT_UNDER.has('male-adult-10')).toBe(false)
  })
})
