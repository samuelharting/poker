import * as THREE from 'three'
import {
  Disposer,
  greyData,
  heightToNormalData,
  makeCanvas,
  makeCanvasTexture,
  makeDataTexture,
  periodicNoise,
  seededRandom,
  type Prop,
} from './shared'

/**
 * The playing surface. Units are metres at real size. The outline is the game's table shape
 * (an ellipse 1.56 times as long as it is wide) at a real 2.4 m length; the leather rail uses
 * the same numbers by default, so the two meet.
 */
export const TABLE_SEMI_X = 1.2
export const TABLE_SEMI_Z = 1.2 / 1.56

export interface FeltSurfaceOptions {
  /** Semi-axes of the felt's visible edge (where the rail starts). */
  semiX?: number
  semiZ?: number
  /** Cloth colour (default a deep casino green). */
  color?: string
  /** Colour of the printed betting line. */
  lineColor?: string
  /** Betting line size as a fraction of the semi-axes (default 0.62). Set 0 to hide it. */
  lineScale?: number
  /** Line width in metres (default 0.008). */
  lineWidth?: number
  /** Optional faint print in the middle of the cloth, e.g. 'POKER NIGHT'. */
  centerText?: string
  /** How far the cloth runs on under the rail (default 0.03), so no gap shows. */
  tuck?: number
}

export interface FeltSurfaceProp extends Prop<THREE.Mesh> {
  semiX: number
  semiZ: number
}

// ---------------------------------------------------------------------------
// Tiled wool fibre (copied from the game's feltFibreField, made tile-exact).
// ---------------------------------------------------------------------------

const FIBRE_SIZE = 1024
/** Metres one fibre tile covers. */
const FIBRE_TILE = 0.32
let fibreField: Uint8Array | null = null

function getFibreField() {
  if (fibreField) return fibreField
  const size = FIBRE_SIZE
  const lift = new Float32Array(size * size)
  const random = seededRandom(0xfe17)
  for (let fibre = 0; fibre < 70000; fibre += 1) {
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
  fibreField = field
  return field
}

function createFibreNormal() {
  return makeDataTexture(heightToNormalData(getFibreField(), FIBRE_SIZE, FIBRE_SIZE, 0.012), FIBRE_SIZE, FIBRE_SIZE, { wrap: true, anisotropy: 16 })
}

function createFibreRoughness() {
  const field = getFibreField()
  return makeDataTexture(greyData(FIBRE_SIZE, FIBRE_SIZE, (i, j) => 0.9 + (field[j * FIBRE_SIZE + i]! - 128) * 0.0012), FIBRE_SIZE, FIBRE_SIZE, { wrap: true, anisotropy: 16 })
}

// ---------------------------------------------------------------------------
// Printed cloth (albedo, one canvas over the whole surface).
// ---------------------------------------------------------------------------

function createPrintTexture(options: Required<Omit<FeltSurfaceOptions, 'centerText'>> & { centerText?: string }, extentX: number, extentZ: number) {
  const width = 2048
  const height = Math.round(width * (extentZ / extentX))
  const { canvas, context } = makeCanvas(width, height)
  const scale = width / (extentX * 2)
  const cx = width / 2
  const cy = height / 2
  context.fillStyle = options.color
  context.fillRect(0, 0, width, height)

  // Worn centre, darker edge under the rail's shadow line.
  const wear = context.createRadialGradient(cx, cy, 0, cx, cy, Math.max(cx, cy))
  wear.addColorStop(0, 'rgba(255, 255, 240, 0.05)')
  wear.addColorStop(0.65, 'rgba(255, 255, 240, 0)')
  wear.addColorStop(1, 'rgba(0, 8, 4, 0.16)')
  context.save()
  context.translate(cx, cy)
  context.scale(1, height / width * (extentX / extentZ))
  context.translate(-cx, -cy)
  context.fillStyle = wear
  context.fillRect(-width, -height, width * 3, height * 3)
  context.restore()

  // Dye mottling: soft blotches a few hand-widths across.
  const random = seededRandom(0x5e17)
  for (let blob = 0; blob < 140; blob += 1) {
    const x = random() * width
    const y = random() * height
    const r = (0.04 + random() * 0.13) * scale
    const gradient = context.createRadialGradient(x, y, 0, x, y, r)
    const light = random() > 0.5
    gradient.addColorStop(0, light ? 'rgba(255,255,230,0.025)' : 'rgba(0,10,5,0.035)')
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    context.fillStyle = gradient
    context.fillRect(x - r, y - r, r * 2, r * 2)
  }

  // The printed betting line: silk-screened, so its edge is a little soft and uneven.
  if (options.lineScale > 0) {
    const rx = options.semiX * options.lineScale * scale
    const ry = options.semiZ * options.lineScale * scale
    const lineWidth = options.lineWidth * scale
    context.strokeStyle = options.lineColor
    context.globalAlpha = 0.25
    context.lineWidth = lineWidth * 1.5
    context.filter = `blur(${Math.max(1, lineWidth * 0.35)}px)`
    context.beginPath()
    context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    context.stroke()
    context.filter = 'none'
    context.globalAlpha = 0.92
    context.lineWidth = lineWidth
    context.stroke()
    context.globalAlpha = 1
  }

  if (options.centerText) {
    context.save()
    context.fillStyle = options.lineColor
    context.globalAlpha = 0.16
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.font = `700 ${Math.round(0.075 * scale)}px Georgia, 'Times New Roman', serif`
    if ('letterSpacing' in context) (context as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(0.015 * scale)}px`
    context.fillText(options.centerText, cx, cy)
    context.restore()
  }

  // Per-texel fuzz: the cloth is never one flat colour.
  const image = context.getImageData(0, 0, width, height)
  const data = image.data
  const grain = seededRandom(0xf022)
  for (let index = 0; index < data.length; index += 4) {
    const n = (grain() - 0.5) * 10
    data[index] = data[index]! + n
    data[index + 1] = data[index + 1]! + n
    data[index + 2] = data[index + 2]! + n
  }
  context.putImageData(image, 0, 0)
  return makeCanvasTexture(canvas)
}

/**
 * The felt: one flat elliptical mesh, top at y = 0, centred on the origin, long axis on X.
 * MeshPhysicalMaterial with sheen (the soft grazing glow of wool), a tiled fibre normal
 * and roughness map, and a printed albedo carrying the betting line.
 */
export function createFeltSurface(options: FeltSurfaceOptions = {}): FeltSurfaceProp {
  const disposer = new Disposer()
  const resolved = {
    semiX: options.semiX ?? TABLE_SEMI_X,
    semiZ: options.semiZ ?? TABLE_SEMI_Z,
    color: options.color ?? '#17633a',
    lineColor: options.lineColor ?? '#d9c58e',
    lineScale: options.lineScale ?? 0.62,
    lineWidth: options.lineWidth ?? 0.008,
    tuck: options.tuck ?? 0.03,
    centerText: options.centerText,
  }
  const extentX = resolved.semiX + resolved.tuck
  const extentZ = resolved.semiZ + resolved.tuck

  const geometry = disposer.own(new THREE.CircleGeometry(1, 256))
  geometry.rotateX(-Math.PI / 2)
  geometry.scale(extentX, 1, extentZ)
  const print = disposer.own(createPrintTexture(resolved, extentX, extentZ))
  const normalMap = disposer.own(disposer.shared('felt-fibre-normal', createFibreNormal).clone())
  const roughnessMap = disposer.own(disposer.shared('felt-fibre-roughness', createFibreRoughness).clone())
  // Clones share the GPU upload but carry their own repeat for this table's size.
  for (const map of [normalMap, roughnessMap]) {
    map.repeat.set((extentX * 2) / FIBRE_TILE, (extentZ * 2) / FIBRE_TILE)
  }

  const sheenColor = new THREE.Color(resolved.color).lerp(new THREE.Color('#c8f0d8'), 0.35)
  const material = disposer.own(new THREE.MeshPhysicalMaterial({
    map: print,
    roughness: 1,
    roughnessMap,
    metalness: 0,
    normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
    sheen: 1,
    sheenColor,
    sheenRoughness: 0.45,
    envMapIntensity: 0.7,
  }))

  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'felt-surface'
  mesh.receiveShadow = true
  return { object: mesh, semiX: resolved.semiX, semiZ: resolved.semiZ, dispose: disposer.dispose }
}
