import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { NEON_GLYPHS, NEON_SPACE, NEON_TRACKING, type Point } from './neonFont'
import { Disposer, makeCanvas, makeCanvasTexture, type Prop } from './shared'

/**
 * A bent-glass neon sign, built from real tube geometry: every letter is a few strokes of a
 * single-line neon font, swept into glowing tubes (all merged into one mesh), with dark
 * electrode caps where the glass turns back into the wall, little standoffs holding it off the
 * wall, and a soft additive halo painted behind it so it glows even without bloom. A small
 * PointLight tints the wall and anything near it.
 *
 * Units are metres. The sign's back (the wall) is the plane z = 0; it faces +Z, centred on the
 * origin. `text` may hold several lines separated by '\n'.
 */
export interface NeonSignOptions {
  text: string
  /** Tube colour (default a warm white-amber, like the reference). */
  color?: string
  /** Cap height of the letters (default 0.2 m). */
  letterHeight?: number
  /** Tube radius (default 4.5% of the letter height). */
  tubeRadius?: number
  /** Glow brightness of the tubes, HDR (default 3; above 1 feeds bloom). */
  intensity?: number
  /** Strength of the painted halo behind the tubes (default 1, 0 = none). */
  halo?: number
  /** Add a black acrylic backing panel (default false: tubes mounted straight on the wall). */
  backing?: boolean
  /** Add a PointLight that tints the wall (default true). */
  light?: boolean
  /** PointLight intensity (three's physical units, decay 2; default 0.05). */
  lightIntensity?: number
  /** Line spacing in cap heights (default 1.5). */
  lineSpacing?: number
}

export interface NeonSignProp extends Prop<THREE.Group> {
  /** The wall-tint light, or null when `light: false`. */
  light: THREE.PointLight | null
  /** Sign size (the text block) in metres. */
  width: number
  height: number
  /** 0 = off, 1 = full: scales tubes, halo and light together (flicker, buzz, power-on). */
  setLevel(level: number): void
}

interface LaidStroke {
  points: THREE.Vector2[]
}

function layoutText(text: string, letterHeight: number, lineSpacing: number) {
  const lines = text.toUpperCase().split('\n')
  const strokes: LaidStroke[] = []
  const lineWidths = lines.map(line => {
    let width = 0
    for (const char of line) {
      const glyph = NEON_GLYPHS[char]
      width += glyph ? glyph.width + NEON_TRACKING : NEON_SPACE
    }
    return Math.max(0, width - NEON_TRACKING)
  })
  const blockWidth = Math.max(...lineWidths, 0)
  const blockHeight = 1 + (lines.length - 1) * lineSpacing
  lines.forEach((line, row) => {
    let cursor = -lineWidths[row]! / 2
    const baseline = blockHeight / 2 - 1 - row * lineSpacing
    for (const char of line) {
      const glyph = NEON_GLYPHS[char]
      if (!glyph) {
        cursor += NEON_SPACE
        continue
      }
      for (const stroke of glyph.strokes) {
        const points = stroke.map(([x, y]: Point) => new THREE.Vector2((cursor + x) * letterHeight, (baseline + y) * letterHeight))
        if (points.length >= 2) strokes.push({ points })
      }
      cursor += glyph.width + NEON_TRACKING
    }
  })
  return { strokes, width: blockWidth * letterHeight, height: blockHeight * letterHeight }
}

/** Rounds sharp bends (glass is bent, never kinked) and drops duplicate points. */
function bendCorners(points: THREE.Vector2[], radius: number) {
  const clean: THREE.Vector2[] = []
  for (const point of points) if (!clean.length || clean[clean.length - 1]!.distanceTo(point) > 1e-5) clean.push(point)
  if (clean.length < 3) return clean
  const out: THREE.Vector2[] = [clean[0]!]
  for (let index = 1; index < clean.length - 1; index += 1) {
    const previous = clean[index - 1]!
    const current = clean[index]!
    const next = clean[index + 1]!
    const into = current.clone().sub(previous)
    const outof = next.clone().sub(current)
    const inLength = into.length()
    const outLength = outof.length()
    const turn = Math.acos(THREE.MathUtils.clamp(into.dot(outof) / (inLength * outLength), -1, 1))
    if (turn < 0.35) {
      out.push(current)
      continue
    }
    const cut = Math.min(radius, inLength * 0.45, outLength * 0.45)
    const a = current.clone().addScaledVector(into, -cut / inLength)
    const b = current.clone().addScaledVector(outof, cut / outLength)
    const steps = 8
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps
      const k = 1 - t
      out.push(new THREE.Vector2(k * k * a.x + 2 * k * t * current.x + t * t * b.x, k * k * a.y + 2 * k * t * current.y + t * t * b.y))
    }
  }
  out.push(clean[clean.length - 1]!)
  return out
}

function paintHalo(strokes: LaidStroke[], width: number, height: number, margin: number, tubeRadius: number) {
  const pxPerMetre = Math.min(1400 / (width + margin * 2), 1400 / (height + margin * 2))
  const canvasWidth = Math.ceil((width + margin * 2) * pxPerMetre)
  const canvasHeight = Math.ceil((height + margin * 2) * pxPerMetre)
  const { canvas, context } = makeCanvas(canvasWidth, canvasHeight)
  const toX = (x: number) => (x + width / 2 + margin) * pxPerMetre
  const toY = (y: number) => (height / 2 + margin - y) * pxPerMetre
  context.fillStyle = '#000'
  context.fillRect(0, 0, canvasWidth, canvasHeight)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = '#fff'
  const trace = () => {
    for (const stroke of strokes) {
      context.beginPath()
      stroke.points.forEach((point, index) => {
        if (index === 0) context.moveTo(toX(point.x), toY(point.y))
        else context.lineTo(toX(point.x), toY(point.y))
      })
      context.stroke()
    }
  }
  // Wide faint spill, a tighter glow, and a bright fringe hugging the glass.
  const layers: Array<[number, number, number]> = [
    [tubeRadius * 14, tubeRadius * 10, 0.22],
    [tubeRadius * 6, tubeRadius * 4, 0.35],
    [tubeRadius * 2.6, tubeRadius * 1.4, 0.45],
  ]
  for (const [lineWidth, blur, alpha] of layers) {
    context.filter = `blur(${Math.max(1, blur * pxPerMetre)}px)`
    context.globalAlpha = alpha
    context.lineWidth = Math.max(1, lineWidth * pxPerMetre)
    trace()
  }
  context.filter = 'none'
  context.globalAlpha = 1
  return { texture: makeCanvasTexture(canvas), planeWidth: canvasWidth / pxPerMetre, planeHeight: canvasHeight / pxPerMetre }
}

export function createNeonSign(options: NeonSignOptions): NeonSignProp {
  const disposer = new Disposer()
  const letterHeight = options.letterHeight ?? 0.2
  const tubeRadius = options.tubeRadius ?? letterHeight * 0.045
  const intensity = options.intensity ?? 3
  const haloStrength = options.halo ?? 1
  const color = new THREE.Color(options.color ?? '#ffc47a')
  const standoff = Math.max(0.02, tubeRadius * 3.5)
  const group = new THREE.Group()
  group.name = 'neon-sign'

  const { strokes, width, height } = layoutText(options.text, letterHeight, options.lineSpacing ?? 1.5)
  const bent = strokes.map(stroke => ({ points: bendCorners(stroke.points, tubeRadius * 3) }))

  // Tubes: one swept tube per stroke, merged into a single mesh (one draw).
  const tubeGeometries: THREE.BufferGeometry[] = []
  const electrodeGeometries: THREE.BufferGeometry[] = []
  const supportGeometries: THREE.BufferGeometry[] = []
  const electrodeTemplate = new THREE.CylinderGeometry(tubeRadius * 1.25, tubeRadius * 1.25, standoff, 12)
  electrodeTemplate.rotateX(Math.PI / 2)
  const supportTemplate = new THREE.CylinderGeometry(tubeRadius * 0.45, tubeRadius * 0.6, standoff, 8)
  supportTemplate.rotateX(Math.PI / 2)
  for (const stroke of bent) {
    const curvePoints = stroke.points.map(point => new THREE.Vector3(point.x, point.y, standoff))
    if (curvePoints.length < 2) continue
    const curve = new THREE.CatmullRomCurve3(curvePoints, false, 'centripetal')
    const length = curve.getLength()
    if (length < tubeRadius) continue
    const segments = THREE.MathUtils.clamp(Math.round(length / (tubeRadius * 1.2)), 6, 600)
    tubeGeometries.push(new THREE.TubeGeometry(curve, segments, tubeRadius, 10, false))
    // Rounded glass ends.
    for (const end of [curvePoints[0]!, curvePoints[curvePoints.length - 1]!]) {
      const cap = new THREE.SphereGeometry(tubeRadius, 10, 8)
      cap.translate(end.x, end.y, end.z)
      tubeGeometries.push(cap)
      // Electrode housing where the glass turns back through the wall.
      const electrode = electrodeTemplate.clone()
      electrode.translate(end.x, end.y, standoff / 2 - tubeRadius * 0.5)
      electrodeGeometries.push(electrode)
    }
    // A standoff clip roughly every 18 cm of tube.
    const clips = Math.max(1, Math.round(length / 0.18))
    for (let clip = 0; clip < clips; clip += 1) {
      const point = curve.getPointAt((clip + 0.5) / clips)
      const support = supportTemplate.clone()
      support.translate(point.x, point.y, standoff / 2 - tubeRadius)
      supportGeometries.push(support)
    }
  }
  electrodeTemplate.dispose()
  supportTemplate.dispose()

  const mergeAndFree = (list: THREE.BufferGeometry[]) => {
    if (!list.length) return null
    // Tube, sphere and cylinder geometries are all indexed with position/normal/uv: they merge as is.
    const merged = mergeGeometries(list, false)
    for (const geometry of list) geometry.dispose()
    return merged
  }

  const tubeColor = color.clone().lerp(new THREE.Color('#ffffff'), 0.08).multiplyScalar(intensity)
  const tubeMaterial = disposer.own(new THREE.MeshBasicMaterial({ color: tubeColor }))
  const tubeGeometry = mergeAndFree(tubeGeometries)
  if (tubeGeometry) {
    disposer.own(tubeGeometry)
    const tubes = new THREE.Mesh(tubeGeometry, tubeMaterial)
    tubes.name = 'neon-tubes'
    group.add(tubes)
  }
  const darkMaterial = disposer.own(new THREE.MeshStandardMaterial({ color: '#0c0c0d', roughness: 0.5, metalness: 0.2 }))
  const electrodeGeometry = mergeAndFree(electrodeGeometries)
  if (electrodeGeometry) {
    disposer.own(electrodeGeometry)
    const electrodes = new THREE.Mesh(electrodeGeometry, darkMaterial)
    electrodes.name = 'neon-electrodes'
    group.add(electrodes)
  }
  const clipMaterial = disposer.own(new THREE.MeshPhysicalMaterial({ color: '#c9ccd1', roughness: 0.25, metalness: 0.9 }))
  const supportGeometry = mergeAndFree(supportGeometries)
  if (supportGeometry) {
    disposer.own(supportGeometry)
    const supports = new THREE.Mesh(supportGeometry, clipMaterial)
    supports.name = 'neon-standoffs'
    group.add(supports)
  }

  if (options.backing) {
    const pad = letterHeight * 0.45
    const shape = new THREE.Shape()
    const w = width + pad * 2
    const h = height + pad * 2
    const r = Math.min(w, h) * 0.08
    shape.moveTo(-w / 2 + r, -h / 2)
    shape.lineTo(w / 2 - r, -h / 2)
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r)
    shape.lineTo(w / 2, h / 2 - r)
    shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2)
    shape.lineTo(-w / 2 + r, h / 2)
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r)
    shape.lineTo(-w / 2, -h / 2 + r)
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2)
    const panelGeometry = disposer.own(new THREE.ExtrudeGeometry(shape, { depth: 0.008, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 2, curveSegments: 8 }))
    const panelMaterial = disposer.own(new THREE.MeshPhysicalMaterial({ color: '#050506', roughness: 0.15, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05 }))
    const panel = new THREE.Mesh(panelGeometry, panelMaterial)
    panel.name = 'neon-backing'
    panel.receiveShadow = true
    group.add(panel)
  }

  let haloMaterial: THREE.MeshBasicMaterial | null = null
  if (haloStrength > 0) {
    const margin = letterHeight * 0.9
    const halo = paintHalo(bent, width, height, margin, tubeRadius)
    disposer.own(halo.texture)
    const haloGeometry = disposer.own(new THREE.PlaneGeometry(halo.planeWidth, halo.planeHeight))
    haloMaterial = disposer.own(new THREE.MeshBasicMaterial({
      map: halo.texture,
      color: color.clone().multiplyScalar(haloStrength * 1.4),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }))
    const haloMesh = new THREE.Mesh(haloGeometry, haloMaterial)
    haloMesh.name = 'neon-halo'
    haloMesh.position.z = options.backing ? 0.0125 : 0.002
    haloMesh.renderOrder = 2
    group.add(haloMesh)
  }

  let light: THREE.PointLight | null = null
  const lightIntensity = options.lightIntensity ?? 0.05
  if (options.light ?? true) {
    light = new THREE.PointLight(color, lightIntensity, Math.max(width, height) * 4, 2)
    light.name = 'neon-light'
    light.position.set(0, 0, Math.max(0.12, letterHeight * 0.8))
    group.add(light)
    disposer.onDispose(() => light?.dispose())
  }

  const haloBase = haloMaterial?.color.clone()
  return {
    object: group,
    light,
    width,
    height,
    setLevel(level: number) {
      const value = Math.max(0, level)
      tubeMaterial.color.copy(tubeColor).multiplyScalar(Math.max(0.04, value))
      if (haloMaterial && haloBase) haloMaterial.color.copy(haloBase).multiplyScalar(value)
      if (light) light.intensity = lightIntensity * value
    },
    dispose: disposer.dispose,
  }
}
