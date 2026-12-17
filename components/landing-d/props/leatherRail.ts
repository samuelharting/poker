import * as THREE from 'three'
import { TABLE_SEMI_X, TABLE_SEMI_Z } from './felt'
import { Disposer, clamp01, heightToNormalData, makeDataTexture, periodicNoise, seededRandom, smooth, type Prop } from './shared'

/**
 * The padded leather arm rest around the felt, swept from the game's rail cushion profile
 * (components/three/tableArt.ts) but split into stitched, puffed panels like the reference:
 * each panel bulges and the hide is pinched down into a double-stitched seam between them.
 */
/** Metres, real size. */
export const RAIL_WIDTH = 0.17
export const RAIL_HEIGHT = 0.068

export interface LeatherRailOptions {
  /** Semi-axes of the felt edge the rail wraps (default: the game's table, same as createFeltSurface). */
  semiX?: number
  semiZ?: number
  /** Width of the cushion outward from the felt edge (default 0.17 m). */
  width?: number
  /** Crown height above the felt (default 0.068 m). */
  height?: number
  /** Leather dye (default a warm chestnut brown). */
  color?: string
  /** Approximate panel length between seams in metres (default 0.55). */
  panelLength?: number
  /** Segments around the table (default 600). */
  segments?: number
}

export interface LeatherRailProp extends Prop<THREE.Mesh> {
  width: number
  height: number
}

// ---------------------------------------------------------------------------
// Leather fields (adapted from the game's leatherFields): pebble grain, wrinkles,
// two stitch rows along the rail and a pinched double-stitched seam across it at u = 0.
// Data layout: row 0 = v 0 = the felt lip, v 1 = the outer edge.
// ---------------------------------------------------------------------------

const LEATHER_W = 1024
const LEATHER_H = 512
const STITCH_V = [0.25, 0.72] as const
const STITCHES_ALONG = 84
const STITCHES_ACROSS = 42
const SEAM_STITCH_OFFSET = 15
let leatherCache: { heights: Float32Array; thread: Uint8Array } | null = null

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

/** Distance-based stitch: returns { depth, thread } contributions for a row of holes. */
function stitchAt(along: number, across: number, pitch: number) {
  const half = pitch * 0.31
  const steps = along / pitch
  const hole = Math.abs(steps - Math.round(steps)) * pitch
  let value = 0
  value -= 62 * Math.exp(-((across / 6.5) ** 2))
  value -= 46 * Math.exp(-((hole / 3.4) ** 2)) * Math.exp(-((across / 14) ** 2))
  let threadCover = 0
  let override: number | null = null
  if (hole * hole + across * across < 4.2) override = 24
  const sx = along - (Math.floor(steps) + 0.5) * pitch
  const t = Math.max(-half, Math.min(half, sx))
  const distance = Math.hypot(sx - t, across + (t / half) * 1.2)
  if (distance < 2.3) threadCover = smooth(2.3, 1.2, distance)
  return { value, override, threadCover, threadHeight: 214 + 30 * Math.cos((distance / 2.3) * 1.4) }
}

function getLeatherFields() {
  if (leatherCache) return leatherCache
  const width = LEATHER_W
  const height = LEATHER_H
  const heights = new Float32Array(width * height)
  const thread = new Uint8Array(width * height)
  const pebble = creaseNetwork(0x1ea7, 5.5, width, height)
  const wrinkle = creaseNetwork(0x77e1, 34, width, height)
  const bendX = periodicNoise(0xbe4d, 40, 20)
  const bendY = periodicNoise(0xbe4e, 40, 20)
  const lumps = periodicNoise(0x10b5, 9, 5)
  const tooth = periodicNoise(0x700f, 256, 128)
  const pitchAlong = width / STITCHES_ALONG
  const pitchAcross = height / STITCHES_ACROSS
  const stitchRows = STITCH_V.map(v => v * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = x / width
      const v = y / height
      const wx = x + bendX(u, v) * 9
      const wy = y + bendY(u, v) * 9
      let value = 104
        + 66 * smooth(0, 4.4, pebble(wx, wy))
        + 30 * smooth(0, 6, wrinkle(wx, wy))
        + lumps(u, v) * 36
        + tooth(u, v) * 16
      let cover = 0
      let threadHeight = 0
      const apply = (s: ReturnType<typeof stitchAt>) => {
        value += s.value
        if (s.override !== null) value = s.override
        if (s.threadCover > cover) {
          cover = s.threadCover
          threadHeight = s.threadHeight
        }
      }
      // Stitch rows running along the rail.
      for (const y0 of stitchRows) {
        const dy = y - y0
        if (dy < -40 || dy > 40) continue
        apply(stitchAt(x, dy, pitchAlong))
      }
      // The panel seam across the rail at u = 0 (x = 0 and x = width are the same line).
      const dSeam = Math.min(x, width - x)
      if (dSeam < 60) {
        // The hide folds down into the seam.
        value -= 90 * Math.exp(-((dSeam / 5) ** 2)) + 30 * Math.exp(-((dSeam / 22) ** 2))
        for (const side of [-1, 1]) {
          const signed = x < width / 2 ? x : x - width
          const across = signed - side * SEAM_STITCH_OFFSET
          if (Math.abs(across) < 40) apply(stitchAt(y, across, pitchAcross))
        }
      }
      if (cover > 0) value = value * (1 - cover) + threadHeight * cover
      const index = y * width + x
      heights[index] = value < 0 ? 0 : value > 255 ? 255 : value
      thread[index] = cover > 0.5 ? 1 : 0
    }
  }
  leatherCache = { heights, thread }
  return leatherCache
}

function createLeatherAlbedo() {
  const { heights, thread } = getLeatherFields()
  const mottle = periodicNoise(0x70a1, 7, 4)
  const fine = periodicNoise(0x70a2, 60, 30)
  const data = new Uint8Array(LEATHER_W * LEATHER_H * 4)
  for (let y = 0; y < LEATHER_H; y += 1) {
    for (let x = 0; x < LEATHER_W; x += 1) {
      const index = y * LEATHER_W + x
      const u = x / LEATHER_W
      const v = y / LEATHER_H
      // Both edges fall into shadow where the hide tucks under.
      const tuck = (0.35 + 0.65 * smooth(0, 0.08, v)) * (0.4 + 0.6 * (1 - smooth(0.86, 1, v)))
      let r: number
      let g: number
      let b: number
      if (thread[index]) {
        // Waxed thread: a lighter, slightly yellow tan.
        r = 0.95; g = 0.86; b = 0.7
      } else {
        // Creases hold dye and dirt; pebble tops are rubbed paler.
        const shade = 0.78 + (heights[index]! - 180) * 0.0012 + mottle(u, v) * 0.1 + fine(u, v) * 0.04
        r = shade; g = shade * 0.985; b = shade * 0.97
      }
      const o = index * 4
      data[o] = Math.round(clamp01(r * tuck) * 255)
      data[o + 1] = Math.round(clamp01(g * tuck) * 255)
      data[o + 2] = Math.round(clamp01(b * tuck) * 255)
      data[o + 3] = 255
    }
  }
  return makeDataTexture(data, LEATHER_W, LEATHER_H, { wrapU: true, colorSpace: THREE.SRGBColorSpace, anisotropy: 16 })
}

function createLeatherNormal() {
  return makeDataTexture(heightToNormalData(getLeatherFields().heights, LEATHER_W, LEATHER_H, 0.0045, true, false), LEATHER_W, LEATHER_H, { wrapU: true, anisotropy: 16 })
}

function createLeatherRoughness() {
  const { heights, thread } = getLeatherFields()
  const wear = periodicNoise(0x3ea2, 5, 2)
  const data = new Uint8Array(LEATHER_W * LEATHER_H * 4)
  for (let y = 0; y < LEATHER_H; y += 1) {
    for (let x = 0; x < LEATHER_W; x += 1) {
      const index = y * LEATHER_W + x
      const u = x / LEATHER_W
      const v = y / LEATHER_H
      let roughness: number
      if (thread[index]) roughness = 0.85
      else {
        // Forearms polish the crown of the roll, unevenly around the table.
        const crest = Math.exp(-(((v - 0.48) / 0.18) ** 2)) * (0.45 + wear(u, v) * 1.1)
        roughness = 0.62 - (heights[index]! - 180) * 0.0018 - Math.max(0, crest) * 0.18
      }
      const o = index * 4
      const value = Math.round(clamp01(roughness) * 255)
      data[o] = value
      data[o + 1] = value
      data[o + 2] = value
      data[o + 3] = 255
    }
  }
  return makeDataTexture(data, LEATHER_W, LEATHER_H, { wrapU: true, anisotropy: 8 })
}

// ---------------------------------------------------------------------------
// Geometry.
// ---------------------------------------------------------------------------

type Profile = Array<readonly [number, number]>

/** Rail cross-section (outward offset from the felt edge, height above the felt). Ends closed underneath. */
function railProfile(width: number, peak: number): Profile {
  // Built in the game's units (rail 0.66 wide, 0.26 tall), then scaled to the requested size.
  const sx = width / 0.66
  const sy = peak / 0.26
  width = 0.66
  peak = 0.26
  const inner = 0.05
  const equator = 0.07
  const fullness = 2.6
  const crownHeight = (u: number, crown: number) => equator + crown * (peak - equator) * (0.94 + 0.06 * u)
  const points: Profile = []
  const power = 2 / fullness
  const tuckOffset = 0.115
  const tuckY = 0.012
  for (let step = 0; step < 6; step += 1) {
    const s = (step / 6) * (Math.PI / 2)
    points.push([tuckOffset - (tuckOffset - inner) * Math.sin(s), tuckY + (equator - tuckY) * (1 - Math.cos(s))])
  }
  const steps = 36
  for (let step = 0; step <= steps; step += 1) {
    const angle = Math.PI - (step / steps) * Math.PI
    const cos = Math.cos(angle)
    const u = (Math.sign(cos) * Math.abs(cos) ** power + 1) / 2
    const crown = Math.max(0, Math.sin(angle)) ** power
    points.push([inner + u * (width - inner), crownHeight(u, crown)])
  }
  const underY = -0.005
  for (let step = 1; step <= 6; step += 1) {
    const s = (step / 6) * (Math.PI / 2)
    points.push([width - 0.04 * (1 - Math.cos(s)), equator - (equator - underY) * Math.sin(s)])
  }
  points.push([width - 0.06, -0.03])
  points.push([tuckOffset, -0.03])
  return points.map(([offset, height]) => [offset * sx, height * sy] as const)
}

function sweepRail(semiX: number, semiZ: number, profile: Profile, segments: number, panelLength: number, peak: number) {
  const columns = profile.length
  // Perimeter positions of each segment.
  const perimeterAt: number[] = []
  let perimeter = 0
  let previousX = semiX
  let previousZ = 0
  for (let segment = 0; segment <= segments; segment += 1) {
    const t = (segment / segments) * Math.PI * 2
    const x = Math.cos(t) * semiX
    const z = Math.sin(t) * semiZ
    perimeter += Math.hypot(x - previousX, z - previousZ)
    previousX = x
    previousZ = z
    perimeterAt.push(perimeter)
  }
  const panels = Math.max(3, Math.round(perimeter / panelLength))
  const tile = perimeter / panels
  const arcAt: number[] = [0]
  for (let column = 1; column < columns; column += 1) {
    const [offset, height] = profile[column]!
    const [previousOffset, previousHeight] = profile[column - 1]!
    arcAt.push(arcAt[column - 1]! + Math.hypot(offset - previousOffset, height - previousHeight))
  }
  // The texture's v covers the visible hide (up to the last outer point), not the hidden underside.
  const visibleArc = arcAt[columns - 2]!

  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let segment = 0; segment <= segments; segment += 1) {
    const t = (segment / segments) * Math.PI * 2
    const x = Math.cos(t) * semiX
    const z = Math.sin(t) * semiZ
    let nx = Math.cos(t) / semiX
    let nz = Math.sin(t) / semiZ
    const length = Math.hypot(nx, nz)
    nx /= length
    nz /= length
    // Pinch toward each seam (seams sit where u is a whole number of tiles).
    const phase = perimeterAt[segment]! / tile
    const toSeam = Math.abs(phase - Math.round(phase)) * tile
    const pinch = Math.exp(-((toSeam / (tile * 0.045)) ** 2)) * 0.6 + Math.exp(-((toSeam / (tile * 0.16)) ** 2)) * 0.4
    profile.forEach(([offset, height], column) => {
      const lift = smooth(0.05 * peak, peak, height)
      const y = height - pinch * lift * peak * 0.13
      const out = offset - pinch * lift * peak * 0.06
      positions.push(x + nx * out, y, z + nz * out)
      uvs.push(phase, Math.min(1, arcAt[column]! / visibleArc))
    })
  }
  for (let segment = 0; segment < segments; segment += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = segment * columns + column
      const b = (segment + 1) * columns + column
      const c = (segment + 1) * columns + column + 1
      const d = segment * columns + column + 1
      indices.push(a, b, d, b, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  // Weld the normals across the start/end seam of the sweep.
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute
  const last = segments * columns
  for (let column = 0; column < columns; column += 1) {
    const ax = normal.getX(column) + normal.getX(last + column)
    const ay = normal.getY(column) + normal.getY(last + column)
    const az = normal.getZ(column) + normal.getZ(last + column)
    const l = Math.hypot(ax, ay, az) || 1
    normal.setXYZ(column, ax / l, ay / l, az / l)
    normal.setXYZ(last + column, ax / l, ay / l, az / l)
  }
  normal.needsUpdate = true
  return geometry
}

/**
 * The leather rail: one mesh, two-sided only where it needs to be (it is closed
 * underneath). Its inner edge sits on the felt edge ellipse at y = 0 (the felt top) and it
 * rises to `height`. Same origin and axes as createFeltSurface.
 */
export function createLeatherRail(options: LeatherRailOptions = {}): LeatherRailProp {
  const disposer = new Disposer()
  const semiX = options.semiX ?? TABLE_SEMI_X
  const semiZ = options.semiZ ?? TABLE_SEMI_Z
  const width = options.width ?? RAIL_WIDTH
  const height = options.height ?? RAIL_HEIGHT
  const segments = options.segments ?? 600
  const panelLength = options.panelLength ?? 0.55

  const geometry = disposer.own(sweepRail(semiX, semiZ, railProfile(width, height), segments, panelLength, height))
  const map = disposer.shared('leather-albedo', createLeatherAlbedo)
  const normalMap = disposer.shared('leather-normal', createLeatherNormal)
  const roughnessMap = disposer.shared('leather-roughness', createLeatherRoughness)
  const material = disposer.own(new THREE.MeshPhysicalMaterial({
    color: options.color ?? '#6a3c22',
    map,
    normalMap,
    normalScale: new THREE.Vector2(1, 1),
    roughness: 1,
    roughnessMap,
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.42,
    sheen: 0.35,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#ffd6b8'),
    envMapIntensity: 0.9,
  }))
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'leather-rail'
  mesh.castShadow = true
  mesh.receiveShadow = true
  return { object: mesh, width, height, dispose: disposer.dispose }
}
