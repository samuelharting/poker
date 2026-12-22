// Final build step for the realistic (Rocketbox) people:
// assets-src/avatars/rocketbox -> public/models/avatars/rocketbox.
//
// usage: node scripts/optimize-models.mjs [--src assets-src/avatars/rocketbox] [--out public/models/avatars/rocketbox]
//                                         [--only lady-luck,male-adult-04] [--check]
//
// The build scripts (convert-rocketbox, build-rapper-avatars, build-lady-luck)
// write plain, uncompressed GLBs to assets-src/avatars/rocketbox. This step
// makes the copies the browser downloads:
//
//  - morph targets: only the shapes the app drives are kept, out of Rocketbox's
//    175 per mesh: ROCKETBOX_FACE_SHAPES (avatarRigAdapter.ts) for the players,
//    plus COMPANION_MORPHS (companionRig.ts) for the companion's stock bodies.
//  - textures: resized to the size they are seen at and re-encoded as WebP
//    (TEXTURE_RULES below). A texture no rule names is copied byte for byte;
//    Evelyn's face maps are never touched.
//  - geometry: normals and UVs stored as 16-bit integers, then
//    EXT_meshopt_compression. Positions, morph deltas, skin weights, joints and
//    the bind matrices stay the exact source floats, and nothing is reordered,
//    welded or simplified, because the rig adapter, the first-person hands and
//    the jewellery read vertices by index. (Skin weights and joint slots are
//    left alone on purpose: the hero hand picks a vertex's main bone by slot
//    order when two weights tie.)
//
// The loaders need the meshopt decoder and turn the integer attributes back
// into floats: components/three/gltfLoader.ts.
//
// The stylised Quaternius models are left alone: the host serves .glb with
// Brotli, and for those files meshopt came out no smaller. The table GLB is
// meshopt packed by scripts/blender/build-room-assets.mjs.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

const repo = process.env.POKER_REPO ? path.resolve(process.env.POKER_REPO) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const srcDir = path.resolve(repo, flag('src', 'assets-src/avatars/rocketbox'))
const outDir = path.resolve(repo, flag('out', 'public/models/avatars/rocketbox'))
const only = flag('only', '')?.split(',').filter(Boolean) ?? []
const check = args.includes('--check')

/** String literals of an `export const NAME = [ ... ] as const` list in a source file. */
function readNameList(file, name) {
  const source = readFileSync(path.join(repo, file), 'utf8')
  const match = source.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\] as const`))
  if (!match) throw new Error(`${name} not found in ${file}`)
  const names = [...match[1].matchAll(/'([^']+)'/g)].map(entry => entry[1])
  if (names.length === 0) throw new Error(`${name} in ${file} is empty`)
  return names
}
const SEAT_MORPHS = readNameList('components/three/avatarRigAdapter.ts', 'ROCKETBOX_FACE_SHAPES')
const COMPANION_MORPHS = readNameList('components/three/companionRig.ts', 'COMPANION_MORPHS')
/** The players only ever go through the rig adapter; the women are also the companion's stock bodies. */
const keepMorphsFor = base => new Set(/^(female-|lady-)/.test(base) ? [...SEAT_MORPHS, ...COMPANION_MORPHS] : SEAT_MORPHS)

/**
 * Texture rules, first match wins: [file pattern, texture name pattern, rule].
 *   null                 copied byte for byte
 *   { size, quality }    colour or normal map: resized to `size` on its longest
 *                        edge (never scaled up; no `size` keeps the resolution)
 *                        and encoded as lossy WebP
 *   { size, data: true, step } roughness/metal map (G = roughness, B = metal): kept
 *                        lossless, because a lossy encode smears the metal mask
 *                        and zips, buttons, chains and trim come out as wider,
 *                        softer gold. To make lossless small, the roughness
 *                        grain is rounded to steps of `step`/255 (default 4) and the red channel,
 *                        which glTF does not read, is flattened.
 *
 * Why these sizes: a seated opponent's head is at most ~300 px tall on screen,
 * so the GPU samples the head maps two or more mip levels down; the top levels
 * were never drawn. Body maps keep their size: the hero's own hands show them
 * close up, and thin metal trim blurs when halved.
 */
const TEXTURE_RULES = [
  // Evelyn: her face, head (it carries her necklace), hair and body normals are
  // copied byte for byte. Only the maps that were stored lossless (body colour
  // and the two roughness maps) are re-encoded, at their full size.
  [/^lady-luck$/, /^body_color$/, { quality: 92 }],
  [/^lady-luck$/, /^(body|head)_roughness$/, { data: true }],
  [/^lady-luck$/, /./, null],
  // Her old look (scripts/lady-luck-old-look.mjs) writes its maps at the size it ships.
  [/^lady-luck-old-look$/, /./, null],
  // The four players (male-*, business-*): roughness in steps of 8/255 and the
  // body colour re-encoded at q90 (it was stored at a higher lossy quality).
  // Checked same-camera, one change at a time, against the previous build (face
  // close-up, seat distance, torso, back, hands): mean under 0.5/255, no pixel
  // over 18/255, on eyes, buttons and chains too. Tried and dropped: normal maps
  // at q85 (specular spots on eyes and gold moved by up to 116/255) and head
  // colour at q85 (up to 26/255 on a face close-up).
  // Checked 2026-12-17: the sources carry 2048 head colour and 1024 head normal
  // and hair maps. Shipping them (2048 colour q84, normal byte for byte) costs
  // +875 KB for the four men, but in the game camera (fov 60, ~6 m) a seated
  // head is 33 to 45 px tall at 900p (about 100 px on a 4K screen at the 1.15
  // pixel-ratio cap), so even the 1024 map is sampled 2 or more mips down and
  // the director's pushes (at most 0.34 m) do not change that. Sharpness at
  // the table comes from anisotropic filtering and the shader (avatarAssetLoader
  // sharpenAvatarTextures, avatarStyle uAvatarDetail), not bigger maps.
  [/^(male|business)-/, /^head_roughness$/, { size: 512, data: true, step: 8 }],
  [/^(male|business)-/, /^body_roughness$/, { data: true, step: 8 }],
  [/^(male|business)-/, /^body_color$/, { quality: 90 }],
  [/./, /^head_color$/, { size: 1024, quality: 90 }],
  [/./, /^head_normal$/, { size: 512, quality: 90 }],
  [/./, /^hair_opacity_color$/, { size: 512, quality: 90 }],
  [/./, /^head_roughness$/, { size: 512, data: true }],
  [/./, /^body_roughness$/, { data: true }],
]
const ROUGHNESS_STEP = 4

async function optimizeTexture(document, base, texture) {
  const rule = TEXTURE_RULES.find(([file, name]) => file.test(base) && name.test(texture.getName()))?.[2]
  if (!rule) return null
  const source = Buffer.from(texture.getImage())
  const meta = await sharp(source).metadata()
  const edge = Math.max(meta.width, meta.height)
  const target = rule.size ? Math.min(rule.size, edge) : edge
  let image = sharp(source)
  if (target !== edge) image = image.resize(Math.round(meta.width * target / edge), Math.round(meta.height * target / edge), { kernel: 'lanczos3' })
  let bytes
  if (rule.data) {
    const slots = document.getGraph().listParentEdges(texture).map(edge => edge.getName())
    if (slots.some(slot => slot !== 'textures' && slot !== 'metallicRoughnessTexture')) return null // red may be occlusion: leave it
    const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true })
    for (let offset = 0; offset < data.length; offset += 3) {
      data[offset] = 255
      data[offset + 1] = Math.min(255, Math.round(data[offset + 1] / (rule.step ?? ROUGHNESS_STEP)) * (rule.step ?? ROUGHNESS_STEP))
    }
    bytes = await sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).webp({ lossless: true, effort: 6 }).toBuffer()
  } else {
    bytes = await image.webp({ quality: rule.quality, effort: 6, smartSubsample: true, alphaQuality: 100 }).toBuffer()
  }
  if (target === edge && bytes.length >= source.length) return null
  texture.setImage(bytes).setMimeType('image/webp')
  return `${texture.getName()} ${edge}->${target} ${source.length}->${bytes.length}`
}

/** Drops every morph target whose name is not in `keepNames`; the names live in mesh.extras.targetNames. */
function stripMorphs(document, keepNames) {
  let dropped = 0
  for (const mesh of document.getRoot().listMeshes()) {
    const names = mesh.getExtras().targetNames
    const count = mesh.listPrimitives()[0]?.listTargets().length ?? 0
    if (count === 0) continue
    if (!Array.isArray(names) || names.length !== count) throw new Error(`${mesh.getName()}: ${count} morph targets but no matching extras.targetNames`)
    const keep = names.map((name, index) => (keepNames.has(name) ? index : -1)).filter(index => index >= 0)
    for (const primitive of mesh.listPrimitives()) {
      const targets = primitive.listTargets()
      targets.forEach((target, index) => {
        if (keep.includes(index)) return
        primitive.removeTarget(target)
        const accessors = target.listAttributes()
        target.dispose()
        for (const accessor of accessors) if (accessor.listParents().every(parent => parent.propertyType === 'Root')) accessor.dispose()
        dropped += 1
      })
    }
    mesh.setExtras({ ...mesh.getExtras(), targetNames: keep.map(index => names[index]) })
    const weights = mesh.getWeights()
    if (weights.length) mesh.setWeights(keep.map(index => weights[index] ?? 0))
  }
  return dropped
}

/**
 * Normals become normalised Int16 and UVs normalised Uint16, written in place
 * (same accessor, same vertex order). Done by hand because the library's
 * quantize() also re-sorts every vertex's joint slots. A UV set that leaves
 * 0..1 stays float.
 */
function quantizeNormalsAndUvs(document) {
  const done = new Set()
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      for (const semantic of primitive.listSemantics()) {
        const accessor = primitive.getAttribute(semantic)
        if (done.has(accessor) || accessor.getComponentType() !== 5126 /* FLOAT */) continue
        const source = accessor.getArray()
        if (semantic === 'NORMAL') {
          const packed = new Int16Array(source.length)
          for (let index = 0; index < source.length; index += 1) packed[index] = Math.round(Math.max(-1, Math.min(1, source[index])) * 32767)
          accessor.setArray(packed).setNormalized(true)
        } else if (/^TEXCOORD_\d+$/.test(semantic)) {
          if (source.some(value => value < 0 || value > 1)) continue
          const packed = new Uint16Array(source.length)
          for (let index = 0; index < source.length; index += 1) packed[index] = Math.round(source[index] * 65535)
          accessor.setArray(packed).setNormalized(true)
        } else continue
        done.add(accessor)
      }
    }
  }
}

function listGlbs(dir, prefix = '') {
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...listGlbs(path.join(dir, entry.name), `${prefix}${entry.name}/`))
    else if (entry.name.endsWith('.glb')) found.push(`${prefix}${entry.name}`)
  }
  return found.sort()
}

await MeshoptDecoder.ready
await MeshoptEncoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })

if (!existsSync(srcDir)) throw new Error(`No source models in ${srcDir}`)
let before = 0
let after = 0
let stale = 0
for (const file of listGlbs(srcDir)) {
  const base = path.basename(file, '.glb')
  if (only.length && !only.includes(base)) continue
  const sourcePath = path.join(srcDir, file)
  const document = await io.read(sourcePath)
  const notes = []
  const dropped = stripMorphs(document, keepMorphsFor(base))
  if (dropped) notes.push(`${dropped} unused morph targets dropped`)
  for (const texture of document.getRoot().listTextures()) {
    const note = await optimizeTexture(document, base, texture)
    if (note) notes.push(note)
  }
  quantizeNormalsAndUvs(document)
  document.createExtension(KHRMeshQuantization).setRequired(true)
  const extensions = document.getRoot().listExtensionsUsed().map(extension => extension.extensionName)
  if (extensions.includes('KHR_texture_transform')) throw new Error(`${file}: UVs outside 0..1 would need a texture transform`)
  document.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  const bytes = Buffer.from(await io.writeBinary(document))
  const sourceBytes = statSync(sourcePath).size
  before += sourceBytes
  after += bytes.length
  const target = path.join(outDir, file)
  console.log(`${file}: ${sourceBytes} -> ${bytes.length} (${Math.round((1 - bytes.length / sourceBytes) * 100)}% smaller)${notes.length ? `\n    ${notes.join('\n    ')}` : ''}`)
  if (check) {
    if (!existsSync(target) || !readFileSync(target).equals(bytes)) { stale += 1; console.error(`STALE ${file}: run node scripts/optimize-models.mjs`) }
    continue
  }
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, bytes)
}
console.log(`total: ${before} -> ${after} (${Math.round((1 - after / before) * 100)}% smaller)`)
if (stale) process.exit(1)
