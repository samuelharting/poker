import * as THREE from 'three'
import { drawSuit, type FeltLayout } from './sceneTextures'
import type { FeltPalette, NeonSpec, ThemeTextureKind } from './tableThemes'
import { isTexturePaintDeferred, queueTexturePaint, trackAsyncTexturePaint } from './texturePaintQueue'

/**
 * Canvas-painted textures for the table themes. Like the lounge's own art,
 * nothing ships as an image: every surface is drawn at runtime. Unlike the
 * lounge's cached textures, these belong to the active theme, so each one is
 * pushed into a `sink` and disposed when the theme is switched away.
 *
 * Without a DOM (unit tests) every painter returns a 1x1 placeholder so theme
 * builders stay runnable.
 */

export type TextureSink = THREE.Texture[]

function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

interface PaintOptions {
  repeat?: readonly [number, number]
  /** Colour data (default) or linear data such as bump and roughness. */
  linear?: boolean
  anisotropy?: number
}

function placeholderTexture() {
  const texture = new THREE.DataTexture(new Uint8Array([24, 24, 28, 255]), 1, 1)
  texture.needsUpdate = true
  return texture
}

function paint(
  sink: TextureSink,
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
  options: PaintOptions = {}
): THREE.Texture {
  let texture: THREE.Texture
  if (typeof document === 'undefined') {
    texture = placeholderTexture()
  } else {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (context) draw(context, width, height)
    texture = new THREE.CanvasTexture(canvas)
  }
  return finishTexture(sink, texture, options)
}

/**
 * Canvases whose bake is still queued (texturePaintQueue.ts), with the textures
 * already wrapped around them: each is re-uploaded once the pixels are in.
 */
const unpaintedCanvases = new Map<HTMLCanvasElement, THREE.Texture[]>()

/** Wraps a cached canvas (painted, or about to be) in a fresh texture the sink owns. */
function wrapCanvas(sink: TextureSink, canvas: HTMLCanvasElement | null, options: PaintOptions = {}) {
  const texture = finishTexture(sink, canvas ? new THREE.CanvasTexture(canvas) : placeholderTexture(), options)
  if (canvas) unpaintedCanvases.get(canvas)?.push(texture)
  return texture
}

function finishTexture(sink: TextureSink, texture: THREE.Texture, options: PaintOptions) {
  texture.colorSpace = options.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace
  texture.anisotropy = options.anisotropy ?? 8
  if (options.repeat) {
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.repeat.set(options.repeat[0], options.repeat[1])
  }
  // Static transform: no per-frame uv matrix rebuild (call updateMatrix after changing repeat).
  texture.matrixAutoUpdate = false
  texture.updateMatrix()
  sink.push(texture)
  return texture
}

// ---------------------------------------------------------------------------
// Procedural PBR: per-pixel fields (albedo, height, roughness) baked once into
// canvases, a Sobel pass turning height into a tangent-space normal map. The
// canvases are cached per recipe; every build wraps them in its own textures so
// a theme switch can dispose those freely.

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

interface PbrFields {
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

/**
 * Off-thread baker for the named recipes, when the page has one (see
 * themeTextureWorkerClient.ts; the room installs it). It is injected rather
 * than imported so the worker's own bundle, which includes this module, does
 * not contain the code that starts workers. Resolves to null when the bake has
 * to happen on the main thread after all.
 */
type PbrWorkerBaker = (key: string) => Promise<BakedPbrPixels | null>
let pbrWorkerBaker: PbrWorkerBaker | null = null

export function setPbrWorkerBaker(baker: PbrWorkerBaker | null) {
  pbrWorkerBaker = baker
}

interface PbrCanvases {
  albedo: HTMLCanvasElement
  normal: HTMLCanvasElement
  roughness: HTMLCanvasElement | null
}

interface PbrRecipe {
  width: number
  height: number
  generate: (fields: PbrFields) => void
  /** Multiplies the Sobel slope; 0.125 gives true slopes for pixel-unit heights. */
  normalStrength: number
  /** Skip the roughness texture (uniform surfaces use the material scalar). */
  noRoughness?: boolean
}

const pbrCache = new Map<string, PbrCanvases | null>()

/** Tileable Sobel normal map (wraps at the edges so tile seams stay invisible). OpenGL (+Y up) convention. */
function heightToNormal(relief: Float32Array, width: number, height: number, strength: number) {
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

function blankCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function putPixels(canvas: HTMLCanvasElement, pixels: Uint8ClampedArray) {
  const context = canvas.getContext('2d')
  if (!context) return false
  const image = context.createImageData(canvas.width, canvas.height)
  image.data.set(pixels)
  context.putImageData(image, 0, 0)
  return true
}

function canvasFromPixels(width: number, height: number, pixels: Uint8ClampedArray) {
  const canvas = blankCanvas(width, height)
  return putPixels(canvas, pixels) ? canvas : null
}

/** The per-pixel work of a bake: albedo, Sobel normal and (optionally) roughness, as RGBA bytes. */
function computePbrPixels(recipe: PbrRecipe): BakedPbrPixels {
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
  return { albedo: fields.albedo, normal, roughness }
}

/**
 * Bakes (once) and returns the canvases for a recipe, or null without a DOM /
 * 2D context. While a room is warming up the pixels are computed later (see
 * texturePaintQueue.ts): the canvases come back blank and every texture
 * wrapped around them is re-uploaded once they are painted.
 */
function bakePbr(key: string, recipe: PbrRecipe): PbrCanvases | null {
  if (pbrCache.has(key)) return pbrCache.get(key) ?? null
  if (typeof document === 'undefined') return null
  const probe = document.createElement('canvas').getContext('2d')
  if (!probe) {
    pbrCache.set(key, null)
    return null
  }
  const { width, height } = recipe
  if (isTexturePaintDeferred()) {
    const baked: PbrCanvases = {
      albedo: blankCanvas(width, height),
      normal: blankCanvas(width, height),
      roughness: recipe.noRoughness ? null : blankCanvas(width, height),
    }
    const canvases = [baked.albedo, baked.normal, baked.roughness].filter((canvas): canvas is HTMLCanvasElement => canvas !== null)
    for (const canvas of canvases) unpaintedCanvases.set(canvas, [])
    pbrCache.set(key, baked)
    const finish = trackAsyncTexturePaint()
    const apply = (pixels: BakedPbrPixels) => {
      putPixels(baked.albedo, pixels.albedo)
      putPixels(baked.normal, pixels.normal)
      if (baked.roughness && pixels.roughness) putPixels(baked.roughness, pixels.roughness)
      for (const canvas of canvases) {
        for (const texture of unpaintedCanvases.get(canvas) ?? []) texture.needsUpdate = true
        unpaintedCanvases.delete(canvas)
      }
      finish()
    }
    // A worker bakes it when it can (the named recipes below); otherwise the
    // main thread does, between frames, as part of the paint queue.
    const onMainThread = () => queueTexturePaint(() => apply(computePbrPixels(recipe)), key)
    if (pbrWorkerBaker && recipeForKey(key) === recipe) {
      const startedAt = performance.now()
      pbrWorkerBaker(key).then(pixels => {
        if (!pixels || pixels.albedo.length !== width * height * 4) {
          onMainThread()
          return
        }
        apply(pixels)
        try {
          performance.measure(`p3d-bake-worker:${key}`, { start: startedAt, end: performance.now() })
        } catch {
          // Timeline entries are a diagnostic nicety only.
        }
      }, onMainThread)
    } else {
      onMainThread()
    }
    return baked
  }
  const pixels = computePbrPixels(recipe)
  const albedo = canvasFromPixels(width, height, pixels.albedo)
  const normal = canvasFromPixels(width, height, pixels.normal)
  const roughness = pixels.roughness ? canvasFromPixels(width, height, pixels.roughness) : null
  const baked = albedo && normal ? { albedo, normal, roughness } : null
  pbrCache.set(key, baked)
  return baked
}

export interface SurfaceSet {
  map: THREE.Texture
  normalMap: THREE.Texture | null
  roughnessMap: THREE.Texture | null
}

function wrapSet(sink: TextureSink, baked: PbrCanvases | null, options: PaintOptions): SurfaceSet {
  const map = wrapCanvas(sink, baked?.albedo ?? null, options)
  if (!baked) return { map, normalMap: null, roughnessMap: null }
  return {
    map,
    normalMap: wrapCanvas(sink, baked.normal, { ...options, linear: true }),
    roughnessMap: baked.roughness ? wrapCanvas(sink, baked.roughness, { ...options, linear: true }) : null,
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
 * (6.4 x 10 world units on the back wall, so the tile's top seam sits above the
 * ceiling). Real V-grooves with bevelled shoulders, flat-sawn and cathedral
 * grain, pores, knots, a satin varnish whose sheen varies board to board, and
 * kick scuffs plus damp darkening along the bottom where it meets the floor.
 */
function generatePaneling(fields: PbrFields) {
  const { width: W, height: H, relief, roughness } = fields
  const random = seededRandom(0xba5e)
  const weights = Array.from({ length: 10 }, () => 0.72 + random() * 0.56)
  const total = weights.reduce((sum, value) => sum + value, 0)
  let cursor = 0
  const planks = weights.map(weight => {
    const x0 = Math.round(cursor)
    cursor += (weight / total) * W
    const x1 = Math.round(cursor)
    return {
      x0,
      x1,
      tone: random(),
      cathedral: random() > 0.45,
      center: 0.3 + random() * 0.4,
      apex: H * (0.08 + random() * 0.75),
      period: 6 + random() * 7,
      sheen: random(),
      seed: Math.floor(random() * 100000),
    }
  })
  planks[planks.length - 1]!.x1 = W
  // Shared noise, decorrelated per board by a vertical shift (the tile wraps in y).
  const warpFbm = fbm(16, 4, 0x3a1, 3)
  const warpNoise = gridded(W, H, 8, (x, y) => warpFbm(x / 64, y / 256))
  const detailNoise = valueNoise(64, 32, 0x3a2)
  const poreNoise = valueNoise(512, 64, 0x3a3)
  const toneFbm = fbm(8, 8, 99, 3)
  const toneNoise = gridded(W, H, 8, (x, y) => toneFbm(x / 128, y / 128))
  const shifts = planks.map(plank => (plank.seed % 997) / 997 * H)
  const scuffNoise = valueNoise(32, 512, 451)
  const owner = new Int16Array(W)
  planks.forEach((plank, index) => owner.fill(index, plank.x0, plank.x1))
  const knots = Array.from({ length: 6 }, () => {
    const plank = planks[Math.floor(random() * planks.length)]!
    return {
      x: plank.x0 + (plank.x1 - plank.x0) * (0.25 + random() * 0.5),
      y: H * (0.1 + random() * 0.78),
      r: 5 + random() * 8,
      plank,
    }
  })

  for (let y = 0; y < H; y += 1) {
    const v = y / H
    // Kick zone just above the baseboard (world y about -1.7..-1.1) and damp at the very bottom.
    const kickZone = smooth(0.88, 0.93, v) * (1 - smooth(0.975, 0.99, v))
    const damp = smooth(0.86, 1, v)
    const ceilingShade = 1 - 0.14 * (1 - smooth(0.04, 0.1, v))
    for (let x = 0; x < W; x += 1) {
      const index = y * W + x
      const plank = planks[owner[x]!]!
      const shift = shifts[owner[x]!]!
      const u = x - plank.x0
      const plankWidth = plank.x1 - plank.x0
      // V-groove: 2px floor, 4px bevelled shoulder on each board edge.
      const edge = Math.min(u + 0.5, plankWidth - u - 0.5)
      const face = smooth(1.5, 6, edge)

      const warp = (warpNoise(x, y + shift) - 0.5) * 28 + (detailNoise(x / 16, (y + shift) / 32) - 0.5) * 5
      let field: number
      if (plank.cathedral) {
        const du = u - plankWidth * plank.center
        const rise = Math.max(0, plank.apex - y) * 0.16
        field = Math.sqrt(du * du + rise * rise) + warp
      } else {
        field = u + warp
      }
      let knotCore = 0
      for (const knot of knots) {
        if (knot.plank !== plank) continue
        const dx = (x - knot.x) / knot.r
        const dy = (y - knot.y) / (knot.r * 1.7)
        const d2 = dx * dx + dy * dy
        if (d2 > 16) continue
        field += 14 * Math.exp(-d2 * 0.35)
        knotCore = Math.max(knotCore, 1 - smooth(0.5, 1.1, Math.sqrt(d2)))
      }
      const ring = 0.5 + 0.5 * Math.sin((field / plank.period) * Math.PI * 2)
      const ring2 = ring * ring
      const late = ring2 * ring2 * ring
      const pore = smooth(0.72, 0.95, poreNoise(x / 2, (y + shift) / 16))
      const tone = toneNoise(x, y)
      const scuff = kickZone > 0 ? kickZone * smooth(0.62, 0.8, scuffNoise(x / 32, y / 2)) : 0

      // Grain kept soft: at full contrast the cathedral figure read as a cartoon woodcut from the seats.
      let shade = 0.94 - 0.2 * late - 0.1 * pore + (tone - 0.5) * 0.2 + 0.04 * (1 - ring)
      shade *= 1 - 0.55 * knotCore
      shade *= 0.32 + 0.68 * face
      shade *= (1 - 0.2 * damp) * ceilingShade
      shade += scuff * 0.16
      const r = (104 + plank.tone * 36) * shade
      const g = (65 + plank.tone * 24) * shade
      const b = (37 + plank.tone * 14) * shade
      setPixel(fields, index, r, g, b)

      relief[index] = face * 3 + late * 0.35 - pore * 0.2 + knotCore * 0.5 - scuff * 0.3
      roughness[index] = 0.44 + plank.sheen * 0.14 + (tone - 0.5) * 0.16 + late * 0.06 + pore * 0.08
        + (1 - face) * 0.4 + scuff * 0.3 + damp * 0.12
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

const PBR_RECIPES = {
  'basement-paneling': { width: 1024, height: 1024, generate: generatePaneling, normalStrength: 0.2 },
  'basement-floor': { width: 1024, height: 1024, generate: generateConcrete, normalStrength: 0.16 },
  'basement-ceiling': { width: 512, height: 512, generate: generateCeiling, normalStrength: 0.18 },
  'basement-rug': { width: 1024, height: 1024, generate: generateRug, normalStrength: 0.22, noRoughness: true },
} satisfies Record<string, PbrRecipe>

type PbrKind = keyof typeof PBR_RECIPES

/** Bakes that are not a surface kind of their own (the worker still finds them by name). */
const EXTRA_PBR_RECIPES: Record<string, PbrRecipe> = {
  'basement-trim': { width: 512, height: 512, generate: generateTrimWood, normalStrength: 0.25 },
}

function recipeForKey(key: string): PbrRecipe | null {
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

function isPbrKind(kind: string): kind is PbrKind {
  return kind in PBR_RECIPES
}

/**
 * Board edges of the paneling tile as fractions of its width (0 first, 1
 * last): the same layout generatePaneling draws (same seed, same first ten
 * draws). The prop layer splits its paneling sheets on these so a recoloured
 * board stops exactly at a groove.
 */
export function basementPanelingBoardEdges(): number[] {
  const random = seededRandom(0xba5e)
  const weights = Array.from({ length: 10 }, () => 0.72 + random() * 0.56)
  const total = weights.reduce((sum, value) => sum + value, 0)
  const edges = [0]
  let cursor = 0
  for (const weight of weights) {
    cursor += weight / total
    edges.push(Math.round(cursor * 1024) / 1024)
  }
  edges[edges.length - 1] = 1
  return edges
}

/** The braided rug's albedo + normal (its roughness is uniform). */
export function createBasementRugSet(sink: TextureSink, anisotropy = 8): SurfaceSet {
  return wrapSet(sink, bakePbr('basement-rug', PBR_RECIPES['basement-rug']), { anisotropy })
}

function displayFont() {
  if (typeof document === 'undefined') return "'Arial Black', sans-serif"
  const variable = getComputedStyle(document.documentElement).getPropertyValue('--font-unbounded').trim()
  return variable ? `${variable}, 'Arial Black', sans-serif` : "'Arial Black', sans-serif"
}

// ---------------------------------------------------------------------------
// Felt

/** The printed felt in a theme's colours. Same layout and UVs as the stock felt. */
export function createThemedFeltTexture(sink: TextureSink, layout: FeltLayout, palette: FeltPalette) {
  const width = 2048
  const height = Math.round(width * (layout.semiZ / layout.semiX))
  return paint(sink, width, height, (context) => {
    const toX = (worldX: number) => ((worldX + layout.semiX) / (layout.semiX * 2)) * width
    const toY = (worldZ: number) => ((worldZ + layout.semiZ) / (layout.semiZ * 2)) * height
    const scaleX = width / (layout.semiX * 2)
    const scaleY = height / (layout.semiZ * 2)
    const random = seededRandom(0x7e17)

    const pool = context.createRadialGradient(width / 2, height * 0.46, height * 0.08, width / 2, height / 2, width * 0.56)
    pool.addColorStop(0, palette.pool[0])
    pool.addColorStop(0.55, palette.pool[1])
    pool.addColorStop(1, palette.pool[2])
    context.fillStyle = pool
    context.fillRect(0, 0, width, height)

    context.globalAlpha = 0.07
    for (let fibre = 0; fibre < 20000; fibre += 1) {
      context.fillStyle = random() > 0.5 ? '#ffffff' : '#000008'
      context.fillRect(random() * width, random() * height, 1 + random() * 3, 1)
    }
    context.globalAlpha = 1

    for (let blotch = 0; blotch < 50; blotch += 1) {
      const bx = random() * width
      const by = random() * height
      const br = width * (0.03 + random() * 0.06)
      const blot = context.createRadialGradient(bx, by, 0, bx, by, br)
      blot.addColorStop(0, random() > 0.5 ? `rgba(${palette.highlight}, 0.05)` : `rgba(${palette.shade}, 0.07)`)
      blot.addColorStop(1, 'rgba(0, 0, 0, 0)')
      context.fillStyle = blot
      context.fillRect(bx - br, by - br, br * 2, br * 2)
    }

    // Pinstripe just inside the rail, then the betting line.
    context.strokeStyle = `rgba(${palette.line}, 0.3)`
    context.lineWidth = 3
    context.beginPath()
    context.ellipse(width / 2, height / 2, width / 2 - 34, height / 2 - 34, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = `rgba(${palette.shade}, 0.35)`
    context.lineWidth = 10
    context.beginPath()
    context.ellipse(width / 2, height / 2, width / 2 - 48, height / 2 - 48, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = `rgba(${palette.line}, 0.6)`
    context.lineWidth = 7
    context.beginPath()
    context.ellipse(width / 2, height / 2, layout.lineX * scaleX, layout.lineZ * scaleY, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = `rgba(${palette.line}, 0.22)`
    context.lineWidth = 3
    context.beginPath()
    context.ellipse(width / 2, height / 2, layout.lineX * scaleX + 22, layout.lineZ * scaleY + 22, 0, 0, Math.PI * 2)
    context.stroke()

    const cardW = layout.cardWidth * scaleX
    const cardH = layout.cardDepth * scaleY
    context.fillStyle = `rgba(${palette.shade}, 0.14)`
    for (const worldX of layout.boardXs) {
      const x = toX(worldX) - cardW / 2
      const y = toY(layout.boardZ) - cardH / 2
      const r = cardW * 0.1
      context.beginPath()
      context.moveTo(x + r, y)
      context.arcTo(x + cardW, y, x + cardW, y + cardH, r)
      context.arcTo(x + cardW, y + cardH, x, y + cardH, r)
      context.arcTo(x, y + cardH, x, y, r)
      context.arcTo(x, y, x + cardW, y, r)
      context.closePath()
      context.fill()
    }

    // Crest and table name, faint enough that chips and cards stay the brightest things.
    const crestY = toY(layout.boardZ) + cardH / 2 + height * 0.14
    const crestRadius = height * 0.05
    const crestCenterY = crestY - height * 0.035
    context.strokeStyle = `rgba(${palette.accent}, 0.26)`
    context.lineWidth = 5
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius, 0, Math.PI * 2)
    context.stroke()
    context.lineWidth = 2
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius * 0.8, 0, Math.PI * 2)
    context.stroke()
    drawSuit(context, 'spades', width / 2, crestCenterY + 2, crestRadius * 0.95, `rgba(${palette.accent}, 0.26)`)
    for (const side of [-1, 1]) {
      context.strokeStyle = `rgba(${palette.accent}, 0.2)`
      context.lineWidth = 3
      context.beginPath()
      context.moveTo(width / 2 + side * crestRadius * 1.35, crestCenterY)
      context.lineTo(width / 2 + side * crestRadius * 4.2, crestCenterY)
      context.stroke()
      drawSuit(context, side < 0 ? 'hearts' : 'diamonds', width / 2 + side * crestRadius * 4.6, crestCenterY, crestRadius * 0.42, `rgba(${palette.accent}, 0.2)`)
    }
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const fontSize = height * 0.03
    context.font = `700 ${fontSize}px ${displayFont()}`
    const tracking = fontSize * 0.3
    const letters = [...palette.label]
    const widths = letters.map(letter => context.measureText(letter).width + tracking)
    const total = widths.reduce((sum, value) => sum + value, 0) - tracking
    const baseY = crestCenterY + crestRadius * 1.9
    let cursor = -total / 2
    letters.forEach((letter, index) => {
      const advance = widths[index]!
      const mid = cursor + (advance - tracking) / 2
      cursor += advance
      context.save()
      context.translate(width / 2 + mid, baseY)
      context.fillStyle = `rgba(${palette.shade}, 0.24)`
      context.fillText(letter, 0.7, 1.2)
      context.fillStyle = `rgba(${palette.accent}, 0.5)`
      context.fillText(letter, 0, 0)
      context.restore()
    })
    const crestTopY = toY(layout.boardZ) - cardH / 2 - height * 0.12
    for (const [index, suit] of (['spades', 'hearts', 'clubs', 'diamonds'] as const).entries()) {
      drawSuit(context, suit, width / 2 + (index - 1.5) * height * 0.06, crestTopY, height * 0.036, `rgba(${palette.accent}, 0.18)`)
    }

    const vignette = context.createRadialGradient(width / 2, height / 2, height * 0.3, width / 2, height / 2, width * 0.52)
    vignette.addColorStop(0, 'rgba(0,0,0,0)')
    vignette.addColorStop(1, `rgba(${palette.shade}, 0.5)`)
    context.fillStyle = vignette
    context.fillRect(0, 0, width, height)
  })
}

// ---------------------------------------------------------------------------
// Neon, glints, posters

/** Neon tube lettering in the theme's glow. Transparent background. */
export function createThemedNeonTexture(sink: TextureSink, spec: Pick<NeonSpec, 'text' | 'glow' | 'core'>) {
  return paint(sink, 1024, 256, (context) => {
    context.clearRect(0, 0, 1024, 256)
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const size = spec.text.length > 11 ? 88 : 104
    context.font = `800 ${size}px ${displayFont()}`
    context.shadowColor = spec.glow
    context.shadowBlur = 22
    context.strokeStyle = spec.glow
    context.lineWidth = 7
    context.strokeText(spec.text, 512, 132)
    context.shadowBlur = 0
    context.fillStyle = spec.core
    context.fillText(spec.text, 512, 132)
  })
}

/** A soft four-point star used by the twinkling glints (chandelier crystals, stars). */
export function createSparkleTexture(sink: TextureSink) {
  return paint(sink, 64, 64, (context) => {
    context.clearRect(0, 0, 64, 64)
    const glow = context.createRadialGradient(32, 32, 0, 32, 32, 22)
    glow.addColorStop(0, 'rgba(255,255,255,1)')
    glow.addColorStop(0.25, 'rgba(255,255,255,0.45)')
    glow.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = glow
    context.fillRect(0, 0, 64, 64)
    context.strokeStyle = 'rgba(255,255,255,0.9)'
    context.lineCap = 'round'
    for (const [dx, dy, len, w] of [[1, 0, 30, 1.6], [0, 1, 30, 1.6], [0.7, 0.7, 14, 1], [0.7, -0.7, 14, 1]] as const) {
      context.lineWidth = w
      context.beginPath()
      context.moveTo(32 - dx * len, 32 - dy * len)
      context.lineTo(32 + dx * len, 32 + dy * len)
      context.stroke()
    }
  })
}

/** A radial glow (floor pools, bulb halos). RGB is "r, g, b". */
export function createRadialGlowTexture(sink: TextureSink, rgb: string, alpha: number) {
  return paint(sink, 256, 256, (context) => {
    const glow = context.createRadialGradient(128, 128, 0, 128, 128, 128)
    glow.addColorStop(0, `rgba(${rgb}, ${alpha})`)
    glow.addColorStop(0.5, `rgba(${rgb}, ${alpha * 0.35})`)
    glow.addColorStop(1, `rgba(${rgb}, 0)`)
    context.fillStyle = glow
    context.fillRect(0, 0, 256, 256)
  })
}

export interface AtlasRect { x: number; y: number; w: number; h: number }
export const BASEMENT_ATLAS_SIZE = 1024
export const BASEMENT_ATLAS: Readonly<Record<'posterA' | 'posterB' | 'dartboard' | 'pennant' | 'calendar', AtlasRect>> = {
  posterA: { x: 0, y: 0, w: 400, h: 560 },
  posterB: { x: 420, y: 0, w: 400, h: 560 },
  dartboard: { x: 0, y: 580, w: 360, h: 360 },
  pennant: { x: 380, y: 580, w: 360, h: 200 },
  calendar: { x: 760, y: 580, w: 240, h: 330 },
}

/** The basement's wall dressing in one atlas: two posters, a dartboard, a pennant and a calendar. */
export function createBasementAtlasTexture(sink: TextureSink) {
  return paint(sink, BASEMENT_ATLAS_SIZE, BASEMENT_ATLAS_SIZE, (context) => {
    const family = displayFont()
    // Transparent between items so the pennant's triangle can be alpha-tested.
    context.clearRect(0, 0, BASEMENT_ATLAS_SIZE, BASEMENT_ATLAS_SIZE)

    // Poster A: retro hold'em night.
    const a = BASEMENT_ATLAS.posterA
    const skyA = context.createLinearGradient(0, a.y, 0, a.y + a.h)
    skyA.addColorStop(0, '#1a3a5e')
    skyA.addColorStop(1, '#0c1b2e')
    context.fillStyle = skyA
    context.fillRect(a.x, a.y, a.w, a.h)
    context.strokeStyle = '#e8c872'
    context.lineWidth = 8
    context.strokeRect(a.x + 14, a.y + 14, a.w - 28, a.h - 28)
    drawSuit(context, 'spades', a.x + a.w / 2, a.y + 230, 190, '#f0d58a')
    context.textAlign = 'center'
    context.fillStyle = '#f6ecd0'
    context.font = `800 46px ${family}`
    context.fillText('TEXAS', a.x + a.w / 2, a.y + 410)
    context.fillText("HOLD'EM", a.x + a.w / 2, a.y + 462)
    context.fillStyle = '#e8c872'
    context.font = `600 20px ${family}`
    context.fillText('FRIDAY NIGHTS', a.x + a.w / 2, a.y + 506)

    // Poster B: lucky sevens.
    const b = BASEMENT_ATLAS.posterB
    const skyB = context.createLinearGradient(0, b.y, 0, b.y + b.h)
    skyB.addColorStop(0, '#7a1a1e')
    skyB.addColorStop(1, '#3a0c10')
    context.fillStyle = skyB
    context.fillRect(b.x, b.y, b.w, b.h)
    for (let ray = 0; ray < 16; ray += 1) {
      const angle = (ray / 16) * Math.PI * 2
      context.strokeStyle = 'rgba(255, 210, 120, 0.12)'
      context.lineWidth = 16
      context.beginPath()
      context.moveTo(b.x + b.w / 2, b.y + 240)
      context.lineTo(b.x + b.w / 2 + Math.cos(angle) * 360, b.y + 240 + Math.sin(angle) * 360)
      context.stroke()
    }
    context.fillStyle = '#ffd36a'
    context.font = `800 300px ${family}`
    context.fillText('7', b.x + b.w / 2, b.y + 360)
    context.fillStyle = '#fff1d0'
    context.font = `800 40px ${family}`
    context.fillText('FEELING LUCKY?', b.x + b.w / 2, b.y + 484)
    context.strokeStyle = '#ffd36a'
    context.lineWidth = 6
    context.strokeRect(b.x + 14, b.y + 14, b.w - 28, b.h - 28)

    // Dartboard.
    const d = BASEMENT_ATLAS.dartboard
    const cx = d.x + d.w / 2
    const cy = d.y + d.h / 2
    context.fillStyle = '#1b1410'
    context.beginPath()
    context.arc(cx, cy, d.w / 2 - 2, 0, Math.PI * 2)
    context.fill()
    for (let segment = 0; segment < 20; segment += 1) {
      const start = (segment / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
      const end = start + Math.PI / 10
      for (const [inner, outer, evenColor, oddColor] of [
        [0.18, 0.55, '#e8dcc0', '#16120e'],
        [0.55, 0.62, '#2f8f4e', '#c0302c'],
        [0.62, 0.9, '#e8dcc0', '#16120e'],
        [0.9, 0.97, '#2f8f4e', '#c0302c'],
      ] as const) {
        context.fillStyle = segment % 2 === 0 ? evenColor : oddColor
        context.beginPath()
        context.arc(cx, cy, (d.w / 2) * outer, start, end)
        context.arc(cx, cy, (d.w / 2) * inner, end, start, true)
        context.closePath()
        context.fill()
      }
    }
    context.fillStyle = '#2f8f4e'
    context.beginPath()
    context.arc(cx, cy, d.w * 0.09, 0, Math.PI * 2)
    context.fill()
    context.fillStyle = '#c0302c'
    context.beginPath()
    context.arc(cx, cy, d.w * 0.04, 0, Math.PI * 2)
    context.fill()

    // Pennant.
    const p = BASEMENT_ATLAS.pennant
    context.fillStyle = '#c0572a'
    context.beginPath()
    context.moveTo(p.x, p.y)
    context.lineTo(p.x + p.w, p.y + p.h / 2)
    context.lineTo(p.x, p.y + p.h)
    context.closePath()
    context.fill()
    context.fillStyle = '#f1e2b8'
    context.font = `800 54px ${family}`
    context.textAlign = 'left'
    context.fillText('ALL IN', p.x + 26, p.y + p.h / 2 + 18)

    // Wall calendar.
    const c = BASEMENT_ATLAS.calendar
    context.fillStyle = '#efe6d2'
    context.fillRect(c.x, c.y, c.w, c.h)
    context.fillStyle = '#a02a2a'
    context.fillRect(c.x, c.y, c.w, 70)
    context.fillStyle = '#fff'
    context.textAlign = 'center'
    context.font = `800 30px ${family}`
    context.fillText('POKER', c.x + c.w / 2, c.y + 44)
    context.fillStyle = '#403a30'
    context.font = `600 20px ${family}`
    for (let row = 0; row < 5; row += 1) {
      for (let col = 0; col < 7; col += 1) {
        const day = row * 7 + col + 1
        if (day > 31) continue
        context.fillText(String(day), c.x + 22 + col * 33, c.y + 108 + row * 40)
      }
    }
    context.strokeStyle = '#c02a2a'
    context.lineWidth = 4
    context.beginPath()
    context.arc(c.x + 22 + 4 * 33, c.y + 100 + 2 * 40, 17, 0, Math.PI * 2)
    context.stroke()

    // Age the paper: sun-faded ink, yellowed edges, foxing, fold creases, grain.
    const random = seededRandom(0xa9e)
    for (const rect of [a, b, c]) {
      context.save()
      context.beginPath()
      context.rect(rect.x, rect.y, rect.w, rect.h)
      context.clip()
      context.fillStyle = 'rgba(236, 222, 190, 0.07)'
      context.fillRect(rect.x, rect.y, rect.w, rect.h)
      const midX = rect.x + rect.w / 2
      const midY = rect.y + rect.h / 2
      const edge = context.createRadialGradient(midX, midY, Math.min(rect.w, rect.h) * 0.3, midX, midY, Math.max(rect.w, rect.h) * 0.72)
      edge.addColorStop(0, 'rgba(130, 96, 44, 0)')
      edge.addColorStop(1, 'rgba(130, 96, 44, 0.3)')
      context.fillStyle = edge
      context.fillRect(rect.x, rect.y, rect.w, rect.h)
      for (let spot = 0; spot < 26; spot += 1) {
        const x = rect.x + random() * rect.w
        const y = rect.y + random() * rect.h
        const radius = 1.5 + random() * 6
        context.fillStyle = `rgba(120, 78, 30, ${0.08 + random() * 0.16})`
        context.beginPath()
        context.arc(x, y, radius, 0, Math.PI * 2)
        context.fill()
      }
      if (rect !== c) {
        for (const [x0, y0, x1, y1] of [[midX, rect.y, midX, rect.y + rect.h], [rect.x, midY, rect.x + rect.w, midY]] as const) {
          context.strokeStyle = 'rgba(255, 248, 230, 0.2)'
          context.lineWidth = 2
          context.beginPath()
          context.moveTo(x0, y0)
          context.lineTo(x1, y1)
          context.stroke()
          context.strokeStyle = 'rgba(30, 20, 10, 0.16)'
          context.lineWidth = 1
          context.beginPath()
          context.moveTo(x0 + 1.5, y0 + 1.5)
          context.lineTo(x1 + 1.5, y1 + 1.5)
          context.stroke()
        }
      }
      for (let speck = 0; speck < 2500; speck += 1) {
        context.fillStyle = random() > 0.5 ? 'rgba(255, 250, 235, 0.06)' : 'rgba(40, 26, 10, 0.06)'
        context.fillRect(rect.x + random() * rect.w, rect.y + random() * rect.h, 1, 1)
      }
      context.restore()
    }
    // Pennant felt nap, kept inside the triangle.
    context.save()
    context.beginPath()
    context.moveTo(p.x, p.y)
    context.lineTo(p.x + p.w, p.y + p.h / 2)
    context.lineTo(p.x, p.y + p.h)
    context.closePath()
    context.clip()
    for (let speck = 0; speck < 1800; speck += 1) {
      context.fillStyle = random() > 0.5 ? 'rgba(255, 220, 180, 0.07)' : 'rgba(40, 10, 0, 0.09)'
      context.fillRect(p.x + random() * p.w, p.y + random() * p.h, 2, 1)
    }
    context.restore()
  })
}

/**
 * Relief for the wall-art atlas: poster fold creases and paper cockle, the
 * dartboard's sisal fibres and raised wire spider, the pennant's felt nap.
 */
export function createBasementAtlasNormal(sink: TextureSink) {
  const key = 'basement-atlas-normal'
  let canvas = pbrCache.get(key)?.normal ?? null
  if (!pbrCache.has(key) && typeof document !== 'undefined') {
    const size = BASEMENT_ATLAS_SIZE
    const heightCanvas = document.createElement('canvas')
    heightCanvas.width = size
    heightCanvas.height = size
    const context = heightCanvas.getContext('2d', { willReadFrequently: true })
    if (context) {
      const random = seededRandom(0xa7a5)
      context.fillStyle = 'rgb(128,128,128)'
      context.fillRect(0, 0, size, size)
      for (const rect of [BASEMENT_ATLAS.posterA, BASEMENT_ATLAS.posterB, BASEMENT_ATLAS.calendar]) {
        for (let blot = 0; blot < 18; blot += 1) {
          const x = rect.x + random() * rect.w
          const y = rect.y + random() * rect.h
          const radius = 20 + random() * 60
          const cockle = context.createRadialGradient(x, y, 0, x, y, radius)
          const tone = random() > 0.5 ? 150 : 108
          cockle.addColorStop(0, `rgba(${tone},${tone},${tone},0.5)`)
          cockle.addColorStop(1, `rgba(${tone},${tone},${tone},0)`)
          context.fillStyle = cockle
          context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
        }
      }
      context.filter = 'blur(1.5px)'
      context.strokeStyle = 'rgb(70,70,70)'
      context.lineWidth = 3
      for (const rect of [BASEMENT_ATLAS.posterA, BASEMENT_ATLAS.posterB]) {
        context.beginPath()
        context.moveTo(rect.x + rect.w / 2, rect.y)
        context.lineTo(rect.x + rect.w / 2, rect.y + rect.h)
        context.moveTo(rect.x, rect.y + rect.h / 2)
        context.lineTo(rect.x + rect.w, rect.y + rect.h / 2)
        context.stroke()
      }
      context.filter = 'none'
      const d = BASEMENT_ATLAS.dartboard
      const cx = d.x + d.w / 2
      const cy = d.y + d.h / 2
      for (let fibre = 0; fibre < 26000; fibre += 1) {
        const angle = random() * Math.PI * 2
        const radius = Math.sqrt(random()) * d.w * 0.49
        const tone = 90 + random() * 80
        context.fillStyle = `rgb(${tone},${tone},${tone})`
        context.fillRect(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, 1.5, 1.5)
      }
      context.strokeStyle = 'rgb(240,240,240)'
      context.lineWidth = 2.2
      for (const ratio of [0.09, 0.18, 0.55, 0.62, 0.9, 0.97]) {
        context.beginPath()
        context.arc(cx, cy, (d.w / 2) * ratio, 0, Math.PI * 2)
        context.stroke()
      }
      for (let segment = 0; segment < 20; segment += 1) {
        const angle = (segment / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
        context.beginPath()
        context.moveTo(cx + Math.cos(angle) * d.w * 0.09, cy + Math.sin(angle) * d.w * 0.09)
        context.lineTo(cx + Math.cos(angle) * d.w * 0.485, cy + Math.sin(angle) * d.w * 0.485)
        context.stroke()
      }
      const p = BASEMENT_ATLAS.pennant
      for (let speck = 0; speck < 5000; speck += 1) {
        const tone = 100 + random() * 56
        context.fillStyle = `rgb(${tone},${tone},${tone})`
        context.fillRect(p.x + random() * p.w, p.y + random() * p.h, 2, 2)
      }
      const pixels = context.getImageData(0, 0, size, size).data
      const relief = new Float32Array(size * size)
      for (let index = 0; index < relief.length; index += 1) relief[index] = (pixels[index * 4]! / 255) * 6
      canvas = canvasFromPixels(size, size, heightToNormal(relief, size, size, 0.2))
    }
    pbrCache.set(key, canvas ? { albedo: heightCanvas, normal: canvas, roughness: null } : null)
  }
  return wrapCanvas(sink, canvas, { linear: true })
}

// ---------------------------------------------------------------------------
// Surfaces

function marbleSlab(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  base: string,
  vein: string,
  random: () => number,
  veins: number,
  gold = 0
) {
  context.save()
  context.beginPath()
  context.rect(x, y, size, size)
  context.clip()
  context.fillStyle = base
  context.fillRect(x, y, size, size)
  for (let cloud = 0; cloud < 14; cloud += 1) {
    const cx = x + random() * size
    const cy = y + random() * size
    const radius = size * (0.12 + random() * 0.3)
    const blot = context.createRadialGradient(cx, cy, 0, cx, cy, radius)
    blot.addColorStop(0, `rgba(${vein}, ${0.03 + random() * 0.05})`)
    blot.addColorStop(1, `rgba(${vein}, 0)`)
    context.fillStyle = blot
    context.fillRect(cx - radius, cy - radius, radius * 2, radius * 2)
  }
  context.lineCap = 'round'
  for (let index = 0; index < veins + gold; index += 1) {
    const isGold = index >= veins
    let px = x + random() * size
    let py = y + random() * size
    let angle = random() * Math.PI * 2
    const width = isGold ? 1 + random() * 1.4 : 0.6 + random() * 1.8
    context.strokeStyle = isGold
      ? `rgba(214, 170, 82, ${0.35 + random() * 0.3})`
      : `rgba(${vein}, ${0.12 + random() * 0.3})`
    context.lineWidth = width
    context.beginPath()
    context.moveTo(px, py)
    for (let step = 0; step < 46; step += 1) {
      angle += (random() - 0.5) * 0.9
      px += Math.cos(angle) * (size / 38)
      py += Math.sin(angle) * (size / 38)
      context.lineTo(px, py)
    }
    context.stroke()
  }
  context.restore()
}

function paintHighRollerFloor(context: CanvasRenderingContext2D, width: number, height: number) {
  const random = seededRandom(0xca51)
  const half = width / 2
  const slabs: Array<[number, number, string, string, number]> = [
    [0, 0, '#0b0b10', '200, 200, 215', 9],
    [half, 0, '#1b1a22', '215, 205, 190', 8],
    [0, half, '#1b1a22', '215, 205, 190', 8],
    [half, half, '#0b0b10', '200, 200, 215', 9],
  ]
  for (const [x, y, base, vein, count] of slabs) marbleSlab(context, x, y, half, base, vein, random, count, 2)
  // Gold grout between the slabs.
  context.fillStyle = '#b98f3e'
  context.fillRect(half - 2, 0, 4, height)
  context.fillRect(0, half - 2, width, 4)
  context.fillRect(0, 0, width, 3)
  context.fillRect(0, 0, 3, height)
}

function paintHighRollerWall(context: CanvasRenderingContext2D, width: number, height: number) {
  const random = seededRandom(0xb1ac)
  marbleSlab(context, 0, 0, width, '#0d0d12', '205, 205, 220', random, 16, 3)
  // A framed panel: double gold line with corner notches.
  for (const [inset, line, alpha] of [[30, 6, 0.9], [52, 2.5, 0.55]] as const) {
    context.strokeStyle = `rgba(226, 182, 96, ${alpha})`
    context.lineWidth = line
    context.strokeRect(inset, inset, width - inset * 2, height - inset * 2)
  }
  context.fillStyle = 'rgba(226, 182, 96, 0.9)'
  for (const [cx, cy] of [[30, 30], [width - 30, 30], [30, height - 30], [width - 30, height - 30]] as const) {
    context.beginPath()
    context.moveTo(cx, cy - 16)
    context.lineTo(cx + 16, cy)
    context.lineTo(cx, cy + 16)
    context.lineTo(cx - 16, cy)
    context.closePath()
    context.fill()
  }
}

function paintHighRollerWainscot(context: CanvasRenderingContext2D, width: number, height: number) {
  const random = seededRandom(0x7a1e)
  const base = context.createLinearGradient(0, 0, 0, height)
  base.addColorStop(0, '#15151c')
  base.addColorStop(1, '#0a0a0f')
  context.fillStyle = base
  context.fillRect(0, 0, width, height)
  context.globalAlpha = 0.07
  for (let index = 0; index < 700; index += 1) {
    context.fillStyle = random() > 0.5 ? '#fff' : '#000'
    context.fillRect(random() * width, random() * height, 1 + random() * 2, 1)
  }
  context.globalAlpha = 1
  context.strokeStyle = 'rgba(226, 182, 96, 0.9)'
  context.lineWidth = 4
  context.strokeRect(26, 26, width - 52, height - 52)
  context.strokeStyle = 'rgba(226, 182, 96, 0.45)'
  context.lineWidth = 2
  context.strokeRect(40, 40, width - 80, height - 80)
  context.fillStyle = 'rgba(226, 182, 96, 0.85)'
  context.beginPath()
  context.moveTo(width / 2, height / 2 - 22)
  context.lineTo(width / 2 + 22, height / 2)
  context.lineTo(width / 2, height / 2 + 22)
  context.lineTo(width / 2 - 22, height / 2)
  context.closePath()
  context.fill()
}

function paintHighRollerCeiling(context: CanvasRenderingContext2D, width: number, height: number) {
  context.fillStyle = '#17120d'
  context.fillRect(0, 0, width, height)
  context.strokeStyle = 'rgba(226, 182, 96, 0.85)'
  context.lineWidth = 5
  context.strokeRect(18, 18, width - 36, height - 36)
  context.lineWidth = 2
  context.strokeRect(36, 36, width - 72, height - 72)
  const glow = context.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, width * 0.3)
  glow.addColorStop(0, 'rgba(255, 214, 140, 0.6)')
  glow.addColorStop(1, 'rgba(255, 214, 140, 0)')
  context.fillStyle = glow
  context.fillRect(0, 0, width, height)
}

function paintSkyline(context: CanvasRenderingContext2D, width: number, height: number) {
  const random = seededRandom(0x5c11)
  const sky = context.createLinearGradient(0, 0, 0, height)
  sky.addColorStop(0, '#06031a')
  sky.addColorStop(0.3, '#150a40')
  sky.addColorStop(0.5, '#3a1068')
  sky.addColorStop(0.62, '#8a1f86')
  sky.addColorStop(0.72, '#ff4f9e')
  sky.addColorStop(0.79, '#ffa070')
  sky.addColorStop(1, '#2a0f3f')
  context.fillStyle = sky
  context.fillRect(0, 0, width, height)
  // Stars.
  for (let star = 0; star < 220; star += 1) {
    const y = random() * height * 0.5
    context.fillStyle = `rgba(255, 255, 255, ${0.2 + random() * 0.6})`
    context.fillRect(random() * width, y, 1 + random() * 1.5, 1 + random() * 1.5)
  }
  // Moon.
  const moonX = width * 0.82
  const moonY = height * 0.2
  const moon = context.createRadialGradient(moonX, moonY, 10, moonX, moonY, 150)
  moon.addColorStop(0, 'rgba(255, 230, 250, 0.55)')
  moon.addColorStop(1, 'rgba(255, 230, 250, 0)')
  context.fillStyle = moon
  context.fillRect(moonX - 150, moonY - 150, 300, 300)
  context.fillStyle = '#ffe9f6'
  context.beginPath()
  context.arc(moonX, moonY, 34, 0, Math.PI * 2)
  context.fill()

  const horizon = height * 0.8
  const layers: Array<{ color: string; windows: number; minH: number; maxH: number; minW: number; maxW: number; alpha: number }> = [
    { color: '#2a1252', windows: 0.55, minH: 0.12, maxH: 0.36, minW: 50, maxW: 120, alpha: 0.5 },
    { color: '#170a38', windows: 0.7, minH: 0.1, maxH: 0.42, minW: 70, maxW: 160, alpha: 0.75 },
    { color: '#0a0522', windows: 0.85, minH: 0.06, maxH: 0.3, minW: 90, maxW: 210, alpha: 0.95 },
  ]
  const windowColors = ['106, 240, 255', '255, 122, 216', '255, 216, 154', '180, 140, 255']
  for (const layer of layers) {
    let x = -40
    while (x < width) {
      const w = layer.minW + random() * (layer.maxW - layer.minW)
      const h = height * (layer.minH + random() * (layer.maxH - layer.minH))
      context.fillStyle = layer.color
      context.fillRect(x, horizon - h, w, height - (horizon - h))
      // Roof details.
      if (random() > 0.6) {
        context.fillRect(x + w * 0.4, horizon - h - 22, 5, 22)
        context.fillStyle = 'rgba(255, 60, 90, 0.95)'
        context.fillRect(x + w * 0.4 - 1, horizon - h - 26, 7, 5)
      }
      // Lit windows on a grid.
      const cell = 14 + Math.round(layer.alpha * 6)
      for (let wx = x + 8; wx < x + w - 8; wx += cell) {
        for (let wy = horizon - h + 10; wy < horizon + 40; wy += cell + 6) {
          if (random() > layer.windows * 0.5) continue
          context.fillStyle = `rgba(${windowColors[Math.floor(random() * windowColors.length)]}, ${0.35 + random() * 0.6})`
          context.fillRect(wx, wy, cell * 0.5, cell * 0.6)
        }
      }
      // A neon billboard now and then.
      if (layer.alpha > 0.7 && random() > 0.75) {
        const neon = random() > 0.5 ? '#35e8ff' : '#ff3fb4'
        context.fillStyle = neon
        context.shadowColor = neon
        context.shadowBlur = 24
        context.fillRect(x + w * 0.2, horizon - h * 0.7, w * 0.6, 12)
        context.shadowBlur = 0
      }
      x += w + random() * 8
    }
  }
  // Street haze at the base of the wall.
  const haze = context.createLinearGradient(0, horizon - 30, 0, height)
  haze.addColorStop(0, 'rgba(255, 80, 180, 0)')
  haze.addColorStop(1, 'rgba(255, 80, 180, 0.28)')
  context.fillStyle = haze
  context.fillRect(0, horizon - 30, width, height - horizon + 30)
}

function paintRooftopGlass(context: CanvasRenderingContext2D, width: number, height: number) {
  const base = context.createLinearGradient(0, 0, 0, height)
  base.addColorStop(0, '#0b0826')
  base.addColorStop(0.7, '#150b3a')
  base.addColorStop(1, '#3a0f5a')
  context.fillStyle = base
  context.fillRect(0, 0, width, height)
  // Faint skyline glow seen through the glass and diagonal reflections.
  context.fillStyle = 'rgba(255, 255, 255, 0.045)'
  for (const x of [0.12, 0.42, 0.7]) {
    context.beginPath()
    context.moveTo(width * x, 0)
    context.lineTo(width * (x + 0.1), 0)
    context.lineTo(width * (x - 0.1), height)
    context.lineTo(width * (x - 0.2), height)
    context.closePath()
    context.fill()
  }
  context.fillStyle = '#05030f'
  context.fillRect(0, 0, 6, height)
  context.fillRect(width - 6, 0, 6, height)
  context.strokeStyle = 'rgba(70, 232, 255, 0.5)'
  context.lineWidth = 2
  context.beginPath()
  context.moveTo(8, 0)
  context.lineTo(8, height)
  context.stroke()
}

function paintRooftopFloor(context: CanvasRenderingContext2D, width: number, height: number) {
  const random = seededRandom(0x4f10)
  const half = width / 2
  context.fillStyle = '#0a0919'
  context.fillRect(0, 0, width, height)
  for (const [x, y] of [[0, 0], [half, 0], [0, half], [half, half]] as const) {
    context.fillStyle = (x + y) % width === 0 ? '#0e0c20' : '#0a0818'
    context.fillRect(x + 4, y + 4, half - 8, half - 8)
  }
  context.globalAlpha = 0.5
  for (let speck = 0; speck < 1800; speck += 1) {
    context.fillStyle = random() > 0.5 ? 'rgba(120, 100, 255, 0.12)' : 'rgba(0, 0, 0, 0.3)'
    context.fillRect(random() * width, random() * height, 1 + random() * 2, 1)
  }
  context.globalAlpha = 1
  // Glowing seams: cyan one way, magenta the other.
  context.shadowBlur = 6
  context.shadowColor = '#35e8ff'
  context.fillStyle = 'rgba(53, 232, 255, 0.7)'
  context.fillRect(half - 1, 0, 2, height)
  context.fillRect(0, 0, 2, height)
  context.shadowColor = '#ff3fb4'
  context.fillStyle = 'rgba(255, 63, 180, 0.7)'
  context.fillRect(0, half - 1, width, 2)
  context.fillRect(0, 0, width, 2)
  context.shadowBlur = 0
}

const SURFACE_PAINTERS: Readonly<Record<ThemeTextureKind, {
  width: number
  height: number
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void
}>> = {
  'highroller-floor': { width: 1024, height: 1024, draw: paintHighRollerFloor },
  'highroller-wall': { width: 1024, height: 1024, draw: paintHighRollerWall },
  'highroller-wainscot': { width: 512, height: 368, draw: paintHighRollerWainscot },
  'highroller-ceiling': { width: 512, height: 512, draw: paintHighRollerCeiling },
  // Basement surfaces are baked per pixel as full PBR sets (see PBR_RECIPES); these entries only register the kinds.
  'basement-paneling': { width: 1024, height: 1024, draw: () => {} },
  'basement-floor': { width: 1024, height: 1024, draw: () => {} },
  'basement-ceiling': { width: 512, height: 512, draw: () => {} },
  'rooftop-skyline': { width: 2048, height: 896, draw: paintSkyline },
  'rooftop-glass': { width: 512, height: 512, draw: paintRooftopGlass },
  'rooftop-floor': { width: 512, height: 512, draw: paintRooftopFloor },
}

export const THEME_TEXTURE_KINDS = Object.keys(SURFACE_PAINTERS) as ThemeTextureKind[]

/** Paints one themed surface texture (own copy: safe to dispose with the theme). */
export function createSurfaceTexture(
  sink: TextureSink,
  kind: ThemeTextureKind,
  repeat?: readonly [number, number],
  anisotropy = 8
) {
  if (isPbrKind(kind)) return wrapCanvas(sink, bakePbr(kind, PBR_RECIPES[kind])?.albedo ?? null, { repeat, anisotropy })
  const painter = SURFACE_PAINTERS[kind]
  return paint(sink, painter.width, painter.height, painter.draw, { repeat, anisotropy })
}

/**
 * A themed surface with its normal and roughness maps when the kind has a PBR
 * recipe (the basement), else just the painted colour map. All textures land
 * in the sink and share one repeat.
 */
export function createSurfaceSet(
  sink: TextureSink,
  kind: ThemeTextureKind,
  repeat?: readonly [number, number],
  anisotropy = 8
): SurfaceSet {
  if (!isPbrKind(kind)) return { map: createSurfaceTexture(sink, kind, repeat, anisotropy), normalMap: null, roughnessMap: null }
  return wrapSet(sink, bakePbr(kind, PBR_RECIPES[kind]), { repeat, anisotropy })
}

// ---------------------------------------------------------------------------
// Basement wood trim (baseboards, shelf, frames, mouldings)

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

/** Neutral stained-wood set; vertex colours on the trim tint it per piece. */
export function createTrimWoodSet(sink: TextureSink, anisotropy = 8): SurfaceSet {
  return wrapSet(sink, bakePbr('basement-trim', EXTRA_PBR_RECIPES['basement-trim']!), {
    repeat: [1, 1],
    anisotropy,
  })
}

/** Faint fingerprints and dust for picture glass, as a roughness map (bright = matte). */
export function createGlassSmudgeTexture(sink: TextureSink) {
  return paint(sink, 256, 256, (context, width, height) => {
    context.fillStyle = 'rgb(18,18,18)'
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0x6a55)
    for (let smudge = 0; smudge < 14; smudge += 1) {
      const x = random() * width
      const y = random() * height
      const radius = 6 + random() * 22
      const blot = context.createRadialGradient(x, y, 0, x, y, radius)
      blot.addColorStop(0, `rgba(120,120,120,${0.25 + random() * 0.3})`)
      blot.addColorStop(1, 'rgba(120,120,120,0)')
      context.fillStyle = blot
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    }
    for (let speck = 0; speck < 500; speck += 1) {
      context.fillStyle = `rgba(160,160,160,${random() * 0.5})`
      context.fillRect(random() * width, random() * height, 1, 1)
    }
  }, { linear: true, repeat: [1, 1] })
}
