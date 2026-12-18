// Prints triangles, bones, draw calls (primitives), morph targets and texture sizes for avatar GLBs.
// usage: node scripts/avatar-lod-stats.mjs public/models/avatars/rocketbox/male-adult-04.glb [...more]
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'

await MeshoptDecoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const rows = []
for (const file of process.argv.slice(2)) {
  const doc = await io.read(file)
  const root = doc.getRoot()
  let tris = 0, prims = 0, verts = 0
  const meshes = []
  for (const mesh of root.listMeshes()) {
    let mt = 0
    for (const p of mesh.listPrimitives()) {
      prims += 1
      const idx = p.getIndices()
      const t = (idx ? idx.getCount() : p.getAttribute('POSITION').getCount()) / 3
      mt += t
      verts += p.getAttribute('POSITION').getCount()
    }
    tris += mt
    meshes.push(`${mesh.getName()}:${mt}t/${mesh.listPrimitives().map(p => p.getMaterial()?.getName()).join('+')}/${mesh.listPrimitives()[0]?.listTargets().length ?? 0}m`)
  }
  const bones = root.listSkins().map(s => s.listJoints().length)
  const textures = []
  let texBytes = 0
  for (const t of root.listTextures()) {
    const img = t.getImage()
    const meta = await sharp(Buffer.from(img)).metadata()
    texBytes += img.byteLength
    textures.push(`${t.getName()} ${meta.width}x${meta.height} ${Math.round(img.byteLength / 1024)}KB`)
  }
  rows.push({ file: path.basename(file), bytes: statSync(file).size, tris, verts, drawCalls: prims, materials: root.listMaterials().length, bones: bones.join('/'), meshes: meshes.join(' '), texBytes, textures: textures.join(', ') })
}
for (const r of rows) console.log(JSON.stringify(r))
