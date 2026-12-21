// Builds the baked basement room the weak tiers load (components/three/bakedRoom.ts).
//
//   1. node scripts/blender/dump-static-room.mjs <dump dir>          (needs the dev server, takes the browser lock)
//   2. node scripts/blender/build-baked-room.mjs --dump <dump dir> --work <work dir> [--size 2048] [--samples 128] [--skip-bake]
//
// Step 2 runs scripts/blender/bake_room_lightmap.py in Blender (Cycles), then:
//  - mixes its layers (lamp, fill lights, emitters, ambient occlusion) into one
//    lightmap with the weights below, fitted by eye against a tier-0 screenshot,
//    and writes it as public/models/room/baked-room-lightmap.webp (sRGB-encoded,
//    `intensity` in the manifest brings it back to linear light);
//  - writes public/models/room/baked-room.glb: one mesh per original material
//    (positions in world space, TEXCOORD_0 = the original UVs, TEXCOORD_1 = the
//    lightmap UVs, COLOR_0 where the original had vertex colours), meshopt packed;
//  - writes public/models/room/baked-room.json: which live meshes each baked mesh
//    stands in for (by scene path and vertex count, so a changed room falls back
//    to its realtime meshes instead of drawing stale geometry).
// Re-run both steps after the static room changes (props, layout, lights).
// Then run scripts/calibrate-baked-room.mjs (dev server): it matches the bake to the realtime room's colours.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions'
import { quantize } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..', '..')
const outDir = path.join(repo, 'public', 'models', 'room')
const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`)
  return index > 0 ? process.argv[index + 1] : fallback
}
const dump = arg('dump')
const work = arg('work')
const size = Number(arg('size', '2048'))
const samples = Number(arg('samples', '128'))
if (!dump || !work) throw new Error('usage: --dump <dir> --work <dir>')

/**
 * Layer weights (linear). The bake uses inverse-square falloff matched at each
 * light's main target; these fold in what Cycles cannot do: three's image-based
 * ambient (AO x a warm room colour, like the basement probe) and the range cut-offs.
 */
export const MIX = {
  key: Number(arg('w-key', '1')),
  fill: Number(arg('w-fill', '1')),
  emit: Number(arg('w-emit', '1')),
  ambient: [0.16, 0.11, 0.075].map(v => v * Number(arg('w-amb', '1'))),
}
/**
 * Per-material gain on the lightmap, fitted against same-tier realtime screenshots
 * (tier 3 before / after). The realtime room is brighter than its lights alone
 * predict: the felt's sheen and the image-based ambient light every surface.
 * `lift` (felt only) is a flat light level added in the felt shader (bakedRoom.ts).
 */
const GAINS = [
  [/printed-felt/, { gain: 1, lift: 1.5 }],
  [/visible-back-wall|room-side-wall|paneling-sheets|block-wall|basement-trim|theme-wall-art/, { gain: 2.6 }],
  [/padded-leather-rail|wood-apron|brass-felt-inlay|rail-shadow-gaps|cup-holder/, { gain: 2.1 }],
  [/lounge-carpet|theme-rug/, { gain: 1 }],
  [/./, { gain: 1.4 }],
]
/** Encoded value 1.0 stands for this much light (headroom for the lamp pool on the felt). */
const RANGE = Number(arg('range', '3'))

function findBlender() {
  if (process.env.BLENDER) return process.env.BLENDER
  const root = 'C:/Program Files/Blender Foundation'
  if (existsSync(root)) {
    for (const version of readdirSync(root).filter(name => name.startsWith('Blender')).sort().reverse()) {
      const exe = path.join(root, version, 'blender.exe')
      if (existsSync(exe)) return exe
    }
  }
  return 'blender'
}

if (!process.argv.includes('--skip-bake')) {
  console.log('blender: bake_room_lightmap.py')
  const log = execFileSync(findBlender(), ['-b', '-P', path.join(here, 'bake_room_lightmap.py'), '--', dump, work, '--size', String(size), '--samples', String(samples)], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  for (const line of log.split(/\r?\n/)) if (line.startsWith('LAYER') || line.startsWith('DONE')) console.log(`  ${line}`)
  if (!log.includes('DONE')) {
    console.error(log.slice(-4000))
    throw new Error('bake_room_lightmap.py did not finish')
  }
}

const plan = JSON.parse(readFileSync(path.join(work, 'plan.json'), 'utf8'))
const S = plan.size

// --- lightmap -------------------------------------------------------------------
const layer = name => {
  const buffer = readFileSync(path.join(work, `layer-${name}.f32`))
  return new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)
}
const key = layer('key'), fill = layer('fill'), emit = layer('emit'), ao = layer('ao')
const pixels = Buffer.alloc(S * S * 3)
const oetf = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
for (let y = 0; y < S; y += 1) {
  // Blender's rows start at the bottom; the image's at the top (three flips it back, flipY).
  const row = S - 1 - y
  for (let x = 0; x < S; x += 1) {
    const i = (row * S + x) * 3
    const o = (y * S + x) * 3
    for (let c = 0; c < 3; c += 1) {
      const light = MIX.key * key[i + c] + MIX.fill * fill[i + c] + MIX.emit * emit[i + c] + MIX.ambient[c] * ao[i + c]
      pixels[o + c] = Math.round(255 * oetf(Math.min(1, Math.max(0, light / RANGE))))
    }
  }
}
const lightmapFile = path.join(outDir, 'baked-room-lightmap.webp')
await sharp(pixels, { raw: { width: S, height: S, channels: 3 } }).webp({ quality: 82, smartSubsample: true, effort: 6 }).toFile(lightmapFile)
if (process.argv.includes('--preview')) await sharp(pixels, { raw: { width: S, height: S, channels: 3 } }).png().toFile(path.join(work, 'lightmap.png'))

// --- geometry -------------------------------------------------------------------
const corners = readFileSync(path.join(work, 'corners.bin'))
const doc = new Document()
const buffer = doc.createBuffer()
const scene = doc.createScene('baked-room')
for (const group of plan.groups) {
  const stride = group.stride
  const data = new Float32Array(corners.buffer, corners.byteOffset + group.offset, group.triangles * 3 * stride)
  const seen = new Map()
  const indices = []
  const unique = []
  for (let corner = 0; corner < group.triangles * 3; corner += 1) {
    const values = data.subarray(corner * stride, corner * stride + stride)
    const id = Array.from(values, (v, k) => (!group.hasMap && (k === 3 || k === 4) ? '' : v.toFixed(5))).join(',')
    let index = seen.get(id)
    if (index === undefined) {
      index = unique.length
      seen.set(id, index)
      unique.push(values)
    }
    indices.push(index)
  }
  const n = unique.length
  const pos = new Float32Array(n * 3), uv0 = new Float32Array(n * 2), uv1 = new Float32Array(n * 2)
  const color = stride > 7 ? new Float32Array(n * 3) : null
  unique.forEach((v, i) => {
    pos.set(v.subarray(0, 3), i * 3)
    uv0.set(v.subarray(3, 5), i * 2)
    // Blender's lightmap UV as is: the game loads the image with flipY (v up, like Blender).
    uv1[i * 2] = v[5]
    uv1[i * 2 + 1] = v[6]
    if (color) color.set(v.subarray(7, 10), i * 3)
  })
  const prim = doc.createPrimitive()
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(pos).setBuffer(buffer))
    .setAttribute('TEXCOORD_1', doc.createAccessor().setType('VEC2').setArray(uv1).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(n > 65535 ? new Uint32Array(indices) : new Uint16Array(indices)).setBuffer(buffer))
  // Only materials with a map need the original UVs.
  if (group.hasMap) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(uv0).setBuffer(buffer))
  if (color) prim.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(color).setBuffer(buffer))
  const mesh = doc.createMesh(group.name).addPrimitive(prim)
  scene.addChild(doc.createNode(group.name).setMesh(mesh))
  console.log(`  ${group.name} ${group.rep} tris ${group.triangles} verts ${n}`)
}
await MeshoptEncoder.ready
await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
await doc.transform(quantize({ quantizePosition: 14, quantizeTexcoord: 16, quantizeColor: 8, pattern: /^(POSITION|TEXCOORD_1|COLOR_0)$/ }))
doc.createExtension(KHRMeshQuantization).setRequired(true)
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
const glbFile = path.join(outDir, 'baked-room.glb')
await io.write(glbFile, doc)

// --- manifest --------------------------------------------------------------------
const manifest = {
  version: 1,
  glb: 'baked-room.glb',
  lightmap: 'baked-room-lightmap.webp',
  // MeshBasicMaterial adds lightMap * intensity / PI.
  intensity: +(RANGE * Math.PI).toFixed(5),
  groups: plan.groups.map(group => ({
    name: group.name,
    rep: group.rep,
    owner: group.owner || null,
    ...GAINS.find(([pattern]) => pattern.test(group.rep))[1],
    members: group.members.map(member => ({ key: member.key, verts: member.verts, index: member.index })),
  })),
  hide: plan.hide.map(entry => ({ key: entry.key, verts: entry.verts })),
}
writeFileSync(path.join(outDir, 'baked-room.json'), `${JSON.stringify(manifest, null, 1)}\n`)
for (const file of [glbFile, lightmapFile, path.join(outDir, 'baked-room.json')]) console.log(`${path.basename(file)} ${(statSync(file).size / 1024).toFixed(0)} KB`)
