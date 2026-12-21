/**
 * The table's per-pixel surface maps (felt fibre, rail leather, table wood,
 * tufted chair leather): pure functions from a name to RGBA bytes, with no
 * three.js and no DOM, so a worker can compute them (themeTextureWorker.ts)
 * while the page builds the scene. sceneTextures.ts wraps them in textures
 * and computes them on the main thread when no worker answers. Moved here
 * unchanged from sceneTextures.ts: the pixels are the same either way.
 */

function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

const heightFields = new Map<string, Uint8Array>()
const TAU = Math.PI * 2

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/**
 * Shared sobel helper: turns a single-channel height field (0..255, row 0 at
 * the top like a canvas) into tangent-space normal map pixels (RGBA, OpenGL
 * convention, ready for a CanvasTexture with the default flipY).
 */
export function heightToNormalPixels(
  heights: ArrayLike<number>,
  width: number,
  height: number,
  strength = 1,
  wrapX = true,
  wrapY = true
) {
  const out = new Uint8ClampedArray(width * height * 4)
  const scale = strength / 255
  for (let y = 0; y < height; y += 1) {
    const yUp = y > 0 ? y - 1 : wrapY ? height - 1 : 0
    const yDown = y < height - 1 ? y + 1 : wrapY ? 0 : height - 1
    const rowUp = yUp * width
    const row = y * width
    const rowDown = yDown * width
    for (let x = 0; x < width; x += 1) {
      const xl = x > 0 ? x - 1 : wrapX ? width - 1 : 0
      const xr = x < width - 1 ? x + 1 : wrapX ? 0 : width - 1
      const tl = heights[rowUp + xl]!
      const t = heights[rowUp + x]!
      const tr = heights[rowUp + xr]!
      const l = heights[row + xl]!
      const r = heights[row + xr]!
      const bl = heights[rowDown + xl]!
      const b = heights[rowDown + x]!
      const br = heights[rowDown + xr]!
      const dx = (tr + 2 * r + br - tl - 2 * l - bl) * scale
      // Canvas rows run down while V runs up, so a height rising down the
      // canvas tilts the normal toward +V.
      const dy = (bl + 2 * b + br - tl - 2 * t - tr) * scale
      const inverse = 1 / Math.sqrt(dx * dx + dy * dy + 1)
      const o = (row + x) * 4
      out[o] = (-dx * inverse * 0.5 + 0.5) * 255
      out[o + 1] = (dy * inverse * 0.5 + 0.5) * 255
      out[o + 2] = (inverse * 0.5 + 0.5) * 255
      out[o + 3] = 255
    }
  }
  return out
}

function greyPixels(count: number, valueAt: (index: number) => number) {
  const out = new Uint8ClampedArray(count * 4)
  for (let index = 0; index < count; index += 1) {
    const value = valueAt(index)
    const o = index * 4
    out[o] = value
    out[o + 1] = value
    out[o + 2] = value
    out[o + 3] = 255
  }
  return out
}

/** Smooth tiling value noise in -0.5..0.5 over the unit square. */
function periodicNoise(seed: number, cellsX: number, cellsY: number) {
  const random = seededRandom(seed)
  const grid = new Float32Array(cellsX * cellsY)
  for (let index = 0; index < grid.length; index += 1) grid[index] = random() - 0.5
  return (u: number, v: number) => {
    const x = (u - Math.floor(u)) * cellsX
    const y = (v - Math.floor(v)) * cellsY
    const x0 = Math.floor(x) % cellsX
    const y0 = Math.floor(y) % cellsY
    const x1 = (x0 + 1) % cellsX
    const y1 = (y0 + 1) % cellsY
    let fx = x - Math.floor(x)
    let fy = y - Math.floor(y)
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    const top = grid[y0 * cellsX + x0]! * (1 - fx) + grid[y0 * cellsX + x1]! * fx
    const bottom = grid[y1 * cellsX + x0]! * (1 - fx) + grid[y1 * cellsX + x1]! * fx
    return top * (1 - fy) + bottom * fy
  }
}

export const FELT_FIBRE_SIZE = 1024

function feltFibreField() {
  const cached = heightFields.get('felt-fibre')
  if (cached) return cached
  const size = FELT_FIBRE_SIZE
  const lift = new Float32Array(size * size)
  const random = seededRandom(0xfe17)
  // Individual fibres, rasterised straight into the height field (soft-edged,
  // wrapping at the tile edges). Most lie along the nap, the rest any way they fell.
  for (let fibre = 0; fibre < 60000; fibre += 1) {
    const angle = random() < 0.6 ? 0.4 + (random() - 0.5) * 0.9 : random() * Math.PI
    const length = 3 + random() * 9
    const stepX = Math.cos(angle) * 0.5
    const stepY = Math.sin(angle) * 0.5
    let x = random() * size
    let y = random() * size
    const amount = (random() > 0.5 ? 1 : -1) * (7 + random() * 11)
    const steps = Math.round(length * 2)
    for (let step = 0; step < steps; step += 1) {
      const x0 = Math.floor(x)
      const y0 = Math.floor(y)
      const fx = x - x0
      const fy = y - y0
      // Fade the two ends so a fibre tapers instead of ending in a dot.
      const taper = Math.min(1, (step + 1) / 3, (steps - step) / 3)
      const value = amount * taper
      const xa = ((x0 % size) + size) % size
      const xb = (xa + 1) % size
      const ya = ((y0 % size) + size) % size
      const yb = (ya + 1) % size
      lift[ya * size + xa] += value * (1 - fx) * (1 - fy)
      lift[ya * size + xb] += value * fx * (1 - fy)
      lift[yb * size + xa] += value * (1 - fx) * fy
      lift[yb * size + xb] += value * fx * fy
      x += stepX
      y += stepY
    }
  }
  // Soften the strokes (wrapping 3x3 blur): fibres read as fuzz, not scratches.
  const soft = new Float32Array(size * size)
  for (let y = 0; y < size; y += 1) {
    const up = ((y + size - 1) % size) * size
    const row = y * size
    const down = ((y + 1) % size) * size
    for (let x = 0; x < size; x += 1) {
      const left = (x + size - 1) % size
      const right = (x + 1) % size
      soft[row + x] = (
        lift[up + left]! + lift[up + right]! + lift[down + left]! + lift[down + right]!
        + 2 * (lift[up + x]! + lift[down + x]! + lift[row + left]! + lift[row + right]!)
        + 4 * lift[row + x]!
      ) / 16
    }
  }
  // Matted clumps (the slow lumpiness of pressed wool) and per-texel fuzz.
  const clumps = periodicNoise(0xc1a9, 44, 44)
  const pills = periodicNoise(0x9111, 150, 150)
  const field = new Uint8Array(size * size)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x
      const value = 128 + soft[index]! * 0.9 + clumps(x / size, y / size) * 26 + pills(x / size, y / size) * 16 + (random() - 0.5) * 12
      field[index] = value < 0 ? 0 : value > 255 ? 255 : value
    }
  }
  heightFields.set('felt-fibre', field)
  return field
}

export const LEATHER_W = 1024
export const LEATHER_H = 512
/** Stitch rows across the cushion: V runs from the felt lip (0) to the wood (1). */
const LEATHER_STITCH_V = [0.25, 0.7] as const
const LEATHER_STITCHES = 84
let leatherFieldCache: { heights: Uint8Array; thread: Uint8Array } | null = null

/** Cellular (Worley) crease distance on a jittered grid that tiles in X: 0 on a crease, growing into the pebble. */
function creaseNetwork(seed: number, cell: number, width: number, height: number) {
  const columns = Math.round(width / cell)
  const rows = Math.ceil(height / cell) + 2
  const random = seededRandom(seed)
  const px = new Float32Array(columns * rows)
  const py = new Float32Array(columns * rows)
  for (let index = 0; index < px.length; index += 1) {
    px[index] = random()
    py[index] = random()
  }
  const cellWidth = width / columns
  return (x: number, y: number) => {
    const gx = Math.floor(x / cellWidth)
    const gy = Math.floor(y / cell) + 1
    let nearest = 1e9
    let second = 1e9
    for (let oy = -1; oy <= 1; oy += 1) {
      const row = gy + oy
      if (row < 0 || row >= rows) continue
      for (let ox = -1; ox <= 1; ox += 1) {
        const column = gx + ox
        const wrapped = ((column % columns) + columns) % columns
        const index = row * columns + wrapped
        const dx = (column + px[index]!) * cellWidth - x
        const dy = (row - 1 + py[index]!) * cell - y
        const distance = dx * dx + dy * dy
        if (distance < nearest) {
          second = nearest
          nearest = distance
        } else if (distance < second) {
          second = distance
        }
      }
    }
    return Math.sqrt(second) - Math.sqrt(nearest)
  }
}

function leatherFields() {
  if (leatherFieldCache) return leatherFieldCache
  const width = LEATHER_W
  const height = LEATHER_H
  const heights = new Uint8Array(width * height)
  const thread = new Uint8Array(width * height)
  // Hide grain: fine cells whose borders are the creases, tight in places and
  // nearly smooth in others, crossed by a coarser network of natural wrinkles,
  // over lumpy padding. (One even pebble all over read as moulded plastic.)
  const pebble = creaseNetwork(0x1ea7, 4.6, width, height)
  const region = periodicNoise(0x4e61, 7, 4)
  const stretch = periodicNoise(0x4e62, 17, 5)
  const wrinkle = creaseNetwork(0x77e1, 21, width, height)
  // Bend the lookups so cell borders wander like hide, not like tile grout.
  const bendX = periodicNoise(0xbe4d, 40, 20)
  const bendY = periodicNoise(0xbe4e, 40, 20)
  const lumps = periodicNoise(0x10b5, 9, 5)
  const tooth = periodicNoise(0x700f, 256, 128)
  const pitch = width / LEATHER_STITCHES
  const half = pitch * 0.31
  const stitchRows = LEATHER_STITCH_V.map(v => (1 - v) * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = x / width
      const v = y / height
      const wx = x + bendX(u, v) * 9
      const wy = y + bendY(u, v) * 9
      let value = 122
        + 48 * clamp01(0.62 + region(u, v) * 1.5) * smooth(0, 3.4, pebble(wx, wy))
        + 26 * clamp01(0.5 + stretch(u, v) * 1.6) * smooth(0, 5, wrinkle(wx, wy))
        + lumps(u, v) * 36
        + tooth(u, v) * 16
      let isThread = 0
      for (const y0 of stitchRows) {
        const dy = y - y0
        if (dy < -40 || dy > 40) continue
        // The thread pulls a groove into the hide and every hole pinches a
        // pucker across the seam; the stitch itself stands proud.
        const along = x / pitch
        const hole = Math.abs(along - Math.round(along)) * pitch
        value -= 62 * Math.exp(-((dy / 6.5) ** 2))
        value -= 46 * Math.exp(-((hole / 3.4) ** 2)) * Math.exp(-((dy / 14) ** 2))
        if (hole * hole + dy * dy < 4.2) value = 24
        // Stitch: a slightly slanted segment between two holes.
        const sx = x - (Math.floor(along) + 0.5) * pitch
        const t = Math.max(-half, Math.min(half, sx))
        const distance = Math.hypot(sx - t, dy + (t / half) * 1.2)
        if (distance < 2.3) {
          const cover = smooth(2.3, 1.2, distance)
          value = value * (1 - cover) + (214 + 30 * Math.cos((distance / 2.3) * 1.4)) * cover
          if (cover > 0.5) isThread = 1
        }
      }
      const index = y * width + x
      heights[index] = value < 0 ? 0 : value > 255 ? 255 : value
      thread[index] = isThread
    }
  }
  leatherFieldCache = { heights, thread }
  return leatherFieldCache
}

export const WOOD_W = 1024
export const WOOD_H = 512

interface WoodFields {
  albedo: Uint8ClampedArray
  heights: Uint8Array
  roughness: Uint8ClampedArray
}

let woodFieldCache: WoodFields | null = null

function woodFields(): WoodFields {
  if (woodFieldCache) return woodFieldCache
  const random = seededRandom(0x3a1ee7)
  // One random value per fibre row, blurred to three scales. Rows are sampled
  // through a wavy warp, so every streak runs the length of the board and tiles.
  const rows = (blur: number) => {
    let values = new Float32Array(WOOD_H)
    for (let index = 0; index < WOOD_H; index += 1) values[index] = random() - 0.5
    for (let pass = 0; pass < (blur > 0 ? 2 : 0); pass += 1) {
      const next = new Float32Array(WOOD_H)
      for (let index = 0; index < WOOD_H; index += 1) {
        let sum = 0
        for (let offset = -blur; offset <= blur; offset += 1) sum += values[(index + offset + WOOD_H) % WOOD_H]!
        next[index] = sum / (blur * 2 + 1)
      }
      values = next
    }
    let peak = 1e-6
    for (let index = 0; index < WOOD_H; index += 1) peak = Math.max(peak, Math.abs(values[index]!))
    for (let index = 0; index < WOOD_H; index += 1) values[index] = (values[index]! / peak) * 0.5
    return values
  }
  const fine = rows(0)
  const fineB = rows(1)
  const mid = rows(3)
  const broad = rows(22)
  const sample = (values: Float32Array, y: number) => {
    const wrapped = ((y % WOOD_H) + WOOD_H) % WOOD_H
    const y0 = Math.floor(wrapped)
    const f = wrapped - y0
    return values[y0]! * (1 - f) + values[(y0 + 1) % WOOD_H]! * f
  }
  const count = WOOD_W * WOOD_H
  const albedo = new Uint8ClampedArray(count * 4)
  const heights = new Uint8Array(count)
  const roughness = new Uint8ClampedArray(count * 4)
  const light = [186, 128, 76] as const
  const dark = [90, 52, 26] as const
  for (let y = 0; y < WOOD_H; y += 1) {
    const v = y / WOOD_H
    for (let x = 0; x < WOOD_W; x += 1) {
      const u = x / WOOD_W
      const warp = 9 * Math.sin(TAU * (u + 0.12 * Math.sin(TAU * v)))
        + 4.5 * Math.sin(TAU * (2 * u + v) + 1.7)
        + 2 * Math.sin(TAU * (5 * u + 2 * v) + 4.1)
      const warpB = 6 * Math.sin(TAU * (u - v) + 0.6) + 3 * Math.sin(TAU * 3 * u + 2.2)
      const yy = y + warp
      const yyB = y + warpB
      // Growth rings: pale earlywood easing into a dark latewood line.
      const ring = (yy / WOOD_H) * 8 + sample(broad, yy) * 1.6 + 0.35 * Math.sin(TAU * u + 0.5) * Math.sin(TAU * v)
      const t = ring - Math.floor(ring)
      const late = smooth(0.5, 0.9, t) * (1 - smooth(0.93, 1, t))
      const streak = sample(fine, yy) * 0.55 + sample(mid, yy) * 0.6 + sample(fineB, yyB) * 0.4
      const k = clamp01(0.4 + 0.4 * late + 0.55 * streak + 0.25 * sample(broad, yyB))
      const index = y * WOOD_W + x
      const o = index * 4
      albedo[o] = light[0] + (dark[0] - light[0]) * k
      albedo[o + 1] = light[1] + (dark[1] - light[1]) * k
      albedo[o + 2] = light[2] + (dark[2] - light[2]) * k
      albedo[o + 3] = 255
      heights[index] = Math.max(0, Math.min(255, 150 - late * 24 + streak * 34))
      const rough = clamp01(0.82 + late * 0.1 - streak * 0.12) * 255
      roughness[o] = rough
      roughness[o + 1] = rough
      roughness[o + 2] = rough
      roughness[o + 3] = 255
    }
  }
  // Open pores: short dark dashes along the grain, sunk and a touch rougher.
  for (let pore = 0; pore < 3200; pore += 1) {
    const x0 = Math.floor(random() * WOOD_W)
    const y0 = Math.floor(random() * WOOD_H)
    const length = 4 + Math.floor(random() * 15)
    for (let step = 0; step < length; step += 1) {
      const index = y0 * WOOD_W + ((x0 + step) % WOOD_W)
      const o = index * 4
      albedo[o] = albedo[o]! * 0.74
      albedo[o + 1] = albedo[o + 1]! * 0.74
      albedo[o + 2] = albedo[o + 2]! * 0.74
      heights[index] = Math.max(0, heights[index]! - 26)
      const rough = Math.min(255, roughness[o]! + 22)
      roughness[o] = rough
      roughness[o + 1] = rough
      roughness[o + 2] = rough
    }
  }
  woodFieldCache = { albedo, heights, roughness }
  return woodFieldCache
}

export const TUFT_SIZE = 512

let tuftFieldCache: { heights: Uint8Array; shade: Uint8Array } | null = null

function tuftFields() {
  if (tuftFieldCache) return tuftFieldCache
  const count = TUFT_SIZE * TUFT_SIZE
  const heights = new Uint8Array(count)
  const shade = new Uint8Array(count)
  const grain = periodicNoise(0x7af7, 128, 128)
  const wrapDistance = (a: number, b: number) => {
    const d = Math.abs(a - b)
    return Math.min(d, 1 - d)
  }
  for (let y = 0; y < TUFT_SIZE; y += 1) {
    const v = y / TUFT_SIZE
    for (let x = 0; x < TUFT_SIZE; x += 1) {
      const u = x / TUFT_SIZE
      // Distance to the diamond crease lines |u - .5| + |v - .5| = .5.
      const crease = Math.abs(Math.abs(u - 0.5) + Math.abs(v - 0.5) - 0.5) * 0.7071
      const pillow = 1 - Math.exp(-crease / 0.07)
      // Buttons sit where the creases cross: mid-edges of the tile.
      const button = Math.min(
        Math.hypot(wrapDistance(u, 0.5), wrapDistance(v, 0)),
        Math.hypot(wrapDistance(u, 0), wrapDistance(v, 0.5))
      )
      const dimple = Math.exp(-((button / 0.085) ** 2))
      const stud = smooth(0.036, 0.024, button)
      const index = y * TUFT_SIZE + x
      heights[index] = Math.max(0, Math.min(255, 38 + 190 * pillow * (1 - 0.85 * dimple) + stud * 64 + grain(u, v) * 9))
      shade[index] = clamp01(0.62 + 0.38 * pillow - 0.26 * dimple * (1 - stud) + grain(u, v) * 0.03) * 255
    }
  }
  tuftFieldCache = { heights, shade }
  return tuftFieldCache
}


/** Size of every named scene map. */
export const SCENE_PIXEL_SIZES: Readonly<Record<string, readonly [number, number]>> = {
  'felt-fibre-normal': [FELT_FIBRE_SIZE, FELT_FIBRE_SIZE],
  'felt-fibre-data': [FELT_FIBRE_SIZE, FELT_FIBRE_SIZE],
  'rail-hide-albedo': [LEATHER_W, LEATHER_H],
  'rail-hide-normal': [LEATHER_W, LEATHER_H],
  'rail-hide-roughness': [LEATHER_W, LEATHER_H],
  'table-wood-albedo': [WOOD_W, WOOD_H],
  'table-wood-normal': [WOOD_W, WOOD_H],
  'table-wood-roughness': [WOOD_W, WOOD_H],
  'tufted-hide-albedo': [TUFT_SIZE, TUFT_SIZE],
  'tufted-hide-normal': [TUFT_SIZE, TUFT_SIZE],
}

/** Names that share one field (computed once per worker when sent to the same one). */
export function scenePixelFamily(key: string) {
  return key.replace(/-(normal|data|albedo|roughness)$/, '')
}

/** The RGBA pixels of a named scene map (a fresh array the caller may keep or transfer), or null for an unknown name. */
export function computeScenePixels(key: string): Uint8ClampedArray | null {
  switch (key) {
    case 'felt-fibre-normal':
      return heightToNormalPixels(feltFibreField(), FELT_FIBRE_SIZE, FELT_FIBRE_SIZE, 0.9)
    case 'felt-fibre-data': {
      const field = feltFibreField()
      const out = new Uint8ClampedArray(field.length * 4)
      for (let index = 0; index < field.length; index += 1) {
        const lift = field[index]! - 128
        const o = index * 4
        out[o] = 255
        out[o + 1] = 228 + lift * 0.4
        out[o + 2] = 128 + lift * 1.25
        out[o + 3] = 255
      }
      return out
    }
    case 'rail-hide-albedo': {
      const count = LEATHER_W * LEATHER_H
      const { heights, thread } = leatherFields()
      const mottle = periodicNoise(0x70a1, 7, 4)
      return greyPixels(count, index => {
        const u = (index % LEATHER_W) / LEATHER_W
        const v = 1 - Math.floor(index / LEATHER_W) / LEATHER_H
        const tuck = (0.3 + 0.7 * smooth(0, 0.1, v)) * (0.34 + 0.66 * (1 - smooth(0.84, 1, v)))
        if (thread[index]) return 232 * tuck
        // Creases hold dirt and dye; pebble tops are rubbed a little paler.
        return (0.8 + (heights[index]! - 180) * 0.0019 + mottle(u, v) * 0.1) * 255 * tuck
      })
    }
    case 'rail-hide-normal':
      return heightToNormalPixels(leatherFields().heights, LEATHER_W, LEATHER_H, 1, true, false)
    case 'rail-hide-roughness': {
      const count = LEATHER_W * LEATHER_H
      const { heights, thread } = leatherFields()
      const wear = periodicNoise(0x3ea2, 5, 2)
      return greyPixels(count, index => {
        const u = (index % LEATHER_W) / LEATHER_W
        const v = 1 - Math.floor(index / LEATHER_W) / LEATHER_H
        if (thread[index]) return 255
        // Forearms polish the crown of the roll, unevenly around the table.
        const crest = Math.exp(-(((v - 0.45) / 0.17) ** 2)) * (0.45 + wear(u, v) * 1.1)
        return clamp01(0.86 - (heights[index]! - 180) * 0.002 - Math.max(0, crest) * 0.17) * 255
      })
    }
    case 'table-wood-albedo':
      return woodFields().albedo.slice()
    case 'table-wood-normal':
      return heightToNormalPixels(woodFields().heights, WOOD_W, WOOD_H, 1)
    case 'table-wood-roughness':
      return woodFields().roughness.slice()
    case 'tufted-hide-albedo': {
      const { shade } = tuftFields()
      return greyPixels(TUFT_SIZE * TUFT_SIZE, index => shade[index]!)
    }
    case 'tufted-hide-normal':
      return heightToNormalPixels(tuftFields().heights, TUFT_SIZE, TUFT_SIZE, 3.6)
    default:
      return null
  }
}

/** Frees the shared fields (the scene was torn down). */
export function clearScenePixelCaches() {
  heightFields.clear()
  woodFieldCache = null
  tuftFieldCache = null
  leatherFieldCache = null
}
