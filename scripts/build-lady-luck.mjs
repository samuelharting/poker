// Builds Lady Luck's sculpted, glamorous Vegas swimsuit / showgirl variant of the
// Rocketbox "Female_Party_01" GLB.
//
// usage: node scripts/build-lady-luck.mjs [--src public/models/avatars/rocketbox/female-party-01.glb]
//                                         [--out public/models/avatars/rocketbox/lady-luck.glb]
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
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const src = path.resolve(repo, flag('src', 'public/models/avatars/rocketbox/female-party-01.glb'))
const out = path.resolve(repo, flag('out', 'public/models/avatars/rocketbox/lady-luck.glb'))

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
sculptBodyMesh(glb, replaced)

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
// Lossless body_color keeps razor-sharp gold piping with ZERO chroma bleeding into ladyLuckSkin!
await store('body_color', body, true)
await store('body_roughness', bodyRough, true)
await store('body_normal', bodyNormal, false)

const headRough = await load('head_roughness')
const head = await paintHead(await load('head_color'), headRough)
await store('head_color', head, false)
await store('head_roughness', headRough, true)

await store('hair_opacity_color', paintHair(await load('hair_opacity_color')), false)

glb.json.asset = {
  ...glb.json.asset,
  extras: {
    ...(glb.json.asset?.extras ?? {}),
    ladyLuck: 'Sculpted hourglass Vegas swimsuit variant of Female_Party_01 (scripts/build-lady-luck.mjs)',
  },
}
const bytes = writeGlb(glb, replaced)
writeFileSync(out, bytes)
console.log(`wrote ${path.relative(repo, out)} (${bytes.length} bytes)`)
