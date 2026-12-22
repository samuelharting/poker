import { describe, expect, it } from 'vitest'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { roundedBox } from '@/components/three/roundedBox'

describe('roundedBox', () => {
  it("gives the same numbers as three's RoundedBoxGeometry", () => {
    for (const args of [[1, 1, 1, 2, 0.1], [4.2, 0.3, 1.7, 3, 0.05], [0.036, 0.036, 0.036, 2, 0.007], [2, 0.1, 5, 3, 0.4], [1.5, 2, 0.2, 1, 0.02]] as const) {
      const ours = roundedBox(...args)
      const theirs = new RoundedBoxGeometry(...args)
      expect(ours.index).toBeNull()
      for (const name of ['position', 'normal', 'uv']) {
        const a = ours.getAttribute(name).array
        const b = theirs.getAttribute(name).array
        expect(a.length).toBe(b.length)
        let worst = 0
        for (let index = 0; index < a.length; index += 1) worst = Math.max(worst, Math.abs(a[index]! - b[index]!))
        expect(worst, `${name} ${args}`).toBeLessThan(1e-6)
      }
    }
  })
})
