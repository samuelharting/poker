// Builds the clean, sleek, dark luxury streetwear variants for the two Black male Rocketbox avatars
// so their 3D Cuban chains, iced pendants, grills, diamond studs, watches, and fitted caps stand out:
//  - male-adult-12.glb: Clean matte jet-black / washed dark-charcoal denim jacket with subtle 18k gold
//    buttons, crisp off-white/pure-white crew-neck tee, clean dark charcoal-black slim streetwear jeans,
//    crisp black-and-white designer sneakers with subtle gold accent, and 18k gold & diamond grillz.
//  - male-adult-04.glb: Clean deep matte charcoal / washed obsidian-black zip-up hoodie with subtle
//    metallic silver/platinum zipper teeth & subtle dark-grey hood lining, clean muted dark heather-grey /
//    slate-black crew-neck tee, clean dark charcoal-black streetwear pants, crisp white-and-black
//    designer sneakers, and iced-out platinum & diamond grillz.
//
// Preserves 100% of their original skeletons, morph targets, meshes, hair, and natural Black skin
// tones (faces, necks, beards, hands).
//
//  - male-adult-18.glb: blacked-out pullover hoodie with the hood up (the model has no head under
//    the hood), black pants, black-and-white sneakers, iced platinum grillz.
//  - business-male-05.glb (Rocketbox Professions/Business_Male_05): matte black tailored jacket
//    with gold buttons over a white tee (the dress shirt and tie repainted), black trousers and
//    shoes, 18k gold grillz.
//
// usage: node scripts/build-rapper-avatars.mjs [--src-dir <dir>] [--out-dir <dir>] [--only male-adult-18,business-male-05]
//   The source must be the unpainted GLB written by scripts/convert-rocketbox.mjs (a painted
//   file is refused). For a new body: convert it, copy the GLB to a folder, pass that as --src-dir.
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

const defaultBackupDir = 'C:\\Users\\samue\\.gemini\\antigravity\\brain\\92186627-3c74-43ba-a9e0-b966c3301415\\scratch\\src-backups'
const defaultSrcDir = existsSync(path.join(defaultBackupDir, 'male-adult-12.glb'))
  ? defaultBackupDir
  : path.join(repo, 'assets-src/avatars/rocketbox')

const srcDir = path.resolve(repo, flag('src-dir', defaultSrcDir))
const outDir = path.resolve(repo, flag('out-dir', 'assets-src/avatars/rocketbox') // then: npm run assets:models)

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
  return { data, count: acc.count, n }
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
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
    .webp({ quality, smartSubsample: true, alphaQuality: 100 })
    .toBuffer()

const encodeLossless = image =>
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
    .webp({ lossless: true })
    .toBuffer()

// --- math, noise & colour helpers ---------------------------------------------
const clamp = (v, a = 0, b = 255) => Math.max(a, Math.min(b, v))
const lerp = (a, b, t) => a + (b - a) * t
const mixRgb = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}
const fract = x => x - Math.floor(x)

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

function hash2(ix, iy) {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123
  return fract(n)
}

function valueNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy), b = hash2(ix + 1, iy)
  const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1)
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy)
}

/** Voronoi cell distance + cell id for micro-diamond facets on grillz. */
function voronoi(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  let d1 = 9, d2 = 9, cid = 0
  for (let oy = -1; oy <= 1; oy += 1) {
    for (let ox = -1; ox <= 1; ox += 1) {
      const rx = hash2(ix + ox, iy + oy) * 0.8 + 0.1
      const ry = hash2(ix + ox + 37.3, iy + oy + 91.7) * 0.8 + 0.1
      const dx = ox + rx - fx
      const dy = oy + ry - fy
      const d = Math.hypot(dx, dy)
      if (d < d1) {
        d2 = d1
        d1 = d
        cid = hash2(ix + ox + 11.1, iy + oy + 53.9)
      } else if (d < d2) {
        d2 = d
      }
    }
  }
  return { d1, d2, cid }
}

/**
 * Rich 18k gold albedo with strict B <= 0.22 * R so avatarStyle.ts's body avatarSkinMask
 * is strictly 0.000 on every single gold pixel.
 */
function gold18k(shade, highlight = 0) {
  const s = clamp(0.56 + 0.62 * shade, 0.42, 1.24)
  const r = clamp(248 * s + 34 * highlight, 128, 255)
  const g = clamp(190 * s + 28 * highlight, 88, 224)
  const b = clamp(32 * s + 14 * highlight, 8, Math.min(54, r * 0.22))
  return [r, g, b]
}

/** Mirror-bright iced platinum / chrome silver (B >= G >= R so avatarSkinMask = 0). */
function platinumSilver(shade, sparkle = 0) {
  const s = clamp(0.52 + 0.64 * shade, 0.36, 1.2)
  const r = clamp(206 * s + 48 * sparkle, 108, 252)
  const g = clamp(218 * s + 44 * sparkle, 116, 255)
  const b = clamp(238 * s + 40 * sparkle, 128, 255)
  return [r, g, b]
}

// --- Mesh-derived UV metadata rasterizer --------------------------------------
// Part IDs rasterized directly from Body mesh triangles into 1024x1024 UV space!
const PART_NONE = 0
const PART_HAND = 1
const PART_SHOE = 2
const PART_PANTS = 3
const PART_SLEEVE = 4
const PART_TORSO = 5

/**
 * Rasterizes the Body mesh into a 1024x1024 UV lookup buffer containing:
 *  - partId (HAND, SHOE, PANTS, SLEEVE, TORSO)
 *  - bind-pose 3D position (posX, posY, posZ) interpolated per UV pixel
 * Then dilates HAND first (never overwritten) and garment islands 6px into empty UV
 * padding so mipmaps and UV seams have zero dark/unpainted halo borders.
 */
function buildBodyUvMap(glb, width, height) {
  const bodyNode = glb.json.nodes.find(n => n.mesh !== undefined && glb.json.meshes[n.mesh].name === 'Body')
  if (!bodyNode) throw new Error('Body mesh not found in GLB')
  const prim = glb.json.meshes[bodyNode.mesh].primitives[0]
  const skin = glb.json.skins[bodyNode.skin]
  const jointNames = skin.joints.map(idx => glb.json.nodes[idx].name)

  const pos = readAccessor(glb, prim.attributes.POSITION)
  const uv = readAccessor(glb, prim.attributes.TEXCOORD_0)
  const joints = readAccessor(glb, prim.attributes.JOINTS_0)
  const weights = readAccessor(glb, prim.attributes.WEIGHTS_0)
  const idx = readAccessor(glb, prim.indices)

  const vertPart = new Uint8Array(pos.count)
  for (let i = 0; i < pos.count; i += 1) {
    let handW = 0, footW = 0, legW = 0, armW = 0
    for (let k = 0; k < 4; k += 1) {
      const w = weights.data[i * 4 + k]
      const jn = jointNames[joints.data[i * 4 + k]] || ''
      if (/Hand|Finger|Thumb|Index|Middle|Ring|Pinky/i.test(jn)) handW += w
      else if (/Foot|Toe/i.test(jn)) footW += w
      else if (/Thigh|Calf/i.test(jn)) legW += w
      else if (/UpperArm|Forearm/i.test(jn)) armW += w
    }
    const u1024 = uv.data[i * 2] * 1024
    const v1024 = uv.data[i * 2 + 1] * 1024

    if (handW > 0.35 && v1024 > 833) vertPart[i] = PART_HAND
    else if (footW > 0.35 && v1024 > 540) vertPart[i] = PART_SHOE
    else if (v1024 < 438 && (u1024 < 302 || u1024 > 700)) vertPart[i] = PART_PANTS
    else if (v1024 >= 438 && v1024 <= 834 && (u1024 < 296 || u1024 > 704)) vertPart[i] = PART_SLEEVE
    else if (legW > 0.5 && v1024 < 438 && (u1024 < 310 || u1024 > 690)) vertPart[i] = PART_PANTS
    else if (armW > 0.5 && v1024 >= 435 && v1024 <= 834 && (u1024 < 305 || u1024 > 695)) vertPart[i] = PART_SLEEVE
    else vertPart[i] = PART_TORSO
  }

  const total = width * height
  const part = new Uint8Array(total)
  const posX = new Float32Array(total)
  const posY = new Float32Array(total)
  const posZ = new Float32Array(total)

  for (let t = 0; t < idx.count; t += 3) {
    const i0 = idx.data[t], i1 = idx.data[t + 1], i2 = idx.data[t + 2]
    const p0 = vertPart[i0], p1 = vertPart[i1], p2 = vertPart[i2]
    let triPart = p0
    if (p0 === PART_HAND || p1 === PART_HAND || p2 === PART_HAND) triPart = PART_HAND
    else if (p0 === PART_SHOE || p1 === PART_SHOE || p2 === PART_SHOE) triPart = PART_SHOE
    else if (p1 === p2) triPart = p1

    const x0 = uv.data[i0 * 2] * width, y0 = uv.data[i0 * 2 + 1] * height
    const x1 = uv.data[i1 * 2] * width, y1 = uv.data[i1 * 2 + 1] * height
    const x2 = uv.data[i2 * 2] * width, y2 = uv.data[i2 * 2 + 1] * height
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)
    if (Math.abs(area) < 1e-4) continue

    const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2)) - 1)
    const bx1 = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)) + 1)
    const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2)) - 1)
    const by1 = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)) + 1)

    const px0 = pos.data[i0 * 3], py0 = pos.data[i0 * 3 + 1], pz0 = pos.data[i0 * 3 + 2]
    const px1 = pos.data[i1 * 3], py1 = pos.data[i1 * 3 + 1], pz1 = pos.data[i1 * 3 + 2]
    const px2 = pos.data[i2 * 3], py2 = pos.data[i2 * 3 + 1], pz2 = pos.data[i2 * 3 + 2]

    for (let py = by0; py <= by1; py += 1) {
      for (let px = bx0; px <= bx1; px += 1) {
        const cx = px + 0.5, cy = py + 0.5
        const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) / area
        const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) / area
        const w2 = 1 - w0 - w1
        if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue
        const o = py * width + px
        if (part[o] === PART_HAND) continue // Never overwrite a hand pixel
        part[o] = triPart
        posX[o] = w0 * px0 + w1 * px1 + w2 * px2
        posY[o] = w0 * py0 + w1 * py1 + w2 * py2
        posZ[o] = w0 * pz0 + w1 * pz1 + w2 * pz2
      }
    }
  }

  // Dilate HAND by 4px first so nearby islands NEVER touch hand skin bleed margin!
  for (let pass = 0; pass < 4; pass += 1) {
    const prev = new Uint8Array(part)
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const o = y * width + x
        if (prev[o] !== PART_NONE) continue
        if (
          prev[o - 1] === PART_HAND || prev[o + 1] === PART_HAND ||
          prev[o - width] === PART_HAND || prev[o + width] === PART_HAND
        ) {
          part[o] = PART_HAND
        }
      }
    }
  }

  // Dilate garment islands 6px into empty UV padding so UV seam mip sampling stays clean!
  for (let pass = 0; pass < 6; pass += 1) {
    const prevP = new Uint8Array(part)
    const prevX = new Float32Array(posX)
    const prevY = new Float32Array(posY)
    const prevZ = new Float32Array(posZ)
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const o = y * width + x
        if (prevP[o] !== PART_NONE) continue
        const nbs = [o - 1, o + 1, o - width, o + width]
        for (const nb of nbs) {
          if (prevP[nb] !== PART_NONE && prevP[nb] !== PART_HAND) {
            part[o] = prevP[nb]
            posX[o] = prevX[nb]
            posY[o] = prevY[nb]
            posZ[o] = prevZ[nb]
            break
          }
        }
      }
    }
  }

  return { part, posX, posY, posZ }
}

// --- Shared Grillz Painter (head_color + head_roughness) ----------------------
/**
 * Paints gleaming metallic grillz strictly onto the upper & lower tooth enamel
 * inside Rocketbox head UV region u in [0.004..0.138], v in [0.732..0.892].
 * Preserves 100% of gums, tongue, lips, face skin, beard, and hair!
 */
function paintTeethGrillz(headColor, headRough, style) {
  const { data, width, height } = headColor
  const rData = headRough.data
  const rw = headRough.width, rh = headRough.height

  // Ensure B channel (metallic) is strictly 0 everywhere on head before painting grillz!
  for (let p = 0; p < rData.length; p += 4) rData[p + 2] = 0

  const x0 = Math.floor(0.004 * width), x1 = Math.ceil(0.138 * width)
  const y0 = Math.floor(0.732 * height), y1 = Math.ceil(0.892 * height)

  for (let y = y0; y < y1; y += 1) {
    const v = y / height
    const ry = Math.min(rh - 1, Math.floor(v * rh))
    for (let x = x0; x < x1; x += 1) {
      const u = x / width
      // Exclude central tongue/mouth cavity (u between 0.057 and 0.080)
      const inLower = u >= 0.004 && u <= 0.057
      const inUpper = u >= 0.080 && u <= 0.137
      if (!inLower && !inUpper) continue

      const i = (y * width + x) * 4
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const rx = Math.min(rw - 1, Math.floor(u * rw))
      const ri = (ry * rw + rx) * 4
      const origRoughG = rData[ri + 1]

      const lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
      const roughMask = smooth(185, 118, origRoughG)
      const lumMask = smooth(0.24, 0.42, lum)
      const nonGumMask = smooth(0.24, 0.14, (r - g) / 255)
      const toothMask = roughMask * lumMask * nonGumMask
      if (toothMask < 0.02) continue

      // Local tooth curvature & inter-tooth groove detection for crisp individual caps
      const yUp = Math.max(y0, y - 5), yDn = Math.min(y1 - 1, y + 5)
      const iUp = (yUp * width + x) * 4, iDn = (yDn * width + x) * 4
      const lumAvg = ((0.3 * data[iUp] + 0.59 * data[iUp + 1] + 0.11 * data[iUp + 2]) +
        (0.3 * data[iDn] + 0.59 * data[iDn + 1] + 0.11 * data[iDn + 2])) / 510
      const crevice = smooth(-0.04, 0.03, lum - lumAvg)
      const archCenter = inUpper ? 0.118 : 0.022
      const crownHighlight = Math.exp(-Math.pow((u - archCenter) / 0.011, 2))
      const frontBoost = Math.exp(-Math.pow((v - 0.810) / 0.048, 2))

      // Crisp micro-diamond pavé grid across front teeth
      const dv = voronoi(u * 260, v * 260)
      const facetSparkle = (1 - smooth(0.14, 0.30, dv.d1)) * frontBoost * smooth(0.35, 0.72, crevice)
      const glintPeak = (1 - smooth(0.04, 0.14, dv.d1)) * (dv.cid > 0.42 ? 1 : 0) * frontBoost

      let target
      let targetRough
      if (style === 'gold-diamond') {
        // 18k Gold & Diamond Grillz
        const goldBase = gold18k(0.45 + 0.55 * lum + 0.35 * crownHighlight, crownHighlight * 0.85)
        const capped = goldBase.map(c => c * (0.42 + 0.58 * crevice))
        const diamondCol = [255, 252, 244]
        const mixD = clamp(facetSparkle * 0.45 + glintPeak * 0.82, 0, 0.92)
        target = mixRgb(capped, diamondCol, mixD)
        targetRough = 0.14
      } else {
        // Iced-Out Platinum & Diamond Grillz
        const platBase = platinumSilver(0.46 + 0.55 * lum + 0.36 * crownHighlight, crownHighlight * 0.85)
        const capped = platBase.map(c => c * (0.40 + 0.60 * crevice))
        // Pure white & icy crystal-blue VVS diamond pavé fire
        const diamondCol = dv.cid > 0.68 ? [212, 242, 255] : [255, 255, 255]
        const mixD = clamp(facetSparkle * 0.52 + glintPeak * 0.90, 0, 0.96)
        target = mixRgb(capped, diamondCol, mixD)
        targetRough = 0.12
      }

      data[i] = clamp(Math.round(lerp(r, target[0], toothMask)))
      data[i + 1] = clamp(Math.round(lerp(g, target[1], toothMask)))
      data[i + 2] = clamp(Math.round(lerp(b, target[2], toothMask)))

      const origG = origRoughG / 255
      rData[ri + 1] = clamp(Math.round(lerp(origG, targetRough, toothMask) * 255))
      rData[ri + 2] = clamp(Math.round(toothMask * 255))
    }
  }
}

// ==============================================================================
// AVATAR 1: male-adult-12.glb (Clean Luxury Black Denim + Crisp White Tee)
// ==============================================================================
function paintMale12Body(bodyColor, bodyRough, uvMap) {
  const { data, width, height } = bodyColor
  const rData = bodyRough.data
  const src = new Uint8Array(data)
  const srcR = new Uint8Array(rData)
  const { part, posY, posZ } = uvMap

  // Initialize B channel (metallic) to 0 everywhere so only subtle gold hardware is metallic
  for (let p = 0; p < rData.length; p += 4) rData[p + 2] = 0

  // Exact hardware button positions measured from original m12_body_roughness.png
  const buttons = [
    [433, 581, 4.7], // left chest pocket
    [568, 581, 4.7], // right chest pocket
    [488, 571, 4.5], // placket 1
    [484, 625, 4.5], // placket 2
    [479, 683, 4.5], // placket 3
    [474, 738, 4.5], // placket 4
    [468, 793, 4.5], // placket 5
  ]

  for (let y = 0; y < height; y += 1) {
    const ay = (y / height) * 1024
    for (let x = 0; x < width; x += 1) {
      const ax = (x / width) * 1024
      const o = y * width + x
      const pId = part[o]
      const i = o * 4

      // IRONCLAD SKIN GUARD: Never touch hands or empty non-garment pixels!
      if (pId === PART_HAND || pId === PART_NONE) continue
      if (ay >= 834 && (ax < 238 || ax > 768) && pId !== PART_SHOE) continue

      const sr = src[i], sg = src[i + 1], sb = src[i + 2]
      const lum = (0.3 * sr + 0.59 * sg + 0.11 * sb) / 255
      const { s: sat } = hsv(sr, sg, sb)

      const wy = posY[o], wz = posZ[o]
      let outRgb = [sr, sg, sb]
      let outRough = srcR[i + 1] / 255
      let outMetal = 0.0

      // --- 1. UNDERSHIRT (Crisp Clean Off-White / Pure-White Crew-Neck Tee) ---
      // Strictly exclude the back jacket waist hem (which starts around ay ~ 92 with wz < -0.01 & wy < 1.30)
      const isWhiteTee = pId === PART_TORSO && ay < 112 && ax > 286 && ax < 696 &&
        !(wz < -0.01 && wy < 1.30) &&
        (ay < 84 || (lum > 0.48 && sat < 0.14))
      if (isWhiteTee) {
        // Gently smooth out the faint original grey chest bars while keeping natural soft cloth folds
        const inFaintPrint = ax >= 420 && ax <= 545 && ay >= 26 && ay <= 86
        const cleanLum = inFaintPrint ? lerp(lum, Math.max(lum, 0.78), 0.78) : lum
        const fold = clamp((cleanLum - 0.35) / 0.58, 0.0, 1.05)
        const w = clamp(Math.round(194 + 56 * fold), 186, 250)
        // Clean crisp neutral off-white (B === G === R so avatarSkinMask = 0)
        outRgb = [w, w, w]
        outRough = 0.84
        outMetal = 0.0
      }

      // --- 2. JACKET COLLAR, BODY & SLEEVES (Clean Matte Jet-Black / Washed Dark-Charcoal Denim) ---
      else if (pId === PART_TORSO || pId === PART_SLEEVE) {
        // Preserve original denim weave, folds, and seams; dye cleanly around [26, 27, 32]
        const fold = clamp((lum - 0.04) / 0.42, 0.0, 1.30)
        const f = Math.pow(fold, 0.92)
        // Cool matte charcoal-black (B >= G >= R so avatarSkinMask = 0 everywhere)
        let col = [
          12 + 27 * f,
          13 + 28 * f,
          16 + 32 * f,
        ]
        outRough = lerp(0.84, 0.72, clamp(f, 0, 1))
        outMetal = 0.0

        // Subtle gleaming 18k gold denim hardware buttons (front pockets & placket only)
        const isFront = pId === PART_TORSO && wz >= -0.02 && ay < 890
        if (isFront) {
          for (const [bx, by, br] of buttons) {
            const d = Math.hypot(ax - bx, ay - by)
            if (d < br + 1.8) {
              if (d < br) {
                const dome = Math.sqrt(Math.max(0, 1 - (d / br) * (d / br)))
                const rim = Math.abs(d - br * 0.72) < 0.8 ? 0.76 : 1.0
                col = gold18k((0.46 + 0.46 * dome) * rim, dome * 0.55)
                outRough = 0.22
                outMetal = 1.0
              } else {
                // Crisp subtle dark recess around button
                col = [10, 10, 13]
                outRough = 0.65
                outMetal = 0.0
              }
            }
          }
        }

        outRgb = col
      }

      // --- 3. PANTS & BELT (Clean Dark Charcoal-Black Slim Streetwear Jeans) ---
      else if (pId === PART_PANTS) {
        const isBelt = ay < 36 && ((ax >= 186 && ax <= 284) || (ax >= 716 && ax <= 824))
        if (isBelt) {
          // Clean black leather belt with smooth brushed 18k gold buckle on the real buckle area
          const buckleBlend = (ax >= 224 && ax <= 248 && ay >= 4 && ay <= 30)
            ? smooth(0.24, 0.48, lum)
            : 0
          const bf = clamp(lum / 0.35, 0, 1)
          const leather = [13 + 11 * bf, 13 + 11 * bf, 16 + 13 * bf]
          if (buckleBlend > 0.02) {
            const gCol = gold18k(0.46 + 0.42 * lum, 0.32)
            outRgb = mixRgb(leather, gCol, buckleBlend)
            outRough = lerp(0.44, 0.24, buckleBlend)
            outMetal = buckleBlend
          } else {
            outRgb = leather
            outRough = 0.44
            outMetal = 0.0
          }
        } else {
          // Clean washed dark charcoal-black slim denim preserving folds, seams & pockets
          const fold = clamp((lum - 0.08) / 0.64, 0.0, 1.18)
          const f = Math.pow(fold, 0.88)
          outRgb = [
            12 + 27 * f,
            13 + 28 * f,
            16 + 33 * f,
          ]
          outRough = lerp(0.84, 0.74, clamp(f, 0, 1))
          outMetal = 0.0
        }
      }

      // --- 4. SHOES (Crisp Black-and-White Designer Sneakers + Subtle Clean Gold Accent) ---
      else if (pId === PART_SHOE) {
        // Subtle clean 18k gold accent on the original thin blue midsole pinstripe & top lace aglets
        const isMidsolePinstripe = sat > 0.16 && lum < 0.46
        const isLaceAglet = (ay >= 746 && ay <= 758) && (
          (ax >= 292 && ax <= 300) || (ax >= 334 && ax <= 342) ||
          (ax >= 672 && ax <= 680) || (ax >= 714 && ax <= 722)
        )
        if (isMidsolePinstripe || isLaceAglet) {
          outRgb = gold18k(0.76 + 0.25 * lum, 0.65)
          outRough = 0.20
          outMetal = 1.0
        } else if (lum < 0.38) {
          // Sleek matte jet-black designer leather panels
          const f = clamp(lum / 0.38, 0, 1)
          outRgb = [15 + 22 * f, 16 + 22 * f, 20 + 24 * f]
          outRough = 0.42
          outMetal = 0.0
        } else {
          // Crisp optic-white leather upper, laces & clean midsole
          const f = clamp((lum - 0.38) / 0.58, 0, 1.05)
          const w = clamp(Math.round(186 + 68 * f), 178, 254)
          outRgb = [w, w, Math.min(255, w + 1)]
          outRough = 0.36
          outMetal = 0.0
        }
      }

      data[i] = clamp(Math.round(outRgb[0]))
      data[i + 1] = clamp(Math.round(outRgb[1]))
      data[i + 2] = clamp(Math.round(outRgb[2]))
      rData[i + 1] = clamp(Math.round(outRough * 255))
      rData[i + 2] = clamp(Math.round(outMetal * 255))
    }
  }
}

// ==============================================================================
// AVATAR 2: male-adult-04.glb (Clean Obsidian Zip Hoodie + Slate-Charcoal Tee)
// ==============================================================================
function paintMale04Body(bodyColor, bodyRough, uvMap) {
  const { data, width, height } = bodyColor
  const rData = bodyRough.data
  const src = new Uint8Array(data)
  const srcR = new Uint8Array(rData)
  const { part, posY, posZ } = uvMap

  // Initialize B channel (metallic) to 0 everywhere so only metallic silver zipper gleams
  for (let p = 0; p < rData.length; p += 4) rData[p + 2] = 0

  for (let y = 0; y < height; y += 1) {
    const ay = (y / height) * 1024
    for (let x = 0; x < width; x += 1) {
      const ax = (x / width) * 1024
      const o = y * width + x
      const pId = part[o]
      const i = o * 4

      // IRONCLAD SKIN GUARD: Never touch hands or empty pixels!
      if (pId === PART_HAND || pId === PART_NONE) continue
      if (ay >= 834 && (ax < 214 || ax > 786) && pId !== PART_SHOE) continue

      const sr = src[i], sg = src[i + 1], sb = src[i + 2]
      const lum = (0.3 * sr + 0.59 * sg + 0.11 * sb) / 255
      const { h, s: sat } = hsv(sr, sg, sb)

      const wz = posZ[o]
      let outRgb = [sr, sg, sb]
      let outRough = srcR[i + 1] / 255
      let outMetal = 0.0

      // Accurately detect m04 sub-garments inside TORSO (including teal + pink 'D' graphic & anti-aliased edges)
      const isTealTeeFront = pId === PART_TORSO && ax >= 430 && ax <= 574 && ay >= 340 && ay <= 636 && (
        (sat > 0.14 && h >= 145 && h <= 358) ||
        (sb > sr + 10 && sb > 55)
      )
      const isTealTeeHem = pId === PART_TORSO && ay >= 792 && ay <= 876 && ax >= 306 && ax <= 696 && sat > 0.15 && h >= 150 && h <= 245
      const isTealTeeUpper = pId === PART_TORSO && ay < 172 && ((ax >= 276 && ax <= 368) || (ax >= 636 && ax <= 728)) && sat > 0.15 && h >= 150 && h <= 245
      const isUndershirt = isTealTeeFront || isTealTeeHem || isTealTeeUpper

      // Outer hood resting on upper back (bottom center light grey fleece)
      const isOuterHood = pId === PART_TORSO && ay >= 848 && ax >= 332 && ax <= 674
      // Inner hood lining & collar arch framing neck/chest
      const isHoodLining = pId === PART_TORSO && !isUndershirt && !isOuterHood && (
        (ay >= 368 && ay <= 626 && ax >= 282 && ax <= 718 && lum > 0.26 && sat < 0.20) ||
        (ay >= 152 && ay <= 378 && ((ax >= 282 && ax <= 362) || (ax >= 642 && ax <= 722)) && lum > 0.26 && sat < 0.20)
      )

      // --- 1. UNDERSHIRT (Clean Muted Dark Heather-Grey / Slate-Black Crew-Neck Tee) ---
      if (isUndershirt) {
        // Fine cotton heather knit grain + gentle cloth shading, completely erasing the pink 'D' graphic
        const heather = (valueNoise(ax * 0.45, ay * 0.45) - 0.5) * 6.0 + (valueNoise(ax * 1.2, ay * 1.2) - 0.5) * 3.0
        // Only preserve very subtle dark crease shadows from original tee so pink 'D' luminance doesn't ghost
        const creaseShade = isTealTeeFront
          ? lerp(0.88, 1.06, smooth(0.18, 0.45, lum))
          : lerp(0.82, 1.08, smooth(0.15, 0.48, lum))
        outRgb = [
          clamp(45 * creaseShade + heather, 30, 68),
          clamp(47 * creaseShade + heather, 32, 70),
          clamp(53 * creaseShade + heather, 36, 78),
        ]
        outRough = 0.86
        outMetal = 0.0
      }

      // --- 2. OUTER HOOD (Clean Deep Matte Charcoal / Obsidian-Black Hoodie Fleece) ---
      else if (isOuterHood) {
        const fold = clamp((lum - 0.24) / 0.50, 0.0, 1.22)
        const fleece = (valueNoise(ax * 0.42, ay * 0.42) - 0.5) * 4.0
        outRgb = [
          clamp(18 + 25 * fold + fleece, 12, 54),
          clamp(19 + 26 * fold + fleece, 13, 56),
          clamp(23 + 30 * fold + fleece, 16, 64),
        ]
        outRough = 0.86
        outMetal = 0.0
      }

      // --- 3. INNER HOOD LINING / COLLAR ARCH (Subtle Dark Heather-Grey Lining) ---
      else if (isHoodLining) {
        const fold = clamp((lum - 0.22) / 0.55, 0.0, 1.22)
        const heather = (valueNoise(ax * 0.48, ay * 0.48) - 0.5) * 5.0
        outRgb = [
          clamp(36 + 34 * fold + heather, 24, 82),
          clamp(38 + 35 * fold + heather, 26, 84),
          clamp(43 + 39 * fold + heather, 30, 92),
        ]
        outRough = 0.88
        outMetal = 0.0
      }

      // --- 4. ZIP-UP HOODIE BODY & SLEEVES (Clean Deep Matte Charcoal / Obsidian-Black) ---
      else if (pId === PART_TORSO || pId === PART_SLEEVE) {
        const fold = clamp((lum - 0.04) / 0.28, 0.0, 1.32)
        const isSleeve = pId === PART_SLEEVE
        const isBack = !isSleeve && wz < -0.02
        const isFront = !isSleeve && wz >= -0.02

        const isWaistRib = !isSleeve && ((isFront && ay >= 756 && ay <= 804) || (isBack && ay <= 52))
        const isCuffRib = isSleeve && ay >= 750 && ay <= 834

        let col
        if (isWaistRib || isCuffRib) {
          // Clean matte obsidian ribbed waist & sleeve cuffs
          const rib = 0.90 + 0.10 * Math.sin(ax * 0.9)
          const rf = clamp(fold, 0, 1)
          col = [
            (13 + 15 * rf) * rib,
            (14 + 16 * rf) * rib,
            (17 + 19 * rf) * rib,
          ]
          outRough = 0.88
          outMetal = 0.0
        } else {
          // Clean matte deep charcoal / washed obsidian-black cloth preserving all original folds & seams
          const f = Math.pow(fold, 0.94)
          col = [
            13 + 27 * f,
            14 + 28 * f,
            17 + 32 * f,
          ]
          outRough = lerp(0.84, 0.72, clamp(f, 0, 1))
          outMetal = 0.0

          // Subtle metallic silver/platinum front zipper teeth & pull
          if (isFront) {
            const onMainZipTape = Math.abs(ax - 502) < 8.0 && ay >= 610 && ay <= 798
            const onMainZipTeeth = Math.abs(ax - 502) < 2.6 && ay >= 610 && ay <= 798
            const onZipPull = Math.abs(ax - 502) < 4.8 && ay >= 614 && ay <= 634

            const vLeftX = lerp(455, 498, clamp((ay - 455) / (614 - 455), 0, 1))
            const vRightX = lerp(549, 506, clamp((ay - 455) / (614 - 455), 0, 1))
            const onVTeeth = ay >= 458 && ay <= 614 && (Math.abs(ax - vLeftX) < 1.8 || Math.abs(ax - vRightX) < 1.8)

            if (onZipPull) {
              col = platinumSilver(0.68, 0.55)
              outRough = 0.18
              outMetal = 1.0
            } else if (onMainZipTeeth) {
              const tooth = Math.sin(ay * 2.2) > 0 ? 1.0 : 0.42
              col = platinumSilver(0.48 + 0.34 * tooth, tooth * 0.45)
              outRough = 0.22
              outMetal = 1.0
            } else if (onVTeeth) {
              const tooth = Math.sin(ay * 2.2) > 0 ? 1.0 : 0.42
              col = platinumSilver(0.36 + 0.28 * tooth, tooth * 0.28)
              outRough = 0.26
              outMetal = 0.85
            } else if (onMainZipTape) {
              // Subtle matte black zipper fabric tape flanking the metallic teeth
              col = [15, 16, 19]
              outRough = 0.84
              outMetal = 0.0
            }
          }
        }

        outRgb = col
      }

      // --- 5. PANTS & BELT (Clean Dark Charcoal / Black Streetwear Pants) ---
      else if (pId === PART_PANTS) {
        const isBelt = ay < 36
        if (isBelt) {
          const isBuckle = ax >= 756 && ax <= 794 && lum > 0.20
          if (isBuckle) {
            outRgb = platinumSilver(0.72, 0.55)
            outRough = 0.20
            outMetal = 1.0
          } else {
            outRgb = [15, 16, 19]
            outRough = 0.44
            outMetal = 0.0
          }
        } else {
          // Clean matte dark charcoal-black streetwear pants preserving all creases & pockets
          const fold = clamp((lum - 0.06) / 0.34, 0.0, 1.28)
          const f = Math.pow(fold, 0.92)
          outRgb = [
            14 + 26 * f,
            15 + 27 * f,
            18 + 31 * f,
          ]
          outRough = lerp(0.84, 0.74, clamp(f, 0, 1))
          outMetal = 0.0
        }
      }

      // --- 6. SHOES (Crisp White-and-Black Designer Sneakers) ---
      else if (pId === PART_SHOE) {
        if (sat > 0.18) {
          // Original cyan & magenta accent straps -> sleek jet-black designer leather
          const f = clamp(lum / 0.55, 0, 1)
          outRgb = [16 + 20 * f, 17 + 20 * f, 21 + 22 * f]
          outRough = 0.40
          outMetal = 0.0
        } else if (lum < 0.35) {
          // Outsole, collar lining & dark trim -> crisp matte black
          const f = clamp(lum / 0.35, 0, 1)
          outRgb = [15 + 22 * f, 16 + 22 * f, 20 + 24 * f]
          outRough = 0.46
          outMetal = 0.0
        } else {
          // Crisp optic-white designer sneaker leather, laces & midsole
          const f = clamp((lum - 0.35) / 0.60, 0, 1.05)
          const w = clamp(Math.round(176 + 78 * f), 168, 254)
          outRgb = [w, w, Math.min(255, w + 1)]
          outRough = 0.36
          outMetal = 0.0
        }
      }

      data[i] = clamp(Math.round(outRgb[0]))
      data[i + 1] = clamp(Math.round(outRgb[1]))
      data[i + 2] = clamp(Math.round(outRgb[2]))
      rData[i + 1] = clamp(Math.round(outRough * 255))
      rData[i + 2] = clamp(Math.round(outMetal * 255))
    }
  }
}

// ==============================================================================
// AVATAR 3: male-adult-18.glb (Blacked-Out Pullover Hoodie, Hood Up)
// ==============================================================================
// The hood is part of the body mesh and the model has no skull, ears or hair under it,
// so the hood stays up. The white tee collar lives in the head texture and is kept.
function paintMale18Body(bodyColor, bodyRough, uvMap) {
  const { data, width, height } = bodyColor
  const rData = bodyRough.data
  const src = new Uint8Array(data)
  const srcR = new Uint8Array(rData)
  const { part } = uvMap

  for (let p = 0; p < rData.length; p += 4) rData[p + 2] = 0

  // Henley placket buttons (measured on the 1024 body texture).
  const buttons = [[510, 423, 4.6], [511, 459, 4.6]]

  for (let y = 0; y < height; y += 1) {
    const ay = (y / height) * 1024
    for (let x = 0; x < width; x += 1) {
      const ax = (x / width) * 1024
      const o = y * width + x
      const pId = part[o]
      const i = o * 4

      // Never touch the hands.
      if (pId === PART_HAND) continue
      if (ay >= 840 && (ax < 244 || ax > 780) && pId !== PART_SHOE) continue

      const sr = src[i], sg = src[i + 1], sb = src[i + 2]
      const lum = (0.3 * sr + 0.59 * sg + 0.11 * sb) / 255
      const { s: sat } = hsv(sr, sg, sb)
      // The source pads its islands with light grey cloth: dye that too (unless it is skin
      // coloured), or the mipmaps pull a pale line onto every seam of the black hoodie.
      if (pId === PART_NONE && (lum < 0.02 || (sr > sb + 24 && sat > 0.25))) continue
      let outRgb = [sr, sg, sb]
      let outRough = srcR[i + 1] / 255
      let outMetal = 0.0

      if (pId === PART_PANTS) {
        const isBelt = ay < 44 && lum > 0.3
        if (isBelt) {
          // Woven belt -> black leather.
          const bf = clamp((lum - 0.3) / 0.5, 0, 1)
          outRgb = [14 + 10 * bf, 15 + 10 * bf, 18 + 12 * bf]
          outRough = 0.46
        } else {
          // Already black: even it out to the same washed charcoal as the others.
          const f = Math.pow(clamp((lum - 0.02) / 0.2, 0.0, 1.25), 0.9)
          outRgb = [13 + 26 * f, 14 + 27 * f, 17 + 31 * f]
          outRough = lerp(0.84, 0.74, clamp(f, 0, 1))
        }
      } else if (pId === PART_SHOE) {
        if (lum > 0.5 && sat < 0.22) {
          // Sole print and trim -> optic white.
          const f = clamp((lum - 0.5) / 0.45, 0, 1.05)
          const w = clamp(Math.round(184 + 68 * f), 176, 254)
          outRgb = [w, w, Math.min(255, w + 1)]
          outRough = 0.38
        } else {
          // Olive uppers -> matte black leather.
          const f = clamp(lum / 0.5, 0, 1)
          outRgb = [15 + 24 * f, 16 + 24 * f, 20 + 26 * f]
          outRough = 0.44
        }
      } else {
        // Hoodie body, sleeves and hood: deep matte black fleece, folds and seams kept.
        const fold = clamp((lum - 0.16) / 0.46, 0.0, 1.3)
        const f = Math.pow(fold, 1.05)
        const fleece = (valueNoise(ax * 0.42, ay * 0.42) - 0.5) * 3.0
        let col = [
          clamp(11 + 25 * f + fleece, 8, 52),
          clamp(12 + 26 * f + fleece, 9, 54),
          clamp(15 + 30 * f + fleece, 11, 62),
        ]
        outRough = lerp(0.88, 0.76, clamp(f, 0, 1))
        for (const [bx, by, br] of buttons) {
          const d = Math.hypot(ax - bx, ay - by)
          if (d < br) {
            const dome = Math.sqrt(Math.max(0, 1 - (d / br) * (d / br)))
            col = platinumSilver(0.42 + 0.42 * dome, dome * 0.5)
            outRough = 0.22
            outMetal = 1.0
          } else if (d < br + 1.6) {
            col = [9, 9, 12]
            outRough = 0.7
          }
        }
        outRgb = col
      }

      data[i] = clamp(Math.round(outRgb[0]))
      data[i + 1] = clamp(Math.round(outRgb[1]))
      data[i + 2] = clamp(Math.round(outRgb[2]))
      rData[i + 1] = clamp(Math.round(outRough * 255))
      rData[i + 2] = clamp(Math.round(outMetal * 255))
    }
  }
}

// ==============================================================================
// AVATAR 4: business-male-05.glb (Black Tailored Jacket + Crisp White Tee)
// ==============================================================================
// Rocketbox Professions/Business_Male_05. The purple dress shirt and the tie are painted as one
// white tee; the checked suit becomes a matte black jacket and trousers with gold buttons.
function paintBusiness05Body(bodyColor, bodyRough, uvMap) {
  const { data, width, height } = bodyColor
  const rData = bodyRough.data
  const src = new Uint8Array(data)
  const srcR = new Uint8Array(rData)
  const { part, posY } = uvMap

  for (let p = 0; p < rData.length; p += 4) rData[p + 2] = 0

  // Jacket front buttons (measured on the 1024 body texture).
  const buttons = [[523, 663, 5.2], [523, 725, 5.2]]

  for (let y = 0; y < height; y += 1) {
    const ay = (y / height) * 1024
    for (let x = 0; x < width; x += 1) {
      const ax = (x / width) * 1024
      const o = y * width + x
      const pId = part[o]
      const i = o * 4

      if (pId === PART_HAND) continue
      if (ay >= 840 && (ax < 256 || ax > 768) && pId !== PART_SHOE) continue

      const sr = src[i], sg = src[i + 1], sb = src[i + 2]
      const lum = (0.3 * sr + 0.59 * sg + 0.11 * sb) / 255
      let outRgb = [sr, sg, sb]
      let outRough = srcR[i + 1] / 255
      let outMetal = 0.0

      // Purple shirt (collar pieces and the chest V), anti-aliased edges included.
      const inShirtArea = ay >= 396 && ay <= 644 && ax >= 296 && ax <= 728
      const { h: hue, s: sat } = hsv(sr, sg, sb)
      // Purple cloth, or the light shirt buttons and stitching inside it (the suit is far darker).
      const purple = !inShirtArea ? 0 : Math.max(
        hue >= 240 && hue <= 335 ? smooth(0.1, 0.22, sat) * smooth(0.05, 0.14, lum) : 0,
        smooth(0.3, 0.4, lum),
      )
      // Island padding: only the purple padding is repainted (it would bleed onto the tee's edge).
      if (pId === PART_NONE && purple < 0.02) continue
      // The tie: its own island at the bottom of the texture, up at chest height on the body.
      const isTie = pId === PART_TORSO && ay > 850 && ax > 360 && ax < 650 && posY[o] > 1.15

      if (pId === PART_SHOE) {
        // Black dress shoes -> clean black leather, a touch glossier.
        const f = clamp(lum / 0.45, 0, 1.1)
        outRgb = [13 + 30 * f, 14 + 30 * f, 17 + 33 * f]
        outRough = 0.34
      } else if (isTie) {
        const w = clamp(Math.round(214 + 26 * smooth(0.05, 0.4, lum)), 206, 244)
        outRgb = [w, w, w]
        outRough = 0.84
      } else {
        // Matte black jacket, sleeves and trousers; the suit's check stays as a faint weave.
        const fold = clamp((lum - 0.03) / 0.24, 0.0, 1.3)
        const f = Math.pow(fold, 0.95)
        let col = [12 + 26 * f, 13 + 27 * f, 16 + 31 * f]
        let rough = lerp(0.82, 0.7, clamp(f, 0, 1))
        let metal = 0.0
        if (pId !== PART_PANTS && pId !== PART_SLEEVE) {
          for (const [bx, by, br] of buttons) {
            const d = Math.hypot(ax - bx, ay - by)
            if (d < br) {
              const dome = Math.sqrt(Math.max(0, 1 - (d / br) * (d / br)))
              col = gold18k(0.46 + 0.46 * dome, dome * 0.55)
              rough = 0.22
              metal = 1.0
            } else if (d < br + 1.8) {
              col = [9, 9, 12]
              rough = 0.66
            }
          }
        }
        if (inShirtArea && purple > 0.02) {
          // Soft cloth shading from the shirt's own folds, no purple left.
          const shade = clamp((lum - 0.25) / 0.5, 0.0, 1.05)
          const w = clamp(Math.round(204 + 44 * shade), 198, 250)
          col = mixRgb(col, [w, w, w], purple)
          rough = lerp(rough, 0.84, purple)
          metal *= 1 - purple
        }
        outRgb = col
        outRough = rough
        outMetal = metal
      }

      data[i] = clamp(Math.round(outRgb[0]))
      data[i + 1] = clamp(Math.round(outRgb[1]))
      data[i + 2] = clamp(Math.round(outRgb[2]))
      rData[i + 1] = clamp(Math.round(outRough * 255))
      rData[i + 2] = clamp(Math.round(outMetal * 255))
    }
  }
}

// --- Build Driver -------------------------------------------------------------
async function buildAvatar(filename, painterFn, grillzStyle, label) {
  const srcPath = path.join(srcDir, filename)
  const outPath = path.join(outDir, filename)
  const glb = readGlb(readFileSync(srcPath))
  // A painted file as the source would be dyed twice (the painters read the original cloth colours).
  if (glb.json.asset?.extras?.rapperDrip) {
    throw new Error(`${srcPath} is already painted. Pass --src-dir with the unpainted GLB from scripts/convert-rocketbox.mjs`)
  }

  const imageIndex = name => glb.json.images.findIndex(image => image.name === name)
  const replaced = new Map()
  const load = async name => decode(viewBytes(glb, glb.json.images[imageIndex(name)].bufferView))
  const store = async (name, image, lossless = false) => {
    const buf = lossless ? await encodeLossless(image) : await encode(image)
    replaced.set(glb.json.images[imageIndex(name)].bufferView, buf)
  }

  // Enable metallicFactor=1 on body & head so lossless metallicRoughness B=255 drives real gold/platinum hardware & grillz
  for (const mat of glb.json.materials) {
    if (mat.name === 'body' || mat.name === 'head') {
      mat.pbrMetallicRoughness.metallicFactor = 1
    }
  }

  const bodyColor = await load('body_color')
  const bodyRough = await load('body_roughness')
  const uvMap = buildBodyUvMap(glb, bodyColor.width, bodyColor.height)
  painterFn(bodyColor, bodyRough, uvMap)

  await store('body_color', bodyColor, false)
  await store('body_roughness', bodyRough, true)

  const headColor = await load('head_color')
  const headRough = await load('head_roughness')
  paintTeethGrillz(headColor, headRough, grillzStyle)

  await store('head_color', headColor, false)
  await store('head_roughness', headRough, true)

  glb.json.asset = {
    ...glb.json.asset,
    extras: {
      ...(glb.json.asset?.extras ?? {}),
      rapperDrip: `${label} (scripts/build-rapper-avatars.mjs)`,
    },
  }

  const bytes = writeGlb(glb, replaced)
  writeFileSync(outPath, bytes)
  console.log(`wrote ${path.relative(repo, outPath)} (${bytes.length} bytes) [${label}]`)
}

const AVATARS = [
  ['male-adult-12.glb', paintMale12Body, 'gold-diamond', 'Clean Luxury Dark Streetwear — Matte Black Denim, White Tee & 18k Grillz'],
  ['male-adult-04.glb', paintMale04Body, 'platinum-diamond', 'Clean Luxury Dark Streetwear — Obsidian Zip Hoodie, Slate Tee & Iced Platinum Grillz'],
  ['male-adult-18.glb', paintMale18Body, 'platinum-diamond', 'Blacked-Out Streetwear — Black Pullover Hoodie (Hood Up), White Tee & Iced Platinum Grillz'],
  ['business-male-05.glb', paintBusiness05Body, 'gold-diamond', 'Clean Luxury Dark Streetwear — Black Tailored Jacket, White Tee & 18k Grillz'],
]
const only = (flag('only', '') ?? '').split(',').map(name => name.trim().replace(/\.glb$/i, '')).filter(Boolean)
for (const [filename, painter, grillz, label] of AVATARS) {
  if (only.length && !only.includes(filename.replace(/\.glb$/i, ''))) continue
  await buildAvatar(filename, painter, grillz, label)
}
