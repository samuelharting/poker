// =============================================================================
// EVELYN'S LOWER-BACK TATTOO (2026-12-15). A stage for scripts/build-lady-luck.mjs.
//
// Bakes a script "Evelyn" into her body colour texture, centred on the small of her back just
// above the waistband of her bottoms. Texture only: no geometry, outfit or shape change.
//
// How: the decal is projected straight onto her back from behind (orthographic, bind pose), so
// it reads the right way round to someone standing behind her and is not bent by the UV layout.
// Every body texel whose surface faces backward inside the decal's box takes the ink as a
// multiply (dark, slightly cool, never flat black), so the skin's own grain and shading show
// through and the runtime skin shading still treats it as skin. Texels that are not skin
// (satin, gold trim, straps) are never touched.
//
// Build call (after sculptBodyMesh + paintBody, before store('body_color')):
//   const { applyTattoo, loadTattooDecal } = await import('./lady-luck-tattoo.mjs')
//   applyTattoo({ image: body, position, uv, index, decal: await loadTattooDecal(decode) })
// with position / uv / index the final Body mesh arrays (bind space, metres; uv v down).
//
// CLI:
//   node scripts/lady-luck-tattoo.mjs --make-decal            (re)draws scripts/assets/evelyn-tattoo.png
//   node scripts/lady-luck-tattoo.mjs --patch in.glb out.glb  bakes it into a built GLB (for checking)
//   node scripts/lady-luck-tattoo.mjs --patch in.glb out.glb --preview back.png  + a flat back view
// =============================================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
export const TATTOO_DECAL_FILE = path.join(here, 'assets', 'evelyn-tattoo.png')

export const TATTOO = {
  /** Decal box on her back, bind space metres: centre x, bottom edge y, width. Height follows the decal's aspect. */
  centerX: 0,
  bottomY: 0.95,
  width: 0.25,
  /** Only surface facing backward takes ink: normal z below `facing[0]` full, fading out by `facing[1]`. */
  facing: [-0.55, -0.2],
  /** Ink: what full coverage multiplies the skin by (dark blue-black, a little skin left in it) and overall strength. */
  ink: [0.24, 0.23, 0.28],
  opacity: 0.9,
  /** Uneven take-up of the ink (0 = flat). */
  mottle: 0.12,
  /** Decal drawing: font from C:\Windows\Fonts, canvas and text size (px). */
  text: 'Evelyn',
  font: 'Vladimir Script',
  canvas: [1024, 400],
  fontSize: 300,
  /** Extra stroke (px at the canvas size) so hairlines survive the body texture's resolution, and edge blur (px). */
  stroke: 7,
  blur: 1.6,
}

/** Draws the decal PNG (white = ink coverage on transparent). Needs sharp (the build's own dependency). */
export async function makeTattooDecal(sharp, file = TATTOO_DECAL_FILE, cfg = TATTOO) {
  const [w, h] = cfg.canvas
  const text = `<text x="${w / 2}" y="${h * 0.66}" text-anchor="middle" font-family="${cfg.font}" font-size="${cfg.fontSize}" fill="#fff" stroke="#fff" stroke-width="${cfg.stroke}" stroke-linejoin="round">${cfg.text}</text>`
  // A fine flourish under the name, tapering to both ends.
  const y = h * 0.86
  const swash = `<path d="M ${w * 0.2} ${y} C ${w * 0.36} ${y - 34}, ${w * 0.44} ${y + 26}, ${w * 0.5} ${y} S ${w * 0.66} ${y - 30}, ${w * 0.8} ${y - 4}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${text}${swash}</svg>`
  mkdirSync(path.dirname(file), { recursive: true })
  await sharp(Buffer.from(svg)).blur(cfg.blur).png().toFile(file)
  return file
}

/** Reads the decal with the build's `decode` (bytes -> { data RGBA, width, height }). */
export async function loadTattooDecal(decode, file = TATTOO_DECAL_FILE) {
  return decode(readFileSync(file))
}

const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

/** Bare skin as painted by the build: warm (r > g > b), mid saturation, not dark. Satin red and gold fail this. */
export function isSkinTexel(r, g, b) {
  if (!(r > g && g > b) || r < 95) return false
  const sat = (r - b) / r
  return sat > 0.14 && sat < 0.66 && g > r * 0.5
}

function decalCoverage(decal, s, t) {
  if (s <= 0 || s >= 1 || t <= 0 || t >= 1) return 0
  const x = Math.min(decal.width - 1.001, Math.max(0, s * decal.width - 0.5)), y = Math.min(decal.height - 1.001, Math.max(0, t * decal.height - 0.5))
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0
  const at = (px, py) => decal.data[(py * decal.width + px) * 4 + 3] / 255
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
}

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}
function valueNoise(x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy)
  return (hash(x0, y0) * (1 - sx) + hash(x0 + 1, y0) * sx) * (1 - sy) + (hash(x0, y0 + 1) * (1 - sx) + hash(x0 + 1, y0 + 1) * sx) * sy
}

/**
 * Bakes the decal into `image` (RGBA, mutated in place). `position` (xyz, bind metres), `uv`
 * (glTF: v down) and `index` are the Body mesh. Returns counts for the build log:
 * `inked` texels changed, `skipped` texels under ink that were not skin (should be 0: if not,
 * the outfit covers part of the spot), and the box used.
 */
export function applyTattoo({ image, position, uv, index, decal, cfg = TATTOO }) {
  const { data, width, height } = image
  const boxHeight = cfg.width * (decal.height / decal.width)
  const x0 = cfg.centerX - cfg.width / 2, x1 = cfg.centerX + cfg.width / 2
  const y0 = cfg.bottomY, y1 = cfg.bottomY + boxHeight
  const original = Buffer.from(data)
  const done = new Uint8Array(width * height)
  let inked = 0, skipped = 0
  for (let t = 0; t < index.length; t += 3) {
    const i0 = index[t], i1 = index[t + 1], i2 = index[t + 2]
    const ax = position[i0 * 3], ay = position[i0 * 3 + 1], az = position[i0 * 3 + 2]
    const bx = position[i1 * 3], by = position[i1 * 3 + 1], bz = position[i1 * 3 + 2]
    const cx = position[i2 * 3], cy = position[i2 * 3 + 1], cz = position[i2 * 3 + 2]
    if (Math.max(ax, bx, cx) < x0 || Math.min(ax, bx, cx) > x1 || Math.max(ay, by, cy) < y0 || Math.min(ay, by, cy) > y1) continue
    // Face normal: only her back.
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const facing = smoothstep(cfg.facing[1], cfg.facing[0], nz / (Math.hypot(nx, ny, nz) || 1))
    if (facing <= 0) continue
    // Rasterise the triangle in texel space.
    const pu = [uv[i0 * 2] * width, uv[i1 * 2] * width, uv[i2 * 2] * width], pv = [uv[i0 * 2 + 1] * height, uv[i1 * 2 + 1] * height, uv[i2 * 2 + 1] * height]
    const area = (pu[1] - pu[0]) * (pv[2] - pv[0]) - (pu[2] - pu[0]) * (pv[1] - pv[0])
    if (Math.abs(area) < 1e-9) continue
    const minX = Math.max(0, Math.floor(Math.min(...pu) - 1)), maxX = Math.min(width - 1, Math.ceil(Math.max(...pu) + 1))
    const minY = Math.max(0, Math.floor(Math.min(...pv) - 1)), maxY = Math.min(height - 1, Math.ceil(Math.max(...pv) + 1))
    for (let py = minY; py <= maxY; py += 1) for (let px = minX; px <= maxX; px += 1) {
      const sx = px + 0.5, sy = py + 0.5
      const w1 = ((sx - pu[0]) * (pv[2] - pv[0]) - (pu[2] - pu[0]) * (sy - pv[0])) / area
      const w2 = ((pu[1] - pu[0]) * (sy - pv[0]) - (sx - pu[0]) * (pv[1] - pv[0])) / area
      const w0 = 1 - w1 - w2
      // Half a texel of slack so neighbouring triangles leave no unpainted seam.
      if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue
      const p = py * width + px
      if (done[p]) continue
      const wx = ax * w0 + bx * w1 + cx * w2, wy = ay * w0 + by * w1 + cy * w2
      // Seen from behind, her left (+X) is on the viewer's left: the text runs toward -X.
      const coverage = decalCoverage(decal, (x1 - wx) / cfg.width, (y1 - wy) / boxHeight)
      if (coverage < 0.004) continue
      done[p] = 1
      const i = p * 4
      if (!isSkinTexel(original[i], original[i + 1], original[i + 2])) { if (coverage > 0.5) skipped += 1; continue }
      const mottle = 1 - cfg.mottle * (0.6 * valueNoise(wx * 900, wy * 900) + 0.4 * valueNoise(wx * 260 + 7, wy * 260 + 3))
      const a = Math.min(1, coverage * cfg.opacity * mottle) * facing
      for (let k = 0; k < 3; k += 1) data[i + k] = Math.round(original[i + k] * (1 - a + a * cfg.ink[k]))
      inked += 1
    }
  }
  return { inked, skipped, box: { x0, x1, y0, y1 } }
}

// --- CLI -------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { default: sharp } = await import('sharp')
  const args = process.argv.slice(2)
  const decode = async bytes => {
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    return { data, width: info.width, height: info.height }
  }
  if (args.includes('--make-decal')) console.log('wrote', await makeTattooDecal(sharp))
  const at = args.indexOf('--patch')
  if (at >= 0) {
    const { parseGlb, accessorArray } = await import('./lady-luck-head-swap.mjs')
    const [input, output] = [args[at + 1], args[at + 2]]
    const buffer = readFileSync(input)
    const glb = parseGlb(buffer)
    const { json, bin } = glb
    const prim = json.meshes.find(mesh => mesh.name === 'Body').primitives[0]
    const position = accessorArray(glb, prim.attributes.POSITION), uv = accessorArray(glb, prim.attributes.TEXCOORD_0), index = accessorArray(glb, prim.indices)
    const imageIndex = json.images.findIndex(image => image.name === 'body_color')
    const view = json.bufferViews[json.images[imageIndex].bufferView]
    const image = await decode(bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength))
    const stats = applyTattoo({ image, position, uv, index, decal: await loadTattooDecal(decode) })
    console.log('tattoo', JSON.stringify(stats), `body_color ${image.width}x${image.height}`)
    const encoded = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).removeAlpha().webp({ lossless: true }).toBuffer()
    // Re-pack the binary chunk with the one image swapped.
    const parts = []
    let offset = 0
    json.bufferViews.forEach((bv, i) => {
      const bytes = i === json.images[imageIndex].bufferView ? encoded : bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength)
      const pad = (4 - (offset % 4)) % 4
      if (pad) { parts.push(Buffer.alloc(pad)); offset += pad }
      bv.byteOffset = offset; bv.byteLength = bytes.length
      parts.push(bytes); offset += bytes.length
    })
    const tail = (4 - (offset % 4)) % 4
    if (tail) { parts.push(Buffer.alloc(tail)); offset += tail }
    json.buffers[0].byteLength = offset
    const jsonBytes = Buffer.from(JSON.stringify(json))
    const jsonPad = Buffer.concat([jsonBytes, Buffer.alloc((4 - (jsonBytes.length % 4)) % 4, 0x20)])
    const head = Buffer.alloc(20)
    head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + jsonPad.length + offset, 8)
    head.writeUInt32LE(jsonPad.length, 12); head.writeUInt32LE(0x4e4f534a, 16)
    const binHead = Buffer.alloc(8)
    binHead.writeUInt32LE(offset, 0); binHead.writeUInt32LE(0x004e4942, 4)
    writeFileSync(output, Buffer.concat([head, jsonPad, binHead, ...parts]))
    console.log('wrote', output)
    const preview = args.indexOf('--preview')
    if (preview >= 0) {
      // Flat, unlit view of her back from behind (viewer's right = her right = -X), to check placement.
      const span = { x: 0.3, y0: 0.86, y1: 1.3 }, ppm = 2400
      const w = Math.round(span.x * 2 * ppm), h = Math.round((span.y1 - span.y0) * ppm)
      const out = Buffer.alloc(w * h * 4, 255), depth = new Float32Array(w * h).fill(Infinity)
      for (let t = 0; t < index.length; t += 3) {
        const v = [index[t], index[t + 1], index[t + 2]]
        const sx = v.map(i => (span.x - position[i * 3]) * ppm), sy = v.map(i => (span.y1 - position[i * 3 + 1]) * ppm), z = v.map(i => position[i * 3 + 2])
        const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0])
        if (Math.abs(area) < 1e-9) continue
        for (let py = Math.max(0, Math.floor(Math.min(...sy))); py <= Math.min(h - 1, Math.ceil(Math.max(...sy))); py += 1) {
          for (let px = Math.max(0, Math.floor(Math.min(...sx))); px <= Math.min(w - 1, Math.ceil(Math.max(...sx))); px += 1) {
            const w1 = ((px + 0.5 - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (py + 0.5 - sy[0])) / area
            const w2 = ((sx[1] - sx[0]) * (py + 0.5 - sy[0]) - (px + 0.5 - sx[0]) * (sy[1] - sy[0])) / area
            const w0 = 1 - w1 - w2
            if (w0 < 0 || w1 < 0 || w2 < 0) continue
            const zz = z[0] * w0 + z[1] * w1 + z[2] * w2
            if (zz >= depth[py * w + px]) continue
            depth[py * w + px] = zz
            const tu = uv[v[0] * 2] * w0 + uv[v[1] * 2] * w1 + uv[v[2] * 2] * w2, tv = uv[v[0] * 2 + 1] * w0 + uv[v[1] * 2 + 1] * w1 + uv[v[2] * 2 + 1] * w2
            const si = (Math.min(image.height - 1, Math.max(0, Math.floor(tv * image.height))) * image.width + Math.min(image.width - 1, Math.max(0, Math.floor(tu * image.width)))) * 4
            out[(py * w + px) * 4] = image.data[si]; out[(py * w + px) * 4 + 1] = image.data[si + 1]; out[(py * w + px) * 4 + 2] = image.data[si + 2]
          }
        }
      }
      await sharp(out, { raw: { width: w, height: h, channels: 4 } }).png().toFile(args[preview + 1])
      console.log('wrote', args[preview + 1])
    }
  }
}
