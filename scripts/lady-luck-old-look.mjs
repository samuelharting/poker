// Lady Luck's old look (owner, 2026-12-21: "switch between the 2"): her first face, touched up, and her light
// blonde bob, as one small file on top of lady-luck.glb. Body, outfit and movement are shared.
//
// usage: node scripts/lady-luck-old-look.mjs [--out assets-src/avatars/rocketbox/lady-luck-old-look.glb]
//          [--blender <exe>] [--python <exe>] [--keep <dir>] [--shaped <glb>]
// then `npm run assets:models`.
//
// Her first face is still in git: FIRST names the last commit that shipped it. The body step runs on that file
// (its head and rim are the ones the hair is fitted to), the face is touched up by
// scripts/blender/lady-luck-old-face.py, scripts/lady-luck-hair.mjs grows the bob, and everything the main file
// already has (body, bills, the head's and the face's shared maps) is dropped again.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { prune } from '@gltf-transform/functions'
import sharp from 'sharp'
import { applyTattoo, loadTattooDecal, makeTattooDecal, TATTOO } from './lady-luck-tattoo.mjs'

const FIRST = '2b62e36'
const FILE = 'assets-src/avatars/rocketbox/lady-luck.glb'
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => { const at = args.indexOf(`--${name}`); return at >= 0 ? args[at + 1] : fallback }
const output = path.resolve(repo, flag('out', 'assets-src/avatars/rocketbox/lady-luck-old-look.glb'))
const python = flag('python', 'python')
const work = flag('keep', null) ? path.resolve(flag('keep')) : mkdtempSync(path.join(os.tmpdir(), 'lady-old-'))
mkdirSync(work, { recursive: true })
const at = name => path.join(work, name)
const run = (script, ...rest) => execFileSync(process.execPath, [path.join(repo, 'scripts', script), ...rest], { cwd: repo, stdio: ['ignore', 'inherit', 'inherit'] })
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const meshOf = (document, name) => document.getRoot().listMeshes().find(mesh => mesh.getName() === name).listPrimitives()[0]
const textureOf = (document, name) => document.getRoot().listTextures().find(texture => texture.getName() === name)
const dump = (name, array, Type) => writeFileSync(at(name), Buffer.from(Type.from(array).buffer))
const load = name => { const bytes = readFileSync(at(name)); return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)) }

writeFileSync(at('first.glb'), execFileSync('git', ['show', `${FIRST}:${FILE}`], { cwd: repo, maxBuffer: 64 * 1024 * 1024 }))
const shaped = flag('shaped', null) ?? at('shaped.glb')
if (!existsSync(shaped)) run('lady-luck-body-shape.mjs', '--in', at('first.glb'), '--out', shaped, ...(flag('blender', null) ? ['--blender', flag('blender')] : []))

const first = await io.read(at('first.glb'))
const document = await io.read(shaped)
{
  const before = meshOf(first, 'Face')
  const face = meshOf(document, 'Face')
  dump('old-pos.f32', before.getAttribute('POSITION').getArray(), Float32Array)
  dump('old-nrm.f32', before.getAttribute('NORMAL').getArray(), Float32Array)
  dump('fit-pos.f32', face.getAttribute('POSITION').getArray(), Float32Array)
  dump('fit-nrm.f32', face.getAttribute('NORMAL').getArray(), Float32Array)
  dump('uv.f32', before.getAttribute('TEXCOORD_0').getArray(), Float32Array)
  dump('index.i32', face.getIndices().getArray(), Int32Array)
  for (const name of ['face_color', 'face_normal']) writeFileSync(at(`${name}.webp`), textureOf(first, name).getImage())
  writeFileSync(at('body_color.webp'), textureOf(document, 'body_color').getImage())
  console.log(execFileSync(python, [path.join(repo, 'scripts/blender/lady-luck-old-face.py'), work], { stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim())
  face.getAttribute('POSITION').setArray(load('pos-out.f32'))
  face.getAttribute('NORMAL').setArray(load('nrm-out.f32'))
  textureOf(document, 'face_color').setImage(await sharp(at('face_color.png')).webp({ quality: 88, smartSubsample: true }).toBuffer()).setMimeType('image/webp')
  textureOf(document, 'face_normal').setImage(await sharp(at('face_normal.png')).resize(1024, 1024).webp({ quality: 88 }).toBuffer()).setMimeType('image/webp')
  textureOf(document, 'face_orm').setImage(await sharp(at('face_orm.png')).webp({ lossless: true }).toBuffer()).setMimeType('image/webp')
  await io.write(at('faced.glb'), document)
}
run('lady-luck-hair.mjs', '--in', at('faced.glb'), '--out', at('whole.glb'), '--style', 'old', '--keep', at('hair'), ...(flag('python', null) ? ['--python', python] : []))

// Her tattoo: "Sugar", drawn and laid on her back exactly like the other name (same place, size and script). Only the
// piece of the body's picture that changes is kept.
const PATCH = { x: 816, y: 32, width: 368, height: 160 }
const decode = async bytes => {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
const skin = await decode(readFileSync(at('body_bare.png')))
{
  const body = meshOf(first, 'Body')
  const decal = await loadTattooDecal(decode, await makeTattooDecal(sharp, at('sugar.png'), { ...TATTOO, text: 'Sugar' }))
  const stats = applyTattoo({ image: skin, position: body.getAttribute('POSITION').getArray(), uv: body.getAttribute('TEXCOORD_0').getArray(), index: body.getIndices().getArray(), decal })
  console.log('tattoo', JSON.stringify(stats))
}
const patch = await sharp(skin.data, { raw: { width: skin.width, height: skin.height, channels: 4 } }).removeAlpha()
  .extract({ left: PATCH.x, top: PATCH.y, width: PATCH.width, height: PATCH.height }).webp({ quality: 92, smartSubsample: true }).toBuffer()

// Only what is hers alone: Face and Hair with their colour and relief, and the Head's shape (it is tucked to this hairline).
const look = await io.read(at('whole.glb'))
for (const node of look.getRoot().listNodes()) if (['Body', 'Bills'].includes(node.getMesh()?.getName())) node.dispose()
for (const mesh of look.getRoot().listMeshes()) if (['Body', 'Bills'].includes(mesh.getName())) mesh.dispose()
const head = meshOf(look, 'Head').getMaterial()
if (head !== meshOf(look, 'Face').getMaterial()) head.setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null)
// The tattoo rides along as a flat card nobody sees: its corners' texture coordinates say where on the body it belongs.
{
  const buffer = look.getRoot().listBuffers()[0]
  const [u0, v0, u1, v1] = [PATCH.x / skin.width, PATCH.y / skin.height, (PATCH.x + PATCH.width) / skin.width, (PATCH.y + PATCH.height) / skin.height]
  const accessor = (type, array) => look.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const card = look.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0])))
    .setAttribute('TEXCOORD_0', accessor('VEC2', new Float32Array([u0, v0, u1, v0, u0, v1, u1, v1])))
    .setIndices(accessor('SCALAR', new Uint16Array([0, 1, 2, 2, 1, 3])))
    .setMaterial(look.createMaterial('tattoo').setBaseColorTexture(look.createTexture('tattoo_color').setMimeType('image/webp').setImage(patch)))
  look.getRoot().listScenes()[0].addChild(look.createNode('Tattoo').setMesh(look.createMesh('Tattoo').addPrimitive(card)))
}
look.getRoot().getAsset().extras = { look: 'old' }
await look.transform(prune({ keepAttributes: true, keepLeaves: true }))
await io.write(output, look)
if (!flag('keep', null)) rmSync(work, { recursive: true, force: true })
console.log(`wrote ${path.relative(repo, output)}: ${look.getRoot().listTextures().map(texture => texture.getName()).join(', ')}`)
