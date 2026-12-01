// Checks the GLBs written by scripts/convert-rocketbox.mjs.
//
// usage: node scripts/verify-rocketbox.mjs [--dir public/models/avatars/rocketbox] [--src <rocketbox sourceDir>] [--only Male_Adult_03,...]
//
// For every model in manifest.json it loads the GLB with three's GLTFLoader
// (the same loader the app uses, with createImageBitmap backed by sharp so the
// embedded WebP textures are really decoded) and confirms skinned meshes,
// bones, hierarchy, morph target names, materials, textures, bounds and size.
// With --src it also loads the original FBX, puts both rigs in the same test
// pose (arm, head and jaw rotated, a few blendshapes at 1) and requires every
// deformed FBX vertex to exist in the GLB, which proves skin weights, bind
// pose, morph deltas and the centimetre-to-metre rescale survived.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const dir = path.resolve(repo, flag('dir', 'public/models/avatars/rocketbox'))
const src = flag('src', null)
const only = flag('only', '')?.split(',').filter(Boolean) ?? []
const SIZE_BUDGET = 5 * 1048576

// --- minimal browser surface for the loaders ---------------------------------
globalThis.self ??= globalThis
globalThis.document ??= {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
}
const decoded = []
globalThis.createImageBitmap = async blob => {
  const bytes = Buffer.from(await blob.arrayBuffer())
  const meta = await sharp(bytes).metadata()
  const raw = await sharp(bytes).raw().toBuffer({ resolveWithObject: true }) // full decode, not just the header
  decoded.push({ format: meta.format, width: meta.width, height: meta.height, hasAlpha: meta.hasAlpha })
  return { width: meta.width, height: meta.height, data: raw.data, channels: raw.info.channels, close() {} }
}

function readGlbJson(buffer) {
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB')
  if (buffer.readUInt32LE(8) !== buffer.length) throw new Error('GLB length header does not match the file size')
  const jsonLength = buffer.readUInt32LE(12)
  return JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'))
}

const toArrayBuffer = buffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
const sanitize = name => THREE.PropertyBinding.sanitizeNodeName(name)

function skinnedMeshes(root) {
  const list = []
  root.traverse(object => { if (object.isSkinnedMesh) list.push(object) })
  return list
}

function deformedPoints(root, scale) {
  root.updateMatrixWorld(true)
  const points = []
  const vertex = new THREE.Vector3()
  for (const mesh of skinnedMeshes(root)) {
    mesh.skeleton.update()
    const index = mesh.geometry.index
    const count = index ? index.count : mesh.geometry.attributes.position.count
    for (let i = 0; i < count; i++) {
      mesh.getVertexPosition(index ? index.getX(i) : i, vertex)
      vertex.applyMatrix4(mesh.matrixWorld).multiplyScalar(scale)
      points.push(vertex.x, vertex.y, vertex.z)
    }
  }
  return points
}

const POSE = [
  ['Bip01_L_UpperArm', new THREE.Euler(0.4, 0.7, -0.5)],
  ['Bip01_R_Forearm', new THREE.Euler(0, 0, -1.1)],
  ['Bip01_Head', new THREE.Euler(0.3, -0.4, 0.2)],
  ['Bip01_MJaw', new THREE.Euler(0, 0, 0.3)],
  ['Bip01_Spine1', new THREE.Euler(0.2, 0.1, 0.15)],
  ['Bip01_L_Finger1', new THREE.Euler(0, 0, -0.8)],
  ['Bip01_R_Thigh', new THREE.Euler(0, 0.2, -0.9)],
]
const POSE_MORPHS = ['AK_25_JawOpen', 'AK_09_EyeBlinkLeft', 'AU_12_LipCornerPuller', 'SR_31_Mouth_Pout']

function applyPose(root) {
  const delta = new THREE.Quaternion()
  for (const [boneName, euler] of POSE) {
    const bone = root.getObjectByName(boneName)
    if (!bone) throw new Error(`pose bone ${boneName} missing`)
    bone.quaternion.multiply(delta.setFromEuler(euler))
  }
  const hips = root.getObjectByName('Bip01')
  hips.position.multiplyScalar(1.1)
  for (const mesh of skinnedMeshes(root)) {
    if (!mesh.morphTargetDictionary) continue
    for (const morphName of POSE_MORPHS) {
      const key = Object.keys(mesh.morphTargetDictionary).find(name => name === morphName || name.endsWith(`.${morphName}`))
      if (key === undefined) throw new Error(`pose morph ${morphName} missing on ${mesh.name}`)
      mesh.morphTargetInfluences[mesh.morphTargetDictionary[key]] = 1
    }
  }
}

/**
 * Fraction of triangle centroids whose UV lands on a painted texel.
 * `topDown`: v=0 is the top image row (glTF). Otherwise v=0 is the bottom row (FBX / three).
 */
function uvCoverage(uv, corner, start, count, image, channel, isPainted, topDown) {
  let hits = 0
  for (let t = start; t < start + count; t += 3) {
    let u = 0, v = 0
    for (let c = 0; c < 3; c++) { u += uv.getX(corner(t + c)) / 3; v += uv.getY(corner(t + c)) / 3 }
    u -= Math.floor(u); v -= Math.floor(v)
    if (!topDown) v = 1 - v
    const x = Math.min(image.width - 1, Math.floor(u * image.width))
    const y = Math.min(image.height - 1, Math.floor(v * image.height))
    if (isPainted(image.data[(y * image.width + x) * image.channels + channel])) hits++
  }
  return hits / (count / 3)
}

/**
 * Mean colour difference across UV seams: vertices that share a position but
 * not a UV sample the same spot of the painted surface, so with the right UV
 * set and v direction the two texels nearly match; with the wrong one they are
 * unrelated. Returns null when there are no seams.
 */
function seamError(position, uv, start, count, image, topDown) {
  const texel = i => {
    let u = uv.getX(i), v = uv.getY(i)
    u -= Math.floor(u); v -= Math.floor(v)
    if (!topDown) v = 1 - v
    const x = Math.min(image.width - 1, Math.floor(u * image.width))
    const y = Math.min(image.height - 1, Math.floor(v * image.height))
    return (y * image.width + x) * image.channels
  }
  const first = new Map()
  let sum = 0, pairs = 0
  for (let i = start; i < start + count; i++) {
    const key = `${position.getX(i)},${position.getY(i)},${position.getZ(i)}`
    const other = first.get(key)
    if (other === undefined) { first.set(key, i); continue }
    if (Math.abs(uv.getX(i) - uv.getX(other)) + Math.abs(uv.getY(i) - uv.getY(other)) < 1e-4) continue
    const a = texel(i), b = texel(other)
    sum += Math.abs(image.data[a] - image.data[b]) + Math.abs(image.data[a + 1] - image.data[b + 1]) + Math.abs(image.data[a + 2] - image.data[b + 2])
    pairs++
  }
  return pairs ? sum / pairs / 3 : null
}

/** Fraction of triangles whose winding agrees with their vertex normals. */
function windingAgreement(geometry) {
  const position = geometry.attributes.position, normal = geometry.attributes.normal, index = geometry.index
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3()
  let agree = 0
  for (let t = 0; t < index.count; t += 3) {
    const i0 = index.getX(t), i1 = index.getX(t + 1), i2 = index.getX(t + 2)
    a.fromBufferAttribute(position, i0)
    b.fromBufferAttribute(position, i1).sub(a)
    c.fromBufferAttribute(position, i2).sub(a)
    b.cross(c)
    n.fromBufferAttribute(normal, i0).add(a.fromBufferAttribute(normal, i1)).add(a.fromBufferAttribute(normal, i2))
    if (b.dot(n) > 0) agree++
  }
  return agree / (index.count / 3)
}

/** Largest distance from a point of `a` to its nearest point in `b`. */
function maxNearestDistance(a, b) {
  const cell = 0.002
  const grid = new Map()
  const keyOf = (x, y, z) => `${x},${y},${z}`
  for (let i = 0; i < b.length; i += 3) {
    const key = keyOf(Math.floor(b[i] / cell), Math.floor(b[i + 1] / cell), Math.floor(b[i + 2] / cell))
    let bucket = grid.get(key)
    if (!bucket) grid.set(key, (bucket = []))
    bucket.push(i)
  }
  let worst = 0
  for (let i = 0; i < a.length; i += 3) {
    const cx = Math.floor(a[i] / cell), cy = Math.floor(a[i + 1] / cell), cz = Math.floor(a[i + 2] / cell)
    let best = Infinity
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const bucket = grid.get(keyOf(cx + dx, cy + dy, cz + dz))
      if (!bucket) continue
      for (const j of bucket) {
        const d = Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2])
        if (d < best) best = d
      }
    }
    if (best > worst) worst = best
  }
  return worst
}

async function verifyModel(model) {
  const problems = []
  const check = (condition, message) => { if (!condition) problems.push(message) }
  const file = path.join(dir, model.file)
  const buffer = readFileSync(file)
  const json = readGlbJson(buffer)

  // Raw glTF checks.
  check(buffer.length === model.bytes, `size ${buffer.length} differs from manifest ${model.bytes}`)
  check(buffer.length <= SIZE_BUDGET, `size ${(buffer.length / 1048576).toFixed(2)} MB is over the 5 MB budget`)
  check(!json.animations, 'GLB still has animations')
  check(!json.cameras, 'GLB still has cameras')
  check(!json.extensions?.KHR_lights_punctual, 'GLB still has lights')
  const unsupported = (json.extensionsRequired ?? []).filter(name => name !== 'EXT_texture_webp')
  check(unsupported.length === 0, `requires extensions the loader has no decoder for: ${unsupported}`)
  check((json.images ?? []).every(image => image.mimeType === 'image/webp'), 'non-WebP image present')
  for (const mesh of json.meshes) {
    for (const primitive of mesh.primitives) {
      for (const semantic of ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']) {
        check(primitive.attributes[semantic] !== undefined, `${mesh.name}: missing ${semantic}`)
      }
      if (primitive.targets) {
        check(mesh.extras?.targetNames?.length === primitive.targets.length, `${mesh.name}: targetNames do not match targets`)
      }
    }
  }
  const nodeNames = json.nodes.map(node => node.name)
  check(model.bones.every(name => nodeNames.includes(name)), 'a manifest bone is missing from the GLB nodes')
  check(json.skins?.length === 1, `expected one skin, found ${json.skins?.length}`)

  // Loaded through three's GLTFLoader.
  decoded.length = 0
  const gltf = await new GLTFLoader().parseAsync(toArrayBuffer(buffer), '')
  const scene = gltf.scene
  scene.updateMatrixWorld(true)
  const meshes = skinnedMeshes(scene)
  let plainMeshes = 0, cameras = 0, lights = 0
  const bones = []
  scene.traverse(object => {
    if (object.isMesh && !object.isSkinnedMesh) plainMeshes++
    if (object.isCamera) cameras++
    if (object.isLight) lights++
    if (object.isBone) bones.push(object)
  })
  check(gltf.animations.length === 0, `${gltf.animations.length} animation clips loaded`)
  check(plainMeshes === 0 && cameras === 0 && lights === 0, 'unexpected non-skinned mesh, camera or light')
  check(meshes.length === model.meshes.length, `skinned meshes ${meshes.length} != manifest ${model.meshes.length}`)
  check(bones.length === model.boneCount, `bones ${bones.length} != manifest ${model.boneCount}`)
  const boneNames = new Set(bones.map(bone => bone.name))
  check(model.bones.every(name => boneNames.has(sanitize(name))), 'bone names do not match the manifest')
  check(scene.getObjectByName('Bip01')?.isBone === true, 'Bip01 root is not a Bone')

  const textures = new Set()
  const stats = { uv: [], winding: [], uvSets: '', seamGood: 0, seamFlipped: 0 }
  let triangles = 0
  for (const entry of model.meshes) {
    const mesh = meshes.find(candidate => candidate.name === entry.name)
    if (!mesh) { problems.push(`mesh ${entry.name} missing`); continue }
    const geometry = mesh.geometry
    check(geometry.attributes.position.count === entry.vertices, `${entry.name}: vertex count`)
    check(geometry.index.count / 3 === entry.triangles, `${entry.name}: triangle count`)
    triangles += geometry.index.count / 3
    check(mesh.skeleton.bones.length === model.boneCount, `${entry.name}: skeleton has ${mesh.skeleton.bones.length} bones`)
    for (const attribute of ['normal', 'uv', 'skinIndex', 'skinWeight']) {
      check(geometry.attributes[attribute] !== undefined, `${entry.name}: missing ${attribute}`)
    }
    const weights = geometry.attributes.skinWeight
    let worstWeight = 0
    for (let i = 0; i < weights.count; i++) {
      worstWeight = Math.max(worstWeight, Math.abs(weights.getX(i) + weights.getY(i) + weights.getZ(i) + weights.getW(i) - 1))
    }
    check(worstWeight < 1e-4, `${entry.name}: skin weights do not sum to 1 (${worstWeight})`)
    const expectedMorphs = model.morphTargets[entry.name]
    const dictionary = mesh.morphTargetDictionary ?? {}
    const loadedMorphs = Object.entries(dictionary).sort((a, b) => a[1] - b[1]).map(([name]) => name)
    check(
      loadedMorphs.length === expectedMorphs.length && loadedMorphs.every((name, i) => name === expectedMorphs[i]),
      `${entry.name}: morph target names differ (${loadedMorphs.length} loaded, ${expectedMorphs.length} expected)`
    )
    check((geometry.morphAttributes.position?.length ?? 0) === expectedMorphs.length, `${entry.name}: morph attribute count`)
    check(expectedMorphs.length === 0 || geometry.morphTargetsRelative === true, `${entry.name}: morph targets are not relative`)
    const material = mesh.material
    check(material.name === entry.material, `${entry.name}: material is "${material.name}"`)
    check(material.isMeshStandardMaterial && material.metalness === 0, `${entry.name}: not a metal-rough material with metallic 0`)
    check(material.map?.colorSpace === THREE.SRGBColorSpace, `${entry.name}: base colour is not sRGB`)
    if (entry.material === 'hair_opacity') {
      check(material.side === THREE.DoubleSide && material.alphaTest > 0 && !material.transparent, `${entry.name}: expected MASK + doubleSided`)
    } else {
      check(material.normalMap && material.roughnessMap, `${entry.name}: missing normal or roughness map`)
      check(material.normalMap?.colorSpace !== THREE.SRGBColorSpace, `${entry.name}: normal map is sRGB`)
    }
    // UVs (catches a wrong v convention or UV set without a render).
    // Hair cards: triangles must land on strands (alpha) more than with v flipped.
    // Body / head: colours must match across UV seams far better than with v flipped.
    if (entry.material === 'hair_opacity') {
      const cover = topDown => uvCoverage(geometry.attributes.uv, i => geometry.index.getX(i), 0, geometry.index.count, material.map.image, 3, value => value > 16, topDown)
      const good = cover(true), flipped = cover(false)
      stats.uv.push(`${entry.name} alpha ${good.toFixed(2)} vs ${flipped.toFixed(2)}`)
      check(good > flipped + 0.05, `${entry.name}: UVs do not land on the hair strands (${good.toFixed(3)}, v-flipped ${flipped.toFixed(3)})`)
    } else {
      const seam = topDown => seamError(geometry.attributes.position, geometry.attributes.uv, 0, geometry.attributes.position.count, material.map.image, topDown)
      const good = seam(true), flipped = seam(false)
      stats.uv.push(`${entry.name} seam ${good?.toFixed(1)} vs ${flipped?.toFixed(1)}`)
      // A plain dark suit matches itself almost anywhere, so one mesh only has to
      // win; the decisive margin is required on the model as a whole below.
      check(good !== null && good < flipped, `${entry.name}: colours do not match across UV seams (${good}, v-flipped ${flipped})`)
      stats.seamGood += good ?? 0
      stats.seamFlipped += flipped ?? 0
    }
    const winding = windingAgreement(geometry)
    stats.winding.push(`${entry.name} ${winding.toFixed(3)}`)
    check(winding > (entry.material === 'hair_opacity' ? 0.8 : 0.97), `${entry.name}: only ${(winding * 100).toFixed(1)}% of triangles agree with their normals`)
    for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
      if (material[slot]) textures.add(material[slot].source)
    }
  }
  check(stats.seamGood < stats.seamFlipped * 0.8, `UV seam colours are not clearly better than with v flipped (${stats.seamGood.toFixed(1)} vs ${stats.seamFlipped.toFixed(1)})`)
  check(triangles === model.triangles, `triangles ${triangles} != manifest ${model.triangles}`)
  check(textures.size === model.textures.length, `textures ${textures.size} != manifest ${model.textures.length}`)
  check(decoded.length === model.textures.length, `decoded ${decoded.length} images, expected ${model.textures.length}`)
  check(decoded.every(image => image.format === 'webp'), 'an embedded image did not decode as WebP')

  // Rest-pose bounds, measured through the skin (not just the raw vertices).
  const rest = deformedPoints(scene, 1)
  const box = new THREE.Box3().setFromArray(rest)
  check(Math.abs(box.max.y - model.height) < 0.002, `skinned height ${box.max.y.toFixed(4)} != manifest ${model.height}`)
  check(Math.abs(box.min.y) < 0.01, `feet are not on y=0 (${box.min.y.toFixed(4)})`)
  check(box.max.y > 1.5 && box.max.y < 2.1, `height ${box.max.y.toFixed(3)} m is not human scale`)
  const toe = scene.getObjectByName('Bip01_L_Toe0').getWorldPosition(new THREE.Vector3())
  const foot = scene.getObjectByName('Bip01_L_Foot').getWorldPosition(new THREE.Vector3())
  check(toe.z > foot.z && toe.x > 0, 'model does not face +Z with its left side on +X')

  // Same pose on the source FBX and on the GLB.
  let poseError = null
  if (src) {
    const sourceFolder = path.join(src, model.name)
    const fbxFile = readdirSync(sourceFolder).find(name => name.toLowerCase().endsWith('.fbx'))
    const fbx = new FBXLoader().parse(toArrayBuffer(readFileSync(path.join(sourceFolder, fbxFile))), '')
    // Source UV sets: if the FBX carries a second set that differs from the
    // first, the first (the one exported) must be the one that fits the textures.
    const fbxMesh = skinnedMeshes(fbx)[0]
    const uv0 = fbxMesh.geometry.attributes.uv, uv1 = fbxMesh.geometry.attributes.uv1
    if (uv1) {
      let differs = false
      for (let i = 0; i < uv0.count && !differs; i++) {
        differs = Math.abs(uv0.getX(i) - uv1.getX(i)) + Math.abs(uv0.getY(i) - uv1.getY(i)) > 1e-5
      }
      stats.uvSets = differs ? 'uv1 differs:' : 'uv1 == uv'
      if (differs) {
        const fbxMaterials = [].concat(fbxMesh.material)
        for (const group of fbxMesh.geometry.groups) {
          const sourceName = fbxMaterials[group.materialIndex].name
          if (/_opacity$/i.test(sourceName) || group.count < 600) continue
          const part = /_body$/i.test(sourceName) ? 'Body' : 'Head'
          const image = meshes.find(mesh => mesh.name === part).material.map.image
          const e0 = seamError(fbxMesh.geometry.attributes.position, uv0, group.start, group.count, image, false)
          const e1 = seamError(fbxMesh.geometry.attributes.position, uv1, group.start, group.count, image, false)
          stats.uvSets += ` ${part} seam ${e0?.toFixed(1)} vs ${e1?.toFixed(1) ?? 'no seams in uv1'}`
          check(e0 === null || e1 === null || e0 <= e1 * 1.05, `${part}: the FBX second UV set fits the texture better (${e1} vs ${e0})`)
        }
      }
    }
    const restFbx = deformedPoints(fbx, 0.01)
    const restError = Math.max(maxNearestDistance(restFbx, rest), maxNearestDistance(rest, restFbx))
    applyPose(fbx)
    applyPose(scene)
    const posedFbx = deformedPoints(fbx, 0.01)
    const posedGlb = deformedPoints(scene, 1)
    poseError = Math.max(maxNearestDistance(posedFbx, posedGlb), maxNearestDistance(posedGlb, posedFbx))
    const moved = maxNearestDistance(posedGlb, rest)
    check(restError < 1e-4, `rest pose differs from the FBX by ${restError} m`)
    check(poseError < 1e-4, `posed + morphed vertices differ from the FBX by ${poseError} m`)
    check(moved > 0.05, 'test pose did not move the mesh')
  }

  console.log(`${model.file}: uv [${stats.uv.join('; ')}]  winding [${stats.winding.join('; ')}]${stats.uvSets ? `  uvSets [${stats.uvSets}]` : ''}`)
  return {
    problems,
    summary: {
      file: model.file,
      MB: +(buffer.length / 1048576).toFixed(2),
      skinned: meshes.length,
      tris: triangles,
      bones: bones.length,
      morphs: Math.max(...meshes.map(mesh => Object.keys(mesh.morphTargetDictionary ?? {}).length)),
      textures: textures.size,
      height: +box.max.y.toFixed(3),
      poseErr_mm: poseError === null ? 'n/a' : +(poseError * 1000).toFixed(4),

      ok: problems.length === 0,
    },
  }
}

const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
const models = manifest.models.filter(model => only.length === 0 || only.includes(model.name))
if (src && !statSync(src).isDirectory()) throw new Error(`${src} is not a directory`)
const onDisk = readdirSync(dir).filter(name => name.endsWith('.glb'))
const listed = new Set(manifest.models.map(model => model.file))
let failed = false
for (const name of onDisk) {
  if (!listed.has(name)) { failed = true; console.error(`FAIL ${name}: on disk but not in manifest.json`) }
}
const rows = []
for (const model of models) {
  const { problems, summary } = await verifyModel(model)
  rows.push(summary)
  for (const problem of problems) { failed = true; console.error(`FAIL ${model.file}: ${problem}`) }
}
console.table(rows)
if (failed) process.exit(1)
console.log(`OK: ${rows.length} Rocketbox avatars verified${src ? ' (including FBX pose comparison)' : ''}`)
