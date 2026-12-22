import * as THREE from 'three'
import type { GLTFLoader, GLTFParser } from 'three/addons/loaders/GLTFLoader.js'

/**
 * People's pictures at the size they are seen. A seated player's body map was read two to four
 * texels to a pixel, Lady Luck's face map (2048) eight to one: the GPU kept 270 MB of picture it
 * only ever touched the smaller copies of. The files keep the full pictures; here they are decoded
 * (off the main thread) at half or a quarter where the bigger copy cannot be told apart from the
 * room's one seat. Measured by dropping each map's top levels and comparing frames.
 *
 * A big screen (over about 1300 pixels tall) comes closer and keeps more. The hero's own hands show
 * their body maps close up and ask for the full ones (`withFullMaps`).
 */

/** Halvings per map: [an ordinary screen, a big one]. Only maps at least `from` pixels wide. */
type Rule = { name: RegExp; halve: readonly [number, number]; from: number }

const COMPANION_RULES: readonly Rule[] = [
  { name: /^(face_color|face_normal|head_color)$/, halve: [2, 1], from: 2048 },
  { name: /^(body_color|body_roughness)$/, halve: [1, 0], from: 2048 },
  { name: /^hair_normal$/, halve: [1, 0], from: 1024 },
  { name: /^hair_opacity_color$/, halve: [1, 1], from: 2048 },
  { name: /^(body_normal|face_orm|head_normal|head_roughness)$/, halve: [1, 1], from: 1024 },
]
const PLAYER_RULES: readonly Rule[] = [
  { name: /^body_color$/, halve: [1, 0], from: 1024 },
  { name: /^(body_normal|body_roughness|head_color)$/, halve: [1, 1], from: 1024 },
  { name: /^(head_normal|head_roughness|hair_opacity_color)$/, halve: [1, 1], from: 512 },
]

const BIG_SCREEN_PIXELS = 1300

/** Whether this screen is tall enough to come closer to the maps than a 1080p or 1200p one. */
export function onBigScreen() {
  if (typeof window === 'undefined' || !window.screen) return true
  return Math.max(window.screen.height, window.innerHeight || 0) * (window.devicePixelRatio || 1) > BIG_SCREEN_PIXELS
}

/** How often to halve a picture of this GLB (0: as it is). `names`: all of the file's pictures. */
export function halvingsFor(names: readonly string[], name: string, width: number, big: boolean): number {
  const rules = names.includes('face_color') ? COMPANION_RULES : names.includes('body_color') && names.includes('head_color') ? PLAYER_RULES : []
  const rule = rules.find(entry => entry.name.test(name))
  return rule && width >= rule.from ? rule.halve[big ? 1 : 0] : 0
}

/** Width and height of a WebP or PNG from its first bytes (null: something else). */
export function pictureSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!)
  if (view.getUint32(0) === 0x89504e47) return { width: view.getUint32(16), height: view.getUint32(20) }
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null
  const kind = tag(12)
  if (kind === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  if (kind === 'VP8L') {
    const bits = view.getUint32(21, true)
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
  }
  if (kind === 'VP8X') {
    return {
      width: 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)),
      height: 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)),
    }
  }
  return null
}

/** The file's own picture behind a texture that was decoded smaller. */
const fullPictures = new WeakMap<object, Blob>()

/** The same decoding three's ImageBitmapLoader asks for. */
const decode = (blob: Blob, size: ImageBitmapOptions = {}) => createImageBitmap(blob, { premultiplyAlpha: 'none', imageOrientation: 'none', colorSpaceConversion: 'none', ...size })

interface ImageParser extends GLTFParser {
  sourceCache: Record<number, Promise<THREE.Texture> | undefined>
  loadImageSource: (index: number, loader: THREE.Loader) => Promise<THREE.Texture>
}

/** Makes `loader` decode people's pictures at the sizes above. Anything else, and any failure, goes three's own way. */
export function useSeatSizedPictures(loader: GLTFLoader) {
  if (typeof createImageBitmap !== 'function' || typeof window === 'undefined') return
  loader.register(plain => {
    const parser = plain as ImageParser
    const images = (parser.json.images ?? []) as Array<{ name?: string; bufferView?: number; mimeType?: string }>
    const names = images.map(image => image.name ?? '')
    const own = parser.loadImageSource.bind(parser)
    parser.loadImageSource = (index, imageLoader) => {
      const image = images[index]
      if (parser.sourceCache[index] !== undefined || image?.bufferView === undefined || halvingsFor(names, image.name ?? '', Number.MAX_SAFE_INTEGER, onBigScreen()) === 0) return own(index, imageLoader)
      const smaller = parser.getDependency('bufferView', image.bufferView).then(async (buffer: ArrayBuffer) => {
        const size = pictureSize(new Uint8Array(buffer))
        const halvings = size ? halvingsFor(names, image.name ?? '', size.width, onBigScreen()) : 0
        if (!size || halvings === 0) return null
        const blob = new Blob([buffer], { type: image.mimeType })
        const bitmap = await decode(blob, { resizeWidth: size.width >> halvings, resizeHeight: size.height >> halvings, resizeQuality: 'high' })
        const texture = new THREE.Texture(bitmap)
        texture.needsUpdate = true
        texture.userData.mimeType = image.mimeType
        fullPictures.set(texture.source, blob)
        return texture
      }).catch(() => null)
      const request = smaller.then((texture: THREE.Texture | null) => {
        if (texture) return texture
        // (three keeps its own promise under the same index.)
        delete parser.sourceCache[index]
        return own(index, imageLoader)
      })
      parser.sourceCache[index] = request
      return request
    }
    return { name: 'POKER_seat_sized_pictures' }
  })
}

/**
 * `scene`'s materials whose name matches, copied with their full-size pictures. The rest of the
 * scene (and every seat that uses it) keeps the small ones.
 */
export async function withFullMaps(scene: THREE.Object3D, mesh: RegExp, clone: (scene: THREE.Object3D) => THREE.Object3D): Promise<THREE.Object3D> {
  const sources = new Map<THREE.Texture['source'], THREE.Texture['source']>()
  const wanted: Blob[] = []
  const slots = ['map', 'normalMap', 'roughnessMap', 'metalnessMap'] as const
  const each = (root: THREE.Object3D, visit: (owner: THREE.Mesh, material: THREE.MeshStandardMaterial) => void) => root.traverse(object => {
    const owner = object as THREE.Mesh
    if (owner.isMesh && mesh.test(owner.name) && !Array.isArray(owner.material)) visit(owner, owner.material as THREE.MeshStandardMaterial)
  })
  const pending: Promise<void>[] = []
  each(scene, (_, material) => {
    for (const slot of slots) {
      const source = material[slot]?.source
      const blob = source && fullPictures.get(source)
      if (!source || !blob || sources.has(source)) continue
      wanted.push(blob)
      sources.set(source, source)
      pending.push(decode(blob).then(bitmap => { sources.set(source, new THREE.Source(bitmap)) }, () => {}))
    }
  })
  if (wanted.length === 0) return scene
  await Promise.all(pending)
  const copy = clone(scene)
  each(copy, (owner, material) => {
    const own = material.clone()
    for (const slot of slots) {
      const source = own[slot] && sources.get(own[slot]!.source)
      if (!source) continue
      own[slot] = own[slot]!.clone()
      own[slot]!.source = source
      own[slot]!.needsUpdate = true
    }
    owner.material = own
  })
  return copy
}
