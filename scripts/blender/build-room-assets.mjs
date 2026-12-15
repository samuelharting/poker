// Rebuilds the Blender-made room assets in public/models/room.
//
//   node scripts/blender/build-room-assets.mjs [--only table] [--preview dir]
//
// Needs Blender 4.2 or newer (set BLENDER to its executable if it is not in the
// default Windows install folder). Each build script models its asset from the
// numbers the game uses, bakes ambient occlusion and exports a Draco GLB; this
// wrapper then squeezes the baked PNGs into small greyscale JPEGs.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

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
  table: { script: 'build_poker_table.py', bakes: [{ name: 'poker-table-ao' }, { name: 'poker-table-floor', negate: true }] },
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
  for (const bake of build.bakes) {
    const png = path.join(outDir, `${bake.name}.png`)
    const jpg = path.join(outDir, `${bake.name}.jpg`)
    let image = sharp(png).greyscale()
    if (bake.negate) image = image.negate()
    await image.jpeg({ quality: 86, mozjpeg: true }).toFile(jpg)
    unlinkSync(png)
    console.log(`  ${bake.name}.jpg ${(statSync(jpg).size / 1024).toFixed(0)} KB`)
  }
}
for (const file of readdirSync(outDir)) console.log(`${file} ${(statSync(path.join(outDir, file)).size / 1024).toFixed(0)} KB`)
