// =============================================================================
// LADY LUCK HEAD SWAP (2026-12-15). Used by scripts/build-lady-luck.mjs (--head <file>).
//
// Puts a generated head (image-to-3D GLB made from the owner's reference face) on Lady Luck:
// her hair, ears, hoops, neck, collar, chain, body and outfit stay exactly as they are.
// The generated file is treated as untrusted data: it is only parsed (positions, UVs, indices,
// base colour image). Nothing in it is executed, and its materials / extras are ignored.
//
// How: both heads are looked at from one point inside the skull (HEAD_SWAP.center). Every
// direction (a, b) = (atan(x / z), atan(y / z)) hits the old skin once and the new skin once,
// so the two faces share one parametrisation. The new face is re-meshed as a clean grid in
// that space ("Face" mesh, own texture, UV = the grid), rigid in the middle and eased onto the
// old skin surface toward its rim, where its colour also fades to the old skin texture. The
// old Head mesh only loses the triangles the new face covers (plus eyeballs / mouth interior).
// =============================================================================
import { readFileSync } from 'node:fs'

export const HEAD_SWAP = {
  /** Ray origin inside the skull (her bind space, metres) for the placement the feature tables were
   *  measured in (`measured`). It moves with the generated head, so those tables stay valid. */
  center: [0, 1.6, -0.08],
  measured: { eyeY: 0.295, eyeZ: 0.42, midX: 0 },
  /** Raw-head height under which everything is the display stand. */
  standBelow: -0.6,
  /** Generated head -> her bind space: p' = scale * p + offset (raw head units; +Y up, +Z face). */
  scale: 0.1676,
  /** Raw-head landmarks used to place it: pupils' height / depth are put on her eye bones. */
  raw: { eyeY: 0.295, eyeZ: 0.438, midX: 0 },
  /** Her old eye line (Bip01 L/R Eye bind positions). */
  eye: { y: 1.6126, z: 0.0385 },
}

const DEG = Math.PI / 180

// --- generic GLB mesh access ---------------------------------------------------
export function parseGlb(buffer) {
  const jsonLength = buffer.readUInt32LE(12)
  const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'))
  const binStart = 20 + jsonLength + 8
  const bin = buffer.subarray(binStart, binStart + buffer.readUInt32LE(20 + jsonLength))
  return { json, bin }
}

export function accessorArray(glb, index) {
  const acc = glb.json.accessors[index]
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type]
  const size = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType]
  const out = acc.componentType === 5126 ? new Float32Array(acc.count * n) : new Uint32Array(acc.count * n)
  if (acc.bufferView === undefined) return out
  const view = glb.json.bufferViews[acc.bufferView]
  const base = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0)
  const stride = view.byteStride || n * size
  for (let i = 0; i < acc.count; i += 1) {
    for (let k = 0; k < n; k += 1) {
      const p = base + i * stride + k * size
      out[i * n + k] = acc.componentType === 5126 ? glb.bin.readFloatLE(p)
        : acc.componentType === 5125 ? glb.bin.readUInt32LE(p)
        : acc.componentType === 5123 ? glb.bin.readUInt16LE(p)
        : glb.bin.readUInt8(p)
    }
  }
  return out
}

/** Reads the generated head: first primitive of the first mesh + its base colour image bytes. */
export function readGeneratedHead(file) {
  const glb = parseGlb(readFileSync(file))
  const prim = glb.json.meshes[0].primitives[0]
  const material = glb.json.materials?.[prim.material]
  const texture = glb.json.textures?.[material?.pbrMetallicRoughness?.baseColorTexture?.index]
  const image = glb.json.images?.[texture?.source]
  const view = glb.json.bufferViews[image.bufferView]
  return {
    position: accessorArray(glb, prim.attributes.POSITION),
    uv: accessorArray(glb, prim.attributes.TEXCOORD_0),
    index: accessorArray(glb, prim.indices),
    colorBytes: glb.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength),
  }
}

// --- ray lookup from the head centre -------------------------------------------
/**
 * Bins triangles by the directions they cover as seen from `center`, then answers
 * "which is the outermost surface point along direction (a, b)" exactly (ray / triangle).
 */
export function buildRayLookup(position, index, center, skipTriangle = null, bins = 220) {
  const [cx, cy, cz] = center
  const count = position.length / 3
  const A = new Float32Array(count), B = new Float32Array(count), ok = new Uint8Array(count)
  for (let i = 0; i < count; i += 1) {
    const x = position[i * 3] - cx, y = position[i * 3 + 1] - cy, z = position[i * 3 + 2] - cz
    if (z < 0.004) continue
    ok[i] = 1
    A[i] = Math.atan(x / z)
    B[i] = Math.atan(y / z)
  }
  const lim = 86 * DEG
  const cell = (2 * lim) / bins
  const lists = Array.from({ length: bins * bins }, () => [])
  const clampBin = v => Math.max(0, Math.min(bins - 1, Math.floor((v + lim) / cell)))
  for (let t = 0; t < index.length; t += 3) {
    const i0 = index[t], i1 = index[t + 1], i2 = index[t + 2]
    if (!ok[i0] || !ok[i1] || !ok[i2]) continue
    if (skipTriangle && skipTriangle(i0, i1, i2)) continue
    const a0 = clampBin(Math.min(A[i0], A[i1], A[i2])), a1 = clampBin(Math.max(A[i0], A[i1], A[i2]))
    const b0 = clampBin(Math.min(B[i0], B[i1], B[i2])), b1 = clampBin(Math.max(B[i0], B[i1], B[i2]))
    for (let b = b0; b <= b1; b += 1) for (let a = a0; a <= a1; a += 1) lists[b * bins + a].push(t)
  }
  const hit = { t: 0, tri: -1, u: 0, v: 0 }
  /** Outermost hit along (a, b) (radians), or null. Returned object is reused. */
  const cast = (a, b) => {
    if (Math.abs(a) >= lim || Math.abs(b) >= lim) return null
    const dx = Math.tan(a), dy = Math.tan(b), dz = 1
    const list = lists[clampBin(b) * bins + clampBin(a)]
    let best = -1
    for (let k = 0; k < list.length; k += 1) {
      const t = list[k]
      const i0 = index[t] * 3, i1 = index[t + 1] * 3, i2 = index[t + 2] * 3
      const e1x = position[i1] - position[i0], e1y = position[i1 + 1] - position[i0 + 1], e1z = position[i1 + 2] - position[i0 + 2]
      const e2x = position[i2] - position[i0], e2y = position[i2 + 1] - position[i0 + 1], e2z = position[i2 + 2] - position[i0 + 2]
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x
      const det = e1x * px + e1y * py + e1z * pz
      if (Math.abs(det) < 1e-14) continue
      const inv = 1 / det
      const tx = cx - position[i0], ty = cy - position[i0 + 1], tz = cz - position[i0 + 2]
      const u = (tx * px + ty * py + tz * pz) * inv
      if (u < -1e-5 || u > 1.00001) continue
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x
      const v = (dx * qx + dy * qy + dz * qz) * inv
      if (v < -1e-5 || u + v > 1.00001) continue
      const dist = (e2x * qx + e2y * qy + e2z * qz) * inv
      if (dist > best) { best = dist; hit.t = dist; hit.tri = t; hit.u = u; hit.v = v }
    }
    return best > 0 ? hit : null
  }
  return { cast }
}

/** Bilinear RGBA sample (uv in 0..1, v down). */
export function sampleImage(image, u, v, out) {
  const x = Math.max(0, Math.min(image.width - 1.001, u * image.width - 0.5))
  const y = Math.max(0, Math.min(image.height - 1.001, v * image.height - 0.5))
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0
  const i = (y0 * image.width + x0) * 4, j = i + image.width * 4
  for (let c = 0; c < 4; c += 1) {
    out[c] = (image.data[i + c] * (1 - fx) + image.data[i + 4 + c] * fx) * (1 - fy) + (image.data[j + c] * (1 - fx) + image.data[j + 4 + c] * fx) * fy
  }
  return out
}

export function hitUv(hit, uv, index, out) {
  const i0 = index[hit.tri] * 2, i1 = index[hit.tri + 1] * 2, i2 = index[hit.tri + 2] * 2
  const w = 1 - hit.u - hit.v
  out[0] = uv[i0] * w + uv[i1] * hit.u + uv[i2] * hit.v
  out[1] = uv[i0 + 1] * w + uv[i1 + 1] * hit.u + uv[i2 + 1] * hit.v
  return out
}

/** Generated head positions moved into her bind space. */
export function placeGeneratedHead(position, cfg = HEAD_SWAP) {
  const out = new Float32Array(position.length)
  const s = cfg.scale
  for (let i = 0; i < position.length; i += 3) {
    out[i] = (position[i] - cfg.raw.midX) * s
    out[i + 1] = (position[i + 1] - cfg.raw.eyeY) * s + cfg.eye.y
    out[i + 2] = (position[i + 2] - cfg.raw.eyeZ) * s + cfg.eye.z
  }
  return out
}

// --- reference photo projection --------------------------------------------------
/**
 * Landmark pairs: generated face direction (a, b in degrees, for HEAD_SWAP's placement) ->
 * pixel in the owner's reference sheet (front view). Her right eye is on the image's left.
 */
export const PHOTO_LANDMARKS = [
  // her right eye: pupil, outer corner, inner corner, upper lid, lower lid
  [-13.9, 5.9, 335, 565], [-19.6, 4.6, 281, 573], [-8.6, 4.4, 388, 576], [-13.9, 7.5, 335, 551], [-13.9, 4.2, 335, 578],
  // her left eye
  [13.3, 5.9, 568, 565], [19.9, 4.7, 622, 572], [8.2, 4.3, 513, 577], [13.3, 7.5, 568, 551], [13.3, 4.2, 568, 578],
  // brows: inner end, peak, outer end
  [-5.5, 9.5, 398, 507], [-17, 13, 300, 492], [-25, 11, 245, 517], [5.5, 9.5, 500, 507], [17, 13.2, 600, 492], [25, 11.5, 658, 517],
  // nose: subnasale, alar wings
  [0, -12.8, 450, 752], [-7.6, -11, 380, 715], [7.6, -11, 519, 715],
  // mouth: corners, upper lip top, teeth top, teeth bottom, lower lip bottom, chin crease
  [-14.2, -23.4, 337, 797], [13.9, -23.2, 565, 795], [0, -17.6, 450, 782], [0, -20.6, 450, 800], [0, -25.3, 450, 840], [0, -28.6, 450, 878], [0, -31.5, 450, 905],
  [-8, -21, 385, 803], [8, -21, 515, 803], [-8, -25.2, 385, 832], [8, -25.2, 515, 831],
]

function solveLinear(matrix, rhs) {
  const n = rhs.length
  const m = matrix.map((row, i) => [...row, rhs[i]])
  for (let c = 0; c < n; c += 1) {
    let pivot = c
    for (let r = c + 1; r < n; r += 1) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r
    ;[m[c], m[pivot]] = [m[pivot], m[c]]
    const d = m[c][c] || 1e-12
    for (let r = 0; r < n; r += 1) {
      if (r === c) continue
      const k = m[r][c] / d
      if (k) for (let j = c; j <= n; j += 1) m[r][j] -= k * m[c][j]
    }
  }
  return m.map((row, i) => row[n] / (row[i] || 1e-12))
}

/**
 * Fits the reference photo's camera to the generated face: an affine camera (least squares over
 * the landmarks' 3D points) plus a thin-plate-spline correction so every landmark lands exactly.
 * pointOf(aDeg, bDeg) -> [x, y, z] on the generated face. Returns project([x, y, z]) -> [u, v] px.
 */
export function fitPhotoProjection(pointOf, landmarks = PHOTO_LANDMARKS, stiffness = 0.5) {
  const rows = landmarks.map(([a, b, u, v]) => ({ p: pointOf(a, b), u, v })).filter(row => row.p)
  const affine = [0, 1].map(axis => {
    const ata = Array.from({ length: 4 }, () => [0, 0, 0, 0]), atb = [0, 0, 0, 0]
    for (const row of rows) {
      const x = [row.p[0], row.p[1], row.p[2], 1]
      for (let i = 0; i < 4; i += 1) { atb[i] += x[i] * (axis ? row.v : row.u); for (let j = 0; j < 4; j += 1) ata[i][j] += x[i] * x[j] }
    }
    return solveLinear(ata, atb)
  })
  const flat = p => [affine[0][0] * p[0] + affine[0][1] * p[1] + affine[0][2] * p[2] + affine[0][3], affine[1][0] * p[0] + affine[1][1] * p[1] + affine[1][2] * p[2] + affine[1][3]]
  const base = rows.map(row => flat(row.p))
  const kernel = r2 => (r2 < 1e-9 ? 0 : 0.5 * r2 * Math.log(r2))
  const n = rows.length
  const system = Array.from({ length: n + 3 }, () => new Array(n + 3).fill(0))
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) system[i][j] = kernel((base[i][0] - base[j][0]) ** 2 + (base[i][1] - base[j][1]) ** 2) + (i === j ? stiffness : 0)
    system[i][n] = 1; system[i][n + 1] = base[i][0]; system[i][n + 2] = base[i][1]
    system[n][i] = 1; system[n + 1][i] = base[i][0]; system[n + 2][i] = base[i][1]
  }
  const residual = [0, 1].map(axis => rows.map((row, i) => (axis ? row.v : row.u) - base[i][axis]))
  const tps = residual.map(r => solveLinear(system, [...r, 0, 0, 0]))
  const project = p => {
    const q = flat(p)
    const out = [q[0], q[1]]
    for (let axis = 0; axis < 2; axis += 1) {
      const w = tps[axis]
      let sum = w[n] + w[n + 1] * q[0] + w[n + 2] * q[1]
      for (let i = 0; i < n; i += 1) sum += w[i] * kernel((q[0] - base[i][0]) ** 2 + (q[1] - base[i][1]) ** 2)
      out[axis] += sum
    }
    return out
  }
  return { project, affine, residuals: rows.map((row, i) => [Math.round(row.u - base[i][0]), Math.round(row.v - base[i][1])]) }
}

/** Minimal static GLB (positions, two UV sets, indices) for the Blender photo bake. */
export function writeBakeGlb(position, uv0, uv1, index) {
  const parts = [Float32Array.from(position), Float32Array.from(uv0), Float32Array.from(uv1), Uint32Array.from(index)].map(a => Buffer.from(a.buffer))
  const views = []
  let offset = 0
  for (const part of parts) { views.push({ buffer: 0, byteOffset: offset, byteLength: part.length }); offset += part.length }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < position.length; i += 1) { min[i % 3] = Math.min(min[i % 3], position[i]); max[i % 3] = Math.max(max[i % 3], position[i]) }
  const count = position.length / 3
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'FaceBake', mesh: 0 }],
    meshes: [{ name: 'FaceBake', primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_1: 2 }, indices: 3 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min, max }, { bufferView: 1, componentType: 5126, count, type: 'VEC2' },
      { bufferView: 2, componentType: 5126, count, type: 'VEC2' }, { bufferView: 3, componentType: 5125, count: index.length, type: 'SCALAR' },
    ],
    bufferViews: views, buffers: [{ byteLength: offset }],
  }))
  const jsonPad = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const bin = Buffer.concat(parts)
  const head = Buffer.alloc(20)
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + jsonPad.length + bin.length, 8)
  head.writeUInt32LE(jsonPad.length, 12); head.writeUInt32LE(0x4e4f534a, 16)
  const binHead = Buffer.alloc(8)
  binHead.writeUInt32LE(bin.length, 0); binHead.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([head, jsonPad, binHead, bin])
}

/**
 * Face features of the generated head in (a, b) degrees (for HEAD_SWAP's placement): where the
 * texture keeps the reference photo whole (eyes, lips) and the open mouth of her smile. "left" is her left (+a).
 */
export const FACE_FEATURES = {
  eyes: {
    left: { a: 14.05, half: 5.85, corner: 4.6, up: 3.0, down: 0.55 },
    right: { a: -14.1, half: 5.5, corner: 4.6, up: 3.0, down: 0.55 },
  },
  mouth: {
    corner: 14, cornerB: -23.3, upperTop: -17.6, teethTop: -20.7, teethBottom: -25.3, lowerBottom: -28.6, closed: -22.8,
    /** The open mouth of her resting smile, measured on the face map: inner edge of the upper lip and of
     *  the lower lip as [|a|, b] points, meeting at the corners. Inside it the teeth are their own layer. */
    open: {
      top: [[0, -20.15], [2, -20.30], [4, -20.62], [6, -21.12], [8, -21.70], [10, -22.32], [12, -22.90], [13.2, -23.30], [14.2, -23.65]],
      bottom: [[0, -24.38], [4, -24.44], [8, -24.58], [10, -24.58], [12, -24.42], [13.2, -24.12], [14.2, -23.65]],
    },
  },
}

/** Inner lip edges of the resting mouth: b (degrees) of the upper / lower edge at yaw a, and the corner yaw. */
/**
 * Static likeness corrections baked into her one fixed face: a slide (da, db, degrees) and a push dr
 * (metres, along the view ray; minus = back into the head) for the face skin at (a, b). Each vertex
 * keeps its UV, so the painted features move with the skin. The patch fades them out toward its rim.
 */
/** Linear lookup in a [[x, y], ...] table sorted by x; null past its ends. */
function lerpTable(table, x) {
  if (x < table[0][0] || x > table[table.length - 1][0]) return null
  for (let i = 1; i < table.length; i += 1) if (x <= table[i][0]) { const [x0, y0] = table[i - 1], [x1, y1] = table[i]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0 || 1) }
  return table[table.length - 1][1]
}

export function faceShape(s = FACE_PATCH.shape, ft = FACE_FEATURES) {
  const g = (da, db, sa, sb) => Math.exp(-0.5 * ((da / sa) ** 2 + (db / sb) ** 2))
  const m = ft.mouth
  return (a, b) => {
    const side = Math.sign(a) || 1
    // Wider smile: each mouth corner slides out and up. Cheek apples: high, round and full (a smiling cheek).
    const corner = g(Math.abs(a) - m.corner, b - m.cornerB, 5, 5)
    const cheek = g(Math.abs(a) - 17.5, b + 7, 8.0, 6.5)
    let da = side * s.smile[0] * corner, db = s.smile[1] * corner + s.cheekLift * cheek, dr = s.cheekFill * cheek
    // Nose: the tip sits back a little (shorter in profile), the tip and wings draw in toward the middle.
    const tip = g(a, b + 8.5, 3.2, 2.5)
    dr += s.noseTip * tip
    da -= a * s.noseNarrow * g(a, b + 9.5, 9, 3.5)
    // Upper lip & lower lip forward (profile: a fuller lip line under the nose and natural lower lip support)
    // and lighter nostril wings (set back).
    dr += s.lipForward * g(a, b + 18.8, 8, 2.2) + s.philtrumForward * g(a, b + 14.8, 5, 2) - s.wingsBack * (g(a - 6.5, b + 10.5, 2.5, 2) + g(a + 6.5, b + 10.5, 2.5, 2))
    dr += (s.lowerLipForward ?? 0) * g(a, b + 26.0, 11.0, 2.5)
    // Chin (profile): the chin front comes forward, its underside tucks back toward the head centre
    // (a shorter, rounder chin; along the view ray, so up and back under the jaw).
    dr += s.chinForward * g(a, b + 34, 5.5, 3.5) - s.chinTuck * g(a, b + 40.2, 9.5, 3.5)
    // Lower jaw taper (front): gently narrows the lower jaw corners toward the chin.
    dr -= (s.jawNarrow ?? 0) * (g(a - 19, b + 35, 6.5, 5.5) + g(a + 19, b + 35, 6.5, 5.5))
    // Eyes: the eye and its lids scale up about the pupil (a more open, larger eye; the painted eye scales with it).
    for (const eye of Object.values(ft.eyes)) {
      // Tear trough filled (a smooth smiling lower lid, no bag groove).
      dr += s.troughFill * g(a - eye.a + Math.sign(eye.a) * 0.8, b - 2.2, 4.5, 1.1)
      // Fill the tiny concave pit above the inner eye corner that casts a dark dot in 3/4 view.
      dr += (s.innerSocketFill ?? 0) * g(a - Math.sign(eye.a) * 10.0, b - 6.9, 1.8, 1.2)
      const w = g(a - eye.a, b - 5.9, 6.5, 3.6)
      da += (a - eye.a) * s.eyeOpen[0] * w
      db += (b - 5.9) * s.eyeOpen[1] * w
    }
    // Inner brow ends lift (a straighter brow, less of an upward arch); never below the upper lid.
    db += s.browInner * g(Math.abs(a) - 5.5, b - 10, 4.5, 2.8) * smoothstep(7, 10, b)
    // Upper lip thinner: the lip's top edge slides down toward the opening, the opening edge itself stays
    // put (so the lip walls and teeth do not move) and the nose bottom stays put (moving it tears).
    const top = lerpTable(m.open.top, Math.abs(a))
    if (top !== null && b > top) db -= s.upperLip * g(a, 0, 12, 1e9) * smoothstep(top, top + 2.4, b) * (1 - smoothstep(-17, -14.5, b))
    // Lower lip sleeker: the lip's outer bottom edge slides gently up toward the opening while open.bottom stays put.
    const bot = lerpTable(m.open.bottom, Math.abs(a))
    if (bot !== null && b < bot) db += (s.lowerLipSlim ?? 0) * g(a, 0, 7.5, 1e9) * smoothstep(bot, bot - 2.2, b) * (1 - smoothstep(-29.2, -32.0, b))
    // Brows: the band sits a little lower and flatter (less arch toward the outer ends), never pulling the lids.
    const band = Math.exp(-0.5 * ((b - 12) / 2.8) ** 2) * (b < 12 ? smoothstep(8.8, 11.2, b) : 1) * g(Math.abs(a) - 15, 0, 14, 1)
    db += band * (s.browDrop + s.browFlatten * Math.max(0, 1 - Math.abs(Math.abs(a) - 17) / 9))
    return [da, db, dr]
  }
}

export function mouthOpening(ft = FACE_FEATURES) {
  const along = table => a => {
    const x = Math.abs(a)
    for (let k = 0; k + 1 < table.length; k += 1) {
      if (x <= table[k + 1][0]) return table[k][1] + (table[k + 1][1] - table[k][1]) * Math.max(0, (x - table[k][0]) / (table[k + 1][0] - table[k][0]))
    }
    return table[table.length - 1][1]
  }
  const top = along(ft.mouth.open.top), bottom = along(ft.mouth.open.bottom)
  const cornerA = ft.mouth.open.top[ft.mouth.open.top.length - 1][0]
  return { top, bottom, cornerA, inside: (a, b, margin = 0) => Math.abs(a) < cornerA - margin && b < top(a) - margin && b > bottom(a) + margin }
}
// --- the stage -------------------------------------------------------------------
const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

export const FACE_PATCH = {
  /** Patch limits in degrees (a = left/right, b = up/down) and the raster used for its outline. */
  aLimit: 50, bBottom: -57, bTop: 46, pxPerDeg: 4, span: [-72, 72, -72, 62],
  /** Distance inside the old visible skin (deg): rim starts at `rim`, pure old skin until `seat`, pure new face from `free`. */
  rim: 0.6, seat: 2, free: 13,
  /** Colour fades from old skin (at `colorSeat`) to the new face (at `colorFree`). */
  colorSeat: 2.5, colorFree: 10,
  /** Grid step (deg), rim lift over the old skin and how far covered old skin is pushed in (m). */
  step: 1.25, fine: 0.5, lift: 0.0004, sink: 0.005,
  /** Old skin triangles are dropped once every corner is this deep (deg) inside the patch. */
  cut: 2.6,
  /** Teeth layer (degrees unless noted): grid step, how far it runs past the opening (sides, above, below),
   *  how far inside the lip edge its colour is taken from, where it comes back up under the skin
   *  (above / sides and below, as [start, end] distances from the opening), how deep under the skin (m), the
   *  height of the dark line over the lower lip, how far the lips' inner wall runs back (m), the width of the
   *  band next to the opening where the lips roll in, by how much (m), and how far behind them the teeth sit (m). */
  teeth: { step: 0.5, side: 3.2, above: 3.2, below: 6.2, inset: 0.12, seal: [1.2, 3], sealBelow: [3.4, 5.6], under: 0.0012, shade: 0.24, lip: 0.0050, rollIn: 2.2, roll: 0.0012, behind: 0.0022, cornerTaper: 0.22 },
  /** Smoothing of the skin round each mouth corner: radius (deg), strength per pass, passes. */
  cornerSmooth: { reach: 2.8, amount: 0.5, passes: 4 },
  /** Likeness corrections (see faceShape): mouth-corner slide [out, up] (deg), cheek lift (deg) and fill (m),
   *  nose tip push (m), nose narrowing (share of a), eye scale-up [wide, tall] (share), inner brow lift (deg),
   *  upper lip thinning and lower lip slimming (deg), brow drop and extra drop at the arch (deg, minus = down),
   *  chin front forward and chin underside tuck, upper lip / lower lip / philtrum forward, nostril wings back,
   *  jaw narrow, tear trough fill, inner eye socket fill (m). */
  shape: { smile: [0, 0], cheekLift: 0, cheekFill: 0.0020, noseTip: -0.0030, noseNarrow: 0.02, eyeOpen: [0.16, 0.03], browInner: 0.45, upperLip: 0.65, lowerLipSlim: 0.72, browDrop: 0.05, browFlatten: -0.35, chinForward: 0.0050, chinTuck: 0.0072, lipForward: 0.0005, lowerLipForward: 0.0044, philtrumForward: 0.0018, wingsBack: 0.0012, jawNarrow: 0.0032, troughFill: 0.0012, innerSocketFill: 0.0018 },
  /** Colour of the dark inside of the mouth (sRGB). */
  mouthDark: [70, 30, 30],
  textureSize: 2048,
  /** Share of the old skin tone the new face takes (0 = generated colours, 1 = her old tone). */
  toneMatch: 0.85,
  /** Reference photo layer: facing range (normal . camera) it fades in over, lower limit (deg), how far the
   *  skin tone target moves from her old skin to the photo, the photo's share of the broad colour (the rest is the
   *  evenly lit generated albedo) and the blur radius (px) that separates broad colour from detail. */
  photoFacing: [0.3, 0.62], photoBottom: [-40, -33], photoTone: 0.5, photoLow: 0.35, photoDetailRadius: 14,
}

/** UV islands (index connectivity) of a mesh: island id per vertex. */
function uvIslands(vertexCount, index) {
  const parent = Int32Array.from({ length: vertexCount }, (_, i) => i)
  const find = x => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x }
  for (let t = 0; t < index.length; t += 3) {
    const a = find(index[t])
    parent[find(index[t + 1])] = a
    parent[find(index[t + 2])] = a
  }
  return Int32Array.from({ length: vertexCount }, (_, i) => find(i))
}

/** Position-welded connected components: component id per vertex. */
function components(position, index) {
  const count = position.length / 3
  const first = new Map(), rep = new Int32Array(count)
  for (let i = 0; i < count; i += 1) {
    const key = `${position[i * 3].toFixed(5)},${position[i * 3 + 1].toFixed(5)},${position[i * 3 + 2].toFixed(5)}`
    if (!first.has(key)) first.set(key, i)
    rep[i] = first.get(key)
  }
  const parent = Int32Array.from({ length: count }, (_, i) => i)
  const find = x => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x }
  for (let t = 0; t < index.length; t += 3) {
    const a = find(rep[index[t]])
    parent[find(rep[index[t + 1]])] = a
    parent[find(rep[index[t + 2]])] = a
  }
  return Int32Array.from({ length: count }, (_, i) => find(rep[i]))
}

const SKIN = 1, SHELL = 2, EYE = 3, MOUTH = 4, HOOP = 5

/** Classifies every old Head vertex: face / neck skin, hair shell, eyeball, mouth interior, hoop. */
export function classifyOldHead(position, uv, index) {
  const count = position.length / 3
  const comp = components(position, index)
  const island = uvIslands(count, index)
  let nose = 0
  for (let i = 1; i < count; i += 1) if (position[i * 3 + 2] > position[nose * 3 + 2]) nose = i
  const box = new Map()
  for (let i = 0; i < count; i += 1) {
    for (const [map, id] of [[box, `c${comp[i]}`], [box, `i${island[i]}`]]) {
      let b = map.get(id)
      if (!b) map.set(id, b = { min: [9, 9, 9], max: [-9, -9, -9], uvMin: [9, 9], uvMax: [-9, -9], n: 0 })
      b.n += 1
      for (let k = 0; k < 3; k += 1) { b.min[k] = Math.min(b.min[k], position[i * 3 + k]); b.max[k] = Math.max(b.max[k], position[i * 3 + k]) }
      for (let k = 0; k < 2; k += 1) { b.uvMin[k] = Math.min(b.uvMin[k], uv[i * 2 + k]); b.uvMax[k] = Math.max(b.uvMax[k], uv[i * 2 + k]) }
    }
  }
  const kind = new Uint8Array(count)
  for (let i = 0; i < count; i += 1) {
    const c = box.get(`c${comp[i]}`), u = box.get(`i${island[i]}`)
    if (comp[i] !== comp[nose]) {
      // Separate shells: eyeballs sit in the sockets, hoops hang beside the jaw.
      kind[i] = Math.abs((c.min[0] + c.max[0]) / 2) < 0.05 && c.min[2] > 0.02 ? EYE : HOOP
    } else if (island[i] === island[nose]) kind[i] = SKIN
    else if (u.uvMax[0] < 0.26 && u.uvMin[1] > 0.58) kind[i] = MOUTH
    else kind[i] = SHELL
  }
  return kind
}

/** Two-pass chamfer distance (in pixels) to the nearest zero pixel of `inside`. */
function distanceInside(inside, width, height) {
  const d = new Float32Array(width * height)
  const big = 1e6
  for (let i = 0; i < d.length; i += 1) d[i] = inside[i] ? big : 0
  const pass = (x, y, dx, dy, cost) => {
    const nx = x + dx, ny = y + dy
    const v = nx < 0 || ny < 0 || nx >= width || ny >= height ? cost : d[ny * width + nx] + cost
    if (v < d[y * width + x]) d[y * width + x] = v
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!d[y * width + x]) continue
    pass(x, y, -1, 0, 1); pass(x, y, 0, -1, 1); pass(x, y, -1, -1, 1.4142); pass(x, y, 1, -1, 1.4142)
  }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) {
    if (!d[y * width + x]) continue
    pass(x, y, 1, 0, 1); pass(x, y, 0, 1, 1); pass(x, y, 1, 1, 1.4142); pass(x, y, -1, 1, 1.4142)
  }
  return d
}

function median(values) {
  const sorted = Float64Array.from(values).sort()
  return sorted[sorted.length >> 1] ?? 0
}

/**
 * Head swap. `glb` is Lady Luck being built ({ json, bin }), `replaced` the build's
 * bufferView -> bytes map (new bufferViews are added to both), `headColor` her final
 * old head colour image ({ data, width, height } RGBA), `decode` / `encode` the build's
 * image helpers. `finish` ({ color, normal?, orm? } as WebP bytes, or null) replaces the composed face
 * texture with finished maps made from it offline (scripts/blender/lady-luck-face-delight.py; the
 * composed one is what `debug` dumps as face_color). Returns stats for the build log.
 */
export async function applyHeadSwap({ glb, replaced, headFile, headColor, decode, encode, photo = null, debug = null, finish = null, cfg = FACE_PATCH }) {
  const json = glb.json
  const center = [
    HEAD_SWAP.center[0] + (HEAD_SWAP.measured.midX - HEAD_SWAP.raw.midX) * HEAD_SWAP.scale,
    HEAD_SWAP.center[1] + (HEAD_SWAP.measured.eyeY - HEAD_SWAP.raw.eyeY) * HEAD_SWAP.scale,
    HEAD_SWAP.center[2] + (HEAD_SWAP.measured.eyeZ - HEAD_SWAP.raw.eyeZ) * HEAD_SWAP.scale,
  ]
  const meshIndex = name => json.meshes.findIndex(mesh => mesh.name === name)
  const headPrim = json.meshes[meshIndex('Head')].primitives[0]
  const oldPos = accessorArray(glb, headPrim.attributes.POSITION)
  const oldUv = accessorArray(glb, headPrim.attributes.TEXCOORD_0)
  const oldIndex = accessorArray(glb, headPrim.indices)
  const oldJoints = accessorArray(glb, headPrim.attributes.JOINTS_0)
  const oldWeights = accessorArray(glb, headPrim.attributes.WEIGHTS_0)
  const oldCount = oldPos.length / 3
  const kind = classifyOldHead(oldPos, oldUv, oldIndex)

  const generated = readGeneratedHead(headFile)
  const newPos = placeGeneratedHead(generated.position)
  const newColor = await decode(generated.colorBytes)

  const outer = buildRayLookup(oldPos, oldIndex, center, i => kind[i] !== SKIN && kind[i] !== SHELL)
  const skinOnly = buildRayLookup(oldPos, oldIndex, center, i => kind[i] !== SKIN)
  // The generated file also holds a grey display stand under the neck: never part of her.
  const standUv = [0, 0], standRgb = [0, 0, 0, 0]
  const isStand = vertex => {
    if (generated.position[vertex * 3 + 1] < HEAD_SWAP.standBelow) return true
    if (generated.position[vertex * 3 + 1] > HEAD_SWAP.standBelow + 0.3) return false
    sampleImage(newColor, generated.uv[vertex * 2], generated.uv[vertex * 2 + 1], standRgb)
    return Math.max(standRgb[0], standRgb[1], standRgb[2]) - Math.min(standRgb[0], standRgb[1], standRgb[2]) < 14
  }
  const fresh = buildRayLookup(newPos, generated.index, center, (i0, i1, i2) => isStand(i0) && isStand(i1) && isStand(i2))

  // 1. Outline: where her old face skin is what you see (not hair shell), inside the limits.
  const ppd = cfg.pxPerDeg
  const [a0, a1, b0, b1] = cfg.span
  const mw = (a1 - a0) * ppd, mh = (b1 - b0) * ppd
  const visible = new Uint8Array(mw * mh)
  for (let y = 0; y < mh; y += 1) for (let x = 0; x < mw; x += 1) {
    const a = a0 + (x + 0.5) / ppd, b = b1 - (y + 0.5) / ppd
    if (Math.abs(a) > cfg.aLimit || b < cfg.bBottom || b > cfg.bTop) continue
    const hit = outer.cast(a * DEG, b * DEG)
    // Holes (eye sockets, lips) count as face; hair shell does not.
    visible[y * mw + x] = !hit || kind[oldIndex[hit.tri]] === SKIN ? 1 : 0
  }
  // Drop "visible" pixels connected to the raster edge through misses (outside the head).
  const distPx = distanceInside(visible, mw, mh)
  const inside = (a, b) => {
    const x = Math.max(0, Math.min(mw - 1.001, (a - a0) * ppd - 0.5)), y = Math.max(0, Math.min(mh - 1.001, (b1 - b) * ppd - 0.5))
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * mw + x0
    return ((distPx[i] * (1 - fx) + distPx[i + 1] * fx) * (1 - fy) + (distPx[i + mw] * (1 - fx) + distPx[i + mw + 1] * fx) * fy) / ppd
  }

  // 2. Grid vertices (finer over the eyes and the mouth, where the face has to move).
  const half = []
  for (let a = 0; a < cfg.aLimit - 0.3; a += a >= 4 && a < 24 ? cfg.fine : cfg.step) half.push(a)
  half.push(cfg.aLimit)
  const colA = [...half.slice(1).reverse().map(a => -a), ...half]
  const rowB = []
  for (let b = cfg.bTop; b > cfg.bBottom + 0.3; b -= (b <= 10.5 && b > 1) ? cfg.fine * 0.9 : (b <= -16 && b > -30) ? cfg.fine * 1.2 : cfg.step) rowB.push(b)
  rowB.push(cfg.bBottom)
  const cols = colA.length, rows = rowB.length
  // The mouth opening: in each column the rows nearest the two lip edges are moved onto them, and
  // the rows in between get no vertex (the teeth layer, built further down, shows through).
  const opening = mouthOpening()
  const shape = faceShape(cfg.shape)
  const edgeRow = colA.map(a => {
    if (Math.abs(a) >= opening.cornerA) return null
    const nearest = b => { let best = 0; for (let r = 1; r < rows; r += 1) if (Math.abs(rowB[r] - b) < Math.abs(rowB[best] - b)) best = r; return best }
    const up = nearest(opening.top(a)), low = Math.max(up + 1, nearest(opening.bottom(a)))
    return { up, low }
  })
  const rowAngle = (r, c) => {
    const edge = edgeRow[c]
    return edge && r === edge.up ? opening.top(colA[c]) : edge && r === edge.low ? opening.bottom(colA[c]) : rowB[r]
  }
  const pad = 1.5
  const uOf = a => (a + cfg.aLimit + pad) / (2 * cfg.aLimit + 2 * pad), vOf = b => (cfg.bTop + pad - b) / (cfg.bTop - cfg.bBottom + 2 * pad)
  const vertexOf = new Int32Array(cols * rows).fill(-1)
  /** Depth of the generated lip surface a little outside the opening's edge (the lip crest) at yaw a. */
  const lipCrest = (a, upper) => {
    const ca = Math.max(-opening.cornerA, Math.min(opening.cornerA, a))
    const hit = fresh.cast(a * DEG, (upper ? opening.top(ca) + cfg.teeth.rollIn : opening.bottom(ca) - cfg.teeth.rollIn) * DEG)
    return hit ? hit.t : -1
  }
  const position = [], uv = [], joints = [], weights = [], depthIn = [], angle = [], freshPoint = []
  const headJoint = json.skins[0].joints.findIndex(node => json.nodes[node].name === 'Bip01 Head')
  /** Point of the generated face along (a, b) degrees, or null. */
  const pointOf = (a, b) => {
    const hit = fresh.cast(a * DEG, b * DEG)
    return hit ? [center[0] + Math.tan(a * DEG) * hit.t, center[1] + Math.tan(b * DEG) * hit.t, center[2] + hit.t] : null
  }
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    const a = colA[c], b = rowAngle(r, c)
    if (edgeRow[c] && r > edgeRow[c].up && r < edgeRow[c].low) continue
    const e = inside(a, b)
    if (e < cfg.rim) continue
    const dx = Math.tan(a * DEG), dy = Math.tan(b * DEG)
    const oldHit = skinOnly.cast(a * DEG, b * DEG)
    let tOld = oldHit ? oldHit.t : -1
    const jw = new Map()
    if (oldHit) {
      const corners = [[oldIndex[oldHit.tri], 1 - oldHit.u - oldHit.v], [oldIndex[oldHit.tri + 1], oldHit.u], [oldIndex[oldHit.tri + 2], oldHit.v]]
      for (const [vi, share] of corners) {
        for (let k = 0; k < 4; k += 1) {
          const w = oldWeights[vi * 4 + k] * share
          if (w > 0) jw.set(oldJoints[vi * 4 + k], (jw.get(oldJoints[vi * 4 + k]) ?? 0) + w)
        }
      }
    } else jw.set(headJoint, 1)
    const newHit = fresh.cast(a * DEG, b * DEG)
    let tNew = newHit ? newHit.t : -1
    if (tNew > 0 && Math.abs(a) < opening.cornerA + cfg.teeth.rollIn) {
      // Near the mouth opening the lips end in a gentle roll (the generated head dives into a deep
      // wall and corner pockets there): never deeper than a little behind the lip crest next to it.
      const upper = b >= (opening.top(a) + opening.bottom(a)) / 2
      const d = upper ? b - opening.top(a) : opening.bottom(a) - b
      if (d > -0.3 && d < cfg.teeth.rollIn) {
        const crest = lipCrest(a, upper)
        if (crest > 0) tNew = Math.max(tNew, crest - cfg.teeth.roll * (1 - Math.max(0, d) / cfg.teeth.rollIn) ** 2)
      }
    }
    const wOld = tNew < 0 ? 1 : tOld < 0 ? 0 : 1 - smoothstep(cfg.seat, cfg.free, e)
    if (tNew < 0 && tOld < 0) continue
    const t = (tNew < 0 ? tOld : tNew) * (1 - wOld) + (tOld < 0 ? tNew : tOld) * wOld + (cfg.lift * wOld) / Math.hypot(dx, dy, 1)
    vertexOf[r * cols + c] = position.length / 3
    // Likeness corrections: slide along the face (fading out toward the rim).
    const [sa, sb, sr] = shape(a, b).map(v => v * smoothstep(cfg.seat, cfg.free, e))
    const ex = Math.tan((a + sa) * DEG), ey = Math.tan((b + sb) * DEG)
    let tr = t + sr / Math.hypot(ex, ey, 1)
    // Slide along the surface: keep the vertex's own offset from the generated surface (lip roll, seat)
    // at its new angle, so slid skin never sinks behind the teeth pouch or pokes out of the face.
    if (Math.abs(sa) + Math.abs(sb) > 1e-4) {
      // (cast reuses its result object: read each depth before the next cast)
      const from = fresh.cast(a * DEG, b * DEG)?.t, to = fresh.cast((a + sa) * DEG, (b + sb) * DEG)?.t
      if (from !== undefined && to !== undefined) tr += to - from
    }
    position.push(center[0] + ex * tr, center[1] + ey * tr, center[2] + tr)
    const tp = tNew < 0 ? t : tNew
    freshPoint.push(center[0] + dx * tp, center[1] + dy * tp, center[2] + tp)
    uv.push(uOf(a), vOf(b))
    angle.push(a, b)
    const top = [...jw.entries()].sort((p, q) => q[1] - p[1]).slice(0, 4)
    const sum = top.reduce((s, [, w]) => s + w, 0)
    for (let k = 0; k < 4; k += 1) { joints.push(top[k] ? top[k][0] : 0); weights.push(top[k] ? top[k][1] / sum : 0) }
    depthIn.push(e)
  }
  const index = []
  for (let r = 0; r + 1 < rows; r += 1) for (let c = 0; c + 1 < cols; c += 1) {
    const p = vertexOf[r * cols + c], q = vertexOf[r * cols + c + 1], s = vertexOf[(r + 1) * cols + c], t = vertexOf[(r + 1) * cols + c + 1]
    if (p < 0 || q < 0 || s < 0 || t < 0) {
      // Next to the mouth opening or the rim: keep the one triangle whose corners all exist.
      const have = [p, s, t, q].filter(v => v >= 0)
      if (have.length === 3) { if (p < 0) index.push(s, t, q); else if (s < 0) index.push(p, t, q); else if (t < 0) index.push(p, s, q); else index.push(p, s, t) }
      continue
    }
    // Split along the shorter diagonal (cleaner silhouette on the nose and lips).
    const d1 = Math.hypot(position[p * 3] - position[t * 3], position[p * 3 + 1] - position[t * 3 + 1], position[p * 3 + 2] - position[t * 3 + 2])
    const d2 = Math.hypot(position[q * 3] - position[s * 3], position[q * 3 + 1] - position[s * 3 + 1], position[q * 3 + 2] - position[s * 3 + 2])
    if (d1 <= d2) index.push(p, s, t, p, t, q)
    else index.push(p, s, q, q, s, t)
  }
  // 2a0. Mouth corners: the grid's rows and columns meet the opening's edges at uneven depths there,
  //      which shows as a jagged step in a close 3/4 view. A few passes of smoothing on the skin round
  //      each corner (edge vertices only along the edge) give a clean crease. Runs before the lip walls.
  {
    const near = v => {
      const a = Math.abs(angle[v * 2]), b = angle[v * 2 + 1]
      return Math.max(0, 1 - Math.hypot((a - opening.cornerA) / cfg.cornerSmooth.reach, (b - opening.top(opening.cornerA)) / cfg.cornerSmooth.reach))
    }
    const links = new Map(), edgeCount = new Map()
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k += 1) {
      const v0 = index[t + k], v1 = index[t + (k + 1) % 3], key = Math.min(v0, v1) * 65536 + Math.max(v0, v1)
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1)
    }
    const onEdge = new Set()
    for (const [key, n] of edgeCount) if (n === 1) { onEdge.add(Math.floor(key / 65536)); onEdge.add(key % 65536) }
    for (const [key, n] of edgeCount) {
      const v0 = Math.floor(key / 65536), v1 = key % 65536
      if (!(near(v0) > 0 || near(v1) > 0)) continue
      // Edge vertices only follow their neighbours along the edge.
      for (const [p, q] of [[v0, v1], [v1, v0]]) if (!onEdge.has(p) || (onEdge.has(q) && n === 1)) {
        if (!links.has(p)) links.set(p, [])
        links.get(p).push(q)
      }
    }
    for (let pass = 0; pass < cfg.cornerSmooth.passes; pass += 1) {
      const next = new Map()
      for (const [v, ns] of links) {
        const w = cfg.cornerSmooth.amount * smoothstep(0, 0.5, near(v))
        if (w <= 0) continue
        const avg = [0, 1, 2].map(k => ns.reduce((sum, q) => sum + position[q * 3 + k], 0) / ns.length)
        next.set(v, avg.map((m, k) => position[v * 3 + k] * (1 - w) + m * w))
      }
      for (const [v, p] of next) for (let k = 0; k < 3; k += 1) position[v * 3 + k] = p[k]
    }
  }
  // 2a0b. Inner orbital sockets: smooth the tiny concave crease bump at (±10.8, 7.2) (causes a dark dot
  //       in 3/4 view). Interior vertices only so boundary / eyelid edges never move.
  {
    const reach = 2.0, amount = 0.45, passes = 3
    const near = v => {
      const a = Math.abs(angle[v * 2]), b = angle[v * 2 + 1]
      return Math.max(0, 1 - Math.hypot((a - 10.8) / reach, (b - 7.2) / reach))
    }
    const links = new Map(), edgeCount = new Map()
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k += 1) {
      const v0 = index[t + k], v1 = index[t + (k + 1) % 3], key = Math.min(v0, v1) * 65536 + Math.max(v0, v1)
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1)
    }
    const onEdge = new Set()
    for (const [key, n] of edgeCount) if (n === 1) { onEdge.add(Math.floor(key / 65536)); onEdge.add(key % 65536) }
    for (const [key] of edgeCount) {
      const v0 = Math.floor(key / 65536), v1 = key % 65536
      if (!(near(v0) > 0 || near(v1) > 0)) continue
      for (const [p, q] of [[v0, v1], [v1, v0]]) if (!onEdge.has(p) && near(p) > 0) {
        if (!links.has(p)) links.set(p, [])
        links.get(p).push(q)
      }
    }
    for (let pass = 0; pass < passes; pass += 1) {
      const next = new Map()
      for (const [v, ns] of links) {
        const w = amount * smoothstep(0, 0.5, near(v))
        if (w <= 0) continue
        const avg = [0, 1, 2].map(k => ns.reduce((sum, q) => sum + position[q * 3 + k], 0) / ns.length)
        next.set(v, avg.map((m, k) => position[v * 3 + k] * (1 - w) + m * w))
      }
      for (const [v, p] of next) for (let k = 0; k < 3; k += 1) position[v * 3 + k] = p[k]
    }
  }
  // 2a0c. Lip cushion smooth: because open.top / open.bottom sit over the raw head's old mouth cavity
  //       edge, smooth the upper & lower lip roll bands (edge vertices only along the opening edge) so
  //       the lips form a continuous pillowy cushion with zero horizontal groove or corner spikes.
  {
    const passes = 5, amount = 0.55
    const lipWeight = v => {
      const a = angle[v * 2], b = angle[v * 2 + 1]
      const aa = Math.abs(a)
      if (aa > opening.cornerA + 1.5) return 0
      const ca = Math.min(aa, opening.cornerA)
      const top = opening.top(ca), bot = opening.bottom(ca)
      const wX = 1 - smoothstep(opening.cornerA - 0.5, opening.cornerA + 1.5, aa)
      if (b >= (top + bot) / 2) {
        const d = b - top
        return d >= -0.25 && d < 2.2 ? wX * (1 - smoothstep(0.6, 2.2, Math.max(0, d))) : 0
      }
      const d = bot - b
      return d >= -0.25 && d < 2.8 ? wX * (1 - smoothstep(0.9, 2.8, Math.max(0, d))) : 0
    }
    const links = new Map(), edgeCount = new Map()
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k += 1) {
      const v0 = index[t + k], v1 = index[t + (k + 1) % 3], key = Math.min(v0, v1) * 65536 + Math.max(v0, v1)
      edgeCount.set(key, (edgeCount.get(key) ?? 0) + 1)
    }
    const onEdge = new Set()
    for (const [key, n] of edgeCount) if (n === 1) { onEdge.add(Math.floor(key / 65536)); onEdge.add(key % 65536) }
    for (const [key, n] of edgeCount) {
      const v0 = Math.floor(key / 65536), v1 = key % 65536
      if (!(lipWeight(v0) > 0 || lipWeight(v1) > 0)) continue
      for (const [p, q] of [[v0, v1], [v1, v0]]) if (lipWeight(p) > 0 && (!onEdge.has(p) || (onEdge.has(q) && n === 1))) {
        if (!links.has(p)) links.set(p, [])
        links.get(p).push(q)
      }
    }
    for (let pass = 0; pass < passes; pass += 1) {
      const next = new Map()
      for (const [v, ns] of links) {
        const w = amount * lipWeight(v)
        if (w <= 0) continue
        const avg = [0, 1, 2].map(k => ns.reduce((sum, q) => sum + position[q * 3 + k], 0) / ns.length)
        next.set(v, avg.map((m, k) => position[v * 3 + k] * (1 - w) + m * w))
      }
      for (const [v, p] of next) for (let k = 0; k < 3; k += 1) position[v * 3 + k] = p[k]
    }
  }
  // 2a. Lip thickness: the edge of the mouth opening turns inward as a short wall (the inside of the
  //      lips), so a look into the mouth from above or the side meets lip, not a gap. The wall is lit
  //      like the lip front it hangs from (its own normals face up / down into the dark and read as a
  //      dark outline over the teeth).
  const wallOf = new Map()
  const innerWall = new Set()
  {
    const edges = new Map()
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k += 1) {
      const v0 = index[t + k], v1 = index[t + (k + 1) % 3]
      const key = v0 < v1 ? v0 * 65536 + v1 : v1 * 65536 + v0
      const entry = edges.get(key)
      if (entry) entry.n += 1
      else edges.set(key, { n: 1, v0, v1 })
    }
    const nearMouth = v => Math.abs(angle[v * 2]) < opening.cornerA + 2 && angle[v * 2 + 1] < opening.top(4) + 2 && angle[v * 2 + 1] > opening.bottom(0) - 2
    const inner = new Map()
    const innerOf = v => {
      if (inner.has(v)) return inner.get(v)
      const id = position.length / 3
      const a = angle[v * 2], b = angle[v * 2 + 1]
      // Straight back into the head (so it is edge-on from the front), leaning a hair into the opening.
      const lean = cfg.teeth.lip * 0.06
      const mid = (opening.top(a) + opening.bottom(a)) / 2
      // Shallower toward the corners, where the lips meet (a full-depth wall there shows as a step in 3/4).
      const depth = cfg.teeth.lip * (1 - cfg.teeth.cornerTaper * smoothstep(opening.cornerA - 2.5, opening.cornerA, Math.abs(a)))
      const leanY = b > mid ? -lean : -lean * 0.4
      position.push(position[v * 3] - Math.sign(a) * lean * Math.min(1, Math.abs(a) / opening.cornerA) ** 3, position[v * 3 + 1] + leanY, position[v * 3 + 2] - depth)
      freshPoint.push(freshPoint[v * 3], freshPoint[v * 3 + 1], freshPoint[v * 3 + 2])
      // Colour of the lip edge (on the lower lip, sample the shaded wet inner_lo lip strip, never teeth).
      const out = b > mid ? 0.35 : -0.18
      uv.push(uOf(a), vOf(b + out))
      angle.push(a, b)
      for (let k = 0; k < 4; k += 1) { joints.push(joints[v * 4 + k]); weights.push(weights[v * 4 + k]) }
      depthIn.push(depthIn[v])
      wallOf.set(id, v)
      innerWall.add(id)
      inner.set(v, id)
      return id
    }
    const front = new Map()
    const frontOf = v => {
      if (front.has(v)) return front.get(v)
      const id = position.length / 3
      const a = angle[v * 2], b = angle[v * 2 + 1]
      position.push(position[v * 3], position[v * 3 + 1], position[v * 3 + 2])
      freshPoint.push(freshPoint[v * 3], freshPoint[v * 3 + 1], freshPoint[v * 3 + 2])
      const mid = (opening.top(a) + opening.bottom(a)) / 2
      uv.push(uOf(a), vOf(b + (b > mid ? 0.35 : -0.04)))
      angle.push(a, b)
      for (let k = 0; k < 4; k += 1) { joints.push(joints[v * 4 + k]); weights.push(weights[v * 4 + k]) }
      depthIn.push(depthIn[v])
      wallOf.set(id, v)
      front.set(v, id)
      return id
    }
    for (const { n, v0, v1 } of edges.values()) {
      if (n !== 1 || !nearMouth(v0) || !nearMouth(v1)) continue
      const f0 = frontOf(v0), f1 = frontOf(v1), i0 = innerOf(v0), i1 = innerOf(v1)
      index.push(f1, f0, i0, f1, i0, i1)
    }
  }

  // 2b. Teeth layer: a pouch behind the lips. Inside the opening it is the generated teeth surface;
  //      past the lip edges it runs on at teeth depth (showing the dark of the mouth when the lips
  //      part further) and then comes up to just under the skin, so nothing shows through from the side.
  {
    const L = cfg.teeth
    const clampIn = (a, b) => {
      const ca = Math.max(-opening.cornerA + L.inset * 3, Math.min(opening.cornerA - L.inset * 3, a))
      const hi = opening.top(ca) - L.inset, lo = opening.bottom(ca) + L.inset
      return [ca, hi > lo ? Math.max(lo, Math.min(hi, b)) : (hi + lo) / 2]
    }
    const depthAt = (a, b) => { const hit = fresh.cast(a * DEG, b * DEG); return hit ? hit.t : -1 }
    const la = [], lb = []
    for (let a = -(opening.cornerA + L.side); a <= opening.cornerA + L.side + 1e-6; a += L.step) la.push(a)
    for (let b = opening.top(4) + L.above; b >= opening.bottom(0) - L.below - 1e-6; b -= L.step) lb.push(b)
    const base = position.length / 3
    for (let r = 0; r < lb.length; r += 1) for (let c = 0; c < la.length; c += 1) {
      const a = la[c], b = lb[r]
      const [ca, cb] = clampIn(a, b)
      // Teeth depth: a smooth arch behind both deformed lip edges (uses min of deformed upper/lower crests
      // so the teeth never intersect the inner lip walls, while lowerLipForward keeps both crests close in
      // depth so the upper lip never overhangs like a visor). Outside the opening, always stay behind skin.
      const topB = opening.top(ca), botB = opening.bottom(ca)
      const upRaw = lipCrest(ca, true), loRaw = lipCrest(ca, false)
      const upDr = shape(ca, topB + cfg.teeth.rollIn)[2] * smoothstep(cfg.seat, cfg.free, inside(ca, topB))
      const loDr = shape(ca, botB - cfg.teeth.rollIn)[2] * smoothstep(cfg.seat, cfg.free, inside(ca, botB))
      const upC = upRaw > 0 ? upRaw + upDr / Math.hypot(Math.tan(ca * DEG), Math.tan((topB + cfg.teeth.rollIn) * DEG), 1) : -1
      const loC = loRaw > 0 ? loRaw + loDr / Math.hypot(Math.tan(ca * DEG), Math.tan((botB - cfg.teeth.rollIn) * DEG), 1) : -1
      const crests = [upC, loC].filter(v => v > 0)
      const teeth = crests.length ? Math.min(...crests) - cfg.teeth.roll - L.behind : Infinity
      const skinDr = shape(a, b)[2] * smoothstep(cfg.seat, cfg.free, inside(a, b))
      const skinRaw = depthAt(a, b)
      const skin = skinRaw > 0 ? skinRaw + skinDr / Math.hypot(Math.tan(a * DEG), Math.tan(b * DEG), 1) : -1
      const out = Math.max(Math.abs(a) - opening.cornerA, b - opening.top(ca), opening.bottom(ca) - b)
      const reach = b < opening.bottom(ca) ? L.sealBelow : L.seal
      const seal = skin > 0 ? smoothstep(reach[0], reach[1], out) : 0
      let t = (Number.isFinite(teeth) ? teeth : skin) * (1 - seal) + (skin - L.under) * seal
      if (out > -0.15 && skin > 0) t = Math.min(t, skin - L.under)
      const dx = Math.tan(a * DEG), dy = Math.tan(b * DEG)
      position.push(center[0] + dx * t, center[1] + dy * t, center[2] + t)
      // Colour (and the photo bake) come from the clamped point: teeth inside, the dark edge outside.
      const tc = depthAt(ca, cb) > 0 ? depthAt(ca, cb) : t
      freshPoint.push(center[0] + Math.tan(ca * DEG) * tc, center[1] + Math.tan(cb * DEG) * tc, center[2] + tc)
      uv.push(uOf(ca), vOf(cb))
      angle.push(a, b)
      joints.push(headJoint, 0, 0, 0); weights.push(1, 0, 0, 0)
      depthIn.push(inside(a, b))
    }
    for (let r = 0; r + 1 < lb.length; r += 1) for (let c = 0; c + 1 < la.length; c += 1) {
      const p = base + r * la.length + c, q = p + 1, s2 = p + la.length, t2 = s2 + 1
      index.push(p, s2, t2, p, t2, q)
    }
  }
  const count = position.length / 3
  const computeNormals = pos => {
    const out = new Float32Array(count * 3)
    for (let t = 0; t < index.length; t += 3) {
      const i0 = index[t] * 3, i1 = index[t + 1] * 3, i2 = index[t + 2] * 3
      const e1 = [pos[i1] - pos[i0], pos[i1 + 1] - pos[i0 + 1], pos[i1 + 2] - pos[i0 + 2]]
      const e2 = [pos[i2] - pos[i0], pos[i2 + 1] - pos[i0 + 1], pos[i2 + 2] - pos[i0 + 2]]
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
      for (const i of [i0, i1, i2]) for (let k = 0; k < 3; k += 1) out[i + k] += n[k]
    }
    for (let i = 0; i < count; i += 1) {
      const l = Math.hypot(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]) || 1
      for (let k = 0; k < 3; k += 1) out[i * 3 + k] /= l
    }
    return out
  }
  const normal = computeNormals(position)
  const lowerWallShade = [0, -0.6, -0.8]
  for (const [id, v] of wallOf) {
    if (innerWall.has(id) && angle[id * 2 + 1] < (opening.top(angle[id * 2]) + opening.bottom(angle[id * 2])) / 2) {
      const nx = normal[v * 3] * 0.30 + lowerWallShade[0] * 0.70
      const ny = normal[v * 3 + 1] * 0.30 + lowerWallShade[1] * 0.70
      const nz = normal[v * 3 + 2] * 0.30 + lowerWallShade[2] * 0.70
      const l = Math.hypot(nx, ny, nz) || 1
      normal[id * 3] = nx / l; normal[id * 3 + 1] = ny / l; normal[id * 3 + 2] = nz / l
    } else {
      for (let k = 0; k < 3; k += 1) normal[id * 3 + k] = normal[v * 3 + k]
    }
  }

  // 2b. Reference photo: where each face vertex sits in the owner's front photo. The bake itself
  //     (photo -> face UV) is done in Blender from this file; see scripts/lady-luck-photo-bake.py.
  //     Export a clean, hole-free continuous grid (no mouth hole / lip wall / overlapping teeth UVs)
  //     so Blender bakes the reference photo across lips and teeth with zero seam loop.
  const photoFit = fitPhotoProjection(pointOf)
  if (photo?.exportGlb) {
    const bPos = [], bUv0 = [], bUv1 = [], bIdx = []
    const bVert = new Int32Array(cols * rows).fill(-1)
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
      const a = colA[c], b = rowB[r]
      const e = inside(a, b)
      if (e < cfg.rim) continue
      const p = pointOf(a, b)
      if (!p) continue
      bVert[r * cols + c] = bPos.length / 3
      bPos.push(p[0], p[1], p[2])
      bUv0.push(uOf(a), vOf(b))
      const [pu, pv] = photoFit.project(p)
      bUv1.push(pu / photo.width, pv / photo.height)
    }
    for (let r = 0; r + 1 < rows; r += 1) for (let c = 0; c + 1 < cols; c += 1) {
      const p = bVert[r * cols + c], q = bVert[r * cols + c + 1], s = bVert[(r + 1) * cols + c], t = bVert[(r + 1) * cols + c + 1]
      if (p >= 0 && q >= 0 && s >= 0 && t >= 0) bIdx.push(p, s, t, p, t, q)
    }
    photo.exportGlb(writeBakeGlb(bPos, bUv0, bUv1, bIdx))
  }

  // 3. Texture: the generated colours seen along each ray (and the baked reference photo where the
  //    face looks at the camera), toned toward her skin, fading to the old skin at the rim.
  const size = cfg.textureSize
  const texture = { data: Buffer.alloc(size * size * 4), width: size, height: size }
  const aOf = x => ((x + 0.5) / size) * (2 * cfg.aLimit + 2 * pad) - cfg.aLimit - pad
  const bOf = y => cfg.bTop + pad - ((y + 0.5) / size) * (cfg.bTop - cfg.bBottom + 2 * pad)
  const fresco = new Float32Array(size * size * 3), had = new Uint8Array(size * size), old = new Float32Array(size * size * 3), hadOld = new Uint8Array(size * size)
  const depth = new Float32Array(size * size), deep = new Float32Array(size * size)
  const rgba = [0, 0, 0, 0], q = [0, 0]
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const a = aOf(x) * DEG, b = bOf(y) * DEG, i = y * size + x
    deep[i] = inside(aOf(x), bOf(y))
    const hit = fresh.cast(a, b)
    if (hit) {
      hitUv(hit, generated.uv, generated.index, q); sampleImage(newColor, q[0], q[1], rgba)
      fresco[i * 3] = rgba[0]; fresco[i * 3 + 1] = rgba[1]; fresco[i * 3 + 2] = rgba[2]; had[i] = 1
      depth[i] = hit.t
    }
    const oldHit = outer.cast(a, b)
    if (oldHit) {
      hitUv(oldHit, oldUv, oldIndex, q); sampleImage(headColor, q[0], q[1], rgba)
      old[i * 3] = rgba[0]; old[i * 3 + 1] = rgba[1]; old[i * 3 + 2] = rgba[2]; hadOld[i] = kind[oldIndex[oldHit.tri]] === SKIN ? 1 : 2
    }
  }
  const skinLike = (r, g, b) => r > g && g > b && r > 110 && r - b > 25 && r - b < 130
  const medianSkin = (source, accept) => {
    const samples = [[], [], []]
    for (let i = 0; i < size * size; i += 7) {
      if (!accept(i)) continue
      if (skinLike(source[i * 3], source[i * 3 + 1], source[i * 3 + 2])) for (let k = 0; k < 3; k += 1) samples[k].push(source[i * 3 + k])
    }
    return samples.map(median)
  }
  // Photo layer (if baked): weight by how squarely the surface faces the photo's camera.
  let photoRgb = null, photoWeight = null
  if (photo?.bake) {
    photoRgb = new Float32Array(size * size * 3); photoWeight = new Float32Array(size * size)
    const point = (x, y, out) => {
      const i = y * size + x, t = depth[i]
      out[0] = Math.tan(aOf(x) * DEG) * t; out[1] = Math.tan(bOf(y) * DEG) * t; out[2] = t
      return t > 0
    }
    const p0 = [0, 0, 0], p1 = [0, 0, 0], p2 = [0, 0, 0], p3 = [0, 0, 0]
    const reach = 3
    for (let y = reach; y < size - reach; y += 1) for (let x = reach; x < size - reach; x += 1) {
      const i = y * size + x
      if (!had[i] || deep[i] < cfg.rim) continue
      if (!point(x - reach, y, p0) || !point(x + reach, y, p1) || !point(x, y + reach, p2) || !point(x, y - reach, p3)) continue
      const ex = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], ey = [p3[0] - p2[0], p3[1] - p2[1], p3[2] - p2[2]]
      const n = [ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]]
      const facing = n[2] / (Math.hypot(n[0], n[1], n[2]) || 1)
      sampleImage(photo.bake, (x + 0.5) / size, (y + 0.5) / size, rgba)
      photoRgb[i * 3] = rgba[0]; photoRgb[i * 3 + 1] = rgba[1]; photoRgb[i * 3 + 2] = rgba[2]
      photoWeight[i] = rgba[3] > 250 ? smoothstep(cfg.photoFacing[0], cfg.photoFacing[1], facing) * smoothstep(cfg.photoBottom[0], cfg.photoBottom[1], bOf(y)) : 0
    }
    // Soften the weight so the photo's edge never draws a line.
    const blurred = new Float32Array(size * size), radius = 10
    for (let pass = 0; pass < 2; pass += 1) {
      for (let y = 0; y < size; y += 1) { let sum = 0; for (let x = -radius; x < size; x += 1) { if (x + radius < size) sum += photoWeight[y * size + x + radius]; if (x - radius - 1 >= 0) sum -= photoWeight[y * size + x - radius - 1]; if (x >= 0) blurred[y * size + x] = sum / (2 * radius + 1) } }
      for (let x = 0; x < size; x += 1) { let sum = 0; for (let y = -radius; y < size; y += 1) { if (y + radius < size) sum += blurred[(y + radius) * size + x]; if (y - radius - 1 >= 0) sum -= blurred[(y - radius - 1) * size + x]; if (y >= 0) photoWeight[y * size + x] = Math.min(photoWeight[y * size + x], sum / (2 * radius + 1)) } }
    }
  }
  // Tone: per-channel gains from skin medians. Target = her own old skin, eased toward the photo.
  const shared = i => had[i] && hadOld[i] === 1 && deep[i] > 4
  const oldTone = medianSkin(old, shared), freshTone = medianSkin(fresco, shared)
  const photoTone = photoRgb ? medianSkin(photoRgb, i => photoWeight[i] > 0.6) : oldTone
  const neckTone = medianSkin(old, i => hadOld[i] === 1 && bOf((i / size) | 0) < -46)
  const target = oldTone.map((v, k) => v + (photoTone[k] - v) * cfg.photoTone)
  const gain = freshTone.map((v, k) => 1 + (target[k] / v - 1) * cfg.toneMatch)
  const photoGain = photoTone.map((v, k) => 1 + (target[k] / v - 1) * cfg.toneMatch)
  // Compose. Broad colour comes mostly from the generated albedo (evenly lit); the photo adds its
  // fine detail everywhere it faces the camera, and is used whole on the eyes, lips and teeth.
  const m = FACE_FEATURES.mouth
  const feature = (a, b) => {
    let w = 0
    for (const eye of Object.values(FACE_FEATURES.eyes)) {
      const d = Math.hypot((a - eye.a) / (eye.half + 1.6), (b - (eye.corner + 1.1)) / 2.9)
      w = Math.max(w, 1 - smoothstep(0.8, 1.15, d))
    }
    const d = Math.hypot(a / (m.corner + 2.2), (b - (m.upperTop + m.lowerBottom) / 2) / ((m.upperTop - m.lowerBottom) / 2 + 1.3))
    return Math.max(w, 1 - smoothstep(0.85, 1.15, d))
  }
  let photoLow = null, freshLow = null
  if (photoRgb) {
    const blur = (source, weight) => {
      const out = new Float32Array(size * size * 3), norm = new Float32Array(size * size)
      const tmp = new Float32Array(size * size * 3), tmpN = new Float32Array(size * size)
      for (let i = 0; i < size * size; i += 1) { const w = weight(i); norm[i] = w; out[i * 3] = source[i * 3] * w; out[i * 3 + 1] = source[i * 3 + 1] * w; out[i * 3 + 2] = source[i * 3 + 2] * w }
      const radius = cfg.photoDetailRadius
      for (let pass = 0; pass < 3; pass += 1) {
        for (let y = 0; y < size; y += 1) {
          let s0 = 0, s1 = 0, s2 = 0, sn = 0
          for (let x = -radius; x < size; x += 1) {
            const add = x + radius, drop = x - radius - 1
            if (add < size) { const j = y * size + add; s0 += out[j * 3]; s1 += out[j * 3 + 1]; s2 += out[j * 3 + 2]; sn += norm[j] }
            if (drop >= 0) { const j = y * size + drop; s0 -= out[j * 3]; s1 -= out[j * 3 + 1]; s2 -= out[j * 3 + 2]; sn -= norm[j] }
            if (x >= 0) { const j = y * size + x; tmp[j * 3] = s0; tmp[j * 3 + 1] = s1; tmp[j * 3 + 2] = s2; tmpN[j] = sn }
          }
        }
        const k = 1 / (2 * radius + 1) ** 2
        for (let x = 0; x < size; x += 1) {
          let s0 = 0, s1 = 0, s2 = 0, sn = 0
          for (let y = -radius; y < size; y += 1) {
            const add = y + radius, drop = y - radius - 1
            if (add < size) { const j = add * size + x; s0 += tmp[j * 3]; s1 += tmp[j * 3 + 1]; s2 += tmp[j * 3 + 2]; sn += tmpN[j] }
            if (drop >= 0) { const j = drop * size + x; s0 -= tmp[j * 3]; s1 -= tmp[j * 3 + 1]; s2 -= tmp[j * 3 + 2]; sn -= tmpN[j] }
            if (y >= 0) { const j = y * size + x; out[j * 3] = s0 * k; out[j * 3 + 1] = s1 * k; out[j * 3 + 2] = s2 * k; norm[j] = sn * k }
          }
        }
      }
      for (let i = 0; i < size * size; i += 1) { const n = norm[i] > 1e-4 ? 1 / norm[i] : 0; out[i * 3] *= n; out[i * 3 + 1] *= n; out[i * 3 + 2] *= n }
      return out
    }
    // Skin only, so teeth, eyes and brows do not leak into the broad colour.
    photoLow = blur(photoRgb, i => (photoWeight[i] > 0.05 && skinLike(photoRgb[i * 3], photoRgb[i * 3 + 1], photoRgb[i * 3 + 2]) ? 1 : 0))
    freshLow = blur(fresco, i => (had[i] && skinLike(fresco[i * 3], fresco[i * 3 + 1], fresco[i * 3 + 2]) ? 1 : 0))
  }
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const i = y * size + x
    const wNew = had[i] ? (hadOld[i] ? smoothstep(cfg.colorSeat, cfg.colorFree, deep[i]) : 1) : 0
    const whole = photoRgb ? feature(aOf(x), bOf(y)) : 0
    const wPhoto = photoRgb ? Math.max(photoWeight[i], whole * (photoRgb[i * 3] + photoRgb[i * 3 + 1] > 0 ? 1 : 0)) : 0
    for (let k = 0; k < 3; k += 1) {
      let fresh8 = fresco[i * 3 + k] * gain[k]
      if (wPhoto > 0) {
        const pure = photoRgb[i * 3 + k] * photoGain[k]
        let mixed = pure
        if (photoLow[i * 3 + k] > 0 && freshLow[i * 3 + k] > 0) {
          const broad = freshLow[i * 3 + k] * gain[k] * (1 - cfg.photoLow) + photoLow[i * 3 + k] * photoGain[k] * cfg.photoLow
          // Detail as a ratio, so pores and creases keep their contrast on the evened-out colour.
          mixed = broad * Math.max(0.55, Math.min(1.6, photoRgb[i * 3 + k] / photoLow[i * 3 + k]))
        }
        fresh8 += (mixed + (pure - mixed) * whole - fresh8) * wPhoto
      }
      texture.data[i * 4 + k] = Math.round(Math.min(255, fresh8) * wNew + old[i * 3 + k] * (1 - wNew))
    }
    texture.data[i * 4 + 3] = 255
  }
  // Mouth interior: a subtle shadow right inside the corners so nothing bright pokes out at grazing angles,
  // without painting a hard dark/white line along the lower lip edge.
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const a = aOf(x), b = bOf(y)
    if (!opening.inside(a, b)) continue
    const low = opening.bottom(a)
    const w = 0.75 * smoothstep(opening.cornerA - 1.8, opening.cornerA - 0.3, Math.abs(a)) * smoothstep(0, 0.2, Math.min(opening.top(a) - b, b - low))
    const i = (y * size + x) * 4
    for (let k = 0; k < 3; k += 1) texture.data[i + k] = Math.round(texture.data[i + k] * (1 - w) + cfg.mouthDark[k] * w)
  }
  if (debug) await debug('face_color', texture)

  // 4. Write the Face mesh (own node, same skin as Head).
  const addView = (bytes, target) => {
    json.bufferViews.push({ buffer: 0, byteOffset: 0, byteLength: bytes.length, ...(target ? { target } : {}) })
    replaced.set(json.bufferViews.length - 1, bytes)
    return json.bufferViews.length - 1
  }
  const addAccessor = (array, type, componentType, target, withBounds = false) => {
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type]
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    const accessor = { bufferView: addView(bytes, target), componentType, count: array.length / n, type }
    if (withBounds) {
      accessor.min = [Infinity, Infinity, Infinity]; accessor.max = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < array.length; i += 1) { accessor.min[i % 3] = Math.min(accessor.min[i % 3], array[i]); accessor.max[i % 3] = Math.max(accessor.max[i % 3], array[i]) }
    }
    json.accessors.push(accessor)
    return json.accessors.length - 1
  }
  const addTexture = (name, bytes) => {
    json.images.push({ name, mimeType: 'image/webp', bufferView: addView(bytes) })
    json.textures.push({ name, sampler: 0, extensions: { EXT_texture_webp: { source: json.images.length - 1 } } })
    return json.textures.length - 1
  }
  const colorBytes = finish?.color ?? await encode(texture, 90)
  const material = {
    name: 'head_face',
    // metallicFactor stays 0: the runtime keeps the source metalness when a metallicRoughness map is set.
    pbrMetallicRoughness: { baseColorTexture: { index: addTexture('face_color', colorBytes) }, metallicFactor: 0, roughnessFactor: 0.9 },
    extras: { source: 'generated head (scripts/lady-luck-head-swap.mjs)' },
  }
  if (finish?.orm) material.pbrMetallicRoughness.metallicRoughnessTexture = { index: addTexture('face_orm', finish.orm) }
  if (finish?.normal) material.normalTexture = { index: addTexture('face_normal', finish.normal) }
  json.materials.push(material)
  const primitive = {
    attributes: {
      POSITION: addAccessor(Float32Array.from(position), 'VEC3', 5126, 34962, true),
      NORMAL: addAccessor(normal, 'VEC3', 5126, 34962),
      TEXCOORD_0: addAccessor(Float32Array.from(uv), 'VEC2', 5126, 34962),
      JOINTS_0: Math.max(...joints) < 256 ? addAccessor(Uint8Array.from(joints), 'VEC4', 5121, 34962) : addAccessor(Uint16Array.from(joints), 'VEC4', 5123, 34962),
      WEIGHTS_0: addAccessor(Float32Array.from(weights), 'VEC4', 5126, 34962),
    },
    indices: addAccessor(Uint16Array.from(index), 'SCALAR', 5123, 34963),
    material: json.materials.length - 1,
  }
  // No morph targets: her face is one fixed, natural smile (owner, 2026-12-15: "She doesn't need
  // expressions"). Nothing in the mouth or on the lids ever moves, so nothing can tear or smear.
  json.meshes.push({ name: 'Face', primitives: [primitive] })
  const headNode = json.nodes.findIndex(node => node.mesh === meshIndex('Head'))
  json.nodes.push({ name: 'Face', mesh: json.meshes.length - 1, skin: json.nodes[headNode].skin })
  const faceNode = json.nodes.length - 1
  const parent = json.nodes.find(node => node.children?.includes(headNode))
  if (parent) parent.children.push(faceNode)
  else json.scenes[json.scene ?? 0].nodes.push(faceNode)

  // 5. Old Head: drop the covered face skin, eyeballs and mouth interior; tuck what is left under the patch.
  const depthOld = new Float32Array(oldCount).fill(-1)
  const sunk = new Float32Array(oldPos)
  for (let i = 0; i < oldCount; i += 1) {
    if (kind[i] !== SKIN) continue
    const x = oldPos[i * 3] - center[0], y = oldPos[i * 3 + 1] - center[1], z = oldPos[i * 3 + 2] - center[2]
    if (z < 0.004) continue
    const a = Math.atan(x / z) / DEG, b = Math.atan(y / z) / DEG
    if (a < a0 || a > a1 || b < b0 || b > b1) continue
    const e = inside(a, b)
    depthOld[i] = e
    const push = cfg.sink * smoothstep(cfg.cut, cfg.cut + 3, e)
    if (push > 0) {
      const l = Math.hypot(x, y, z)
      sunk[i * 3] -= (x / l) * push; sunk[i * 3 + 1] -= (y / l) * push; sunk[i * 3 + 2] -= (z / l) * push
    }
  }
  const keptIndex = []
  for (let t = 0; t < oldIndex.length; t += 3) {
    const i0 = oldIndex[t], i1 = oldIndex[t + 1], i2 = oldIndex[t + 2]
    if (kind[i0] === EYE || kind[i0] === MOUTH) continue
    if (kind[i0] === SKIN && depthOld[i0] > cfg.cut && depthOld[i1] > cfg.cut && depthOld[i2] > cfg.cut) continue
    keptIndex.push(i0, i1, i2)
  }
  const rewrite = (accessorIndex, array) => {
    const accessor = json.accessors[accessorIndex]
    const view = json.bufferViews[accessor.bufferView]
    if ((accessor.byteOffset ?? 0) !== 0 || view.byteStride) throw new Error('head swap: unexpected shared buffer view')
    replaced.set(accessor.bufferView, Buffer.from(array.buffer, array.byteOffset, array.byteLength))
    accessor.count = array.length / { SCALAR: 1, VEC3: 3 }[accessor.type]
  }
  const indexType = json.accessors[headPrim.indices].componentType
  rewrite(headPrim.indices, indexType === 5125 ? Uint32Array.from(keptIndex) : Uint16Array.from(keptIndex))
  rewrite(headPrim.attributes.POSITION, sunk)

  // 5b. Morph targets on the old Head and the Hair: nothing drives them now (a moving rim against the
  //     still face would open the seam), so they are dropped; build-lady-luck.mjs then leaves the
  //     orphaned data out of the file.
  let morphTargetsDropped = 0
  for (const name of ['Head', 'Hair']) {
    const mesh = json.meshes[meshIndex(name)]
    for (const prim of mesh.primitives) { morphTargetsDropped += prim.targets?.length ?? 0; delete prim.targets }
    delete mesh.weights
    if (mesh.extras) delete mesh.extras.targetNames
  }

  // 6. Hair mesh: the old lash cards sat on the old lids; the new face has its own lashes.
  const hairPrim = json.meshes[meshIndex('Hair')].primitives[0]
  const hairPos = accessorArray(glb, hairPrim.attributes.POSITION)
  const hairIndex = accessorArray(glb, hairPrim.indices)
  const hairComp = components(hairPos, hairIndex)
  const hairBox = new Map()
  for (let i = 0; i < hairComp.length; i += 1) {
    let b = hairBox.get(hairComp[i])
    if (!b) hairBox.set(hairComp[i], b = { min: [9, 9, 9], max: [-9, -9, -9] })
    for (let k = 0; k < 3; k += 1) { b.min[k] = Math.min(b.min[k], hairPos[i * 3 + k]); b.max[k] = Math.max(b.max[k], hairPos[i * 3 + k]) }
  }
  const isLash = i => {
    const b = hairBox.get(hairComp[i])
    return b.min[2] > 0.03 && b.max[1] - b.min[1] < 0.03 && Math.max(Math.abs(b.min[0]), Math.abs(b.max[0])) < 0.06
  }
  const hairKept = []
  for (let t = 0; t < hairIndex.length; t += 3) if (!isLash(hairIndex[t])) hairKept.push(hairIndex[t], hairIndex[t + 1], hairIndex[t + 2])
  rewrite(hairPrim.indices, json.accessors[hairPrim.indices].componentType === 5125 ? Uint32Array.from(hairKept) : Uint16Array.from(hairKept))

  return {
    faceVertices: count, faceTriangles: index.length / 3, textureBytes: colorBytes.length, finished: Boolean(finish?.color), gain, photoGain, oldTone, neckTone, freshTone, photoTone,
    photoResiduals: photoFit.residuals.map(r => r.join(',')).join(' '),
    morphTargetsDropped,
    oldTrianglesKept: keptIndex.length / 3, oldTriangles: oldIndex.length / 3, lashTrianglesDropped: (hairIndex.length - hairKept.length) / 3,
  }
}
