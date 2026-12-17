// Converts Microsoft Rocketbox avatars (FBX + TGA, MIT licence) into web-ready
// GLB files for three's GLTFLoader.
//
// usage: node scripts/convert-rocketbox.mjs <sourceDir> [--only Male_Adult_03,...] [--out assets-src/avatars/rocketbox]
// The app serves the optimized copies: run `npm run assets:models` afterwards (scripts/optimize-models.mjs).
//   <sourceDir>/<Name>/<Name>_facial.fbx plus the 2048px TGA maps
//   (*_body_color/_normal/_specular, *_head_color/_normal/_specular, *_opacity_color).
//
// Writes <out>/<kebab-name>.glb and <out>/manifest.json (entries of models not
// converted in this run are kept).
//
// How: three's FBXLoader parses the FBX in node (the source is only ever parsed
// as data), sharp encodes the textures, and the GLB is written by hand so the
// output is fully under control:
//   - the single FBX mesh is split by material into Body / Head / Hair meshes
//     that share one skin; vertices are welded and indexed
//   - the mesh bind matrix (Z-up to Y-up) is baked into the vertices and the
//     whole asset is rescaled from centimetres to metres (vertices, morph
//     deltas, bone translations and inverse bind matrices together, so the
//     skin is unchanged)
//   - all 81 Biped bones keep their names, hierarchy and bind pose
//   - every facial blendshape is kept as a sparse morph target, named in
//     mesh.extras.targetNames (the FBX deformer prefix "blendShape1." is dropped)
//   - materials are glTF metal-rough: sRGB base colour, normal map (green
//     channel convention is measured, flipped to glTF's +Y when needed),
//     roughness = 1 - specular * k packed in a metallicRoughness texture,
//     hair/lashes as alpha MASK + doubleSided
//   - textures are WebP (EXT_texture_webp); no Draco / meshopt / KTX2
//   - the one-frame FBX take, cameras and lights are dropped
//
// Needs `three` and `sharp` (sharp is already in node_modules through next).
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import * as THREE from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const sourceDir = args[0] && !args[0].startsWith('--') ? path.resolve(args[0]) : null
if (!sourceDir) {
  console.error('usage: node scripts/convert-rocketbox.mjs <sourceDir> [--only A,B] [--out dir]')
  process.exit(1)
}
const outDir = path.resolve(repo, flag('out', 'assets-src/avatars/rocketbox'))
const only = flag('only', '')?.split(',').filter(Boolean) ?? []

// --- tunables ---------------------------------------------------------------
const UNIT_SCALE = 0.01 // Rocketbox FBX is in centimetres, glTF is in metres
const TEXTURE_SIZE = { body: 1024, head: 1024, headColor: 2048, hair: 1024 }
const WEBP_QUALITY = { color: 82, headColor: 80, normal: 88, roughness: 80, hair: 86 }
// roughness = clamp(1 - specular * k). The Rocketbox specular maps are dark Phong
// intensity maps (skin ~0.1-0.25, cloth ~0.04, teeth/eyes ~0.5), so k = 2.5 puts
// skin at ~0.4-0.75, cloth at ~0.9 and wet surfaces on the floor value.
const SPECULAR_TO_ROUGHNESS_K = 2.5
const ROUGHNESS_MIN = 0.3
const HAIR_ROUGHNESS = 0.65
const HAIR_ALPHA_CUTOFF = 0.35
// Source units (cm). Deltas below 0.01 mm are exporter float noise: the body and
// hair parts carry thousands of ~1e-4 cm deltas for face shapes that never move
// them. Dropping them leaves those parts without morph targets at all.
const MORPH_EPSILON = 1e-3
const MORPH_PREFIX = /^blendShape\d*\./

// FBXLoader asks a TextureLoader for the textures the FBX references. They are
// not needed (textures are read from the TGAs directly), so hand it inert images.
globalThis.document ??= {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
}

const kebab = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// --- TGA ---------------------------------------------------------------------
/** Uncompressed true-colour TGA (type 2, 24/32 bit) to top-down RGB(A). */
function readTga(file) {
  const buffer = readFileSync(file)
  const idLength = buffer[0]
  const imageType = buffer[2]
  const width = buffer.readUInt16LE(12)
  const height = buffer.readUInt16LE(14)
  const bpp = buffer[16]
  const descriptor = buffer[17]
  if (buffer[1] !== 0 || imageType !== 2 || (bpp !== 24 && bpp !== 32)) {
    throw new Error(`${file}: only uncompressed 24/32-bit TGA is supported (type ${imageType}, ${bpp} bpp)`)
  }
  const channels = bpp / 8
  const topDown = (descriptor & 0x20) !== 0
  const rightToLeft = (descriptor & 0x10) !== 0
  const start = 18 + idLength
  if (buffer.length < start + width * height * channels) throw new Error(`${file}: truncated TGA`)
  const data = Buffer.allocUnsafe(width * height * channels)
  for (let y = 0; y < height; y++) {
    const srcRow = start + (topDown ? y : height - 1 - y) * width * channels
    const dstRow = y * width * channels
    for (let x = 0; x < width; x++) {
      const s = srcRow + (rightToLeft ? width - 1 - x : x) * channels
      const d = dstRow + x * channels
      data[d] = buffer[s + 2]
      data[d + 1] = buffer[s + 1]
      data[d + 2] = buffer[s]
      if (channels === 4) data[d + 3] = buffer[s + 3]
    }
  }
  return { data, width, height, channels }
}

const rawImage = image => sharp(image.data, { raw: { width: image.width, height: image.height, channels: image.channels } })

async function resizedRaw(image, maxSize) {
  const scale = Math.min(1, maxSize / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  if (scale === 1) return image
  const data = await rawImage(image).resize(width, height, { kernel: 'lanczos3' }).raw().toBuffer()
  return { data, width, height, channels: image.channels }
}

/**
 * Which way does the green channel of a tangent-space normal map point?
 * A normal map baked from a surface is a gradient field, so it has ~zero curl
 * under the right convention and a large one under the wrong one. Returns the
 * curl energy for "green up" (OpenGL / glTF) and "green down" (DirectX).
 */
function measureNormalConvention(image) {
  const { data, width, height, channels } = image
  const p = new Float32Array(width * height)
  const q = new Float32Array(width * height)
  for (let i = 0; i < width * height; i++) {
    const nx = data[i * channels] / 127.5 - 1
    const ny = data[i * channels + 1] / 127.5 - 1
    const nz = Math.max(0.2, data[i * channels + 2] / 127.5 - 1)
    p[i] = -nx / nz
    q[i] = -ny / nz
  }
  let openGl = 0
  let directX = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const dpDown = (p[i + width] - p[i - width]) / 2 // d(dh/dx) / d(row), rows grow downward
      const dqRight = (q[i + 1] - q[i - 1]) / 2
      // green up:   dh/d(row) = -q  ->  curl = dpDown + dqRight
      // green down: dh/d(row) = +q  ->  curl = dpDown - dqRight
      openGl += (dpDown + dqRight) ** 2
      directX += (dpDown - dqRight) ** 2
    }
  }
  return { openGl, directX }
}

async function encodeColor(image, size, quality) {
  const resized = await resizedRaw(image, size)
  const bytes = await rawImage(resized).removeAlpha().webp({ quality, effort: 6 }).toBuffer()
  return { bytes, width: resized.width, height: resized.height }
}

async function encodeHair(image, size) {
  const resized = await resizedRaw(image, size)
  // Fully transparent texels are black in the source. Give them the mean hair
  // colour so filtering and mipmaps do not pull a dark fringe onto the strands.
  const data = Buffer.from(resized.data)
  const mean = [0, 0, 0]
  let weight = 0
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]
    if (alpha < 128) continue
    mean[0] += data[i]; mean[1] += data[i + 1]; mean[2] += data[i + 2]
    weight++
  }
  if (weight > 0) {
    const fill = mean.map(value => Math.round(value / weight))
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 8) continue
      data[i] = fill[0]; data[i + 1] = fill[1]; data[i + 2] = fill[2]
    }
  }
  const bytes = await sharp(data, { raw: { width: resized.width, height: resized.height, channels: 4 } })
    .webp({ quality: WEBP_QUALITY.hair, alphaQuality: 100, effort: 6, exact: true })
    .toBuffer()
  return { bytes, width: resized.width, height: resized.height }
}

async function encodeNormal(image, size) {
  // Measure on a 256px copy. At full size the skin-pore / cloth-weave overlay
  // (which is not a true gradient field) dominates and can point either way;
  // at 256px only the sculpted relief is left.
  const probe = await resizedRaw(image, 256)
  const curl = measureNormalConvention(probe)
  const ratio = curl.directX / Math.max(curl.openGl, 1e-9)
  // ratio < 1: the map is consistent as green-down (DirectX) and must be flipped.
  // Inconclusive (within 15%): do not flip. Every Rocketbox map measured so far
  // is green-up (glTF's convention) despite the 3ds Max origin, and a raised
  // jacket button in m004_body_normal confirms it by eye.
  const conclusive = ratio < 0.85 || ratio > 1.18
  const flipGreen = conclusive ? ratio < 1 : false
  const resized = await resizedRaw(image, size)
  const data = Buffer.from(resized.data)
  for (let i = 0; i < resized.width * resized.height; i++) {
    const o = i * resized.channels
    let nx = data[o] / 127.5 - 1
    let ny = data[o + 1] / 127.5 - 1
    let nz = data[o + 2] / 127.5 - 1
    if (flipGreen) ny = -ny
    const length = Math.hypot(nx, ny, nz) || 1
    data[o] = Math.round((nx / length + 1) * 127.5)
    data[o + 1] = Math.round((ny / length + 1) * 127.5)
    data[o + 2] = Math.round((nz / length + 1) * 127.5)
  }
  const bytes = await sharp(data, { raw: { width: resized.width, height: resized.height, channels: resized.channels } })
    .removeAlpha()
    .webp({ quality: WEBP_QUALITY.normal, effort: 6 })
    .toBuffer()
  return {
    bytes,
    width: resized.width,
    height: resized.height,
    greenFlipped: flipGreen,
    greenTest: { directXOverOpenGlCurl: +ratio.toFixed(3), conclusive },
  }
}

/** glTF metallicRoughness texture: G = roughness, B = metallic (0). R is unused (kept white). */
async function encodeRoughness(image, size) {
  const resized = await resizedRaw(image, size)
  const count = resized.width * resized.height
  const data = Buffer.allocUnsafe(count * 3)
  let sum = 0
  for (let i = 0; i < count; i++) {
    const o = i * resized.channels
    const specular = (0.2126 * resized.data[o] + 0.7152 * resized.data[o + 1] + 0.0722 * resized.data[o + 2]) / 255
    const roughness = Math.min(1, Math.max(ROUGHNESS_MIN, 1 - specular * SPECULAR_TO_ROUGHNESS_K))
    sum += roughness
    data[i * 3] = 255
    data[i * 3 + 1] = Math.round(roughness * 255)
    data[i * 3 + 2] = 0
  }
  const bytes = await sharp(data, { raw: { width: resized.width, height: resized.height, channels: 3 } })
    .webp({ quality: WEBP_QUALITY.roughness, effort: 6 })
    .toBuffer()
  return { bytes, width: resized.width, height: resized.height, meanRoughness: +(sum / count).toFixed(3) }
}

// --- GLB writer ----------------------------------------------------------------
class GlbBuilder {
  constructor() {
    this.chunks = []
    this.byteLength = 0
    this.json = {
      asset: { version: '2.0', generator: 'poker scripts/convert-rocketbox.mjs' },
      extensionsUsed: [],
      extensionsRequired: [],
      scene: 0,
      scenes: [{ name: 'Scene', nodes: [] }],
      nodes: [],
      meshes: [],
      skins: [],
      materials: [],
      textures: [],
      images: [],
      samplers: [],
      accessors: [],
      bufferViews: [],
      buffers: [],
    }
  }

  view(bytes, target) {
    const padding = (4 - (this.byteLength % 4)) % 4
    if (padding) {
      this.chunks.push(Buffer.alloc(padding))
      this.byteLength += padding
    }
    const view = { buffer: 0, byteOffset: this.byteLength, byteLength: bytes.byteLength }
    if (target) view.target = target
    this.chunks.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    this.byteLength += bytes.byteLength
    return this.json.bufferViews.push(view) - 1
  }

  accessor(array, type, componentType, { target, minMax = false, normalized = false } = {}) {
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type]
    const accessor = { bufferView: this.view(array, target), componentType, count: array.length / size, type }
    if (normalized) accessor.normalized = true
    if (minMax) Object.assign(accessor, minMaxOf(array, size))
    return this.json.accessors.push(accessor) - 1
  }

  texture(image, name) {
    const view = this.view(image.bytes)
    const source = this.json.images.push({ name, mimeType: 'image/webp', bufferView: view }) - 1
    if (this.json.samplers.length === 0) {
      this.json.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 })
    }
    if (!this.json.extensionsUsed.includes('EXT_texture_webp')) {
      this.json.extensionsUsed.push('EXT_texture_webp')
      this.json.extensionsRequired.push('EXT_texture_webp')
    }
    return this.json.textures.push({ name, sampler: 0, extensions: { EXT_texture_webp: { source } } }) - 1
  }

  build() {
    const json = this.json
    for (const key of Object.keys(json)) {
      if (Array.isArray(json[key]) && json[key].length === 0) delete json[key]
    }
    const pad = (data, byte) => {
      const rest = data.length % 4
      return rest === 0 ? data : Buffer.concat([data, Buffer.alloc(4 - rest, byte)])
    }
    const bin = pad(Buffer.concat(this.chunks), 0)
    json.buffers = [{ byteLength: bin.length }]
    const jsonChunk = pad(Buffer.from(JSON.stringify(json), 'utf8'), 0x20)
    const header = Buffer.alloc(12)
    header.writeUInt32LE(0x46546c67, 0)
    header.writeUInt32LE(2, 4)
    header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + bin.length, 8)
    const jsonHeader = Buffer.alloc(8)
    jsonHeader.writeUInt32LE(jsonChunk.length, 0)
    jsonHeader.writeUInt32LE(0x4e4f534a, 4)
    const binHeader = Buffer.alloc(8)
    binHeader.writeUInt32LE(bin.length, 0)
    binHeader.writeUInt32LE(0x004e4942, 4)
    return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, bin])
  }
}

function minMaxOf(array, size) {
  const min = new Array(size).fill(Infinity)
  const max = new Array(size).fill(-Infinity)
  for (let i = 0; i < array.length; i++) {
    const c = i % size
    if (array[i] < min[c]) min[c] = array[i]
    if (array[i] > max[c]) max[c] = array[i]
  }
  // Accessor bounds must match the stored float32 values exactly.
  return { min: min.map(Math.fround), max: max.map(Math.fround) }
}

// --- geometry ------------------------------------------------------------------
const PART_ORDER = ['body', 'head', 'hair']
const PART_LABEL = { body: 'Body', head: 'Head', hair: 'Hair' }

function partOfMaterial(name) {
  if (/_body$/i.test(name)) return 'body'
  if (/_head$/i.test(name)) return 'head'
  if (/_opacity$/i.test(name)) return 'hair'
  throw new Error(`Unrecognised Rocketbox material "${name}"`)
}

/**
 * Splits the FBX mesh by material and welds each part into an indexed mesh.
 * Vertices only merge when every attribute, including every morph delta, is
 * bit-identical, so nothing is averaged or lost.
 */
function buildParts(mesh) {
  const geometry = mesh.geometry
  if (geometry.index) throw new Error('expected non-indexed FBX geometry')
  if (!geometry.morphTargetsRelative && geometry.morphAttributes.position) {
    throw new Error('expected relative morph targets')
  }
  const position = geometry.attributes.position
  const normal = geometry.attributes.normal
  const uv = geometry.attributes.uv
  const skinIndex = geometry.attributes.skinIndex
  const skinWeight = geometry.attributes.skinWeight
  const morphs = geometry.morphAttributes.position ?? []
  const materials = [].concat(mesh.material)
  const groups = geometry.groups.length
    ? geometry.groups
    : [{ start: 0, count: position.count, materialIndex: 0 }]

  // bindMatrix takes geometry space to the bind-pose world space.
  const bind = mesh.bindMatrix
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(bind)
  const linear = new THREE.Matrix3().setFromMatrix4(bind)

  const stride = 3 + 3 + 2 + 4 + 4 + morphs.length * 3
  const row = new Float32Array(stride)
  const rowBytes = Buffer.from(row.buffer)
  const parts = new Map()

  for (const group of groups) {
    const key = partOfMaterial(materials[group.materialIndex].name)
    let part = parts.get(key)
    if (!part) {
      part = { key, sourceMaterial: materials[group.materialIndex].name, lookup: new Map(), rows: [], indices: [] }
      parts.set(key, part)
    }
    for (let i = group.start; i < group.start + group.count; i++) {
      let o = 0
      row[o++] = position.getX(i); row[o++] = position.getY(i); row[o++] = position.getZ(i)
      row[o++] = normal.getX(i); row[o++] = normal.getY(i); row[o++] = normal.getZ(i)
      row[o++] = uv.getX(i); row[o++] = uv.getY(i)
      // Sort influences by weight and renormalise so the joint data is canonical.
      const influences = [0, 1, 2, 3]
        .map(c => ({ joint: skinIndex.getComponent(i, c), weight: skinWeight.getComponent(i, c) }))
        .filter(entry => entry.weight > 0)
        .sort((a, b) => b.weight - a.weight)
      const total = influences.reduce((sum, entry) => sum + entry.weight, 0)
      if (!(total > 0)) throw new Error(`vertex ${i} has no skin weights`)
      for (let c = 0; c < 4; c++) row[o++] = influences[c]?.joint ?? 0
      for (let c = 0; c < 4; c++) row[o++] = influences[c] ? influences[c].weight / total : 0
      for (const morph of morphs) {
        row[o++] = morph.getX(i); row[o++] = morph.getY(i); row[o++] = morph.getZ(i)
      }
      const hash = rowBytes.toString('latin1')
      let index = part.lookup.get(hash)
      if (index === undefined) {
        index = part.rows.length
        part.lookup.set(hash, index)
        part.rows.push(Float32Array.from(row))
      }
      part.indices.push(index)
    }
  }

  const vector = new THREE.Vector3()
  const result = []
  for (const key of PART_ORDER) {
    const part = parts.get(key)
    if (!part) continue
    const count = part.rows.length
    if (count > 65535) throw new Error(`${key}: ${count} vertices does not fit 16-bit indices`)
    const out = {
      key,
      sourceMaterial: part.sourceMaterial,
      vertexCount: count,
      triangleCount: part.indices.length / 3,
      indices: Uint16Array.from(part.indices),
      positions: new Float32Array(count * 3),
      normals: new Float32Array(count * 3),
      uvs: new Float32Array(count * 2),
      joints: new Uint8Array(count * 4),
      weights: new Float32Array(count * 4),
      morphs: [],
    }
    part.rows.forEach((data, v) => {
      vector.set(data[0], data[1], data[2]).applyMatrix4(bind).multiplyScalar(UNIT_SCALE)
      out.positions.set([vector.x, vector.y, vector.z], v * 3)
      vector.set(data[3], data[4], data[5]).applyMatrix3(normalMatrix).normalize()
      out.normals.set([vector.x, vector.y, vector.z], v * 3)
      // three keeps v pointing up (origin bottom-left); glTF's origin is top-left.
      out.uvs.set([data[6], 1 - data[7]], v * 2)
      for (let c = 0; c < 4; c++) {
        out.joints[v * 4 + c] = data[8 + c]
        out.weights[v * 4 + c] = data[12 + c]
      }
    })
    // A few source vertices have a zero normal (degenerate hair cards). glTF needs
    // unit normals, so rebuild those from the triangles around them.
    const degenerate = new Set()
    for (let v = 0; v < count; v++) {
      if (Math.hypot(out.normals[v * 3], out.normals[v * 3 + 1], out.normals[v * 3 + 2]) < 0.5) degenerate.add(v)
    }
    if (degenerate.size) {
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
      const sums = new Map([...degenerate].map(v => [v, new THREE.Vector3()]))
      for (let t = 0; t < out.indices.length; t += 3) {
        const corners = [out.indices[t], out.indices[t + 1], out.indices[t + 2]]
        if (!corners.some(v => degenerate.has(v))) continue
        a.fromArray(out.positions, corners[0] * 3)
        b.fromArray(out.positions, corners[1] * 3).sub(a)
        c.fromArray(out.positions, corners[2] * 3).sub(a)
        b.cross(c)
        for (const v of corners) sums.get(v)?.add(b)
      }
      for (const [v, sum] of sums) {
        if (sum.lengthSq() === 0) sum.set(0, 1, 0)
        sum.normalize()
        out.normals.set([sum.x, sum.y, sum.z], v * 3)
      }
      out.repairedNormals = degenerate.size
    }
    let anyMorph = false
    for (let m = 0; m < morphs.length; m++) {
      const indices = []
      const values = []
      const base = 16 + m * 3
      part.rows.forEach((data, v) => {
        const x = data[base], y = data[base + 1], z = data[base + 2]
        if (Math.abs(x) + Math.abs(y) + Math.abs(z) <= MORPH_EPSILON) return
        vector.set(x, y, z).applyMatrix3(linear).multiplyScalar(UNIT_SCALE)
        indices.push(v)
        values.push(vector.x, vector.y, vector.z)
      })
      if (indices.length) anyMorph = true
      out.morphs.push({ indices: Uint16Array.from(indices), values: Float32Array.from(values) })
    }
    if (!anyMorph) out.morphs = []
    result.push(out)
  }
  return result
}

// --- conversion ------------------------------------------------------------------
function findTexture(dir, files, suffix) {
  const file = files.find(name => name.toLowerCase().endsWith(`_${suffix}.tga`))
  return file ? path.join(dir, file) : null
}

async function convertModel(name) {
  const dir = path.join(sourceDir, name)
  const files = readdirSync(dir)
  const fbxFile = files.find(file => file.toLowerCase() === `${name.toLowerCase()}_facial.fbx`) ??
    files.find(file => file.toLowerCase().endsWith('.fbx'))
  if (!fbxFile) throw new Error(`${name}: no FBX found`)

  const fbxBytes = readFileSync(path.join(dir, fbxFile))
  const root = new FBXLoader().parse(
    fbxBytes.buffer.slice(fbxBytes.byteOffset, fbxBytes.byteOffset + fbxBytes.byteLength),
    ''
  )
  root.updateMatrixWorld(true)

  const meshes = []
  root.traverse(object => { if (object.isMesh) meshes.push(object) })
  if (meshes.length !== 1 || !meshes[0].isSkinnedMesh) {
    throw new Error(`${name}: expected exactly one skinned mesh, found ${meshes.length}`)
  }
  const mesh = meshes[0]
  const skeleton = mesh.skeleton
  const morphNames = Object.entries(mesh.morphTargetDictionary ?? {})
    .sort((a, b) => a[1] - b[1])
    .map(([key]) => key.replace(MORPH_PREFIX, ''))
  if (new Set(morphNames).size !== morphNames.length) throw new Error(`${name}: duplicate morph target names`)

  const parts = buildParts(mesh)
  const glb = new GlbBuilder()
  const json = glb.json

  // Nodes: every non-mesh object keeps its name, parent, child order and local
  // transform (translations in metres). Cameras and lights are not carried over.
  const nodeIndex = new Map()
  const boneNames = []
  const addNode = object => {
    const node = { name: object.userData.originalName ?? object.name }
    const t = object.position, r = object.quaternion, s = object.scale
    if (t.lengthSq() > 0) node.translation = [t.x * UNIT_SCALE, t.y * UNIT_SCALE, t.z * UNIT_SCALE]
    if (Math.abs(r.w) < 1 - 1e-12) node.rotation = [r.x, r.y, r.z, r.w]
    if (Math.abs(s.x - 1) + Math.abs(s.y - 1) + Math.abs(s.z - 1) > 1e-6) node.scale = [s.x, s.y, s.z]
    const index = json.nodes.push(node) - 1
    nodeIndex.set(object, index)
    if (object.isBone) boneNames.push(node.name)
    const children = object.children
      .filter(child => !child.isMesh && !child.isCamera && !child.isLight)
      .map(addNode)
    if (children.length) node.children = children
    return index
  }
  for (const child of root.children) {
    if (child.isMesh || child.isCamera || child.isLight) continue
    json.scenes[0].nodes.push(addNode(child))
  }

  // Skin: the FBX skeleton's joints in their original order (so the FBX joint
  // indices stay valid), followed by any bone the FBX did not bind (Bip01, the
  // Biped root) so that three still creates it as a THREE.Bone.
  const joints = [...skeleton.bones]
  const inverses = skeleton.boneInverses.map(matrix => matrix.clone())
  root.traverse(object => {
    if (object.isBone && !joints.includes(object)) {
      joints.push(object)
      inverses.push(object.matrixWorld.clone().invert())
    }
  })
  if (joints.length > 255) throw new Error(`${name}: too many joints for 8-bit joint indices`)
  const inverseBind = new Float32Array(joints.length * 16)
  inverses.forEach((matrix, i) => {
    const e = matrix.elements.slice()
    e[12] *= UNIT_SCALE; e[13] *= UNIT_SCALE; e[14] *= UNIT_SCALE
    e[3] = 0; e[7] = 0; e[11] = 0; e[15] = 1
    inverseBind.set(e, i * 16)
  })
  const skeletonRoot = root.children.find(child => child.isBone)
  json.skins.push({
    name: 'Bip01',
    joints: joints.map(bone => nodeIndex.get(bone)),
    inverseBindMatrices: glb.accessor(inverseBind, 'MAT4', 5126),
    ...(skeletonRoot ? { skeleton: nodeIndex.get(skeletonRoot) } : {}),
  })

  // Textures.
  const report = { textures: [], normalGreen: {} }
  const texturePath = suffix => findTexture(dir, files, suffix)
  const addTexture = (image, label, extra = {}) => {
    const index = glb.texture(image, label)
    report.textures.push({ name: label, width: image.width, height: image.height, bytes: image.bytes.length, ...extra })
    return index
  }
  const materialIndex = {}
  for (const part of parts) {
    const key = part.key
    if (key === 'hair') {
      const file = texturePath('opacity_color')
      if (!file) throw new Error(`${name}: opacity material without *_opacity_color.tga`)
      const source = readTga(file)
      if (source.channels !== 4) throw new Error(`${name}: opacity texture has no alpha channel`)
      const image = await encodeHair(source, TEXTURE_SIZE.hair)
      materialIndex[key] = json.materials.push({
        name: 'hair_opacity',
        pbrMetallicRoughness: {
          baseColorTexture: { index: addTexture(image, 'hair_opacity_color') },
          metallicFactor: 0,
          roughnessFactor: HAIR_ROUGHNESS,
        },
        alphaMode: 'MASK',
        alphaCutoff: HAIR_ALPHA_CUTOFF,
        doubleSided: true,
        extras: { source: part.sourceMaterial, role: 'hair, eyelashes and other alpha-tested cards' },
      }) - 1
      continue
    }
    const colorFile = texturePath(`${key}_color`)
    const normalFile = texturePath(`${key}_normal`)
    const specularFile = texturePath(`${key}_specular`)
    if (!colorFile || !normalFile || !specularFile) throw new Error(`${name}: missing ${key} textures`)
    const color = await encodeColor(
      readTga(colorFile),
      key === 'head' ? TEXTURE_SIZE.headColor : TEXTURE_SIZE[key],
      key === 'head' ? WEBP_QUALITY.headColor : WEBP_QUALITY.color
    )
    const normal = await encodeNormal(readTga(normalFile), TEXTURE_SIZE[key])
    const roughness = await encodeRoughness(readTga(specularFile), TEXTURE_SIZE[key])
    report.normalGreen[key] = { flipped: normal.greenFlipped, ...normal.greenTest }
    materialIndex[key] = json.materials.push({
      name: key,
      pbrMetallicRoughness: {
        baseColorTexture: { index: addTexture(color, `${key}_color`) },
        metallicFactor: 0,
        roughnessFactor: 1,
        metallicRoughnessTexture: {
          index: addTexture(roughness, `${key}_roughness`, { meanRoughness: roughness.meanRoughness }),
        },
      },
      normalTexture: { index: addTexture(normal, `${key}_normal`, { greenFlipped: normal.greenFlipped }) },
      extras: { source: part.sourceMaterial },
    }) - 1
  }

  // Meshes.
  const bounds = new THREE.Box3()
  const meshReport = []
  for (const part of parts) {
    const attributes = {
      POSITION: glb.accessor(part.positions, 'VEC3', 5126, { target: 34962, minMax: true }),
      NORMAL: glb.accessor(part.normals, 'VEC3', 5126, { target: 34962 }),
      TEXCOORD_0: glb.accessor(part.uvs, 'VEC2', 5126, { target: 34962 }),
      JOINTS_0: glb.accessor(part.joints, 'VEC4', 5121, { target: 34962 }),
      WEIGHTS_0: glb.accessor(part.weights, 'VEC4', 5126, { target: 34962 }),
    }
    bounds.union(new THREE.Box3().setFromArray(part.positions))
    const primitive = {
      attributes,
      indices: glb.accessor(part.indices, 'SCALAR', 5123, { target: 34963 }),
      material: materialIndex[part.key],
      mode: 4,
    }
    const meshDef = { name: PART_LABEL[part.key], primitives: [primitive] }
    if (part.morphs.length) {
      // All sparse indices in one buffer view and all sparse values in another.
      const indexOffsets = []
      const valueOffsets = []
      let indexBytes = 0
      let valueBytes = 0
      for (const morph of part.morphs) {
        indexOffsets.push(indexBytes)
        valueOffsets.push(valueBytes)
        indexBytes += morph.indices.byteLength
        valueBytes += morph.values.byteLength
      }
      const allIndices = new Uint16Array(indexBytes / 2)
      const allValues = new Float32Array(valueBytes / 4)
      part.morphs.forEach((morph, m) => {
        allIndices.set(morph.indices, indexOffsets[m] / 2)
        allValues.set(morph.values, valueOffsets[m] / 4)
      })
      const indexView = allIndices.length ? glb.view(allIndices) : -1
      const valueView = allValues.length ? glb.view(allValues) : -1
      primitive.targets = part.morphs.map((morph, m) => {
        const accessor = { componentType: 5126, count: part.vertexCount, type: 'VEC3' }
        if (morph.indices.length === 0) {
          // No buffer view and no sparse block means "all zeros".
          accessor.min = [0, 0, 0]
          accessor.max = [0, 0, 0]
        } else {
          const range = minMaxOf(morph.values, 3)
          const zeroIncluded = morph.indices.length < part.vertexCount
          accessor.min = zeroIncluded ? range.min.map(v => Math.min(v, 0)) : range.min
          accessor.max = zeroIncluded ? range.max.map(v => Math.max(v, 0)) : range.max
          accessor.sparse = {
            count: morph.indices.length,
            indices: { bufferView: indexView, byteOffset: indexOffsets[m], componentType: 5123 },
            values: { bufferView: valueView, byteOffset: valueOffsets[m] },
          }
        }
        return { POSITION: json.accessors.push(accessor) - 1 }
      })
      meshDef.weights = part.morphs.map(() => 0)
      meshDef.extras = { targetNames: morphNames }
    }
    const meshIndex = json.meshes.push(meshDef) - 1
    json.scenes[0].nodes.push(json.nodes.push({ name: PART_LABEL[part.key], mesh: meshIndex, skin: 0 }) - 1)
    meshReport.push({
      name: PART_LABEL[part.key],
      material: json.materials[materialIndex[part.key]].name,
      vertices: part.vertexCount,
      triangles: part.triangleCount,
      morphTargets: part.morphs.length,
      morphTargetsWithData: part.morphs.filter(morph => morph.indices.length > 0).length,
    })
  }

  json.asset.copyright = 'Copyright (c) Microsoft Corporation. Microsoft Rocketbox avatar library, MIT License.'
  json.asset.extras = { source: `Microsoft Rocketbox ${name}`, license: 'MIT', units: 'metres' }

  const bytes = glb.build()
  const file = `${kebab(name)}.glb`
  writeFileSync(path.join(outDir, file), bytes)

  const size = bounds.getSize(new THREE.Vector3())
  const round = value => +value.toFixed(4)
  const worldOf = boneName => {
    const bone = joints.find(joint => (joint.userData.originalName ?? joint.name) === boneName)
    return bone ? bone.getWorldPosition(new THREE.Vector3()).multiplyScalar(UNIT_SCALE).toArray().map(round) : null
  }
  return {
    name,
    file,
    bytes: bytes.length,
    units: 'metres',
    upAxis: '+Y',
    forwardAxis: '+Z',
    rootTransform: 'identity (scene root and mesh nodes); feet at y=0, centred on x=0',
    pose: 'A-pose (bind pose)',
    height: round(bounds.max.y),
    bounds: { min: bounds.min.toArray().map(round), max: bounds.max.toArray().map(round), size: size.toArray().map(round) },
    landmarks: {
      hips: worldOf('Bip01 Pelvis'),
      head: worldOf('Bip01 Head'),
      leftEye: worldOf('Bip01 LEye'),
      leftHand: worldOf('Bip01 L Hand'),
      leftToe: worldOf('Bip01 L Toe0'),
    },
    triangles: meshReport.reduce((sum, entry) => sum + entry.triangles, 0),
    vertices: meshReport.reduce((sum, entry) => sum + entry.vertices, 0),
    meshes: meshReport,
    materials: json.materials.map(material => ({
      name: material.name,
      source: material.extras.source,
      alphaMode: material.alphaMode ?? 'OPAQUE',
      doubleSided: material.doubleSided === true,
    })),
    textures: report.textures,
    normalGreen: report.normalGreen,
    boneCount: boneNames.length,
    bones: boneNames,
    morphTargetCount: morphNames.length,
    morphTargets: Object.fromEntries(meshReport.map(entry => [entry.name, entry.morphTargets ? morphNames : []])),
  }
}

// --- main --------------------------------------------------------------------------
const names = readdirSync(sourceDir)
  .filter(entry => statSync(path.join(sourceDir, entry)).isDirectory())
  .filter(entry => only.length === 0 || only.includes(entry))
  .sort()
if (names.length === 0) {
  console.error(`No avatar folders found in ${sourceDir}`)
  process.exit(1)
}
mkdirSync(outDir, { recursive: true })

const manifestPath = path.join(outDir, 'manifest.json')
const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { models: [] }
const models = new Map((previous.models ?? []).map(model => [model.name, model]))

for (const name of names) {
  const started = Date.now()
  const model = await convertModel(name)
  models.set(name, model)
  console.log(
    `${model.file}  ${(model.bytes / 1048576).toFixed(2)} MB  ${model.triangles} tris  ${model.vertices} verts  ` +
    `${model.boneCount} bones  ${model.morphTargetCount} morphs  height ${model.height} m  ` +
    `green flip ${JSON.stringify(Object.fromEntries(Object.entries(model.normalGreen).map(([k, v]) => [k, `${v.flipped} (${v.directXOverOpenGlCurl})`])))}  ` +
    `${((Date.now() - started) / 1000).toFixed(1)}s`
  )
}

const manifest = {
  source: 'Microsoft Rocketbox avatar library (https://github.com/microsoft/Microsoft-Rocketbox), MIT License',
  generator: 'scripts/convert-rocketbox.mjs',
  conventions: {
    units: 'metres',
    upAxis: '+Y',
    forwardAxis: '+Z',
    boneNames: 'Stored as the original 3ds Max Biped names ("Bip01 L Hand"). three\'s GLTFLoader replaces spaces with underscores, so at runtime the bone is "Bip01_L_Hand".',
    morphTargets: 'mesh.extras.targetNames, exposed by three as morphTargetDictionary. The FBX deformer prefix "blendShape1." is removed.',
    roughness: `metallicRoughness texture G = clamp(1 - specular * ${SPECULAR_TO_ROUGHNESS_K}, ${ROUGHNESS_MIN}, 1), metallic 0`,
    hair: `alphaMode MASK, alphaCutoff ${HAIR_ALPHA_CUTOFF}, doubleSided`,
    loader: 'Plain three GLTFLoader. Requires EXT_texture_webp (built in). No Draco, meshopt or KTX2.',
  },
  models: [...models.values()].sort((a, b) => a.name.localeCompare(b.name)),
}
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
console.log(`manifest: ${path.relative(repo, manifestPath)} (${manifest.models.length} models)`)
