/**
 * The per-pixel PBR bakes of the basement theme (wall paneling, concrete
 * floor, ceiling tiles, braided rug, trim wood): pure functions from a recipe
 * to RGBA bytes, with no three.js and no DOM. themeTextures.ts wraps the
 * results in canvases and textures; themeTextureWorker.ts runs them off the
 * main thread. Keeping this file free of three.js keeps the worker's own
 * script small, so it starts (and returns cached pixels) quickly.
 *
 * Changing any pixel here? Cached bakes are keyed by the worker script's
 * content, so a new build re-bakes on its own (themeTextureWorkerCache.ts).
 */

export function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function hash3(x: number, y: number, seed: number) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

type Noise2 = (x: number, y: number) => number

/**
 * Smooth value noise that tiles every (periodX, periodY) lattice cells
 * (integers). The lattice is hashed once up front, so sampling is a few array
 * reads: the bakes run millions of samples.
 */
function valueNoise(periodX: number, periodY: number, seed: number): Noise2 {
  const grid = new Float32Array(periodX * periodY)
  for (let y = 0; y < periodY; y += 1) for (let x = 0; x < periodX; x += 1) grid[y * periodX + x] = hash3(x, y, seed)
  return (x, y) => {
    const xf = Math.floor(x)
    const yf = Math.floor(y)
    let tx = x - xf
    let ty = y - yf
    let x0 = xf % periodX
    if (x0 < 0) x0 += periodX
    let y0 = yf % periodY
    if (y0 < 0) y0 += periodY
    const x1 = x0 + 1 === periodX ? 0 : x0 + 1
    const y1 = y0 + 1 === periodY ? 0 : y0 + 1
    tx = tx * tx * (3 - 2 * tx)
    ty = ty * ty * (3 - 2 * ty)
    const a = grid[y0 * periodX + x0]!
    const b = grid[y0 * periodX + x1]!
    const c = grid[y1 * periodX + x0]!
    const d = grid[y1 * periodX + x1]!
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty
  }
}

/**
 * Bakes a smooth, tileable field on a coarse grid (every `step` pixels) and
 * returns a bilinear sampler in pixel coordinates that wraps at (width, height).
 * Low-frequency noise this way costs one lookup per pixel instead of an fbm.
 */
function gridded(width: number, height: number, step: number, field: (x: number, y: number) => number): Noise2 {
  const gw = Math.round(width / step)
  const gh = Math.round(height / step)
  const grid = new Float32Array(gw * gh)
  for (let j = 0; j < gh; j += 1) for (let i = 0; i < gw; i += 1) grid[j * gw + i] = field(i * step, j * step)
  return (x, y) => {
    const fx = x / step
    const fy = y / step
    const ix = Math.floor(fx)
    const iy = Math.floor(fy)
    const tx = fx - ix
    const ty = fy - iy
    let x0 = ix % gw
    if (x0 < 0) x0 += gw
    let y0 = iy % gh
    if (y0 < 0) y0 += gh
    const x1 = x0 + 1 === gw ? 0 : x0 + 1
    const y1 = y0 + 1 === gh ? 0 : y0 + 1
    const a = grid[y0 * gw + x0]!
    const b = grid[y0 * gw + x1]!
    const c = grid[y1 * gw + x0]!
    const d = grid[y1 * gw + x1]!
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty
  }
}

/** Fractal sum of tileable value noise; x, y in base-octave cells. */
function fbm(periodX: number, periodY: number, seed: number, octaves = 4): Noise2 {
  const layers = Array.from({ length: octaves }, (_, octave) => valueNoise(periodX << octave, periodY << octave, seed + octave * 101))
  const norm = 1 - 0.5 ** octaves
  return (x, y) => {
    let sum = 0
    let amplitude = 0.5
    let frequency = 1
    for (const layer of layers) {
      sum += amplitude * layer(x * frequency, y * frequency)
      amplitude *= 0.5
      frequency *= 2
    }
    return sum / norm
  }
}

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

export interface PbrFields {
  width: number
  height: number
  /** RGBA, 0..255 (sRGB). */
  albedo: Uint8ClampedArray
  /** Height in pixel units (1 = one texel of relief). */
  relief: Float32Array
  /** Roughness 0..1. */
  roughness: Float32Array
}

/** A bake's pixels as RGBA bytes (what a worker hands back). */
export interface BakedPbrPixels {
  albedo: Uint8ClampedArray
  normal: Uint8ClampedArray
  roughness: Uint8ClampedArray | null
}

export interface PbrRecipe {
  width: number
  height: number
  generate: (fields: PbrFields) => void
  /** Multiplies the Sobel slope; 0.125 gives true slopes for pixel-unit heights. */
  normalStrength: number
  /** Skip the roughness texture (uniform surfaces use the material scalar). */
  noRoughness?: boolean
  /**
   * Maps handed back at half the baked size (the pattern is still drawn at full
   * size): a quarter of the GPU memory where nobody can tell from the seats.
   */
  half?: ReadonlyArray<'albedo' | 'normal' | 'roughness'>
}

/** Pixel size of one of a recipe's maps. */
export function recipeMapSize(recipe: PbrRecipe, map: 'albedo' | 'normal' | 'roughness'): readonly [number, number] {
  return recipe.half?.includes(map) ? [recipe.width / 2, recipe.height / 2] : [recipe.width, recipe.height]
}

/** 2x2 box average of RGBA bytes (tiles stay tileable). */
function halved(pixels: Uint8ClampedArray, width: number, height: number) {
  const w = width / 2
  const h = height / 2
  const out = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const from = (y * 2 * width + x * 2) * 4
      const to = (y * w + x) * 4
      for (let c = 0; c < 4; c += 1) {
        out[to + c] = (pixels[from + c]! + pixels[from + 4 + c]! + pixels[from + width * 4 + c]! + pixels[from + width * 4 + 4 + c]!) / 4
      }
    }
  }
  return out
}

/** Tileable Sobel normal map (wraps at the edges so tile seams stay invisible). OpenGL (+Y up) convention. */
export function heightToNormal(relief: Float32Array, width: number, height: number, strength: number) {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    const up = ((y - 1 + height) % height) * width
    const row = y * width
    const down = ((y + 1) % height) * width
    for (let x = 0; x < width; x += 1) {
      const left = (x - 1 + width) % width
      const right = (x + 1) % width
      const tl = relief[up + left]!
      const t = relief[up + x]!
      const tr = relief[up + right]!
      const l = relief[row + left]!
      const r = relief[row + right]!
      const bl = relief[down + left]!
      const b = relief[down + x]!
      const br = relief[down + right]!
      const gx = tr + 2 * r + br - (tl + 2 * l + bl)
      const gy = bl + 2 * b + br - (tl + 2 * t + tr)
      // Canvas rows run down, texture v runs up (flipY), so a rise down the canvas tilts the normal +v.
      const nx = -gx * strength
      const ny = gy * strength
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1)
      const index = (row + x) * 4
      out[index] = (nx * inv * 0.5 + 0.5) * 255
      out[index + 1] = (ny * inv * 0.5 + 0.5) * 255
      out[index + 2] = (inv * 0.5 + 0.5) * 255
      out[index + 3] = 255
    }
  }
  return out
}

/** The per-pixel work of a bake: albedo, Sobel normal and (optionally) roughness, as RGBA bytes. */
export function computePbrPixels(recipe: PbrRecipe): BakedPbrPixels {
  const { width, height } = recipe
  const fields: PbrFields = {
    width,
    height,
    albedo: new Uint8ClampedArray(width * height * 4),
    relief: new Float32Array(width * height),
    roughness: new Float32Array(width * height).fill(1),
  }
  recipe.generate(fields)
  const normal = heightToNormal(fields.relief, width, height, recipe.normalStrength)
  let roughness: Uint8ClampedArray | null = null
  if (!recipe.noRoughness) {
    roughness = new Uint8ClampedArray(width * height * 4)
    for (let index = 0; index < width * height; index += 1) {
      const value = clamp01(fields.roughness[index]!) * 255
      roughness[index * 4] = value
      roughness[index * 4 + 1] = value
      roughness[index * 4 + 2] = value
      roughness[index * 4 + 3] = 255
    }
  }
  const sized = (map: 'albedo' | 'normal' | 'roughness', pixels: Uint8ClampedArray) =>
    recipe.half?.includes(map) ? halved(pixels, width, height) : pixels
  return {
    albedo: sized('albedo', fields.albedo),
    normal: sized('normal', normal),
    roughness: roughness && sized('roughness', roughness),
  }
}

function setPixel(fields: PbrFields, index: number, r: number, g: number, b: number) {
  const offset = index * 4
  fields.albedo[offset] = r
  fields.albedo[offset + 1] = g
  fields.albedo[offset + 2] = b
  fields.albedo[offset + 3] = 255
}

// ---- Basement wood paneling ------------------------------------------------

/**
 * 1970s tongue-and-groove paneling, one 1024 tile = ten boards of uneven width
 * (6.4 x 10 world units on the wall). It wraps both ways, so every board on the
 * wall can start anywhere along its own length (themeProps): no knot or
 * cathedral arch ever lines up with its neighbour's. Narrow V-grooves that fall
 * into warm shadow, not black; growth rings of uneven weight over long fibre
 * streaks; pores, knots and a satin varnish whose sheen varies board to board.
 */
function generatePaneling(fields: PbrFields) {
  const { width: W, height: H, relief, roughness } = fields
  const random = seededRandom(0xba5e)
  const weights = Array.from({ length: 10 }, () => 0.72 + random() * 0.56)
  const total = weights.reduce((sum, value) => sum + value, 0)
  let cursor = 0
  const planks = weights.map((weight, index) => {
    const x0 = Math.round(cursor)
    cursor += (weight / total) * W
    const x1 = Math.round(cursor)
    return {
      x0,
      x1,
      tone: random(),
      hue: random() - 0.5,
      cathedral: random() > 0.5,
      center: 0.25 + random() * 0.5,
      apex: H * random(),
      period: 9 + random() * 9,
      sheen: random(),
      seed: 0x51 + index * 977,
      shift: Math.floor(random() * H),
    }
  })
  planks[planks.length - 1]!.x1 = W
  const warpFbm = fbm(16, 4, 0x3a1, 3)
  const warpNoise = gridded(W, H, 8, (x, y) => warpFbm(x / 64, y / 256))
  const detailNoise = valueNoise(64, 32, 0x3a2)
  // Fibres: a pixel or two wide, a hand long.
  const fibreNoise = valueNoise(512, 8, 0x3a3)
  const streakNoise = valueNoise(128, 4, 0x3a4)
  const poreNoise = valueNoise(512, 64, 0x3a5)
  const toneFbm = fbm(8, 8, 99, 3)
  const toneNoise = gridded(W, H, 8, (x, y) => toneFbm(x / 128, y / 128))
  const owner = new Int16Array(W)
  planks.forEach((plank, index) => owner.fill(index, plank.x0, plank.x1))
  const knots = Array.from({ length: 5 }, () => {
    const plank = planks[Math.floor(random() * planks.length)]!
    return {
      x: plank.x0 + (plank.x1 - plank.x0) * (0.3 + random() * 0.4),
      y: H * random(),
      r: 4 + random() * 7,
      plank,
    }
  })
  /** Signed distance down the tile, the short way round. */
  const wrapped = (d: number) => d - Math.round(d / H) * H

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const index = y * W + x
      const plank = planks[owner[x]!]!
      const sy = y + plank.shift
      const u = x - plank.x0
      const plankWidth = plank.x1 - plank.x0
      const edge = Math.min(u + 0.5, plankWidth - u - 0.5)
      // V-groove: under two pixels of floor, a short bevel, then a rounded-over face.
      const face = smooth(0.6, 4, edge)
      const roll = smooth(0, 16, edge)

      const warp = (warpNoise(x, sy) - 0.5) * 34 + (detailNoise(x / 16, sy / 32) - 0.5) * 6
      let field = u + warp
      if (plank.cathedral) {
        const du = u - plankWidth * plank.center
        const rise = Math.abs(wrapped(y - plank.apex)) * 0.15
        field = Math.sqrt(du * du + rise * rise) + warp
      }
      let knotCore = 0
      for (const knot of knots) {
        if (knot.plank !== plank) continue
        const dx = (x - knot.x) / knot.r
        const dy = wrapped(y - knot.y) / (knot.r * 1.7)
        const d2 = dx * dx + dy * dy
        if (d2 > 16) continue
        field += 14 * Math.exp(-d2 * 0.35)
        knotCore = Math.max(knotCore, 1 - smooth(0.4, 1.2, Math.sqrt(d2)))
      }
      // Each growth ring has its own weight: even stripes read as corduroy, not wood.
      const ringAt = field / plank.period
      const ringIndex = Math.round(ringAt)
      const ring = 0.5 + 0.5 * Math.cos((ringAt - ringIndex) * Math.PI * 2)
      const late = ring * ring * ring * (0.15 + 0.85 * hash3(ringIndex, 3, plank.seed))
      const fibre = fibreNoise(x / 2, sy / 128) - 0.5
      const streak = streakNoise((x + warp * 0.6) / 8, sy / 256) - 0.5
      const pore = smooth(0.76, 0.97, poreNoise(x / 2, sy / 16))
      const tone = toneNoise(x, sy) - 0.5

      let shade = 0.92 - 0.2 * late + 0.13 * fibre + 0.2 * streak - 0.1 * pore + tone * 0.2
      shade *= 1 - 0.5 * knotCore
      shade *= 0.9 + 0.1 * roll
      const groove = 0.42 + 0.58 * face
      const redder = 1 + plank.hue * 0.07 + streak * 0.05
      const r = (102 + plank.tone * 40) * shade * groove * redder
      const g = (64 + plank.tone * 28) * shade * groove
      const b = (38 + plank.tone * 16) * shade * groove * (2 - redder)
      setPixel(fields, index, r, g, b)

      relief[index] = face * 1.5 + roll * 0.9 + late * 0.3 - pore * 0.2 + knotCore * 0.5 + fibre * 0.25
      // Grooves hold dust, so they stay dull: polished bevels sparkle as dashed white hairlines.
      roughness[index] = 0.45 + plank.sheen * 0.14 + tone * 0.18 + late * 0.06 + pore * 0.08 + (1 - face) * 0.5
    }
  }
}

// ---- Basement concrete floor -----------------------------------------------

/**
 * Sealed basement slab, one 1024 tile = 8 x 8 world units with a saw-cut
 * control joint on the tile edge. Mottled cement, aggregate flecks and pits,
 * hairline cracks, oil and water stains, and a patchy sealer so highlights break
 * up instead of smearing into one sheen.
 */
function generateConcrete(fields: PbrFields) {
  const { width: W, height: H, relief, roughness } = fields
  const random = seededRandom(0xf100)
  // Cracks: random walks drawn into a mask, wrapped so they tile.
  const crackMask = new Float32Array(W * H)
  const mark = (px: number, py: number, value: number) => {
    const x = ((Math.round(px) % W) + W) % W
    const y = ((Math.round(py) % H) + H) % H
    const index = y * W + x
    if (crackMask[index]! < value) crackMask[index] = value
  }
  for (let crack = 0; crack < 7; crack += 1) {
    let px = random() * W
    let py = random() * H
    let angle = random() * Math.PI * 2
    const steps = 120 + random() * 260
    for (let step = 0; step < steps; step += 1) {
      angle += (random() - 0.5) * 0.7
      px += Math.cos(angle) * 1.6
      py += Math.sin(angle) * 1.6
      mark(px, py, 1)
      mark(px + 1, py, 0.45)
      mark(px, py + 1, 0.45)
      if (random() < 0.01) angle += (random() - 0.5) * 2
    }
  }
  const stains = Array.from({ length: 9 }, () => ({
    x: random() * W,
    y: random() * H,
    r: 40 + random() * 120,
    oil: random() > 0.45,
  }))

  const largeFbm = fbm(4, 4, 11, 4)
  const midFbm = fbm(16, 16, 23, 3)
  const sealerFbm = fbm(8, 8, 53, 3)
  const largeNoise = gridded(W, H, 8, (x, y) => largeFbm(x / 256, y / 256))
  const midNoise = gridded(W, H, 4, (x, y) => midFbm(x / 64, y / 64))
  const sealerNoise = gridded(W, H, 8, (x, y) => sealerFbm(x / 128, y / 128))
  const fineNoise = valueNoise(W / 4, H / 4, 37)

  // Stains are splatted over their own (wrapped) bounding boxes, not tested per pixel.
  const stainDarkField = new Float32Array(W * H)
  const stainGlossField = new Float32Array(W * H)
  const tideField = new Float32Array(W * H)
  for (const stain of stains) {
    const reach = Math.ceil(stain.r * 1.7)
    for (let oy = -reach; oy <= reach; oy += 1) {
      const y = (((Math.round(stain.y) + oy) % H) + H) % H
      for (let ox = -reach; ox <= reach; ox += 1) {
        const x = (((Math.round(stain.x) + ox) % W) + W) % W
        const d = Math.sqrt(ox * ox + oy * oy) / stain.r + (midNoise(x, y) - 0.5) * 0.7
        if (d > 1.3) continue
        const index = y * W + x
        if (stain.oil) {
          const body = 1 - smooth(0.3, 1, d)
          stainDarkField[index] = Math.max(stainDarkField[index]!, body * 0.34)
          stainGlossField[index] = Math.max(stainGlossField[index]!, body)
        } else {
          const ring = d - 0.95
          tideField[index] = Math.max(tideField[index]!, Math.exp(-(ring * ring) / 0.004) * 0.5)
          stainDarkField[index] = Math.max(stainDarkField[index]!, (1 - smooth(0.4, 1, d)) * 0.08)
        }
      }
    }
  }

  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const index = y * W + x
      const large = largeNoise(x, y)
      const mid = midNoise(x, y)
      const fine = fineNoise(x / 4, y / 4)
      const fleck = hash3(x, y, 0xf1)
      const sealer = smooth(0.48, 0.66, sealerNoise(x, y))
      const stainDark = stainDarkField[index]!
      const stainGloss = stainGlossField[index]!
      const tide = tideField[index]!
      // Saw-cut control joints on the tile edges.
      const jointDistance = Math.min(x, W - x, y, H - y)
      const joint = 1 - smooth(1.5, 4.5 + fine * 1.5, jointDistance)
      const crack = crackMask[index]!
      const pit = fleck < 0.012 ? 1 : 0
      const light = fleck > 0.986 ? 1 : 0

      let shade = 0.78 + large * 0.36 + (mid - 0.5) * 0.2 + (fine - 0.5) * 0.08
      shade *= 1 - stainDark
      shade *= 1 - tide * 0.35
      shade *= 1 - crack * 0.4 - joint * 0.55 - pit * 0.3
      shade += light * 0.16
      const warm = (large - 0.5) * 6
      setPixel(fields, index, 70 * shade + warm, 66 * shade + warm * 0.6, 60 * shade)

      relief[index] = (large - 0.5) * 6 + (fine - 0.5) * 0.5 - crack * 1.4 - joint * 3.2 - pit * 1.2 + light * 0.3
      roughness[index] = 0.82 + (mid - 0.5) * 0.24 - sealer * 0.28 - stainGloss * 0.32 + tide * 0.15
        + crack * 0.15 + joint * 0.15
    }
  }
}

// ---- Basement drop ceiling ---------------------------------------------------

/**
 * Lay-in acoustic ceiling: one tile = two 2x4 panels side by side (2.5 x 2.6
 * world units at the ceiling's repeat), on a painted T-bar grid that hangs a
 * little below the fissured mineral-fibre panels.
 */
function generateCeiling(fields: PbrFields) {
  const { width: W, height: H, relief, roughness } = fields
  const half = W / 2
  const wormNoise = [valueNoise(W / 4, H / 4, 71), valueNoise(W / 4, H / 4, 72)] as const
  const mottleFbm = fbm(W / 64, H / 64, 83, 3)
  const mottleNoise = gridded(W, H, 4, (x, y) => mottleFbm(x / 64, y / 64))
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const index = y * W + x
      const panel = x < half ? 0 : 1
      const barDistance = Math.min(x % half, half - (x % half), y, H - y)
      const bar = 1 - smooth(8, 10, barDistance)
      const gap = Math.exp(-((barDistance - 11) ** 2) / 2.5)
      const worm = wormNoise[panel]!(x / 4, y / 4)
      const fissure = smooth(0.9, 0.97, 1 - Math.abs(worm * 2 - 1))
      const pin = hash3(x, y, 0xce1) > 0.994 ? 1 : 0
      const mottle = mottleNoise(x, y)
      // Panels sag a touch in the middle and pick up a faint age tint.
      const px = (x % half) / half - 0.5
      const py = y / H - 0.5
      const sag = 1 - (px * px * 4 + py * py * 4) * 0.5
      const panelTint = panel ? 0.97 : 1
      if (bar > 0.5) {
        const shade = 0.98 + (mottle - 0.5) * 0.04
        setPixel(fields, index, 226 * shade, 222 * shade, 212 * shade)
      } else {
        let shade = (0.9 + (mottle - 0.5) * 0.12) * panelTint
        shade *= 1 - fissure * 0.32 - pin * 0.25 - gap * 0.3
        shade *= 0.95 + 0.05 * sag
        setPixel(fields, index, 206 * shade, 200 * shade, 186 * shade)
      }
      relief[index] = bar * 4 - fissure * 1.2 - pin * 0.8 - sag * 1.5
      roughness[index] = bar > 0.5 ? 0.5 : 0.96
    }
  }
}

// ---- Braided rag rug ---------------------------------------------------------

/**
 * A big oval braided rag rug (the classic basement rug). The texture holds a
 * circle that the rug mesh stretches into an oval: concentric three-strand
 * braids, each strand a lobe with its own colour, a binding round the edge,
 * fibre fuzz, and wear and fading where the chairs scrape.
 */
function generateRug(fields: PbrFields) {
  const { width: W, height: H, relief } = fields
  const rings = 34
  const palette: Array<[number, number, number]> = [
    [138, 62, 38], [96, 60, 38], [164, 132, 88], [94, 90, 50], [48, 54, 74], [184, 166, 128], [110, 38, 42], [70, 46, 32],
  ]
  const bands = Array.from({ length: rings }, (_, ring) => {
    const band = Math.floor(ring / 3)
    const main = palette[Math.floor(hash3(band, 1, 0x7a9) * palette.length)]!
    const accent = palette[Math.floor(hash3(ring, 2, 0x7a9) * palette.length)]!
    const third = hash3(ring, 3, 0x7a9) > 0.5 ? main : palette[Math.floor(hash3(ring, 4, 0x7a9) * palette.length)]!
    // A multiple of three so the three strand colours stay in step across the atan2 wrap.
    const lobes = Math.max(6, Math.round((2 * Math.PI * ((ring + 0.5) / rings) * (W / 2)) / 60) * 3)
    return { colors: [main, accent, third] as const, lobes }
  })
  const cx = W / 2
  const cy = H / 2
  const fuzzNoise = valueNoise(W / 2, H / 2, 0x51)
  const wearFbm = fbm(W / 64, H / 64, 0x3e, 3)
  const wearNoise = gridded(W, H, 8, (x, y) => wearFbm(x / 64, y / 64))
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const index = y * W + x
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const rho = Math.sqrt(dx * dx + dy * dy) / (W / 2)
      const q = Math.min(rings - 0.001, rho * rings)
      const ring = Math.floor(q)
      const across = q - ring
      const band = bands[ring]!
      const turn = (Math.atan2(dy, dx) / (Math.PI * 2) + 0.5) * band.lobes
      const side = across < 0.5 ? 0 : 1
      const local = side ? (across - 0.5) * 2 : across * 2
      const tilt = side ? 0.55 : -0.55
      const lobeCoord = turn + side * 0.5 + (local - 0.5) * tilt
      const lobeIndex = Math.floor(lobeCoord)
      const t = lobeCoord - lobeIndex
      const lobeSin = Math.sin(Math.PI * t)
      const lobe = lobeSin * (1.45 - 0.45 * lobeSin) * Math.sqrt(Math.sin(Math.PI * local))
      const crossSin = Math.sin(Math.PI * across)
      const cross = crossSin * (1.5 - 0.5 * crossSin)
      const strand = (((lobeIndex * 2 + side) % 3) + 3) % 3
      const [r, g, b] = band.colors[strand]!
      const fuzz = fuzzNoise(x / 2, y / 2) - 0.5
      const twist = 0.5 + 0.5 * Math.sin((t * 5 + local * 2) * Math.PI * 2)
      // Chair traffic ring wears and fades the braid around the table.
      const wear = smooth(0.45, 0.62, rho) * (1 - smooth(0.7, 0.85, rho)) * wearNoise(x, y)
      let shade = 0.64 + 0.42 * (lobe * 0.7 + cross * 0.3) + fuzz * 0.12 + (twist - 0.5) * 0.06
      shade *= rho > 0.975 ? 0.55 : 1
      const fade = wear * 0.35
      setPixel(
        fields,
        index,
        (r * (1 - fade) + 150 * fade) * shade,
        (g * (1 - fade) + 132 * fade) * shade,
        (b * (1 - fade) + 108 * fade) * shade
      )
      relief[index] = (cross * 3 + lobe * 3.2 + fuzz * 0.6 + twist * 0.25) * (rho > 1 ? 0 : 1)
    }
  }
}

export const PBR_RECIPES = {
  'basement-paneling': { width: 1024, height: 1024, generate: generatePaneling, normalStrength: 0.2, half: ['roughness'] },
  'basement-floor': { width: 1024, height: 1024, generate: generateConcrete, normalStrength: 0.16, half: ['albedo', 'normal', 'roughness'] },
  'basement-ceiling': { width: 512, height: 512, generate: generateCeiling, normalStrength: 0.18 },
  'basement-rug': { width: 1024, height: 1024, generate: generateRug, normalStrength: 0.22, noRoughness: true, half: ['normal'] },
} satisfies Record<string, PbrRecipe>

type PbrKind = keyof typeof PBR_RECIPES

/** Bakes that are not a surface kind of their own (the worker still finds them by name). */
export const EXTRA_PBR_RECIPES: Record<string, PbrRecipe> = {
  'basement-trim': { width: 512, height: 512, generate: generateTrimWood, normalStrength: 0.25 },
}

export function recipeForKey(key: string): PbrRecipe | null {
  if (Object.prototype.hasOwnProperty.call(PBR_RECIPES, key)) return PBR_RECIPES[key as PbrKind]
  return EXTRA_PBR_RECIPES[key] ?? null
}

/**
 * The per-pixel work of a named bake, with no DOM involved: what
 * themeTextureWorker.ts runs off the main thread. Null for an unknown name.
 */
export function computeNamedPbrPixels(key: string): BakedPbrPixels | null {
  const recipe = recipeForKey(key)
  return recipe ? computePbrPixels(recipe) : null
}

/**
 * What a named bake depends on, as text (size, strength, generator source):
 * part of the key its cached pixels are stored under (themeTextureWorkerCache.ts).
 */
export function namedPbrRecipeSignature(key: string): string | null {
  const recipe = recipeForKey(key)
  if (!recipe) return null
  return `${recipe.width}x${recipe.height}|${recipe.normalStrength}|${recipe.noRoughness ? 1 : 0}|${recipe.half?.join() ?? ''}|${recipe.generate.toString()}`
}

/** Pixel count of a named bake's albedo (0 for an unknown name). */
export function namedPbrPixelCount(key: string): number {
  const recipe = recipeForKey(key)
  if (!recipe) return 0
  const [width, height] = recipeMapSize(recipe, 'albedo')
  return width * height
}

/**
 * Stained pine for the trim, grain running along u. The trim geometry gets
 * world-scaled box UVs, so one 512 tile covers about 2 x 2 world units.
 */
function generateTrimWood(fields: PbrFields) {
  const { width: W, height: H, relief, roughness } = fields
  const warpFbm = fbm(W / 128, H / 32, 0x71, 3)
  const warpNoise = gridded(W, H, 4, (x, y) => warpFbm(x / 128, y / 32))
  const poreNoise = valueNoise(W / 16, H / 2, 0x72)
  const toneFbm = fbm(W / 64, H / 64, 0x73, 3)
  const toneNoise = gridded(W, H, 8, (x, y) => toneFbm(x / 64, y / 64))
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const index = y * W + x
      const warp = (warpNoise(x, y) - 0.5) * 30
      const ring = 0.5 + 0.5 * Math.sin(((y + warp) / 9) * Math.PI * 2)
      const late = ring * ring * ring * ring
      const pore = smooth(0.74, 0.95, poreNoise(x / 16, y / 2))
      const tone = toneNoise(x, y)
      const shade = 0.86 - 0.3 * late - 0.1 * pore + (tone - 0.5) * 0.2
      setPixel(fields, index, 200 * shade, 168 * shade, 136 * shade)
      relief[index] = late * 0.5 - pore * 0.3
      roughness[index] = 0.5 + (tone - 0.5) * 0.14 + pore * 0.1 + late * 0.06
    }
  }
}
