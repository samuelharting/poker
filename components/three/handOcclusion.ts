/**
 * Per-vertex ambient occlusion of the first-person arms. No three.js here: the
 * bake runs in the texture worker (themeTextureWorker.ts), 0.5-0.8 s that used
 * to freeze the room just after its first frame.
 */

/** Vertices that share a position (the texture seams split them): one id per place. */
export function weldByPosition(position: ArrayLike<number>): Uint32Array {
  const count = position.length / 3
  const weld = new Uint32Array(count)
  const seen = new Map<string, number>()
  for (let vertex = 0; vertex < count; vertex += 1) {
    const key = `${Math.round(position[vertex * 3]! * 2e4)},${Math.round(position[vertex * 3 + 1]! * 2e4)},${Math.round(position[vertex * 3 + 2]! * 2e4)}`
    let id = seen.get(key)
    if (id === undefined) {
      id = seen.size
      seen.set(key, id)
    }
    weld[vertex] = id
  }
  return weld
}

/** Rays per vertex and how far (metres) a neighbouring surface still shades it. */
const OCCLUSION_RAYS = 20
const OCCLUSION_REACH = 0.034

/**
 * Baked ambient occlusion per vertex (1 = open, lower = shut in) for a posed
 * arm: a hemisphere of short rays against the arm's own triangles. It is what
 * separates the fingers (their touching flanks and the webs between them go
 * dark), seats the thumb against the palm and puts the wrist in the shadow of
 * the sleeve's opening. A hundred milliseconds or so, once per person.
 */
export function bakeHandOcclusion(position: ArrayLike<number>, normal: ArrayLike<number>, index: ArrayLike<number>): Float32Array {
  const count = position.length / 3
  const triangles = index.length / 3
  const occlusion = new Float32Array(count).fill(1)
  // Triangle bounding spheres, for a cheap reject.
  const centre = new Float32Array(triangles * 3)
  const radius = new Float32Array(triangles)
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const a = index[triangle * 3]! * 3
    const b = index[triangle * 3 + 1]! * 3
    const c = index[triangle * 3 + 2]! * 3
    const cx = (position[a]! + position[b]! + position[c]!) / 3
    const cy = (position[a + 1]! + position[b + 1]! + position[c + 1]!) / 3
    const cz = (position[a + 2]! + position[b + 2]! + position[c + 2]!) / 3
    centre[triangle * 3] = cx
    centre[triangle * 3 + 1] = cy
    centre[triangle * 3 + 2] = cz
    radius[triangle] = Math.max(
      Math.hypot(position[a]! - cx, position[a + 1]! - cy, position[a + 2]! - cz),
      Math.hypot(position[b]! - cx, position[b + 1]! - cy, position[b + 2]! - cz),
      Math.hypot(position[c]! - cx, position[c + 1]! - cy, position[c + 2]! - cz)
    )
  }
  // A fixed cosine-weighted hemisphere (a golden-angle spiral), the same for every vertex.
  const rays: Array<[number, number, number]> = []
  for (let ray = 0; ray < OCCLUSION_RAYS; ray += 1) {
    const u = (ray + 0.5) / OCCLUSION_RAYS
    const r = Math.sqrt(u)
    const phi = ray * 2.399963
    rays.push([r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(1 - u)])
  }
  const near: number[] = []
  for (let vertex = 0; vertex < count; vertex += 1) {
    const px = position[vertex * 3]!
    const py = position[vertex * 3 + 1]!
    const pz = position[vertex * 3 + 2]!
    // Only the hand, the wrist and the mouth of the sleeve are seen up close; the rest of the arm runs out of view.
    if (pz > 0.09) continue
    let nx = normal[vertex * 3]!
    let ny = normal[vertex * 3 + 1]!
    let nz = normal[vertex * 3 + 2]!
    const nl = Math.hypot(nx, ny, nz) || 1
    nx /= nl
    ny /= nl
    nz /= nl
    const ox = px + nx * 0.0016
    const oy = py + ny * 0.0016
    const oz = pz + nz * 0.0016
    near.length = 0
    for (let triangle = 0; triangle < triangles; triangle += 1) {
      const dx = centre[triangle * 3]! - ox
      const dy = centre[triangle * 3 + 1]! - oy
      const dz = centre[triangle * 3 + 2]! - oz
      const reach = OCCLUSION_REACH + radius[triangle]!
      if (dx * dx + dy * dy + dz * dz < reach * reach) near.push(triangle)
    }
    // Tangent frame about the normal.
    let tx = Math.abs(nx) < 0.8 ? 1 : 0
    let ty = tx ? 0 : 1
    let tz = 0
    const along = tx * nx + ty * ny
    tx -= nx * along
    ty -= ny * along
    tz -= nz * along
    const tl = Math.hypot(tx, ty, tz) || 1
    tx /= tl
    ty /= tl
    tz /= tl
    const bx = ny * tz - nz * ty
    const by = nz * tx - nx * tz
    const bz = nx * ty - ny * tx
    let shut = 0
    for (const [rx, ry, rz] of rays) {
      const dx = tx * rx + bx * ry + nx * rz
      const dy = ty * rx + by * ry + ny * rz
      const dz = tz * rx + bz * ry + nz * rz
      let nearest = OCCLUSION_REACH
      for (const triangle of near) {
        const ia = index[triangle * 3]!
        const ib = index[triangle * 3 + 1]!
        const ic = index[triangle * 3 + 2]!
        if (ia === vertex || ib === vertex || ic === vertex) continue
        // Moeller-Trumbore, both faces.
        const ax = position[ia * 3]!
        const ay = position[ia * 3 + 1]!
        const az = position[ia * 3 + 2]!
        const e1x = position[ib * 3]! - ax
        const e1y = position[ib * 3 + 1]! - ay
        const e1z = position[ib * 3 + 2]! - az
        const e2x = position[ic * 3]! - ax
        const e2y = position[ic * 3 + 1]! - ay
        const e2z = position[ic * 3 + 2]! - az
        const hx = dy * e2z - dz * e2y
        const hy = dz * e2x - dx * e2z
        const hz = dx * e2y - dy * e2x
        const det = e1x * hx + e1y * hy + e1z * hz
        if (det > -1e-12 && det < 1e-12) continue
        const inv = 1 / det
        const sx = ox - ax
        const sy = oy - ay
        const sz = oz - az
        const u = (sx * hx + sy * hy + sz * hz) * inv
        if (u < 0 || u > 1) continue
        const qx = sy * e1z - sz * e1y
        const qy = sz * e1x - sx * e1z
        const qz = sx * e1y - sy * e1x
        const w = (dx * qx + dy * qy + dz * qz) * inv
        if (w < 0 || u + w > 1) continue
        const t = (e2x * qx + e2y * qy + e2z * qz) * inv
        if (t > 1e-5 && t < nearest) nearest = t
      }
      shut += 1 - nearest / OCCLUSION_REACH
    }
    occlusion[vertex] = 1 - shut / OCCLUSION_RAYS
  }
  // One smoothing pass over the triangle mesh (welded, so texture seams agree).
  const weld = weldByPosition(position)
  const sum = new Map<number, [number, number]>()
  const add = (id: number, value: number, weight: number) => {
    const at = sum.get(id) ?? [0, 0]
    at[0] += value * weight
    at[1] += weight
    sum.set(id, at)
  }
  for (let vertex = 0; vertex < count; vertex += 1) add(weld[vertex]!, occlusion[vertex]!, 2)
  for (let corner = 0; corner < index.length; corner += 3) {
    for (let edge = 0; edge < 3; edge += 1) {
      const a = index[corner + edge]!
      const b = index[corner + ((edge + 1) % 3)]!
      add(weld[a]!, occlusion[b]!, 0.5)
      add(weld[b]!, occlusion[a]!, 0.5)
    }
  }
  const out = new Float32Array(count)
  for (let vertex = 0; vertex < count; vertex += 1) {
    const at = sum.get(weld[vertex]!)!
    out[vertex] = at[0] / at[1]
  }
  return out
}
