import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { useSeatSizedPictures } from './glbImageSizes'

/**
 * The one way the app (and its tests) read a GLB.
 *
 * The realistic people are served meshopt-compressed with normals and UVs
 * stored as 16-bit integers (scripts/optimize-models.mjs). The
 * decoder is the small wasm that ships inside three, so nothing extra is
 * fetched. After decoding, every integer attribute is turned back into plain
 * floats: the rig adapter, the first-person hands and the jewellery read
 * `attribute.array` directly and expect real values there.
 */
export function createGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader()
  loader.setMeshoptDecoder(MeshoptDecoder)
  useSeatSizedPictures(loader)
  return loader
}

/** Loads a GLB with `loader` and hands it back with float attributes (see above). */
export async function loadGltf(loader: GLTFLoader, url: string): Promise<GLTF> {
  const gltf = await loader.loadAsync(url)
  restoreFloatAttributes(gltf.scene)
  return gltf
}

/** Parses GLB bytes (tests and tools) and hands the result back with float attributes. */
export async function parseGltf(data: ArrayBuffer): Promise<GLTF> {
  const gltf = await new Promise<GLTF>((resolve, reject) => createGltfLoader().parse(data, '', resolve, reject))
  restoreFloatAttributes(gltf.scene)
  return gltf
}

function toFloat(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const { itemSize, count } = attribute
  const values = new Float32Array(count * itemSize)
  // (Two- and three-part values are padded to four bytes, so most of them come interleaved.)
  const interleaved = 'isInterleavedBufferAttribute' in attribute ? attribute as THREE.InterleavedBufferAttribute : null
  const source = attribute.array
  const stride = interleaved ? interleaved.data.stride : itemSize
  const offset = interleaved ? interleaved.offset : 0
  if (attribute.normalized && source.length >= offset + (count - 1) * stride + itemSize && (source instanceof Int16Array || source instanceof Uint16Array || source instanceof Int8Array || source instanceof Uint8Array)) {
    // The same arithmetic as three's denormalize (what getComponent does), without a call per value.
    const signed = source instanceof Int16Array || source instanceof Int8Array
    const scale = source instanceof Int16Array ? 32767 : source instanceof Uint16Array ? 65535 : source instanceof Int8Array ? 127 : 255
    const floor = signed ? -1 : 0
    for (let index = 0, from = offset; index < values.length; index += itemSize, from += stride) {
      for (let component = 0; component < itemSize; component += 1) values[index + component] = Math.max(source[from + component]! / scale, floor)
    }
    const restored = new THREE.BufferAttribute(values, itemSize)
    restored.name = attribute.name
    return restored
  }
  // getComponent applies the normalisation (65535 -> 1, 32767 -> 1).
  for (let index = 0; index < count; index += 1) {
    for (let component = 0; component < itemSize; component += 1) {
      values[index * itemSize + component] = attribute.getComponent(index, component)
    }
  }
  const restored = new THREE.BufferAttribute(values, itemSize)
  restored.name = attribute.name
  return restored
}

/**
 * Replaces every normalised integer vertex attribute (and morph attribute)
 * under `root` with a Float32 copy of the values it stands for. Joint indices
 * are integers that are not normalised and stay as they are.
 */
export function restoreFloatAttributes(root: THREE.Object3D | null | undefined): void {
  if (!root?.traverse) return
  const seen = new Set<THREE.BufferGeometry>()
  root.traverse(object => {
    const geometry = (object as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
    if (!geometry?.attributes || seen.has(geometry)) return
    seen.add(geometry)
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      if (attribute.normalized) geometry.setAttribute(name, toFloat(attribute))
    }
    for (const list of Object.values(geometry.morphAttributes ?? {})) {
      list.forEach((attribute, index) => {
        if (attribute.normalized) list[index] = toFloat(attribute)
      })
    }
  })
}
