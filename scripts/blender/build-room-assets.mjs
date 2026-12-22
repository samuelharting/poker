// Rebuilds the Blender-made room assets in public/models/room.
//
//   node scripts/blender/build-room-assets.mjs [--only table] [--preview dir]
//
// Needs Blender 4.2 or newer (set BLENDER to its executable if it is not in the
// default Windows install folder). Each build script models its asset from the
// numbers the game uses, bakes ambient occlusion and exports a plain GLB; this
// wrapper then packs the GLB with meshopt (the decoder the game already ships
// for the people, so no Draco decoder is fetched) and squeezes the baked PNGs
// into small greyscale JPEGs.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions'
import { quantize } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

/**
 * Packs a GLB in place: normals and the second UV set as 16-bit integers
 * (12 and 16 bits used), positions and the tiling first UV set left as exact
 * floats, then EXT_meshopt_compression. Decoded by components/three/gltfLoader.ts.
 */
async function packGlb(file) {
  await MeshoptEncoder.ready
  await MeshoptDecoder.ready
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
  const doc = await io.read(file)
  await doc.transform(quantize({ quantizeNormal: 12, quantizeTexcoord: 16, pattern: /^(NORMAL|TEXCOORD_\d)$/ }))
  doc.createExtension(KHRMeshQuantization).setRequired(true)
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  await io.write(file, doc)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..', '..')
const outDir = path.join(repo, 'public', 'models', 'room')
const arg = name => {
  const index = process.argv.indexOf(`--${name}`)
  return index > 0 ? process.argv[index + 1] : null
}

function findBlender() {
  if (process.env.BLENDER) return process.env.BLENDER
  const root = 'C:/Program Files/Blender Foundation'
  if (existsSync(root)) {
    const versions = readdirSync(root).filter(name => name.startsWith('Blender')).sort().reverse()
    for (const version of versions) {
      const exe = path.join(root, version, 'blender.exe')
      if (existsSync(exe)) return exe
    }
  }
  return 'blender'
}

const BUILDS = {
  // `negate`: stored white-is-shadow, because the game uses that bake as an alpha map.
  table: { script: 'build_poker_table.py', glb: 'poker-table', bakes: [{ name: 'poker-table-ao' }, { name: 'poker-table-floor', negate: true }] },
}

const only = arg('only')
const previewDir = arg('preview')
const blender = findBlender()
for (const [name, build] of Object.entries(BUILDS)) {
  if (only && only !== name) continue
  const args = ['-b', '-P', path.join(here, build.script), '--', outDir.replace(/\\/g, '/')]
  if (previewDir) args.push('--preview', path.join(previewDir, `${name}.png`).replace(/\\/g, '/'))
  console.log(`blender: ${build.script}`)
  const log = execFileSync(blender, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (!log.includes('DONE')) {
    console.error(log.slice(-4000))
    throw new Error(`${build.script} did not finish`)
  }
  for (const line of log.split(/\r?\n/)) if (line.startsWith('PART')) console.log(`  ${line}`)
  await packGlb(path.join(outDir, `${build.glb}.glb`))
  for (const bake of build.bakes) {
    const png = path.join(outDir, `${bake.name}.png`)
    const packed = path.join(outDir, `${bake.name}.webp`)
    let image = sharp(png).greyscale()
    if (bake.negate) image = image.negate()
    await image.webp({ quality: 82, effort: 6 }).toFile(packed)
    unlinkSync(png)
    console.log(`  ${bake.name}.webp ${(statSync(packed).size / 1024).toFixed(0)} KB`)
  }
}
for (const file of readdirSync(outDir)) console.log(`${file} ${(statSync(path.join(outDir, file)).size / 1024).toFixed(0)} KB`)
