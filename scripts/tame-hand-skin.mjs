// Brings the painted hands of the four seated men down into the saturation the skin shader takes for skin.
//
// Usage: node scripts/tame-hand-skin.mjs [--check]
// The avatar shader (avatarStyle.ts) finds bare skin on the body texture by its colour, and its test fades
// out above a linear saturation of 0.72. The backs of these hands were painted at about 0.85: most of the
// hand was not taken for skin (no skin tone, a blurred orange "glove") and the fingers flickered between the
// two (brown blotches). Only the hand islands of body_color change, in place: no file grows.
// Safe to run twice (skin already inside the range is left alone).
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'

const DIR = path.resolve('public/models/avatars/rocketbox')
const FILES = ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05'].flatMap(id => [`${id}.glb`, `${id}-lod1.glb`])
const check = process.argv.includes('--check')
/** Saturation is left alone up to KNEE and eased toward TOP above it. */
const KNEE = 0.52
const TOP = 0.68
const toLinear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const toSrgb = v => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
/** The two hand islands (texture fractions). */
const inHands = (x, y) => y > 0.825 && (x < 0.25 || x > 0.75)

for (const file of FILES) {
  const full = path.join(DIR, file)
  if (!fs.existsSync(full)) continue
  const glb = fs.readFileSync(full)
  const jsonLength = glb.readUInt32LE(12)
  const json = JSON.parse(glb.subarray(20, 20 + jsonLength).toString('utf8'))
  const binStart = 28 + jsonLength
  const view = json.bufferViews[json.images.find(image => image.name === 'body_color').bufferView]
  const at = binStart + (view.byteOffset ?? 0)
  const { data, info } = await sharp(glb.subarray(at, at + view.byteLength)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  let hot = 0
  let skin = 0
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (!inHands(x / info.width, y / info.height)) continue
      const i = (y * info.width + x) * 3
      const [r, g, b] = [0, 1, 2].map(k => toLinear(data[i + k] / 255))
      if (!(r > g && g >= b) || r < 0.04) continue
      const saturation = (r - b) / r
      skin += 1
      if (saturation > 0.72) hot += 1
      if (saturation <= KNEE) continue
      const span = TOP - KNEE
      const wanted = KNEE + span * (1 - Math.exp(-(saturation - KNEE) / span))
      const hue = (g - b) / (r - b)
      const blue = r * (1 - wanted)
      data[i + 1] = Math.round(toSrgb(blue + hue * (r - blue)) * 255)
      data[i + 2] = Math.round(toSrgb(blue) * 255)
    }
  }
  console.log(file, `hands outside the skin range: ${((100 * hot) / skin).toFixed(1)}%`)
  if (check || hot / skin < 0.03) continue
  let out = null
  for (let quality = 90; quality >= 60 && !out; quality -= 2) {
    const tried = await sharp(data, { raw: info }).webp({ quality, effort: 6 }).toBuffer()
    if (tried.length <= view.byteLength) { out = tried; console.log('  webp', quality, view.byteLength, '->', tried.length) }
  }
  if (!out) throw new Error(`${file}: no quality fits`)
  // In place: the picture takes the start of its old slot, the rest is zeroed, the file keeps its size.
  glb.fill(0, at, at + view.byteLength)
  out.copy(glb, at)
  view.byteLength = out.length
  const text = Buffer.from(JSON.stringify(json), 'utf8')
  if (text.length > jsonLength) throw new Error(`${file}: header grew`)
  glb.fill(0x20, 20, 20 + jsonLength)
  text.copy(glb, 20)
  fs.writeFileSync(full, glb)
}
