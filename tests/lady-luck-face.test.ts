import { describe, expect, it } from 'vitest'

import { FACE_FEATURES, FACE_PATCH, faceShape } from '../scripts/lady-luck-head-swap.mjs'

type Shape = (a: number, b: number) => number[]
const ZERO = { smile: [0, 0], cheekLift: 0, cheekFill: 0, noseTip: 0, noseNarrow: 0, eyeOpen: [0, 0], browInner: 0, upperLip: 0, lowerLipSlim: 0, browDrop: 0, browFlatten: 0, chinForward: 0, chinTuck: 0, lipForward: 0, lowerLipForward: 0, philtrumForward: 0, wingsBack: 0, jawNarrow: 0, troughFill: 0, innerSocketFill: 0 }
const near = (v: number[], eps = 1e-6) => v.every(x => Math.abs(x) < eps)

describe("Evelyn's fixed face: static likeness corrections", () => {
  const shipped: Shape = faceShape(FACE_PATCH.shape)

  it('moves nothing when every correction is zero', () => {
    const none: Shape = faceShape(ZERO)
    for (const [a, b] of [[0, 0], [14, -23], [-13.9, 5.9], [0, -8.5], [17, 13]]) expect(near(none(a, b))).toBe(true)
  })

  it('keeps the mouth opening edge still, so the lip walls and teeth never tear', () => {
    const top = FACE_FEATURES.mouth.open.top as [number, number][]
    for (const [a, b] of top) for (const s of [1, -1]) {
      const [, db] = shipped(s * a, b)
      expect(Math.abs(db)).toBeLessThan(0.02)
    }
  })

  it('lifts the inner brows without pulling the upper lids', () => {
    expect(shipped(5.5, 9.5)[1]).toBeGreaterThan(0.25)
    expect(Math.abs(shipped(-8.6, 4.4)[1] - faceShape({ ...FACE_PATCH.shape, browInner: 0 })(-8.6, 4.4)[1])).toBeLessThan(1e-6)
  })

  it('gently refines the upper lip without crushing it', () => {
    expect(shipped(0, -17.6)[1]).toBeLessThan(-0.3)
    expect(shipped(0, -17.6)[1]).toBeGreaterThan(-0.9)
  })

  it('fades out away from the features (cheeks, temples, forehead)', () => {
    for (const [a, b] of [[34, 0], [-34, 0], [0, 30], [30, -30]]) expect(near(shipped(a, b), 0.05)).toBe(true)
  })
})
