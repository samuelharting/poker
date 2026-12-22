// Lady Luck's body shape (owner, 2026-12-21): one smooth, believable figure under the same outfit.
//
// usage: node scripts/lady-luck-body-shape.mjs [--in assets-src/avatars/rocketbox/lady-luck.glb] [--out same]
//          [--blender "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe"] [--keep <dir>]
// Runs AFTER scripts/build-lady-luck.mjs (which writes the glb this reads), then `npm run assets:models`.
// Run it once per build: it marks the file (asset.extras.bodyShape) and refuses to shape it twice.
//
// The Body mesh keeps its triangles' texture coordinates: every texel of the outfit, the skin and the
// tattoo stays on the same spot of her. scripts/blender/lady-luck-body-shape.py splits the torso, hips and
// thighs into finer triangles, lays them on a smooth target surface (no ledges left from the stock clothes,
// natural chest, rounded hips and seat), smooths the skin weights at the joints and hands back new arrays.
// scripts/blender/lady-luck-skin-tone.py (system python: numpy, scipy, Pillow) evens her skin tone after it.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { dedup, prune } from '@gltf-transform/functions'
import sharp from 'sharp'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] : fallback }
const input = path.resolve(repo, flag('in', 'assets-src/avatars/rocketbox/lady-luck.glb'))
const output = path.resolve(repo, flag('out', input))
const blender = flag('blender', 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe')
if (!existsSync(blender)) throw new Error(`Blender not found at ${blender} (pass --blender)`)

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const document = await io.read(input)
const root = document.getRoot()
if (root.getAsset().extras?.bodyShape) throw new Error('This file already has the body shape: rebuild it with scripts/build-lady-luck.mjs first')
const node = root.listNodes().find(entry => entry.getMesh()?.getName() === 'Body')
const headNode = root.listNodes().find(entry => entry.getMesh()?.getName() === 'Head')
const primitive = node.getMesh().listPrimitives()[0]
const joints = node.getSkin().listJoints().map(joint => joint.getName())

const work = flag('keep', null) ? path.resolve(flag('keep')) : mkdtempSync(path.join(os.tmpdir(), 'lady-body-'))
mkdirSync(work, { recursive: true })
const dump = (name, array, Type) => writeFileSync(path.join(work, name), Buffer.from(Type.from(array).buffer))
dump('pos.f32', primitive.getAttribute('POSITION').getArray(), Float32Array)
dump('nrm.f32', primitive.getAttribute('NORMAL').getArray(), Float32Array)
dump('uv.f32', primitive.getAttribute('TEXCOORD_0').getArray(), Float32Array)
dump('joints.i32', primitive.getAttribute('JOINTS_0').getArray(), Int32Array)
dump('weights.f32', Float32Array.from({ length: primitive.getAttribute('WEIGHTS_0').getCount() * 4 }, (_, index) => {
  const element = primitive.getAttribute('WEIGHTS_0').getElement(Math.floor(index / 4), [])
  return element[index % 4]
}), Float32Array)
dump('index.i32', primitive.getIndices().getArray(), Int32Array)
dump('head.f32', headNode.getMesh().listPrimitives()[0].getAttribute('POSITION').getArray(), Float32Array)
writeFileSync(path.join(work, 'joints.json'), JSON.stringify(joints))
execFileSync(blender, ['-b', '-noaudio', '-P', path.join(repo, 'scripts/blender/lady-luck-body-shape.py'), '--', work], { stdio: ['ignore', 'pipe', 'inherit'] })
  .toString().split('\n').filter(line => line.startsWith('body:')).forEach(line => console.log(line.trim()))

const load = (name, Type) => { const bytes = readFileSync(path.join(work, name)); return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) }
const buffer = root.listBuffers()[0]
const set = (semantic, type, array) => primitive.setAttribute(semantic, document.createAccessor().setType(type).setArray(array).setBuffer(buffer))
set('POSITION', 'VEC3', load('out-pos.f32', Float32Array))
set('NORMAL', 'VEC3', load('out-nrm.f32', Float32Array))
set('TEXCOORD_0', 'VEC2', load('out-uv.f32', Float32Array))
set('JOINTS_0', 'VEC4', Uint16Array.from(load('out-joints.i32', Int32Array)))
set('WEIGHTS_0', 'VEC4', load('out-weights.f32', Float32Array))
primitive.setIndices(document.createAccessor().setType('SCALAR').setArray(Uint16Array.from(load('out-index.i32', Int32Array))).setBuffer(buffer))
// Even skin across the old clothes' lines, and the old head map without its hidden face.
const texture = name => root.listTextures().find(entry => entry.getName() === name)
for (const name of ['body_color', 'body_roughness', 'head_color']) writeFileSync(path.join(work, `${name}.webp`), texture(name).getImage())
const head = headNode.getMesh().listPrimitives()[0]
dump('head-uv.f32', head.getAttribute('TEXCOORD_0').getArray(), Float32Array)
dump('head-index.i32', head.getIndices().getArray(), Int32Array)
execFileSync(flag('python', 'python'), [path.join(repo, 'scripts/blender/lady-luck-skin-tone.py'), work], { stdio: ['ignore', 'pipe', 'inherit'] })
  .toString().split('\n').filter(Boolean).forEach(line => console.log(line.trim()))
texture('body_color').setImage(await sharp(path.join(work, 'body_color.png')).webp({ quality: 95, smartSubsample: true }).toBuffer())
texture('body_roughness').setImage(await sharp(path.join(work, 'body_roughness.png')).webp({ lossless: true }).toBuffer())
texture('head_color').setImage(await sharp(path.join(work, 'head_color.png')).webp({ quality: 90, smartSubsample: true }).toBuffer())

// Her face: the last likeness pass (shape and colour), over her face and the rim of the old head together.
const facePrimitive = root.listNodes().find(entry => entry.getMesh()?.getName() === 'Face').getMesh().listPrimitives()[0]
for (const [name, target] of [['face', facePrimitive], ['oldhead', head]]) {
  dump(`${name}-pos.f32`, target.getAttribute('POSITION').getArray(), Float32Array)
  dump(`${name}-nrm.f32`, target.getAttribute('NORMAL').getArray(), Float32Array)
}
dump('face-uv.f32', facePrimitive.getAttribute('TEXCOORD_0').getArray(), Float32Array)
dump('face-index.i32', facePrimitive.getIndices().getArray(), Int32Array)
writeFileSync(path.join(work, 'face_color.webp'), texture('face_color').getImage())
writeFileSync(path.join(work, 'face_normal.webp'), texture('face_normal').getImage())
execFileSync(flag('python', 'python'), [path.join(repo, 'scripts/blender/lady-luck-face-finish.py'), work], { stdio: ['ignore', 'pipe', 'inherit'] })
  .toString().split('\n').filter(Boolean).forEach(line => console.log(line.trim()))
for (const [name, target] of [['face', facePrimitive], ['oldhead', head]]) {
  target.getAttribute('POSITION').setArray(load(`${name}-pos-out.f32`, Float32Array))
  target.getAttribute('NORMAL').setArray(load(`${name}-nrm-out.f32`, Float32Array))
}
texture('face_color').setImage(await sharp(path.join(work, 'face_color.png')).webp({ quality: 90, smartSubsample: true }).toBuffer())
texture('face_normal').setImage(await sharp(path.join(work, 'face_normal.png')).webp({ quality: 92 }).toBuffer()).setMimeType('image/webp')

// The bills: one small mesh, one tiny texture of made-up play money (no real note's design).
const bill = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="80">
  <rect width="32" height="80" fill="#b9cba4"/><rect x="2" y="2" width="28" height="76" fill="none" stroke="#5f8258" stroke-width="2"/>
  <rect x="5.5" y="5.5" width="21" height="69" fill="none" stroke="#84a077" stroke-width="1"/>
  <ellipse cx="16" cy="40" rx="7.5" ry="13" fill="#9db78b" stroke="#5f8258" stroke-width="1.5"/>
  <path d="M16 32 l3 8 -3 8 -3 -8z" fill="#5f8258"/><circle cx="16" cy="13" r="3.4" fill="#5f8258"/><circle cx="16" cy="67" r="3.4" fill="#5f8258"/></svg>`)
const billTexture = document.createTexture('bills_color').setMimeType('image/webp').setImage(await sharp(bill).webp({ quality: 80 }).toBuffer())
const billMaterial = document.createMaterial('bills').setBaseColorTexture(billTexture).setRoughnessFactor(0.9).setMetallicFactor(0).setDoubleSided(true)
const accessor = (type, array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
const bills = document.createPrimitive().setMaterial(billMaterial)
  .setAttribute('POSITION', accessor('VEC3', load('bill-pos.f32', Float32Array)))
  .setAttribute('NORMAL', accessor('VEC3', load('bill-nrm.f32', Float32Array)))
  .setAttribute('TEXCOORD_0', accessor('VEC2', load('bill-uv.f32', Float32Array)))
  .setAttribute('JOINTS_0', accessor('VEC4', Uint16Array.from(load('bill-joints.i32', Int32Array))))
  .setAttribute('WEIGHTS_0', accessor('VEC4', load('bill-weights.f32', Float32Array)))
  .setIndices(accessor('SCALAR', Uint16Array.from(load('bill-index.i32', Int32Array))))
const billNode = document.createNode('Bills').setMesh(document.createMesh('Bills').addPrimitive(bills)).setSkin(node.getSkin())
const parent = root.listNodes().find(entry => entry.listChildren().includes(node))
if (parent) parent.addChild(billNode)
else root.listScenes()[0].addChild(billNode)
root.getAsset().extras = { ...root.getAsset().extras, bodyShape: 1 }
await document.transform(dedup(), prune({ keepAttributes: true, keepLeaves: true }))
await io.write(output, document)
if (!flag('keep', null)) rmSync(work, { recursive: true, force: true })
console.log(`wrote ${path.relative(repo, output)}: ${primitive.getAttribute('POSITION').getCount()} vertices, ${primitive.getIndices().getCount() / 3} triangles`)
