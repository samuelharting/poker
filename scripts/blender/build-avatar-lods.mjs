// Builds the low-poly (LOD1) players for weak devices: <name>-lod1.glb.
//
// usage: node scripts/blender/build-avatar-lods.mjs [--only male-adult-04,...] [--cloth 0.10] [--hands 0.58]
//                                                    [--blender "C:/Program Files/Blender Foundation/Blender 5.3/blender.exe"]
//
// For each of the four men (the female-party bodies belong to the companion and
// are left alone):
//  1. Blender (scripts/blender/avatar_lod_decimate.py) collapses the Body mesh:
//     the cloth and bare arms toward `--cloth` of their triangles, then the hands
//     and the collar zone to `--hands` (fingers keep a ring per joint), the neck
//     left whole. The cloth pass bottoms out (the modifier will not collapse
//     further without eating the protected parts), so Body lands at 34-37%.
//  2. The decimated Body is spliced back into the ORIGINAL plain GLB: its joints
//     are matched to the source skin by bone name. So the skeleton (bone names,
//     order, bind matrices), the Head with its face shapes, the Hair cards, the
//     mesh and material names (bling, avatarStyle roles) are the source's own,
//     byte for byte. Blender's bone axes never reach the game.
//  3. Every texture is halved against the size the full player ships at.
//  4. The result goes to assets-src/avatars/rocketbox/<name>-lod1.glb and through
//     scripts/optimize-models.mjs (same morph strip, WebP rules, meshopt) to
//     public/models/avatars/rocketbox/<name>-lod1.glb.
//
// Materials are NOT merged: Body (cloth + bare skin), Head (face skin, eyes,
// face shapes) and Hair (alpha cards) are three shader roles (avatarStyle
// avatarSurfaceRoleFor) and the bling finds Body and Head by name. Merging them
// would need one atlas and one shader branch per pixel; the players already
// draw in 2 or 3 calls each.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const PLAYERS = ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05']
const only = flag('only', '').split(',').filter(Boolean)
const clothKeep = Number(flag('cloth', '0.10'))
const handKeep = Number(flag('hands', '0.58'))
const blender = flag('blender', process.env.BLENDER ?? 'C:/Program Files/Blender Foundation/Blender 5.3/blender.exe')
const srcDir = path.join(repo, 'assets-src/avatars/rocketbox')
const decimateScript = path.join(repo, 'scripts/blender/avatar_lod_decimate.py')

/**
 * LOD texture edge per texture name: half of what the full player ships at
 * (optimize-models.mjs TEXTURE_RULES: body maps 1024, head colour 1024, head
 * normal/roughness and hair 512).
 */
const LOD_TEXTURE_EDGE = {
  body_color: 512,
  body_normal: 512,
  body_roughness: 512,
  head_color: 512,
  head_normal: 256,
  head_roughness: 256,
  hair_opacity_color: 256,
}

if (!existsSync(blender)) throw new Error(`Blender not found at ${blender} (pass --blender)`)
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
const work = mkdtempSync(path.join(os.tmpdir(), 'avatar-lod-'))

function meshNamed(document, name) {
  const mesh = document.getRoot().listMeshes().find(entry => entry.getName() === name || entry.getName().startsWith(`${name}.`))
  if (!mesh) throw new Error(`no ${name} mesh`)
  return mesh
}

function skinOf(document, mesh) {
  const node = document.getRoot().listNodes().find(entry => entry.getMesh() === mesh)
  const skin = node?.getSkin()
  if (!skin) throw new Error(`${mesh.getName()} is not skinned`)
  return skin
}

/** Replaces the source Body's geometry with the Blender one, joints matched by bone name. */
function spliceBody(source, decimated) {
  const body = meshNamed(source, 'Body')
  const target = body.listPrimitives()
  if (target.length !== 1) throw new Error('Body has more than one primitive')
  const primitive = target[0]
  const lowMesh = meshNamed(decimated, 'Body')
  const low = lowMesh.listPrimitives()[0]
  const sourceJoints = skinOf(source, body).listJoints().map(joint => joint.getName())
  const lowJoints = skinOf(decimated, lowMesh).listJoints().map(joint => joint.getName())
  const remap = lowJoints.map(name => {
    const index = sourceJoints.indexOf(name)
    if (index < 0) throw new Error(`Blender joint ${name} is not in the source skin`)
    return index
  })
  const buffer = source.getRoot().listBuffers()[0]
  const copy = (semantic, transform) => {
    const from = low.getAttribute(semantic)
    if (!from) throw new Error(`decimated Body has no ${semantic}`)
    const was = primitive.getAttribute(semantic)
    let array = from.getArray().slice()
    if (transform) array = transform(array)
    const accessor = source.createAccessor(`Body_${semantic}_lod1`).setType(from.getType()).setArray(array).setBuffer(buffer)
    primitive.setAttribute(semantic, accessor)
    if (was && was.listParents().every(parent => parent.propertyType === 'Root')) was.dispose()
  }
  copy('POSITION')
  copy('NORMAL')
  copy('TEXCOORD_0')
  copy('WEIGHTS_0')
  copy('JOINTS_0', array => {
    const out = new (sourceJoints.length > 255 ? Uint16Array : Uint8Array)(array.length)
    for (let index = 0; index < array.length; index += 1) out[index] = remap[array[index]]
    return out
  })
  const indices = low.getIndices()
  const was = primitive.getIndices()
  primitive.setIndices(source.createAccessor('Body_indices_lod1').setType('SCALAR').setArray(indices.getArray().slice()).setBuffer(buffer))
  if (was && was.listParents().every(parent => parent.propertyType === 'Root')) was.dispose()
  return indices.getCount() / 3
}

/** Halves the textures (see LOD_TEXTURE_EDGE). Lossless WebP, except body_normal (optimize-models copies it as is). */
async function halveTextures(document) {
  const notes = []
  for (const texture of document.getRoot().listTextures()) {
    const edge = LOD_TEXTURE_EDGE[texture.getName()]
    if (!edge) throw new Error(`no LOD size for texture ${texture.getName()}`)
    const source = Buffer.from(texture.getImage())
    const meta = await sharp(source).metadata()
    const longest = Math.max(meta.width, meta.height)
    const size = Math.min(edge, longest)
    let image = sharp(source).resize(Math.round(meta.width * size / longest), Math.round(meta.height * size / longest), { kernel: 'lanczos3' })
    image = texture.getName() === 'body_normal'
      ? image.webp({ quality: 90, effort: 6, smartSubsample: true })
      : image.webp({ lossless: true, effort: 6, alphaQuality: 100 })
    const bytes = await image.toBuffer()
    texture.setImage(bytes).setMimeType('image/webp')
    notes.push(`${texture.getName()} ${longest}->${size}`)
  }
  return notes
}

const built = []
try {
  for (const name of PLAYERS) {
    if (only.length && !only.includes(name)) continue
    const input = path.join(srcDir, `${name}.glb`)
    const bodyOut = path.join(work, `${name}-body.glb`)
    const log = execFileSync(blender, ['-b', '--factory-startup', '-P', decimateScript, '--', input, bodyOut, String(clothKeep), String(handKeep)], { encoding: 'utf8', maxBuffer: 64 << 20 })
    const result = log.split(/\r?\n/).find(line => line.startsWith('LOD_RESULT'))
    if (!result) throw new Error(`Blender failed for ${name}:\n${log.slice(-2000)}`)
    const source = await io.read(input)
    const decimated = await io.read(bodyOut)
    const trisBefore = meshNamed(source, 'Body').listPrimitives()[0].getIndices().getCount() / 3
    const trisAfter = spliceBody(source, decimated)
    const textures = await halveTextures(source)
    const lodName = `${name}-lod1`
    await io.write(path.join(srcDir, `${lodName}.glb`), source)
    built.push(lodName)
    console.log(`${lodName}: Body ${trisBefore} -> ${trisAfter} tris | ${result.replace('LOD_RESULT ', '')}\n    ${textures.join(', ')}`)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
if (built.length) execFileSync(process.execPath, [path.join(repo, 'scripts/optimize-models.mjs'), '--only', built.join(',')], { stdio: 'inherit' })
