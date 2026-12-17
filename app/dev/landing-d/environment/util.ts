/**
 * Small helpers shared by the environment builders: a resource tracker,
 * seeded noise, texture makers and geometry helpers (merge by material,
 * world-projected UVs, per-vertex colour). No module-level caches and no
 * `document` access at import time, so create -> dispose -> create is clean.
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// ---------------------------------------------------------------------------
// Resource tracking

export class Tracker {
  private items = new Set<{ dispose(): void }>()
  add<T extends { dispose(): void }>(item: T): T {
    this.items.add(item)
    return item
  }
  dispose() {
    for (const item of this.items) item.dispose()
    this.items.clear()
  }
}

// ---------------------------------------------------------------------------
// Noise

export function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Smooth value noise in -0.5..0.5, periodic over `cellsX` x `cellsY` cells of the unit square. */
export function periodicNoise(seed: number, cellsX: number, cellsY: number) {
  const random = seeded(seed)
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
    const top = grid[y0 * cellsX + x0] * (1 - fx) + grid[y0 * cellsX + x1] * fx
    const bottom = grid[y1 * cellsX + x0] * (1 - fx) + grid[y1 * cellsX + x1] * fx
    return top * (1 - fy) + bottom * fy
  }
}

export const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// ---------------------------------------------------------------------------
// Textures

export function dataTexture(data: Uint8Array, size: number, colorSpace: THREE.ColorSpace, anisotropy: number) {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  texture.colorSpace = colorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = anisotropy
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

/** Height field (row-major, wraps both ways) to an OpenGL tangent-space normal map. */
export function heightToNormal(field: Float32Array, size: number, strength: number) {
  const out = new Uint8Array(size * size * 4)
  const at = (i: number, j: number) => field[((j + size) % size) * size + ((i + size) % size)]
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const dx = (at(i + 1, j) - at(i - 1, j)) * strength
      const dy = (at(i, j + 1) - at(i, j - 1)) * strength
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1)
      const o = (j * size + i) * 4
      out[o] = Math.round((-dx * inv * 0.5 + 0.5) * 255)
      out[o + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255)
      out[o + 2] = Math.round((inv * 0.5 + 0.5) * 255)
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
  if (!context) throw new Error('Canvas 2D is unavailable for the landing environment.')
  return { canvas, context }
}

export function canvasTexture(canvas: HTMLCanvasElement, anisotropy: number, colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = colorSpace
  texture.anisotropy = anisotropy
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  return texture
}

/** A soft radial glow (white, alpha falls off), for additive light cards. */
export function glowTexture(size = 128) {
  const { canvas, context } = makeCanvas(size, size)
  const h = size / 2
  const gradient = context.createRadialGradient(h, h, 0, h, h, h)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(0.18, 'rgba(255,255,255,0.55)')
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.16)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  context.fillStyle = gradient
  context.fillRect(0, 0, size, size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

// ---------------------------------------------------------------------------
// Geometry

export type Part = THREE.BufferGeometry

export function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z)
}

export function cylinder(rTop: number, rBottom: number, h: number, x: number, y: number, z: number, segments = 16) {
  return new THREE.CylinderGeometry(rTop, rBottom, h, segments).translate(x, y, z)
}

/** Flat colour on every vertex (Float32, may exceed 1 for emissive parts). */
export function tint(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation | THREE.Color, gain = 1) {
  const c = color instanceof THREE.Color ? color : new THREE.Color(color)
  const count = geometry.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = c.r * gain
    colors[index * 3 + 1] = c.g * gain
    colors[index * 3 + 2] = c.b * gain
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

/** Multiplies existing vertex colours by f(position). */
export function shadeColors(geometry: THREE.BufferGeometry, shade: (x: number, y: number, z: number) => number) {
  const position = geometry.getAttribute('position')
  const color = geometry.getAttribute('color')
  for (let index = 0; index < position.count; index += 1) {
    const s = shade(position.getX(index), position.getY(index), position.getZ(index))
    color.setXYZ(index, color.getX(index) * s, color.getY(index) * s, color.getZ(index) * s)
  }
  return geometry
}

/**
 * World-projected UVs (per vertex, from the dominant normal axis), so wood
 * grain keeps one scale across boxes of any size. Call after positioning.
 */
export function projectUv(geometry: THREE.BufferGeometry, scale: number, grainAlongY = true) {
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const uv = new Float32Array(position.count * 2)
  for (let index = 0; index < position.count; index += 1) {
    const nx = Math.abs(normal.getX(index))
    const ny = Math.abs(normal.getY(index))
    const nz = Math.abs(normal.getZ(index))
    const x = position.getX(index)
    const y = position.getY(index)
    const z = position.getZ(index)
    let u: number
    let v: number
    if (ny >= nx && ny >= nz) {
      u = x
      v = z
    } else if (nx >= nz) {
      u = grainAlongY ? z : y
      v = grainAlongY ? y : z
    } else {
      u = grainAlongY ? x : y
      v = grainAlongY ? y : x
    }
    uv[index * 2] = u * scale
    uv[index * 2 + 1] = v * scale
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geometry
}

/** Grain runs along the geometry's longest axis (beams, rails, shelves). */
export function projectUvLong(geometry: THREE.BufferGeometry, scale: number) {
  geometry.computeBoundingBox()
  const size = geometry.boundingBox!.getSize(new THREE.Vector3())
  const position = geometry.getAttribute('position')
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals()
  const normal = geometry.getAttribute('normal')
  const long = size.x >= size.y && size.x >= size.z ? 0 : size.y >= size.z ? 1 : 2
  const uv = new Float32Array(position.count * 2)
  const p = [0, 0, 0]
  const n = [0, 0, 0]
  for (let index = 0; index < position.count; index += 1) {
    p[0] = position.getX(index)
    p[1] = position.getY(index)
    p[2] = position.getZ(index)
    n[0] = Math.abs(normal.getX(index))
    n[1] = Math.abs(normal.getY(index))
    n[2] = Math.abs(normal.getZ(index))
    // Across-grain axis: the remaining axis that is not the face normal.
    const axes = [0, 1, 2].filter(a => a !== long)
    const across = n[axes[0]] >= n[axes[1]] ? axes[1] : axes[0]
    uv[index * 2] = p[across] * scale
    uv[index * 2 + 1] = p[long] * scale
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  return geometry
}

/** Merges parts into one geometry (all non-indexed, same attribute set). Disposes the parts. */
export function merge(parts: THREE.BufferGeometry[], attributes: readonly string[] = ['position', 'normal', 'uv', 'color']) {
  if (parts.length === 0) return null
  const prepared = parts.map(part => {
    let next = part.index ? part.toNonIndexed() : part
    if (next !== part) part.dispose()
    if (!next.getAttribute('normal')) next.computeVertexNormals()
    if (attributes.includes('uv') && !next.getAttribute('uv')) {
      next.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(next.getAttribute('position').count * 2), 2))
    }
    if (attributes.includes('color') && !next.getAttribute('color')) tint(next, '#ffffff')
    for (const name of Object.keys(next.attributes)) if (!attributes.includes(name)) next.deleteAttribute(name)
    next.morphAttributes = {}
    next.clearGroups()
    return next
  })
  const merged = mergeGeometries(prepared, false)
  prepared.forEach(part => part.dispose())
  if (merged) {
    merged.computeBoundingBox()
    merged.computeBoundingSphere()
  }
  return merged
}

export function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry | null,
  material: THREE.Material,
  name: string,
  tracker: Tracker,
  options: { cast?: boolean; receive?: boolean; order?: number } = {}
) {
  if (!geometry) return null
  tracker.add(geometry)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = name
  mesh.castShadow = options.cast ?? false
  mesh.receiveShadow = options.receive ?? false
  if (options.order !== undefined) mesh.renderOrder = options.order
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  parent.add(mesh)
  return mesh
}
