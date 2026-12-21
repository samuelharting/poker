import { describe, expect, it } from 'vitest'
import { SCENE_PIXEL_SIZES, clearScenePixelCaches, computeScenePixels } from '@/components/three/sceneTexturePixels'
import { SCENE_PIXEL_GROUPS } from '@/components/three/themeTextureWorkerClient'

describe('table maps baked in the texture workers', () => {
  it('sends every table map to the workers, each in exactly one group', () => {
    const grouped = SCENE_PIXEL_GROUPS.flat() as string[]
    expect([...grouped].sort()).toEqual(Object.keys(SCENE_PIXEL_SIZES).sort())
    expect(new Set(grouped).size).toBe(grouped.length)
  })

  it('computes each map at its size, the same pixels every time (what the worker posts back)', () => {
    for (const key of Object.keys(SCENE_PIXEL_SIZES)) {
      const [width, height] = SCENE_PIXEL_SIZES[key]!
      const first = computeScenePixels(key)
      expect(first?.length, key).toBe(width * height * 4)
      clearScenePixelCaches()
      const again = computeScenePixels(key)!
      // Spot-check rather than compare 2 MB element by element.
      for (let index = 0; index < first!.length; index += 4099) expect(again[index], `${key}@${index}`).toBe(first![index])
    }
    expect(computeScenePixels('no-such-map')).toBeNull()
  }, 60_000)
})
