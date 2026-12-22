import * as THREE from 'three'
import {
  Disposer,
  bell,
  displayFont,
  heightToNormalData,
  makeCanvas,
  makeCanvasTexture,
  makeDataTexture,
  repaintWhenFontsLoad,
  seededRandom,
  smooth,
  valueNoise,
  type Prop,
} from './shared'

/**
 * Clay casino chips, upgraded from the game's chip (components/three/tableChipGeometry.ts):
 * the same rolled-rim puck and moulded face, at a higher resolution, with bolder edge
 * inserts and a glossy clear-coated finish like the landing's reference shot.
 *
 * Units are metres at real size: a 39 mm chip, 3.4 mm thick.
 */
export const CHIP_RADIUS = 0.0195
export const CHIP_HEIGHT = 0.0034

export type ChipColorName = 'red' | 'blue' | 'green' | 'black' | 'white' | 'purple' | 'yellow' | 'orange' | 'pink'

export interface ChipPalette {
  /** Clay body colour. */
  body: string
  /** Edge insert (stripe) colour. */
  stripe: string
  /** Ink for the printed value and inlay rings. */
  ink: string
  /** Printed value on the inlay. */
  label: string
}

export const CHIP_PALETTES: Record<ChipColorName, ChipPalette> = {
  white: { body: '#e8e3d6', stripe: '#1f4fb4', ink: '#1b2b5c', label: '1' },
  red: { body: '#b0141f', stripe: '#ebe4d4', ink: '#650b14', label: '5' },
  blue: { body: '#1c3f9c', stripe: '#ebe4d4', ink: '#0e2358', label: '10' },
  green: { body: '#0e7a40', stripe: '#ebe4d4', ink: '#064522', label: '25' },
  black: { body: '#16171b', stripe: '#ebe4d4', ink: '#111216', label: '100' },
  purple: { body: '#5a2a92', stripe: '#ebe4d4', ink: '#2d1452', label: '500' },
  yellow: { body: '#e2ae1c', stripe: '#fbf6ea', ink: '#6a4700', label: '1K' },
  orange: { body: '#d9621a', stripe: '#ebe4d4', ink: '#6e2c06', label: '5K' },
  pink: { body: '#d9558c', stripe: '#ebe4d4', ink: '#6e1a3e', label: '2' },
}

export interface ChipStackOptions {
  /** A palette name, any CSS colour (stripes default to ivory), or a full palette. */
  color: ChipColorName | string | Partial<ChipPalette>
  /** Chips in the stack (1..200). */
  count: number
  radius?: number
  height?: number
  /** 0 = a perfectly squared column, 1 = a casually stacked one (default 1). */
  messiness?: number
  /** Changes the per-chip jitter; stacks with the same seed look the same. */
  seed?: number
  /** Override the printed value. */
  label?: string
}

export interface ChipStackProp extends Prop<THREE.InstancedMesh> {
  /** Height of the stack's top face above its base (the base sits on y = 0). */
  top: number
  palette: ChipPalette
}

// ---------------------------------------------------------------------------
// Geometry (copied from the game's buildPuckGeometry, lean variant).
// ---------------------------------------------------------------------------

interface PuckFaceRing {
  r: number
  sink: number
}

const CHIP_INLAY_RADIUS = 0.6
const CHIP_INSERTS = 6
const CHIP_INSERT_FROM = 0.34
const CHIP_INSERT_TO = 0.66
const CHIP_MOULD_COUNT = 24
const CHIP_SEGMENTS = 56

/** Material groups: 0 = side band (v 0..0.125 bottom fillet, 0.125..0.875 edge, 0.875..1 top fillet), 1 = both faces. */
function buildChipGeometry(radius: number, height: number) {
  const segments = CHIP_SEGMENTS
  const fillet = Math.min(height * 0.24, radius * 0.09)
  const filletSteps = 3
  const recess = height * 0.05
  const faceProfile: readonly PuckFaceRing[] = [
    { r: 0.0, sink: recess },
    { r: CHIP_INLAY_RADIUS - 0.012, sink: recess },
    { r: CHIP_INLAY_RADIUS + 0.022, sink: 0 },
    { r: 0.82, sink: 0 },
    { r: 1.0, sink: 0 },
  ]
  const faceRadius = radius - fillet
  const half = height / 2
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const rings: Array<{ r: number; y: number; v: number; nr: number; ny: number }> = []
  for (let step = 0; step <= filletSteps; step += 1) {
    const t = step / filletSteps
    const angle = -Math.PI / 2 + t * (Math.PI / 2)
    rings.push({ r: faceRadius + fillet * Math.cos(angle), y: -half + fillet + fillet * Math.sin(angle), v: 0.125 * t, nr: Math.cos(angle), ny: Math.sin(angle) })
  }
  for (let step = 0; step <= filletSteps; step += 1) {
    const t = step / filletSteps
    const angle = t * (Math.PI / 2)
    rings.push({ r: faceRadius + fillet * Math.cos(angle), y: half - fillet + fillet * Math.sin(angle), v: 0.875 + 0.125 * t, nr: Math.cos(angle), ny: Math.sin(angle) })
  }
  const columns = segments + 1
  for (const ring of rings) {
    for (let column = 0; column <= segments; column += 1) {
      const u = column / segments
      const angle = u * Math.PI * 2
      const sin = Math.sin(angle)
      const cos = Math.cos(angle)
      positions.push(sin * ring.r, ring.y, cos * ring.r)
      normals.push(sin * ring.nr, ring.ny, cos * ring.nr)
      uvs.push(u, ring.v)
    }
  }
  for (let strip = 0; strip < rings.length - 1; strip += 1) {
    for (let column = 0; column < segments; column += 1) {
      const a = strip * columns + column
      const b = (strip + 1) * columns + column
      indices.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  const sideCount = indices.length

  const flatProfile: readonly PuckFaceRing[] = [{ r: 0, sink: 0 }, { r: 1, sink: 0 }]
  for (const sign of [1, -1] as const) {
    const profile = sign < 0 ? flatProfile : faceProfile
    const centre = positions.length / 3
    positions.push(0, sign * (half - profile[0]!.sink), 0)
    normals.push(0, sign, 0)
    uvs.push(0.5, 0.5)
    const ringStart: number[] = []
    for (let index = 1; index < profile.length; index += 1) {
      const entry = profile[index]!
      const before = profile[index - 1]!
      const after = profile[Math.min(profile.length - 1, index + 1)]!
      const slope = (after.sink - before.sink) / Math.max(1e-4, (after.r - before.r) * faceRadius)
      const lean = Math.atan(-slope)
      ringStart.push(positions.length / 3)
      for (let column = 0; column <= segments; column += 1) {
        const angle = (column / segments) * Math.PI * 2
        const sin = Math.sin(angle)
        const cos = Math.cos(angle)
        positions.push(sin * faceRadius * entry.r, sign * (half - entry.sink), cos * faceRadius * entry.r)
        normals.push(-sin * Math.sin(lean), sign * Math.cos(lean), -cos * Math.sin(lean))
        uvs.push(sin * 0.5 * entry.r + 0.5, cos * 0.5 * entry.r * sign + 0.5)
      }
    }
    for (let column = 0; column < segments; column += 1) {
      const a = ringStart[0]! + column
      if (sign > 0) indices.push(centre, a, a + 1)
      else indices.push(centre, a + 1, a)
    }
    for (let ring = 0; ring < ringStart.length - 1; ring += 1) {
      for (let column = 0; column < segments; column += 1) {
        const a = ringStart[ring]! + column
        const b = ringStart[ring + 1]! + column
        if (sign > 0) indices.push(a, b, a + 1, a + 1, b, b + 1)
        else indices.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.addGroup(0, sideCount, 0)
  geometry.addGroup(sideCount, indices.length - sideCount, 1)
  geometry.computeBoundingSphere()
  return geometry
}

// ---------------------------------------------------------------------------
// Textures.
// ---------------------------------------------------------------------------

function chipMould(radius: number, angleFraction: number) {
  const along = angleFraction * CHIP_MOULD_COUNT
  const a = along - Math.floor(along) - 0.5
  const b = (radius - 0.805) / 0.105
  return smooth(1, 0.72, Math.abs(a) * 2 + Math.abs(b))
}

function chipFaceHeight(x: number, y: number) {
  const radius = Math.hypot(x, y)
  if (radius < CHIP_INLAY_RADIUS - 0.01) return 0.02 * (valueNoise(x * 60, y * 60) - 0.5)
  let fraction = Math.atan2(x, y) / (Math.PI * 2)
  if (fraction < 0) fraction += 1
  let height = 0
  height += 0.5 * bell(radius - (CHIP_INLAY_RADIUS + 0.04), 0.02)
  height += 0.4 * bell(radius - 0.972, 0.016)
  height += 0.7 * chipMould(radius, fraction)
  if (radius > 0.67) {
    const within = fraction * CHIP_INSERTS - Math.floor(fraction * CHIP_INSERTS)
    const arc = (Math.PI * 2 * radius) / CHIP_INSERTS
    const seam = Math.min(Math.abs(within - CHIP_INSERT_FROM), Math.abs(within - CHIP_INSERT_TO)) * arc
    height -= 0.4 * bell(seam, 0.01)
  }
  height += 0.06 * (valueNoise(x * 90, y * 90) - 0.5) + 0.04 * (valueNoise(x * 23 + 4, y * 23) - 0.5)
  return height
}

const FACE_NORMAL_SIZE = 768
const FACE_NORMAL_SLICE = 128

/** Face relief to normals, in slices: `yield` marks where the work may pause. */
function* faceNormalSteps(): Generator<void, THREE.DataTexture> {
  const size = FACE_NORMAL_SIZE
  const field = new Float32Array(size * size)
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) field[j * size + i] = chipFaceHeight(((i + 0.5) / size) * 2 - 1, ((j + 0.5) / size) * 2 - 1)
    if (j % FACE_NORMAL_SLICE === FACE_NORMAL_SLICE - 1) yield
  }
  const out = new Uint8Array(size * size * 4)
  for (let from = 0; from < size; from += FACE_NORMAL_SLICE * 2) {
    heightToNormalData(field, size, size, 1.6, false, false, { out, from, to: Math.min(size, from + FACE_NORMAL_SLICE * 2) })
    yield
  }
  return makeDataTexture(out, size, size, { anisotropy: 8 })
}

function createFaceNormalTexture() {
  const steps = faceNormalSteps()
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/**
 * Makes the chips' shared maps ahead of the first stack, pausing between slices.
 * Call `release` once the stacks exist (they hold the maps from then on).
 * `sliceMs` is the quickest of the equal slices: the same sums on every
 * machine, so it says how fast this one's processor is.
 */
export async function prepareChipMaps(pause: () => Promise<void>): Promise<{ release: () => void; sliceMs: number }> {
  const disposer = new Disposer()
  const steps = faceNormalSteps()
  let sliceMs = Infinity
  let slices = 0
  let step: IteratorResult<void, THREE.DataTexture>
  for (;;) {
    const start = performance.now()
    step = steps.next()
    if (slices < FACE_NORMAL_SIZE / FACE_NORMAL_SLICE) sliceMs = Math.min(sliceMs, performance.now() - start)
    slices += 1
    if (step.done) break
    await pause()
  }
  const texture = step.value
  let used = false
  disposer.shared('chip-face-normal', () => {
    used = true
    return texture
  })
  if (!used) texture.dispose()
  await pause()
  disposer.shared('chip-face-roughness', createFaceRoughnessTexture)
  await pause()
  disposer.shared('chip-edge-normal', createEdgeNormalTexture)
  return { release: disposer.dispose, sliceMs }
}

/** Roughness (G): glossy clay, slightly duller mould pattern, a smooth laminated inlay. */
function createFaceRoughnessTexture() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const x = ((i + 0.5) / size) * 2 - 1
      const y = ((j + 0.5) / size) * 2 - 1
      const radius = Math.hypot(x, y)
      let fraction = Math.atan2(x, y) / (Math.PI * 2)
      if (fraction < 0) fraction += 1
      const grain = valueNoise(x * 37, y * 37) - 0.5
      const blotch = valueNoise(x * 5 + 9, y * 5 + 3) - 0.5
      const clay = 0.5 + grain * 0.08 + blotch * 0.1 + chipMould(radius, fraction) * 0.08
      const inlay = 0.28 + blotch * 0.06
      const roughness = clay + (inlay - clay) * smooth(CHIP_INLAY_RADIUS + 0.01, CHIP_INLAY_RADIUS - 0.01, radius)
      const o = (j * size + i) * 4
      data[o] = 255
      data[o + 1] = Math.round(Math.min(1, Math.max(0, roughness)) * 255)
      data[o + 2] = 0
      data[o + 3] = 255
    }
  }
  return makeDataTexture(data, size, size, { anisotropy: 4 })
}

function createEdgeNormalTexture() {
  const width = 1024
  const height = 64
  const field = new Float32Array(width * height)
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const u = (i + 0.5) / width
      const v = (j + 0.5) / height
      const within = u * CHIP_INSERTS - Math.floor(u * CHIP_INSERTS)
      const seam = Math.min(Math.abs(within - CHIP_INSERT_FROM), Math.abs(within - CHIP_INSERT_TO)) * (width / CHIP_INSERTS)
      field[j * width + i] = -0.5 * bell(seam, 1.8) + 0.25 * bell((v - 0.5) * height, 1.6) + 0.1 * (valueNoise(i * 0.4, j * 0.4) - 0.5)
    }
  }
  return makeDataTexture(heightToNormalData(field, width, height, 1.2, true, false), width, height, { wrapU: true, anisotropy: 8 })
}

function createEdgeTexture(palette: ChipPalette, seed: number) {
  const { canvas, context } = makeCanvas(1024, 128)
  const { width, height } = canvas
  context.fillStyle = palette.body
  context.fillRect(0, 0, width, height)
  const pitch = width / CHIP_INSERTS
  for (let insert = 0; insert < CHIP_INSERTS; insert += 1) {
    const from = (insert + CHIP_INSERT_FROM) * pitch
    const span = (CHIP_INSERT_TO - CHIP_INSERT_FROM) * pitch
    context.fillStyle = palette.stripe
    context.fillRect(from, 0, span, height)
    context.fillStyle = 'rgba(0, 0, 0, 0.22)'
    context.fillRect(from - 1, 0, 2, height)
    context.fillRect(from + span - 1, 0, 2, height)
  }
  // Parting line, a whisper of wear on the rims, clay speckle.
  context.fillStyle = 'rgba(0, 0, 0, 0.08)'
  context.fillRect(0, height / 2 - 1, width, 2)
  const rim = context.createLinearGradient(0, 0, 0, height)
  rim.addColorStop(0, 'rgba(255,255,255,0.05)')
  rim.addColorStop(0.12, 'rgba(255,255,255,0)')
  rim.addColorStop(0.88, 'rgba(255,255,255,0)')
  rim.addColorStop(1, 'rgba(255,255,255,0.05)')
  context.fillStyle = rim
  context.fillRect(0, 0, width, height)
  const random = seededRandom(0xed6e + seed)
  for (let speck = 0; speck < 2400; speck += 1) {
    context.fillStyle = random() > 0.5 ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.06)'
    context.fillRect(random() * width, random() * height, 1 + random() * 2, 1 + random())
  }
  const texture = makeCanvasTexture(canvas)
  texture.wrapS = THREE.RepeatWrapping
  return texture
}

function paintFace(context: CanvasRenderingContext2D, size: number, palette: ChipPalette, seed: number) {
  const c = size / 2
  context.fillStyle = palette.body
  context.fillRect(0, 0, size, size)
  const pitch = (Math.PI * 2) / CHIP_INSERTS
  for (let insert = 0; insert < CHIP_INSERTS; insert += 1) {
    const from = (insert + CHIP_INSERT_FROM) * pitch - Math.PI / 2
    const to = (insert + CHIP_INSERT_TO) * pitch - Math.PI / 2
    context.fillStyle = palette.stripe
    context.beginPath()
    context.arc(c, c, c * 1.45, from, to)
    context.arc(c, c, c * 0.67, to, from, true)
    context.closePath()
    context.fill()
    context.strokeStyle = 'rgba(0, 0, 0, 0.2)'
    context.lineWidth = 2
    context.stroke()
  }
  const mouldPitch = (Math.PI * 2) / CHIP_MOULD_COUNT
  for (let mould = 0; mould < CHIP_MOULD_COUNT; mould += 1) {
    const angle = (mould + 0.5) * mouldPitch - Math.PI / 2
    context.save()
    context.translate(c + Math.cos(angle) * c * 0.805, c + Math.sin(angle) * c * 0.805)
    context.rotate(angle)
    const halfRadial = c * 0.105 * 0.8
    const halfAround = c * 0.805 * mouldPitch * 0.5 * 0.8
    context.beginPath()
    context.moveTo(halfRadial, 0)
    context.lineTo(0, halfAround)
    context.lineTo(-halfRadial, 0)
    context.lineTo(0, -halfAround)
    context.closePath()
    context.fillStyle = 'rgba(255, 255, 255, 0.08)'
    context.fill()
    context.strokeStyle = 'rgba(0, 0, 0, 0.14)'
    context.lineWidth = 2
    context.stroke()
    context.restore()
  }
  context.strokeStyle = 'rgba(0, 0, 0, 0.18)'
  context.lineWidth = c * 0.012
  for (const ring of [CHIP_INLAY_RADIUS + 0.065, 0.95]) {
    context.beginPath()
    context.arc(c, c, c * ring, 0, Math.PI * 2)
    context.stroke()
  }
  // Ivory inlay in its recess.
  const inlayRadius = c * (CHIP_INLAY_RADIUS + 0.012)
  const inlay = context.createRadialGradient(c - c * 0.1, c - c * 0.1, 2, c, c, inlayRadius)
  inlay.addColorStop(0, '#f2ead2')
  inlay.addColorStop(1, '#e0d4b2')
  context.fillStyle = inlay
  context.beginPath()
  context.arc(c, c, inlayRadius, 0, Math.PI * 2)
  context.fill()
  context.strokeStyle = 'rgba(0, 0, 0, 0.3)'
  context.lineWidth = c * 0.018
  context.stroke()
  context.strokeStyle = palette.body
  context.lineWidth = c * 0.055
  context.beginPath()
  context.arc(c, c, c * 0.515, 0, Math.PI * 2)
  context.stroke()
  context.strokeStyle = palette.ink
  context.lineWidth = c * 0.01
  for (const ring of [0.475, 0.555]) {
    context.beginPath()
    context.arc(c, c, c * ring, 0, Math.PI * 2)
    context.stroke()
  }
  context.fillStyle = palette.stripe === '#ebe4d4' ? '#ebe4d4' : palette.stripe
  for (let pip = 0; pip < 12; pip += 1) {
    const angle = (pip / 12) * Math.PI * 2
    context.beginPath()
    context.arc(c + Math.cos(angle) * c * 0.515, c + Math.sin(angle) * c * 0.515, c * 0.014, 0, Math.PI * 2)
    context.fill()
  }
  // The value. The cap UVs mirror the canvas, so the numeral is printed mirrored.
  const label = palette.label
  context.fillStyle = palette.ink
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  const fontSize = c * (label.length === 1 ? 0.56 : label.length === 2 ? 0.44 : 0.32)
  context.font = `800 ${fontSize}px ${displayFont()}`
  context.save()
  context.translate(c, c)
  context.scale(-1, 1)
  context.fillText(label, 0, fontSize * 0.05, c * 0.8)
  context.restore()
  const random = seededRandom(0xc41b + seed)
  for (let speck = 0; speck < 6000; speck += 1) {
    const x = random() * size
    const y = random() * size
    if (Math.hypot(x - c, y - c) < inlayRadius) continue
    context.fillStyle = random() > 0.5 ? 'rgba(255, 255, 255, 0.045)' : 'rgba(0, 0, 0, 0.06)'
    context.fillRect(x, y, 1 + random() * 2, 1 + random() * 2)
  }
}

function createFaceTexture(palette: ChipPalette, seed: number) {
  const size = 1024
  const { canvas, context } = makeCanvas(size, size)
  paintFace(context, size, palette, seed)
  const texture = makeCanvasTexture(canvas)
  repaintWhenFontsLoad(() => {
    paintFace(context, size, palette, seed)
    texture.needsUpdate = true
  })
  return texture
}

// ---------------------------------------------------------------------------
// Factory.
// ---------------------------------------------------------------------------

function shade(hex: string, amount: number) {
  const color = new THREE.Color(hex)
  const hsl = { h: 0, s: 0, l: 0 }
  color.getHSL(hsl)
  color.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l * amount)))
  return `#${color.getHexString()}`
}

export function resolveChipPalette(color: ChipStackOptions['color'], label?: string): ChipPalette {
  let palette: ChipPalette
  if (typeof color === 'string') {
    const named = CHIP_PALETTES[color as ChipColorName]
    palette = named ? { ...named } : { body: color, stripe: '#ebe4d4', ink: shade(color, 0.45), label: '' }
  } else {
    const body = color.body ?? CHIP_PALETTES.red.body
    palette = { body, stripe: color.stripe ?? '#ebe4d4', ink: color.ink ?? shade(body, 0.45), label: color.label ?? '' }
  }
  if (label !== undefined) palette.label = label
  return palette
}

function hashString(text: string) {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * One stack of chips: a single InstancedMesh, two draw calls (edge band + faces) however
 * tall it is. The base sits on y = 0 at the origin. Each chip gets its own yaw and a hair
 * of slide so the edge stripes never line up into a barcode.
 */
export function createChipStack(options: ChipStackOptions): ChipStackProp {
  const disposer = new Disposer()
  const radius = options.radius ?? CHIP_RADIUS
  const height = options.height ?? CHIP_HEIGHT
  const count = Math.max(1, Math.min(200, Math.round(options.count)))
  const messiness = options.messiness ?? 1
  const palette = resolveChipPalette(options.color, options.label)
  const paletteKey = `${palette.body}|${palette.stripe}|${palette.ink}|${palette.label}`
  const textureSeed = hashString(paletteKey) & 0xffff

  const geometry = disposer.shared(`chip-geo:${radius}:${height}`, () => buildChipGeometry(radius, height))
  const faceNormal = disposer.shared('chip-face-normal', createFaceNormalTexture)
  const faceRoughness = disposer.shared('chip-face-roughness', createFaceRoughnessTexture)
  const edgeNormal = disposer.shared('chip-edge-normal', createEdgeNormalTexture)

  const edgeMaterial = disposer.shared(`chip-edge-mat:${paletteKey}`, () => {
    const map = createEdgeTexture(palette, textureSeed)
    const material = new THREE.MeshPhysicalMaterial({
      map,
      normalMap: edgeNormal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.42,
      metalness: 0,
      clearcoat: 0.7,
      clearcoatRoughness: 0.18,
      sheen: 0.15,
      sheenRoughness: 0.6,
      sheenColor: new THREE.Color('#ffffff'),
    })
    const dispose = material.dispose.bind(material)
    material.dispose = () => {
      map.dispose()
      dispose()
    }
    return material
  })
  const faceMaterial = disposer.shared(`chip-face-mat:${paletteKey}`, () => {
    const map = createFaceTexture(palette, textureSeed)
    const material = new THREE.MeshPhysicalMaterial({
      map,
      normalMap: faceNormal,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughness: 1,
      roughnessMap: faceRoughness,
      metalness: 0,
      clearcoat: 0.7,
      clearcoatRoughness: 0.16,
    })
    const dispose = material.dispose.bind(material)
    material.dispose = () => {
      map.dispose()
      dispose()
    }
    return material
  })

  const mesh = new THREE.InstancedMesh(geometry, [edgeMaterial, faceMaterial], count)
  mesh.name = `chip-stack-${palette.label || palette.body}`
  mesh.castShadow = true
  mesh.receiveShadow = true

  const random = seededRandom(options.seed ?? (textureSeed ^ (count * 7919)))
  const pitch = height * 1.004
  const matrix = new THREE.Matrix4()
  const position = new THREE.Vector3()
  const quaternion = new THREE.Quaternion()
  const euler = new THREE.Euler()
  const scale = new THREE.Vector3(1, 1, 1)
  // A slow drift up the column plus a little per-chip slop, like a stack built by hand.
  const driftAngle = random() * Math.PI * 2
  const driftAmount = radius * 0.035 * messiness * random()
  for (let index = 0; index < count; index += 1) {
    const t = count > 1 ? index / (count - 1) : 0
    const slop = radius * 0.028 * messiness
    position.set(
      Math.cos(driftAngle) * driftAmount * t + (random() - 0.5) * slop,
      height / 2 + index * pitch,
      Math.sin(driftAngle) * driftAmount * t + (random() - 0.5) * slop
    )
    euler.set((random() - 0.5) * 0.012 * messiness, random() * Math.PI * 2, (random() - 0.5) * 0.012 * messiness)
    quaternion.setFromEuler(euler)
    matrix.compose(position, quaternion, scale)
    mesh.setMatrixAt(index, matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  mesh.computeBoundingBox()

  return {
    object: mesh,
    top: count * pitch,
    palette,
    dispose: () => {
      mesh.dispose()
      disposer.dispose()
    },
  }
}
