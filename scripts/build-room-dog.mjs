// Builds the basement dog the browser downloads from the downloaded source model.
//
// usage: node scripts/build-room-dog.mjs <source .gltf/.glb> <out .glb> [--inspect]
//   e.g. node scripts/build-room-dog.mjs assets-src/dog/labrador-kenchoo/scene.gltf public/models/dog/dog.glb
//
// The source (assets-src/dog/labrador-kenchoo, "Labrador Dog" by kenchoo,
// CC-BY 4.0, see LICENSE.md there) is a Sketchfab export: one skinned body
// (26k vertices, 53 bones, 3 small face morphs), the mouth hair as a second
// mesh on the head bone, one 13 s standing idle clip and three 2K maps. This
// step makes it small enough for the room:
//  - the idle clip is dropped: roomDogModel.ts poses every bone itself;
//  - the six identical UV sets become one, tangents are dropped (three builds
//    them in the shader from the normal map);
//  - colour, normal and metal/rough maps are resized to 512 px, all as WebP
//    (the dog lies about 15 m from the hero's seat, under 6k pixels on a
//    1080p screen: same-camera A/B against the 1024 maps, mean 1.3/255, max
//    7/255 there; 2026-12-17);
//  - the body is simplified to about a quarter of its triangles, never more than
//    0.2% of its size off the source surface (a tenth of a pixel from the seat);
//  - geometry is meshopt-compressed at level 'high' (8-bit octahedral normals,
//    filtered morph deltas; the app's loader has the decoder:
//    components/three/gltfLoader.ts, which turns the quantised attributes back
//    into floats). 'medium' plus 1024 maps was 906 KB Brotli, 'high' and 512 maps
//    428 KB.
import path from 'node:path'
import { mkdirSync, statSync } from 'node:fs'
import sharp from 'sharp'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions'
import { dedup, getBounds, meshopt, prune, simplify, weld } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'

const args = process.argv.slice(2)
const inspectOnly = args.includes('--inspect')
const [sourceArg, outArg] = args.filter(arg => !arg.startsWith('--'))
if (!sourceArg || (!outArg && !inspectOnly)) {
  console.error('usage: node scripts/build-room-dog.mjs <source .gltf/.glb> <out .glb> [--inspect]')
  process.exit(1)
}

/** Texture size and WebP quality, by the material slot it fills. */
const TEXTURES = {
  baseColorTexture: { size: 512, quality: 90 },
  normalTexture: { size: 512, quality: 90 },
  metallicRoughnessTexture: { size: 512, quality: 90 },
}

await MeshoptDecoder.ready
await MeshoptEncoder.ready
await MeshoptSimplifier.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
const document = await io.read(path.resolve(sourceArg))
const root = document.getRoot()

if (inspectOnly) {
  const scene = root.listScenes()[0]
  console.log('bounds', getBounds(scene))
  const walk = (node, depth) => {
    console.log(`${'  '.repeat(depth)}${node.getName()} t=${node.getTranslation().map(v => v.toFixed(3))} r=${node.getRotation().map(v => v.toFixed(3))}${node.getMesh() ? ` mesh=${node.getMesh().getName()}` : ''}`)
    node.listChildren().forEach(child => walk(child, depth + 1))
  }
  scene.listChildren().forEach(node => walk(node, 0))
  process.exit(0)
}

for (const animation of root.listAnimations()) {
  animation.listChannels().forEach(channel => channel.dispose())
  animation.listSamplers().forEach(sampler => sampler.dispose())
  animation.dispose()
}

// One UV set: the source repeats the same UVs six times, one per map.
for (const material of root.listMaterials()) {
  for (const info of [material.getBaseColorTextureInfo(), material.getNormalTextureInfo(), material.getMetallicRoughnessTextureInfo(), material.getOcclusionTextureInfo(), material.getEmissiveTextureInfo()]) {
    info?.setTexCoord(0)
  }
}
for (const mesh of root.listMeshes()) {
  for (const primitive of mesh.listPrimitives()) {
    const uv = primitive.getAttribute('TEXCOORD_0')
    for (const semantic of primitive.listSemantics()) {
      if (semantic === 'TANGENT' || (/^TEXCOORD_[1-9]$/.test(semantic))) {
        const accessor = primitive.getAttribute(semantic)
        if (semantic !== 'TANGENT' && accessor && uv && !sameArray(accessor.getArray(), uv.getArray())) throw new Error(`${mesh.getName()}: ${semantic} differs from TEXCOORD_0`)
        primitive.setAttribute(semantic, null)
      }
    }
    for (const target of primitive.listTargets()) target.setAttribute('TANGENT', null)
  }
}

function sameArray(a, b) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) if (Math.abs(a[index] - b[index]) > 1e-6) return false
  return true
}

for (const texture of root.listTextures()) {
  const slot = document.getGraph().listParentEdges(texture).map(edge => edge.getName()).find(name => name in TEXTURES)
  const rule = TEXTURES[slot]
  if (!rule) throw new Error(`texture ${texture.getURI()} has no rule`)
  const source = Buffer.from(texture.getImage())
  const bytes = await sharp(source).resize(rule.size, rule.size, { fit: 'inside', kernel: 'lanczos3' }).webp({ quality: rule.quality, effort: 6, smartSubsample: true }).toBuffer()
  console.log(`${slot}: ${source.length} -> ${bytes.length}`)
  texture.setImage(bytes).setMimeType('image/webp').setURI(`${slot.replace('Texture', '')}.webp`)
}

await document.transform(
  prune({ keepLeaves: true, keepAttributes: false }),
  dedup(),
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: 0.25, error: 0.002 }),
  meshopt({ encoder: MeshoptEncoder, level: 'high' }),
)
document.createExtension(EXTMeshoptCompression).setRequired(true)

const outPath = path.resolve(outArg)
mkdirSync(path.dirname(outPath), { recursive: true })
await io.write(outPath, document)
console.log(`${outPath}: ${statSync(outPath).size} bytes`)
