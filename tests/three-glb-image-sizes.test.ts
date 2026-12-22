import { readdirSync, readFileSync } from 'node:fs'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { halvingsFor, pictureSize } from '@/components/three/glbImageSizes'
import { halvePixels } from '@/components/three/texturePaintQueue'

const dir = 'public/models/avatars/rocketbox'

function pictures(file: string) {
  const bytes = readFileSync(`${dir}/${file}`)
  const length = bytes.readUInt32LE(12)
  const json = JSON.parse(bytes.subarray(20, 20 + length).toString())
  const start = 20 + length + 8
  return (json.images as Array<{ name: string; bufferView: number }>).map(image => {
    const view = json.bufferViews[image.bufferView]
    return { name: image.name, bytes: bytes.subarray(start + (view.byteOffset ?? 0), start + (view.byteOffset ?? 0) + view.byteLength) }
  })
}

describe('people\'s pictures', () => {
  it('reads the size of every picture in every GLB', async () => {
    for (const file of readdirSync(dir).filter(name => name.endsWith('.glb'))) {
      for (const picture of pictures(file)) {
        const { width, height } = await sharp(picture.bytes).metadata()
        expect(pictureSize(picture.bytes), `${file} ${picture.name}`).toEqual({ width, height })
      }
    }
  })

  it('leaves the low-poly copies and other models alone, and keeps more on a big screen', () => {
    const small = pictures('male-adult-04-lod1.glb').map(picture => ({ ...picture, width: pictureSize(picture.bytes)!.width }))
    for (const picture of small) expect(halvingsFor(small.map(entry => entry.name), picture.name, picture.width, false)).toBe(0)
    expect(halvingsFor(['wood'], 'wood', 4096, false)).toBe(0)
    const names = ['body_color', 'head_color']
    expect([halvingsFor(names, 'body_color', 1024, false), halvingsFor(names, 'body_color', 1024, true)]).toEqual([1, 0])
    expect(halvingsFor([...names, 'face_color'], 'face_color', 2048, false)).toBe(2)
  })
})

describe('halvePixels', () => {
  it('averages every four pixels', () => {
    const pixels = new Uint8ClampedArray(4 * 2 * 4)
    for (let index = 0; index < 8; index += 1) pixels.set([index * 10, index, 200, 255], index * 4)
    expect([...halvePixels(pixels, 4, 2)]).toEqual([25, 2, 200, 255, 45, 4, 200, 255])
  })
})
