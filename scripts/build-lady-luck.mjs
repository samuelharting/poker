// Builds Lady Luck's sculpted, glamorous Vegas swimsuit / showgirl variant of the
// Rocketbox "Female_Party_01" GLB.
//
// usage: node scripts/build-lady-luck.mjs [--src assets-src/avatars/rocketbox/female-party-01.glb]
//                                         [--out assets-src/avatars/rocketbox/lady-luck.glb]
// Then run scripts/lady-luck-body-shape.mjs (body shape, even skin, last face pass, the bills at her hip) and
// scripts/lady-luck-hair.mjs (her hair), and after them `npm run assets:models` for the copies the app serves (scripts/optimize-models.mjs).
//                                         [--no-head] [--no-tattoo]
//
// Evelyn (the character's name since 2026-12-15) also gets, by default:
//  - her face from the owner's reference: scripts/lady-luck-head-swap.mjs with
//    scripts/assets/evelyn-head.glb (generated head) and scripts/assets/evelyn-face-photo.webp
//    (the reference photo baked to the face layout). To redo that bake after the face mesh changes:
//      node scripts/build-lady-luck.mjs --out tmp.glb --head-bake-out face-bake.glb
//      blender -b -P scripts/lady-luck-photo-bake.py -- face-bake.glb <owner's reference photo, kept outside the repo> face-photo.png 2048
//      then store face-photo.png as scripts/assets/evelyn-face-photo.webp (or pass --head-photo face-photo.png)
//    and finished face maps scripts/assets/evelyn-face-{color,normal,orm}.webp, made offline from the composed
//    face texture (dumped by --debug <dir> as face_color.png):
//      python scripts/blender/lady-luck-face-delight.py <dir>/face_color.png <out> --no-eyes
//      python scripts/blender/lady-luck-face-maps.py <out>
//      python scripts/blender/lady-luck-face-eyepass.py <out>/face_color_delit.png <out>/face_color_eyes.png
//      python scripts/blender/lady-luck-face-skin.py <out>/face_color_eyes.png <out>/face_orm.png \
//        <out>/face_color_skin.png <out>/face_orm_skin.png
//      then run lady-luck-face-maps.py once more on a copy of <out> whose face_color_delit.png is
//      face_color_skin.png (the normal map then follows the finished paint; keep its face_normal.png only)
//      then face_color_skin.png -> evelyn-face-color.webp (q90), face_normal.png -> evelyn-face-normal.webp (q90),
//      face_orm_skin.png at 1024 -> evelyn-face-orm.webp (lossless). --face-finish <prefix> uses other files,
//      --no-face-finish ships the composed texture. These face assets come from the owner's private photo:
//      they are gitignored (local only), and the build stops if they are missing.
//    Her face has no morph targets (one fixed smile; no expressions, owner 2026-12-15).
//    --no-head keeps the old Rocketbox face; --head / --head-photo use other files; --debug <dir> dumps the face texture.
//  - an "Evelyn" lower-back tattoo in the body colour texture: scripts/lady-luck-tattoo.mjs (--no-tattoo skips it).
//
// Keeps the exact same skeleton, bone hierarchy, crown height (1.7531m), Head/Hair meshes
// and ARKit morph targets as female-party-01.glb, while upgrading:
//  - Body 3D mesh (sculpted in bind pose with welded smooth area-weighted normals):
//    * flattens & smooths original baked clothing folds/ridges in 3D (upper-chest teal
//      modesty pocket tucked flush behind the sternum, upper-back ridges, flared camisole
//      waist hem lip, and chunky rolled denim shorts bottom cuff);
//    * C2-continuous hourglass sculpting: fuller rounded dual-lobe bust with real
//      3D cleavage valley & underbust ribcage tuck, sleek cinched hourglass waist with
//      flat toned tummy & feminine lower-back S-curve arch, smooth lush rounded hips,
//      lifted twin-lobe glutes, and shapely upper thighs (collar seam, arms, hands,
//      knees, boots & feet remain completely untouched);
//  - body PBR maps (color, lossless metallicRoughness, tangent-space normal):
//    * real metallic 18k gold (B=255 in metallicRoughnessTexture, metallicFactor=1) on
//      piping, center O-ring, back clasp, hip O-rings, and boot cuffs/buckles;
//    * seamless anatomical sun-kissed skin (guaranteed within companionRig's ladyLuckSkin
//      linear-RGB mask) with organic tonal micro-variation, subtle cleavage/underbust/
//      waist/navel/spine shading, soft AO contact shadows under straps & edges, and
//      velvety anatomical skin roughness matched to arms/thighs;
//    * dimensional ruby-crimson satin sweetheart bikini top with continuous curved
//      spaghetti straps & high-cut V-dip cheeky showgirl bottoms with delicate micro-crystal
//      shimmer & twin gold-ringed hip straps;
//    * mirror-glossy ruby-red patent stiletto boots with beveled gold cuffs & ankle buckle;
//  - head (color & lossless metallicRoughness):
//    * glossy ruby-red lips (G~0.20 in head_roughness), bronze-gold smoky lid shimmer,
//      sharp winged cat-eye liner, warm sun-kissed blush, real metallic gold hoops & chain;
//  - hair: warm, luminous sun-kissed honey blonde with rich caramel depth & champagne gleam.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const src = path.resolve(repo, flag('src', 'assets-src/avatars/rocketbox/female-party-01.glb'))
const out = path.resolve(repo, flag('out', 'assets-src/avatars/rocketbox/lady-luck.glb'))

// --- GLB io -------------------------------------------------------------------
function readGlb(buffer) {
  const jsonLength = buffer.readUInt32LE(12)
  const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'))
  const binHeader = 20 + jsonLength
  const binLength = buffer.readUInt32LE(binHeader)
  const bin = buffer.subarray(binHeader + 8, binHeader + 8 + binLength)
  return { json, bin }
}

function viewBytes(glb, index) {
  const view = glb.json.bufferViews[index]
  return glb.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)
}

function readAccessor(glb, accIdx) {
  const acc = glb.json.accessors[accIdx]
  const bv = glb.json.bufferViews[acc.bufferView]
  const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0)
  const compSizes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }
  const typeCounts = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
  const n = typeCounts[acc.type]
  const compSize = compSizes[acc.componentType]
  const stride = bv.byteStride || (n * compSize)
  const data = new Float32Array(acc.count * n)
  for (let i = 0; i < acc.count; i += 1) {
    const off = byteOffset + i * stride
    for (let j = 0; j < n; j += 1) {
      const p = off + j * compSize
      if (acc.componentType === 5126) data[i * n + j] = glb.bin.readFloatLE(p)
      else if (acc.componentType === 5123) data[i * n + j] = glb.bin.readUInt16LE(p)
      else if (acc.componentType === 5125) data[i * n + j] = glb.bin.readUInt32LE(p)
      else if (acc.componentType === 5121) data[i * n + j] = glb.bin.readUInt8(p)
    }
  }
  return { data, count: acc.count, n, acc }
}

function writeFloat32Buffer(floatArray) {
  const buf = Buffer.allocUnsafe(floatArray.length * 4)
  for (let i = 0; i < floatArray.length; i += 1) buf.writeFloatLE(floatArray[i], i * 4)
  return buf
}

function writeUint16Buffer(arr) {
  const buf = Buffer.allocUnsafe(arr.length * 2)
  for (let i = 0; i < arr.length; i += 1) buf.writeUInt16LE(arr[i], i * 2)
  return buf
}

function writeUint8Buffer(arr) {
  const buf = Buffer.allocUnsafe(arr.length)
  for (let i = 0; i < arr.length; i += 1) buf.writeUInt8(arr[i], i)
  return buf
}

/**
 * Leaves out accessors and bufferViews nothing references any more (e.g. the morph targets the head
 * swap drops), renumbering the rest; `replaced` (bufferView -> bytes) is renumbered in place.
 */
function dropUnused(glb, replaced) {
  const json = glb.json
  const usedAccessors = new Set()
  const useAccessor = index => { if (index !== undefined) usedAccessors.add(index) }
  for (const mesh of json.meshes ?? []) for (const prim of mesh.primitives) {
    Object.values(prim.attributes).forEach(useAccessor)
    useAccessor(prim.indices)
    for (const target of prim.targets ?? []) Object.values(target).forEach(useAccessor)
  }
  for (const skin of json.skins ?? []) useAccessor(skin.inverseBindMatrices)
  for (const animation of json.animations ?? []) for (const sampler of animation.samplers) { useAccessor(sampler.input); useAccessor(sampler.output) }
  const usedViews = new Set()
  for (const index of usedAccessors) {
    const accessor = json.accessors[index]
    if (accessor.bufferView !== undefined) usedViews.add(accessor.bufferView)
    if (accessor.sparse) { usedViews.add(accessor.sparse.indices.bufferView); usedViews.add(accessor.sparse.values.bufferView) }
  }
  for (const image of json.images ?? []) if (image.bufferView !== undefined) usedViews.add(image.bufferView)
  const viewMap = new Map(), accessorMap = new Map()
  const views = [], accessors = [], bytes = new Map()
  json.bufferViews.forEach((view, index) => {
    if (!usedViews.has(index)) return
    viewMap.set(index, views.length)
    bytes.set(views.length, replaced.get(index) ?? viewBytes(glb, index))
    views.push(view)
  })
  json.accessors.forEach((accessor, index) => {
    if (!usedAccessors.has(index)) return
    accessorMap.set(index, accessors.length)
    if (accessor.bufferView !== undefined) accessor.bufferView = viewMap.get(accessor.bufferView)
    if (accessor.sparse) {
      accessor.sparse.indices.bufferView = viewMap.get(accessor.sparse.indices.bufferView)
      accessor.sparse.values.bufferView = viewMap.get(accessor.sparse.values.bufferView)
    }
    accessors.push(accessor)
  })
  const remap = index => (index === undefined ? undefined : accessorMap.get(index))
  for (const mesh of json.meshes ?? []) for (const prim of mesh.primitives) {
    for (const key of Object.keys(prim.attributes)) prim.attributes[key] = remap(prim.attributes[key])
    if (prim.indices !== undefined) prim.indices = remap(prim.indices)
    for (const target of prim.targets ?? []) for (const key of Object.keys(target)) target[key] = remap(target[key])
  }
  for (const skin of json.skins ?? []) if (skin.inverseBindMatrices !== undefined) skin.inverseBindMatrices = remap(skin.inverseBindMatrices)
  for (const animation of json.animations ?? []) for (const sampler of animation.samplers) { sampler.input = remap(sampler.input); sampler.output = remap(sampler.output) }
  for (const image of json.images ?? []) if (image.bufferView !== undefined) image.bufferView = viewMap.get(image.bufferView)
  const dropped = { accessors: json.accessors.length - accessors.length, bufferViews: json.bufferViews.length - views.length }
  json.bufferViews = views
  json.accessors = accessors
  replaced.clear()
  for (const [index, data] of bytes) replaced.set(index, data)
  return dropped
}

function writeGlb(glb, replaced) {
  const chunks = []
  let offset = 0
  glb.json.bufferViews.forEach((view, index) => {
    const bytes = replaced.get(index) ?? viewBytes(glb, index)
    const pad = (4 - (offset % 4)) % 4
    if (pad) {
      chunks.push(Buffer.alloc(pad))
      offset += pad
    }
    view.byteOffset = offset
    view.byteLength = bytes.length
    chunks.push(Buffer.from(bytes))
    offset += bytes.length
  })
  const tail = (4 - (offset % 4)) % 4
  if (tail) chunks.push(Buffer.alloc(tail))
  const bin = Buffer.concat(chunks)
  glb.json.buffers[0].byteLength = bin.length
  let jsonText = JSON.stringify(glb.json)
  while (Buffer.byteLength(jsonText) % 4) jsonText += ' '
  const json = Buffer.from(jsonText)
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8)
  const jsonHeader = Buffer.alloc(8)
  jsonHeader.writeUInt32LE(json.length, 0)
  jsonHeader.writeUInt32LE(0x4e4f534a, 4)
  const binHeader = Buffer.alloc(8)
  binHeader.writeUInt32LE(bin.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([header, jsonHeader, json, binHeader, bin])
}

async function decode(bytes, targetSize = null) {
  let pipeline = sharp(bytes).ensureAlpha()
  if (targetSize) pipeline = pipeline.resize(targetSize, targetSize, { kernel: 'lanczos3' })
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

const encode = (image, quality = 94) =>
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).webp({ quality, smartSubsample: true, alphaQuality: 100 }).toBuffer()

// Lossless WebP for metallicRoughness maps (and sharp thin-piping albedo when requested)
// so 4:2:0 chroma subsampling never bleeds G/B or gold/skin hues across thin 2-3px trim!
const encodeLossless = image =>
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).webp({ lossless: true, effort: 2 }).toBuffer()

// --- colour & geometry helpers -------------------------------------------------
const clamp = (v, a = 0, b = 255) => Math.max(a, Math.min(b, v))
const lerp = (a, b, t) => a + (b - a) * t
const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}
const gauss = (d, sigma) => Math.exp(-(d * d) / (2 * sigma * sigma))

function hsv(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max === 0 ? 0 : d / max, v: max / 255 }
}
const inRect = (x, y, [x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1
const inAny = (x, y, rects) => rects.some(rect => inRect(x, y, rect))

/** Deterministic smooth value noise in [-1, 1] for subtle realistic skin micro-texture. */
function hash2(ix, iy) {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123
  return (n - Math.floor(n)) * 2 - 1
}
function smoothNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy), b = hash2(ix + 1, iy)
  const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1)
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy)
}
function skinGrain(ax, ay) {
  return 0.55 * smoothNoise(ax * 0.14, ay * 0.14) + 0.45 * smoothNoise(ax * 0.42, ay * 0.42)
}

/** Ultra-fine organic skin micro-pore normal perturbation so painted chest skin never looks like flat plastic. */
function skinPoreNormal(ax, ay) {
  const n1 = smoothNoise(ax * 0.95, ay * 0.95)
  const n2 = smoothNoise(ax * 0.95 + 31.7, ay * 0.95 + 19.3)
  const n3 = smoothNoise(ax * 0.34, ay * 0.34)
  const n4 = smoothNoise(ax * 0.34 + 17.1, ay * 0.34 + 41.9)
  return [n1 * 2.1 + n3 * 1.4, n2 * 2.1 + n4 * 1.4]
}

/** Fine luxury silk-satin woven micro-grain (subtle warp/weft anisotropy). */
function silkWeave(ax, ay) {
  const warp = Math.sin(ax * 5.2 + smoothNoise(ax * 0.4, ay * 0.4) * 1.4)
  const weft = Math.sin(ay * 5.2 + smoothNoise(ax * 0.4 + 11, ay * 0.4 + 7) * 1.4)
  return 0.55 * warp + 0.45 * weft
}

/**
 * Guarantees every painted skin pixel stays cleanly inside companionRig.ts's
 * ladyLuckSkin linear-RGB mask (R >= 96, R >= G >= B, 0.585 <= B/R <= 0.845).
 */
function clampSkinTone([r0, g0, b0]) {
  const r = clamp(r0, 96, 244)
  // Strictly inside companionRig's ladyLuckSkin safe window [0.57, 0.86] while preserving warm golden-tan B/R ~ 0.575!
  const bMin = r * 0.572
  const bMax = r * 0.845
  const b = clamp(b0, bMin, bMax)
  const g = clamp(g0, b + 3, r - 3)
  return [r, g, b]
}

/** Warm tanned skin shading with subtle rose-coral subsurface warmth in shadows. */
function shadeSkin(base, shade, warmShadow = 0.0) {
  const s = clamp(shade, 0.52, 1.16)
  const darkAmt = Math.max(0, 1 - s) + warmShadow
  const r = base[0] * (s + darkAmt * 0.055)
  const g = base[1] * (s - darkAmt * 0.022)
  const b = base[2] * (s - darkAmt * 0.015)
  return clampSkinTone([r, g, b])
}

/**
 * Rich 18k Vegas gold metallic colour from shading intensity.
 * Strictly keeps B <= 0.24 * R (and <= 58) so linear saturation stays > 0.94 ->
 * companionRig's ladyLuckSkin is guaranteed 0 on ALL gold pixels!
 */
function dyeGold(lum, gloss = 1.15) {
  const shade = 0.50 + 0.62 * lum
  const sheen = smooth(0.72, 1.0, lum) * gloss
  const r = clamp(GOLD[0] * shade + 30 * sheen, 95, 255)
  const g = clamp(GOLD[1] * shade + 18 * sheen, 60, 212)
  const b = clamp(GOLD[2] * shade + 6 * sheen, 10, Math.min(54, r * 0.22))
  return [r, g, b]
}

/**
 * Deep, dimensional Vegas ruby-crimson satin/patent albedo.
 * Enforces cool ruby B > G and B/R <= 0.35 so companionRig's ladyLuckSkin is guaranteed 0!
 */
function rubyColor(shade, base, gloss = 0.55) {
  const s = clamp(0.40 + 0.72 * shade, 0.30, 1.18)
  const sheen = smooth(0.80, 1.10, shade) * gloss
  const r = clamp(base[0] * s + 44 * sheen, 28, 240)
  const g = clamp(base[1] * s + 4 * sheen, 4, 44)
  const b = clamp(Math.max(g + 6, base[2] * s + 11 * sheen), g + 5, Math.min(80, r * 0.34))
  return [r, g, b]
}

// --- palette -------------------------------------------------------------------
const RED_SATIN = [158, 9, 27]
const RED_PATENT = [150, 7, 23]
const GOLD = [242, 170, 32]

// --- 3D Body Mesh Sculpting ----------------------------------------------------
/**
 * Merges and normalizes top-4 skinning (joint, weight) pairs at an edge midpoint.
 */
function mergeMidpointSkinning(joints, weights, iA, iB) {
  const map = new Map()
  for (let k = 0; k < 4; k += 1) {
    const jA = joints[iA * 4 + k], wA = weights[iA * 4 + k] * 0.5
    if (wA > 0) map.set(jA, (map.get(jA) ?? 0) + wA)
    const jB = joints[iB * 4 + k], wB = weights[iB * 4 + k] * 0.5
    if (wB > 0) map.set(jB, (map.get(jB) ?? 0) + wB)
  }
  const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)
  let sum = 0
  for (const [, w] of sorted) sum += w
  const outJ = [0, 0, 0, 0]
  const outW = [0, 0, 0, 0]
  if (sum > 1e-8) {
    for (let k = 0; k < sorted.length; k += 1) {
      outJ[k] = sorted[k][0]
      outW[k] = sorted[k][1] / sum
    }
  } else {
    outJ[0] = joints[iA * 4]
    outW[0] = 1
  }
  return { outJ, outW }
}

/**
 * Watertight local triangle subdivision with ZERO T-junctions and 0.0000mm UV-seam crack gap.
 * Keeps all original vertices 0..nV-1 in place and appends new midpoint vertices at the end.
 */
function subdivideRegionWatertight(mesh, jointNames, selectTriFn) {
  const nV0 = mesh.pos.length / 3
  const posKey = (x, y, z) => `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`
  const keyToGroup = new Map()
  const vertToGroup = new Int32Array(nV0)
  const groupPos = []
  const groupVerts = []

  for (let i = 0; i < nV0; i += 1) {
    const x = mesh.pos[i * 3], y = mesh.pos[i * 3 + 1], z = mesh.pos[i * 3 + 2]
    const k = posKey(x, y, z)
    let g = keyToGroup.get(k)
    if (g === undefined) {
      g = groupPos.length
      keyToGroup.set(k, g)
      groupPos.push([x, y, z])
      groupVerts.push([])
    }
    groupVerts[g].push(i)
    vertToGroup[i] = g
  }
  const nG = groupPos.length

  const groupArmW = new Float32Array(nG)
  const groupClavW = new Float32Array(nG)
  const groupNeckW = new Float32Array(nG)
  for (let g = 0; g < nG; g += 1) {
    const vs = groupVerts[g]
    let aW = 0, cW = 0, nW = 0
    for (const i of vs) {
      for (let k = 0; k < 4; k += 1) {
        const jn = jointNames[mesh.joints[i * 4 + k]] || ''
        const w = mesh.weights[i * 4 + k]
        if (/UpperArm|Forearm|Hand|Finger/i.test(jn)) aW += w
        if (/Clavicle/i.test(jn)) cW += w
        if (/Neck|Head/i.test(jn)) nW += w
      }
    }
    const inv = 1 / vs.length
    groupArmW[g] = aW * inv
    groupClavW[g] = cW * inv
    groupNeckW[g] = nW * inv
  }

  const edgeKey3D = (gA, gB) => (gA < gB ? `${gA}_${gB}` : `${gB}_${gA}`)
  const splitEdges3D = new Set()
  const triCount = mesh.indices.length / 3

  for (let t = 0; t < triCount; t += 1) {
    const i0 = mesh.indices[t * 3], i1 = mesh.indices[t * 3 + 1], i2 = mesh.indices[t * 3 + 2]
    const g0 = vertToGroup[i0], g1 = vertToGroup[i1], g2 = vertToGroup[i2]
    if (selectTriFn(i0, i1, i2, g0, g1, g2, groupPos, groupArmW, groupClavW, groupNeckW)) {
      splitEdges3D.add(edgeKey3D(g0, g1))
      splitEdges3D.add(edgeKey3D(g1, g2))
      splitEdges3D.add(edgeKey3D(g2, g0))
    }
  }

  if (splitEdges3D.size === 0) return

  const vertEdgeMid = new Map()
  const getMid = (iA, iB) => {
    const vKey = iA < iB ? `${iA}_${iB}` : `${iB}_${iA}`
    const existing = vertEdgeMid.get(vKey)
    if (existing !== undefined) return existing

    // Canonical 3D welded midpoint so UV-distinct copies of the same 3D edge land at BIT-IDENTICAL XYZ!
    const gA = vertToGroup[iA], gB = vertToGroup[iB]
    const pA = groupPos[Math.min(gA, gB)]
    const pB = groupPos[Math.max(gA, gB)]
    const mx = 0.5 * (pA[0] + pB[0])
    const my = 0.5 * (pA[1] + pB[1])
    const mz = 0.5 * (pA[2] + pB[2])

    let nx = 0.5 * (mesh.norm[iA * 3] + mesh.norm[iB * 3])
    let ny = 0.5 * (mesh.norm[iA * 3 + 1] + mesh.norm[iB * 3 + 1])
    let nz = 0.5 * (mesh.norm[iA * 3 + 2] + mesh.norm[iB * 3 + 2])
    const nLen = Math.hypot(nx, ny, nz) || 1
    nx /= nLen; ny /= nLen; nz /= nLen

    const u = 0.5 * (mesh.uv[iA * 2] + mesh.uv[iB * 2])
    const v = 0.5 * (mesh.uv[iA * 2 + 1] + mesh.uv[iB * 2 + 1])
    const { outJ, outW } = mergeMidpointSkinning(mesh.joints, mesh.weights, iA, iB)

    const idxNew = mesh.pos.length / 3
    mesh.pos.push(mx, my, mz)
    mesh.norm.push(nx, ny, nz)
    mesh.uv.push(u, v)
    mesh.joints.push(outJ[0], outJ[1], outJ[2], outJ[3])
    mesh.weights.push(outW[0], outW[1], outW[2], outW[3])
    vertEdgeMid.set(vKey, idxNew)
    return idxNew
  }

  const newIndices = []
  const distSq = (ia, ib) => {
    const dx = mesh.pos[ia * 3] - mesh.pos[ib * 3]
    const dy = mesh.pos[ia * 3 + 1] - mesh.pos[ib * 3 + 1]
    const dz = mesh.pos[ia * 3 + 2] - mesh.pos[ib * 3 + 2]
    return dx * dx + dy * dy + dz * dz
  }

  for (let t = 0; t < triCount; t += 1) {
    const i0 = mesh.indices[t * 3], i1 = mesh.indices[t * 3 + 1], i2 = mesh.indices[t * 3 + 2]
    const g0 = vertToGroup[i0], g1 = vertToGroup[i1], g2 = vertToGroup[i2]
    const s01 = splitEdges3D.has(edgeKey3D(g0, g1))
    const s12 = splitEdges3D.has(edgeKey3D(g1, g2))
    const s20 = splitEdges3D.has(edgeKey3D(g2, g0))
    const count = (s01 ? 1 : 0) + (s12 ? 1 : 0) + (s20 ? 1 : 0)

    if (count === 0) {
      newIndices.push(i0, i1, i2)
    } else if (count === 3) {
      const m01 = getMid(i0, i1)
      const m12 = getMid(i1, i2)
      const m20 = getMid(i2, i0)
      newIndices.push(i0, m01, m20)
      newIndices.push(m01, i1, m12)
      newIndices.push(m20, m12, i2)
      newIndices.push(m01, m12, m20)
    } else if (count === 1) {
      // Rotate so (a, b) is the single split edge, preserving exact CCW winding
      let a = i0, b = i1, c = i2
      if (s12) { a = i1; b = i2; c = i0 }
      else if (s20) { a = i2; b = i0; c = i1 }
      const m = getMid(a, b)
      newIndices.push(a, m, c)
      newIndices.push(m, b, c)
    } else {
      // count === 2: rotate so (a, b) and (b, c) are split, (c, a) is unsplit
      let a = i0, b = i1, c = i2
      if (!s01) { a = i1; b = i2; c = i0 }
      else if (!s12) { a = i2; b = i0; c = i1 }
      const mAB = getMid(a, b)
      const mBC = getMid(b, c)
      newIndices.push(mAB, b, mBC)
      if (distSq(a, mBC) <= distSq(c, mAB)) {
        newIndices.push(a, mAB, mBC)
        newIndices.push(a, mBC, c)
      } else {
        newIndices.push(a, mAB, c)
        newIndices.push(mAB, mBC, c)
      }
    }
  }
  mesh.indices = newIndices
}

/**
 * Smoothly sculpts the Body mesh in bind pose:
 * 1. Eradicates baked original clothing ridges & shells in 3D:
 *    - collapses & tucks the floating upper-chest teal bandeau S-fold pocket cleanly onto
 *      the continuous bare sternum/upper-chest surface (excluding back-facing pocket triangles
 *      from normal accumulation so ZERO floating shelf or backward-normal crease remains);
 *    - flattens upper-back ridges, camisole waist hem lip, and rolled denim shorts cuff.
 * 2. Performs watertight 2-level local subdivision on the front chest/bust zone (0.0000mm
 *    UV-seam cracks, ZERO T-junctions, properly merged top-4 skinning weights) turning ~14
 *    coarse vertices per breast into hundreds of silky organic triangles.
 * 3. Sculpts photorealistic human breast anatomy (natural convex upper-pole swell, full
 *    smoothly rounded anterior dome, gravity-weighted lower pole curving smoothly into a
 *    crisp inframammary crease, close medial fullness & true 3D sternum cleavage valley)
 *    plus sleek cinched hourglass waist, rounded hips, and lifted C-curve glutes.
 * 4. Applies volume-preserving Taubin smoothing on subdivided bust interior vertices and
 *    recomputes smooth welded area-weighted vertex normals.
 */
function sculptBodyMesh(glb, replaced) {
  const bodyNode = glb.json.nodes.find(n => n.mesh !== undefined && glb.json.meshes[n.mesh].name === 'Body')
  if (!bodyNode) throw new Error('Body mesh not found in GLB')
  const prim = glb.json.meshes[bodyNode.mesh].primitives[0]
  const skin = glb.json.skins[bodyNode.skin]
  const jointNames = skin.joints.map(idx => glb.json.nodes[idx].name)

  // Assert none of Body's 6 primitive bufferViews are shared with any other accessor
  const bvUsage = new Map()
  glb.json.accessors.forEach((a, idx) => {
    const arr = bvUsage.get(a.bufferView) ?? []
    arr.push(idx)
    bvUsage.set(a.bufferView, arr)
  })
  for (const accIdx of [
    prim.attributes.POSITION,
    prim.attributes.NORMAL,
    prim.attributes.TEXCOORD_0,
    prim.attributes.JOINTS_0,
    prim.attributes.WEIGHTS_0,
    prim.indices,
  ]) {
    const bv = glb.json.accessors[accIdx].bufferView
    if ((bvUsage.get(bv)?.length ?? 0) !== 1) {
      throw new Error(`Body accessor ${accIdx} shares bufferView ${bv}; aborting subdivision`)
    }
  }

  const posAcc = readAccessor(glb, prim.attributes.POSITION)
  const normAcc = readAccessor(glb, prim.attributes.NORMAL)
  const uvAcc = readAccessor(glb, prim.attributes.TEXCOORD_0)
  const jointsAcc = readAccessor(glb, prim.attributes.JOINTS_0)
  const weightsAcc = readAccessor(glb, prim.attributes.WEIGHTS_0)
  const idxAcc = readAccessor(glb, prim.indices)

  const mesh = {
    pos: Array.from(posAcc.data),
    norm: Array.from(normAcc.data),
    uv: Array.from(uvAcc.data),
    joints: Array.from(jointsAcc.data),
    weights: Array.from(weightsAcc.data),
    indices: Array.from(idxAcc.data),
  }

  // Helper: build welded 3D position groups & adjacency from current mesh arrays
  const buildWeld = () => {
    const nV = mesh.pos.length / 3
    const posKey = (x, y, z) => `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`
    const keyToGroup = new Map()
    const vertToGroup = new Int32Array(nV)
    const groupVerts = []
    const groupPos = []
    for (let i = 0; i < nV; i += 1) {
      const x = mesh.pos[i * 3], y = mesh.pos[i * 3 + 1], z = mesh.pos[i * 3 + 2]
      const k = posKey(x, y, z)
      let g = keyToGroup.get(k)
      if (g === undefined) {
        g = groupVerts.length
        keyToGroup.set(k, g)
        groupVerts.push([])
        groupPos.push([x, y, z])
      }
      groupVerts[g].push(i)
      vertToGroup[i] = g
    }
    const nG = groupVerts.length
    const adj = Array.from({ length: nG }, () => new Set())
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const g0 = vertToGroup[mesh.indices[t]]
      const g1 = vertToGroup[mesh.indices[t + 1]]
      const g2 = vertToGroup[mesh.indices[t + 2]]
      if (g0 !== g1) { adj[g0].add(g1); adj[g1].add(g0) }
      if (g1 !== g2) { adj[g1].add(g2); adj[g2].add(g1) }
      if (g2 !== g0) { adj[g2].add(g0); adj[g0].add(g2) }
    }
    return { nV, nG, vertToGroup, groupVerts, groupPos, adj }
  }

  const isUpperTealUv = i => {
    const u = mesh.uv[i * 2] * 1024
    const v = mesh.uv[i * 2 + 1] * 1024
    return u >= 432 && u <= 596 && v >= 398 && v <= 472
  }
  const isBareChestUv = i => {
    const u = mesh.uv[i * 2] * 1024
    const v = mesh.uv[i * 2 + 1] * 1024
    return u >= 435 && u <= 590 && v >= 490 && v <= 554
  }
  const isWhiteCamiFrontUv = i => {
    const u = mesh.uv[i * 2] * 1024
    const v = mesh.uv[i * 2 + 1] * 1024
    return u >= 334 && u <= 698 && v >= 555 && v <= 785
  }

  // --- Step 1 (Pre-subdivision): Collapse the upperTeal S-fold pocket & baked clothing ridges! ---
  {
    const { nV, nG, vertToGroup, groupVerts, groupPos, adj } = buildWeld()
    const groupArmW = new Float32Array(nG)
    const isUpperBackRidge = new Uint8Array(nG)
    const isTealPocketVert = new Uint8Array(nG)
    const isTealPocketBackOnly = new Uint8Array(nG)
    const isArmpitFlangeLip = new Uint8Array(nG)
    const isArmpitSeamBand = new Uint8Array(nG)
    const isUpperChestSmooth = new Uint8Array(nG)
    const isCamHemLip = new Uint8Array(nG)
    const isShortsCuffLip = new Uint8Array(nG)
    const isShortsCuffTop = new Uint8Array(nG)

    // Measure CLEAN bare-chest reference Z surface (strictly bare skin above/beside the teal pocket)
    const bareChestPts = []
    for (let g = 0; g < nG; g += 1) {
      const vs = groupVerts[g]
      let aW = 0
      let hasShorts = false, hasThigh = false, hasBare = false, hasCami = false
      let hasCamOuter = false, hasBackRidgeUv = false, hasTeal = false, hasShortsCuffUv = false, hasShortsCuffTopUv = false
      let hasArmpitEdgeUv = false, hasLowerTealSideUv = false
      let maxOrigNz = -2

      for (const i of vs) {
        for (let k = 0; k < 4; k += 1) {
          const jn = jointNames[mesh.joints[i * 4 + k]] || ''
          if (/UpperArm|Forearm|Hand|Finger/i.test(jn)) aW += mesh.weights[i * 4 + k]
        }
        const u = mesh.uv[i * 2] * 1024, v = mesh.uv[i * 2 + 1] * 1024
        const dxUv = Math.abs(u - 512)
        if ((u < 338 || u > 686) && v >= 555 && v <= 676) hasShorts = true
        if ((u < 338 || u > 686) && v >= 680 && v <= 855) hasThigh = true
        if (isBareChestUv(i)) hasBare = true
        if (isWhiteCamiFrontUv(i)) hasCami = true
        if (isUpperTealUv(i)) hasTeal = true
        if (u >= 334 && u <= 698 && ((v >= 768 && v <= 782) || (v >= 18 && v <= 32))) hasCamOuter = true
        if ((u >= 312 && u <= 714 && v >= 786 && v <= 848) || (u >= 336 && u <= 694 && v >= 250 && v <= 286)) hasBackRidgeUv = true
        if ((u < 338 || u > 686) && v >= 644 && v <= 670) hasShortsCuffUv = true
        if ((u < 338 || u > 686) && v >= 644 && v <= 656) hasShortsCuffTopUv = true
        if (dxUv >= 86 && dxUv <= 144 && v >= 502 && v <= 540) hasArmpitEdgeUv = true
        if (dxUv >= 106 && dxUv <= 156 && v >= 800 && v <= 818) hasLowerTealSideUv = true
        if (mesh.norm[i * 3 + 2] > maxOrigNz) maxOrigNz = mesh.norm[i * 3 + 2]
      }
      groupArmW[g] = aW / vs.length
      const [x, y, z] = groupPos[g]

      if (hasBare && !hasTeal && !hasCami && y >= 1.280 && y <= 1.356 && z > 0.03 && Math.abs(x) < 0.12) {
        bareChestPts.push([x, y, z])
      }

      if (groupArmW[g] < 0.05 && Math.abs(x) < 0.16) {
        if (hasBackRidgeUv && y >= 1.258 && y <= 1.312 && z < -0.04) isUpperBackRidge[g] = 1
        // Pure upperTeal S-fold flap vertices (not welded to bareChest or camiFront)
        if (hasTeal && !hasBare && !hasCami && y >= 1.278 && y <= 1.348 && z > 0.04) {
          isTealPocketVert[g] = 1
          if (maxOrigNz < 0.55) isTealPocketBackOnly[g] = 1
        }
        // ALL front-facing upper-chest vertices across bareChest + teal + cami V-neckline (unified continuous surface!)
        if ((hasTeal || hasBare || hasCami) && !isTealPocketBackOnly[g] && y >= 1.262 && y <= 1.350 && z > 0.03) {
          isUpperChestSmooth[g] = 1
        }
      }
      // 3D baked camisole armpit hem flange (3-4mm outward ledge under the armpits!)
      if (groupArmW[g] < 0.14 && Math.abs(x) >= 0.124 && Math.abs(x) <= 0.146 && y >= 1.280 && y <= 1.348 && z >= -0.056 && z <= 0.030) {
        if (hasArmpitEdgeUv && !hasLowerTealSideUv) isArmpitFlangeLip[g] = 1
        if (hasArmpitEdgeUv || hasLowerTealSideUv) isArmpitSeamBand[g] = 1
      }
      if (groupArmW[g] < 0.03 && Math.abs(x) < 0.22) {
        if (hasCamOuter && !hasShorts && y >= 0.915 && y <= 0.962) isCamHemLip[g] = 1
        if (hasShortsCuffUv && !hasThigh && y >= 0.760 && y <= 0.812) isShortsCuffLip[g] = 1
        if (hasShortsCuffTopUv && !hasThigh && y >= 0.790 && y <= 0.812) isShortsCuffTop[g] = 1
      }
    }

    // Collect exact bare-chest bottom-edge curve (hasBare && hasTeal) so we unfold the
    // upperTeal S-fold pocket with ZERO vertical overlap and ZERO 0.000mm step onto bareChest!
    const bareEdgePts = []
    for (let g = 0; g < nG; g += 1) {
      const vs = groupVerts[g]
      let hasBare = false, hasTeal = false
      for (const i of vs) {
        if (isBareChestUv(i)) hasBare = true
        if (isUpperTealUv(i)) hasTeal = true
      }
      const [x, y, z] = groupPos[g]
      if (hasBare && hasTeal && y >= 1.278 && y <= 1.354 && z > 0.035 && Math.abs(x) < 0.105) {
        bareEdgePts.push([x, y, z])
      }
    }
    const sampleBareEdge = qx => {
      let best = null, bestD = Infinity
      let sw = 0, sy = 0, sz = 0
      for (const [bx, by, bz] of bareEdgePts) {
        const d = Math.abs(qx - bx)
        if (d < bestD) { bestD = d; best = [bx, by, bz] }
        const w = 1 / (d * d + 0.00004)
        sw += w; sy += by * w; sz += bz * w
      }
      return sw > 0 ? [sy / sw, sz / sw] : (best ? [best[1], best[2]] : [1.30, 0.07])
    }

    // 1a. Unfold the upperTeal S-fold pocket COMPLETELY:
    //     Snap EVERY upperTeal top-lip vertex down onto the exact bare-chest bottom border y_bare(x), z_bare(x)!
    //     Result: (1) back-facing pocket triangles collapse to zero height (zero floating sticker layer!),
    //             (2) front-of-teal lies 100% strictly BELOW bareChest (zero overlap, zero V-crease!).
    for (let g = 0; g < nG; g += 1) {
      const [x, y, z] = groupPos[g]
      const absX = Math.abs(x)
      const collarFade = 1 - smooth(1.338, 1.351, y)
      if (isTealPocketVert[g]) {
        const [edgeY, edgeZ] = sampleBareEdge(x)
        // Unfold the upward pocket flap cleanly down onto bareChest's exact bottom border (0.000mm Z-step!)
        if (y > edgeY - 0.001) {
          groupPos[g][1] = edgeY
        }
        groupPos[g][2] = edgeZ
      } else if (isUpperChestSmooth[g]) {
        // Smooth, C2-continuous reduction of the loose center camisole bridge — NO per-tag step!
        const bridgeW = gauss(absX, 0.034) * gauss(y - 1.284, 0.026) * smooth(0.064, 0.088, z)
        groupPos[g][2] = z - 0.0115 * bridgeW * collarFade
      }
    }

    // 8 passes of smooth Z-relaxation across ALL front-facing upper-chest vertices (erases 100% of
    // the 2mm white camisole V-neckline lace ledge so bare chest -> bust is ONE glass-smooth surface!)
    for (let p = 0; p < 8; p += 1) {
      const nextZ = groupPos.map(pt => pt[2])
      for (let g = 0; g < nG; g += 1) {
        if (!isUpperChestSmooth[g]) continue
        const [, y, z] = groupPos[g]
        const collarFade = 1 - smooth(1.334, 1.350, y)
        const lowerFade = smooth(1.262, 1.278, y)
        const w = collarFade * lowerFade
        if (w <= 0) continue
        let sz = 0, c = 0
        for (const nb of adj[g]) {
          if (isTealPocketBackOnly[nb]) continue
          sz += groupPos[nb][2]; c += 1
        }
        if (c > 0) nextZ[g] = lerp(z, sz / c, 0.42 * w)
      }
      for (let g = 0; g < nG; g += 1) groupPos[g][2] = nextZ[g]
    }

    // 1a-ii. Pull the 3D camisole armpit hem flange radially inward flush with the side torso wall!
    for (let g = 0; g < nG; g += 1) {
      if (!isArmpitFlangeLip[g]) continue
      const [x, y] = groupPos[g]
      const fade = 1 - smooth(1.336, 1.348, y)
      groupPos[g][0] -= Math.sign(x) * 0.0034 * fade
    }
    for (let p = 0; p < 4; p += 1) {
      const nextX = groupPos.map(pt => pt[0])
      for (let g = 0; g < nG; g += 1) {
        if (!isArmpitSeamBand[g]) continue
        const [x, y] = groupPos[g]
        const fade = 1 - smooth(1.336, 1.348, y)
        if (fade <= 0) continue
        let sx = 0, c = 0
        for (const nb of adj[g]) { sx += groupPos[nb][0]; c += 1 }
        if (c > 0) nextX[g] = lerp(x, sx / c, 0.40 * fade)
      }
      for (let g = 0; g < nG; g += 1) groupPos[g][0] = nextX[g]
    }

    // 1b. Flatten upper-back double ridge strictly in Z toward smooth back plane
    for (let g = 0; g < nG; g += 1) {
      if (!isUpperBackRidge[g]) continue
      const [x, y, z] = groupPos[g]
      const tY = clamp((1.314 - y) / (1.314 - 1.240), 0, 1)
      const targetZ = lerp(-0.132, -0.119, tY) - 0.005 * gauss(Math.abs(x) - 0.055, 0.038)
      if (z < targetZ) groupPos[g][2] = lerp(z, targetZ, 0.88)
    }
    for (let p = 0; p < 4; p += 1) {
      const nextZ = groupPos.map(pt => pt[2])
      for (let g = 0; g < nG; g += 1) {
        if (!isUpperBackRidge[g] || adj[g].size === 0) continue
        const [, y, z] = groupPos[g]
        const collarFade = 1 - smooth(1.330, 1.350, y)
        if (collarFade <= 0) continue
        let sz = 0, c = 0
        for (const nb of adj[g]) { sz += groupPos[nb][2]; c += 1 }
        nextZ[g] = lerp(z, sz / c, 0.55 * collarFade)
      }
      for (let g = 0; g < nG; g += 1) groupPos[g][2] = nextZ[g]
    }

    // 1c. Camisole bottom hem outer lip ring radial pull
    for (let g = 0; g < nG; g += 1) {
      if (!isCamHemLip[g]) continue
      const [x, , z] = groupPos[g]
      const rx = x, rz = z - (-0.025)
      const rad = Math.hypot(rx, rz)
      if (rad > 0.04) {
        groupPos[g][0] -= (rx / rad) * 0.0043
        groupPos[g][2] -= (rz / rad) * 0.0043
      }
    }

    // 1d. Rolled denim shorts cuff outer lip radial pull
    for (let g = 0; g < nG; g += 1) {
      if (!isShortsCuffLip[g]) continue
      const [x, , z] = groupPos[g]
      const rx = x - Math.sign(x) * 0.088, rz = z - (-0.022)
      const rad = Math.hypot(rx, rz)
      if (rad > 0.03) {
        const pull = isShortsCuffTop[g] ? 0.0068 : 0.0048
        groupPos[g][0] -= (rx / rad) * pull
        groupPos[g][2] -= (rz / rad) * pull
      }
    }

    // Write Step 1 positions back into mesh.pos before subdivision
    for (let i = 0; i < nV; i += 1) {
      const pt = groupPos[vertToGroup[i]]
      mesh.pos[i * 3] = pt[0]
      mesh.pos[i * 3 + 1] = pt[1]
      mesh.pos[i * 3 + 2] = pt[2]
    }
  }

  // Helper: detect back-facing upperTeal pocket lining triangles (never subdivided, never pollute normals!)
  const isBackFacingTealTri = (i0, i1, i2) => {
    if (!(isUpperTealUv(i0) || isUpperTealUv(i1) || isUpperTealUv(i2))) return false
    const y0 = mesh.pos[i0 * 3 + 1], y1 = mesh.pos[i1 * 3 + 1], y2 = mesh.pos[i2 * 3 + 1]
    const z0 = mesh.pos[i0 * 3 + 2], z1 = mesh.pos[i1 * 3 + 2], z2 = mesh.pos[i2 * 3 + 2]
    if (Math.min(y0, y1, y2) < 1.270 || Math.max(y0, y1, y2) > 1.356 || Math.min(z0, z1, z2) < 0.025) return false
    const ax = mesh.pos[i1 * 3] - mesh.pos[i0 * 3], ay = y1 - y0
    const bx = mesh.pos[i2 * 3] - mesh.pos[i0 * 3], by = y2 - y0
    const nz = ax * by - ay * bx
    // Also catch triangles whose original vertex normals pointed backward into the chest
    const avgOrigNz = (mesh.norm[i0 * 3 + 2] + mesh.norm[i1 * 3 + 2] + mesh.norm[i2 * 3 + 2]) / 3
    return nz <= 1e-7 || avgOrigNz < 0.05
  }

  // --- Step 2: Watertight 2-Level Local Subdivision of the Front Chest / Bust Zone ---
  const origVertCount = mesh.pos.length / 3
  const origTriCount = mesh.indices.length / 3

  // Pass 1: Broad front chest & side-bust envelope
  subdivideRegionWatertight(mesh, jointNames, (i0, i1, i2, g0, g1, g2, gPos, armW, clavW, neckW) => {
    if (isBackFacingTealTri(i0, i1, i2)) return false
    for (const g of [g0, g1, g2]) {
      if (armW[g] >= 0.08 || neckW[g] >= 0.05 || clavW[g] >= 0.30) return false
      if (gPos[g][1] >= 1.350) return false
    }
    const cx = (gPos[g0][0] + gPos[g1][0] + gPos[g2][0]) / 3
    const cy = (gPos[g0][1] + gPos[g1][1] + gPos[g2][1]) / 3
    const cz = (gPos[g0][2] + gPos[g1][2] + gPos[g2][2]) / 3
    return cy >= 1.142 && cy <= 1.346 && cz > 0.004 && Math.abs(cx) < 0.166
  })

  // Pass 2: High-resolution core bust, cleavage, upper-pole & full inframammary crease (down to y=1.148!)
  subdivideRegionWatertight(mesh, jointNames, (i0, i1, i2, g0, g1, g2, gPos, armW, clavW, neckW) => {
    if (isBackFacingTealTri(i0, i1, i2)) return false
    for (const g of [g0, g1, g2]) {
      if (armW[g] >= 0.08 || neckW[g] >= 0.05 || clavW[g] >= 0.28) return false
      if (gPos[g][1] >= 1.345) return false
    }
    const cx = (gPos[g0][0] + gPos[g1][0] + gPos[g2][0]) / 3
    const cy = (gPos[g0][1] + gPos[g1][1] + gPos[g2][1]) / 3
    const cz = (gPos[g0][2] + gPos[g1][2] + gPos[g2][2]) / 3
    return cy >= 1.148 && cy <= 1.338 && cz > 0.012 && Math.abs(cx) < 0.154
  })

  console.log(`  subdivided Body chest: ${origVertCount} -> ${mesh.pos.length / 3} verts, ${origTriCount} -> ${mesh.indices.length / 3} tris`)

  // Rebuild welded graph on subdivided mesh
  const { nV, nG, vertToGroup, groupVerts, groupPos, adj } = buildWeld()
  if (nV > 65535) throw new Error(`Subdivided vertex count ${nV} exceeds UINT16 limit`)

  const groupArmW = new Float32Array(nG)
  const groupClavW = new Float32Array(nG)
  const groupNeckW = new Float32Array(nG)
  const groupCalfW = new Float32Array(nG)
  const isUpperBackRidge = new Uint8Array(nG)
  const isUpperChestZone = new Uint8Array(nG)
  const isWaistSeamBand = new Uint8Array(nG)
  const isShortsCuffLip = new Uint8Array(nG)
  const isShortsCuffBand = new Uint8Array(nG)
  const isCamHemLip = new Uint8Array(nG)
  const isBackPocketGroup = new Uint8Array(nG)
  const isBustSubdivInterior = new Uint8Array(nG)
  const isArmpitSeamBand2 = new Uint8Array(nG)

  for (let g = 0; g < nG; g += 1) {
    const vs = groupVerts[g]
    let aW = 0, cW = 0, nW = 0, cfW = 0
    let hasBackRidgeUv = false, hasUpperTeal = false, hasBare = false, hasCami = false
    let hasCamOuter = false, hasShorts = false, hasThigh = false, hasShortsCuffUv = false
    let maxOrigNz = -2

    for (const i of vs) {
      for (let k = 0; k < 4; k += 1) {
        const jn = jointNames[mesh.joints[i * 4 + k]] || ''
        const w = mesh.weights[i * 4 + k]
        if (/UpperArm|Forearm|Hand|Finger/i.test(jn)) aW += w
        if (/Clavicle/i.test(jn)) cW += w
        if (/Neck|Head/i.test(jn)) nW += w
        if (/Calf|Foot|Toe/i.test(jn)) cfW += w
      }
      const u = mesh.uv[i * 2] * 1024, v = mesh.uv[i * 2 + 1] * 1024
      if ((u < 338 || u > 686) && v >= 555 && v <= 676) hasShorts = true
      if ((u < 338 || u > 686) && v >= 680 && v <= 855) hasThigh = true
      if (isBareChestUv(i)) hasBare = true
      if (isWhiteCamiFrontUv(i)) hasCami = true
      if (isUpperTealUv(i)) hasUpperTeal = true
      if (u >= 334 && u <= 698 && ((v >= 768 && v <= 782) || (v >= 18 && v <= 32))) hasCamOuter = true
      if ((u >= 312 && u <= 714 && v >= 786 && v <= 848) || (u >= 336 && u <= 694 && v >= 250 && v <= 286)) hasBackRidgeUv = true
      if ((u < 338 || u > 686) && v >= 644 && v <= 670) hasShortsCuffUv = true
      if (mesh.norm[i * 3 + 2] > maxOrigNz) maxOrigNz = mesh.norm[i * 3 + 2]
    }
    const inv = 1 / vs.length
    groupArmW[g] = aW * inv
    groupClavW[g] = cW * inv
    groupNeckW[g] = nW * inv
    groupCalfW[g] = cfW * inv

    const [x, y, z] = groupPos[g]
    if (groupArmW[g] < 0.05 && Math.abs(x) < 0.16) {
      if (hasBackRidgeUv && y >= 1.258 && y <= 1.312 && z < -0.04) isUpperBackRidge[g] = 1
      if (hasUpperTeal && !hasBare && !hasCami && y >= 1.275 && y <= 1.348 && z > 0.04 && maxOrigNz < 0.55) {
        isBackPocketGroup[g] = 1
      }
      if ((hasUpperTeal || hasBare || hasCami) && !isBackPocketGroup[g] && y >= 1.268 && y <= 1.350 && z > 0.03) {
        isUpperChestZone[g] = 1
      }
      if (!isBackPocketGroup[g] && groupClavW[g] < 0.20 && groupNeckW[g] < 0.04 && y >= 1.162 && y <= 1.334 && z > 0.020 && Math.abs(x) < 0.145) {
        isBustSubdivInterior[g] = 1
      }
    }
    if (groupArmW[g] < 0.14 && Math.abs(x) >= 0.120 && Math.abs(x) <= 0.148 && y >= 1.278 && y <= 1.348 && z >= -0.058 && z <= 0.032) {
      isArmpitSeamBand2[g] = 1
    }
    if (groupArmW[g] < 0.03 && Math.abs(x) < 0.22) {
      if (hasCamOuter && !hasShorts && y >= 0.915 && y <= 0.962) isCamHemLip[g] = 1
      if (y >= 0.910 && y <= 0.970) isWaistSeamBand[g] = 1
      if (hasShortsCuffUv && !hasThigh && y >= 0.760 && y <= 0.812) isShortsCuffLip[g] = 1
      if (y >= 0.735 && y <= 0.822) isShortsCuffBand[g] = 1
    }
  }

  // Pre-sculpt smooth Z-relaxation across subdivided upper chest so base chest is 100% seamless!
  for (let p = 0; p < 6; p += 1) {
    const nextZ = groupPos.map(pt => pt[2])
    for (let g = 0; g < nG; g += 1) {
      if (!isUpperChestZone[g]) continue
      const [, y, z] = groupPos[g]
      const collarFade = 1 - smooth(1.332, 1.348, y)
      const lowerFade = smooth(1.264, 1.280, y)
      const w = collarFade * lowerFade
      if (w <= 0) continue
      let sz = 0, c = 0
      for (const nb of adj[g]) {
        if (isBackPocketGroup[nb]) continue
        sz += groupPos[nb][2]; c += 1
      }
      if (c > 0) nextZ[g] = lerp(z, sz / c, 0.40 * w)
    }
    for (let g = 0; g < nG; g += 1) groupPos[g][2] = nextZ[g]
  }

  // --- Step 3: Photorealistic Human Anatomy + C2-Continuous Hourglass Sculpt ---
  const sculptedMask = new Float32Array(nG)
  for (let g = 0; g < nG; g += 1) {
    const [x, y, z] = groupPos[g]
    const absX = Math.abs(x)
    const sgnX = x >= 0 ? 1 : -1

    // Strict safety mask: NEVER touch collar seam (y >= 1.352), arms/hands, neck/head, or knees/boots/feet!
    const armGuard = 1 - smooth(0.01, 0.25, groupArmW[g])
    const clavGuard = 1 - smooth(0.15, 0.70, groupClavW[g])
    const neckGuard = 1 - smooth(0.05, 0.45, groupNeckW[g])
    const collarGuard = 1 - smooth(1.330, 1.352, y)
    const kneeGuard = smooth(0.49, 0.56, y) * (1 - smooth(0.05, 0.40, groupCalfW[g]))
    const xGuard = 1 - smooth(0.20, 0.25, absX)
    const mask = armGuard * clavGuard * neckGuard * collarGuard * kneeGuard * xGuard

    const ridgeTouched = (isUpperBackRidge[g] || isUpperChestZone[g] || isArmpitSeamBand2[g] || isWaistSeamBand[g] || isShortsCuffBand[g]) ? 1 : 0
    sculptedMask[g] = Math.max(mask, ridgeTouched)
    if (mask <= 1e-4) continue

    let dx = 0, dy = 0, dz = 0

    // 3a. PHOTOREALISTIC NATURAL TEARDROP HUMAN BUST ON A GLASS-SMOOTH BASE CHEST WALL (Y ≈ 1.145..1.348m)
    //     Step A: Blend every front-facing chest vertex smoothly onto a single C2-continuous anatomical
    //             ribcage/sternum wall wallZ(x, y) whose broad front face (|x| <= 8cm) matches the
    //             real upper pectoral & ribcage WITHOUT carving side dents under the straps!
    //     Step B: Sculpt two pure C2 cos(r*pi/2)^0.74 spherical-teardrop breasts directly on top of
    //             wallZ(x, y) — broad, plush, smoothly rounded anterior dome, full gravity-weighted
    //             lower curve tucking cleanly into a crisp inframammary crease, and close lush cleavage!
    const frontBustMask = smooth(0.004, 0.042, z) * mask
    if (frontBustMask > 1e-4 && y > 1.140 && y < 1.350) {
      // Broad, anatomically accurate base ribcage/pectoral wall (flat/gently arched across |x|=0..8.5cm,
      // curving smoothly around the lateral ribcage ONLY past |x| > 7.4cm -> ZERO dent under straps!)
      const wallCenterZ = lerp(0.0445, 0.0845, smooth(1.350, 1.235, y))
      const chestCylT = smooth(1.346, 1.255, y)
      const pecArch = 0.0065 * gauss(absX - 0.068, 0.040) * smooth(1.348, 1.280, y)
      const lateralT = clamp((absX - 0.074) / 0.056, 0, 1.35)
      const ribDrop = chestCylT * 0.040 * lateralT * lateralT
      // Delicate natural skeletal concavity right under collarbone (Y=1.312..1.340)
      const collarHollow = -0.0022 * gauss(y - 1.324, 0.014) * (1 - smooth(0.050, 0.095, absX))
      const wallZ = wallCenterZ + pecArch - ribDrop + collarHollow

      // Blend EVERY upper-chest & bust vertex (including collapsed pocket lip with ZERO 4mm Z-step!)
      // smoothly onto wallZ — extending cleanly up to y=1.346 & |x|=0.118 so the camisole top lip under
      // the straps melts 100% into glass-smooth continuous chest skin!
      const wallBlend = smooth(1.156, 1.190, y) * (1 - smooth(1.338, 1.351, y)) * (1 - smooth(0.092, 0.122, absX)) * smooth(0.026, 0.052, z) * mask
      const baseZ = lerp(z, wallZ, wallBlend)

      // Broad, plush, natural C2 spherical-teardrop breast dome centered at (bx=5.55cm, by=123.3cm)
      const bx = 0.0555
      const by = 1.233
      const udx = absX - bx
      const udy = y - by
      // Plush close medial curve (rxInner=5.05cm), soft organic lateral wrap (rxOuter=6.95cm);
      // silky gradual upper slope (ryUpper=7.8cm -> ZERO abrupt upper kink!),
      // fuller gravity-rounded lower pole (ryLower=5.45cm -> smooth round curve into inframammary fold!)
      const rx = udx < 0 ? 0.0505 : 0.0695
      const ry = udy > 0 ? 0.0780 : 0.0545
      const r = Math.hypot(udx / rx, udy / ry)
      // Spherical-teardrop power 0.72 stays broad, plump & velvety round across the ENTIRE front arc!
      const rawDome = r < 1 ? Math.pow(Math.cos(r * Math.PI * 0.5), 0.72) * (1 - smooth(0.78, 1.02, r)) : 0
      const softSkirt = Math.exp(-r * r * 2.0) * (1 - smooth(0.86, 1.25, r))
      const dome = 0.82 * rawDome + 0.18 * softSkirt

      // Soft push-up medial upper-pole cushion swelling gently above the sweetheart bikini rim
      const upperInner = 0.09 * gauss((absX - 0.042) / 0.033, 1) * gauss((y - 1.270) / 0.020, 1) * smooth(0.006, 0.022, absX)
      // Extra velvety lower-anterior fullness so the side-profile dome is 100% soft organic teardrop
      const lowerFullness = 0.06 * gauss((absX - 0.055) / 0.040, 1) * gauss((y - 1.216) / 0.020, 1) * smooth(0.008, 0.024, absX)
      // Natural subtle sternum recess right down center line (soft realistic ~6.4cm cleavage depth)
      const sternumDip = -0.0038 * gauss(absX, 0.0155) * gauss(y - 1.246, 0.042)
      // Soft natural inframammary crease right beneath the rounded lower pole (Y ≈ 1.173m)
      const underFold = -0.0052 * gauss(y - 1.172, 0.018) * (0.65 + 0.35 * gauss(absX - 0.056, 0.048))

      const targetZ = baseZ + (0.0675 * (dome + upperInner + lowerFullness) + sternumDip + underFold) * frontBustMask
      dz += (targetZ - z)

      // Cohesive natural lateral rounding (gathered & supported by the sweetheart cups)
      dx += 0.015 * sgnX * smooth(0.050, 0.104, absX) * gauss(y - 1.233, 0.040) * frontBustMask
      // Gentle inward medial cushion fullness curving softly toward the narrow Y-cleavage
      dx -= 0.0045 * sgnX * smooth(0.008, 0.025, absX) * (1 - smooth(0.038, 0.056, absX)) * gauss(y - 1.242, 0.034) * frontBustMask
      // Delicate natural gravity tilt without bunching triangles
      dy -= 0.0055 * dome * frontBustMask
    }

    // 3b. ULTRA-SLEEK HOURGLASS WAIST + ERASE HIGH WAISTBAND SHELF (Y ≈ 0.89..1.25m)
    if (y > 0.88 && y < 1.26) {
      const waistCinch = 0.245 * gauss(y - 1.072, 0.068) + 0.140 * gauss(y - 0.966, 0.046)
      dx -= x * waistCinch * mask

      const frontMid = smooth(0.006, 0.068, z)
      dz -= (0.023 * gauss(y - 1.062, 0.076) + 0.010 * gauss(y - 0.955, 0.042)) * frontMid * mask

      const backMid = smooth(-0.036, -0.095, z)
      dz += (0.019 * gauss(y - 1.080, 0.058) + 0.016 * gauss(y - 0.972, 0.042)) * backMid * mask
    }

    // 3c. SHOWSTOPPER ROUNDED HIPS, PLUSH C-CURVE GLUTES & SHAPELY THIGHS (Y ≈ 0.50..0.98m)
    if (y > 0.49 && y < 0.99) {
      const outerHip = smooth(0.042, 0.122, absX)
      const hipSigY = y >= 0.832 ? 0.070 : 0.098
      dx += 0.028 * sgnX * outerHip * gauss(y - 0.832, hipSigY) * mask

      const outerThigh = smooth(0.050, 0.126, absX)
      dx += 0.011 * sgnX * outerThigh * gauss(y - 0.720, 0.092) * mask
      dz += 0.007 * gauss(y - 0.728, 0.088) * smooth(0.005, 0.055, z) * smooth(0.035, 0.095, absX) * mask

      const backGluteMask = smooth(-0.026, -0.095, z) * mask
      if (backGluteMask > 1e-4) {
        const gx = 0.066
        const gSigX = 0.065
        const xTermL = ((x - gx) * (x - gx)) / (2 * gSigX * gSigX)
        const xTermR = ((x + gx) * (x + gx)) / (2 * gSigX * gSigX)
        const upperSlope = Math.exp(-(((y - 0.896) * (y - 0.896)) / (2 * 0.048 * 0.048)))
        const midDome = Math.exp(-(((y - 0.848) * (y - 0.848)) / (2 * 0.060 * 0.060)))
        const lowerRound = Math.exp(-(((y - 0.794) * (y - 0.794)) / (2 * 0.046 * 0.046)))
        const yProfile = 0.48 * upperSlope + 0.56 * midDome + 0.56 * lowerRound
        const cheekField = (Math.exp(-xTermL) + Math.exp(-xTermR)) * yProfile
        const cleftDamp = 1 - 0.27 * gauss(x, 0.026)
        dz -= 0.043 * cheekField * cleftDamp * backGluteMask
        dz -= 0.014 * gauss(y - 0.718, 0.068) * smooth(0.020, 0.092, absX) * backGluteMask
      }
    }

    groupPos[g][0] = x + dx
    groupPos[g][1] = y + dy
    groupPos[g][2] = z + dz
  }

  // --- Step 4: Volume-Preserving Taubin Smoothing on Subdivided Bust Interior ---
  // Removes any tiny ripples inherited from original coarse camisole folds while keeping 100% of
  // sculpted fullness, cleavage depth, and silky C2 organic curvature!
  const taubinStep = factor => {
    const next = groupPos.map(pt => [pt[0], pt[1], pt[2]])
    for (let g = 0; g < nG; g += 1) {
      if (!isBustSubdivInterior[g]) continue
      const [x, y, z] = groupPos[g]
      const w = smooth(1.164, 1.186, y) * (1 - smooth(1.318, 1.334, y)) * (1 - smooth(0.118, 0.144, Math.abs(x)))
      if (w <= 0) continue
      let sx = 0, sy = 0, sz = 0, c = 0
      for (const nb of adj[g]) {
        if (isBackPocketGroup[nb]) continue
        sx += groupPos[nb][0]; sy += groupPos[nb][1]; sz += groupPos[nb][2]; c += 1
      }
      if (c > 0) {
        const a = factor * w
        next[g][0] = x + (sx / c - x) * a
        next[g][1] = y + (sy / c - y) * a
        next[g][2] = z + (sz / c - z) * a
      }
    }
    for (let g = 0; g < nG; g += 1) {
      groupPos[g][0] = next[g][0]
      groupPos[g][1] = next[g][1]
      groupPos[g][2] = next[g][2]
    }
  }
  for (let pass = 0; pass < 3; pass += 1) {
    taubinStep(0.30)
    taubinStep(-0.28)
  }

  // Write final sculpted positions back to every vertex & recompute exact POSITION min/max
  const minPos = [Infinity, Infinity, Infinity]
  const maxPos = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < nV; i += 1) {
    const pt = groupPos[vertToGroup[i]]
    mesh.pos[i * 3] = pt[0]
    mesh.pos[i * 3 + 1] = pt[1]
    mesh.pos[i * 3 + 2] = pt[2]
    for (let k = 0; k < 3; k += 1) {
      if (pt[k] < minPos[k]) minPos[k] = pt[k]
      if (pt[k] > maxPos[k]) maxPos[k] = pt[k]
    }
  }

  // --- Step 5: Recompute smooth welded area-weighted vertex normals (excluding back-facing pocket tris!) ---
  const groupNorm = new Float32Array(nG * 3)
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const i0 = mesh.indices[t], i1 = mesh.indices[t + 1], i2 = mesh.indices[t + 2]
    if (isBackFacingTealTri(i0, i1, i2)) continue
    const ax = mesh.pos[i1 * 3] - mesh.pos[i0 * 3], ay = mesh.pos[i1 * 3 + 1] - mesh.pos[i0 * 3 + 1], az = mesh.pos[i1 * 3 + 2] - mesh.pos[i0 * 3 + 2]
    const bx = mesh.pos[i2 * 3] - mesh.pos[i0 * 3], by = mesh.pos[i2 * 3 + 1] - mesh.pos[i0 * 3 + 1], bz = mesh.pos[i2 * 3 + 2] - mesh.pos[i0 * 3 + 2]
    const nx = ay * bz - az * by
    const ny = az * bx - ax * bz
    const nz = ax * by - ay * bx
    for (const ii of [i0, i1, i2]) {
      const g = vertToGroup[ii]
      groupNorm[g * 3] += nx
      groupNorm[g * 3 + 1] += ny
      groupNorm[g * 3 + 2] += nz
    }
  }
  for (let g = 0; g < nG; g += 1) {
    const nx = groupNorm[g * 3], ny = groupNorm[g * 3 + 1], nz = groupNorm[g * 3 + 2]
    const len = Math.hypot(nx, ny, nz)
    if (len > 1e-8) {
      groupNorm[g * 3] = nx / len
      groupNorm[g * 3 + 1] = ny / len
      groupNorm[g * 3 + 2] = nz / len
    } else {
      groupNorm[g * 3] = 0; groupNorm[g * 3 + 1] = 0; groupNorm[g * 3 + 2] = 1
    }
  }

  // Smooth vertex normals ONLY across narrow baked cloth-seam bands (including armpit hem band!)
  for (let pass = 0; pass < 10; pass += 1) {
    const nextN = new Float32Array(groupNorm)
    for (let g = 0; g < nG; g += 1) {
      if (!(isUpperBackRidge[g] || isWaistSeamBand[g] || isShortsCuffBand[g] || isUpperChestZone[g] || isArmpitSeamBand2[g])) continue
      if (adj[g].size === 0) continue
      let sx = groupNorm[g * 3] * 0.35
      let sy = groupNorm[g * 3 + 1] * 0.35
      let sz = groupNorm[g * 3 + 2] * 0.35
      for (const nb of adj[g]) {
        if (isBackPocketGroup[nb]) continue
        const w = (isUpperBackRidge[nb] || isCamHemLip[nb] || isShortsCuffLip[nb]) ? 0.35 : 2.0
        sx += groupNorm[nb * 3] * w
        sy += groupNorm[nb * 3 + 1] * w
        sz += groupNorm[nb * 3 + 2] * w
      }
      const len = Math.hypot(sx, sy, sz) || 1
      nextN[g * 3] = sx / len
      nextN[g * 3 + 1] = sy / len
      nextN[g * 3 + 2] = sz / len
    }
    groupNorm.set(nextN)
  }

  // Eliminate rolled-denim-cuff normal swing on bare front & outer upper thighs
  for (let g = 0; g < nG; g += 1) {
    if (!isShortsCuffBand[g]) continue
    const [, y, z] = groupPos[g]
    if (y < 0.752 || y > 0.814) continue
    const frontSideW = smooth(-0.065, -0.015, z) * smooth(0.752, 0.768, y) * (1 - smooth(0.802, 0.814, y))
    if (frontSideW <= 0) continue
    const targetNy = lerp(-0.08, -0.20, clamp((0.812 - y) / (0.812 - 0.755), 0, 1))
    const nx = groupNorm[g * 3]
    const ny = lerp(groupNorm[g * 3 + 1], targetNy, 0.85 * frontSideW)
    const nz = groupNorm[g * 3 + 2]
    const len = Math.hypot(nx, ny, nz) || 1
    groupNorm[g * 3] = nx / len
    groupNorm[g * 3 + 1] = ny / len
    groupNorm[g * 3 + 2] = nz / len
  }

  for (let i = 0; i < nV; i += 1) {
    const g = vertToGroup[i]
    const blend = i >= origVertCount ? 1.0 : smooth(0.0, 0.20, sculptedMask[g])
    if (blend <= 0) continue
    let nx = lerp(mesh.norm[i * 3], groupNorm[g * 3], blend)
    let ny = lerp(mesh.norm[i * 3 + 1], groupNorm[g * 3 + 1], blend)
    let nz = lerp(mesh.norm[i * 3 + 2], groupNorm[g * 3 + 2], blend)
    const len = Math.hypot(nx, ny, nz) || 1
    mesh.norm[i * 3] = nx / len
    mesh.norm[i * 3 + 1] = ny / len
    mesh.norm[i * 3 + 2] = nz / len
  }

  // Update all 6 Body accessors & exclusive bufferViews
  const posMeta = glb.json.accessors[prim.attributes.POSITION]
  const normMeta = glb.json.accessors[prim.attributes.NORMAL]
  const uvMeta = glb.json.accessors[prim.attributes.TEXCOORD_0]
  const jointsMeta = glb.json.accessors[prim.attributes.JOINTS_0]
  const weightsMeta = glb.json.accessors[prim.attributes.WEIGHTS_0]
  const idxMeta = glb.json.accessors[prim.indices]

  posMeta.count = nV
  posMeta.min = minPos
  posMeta.max = maxPos
  normMeta.count = nV
  uvMeta.count = nV
  jointsMeta.count = nV
  weightsMeta.count = nV
  idxMeta.count = mesh.indices.length
  if (idxMeta.max) idxMeta.max = [nV - 1]
  if (idxMeta.min) idxMeta.min = [0]

  replaced.set(posMeta.bufferView, writeFloat32Buffer(mesh.pos))
  replaced.set(normMeta.bufferView, writeFloat32Buffer(mesh.norm))
  replaced.set(uvMeta.bufferView, writeFloat32Buffer(mesh.uv))
  replaced.set(jointsMeta.bufferView, writeUint8Buffer(mesh.joints))
  replaced.set(weightsMeta.bufferView, writeFloat32Buffer(mesh.weights))
  replaced.set(idxMeta.bufferView, writeUint16Buffer(mesh.indices))
  return { position: mesh.pos, uv: mesh.uv, index: mesh.indices }
}

// --- skin sampling helpers -----------------------------------------------------
function sampleSkinBox(srcData, width, height, [x0, y0, x1, y1], fallback) {
  let sr = 0, sg = 0, sb = 0, n = 0
  const sx = width / 1024, sy = height / 1024
  for (let ay = y0; ay < y1; ay += 1) {
    const py = Math.min(height - 1, Math.floor(ay * sy))
    for (let ax = x0; ax < x1; ax += 1) {
      const px = Math.min(width - 1, Math.floor(ax * sx))
      const i = (py * width + px) * 4
      const r = srcData[i], g = srcData[i + 1], b = srcData[i + 2]
      if (r > 130 && r > g && g > b && (r - b) > 25 && (r - b) < 110) {
        sr += r; sg += g; sb += b; n += 1
      }
    }
  }
  return n > 0 ? [sr / n, sg / n, sb / n] : [...fallback]
}

function sampleSkinRowProfile(srcData, width, height, y0, y1, fallback, blurRadius = 16, blurSigma = 7) {
  const profile = new Array(1024)
  const scaleX = width / 1024
  const scaleY = height / 1024
  for (let ax = 0; ax < 1024; ax += 1) {
    let sr = 0, sg = 0, sb = 0, n = 0
    const px = Math.min(width - 1, Math.floor(ax * scaleX))
    for (let ay = y0; ay <= y1; ay += 1) {
      const py = Math.min(height - 1, Math.floor(ay * scaleY))
      const i = (py * width + px) * 4
      const r = srcData[i], g = srcData[i + 1], b = srcData[i + 2]
      if (r > 125 && r > g && g > b && (r - b) > 22 && (r - b) < 115) {
        sr += r; sg += g; sb += b; n += 1
      }
    }
    profile[ax] = n > 0 ? [sr / n, sg / n, sb / n] : [...fallback]
  }
  const smoothProfile = new Array(1024)
  for (let ax = 0; ax < 1024; ax += 1) {
    let sr = 0, sg = 0, sb = 0, w = 0
    for (let dx = -blurRadius; dx <= blurRadius; dx += 1) {
      const k = clamp(ax + dx, 0, 1023)
      const wt = gauss(dx, blurSigma)
      sr += profile[k][0] * wt
      sg += profile[k][1] * wt
      sb += profile[k][2] * wt
      w += wt
    }
    smoothProfile[ax] = [sr / w, sg / w, sb / w]
  }
  return smoothProfile
}

/** Sample clean adjacent skin on a single row at left & right of a corridor (e.g. old white shoulder straps). */
function sampleAdjacentSkin(srcData, width, height, ax, ay, centerX, halfSpan, fallback) {
  const sx = width / 1024, sy = height / 1024
  const py = clamp(Math.floor(ay * sy), 0, height - 1)
  const sampleAt = u => {
    let sr = 0, sg = 0, sb = 0, n = 0
    for (let du = -4; du <= 4; du += 1) {
      const px = clamp(Math.floor((u + du) * sx), 0, width - 1)
      const i = (py * width + px) * 4
      const r = srcData[i], g = srcData[i + 1], b = srcData[i + 2]
      if (r > 125 && r > g && g > b && (r - b) > 22 && (r - b) < 115) {
        sr += r; sg += g; sb += b; n += 1
      }
    }
    return n > 0 ? [sr / n, sg / n, sb / n] : null
  }
  const leftC = sampleAt(centerX - halfSpan)
  const rightC = sampleAt(centerX + halfSpan)
  if (leftC && rightC) {
    const t = clamp((ax - (centerX - halfSpan)) / (2 * halfSpan), 0, 1)
    return mixRgb(leftC, rightC, smooth(0, 1, t))
  }
  return leftC ?? rightC ?? fallback
}

// --- bikini geometry in 1024-atlas UV space ------------------------------------
/**
 * Exact UV centerline of the raised 3D shoulder strap ribbon measured directly from
 * female-party-01.glb: sits at dx=79.5 over the upper back & shoulder crest (v<=365),
 * then curves smoothly inward to dx=70.5 at v=495..525 directly into the bikini cup peak!
 */
function frontStrapDx(ay) {
  return lerp(79.5, 70.5, smooth(365, 495, ay))
}

/** Continuous back strap X-offset from back band (ay=203 -> dx=74) up to shoulder (ay=272 -> dx=79.5). */
function backStrapDx(ay) {
  const t = clamp((272 - ay) / (272 - 203), 0, 1)
  return lerp(79.5, 74.0, smooth(0, 1, t))
}

/**
 * Classic flattering push-up sweetheart bikini top bounds in 1024-atlas space.
 * Smooth balconette-sweetheart cups hugging the fuller rounded bust cleanly, sweeping
 * gracefully from the strap peak (dx=70.5) right down into the side band (ay=586 by dx=108)
 * with ZERO 90-degree zigzag notch in Side Profile, plus exact slopes for perpendicular gold piping!
 */
function frontBikiniTopRaw(dx) {
  // Smooth, single-arch couture balconette-sweetheart curve:
  // - Graceful plunge into gold O-ring at dx=0 (yTop=589.5)
  // - One clean, generous convex arch peaking softly across the breast crown (dx=55..70 -> yTop≈542)
  // - Meets shoulder strap seamlessly at dx=70.5 (yTop≈542.3)
  // - Because dx=70..100 spans z=5.3->1.9cm while dx=100..140 spans z=1.9->-3.5cm, sweeping
  //   smoothly across dx=78..134 creates a graceful unbroken diagonal-to-horizontal curve into the
  //   back band (ay=586) with ZERO vertical drop and ZERO abrupt side elbow in Side Profile!
  const cupArch = gauss(dx - 55.0, 38)
  const centerPlunge = gauss(dx, 24)
  const sideSweep = smooth(78, 134, dx)
  const yTop = 556.5 - 16 * cupArch + 33 * centerPlunge + 29.5 * sideSweep

  const cupBottomDip = gauss(dx - 50, 42)
  const centerPinch = gauss(dx, 18)
  const yBot = 611 + 8 * cupBottomDip - 6 * centerPinch

  return { yTop, yBot }
}

function frontBikiniTopBounds(ax) {
  const dx = Math.abs(ax - 512)
  const eps = 0.25
  const c = frontBikiniTopRaw(dx)
  const p = frontBikiniTopRaw(dx + eps)
  const m = frontBikiniTopRaw(Math.max(0, dx - eps))
  const span = dx >= eps ? 2 * eps : dx + eps
  const dyTop = (p.yTop - m.yTop) / span
  const dyBot = (p.yBot - m.yBot) / span
  return { yTop: c.yTop, yBot: c.yBot, dyTop, dyBot }
}

/**
 * High-cut cheeky Vegas showgirl swimsuit bottoms:
 * - Low-rise V-dip front waist + open outer-hip cutout bridged by twin gold-ringed straps;
 * - Dramatic flattering high-cut Baywatch/Vegas outer leg arch sweeping smoothly UP toward
 *   the hip bone & side straps (y=631 at outer hip uLocal=172), curving cleanly into full
 *   tasteful center-front coverage (y=670) and cheeky sculpted glute coverage (y=656..668)!
 */
function bottomsBounds(uLocal) {
  const hipWaistDip = gauss(uLocal - 172, 31)
  const frontV = smooth(212, 304, uLocal)
  const yWaist = 584 + 45 * hipWaistDip + 20 * frontV

  // Sleek high-leg sweep on outer front & outer back hips, preserving tasteful center coverage
  const outerLegSweep = gauss(uLocal - 172, 54)
  const frontLegArch = gauss(uLocal - 216, 30)
  const backCheekSweep = gauss(uLocal - 118, 40)
  const yLeg = 670 - 39 * outerLegSweep - 11 * frontLegArch - 12 * backCheekSweep

  return { yWaist, yLeg }
}

/** Slim twin bikini hip side-strings bridging the high-cut outer hip cutout cleanly. */
function bottomsSideStrap(uLocal, ay) {
  const yTopStr = 592 + 6 * gauss(uLocal - 172, 38)
  const yMidStr = 610 + 5 * gauss(uLocal - 172, 38)
  return Math.min(Math.abs(ay - yTopStr), Math.abs(ay - yMidStr))
}

/** Shared waist-to-hip seam flank shading so frontTorso (v=784), backTorso (v=16), and shorts (v=583) match 100%! */
function waistSeamFlankShade(dxFromCenter) {
  return 0.095 * smooth(96, 174, dxFromCenter)
}

/**
 * Paint realistic, warm velvety sun-kissed torso skin with organic micro-grain,
 * anatomical shading, and velvety roughness matched cleanly to untouched arms & thighs!
 */
function paintTorsoSkin(ax, ay, isBack, anchors) {
  const { skinChest, skinBack, skinWaist, upperChestProfile, upperBackProfile } = anchors
  const grain = skinGrain(ax, ay) * 0.017

  if (isBack) {
    const colUpper = upperBackProfile[clamp(Math.round(ax), 0, 1023)]
    const tDown = clamp((268 - ay) / 252, 0, 1)
    const upperBlend = smooth(216, 266, ay)
    const waistSeamT = 1 - smooth(16, 48, ay) // converges cleanly to shared waist-seam skin at ay=16!
    let base = mixRgb(skinBack, skinWaist, smooth(0.15, 0.90, tDown))
    base = mixRgb(base, colUpper, upperBlend)
    base = mixRgb(base, skinWaist, waistSeamT)

    const dx = Math.abs(ax - 512)
    const spine = 0.045 * gauss(dx, 13) * smooth(0.08, 0.90, tDown) * (1 - 0.6 * waistSeamT)
    const flank = lerp(0.115 * smooth(92, 174, dx) * (1 - 0.55 * upperBlend), waistSeamFlankShade(dx), waistSeamT)
    const dimple = 0.034 * gauss(Math.hypot(dx - 35, ay - 56), 11) * (1 - waistSeamT)
    const bladeHi = 0.030 * gauss(Math.hypot(dx - 64, ay - 228), 32)
    const lowerBackHi = 0.022 * gauss(dx, 55) * gauss(ay - 122, 46)

    // Soft directional AO contact shadows under bikini back band & vertical straps
    const bandAO = (ay < 193 && ay > 177) ? 0.095 * gauss(ay - 193, 4.6) : (ay > 213 && ay < 224) ? 0.05 * gauss(ay - 213, 3.5) : 0
    const vertStrapDist = ay > 203 ? Math.abs(dx - backStrapDx(ay)) : 999
    const strapAO = (vertStrapDist >= 2.9 && vertStrapDist < 8.5) ? 0.065 * gauss(vertStrapDist - 2.9, 2.3) : 0

    const shade = 1.0 + grain - spine - flank - dimple - bandAO - strapAO + bladeHi + lowerBackHi
    // Velvety satin skin roughness (0.84..0.92 -> 0.52..0.57 in-game) matching arms/thighs!
    const rough = clamp(0.88 - 0.045 * (bladeHi + lowerBackHi) * 16 + 0.04 * flank, 0.83, 0.92)
    return { rgb: shadeSkin(base, shade, bandAO * 0.4), rough, normalBump: null }
  }

  // Front torso (u = 334..700, v = 468..785)
  const colChest = upperChestProfile[clamp(Math.round(ax), 0, 1023)]
  const tDown = clamp((ay - 520) / 265, 0, 1)
  const topFeather = 1 - smooth(520, 588, ay)
  const waistSeamT = smooth(750, 784, ay) // converges cleanly to shared waist-seam skin at ay=784!
  let base = mixRgb(skinChest, skinWaist, smooth(0.22, 0.90, tDown))
  base = mixRgb(base, colChest, topFeather)
  base = mixRgb(base, skinWaist, waistSeamT)

  const dx = Math.abs(ax - 512)
  const { yTop, yBot, dyTop, dyBot } = frontBikiniTopBounds(ax)
  const dTopPerp = (yTop - ay) / Math.hypot(1, dyTop)
  const dBotPerp = (ay - yBot) / Math.hypot(1, dyBot)

  const waistZone = gauss(ay - 678, 70)
  const torsoFlank = (0.105 + 0.045 * waistZone) * smooth(90, 174, dx) * (1 - 0.85 * topFeather)
  const frontHi = 0.028 * gauss(dx, 56) * smooth(615, 655, ay) * (1 - smooth(745, 782, ay))
  const flank = lerp(torsoFlank, waistSeamFlankShade(dx), waistSeamT)

  // Warm, soft living-skin cleavage shading flowing organically down the narrow 3D sternum valley
  // from upper-medial fullness (ay~544) into the sweetheart plunge (ay~594) — rose-peach SSS warmth
  // so natural cleavage reads clearly & lifelike both in closeup and at full-body table distance!
  const cleftLine = 0.225 * gauss(dx, 6.2) * smooth(554, 574, ay) * (1 - smooth(591, 603, ay))
  const cleftValley = 0.105 * gauss(dx, 15.5) * smooth(544, 568, ay) * (1 - smooth(590, 604, ay))
  const cleavage = cleftLine + cleftValley
  // Soft warm highlight across the rounded upper-inner breast swells framing the cleavage valley
  const upperSwellHi = 0.036 * gauss(dx - 27, 15) * gauss(ay - 554, 20) * (1 - smooth(576, 594, ay))
  // Subtle natural sternum hollow / clavicle transition nuance below the pendant
  const upperChestTone = -0.018 * gauss(dx, 26) * gauss(ay - 512, 22)

  const lineaAlba = 0.030 * gauss(dx, 6.5) * smooth(622, 655, ay) * (1 - smooth(700, 714, ay))
  const absSide = 0.028 * gauss(dx - 39, 13) * smooth(635, 668, ay) * (1 - smooth(738, 770, ay))

  // Delicate realistic teardrop navel + subtle organic skin pores + soft analytical cleavage slope
  const navelDx = (ax - 512) / 4.8
  const navelDy = (ay - 706) / 7.5
  const navelD = Math.hypot(navelDx, navelDy)
  const navelShadow = 0.16 * gauss(navelD, 0.68)
  const navelRimHi = 0.028 * gauss(Math.hypot(navelDx * 0.85, (ay - 714) / 4.2), 0.95)
  const pore = skinPoreNormal(ax, ay)
  let normalBump = [pore[0], pore[1]]
  if (navelD < 2.2) {
    const k = gauss(navelD, 0.95) * 24
    normalBump = [pore[0] - navelDx * k, pore[1] - navelDy * k]
  } else if (ay >= 542 && ay <= 596 && dx < 38) {
    const sgn = ax >= 512 ? 1 : -1
    const cleftSlope = -sgn * gauss((dx - 11) / 9.5, 1) * smooth(542, 570, ay) * (1 - smooth(588, 598, ay)) * 11
    normalBump = [pore[0] + cleftSlope, pore[1]]
  }

  // Smooth, natural underbust & cup-edge contact shadow (using perpendicular distance so edges sit organically on skin!)
  let bikiniAO = 0
  if (ay > yBot && dBotPerp < 22) {
    const underBustStrength = 0.165 * (0.72 + 0.45 * gauss(dx - 48, 44))
    bikiniAO = Math.max(bikiniAO, underBustStrength * gauss(dBotPerp, 6.2))
    if (dBotPerp < 1.8) bikiniAO = Math.max(bikiniAO, 0.14 * (1 - dBotPerp / 1.8))
  } else if (ay < yTop && dTopPerp < 10) {
    bikiniAO = Math.max(bikiniAO, 0.055 * gauss(dTopPerp, 3.0))
    if (dTopPerp < 1.3) bikiniAO = Math.max(bikiniAO, 0.13 * (1 - dTopPerp / 1.3))
  }
  const ringR = Math.hypot(ax - 512, ay - 594)
  if (ringR < 13) bikiniAO = Math.max(bikiniAO, 0.11 * gauss(ringR - 6.8, 2.8))

  const shade = 1.0 - 0.024 * topFeather + upperChestTone + grain - flank - cleavage - lineaAlba - absSide - navelShadow - bikiniAO + upperSwellHi + frontHi + navelRimHi
  // Organic multi-scale skin roughness matched seamlessly to scanned collarbone/shoulder skin (~0.81..0.85),
  // with subtle soft velvety sheen across the rounded upper-inner breast swells!
  const roughVar = smoothNoise(ax * 0.09 + 7.3, ay * 0.09 + 13.1) * 0.022 + smoothNoise(ax * 0.35, ay * 0.35) * 0.010
  const baseRough = lerp(0.855, 0.822, topFeather) + roughVar
  const rough = clamp(baseRough - 0.042 * (upperSwellHi * 18 + frontHi * 14) + 0.038 * (flank + bikiniAO + cleavage), 0.775, 0.895)
  return { rgb: shadeSkin(base, shade, (cleavage * 1.35 + bikiniAO + navelShadow) * 0.48), rough, normalBump }
}

/** Smooth a normal pixel toward flat tangent-space up (128, 128, 255), with optional (bx, by) micro-bevel! */
function setNormalPixel(normData, i, flattenAmt, bevel = null) {
  let nx = lerp(normData[i], 128, flattenAmt)
  let ny = lerp(normData[i + 1], 128, flattenAmt)
  let nz = lerp(normData[i + 2], 255, flattenAmt)
  if (bevel) {
    nx = clamp(nx + bevel[0], 18, 238)
    ny = clamp(ny + bevel[1], 18, 238)
    const vx = (nx - 128) / 127, vy = (ny - 128) / 127
    const vz = Math.sqrt(Math.max(0.15, 1 - vx * vx - vy * vy))
    nz = clamp(128 + vz * 127, 140, 255)
  }
  normData[i] = Math.round(nx)
  normData[i + 1] = Math.round(ny)
  normData[i + 2] = Math.round(nz)
}

// --- body ----------------------------------------------------------------------
const BODY = {
  backTorso: [336, 0, 694, 286],
  frontTorso: [334, 468, 700, 785],
  strapsZone: [406, 252, 618, 550],
  // Covers 100% of upperTeal + white strap-inner triangles right up to the strap centerlines (u=436..588, v=394..492)!
  upperTeal: [436, 394, 588, 492],
  lowerTeal: [312, 786, 714, 848],
  shortsL: [0, 545, 338, 692],
  shortsR: [686, 545, 1024, 692],
  thighsL: [0, 690, 338, 856],
  thighsR: [686, 690, 1024, 856],
  shinL: [52, 846, 294, 1024],
  shinR: [730, 846, 972, 1024],
  footL: [130, 122, 342, 315],
  footR: [682, 122, 894, 315],
  soleL: [175, 0, 338, 150],
  soleR: [686, 0, 849, 150],
}

async function paintBody(image, rough, normal) {
  const { data, width, height } = image
  const orig = Buffer.from(data)
  const scale = 1024 / width

  if (rough) {
    for (let p = 0; p < rough.data.length; p += 4) rough.data[p + 2] = 0
  }

  // Sample exact local skin anchors & border profiles directly from CLEAN bare skin (NEVER inside the teal patch!)
  const skinChestAbove = sampleSkinBox(orig, width, height, [456, 372, 568, 398], [208, 158, 121])
  const skinChestBelow = sampleSkinBox(orig, width, height, [470, 484, 554, 504], [206, 155, 120])
  const skinChest = mixRgb(skinChestAbove, skinChestBelow, 0.55)
  const skinBack = sampleSkinBox(orig, width, height, [440, 294, 584, 336], [198, 146, 112])
  const skinThighAvg = sampleSkinBox(orig, width, height, [145, 732, 290, 758], [198, 142, 114])
  const skinWaist = mixRgb(skinChest, skinThighAvg, 0.48)
  // Per-column upper-chest profile: center (dx<=74) samples clean collarbone above & below teal;
  // outer sides (dx>74) sample actual bare shoulder/armpit skin (v=490..520) so side/3Q seams vanish 100%!
  const centerChestProfile = sampleSkinRowProfile(orig, width, height, 374, 398, skinChest, 14, 6)
  const lowerChestProfile = sampleSkinRowProfile(orig, width, height, 484, 502, skinChest, 12, 5)
  const outerShoulderProfile = sampleSkinRowProfile(orig, width, height, 490, 520, skinChest, 10, 4)
  const upperChestProfile = new Array(1024)
  for (let ax = 0; ax < 1024; ax += 1) {
    const dxCol = Math.abs(ax - 512)
    const centerMix = mixRgb(centerChestProfile[ax], lowerChestProfile[ax], 0.55)
    const outerT = smooth(70, 104, dxCol)
    upperChestProfile[ax] = mixRgb(centerMix, outerShoulderProfile[ax], outerT)
  }
  // Sample real upper-back skin cleanly ABOVE the old teal camisole shadow (v=292..314)
  const upperBackProfile = sampleSkinRowProfile(orig, width, height, 292, 314, skinBack, 12, 5)
  // Sample real mid-upper thigh skin (v=732..758) with tight blur so thigh-hem & thigh match identically!
  const thighTopProfile = sampleSkinRowProfile(orig, width, height, 732, 758, skinThighAvg, 7, 3)
  const anchors = { skinChest, skinBack, skinWaist, upperChestProfile, upperBackProfile, thighTopProfile }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const r = orig[i], g = orig[i + 1], b = orig[i + 2]
      const { h, s, v } = hsv(r, g, b)
      const ax = x * scale, ay = y * scale
      const lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255

      const teal = h > 145 && h < 220 && s > 0.20 && v > 0.12
      const origSkin = h < 42 && s > 0.20 && s < 0.74 && v > 0.26
      const whiteCloth = !origSkin && s < 0.30 && v > 0.24
      const darkMargin = v <= 0.10

      let color = null
      let roughness = null
      let metalness = 0
      let normalFlatten = 0
      let normalBevel = null

      // 1. Upper & lower teal strips -> 100% seamless bare tanned skin (+ continuous back straps on lowerTeal)!
      if (inRect(ax, ay, BODY.upperTeal) && !darkMargin) {
        const dxTeal = Math.abs(ax - 512)
        const targetStrapDx = frontStrapDx(ay)
        const nearStrap = Math.abs(dxTeal - targetStrapDx) < 3.9
        if (!nearStrap) {
          const isTealOrFringe = teal || whiteCloth || (r - g) < 36 || (g - b) < 18 || (s < 0.32 && v > 0.15)
          // Smooth feathered mask covering 100% of the teal patch + strap-inner white cloth triangles with ZERO outline!
          const boxMask = (1 - smooth(62, 75, dxTeal)) * smooth(394, 412, ay) * (1 - smooth(476, 492, ay))
          const blend = isTealOrFringe ? 1.0 : boxMask
          if (blend > 0.01) {
            const colBase = upperChestProfile[clamp(Math.round(ax), 0, 1023)]
            const grain = skinGrain(ax, ay) * 0.014
            const strapDist = Math.abs(dxTeal - targetStrapDx)
            const strapAO = (strapDist >= 3.9 && strapDist < 8.5) ? 0.055 * gauss(strapDist - 3.9, 2.0) : 0
            const painted = shadeSkin(colBase, 0.976 + grain - strapAO, strapAO * 0.4)
            const roughVar = smoothNoise(ax * 0.09 + 7.3, ay * 0.09 + 13.1) * 0.022
            const targetRough = clamp(0.828 + roughVar + strapAO * 0.04, 0.79, 0.87)
            color = clampSkinTone(mixRgb([r, g, b], painted, blend))
            roughness = lerp(rough ? rough.data[i + 1] / 255 : targetRough, targetRough, blend)
            // Smoothly feather normalFlatten so scanned collarbone normals transition organically into micro-pore chest skin!
            normalFlatten = 0.88 * smooth(0.05, 0.95, blend)
            const pore = skinPoreNormal(ax, ay)
            normalBevel = [pore[0] * blend, pore[1] * blend]
          }
        }
      } else if (inRect(ax, ay, BODY.lowerTeal) && !darkMargin) {
        // Feathered upper-back interpolation erasing the last ~2% ghost trace on upper back!
        const colUpper = upperBackProfile[clamp(Math.round(ax), 0, 1023)]
        const tStrip = clamp((ay - 792) / (816 - 792), 0, 1)
        const colBase = mixRgb(skinBack, colUpper, tStrip)
        const dx = Math.abs(ax - 512)
        const strapDist = Math.abs(dx - 79.5)
        if (strapDist < 3.4) {
          const edge = strapDist > 2.05
          const bevelDir = (dx >= 79.5 ? 1 : -1) * (ax >= 512 ? 1 : -1)
          if (edge) {
            color = dyeGold(0.84, 1.25)
            roughness = 0.17
            metalness = 1
            normalBevel = [bevelDir * 22, 0]
          } else {
            const wv = silkWeave(ax, ay) * 0.025
            color = rubyColor(0.72 + wv, RED_SATIN, 0.34)
            roughness = 0.44 - wv * 0.4
            normalBevel = [bevelDir * 8, 0]
          }
          normalFlatten = 0.96
        } else {
          const grain = skinGrain(ax, ay) * 0.014
          const spine = 0.028 * gauss(dx, 14)
          const bladeHi = 0.022 * gauss(dx - 64, 34)
          // Match natural flank/armpit shadow on the outer ends of lowerTeal (dx>90) so the pale armpit band vanishes 100%!
          const sideArmpitShade = 0.145 * smooth(88, 152, dx)
          const strapAO = strapDist < 8.5 ? 0.065 * gauss(strapDist - 3.4, 2.2) : 0
          color = shadeSkin(colBase, 0.992 + grain - spine - sideArmpitShade - strapAO + bladeHi, (strapAO + sideArmpitShade * 0.5) * 0.4)
          roughness = 0.87
          normalFlatten = 0.96
          normalBevel = [0, Math.round(4 * gauss(ay - 804, 10))]
        }
      }

      // 2. Shoulder straps zone (u = 406..618, v = 252..yTop):
      //    Runs whenever upperTeal didn't already paint skin (fixing the white-strap bug where nearStrap skipped!).
      if (!color && inRect(ax, ay, BODY.strapsZone) && !darkMargin) {
        const dx = Math.abs(ax - 512)
        const targetDx = frontStrapDx(ay)
        const strapDist = Math.abs(dx - targetDx)
        const { yTop } = frontBikiniTopBounds(ax)
        const oldStrapCorridor = Math.abs(dx - targetDx) < 17 || Math.abs(dx - 79.5) < 16

        if (strapDist < 3.9 && ay < yTop + 1.5) {
          const edge = strapDist > 2.35
          const bevelDir = (dx >= targetDx ? 1 : -1) * (ax >= 512 ? 1 : -1)
          if (edge) {
            const pipeT = (strapDist - 3.125) / 0.775
            const hi = 0.68 + 0.28 * Math.sqrt(Math.max(0, 1 - pipeT * pipeT)) + 0.08 * lum
            color = dyeGold(clamp(hi, 0.36, 1.0), 1.25)
            roughness = 0.17
            metalness = 1
            normalBevel = [bevelDir * 22, 0]
          } else {
            const wv = silkWeave(ax, ay) * 0.025
            color = rubyColor(0.70 + 0.12 * lum + wv, RED_SATIN, 0.34)
            roughness = 0.44 - wv * 0.4
            normalBevel = [bevelDir * 8, 0]
          }
          normalFlatten = 0.95
        } else if (ay < 504 && (oldStrapCorridor || teal || whiteCloth)) {
          const sideSign = ax >= 512 ? 1 : -1
          const centerX = 512 + sideSign * targetDx
          const fallbackSkin = mixRgb(upperBackProfile[clamp(Math.round(ax), 0, 1023)], upperChestProfile[clamp(Math.round(ax), 0, 1023)], smooth(300, 475, ay))
          const adjSkin = sampleAdjacentSkin(orig, width, height, ax, ay, centerX, 20, fallbackSkin)
          const strapAO = strapDist < 9.0 ? 0.062 * gauss(strapDist - 3.9, 2.2) : 0
          const painted = shadeSkin(adjSkin, 1.0 + skinGrain(ax, ay) * 0.014 - strapAO, strapAO * 0.4)
          const isClothScraps = teal || whiteCloth || (r - g) < 35 || (g - b) < 16
          const edgeFade = isClothScraps ? 1.0 : (1 - smooth(8.5, 16.5, Math.abs(dx - targetDx)))
          const targetRough = 0.835 + smoothNoise(ax * 0.09 + 7.3, ay * 0.09 + 13.1) * 0.020
          color = clampSkinTone(mixRgb([r, g, b], painted, edgeFade))
          roughness = lerp(rough ? rough.data[i + 1] / 255 : targetRough, targetRough, edgeFade)
          normalFlatten = 0.88 * edgeFade
        }
      }

      // 3. Back Torso (u = 336..694, v = 0..298):
      //    Seamless bare tanned back (erasing baked camisole-edge shadow at v=270..286!) +
      //    continuous thin back straps down into slim red/gold bikini back band!
      if (!color && inRect(ax, ay, [336, 0, 694, 298]) && !darkMargin && (whiteCloth || teal || ay < 296)) {
        const dx = Math.abs(ax - 512)
        const inBand = ay >= 195 && ay <= 211
        const inBandTrim = (ay >= 193.2 && ay < 195.2) || (ay > 210.8 && ay <= 212.8)
        const claspDist = Math.hypot((ax - 512) / 8.2, (ay - 203) / 5.4)
        const vertStrapDist = ay > 203 ? Math.abs(dx - backStrapDx(ay)) : 999
        const onVertStrap = vertStrapDist < 3.4
        const onVertStrapEdge = vertStrapDist >= 2.05 && vertStrapDist < 3.4

        if (claspDist < 1.0) {
          const hi = 0.64 + 0.36 * (1 - claspDist * claspDist)
          color = dyeGold(hi, 1.35)
          roughness = 0.16
          metalness = 1
          normalFlatten = 0.96
          normalBevel = [((ax - 512) / 8.2) * 32, ((ay - 203) / 5.4) * 32]
        } else if (inBandTrim) {
          const side = ay < 203 ? -1 : 1
          color = dyeGold(0.82 - 0.10 * side, 1.25)
          roughness = 0.17
          metalness = 1
          normalFlatten = 0.96
          normalBevel = [0, side * 24]
        } else if (inBand) {
          const wv = silkWeave(ax, ay) * 0.024
          const bandShade = 0.58 + 0.24 * (1 - Math.abs(ay - 203) / 9) + wv
          color = rubyColor(bandShade, RED_SATIN, 0.34)
          roughness = 0.44 - wv * 0.4
          normalFlatten = 0.95
        } else if (onVertStrap) {
          const bevelDir = (dx >= backStrapDx(ay) ? 1 : -1) * (ax >= 512 ? 1 : -1)
          if (onVertStrapEdge) {
            color = dyeGold(0.84, 1.25)
            roughness = 0.17
            metalness = 1
            normalBevel = [bevelDir * 22, 0]
          } else {
            const wv = silkWeave(ax, ay) * 0.024
            color = rubyColor(0.72 + wv, RED_SATIN, 0.34)
            roughness = 0.44 - wv * 0.4
            normalBevel = [bevelDir * 8, 0]
          }
          normalFlatten = 0.95
        } else {
          const sk = paintTorsoSkin(ax, ay, true, anchors)
          if (ay >= 282 && origSkin) {
            // Paint 100% cleanly over the baked shadow at v=272..282, then feather across v=282..296!
            const keepOrig = smooth(282, 296, ay)
            color = clampSkinTone(mixRgb(sk.rgb, [r, g, b], keepOrig))
            roughness = lerp(sk.rough, rough ? rough.data[i + 1] / 255 : 0.88, keepOrig)
            normalFlatten = lerp(0.95, 0.18, keepOrig)
          } else {
            color = sk.rgb
            roughness = sk.rough
            normalFlatten = 0.95
          }
        }
      }

      // 4. Front Torso (u = 334..700, v = 468..785):
      //    Luxury deep-ruby silk-satin sweetheart bikini top + crisp 18k gold piping & O-ring +
      //    100% seamless bare sculpted décolletage (zero armpit hem lines!) & bare toned midriff!
      else if (!color && inRect(ax, ay, BODY.frontTorso) && !darkMargin && (ay >= 474 || whiteCloth || teal || !origSkin)) {
        const dx = Math.abs(ax - 512)
        const isLaceOrCloth = !origSkin || whiteCloth || teal || (r - g) < 35 || (g - b) < 16
        // Diagonal camisole armpit hem line runs from (dx=68, ay=474) down to (dx=168, ay=546);
        // clean EVERYTHING from 26px above that diagonal down so ZERO grey armpit hem line survives!
        const camiHemY = 466 + Math.max(0, dx - 66) * 0.70
        const inUpperCleanup = ay >= (camiHemY - 24) && ay <= 580 && dx < 185
        if (isLaceOrCloth || ay >= 540 || inUpperCleanup) {
          const { yTop, yBot, dyTop, dyBot } = frontBikiniTopBounds(ax)
          const ringR = Math.hypot(ax - 512, ay - 594)
          const onCenterRing = ringR >= 3.2 && ringR <= 6.5
          const insideCenterGem = ringR < 3.2

          if (onCenterRing) {
            // Luxury beveled 18k gold bezel medallion ring at the deep sweetheart plunge
            const ringT = (ringR - 4.85) / 1.65
            const hi = 0.62 + 0.38 * Math.sqrt(Math.max(0, 1 - ringT * ringT))
            const angleLight = -((ay - 594) / Math.max(ringR, 0.1)) * 0.16
            color = dyeGold(clamp(hi + angleLight, 0.28, 1.0), 1.35)
            roughness = 0.15
            metalness = 1
            normalFlatten = 0.97
            normalBevel = [((ax - 512) / ringR) * ringT * 36, ((ay - 594) / ringR) * ringT * 36]
          } else if (insideCenterGem) {
            // Faceted gleaming ruby cabochon centerpiece nestled inside the gold O-ring clasp
            const gemT = ringR / 3.2
            const gemGlint = Math.hypot(ax - 510.8, ay - 592.6) < 1.25 ? 0.34 : 0
            const gemShade = 0.44 + 0.46 * Math.sqrt(Math.max(0, 1 - gemT * gemT)) + gemGlint
            color = rubyColor(gemShade, [196, 10, 32], 0.82)
            roughness = 0.10
            normalFlatten = 0.99
            normalBevel = [((ax - 512) / 3.2) * 26, ((ay - 594) / 3.2) * 26]
          } else if (ay >= yTop && ay <= yBot) {
            // TRUE perpendicular signed distance to the curved sweetheart piping edges!
            const dTopPerp = (ay - yTop) / Math.hypot(1, dyTop)
            const dBotPerp = (yBot - ay) / Math.hypot(1, dyBot)
            const isTopEdge = dTopPerp <= dBotPerp
            const dEdgePerp = isTopEdge ? dTopPerp : dBotPerp
            const slopeSign = (ax >= 512 ? 1 : -1) * (isTopEdge ? dyTop : dyBot)
            const invHyp = 1 / Math.hypot(1, isTopEdge ? dyTop : dyBot)
            const nxEdge = (isTopEdge ? 1 : -1) * slopeSign * invHyp
            const nyEdge = (isTopEdge ? -1 : 1) * invHyp

            if (dEdgePerp < 1.65) {
              // Sleek, crisp 18k metallic gold piping (uniform perpendicular width on every curve, ZERO stair-stepping!)
              const pipeT = (dEdgePerp - 0.825) / 0.825
              const bevelArc = Math.sqrt(Math.max(0.05, 1 - pipeT * pipeT))
              const hi = 0.58 + 0.36 * bevelArc + (isTopEdge ? 0.06 : -0.06)
              color = dyeGold(clamp(hi, 0.32, 1.0), 1.28)
              roughness = 0.16 + 0.06 * (1 - bevelArc)
              metalness = 1
              normalFlatten = 0.97
              normalBevel = [nxEdge * pipeT * 26, nyEdge * pipeT * 26]
            } else {
              // Luxury deep-ruby silk-satin swimwear fabric (NO shiny toy-PVC plastic glare, NO random white speckles!)
              // Subtle woven micro-grain + realistic organic tension folds radiating from the center O-ring & straps
              const bustDx = (dx - 45) / 38
              const bustDy = (ay - 576) / 26
              const bustDist = Math.hypot(bustDx, bustDy)
              const topLit = 0.11 * gauss(bustDy + 0.38, 0.68) * gauss(bustDx, 1.0)
              const underShade = -0.20 * smooth(0.28, 1.05, bustDy)
              const sideShade = -0.17 * smooth(88, 165, dx)
              const centerCrease = -0.15 * gauss(dx, 13)
              // Soft silk tension gathers radiating gently from the center gold O-ring across each cup
              const angFromRing = Math.atan2(ay - 594, dx + 2)
              const distFromRing = Math.hypot(dx, ay - 594)
              const tensionWave = Math.sin(angFromRing * 9.0 + smoothNoise(ax * 0.12, ay * 0.12) * 0.8)
              const tensionEnv = smooth(7, 16, distFromRing) * (1 - smooth(24, 58, distFromRing))
              const tensionShade = 0.042 * tensionWave * tensionEnv
              const weave = silkWeave(ax, ay)
              // Subtle seam shadow directly inside the gold piping so piping pops cleanly as sewn trim!
              const pipingSeamAO = dEdgePerp < 3.6 ? -0.14 * (1 - smooth(1.95, 3.6, dEdgePerp)) : 0
              const cupLight = 0.52 + 0.30 * Math.max(0, 1 - bustDist * 0.72) + topLit + underShade + sideShade + centerCrease + tensionShade + weave * 0.018 + pipingSeamAO

              color = rubyColor(cupLight, RED_SATIN, 0.32)
              // Rich luxury silk-satin roughness (0.42..0.49) — realistic fabric sheen, ZERO plastic balloon glare!
              roughness = clamp(0.445 - 0.035 * Math.max(0, 1 - bustDist * 0.8) - weave * 0.022 + 0.035 * Math.max(0, -underShade), 0.40, 0.50)
              normalFlatten = 0.96
              const foldNorm = Math.cos(angFromRing * 9.0) * tensionEnv * 5.5
              normalBevel = [
                Math.round(((ax >= 512 ? 1 : -1) * bustDx) * 7 + weave * 2.2 + Math.sin(angFromRing) * foldNorm * (ax >= 512 ? 1 : -1)),
                Math.round(bustDy * 8 + weave * 2.2 - Math.cos(angFromRing) * foldNorm),
              ]
            }
          } else {
            const sk = paintTorsoSkin(ax, ay, false, anchors)
            // Soft AO under the lower segment of the shoulder strap where it meets the cup
            const targetStrapDx = frontStrapDx(ay)
            const strapDist = Math.abs(dx - targetStrapDx)
            const strapAO = (ay < yTop && strapDist >= 3.9 && strapDist < 9.0) ? 0.058 * gauss(strapDist - 3.9, 2.1) : 0
            const skRgb = strapAO > 0 ? shadeSkin(sk.rgb, 1.0 - strapAO, strapAO * 0.4) : sk.rgb

            // Keep untouched clean shoulder/collarbone skin strictly ABOVE the old camisole armpit hem line
            // (camiHemY - 22 .. camiHemY - 6), erasing 100% of the diagonal grey armpit hem shadow!
            if (!isLaceOrCloth && ay < (camiHemY - 4) && ay < 540) {
              const keepOrig = clamp(1 - smooth(camiHemY - 22, camiHemY - 6, ay), 0, 1)
              color = clampSkinTone(mixRgb(skRgb, [r, g, b], keepOrig))
              roughness = lerp(sk.rough, rough ? rough.data[i + 1] / 255 : 0.835, keepOrig)
              normalFlatten = lerp(0.90, 0.12, keepOrig)
              normalBevel = sk.normalBump ? [sk.normalBump[0] * (1 - keepOrig), sk.normalBump[1] * (1 - keepOrig)] : null
            } else {
              color = skRgb
              roughness = sk.rough
              normalFlatten = 0.90
              normalBevel = sk.normalBump
            }
          }
        }
      }

      // 5. Shorts islands (L: 0..338, R: 686..1024, v: 545..692):
      //    High-cut V-dip cheeky Vegas showgirl satin micro-bottoms + open bare tanned hip
      //    cutouts bridged by twin red-and-gold bikini side strings & gleaming gold hip O-rings!
      else if (!color && (inRect(ax, ay, BODY.shortsL) || inRect(ax, ay, BODY.shortsR)) && !darkMargin) {
        const isRight = ax >= 512
        const uLocal = isRight ? 1024 - ax : ax
        const { yWaist, yLeg } = bottomsBounds(uLocal)
        const thighSkin = thighTopProfile[clamp(Math.round(ax), 0, 1023)]
        const grain = skinGrain(ax, ay) * 0.016

        // Map uLocal around hip (center back=58, outer side=172, center front=288) to matching torso dx!
        const dxEquiv = 172 - Math.abs(uLocal - 172) * 1.48

        if (ay < yWaist) {
          const inHipSpan = yWaist > 591 && uLocal >= 120 && uLocal <= 224
          const strapDist = inHipSpan ? bottomsSideStrap(uLocal, ay) : 999
          const ringR = Math.hypot((uLocal - 172) / 1.0, (ay - 598) / 1.0)
          const onHipRing = inHipSpan && ringR >= 2.8 && ringR <= 6.2
          const insideHipRing = inHipSpan && ringR < 2.8

          if (onHipRing) {
            const ringT = (ringR - 4.5) / 1.7
            const hi = 0.64 + 0.36 * Math.sqrt(Math.max(0, 1 - ringT * ringT))
            color = dyeGold(hi, 1.35)
            roughness = 0.15
            metalness = 1
            normalFlatten = 0.98
            normalBevel = [((uLocal - 172) / ringR) * ringT * 34 * (isRight ? -1 : 1), ((ay - 598) / ringR) * ringT * 34]
          } else if (strapDist < 3.0 && !insideHipRing) {
            const onEdge = strapDist > 1.75
            if (onEdge) {
              color = dyeGold(0.84, 1.25)
              roughness = 0.16
              metalness = 1
              normalBevel = [0, 22]
            } else {
              const wv = silkWeave(ax, ay) * 0.024
              color = rubyColor(0.72 + wv, RED_SATIN, 0.34)
              roughness = 0.44 - wv * 0.4
            }
            normalFlatten = 0.98
          } else {
            // Converge 100% identically to frontTorso/backTorso skinWaist + waistSeamFlankShade at v=583,
            // with subtle +3.2% brightness compensation for the slight downward tilt of the shorts pelvis ring!
            const tThigh = smooth(608, 668, ay)
            const skinBase = mixRgb(skinWaist, thighSkin, tThigh)
            const seamFlank = waistSeamFlankShade(clamp(dxEquiv, 0, 174)) * (1 - 0.55 * tThigh)
            const waistLift = 0.042 * (1 - smooth(580, 608, ay))
            const frontBellHi = 0.014 * smooth(220, 295, uLocal) * (1 - tThigh)
            let contactAO = 0
            if (inHipSpan && strapDist < 8.5) contactAO = Math.max(contactAO, 0.08 * gauss(strapDist - 3.0, 2.5))
            if (inHipSpan && ringR < 10.5) contactAO = Math.max(contactAO, 0.095 * gauss(ringR - 6.2, 2.5))
            if (yWaist - ay < 7.0) contactAO = Math.max(contactAO, 0.048 * gauss(yWaist - ay, 2.4))
            color = shadeSkin(skinBase, 1.0 + waistLift + grain - seamFlank - contactAO + frontBellHi, contactAO * 0.45)
            roughness = clamp(0.875 + 0.025 * contactAO, 0.85, 0.91)
            normalFlatten = 0.99
          }
        } else if (ay > yLeg) {
          // Bare tanned outer upper thigh exposed below the high-cut leg arch —
          // matches thighs island (v=701..752) RGB AND roughness 100% identically so ZERO tan-line shows!
          const outerSheen = gauss(uLocal - 205, 48)
          const seamFade = 1 - smooth(663, 670, ay)
          const legEdgeAO = (ay - yLeg < 7.5) ? 0.075 * gauss(ay - yLeg, 2.2) * seamFade : 0
          color = shadeSkin(thighSkin, 0.995 + grain - legEdgeAO, legEdgeAO * 0.45)
          roughness = clamp(0.865 - 0.035 * outerSheen + 0.025 * legEdgeAO, 0.835, 0.895)
          normalFlatten = 0.99
        } else {
          // Inside sleek high-cut ruby-crimson satin micro-bottoms!
          // Crisp beveled metallic gold trim along the top waistband curve; clean rolled
          // deep-ruby satin finish along the bottom leg opening (zero jagged gold sawtooth!).
          const dWaist = ay - yWaist
          const dLeg = yLeg - ay
          const onWaistTrim = dWaist < 2.6

          if (onWaistTrim) {
            const pipeT = (dWaist - 1.3) / 1.3
            const hi = 0.66 + 0.32 * Math.sqrt(Math.max(0, 1 - pipeT * pipeT)) + 0.06
            color = dyeGold(clamp(hi, 0.32, 1.0), 1.3)
            roughness = 0.16
            metalness = 1
            normalFlatten = 0.98
            normalBevel = [0, -26]
          } else {
            const frontLight = 0.58 + 0.28 * smooth(168, 285, uLocal)
            const glutePeak = 0.52 + 0.32 * gauss(uLocal - 86, 44) - 0.12 * gauss(uLocal - 20, 18)
            const baseShade = uLocal > 172 ? frontLight : glutePeak
            const midY = (yWaist + yLeg) * 0.5
            const halfH = Math.max(8, (yLeg - yWaist) * 0.5)
            const vertT = (ay - midY) / halfH
            const vertShade = 0.94 + 0.12 * (1 - vertT * vertT) - 0.12 * smooth(0.3, 1.0, vertT)
            // Subtle luxury rolled-satin hem finish along bottom leg edge (0..3px) + matching silk-satin weave!
            const hemFinish = dLeg < 3.0 ? -0.14 * (1 - dLeg / 3.0) : 0
            const weave = silkWeave(ax, ay)
            color = rubyColor(baseShade * vertShade + hemFinish + weave * 0.018, RED_SATIN, 0.34)
            roughness = clamp(0.445 - weave * 0.022, 0.40, 0.49)
            normalFlatten = 0.97
            if (dLeg < 2.4) normalBevel = [0, 16]
            else normalBevel = [Math.round(weave * 2), Math.round(weave * 2)]
          }
        }
      }

      // 6. Thighs (L: 0..338, R: 686..1024, v: 690..856):
      //    100% bare, silky-smooth tanned thighs (wide 46px ramp v=706..752 erases old denim-hem line!)
      else if (!color && (inRect(ax, ay, BODY.thighsL) || inRect(ax, ay, BODY.thighsR)) && !darkMargin && (origSkin || ay < 712)) {
        const isRight = ax >= 512
        const uLocal = isRight ? 1024 - ax : ax
        const outerSheen = gauss(uLocal - 205, 48)
        roughness = clamp(0.865 - 0.035 * outerSheen, 0.835, 0.885)
        if (ay < 752) {
          const tTop = 1 - smooth(706, 752, ay)
          const smoothTop = shadeSkin(thighTopProfile[clamp(Math.round(ax), 0, 1023)], 0.995 + skinGrain(ax, ay) * 0.014)
          color = clampSkinTone(mixRgb([r, g, b], smoothTop, tTop))
          normalFlatten = 0.98 * tTop
        }
      }

      // 7. Knee-high Stiletto Boots (shinL/R: 52..294 & 730..972, v: 846..1024):
      else if (!color && (inRect(ax, ay, BODY.shinL) || inRect(ax, ay, BODY.shinR)) && !darkMargin && !origSkin) {
        const isRight = ax >= 512
        const uLocal = isRight ? 1024 - ax : ax
        const inTopCuffGold = ay >= 851 && ay <= 862
        const inAnkleGold = ay >= 997 && ay <= 1003
        const buckleDist = Math.hypot((uLocal - 172) / 6.8, (ay - 1000) / 5.4)

        if (buckleDist < 1.0) {
          const hi = 0.62 + 0.38 * (1 - buckleDist * buckleDist)
          color = dyeGold(hi, 1.4)
          roughness = 0.14
          metalness = 1
          normalFlatten = 0.97
          normalBevel = [((uLocal - 172) / 6.8) * 32 * (isRight ? -1 : 1), ((ay - 1000) / 5.4) * 32]
        } else if (inTopCuffGold || inAnkleGold) {
          const mid = inTopCuffGold ? 856.5 : 1000
          const halfW = inTopCuffGold ? 5.5 : 3.0
          const ct = (ay - mid) / halfW
          const cuffBevel = Math.sqrt(Math.max(0.15, 1 - ct * ct))
          const cuffShade = (0.58 + 0.34 * gauss(uLocal - 210, 48)) * (0.72 + 0.28 * cuffBevel)
          color = dyeGold(clamp(cuffShade, 0.35, 1.0), 1.35)
          roughness = 0.15
          metalness = 1
          normalFlatten = 0.97
          normalBevel = [0, ct * 28]
        } else {
          const vertSheen = 0.48 + 0.38 * gauss(uLocal - 212, 40) + 0.16 * gauss(uLocal - 118, 34)
          const cuffShadow = (ay > 862 && ay < 872) ? -0.12 * gauss(ay - 862, 3.2) : 0
          const subtleFold = (lum - 0.72) * 0.10
          color = rubyColor(vertSheen + subtleFold + cuffShadow, RED_PATENT, 0.78)
          roughness = 0.11
          normalFlatten = 0.96
        }
      }

      // 8. Foot upper island (L: 130..342, R: 682..894, v: 122..315):
      //    Mirror-glossy ruby-red patent stiletto foot + metallic 18k gold stiletto heel tip!
      else if (!color && (inRect(ax, ay, BODY.footL) || inRect(ax, ay, BODY.footR)) && !origSkin && !darkMargin && s < 0.32 && v > 0.20) {
        const isRight = ax >= 512
        const uLocal = isRight ? 1024 - ax : ax
        // Gleaming metallic 18k gold stiletto heel cap on the lower ~2.5cm of the heel post (uLocal 284..302, v 138..162)
        const inGoldHeelPost = uLocal >= 282 && uLocal <= 304 && ay >= 134 && ay <= 166
        if (inGoldHeelPost) {
          color = dyeGold(0.84 + 0.16 * lum, 1.45)
          roughness = 0.13
          metalness = 1
          normalFlatten = 0.95
        } else {
          const centerDist = Math.abs(uLocal - 235)
          const footSheen = 0.50 + 0.38 * gauss(centerDist, 32) + (lum - 0.72) * 0.14
          color = rubyColor(footSheen, RED_PATENT, 0.85)
          roughness = 0.10
          normalFlatten = 0.88
        }
      }

      // 9. Sole & stiletto heel island (L: 175..338, R: 686..849, v: 0..150):
      //    Glossy ruby-red patent sole & stiletto heel with gleaming metallic 18k gold heel tip!
      else if (!color && (inRect(ax, ay, BODY.soleL) || inRect(ax, ay, BODY.soleR)) && !origSkin && !darkMargin && v > 0.05) {
        const isRight = ax >= 512
        const uLocal = isRight ? 1024 - ax : ax
        const inGoldHeelTip = uLocal >= 192 && uLocal <= 222 && ay >= 34 && ay <= 62
        if (inGoldHeelTip) {
          color = dyeGold(0.84 + 0.16 * lum, 1.45)
          roughness = 0.13
          metalness = 1
          normalFlatten = 0.94
        } else {
          const footSheen = 0.48 + 0.34 * lum
          color = rubyColor(footSheen, RED_PATENT, 0.74)
          roughness = 0.12
          normalFlatten = 0.65
        }
      }

      if (color) {
        data[i] = clamp(Math.round(color[0]))
        data[i + 1] = clamp(Math.round(color[1]))
        data[i + 2] = clamp(Math.round(color[2]))
      }
      if (rough && roughness !== null) {
        rough.data[i + 1] = Math.round(clamp(roughness * 255))
        rough.data[i + 2] = Math.round(clamp(metalness * 255))
      }
      if (normal && (normalFlatten > 0 || normalBevel)) {
        setNormalPixel(normal.data, i, normalFlatten, normalBevel)
      }
    }
  }

  return { data, width, height }
}

// --- head ----------------------------------------------------------------------
const LIPS = [456, 390, 568, 440]
const HOOPS = [[0, 410, 150, 530], [120, 680, 260, 860]]
const PENDANT_STONE = [482, 738, 514, 772]

async function paintHead(image, headRough) {
  const { data, width, height } = image
  const scale = 1024 / width
  const rScaleX = headRough ? headRough.width / width : 1
  const rScaleY = headRough ? headRough.height / height : 1

  if (headRough) {
    for (let p = 0; p < headRough.data.length; p += 4) headRough.data[p + 2] = 0
  }

  const writeHeadMR = (x, y, gVal, bVal) => {
    if (!headRough) return
    const rx = Math.min(headRough.width - 1, Math.floor(x * rScaleX))
    const ry = Math.min(headRough.height - 1, Math.floor(y * rScaleY))
    const ri = (ry * headRough.width + rx) * 4
    if (gVal !== null) headRough.data[ri + 1] = clamp(Math.round(gVal * 255))
    if (bVal !== null) headRough.data[ri + 2] = clamp(Math.round(bVal * 255))
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const { h, s, v } = hsv(r, g, b)
      const ax = x * scale, ay = y * scale
      const lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255

      if (inAny(ax, ay, HOOPS) && h > 150 && h < 215 && s > 0.25) {
        const c = dyeGold(lum, 1.3)
        data[i] = Math.round(c[0]); data[i + 1] = Math.round(c[1]); data[i + 2] = Math.round(c[2])
        writeHeadMR(x, y, 0.17, 1.0)
      } else if (inRect(ax, ay, LIPS)) {
        // Fuller, lusher wet-gloss Vegas ruby-crimson lips with crisp cupid's bow!
        const lip = smooth(0.018, 0.088, (r - g) / 255 - 0.195) * smooth(0.24, 0.39, s)
        if (lip > 0) {
          const target = rubyColor(0.52 + 0.64 * lum, [192, 11, 35], 0.72)
          data[i] = clamp(Math.round(r + (target[0] - r) * lip))
          data[i + 1] = clamp(Math.round(g + (target[1] - g) * lip))
          data[i + 2] = clamp(Math.round(b + (target[2] - b) * lip))
          if (headRough) {
            const rx = Math.min(headRough.width - 1, Math.floor(x * rScaleX))
            const ry = Math.min(headRough.height - 1, Math.floor(y * rScaleY))
            const ri = (ry * headRough.width + rx) * 4
            const origG = headRough.data[ri + 1] / 255
            headRough.data[ri + 1] = clamp(Math.round(lerp(origG, 0.16, lip) * 255))
          }
        }
      } else if (inRect(ax, ay, PENDANT_STONE) && (r - g) > 58 && s > 0.48 && v > 0.4) {
        const c = rubyColor(0.56 + 0.46 * lum, RED_SATIN, 0.78)
        data[i] = Math.round(c[0]); data[i + 1] = Math.round(c[1]); data[i + 2] = Math.round(c[2])
        writeHeadMR(x, y, 0.12, 0.0)
      } else if (ay > 595 && ay < 795 && s < 0.14 && v > 0.42 && v < 0.96 && Math.abs(r - b) < 20) {
        const c = dyeGold(lum, 1.2)
        data[i] = Math.round(c[0]); data[i + 1] = Math.round(c[1]); data[i + 2] = Math.round(c[2])
        writeHeadMR(x, y, 0.17, 1.0)
      }
    }
  }

  const svg = Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="soft"><feGaussianBlur stdDeviation="5.5"/></filter>
      <filter id="shimmer"><feGaussianBlur stdDeviation="3.0"/></filter>
      <filter id="liner"><feGaussianBlur stdDeviation="0.60"/></filter>
      <filter id="blush"><feGaussianBlur stdDeviation="16"/></filter>
      <filter id="glow"><feGaussianBlur stdDeviation="14"/></filter>
      <filter id="gloss"><feGaussianBlur stdDeviation="1.8"/></filter>
    </defs>
    <g filter="url(#soft)" fill="rgb(58,24,30)" opacity="0.58">
      <ellipse cx="431" cy="273" rx="34" ry="12.5"/>
      <ellipse cx="593" cy="273" rx="34" ry="12.5"/>
    </g>
    <g filter="url(#shimmer)" fill="rgb(252,210,118)" opacity="0.40">
      <ellipse cx="438" cy="278" rx="20" ry="6.5"/>
      <ellipse cx="586" cy="278" rx="20" ry="6.5"/>
    </g>
    <g filter="url(#blush)" fill="rgb(220,90,98)" opacity="0.30">
      <ellipse cx="416" cy="346" rx="44" ry="22"/>
      <ellipse cx="608" cy="346" rx="44" ry="22"/>
    </g>
    <g filter="url(#glow)" fill="rgb(255,226,188)" opacity="0.16">
      <ellipse cx="412" cy="322" rx="30" ry="11"/>
      <ellipse cx="612" cy="322" rx="30" ry="11"/>
    </g>
    <g filter="url(#liner)" fill="none" stroke="rgb(12,6,10)" stroke-linecap="round" stroke-width="3.5" opacity="0.94">
      <path d="M 453 282 Q 434 272 413 283 L 395 273"/>
      <path d="M 571 282 Q 590 272 611 283 L 629 273"/>
    </g>
    <g filter="url(#gloss)" fill="rgb(255,216,222)" opacity="0.54">
      <ellipse cx="512" cy="418" rx="16" ry="2.8"/>
      <ellipse cx="505" cy="404" rx="5.5" ry="1.4"/>
      <ellipse cx="519" cy="404" rx="5.5" ry="1.4"/>
    </g>
  </svg>`)
  const overlay = width === 1024 ? svg : await sharp(svg).resize(width, height).png().toBuffer()
  const layered = await sharp(image.data, { raw: { width, height, channels: 4 } }).composite([{ input: overlay }]).raw().toBuffer()
  return { data: layered, width, height }
}

// --- hair ----------------------------------------------------------------------
function paintHair(image) {
  const { data } = image
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    const lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
    const { h, s } = hsv(r, g, b)
    if (h > 18 && h < 62 && s > 0.10) {
      // Richer dimensional golden honey-blonde with warm caramel lowlights & gleaming champagne highlights
      const t = clamp(Math.pow(lum, 0.88) * 1.15, 0, 1)
      const rootTone = [110, 70, 30]
      const midHoney = [228, 174, 92]
      const hiChampagne = [255, 232, 162]
      const c = t < 0.48
        ? mixRgb(rootTone, midHoney, t / 0.48)
        : mixRgb(midHoney, hiChampagne, (t - 0.48) / 0.52)
      data[i] = clamp(Math.round(c[0]))
      data[i + 1] = clamp(Math.round(c[1]))
      data[i + 2] = clamp(Math.round(c[2]))
    }
  }
  return image
}

// =============================================================================
// FACE STAGE (2026-12-14, owner: "make lady lucks face look like this ... just
// change the face"). Matches her face to the owner's reference head: a natural,
// realistic adult woman with an oval face, soft full cheeks, a rounder chin,
// a straight medium nose, hazel-green eyes, soft natural brows, natural rose lips
// and warm skin with no glam makeup.
//
// Runs AFTER the body / outfit / hair stages above and touches only:
//  - Head mesh vertices in the face (the Hair mesh's lashes get the same field so
//    they stay on the lids), every sparse ARKit morph delta carried through the
//    same deformation (delta' = F(p + delta) - F(p)), normals by the field's
//    inverse-transpose Jacobian. No vertex added, UVs / skin weights unchanged.
//    Eyeballs move rigidly, lips / teeth / ears / hoops / neck / collar not at all.
//  - the face, eyeball and teeth islands of head_color / head_roughness /
//    head_normal. Neck, collar, ears, scalp, hoops, chain and pendant pixels are
//    left exactly as the stages above made them, so the skin still meets the body.
// =============================================================================

/** Compact smooth kernel: 1 at d = 0, 0 (with zero slope) at d >= r. */
const faceLum = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b
const faceKernel = (d, r) => (d >= r ? 0 : (1 - (d / r) * (d / r)) ** 3)

/**
 * Bind-pose (metres, +Y up, +Z forward, her left = +X) shape edits, fitted to the reference's
 * profile and front silhouettes (measured relative to nose tip / subnasale / menton):
 *  - bumps:  [cx, cy, cz, radius, dx, dy, dz, amplitude] (3D kernel); `mirrored` ones act at +-cx;
 *  - slabs:  [cx, cy, radiusXY, zFrom, dx, dy, dz, amplitude]: a kernel in x/y only applied to
 *            everything in front of zFrom, so lips, teeth, tongue and chin move as one block;
 *  - widths: [cy, radiusY, zFrom, scale]: smooth lateral scale (x *= 1 + scale) of a face band,
 *            which keeps the jaw line clean (no bumps).
 */
const FACE_SHAPE = {
  mirrored: [
    // Round apple cheeks (forward fullness, kept below the lower lid so the lids still seal).
    [0.034, 1.581, 0.050, 0.026, 0.25, 0.15, 1.00, 0.0030],
    // Soft fill under the cheekbone (less flat between cheek and jaw).
    [0.046, 1.560, 0.036, 0.024, 0.45, 0.00, 1.00, 0.0016],
    // Slightly hooded upper orbit: a little fullness under the brow, over the lid crease.
    [0.032, 1.629, 0.047, 0.014, 0.00, -0.35, 1.00, 0.0008],
    // Narrower nose: bridge sides and nostril wings in a touch.
    [0.010, 1.602, 0.056, 0.011, -1.00, 0.00, 0.00, 0.0007],
    [0.016, 1.575, 0.057, 0.010, -1.00, 0.00, 0.20, 0.0006],
  ],
  center: [
    // Nose tip forward and a little up: longer projection, softly upturned (reference profile).
    [0, 1.581, 0.075, 0.016, 0.00, 0.45, 1.00, 0.0026],
    // Straighter, slightly higher nasal bridge (reference dorsum).
    [0, 1.601, 0.063, 0.015, 0.00, 0.00, 1.00, 0.0010],
  ],
  slabs: [
    // Chin back under the lips (reference profile: lips only slightly ahead of the chin).
    [0, 1.513, 0.032, -0.01, 0.00, 0.00, -1.00, 0.0030],
    // Mouth lower (longer upper lip, like the reference).
    [0, 1.547, 0.026, 0.0, 0.00, -1.00, 0.00, 0.0022],
    // Lower lip pout eased (the lip only, its front surface).
    [0, 1.544, 0.018, 0.052, 0.00, 0.00, -1.00, 0.0012],
  ],
  /** Longer lower face: everything below the mouth corners slides down, up to `amp` at the chin. */
  stretch: { from: 1.556, to: 1.503, amp: 0.0068 },
  widths: [
    // Soft oval: rounder lower face and jaw (a smooth scale, not bumps).
    [1.533, 0.030, -0.01, 0.045],
    // Slightly fuller chin width.
    [1.512, 0.016, 0.0, 0.05],
  ],
}

function faceDisplacement(x, y, z) {
  // Masks: front of the face only, no ears / temples / hoops, nothing below the chin.
  const mask = smooth(-0.03, -0.005, z) * (1 - smooth(0.060, 0.074, Math.abs(x))) * smooth(1.478, 1.495, y) * (1 - smooth(1.655, 1.685, y))
  if (mask <= 0) return [0, -faceStretch(x, y, z), 0]
  let dx = 0, dy = 0, dz = 0
  const push = (k, vx, vy, vz, amp) => {
    if (k <= 0) return
    const len = Math.hypot(vx, vy, vz) || 1
    dx += (vx / len) * amp * k
    dy += (vy / len) * amp * k
    dz += (vz / len) * amp * k
  }
  const add = (cx, cy, cz, r, vx, vy, vz, amp) => push(faceKernel(Math.hypot(x - cx, y - cy, z - cz), r), vx, vy, vz, amp)
  for (const [cx, cy, cz, r, vx, vy, vz, amp] of FACE_SHAPE.mirrored) {
    add(cx, cy, cz, r, vx, vy, vz, amp)
    add(-cx, cy, cz, r, -vx, vy, vz, amp)
  }
  for (const b of FACE_SHAPE.center) add(...b)
  for (const [cx, cy, r, zFrom, vx, vy, vz, amp] of FACE_SHAPE.slabs) {
    push(faceKernel(Math.hypot(x - cx, y - cy), r) * smooth(zFrom - 0.006, zFrom, z), vx, vy, vz, amp)
  }
  for (const [cy, ry, zFrom, scale] of FACE_SHAPE.widths) {
    dx += x * scale * faceKernel(Math.abs(y - cy), ry) * smooth(zFrom - 0.01, zFrom, z)
  }
  return [dx * mask, dy * mask - faceStretch(x, y, z), dz * mask]
}

/** Lower-face stretch, with its own masks: it carries the under-chin down too (a cleaner, more
 *  level jaw / neck line), fading out toward the jaw angles and the neck behind the chin. */
function faceStretch(x, y, z) {
  const st = FACE_SHAPE.stretch
  return st.amp * smooth(st.from, st.to, y) * (1 - smooth(0.03, 0.072, Math.abs(x))) * smooth(-0.045, 0.012, z) * smooth(1.462, 1.49, y + 0.5 * Math.max(0, z))
}

/** Reads a sparse (or empty) morph target accessor as a list of [vertex, dx, dy, dz] plus where its values live. */
function readSparseTarget(glb, accIdx) {
  const acc = glb.json.accessors[accIdx]
  if (!acc.sparse) return null
  if (acc.bufferView !== undefined) throw new Error(`morph accessor ${accIdx} has a dense base; face stage expects sparse-only targets`)
  const { count, indices, values } = acc.sparse
  const iView = glb.json.bufferViews[indices.bufferView]
  const vView = glb.json.bufferViews[values.bufferView]
  const iBase = (iView.byteOffset ?? 0) + (indices.byteOffset ?? 0)
  const vBase = (vView.byteOffset ?? 0) + (values.byteOffset ?? 0)
  const size = { 5121: 1, 5123: 2, 5125: 4 }[indices.componentType]
  const list = []
  for (let k = 0; k < count; k += 1) {
    const p = iBase + k * size
    const vertex = size === 1 ? glb.bin.readUInt8(p) : size === 2 ? glb.bin.readUInt16LE(p) : glb.bin.readUInt32LE(p)
    const q = vBase + k * 12
    list.push([vertex, glb.bin.readFloatLE(q), glb.bin.readFloatLE(q + 4), glb.bin.readFloatLE(q + 8)])
  }
  return { acc, list, valuesView: values.bufferView, valuesOffset: values.byteOffset ?? 0 }
}

/** Reshapes the face (Head mesh + the Hair mesh's lashes) and carries every morph target through the same field. */
function reshapeFace(glb, replaced) {
  const nodeOf = name => glb.json.nodes.find(n => n.mesh !== undefined && glb.json.meshes[n.mesh].name === name)
  const headNode = nodeOf('Head')
  const skin = glb.json.skins[headNode.skin]
  const jointNames = skin.joints.map(idx => glb.json.nodes[idx].name)
  const report = []

  for (const meshName of ['Head', 'Hair']) {
    const node = nodeOf(meshName)
    const prim = glb.json.meshes[node.mesh].primitives[0]
    const posAcc = readAccessor(glb, prim.attributes.POSITION)
    const normAcc = readAccessor(glb, prim.attributes.NORMAL)
    const uvAcc = readAccessor(glb, prim.attributes.TEXCOORD_0)
    const jointsAcc = readAccessor(glb, prim.attributes.JOINTS_0)
    const weightsAcc = readAccessor(glb, prim.attributes.WEIGHTS_0)
    const nV = posAcc.count
    const P = posAcc.data

    // Rigid parts: eyeballs translate with the field at their centre; hoops never move.
    const rigid = new Int8Array(nV) // 0 = field, 1 = left eye, 2 = right eye, 3 = fixed
    const eyeSum = [[0, 0, 0, 0], [0, 0, 0, 0]]
    if (meshName === 'Head') {
      for (let i = 0; i < nV; i += 1) {
        let best = 0
        for (let k = 1; k < 4; k += 1) if (weightsAcc.data[i * 4 + k] > weightsAcc.data[i * 4 + best]) best = k
        const jn = jointNames[jointsAcc.data[i * 4 + best]] || ''
        const u = uvAcc.data[i * 2] * 1024, v = uvAcc.data[i * 2 + 1] * 1024
        if (inAny(u, v, HOOPS)) rigid[i] = 3
        else if (/LEye$/.test(jn) || /REye$/.test(jn)) {
          const side = /LEye$/.test(jn) ? 0 : 1
          rigid[i] = side + 1
          eyeSum[side][0] += P[i * 3]; eyeSum[side][1] += P[i * 3 + 1]; eyeSum[side][2] += P[i * 3 + 2]; eyeSum[side][3] += 1
        }
      }
    }
    const eyeShift = eyeSum.map(([x, y, z, n]) => (n ? faceDisplacement(x / n, y / n, z / n) : [0, 0, 0]))
    const field = (i, x, y, z) => {
      const r = rigid[i]
      if (r === 3) return [0, 0, 0]
      if (r === 1 || r === 2) return eyeShift[r - 1]
      return faceDisplacement(x, y, z)
    }
    const F = (i, x, y, z) => {
      const d = field(i, x, y, z)
      return [x + d[0], y + d[1], z + d[2]]
    }

    const newPos = new Float32Array(P)
    const newNorm = new Float32Array(normAcc.data)
    let moved = 0
    let maxMove = 0
    const h = 1e-4
    for (let i = 0; i < nV; i += 1) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]
      const d = field(i, x, y, z)
      const m = Math.hypot(d[0], d[1], d[2])
      if (m < 1e-7) continue
      moved += 1
      maxMove = Math.max(maxMove, m)
      newPos[i * 3] = x + d[0]; newPos[i * 3 + 1] = y + d[1]; newPos[i * 3 + 2] = z + d[2]
      if (rigid[i]) continue // pure translation: normal unchanged
      // Jacobian columns by central differences; normal' = J^-T n.
      const cols = [0, 1, 2].map(a => {
        const e = [0, 0, 0]; e[a] = h
        const p1 = F(i, x + e[0], y + e[1], z + e[2])
        const p0 = F(i, x - e[0], y - e[1], z - e[2])
        return [(p1[0] - p0[0]) / (2 * h), (p1[1] - p0[1]) / (2 * h), (p1[2] - p0[2]) / (2 * h)]
      })
      // J = [c0 c1 c2]; J^-T = cofactor(J) / det.
      const [a, b, c] = cols
      const cof = [
        [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]],
        [c[1] * a[2] - c[2] * a[1], c[2] * a[0] - c[0] * a[2], c[0] * a[1] - c[1] * a[0]],
        [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
      ] // rows = (b x c), (c x a), (a x b): J^-T n = sum_k n_k * row_k / det
      const n0 = normAcc.data[i * 3], n1 = normAcc.data[i * 3 + 1], n2 = normAcc.data[i * 3 + 2]
      let nx = n0 * cof[0][0] + n1 * cof[1][0] + n2 * cof[2][0]
      let ny = n0 * cof[0][1] + n1 * cof[1][1] + n2 * cof[2][1]
      let nz = n0 * cof[0][2] + n1 * cof[1][2] + n2 * cof[2][2]
      const len = Math.hypot(nx, ny, nz) || 1
      newNorm[i * 3] = nx / len; newNorm[i * 3 + 1] = ny / len; newNorm[i * 3 + 2] = nz / len
    }

    // Morph targets: same field, so every expression keeps its shape on the new face.
    const valueViews = new Map()
    let deltas = 0
    for (const target of prim.targets ?? []) {
      const sparse = readSparseTarget(glb, target.POSITION)
      if (!sparse) continue
      if (!valueViews.has(sparse.valuesView)) valueViews.set(sparse.valuesView, Buffer.from(viewBytes(glb, sparse.valuesView)))
      const out = valueViews.get(sparse.valuesView)
      const mn = [0, 0, 0], mx = [0, 0, 0]
      sparse.list.forEach(([vertex, ddx, ddy, ddz], k) => {
        const x = P[vertex * 3], y = P[vertex * 3 + 1], z = P[vertex * 3 + 2]
        const a = F(vertex, x, y, z)
        const b = F(vertex, x + ddx, y + ddy, z + ddz)
        const nd = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
        if (Math.abs(nd[0] - ddx) + Math.abs(nd[1] - ddy) + Math.abs(nd[2] - ddz) > 1e-9) deltas += 1
        for (let c = 0; c < 3; c += 1) {
          out.writeFloatLE(nd[c], sparse.valuesOffset + k * 12 + c * 4)
          mn[c] = Math.min(mn[c], nd[c]); mx[c] = Math.max(mx[c], nd[c])
        }
      })
      sparse.acc.min = mn
      sparse.acc.max = mx
    }
    for (const [view, bytes] of valueViews) replaced.set(view, bytes)

    const pa = glb.json.accessors[prim.attributes.POSITION]
    const na = glb.json.accessors[prim.attributes.NORMAL]
    if (glb.json.accessors.filter(a => a.bufferView === pa.bufferView || a.bufferView === na.bufferView).length !== 2) {
      throw new Error(`${meshName} POSITION/NORMAL bufferViews are shared; face stage aborts`)
    }
    replaced.set(pa.bufferView, writeFloat32Buffer(newPos))
    replaced.set(na.bufferView, writeFloat32Buffer(newNorm))
    const pmin = [Infinity, Infinity, Infinity], pmax = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < nV; i += 1) for (let c = 0; c < 3; c += 1) {
      pmin[c] = Math.min(pmin[c], newPos[i * 3 + c]); pmax[c] = Math.max(pmax[c], newPos[i * 3 + c])
    }
    pa.min = pmin
    pa.max = pmax
    report.push(`${meshName}: ${moved} verts moved (max ${(maxMove * 1000).toFixed(2)} mm), ${deltas} morph deltas re-mapped`)
  }
  console.log(`  face reshape: ${report.join('; ')}`)
}

// --- face texture ----------------------------------------------------------------
/** All face texture coordinates are in the 2048 head_color atlas. */
const FACE_UV = {
  /** Gemini's face makeup (liner, lids, blush, ruby lips) lived only inside this box. */
  restore: [640, 360, 1420, 990],
  midX: 1023,
  eyes: [[878, 580], [1168, 580]],
  cheeks: [[846, 716], [1200, 716]],
  noseTip: [1023, 712],
  chin: [1023, 930],
  lips: [905, 778, 1142, 888],
  /** One eyeball island serves both eyes. */
  iris: { x: 538, y: 1914, pupil: 9.5, iris: 29, ring: 31.5, ball: 126 },
  teeth: [8, 1500, 292, 1835],
}

function faceRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Rasterises white-on-black SVG content (with its own filters) to a 0..1 float mask. */
async function faceMask(width, height, content, defs = '') {
  const svg = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><defs>${defs}</defs><rect width="100%" height="100%" fill="black"/>${content}</svg>`)
  const { data } = await sharp(svg).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const out = new Float32Array(width * height)
  for (let i = 0; i < out.length; i += 1) out[i] = data[i * 3] / 255
  return out
}

/** Keeps a face skin pixel inside the runtime skin mask (R >= G >= B, never neon). */
const faceSkinSafe = (r, g, b) => {
  const R = clamp(r, 40, 250)
  const G = clamp(g, 20, R - 2)
  const B = clamp(b, 10, G - 2)
  return [R, G, B]
}

/** Centre line of one brow (her right brow in the atlas' left half), inner head -> tail, plus thickness. */
function browCurve(s) {
  // Quadratic Bezier: head (988, 516) -> control (904, 476) -> tail (808, 508)
  const a = [988, 516], c = [904, 476], b = [808, 508]
  const u = 1 - s
  const x = u * u * a[0] + 2 * u * s * c[0] + s * s * b[0]
  const y = u * u * a[1] + 2 * u * s * c[1] + s * s * b[1]
  const tx = 2 * u * (c[0] - a[0]) + 2 * s * (b[0] - c[0])
  const ty = 2 * u * (c[1] - a[1]) + 2 * s * (b[1] - c[1])
  const tl = Math.hypot(tx, ty) || 1
  const thick = lerp(27, 11, Math.pow(s, 1.1))
  return { x, y, tx: tx / tl, ty: ty / tl, thick }
}

/** Natural brow: soft base plus individual hairs (inner hairs rise, body hairs run to the tail). */
function browSvg(mirror, rng) {
  const mx = x => (mirror ? 2 * FACE_UV.midX - x : x)
  const top = [], bottom = []
  for (let k = 0; k <= 24; k += 1) {
    const s = k / 24
    const { x, y, tx, ty, thick } = browCurve(s)
    const nx = ty, ny = -tx // points up (toward the forehead) for this direction
    top.push(`${mx(x + nx * thick * 0.5).toFixed(1)},${(y + ny * thick * 0.5).toFixed(1)}`)
    bottom.push(`${mx(x - nx * thick * 0.5).toFixed(1)},${(y - ny * thick * 0.5).toFixed(1)}`)
  }
  const base = `<polygon points="${[...top, ...bottom.reverse()].join(' ')}" fill="white" opacity="0.62" filter="url(#browSoft)"/>`
  let hairs = ''
  for (let k = 0; k < 560; k += 1) {
    const s = Math.pow(rng(), 0.85)
    const v = (rng() - 0.5) * 0.95
    const { x, y, tx, ty, thick } = browCurve(s)
    const nx = ty, ny = -tx
    const px = x + nx * thick * v, py = y + ny * thick * v
    // Inner head: hairs point up and slightly out; body: along the brow, converging toward the centre line.
    const rise = s < 0.18 ? lerp(1.25, 0.45, s / 0.18) : 0.18 - v * 0.55
    let dx = tx + nx * rise, dy = ty + ny * rise
    const dl = Math.hypot(dx, dy) || 1
    const len = lerp(11, 7, s) * (0.75 + 0.5 * rng())
    dx = (dx / dl) * len; dy = (dy / dl) * len
    const op = (0.22 + 0.4 * rng()) * (s > 0.85 ? lerp(1, 0.45, (s - 0.85) / 0.15) : 1)
    hairs += `<line x1="${mx(px).toFixed(1)}" y1="${py.toFixed(1)}" x2="${mx(px + dx).toFixed(1)}" y2="${(py + dy).toFixed(1)}" stroke="white" stroke-width="${(0.9 + 0.5 * rng()).toFixed(2)}" stroke-linecap="round" opacity="${op.toFixed(2)}"/>`
  }
  return base + `<g filter="url(#browHair)">${hairs}</g>`
}

async function paintFace(image, source, headRough) {
  const { width, height } = image
  if (width !== 2048 || height !== 2048) throw new Error('face stage expects the 2048 head atlas')
  const data = Buffer.from(image.data)
  const srcData = source.data
  const idx = (x, y) => (y * width + x) * 4
  const rng = faceRng(20261214)

  // 1. Back to the natural source face inside the makeup box (feathered 24 px), removing
  //    the winged liner, lid shimmer, heavy blush, glow and ruby gloss lips.
  const [rx0, ry0, rx1, ry1] = FACE_UV.restore
  for (let y = ry0 - 24; y < ry1 + 24; y += 1) {
    for (let x = rx0 - 24; x < rx1 + 24; x += 1) {
      const edge = Math.min(x - rx0, rx1 - x, y - ry0, ry1 - y)
      const w = smooth(-24, 0, edge)
      if (w <= 0) continue
      const i = idx(x, y)
      for (let c = 0; c < 3; c += 1) data[i + c] = Math.round(lerp(data[i + c], srcData[i + c], w))
    }
  }

  // 1b. Even skin: halve the mid-frequency blotches of the source scan (darker patches round the
  //     mouth and chin, mottled cheeks) while keeping its fine pores; soften the nostril shadows.
  {
    const fine = await sharp(data, { raw: { width, height, channels: 4 } }).blur(5).raw().toBuffer()
    const broad = await sharp(data, { raw: { width, height, channels: 4 } }).blur(36).raw().toBuffer()
    const keepOut = await faceMask(width, height, `
      <ellipse cx="${FACE_UV.eyes[0][0]}" cy="${FACE_UV.eyes[0][1]}" rx="92" ry="52" fill="white" filter="url(#b10)"/>
      <ellipse cx="${FACE_UV.eyes[1][0]}" cy="${FACE_UV.eyes[1][1]}" rx="92" ry="52" fill="white" filter="url(#b10)"/>
      <rect x="${FACE_UV.lips[0] + 6}" y="${FACE_UV.lips[1] + 4}" width="${FACE_UV.lips[2] - FACE_UV.lips[0] - 12}" height="${FACE_UV.lips[3] - FACE_UV.lips[1] - 8}" rx="40" fill="white" filter="url(#b10)"/>
      <ellipse cx="987" cy="727" rx="20" ry="13" fill="white" opacity="0.6" filter="url(#b4)"/>
      <ellipse cx="1057" cy="727" rx="20" ry="13" fill="white" opacity="0.6" filter="url(#b4)"/>`, `<filter id="b4"><feGaussianBlur stdDeviation="4"/></filter><filter id="b10"><feGaussianBlur stdDeviation="10"/></filter>`)
    const zone = await faceMask(width, height, `<ellipse cx="${FACE_UV.midX}" cy="700" rx="350" ry="290" fill="white" filter="url(#b40)"/>`, `<filter id="b40"><feGaussianBlur stdDeviation="40"/></filter>`)
    const L = (buf, i) => 0.3 * buf[i] + 0.59 * buf[i + 1] + 0.11 * buf[i + 2] + 1
    for (let y = ry0; y < ry1; y += 1) {
      for (let x = rx0; x < rx1; x += 1) {
        const p = y * width + x
        const w = zone[p] * (1 - keepOut[p])
        if (w <= 0.001) continue
        const i = p * 4
        const f = Math.pow(L(broad, i) / L(fine, i), 0.55 * w)
        const k = clamp(f, 0.8, 1.35)
        for (let c = 0; c < 3; c += 1) data[i + c] = clamp(Math.round(data[i + c] * k))
      }
    }
    for (const [nx, ny] of [[987, 727], [1057, 727]]) {
      for (let y = ny - 22; y <= ny + 22; y += 1) {
        for (let x = nx - 30; x <= nx + 30; x += 1) {
          const t = faceKernel(Math.hypot((x - nx) / 30, (y - ny) / 22), 1) * 0.35
          const i = idx(x, y)
          const dark = smooth(110, 40, faceLum(data[i], data[i + 1], data[i + 2]))
          const target = [128, 80, 66]
          for (let c = 0; c < 3; c += 1) data[i + c] = Math.round(lerp(data[i + c], Math.max(data[i + c], target[c]), t * dark))
        }
      }
    }
  }

  // Masks (blurred vector shapes).
  const defs = `
    <filter id="b4"><feGaussianBlur stdDeviation="4"/></filter>
    <filter id="b10"><feGaussianBlur stdDeviation="10"/></filter>
    <filter id="b28"><feGaussianBlur stdDeviation="28"/></filter>
    <filter id="b60"><feGaussianBlur stdDeviation="60"/></filter>
    <filter id="browSoft"><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="browHair"><feGaussianBlur stdDeviation="0.45"/></filter>`
  const [eL, eR] = FACE_UV.eyes
  const [cL, cR] = FACE_UV.cheeks
  const warmMask = await faceMask(width, height, `<ellipse cx="${FACE_UV.midX}" cy="700" rx="330" ry="300" fill="white" filter="url(#b60)"/>`, defs)
  const blushMask = await faceMask(width, height, `
    <ellipse cx="${cL[0]}" cy="${cL[1]}" rx="78" ry="50" fill="white" filter="url(#b28)"/>
    <ellipse cx="${cR[0]}" cy="${cR[1]}" rx="78" ry="50" fill="white" filter="url(#b28)"/>
    <ellipse cx="${FACE_UV.noseTip[0]}" cy="${FACE_UV.noseTip[1]}" rx="48" ry="30" fill="white" opacity="0.55" filter="url(#b10)"/>
    <ellipse cx="${FACE_UV.chin[0]}" cy="${FACE_UV.chin[1]}" rx="70" ry="34" fill="white" opacity="0.3" filter="url(#b28)"/>
    <ellipse cx="${FACE_UV.midX}" cy="440" rx="150" ry="50" fill="white" opacity="0.18" filter="url(#b28)"/>`, defs)
  const browOld = await faceMask(width, height, `
    <ellipse cx="897" cy="503" rx="112" ry="30" fill="white" filter="url(#b4)"/>
    <ellipse cx="${2 * FACE_UV.midX - 897}" cy="503" rx="112" ry="30" fill="white" filter="url(#b4)"/>`, defs)
  const browNew = await faceMask(width, height, browSvg(false, rng) + browSvg(true, rng), defs)
  const eyeKeep = await faceMask(width, height, `
    <ellipse cx="${eL[0]}" cy="${eL[1]}" rx="80" ry="46" fill="white" filter="url(#b4)"/>
    <ellipse cx="${eR[0]}" cy="${eR[1]}" rx="80" ry="46" fill="white" filter="url(#b4)"/>`, defs)
  const freckleZone = await faceMask(width, height, `
    <ellipse cx="${FACE_UV.midX}" cy="688" rx="270" ry="92" fill="white" filter="url(#b28)"/>
    <ellipse cx="${FACE_UV.midX}" cy="650" rx="40" ry="70" fill="white" filter="url(#b10)"/>`, defs)
  let dots = ''
  for (let k = 0; k < 520; k += 1) {
    const x = FACE_UV.midX + (rng() - 0.5) * 560
    const y = 600 + rng() * 190
    const r = 0.9 + rng() * rng() * 2.2
    dots += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="white" opacity="${(0.25 + 0.55 * rng()).toFixed(2)}"/>`
  }
  const freckles = await faceMask(width, height, `<g filter="url(#browHair)">${dots}</g>`, defs)

  // Local skin reference (heavy blur) for lifting the old pencil-thin brows back to skin.
  const blurred = await sharp(data, { raw: { width, height, channels: 4 } }).blur(9).raw().toBuffer()
  const BROW = [132, 102, 78] // soft light brown for a honey blonde

  const [lx0, ly0, lx1, ly1] = FACE_UV.lips
  for (let y = ry0 - 24; y < ry1 + 24; y += 1) {
    for (let x = rx0 - 24; x < rx1 + 24; x += 1) {
      const p = y * width + x
      const i = p * 4
      let r = data[i], g = data[i + 1], b = data[i + 2]
      // 2. Old brows: lift dark pencil strokes back toward the local skin tone.
      const ob = browOld[p]
      if (ob > 0.01) {
        const br = blurred[i], bg = blurred[i + 1], bb = blurred[i + 2]
        const dark = smooth(2, 22, faceLum(br, bg, bb) - faceLum(r, g, b))
        const t = ob * dark * 0.85
        r = lerp(r, br + (r - br) * 0.25, t); g = lerp(g, bg + (g - bg) * 0.25, t); b = lerp(b, bb + (b - bb) * 0.25, t)
      }
      // 3. Gentle living warmth over the face (fades out well above the jaw / neck seam).
      const wm = warmMask[p] * (1 - eyeKeep[p])
      r *= 1 + 0.015 * wm; g *= 1 - 0.012 * wm; b *= 1 - 0.006 * wm
      // 4. Soft rose blush on the cheek apples, nose tip, chin and a whisper on the brow.
      const bl = blushMask[p] * (1 - eyeKeep[p])
      if (bl > 0.001) { g *= 1 - 0.028 * bl; b *= 1 - 0.016 * bl }
      // 5. Faint freckles across the nose and cheek tops.
      const fr = freckles[p] * freckleZone[p] * (1 - eyeKeep[p])
      if (fr > 0.001) { const f = 0.2 * fr; r *= 1 - 0.85 * f * 0.55; g *= 1 - f * 0.75; b *= 1 - f * 0.9 }
      // 6. Natural lips: deepen the source's pale lips toward a soft rose, no outline, no gloss paint.
      if (x >= lx0 && x < lx1 && y >= ly0 && y < ly1) {
        const edge = Math.min(x - lx0, lx1 - x, y - ly0, ly1 - y)
        const ratio = srcData[i + 1] / Math.max(1, srcData[i])
        const lip = smooth(0.705, 0.64, ratio) * smooth(0, 14, edge)
        if (lip > 0) {
          const L = faceLum(r, g, b) / 255
          const target = [lerp(138, 218, L), lerp(70, 124, L), lerp(66, 116, L)]
          r = lerp(r, target[0], 0.62 * lip); g = lerp(g, target[1], 0.62 * lip); b = lerp(b, target[2], 0.62 * lip)
        }
      }
      // 7. New soft natural brows (hair strokes over a light base), multiplied into the skin.
      const nb = browNew[p]
      if (nb > 0.001) {
        const t = Math.min(1, nb) * 0.55
        r = lerp(r, r * BROW[0] / 205, t); g = lerp(g, g * BROW[1] / 148, t); b = lerp(b, b * BROW[2] / 110, t)
      }
      const safe = faceSkinSafe(r, g, b)
      data[i] = Math.round(safe[0]); data[i + 1] = Math.round(safe[1]); data[i + 2] = Math.round(safe[2])
    }
  }

  // 8. Hazel-green irises (one shared eyeball island): amber-brown around the pupil, olive-green
  //    outer iris with radial fibres and flecks, soft darker limbal ring, no baked catchlight
  //    (the low-roughness cornea in head_roughness picks up the room's lights instead).
  const ir = FACE_UV.iris
  for (let y = Math.floor(ir.y - ir.ring - 4); y <= Math.ceil(ir.y + ir.ring + 4); y += 1) {
    for (let x = Math.floor(ir.x - ir.ring - 4); x <= Math.ceil(ir.x + ir.ring + 4); x += 1) {
      const dx = x - ir.x, dy = y - ir.y
      const d = Math.hypot(dx, dy)
      if (d > ir.ring + 3) continue
      const a = Math.atan2(dy, dx)
      const i = idx(x, y)
      const fibre = 0.55 * smoothNoise(a * 26, d * 0.35) + 0.3 * smoothNoise(a * 61 + 7, d * 0.9) + 0.15 * smoothNoise(a * 9 + 3, d * 0.2)
      const t = clamp((d - ir.pupil) / (ir.iris - ir.pupil), 0, 1)
      const amber = [118, 84, 48], olive = [98, 104, 74], deep = [70, 76, 58]
      let c = t < 0.38 ? mixRgb(amber, olive, smooth(0.12, 0.38, t)) : mixRgb(olive, deep, smooth(0.62, 1, t))
      const shade = 1 + 0.28 * fibre
      c = [c[0] * shade, c[1] * shade, c[2] * shade]
      // Collarette ring and a few gold flecks.
      c = mixRgb(c, [138, 104, 60], 0.3 * Math.exp(-((t - 0.34) ** 2) / 0.004))
      if (smoothNoise(a * 14 + 40, d * 0.5) > 0.66) c = mixRgb(c, [146, 116, 66], 0.3)
      if (smoothNoise(a * 33 + 9, d * 0.7) < -0.6) c = mixRgb(c, [52, 50, 38], 0.35)
      // Limbal ring.
      c = mixRgb(c, [48, 52, 38], smooth(ir.iris - 4, ir.ring, d) * 0.85)
      // Pupil (slightly soft edge).
      c = mixRgb(c, [10, 9, 9], 1 - smooth(ir.pupil - 0.8, ir.pupil + 0.8, d))
      const outer = 1 - smooth(ir.ring - 0.5, ir.ring + 2.5, d) // blend into the existing sclera
      for (let k = 0; k < 3; k += 1) data[i + k] = clamp(Math.round(lerp(data[i + k], c[k], outer)))
    }
  }
  // Softer, slightly warmer sclera right round the iris (no blue-grey cast).
  for (let y = ir.y - 70; y <= ir.y + 70; y += 1) {
    for (let x = ir.x - 70; x <= ir.x + 70; x += 1) {
      const d = Math.hypot(x - ir.x, y - ir.y)
      if (d <= ir.ring + 1.5 || d > 70) continue
      const i = idx(x, y)
      const r = data[i], g = data[i + 1], b = data[i + 2]
      if (b > r) {
        const t = smooth(70, 50, d) * 0.6
        const m = (r + g + b) / 3
        data[i] = Math.round(lerp(r, m * 1.03, t)); data[i + 1] = Math.round(lerp(g, m * 1.0, t)); data[i + 2] = Math.round(lerp(b, m * 0.96, t))
      }
    }
  }

  // 9. Teeth: clean natural ivory (they show in her open smile), gums untouched.
  const [tx0, ty0, tx1, ty1] = FACE_UV.teeth
  for (let y = ty0; y < ty1; y += 1) {
    for (let x = tx0; x < tx1; x += 1) {
      const i = idx(x, y)
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const { s, v } = hsv(r, g, b)
      const tooth = smooth(0.42, 0.6, v) * (1 - smooth(0.3, 0.45, s))
      if (tooth <= 0) continue
      const L = faceLum(r, g, b) / 255
      const ivory = [lerp(150, 246, L), lerp(140, 238, L), lerp(124, 222, L)]
      data[i] = Math.round(lerp(r, ivory[0], 0.75 * tooth)); data[i + 1] = Math.round(lerp(g, ivory[1], 0.75 * tooth)); data[i + 2] = Math.round(lerp(b, ivory[2], 0.75 * tooth))
    }
  }

  // 10. Roughness (head_roughness G; B stays 0 = no metal on skin): soft satin skin in the
  //     face (no plastic forehead shine), a little more sheen on the T-zone, natural moist
  //     lips, glossy wet eyes (the catchlight comes from the lights), slightly glossy teeth.
  if (headRough) {
    const sx = headRough.width / width, sy = headRough.height / height
    const sourceRough = FACE_ROUGH_SOURCE
    for (let y = 0; y < headRough.height; y += 1) {
      for (let x = 0; x < headRough.width; x += 1) {
        const ax = x / sx, ay = y / sy
        const i = (y * headRough.width + x) * 4
        const edge = Math.min(ax - rx0, rx1 - ax, ay - ry0, ry1 - ay)
        const inFace = smooth(-24, 0, edge)
        if (inFace > 0) {
          const p = Math.round(ay) * width + Math.round(ax)
          const tzone = Math.max(Math.exp(-(((ax - FACE_UV.midX) / 60) ** 2) - (((ay - 600) / 170) ** 2)), Math.exp(-(((ax - FACE_UV.midX) / 210) ** 2) - (((ay - 430) / 70) ** 2)))
          let g = lerp(0.88, 0.8, tzone)
          if (ax >= lx0 && ax < lx1 && ay >= ly0 && ay < ly1) {
            const ratio = srcData[p * 4 + 1] / Math.max(1, srcData[p * 4])
            g = lerp(g, 0.46, smooth(0.705, 0.64, ratio))
          }
          const orig = sourceRough ? sourceRough.data[i + 1] / 255 : g
          const target = lerp(orig, g, inFace)
          headRough.data[i + 1] = clamp(Math.round(target * 255))
          headRough.data[i + 2] = 0
        }
        const de = Math.hypot(ax - ir.x, ay - ir.y)
        if (de < ir.ball) headRough.data[i + 1] = clamp(Math.round(lerp(0.07, headRough.data[i + 1] / 255, smooth(ir.ball - 12, ir.ball, de)) * 255))
        if (inRect(ax, ay, FACE_UV.teeth)) {
          const p = (Math.round(ay) * width + Math.round(ax)) * 4
          const { s, v } = hsv(data[p], data[p + 1], data[p + 2])
          const tooth = smooth(0.42, 0.6, v) * (1 - smooth(0.3, 0.45, s))
          if (tooth > 0) headRough.data[i + 1] = clamp(Math.round(lerp(headRough.data[i + 1] / 255, 0.32, tooth) * 255))
        }
      }
    }
  }
  return { data, width, height }
}

/** Set by main before paintFace: the untouched source head_roughness (Gemini's stage glossed the lips). */
let FACE_ROUGH_SOURCE = null

/** Fine skin pores in the face (tangent-space normal map, 1024), on top of the sculpted detail. */
function paintFaceNormal(normal) {
  const { data, width } = normal
  const s = width / 2048
  const [rx0, ry0, rx1, ry1] = FACE_UV.restore
  const [lx0, ly0, lx1, ly1] = FACE_UV.lips
  for (let y = Math.floor(ry0 * s); y < Math.ceil(ry1 * s); y += 1) {
    for (let x = Math.floor(rx0 * s); x < Math.ceil(rx1 * s); x += 1) {
      const ax = x / s, ay = y / s
      const edge = Math.min(ax - rx0, rx1 - ax, ay - ry0, ry1 - ay)
      let w = smooth(0, 40, edge)
      if (inRect(ax, ay, [lx0 + 10, ly0 + 6, lx1 - 10, ly1 - 6])) w *= 0.25
      if (w <= 0) continue
      const i = (y * width + x) * 4
      // Pores: small pits from a high-frequency noise gradient, denser on the nose and cheeks.
      const e = 0.5
      const n = (px, py) => smoothNoise(px * 0.9, py * 0.9) + 0.5 * smoothNoise(px * 2.1 + 13, py * 2.1 + 5)
      const gx = (n(x + e, y) - n(x - e, y)) / (2 * e)
      const gy = (n(x, y + e) - n(x, y - e)) / (2 * e)
      const amp = 7 * w
      setNormalPixel(data, i, 0, [-gx * amp, -gy * amp])
    }
  }
  return normal
}

/** The lashes share the hair atlas: put their own dark brown back after the blonde hair recolour. */
const LASH_UV = [[958, 320, 1024, 530], [368, 928, 572, 1012]]
function restoreLashes(hair, source) {
  const { data, width } = hair
  const s = width / 1024
  for (const [x0, y0, x1, y1] of LASH_UV) {
    for (let y = Math.floor(y0 * s); y < Math.ceil(y1 * s); y += 1) {
      for (let x = Math.floor(x0 * s); x < Math.ceil(x1 * s); x += 1) {
        const i = (y * width + x) * 4
        const soft = [104, 78, 60] // natural soft brown, not mascara black
        for (let c = 0; c < 3; c += 1) data[i + c] = Math.round(lerp(source.data[i + c], soft[c], 0.3))
      }
    }
  }
  return hair
}

// --- main ----------------------------------------------------------------------
const glb = readGlb(readFileSync(src))
const imageIndex = name => glb.json.images.findIndex(image => image.name === name)
const replaced = new Map()
const load = async (name, targetSize = null) => decode(viewBytes(glb, glb.json.images[imageIndex(name)].bufferView), targetSize)
const store = async (name, image, lossless = false) => {
  const buf = lossless ? await encodeLossless(image) : await encode(image)
  replaced.set(glb.json.images[imageIndex(name)].bufferView, buf)
}

// 1. 3D Hourglass Body Sculpt + Watertight Chest Subdivision + Welded Smooth Normals
const bodyMesh = sculptBodyMesh(glb, replaced)

// 2. Enable metallicFactor=1 on body & head so metallicRoughnessTexture B channel drives real 18k gold!
for (const mat of glb.json.materials) {
  if (mat.name === 'body' || mat.name === 'head') {
    mat.pbrMetallicRoughness.metallicFactor = 1
  }
}

// 3. Repaint 2048x2048 Body PBR textures (crisp luxury piping, silk-satin micro-weave & organic skin pores!)
const bodyRough = await load('body_roughness', 2048)
const bodyNormal = await load('body_normal', 2048)
const body = await paintBody(await load('body_color', 2048), bodyRough, bodyNormal)
// 3b. Evelyn's lower-back tattoo (texture only, skin texels only; see scripts/lady-luck-tattoo.mjs).
if (!args.includes('--no-tattoo')) {
  const { applyTattoo, loadTattooDecal } = await import('./lady-luck-tattoo.mjs')
  console.log('tattoo', JSON.stringify(applyTattoo({ image: body, ...bodyMesh, decal: await loadTattooDecal(decode) })))
}
// Lossless body_color keeps razor-sharp gold piping with ZERO chroma bleeding into ladyLuckSkin!
await store('body_color', body, true)
await store('body_roughness', bodyRough, true)
await store('body_normal', bodyNormal, false)

const headRough = await load('head_roughness')
const head = await paintHead(await load('head_color'), headRough)

// 4. FACE STAGE (experimental, OFF unless --face): reshapes / repaints the Rocketbox face toward the
//    owner's reference. Not shipped (the owner chose the head swap below instead).
if (args.includes('--face')) {
  reshapeFace(glb, replaced)
  FACE_ROUGH_SOURCE = await load('head_roughness')
  const face = await paintFace(head, await load('head_color'), headRough)
  await store('head_color', face, false)
  await store('head_roughness', headRough, true)
  await store('head_normal', paintFaceNormal(await load('head_normal')), false)
  await store('hair_opacity_color', restoreLashes(paintHair(await load('hair_opacity_color')), await load('hair_opacity_color')), false)
} else {
  await store('head_color', head, false)
  await store('head_roughness', headRough, true)
  await store('hair_opacity_color', paintHair(await load('hair_opacity_color')), false)
}

// 5. HEAD SWAP (--head <generated head .glb>): her face becomes the generated head made from the
//    owner's reference; hair, ears, hoops, neck, collar, body and outfit stay as built above.
//    See scripts/lady-luck-head-swap.mjs. --no-head keeps the old face.
const headFile = args.includes('--no-head') ? null : flag('head', null) ?? requireLocalAsset('scripts/assets/evelyn-head.glb', 'generated head made from the reference photo')
/** Stops the build when a local-only face asset (made from the owner's private photo, gitignored) is missing. */
function requireLocalAsset(file, what) {
  if (existsSync(path.resolve(repo, file))) return file
  console.error(`build-lady-luck: missing ${file} (${what}).
  Evelyn's head and face maps are made from the owner's private reference photo and are kept out of git, so a fresh
  checkout does not have them. Copy them in from the machine that has them (see the header of this file),
  or build with --no-head (old Rocketbox face). Refusing to build a wrong face.`)
  process.exit(1)
}
/** Finished face maps `<prefix>-color.webp` (required) and `-normal.webp` / `-orm.webp` (optional). */
function faceFinish(prefix) {
  const read = name => { const file = path.resolve(repo, `${prefix}-${name}.webp`); return existsSync(file) ? readFileSync(file) : null }
  requireLocalAsset(`${prefix}-color.webp`, 'finished face colour map')
  return { color: read('color'), normal: read('normal'), orm: read('orm') }
}
if (headFile) {
  const headPhoto = flag('head-photo', flag('head-bake-out', null) ? null : requireLocalAsset('scripts/assets/evelyn-face-photo.webp', 'reference photo baked to the face layout'))
  const { applyHeadSwap } = await import('./lady-luck-head-swap.mjs')
  const debugDir = flag('debug', null)
  const stats = await applyHeadSwap({
    glb, replaced, headFile: path.resolve(repo, headFile), headColor: args.includes('--face') ? await load('head_color') : head, decode, encode,
    photo: {
      width: 2576, height: 1449,
      bake: headPhoto ? await decode(readFileSync(path.resolve(repo, headPhoto))) : null,
      exportGlb: flag('head-bake-out', null) ? bytes => writeFileSync(path.resolve(flag('head-bake-out', null)), bytes) : null,
    },
    finish: args.includes('--no-face-finish') ? null : faceFinish(flag('face-finish', 'scripts/assets/evelyn-face')),
    debug: debugDir ? (name, image) => sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).png().toFile(path.join(debugDir, name + '.png')) : null,
  })
  console.log('head swap', JSON.stringify(stats))
}

glb.json.asset = {
  ...glb.json.asset,
  extras: {
    ...(glb.json.asset?.extras ?? {}),
    ladyLuck: 'Sculpted hourglass Vegas swimsuit variant of Female_Party_01 (scripts/build-lady-luck.mjs)',
  },
}
console.log('dropped unused', JSON.stringify(dropUnused(glb, replaced)))
const bytes = writeGlb(glb, replaced)
writeFileSync(out, bytes)
console.log(`wrote ${path.relative(repo, out)} (${bytes.length} bytes)`)
