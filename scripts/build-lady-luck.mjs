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

async function decode(bytes) {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

const encode = (image, quality = 94) =>
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).webp({ quality, smartSubsample: true, alphaQuality: 100 }).toBuffer()

// Lossless WebP for metallicRoughness maps (and sharp thin-piping albedo when requested)
// so 4:2:0 chroma subsampling never bleeds G/B or gold/skin hues across thin 2-3px trim!
const encodeLossless = image =>
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).webp({ lossless: true }).toBuffer()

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
  const s = clamp(shade, 0.65, 1.14)
  const darkAmt = Math.max(0, 1 - s) + warmShadow
  const r = base[0] * (s + darkAmt * 0.045)
  const g = base[1] * (s - darkAmt * 0.018)
  const b = base[2] * (s - darkAmt * 0.012)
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
  const r = clamp(GOLD[0] * shade + 30 * sheen, 85, 255)
  const g = clamp(GOLD[1] * shade + 24 * sheen, 62, 224)
  const b = clamp(GOLD[2] * shade + 8 * sheen, 12, Math.min(58, r * 0.24))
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
const RED_SATIN = [176, 10, 29]
const RED_PATENT = [150, 7, 23]
const GOLD = [236, 180, 44]

// --- 3D Body Mesh Sculpting ----------------------------------------------------
/**
 * Smoothly sculpts the Body mesh in bind pose:
 * 1. Eradicates baked original clothing ridges & shells in 3D:
 *    - tucks the floating upper-chest teal modesty pocket back & down flush into the
 *      sternum so her real sculpted bare collarbone & cleavage shine cleanly;
 *    - runs 3D (X,Y,Z) Laplacian relaxation on the narrow upper-back ridges, camisole
 *      waist hem fold, and rolled denim shorts bottom cuff so downward-facing bevel
 *      normals (ny = -0.85, -0.37) vanish completely.
 * 2. Applies C2-continuous natural supermodel hourglass sculpting (fuller soft rounded
 *    dual-lobe bust + real cleavage valley + underbust tuck, cinched waist + flat tummy
 *    + feminine lower-back arch, smooth lush rounded hips flowing seamlessly into
 *    shapely upper thighs, and lifted twin-lobe glutes).
 * 3. Recomputes smooth welded area-weighted vertex normals and updates POSITION min/max.
 */
function sculptBodyMesh(glb, replaced) {
  const bodyNode = glb.json.nodes.find(n => n.mesh !== undefined && glb.json.meshes[n.mesh].name === 'Body')
  if (!bodyNode) throw new Error('Body mesh not found in GLB')
  const prim = glb.json.meshes[bodyNode.mesh].primitives[0]
  const skin = glb.json.skins[bodyNode.skin]
  const jointNames = skin.joints.map(idx => glb.json.nodes[idx].name)

  const posAcc = readAccessor(glb, prim.attributes.POSITION)
  const normAcc = readAccessor(glb, prim.attributes.NORMAL)
  const uvAcc = readAccessor(glb, prim.attributes.TEXCOORD_0)
  const jointsAcc = readAccessor(glb, prim.attributes.JOINTS_0)
  const weightsAcc = readAccessor(glb, prim.attributes.WEIGHTS_0)
  const idxAcc = readAccessor(glb, prim.indices)

  const nV = posAcc.count
  const pos = new Float32Array(posAcc.data)
  const norm = new Float32Array(normAcc.data)

  // 1. Weld colocated 3D vertices (0.1mm quantization) so UV seams NEVER crack or crease
  const posKey = (x, y, z) => `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`
  const keyToGroup = new Map()
  const vertToGroup = new Int32Array(nV)
  const groupVerts = []
  const groupPos = []

  for (let i = 0; i < nV; i += 1) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]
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

  // Build 1-ring welded triangle adjacency graph
  const adj = Array.from({ length: nG }, () => new Set())
  for (let t = 0; t < idxAcc.count; t += 3) {
    const g0 = vertToGroup[idxAcc.data[t]]
    const g1 = vertToGroup[idxAcc.data[t + 1]]
    const g2 = vertToGroup[idxAcc.data[t + 2]]
    if (g0 !== g1) { adj[g0].add(g1); adj[g1].add(g0) }
    if (g1 !== g2) { adj[g1].add(g2); adj[g2].add(g1) }
    if (g2 !== g0) { adj[g2].add(g0); adj[g0].add(g2) }
  }

  const groupArmW = new Float32Array(nG)
  const groupClavW = new Float32Array(nG)
  const groupNeckW = new Float32Array(nG)
  const groupCalfW = new Float32Array(nG)
  const isUpperBackRidge = new Uint8Array(nG)
  const isUpperTealPocket = new Uint8Array(nG)
  const isUpperChestZone = new Uint8Array(nG)
  const isCamHemLip = new Uint8Array(nG)
  const isWaistSeamBand = new Uint8Array(nG)
  const isShortsCuffLip = new Uint8Array(nG)
  const isShortsCuffTop = new Uint8Array(nG)
  const isShortsCuffBand = new Uint8Array(nG)

  for (let g = 0; g < nG; g += 1) {
    const vs = groupVerts[g]
    let aW = 0, cW = 0, nW = 0, cfW = 0
    let hasShorts = false, hasThigh = false, hasBareChestSkin = false, hasWhiteCamiFront = false
    let hasCamOuter = false, hasBackRidgeUv = false, hasUpperTealUv = false, hasShortsCuffUv = false, hasShortsCuffTopUv = false

    for (const i of vs) {
      for (let k = 0; k < 4; k += 1) {
        const jn = jointNames[jointsAcc.data[i * 4 + k]] || ''
        const w = weightsAcc.data[i * 4 + k]
        if (/UpperArm|Forearm|Hand|Finger/i.test(jn)) aW += w
        if (/Clavicle/i.test(jn)) cW += w
        if (/Neck|Head/i.test(jn)) nW += w
        if (/Calf|Foot|Toe/i.test(jn)) cfW += w
      }
      const u = uvAcc.data[i * 2] * 1024
      const v = uvAcc.data[i * 2 + 1] * 1024
      if ((u < 338 || u > 686) && v >= 555 && v <= 676) hasShorts = true
      if ((u < 338 || u > 686) && v >= 680 && v <= 855) hasThigh = true
      if (u >= 435 && u <= 590 && v >= 490 && v <= 554) hasBareChestSkin = true
      if (u >= 334 && u <= 698 && v >= 555 && v <= 785) hasWhiteCamiFront = true
      if (u >= 334 && u <= 698 && ((v >= 768 && v <= 782) || (v >= 18 && v <= 32))) hasCamOuter = true
      if ((u >= 312 && u <= 714 && v >= 786 && v <= 848) || (u >= 336 && u <= 694 && v >= 250 && v <= 286)) hasBackRidgeUv = true
      if (u >= 432 && u <= 596 && v >= 400 && v <= 466) hasUpperTealUv = true
      if ((u < 338 || u > 686) && v >= 644 && v <= 670) hasShortsCuffUv = true
      if ((u < 338 || u > 686) && v >= 644 && v <= 656) hasShortsCuffTopUv = true
    }
    const inv = 1 / vs.length
    groupArmW[g] = aW * inv
    groupClavW[g] = cW * inv
    groupNeckW[g] = nW * inv
    groupCalfW[g] = cfW * inv

    const [x, y, z] = groupPos[g]
    if (groupArmW[g] < 0.05 && Math.abs(x) < 0.16) {
      // Upper back double ridge (teal + white camisole top edges)
      if (hasBackRidgeUv && y >= 1.258 && y <= 1.312 && z < -0.04) isUpperBackRidge[g] = 1
      // Floating double-sided upperTeal modesty pocket (only the freestanding shell vertices, NOT bare collarbone!)
      if (hasUpperTealUv && !hasBareChestSkin && !hasWhiteCamiFront && y >= 1.280 && y <= 1.345 && z > 0.04) isUpperTealPocket[g] = 1
      if (hasUpperTealUv && y >= 1.275 && y <= 1.342 && z > 0.03) isUpperChestZone[g] = 1
    }
    if (groupArmW[g] < 0.03 && Math.abs(x) < 0.22) {
      if (hasCamOuter && !hasShorts && y >= 0.915 && y <= 0.962) isCamHemLip[g] = 1
      if (y >= 0.910 && y <= 0.970) isWaistSeamBand[g] = 1
      if (hasShortsCuffUv && !hasThigh && y >= 0.760 && y <= 0.812) isShortsCuffLip[g] = 1
      if (hasShortsCuffTopUv && !hasThigh && y >= 0.790 && y <= 0.812) isShortsCuffTop[g] = 1
      if (y >= 0.735 && y <= 0.822) isShortsCuffBand[g] = 1
    }
  }

  // Helper: Selective Z-only smoothing for upper-chest pocket transition (zero cylinder shrinkage!)
  const relaxZ = (tagArr, alpha, passes) => {
    for (let p = 0; p < passes; p += 1) {
      const nextZ = groupPos.map(pt => pt[2])
      for (let g = 0; g < nG; g += 1) {
        if (!tagArr[g] || adj[g].size === 0) continue
        const [, y, z] = groupPos[g]
        const collarFade = 1 - smooth(1.330, 1.350, y)
        if (collarFade <= 0) continue
        let sz = 0, c = 0
        for (const nb of adj[g]) { sz += groupPos[nb][2]; c += 1 }
        nextZ[g] = lerp(z, sz / c, alpha * collarFade)
      }
      for (let g = 0; g < nG; g += 1) groupPos[g][2] = nextZ[g]
    }
  }

  // --- Step 1: Eradicate baked original clothing ridges & floating pockets WITHOUT cylinder pinching! ---
  // 1a. Tuck the floating upper-chest teal modesty pocket cleanly back & down into the sternum
  //     so it sits behind/flush with the bare chest skin and NEVER creates a beige shelf above the bikini!
  for (let g = 0; g < nG; g += 1) {
    if (!isUpperTealPocket[g]) continue
    const [x, y, z] = groupPos[g]
    const collarFade = 1 - smooth(1.328, 1.348, y)
    const centerW = gauss(x, 0.048)
    groupPos[g][2] = z - 0.025 * centerW * collarFade
    groupPos[g][1] = y - 0.014 * centerW * collarFade
  }
  relaxZ(isUpperChestZone, 0.42, 3)

  // 1b. Flatten upper-back double ridge (teal + white camisole top edges) strictly in Z toward
  //     the smooth back plane between upper back (Y=1.314) & mid-back (Y=1.240) — ZERO pinching!
  for (let g = 0; g < nG; g += 1) {
    if (!isUpperBackRidge[g]) continue
    const [x, y, z] = groupPos[g]
    const tY = clamp((1.314 - y) / (1.314 - 1.240), 0, 1)
    // Smooth natural back curvature across X (deeper at shoulder blades |x|~0.055, flatter at center spine)
    const targetZ = lerp(-0.132, -0.119, tY) - 0.005 * gauss(Math.abs(x) - 0.055, 0.038)
    if (z < targetZ) {
      groupPos[g][2] = lerp(z, targetZ, 0.88)
    }
  }
  relaxZ(isUpperBackRidge, 0.55, 4)

  // 1c. Pull ONLY the 1 protruding camisole bottom hem outer lip ring radially inward 4.3mm flush
  //     with the shorts top — ZERO Laplacian rubber-band shrinkage on the waist!
  for (let g = 0; g < nG; g += 1) {
    if (!isCamHemLip[g]) continue
    const [x, , z] = groupPos[g]
    const cz = -0.025
    const rx = x, rz = z - cz
    const rad = Math.hypot(rx, rz)
    if (rad > 0.04) {
      groupPos[g][0] -= (rx / rad) * 0.0043
      groupPos[g][2] -= (rz / rad) * 0.0043
    }
  }

  // 1d. Pull ONLY the protruding rolled denim shorts cuff outer lip radially inward flush
  //     with the bare upper thighs (slightly stronger on protruding top cuff ring v=644..656
  //     so the high-cut bikini exposes 100% smooth outer hip-to-thigh geometry with zero ridge!).
  for (let g = 0; g < nG; g += 1) {
    if (!isShortsCuffLip[g]) continue
    const [x, , z] = groupPos[g]
    const thighCx = Math.sign(x) * 0.088
    const thighCz = -0.022
    const rx = x - thighCx, rz = z - thighCz
    const rad = Math.hypot(rx, rz)
    if (rad > 0.03) {
      const pull = isShortsCuffTop[g] ? 0.0068 : 0.0048
      groupPos[g][0] -= (rx / rad) * pull
      groupPos[g][2] -= (rz / rad) * pull
    }
  }

  // --- Step 2: C2-Continuous Supermodel Hourglass Sculpt ---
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

    const ridgeTouched = (isUpperBackRidge[g] || isUpperChestZone[g] || isWaistSeamBand[g] || isShortsCuffBand[g]) ? 1 : 0
    sculptedMask[g] = Math.max(mask, ridgeTouched)
    if (mask <= 1e-4) continue

    let dx = 0, dy = 0, dz = 0

    // 2a. BIGGER, PLUSH, LUSHLY ROUNDED DUAL-LOBE BUST (Y ≈ 1.17..1.348m)
    //     Boosted another ~14% fuller forward & soft lower/outer teardrop roundness with deeper
    //     sculpted 3D cleavage valley, strictly fading to 0.000mm by y=1.352m (collar untouched!).
    const frontBustMask = smooth(0.004, 0.048, z) * mask
    if (frontBustMask > 1e-4 && y > 1.13 && y < 1.355) {
      const bx = 0.063, by = 1.262
      const sigY = y >= by ? 0.045 : 0.043 // plush super-smooth upper slope & full rounded lower curve
      const sigX = 0.050
      const lobeL = Math.exp(-(((x - bx) * (x - bx)) / (2 * sigX * sigX) + ((y - by) * (y - by)) / (2 * sigY * sigY)))
      const lobeR = Math.exp(-(((x + bx) * (x + bx)) / (2 * sigX * sigX) + ((y - by) * (y - by)) / (2 * sigY * sigY)))
      const bustField = lobeL + lobeR
      const cleavageDamp = 1 - 0.58 * gauss(x, 0.025)

      // Plush fuller forward projection (~+5.0 cm net apex gain -> gorgeous voluptuous bust!)
      dz += 0.0565 * bustField * cleavageDamp * frontBustMask
      // Lush soft outer breast fullness for a bombshell front & 3/4 hourglass silhouette
      dx += 0.0215 * sgnX * smooth(0.036, 0.092, absX) * gauss(y - 1.260, 0.043) * frontBustMask
      // Natural soft teardrop fullness on lower breast mound
      dy -= 0.0065 * bustField * gauss(y - 1.246, 0.034) * frontBustMask
      // Deeper sculpted 3D center cleavage valley between the two breasts
      dz -= 0.0185 * gauss(x, 0.025) * gauss(y - 1.268, 0.039) * smooth(0.028, 0.070, z) * mask
      // Sleek underbust ribcage tuck right beneath the fuller breasts
      dz -= 0.022 * gauss(y - 1.186, 0.036) * smooth(0.012, 0.062, z) * mask
    }

    // 2b. ULTRA-SLEEK HOURGLASS WAIST + ERASE HIGH WAISTBAND SHELF (Y ≈ 0.89..1.25m)
    if (y > 0.88 && y < 1.26) {
      // Sculpted slender hourglass waist (~9.7cm half-width) sweeping cleanly into plush hips
      const waistCinch = 0.245 * gauss(y - 1.072, 0.068) + 0.140 * gauss(y - 0.966, 0.046)
      dx -= x * waistCinch * mask

      // Sleek toned flat front midriff & smooth pelvis flow
      const frontMid = smooth(0.006, 0.068, z)
      dz -= (0.023 * gauss(y - 1.062, 0.076) + 0.010 * gauss(y - 0.955, 0.042)) * frontMid * mask

      // Dreamy feminine lower-back S-curve arch flowing directly into plush rounded upper glutes!
      const backMid = smooth(-0.036, -0.095, z)
      dz += (0.019 * gauss(y - 1.080, 0.058) + 0.016 * gauss(y - 0.972, 0.042)) * backMid * mask
    }

    // 2c. SHOWSTOPPER ROUNDED HIPS, PLUSH C-CURVE GLUTES & SHAPELY THIGHS (Y ≈ 0.50..0.98m)
    if (y > 0.49 && y < 0.99) {
      // Lush, ultra-smooth rounded outer-hip curve (~19.5cm half-width peaking gently at Y=0.832m)
      const outerHip = smooth(0.042, 0.122, absX)
      const hipSigY = y >= 0.832 ? 0.070 : 0.098
      dx += 0.028 * sgnX * outerHip * gauss(y - 0.832, hipSigY) * mask

      // Seamless continuation into toned, smoothly rounded shapely upper thighs
      const outerThigh = smooth(0.050, 0.126, absX)
      dx += 0.011 * sgnX * outerThigh * gauss(y - 0.720, 0.092) * mask
      // Gentle front upper-thigh quad rounding
      dz += 0.007 * gauss(y - 0.728, 0.088) * smooth(0.005, 0.055, z) * smooth(0.035, 0.095, absX) * mask

      // Broad, plush, super-smooth full rounded C-curve glutes (-Z) — ZERO angular peak at Y=0.83!
      // Combines a broad super-smooth dome across BOTH upper-glute (Y=0.85..0.92) & lower-glute
      // (Y=0.77..0.84) for a dreamy, perkier, completely round side & 3/4-back profile!
      const backGluteMask = smooth(-0.026, -0.095, z) * mask
      if (backGluteMask > 1e-4) {
        const gx = 0.066
        const gSigX = 0.065
        const xTermL = ((x - gx) * (x - gx)) / (2 * gSigX * gSigX)
        const xTermR = ((x + gx) * (x + gx)) / (2 * gSigX * gSigX)
        // Broad, ultra-smooth circular C-curve vertical profile (even fuller upper & lower glute
        // slopes, slightly softer center peak -> dreamy round side & 3/4-back curve with zero corner!)
        const upperSlope = Math.exp(-(((y - 0.896) * (y - 0.896)) / (2 * 0.048 * 0.048)))
        const midDome = Math.exp(-(((y - 0.848) * (y - 0.848)) / (2 * 0.060 * 0.060)))
        const lowerRound = Math.exp(-(((y - 0.794) * (y - 0.794)) / (2 * 0.046 * 0.046)))
        const yProfile = 0.48 * upperSlope + 0.56 * midDome + 0.56 * lowerRound
        const cheekField = (Math.exp(-xTermL) + Math.exp(-xTermR)) * yProfile
        const cleftDamp = 1 - 0.27 * gauss(x, 0.026)
        dz -= 0.043 * cheekField * cleftDamp * backGluteMask
        // Smooth athletic upper-hamstring fullness directly beneath the round lower glute
        dz -= 0.014 * gauss(y - 0.718, 0.068) * smooth(0.020, 0.092, absX) * backGluteMask
      }
    }

    groupPos[g][0] = x + dx
    groupPos[g][1] = y + dy
    groupPos[g][2] = z + dz
  }

  // Write final sculpted positions back to every vertex & recompute exact POSITION min/max
  const minPos = [Infinity, Infinity, Infinity]
  const maxPos = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < nV; i += 1) {
    const pt = groupPos[vertToGroup[i]]
    pos[i * 3] = pt[0]
    pos[i * 3 + 1] = pt[1]
    pos[i * 3 + 2] = pt[2]
    for (let k = 0; k < 3; k += 1) {
      if (pt[k] < minPos[k]) minPos[k] = pt[k]
      if (pt[k] > maxPos[k]) maxPos[k] = pt[k]
    }
  }

  // --- Step 3: Recompute smooth welded area-weighted vertex normals ---
  const groupNorm = new Float32Array(nG * 3)
  for (let t = 0; t < idxAcc.count; t += 3) {
    const i0 = idxAcc.data[t], i1 = idxAcc.data[t + 1], i2 = idxAcc.data[t + 2]
    const ax = pos[i1 * 3] - pos[i0 * 3], ay = pos[i1 * 3 + 1] - pos[i0 * 3 + 1], az = pos[i1 * 3 + 2] - pos[i0 * 3 + 2]
    const bx = pos[i2 * 3] - pos[i0 * 3], by = pos[i2 * 3 + 1] - pos[i0 * 3 + 1], bz = pos[i2 * 3 + 2] - pos[i0 * 3 + 2]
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
    }
  }

  // Smooth vertex normals ONLY across the narrow baked cloth-seam bands (upper-back ridge,
  // waist-to-shorts hem, shorts-to-thigh cuff, upper-chest pocket edge) — erases 100% of
  // downward-facing micro-bevel shadow strips across the high-cut bare upper thighs too!
  for (let pass = 0; pass < 12; pass += 1) {
    const nextN = new Float32Array(groupNorm)
    for (let g = 0; g < nG; g += 1) {
      if (!(isUpperBackRidge[g] || isWaistSeamBand[g] || isShortsCuffBand[g] || isUpperChestZone[g])) continue
      if (adj[g].size === 0) continue
      let sx = groupNorm[g * 3] * 0.30
      let sy = groupNorm[g * 3 + 1] * 0.30
      let sz = groupNorm[g * 3 + 2] * 0.30
      for (const nb of adj[g]) {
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

  // Eliminate the remaining rolled-denim-cuff normal swing (ny: +0.21 -> -0.35) on the bare
  // front & outer upper thighs (Y=0.755..0.812, z > -0.055) while preserving natural under-glute
  // shading in back (z < -0.055)!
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
    const blend = smooth(0.0, 0.20, sculptedMask[g])
    if (blend <= 0) continue
    let nx = lerp(norm[i * 3], groupNorm[g * 3], blend)
    let ny = lerp(norm[i * 3 + 1], groupNorm[g * 3 + 1], blend)
    let nz = lerp(norm[i * 3 + 2], groupNorm[g * 3 + 2], blend)
    const len = Math.hypot(nx, ny, nz) || 1
    norm[i * 3] = nx / len
    norm[i * 3 + 1] = ny / len
    norm[i * 3 + 2] = nz / len
  }

  const posMeta = glb.json.accessors[prim.attributes.POSITION]
  const normMeta = glb.json.accessors[prim.attributes.NORMAL]
  posMeta.min = minPos
  posMeta.max = maxPos
  replaced.set(posMeta.bufferView, writeFloat32Buffer(pos))
  replaced.set(normMeta.bufferView, writeFloat32Buffer(norm))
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
 * Sculpted front sweetheart/plunge bikini top bounds in 1024-atlas space.
 * Centered at x = 512. Cup apex at dx = 70.5 (y = 515) connects directly into frontStrapDx(515)!
 */
function frontBikiniTopBounds(ax) {
  const dx = Math.abs(ax - 512)
  // Glamorous deeper sweetheart plunge matching the fuller sculpted bust (tasteful full cup coverage!)
  const cupPeak = gauss(dx - 70.5, 41)
  const centerPlunge = gauss(dx, 24)
  const sideSweep = smooth(98, 174, dx)
  const yTop = 547 - 40 * cupPeak + 36 * centerPlunge + 37 * sideSweep

  const cupBottomDip = gauss(dx - 60, 42)
  const centerPinch = gauss(dx, 17)
  const yBot = 607 + 7 * cupBottomDip - 6 * centerPinch

  return { yTop, yBot }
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
  const tDown = clamp((ay - 485) / 300, 0, 1)
  const topFeather = 1 - smooth(472, 540, ay)
  const waistSeamT = smooth(750, 784, ay) // converges cleanly to shared waist-seam skin at ay=784!
  let base = mixRgb(skinChest, skinWaist, smooth(0.18, 0.90, tDown))
  base = mixRgb(base, colChest, topFeather)
  base = mixRgb(base, skinWaist, waistSeamT)

  const dx = Math.abs(ax - 512)
  const { yTop, yBot } = frontBikiniTopBounds(ax)

  const waistZone = gauss(ay - 678, 70)
  const torsoFlank = (0.105 + 0.045 * waistZone) * smooth(90, 174, dx) * (1 - 0.65 * topFeather)
  // Keep upper-chest luminance matched cleanly to real collarbone skin above (no bright peach strip!)
  const decolleteHi = 0.008 * gauss(dx - 56, 36) * gauss(ay - 516, 20)
  const frontHi = 0.028 * gauss(dx, 56) * smooth(615, 655, ay) * (1 - smooth(745, 782, ay))
  const flank = lerp(torsoFlank, waistSeamFlankShade(dx), waistSeamT)

  // Real anatomical cleavage valley shadow nestled between sculpted dual-lobe breasts!
  const cleavage = 0.125 * gauss(dx, 14) * gauss(ay - 556, 26) * (1 - smooth(578, 598, ay))
  const lineaAlba = 0.030 * gauss(dx, 6.5) * smooth(622, 655, ay) * (1 - smooth(700, 714, ay))
  const absSide = 0.028 * gauss(dx - 39, 13) * smooth(635, 668, ay) * (1 - smooth(738, 770, ay))

  // Delicate realistic teardrop navel at (512, 706) + subtle concave normal dimple
  const navelDx = (ax - 512) / 4.8
  const navelDy = (ay - 706) / 7.5
  const navelD = Math.hypot(navelDx, navelDy)
  const navelShadow = 0.16 * gauss(navelD, 0.68)
  const navelRimHi = 0.028 * gauss(Math.hypot(navelDx * 0.85, (ay - 714) / 4.2), 0.95)
  let normalBump = null
  if (navelD < 2.2) {
    const k = gauss(navelD, 0.95) * 24
    normalBump = [-navelDx * k, -navelDy * k]
  }

  // Soft directional AO contact shadows on bare skin around bikini top edges & center O-ring
  let bikiniAO = 0
  if (ay > yBot && ay < yBot + 22) {
    bikiniAO = Math.max(bikiniAO, 0.14 * gauss(ay - yBot, 6.2))
  } else if (ay < yTop && ay > yTop - 12) {
    bikiniAO = Math.max(bikiniAO, 0.065 * gauss(yTop - ay, 3.6))
  }
  const ringR = Math.hypot(ax - 512, ay - 591)
  if (ringR < 13) bikiniAO = Math.max(bikiniAO, 0.105 * gauss(ringR - 6.8, 3.0))

  const shade = 1.0 - 0.018 * topFeather + grain - flank - cleavage - lineaAlba - absSide - navelShadow - bikiniAO + decolleteHi + frontHi + navelRimHi
  const rough = clamp(0.88 - 0.048 * (decolleteHi + frontHi) * 16 + 0.04 * (flank + bikiniAO + cleavage), 0.83, 0.92)
  return { rgb: shadeSkin(base, shade, (cleavage + bikiniAO + navelShadow) * 0.35), rough, normalBump }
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
  strapsZone: [406, 252, 618, 530],
  // Strictly bounded horizontally inside the two shoulder straps (u=446..578) so upperTeal NEVER clips straps!
  upperTeal: [446, 396, 578, 476],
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

  // Sample exact local skin anchors & border profiles directly from source texture so ALL seams disappear!
  // Sample exact local skin anchors & border profiles directly from source texture so ALL seams disappear!
  const skinChest = sampleSkinBox(orig, width, height, [456, 446, 568, 472], [198, 152, 120])
  const skinBack = sampleSkinBox(orig, width, height, [440, 294, 584, 336], [198, 146, 112])
  const skinThighAvg = sampleSkinBox(orig, width, height, [145, 732, 290, 758], [198, 142, 114])
  const skinWaist = mixRgb(skinChest, skinThighAvg, 0.48)
  // Sample real collarbone/sternum skin right above the old V-neck (v=446..468) -> exact tone match!
  const upperChestProfile = sampleSkinRowProfile(orig, width, height, 446, 468, skinChest, 12, 5)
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
      if (inRect(ax, ay, BODY.upperTeal) && !darkMargin && (teal || whiteCloth || (s < 0.30 && v > 0.18))) {
        const dx = Math.abs(ax - 512)
        const colBase = upperChestProfile[clamp(Math.round(ax), 0, 1023)]
        const grain = skinGrain(ax, ay) * 0.014
        const cleavage = 0.075 * gauss(dx, 15) * smooth(432, 468, ay)
        // Exact match to real collarbone skin right above (zero lighter peach ghost!)
        color = shadeSkin(colBase, 0.968 + grain - cleavage, cleavage * 0.35)
        roughness = 0.87
        normalFlatten = 0.99
      } else if (inRect(ax, ay, BODY.lowerTeal) && !darkMargin) {
        // Feathered upper-back interpolation erasing the last ~2% ghost trace on upper back!
        const colUpper = upperBackProfile[clamp(Math.round(ax), 0, 1023)]
        const tStrip = clamp((ay - 792) / (816 - 792), 0, 1)
        const colBase = mixRgb(skinBack, colUpper, tStrip)
        const dx = Math.abs(ax - 512)
        const strapDist = Math.abs(dx - 79.5)
        if (strapDist < 3.6) {
          const edge = strapDist > 2.2
          const bevelDir = (dx >= 79.5 ? 1 : -1) * (ax >= 512 ? 1 : -1)
          if (edge) {
            color = dyeGold(0.84, 1.25)
            roughness = 0.16
            metalness = 1
            normalBevel = [bevelDir * 24, 0]
          } else {
            color = rubyColor(0.76, RED_SATIN, 0.5)
            roughness = 0.23
            normalBevel = [bevelDir * 10, 0]
          }
          normalFlatten = 0.96
        } else {
          const grain = skinGrain(ax, ay) * 0.014
          const spine = 0.028 * gauss(dx, 14)
          const bladeHi = 0.026 * gauss(dx - 64, 34)
          const strapAO = strapDist < 8.5 ? 0.065 * gauss(strapDist - 3.6, 2.2) : 0
          // Smooth bell-shaped lighting compensation centered on the strip so top/bottom borders vanish!
          const lift = 0.014 + 0.014 * gauss(ay - 804, 10)
          color = shadeSkin(colBase, 1.0 + lift + grain - spine - strapAO + bladeHi, strapAO * 0.4)
          roughness = 0.89
          normalFlatten = 0.99
          normalBevel = [0, Math.round(6 * gauss(ay - 804, 10))]
        }
      }

      // 2. Shoulder straps zone (u = 406..618, v = 252..530):
      //    Covers the exact 3D raised strap ribbon (dx = 79.5 -> 70.5) with a sleek continuous
      //    ruby-and-gold spaghetti strap & paints excess width cleanly to adjacent shoulder skin!
      else if (inRect(ax, ay, BODY.strapsZone) && !darkMargin && ay < 528) {
        const dx = Math.abs(ax - 512)
        const targetDx = frontStrapDx(ay)
        const strapDist = Math.abs(dx - targetDx)
        const oldStrapCorridor = Math.abs(dx - targetDx) < 16 || Math.abs(dx - 79.5) < 15

        if (strapDist < 4.2 && ay < 526) {
          const edge = strapDist > 2.5
          const bevelDir = (dx >= targetDx ? 1 : -1) * (ax >= 512 ? 1 : -1)
          if (edge) {
            color = dyeGold(0.84 + 0.10 * lum, 1.25)
            roughness = 0.16
            metalness = 1
            normalBevel = [bevelDir * 24, 0]
          } else {
            color = rubyColor(0.74 + 0.14 * lum, RED_SATIN, 0.5)
            roughness = 0.23
            normalBevel = [bevelDir * 10, 0]
          }
          normalFlatten = 0.95
        } else if (oldStrapCorridor || teal || whiteCloth) {
          const sideSign = ax >= 512 ? 1 : -1
          const centerX = 512 + sideSign * targetDx
          const fallbackSkin = mixRgb(upperBackProfile[clamp(Math.round(ax), 0, 1023)], upperChestProfile[clamp(Math.round(ax), 0, 1023)], smooth(300, 475, ay))
          const adjSkin = sampleAdjacentSkin(orig, width, height, ax, ay, centerX, 20, fallbackSkin)
          const strapAO = (ay < 526 && strapDist < 9.5) ? 0.075 * gauss(strapDist - 4.2, 2.3) : 0
          const painted = shadeSkin(adjSkin, 1.0 + skinGrain(ax, ay) * 0.014 - strapAO, strapAO * 0.4)
          const edgeFade = (teal || whiteCloth) ? 1.0 : (1 - smooth(9, 16, Math.abs(dx - targetDx)))
          color = clampSkinTone(mixRgb([r, g, b], painted, edgeFade))
          roughness = lerp(rough ? rough.data[i + 1] / 255 : 0.87, 0.87, edgeFade)
          normalFlatten = 0.96 * edgeFade
        }
      }

      // 3. Back Torso (u = 336..694, v = 0..298):
      //    Seamless bare tanned back (erasing baked camisole-edge shadow at v=270..286!) +
      //    continuous thin back straps down into slim red/gold bikini back band!
      if (!color && inRect(ax, ay, [336, 0, 694, 298]) && !darkMargin && (whiteCloth || teal || ay < 296)) {
        const dx = Math.abs(ax - 512)
        const inBand = ay >= 195 && ay <= 211
        const inBandTrim = (ay >= 193.2 && ay < 195.4) || (ay > 210.6 && ay <= 212.8)
        const claspDist = Math.hypot((ax - 512) / 8.2, (ay - 203) / 5.4)
        const vertStrapDist = ay > 203 ? Math.abs(dx - backStrapDx(ay)) : 999
        const onVertStrap = vertStrapDist < 3.6
        const onVertStrapEdge = vertStrapDist >= 2.2 && vertStrapDist < 3.6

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
          normalBevel = [0, side * 26]
        } else if (inBand) {
          const bandShade = 0.62 + 0.28 * (1 - Math.abs(ay - 203) / 9)
          color = rubyColor(bandShade, RED_SATIN, 0.55)
          roughness = 0.23
          normalFlatten = 0.95
        } else if (onVertStrap) {
          const bevelDir = (dx >= backStrapDx(ay) ? 1 : -1) * (ax >= 512 ? 1 : -1)
          if (onVertStrapEdge) {
            color = dyeGold(0.84, 1.25)
            roughness = 0.17
            metalness = 1
            normalBevel = [bevelDir * 24, 0]
          } else {
            color = rubyColor(0.76, RED_SATIN, 0.5)
            roughness = 0.23
            normalBevel = [bevelDir * 10, 0]
          }
          normalFlatten = 0.95
        } else {
          const sk = paintTorsoSkin(ax, ay, true, anchors)
          if (ay >= 282 && origSkin) {
            // Paint 100% cleanly over the baked shadow at v=272..282, then feather across v=282..296!
            const keepOrig = smooth(282, 296, ay)
            color = clampSkinTone(mixRgb(sk.rgb, [r, g, b], keepOrig))
            roughness = lerp(sk.rough, rough ? rough.data[i + 1] / 255 : 0.90, keepOrig)
            normalFlatten = lerp(0.99, 0.20, keepOrig)
          } else {
            color = sk.rgb
            roughness = sk.rough
            normalFlatten = 0.99
          }
        }
      }

      // 4. Front Torso (u = 334..700, v = 468..785):
      //    Dimensional ruby-crimson satin sweetheart bikini top + metallic gold O-ring +
      //    seamless bare sculpted décolletage & bare toned hourglass midriff!
      else if (!color && inRect(ax, ay, BODY.frontTorso) && !darkMargin && (ay >= 496 || whiteCloth || teal || !origSkin)) {
        const dx = Math.abs(ax - 512)
        const inLaceHalo = ay >= 468 && ay <= 570 && dx < 146
        if (!origSkin || ay >= 540 || inLaceHalo) {
          const { yTop, yBot } = frontBikiniTopBounds(ax)
          const ringR = Math.hypot(ax - 512, ay - 592)
          const onCenterRing = ringR >= 3.3 && ringR <= 6.8
          const insideCenterGem = ringR < 3.3

          if (onCenterRing) {
            // Luxury beveled 18k gold bezel medallion ring at the deep sweetheart plunge
            const ringT = (ringR - 5.05) / 1.75
            const hi = 0.62 + 0.38 * Math.sqrt(Math.max(0, 1 - ringT * ringT))
            const angleLight = -((ay - 592) / Math.max(ringR, 0.1)) * 0.16
            color = dyeGold(clamp(hi + angleLight, 0.28, 1.0), 1.4)
            roughness = 0.14
            metalness = 1
            normalFlatten = 0.97
            normalBevel = [((ax - 512) / ringR) * ringT * 38, ((ay - 592) / ringR) * ringT * 38]
          } else if (insideCenterGem) {
            // Faceted gleaming ruby cabochon centerpiece nestled inside the gold O-ring clasp!
            const gemT = ringR / 3.3
            const gemGlint = Math.hypot(ax - 510.8, ay - 590.6) < 1.35 ? 0.36 : 0
            const gemShade = 0.46 + 0.48 * Math.sqrt(Math.max(0, 1 - gemT * gemT)) + gemGlint
            color = rubyColor(gemShade, [202, 10, 34], 0.95)
            roughness = 0.08
            normalFlatten = 0.99
            normalBevel = [((ax - 512) / 3.3) * 28, ((ay - 592) / 3.3) * 28]
          } else if (ay >= yTop && ay <= yBot) {
            const dTop = ay - yTop
            const dBot = yBot - ay
            const dEdge = Math.min(dTop, dBot)
            if (dEdge < 2.2) {
              // Sleek, refined jewelry-grade metallic gold piping trim
              const pipeT = (dEdge - 1.1) / 1.1
              const hi = 0.66 + 0.32 * Math.sqrt(Math.max(0, 1 - pipeT * pipeT)) + (dTop < dBot ? 0.07 : -0.07)
              color = dyeGold(clamp(hi, 0.32, 1.0), 1.35)
              roughness = 0.15
              metalness = 1
              normalFlatten = 0.96
              normalBevel = [0, (dTop < dBot ? -1 : 1) * 28]
            } else {
              const bustDx = (dx - 59) / 43
              const bustDy = (ay - 562) / 35
              const bustDist = Math.hypot(bustDx, bustDy)
              const topLit = 0.15 * gauss(bustDy + 0.46, 0.62)
              const underShade = -0.22 * smooth(0.32, 1.12, bustDy)
              const sideShade = -0.15 * smooth(96, 174, dx)
              const centerCrease = -0.11 * gauss(dx, 14)
              const cupLight = 0.56 + 0.35 * Math.max(0, 1 - bustDist * 0.72) + topLit + underShade + sideShade + centerCrease
              // Delicate sparkling Vegas micro-crystal glints across the ruby satin
              const sparkleSeed = Math.sin(ax * 12.9898 + ay * 78.233) * 43758.5453
              const sparkle = (sparkleSeed - Math.floor(sparkleSeed)) > 0.9925 ? 0.32 : 0
              color = rubyColor(cupLight + sparkle, RED_SATIN, 0.62)
              roughness = sparkle > 0 ? 0.08 : 0.22
              normalFlatten = 0.95
            }
          } else {
            const sk = paintTorsoSkin(ax, ay, false, anchors)
            // Smoothly feather the upper-chest lace cleanup in BOTH X and Y into untouched collarbone skin!
            if (origSkin && ay < 540) {
              const yKeep = 1 - smooth(468, 514, ay)
              const xKeep = smooth(112, 146, dx)
              const keepOrig = clamp(Math.max(yKeep, xKeep * (1 - smooth(524, 540, ay))), 0, 1)
              color = clampSkinTone(mixRgb(sk.rgb, [r, g, b], keepOrig))
              roughness = lerp(sk.rough, rough ? rough.data[i + 1] / 255 : 0.87, keepOrig)
              normalFlatten = lerp(0.99, 0.25, keepOrig)
            } else {
              color = sk.rgb
              roughness = sk.rough
              normalFlatten = 0.99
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
              color = rubyColor(0.76, RED_SATIN, 0.5)
              roughness = 0.23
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
            // Subtle luxury rolled-satin hem finish along bottom leg edge (0..3px)
            const hemFinish = dLeg < 3.0 ? -0.14 * (1 - dLeg / 3.0) : 0
            const sparkleSeed = Math.sin(ax * 19.19 + ay * 47.73) * 43758.5453
            const sparkle = (sparkleSeed - Math.floor(sparkleSeed)) > 0.9925 ? 0.30 : 0
            color = rubyColor(baseShade * vertShade + hemFinish + sparkle, RED_SATIN, 0.62)
            roughness = sparkle > 0 ? 0.08 : 0.22
            normalFlatten = 0.98
            if (dLeg < 2.4) normalBevel = [0, 16]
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
const load = async name => decode(viewBytes(glb, glb.json.images[imageIndex(name)].bufferView))
const store = async (name, image, lossless = false) => {
  const buf = lossless ? await encodeLossless(image) : await encode(image)
  replaced.set(glb.json.images[imageIndex(name)].bufferView, buf)
}

// 1. 3D Hourglass Body Sculpt + Welded Smooth Normals
sculptBodyMesh(glb, replaced)

// 2. Enable metallicFactor=1 on body & head so metallicRoughnessTexture B channel drives real 18k gold!
for (const mat of glb.json.materials) {
  if (mat.name === 'body' || mat.name === 'head') {
    mat.pbrMetallicRoughness.metallicFactor = 1
  }
}

// 3. Repaint PBR textures (color, lossless metallicRoughness, normal)
const bodyRough = await load('body_roughness')
const bodyNormal = await load('body_normal')
const body = await paintBody(await load('body_color'), bodyRough, bodyNormal)
// Lossless body_color keeps razor-sharp 2px gold piping with ZERO chroma bleeding into ladyLuckSkin!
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
