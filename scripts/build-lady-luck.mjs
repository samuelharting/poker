// Builds Lady Luck's own outfit variant of the Rocketbox "Female_Party_01" GLB.
//
// usage: node scripts/build-lady-luck.mjs [--src public/models/avatars/rocketbox/female-party-01.glb]
//                                         [--out public/models/avatars/rocketbox/lady-luck.glb]
//
// Same meshes, skeleton and morphs as the source (written by convert-rocketbox.mjs,
// which this script never touches); only the textures are repainted:
//  - body: the white camisole becomes a deep red satin top with black lace trim,
//    the teal under-layer black, the denim shorts black satin hot pants, sheer black stockings with a lace band under them, and
//    glossy black boots; a matching roughness map makes satin and patent shine;
//  - head: glossy red lips, winged liner, smoky lids, soft blush, gold hoops and a
//    gold pendant chain (they were teal / silver);
//  - hair: a warmer, richer honey blonde with brighter strand highlights.
// UV islands were mapped by eye on the 1024 body / 2048 head atlases.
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

const encode = (image, quality = 90) =>
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).webp({ quality, alphaQuality: 100 }).toBuffer()

// --- colour helpers ------------------------------------------------------------
const clamp = (v, a = 0, b = 255) => Math.max(a, Math.min(b, v))
const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}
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

/** Fabric colour from the source pixel's shading (folds, seams) on a new base colour. */
function dye(lum, base, gloss) {
  // lum 0..1 of the source; keep fold shading, push highlights toward a sheen.
  const shade = 0.35 + 0.85 * lum
  const sheen = smooth(0.78, 1, lum) * gloss
  return base.map(c => clamp(c * shade + 255 * sheen * 0.35))
}

// --- body ----------------------------------------------------------------------
// Rects in 1024-atlas pixels: [x0, y0, x1, y1].
const BODY = {
  top: [[338, 0, 692, 270], [336, 500, 698, 798], [418, 255, 610, 520]],
  shorts: [[0, 545, 338, 692], [686, 545, 1024, 692]],
  thighs: [[0, 690, 338, 862], [686, 690, 1024, 862]],
  boots: [[55, 848, 290, 1024], [735, 848, 970, 1024], [165, 120, 345, 315], [680, 120, 860, 315]],
}
const RED = [138, 10, 28]
const BLACK = [16, 13, 18]
const GOLD = [214, 168, 72]

async function paintBody(image, rough) {
  const { data, width, height } = image
  const scale = 1024 / width
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const { h, s, v } = hsv(r, g, b)
      const ax = x * scale, ay = y * scale
      const lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
      let color = null
      let roughness = null
      const teal = h > 150 && h < 215 && s > 0.3 && v > 0.25
      const skin = h < 40 && s > 0.18 && s < 0.75 && v > 0.25
      if (teal) {
        color = dye(lum * 1.1, BLACK, 0.4)
        roughness = 0.45
      } else if (inAny(ax, ay, BODY.top) && !skin && s < 0.25 && v > 0.35) {
        // White camisole -> deep red satin; the lace at the neckline -> black lace.
        const lace = inRect(ax, ay, [430, 478, 604, 592])
        color = lace ? dye(lum, BLACK, 0.2) : dye(lum, RED, 1)
        roughness = lace ? 0.6 : 0.3
      } else if (inAny(ax, ay, BODY.shorts) && !skin && (b >= r - 6 || s < 0.2)) {
        // Island layout (checked with LADY_LUCK_DIAG=1): front centre is x 338 | 686, back
        // centre the atlas edges. The waistband sits under her top's hem, so the gold
        // accents live on the hoops, the chain and the bracelet / hair clip companionRig adds.
        const diag = process.env.LADY_LUCK_DIAG ? (ax < 110 ? [0, 255, 0] : ax > 230 && ax < 338 ? [255, 0, 255] : ax > 686 && ax < 800 ? [255, 255, 0] : ax > 914 ? [0, 255, 255] : null) : null
        color = diag ?? dye(lum * 1.15, BLACK, 0.9)
        roughness = 0.34
      } else if (inAny(ax, ay, BODY.boots) && !skin && s < 0.3 && v > 0.3) {
        color = dye(lum * 0.9, [22, 20, 24], 1.4)
        roughness = 0.2
      } else if (inAny(ax, ay, BODY.thighs) && skin) {
        // Sheer black stockings below a lace band (band ~1/3 down from the shorts).
        const top = 742
        if (ay >= top) {
          const band = ay < top + 12
          const sheer = band ? 0.82 : 0.58
          const mesh = band ? ((Math.floor(ax / 2) + Math.floor(ay / 2)) % 2 ? 0.08 : -0.05) : 0
          color = [r, g, b].map(c => clamp(c * (1 - sheer - mesh) + 8 * sheer))
          roughness = band ? 0.55 : 0.48
        }
      }
      if (color) {
        data[i] = color[0]
        data[i + 1] = color[1]
        data[i + 2] = color[2]
        if (rough && roughness !== null) rough.data[i + 1] = Math.round(roughness * 255)
      }
    }
  }
  // "LUCKY" in gold across the back of the top (the back panel is the 338..692 x 0..270 island).
  const text = process.env.LADY_LUCK_TEXT_FLIP === '0' ? '' : 'rotate(180 515 135)'
  const svg = Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <g transform="${text}">
      <text x="515" y="${process.env.LADY_LUCK_TEXT_Y ?? 190}" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-weight="700" font-size="40" fill="rgb(${GOLD})" stroke="rgb(90,60,10)" stroke-width="1.2" text-anchor="middle" letter-spacing="3">LUCKY</text>
    </g>
  </svg>`)
  const overlay = width === 1024 ? svg : await sharp(svg).resize(width, height).png().toBuffer()
  const layered = await sharp(image.data, { raw: { width, height, channels: 4 } }).composite([{ input: overlay }]).raw().toBuffer()
  // Gold lettering is smoother metal in the roughness map.
  if (rough) {
    const mask = await sharp(overlay).ensureAlpha().raw().toBuffer()
    for (let i = 3; i < mask.length; i += 4) if (mask[i] > 128) rough.data[i - 2] = Math.round(0.28 * 255)
  }
  return { data: layered, width, height }
}

// --- head ----------------------------------------------------------------------
// 1024-space coordinates (the head atlas is 2048: scaled below).
const LIPS = [458, 392, 566, 437]
const HOOPS = [[0, 410, 150, 530], [120, 680, 260, 860]]

async function paintHead(image) {
  const { data, width, height } = image
  const scale = 1024 / width
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const { h, s, v } = hsv(r, g, b)
      const ax = x * scale, ay = y * scale
      const lum = (0.3 * r + 0.59 * g + 0.11 * b) / 255
      if (inAny(ax, ay, HOOPS) && h > 150 && h < 215 && s > 0.25) {
        const c = dye(lum, GOLD, 1.2)
        data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]
      } else if (inRect(ax, ay, LIPS)) {
        // Lip pixels are pinker / redder than the skin around them.
        const lip = smooth(0.02, 0.09, (r - g) / 255 - 0.2) * smooth(0.25, 0.4, s)
        if (lip > 0) {
          const target = [170, 16, 38].map(c => c * (0.55 + 0.6 * lum))
          data[i] = clamp(r + (target[0] - r) * lip)
          data[i + 1] = clamp(g + (target[1] - g) * lip)
          data[i + 2] = clamp(b + (target[2] - b) * lip)
        }
      } else if (ay > 600 && ay < 790 && s < 0.12 && v > 0.45 && v < 0.95 && Math.abs(r - b) < 18) {
        // The silver chain and pendant setting -> gold.
        const c = dye(lum, GOLD, 1)
        data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]
      }
    }
  }
  // Makeup layer: smoky lids, winged liner, blush (drawn in 1024 space, scaled).
  const svg = Buffer.from(`<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="soft"><feGaussianBlur stdDeviation="5"/></filter>
      <filter id="liner"><feGaussianBlur stdDeviation="0.6"/></filter>
      <filter id="blush"><feGaussianBlur stdDeviation="14"/></filter>
    </defs>
    <g filter="url(#soft)" fill="rgb(70,34,40)" opacity="0.45">
      <ellipse cx="434" cy="276" rx="30" ry="11"/>
      <ellipse cx="590" cy="276" rx="30" ry="11"/>
    </g>
    <g filter="url(#blush)" fill="rgb(214,92,104)" opacity="0.28">
      <ellipse cx="420" cy="345" rx="40" ry="22"/>
      <ellipse cx="604" cy="345" rx="40" ry="22"/>
    </g>
    <g filter="url(#liner)" fill="none" stroke="rgb(14,8,12)" stroke-linecap="round" stroke-width="3.4" opacity="0.92">
      <path d="M 452 282 Q 434 274 414 284 L 399 275"/>
      <path d="M 572 282 Q 590 274 610 284 L 625 275"/>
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
    if (h > 20 && h < 60 && s > 0.12) {
      // Warmer honey gold, deeper roots, brighter strand highlights.
      const contrast = clamp((lum - 0.5) * 1.25 + 0.52, 0, 1)
      data[i] = clamp(contrast * 268)
      data[i + 1] = clamp(contrast * 214)
      data[i + 2] = clamp(contrast * 128)
    }
  }
  return image
}

// --- main ----------------------------------------------------------------------
const glb = readGlb(readFileSync(src))
const imageIndex = name => glb.json.images.findIndex(image => image.name === name)
const replaced = new Map()
const load = async name => decode(viewBytes(glb, glb.json.images[imageIndex(name)].bufferView))
const store = async (name, image) => {
  replaced.set(glb.json.images[imageIndex(name)].bufferView, await encode(image))
}

const bodyRough = await load('body_roughness')
const body = await paintBody(await load('body_color'), bodyRough)
await store('body_color', body)
await store('body_roughness', bodyRough)
await store('head_color', await paintHead(await load('head_color')))
await store('hair_opacity_color', paintHair(await load('hair_opacity_color')))

glb.json.asset = { ...glb.json.asset, extras: { ...(glb.json.asset?.extras ?? {}), ladyLuck: 'outfit variant of Female_Party_01 (scripts/build-lady-luck.mjs)' } }
const bytes = writeGlb(glb, replaced)
writeFileSync(out, bytes)
console.log(`wrote ${path.relative(repo, out)} (${bytes.length} bytes)`)
