import * as THREE from 'three'
import { Disposer, heightToNormalData, makeCanvas, makeCanvasTexture, makeDataTexture, periodicNoise, type Prop } from './shared'

/**
 * A hanging pendant lamp over the table: ceiling canopy, braided cord, brass socket cap,
 * an enamelled metal dome shade (dark outside, white enamel inside), a glowing bulb and the
 * light it throws: one shadow-casting SpotLight pointing straight down.
 *
 * Units are metres. The origin is the ceiling mount; the lamp hangs down -Y.
 */
export interface HangingLampOptions {
  /** Cord length from the ceiling to the top of the shade (default 0.85 m). */
  drop?: number
  /** Shade rim radius (default 0.23 m). */
  radius?: number
  /** Outer enamel colour (default a dark billiard green-black). */
  shadeColor?: string
  /** Light colour (default a warm 2700 K tungsten). */
  lightColor?: string
  /** SpotLight intensity (three's physical units, decay 2; default 3, about right with exposure 1). */
  intensity?: number
  /** Cone half-angle in radians (default 0.95). */
  angle?: number
  /** Cast shadows (default true). */
  castShadow?: boolean
  /** Shadow map size (default 2048). */
  shadowMapSize?: number
}

export interface HangingLampProp extends Prop<THREE.Group> {
  /** The table light: points straight down from the bulb. Its target is a child of the lamp. */
  light: THREE.SpotLight
  /** The glowing bulb mesh. */
  bulb: THREE.Mesh
  /** World-space-relative height of the bulb below the origin (negative y). */
  bulbY: number
  /** 0 = off, 1 = full: scales the light and every glowing surface together (flicker, dimmer). */
  setLevel(level: number): void
}

/** Tileable "orange peel" relief of sprayed enamel. */
function createEnamelNormal() {
  const size = 256
  const field = new Float32Array(size * size)
  const coarse = periodicNoise(0x0ea1, 24, 24)
  const fine = periodicNoise(0x0ea2, 90, 90)
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      field[j * size + i] = coarse(i / size, j / size) * 0.6 + fine(i / size, j / size) * 0.5
    }
  }
  return makeDataTexture(heightToNormalData(field, size, size, 0.35), size, size, { wrap: true, anisotropy: 8 })
}

/** Glow of the inner enamel: brightest near the bulb, falling off toward the rim. v runs rim (0) to neck (1). */
function createInnerGlow() {
  const { canvas, context } = makeCanvas(4, 256)
  const gradient = context.createLinearGradient(0, 256, 0, 0)
  gradient.addColorStop(0, '#120c06')
  gradient.addColorStop(0.35, '#3a2a18')
  gradient.addColorStop(0.7, '#a07a4c')
  gradient.addColorStop(0.92, '#ffe2b4')
  gradient.addColorStop(1, '#fff0d4')
  context.fillStyle = gradient
  context.fillRect(0, 0, 4, 256)
  return makeCanvasTexture(canvas)
}

export function createHangingLamp(options: HangingLampOptions = {}): HangingLampProp {
  const disposer = new Disposer()
  const drop = options.drop ?? 0.85
  const radius = options.radius ?? 0.23
  const depth = radius * 0.82
  const lightColor = new THREE.Color(options.lightColor ?? '#ffc988')
  const intensity = options.intensity ?? 3
  const group = new THREE.Group()
  group.name = 'hanging-lamp'

  const brass = disposer.own(new THREE.MeshPhysicalMaterial({ color: '#b8904e', metalness: 1, roughness: 0.32, clearcoat: 0.3, clearcoatRoughness: 0.2 }))
  const darkMetal = disposer.own(new THREE.MeshPhysicalMaterial({ color: '#1a1c1d', metalness: 0.85, roughness: 0.38 }))
  const cordMaterial = disposer.own(new THREE.MeshStandardMaterial({ color: '#17181a', roughness: 0.85, metalness: 0 }))
  const enamelNormal = disposer.own(createEnamelNormal())
  enamelNormal.repeat.set(6, 3)
  const outerMaterial = disposer.own(new THREE.MeshPhysicalMaterial({
    color: options.shadeColor ?? '#1c2621',
    metalness: 0.15,
    roughness: 0.38,
    clearcoat: 1,
    clearcoatRoughness: 0.12,
    normalMap: enamelNormal,
    normalScale: new THREE.Vector2(0.15, 0.15),
  }))
  const innerGlow = disposer.own(createInnerGlow())
  const innerMaterial = disposer.own(new THREE.MeshPhysicalMaterial({
    color: '#f4efe6',
    roughness: 0.3,
    metalness: 0,
    clearcoat: 0.6,
    clearcoatRoughness: 0.15,
    emissive: lightColor.clone(),
    emissiveMap: innerGlow,
    emissiveIntensity: 1.6,
    side: THREE.BackSide,
  }))
  const bulbMaterial = disposer.own(new THREE.MeshStandardMaterial({
    color: '#fff6e8',
    emissive: lightColor.clone().lerp(new THREE.Color('#ffffff'), 0.45),
    emissiveIntensity: 12,
    roughness: 0.2,
  }))

  // Canopy and cord.
  const canopyGeometry = disposer.own(new THREE.CylinderGeometry(0.055, 0.065, 0.028, 48))
  const canopy = new THREE.Mesh(canopyGeometry, darkMetal)
  canopy.position.y = -0.014
  const cordGeometry = disposer.own(new THREE.CylinderGeometry(0.0035, 0.0035, drop, 10))
  const cord = new THREE.Mesh(cordGeometry, cordMaterial)
  cord.position.y = -drop / 2
  group.add(canopy, cord)

  const shadeTop = -drop
  // Socket cap: a brass collar where the cord enters the shade.
  const capGeometry = disposer.own(new THREE.CylinderGeometry(0.016, 0.026, 0.05, 32))
  const cap = new THREE.Mesh(capGeometry, brass)
  cap.position.y = shadeTop + 0.012
  group.add(cap)

  // Shade: a dome swept around Y. Outer from the neck down to a rolled lip, inner just inside it.
  const neck = 0.032
  const steps = 40
  const outer: THREE.Vector2[] = []
  const inner: THREE.Vector2[] = []
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps
    const r = neck + (radius - neck) * (1 - (1 - t) ** 2.1)
    const y = -depth * t ** 1.35
    outer.push(new THREE.Vector2(r, y))
  }
  // Rolled lip: a small bead turning under at the rim.
  const lip = 0.006
  const rim = outer[outer.length - 1]!
  for (let step = 1; step <= 8; step += 1) {
    const angle = (step / 8) * Math.PI
    outer.push(new THREE.Vector2(rim.x + Math.sin(angle) * lip * 0.6, rim.y - lip + Math.cos(angle) * lip))
  }
  for (let step = steps; step >= 0; step -= 1) {
    const t = step / steps
    const r = neck + (radius - neck) * (1 - (1 - t) ** 2.1) - 0.003
    const y = -depth * t ** 1.35 - 0.002
    inner.push(new THREE.Vector2(Math.max(0.001, r), y))
  }
  // Lathe profiles run bottom to top so the normals face outward; the inner shell is drawn from its back.
  const outerGeometry = disposer.own(new THREE.LatheGeometry(outer.slice().reverse(), 96))
  const innerGeometry = disposer.own(new THREE.LatheGeometry(inner, 96))
  const shadeOuter = new THREE.Mesh(outerGeometry, outerMaterial)
  const shadeInner = new THREE.Mesh(innerGeometry, innerMaterial)
  shadeOuter.position.y = shadeTop
  shadeInner.position.y = shadeTop
  shadeOuter.castShadow = true
  shadeInner.castShadow = false
  group.add(shadeOuter, shadeInner)

  // Bulb: a pear-shaped A-lamp on a short socket.
  const socketGeometry = disposer.own(new THREE.CylinderGeometry(0.014, 0.014, 0.035, 24))
  const socket = new THREE.Mesh(socketGeometry, darkMetal)
  socket.position.y = shadeTop - 0.03
  const bulbProfile: THREE.Vector2[] = []
  for (let step = 0; step <= 24; step += 1) {
    const t = step / 24
    const angle = t * Math.PI
    // Round head plus a tapering neck toward the socket.
    const head = Math.sin(angle) * 0.03
    const neckBlend = THREE.MathUtils.smoothstep(t, 0, 0.45)
    const r = head * neckBlend + 0.012 * (1 - neckBlend) * (1 - t)
    bulbProfile.push(new THREE.Vector2(Math.max(0.0005, r), -0.075 * t))
  }
  const bulbGeometry = disposer.own(new THREE.LatheGeometry(bulbProfile.reverse(), 40))
  const bulb = new THREE.Mesh(bulbGeometry, bulbMaterial)
  const bulbTop = shadeTop - 0.045
  bulb.position.y = bulbTop
  bulb.name = 'lamp-bulb'
  group.add(socket, bulb)
  const bulbY = bulbTop - 0.045

  // The light.
  const light = new THREE.SpotLight(lightColor, intensity, 0, options.angle ?? 0.95, 0.55, 2)
  light.name = 'lamp-spot'
  light.position.set(0, bulbY, 0)
  light.target.position.set(0, bulbY - 2, 0)
  light.castShadow = options.castShadow ?? true
  if (light.castShadow) {
    const size = options.shadowMapSize ?? 2048
    light.shadow.mapSize.set(size, size)
    light.shadow.camera.near = 0.05
    light.shadow.camera.far = 6
    light.shadow.bias = -0.00015
    light.shadow.normalBias = 0.004
    light.shadow.radius = 3
  }
  group.add(light, light.target)
  disposer.onDispose(() => light.dispose())

  for (const mesh of [canopy, cord, cap, socket]) mesh.castShadow = true

  const baseInner = innerMaterial.emissiveIntensity
  const baseBulb = bulbMaterial.emissiveIntensity
  return {
    object: group,
    light,
    bulb,
    bulbY,
    setLevel(level: number) {
      const value = Math.max(0, level)
      light.intensity = intensity * value
      innerMaterial.emissiveIntensity = baseInner * value
      bulbMaterial.emissiveIntensity = baseBulb * value
    },
    dispose: disposer.dispose,
  }
}
