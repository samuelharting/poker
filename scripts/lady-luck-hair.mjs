// Lady Luck's hair (owner, 2026-12-21): shoulder-length honey blonde, centre part, loose waves.
//
// usage: node scripts/lady-luck-hair.mjs [--in assets-src/avatars/rocketbox/lady-luck.glb] [--out same] [--keep <dir>]
//          [--reference scripts/assets/evelyn-hair.jpg] [--python <exe>] [--style new|old]
// Runs after scripts/lady-luck-body-shape.mjs, then `npm run assets:models`. Safe to run again: it always
// replaces the whole Hair mesh.
//
// scripts/blender/lady-luck-hair.py (system python: numpy, scipy, Pillow) sculpts one volume from the reference's
// outline and projects its three views onto it. The old curls go: their mesh, their texture, and the painted curl shell
// that was part of the old Head mesh (with the texels only it used).
// The loose hair is weighted to Bip01 MTongue, a bone nothing else uses since her face is one fixed smile;
// companionRig.ts swings it (HAIR_BONE).
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { prune } from '@gltf-transform/functions'
import sharp from 'sharp'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] : fallback }
const input = path.resolve(repo, flag('in', 'assets-src/avatars/rocketbox/lady-luck.glb'))
const output = path.resolve(repo, flag('out', input))
// (Private, gitignored: the owner's picture of the hair, three views on one sheet.)
const reference = path.resolve(repo, flag('reference', 'scripts/assets/evelyn-hair.jpg'))
const style = flag('style', 'new')
const HAIR_BONE = 'Bip01 MTongue'

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const document = await io.read(input)
const root = document.getRoot()
const buffer = root.listBuffers()[0]
const nodeOf = name => root.listNodes().find(entry => entry.getMesh()?.getName() === name)
const primitive = name => nodeOf(name).getMesh().listPrimitives()[0]
const work = flag('keep', null) ? path.resolve(flag('keep')) : mkdtempSync(path.join(os.tmpdir(), 'lady-hair-'))
mkdirSync(work, { recursive: true })
const dump = (name, array, Type) => writeFileSync(path.join(work, name), Buffer.from(Type.from(array).buffer))
const load = (name, Type) => { const bytes = readFileSync(path.join(work, name)); return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) }
const log = text => text.toString().split('\n').filter(line => line.startsWith('hair:')).forEach(line => console.log(line.trim()))

// --- the curl shell painted on the old Head: whole pieces above her collar that are not skin or hoops
{
  const head = primitive('Head')
  const position = head.getAttribute('POSITION').getArray()
  const index = head.getIndices().getArray()
  const group = Int32Array.from({ length: position.length / 3 }, (_, at) => at)
  const find = at => { while (group[at] !== at) at = group[at] = group[group[at]]; return at }
  for (let t = 0; t < index.length; t += 3) for (const other of [index[t + 1], index[t + 2]]) group[find(other)] = find(index[t])
  const box = new Map()
  for (const at of index) {
    const key = find(at)
    const entry = box.get(key) ?? { low: 9, reach: 0, tall: -9 }
    entry.low = Math.min(entry.low, position[at * 3 + 1])
    entry.tall = Math.max(entry.tall, position[at * 3 + 1])
    entry.reach = Math.max(entry.reach, Math.abs(position[at * 3]))
    box.set(key, entry)
  }
  // Skin reaches down to her collar; a hoop is a small ring beside the jaw.
  const curls = at => { const entry = box.get(find(at)); return entry.low > 1.45 && (entry.tall > 1.6 || entry.reach > 0.08) }
  const kept = []
  for (let t = 0; t < index.length; t += 3) if (!curls(index[t])) kept.push(index[t], index[t + 1], index[t + 2])
  if (kept.length < index.length) {
    console.log(`hair: ${(index.length - kept.length) / 3} old curl triangles taken off the head`)
    // Only the vertices still drawn stay.
    const used = [...new Set(kept)].sort((a, b) => a - b)
    const renumber = new Map(used.map((at, to) => [at, to]))
    for (const semantic of head.listSemantics()) {
      const from = head.getAttribute(semantic)
      const size = from.getElementSize()
      const array = new (from.getArray().constructor)(used.length * size)
      used.forEach((at, to) => { for (let k = 0; k < size; k += 1) array[to * size + k] = from.getArray()[at * size + k] })
      head.setAttribute(semantic, document.createAccessor().setType(from.getType()).setNormalized(from.getNormalized()).setArray(array).setBuffer(buffer))
    }
    head.setIndices(document.createAccessor().setType('SCALAR').setArray(Uint16Array.from(kept, at => renumber.get(at))).setBuffer(buffer))
    // Blank the texels only the curls used.
    const texture = root.listTextures().find(entry => entry.getName() === 'head_color')
    const image = sharp(Buffer.from(texture.getImage()))
    const { width, height } = await image.metadata()
    const uv = head.getAttribute('TEXCOORD_0').getArray()
    const triangles = []
    for (let t = 0; t < kept.length; t += 3) {
      const points = [0, 1, 2].map(k => { const at = renumber.get(kept[t + k]); return `${(uv[at * 2] * width).toFixed(1)},${(uv[at * 2 + 1] * height).toFixed(1)}` })
      triangles.push(`<polygon points="${points.join(' ')}"/>`)
    }
    const mask = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#000"/><g fill="#fff" stroke="#fff" stroke-width="22" stroke-linejoin="round">${triangles.join('')}</g></svg>`)).removeAlpha().greyscale().raw().toBuffer()
    const raw = await image.removeAlpha().raw().toBuffer()
    const channels = mask.length / (width * height)
    for (let at = 0; at < width * height; at += 1) if (mask[at * channels] < 128) { raw[at * 3] = 176; raw[at * 3 + 1] = 130; raw[at * 3 + 2] = 98 }
    texture.setImage(await sharp(raw, { raw: { width, height, channels: 3 } }).webp({ quality: 92, smartSubsample: true }).toBuffer()).setMimeType('image/webp')
  }
}

for (const [name, mesh] of [['body', 'Body'], ['face', 'Face'], ['head', 'Head']]) {
  dump(`${name}-p.f32`, primitive(mesh).getAttribute('POSITION').getArray(), Float32Array)
  dump(`${name}-t.i32`, primitive(mesh).getIndices().getArray(), Int32Array)
}
log(execFileSync(flag('python', 'python'), [path.join(repo, 'scripts/blender/lady-luck-hair.py'), work, reference, style], { stdio: ['ignore', 'pipe', 'inherit'] }))

// The top edge of her forehead, tucked under the hair (only the first time: the hair hides it for good).
if (!root.getAsset().extras?.hair) for (const [name, mesh] of [['face', 'Face'], ['head', 'Head']]) primitive(mesh).getAttribute('POSITION').setArray(load(`${name}-out.f32`, Float32Array))
const node = nodeOf('Hair')
const joints = node.getSkin().listJoints().map(joint => joint.getName())
const headBone = joints.indexOf('Bip01 Head')
const hairBone = joints.indexOf(HAIR_BONE)
if (headBone < 0 || hairBone < 0) throw new Error('Head or hair bone missing')
const swing = load('hair-w.f32', Float32Array)
const accessor = (type, array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
const hair = primitive('Hair')
for (const semantic of hair.listSemantics()) hair.setAttribute(semantic, null)
hair
  .setAttribute('POSITION', accessor('VEC3', load('hair-p.f32', Float32Array)))
  .setAttribute('NORMAL', accessor('VEC3', load('hair-n.f32', Float32Array)))
  .setAttribute('TEXCOORD_0', accessor('VEC2', load('hair-uv.f32', Float32Array)))
  .setAttribute('JOINTS_0', accessor('VEC4', Uint16Array.from({ length: swing.length * 4 }, (_, at) => [headBone, hairBone, 0, 0][at % 4])))
  .setAttribute('WEIGHTS_0', accessor('VEC4', Float32Array.from({ length: swing.length * 4 }, (_, at) => [1 - swing[at >> 2], swing[at >> 2], 0, 0][at % 4])))
  .setIndices(accessor('SCALAR', Uint16Array.from(load('hair-t.i32', Int32Array))))
const material = hair.getMaterial()
material.setNormalTexture(document.createTexture('hair_normal').setMimeType('image/webp')
  .setImage(await sharp(path.join(work, 'hair-normal.png')).webp({ quality: 70 }).toBuffer()))
material.setBaseColorTexture(document.createTexture('hair_opacity_color').setMimeType('image/webp')
  .setImage(await sharp(path.join(work, 'hair.png')).webp({ quality: style === 'old' ? 78 : 84, alphaQuality: 90, smartSubsample: true }).toBuffer()))
root.getAsset().extras = { ...root.getAsset().extras, hair: 1 }
await document.transform(prune({ keepAttributes: true, keepLeaves: true }))
await io.write(output, document)
if (!flag('keep', null)) rmSync(work, { recursive: true, force: true })
console.log(`wrote ${path.relative(repo, output)}`)
