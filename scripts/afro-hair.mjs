// The afro of male-adult-04 as a head of small curls instead of a dozen long crossed fins.
//
// usage: node scripts/afro-hair.mjs   (rewrites assets-src/avatars/rocketbox/male-adult-04.glb and -lod1.glb,
//        then run: node scripts/optimize-models.mjs --only male-adult-04,male-adult-04-lod1)
//
// The source hair was long ribbons standing on the afro-shaped scalp, every one of them there twice
// (once per side, though the material is two-sided), each lit by its own flat normal: from above they
// read as light and dark bands with the scalp between them. Now, for the same number of vertices:
//  - the hairline strip is kept, the ribbons are dropped;
//  - the whole hair area of the scalp is covered in small tufts, tipped over every which way, each a
//    clump of tight curls painted into the ribbons' old places in the same texture;
//  - every normal follows the round of the head, so the light runs over the hair as one shape.
// Same texture, material, skin and names. It starts from the ribbons, so it refuses to run twice:
// get the old GLBs back from git (commit 00f13d2) first.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = process.env.AFRO_DIR ?? path.join(repo, 'assets-src/avatars/rocketbox')
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)

let seed = 20261221
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

const meshNamed = (document, name) => document.getRoot().listMeshes().find(entry => entry.getName() === name || entry.getName().startsWith(`${name}.`))
const read = (accessor, index) => accessor.getElement(index, [])

/** Loose parts of a mesh: arrays of vertex indices. */
function parts(primitive) {
  const position = primitive.getAttribute('POSITION')
  const index = primitive.getIndices().getArray()
  const parent = Array.from({ length: position.getCount() }, (_, i) => i)
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i }
  for (let i = 0; i < index.length; i += 3) { parent[find(index[i])] = find(index[i + 1]); parent[find(index[i + 1])] = find(index[i + 2]) }
  // (Split at seams: weld by place first.)
  const out = new Map()
  parent.forEach((_, i) => { const root = find(i); if (!out.has(root)) out.set(root, []); out.get(root).push(i) })
  return [...out.values()]
}

const CELL = 256
/**
 * Clumps of tight curls, drawn into the ribbons' old places in the texture (the hairline strip's own
 * piece stays as it is), in the hair's own colour: ragged all the way round, so no straight cut shows
 * wherever a tuft stands. Returns the uv box of each.
 */
async function paintClumps(texture, stripUv, edge) {
  const source = sharp(Buffer.from(texture.getImage())).ensureAlpha().resize(1024, 1024, { kernel: 'lanczos3' })
  const { data } = await source.raw().toBuffer({ resolveWithObject: true })
  let sum = [0, 0, 0], n = 0
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 250) { sum = [sum[0] + data[i], sum[1] + data[i + 1], sum[2] + data[i + 2]]; n += 1 }
  const mean = sum.map(v => v / n)
  const lows = [0, 1].map(k => Math.min(...stripUv.map(uv => uv[k])) * 1024 - 8), highs = [0, 1].map(k => Math.max(...stripUv.map(uv => uv[k])) * 1024 + 8)
  const cells = []
  for (let y = 0; y < 1024; y += CELL) for (let x = 0; x < 1024; x += CELL) {
    if (x + CELL > lows[0] && x < highs[0] && y + CELL > lows[1] && y < highs[1]) continue
    cells.push([x, y])
  }
  // Nothing of the ribbons is left but the strip's piece; the clear parts carry the hair's colour, so no edge goes pale.
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % 1024, y = Math.floor(i / 4 / 1024)
    if (x >= lows[0] && x <= highs[0] && y >= lows[1] && y <= highs[1]) continue
    data[i] = mean[0]; data[i + 1] = mean[1]; data[i + 2] = mean[2]; data[i + 3] = 0
  }
  let strokes = ''
  for (const [cx, cy] of cells) {
    const curls = []
    for (let k = 0; k < 460; k += 1) {
      const turn = random() * Math.PI * 2, out = Math.pow(random(), 0.62) * 0.4 * CELL * (0.86 + 0.14 * Math.sin(turn * 3 + cx + cy))
      const x = cx + CELL / 2 + Math.cos(turn) * out, y = cy + CELL / 2 + Math.sin(turn) * out
      const size = 5 + random() * 7, start = random() * Math.PI * 2, wind = random() < 0.5 ? -1 : 1
      let path = ''
      for (let step = 0; step <= 9; step += 1) {
        const a = start + wind * step * 0.62, radius = size * (1 - step * 0.045)
        path += `${step ? 'L' : 'M'}${(x + Math.cos(a) * radius + step * Math.cos(turn) * 0.9).toFixed(1)} ${(y + Math.sin(a) * radius + step * Math.sin(turn) * 0.9).toFixed(1)}`
      }
      // Dark down in the clump, a little lighter where the curls stand up.
      const light = 0.3 + 1.7 * random() ** 1.6 * (0.6 + 0.4 * out / (0.4 * CELL))
      curls.push({ out, svg: `<path d="${path}" fill="none" stroke-linecap="round" stroke-width="${(2.6 + 1.6 * random()).toFixed(1)}" stroke="rgb(${mean.map(v => Math.round(Math.min(255, v * light))).join()})"/>` })
    }
    strokes += `<circle cx="${cx + CELL / 2}" cy="${cy + CELL / 2}" r="${CELL * 0.2}" fill="rgb(${mean.map(v => Math.round(v * 0.4)).join()})"/>`
    strokes += curls.map(curl => curl.svg).join('')
  }
  const image = await sharp(data, { raw: { width: 1024, height: 1024, channels: 4 } })
    .composite([{ input: Buffer.from(`<svg width="1024" height="1024">${strokes}</svg>`) }]).png().toBuffer()
  // (Under the curls' own soft edges, their colour and not black.)
  const drawn = await sharp(image).raw().toBuffer()
  for (let i = 0; i < drawn.length; i += 4) if (drawn[i + 3] < 8) { drawn[i] = mean[0]; drawn[i + 1] = mean[1]; drawn[i + 2] = mean[2] }
  const bytes = await sharp(drawn, { raw: { width: 1024, height: 1024, channels: 4 } }).resize(edge, edge, { kernel: 'lanczos3' }).webp({ lossless: true, effort: 6, exact: true }).toBuffer()
  texture.setImage(bytes).setMimeType('image/webp')
  return cells.map(([x, y]) => [x / 1024, y / 1024, (x + CELL) / 1024, (y + CELL) / 1024])
}

async function build(name) {
  const file = path.join(dir, `${name}.glb`)
  const document = await io.read(file)
  const hair = meshNamed(document, 'Hair').listPrimitives()[0]
  const head = meshNamed(document, 'Head').listPrimitives()[0]
  const old = parts(hair).sort((a, b) => b.length - a.length)
  if (old.length > 60) throw new Error(`${name} already has its curls`)
  const P = hair.getAttribute('POSITION')
  const strip = old[0]
  const fins = old.slice(1).flat().map(index => read(P, index))
  const budget = P.getCount() - strip.length
  const texture = hair.getMaterial().getBaseColorTexture()
  const clumps = await paintClumps(texture, strip.map(index => read(hair.getAttribute('TEXCOORD_0'), index)), texture.getSize()[0])

  // The round of the hair: middle and half-sizes of the old ribbons.
  const low = [0, 1, 2].map(axis => Math.min(...fins.map(p => p[axis]))), high = [0, 1, 2].map(axis => Math.max(...fins.map(p => p[axis])))
  const middle = low.map((v, axis) => (v + high[axis]) / 2), radius = low.map((v, axis) => (high[axis] - v) / 2)
  const scale = (radius[0] * 2) / 0.274
  const round = p => unit(p.map((v, axis) => (v - middle[axis]) / radius[axis] ** 2))

  // The scalp's own triangles wherever a ribbon stood and the skin is painted as hair.
  const paint = await sharp(Buffer.from(head.getMaterial().getBaseColorTexture().getImage())).resize(1024, 1024).removeAlpha().raw().toBuffer()
  const HU = head.getAttribute('TEXCOORD_0')
  const dark = corners => {
    let worst = 0
    for (const [u, v] of corners) {
      const o = (Math.min(1023, Math.max(0, Math.round(v * 1024))) * 1024 + Math.min(1023, Math.max(0, Math.round(u * 1024)))) * 3
      worst = Math.max(worst, paint[o] * 0.3 + paint[o + 1] * 0.59 + paint[o + 2] * 0.11)
    }
    return worst
  }
  const HP = head.getAttribute('POSITION'), HI = head.getIndices().getArray()
  const area = [], skin = []
  let total = 0
  for (let i = 0; i < HI.length; i += 3) {
    const [a, b, c] = [HI[i], HI[i + 1], HI[i + 2]].map(k => read(HP, k))
    const face = cross(sub(b, a), sub(c, a)), size = Math.hypot(...face) / 2
    const centre = [0, 1, 2].map(axis => (a[axis] + b[axis] + c[axis]) / 3)
    if (dot(unit(face), round(centre)) < 0.1) continue
    let near = Infinity
    for (const p of fins) near = Math.min(near, Math.hypot(...sub(p, centre)))
    if (near > 0.034 * scale) continue
    const [ua, ub, uc] = [HI[i], HI[i + 1], HI[i + 2]].map(k => read(HU, k))
    if (dark([ua, ub, uc, [0, 1].map(k => (ua[k] + ub[k] + uc[k]) / 3)]) > 52) { skin.push(centre); continue }
    total += size
    area.push({ a, b, c, until: total, normal: unit(face) })
  }

  const tufts = Math.floor(budget / 4)
  const spots = []
  const pick = () => {
    const at = random() * total
    const t = area.find(entry => entry.until >= at)
    let u = random(), v = random()
    if (u + v > 1) { u = 1 - u; v = 1 - v }
    return { p: add(add(t.a, sub(t.b, t.a), u), sub(t.c, t.a), v), normal: t.normal }
  }
  // Evenly spread: each new one is the farthest of a handful from those already there.
  for (let i = 0; i < tufts; i += 1) {
    let best = null
    for (let k = 0; k < 24; k += 1) {
      const spot = pick()
      const gap = Math.min(...spots.map(other => Math.hypot(...sub(other.p, spot.p))), Infinity)
      if (!best || gap > best.gap) best = { ...spot, gap }
    }
    spots.push(best)
  }

  const position = [], normal = [], uv = [], index = [], from = []
  const keep = new Map()
  strip.forEach((vertex, i) => {
    keep.set(vertex, i)
    const p = read(P, vertex)
    position.push(...p); normal.push(...round(p)); uv.push(...read(hair.getAttribute('TEXCOORD_0'), vertex)); from.push(vertex)
  })
  const HairIndex = hair.getIndices().getArray()
  for (let i = 0; i < HairIndex.length; i += 3) if (keep.has(HairIndex[i])) index.push(keep.get(HairIndex[i]), keep.get(HairIndex[i + 1]), keep.get(HairIndex[i + 2]))

  for (const spot of spots) {
    const out = unit(add(spot.normal, round(spot.p), 1))
    // Tipped over any way, except by the face, the ears and the neck: there it lies back from the skin.
    let edge = null, near = 0.055 * scale
    for (const p of skin) { const gap = Math.hypot(...sub(p, spot.p)); if (gap < near) { near = gap; edge = p } }
    let lean = unit(cross(out, Math.abs(out[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
    const turn = random() * Math.PI * 2
    lean = unit(add(lean.map(v => v * Math.cos(turn)), cross(out, lean), Math.sin(turn)))
    if (edge) { const away = sub(spot.p, edge); lean = unit(add(away, out, -dot(away, out))) }
    const tip = 0.85 + 0.45 * random()
    const up = unit(add(out.map(v => v * Math.cos(tip)), lean, Math.sin(tip)))
    const along = unit(cross(up, out))
    const size = (edge ? 0.047 : 0.058 + 0.012 * random()) * scale
    const centre = add(add(spot.p, up, size * 0.2), out, 0.001 * scale)
    const [u0, v0, u1, v1] = clumps[Math.floor(random() * clumps.length)]
    // (Any side of the clump up, either way round.)
    const spin = Math.floor(random() * 4), flip = random() < 0.5
    const box = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]
    const base = position.length / 3
    ;[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].forEach(([u, v], k) => {
      const p = add(add(centre, along, u * size), up, v * size)
      position.push(...p)
      // (A touch of its own lean, so the curls catch the light one by one; never enough to read as a card.)
      normal.push(...unit(add(round(p), up, 0.12)))
      uv.push(...box[((flip ? 3 - k : k) + spin) % 4])
      from.push(strip[0])
    })
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  const count = position.length / 3
  const buffer = document.getRoot().listBuffers()[0]
  const joints = hair.getAttribute('JOINTS_0'), weights = hair.getAttribute('WEIGHTS_0')
  const headJoint = document.getRoot().listNodes().find(node => node.getMesh() === meshNamed(document, 'Hair')).getSkin().listJoints().findIndex(joint => joint.getName() === 'Bip01 Head')
  const J = new (joints.getArray().constructor)(count * 4), W = new (weights.getArray().constructor)(count * 4)
  const one = weights.getNormalized() ? (weights.getArray().BYTES_PER_ELEMENT === 1 ? 255 : 65535) : 1
  for (let i = 0; i < count; i += 1) {
    if (i < strip.length) for (let k = 0; k < 4; k += 1) { J[i * 4 + k] = joints.getArray()[from[i] * 4 + k]; W[i * 4 + k] = weights.getArray()[from[i] * 4 + k] }
    else { J[i * 4] = headJoint; W[i * 4] = one }
  }
  const put = (semantic, type, array, normalized = false) => {
    hair.setAttribute(semantic, document.createAccessor(`Hair_${semantic}`).setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer))
  }
  const was = [...hair.listAttributes(), hair.getIndices()]
  put('POSITION', 'VEC3', new Float32Array(position)); put('NORMAL', 'VEC3', new Float32Array(normal)); put('TEXCOORD_0', 'VEC2', new Float32Array(uv))
  put('JOINTS_0', 'VEC4', J); put('WEIGHTS_0', 'VEC4', W, weights.getNormalized())
  hair.setIndices(document.createAccessor('Hair_indices').setType('SCALAR').setArray(new Uint16Array(index)).setBuffer(buffer))
  for (const accessor of was) if (accessor.listParents().every(entry => entry.propertyType === 'Root')) accessor.dispose()
  await io.write(process.env.AFRO_OUT ? path.join(process.env.AFRO_OUT, `${name}.glb`) : file, document)
  console.log(`${name}: ${P.getCount()} vertices, now ${count}; ${tufts} tufts from ${clumps.length} clumps over ${area.length} scalp triangles`)
}

for (const name of ['male-adult-04', 'male-adult-04-lod1']) {
  seed = 20261221
  await build(name)
}
