import * as THREE from 'three'

/** What every prop factory returns. */
export interface Prop<T extends THREE.Object3D = THREE.Object3D> {
  object: T
  /** Frees this prop's GPU resources. Shared textures and geometry are ref-counted, so it is safe to call per prop. */
  dispose(): void
}

// ---------------------------------------------------------------------------
// Ref-counted GPU cache. Many chips, cards and stacks share one texture or one
// geometry; each prop acquires what it uses and releases it on dispose(). When
// the last user lets go the resource is disposed and forgotten, so a create ->
// dispose -> create cycle (React StrictMode) rebuilds cleanly.
// ---------------------------------------------------------------------------

interface CacheEntry {
  value: { dispose(): void }
  refs: number
}

const gpuCache = new Map<string, CacheEntry>()

export function acquire<T extends { dispose(): void }>(key: string, create: () => T): T {
  const entry = gpuCache.get(key)
  if (entry) {
    entry.refs += 1
    return entry.value as T
  }
  const value = create()
  gpuCache.set(key, { value, refs: 1 })
  return value
}

export function release(key: string) {
  const entry = gpuCache.get(key)
  if (!entry) return
  entry.refs -= 1
  if (entry.refs <= 0) {
    entry.value.dispose()
    gpuCache.delete(key)
  }
}

/** Collects what a prop owns or acquired, and frees it all at once. */
export class Disposer {
  private keys: string[] = []
  private owned: Array<{ dispose(): void }> = []
  private extra: Array<() => void> = []

  /** Acquire a shared resource for the life of this prop. */
  shared<T extends { dispose(): void }>(key: string, create: () => T): T {
    this.keys.push(key)
    return acquire(key, create)
  }

  /** Track something only this prop uses. */
  own<T extends { dispose(): void }>(value: T): T {
    this.owned.push(value)
    return value
  }

  onDispose(callback: () => void) {
    this.extra.push(callback)
  }

  dispose = () => {
    for (const callback of this.extra.splice(0)) callback()
    for (const value of this.owned.splice(0)) value.dispose()
    for (const key of this.keys.splice(0)) release(key)
  }
}

// ---------------------------------------------------------------------------
// Noise and maths.
// ---------------------------------------------------------------------------

export const TAU = Math.PI * 2
export const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
export const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}
export const bell = (distance: number, width: number) => Math.exp(-(distance * distance) / (width * width))

export function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Smooth value noise in -0.5..0.5 that tiles over the unit square (`cellsX` by `cellsY` cells). */
export function periodicNoise(seed: number, cellsX: number, cellsY: number) {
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

/** Non-tiling value noise in 0..1. */
export function valueNoise(x: number, y: number) {
  const hash = (a: number, b: number) => {
    const value = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
    return value - Math.floor(value)
  }
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash(ix, iy)
  const b = hash(ix + 1, iy)
  const c = hash(ix, iy + 1)
  const d = hash(ix + 1, iy + 1)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
}

// ---------------------------------------------------------------------------
// Textures. Data textures: row 0 is v = 0 (bottom), no flip, linear.
// ---------------------------------------------------------------------------

export interface DataTextureOptions {
  wrap?: boolean
  wrapU?: boolean
  colorSpace?: THREE.ColorSpace
  anisotropy?: number
}

export function makeDataTexture(data: Uint8Array, width: number, height: number, options: DataTextureOptions = {}) {
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat)
  texture.colorSpace = options.colorSpace ?? THREE.NoColorSpace
  texture.anisotropy = options.anisotropy ?? 8
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  if (options.wrap || options.wrapU) texture.wrapS = THREE.RepeatWrapping
  if (options.wrap) texture.wrapT = THREE.RepeatWrapping
  texture.needsUpdate = true
  return texture
}

/**
 * Height field (row-major, row 0 = v 0) to a tangent-space normal map
 * (OpenGL convention: green = +v). `strength` scales the slopes.
 */
export function heightToNormalData(
  field: ArrayLike<number>,
  width: number,
  height: number,
  strength: number,
  wrapU = true,
  wrapV = true,
  /** Fill only these rows of an array from an earlier call (a big map in short tasks). */
  part?: { out: Uint8Array<ArrayBuffer>; from: number; to: number }
) {
  const out = part?.out ?? new Uint8Array(width * height * 4)
  const at = (i: number, j: number) => {
    const ci = wrapU ? (i + width) % width : Math.min(width - 1, Math.max(0, i))
    const cj = wrapV ? (j + height) % height : Math.min(height - 1, Math.max(0, j))
    return field[cj * width + ci]!
  }
  for (let j = part?.from ?? 0; j < (part?.to ?? height); j += 1) {
    for (let i = 0; i < width; i += 1) {
      // Sobel slopes.
      const dx = (at(i + 1, j - 1) + 2 * at(i + 1, j) + at(i + 1, j + 1) - at(i - 1, j - 1) - 2 * at(i - 1, j) - at(i - 1, j + 1)) * strength
      const dy = (at(i - 1, j + 1) + 2 * at(i, j + 1) + at(i + 1, j + 1) - at(i - 1, j - 1) - 2 * at(i, j - 1) - at(i + 1, j - 1)) * strength
      const inverse = 1 / Math.sqrt(dx * dx + dy * dy + 1)
      const o = (j * width + i) * 4
      out[o] = Math.round((-dx * inverse * 0.5 + 0.5) * 255)
      out[o + 1] = Math.round((-dy * inverse * 0.5 + 0.5) * 255)
      out[o + 2] = Math.round((inverse * 0.5 + 0.5) * 255)
      out[o + 3] = 255
    }
  }
  return out
}

/** Greyscale 0..1 values to an RGBA data array (roughness reads G, metalness B, AO R: all equal here). */
export function greyData(width: number, height: number, valueAt: (i: number, j: number) => number) {
  const out = new Uint8Array(width * height * 4)
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const value = Math.round(clamp01(valueAt(i, j)) * 255)
      const o = (j * width + i) * 4
      out[o] = value
      out[o + 1] = value
      out[o + 2] = value
      out[o + 3] = 255
    }
  }
  return out
}

export function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable for the landing props.')
  return { canvas, context }
}

/** A painted sRGB canvas texture with full anisotropy and mipmaps. */
export function makeCanvasTexture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = colorSpace
  texture.anisotropy = 16
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  return texture
}

/** Display font used for printed numerals (falls back to Arial Black). */
export function displayFont() {
  if (typeof document === 'undefined') return "'Arial Black', Arial, sans-serif"
  const variable = getComputedStyle(document.documentElement).getPropertyValue('--font-unbounded').trim()
  return variable ? `${variable}, 'Arial Black', Arial, sans-serif` : "'Arial Black', Arial, sans-serif"
}

/** Runs `repaint` again once web fonts have loaded (only if they were not ready yet). */
export function repaintWhenFontsLoad(repaint: () => void) {
  if (typeof document === 'undefined' || !document.fonts) return
  if (document.fonts.status === 'loaded') return
  void document.fonts.ready.then(repaint)
}

/** Marks every mesh under `root` to cast and receive shadows. */
export function enableShadows(root: THREE.Object3D, cast = true, receive = true) {
  root.traverse(child => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = cast
      child.receiveShadow = receive
    }
  })
}
