import * as THREE from 'three'
import { CHIP_DENOMINATIONS } from './sceneTextures'

interface PuckFaceRing {
  /** Fraction of the flat face radius. */
  r: number
  /** How far this ring sits below the rim plane. */
  sink: number
}

/**
 * A lathe-style disc with a rounded (filleted) rim and a profiled face.
 * Material groups match THREE.CylinderGeometry (0 = side, 1 = top cap,
 * 2 = bottom cap). The side band's v runs 0..0.125 over the bottom fillet,
 * 0.125..0.875 over the straight edge and 0.875..1 over the top fillet.
 */
function buildPuckGeometry(
  radius: number,
  height: number,
  segments: number,
  fillet: number,
  filletSteps: number,
  faceProfile: readonly PuckFaceRing[],
  /** Cap UVs laid out like THREE.CylinderGeometry's (u along z) instead of the chip's (u along x). */
  cylinderCapUv: boolean,
  /**
   * `lean`: for pieces that always rest face up and are drawn by the hundred (chips). The
   * underside becomes one flat fan (same print, no recess: it only shows for a moment in a
   * toss) and both faces form one material group (index 1), so a piece is two draws, not three.
   */
  lean = false
) {
  const faceRadius = radius - fillet
  const half = height / 2

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const groups: Array<{ start: number; count: number; materialIndex: number }> = []

  // Side band: bottom fillet, straight edge, top fillet. Normals are analytic,
  // so the rim rolls smoothly into the face and catches a soft highlight.
  const rings: Array<{ r: number; y: number; v: number; nr: number; ny: number }> = []
  for (let step = 0; step <= filletSteps; step += 1) {
    const t = step / filletSteps
    const angle = -Math.PI / 2 + t * (Math.PI / 2)
    rings.push({
      r: faceRadius + fillet * Math.cos(angle),
      y: -half + fillet + fillet * Math.sin(angle),
      v: 0.125 * t,
      nr: Math.cos(angle),
      ny: Math.sin(angle),
    })
  }
  for (let step = 0; step <= filletSteps; step += 1) {
    const t = step / filletSteps
    const angle = t * (Math.PI / 2)
    rings.push({
      r: faceRadius + fillet * Math.cos(angle),
      y: half - fillet + fillet * Math.sin(angle),
      v: 0.875 + 0.125 * t,
      nr: Math.cos(angle),
      ny: Math.sin(angle),
    })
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
  const sideStart = indices.length
  for (let strip = 0; strip < rings.length - 1; strip += 1) {
    for (let column = 0; column < segments; column += 1) {
      const a = strip * columns + column
      const b = (strip + 1) * columns + column
      indices.push(a, a + 1, b, b, a + 1, b + 1)
    }
  }
  groups.push({ start: sideStart, count: indices.length - sideStart, materialIndex: 0 })

  // Faces: a centre vertex fanned to concentric rings following the profile.
  const flatProfile: readonly PuckFaceRing[] = [{ r: 0, sink: 0 }, { r: 1, sink: 0 }]
  const capsStart = indices.length
  for (const [sign, materialIndex] of [[1, 1], [-1, 2]] as const) {
    const start = indices.length
    const profile = lean && sign < 0 ? flatProfile : faceProfile
    const centre = positions.length / 3
    positions.push(0, sign * (half - profile[0]!.sink), 0)
    normals.push(0, sign, 0)
    uvs.push(0.5, 0.5)
    const ringStart: number[] = []
    for (let index = 1; index < profile.length; index += 1) {
      const entry = profile[index]!
      const before = profile[index - 1]!
      const after = profile[Math.min(profile.length - 1, index + 1)]!
      // Height above the base plane is -sink, so d(height)/d(r) = -slope; the
      // shading normal leans against the climb.
      const slope = (after.sink - before.sink) / Math.max(1e-4, (after.r - before.r) * faceRadius)
      const lean = Math.atan(-slope)
      ringStart.push(positions.length / 3)
      for (let column = 0; column <= segments; column += 1) {
        const angle = (column / segments) * Math.PI * 2
        const sin = Math.sin(angle)
        const cos = Math.cos(angle)
        positions.push(sin * faceRadius * entry.r, sign * (half - entry.sink), cos * faceRadius * entry.r)
        normals.push(-sin * Math.sin(lean), sign * Math.cos(lean), -cos * Math.sin(lean))
        if (cylinderCapUv) uvs.push(cos * 0.5 * entry.r + 0.5, sin * 0.5 * entry.r * sign + 0.5)
        else uvs.push(sin * 0.5 * entry.r + 0.5, cos * 0.5 * entry.r * sign + 0.5)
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
    if (!lean) groups.push({ start, count: indices.length - start, materialIndex })
  }
  if (lean) groups.push({ start: capsStart, count: indices.length - capsStart, materialIndex: 1 })

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  for (const group of groups) geometry.addGroup(group.start, group.count, group.materialIndex)
  return geometry
}

/** Where the printed inlay ends, as a fraction of the flat face radius (texture radius). */
const CHIP_INLAY_RADIUS = 0.6
/** Edge inserts: this many, each spanning the middle 36% of its pitch (face and edge agree). */
const CHIP_INSERTS = 6
const CHIP_INSERT_FROM = 0.32
const CHIP_INSERT_TO = 0.68
/** Moulded lozenges around the rim (normal map and albedo agree). */
const CHIP_MOULD_COUNT = 24

/**
 * A clay casino chip: a rolled (filleted) rim instead of a hard chamfer and a
 * flat face with the printed inlay set into a shallow recess. The edge inserts,
 * their seams and the moulded rim pattern live in the textures and normal maps
 * (getChipEdgeTexture, getChipFaceNormalTexture, ...), not in triangles: every
 * chip on the table is instanced and casts a shadow. Material groups: 0 = side,
 * 1 = both faces (a [edge, face, face] material array still fits: the third entry
 * is simply unused), so a denomination is two draws.
 *
 * Triangle budget: about 340 a chip (it was 1,344, and a full table holds some 180 chips,
 * each drawn again into the shadow map). 28 sides keep the outline round to two thirds of a
 * percent of the radius, well under a pixel even on the player's own stack; the rolled rim
 * is one step a side, shaded by its exact normals; the underside is a plain fan.
 */
export const CHIP_MAX_SEGMENTS = 28

export function createBeveledChipGeometry(radius: number, height: number, radialSegments = 48) {
  const segments = Math.max(24, Math.min(radialSegments, CHIP_MAX_SEGMENTS))
  const fillet = Math.min(height * 0.24, radius * 0.09)
  const recess = height * 0.05
  return buildPuckGeometry(radius, height, segments, fillet, 1, [
    { r: 0.0, sink: recess },
    { r: CHIP_INLAY_RADIUS - 0.012, sink: recess },
    { r: CHIP_INLAY_RADIUS + 0.022, sink: 0 },
    { r: 1.0, sink: 0 },
  ], false, true)
}

/**
 * The dealer button: a thick acrylic puck with softly rounded edges and a
 * barely dished face. Cap UVs match THREE.CylinderGeometry, so the lettering
 * keeps the orientation the old cylinder puck had.
 */
export function createDealerPuckGeometry(radius: number, height: number, radialSegments = 48) {
  const fillet = Math.min(height * 0.3, radius * 0.12)
  const dish = height * 0.035
  return buildPuckGeometry(radius, height, radialSegments, fillet, 5, [
    { r: 0.0, sink: dish },
    { r: 0.8, sink: dish },
    { r: 0.9, sink: 0 },
    { r: 1.0, sink: 0 },
  ], true)
}

// ---------------------------------------------------------------------------
// Textures. Albedo is painted on a canvas (sRGB); normal and roughness maps are
// computed straight into DataTextures (linear), so they need no canvas
// read-back. Everything is cached, shared and created lazily on first use.
// ---------------------------------------------------------------------------

const paintedTextures = new Map<string, THREE.CanvasTexture>()
const dataTextures = new Map<string, THREE.DataTexture>()
const repainters: Array<() => void> = []
let fontsHooked = false

function getDisplayFontFamily() {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return "'Arial Black', sans-serif"
  const variable = getComputedStyle(document.documentElement).getPropertyValue('--font-unbounded').trim()
  return variable ? `${variable}, 'Arial Black', sans-serif` : "'Arial Black', sans-serif"
}

function paintedTexture(
  key: string,
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
  colorSpace: THREE.ColorSpace = THREE.SRGBColorSpace
) {
  const cached = paintedTextures.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  const texture = new THREE.CanvasTexture(canvas)
  if (context) {
    const repaint = () => {
      context.clearRect(0, 0, width, height)
      draw(context, width, height)
      texture.needsUpdate = true
    }
    repaint()
    repainters.push(repaint)
  }
  // Denominations and DEALER use the display font: repaint once it has loaded.
  if (!fontsHooked && typeof document !== 'undefined' && document.fonts?.ready) {
    fontsHooked = true
    void document.fonts.ready.then(() => { for (const repaint of repainters) repaint() })
  }
  texture.name = key
  // Cached for every chip on every table: per-object disposal must leave it alone.
  texture.userData.shared = true
  texture.colorSpace = colorSpace
  texture.anisotropy = 16
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.matrixAutoUpdate = false
  texture.updateMatrix()
  paintedTextures.set(key, texture)
  return texture
}

function computedTexture(key: string, width: number, height: number, fill: (data: Uint8Array) => void, wrapU = false) {
  const cached = dataTextures.get(key)
  if (cached) return cached
  const data = new Uint8Array(width * height * 4)
  fill(data)
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat)
  texture.name = key
  texture.userData.shared = true
  texture.colorSpace = THREE.NoColorSpace
  texture.anisotropy = 8
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  if (wrapU) texture.wrapS = THREE.RepeatWrapping
  texture.matrixAutoUpdate = false
  texture.updateMatrix()
  texture.needsUpdate = true
  dataTextures.set(key, texture)
  return texture
}

/** Frees the GPU copies (scene teardown). The cached objects re-upload if they are used again. */
export function disposeChipTextures() {
  for (const texture of paintedTextures.values()) texture.dispose()
  for (const texture of dataTextures.values()) texture.dispose()
}

function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hash2(x: number, y: number) {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return value - Math.floor(value)
}

/** Smooth value noise in 0..1 (fine for clay grain). */
function valueNoise(x: number, y: number) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy)
  const b = hash2(ix + 1, iy)
  const c = hash2(ix, iy + 1)
  const d = hash2(ix + 1, iy + 1)
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
}

const smooth = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}
const bell = (distance: number, width: number) => Math.exp(-(distance * distance) / (width * width))

/** 0..1 inside a moulded rim lozenge (`radius` 0..1 of the face, `angleFraction` 0..1 around it). */
function chipMould(radius: number, angleFraction: number) {
  const along = angleFraction * CHIP_MOULD_COUNT
  const a = along - Math.floor(along) - 0.5
  const b = (radius - 0.805) / 0.105
  return smooth(1, 0.72, Math.abs(a) * 2 + Math.abs(b))
}

/** Relief of the chip face (arbitrary units, + is raised). `x`,`y` are the cap UVs centred, -1..1. */
function chipFaceHeight(x: number, y: number, size: number) {
  const radius = Math.hypot(x, y)
  if (radius < CHIP_INLAY_RADIUS - 0.01) return 0
  // Same angle convention as the geometry's cap UVs: u-0.5 ~ sin, v-0.5 ~ cos.
  let fraction = Math.atan2(x, y) / (Math.PI * 2)
  if (fraction < 0) fraction += 1
  let height = 0
  // A raised lip around the inlay and a bead just inside the rolled rim.
  height += 0.5 * bell(radius - (CHIP_INLAY_RADIUS + 0.04), 0.02)
  height += 0.4 * bell(radius - 0.972, 0.016)
  height += 0.7 * chipMould(radius, fraction)
  // Hairline seams where the clay inserts meet the body.
  if (radius > 0.67) {
    const within = fraction * CHIP_INSERTS - Math.floor(fraction * CHIP_INSERTS)
    const arc = (Math.PI * 2 * radius) / CHIP_INSERTS
    const seam = Math.min(Math.abs(within - CHIP_INSERT_FROM), Math.abs(within - CHIP_INSERT_TO)) * arc
    height -= 0.45 * bell(seam, 0.012)
  }
  // Pressed clay is never glass-smooth.
  height += 0.07 * (valueNoise(x * size * 0.16, y * size * 0.16) - 0.5)
  return height
}

function heightToNormals(
  data: Uint8Array,
  width: number,
  height: number,
  sample: (i: number, j: number) => number,
  strength: number,
  wrapU: boolean
) {
  const field = new Float32Array(width * height)
  for (let j = 0; j < height; j += 1) for (let i = 0; i < width; i += 1) field[j * width + i] = sample(i, j)
  const at = (i: number, j: number) => {
    const ci = wrapU ? (i + width) % width : Math.min(width - 1, Math.max(0, i))
    const cj = Math.min(height - 1, Math.max(0, j))
    return field[cj * width + ci]!
  }
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const dx = (at(i + 1, j) - at(i - 1, j)) * strength
      const dy = (at(i, j + 1) - at(i, j - 1)) * strength
      const length = Math.hypot(dx, dy, 1)
      const offset = (j * width + i) * 4
      data[offset] = Math.round((-dx / length * 0.5 + 0.5) * 255)
      data[offset + 1] = Math.round((-dy / length * 0.5 + 0.5) * 255)
      data[offset + 2] = Math.round((1 / length * 0.5 + 0.5) * 255)
      data[offset + 3] = 255
    }
  }
}

/** Tangent-space relief of a chip face: inlay lip, moulded rim lozenges, insert seams, clay grain. Shared by every denomination. */
export function getChipFaceNormalTexture() {
  const size = 512
  return computedTexture('chip-face-normal', size, size, data => {
    heightToNormals(data, size, size, (i, j) => chipFaceHeight(((i + 0.5) / size) * 2 - 1, ((j + 0.5) / size) * 2 - 1, size), 2.4, false)
  })
}

/** Roughness (green channel): matte clay, slightly burnished mould highlights, a smoother laminated inlay. */
export function getChipFaceRoughnessTexture() {
  const size = 256
  return computedTexture('chip-face-roughness', size, size, data => {
    for (let j = 0; j < size; j += 1) {
      for (let i = 0; i < size; i += 1) {
        const x = ((i + 0.5) / size) * 2 - 1
        const y = ((j + 0.5) / size) * 2 - 1
        const radius = Math.hypot(x, y)
        let fraction = Math.atan2(x, y) / (Math.PI * 2)
        if (fraction < 0) fraction += 1
        const grain = valueNoise(x * 37, y * 37) - 0.5
        const blotch = valueNoise(x * 5 + 9, y * 5 + 3) - 0.5
        const clay = 0.84 + grain * 0.1 + blotch * 0.1 - chipMould(radius, fraction) * 0.14
        const inlay = 0.46 + blotch * 0.08
        const roughness = clay + (inlay - clay) * smooth(CHIP_INLAY_RADIUS + 0.01, CHIP_INLAY_RADIUS - 0.01, radius)
        const offset = (j * size + i) * 4
        data[offset] = 255
        data[offset + 1] = Math.round(Math.min(1, Math.max(0, roughness)) * 255)
        data[offset + 2] = 0
        data[offset + 3] = 255
      }
    }
  })
}

/** Tangent-space relief of the chip edge: insert seams, the mould's parting line, clay grain. */
export function getChipEdgeNormalTexture() {
  const width = 512
  const height = 32
  return computedTexture('chip-edge-normal', width, height, data => {
    heightToNormals(data, width, height, (i, j) => {
      const u = (i + 0.5) / width
      const v = (j + 0.5) / height
      const within = u * CHIP_INSERTS - Math.floor(u * CHIP_INSERTS)
      const seam = Math.min(Math.abs(within - CHIP_INSERT_FROM), Math.abs(within - CHIP_INSERT_TO)) * (width / CHIP_INSERTS)
      return -0.5 * bell(seam, 1.6) + 0.22 * bell((v - 0.5) * height, 1.3) + 0.08 * (valueNoise(i * 0.45, j * 0.45) - 0.5)
    }, 2.2, true)
  }, true)
}

/** Printed values, low to high (red, blue, green, black, purple). Decorative: chip counts show bet size, not exact change. */
/** Every chip on the table is worth the same (the size of a pile is the money), so they all read 25. */
const CHIP_DENOMINATION_LABELS = ['25', '25', '25', '25', '25'] as const

/** Chip side band: clay body with six flush inserts running rim to rim. */
export function getChipEdgeTexture(index: number) {
  const style = CHIP_DENOMINATIONS[index % CHIP_DENOMINATIONS.length]!
  return paintedTexture(`clay-chip-edge-${index}`, 512, 64, (context, width, height) => {
    context.fillStyle = style.body
    context.fillRect(0, 0, width, height)
    const pitch = width / CHIP_INSERTS
    for (let insert = 0; insert < CHIP_INSERTS; insert += 1) {
      const from = (insert + CHIP_INSERT_FROM) * pitch
      const span = (CHIP_INSERT_TO - CHIP_INSERT_FROM) * pitch
      context.fillStyle = style.spot
      context.fillRect(from, 0, span, height)
      // The seam where each insert was pressed into the body.
      context.fillStyle = 'rgba(0, 0, 0, 0.26)'
      context.fillRect(from - 0.75, 0, 1.5, height)
      context.fillRect(from + span - 0.75, 0, 1.5, height)
    }
    // Parting line of the mould and a little handling grime.
    context.fillStyle = 'rgba(0, 0, 0, 0.1)'
    context.fillRect(0, height / 2 - 0.75, width, 1.5)
    const random = seededRandom(0xed6e + index)
    for (let speck = 0; speck < 900; speck += 1) {
      context.fillStyle = random() > 0.5 ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.07)'
      context.fillRect(random() * width, random() * height, 1 + random() * 2, 1 + random())
    }
    // Rubbed rims: both arrises are where chips knock and slide, so the clay
    // there is scuffed paler in short broken runs, with the odd small nick.
    for (let scuff = 0; scuff < 140; scuff += 1) {
      const top = random() > 0.5
      const y = top ? 3 + random() * 5 : height - 8 + random() * 5
      context.fillStyle = `rgba(255, 246, 230, ${(0.05 + random() * 0.09).toFixed(3)})`
      context.fillRect(random() * width, y, 3 + random() * 16, 1 + random() * 1.5)
    }
    for (let nick = 0; nick < 10; nick += 1) {
      const top = random() > 0.5
      context.fillStyle = 'rgba(255, 250, 238, 0.22)'
      context.fillRect(random() * width, top ? 2 + random() * 3 : height - 5 - random() * 3, 1.5 + random() * 2.5, 1.5 + random() * 2)
    }
    // Grime packed into the arrises and the crevice between stacked chips:
    // each chip's band darkens toward both rims, so a stack reads as separate
    // chips with a shadow line between every pair, not one striped cylinder.
    for (const [from, to] of [[0, 9], [height, height - 9]] as const) {
      const crevice = context.createLinearGradient(0, from, 0, to)
      crevice.addColorStop(0, 'rgba(12, 8, 4, 0.5)')
      crevice.addColorStop(0.3, 'rgba(12, 8, 4, 0.2)')
      crevice.addColorStop(1, 'rgba(12, 8, 4, 0)')
      context.fillStyle = crevice
      context.fillRect(0, Math.min(from, to), width, 9)
    }
  })
}

/** Chip face: clay body, six inserts wrapping in from the edge, a moulded rim and a printed denomination inlay. */
export function getChipFaceTexture(index: number) {
  const style = CHIP_DENOMINATIONS[index % CHIP_DENOMINATIONS.length]!
  const label = CHIP_DENOMINATION_LABELS[index % CHIP_DENOMINATION_LABELS.length]!
  return paintedTexture(`clay-chip-face-${index}`, 512, 512, (context, size) => {
    const c = size / 2
    // The whole square is body colour so mipmaps never bleed a dark fringe onto the rim.
    context.fillStyle = style.body
    context.fillRect(0, 0, size, size)

    // Inserts: annular wedges at the same angles as the edge band's stripes
    // (edge u -> angle; canvas angle = that angle - 90deg), so they wrap over the rim.
    const pitch = (Math.PI * 2) / CHIP_INSERTS
    for (let insert = 0; insert < CHIP_INSERTS; insert += 1) {
      const from = (insert + CHIP_INSERT_FROM) * pitch - Math.PI / 2
      const to = (insert + CHIP_INSERT_TO) * pitch - Math.PI / 2
      context.fillStyle = style.spot
      context.beginPath()
      context.arc(c, c, c * 1.45, from, to)
      context.arc(c, c, c * 0.67, to, from, true)
      context.closePath()
      context.fill()
      context.strokeStyle = 'rgba(0, 0, 0, 0.24)'
      context.lineWidth = 1.5
      context.stroke()
    }

    // Moulded lozenges: mostly relief (normal map), with a breath of shading so
    // the pattern still reads once the relief has mipped away.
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
      context.fillStyle = 'rgba(255, 255, 255, 0.09)'
      context.fill()
      context.strokeStyle = 'rgba(0, 0, 0, 0.16)'
      context.lineWidth = 1.5
      context.stroke()
      context.restore()
    }
    context.strokeStyle = 'rgba(0, 0, 0, 0.2)'
    context.lineWidth = c * 0.012
    for (const ring of [CHIP_INLAY_RADIUS + 0.065, 0.95]) {
      context.beginPath()
      context.arc(c, c, c * ring, 0, Math.PI * 2)
      context.stroke()
    }

    // Printed inlay in its recess. Ivory, never paper white: it sits under the
    // key spot on every chip on the table.
    const inlayRadius = c * (CHIP_INLAY_RADIUS + 0.012)
    const inlay = context.createRadialGradient(c - c * 0.1, c - c * 0.1, 2, c, c, inlayRadius)
    inlay.addColorStop(0, '#efe5ca')
    inlay.addColorStop(1, '#dccfab')
    context.fillStyle = inlay
    context.beginPath()
    context.arc(c, c, inlayRadius, 0, Math.PI * 2)
    context.fill()
    // Contact shadow of the recess wall.
    context.strokeStyle = 'rgba(0, 0, 0, 0.3)'
    context.lineWidth = c * 0.018
    context.stroke()
    // Colour band and hairlines framing the value.
    context.strokeStyle = style.body
    context.lineWidth = c * 0.055
    context.beginPath()
    context.arc(c, c, c * 0.515, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = style.rim
    context.lineWidth = c * 0.012
    for (const ring of [0.475, 0.555]) {
      context.beginPath()
      context.arc(c, c, c * ring, 0, Math.PI * 2)
      context.stroke()
    }
    // Small pips around the colour band.
    context.fillStyle = style.spot
    for (let pip = 0; pip < 12; pip += 1) {
      const angle = (pip / 12) * Math.PI * 2
      context.beginPath()
      context.arc(c + Math.cos(angle) * c * 0.515, c + Math.sin(angle) * c * 0.515, c * 0.014, 0, Math.PI * 2)
      context.fill()
    }
    // The value: one bold numeral block in the dark ink of the chip's own colour.
    context.fillStyle = style.rim
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const fontSize = c * (label.length === 1 ? 0.6 : label.length === 2 ? 0.46 : 0.33)
    context.font = `800 ${fontSize}px ${getDisplayFontFamily()}`
    // The chip's cap UVs (u along x, v along z) are a mirror image of the
    // canvas on both faces. Everything else here is mirror-symmetric; the
    // numeral is not, so it is printed mirrored to read correctly on the chip.
    context.save()
    context.translate(c, c)
    context.scale(-1, 1)
    context.fillText(label, 0, fontSize * 0.05, c * 0.84)
    context.restore()

    // Fine clay grain so the body is not one flat colour.
    const random = seededRandom(0xc41b + index)
    for (let speck = 0; speck < 2600; speck += 1) {
      const x = random() * size
      const y = random() * size
      if (Math.hypot(x - c, y - c) < inlayRadius) continue
      context.fillStyle = random() > 0.5 ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.07)'
      context.fillRect(x, y, 1 + random() * 2, 1 + random() * 2)
    }
    // Handling wear on the rolled rim: short pale arcs rubbed into the clay
    // where chips are riffled and slid, never a clean factory edge.
    context.lineCap = 'round'
    for (let scuff = 0; scuff < 46; scuff += 1) {
      const angle = random() * Math.PI * 2
      const ring = c * (0.9 + random() * 0.09)
      context.strokeStyle = `rgba(255, 246, 230, ${(0.06 + random() * 0.1).toFixed(3)})`
      context.lineWidth = 1 + random() * 2.2
      context.beginPath()
      context.arc(c, c, ring, angle, angle + 0.05 + random() * 0.22)
      context.stroke()
    }
    // A little grime worked into the inlay's printed face, heavier toward its recess wall.
    const inlayGrime = context.createRadialGradient(c, c, inlayRadius * 0.55, c, c, inlayRadius)
    inlayGrime.addColorStop(0, 'rgba(70, 52, 30, 0)')
    inlayGrime.addColorStop(1, 'rgba(70, 52, 30, 0.12)')
    context.fillStyle = inlayGrime
    context.beginPath()
    context.arc(c, c, inlayRadius, 0, Math.PI * 2)
    context.fill()
  })
}

const DEALER_PUCK_TEXT = 'DEALER'

function paintDealerLettering(context: CanvasRenderingContext2D, size: number, ink: string) {
  const c = size / 2
  context.fillStyle = ink
  context.strokeStyle = ink
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = `800 ${size * 0.17}px ${getDisplayFontFamily()}`
  context.fillText(DEALER_PUCK_TEXT, c, c + size * 0.008, size * 0.62)
  context.lineWidth = size * 0.012
  context.beginPath()
  context.arc(c, c, c * 0.8, 0, Math.PI * 2)
  context.stroke()
}

/** Dealer button face: milky white acrylic with DEALER and a ring engraved and ink-filled. */
export function getDealerPuckFaceTexture() {
  return paintedTexture('dealer-puck-face', 512, 512, (context, size) => {
    const c = size / 2
    // Off-white, so it never clips to a blank blob under the key light.
    const body = context.createRadialGradient(c, c, c * 0.1, c, c, c * 1.05)
    body.addColorStop(0, '#f1ede2')
    body.addColorStop(0.8, '#e9e4d6')
    body.addColorStop(1, '#ddd7c7')
    context.fillStyle = body
    context.fillRect(0, 0, size, size)
    paintDealerLettering(context, size, '#17191d')
  })
}

/** Height of the engraving (white = surface, dark = cut in). Used as a bump map. */
export function getDealerPuckBumpTexture() {
  return paintedTexture('dealer-puck-bump', 512, 512, (context, size) => {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, size, size)
    paintDealerLettering(context, size, '#000000')
  }, THREE.NoColorSpace)
}

/**
 * Material for the instanced blob shadows under chip columns. The per-instance
 * colour's red channel is used as the shadow's strength (0..1) so a column
 * lifted off the felt (a bet in flight) fades out instead of leaving a hard
 * black patch on the cloth.
 */
export function createContactShadowMaterial(map: THREE.Texture) {
  const material = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      /* glsl */ `#include <color_fragment>
      // Instance colour reaches the fragment shader as USE_COLOR / vColor.
      float contactStrength = 1.0;
      #ifdef USE_COLOR
        contactStrength = vColor.r;
      #endif
      #ifdef USE_MAP
      {
        // A tight crease where the bottom chip meets the cloth (the chip's rim
        // sits at 0.645 of the blob's radius). The blob alone is soft and wide,
        // so stacks looked set down a hair above the felt. Fades much faster
        // than the blob as the column lifts.
        float contactRadius = length(vMapUv - 0.5) * 2.0;
        float contactCrease = 1.0 - smoothstep(0.64, 0.76, contactRadius);
        diffuseColor.a = max(diffuseColor.a, 0.72 * contactCrease * contactStrength * contactStrength * contactStrength);
      }
      #endif
      diffuseColor.a *= contactStrength;`
    )
  }
  material.customProgramCacheKey = () => 'poker-contact-shadow-crease'
  return material
}

/** Shadow strength for something `lift` units above the felt: full when resting, gone by ~0.3. */
export function getContactShadowStrength(lift: number) {
  return 1 - THREE.MathUtils.smoothstep(lift, 0.01, 0.3)
}
