/**
 * The room dog's surfaces: fur coat, wet eyes, leather nose and the bed fabric.
 *
 * Shape (mesh, proportions, UVs, vertex colours) lives in roomDog.ts. This file
 * only makes materials for it.
 *
 * Mesh contract (agent 1):
 * - One SkinnedMesh with material array [coat, eyes, nose] on groups 0, 1, 2.
 * - The vertex colours already carry the coat pattern (saddle, cream belly and
 *   muzzle, dark lips), AO and fur noise. So the coat keeps vertexColors on and
 *   its map is a near-white detail tile that multiplies on top.
 * - UVs are in dog units (1 is about 0.4 m) and meant for tiling. Fur runs
 *   along v. Eyes and nose use plain sphere UVs.
 * - The bed is one vertex-coloured mesh with the plaid baked in, Box/Plane UVs.
 *
 * Textures are pure pixel bakes (DataTexture). They need no canvas, so they
 * work in node tests. First bake: about 0.27 s at 512 px (about 1 s at 1024). Each
 * bake is cached and ref-counted: every createDogMaterials() call shares the
 * same pixels (one GPU upload) through cheap clones, and the last dispose()
 * frees them.
 *
 * Triplanar fallback (mapping: 'triplanar'): textures are projected from the
 * rest-pose position and normal (captured before skinning), so the fur sticks
 * to the skin while the dog moves instead of swimming.
 */
import * as THREE from 'three'

export type DogMapping = 'uv' | 'triplanar'

/** Default coat repeat: 5 whole tiles round the body (u spans 2*PI*0.35). */
export const COAT_REPEAT = 5 / (2 * Math.PI * 0.35)

export interface DogMaterialOptions {
  /** Coat and bed tile size in px. Default 512. Nose is always 256. */
  textureSize?: 512 | 1024
  /**
   * Hand out textures not baked yet (right size, no pixels) and list them in
   * `blankKeys`, for a caller that bakes them elsewhere (a worker) and paints
   * them with fillDogTexture. Bakes already cached are shared as usual.
   */
  deferBakes?: boolean
  /** Coat and bed colour comes from the geometry `color` attribute. Default true. */
  vertexColors?: boolean
  /** 'uv' (default) uses the mesh UVs. 'triplanar' ignores UVs (use when they are missing). */
  mapping?: DogMapping
  /**
   * Coat tiles per UV unit, number or [u, v]. Default about 2.27 both ways:
   * body u spans 2*PI*0.35, so 2.27 closes exactly 5 tiles round the body.
   */
  coatRepeat?: number | readonly [number, number]
  /** Nose tiles across the 0..1 sphere UV. Default 3. */
  noseRepeat?: number
  /** Bed tiles per UV unit. Default 2. */
  bedRepeat?: number
  /** Triplanar tiles per local unit (only for mapping 'triplanar'). */
  triplanarScale?: { coat?: number; nose?: number; bed?: number }
  /** Coat base colour when vertexColors is false. Default yellow lab. */
  coatColor?: THREE.ColorRepresentation
  /** Bed: 'detail' is a near-white flannel tile (for baked plaid); 'plaid' paints a worn tartan. Default: 'detail' with vertex colours, 'plaid' without. */
  bedPattern?: 'detail' | 'plaid'
  /** Extra back-dark / belly-light shading from the rest normal, 0..1. Default 0.25 with vertex colours (they already carry it), 0.6 without. */
  countershade?: number
  /** Soft lighter fur tips at the silhouette, 0..1. Default 0.5. */
  fuzz?: number
  /**
   * Rest-space direction the +x eye looks along; x is mirrored for the -x eye.
   * Default (sin 0.36, 0, cos 0.36): forward and a little out, matching EYE.yaw.
   */
  eyeAxis?: THREE.Vector3Like
  /** Catchlight brightness. Default 0.9, kept under the room's 0.97 bloom threshold. */
  catchlight?: number
  /** Iris colour, centre and rim. Default warm brown. */
  irisColor?: THREE.ColorRepresentation
}

export interface DogMaterials {
  coat: THREE.MeshPhysicalMaterial
  eyes: THREE.MeshPhysicalMaterial
  nose: THREE.MeshPhysicalMaterial
  bed: THREE.MeshPhysicalMaterial
  /** The textures these materials use (per-call clones of the cached bakes). */
  textures: readonly THREE.Texture[]
  /** With deferBakes: the texture keys still blank (see fillDogTexture). */
  blankKeys: readonly string[]
  /** Frees the materials and textures. Safe to call twice. */
  dispose: () => void
}

/** Vertex-colour palette for a yellow lab, if the shape side wants matching tints. */
export const DOG_COAT_PALETTE = {
  base: '#d6a764',
  saddle: '#b9864a',
  ear: '#a8763f',
  belly: '#ecd3a6',
  muzzle: '#e6c896',
  paw: '#e4c99c',
  lip: '#1b1411',
  nose: '#1a1412',
} as const

/** 'uv' when the geometry has UVs, else 'triplanar'. */
export function dogMappingFor(geometry: THREE.BufferGeometry): DogMapping {
  return geometry.getAttribute('uv') ? 'uv' : 'triplanar'
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

interface CacheEntry {
  texture: THREE.DataTexture
  refs: number
  /** The per-material clones handed out (they share the pixels; each needs its own version bump). */
  clones: Set<THREE.Texture>
  /** Still blank: its pixels are being baked elsewhere (see fillDogTexture). */
  blank: boolean
}
const cache = new Map<string, CacheEntry>()

/** Number of cached base bakes alive (for tests). */
export function getDogTextureCacheSize() {
  return cache.size
}

function acquire(key: string, make: () => THREE.DataTexture) {
  let entry = cache.get(key)
  if (!entry) {
    entry = { texture: make(), refs: 0, clones: new Set(), blank: false }
    cache.set(key, entry)
  }
  entry.refs += 1
  return entry
}

/** Bake size of a texture key (all are square). */
function dogTextureSize(key: string) {
  if (key.startsWith('nose-')) return NOSE_SIZE
  const size = Number(key.slice(key.lastIndexOf('-') + 1))
  if (size !== 512 && size !== 1024) throw new Error(`room dog: unknown texture '${key}'`)
  return size
}

/**
 * The pixels behind one texture key (pure math, no DOM: a worker can run it).
 * Keys look like 'coat-albedo-512', 'nose-normal', 'bed-detail-1024'.
 */
export function computeDogTexturePixels(key: string): Uint8ClampedArray {
  const size = dogTextureSize(key)
  switch (key.replace(/-\d+$/, '')) {
    case 'coat-albedo': return coatAlbedoPixels(size)
    case 'coat-normal': return coatNormalPixels(size)
    case 'coat-rough': return coatRoughnessPixels(size)
    case 'nose-albedo': return noseAlbedoPixels()
    case 'nose-normal': return noseNormalPixels()
    case 'nose-rough': return noseRoughnessPixels()
    case 'bed-detail': return bedDetailAlbedoPixels(size)
    case 'bed-plaid': return bedPlaidAlbedoPixels(size)
    case 'bed-normal': return bedNormalPixels(size)
    case 'bed-rough': return bedRoughnessPixels(size)
    default: throw new Error(`room dog: unknown texture '${key}'`)
  }
}

/**
 * Puts baked pixels into a texture made blank by createDogMaterials({ deferBakes: true }).
 * Does nothing if that texture is gone or already painted. @returns whether it painted.
 */
export function fillDogTexture(key: string, pixels: Uint8ClampedArray | Uint8Array) {
  const entry = cache.get(key)
  if (!entry || !entry.blank) return false
  const data = entry.texture.image.data as Uint8Array
  if (pixels.length !== data.length) throw new Error(`room dog: '${key}' has ${pixels.length} bytes, expected ${data.length}`)
  data.set(pixels)
  entry.blank = false
  entry.texture.needsUpdate = true
  for (const clone of entry.clones) clone.needsUpdate = true
  return true
}

/** Whether `key` is still waiting for fillDogTexture. */
export function isDogTextureBlank(key: string) {
  return cache.get(key)?.blank ?? false
}

function release(key: string, clone: THREE.Texture) {
  const entry = cache.get(key)
  if (!entry) return
  entry.clones.delete(clone)
  entry.refs -= 1
  if (entry.refs <= 0) {
    entry.texture.dispose()
    cache.delete(key)
    if (cache.size === 0) {
      // Nothing left on the GPU: drop the bake scratch fields too.
      furFields.clear()
      bedFields.clear()
      noseFieldCache = null
    }
  }
}

function dataTexture(pixels: Uint8ClampedArray, size: number, colorSpace: THREE.ColorSpace) {
  const texture = new THREE.DataTexture(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), size, size, THREE.RGBAFormat, THREE.UnsignedByteType)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.colorSpace = colorSpace
  texture.needsUpdate = true
  return texture
}

// ---------------------------------------------------------------------------
// Pixel helpers (all tileable: every lookup wraps)
// ---------------------------------------------------------------------------

function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/** Tileable value-noise fbm in 0..1. `cells` lattice cells across the tile at the first octave. */
export function tileableNoise(size: number, cells: number, seed: number, octaves = 3) {
  const out = new Float32Array(size * size)
  let amplitude = 1
  let total = 0
  for (let octave = 0; octave < octaves; octave += 1) {
    const period = cells << octave
    const random = seededRandom(seed + octave * 7919)
    const lattice = new Float32Array(period * period)
    for (let i = 0; i < lattice.length; i += 1) lattice[i] = random()
    const step = period / size
    for (let y = 0; y < size; y += 1) {
      const fy = y * step
      const y0 = Math.floor(fy)
      const ty = fy - y0
      const sy = ty * ty * (3 - 2 * ty)
      const r0 = (y0 % period) * period
      const r1 = ((y0 + 1) % period) * period
      for (let x = 0; x < size; x += 1) {
        const fx = x * step
        const x0 = Math.floor(fx)
        const tx = fx - x0
        const sx = tx * tx * (3 - 2 * tx)
        const c0 = x0 % period
        const c1 = (x0 + 1) % period
        const top = lattice[r0 + c0]! + (lattice[r0 + c1]! - lattice[r0 + c0]!) * sx
        const bottom = lattice[r1 + c0]! + (lattice[r1 + c1]! - lattice[r1 + c0]!) * sx
        out[y * size + x] += (top + (bottom - top) * sy) * amplitude
      }
    }
    total += amplitude
    amplitude *= 0.5
  }
  for (let i = 0; i < out.length; i += 1) out[i] = out[i]! / total
  return out
}

/** Height (0..1) to a wrapped tangent-space normal map (Sobel). */
export function heightToNormal(height: Float32Array, size: number, strength: number) {
  const out = new Uint8ClampedArray(size * size * 4)
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]!
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1))
      // Pixel rows run with +v (DataTexture row 0 is v = 0), so +y is up in tangent space.
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1))
      const nx = -dx * strength
      const ny = -dy * strength
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1)
      const o = (y * size + x) * 4
      out[o] = (nx * inv * 0.5 + 0.5) * 255
      out[o + 1] = (ny * inv * 0.5 + 0.5) * 255
      out[o + 2] = (inv * 0.5 + 0.5) * 255
      out[o + 3] = 255
    }
  }
  return out
}

function linearToSrgbByte(value: number) {
  const v = Math.min(1, Math.max(0, value))
  return (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255
}

function writeRgb(out: Uint8ClampedArray, index: number, r: number, g: number, b: number) {
  const o = index * 4
  out[o] = linearToSrgbByte(r)
  out[o + 1] = linearToSrgbByte(g)
  out[o + 2] = linearToSrgbByte(b)
  out[o + 3] = 255
}

function greyRoughness(values: Float32Array) {
  const out = new Uint8ClampedArray(values.length * 4)
  for (let i = 0; i < values.length; i += 1) {
    const v = Math.min(1, Math.max(0, values[i]!)) * 255
    const o = i * 4
    out[o] = v
    out[o + 1] = v
    out[o + 2] = v
    out[o + 3] = 255
  }
  return out
}

// ---------------------------------------------------------------------------
// Coat: strands along +v
// ---------------------------------------------------------------------------

interface FurField { height: Float32Array; tone: Float32Array; guard: Uint8Array; clump: Float32Array }
const furFields = new Map<number, FurField>()

function furField(size: number): FurField {
  const cached = furFields.get(size)
  if (cached) return cached
  const height = new Float32Array(size * size)
  const tone = new Float32Array(size * size).fill(0.5)
  const guard = new Uint8Array(size * size)
  const clump = tileableNoise(size, 5, 0xd0a1, 3)
  const flow = tileableNoise(size, 3, 0x51ee, 2)
  const random = seededRandom(0xc0a7)
  const scale = size / 512
  const strands = Math.round((size * size) / 8)
  for (let s = 0; s < strands; s += 1) {
    let x = random() * size
    let y = random() * size
    const cell = Math.floor(y) * size + Math.floor(x)
    const c = clump[cell]!
    const isGuard = random() < 0.07
    // Fur runs along +v (rows) with a gentle, clump-driven sway.
    let angle = Math.PI / 2 + (flow[cell]! - 0.5) * 0.9 + (random() - 0.5) * 0.3
    const bend = (random() - 0.5) * 0.04
    const length = (isGuard ? 18 + random() * 10 : 7 + random() * 11) * scale * (0.8 + c * 0.5)
    const strandTone = random()
    const steps = Math.max(2, Math.ceil(length))
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps
      // Root sits low and dark, tip high and light; the very tip tapers off.
      const value = (0.3 + 0.7 * t) * (t > 0.85 ? 1 - (t - 0.85) * 2.5 : 1) * (isGuard ? 1 : 0.92)
      const px = ((Math.floor(x) % size) + size) % size
      const py = ((Math.floor(y) % size) + size) % size
      const index = py * size + px
      if (value > height[index]!) {
        height[index] = value
        tone[index] = strandTone
        guard[index] = isGuard ? 1 : 0
      }
      // Soft side pixel so strands are not one hard pixel wide.
      const side = py * size + ((px + 1) % size)
      if (value * 0.55 > height[side]!) {
        height[side] = value * 0.55
        tone[side] = strandTone
      }
      x += Math.cos(angle)
      y += Math.sin(angle)
      angle += bend
    }
  }
  const field = { height, tone, guard, clump }
  furFields.set(size, field)
  return field
}

/** Near-white linear multiplier: undercoat gaps darker, tips paler, a little hue drift per strand. */
export function coatAlbedoPixels(size: number) {
  const { height, tone, guard, clump } = furField(size)
  const out = new Uint8ClampedArray(size * size * 4)
  for (let i = 0; i < height.length; i += 1) {
    const h = height[i]!
    const c = clump[i]!
    let lum = (0.7 + 0.3 * h) * (0.93 + 0.12 * c)
    if (guard[i]) lum *= 0.9 // guard hairs slightly darker
    const t = tone[i]! - 0.5
    // Roots warm, tips cream; strand tone nudges redder or paler.
    const r = lum
    const g = lum * (0.94 + 0.05 * h - 0.04 * t)
    const b = lum * (0.86 + 0.11 * h - 0.08 * t)
    writeRgb(out, i, r, g, b)
  }
  return out
}

export function coatNormalPixels(size: number) {
  return heightToNormal(furField(size).height, size, 0.7 * (size / 512))
}

export function coatRoughnessPixels(size: number) {
  const { height, guard } = furField(size)
  const rough = new Float32Array(height.length)
  for (let i = 0; i < height.length; i += 1) rough[i] = guard[i] ? 0.62 : 0.94 - 0.14 * height[i]!
  return greyRoughness(rough)
}

// ---------------------------------------------------------------------------
// Nose: domed leather cobbles with dark creases
// ---------------------------------------------------------------------------

const NOSE_SIZE = 256
let noseFieldCache: Float32Array | null = null

function noseField() {
  if (noseFieldCache) return noseFieldCache
  const size = NOSE_SIZE
  const cells = 14
  const random = seededRandom(0x0b05e)
  const points = new Float32Array(cells * cells * 2)
  for (let i = 0; i < cells * cells; i += 1) {
    points[i * 2] = 0.15 + random() * 0.7
    points[i * 2 + 1] = 0.15 + random() * 0.7
  }
  const fine = tileableNoise(size, 24, 0x7e57, 2)
  const out = new Float32Array(size * size)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fx = (x / size) * cells
      const fy = (y / size) * cells
      const cx = Math.floor(fx)
      const cy = Math.floor(fy)
      let f1 = 9
      let f2 = 9
      for (let oy = -1; oy <= 1; oy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) {
          const gx = cx + ox
          const gy = cy + oy
          const k = (((gy % cells) + cells) % cells) * cells + (((gx % cells) + cells) % cells)
          const dx = gx + points[k * 2]! - fx
          const dy = gy + points[k * 2 + 1]! - fy
          const d = Math.sqrt(dx * dx + dy * dy)
          if (d < f1) { f2 = f1; f1 = d } else if (d < f2) f2 = d
        }
      }
      const edge = Math.min(1, (f2 - f1) / 0.32)
      out[y * size + x] = Math.sqrt(edge) * 0.85 + fine[y * size + x]! * 0.15
    }
  }
  noseFieldCache = out
  return out
}

export function noseAlbedoPixels() {
  const field = noseField()
  const out = new Uint8ClampedArray(field.length * 4)
  for (let i = 0; i < field.length; i += 1) {
    const h = field[i]!
    // Creases near-black, cobble tops a dusty grey-brown.
    const v = 0.012 + 0.05 * h * h
    writeRgb(out, i, v * 1.12, v * 0.96, v * 0.9)
  }
  return out
}

export function noseNormalPixels() {
  return heightToNormal(noseField(), NOSE_SIZE, 2.0)
}

export function noseRoughnessPixels() {
  const field = noseField()
  const rough = new Float32Array(field.length)
  // Damp creases are glossier than the dry tops.
  for (let i = 0; i < field.length; i += 1) rough[i] = 0.32 + 0.38 * field[i]!
  return greyRoughness(rough)
}

// ---------------------------------------------------------------------------
// Bed: brushed flannel (detail for baked plaid, or a worn tartan)
// ---------------------------------------------------------------------------

interface BedField { weave: Float32Array; fuzz: Float32Array; wear: Float32Array; pills: Uint8Array }
const bedFields = new Map<number, BedField>()

function bedField(size: number): BedField {
  const cached = bedFields.get(size)
  if (cached) return cached
  const weave = new Float32Array(size * size)
  const thread = Math.max(2, Math.round(size / 256))
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // 2/2 twill: diagonal ridges, threads `thread` px wide.
      const d = (Math.floor(x / thread) + Math.floor(y / thread)) % 4
      const over = d < 2
      const along = over ? (x % thread) / thread : (y % thread) / thread
      weave[y * size + x] = (over ? 0.62 : 0.4) + Math.sin(along * Math.PI) * 0.3
    }
  }
  const fuzz = tileableNoise(size, 64, 0xf1ee, 2)
  const wear = tileableNoise(size, 4, 0x3a3e, 3)
  const pills = new Uint8Array(size * size)
  const random = seededRandom(0x9111)
  for (let p = 0; p < (size * size) / 900; p += 1) {
    const cx = Math.floor(random() * size)
    const cy = Math.floor(random() * size)
    for (let oy = -1; oy <= 1; oy += 1) for (let ox = -1; ox <= 1; ox += 1) {
      if (ox * oy !== 0 && random() < 0.5) continue
      pills[((cy + oy + size) % size) * size + ((cx + ox + size) % size)] = 1
    }
  }
  const field = { weave, fuzz, wear, pills }
  bedFields.set(size, field)
  return field
}

/** Worn-ness in 0..1 from the low-frequency wear noise (high in the middle of patches). */
function wornAt(field: BedField, i: number) {
  return Math.min(1, Math.max(0, (field.wear[i]! - 0.52) * 4))
}

export function bedDetailAlbedoPixels(size: number) {
  const field = bedField(size)
  const out = new Uint8ClampedArray(size * size * 4)
  for (let i = 0; i < field.weave.length; i += 1) {
    let lum = 0.8 + 0.14 * field.weave[i]! + 0.08 * (field.fuzz[i]! - 0.5)
    const worn = wornAt(field, i)
    lum = lum * (1 - worn * 0.08) + worn * 0.1 // worn: flatter, a bit lifted
    if (field.pills[i]) lum *= 1.06
    writeRgb(out, i, lum, lum * 0.985, lum * 0.96)
  }
  return out
}

// Symmetric tartan sett: [linear rgb, width units].
const SETT: ReadonlyArray<[number, number, number, number]> = [
  [0.19, 0.022, 0.016, 14], // deep red
  [0.022, 0.02, 0.018, 6], // charcoal
  [0.19, 0.022, 0.016, 3],
  [0.028, 0.065, 0.035, 8], // forest
  [0.5, 0.42, 0.26, 1], // cream line
  [0.028, 0.065, 0.035, 8],
]

function settColour(position: number) {
  const units = SETT.reduce((sum, band) => sum + band[3], 0)
  // Mirror the sett so the tile repeats seamlessly.
  let u = (position % 1) * units * 2
  if (u > units) u = units * 2 - u
  for (const band of SETT) {
    if (u < band[3]) return band
    u -= band[3]
  }
  return SETT[SETT.length - 1]!
}

export function bedPlaidAlbedoPixels(size: number) {
  const field = bedField(size)
  const thread = Math.max(2, Math.round(size / 256))
  const out = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    const weft = settColour(y / size)
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x
      const warp = settColour(x / size)
      const over = (Math.floor(x / thread) + Math.floor(y / thread)) % 4 < 2
      const band = over ? warp : weft
      const shade = 0.85 + 0.25 * field.weave[i]! + 0.1 * (field.fuzz[i]! - 0.5)
      let r = band[0] * shade
      let g = band[1] * shade
      let b = band[2] * shade
      const worn = wornAt(field, i) * 0.45
      const grey = (r + g + b) / 3
      r = r + (grey * 1.4 + 0.03 - r) * worn
      g = g + (grey * 1.3 + 0.028 - g) * worn
      b = b + (grey * 1.2 + 0.025 - b) * worn
      if (field.pills[i]) { r *= 1.25; g *= 1.25; b *= 1.25 }
      writeRgb(out, i, r, g, b)
    }
  }
  return out
}

export function bedNormalPixels(size: number) {
  const field = bedField(size)
  const height = new Float32Array(field.weave.length)
  for (let i = 0; i < height.length; i += 1) {
    height[i] = field.weave[i]! * (1 - wornAt(field, i) * 0.5) * 0.7 + field.fuzz[i]! * 0.3 + (field.pills[i] ? 0.25 : 0)
  }
  return heightToNormal(height, size, 1.1 * (size / 512))
}

export function bedRoughnessPixels(size: number) {
  const field = bedField(size)
  const rough = new Float32Array(field.weave.length)
  // Worn spots are pressed flatter and a touch shinier.
  for (let i = 0; i < rough.length; i += 1) rough[i] = 0.97 - wornAt(field, i) * 0.12 - field.weave[i]! * 0.04
  return greyRoughness(rough)
}

// ---------------------------------------------------------------------------
// Shader tweaks
// ---------------------------------------------------------------------------

const REST_VERTEX_PARS = /* glsl */`
varying vec3 vDogRestPos;
varying vec3 vDogRestNormal;
#ifdef DOG_TRIPLANAR
varying mat3 vDogRestToView;
#endif
`

const REST_FRAGMENT_PARS = /* glsl */`
varying vec3 vDogRestPos;
varying vec3 vDogRestNormal;
#ifdef DOG_TRIPLANAR
varying mat3 vDogRestToView;
uniform float uDogTriScale;
vec3 dogTriWeights(vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  return w / (w.x + w.y + w.z + 1e-5);
}
vec4 dogTri(sampler2D t, vec3 p, vec3 w) {
  return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z;
}
#endif
`

/** Adds rest-pose varyings (before skinning) and, for triplanar, the rest-to-view frame. */
function injectRestFrame(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${REST_VERTEX_PARS}`)
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvDogRestNormal = objectNormal;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDogRestPos = transformed;')
    .replace('#include <defaultnormal_vertex>', /* glsl */`#include <defaultnormal_vertex>
#ifdef DOG_TRIPLANAR
{
  mat3 dogSkin = mat3(1.0);
  #ifdef USE_SKINNING
    dogSkin = mat3(skinMatrix);
  #endif
  #ifdef USE_INSTANCING
    dogSkin = mat3(instanceMatrix) * dogSkin;
  #endif
  vDogRestToView = normalMatrix * dogSkin;
}
#endif`)
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${REST_FRAGMENT_PARS}`)
}

const TRIPLANAR_MAP = /* glsl */`
vec3 dogP = vDogRestPos * uDogTriScale;
vec3 dogW = dogTriWeights(normalize(vDogRestNormal));
#ifdef USE_MAP
  diffuseColor *= dogTri(map, dogP, dogW);
#endif
`

const TRIPLANAR_ROUGHNESS = /* glsl */`
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  roughnessFactor *= dogTri(roughnessMap, dogP, dogW).g;
#endif
`

// Whiteout-blended triplanar normal in rest space, then carried to view space
// through the skinned rest-to-view frame.
const TRIPLANAR_NORMAL = /* glsl */`
#ifdef USE_NORMALMAP_TANGENTSPACE
{
  vec3 dogN = normalize(vDogRestNormal);
  vec3 tx = texture2D(normalMap, dogP.zy).xyz * 2.0 - 1.0; tx.xy *= normalScale;
  vec3 ty = texture2D(normalMap, dogP.xz).xyz * 2.0 - 1.0; ty.xy *= normalScale;
  vec3 tz = texture2D(normalMap, dogP.xy).xyz * 2.0 - 1.0; tz.xy *= normalScale;
  tx = vec3(tx.xy + dogN.zy, abs(tx.z) * dogN.x);
  ty = vec3(ty.xy + dogN.xz, abs(ty.z) * dogN.y);
  tz = vec3(tz.xy + dogN.xy, abs(tz.z) * dogN.z);
  vec3 dogRestN = normalize(tx.zyx * dogW.x + ty.xzy * dogW.y + tz.xyz * dogW.z);
  normal = normalize(vDogRestToView * dogRestN);
  #ifdef DOUBLE_SIDED
    normal *= faceDirection;
  #endif
}
#endif
`

function applyTriplanar(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <map_fragment>', TRIPLANAR_MAP)
    .replace('#include <roughnessmap_fragment>', TRIPLANAR_ROUGHNESS)
    .replace('#include <normal_fragment_maps>', TRIPLANAR_NORMAL)
}

interface SurfaceTweak {
  triplanar: boolean
  triScale: number
  coat?: { countershade: number; fuzz: number; fuzzTint: THREE.Color }
}

/** Triplanar and fur tweaks for coat, nose and bed. Chains any existing onBeforeCompile. */
function tweakSurface(material: THREE.MeshPhysicalMaterial, name: string, tweak: SurfaceTweak) {
  const uniforms: Record<string, THREE.IUniform> = { uDogTriScale: { value: tweak.triScale } }
  if (tweak.coat) {
    uniforms.uDogCountershade = { value: tweak.coat.countershade }
    uniforms.uDogFuzz = { value: tweak.coat.fuzz }
    uniforms.uDogFuzzTint = { value: tweak.coat.fuzzTint }
  }
  material.userData.dogUniforms = uniforms
  if (tweak.triplanar) material.defines = { ...(material.defines ?? {}), DOG_TRIPLANAR: '' }
  const previous = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    injectRestFrame(shader)
    if (tweak.coat) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uDogCountershade;\nuniform float uDogFuzz;\nuniform vec3 uDogFuzzTint;')
        .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
{
  // Countershading from the rest normal: darker, redder back; paler belly.
  float dogUp = normalize(vDogRestNormal).y;
  float dogBack = smoothstep(0.15, 0.95, dogUp) * uDogCountershade;
  float dogBelly = (1.0 - smoothstep(-0.85, -0.1, dogUp)) * uDogCountershade;
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.74, 0.68, 0.62), dogBack);
  diffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb * vec3(1.22, 1.2, 1.16), vec3(1.0)), dogBelly);
}`)
        .replace('#include <normal_fragment_maps>', /* glsl */`vec3 dogBaseNormal = normal;
#include <normal_fragment_maps>
{
  // Soft fur edge: at grazing angles the tips go paler and the strand normals relax.
  float dogNdV = saturate(dot(normal, normalize(vViewPosition)));
  float dogRim = pow(1.0 - dogNdV, 2.5) * uDogFuzz;
  diffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb * uDogFuzzTint, vec3(1.0)), dogRim);
  normal = normalize(mix(normal, dogBaseNormal, dogRim * 0.7));
}`)
    }
    // After the coat edits: triplanar swaps out the map/normal includes they hook onto.
    if (tweak.triplanar) applyTriplanar(shader)
  }
  const key = `dog-${name}-${tweak.triplanar ? 'tri' : 'uv'}`
  material.customProgramCacheKey = () => key
}

function tweakEyes(material: THREE.MeshPhysicalMaterial, axis: THREE.Vector3, iris: THREE.Color, catchlight: number) {
  const uniforms: Record<string, THREE.IUniform> = {
    uEyeAxis: { value: axis },
    uIrisOuter: { value: iris.clone().multiplyScalar(0.55) },
    uIrisInner: { value: iris.clone().lerp(new THREE.Color(1, 0.75, 0.35), 0.25) },
    uSclera: { value: new THREE.Color(0.05, 0.035, 0.028) },
    uIrisR: { value: 0.8 },
    uPupilR: { value: 0.36 },
    uCatchDir: { value: new THREE.Vector3(-0.38, 0.48, 0.79).normalize() },
    uCatchStrength: { value: catchlight },
  }
  material.userData.dogUniforms = uniforms
  const previous = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    injectRestFrame(shader)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
uniform vec3 uEyeAxis;
uniform vec3 uIrisOuter;
uniform vec3 uIrisInner;
uniform vec3 uSclera;
uniform float uIrisR;
uniform float uPupilR;
uniform vec3 uCatchDir;
uniform float uCatchStrength;`)
      .replace('#include <color_fragment>', /* glsl */`#include <color_fragment>
{
  // Iris and pupil from the rest normal, so it needs no UVs and stays sharp.
  vec3 en = normalize(vDogRestNormal);
  vec3 ea = uEyeAxis;
  ea.x = abs(ea.x) * (vDogRestPos.x < 0.0 ? -1.0 : 1.0); // mirror for the -x eye
  ea = normalize(ea);
  vec3 eref = abs(ea.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 ex = normalize(cross(eref, ea));
  vec3 ey = cross(ea, ex);
  vec2 ep = vec2(dot(en, ex), dot(en, ey));
  float er = length(ep);
  float front = step(0.0, dot(en, ea));
  float ang = atan(ep.y, ep.x);
  float fibres = 0.5 + 0.5 * sin(ang * 37.0 + sin(ang * 11.0) * 2.0);
  vec3 iris = mix(uIrisInner, uIrisOuter, smoothstep(uPupilR, uIrisR, er)) * (0.8 + 0.35 * fibres);
  iris *= mix(1.0, 0.3, smoothstep(uIrisR * 0.8, uIrisR, er));
  float irisMask = front * (1.0 - smoothstep(uIrisR - 0.03, uIrisR + 0.01, er));
  float pupilMask = front * (1.0 - smoothstep(uPupilR - 0.02, uPupilR + 0.01, er));
  vec3 eyeColour = mix(uSclera, iris, irisMask);
  diffuseColor.rgb = mix(eyeColour, vec3(0.004), pupilMask);
}`)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
{
  // Catchlight fixed to the camera, like a window behind the viewer: a dim room has no env map to reflect.
  float dogD = dot(normal, uCatchDir);
  float dogSpot = smoothstep(0.986, 0.994, dogD) + 0.25 * smoothstep(0.995, 0.999, dot(normal, normalize(uCatchDir + vec3(0.5, -0.45, 0.0))));
  totalEmissiveRadiance += vec3(1.0, 0.97, 0.92) * dogSpot * uCatchStrength;
}`)
  }
  material.customProgramCacheKey = () => 'dog-eyes'
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Makes the dog's materials. Cheap after the first call (bakes are cached).
 *
 *   const look = createDogMaterials()
 *   skin.material = [look.coat, look.eyes, look.nose]
 *   bed.material = look.bed
 *   // on teardown
 *   look.dispose()
 */
export function createDogMaterials(opts: DogMaterialOptions = {}): DogMaterials {
  const size = opts.textureSize ?? 512
  const vertexColors = opts.vertexColors ?? true
  const triplanar = (opts.mapping ?? 'uv') === 'triplanar'
  const bedPattern = opts.bedPattern ?? (vertexColors ? 'detail' : 'plaid')
  const tri = opts.triplanarScale ?? {}

  const keys: string[] = []
  const clones: THREE.Texture[] = []
  const take = (key: string, make: () => THREE.DataTexture, repeat: number | readonly [number, number]) => {
    const colorSpace = key.includes('albedo') || key.startsWith('bed-detail') || key.startsWith('bed-plaid') ? THREE.SRGBColorSpace : THREE.NoColorSpace
    let blank = false
    const entry = acquire(key, () => {
      if (!opts.deferBakes) return make()
      // Same size and format, no pixels yet: the room's worker paints it (fillDogTexture).
      blank = true
      const side = dogTextureSize(key)
      return dataTexture(new Uint8ClampedArray(side * side * 4), side, colorSpace)
    })
    if (blank) entry.blank = true
    const base = entry.texture
    keys.push(key)
    const clone = base.clone()
    entry.clones.add(clone)
    // Clones share the Source, so the pixels upload once for every dog.
    if (typeof repeat === 'number') clone.repeat.set(repeat, repeat)
    else clone.repeat.set(repeat[0], repeat[1])
    clone.needsUpdate = true
    clones.push(clone)
    return clone
  }

  const coatRepeat = opts.coatRepeat ?? COAT_REPEAT
  const coatMap = take(`coat-albedo-${size}`, () => dataTexture(coatAlbedoPixels(size), size, THREE.SRGBColorSpace), coatRepeat)
  const coatNormal = take(`coat-normal-${size}`, () => dataTexture(coatNormalPixels(size), size, THREE.NoColorSpace), coatRepeat)
  const coatRough = take(`coat-rough-${size}`, () => dataTexture(coatRoughnessPixels(size), size, THREE.NoColorSpace), coatRepeat)

  const noseRepeat = opts.noseRepeat ?? 3
  const noseMap = take('nose-albedo', () => dataTexture(noseAlbedoPixels(), NOSE_SIZE, THREE.SRGBColorSpace), noseRepeat)
  const noseNormal = take('nose-normal', () => dataTexture(noseNormalPixels(), NOSE_SIZE, THREE.NoColorSpace), noseRepeat)
  const noseRough = take('nose-rough', () => dataTexture(noseRoughnessPixels(), NOSE_SIZE, THREE.NoColorSpace), noseRepeat)

  const bedRepeat = opts.bedRepeat ?? 2
  const bedMap = take(`bed-${bedPattern}-${size}`, () => dataTexture(
    bedPattern === 'plaid' ? bedPlaidAlbedoPixels(size) : bedDetailAlbedoPixels(size), size, THREE.SRGBColorSpace), bedRepeat)
  const bedNormal = take(`bed-normal-${size}`, () => dataTexture(bedNormalPixels(size), size, THREE.NoColorSpace), bedRepeat)
  const bedRough = take(`bed-rough-${size}`, () => dataTexture(bedRoughnessPixels(size), size, THREE.NoColorSpace), bedRepeat)

  const coat = new THREE.MeshPhysicalMaterial({
    name: 'room-dog-coat',
    color: vertexColors ? '#ffffff' : (opts.coatColor ?? DOG_COAT_PALETTE.base),
    vertexColors,
    map: coatMap,
    normalMap: coatNormal,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: coatRough,
    roughness: 1,
    metalness: 0,
    specularIntensity: 0.35,
    // Warm sheen gives the soft rim of light along the fur.
    sheen: 1,
    sheenRoughness: 0.42,
    sheenColor: new THREE.Color('#e9c088'),
  })
  tweakSurface(coat, 'coat', {
    triplanar,
    triScale: tri.coat ?? 5,
    coat: {
      countershade: opts.countershade ?? (vertexColors ? 0.25 : 0.6),
      fuzz: opts.fuzz ?? 0.5,
      fuzzTint: new THREE.Color(1.18, 1.14, 1.06),
    },
  })

  const eyes = new THREE.MeshPhysicalMaterial({
    name: 'room-dog-eyes',
    color: '#ffffff',
    roughness: 0.12,
    metalness: 0,
    ior: 1.376,
    specularIntensity: 1,
    clearcoat: 1,
    clearcoatRoughness: 0.03,
  })
  const axis = new THREE.Vector3(Math.sin(0.36), 0, Math.cos(0.36))
  if (opts.eyeAxis) axis.set(opts.eyeAxis.x, opts.eyeAxis.y, opts.eyeAxis.z)
  tweakEyes(eyes, axis.normalize(), new THREE.Color(opts.irisColor ?? '#6b3a17'), opts.catchlight ?? 0.9)

  const nose = new THREE.MeshPhysicalMaterial({
    name: 'room-dog-nose',
    color: '#ffffff',
    map: noseMap,
    normalMap: noseNormal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: noseRough,
    roughness: 1,
    metalness: 0,
    // Damp leather: a thin glossy film over the bumps.
    clearcoat: 0.45,
    clearcoatRoughness: 0.3,
  })
  tweakSurface(nose, 'nose', { triplanar, triScale: tri.nose ?? 18 })

  const bed = new THREE.MeshPhysicalMaterial({
    name: 'room-dog-bed',
    color: '#ffffff',
    vertexColors,
    map: bedMap,
    normalMap: bedNormal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: bedRough,
    roughness: 1,
    metalness: 0,
    specularIntensity: 0.3,
    sheen: 0.7,
    sheenRoughness: 0.8,
    sheenColor: new THREE.Color('#d8c2a8'),
  })
  tweakSurface(bed, 'bed', { triplanar, triScale: tri.bed ?? 2 })

  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    coat.dispose()
    eyes.dispose()
    nose.dispose()
    bed.dispose()
    clones.forEach(texture => texture.dispose())
    keys.forEach((key, index) => release(key, clones[index]!))
  }

  /** Texture keys this call left blank (deferBakes): fill each with fillDogTexture(key, computeDogTexturePixels(key)). */
  const blankKeys = keys.filter(isDogTextureBlank)
  return { coat, eyes, nose, bed, textures: clones, blankKeys, dispose }
}
