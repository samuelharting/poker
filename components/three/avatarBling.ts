import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { AvatarAccessorySet } from './avatarCustomization'

/**
 * Luxury 3D jewelry for select Rocketbox realistic avatars (`male-adult-04`
 * and `male-adult-12`). Every piece is measured directly from the avatar's live
 * SkinnedMesh bind geometry in bone-local space so scales (including the 100x
 * CharacterArmature scale) and surface offsets are exact with zero clipping.
 *
 * Includes per blinged avatar:
 *  - 2 layered flat-beveled Miami Cuban link chains + sculpted 3D pendant (Chest)
 *  - Anatomical curved dental-arch grillz: upper + jaw-tracking lower (Head)
 *  - Realistic 6mm 4-prong solitaire diamond stud earrings seated on earlobes (Head)
 *  - Sculpted designer shades: rimless Cartier Buffs (`male-adult-12`) /
 *    brushed-platinum dark navigator shades (`male-adult-04`) (Head)
 *  - 41mm luxury fluted-bezel watch (LowerArmL), tightly interlocked Cuban
 *    bracelet (LowerArmR), and beveled cushion/octagon signet rings (fingers)
 */

export type BlingPersonId = 'male-adult-04' | 'male-adult-12'

const BLING_PERSON_IDS: ReadonlySet<string> = new Set<BlingPersonId>([
  'male-adult-04',
  'male-adult-12',
])

export function isBlingPersonId(id: string | null | undefined): id is BlingPersonId {
  return typeof id === 'string' && BLING_PERSON_IDS.has(id)
}

export function getBlingPersonIdFromPath(path: string | null | undefined): BlingPersonId | null {
  if (!path) return null
  const match = path.match(/\/rocketbox\/([^/.]+)\.glb(?:\?|$)/i)
  const id = match?.[1]
  return isBlingPersonId(id) ? id : null
}

export interface AvatarBling {
  personId: BlingPersonId
  /** Primary Chest group (for quick reference). */
  group: THREE.Group
  /** All mounted bone-child groups (for cleanup and visibility). */
  groups: THREE.Group[]
  /** Empty accessory set kept for DesktopPokerRoom3D updateHatSecondary API compatibility. */
  hatSet: AvatarAccessorySet
  /** Articulated lower dental grill subgroup (translates down with AK_25_JawOpen). */
  lowerGrill: THREE.Group | null
  lowerGrillBaseY: number
  lowerGrillJawDrop: number
  /** Diamond PBR materials gently modulated in updateAvatarBling for live glint. */
  diamondMaterials: THREE.MeshStandardMaterial[]
  /** All materials owned by this bling rig (for fold tinting and disposal). */
  materials: THREE.Material[]
  /** Every GPU resource (geometries, textures, materials) owned by this bling rig. */
  disposables: Array<{ dispose(): void }>
  sparklePhase: number
  /** Pendant hinge (Round 12): swings a little off the chest with the body's motion. */
  pendant: PendantSwing | null
}

interface PendantSwing {
  pivot: THREE.Group
  /** Hinge axes in the chest group's space (pendant right, pendant forward = off the chest). */
  right: THREE.Vector3
  forward: THREE.Vector3
  /** Swing off the chest (about right) and sideways (about forward), radians, with velocities. */
  out: number
  outV: number
  side: number
  sideV: number
  lastTime: number
  lastPos: THREE.Vector3
  lastVel: THREE.Vector3
  primed: boolean
}

interface BlingPalette {
  primaryMetal: string
  primaryRoughness: number
  accentMetal: string
  accentRoughness: number
  onyxColor: string
  diamondEmissive: string
  diamondEmissiveBase: number
  glassesFrame: string
  glassesTemple: string
  glassesLens: string
  glassesLensOpacity: number
  watchDial: string
  pendantKind: 'spade' | 'crownChip'
  glassesKind: 'cartierBuff' | 'navigatorShades'
}

const BLING_PALETTES: Record<BlingPersonId, BlingPalette> = {
  'male-adult-12': {
    // "Gold Drip" — rich heavyweight 18k yellow gold, satin black onyx, rimless Cartier Buffs
    primaryMetal: '#c6932e',
    primaryRoughness: 0.35,
    accentMetal: '#a8b1be',
    accentRoughness: 0.34,
    onyxColor: '#0b0d12',
    diamondEmissive: '#8cb8ee',
    diamondEmissiveBase: 0.018,
    glassesFrame: '#c6932e',
    glassesTemple: '#ded3be',
    glassesLens: '#483219',
    glassesLensOpacity: 0.46,
    watchDial: '#090c12',
    pendantKind: 'spade',
    glassesKind: 'cartierBuff',
  },
  'male-adult-04': {
    // "Platinum Drip" — cool heavyweight platinum, 18k gold accents, satin obsidian, dark navigators
    primaryMetal: '#9aa4b2',
    primaryRoughness: 0.37,
    accentMetal: '#c2902d',
    accentRoughness: 0.37,
    onyxColor: '#0b0e15',
    diamondEmissive: '#8cb8ee',
    diamondEmissiveBase: 0.015,
    glassesFrame: '#9aa4b2',
    glassesTemple: '#14161c',
    glassesLens: '#12161e',
    glassesLensOpacity: 0.64,
    watchDial: '#0a0e16',
    pendantKind: 'crownChip',
    glassesKind: 'navigatorShades',
  },
}

// ---------------------------------------------------------------------------
// Geometry batching & sculptural jewelry primitives

class GeomBatch {
  private readonly parts: THREE.BufferGeometry[] = []

  add(geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4) {
    const geom = geometry.index ? geometry.toNonIndexed() : geometry.clone()
    geometry.dispose()
    if (matrix) geom.applyMatrix4(matrix)
    if (!geom.getAttribute('normal')) geom.computeVertexNormals()
    for (const key of Object.keys(geom.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') geom.deleteAttribute(key)
    }
    if (!geom.getAttribute('uv')) {
      const count = geom.getAttribute('position').count
      geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
    }
    this.parts.push(geom)
  }

  /** Adds a reusable template geometry (does NOT dispose `template`). */
  addClone(template: THREE.BufferGeometry, matrix: THREE.Matrix4) {
    const geom = template.index ? template.toNonIndexed() : template.clone()
    geom.applyMatrix4(matrix)
    if (!geom.getAttribute('normal')) geom.computeVertexNormals()
    for (const key of Object.keys(geom.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') geom.deleteAttribute(key)
    }
    if (!geom.getAttribute('uv')) {
      const count = geom.getAttribute('position').count
      geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
    }
    this.parts.push(geom)
  }

  build(): THREE.BufferGeometry | null {
    if (this.parts.length === 0) return null
    const merged = mergeGeometries(this.parts, false)
    for (const part of this.parts) part.dispose()
    this.parts.length = 0
    return merged
  }

  get empty() {
    return this.parts.length === 0
  }
}

function makeBasis(
  x: THREE.Vector3,
  y: THREE.Vector3,
  z: THREE.Vector3,
  origin: THREE.Vector3
): THREE.Matrix4 {
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(origin)
}

function makeTRS(
  pos: THREE.Vector3,
  quat: THREE.Quaternion,
  scale: THREE.Vector3
): THREE.Matrix4 {
  return new THREE.Matrix4().compose(pos, quat, scale)
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * True round brilliant-cut diamond (unit girdle radius, table facing +Z).
 * Built with flat octagonal table, 8 crisp crown bezel facets, thin girdle,
 * and 8 pavilion facets so individual facets catch realistic pinpoint glints.
 */
function createDiamondTemplate(): THREE.BufferGeometry {
  const segs = 8
  const rTable = 0.56
  const zTable = 0.34
  const rGirdle = 1.0
  const zGirdleTop = 0.06
  const zGirdleBot = -0.04
  const zCulet = -0.62

  const positions: number[] = []
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
  }

  const ringPt = (r: number, z: number, i: number, phase = 0): [number, number, number] => {
    const ang = (i / segs) * Math.PI * 2 + phase
    return [Math.cos(ang) * r, Math.sin(ang) * r, z]
  }

  const centerTop: [number, number, number] = [0, 0, zTable]
  const culet: [number, number, number] = [0, 0, zCulet]

  for (let i = 0; i < segs; i += 1) {
    const j = (i + 1) % segs
    const t0 = ringPt(rTable, zTable, i)
    const t1 = ringPt(rTable, zTable, j)
    const gT0 = ringPt(rGirdle, zGirdleTop, i, Math.PI / segs)
    const gT1 = ringPt(rGirdle, zGirdleTop, j, Math.PI / segs)
    const gB0 = ringPt(rGirdle, zGirdleBot, i, Math.PI / segs)
    const gB1 = ringPt(rGirdle, zGirdleBot, j, Math.PI / segs)

    // Flat top table
    pushTri(centerTop, t0, t1)
    // Staggered crown bezel + star facets (real brilliant cut sparkle!)
    pushTri(t0, gT0, t1)
    pushTri(t1, gT0, gT1)
    // Crisp thin girdle
    pushTri(gT0, gB0, gT1)
    pushTri(gT1, gB0, gB1)
    // Pavilion facets tapering to culet
    pushTri(gB0, culet, gB1)
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.computeVertexNormals()
  return geo
}

/**
 * True flat-beveled Miami Cuban link template (unit scale: elongated along X,
 * width along Y, flat diamond-cut shaved face along +Z / -Z).
 * Dense solid proportions with crisp 45-degree chamfers and tight aperture —
 * never a puffy hollow swim-ring torus.
 */
function createCubanLinkTemplate(): THREE.BufferGeometry {
  const outerRx = 0.78
  const outerRy = 0.46
  const innerRx = 0.23
  const innerRy = 0.10

  const makeStadium = (rx: number, ry: number, steps = 20): THREE.Vector2[] => {
    const pts: THREE.Vector2[] = []
    // Slightly squared stadium oval (superellipse exponent 2.4) for authentic heavy Cuban profile
    for (let i = 0; i < steps; i += 1) {
      const a = (i / steps) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      const x = Math.sign(c) * Math.pow(Math.abs(c), 0.84) * rx
      const y = Math.sign(s) * Math.pow(Math.abs(s), 0.84) * ry
      pts.push(new THREE.Vector2(x, y))
    }
    return pts
  }

  const shape = new THREE.Shape(makeStadium(outerRx, outerRy, 20))
  const hole = new THREE.Path(makeStadium(innerRx, innerRy, 14).reverse())
  shape.holes.push(hole)

  const depth = 0.24
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.10,
    bevelSegments: 2,
    curveSegments: 12,
  })
  geo.translate(0, 0, -depth * 0.5)
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo
  if (nonIndexed !== geo) geo.dispose()
  nonIndexed.computeVertexNormals()
  return nonIndexed
}

/** Procedural natural buffalo-horn subtle grain texture for Cartier Buff temples. */
function createBuffaloHornTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const grad = ctx.createLinearGradient(0, 0, 128, 64)
  grad.addColorStop(0, '#e6dcc8')
  grad.addColorStop(0.45, '#d9ccb4')
  grad.addColorStop(1, '#e8dfd0')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 128, 64)

  // Soft organic translucent horn striations along length
  for (let i = 0; i < 18; i += 1) {
    const y = (i / 18) * 64 + Math.sin(i * 1.9) * 3
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(138, 114, 84, 0.22)' : 'rgba(255, 250, 240, 0.24)'
    ctx.lineWidth = 1.2 + (i % 3) * 0.9
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.bezierCurveTo(42, y + Math.sin(i) * 4, 86, y - Math.cos(i) * 4, 128, y + Math.sin(i + 1) * 3)
    ctx.stroke()
  }

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.needsUpdate = true
  return tex
}

/** Rounded rectangle THREE.Shape centered at origin. */
function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const hw = w * 0.5
  const hh = h * 0.5
  const cr = Math.min(r, hw * 0.95, hh * 0.95)
  const s = new THREE.Shape()
  s.moveTo(-hw + cr, -hh)
  s.lineTo(hw - cr, -hh)
  s.quadraticCurveTo(hw, -hh, hw, -hh + cr)
  s.lineTo(hw, hh - cr)
  s.quadraticCurveTo(hw, hh, hw - cr, hh)
  s.lineTo(-hw + cr, hh)
  s.quadraticCurveTo(-hw, hh, -hw, hh - cr)
  s.lineTo(-hw, -hh + cr)
  s.quadraticCurveTo(-hw, -hh, -hw + cr, -hh)
  return s
}

/** Chamfered octagonal / cushion shape centered at origin (for signet rings). */
function createCushionOctagonShape(w: number, h: number, chamfer: number): THREE.Shape {
  const hw = w * 0.5
  const hh = h * 0.5
  const c = Math.min(chamfer, hw * 0.48, hh * 0.48)
  const s = new THREE.Shape()
  s.moveTo(-hw + c, -hh)
  s.lineTo(hw - c, -hh)
  s.lineTo(hw, -hh + c)
  s.lineTo(hw, hh - c)
  s.lineTo(hw - c, hh)
  s.lineTo(-hw + c, hh)
  s.lineTo(-hw, hh - c)
  s.lineTo(-hw, -hh + c)
  s.closePath()
  return s
}

/** Extruded 3D Ace-of-Spades silhouette centered around origin, facing +Z. */
function createSpadeGeometry(height: number, depth: number, bevel = 0.08): THREE.BufferGeometry {
  const s = height * 0.5
  const shape = new THREE.Shape()
  shape.moveTo(0, s * 1.0)
  shape.bezierCurveTo(s * 0.22, s * 0.62, s * 0.90, s * 0.28, s * 0.84, -s * 0.16)
  shape.bezierCurveTo(s * 0.80, -s * 0.55, s * 0.34, -s * 0.59, s * 0.13, -s * 0.34)
  shape.bezierCurveTo(s * 0.15, -s * 0.64, s * 0.26, -s * 0.86, s * 0.40, -s * 0.96)
  shape.lineTo(-s * 0.40, -s * 0.96)
  shape.bezierCurveTo(-s * 0.26, -s * 0.86, -s * 0.15, -s * 0.64, -s * 0.13, -s * 0.34)
  shape.bezierCurveTo(-s * 0.34, -s * 0.59, -s * 0.80, -s * 0.55, -s * 0.84, -s * 0.16)
  shape.bezierCurveTo(-s * 0.90, s * 0.28, -s * 0.22, s * 0.62, 0, s * 1.0)

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * bevel * 2.2,
    bevelSize: height * bevel * 0.28,
    bevelSegments: 2,
    curveSegments: 16,
  })
  extrude.translate(0, 0, -depth * 0.5)
  return extrude
}

/** Extruded 3D 5-Pointed Royal Crown silhouette centered around origin, facing +Z. */
function createCrownGeometry(width: number, height: number, depth: number): THREE.BufferGeometry {
  const hw = width * 0.5
  const hh = height * 0.5
  const shape = new THREE.Shape()
  shape.moveTo(-hw * 0.80, -hh)
  shape.lineTo(hw * 0.80, -hh)
  shape.lineTo(hw * 1.0, hh * 0.66)
  shape.lineTo(hw * 0.54, -hh * 0.06)
  shape.lineTo(hw * 0.38, hh * 0.88)
  shape.lineTo(hw * 0.14, hh * 0.02)
  shape.lineTo(0, hh * 1.04)
  shape.lineTo(-hw * 0.14, hh * 0.02)
  shape.lineTo(-hw * 0.38, hh * 0.88)
  shape.lineTo(-hw * 0.54, -hh * 0.06)
  shape.lineTo(-hw * 1.0, hh * 0.66)
  shape.closePath()

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.26,
    bevelSize: width * 0.022,
    bevelSegments: 2,
  })
  extrude.translate(0, 0, -depth * 0.5)
  return extrude
}

// ---------------------------------------------------------------------------
// Skeleton & surface measurement helpers (100% scale-invariant bind space)

function findSharedSkeleton(
  avatarRoot: THREE.Object3D,
  bones: readonly THREE.Bone[]
): THREE.Skeleton | null {
  let found: THREE.Skeleton | null = null
  avatarRoot.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (found || !mesh.isSkinnedMesh || !mesh.skeleton) return
    if (bones.every(bone => mesh.skeleton.bones.includes(bone))) found = mesh.skeleton
  })
  return found
}

function bindLocalOrigin(
  skeleton: THREE.Skeleton,
  frame: THREE.Bone,
  target: THREE.Bone
): THREE.Vector3 {
  const frameIdx = skeleton.bones.indexOf(frame)
  const targetIdx = skeleton.bones.indexOf(target)
  const targetBind = skeleton.boneInverses[targetIdx]!.clone().invert()
  return new THREE.Vector3().setFromMatrixPosition(targetBind).applyMatrix4(skeleton.boneInverses[frameIdx]!)
}

function findSkinnedMeshByName(
  avatarRoot: THREE.Object3D,
  pattern: RegExp
): THREE.SkinnedMesh | null {
  let found: THREE.SkinnedMesh | null = null
  avatarRoot.traverse(object => {
    const mesh = object as THREE.SkinnedMesh
    if (!found && mesh.isSkinnedMesh && pattern.test(mesh.name)) found = mesh
  })
  return found
}

function collectMeshVerticesInBone(
  mesh: THREE.SkinnedMesh,
  frameBone: THREE.Bone,
  filterBones?: ReadonlySet<number>,
  minWeight = 0.3
): THREE.Vector3[] {
  const frameIndex = mesh.skeleton.bones.indexOf(frameBone)
  if (frameIndex < 0) return []
  const toFrame = new THREE.Matrix4().multiplyMatrices(
    mesh.skeleton.boneInverses[frameIndex]!,
    mesh.bindMatrix
  )
  const pos = mesh.geometry.getAttribute('position')
  const skinIndex = mesh.geometry.getAttribute('skinIndex')
  const skinWeight = mesh.geometry.getAttribute('skinWeight')
  if (!pos) return []
  const points: THREE.Vector3[] = []
  for (let i = 0; i < pos.count; i += 1) {
    if (filterBones && skinIndex && skinWeight) {
      let weight = 0
      for (let s = 0; s < 4; s += 1) {
        if (filterBones.has(skinIndex.getComponent(i, s))) weight += skinWeight.getComponent(i, s)
      }
      if (weight < minWeight) continue
    }
    points.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(toFrame))
  }
  return points
}

function collectBodyTrianglesInChest(
  bodyMesh: THREE.SkinnedMesh,
  chestBone: THREE.Bone
): Float32Array {
  const chestIdx = bodyMesh.skeleton.bones.indexOf(chestBone)
  if (chestIdx < 0) return new Float32Array(0)
  const toChest = new THREE.Matrix4().multiplyMatrices(
    bodyMesh.skeleton.boneInverses[chestIdx]!,
    bodyMesh.bindMatrix
  )
  const pos = bodyMesh.geometry.getAttribute('position')
  const index = bodyMesh.geometry.getIndex()
  const count = index ? index.count : pos.count
  const tris = new Float32Array(count * 3)
  const v = new THREE.Vector3()
  for (let i = 0; i < count; i += 1) {
    const vid = index ? index.getX(i) : i
    v.fromBufferAttribute(pos, vid).applyMatrix4(toChest)
    tris[i * 3] = v.x
    tris[i * 3 + 1] = v.y
    tris[i * 3 + 2] = v.z
  }
  return tris
}

// ---------------------------------------------------------------------------
// 1. Tightly-Interlocked Flat-Beveled Miami Cuban Chains + Sculptural Pendant

interface ChestFit {
  right: THREE.Vector3
  up: THREE.Vector3
  forward: THREE.Vector3
  neckOrigin: THREE.Vector3
  /** Chest-to-Head distance in Chest-local units (~0.00280 = 28 cm). */
  unit: number
  neckHalfR: number
  neckHalfF: number
  neckCenterF: number
  frontAt: (r: number, h: number) => number
  radialAt: (phi: number, h: number) => number
}

function measureRocketboxChest(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>
): ChestFit | null {
  const chest = bones.get('Chest')
  const neck = bones.get('Neck')
  const head = bones.get('Head')
  const hips = bones.get('Hips')
  const bodyMesh = findSkinnedMeshByName(avatarRoot, /^body$/i)
  if (!chest || !neck || !head || !hips || !bodyMesh) return null

  const skeleton = findSharedSkeleton(avatarRoot, [chest, neck, head, hips])
  if (!skeleton) return null

  const chestInv = skeleton.boneInverses[skeleton.bones.indexOf(chest)]!
  const headWorld = new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(head)]!.clone().invert())
  const hipsWorld = new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(hips)]!.clone().invert())
  const up = headWorld.sub(hipsWorld).normalize().transformDirection(chestInv).normalize()

  const lEye = bones.get('Bip01_LEye')
  const rEye = bones.get('Bip01_REye')
  let forward = new THREE.Vector3(0, 0, 1)
  if (lEye && rEye && skeleton.bones.includes(lEye) && skeleton.bones.includes(rEye)) {
    const eyeMid = bindLocalOrigin(skeleton, chest, lEye).add(bindLocalOrigin(skeleton, chest, rEye)).multiplyScalar(0.5)
    const headLocal = bindLocalOrigin(skeleton, chest, head)
    forward = eyeMid.sub(headLocal)
    forward.addScaledVector(up, -forward.dot(up))
    if (forward.lengthSq() > 1e-12) forward.normalize()
    else forward.set(0, 0, 1)
  }
  const right = new THREE.Vector3().crossVectors(up, forward).normalize()
  const neckOrigin = bindLocalOrigin(skeleton, chest, neck)
  const unit = bindLocalOrigin(skeleton, chest, head).length()
  if (unit < 1e-8) return null

  const tris = collectBodyTrianglesInChest(bodyMesh, chest)
  if (tris.length < 27) return null

  const neckIdx = skeleton.bones.indexOf(neck)
  const neckVerts = collectMeshVerticesInBone(bodyMesh, chest, new Set([neckIdx]), 0.35)
  let minR = -unit * 0.22
  let maxR = unit * 0.22
  let minF = -unit * 0.19
  let maxF = unit * 0.22
  if (neckVerts.length >= 12) {
    let rLo = Infinity, rHi = -Infinity, fLo = Infinity, fHi = -Infinity
    for (const pt of neckVerts) {
      const d = pt.clone().sub(neckOrigin)
      const h = d.dot(up)
      if (h < -unit * 0.20 || h > unit * 0.26) continue
      const r = d.dot(right)
      const f = d.dot(forward)
      rLo = Math.min(rLo, r)
      rHi = Math.max(rHi, r)
      fLo = Math.min(fLo, f)
      fHi = Math.max(fHi, f)
    }
    if (Number.isFinite(rLo) && rHi > rLo) {
      minR = rLo
      maxR = rHi
      minF = fLo
      maxF = fHi
    }
  }

  const rayOrigin = new THREE.Vector3()
  const rayDir = forward.clone().negate()
  const ray = new THREE.Ray()
  const hit = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()

  const frontAt = (r: number, h: number): number => {
    rayOrigin.copy(neckOrigin)
      .addScaledVector(right, r)
      .addScaledVector(up, h)
      .addScaledVector(forward, unit * 1.4)
    ray.set(rayOrigin, rayDir)
    let best = -Infinity
    for (let i = 0; i < tris.length; i += 9) {
      a.set(tris[i]!, tris[i + 1]!, tris[i + 2]!)
      b.set(tris[i + 3]!, tris[i + 4]!, tris[i + 5]!)
      c.set(tris[i + 6]!, tris[i + 7]!, tris[i + 8]!)
      if (!ray.intersectTriangle(a, b, c, false, hit)) continue
      best = Math.max(best, hit.sub(neckOrigin).dot(forward))
    }
    return best
  }

  const radDir = new THREE.Vector3()
  const radialAt = (phi: number, h: number): number => {
    const out = right.clone().multiplyScalar(Math.sin(phi)).addScaledVector(forward, Math.cos(phi)).normalize()
    rayOrigin.copy(neckOrigin).addScaledVector(up, h).addScaledVector(out, unit * 1.2)
    radDir.copy(out).negate()
    ray.set(rayOrigin, radDir)
    let best = -Infinity
    for (let i = 0; i < tris.length; i += 9) {
      a.set(tris[i]!, tris[i + 1]!, tris[i + 2]!)
      b.set(tris[i + 3]!, tris[i + 4]!, tris[i + 5]!)
      c.set(tris[i + 6]!, tris[i + 7]!, tris[i + 8]!)
      if (!ray.intersectTriangle(a, b, c, false, hit)) continue
      best = Math.max(best, hit.sub(neckOrigin).dot(out))
    }
    return best
  }

  return {
    right,
    up,
    forward,
    neckOrigin,
    unit,
    neckHalfR: Math.max(unit * 0.20, (maxR - minR) * 0.5),
    neckHalfF: Math.max(unit * 0.19, (maxF - minF) * 0.5),
    neckCenterF: (maxF + minF) * 0.5,
    frontAt,
    radialAt,
  }
}

interface CubanChainSpec {
  drop: number
  baseH: number
  widthScale: number
  vPinch: number
  dropPower: number
  clearance: number
  linkScale: number
  diamondsPerLink: number
  metalBatch: GeomBatch
  diamondBatch: GeomBatch
}

/** Smooth a closed 3D loop with a circular 5-point weighted filter. */
function smoothClosedLoop(pts: THREE.Vector3[], passes: number): THREE.Vector3[] {
  let cur = pts.map(p => p.clone())
  const n = cur.length
  const w = [0.12, 0.22, 0.32, 0.22, 0.12]
  for (let pass = 0; pass < passes; pass += 1) {
    const next: THREE.Vector3[] = new Array(n)
    for (let i = 0; i < n; i += 1) {
      const acc = new THREE.Vector3()
      for (let k = -2; k <= 2; k += 1) {
        acc.addScaledVector(cur[(i + k + n) % n]!, w[k + 2]!)
      }
      next[i] = acc
    }
    cur = next
  }
  return cur
}

function addCubanChain(
  fit: ChestFit,
  spec: CubanChainSpec,
  linkTemplate: THREE.BufferGeometry,
  diamondTemplate: THREE.BufferGeometry
): { lowestPoint: THREE.Vector3; lowestH: number } {
  const u = fit.unit
  const sampleCount = 64
  const rawSamples: Array<{ r: number; h: number; f: number; cosP: number; sinP: number }> = []

  for (let i = 0; i < sampleCount; i += 1) {
    const phi = (i / sampleCount) * Math.PI * 2
    const sinP = Math.sin(phi)
    const cosP = Math.cos(phi)
    const front = Math.max(0, cosP)

    // Weighted V-catenary drape down the chest
    const h = spec.baseH - spec.drop * Math.pow(front, spec.dropPower)
    const pinch = 1 - spec.vPinch * Math.pow(front, 2.0)
    let r = sinP * (fit.neckHalfR * spec.widthScale + u * 0.025) * pinch
    let f = fit.neckCenterF + cosP * (fit.neckHalfF * spec.widthScale + u * 0.02)

    // Smoothly blend front chest surface hit and radial collar hit across sides
    const frontWeight = smoothstep(-0.22, 0.22, cosP)
    let frontF = f
    if (frontWeight > 0.01) {
      const s0 = fit.frontAt(r, h)
      const sL = fit.frontAt(r - spec.linkScale * 0.35, h)
      const sR = fit.frontAt(r + spec.linkScale * 0.35, h)
      const bestSurf = Math.max(s0, sL, sR)
      if (Number.isFinite(bestSurf)) {
        frontF = Math.max(f, bestSurf + spec.clearance)
      }
    }

    let radR = r
    let radF = f
    if (frontWeight < 0.99) {
      const rad = fit.radialAt(phi, h)
      if (Number.isFinite(rad)) {
        const curRad = Math.hypot(r, f - fit.neckCenterF)
        const wantRad = rad + spec.clearance * 0.85
        if (wantRad > curRad && curRad > 1e-9) {
          const boost = wantRad / curRad
          radR = r * boost
          radF = fit.neckCenterF + (f - fit.neckCenterF) * boost
        }
      }
    }

    r = THREE.MathUtils.lerp(radR, r, frontWeight)
    f = THREE.MathUtils.lerp(radF, frontF, frontWeight)
    rawSamples.push({ r, h, f, cosP, sinP })
  }

  // Convert to 3D points & run 2-pass circular Gaussian smoothing to eliminate collar kinks
  let points = rawSamples.map(s =>
    fit.neckOrigin.clone()
      .addScaledVector(fit.right, s.r)
      .addScaledVector(fit.up, s.h)
      .addScaledVector(fit.forward, s.f)
  )
  points = smoothClosedLoop(points, 2)

  // Re-enforce tight surface clearance on the front chest after smoothing so zero links clip clothing
  const rel = new THREE.Vector3()
  for (let i = 0; i < sampleCount; i += 1) {
    const s = rawSamples[i]!
    if (s.cosP <= 0.0) continue
    rel.copy(points[i]!).sub(fit.neckOrigin)
    const r = rel.dot(fit.right)
    const h = rel.dot(fit.up)
    const f = rel.dot(fit.forward)
    const surf = Math.max(
      fit.frontAt(r, h),
      fit.frontAt(r - spec.linkScale * 0.25, h),
      fit.frontAt(r + spec.linkScale * 0.25, h)
    )
    if (Number.isFinite(surf)) {
      const minF = surf + spec.clearance * 0.92
      if (f < minF) {
        points[i]!.addScaledVector(fit.forward, minF - f)
      }
    }
  }
  points = smoothClosedLoop(points, 1)

  const curve = new THREE.CatmullRomCurve3(points, true, 'centripetal')
  const curveLen = curve.getLength()
  // Densely interlocked flat-beveled Miami Cuban weave -> continuous solid curb ribbon, ZERO gaps!
  const linkCount = THREE.MathUtils.clamp(Math.round(curveLen / (spec.linkScale * 0.62)), 72, 118)

  let lowestH = Infinity
  let lowestPoint = new THREE.Vector3()
  for (let i = 0; i < sampleCount; i += 1) {
    rel.copy(points[i]!).sub(fit.neckOrigin)
    const h = rel.dot(fit.up)
    const f = rel.dot(fit.forward)
    if (h < lowestH && f > fit.neckCenterF) {
      lowestH = h
      lowestPoint = points[i]!.clone()
    }
  }

  const tangent = new THREE.Vector3()
  const outward = new THREE.Vector3()
  const binormal = new THREE.Vector3()
  const linkCenter = new THREE.Vector3()
  const linkMat = new THREE.Matrix4()
  const pitchQuat = new THREE.Quaternion()
  const rollQuat = new THREE.Quaternion()
  const baseQuat = new THREE.Quaternion()
  const scaleVec = new THREE.Vector3()
  const dPos = new THREE.Vector3()

  for (let i = 0; i < linkCount; i += 1) {
    const t = i / linkCount
    curve.getPointAt(t, linkCenter)
    curve.getTangentAt(t, tangent).normalize()

    // Outward chest-laying normal so flat Cuban faces lay flush against the body
    outward.copy(linkCenter).sub(fit.neckOrigin)
    outward.addScaledVector(fit.up, -outward.dot(fit.up))
    if (outward.lengthSq() < 1e-12) outward.copy(fit.forward)
    outward.normalize()
    const frontFactor = THREE.MathUtils.clamp(outward.dot(fit.forward), 0, 1)
    outward.lerp(fit.forward, frontFactor * 0.78).normalize()
    outward.addScaledVector(tangent, -outward.dot(tangent)).normalize()
    binormal.crossVectors(outward, tangent).normalize()

    // Authentic Miami Cuban curb interlock: tight uniform curb pitch + crisp alternating weave
    const basisMat = makeBasis(tangent, binormal, outward, new THREE.Vector3())
    baseQuat.setFromRotationMatrix(basisMat)
    const tiltSign = (i & 1) === 0 ? 1 : -1
    pitchQuat.setFromAxisAngle(binormal, 0.34)
    rollQuat.setFromAxisAngle(tangent, tiltSign * 0.22)
    baseQuat.premultiply(pitchQuat).premultiply(rollQuat)

    scaleVec.set(spec.linkScale, spec.linkScale, spec.linkScale)
    linkMat.compose(linkCenter, baseQuat, scaleVec)
    spec.metalBatch.addClone(linkTemplate, linkMat)

    // Delicate flush micro-pavé diamonds set neatly on the flat top facet of front links
    if (frontFactor > 0.22 && spec.diamondsPerLink > 0) {
      const dRad = spec.linkScale * 0.12
      scaleVec.set(dRad, dRad, dRad)
      for (let d = 0; d < spec.diamondsPerLink; d += 1) {
        const spread = spec.diamondsPerLink === 1 ? 0 : ((d / (spec.diamondsPerLink - 1)) - 0.5) * 0.64
        dPos.copy(linkCenter)
          .addScaledVector(tangent, spread * spec.linkScale * 0.70)
          .addScaledVector(binormal, ((d & 1) === 0 ? 1 : -1) * spec.linkScale * 0.18)
          .addScaledVector(outward, spec.linkScale * 0.24)
        linkMat.compose(dPos, baseQuat, scaleVec)
        spec.diamondBatch.addClone(diamondTemplate, linkMat)
      }
    }
  }

  return { lowestPoint, lowestH }
}

function buildChestChains(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  palette: BlingPalette,
  materials: {
    primaryMetal: THREE.MeshStandardMaterial
    accentMetal: THREE.MeshStandardMaterial
    diamond: THREE.MeshStandardMaterial
    onyx: THREE.MeshStandardMaterial
  },
  linkTemplate: THREE.BufferGeometry,
  diamondTemplate: THREE.BufferGeometry,
  disposables: Array<{ dispose(): void }>
): THREE.Group | null {
  const chest = bones.get('Chest')
  if (!chest) return null
  const fit = measureRocketboxChest(avatarRoot, bones)
  if (!fit) return null

  const u = fit.unit // ~0.00280 (= ~28 cm)
  const primaryBatch = new GeomBatch()
  const accentBatch = new GeomBatch()
  const diamondBatch = new GeomBatch()
  const onyxBatch = new GeomBatch()

  // Chain 1: Collarbone Heavy Miami Cuban (~11.5mm sleek flat-beveled curb links)
  addCubanChain(fit, {
    baseH: -u * 0.03,
    drop: u * 0.24,
    widthScale: 0.98,
    vPinch: 0.06,
    dropPower: 1.50,
    clearance: u * 0.015,
    linkScale: u * 0.035,
    diamondsPerLink: 2,
    metalBatch: primaryBatch,
    diamondBatch,
  }, linkTemplate, diamondTemplate)

  // Chain 2: Upper/Mid-Chest V-Catenary Pendant Chain (~9mm sleek Cuban links, visible above poker rail!)
  const chain2 = addCubanChain(fit, {
    baseH: -u * 0.045,
    drop: u * 0.48,
    widthScale: 1.05,
    vPinch: 0.30,
    dropPower: 1.24,
    clearance: u * 0.018,
    linkScale: u * 0.027,
    diamondsPerLink: 2,
    metalBatch: primaryBatch,
    diamondBatch,
  }, linkTemplate, diamondTemplate)

  // ---- Refined Sculptural 5.4cm 3D Pendant resting snugly on the upper-mid chest ----
  const pendantSize = u * (palette.pendantKind === 'spade' ? 0.190 : 0.194) // ~5.3-5.4 cm
  const bailHeight = u * 0.042
  const pendantH = chain2.lowestH - bailHeight * 0.70 - pendantSize * 0.48

  // Measure chest slope right beneath the pendant footprint
  const topSurf = Math.max(
    fit.frontAt(0, pendantH + pendantSize * 0.42),
    fit.frontAt(-pendantSize * 0.28, pendantH + pendantSize * 0.20),
    fit.frontAt(pendantSize * 0.28, pendantH + pendantSize * 0.20)
  )
  const midSurf = Math.max(
    fit.frontAt(0, pendantH),
    fit.frontAt(-pendantSize * 0.32, pendantH),
    fit.frontAt(pendantSize * 0.32, pendantH)
  )
  const botSurf = Math.max(
    fit.frontAt(0, pendantH - pendantSize * 0.42),
    fit.frontAt(-pendantSize * 0.24, pendantH - pendantSize * 0.32),
    fit.frontAt(pendantSize * 0.24, pendantH - pendantSize * 0.32)
  )
  const validSurfs = [topSurf, midSurf, botSurf].filter(Number.isFinite)
  const chainLowF = chain2.lowestPoint.clone().sub(fit.neckOrigin).dot(fit.forward)
  const chestFront = validSurfs.length > 0 ? Math.max(...validSurfs) : chainLowF
  const slope = (Number.isFinite(topSurf) && Number.isFinite(botSurf))
    ? THREE.MathUtils.clamp(Math.atan2(topSurf - botSurf, pendantSize * 0.84), -0.16, 0.14)
    : 0

  const pendantDepth = u * 0.018
  const pendantCenter = fit.neckOrigin.clone()
    .addScaledVector(fit.up, pendantH)
    .addScaledVector(fit.forward, Math.max(chestFront + u * 0.024, chainLowF - u * 0.004))

  const pForward = fit.forward.clone().applyAxisAngle(fit.right, slope).normalize()
  const pUp = fit.up.clone().applyAxisAngle(fit.right, slope).normalize()
  const pRight = fit.right.clone()
  const pendantFrame = makeBasis(pRight, pUp, pForward, pendantCenter)
  const pendantQuat = new THREE.Quaternion().setFromRotationMatrix(pendantFrame)

  // (Round 12) The bail and pendant go in their own batches, hung from a hinge at the top of the
  // bail, so they can swing a little with the body (see updateAvatarBling).
  const pendPrimary = new GeomBatch()
  const pendAccent = new GeomBatch()
  const pendDiamond = new GeomBatch()
  const pendOnyx = new GeomBatch()
  // Sculpted beveled tapered box-bail linking Chain 2 seamlessly to the pendant top
  const bailCenter = pendantCenter.clone().addScaledVector(pUp, pendantSize * 0.50 + bailHeight * 0.30)
  const bailShape = new THREE.Shape()
  const bwTop = bailHeight * 0.34
  const bwBot = bailHeight * 0.24
  const bh = bailHeight * 0.52
  bailShape.moveTo(-bwBot, -bh)
  bailShape.lineTo(bwBot, -bh)
  bailShape.lineTo(bwTop, bh)
  bailShape.lineTo(-bwTop, bh)
  bailShape.closePath()
  const bailGeo = new THREE.ExtrudeGeometry(bailShape, {
    depth: bailHeight * 0.58,
    bevelEnabled: true,
    bevelThickness: bailHeight * 0.08,
    bevelSize: bailHeight * 0.06,
    bevelSegments: 1,
  })
  bailGeo.translate(0, 0, -bailHeight * 0.29)
  pendPrimary.add(bailGeo, makeBasis(pRight, pUp, pForward, bailCenter))

  // 3 fine flush micro-pavé diamonds vertically down the front of the tapered bail
  for (let b = -1; b <= 1; b += 1) {
    const bp = bailCenter.clone()
      .addScaledVector(pUp, b * bailHeight * 0.26)
      .addScaledVector(pForward, bailHeight * 0.37)
    const dScale = new THREE.Vector3().setScalar(bailHeight * 0.145)
    pendDiamond.addClone(diamondTemplate, makeTRS(bp, pendantQuat, dScale))
  }

  if (palette.pendantKind === 'spade') {
    // male-adult-12: Sleek 18k Gold & Recessed Black Onyx Ace-of-Spades Medallion (~5.4 cm)
    // outerSpade front surface sits at z = +0.5*depth + bevel(0.176*depth) = +0.676*depth
    const outerSpade = createSpadeGeometry(pendantSize, pendantDepth, 0.08)
    pendPrimary.add(outerSpade, pendantFrame)

    // Satin black onyx inlay seated cleanly proud of outerSpade's front face (+0.68 -> +0.86*depth)
    const onyxSpade = createSpadeGeometry(pendantSize * 0.78, pendantDepth * 0.16, 0.03)
    onyxSpade.translate(0, 0, pendantDepth * 0.74)
    pendOnyx.add(onyxSpade, pendantFrame)

    // Raised inner 18k gold mini-spade centerpiece cleanly proud of the black onyx field (+0.86 -> +1.18*depth)
    const innerGoldSpade = createSpadeGeometry(pendantSize * 0.42, pendantDepth * 0.24, 0.06)
    innerGoldSpade.translate(0, pendantSize * 0.01, pendantDepth * 0.96)
    pendPrimary.add(innerGoldSpade, pendantFrame)

    // Delicate micro-pavé brilliant diamond border tracing the gold outer bezel + center solitaire
    const borderCoords: Array<[number, number, number]> = [
      [0, 0.43, 0.90],
      [-0.10, 0.30, 0.84], [0.10, 0.30, 0.84],
      [-0.23, 0.17, 0.84], [0.23, 0.17, 0.84],
      [-0.35, 0.02, 0.84], [0.35, 0.02, 0.84],
      [-0.36, -0.14, 0.84], [0.36, -0.14, 0.84],
      [-0.24, -0.24, 0.82], [0.24, -0.24, 0.82],
      [-0.10, -0.22, 0.80], [0.10, -0.22, 0.80],
      [0, -0.36, 0.82], [-0.12, -0.43, 0.80], [0.12, -0.43, 0.80],
      // Crisp center solitaire inside the raised inner gold spade
      [0, 0.01, 1.32],
    ]
    const baseDRad = pendantSize * 0.029
    for (const [nx, ny, mult] of borderCoords) {
      const zOff = mult > 1.2 ? pendantDepth * 1.15 : pendantDepth * 0.76
      const dp = pendantCenter.clone()
        .addScaledVector(pRight, nx * pendantSize)
        .addScaledVector(pUp, ny * pendantSize)
        .addScaledVector(pForward, zOff)
      pendDiamond.addClone(diamondTemplate, makeTRS(dp, pendantQuat, new THREE.Vector3().setScalar(baseDRad * mult)))
    }
  } else {
    // male-adult-04: Two-Tone Platinum & 18k Gold Royal Crown Obsidian Medallion (~5.5 cm)
    const chipRadius = pendantSize * 0.50

    // Stepped beveled Platinum coin medallion (LatheGeometry around Y, mapped to pForward)
    const coinProfile: THREE.Vector2[] = [
      new THREE.Vector2(0.0, -pendantDepth * 0.5),
      new THREE.Vector2(chipRadius * 0.96, -pendantDepth * 0.5),
      new THREE.Vector2(chipRadius * 1.0, -pendantDepth * 0.32),
      new THREE.Vector2(chipRadius * 1.0, pendantDepth * 0.34),
      new THREE.Vector2(chipRadius * 0.94, pendantDepth * 0.54),
      new THREE.Vector2(chipRadius * 0.78, pendantDepth * 0.54),
      new THREE.Vector2(chipRadius * 0.74, pendantDepth * 0.34),
      new THREE.Vector2(0.0, pendantDepth * 0.34),
    ]
    const coinGeo = new THREE.LatheGeometry(coinProfile, 36)
    pendPrimary.add(coinGeo, makeBasis(pRight, pForward, pUp.clone().negate(), pendantCenter))

    // 24 crisp coin-edge knurled notches around the platinum outer rim
    for (let i = 0; i < 24; i += 1) {
      const ang = (i / 24) * Math.PI * 2
      const radial = pRight.clone().multiplyScalar(Math.cos(ang)).addScaledVector(pUp, Math.sin(ang))
      const tang = pRight.clone().multiplyScalar(-Math.sin(ang)).addScaledVector(pUp, Math.cos(ang))
      const ridgePos = pendantCenter.clone().addScaledVector(radial, chipRadius * 1.005)
      const ridge = new THREE.CylinderGeometry(pendantDepth * 0.10, pendantDepth * 0.10, pendantDepth * 0.68, 6)
      pendPrimary.add(ridge, makeBasis(radial, pForward, tang, ridgePos))
    }

    // Recessed deep satin obsidian center face (proud of 0.34 floor, sitting cleanly at +0.44*depth)
    const innerDisc = new THREE.CylinderGeometry(chipRadius * 0.74, chipRadius * 0.74, pendantDepth * 0.16, 32)
    pendOnyx.add(innerDisc, makeBasis(pRight, pForward, pUp.clone().negate(), pendantCenter.clone().addScaledVector(pForward, pendantDepth * 0.44)))

    // Delicate 28-stone micro-pavé diamond halo seated flush in the platinum bezel channel
    const haloCount = 28
    const haloRad = chipRadius * 0.855
    const haloS = new THREE.Vector3().setScalar(chipRadius * 0.056)
    for (let i = 0; i < haloCount; i += 1) {
      const ang = (i / haloCount) * Math.PI * 2
      const dp = pendantCenter.clone()
        .addScaledVector(pRight, Math.cos(ang) * haloRad)
        .addScaledVector(pUp, Math.sin(ang) * haloRad)
        .addScaledVector(pForward, pendantDepth * 0.56)
      pendDiamond.addClone(diamondTemplate, makeTRS(dp, pendantQuat, haloS))
    }

    // Crisp 18k Yellow Gold 5-Point Royal Crown centered cleanly on the dark obsidian face
    const crownW = chipRadius * 1.08
    const crownH = chipRadius * 0.76
    const crownGeo = createCrownGeometry(crownW, crownH, pendantDepth * 0.38)
    const crownPos = pendantCenter.clone()
      .addScaledVector(pUp, -chipRadius * 0.03)
      .addScaledVector(pForward, pendantDepth * 0.74)
    pendAccent.add(crownGeo, makeBasis(pRight, pUp, pForward, crownPos))

    // Delicate diamond tips + band jewels on the gold crown
    const tipS = new THREE.Vector3().setScalar(chipRadius * 0.052)
    const tipOffsets: Array<[number, number]> = [
      [-0.49, 0.33], [-0.19, 0.44], [0, 0.52], [0.19, 0.44], [0.49, 0.33],
    ]
    for (const [tx, ty] of tipOffsets) {
      const jp = crownPos.clone()
        .addScaledVector(pRight, tx * crownW)
        .addScaledVector(pUp, ty * crownH)
        .addScaledVector(pForward, pendantDepth * 0.28)
      pendDiamond.addClone(diamondTemplate, makeTRS(jp, pendantQuat, tipS))
    }
    const bandS = new THREE.Vector3().setScalar(chipRadius * 0.046)
    for (const k of [-1, 0, 1]) {
      const bp = crownPos.clone()
        .addScaledVector(pRight, k * crownW * 0.22)
        .addScaledVector(pUp, -crownH * 0.28)
        .addScaledVector(pForward, pendantDepth * 0.30)
      pendDiamond.addClone(diamondTemplate, makeTRS(bp, pendantQuat, bandS))
    }
  }

  const group = new THREE.Group()
  group.name = 'avatar-bling-chest'

  const addBatchMesh = (batch: GeomBatch, mat: THREE.MeshStandardMaterial, name: string) => {
    const geom = batch.build()
    if (!geom) return
    disposables.push(geom)
    const mesh = new THREE.Mesh(geom, mat)
    mesh.name = name
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.renderOrder = 3
    group.add(mesh)
  }

  addBatchMesh(primaryBatch, materials.primaryMetal, 'avatar-bling-chains-primary')
  addBatchMesh(accentBatch, materials.accentMetal, 'avatar-bling-chains-accent')
  addBatchMesh(diamondBatch, materials.diamond, 'avatar-bling-chains-diamonds')
  addBatchMesh(onyxBatch, materials.onyx, 'avatar-bling-chains-onyx')

  const hinge = bailCenter.clone().addScaledVector(pUp, bailHeight * 0.5)
  const pivot = new THREE.Group()
  pivot.name = 'avatar-bling-pendant'
  pivot.position.copy(hinge)
  group.add(pivot)
  const addPendantMesh = (batch: GeomBatch, mat: THREE.MeshStandardMaterial, name: string) => {
    const geom = batch.build()
    if (!geom) return
    geom.translate(-hinge.x, -hinge.y, -hinge.z)
    disposables.push(geom)
    const mesh = new THREE.Mesh(geom, mat)
    mesh.name = name
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.renderOrder = 3
    pivot.add(mesh)
  }
  addPendantMesh(pendPrimary, materials.primaryMetal, 'avatar-bling-pendant-primary')
  addPendantMesh(pendAccent, materials.accentMetal, 'avatar-bling-pendant-accent')
  addPendantMesh(pendDiamond, materials.diamond, 'avatar-bling-pendant-diamonds')
  addPendantMesh(pendOnyx, materials.onyx, 'avatar-bling-pendant-onyx')
  group.userData.pendantSwing = {
    pivot,
    right: pRight.clone(),
    forward: pForward.clone(),
    out: 0, outV: 0, side: 0, sideV: 0,
    lastTime: 0,
    lastPos: new THREE.Vector3(),
    lastVel: new THREE.Vector3(),
    primed: false,
  } satisfies PendantSwing

  chest.add(group)
  return group
}

// ---------------------------------------------------------------------------
// 2. Head Measurements (Rocketbox Head + Eyes + Ears + Teeth)

interface HeadBlingFit {
  eyeY: number
  eyeX: number
  eyeSpacing: number
  eyeFrontZ: number
  noseBridgeZ: number
  templeHalfX: number
  lobeL: THREE.Vector3
  lobeR: THREE.Vector3
  earTopL: THREE.Vector3
  earTopR: THREE.Vector3
  teethCenterX: number
  upperTeethY: number
  teethFrontZ: number
  teethHalfWidth: number
  jawMaxDrop: number
}

function measureRocketboxHead(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>
): HeadBlingFit | null {
  const headBone = bones.get('Head')
  const headMesh = findSkinnedMeshByName(avatarRoot, /^head$/i)
  if (!headBone || !headMesh) return null

  const skeleton = headMesh.skeleton
  const headIdx = skeleton.bones.indexOf(headBone)
  if (headIdx < 0) return null

  const headInv = skeleton.boneInverses[headIdx]!
  const headVerts = collectMeshVerticesInBone(headMesh, headBone)
  if (headVerts.length < 40) return null

  const lEye = bones.get('Bip01_LEye')
  const rEye = bones.get('Bip01_REye')
  const lEyePos = lEye && skeleton.bones.includes(lEye)
    ? bindLocalOrigin(skeleton, headBone, lEye)
    : new THREE.Vector3(0.00034, 0.00112, 0.00079)
  const rEyePos = rEye && skeleton.bones.includes(rEye)
    ? bindLocalOrigin(skeleton, headBone, rEye)
    : new THREE.Vector3(-0.00033, 0.00112, 0.00079)

  const eyeSpacing = Math.max(1e-6, lEyePos.distanceTo(rEyePos))
  const eyeY = (lEyePos.y + rEyePos.y) * 0.5
  const eyeX = Math.abs(lEyePos.x - rEyePos.x) * 0.5
  const cm = eyeSpacing / 6.7

  let noseBridgeZ = lEyePos.z + 4.4 * cm
  let eyeFrontZ = lEyePos.z + 2.4 * cm
  let templeHalfX = 8.2 * cm

  let foundNose = -Infinity
  let foundEyeF = -Infinity
  let foundTemple = 0

  for (const v of headVerts) {
    if (Math.abs(v.x) < 1.5 * cm && v.y > eyeY - 1.4 * cm && v.y < eyeY + 1.4 * cm && v.z > lEyePos.z) {
      foundNose = Math.max(foundNose, v.z)
    }
    if (Math.abs(Math.abs(v.x) - eyeX) < 1.2 * cm && Math.abs(v.y - eyeY) < 1.2 * cm && v.z > lEyePos.z - 1.0 * cm) {
      foundEyeF = Math.max(foundEyeF, v.z)
    }
    if (v.y > eyeY - 1.2 * cm && v.y < eyeY + 1.8 * cm && v.z > 0.5 * cm && v.z < 6.0 * cm) {
      foundTemple = Math.max(foundTemple, Math.abs(v.x))
    }
  }
  if (Number.isFinite(foundNose)) noseBridgeZ = foundNose
  if (Number.isFinite(foundEyeF)) eyeFrontZ = foundEyeF
  if (foundTemple > 5.0 * cm) templeHalfX = Math.min(foundTemple, 9.4 * cm)

  // Measure both earlobe (for 6mm solitaire stud) and upper ear helix root (for glasses temple arm!)
  const findEarAnchors = (sideSign: 1 | -1): { lobe: THREE.Vector3; earTop: THREE.Vector3 } => {
    const earPts = headVerts.filter(v =>
      v.x * sideSign > 6.6 * cm &&
      v.x * sideSign < 9.8 * cm &&
      v.y > eyeY - 7.4 * cm &&
      v.y < eyeY + 1.5 * cm &&
      v.z > -4.8 * cm &&
      v.z < 3.4 * cm
    )
    if (earPts.length < 6) {
      return {
        lobe: new THREE.Vector3(sideSign * 8.2 * cm, eyeY - 5.8 * cm, -0.8 * cm),
        earTop: new THREE.Vector3(sideSign * 8.1 * cm, eyeY - 0.3 * cm, -0.8 * cm),
      }
    }
    let minY = Infinity
    let maxY = -Infinity
    for (const p of earPts) {
      minY = Math.min(minY, p.y)
      maxY = Math.max(maxY, p.y)
    }
    const lobePts = earPts.filter(p => p.y < minY + 1.5 * cm)
    let outerX = 0
    let sumY = 0
    let sumZ = 0
    for (const p of lobePts) {
      outerX = Math.max(outerX, p.x * sideSign)
      sumY += p.y
      sumZ += p.z
    }
    const topPts = earPts.filter(p => p.y > maxY - 1.6 * cm)
    let topX = 0
    let topY = 0
    let topZ = 0
    for (const p of topPts) {
      topX += p.x * sideSign
      topY += p.y
      topZ += p.z
    }
    return {
      lobe: new THREE.Vector3(
        sideSign * (outerX - 0.12 * cm),
        sumY / lobePts.length + 0.18 * cm,
        sumZ / lobePts.length
      ),
      earTop: topPts.length > 0
        ? new THREE.Vector3(sideSign * (topX / topPts.length), topY / topPts.length, topZ / topPts.length)
        : new THREE.Vector3(sideSign * 8.1 * cm, eyeY - 0.2 * cm, -0.8 * cm),
    }
  }
  const earL = findEarAnchors(1)
  const earR = findEarAnchors(-1)

  // Mouth / Teeth / JawOpen morph measurement
  const upperLipJoint = bones.get('Bip01_MUpperLip')
  const lipPos = upperLipJoint && skeleton.bones.includes(upperLipJoint)
    ? bindLocalOrigin(skeleton, headBone, upperLipJoint)
    : new THREE.Vector3(0, eyeY - 6.5 * cm, eyeFrontZ + 2.0 * cm)

  let jawMaxDrop = 1.95 * cm
  let lipFrontZ = lipPos.z + 0.5 * cm
  let staticTeethZ = lipPos.z - 0.5 * cm
  let upperTeethY = lipPos.y - 0.25 * cm

  const jawIdx = headMesh.morphTargetDictionary?.AK_25_JawOpen
  const upperUpIdx = headMesh.morphTargetDictionary?.AK_48_MouthUpperUpLeft
  const mpJaw = jawIdx !== undefined ? headMesh.geometry.morphAttributes.position?.[jawIdx] : undefined
  const mpUp = upperUpIdx !== undefined ? headMesh.geometry.morphAttributes.position?.[upperUpIdx] : undefined

  if (mpJaw) {
    const normalMat = new THREE.Matrix3().setFromMatrix4(headInv)
    const dJaw = new THREE.Vector3()
    const dUp = new THREE.Vector3()
    let maxDrop = 0
    let maxCenterLipZ = -Infinity
    let maxInnerStaticZ = -Infinity
    let staticYSum = 0
    let staticCount = 0

    for (let i = 0; i < headVerts.length; i += 1) {
      const v = headVerts[i]!
      if (Math.abs(v.x) > 2.4 * cm || v.y < lipPos.y - 2.2 * cm || v.y > lipPos.y + 1.2 * cm || v.z < 8.5 * cm) {
        continue
      }
      dJaw.fromBufferAttribute(mpJaw, i).applyMatrix3(normalMat)
      if (dJaw.y < -maxDrop) maxDrop = -dJaw.y
      if (Math.abs(v.x) < 0.7 * cm) {
        maxCenterLipZ = Math.max(maxCenterLipZ, v.z)
      }
      let upMove = 0
      if (mpUp) {
        dUp.fromBufferAttribute(mpUp, i).applyMatrix3(normalMat)
        upMove = dUp.length()
      }
      if (dJaw.length() < 0.1 * cm && upMove < 0.1 * cm && Math.abs(v.x) < 1.6 * cm && v.y > lipPos.y - 0.9 * cm && v.y < lipPos.y + 0.3 * cm) {
        if (v.z > maxInnerStaticZ) maxInnerStaticZ = v.z
        staticYSum += v.y
        staticCount += 1
      }
    }
    if (maxDrop > 0.6 * cm) jawMaxDrop = maxDrop
    if (Number.isFinite(maxCenterLipZ)) lipFrontZ = maxCenterLipZ
    if (Number.isFinite(maxInnerStaticZ)) staticTeethZ = Math.min(maxInnerStaticZ, lipFrontZ - 0.45 * cm)
    if (staticCount >= 4) upperTeethY = staticYSum / staticCount
  }

  const teethFrontZ = Math.min(staticTeethZ + 0.06 * cm, lipFrontZ - 0.56 * cm)

  return {
    eyeY,
    eyeX,
    eyeSpacing,
    eyeFrontZ,
    noseBridgeZ,
    templeHalfX,
    lobeL: earL.lobe,
    lobeR: earR.lobe,
    earTopL: earL.earTop,
    earTopR: earR.earTop,
    teethCenterX: (lEyePos.x + rEyePos.x) * 0.5,
    upperTeethY,
    teethFrontZ,
    teethHalfWidth: 1.88 * cm,
    jawMaxDrop,
  }
}

// ---------------------------------------------------------------------------
// 3. Anatomical Curved Dental-Arch Grillz (Upper + Jaw-Tracking Lower)

/** Contoured anatomical tooth cap (smooth labial dome + soft gumline/incisal bevel). */
function createToothCapGeometry(
  width: number,
  height: number,
  depth: number,
  isUpper: boolean,
  isCanine: boolean
): THREE.BufferGeometry {
  const hw = width * 0.48
  const hh = height * 0.48
  const r = Math.min(hw * 0.42, hh * 0.34)

  const shape = new THREE.Shape()
  if (isUpper) {
    // Softly arched gumline at top, crisp subtly rounded incisal edge at bottom
    shape.moveTo(-hw + r * 0.5, -hh)
    if (isCanine) {
      shape.lineTo(0, -hh * 1.08)
      shape.lineTo(hw - r * 0.5, -hh)
    } else {
      shape.lineTo(hw - r * 0.5, -hh)
    }
    shape.quadraticCurveTo(hw, -hh, hw, -hh + r * 0.6)
    shape.lineTo(hw * 0.94, hh - r)
    shape.quadraticCurveTo(hw * 0.88, hh, 0, hh * 1.03)
    shape.quadraticCurveTo(-hw * 0.88, hh, -hw * 0.94, hh - r)
    shape.lineTo(-hw, -hh + r * 0.6)
    shape.quadraticCurveTo(-hw, -hh, -hw + r * 0.5, -hh)
  } else {
    // Lower teeth: crisp incisal top, softly arched gumline bottom
    shape.moveTo(-hw + r * 0.5, hh)
    if (isCanine) {
      shape.lineTo(0, hh * 1.06)
      shape.lineTo(hw - r * 0.5, hh)
    } else {
      shape.lineTo(hw - r * 0.5, hh)
    }
    shape.quadraticCurveTo(hw, hh, hw, hh - r * 0.6)
    shape.lineTo(hw * 0.92, -hh + r)
    shape.quadraticCurveTo(hw * 0.84, -hh, 0, -hh * 1.02)
    shape.quadraticCurveTo(-hw * 0.84, -hh, -hw * 0.92, -hh + r)
    shape.lineTo(-hw, hh - r * 0.6)
    shape.quadraticCurveTo(-hw, hh, -hw + r * 0.5, hh)
  }

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: depth * 0.55,
    bevelEnabled: true,
    bevelThickness: depth * 0.35,
    bevelSize: Math.min(width, height) * 0.08,
    bevelSegments: 2,
    curveSegments: 8,
  })
  geo.translate(0, 0, -depth * 0.275)

  // Subtle labial enamel curvature (gentle convex front face)
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i += 1) {
    const px = pos.getX(i)
    const py = pos.getY(i)
    const pz = pos.getZ(i)
    if (pz > 0) {
      const nx = px / Math.max(hw, 1e-6)
      const ny = py / Math.max(hh, 1e-6)
      const bulge = Math.max(0, 1 - 0.55 * nx * nx - 0.45 * ny * ny)
      pos.setZ(i, pz + depth * 0.28 * bulge)
    }
  }
  geo.computeVertexNormals()
  return geo
}

function buildGrillArch(
  fit: HeadBlingFit,
  isUpper: boolean,
  metalBatch: GeomBatch,
  diamondBatch: GeomBatch,
  diamondTemplate: THREE.BufferGeometry
) {
  const cm = fit.eyeSpacing / 6.7
  const toothCount = 8
  const archHalfW = fit.teethHalfWidth * (isUpper ? 1.0 : 0.90)
  const archDepth = 0.88 * cm
  const toothHeight = (isUpper ? 0.64 : 0.52) * cm
  const toothThick = 0.20 * cm
  const baseY = isUpper ? fit.upperTeethY - 0.08 * cm : 0

  for (let i = 0; i < toothCount; i += 1) {
    const u = ((i + 0.5) / toothCount) * 2 - 1 // -1 .. +1
    const absU = Math.abs(u)
    const x = fit.teethCenterX + u * archHalfW
    const z = fit.teethFrontZ - (isUpper ? 0 : 0.08 * cm) - archDepth * u * u
    const yaw = -Math.atan2(2 * archDepth * u, archHalfW)

    const isCentral = absU < 0.26
    const isCanine = absU >= 0.50 && absU < 0.76
    const widthMult = isCentral ? 1.08 : absU < 0.50 ? 0.94 : isCanine ? 0.96 : 0.88
    const heightMult = isCentral ? 1.05 : isCanine ? 1.04 : 0.92
    const tw = ((archHalfW * 2) / toothCount) * 0.91 * widthMult
    const th = toothHeight * heightMult

    const pos = new THREE.Vector3(x, baseY, z)
    const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)

    const cap = createToothCapGeometry(tw, th, toothThick, isUpper, isCanine)
    metalBatch.add(cap, makeTRS(pos, quat, new THREE.Vector3(1, 1, 1)))

    // Flush subtle micro-pavé diamond inlays on the front 6 teeth (zero protruding spikes!)
    if (absU < 0.78) {
      const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
      const dRadius = tw * 0.145
      const dScale = new THREE.Vector3(dRadius, dRadius, dRadius * 0.65)
      for (const dy of [-0.16, 0.16]) {
        const dp = pos.clone()
          .addScaledVector(forward, toothThick * 0.66)
          .add(new THREE.Vector3(0, dy * th, 0))
        diamondBatch.addClone(diamondTemplate, makeTRS(dp, quat, dScale))
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Crisp 6mm Solitaire Diamond Ear Studs + Sculpted Designer Shades

function addEarStuds(
  fit: HeadBlingFit,
  metalBatch: GeomBatch,
  diamondBatch: GeomBatch,
  diamondTemplate: THREE.BufferGeometry
) {
  const cm = fit.eyeSpacing / 6.7
  const studRadius = 0.34 * cm // Realistic ~6.8mm luxury solitaire diamond stud

  for (const [lobe, side] of [[fit.lobeL, 1], [fit.lobeR, -1]] as const) {
    const out = new THREE.Vector3(side, -0.05, 0.16).normalize()
    const up = new THREE.Vector3(0, 1, 0)
    const tangent = new THREE.Vector3().crossVectors(out, up).normalize()
    const orthoUp = new THREE.Vector3().crossVectors(tangent, out).normalize()
    const seat = lobe.clone().addScaledVector(out, 0.08 * cm)

    // Delicate tapered martini basket setting
    const basketProfile: THREE.Vector2[] = [
      new THREE.Vector2(studRadius * 0.35, -studRadius * 0.25),
      new THREE.Vector2(studRadius * 0.88, studRadius * 0.20),
      new THREE.Vector2(studRadius * 0.94, studRadius * 0.30),
      new THREE.Vector2(studRadius * 0.72, studRadius * 0.30),
      new THREE.Vector2(studRadius * 0.28, -studRadius * 0.15),
    ]
    const basket = new THREE.LatheGeometry(basketProfile, 12)
    metalBatch.add(basket, makeBasis(tangent, out, orthoUp, seat))

    // 4 slender tapered prongs gripping the brilliant diamond girdle
    for (let p = 0; p < 4; p += 1) {
      const ang = (p / 4) * Math.PI * 2 + Math.PI / 4
      const radial = tangent.clone().multiplyScalar(Math.cos(ang)).addScaledVector(orthoUp, Math.sin(ang))
      const prongPos = seat.clone()
        .addScaledVector(radial, studRadius * 0.92)
        .addScaledVector(out, studRadius * 0.34)
      const prong = new THREE.CylinderGeometry(studRadius * 0.085, studRadius * 0.115, studRadius * 0.56, 6)
      metalBatch.add(prong, makeBasis(radial, out, orthoUp, prongPos))
    }

    // Crisp 8-facet brilliant solitaire diamond seated cleanly inside the 4 prongs
    const gemPos = seat.clone().addScaledVector(out, studRadius * 0.42)
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), out)
    diamondBatch.addClone(diamondTemplate, makeTRS(gemPos, q, new THREE.Vector3(studRadius, studRadius, studRadius)))
  }
}

/**
 * Smooth designer lens contour (Cartier rectangular chamfered silhouette vs
 * classic sculpted navigator silhouette) — ZERO BoxGeometry!
 */
function createDesignerLensShape(
  w: number,
  h: number,
  side: -1 | 1,
  kind: 'cartierBuff' | 'navigatorShades'
): THREE.Shape {
  const hw = w * 0.5
  const hh = h * 0.5
  // Keep outer temple corner slightly fuller and inner nasal edge softly tapered
  const s = new THREE.Shape()
  if (kind === 'cartierBuff') {
    // Sleek Cartier Piccadilly / CT0092O rounded-rectangular silhouette
    const rTop = Math.min(hw, hh) * 0.32
    const rBot = Math.min(hw, hh) * 0.44
    const innerLift = hh * 0.08
    const lx = -hw
    const rx = hw
    const innerX = side === 1 ? lx : rx
    const outerX = side === 1 ? rx : lx
    const sign = side // +1 = left lens (+X is outer), -1 = right lens (-X is outer)

    // Trace CCW from bottom-left
    const botLeftY = side === 1 ? -hh + innerLift : -hh
    const botRightY = side === 1 ? -hh : -hh + innerLift

    s.moveTo(lx + rBot, botLeftY)
    s.quadraticCurveTo(0, -hh - hh * 0.04, rx - rBot, botRightY)
    s.quadraticCurveTo(rx, botRightY, rx, botRightY + rBot)
    s.lineTo(rx, hh - rTop)
    s.quadraticCurveTo(rx, hh, rx - rTop, hh)
    s.quadraticCurveTo(0, hh + hh * 0.03, lx + rTop, hh)
    s.quadraticCurveTo(lx, hh, lx, hh - rTop)
    s.lineTo(lx, botLeftY + rBot)
    s.quadraticCurveTo(lx, botLeftY, lx + rBot, botLeftY)
    void innerX; void outerX; void sign
  } else {
    // Sleek Designer Dark Navigator: clean architectural browline + softly swept lower cheek
    const rTop = Math.min(hw, hh) * 0.24
    const rBotOut = Math.min(hw, hh) * 0.56
    const rBotIn = Math.min(hw, hh) * 0.62
    const rBL = side === 1 ? rBotIn : rBotOut
    const rBR = side === 1 ? rBotOut : rBotIn
    const yBL = side === 1 ? -hh + hh * 0.14 : -hh
    const yBR = side === 1 ? -hh : -hh + hh * 0.14

    s.moveTo(-hw + rBL, yBL)
    s.quadraticCurveTo(0, -hh - hh * 0.08, hw - rBR, yBR)
    s.quadraticCurveTo(hw, yBR, hw, yBR + rBR)
    s.lineTo(hw, hh - rTop)
    s.quadraticCurveTo(hw, hh, hw - rTop, hh)
    s.quadraticCurveTo(0, hh + hh * 0.02, -hw + rTop, hh)
    s.quadraticCurveTo(-hw, hh, -hw, hh - rTop)
    s.lineTo(-hw, yBL + rBL)
    s.quadraticCurveTo(-hw, yBL, -hw + rBL, yBL)
  }
  return s
}

/**
 * Sculpted curved & tapered designer temple arm (side-profile ExtrudeGeometry
 * curving smoothly backward from front hinge and hooking downward behind ear).
 */
function createSculptedTempleArm(
  length: number,
  frontH: number,
  midH: number,
  thickness: number,
  earDrop: number
): THREE.BufferGeometry {
  // Shape built in (x = backward distance 0..length, y = vertical profile)
  const s = new THREE.Shape()
  const hookStart = length * 0.76
  const tipX = length

  // Upper contour from hinge -> mid temple -> over ear -> curved ear-tip
  s.moveTo(0, frontH * 0.5)
  s.bezierCurveTo(
    length * 0.25, midH * 0.56,
    length * 0.55, midH * 0.44,
    hookStart, frontH * 0.34
  )
  s.quadraticCurveTo(
    length * 0.90, frontH * 0.12,
    tipX, -earDrop
  )
  // Rounded ear tip
  s.quadraticCurveTo(
    tipX - frontH * 0.18, -earDrop - frontH * 0.48,
    tipX - frontH * 0.55, -earDrop - frontH * 0.25
  )
  // Lower contour sweeping smoothly back to front hinge
  s.quadraticCurveTo(
    length * 0.86, -frontH * 0.26,
    hookStart - frontH * 0.3, -frontH * 0.28
  )
  s.bezierCurveTo(
    length * 0.52, -midH * 0.48,
    length * 0.22, -midH * 0.58,
    0, -frontH * 0.5
  )
  s.closePath()

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.26,
    bevelSize: frontH * 0.08,
    bevelSegments: 2,
    curveSegments: 16,
  })
  // Center thickness in Z, then rotate so shape +X maps to -Z (sweeping backward along head!)
  geo.translate(0, 0, -thickness * 0.5)
  geo.rotateY(Math.PI / 2)
  return geo
}

function addDesignerShades(
  fit: HeadBlingFit,
  palette: BlingPalette,
  frameBatch: GeomBatch,
  templeBatch: GeomBatch,
  lensBatch: GeomBatch,
  diamondBatch: GeomBatch,
  diamondTemplate: THREE.BufferGeometry
) {
  const cm = fit.eyeSpacing / 6.7
  const isCartier = palette.glassesKind === 'cartierBuff'

  const glassY = fit.eyeY - 0.16 * cm
  const lensZ = Math.max(fit.noseBridgeZ + 0.50 * cm, fit.eyeFrontZ + 1.90 * cm)
  const lensW = isCartier ? 5.35 * cm : 5.55 * cm
  const lensH = isCartier ? 3.15 * cm : 3.55 * cm
  const lensX = fit.eyeX + 0.36 * cm
  const pantoscopicTilt = 0.07

  for (const side of [-1, 1] as const) {
    const cx = fit.teethCenterX + side * lensX
    const wrapYaw = side * 0.11
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pantoscopicTilt, wrapYaw, 0, 'YXZ'))
    const center = new THREE.Vector3(cx, glassY, lensZ)

    const lensShape = createDesignerLensShape(lensW, lensH, side, palette.glassesKind)

    // Sculpted thin beveled lens
    const lensGeo = new THREE.ExtrudeGeometry(lensShape, {
      depth: 0.11 * cm,
      bevelEnabled: true,
      bevelThickness: 0.03 * cm,
      bevelSize: 0.03 * cm,
      bevelSegments: 1,
      curveSegments: 18,
    })
    lensGeo.translate(0, 0, -0.055 * cm)
    lensBatch.add(lensGeo, makeTRS(center, q, new THREE.Vector3(1, 1, 1)))

    if (isCartier) {
      // Rimless Cartier Buffs: sleek signature 18k gold inner & outer drill-mount plates + rivets
      const mountY = lensH * 0.10
      const mountH = 0.42 * cm
      for (const edgeSign of [-1, 1] as const) {
        const edgeX = edgeSign * lensW * 0.44
        const mp = center.clone().add(new THREE.Vector3(edgeX, mountY, 0.09 * cm).applyQuaternion(q))
        const plateShape = createRoundedRectShape(0.46 * cm, mountH, 0.14 * cm)
        const plateGeo = new THREE.ExtrudeGeometry(plateShape, {
          depth: 0.12 * cm,
          bevelEnabled: true,
          bevelThickness: 0.03 * cm,
          bevelSize: 0.025 * cm,
          bevelSegments: 1,
        })
        plateGeo.translate(0, 0, -0.06 * cm)
        frameBatch.add(plateGeo, makeTRS(mp, q, new THREE.Vector3(1, 1, 1)))
      }
    } else {
      // Sleek Sculpted Navigator: continuous seamless beveled metallic rim around the lens!
      const rimPad = 0.18 * cm
      const outerRimShape = createDesignerLensShape(lensW + rimPad * 2, lensH + rimPad * 2, side, 'navigatorShades')
      const holePts = lensShape.getPoints(24).reverse()
      outerRimShape.holes.push(new THREE.Path(holePts))
      const rimGeo = new THREE.ExtrudeGeometry(outerRimShape, {
        depth: 0.22 * cm,
        bevelEnabled: true,
        bevelThickness: 0.045 * cm,
        bevelSize: 0.04 * cm,
        bevelSegments: 2,
        curveSegments: 18,
      })
      rimGeo.translate(0, 0, -0.11 * cm)
      frameBatch.add(rimGeo, makeTRS(center, q, new THREE.Vector3(1, 1, 1)))
    }

    // Tight, realistic luxury endpiece hinge (ONLY ~0.55cm past outer lens edge — ZERO sticking-out wings!)
    const hingeY = glassY + (isCartier ? lensH * 0.10 : lensH * 0.24)
    const outerLensEdge = center.clone().add(new THREE.Vector3(side * lensW * 0.49, isCartier ? lensH * 0.10 : lensH * 0.24, 0).applyQuaternion(q))
    const hingeEndX = outerLensEdge.x + side * 0.55 * cm
    const hingeEnd = new THREE.Vector3(hingeEndX, hingeY, outerLensEdge.z - 0.42 * cm)
    const hingeMid = new THREE.Vector3(
      THREE.MathUtils.lerp(outerLensEdge.x, hingeEnd.x, 0.78),
      hingeY,
      outerLensEdge.z + 0.04 * cm
    )
    const hingeCurve = new THREE.CatmullRomCurve3([outerLensEdge, hingeMid, hingeEnd])
    const hingeTube = new THREE.TubeGeometry(hingeCurve, 12, isCartier ? 0.125 * cm : 0.145 * cm, 8, false)
    frameBatch.add(hingeTube)

    // Angle temple arm smoothly outward from the tight front hinge right onto the top of the ear!
    const earTop = side === 1 ? fit.earTopL : fit.earTopR
    const earTargetX = fit.teethCenterX + side * Math.max(fit.templeHalfX + 0.16 * cm, Math.abs(hingeEndX - fit.teethCenterX) + 0.4 * cm)
    // (Round 12: on male-adult-12 the measured ear top sits forward of the helix, so the Cartier
    // arm bent down in front of the ear and its tip hung in the air. Bend it behind the ear.)
    const earZ = earTop.z - (isCartier ? 2.2 : 0.6) * cm
    const spanZ = Math.max(6.8 * cm, hingeEnd.z - earZ)
    const armLen = spanZ + 2.6 * cm
    const earDrop = Math.max(1.6 * cm, hingeY - earTop.y + 1.5 * cm)

    const armFrontH = isCartier ? 0.54 * cm : 0.50 * cm
    const armMidH = isCartier ? 0.66 * cm : 0.56 * cm
    const armThick = isCartier ? 0.23 * cm : 0.21 * cm
    const armGeo = createSculptedTempleArm(armLen, armFrontH, armMidH, armThick, earDrop)
    // Exact yaw angle so temple sweeps straight back along the side of the head onto earTop!
    const armYaw = -Math.atan2(earTargetX - hingeEndX, spanZ)
    const armQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), armYaw)
    templeBatch.add(armGeo, makeTRS(hingeEnd, armQuat, new THREE.Vector3(1, 1, 1)))

    // Signature luxury gold/platinum inlaid accent bar on front temple
    const stripGeo = createRoundedRectShape(1.50 * cm, armFrontH * 0.34, armFrontH * 0.14)
    const stripExtrude = new THREE.ExtrudeGeometry(stripGeo, {
      depth: armThick * 1.18,
      bevelEnabled: true,
      bevelThickness: 0.02 * cm,
      bevelSize: 0.02 * cm,
      bevelSegments: 1,
    })
    stripExtrude.translate(0, 0, -armThick * 0.59)
    stripExtrude.rotateY(Math.PI / 2)
    const stripPos = hingeEnd.clone().add(new THREE.Vector3(0, 0, -1.05 * cm).applyQuaternion(armQuat))
    frameBatch.add(stripExtrude, makeTRS(stripPos, armQuat, new THREE.Vector3(1, 1, 1)))

    // Subtle 2-stone micro-diamond hinge accent on the Navigator shades (tasteful, never loud)
    if (!isCartier) {
      const tq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(side, 0, 0)).premultiply(armQuat)
      for (const dz of [-0.55, -1.05]) {
        const dp = hingeEnd.clone().add(new THREE.Vector3(side * (armThick * 0.64), 0, dz * cm).applyQuaternion(armQuat))
        diamondBatch.addClone(diamondTemplate, makeTRS(dp, tq, new THREE.Vector3().setScalar(0.105 * cm)))
      }
    }

    // Delicate curved nose-pad arm + rounded oval pad resting cleanly beside the nose bridge
    const padStart = center.clone().add(new THREE.Vector3(-side * lensW * 0.44, lensH * 0.04, -0.08 * cm).applyQuaternion(q))
    const padEnd = new THREE.Vector3(
      fit.teethCenterX + side * 0.72 * cm,
      glassY - 0.25 * cm,
      lensZ - 0.62 * cm
    )
    const padMid = padStart.clone().lerp(padEnd, 0.5).add(new THREE.Vector3(0, -0.18 * cm, -0.16 * cm))
    const padArm = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([padStart, padMid, padEnd]), 8, 0.055 * cm, 6, false)
    frameBatch.add(padArm)
    const pad = new THREE.SphereGeometry(0.18 * cm, 8, 6)
    pad.scale(0.55, 1.35, 0.75)
    frameBatch.add(pad, makeTRS(padEnd, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)))
  }

  // Sculpted arched double nose bridge connecting left & right lenses (smooth TubeGeometry curves!)
  const innerSpan = Math.max(0.55 * cm, lensX - lensW * 0.45)
  const bridgeZ = lensZ + 0.06 * cm
  const mainBridgeY = glassY + (isCartier ? lensH * 0.14 : lensH * 0.24)
  const mainBridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(fit.teethCenterX - innerSpan, mainBridgeY, bridgeZ - 0.08 * cm),
    new THREE.Vector3(fit.teethCenterX, mainBridgeY + 0.22 * cm, bridgeZ + 0.12 * cm),
    new THREE.Vector3(fit.teethCenterX + innerSpan, mainBridgeY, bridgeZ - 0.08 * cm),
  ])
  frameBatch.add(new THREE.TubeGeometry(mainBridgeCurve, 14, isCartier ? 0.115 * cm : 0.125 * cm, 8, false))

  // Sleek upper brow bar on navigator shades / delicate secondary Cartier C-bar
  const topBarY = glassY + (isCartier ? lensH * 0.30 : lensH * 0.44)
  const topBridgeSpan = isCartier ? innerSpan * 0.96 : innerSpan * 1.15
  const topBridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(fit.teethCenterX - topBridgeSpan, topBarY, bridgeZ - 0.06 * cm),
    new THREE.Vector3(fit.teethCenterX, topBarY + (isCartier ? 0.10 : 0.06) * cm, bridgeZ + 0.10 * cm),
    new THREE.Vector3(fit.teethCenterX + topBridgeSpan, topBarY, bridgeZ - 0.06 * cm),
  ])
  frameBatch.add(new THREE.TubeGeometry(topBridgeCurve, 14, isCartier ? 0.085 * cm : 0.115 * cm, 8, false))
}

function buildHeadBling(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  palette: BlingPalette,
  materials: {
    primaryMetal: THREE.MeshStandardMaterial
    diamond: THREE.MeshStandardMaterial
    glassesFrame: THREE.MeshStandardMaterial
    glassesTemple: THREE.MeshStandardMaterial
    glassesLens: THREE.MeshStandardMaterial
  },
  diamondTemplate: THREE.BufferGeometry,
  disposables: Array<{ dispose(): void }>
): {
  headGroup: THREE.Group
  lowerGrill: THREE.Group
  lowerGrillBaseY: number
  lowerGrillJawDrop: number
} | null {
  const headBone = bones.get('Head')
  if (!headBone) return null
  const fit = measureRocketboxHead(avatarRoot, bones)
  if (!fit) return null

  const headGroup = new THREE.Group()
  headGroup.name = 'avatar-bling-head'

  // Fixed Head Bling: Anatomical Upper Grill + 6mm Diamond Studs + Sculpted Designer Shades (NO HAT)
  const primaryBatch = new GeomBatch()
  const diamondBatch = new GeomBatch()
  const frameBatch = new GeomBatch()
  const templeBatch = new GeomBatch()
  const lensBatch = new GeomBatch()

  buildGrillArch(fit, true, primaryBatch, diamondBatch, diamondTemplate)
  addEarStuds(fit, primaryBatch, diamondBatch, diamondTemplate)
  addDesignerShades(fit, palette, frameBatch, templeBatch, lensBatch, diamondBatch, diamondTemplate)

  const addFixedMesh = (batch: GeomBatch, mat: THREE.MeshStandardMaterial, name: string, renderOrder = 3) => {
    const geom = batch.build()
    if (!geom) return
    disposables.push(geom)
    const mesh = new THREE.Mesh(geom, mat)
    mesh.name = name
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.renderOrder = renderOrder
    headGroup.add(mesh)
  }

  addFixedMesh(primaryBatch, materials.primaryMetal, 'avatar-bling-head-metal')
  addFixedMesh(diamondBatch, materials.diamond, 'avatar-bling-head-diamonds')
  addFixedMesh(frameBatch, materials.glassesFrame, 'avatar-bling-glasses-frame')
  addFixedMesh(templeBatch, materials.glassesTemple, 'avatar-bling-glasses-temple')
  addFixedMesh(lensBatch, materials.glassesLens, 'avatar-bling-glasses-lens', 4)

  // Articulated Lower Grill (tracks AK_25_JawOpen every frame)
  const cm = fit.eyeSpacing / 6.7
  const lowerGrill = new THREE.Group()
  lowerGrill.name = 'avatar-bling-lower-grill'
  const lowerGrillBaseY = fit.upperTeethY - 0.68 * cm
  lowerGrill.position.set(0, lowerGrillBaseY, 0)

  const lowerMetalBatch = new GeomBatch()
  const lowerDiamondBatch = new GeomBatch()
  buildGrillArch(fit, false, lowerMetalBatch, lowerDiamondBatch, diamondTemplate)

  const lMetalGeom = lowerMetalBatch.build()
  if (lMetalGeom) {
    disposables.push(lMetalGeom)
    const m = new THREE.Mesh(lMetalGeom, materials.primaryMetal)
    m.name = 'avatar-bling-lower-grill-metal'
    m.castShadow = false
    m.receiveShadow = false
    m.renderOrder = 3
    lowerGrill.add(m)
  }
  const lDiamGeom = lowerDiamondBatch.build()
  if (lDiamGeom) {
    disposables.push(lDiamGeom)
    const m = new THREE.Mesh(lDiamGeom, materials.diamond)
    m.name = 'avatar-bling-lower-grill-diamonds'
    m.castShadow = false
    m.receiveShadow = false
    m.renderOrder = 3
    lowerGrill.add(m)
  }

  headGroup.add(lowerGrill)
  headBone.add(headGroup)

  return {
    headGroup,
    lowerGrill,
    lowerGrillBaseY,
    lowerGrillJawDrop: fit.jawMaxDrop * 0.92,
  }
}

// ---------------------------------------------------------------------------
// 5. Realistic 41mm Luxury Watch, Tight Cuban Bracelet & Beveled Signet Rings

interface RocketboxWristFit {
  axis: THREE.Vector3
  dorsal: THREE.Vector3
  across: THREE.Vector3
  length: number
  centerAcross: number
  centerDorsal: number
  halfAcross: number
  halfDorsal: number
}

function measureRocketboxWrist(
  bodyMesh: THREE.SkinnedMesh,
  bones: ReadonlyMap<string, THREE.Bone>,
  side: 'L' | 'R'
): RocketboxWristFit | null {
  const lowerArm = bones.get(`LowerArm${side}`)
  const wrist = bones.get(`Wrist${side}`)
  const index2 = bones.get(`Index2${side}`)
  const pinky2 = bones.get(`Pinky2${side}`)
  const middle2 = bones.get(`Middle2${side}`)
  if (!lowerArm || !wrist || !index2 || !pinky2 || !middle2) return null

  const skeleton = bodyMesh.skeleton
  if (![lowerArm, wrist, index2, pinky2, middle2].every(b => skeleton.bones.includes(b))) return null

  const wristPos = bindLocalOrigin(skeleton, lowerArm, wrist)
  const length = wristPos.length()
  if (length < 1e-8) return null
  const axis = wristPos.clone().divideScalar(length)

  const pIdx = bindLocalOrigin(skeleton, lowerArm, index2)
  const pPnk = bindLocalOrigin(skeleton, lowerArm, pinky2)
  const pMid = bindLocalOrigin(skeleton, lowerArm, middle2)
  const knuckles = pPnk.sub(pIdx).normalize()
  const handDir = pMid.sub(wristPos).normalize()
  const dorsal = (side === 'L'
    ? new THREE.Vector3().crossVectors(handDir, knuckles)
    : new THREE.Vector3().crossVectors(knuckles, handDir)
  )
  dorsal.addScaledVector(axis, -dorsal.dot(axis))
  if (dorsal.lengthSq() < 1e-10) dorsal.set(0, 0, 1)
  dorsal.normalize()
  const across = new THREE.Vector3().crossVectors(axis, dorsal).normalize()

  const lowerIdx = skeleton.bones.indexOf(lowerArm)
  const wristIdx = skeleton.bones.indexOf(wrist)
  const pts = collectMeshVerticesInBone(bodyMesh, lowerArm, new Set([lowerIdx, wristIdx]), 0.4)
  const slice = pts.filter(p => {
    const t = p.dot(axis)
    return t > length * 0.84 && t < length * 0.99
  })
  if (slice.length < 6) return null

  let minA = Infinity, maxA = -Infinity, minD = Infinity, maxD = -Infinity
  for (const p of slice) {
    const a = p.dot(across)
    const d = p.dot(dorsal)
    minA = Math.min(minA, a)
    maxA = Math.max(maxA, a)
    minD = Math.min(minD, d)
    maxD = Math.max(maxD, d)
  }

  return {
    axis,
    dorsal,
    across,
    length,
    centerAcross: (minA + maxA) * 0.5,
    centerDorsal: (minD + maxD) * 0.5,
    halfAcross: Math.max((maxA - minA) * 0.5, length * 0.13),
    halfDorsal: Math.max((maxD - minD) * 0.5, length * 0.10),
  }
}

/** Crisp beveled watch bracelet link (curved 3-link Oyster/President bar, zero blocky bricks). */
function createWatchBraceletLink(
  tangW: number,
  axialW: number,
  radialThick: number
): THREE.BufferGeometry {
  const shape = createRoundedRectShape(tangW * 0.90, axialW * 0.92, Math.min(tangW, axialW) * 0.22)
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: radialThick * 0.52,
    bevelEnabled: true,
    bevelThickness: radialThick * 0.24,
    bevelSize: Math.min(tangW, axialW) * 0.08,
    bevelSegments: 2,
    curveSegments: 8,
  })
  geo.translate(0, 0, -radialThick * 0.26)
  return geo
}

function buildWristWatchAndBracelet(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  materials: {
    primaryMetal: THREE.MeshStandardMaterial
    accentMetal: THREE.MeshStandardMaterial
    diamond: THREE.MeshStandardMaterial
    watchDial: THREE.MeshStandardMaterial
    watchCrystal: THREE.MeshStandardMaterial
  },
  linkTemplate: THREE.BufferGeometry,
  diamondTemplate: THREE.BufferGeometry,
  disposables: Array<{ dispose(): void }>
): THREE.Group[] {
  const bodyMesh = findSkinnedMeshByName(avatarRoot, /^body$/i)
  if (!bodyMesh) return []

  const created: THREE.Group[] = []

  // ---- Left Wrist: Realistic 41mm Luxury Fluted-Bezel Dress/Sport Watch ----
  const leftArm = bones.get('LowerArmL')
  const fitL = measureRocketboxWrist(bodyMesh, bones, 'L')
  if (leftArm && fitL) {
    const metalBatch = new GeomBatch()
    const accentBatch = new GeomBatch()
    const diamondBatch = new GeomBatch()
    const dialBatch = new GeomBatch()
    const crystalBatch = new GeomBatch()

    const cm = fitL.length / 28.4
    const t = fitL.length * 0.96
    const grow = 1.035
    const bandCentre = fitL.axis.clone().multiplyScalar(t)
      .addScaledVector(fitL.across, fitL.centerAcross)
      .addScaledVector(fitL.dorsal, fitL.centerDorsal)

    // Beveled 3-link Oyster/President bracelet wrapping snugly around the wrist
    const linkCount = 22
    const bandCircum = Math.PI * (3 * (fitL.halfAcross + fitL.halfDorsal) - Math.sqrt((3 * fitL.halfAcross + fitL.halfDorsal) * (fitL.halfAcross + 3 * fitL.halfDorsal))) * grow
    const linkStep = bandCircum / linkCount
    const linkAxial = 1.72 * cm
    const linkThick = 0.34 * cm
    const sideLinkGeo = createWatchBraceletLink(linkStep * 0.96, linkAxial * 0.30, linkThick)
    const centerLinkGeo = createWatchBraceletLink(linkStep * 0.96, linkAxial * 0.36, linkThick * 1.12)

    for (let i = 0; i < linkCount; i += 1) {
      const ang = (i / linkCount) * Math.PI * 2
      const rx = Math.cos(ang) * fitL.halfAcross * grow
      const rz = Math.sin(ang) * fitL.halfDorsal * grow
      const pos = bandCentre.clone().addScaledVector(fitL.across, rx).addScaledVector(fitL.dorsal, rz)
      const out = fitL.across.clone().multiplyScalar(Math.cos(ang) / fitL.halfAcross)
        .addScaledVector(fitL.dorsal, Math.sin(ang) / fitL.halfDorsal).normalize()
      const tang = new THREE.Vector3().crossVectors(fitL.axis, out).normalize()
      const m = makeBasis(tang, fitL.axis, out, pos)

      // Outer twin brushed links + polished raised center link (authentic 3-link Oyster/President!)
      metalBatch.addClone(sideLinkGeo, makeBasis(tang, fitL.axis, out, pos.clone().addScaledVector(fitL.axis, linkAxial * 0.33)))
      metalBatch.addClone(sideLinkGeo, makeBasis(tang, fitL.axis, out, pos.clone().addScaledVector(fitL.axis, -linkAxial * 0.33)))
      accentBatch.addClone(centerLinkGeo, m)
    }
    sideLinkGeo.dispose()
    centerLinkGeo.dispose()

    // Realistic 40mm watch case (1.92 cm radius, sleek 0.72 cm profile) on dorsal wrist
    const caseRadius = 1.92 * cm
    const caseHeight = 0.72 * cm
    const caseBase = bandCentre.clone().addScaledVector(fitL.dorsal, fitL.halfDorsal * grow + caseHeight * 0.30)
    const caseBasis = makeBasis(fitL.across, fitL.dorsal, fitL.axis, caseBase)
    const caseQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), fitL.dorsal)

    // Chamfered luxury case profile via LatheGeometry
    const caseProfile: THREE.Vector2[] = [
      new THREE.Vector2(0.0, -caseHeight * 0.50),
      new THREE.Vector2(caseRadius * 0.88, -caseHeight * 0.50),
      new THREE.Vector2(caseRadius * 1.02, -caseHeight * 0.24),
      new THREE.Vector2(caseRadius * 1.03, caseHeight * 0.16),
      new THREE.Vector2(caseRadius * 0.96, caseHeight * 0.42),
      new THREE.Vector2(caseRadius * 0.78, caseHeight * 0.42),
      new THREE.Vector2(caseRadius * 0.78, caseHeight * 0.28),
      new THREE.Vector2(0.0, caseHeight * 0.28),
    ]
    metalBatch.add(new THREE.LatheGeometry(caseProfile, 32), caseBasis)

    // 4 sculpted tapered lugs seamlessly joining the round case into the bracelet
    for (const sA of [-1, 1]) {
      for (const sX of [-1, 1]) {
        const lugPos = caseBase.clone()
          .addScaledVector(fitL.across, sA * caseRadius * 0.98)
          .addScaledVector(fitL.axis, sX * linkAxial * 0.36)
          .addScaledVector(fitL.dorsal, -caseHeight * 0.12)
        const lugShape = createRoundedRectShape(caseRadius * 0.42, linkAxial * 0.24, 0.10 * cm)
        const lugGeo = new THREE.ExtrudeGeometry(lugShape, {
          depth: caseHeight * 0.56,
          bevelEnabled: true,
          bevelThickness: 0.08 * cm,
          bevelSize: 0.06 * cm,
          bevelSegments: 1,
        })
        lugGeo.translate(0, 0, -caseHeight * 0.28)
        metalBatch.add(lugGeo, makeBasis(fitL.across, fitL.axis, fitL.dorsal, lugPos))
      }
    }

    // Crisp 36-flute sculpted luxury bezel catching clean metallic facets
    const bezelPos = caseBase.clone().addScaledVector(fitL.dorsal, caseHeight * 0.42)
    const bezelRing = new THREE.TorusGeometry(caseRadius * 0.88, 0.15 * cm, 8, 36)
    accentBatch.add(bezelRing, makeBasis(fitL.across, fitL.axis, fitL.dorsal, bezelPos))
    const fluteCount = 36
    for (let f = 0; f < fluteCount; f += 1) {
      const ang = (f / fluteCount) * Math.PI * 2
      const radial = fitL.across.clone().multiplyScalar(Math.cos(ang)).addScaledVector(fitL.axis, Math.sin(ang))
      const tang = fitL.across.clone().multiplyScalar(-Math.sin(ang)).addScaledVector(fitL.axis, Math.cos(ang))
      const fp = bezelPos.clone().addScaledVector(radial, caseRadius * 0.91).addScaledVector(fitL.dorsal, 0.06 * cm)
      const flute = new THREE.CylinderGeometry(0.055 * cm, 0.085 * cm, 0.24 * cm, 4)
      accentBatch.add(flute, makeBasis(tang, radial, fitL.dorsal, fp))
    }

    // Recessed deep sunray dial
    const dialPos = caseBase.clone().addScaledVector(fitL.dorsal, caseHeight * 0.36)
    dialBatch.add(
      new THREE.CylinderGeometry(caseRadius * 0.78, caseRadius * 0.78, 0.08 * cm, 28),
      makeBasis(fitL.across, fitL.dorsal, fitL.axis, dialPos)
    )

    // 12 fine metallic baton hour indices (double baton at 12 o'clock)
    for (let h = 0; h < 12; h += 1) {
      const ang = (h / 12) * Math.PI * 2
      const radial = fitL.across.clone().multiplyScalar(Math.cos(ang)).addScaledVector(fitL.axis, Math.sin(ang))
      const tang = fitL.across.clone().multiplyScalar(-Math.sin(ang)).addScaledVector(fitL.axis, Math.cos(ang))
      const isCard = h % 3 === 0
      const bLen = caseRadius * (isCard ? 0.19 : 0.14)
      const bW = caseRadius * (isCard ? 0.055 : 0.04)
      const bp = dialPos.clone().addScaledVector(radial, caseRadius * 0.62).addScaledVector(fitL.dorsal, 0.06 * cm)
      const baton = new THREE.CylinderGeometry(bW * 0.5, bW * 0.55, bLen, 6)
      accentBatch.add(baton, makeBasis(tang, radial, fitL.dorsal, bp))
      if (isCard) {
        const dp = dialPos.clone().addScaledVector(radial, caseRadius * 0.72).addScaledVector(fitL.dorsal, 0.09 * cm)
        diamondBatch.addClone(diamondTemplate, makeTRS(dp, caseQuat, new THREE.Vector3().setScalar(0.085 * cm)))
      }
    }

    // Real metallic tapered hour hand & minute hand set to classic 10:10 watchmaker pose!
    const addHand = (angleRad: number, len: number, w: number, zOff: number) => {
      const dir = fitL.across.clone().multiplyScalar(Math.cos(angleRad)).addScaledVector(fitL.axis, Math.sin(angleRad))
      const sideDir = fitL.across.clone().multiplyScalar(-Math.sin(angleRad)).addScaledVector(fitL.axis, Math.cos(angleRad))
      const hp = dialPos.clone().addScaledVector(dir, len * 0.42).addScaledVector(fitL.dorsal, zOff)
      const handGeo = new THREE.CylinderGeometry(w * 0.32, w * 0.85, len, 6)
      handGeo.scale(1, 1, 0.35)
      accentBatch.add(handGeo, makeBasis(sideDir, dir, fitL.dorsal, hp))
    }
    addHand(Math.PI * 0.82, caseRadius * 0.46, 0.165 * cm, 0.10 * cm) // Hour hand
    addHand(Math.PI * 0.18, caseRadius * 0.64, 0.13 * cm, 0.14 * cm) // Minute hand
    accentBatch.add(
      new THREE.CylinderGeometry(0.11 * cm, 0.11 * cm, 0.16 * cm, 10),
      makeBasis(fitL.across, fitL.dorsal, fitL.axis, dialPos.clone().addScaledVector(fitL.dorsal, 0.10 * cm))
    )

    // Subtle sapphire crystal sitting flush over dial
    crystalBatch.add(
      new THREE.CylinderGeometry(caseRadius * 0.78, caseRadius * 0.78, 0.04 * cm, 28),
      makeBasis(fitL.across, fitL.dorsal, fitL.axis, caseBase.clone().addScaledVector(fitL.dorsal, caseHeight * 0.54))
    )

    // Knurled winding crown + twin crown guards on the hand side (+axis)
    const crownPos = caseBase.clone().addScaledVector(fitL.axis, caseRadius * 1.06)
    accentBatch.add(
      new THREE.CylinderGeometry(0.26 * cm, 0.26 * cm, 0.34 * cm, 12),
      makeBasis(fitL.across, fitL.axis, fitL.dorsal, crownPos)
    )
    for (const sA of [-1, 1]) {
      const guardPos = caseBase.clone()
        .addScaledVector(fitL.axis, caseRadius * 0.98)
        .addScaledVector(fitL.across, sA * 0.34 * cm)
      const guard = new THREE.SphereGeometry(0.18 * cm, 8, 6)
      guard.scale(0.85, 1.4, 0.85)
      metalBatch.add(guard, makeBasis(fitL.across, fitL.axis, fitL.dorsal, guardPos))
    }

    const groupL = new THREE.Group()
    groupL.name = 'avatar-bling-watch-L'
    const addM = (batch: GeomBatch, mat: THREE.MeshStandardMaterial, name: string, renderOrder = 3) => {
      const g = batch.build()
      if (!g) return
      disposables.push(g)
      const mesh = new THREE.Mesh(g, mat)
      mesh.name = name
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.renderOrder = renderOrder
      groupL.add(mesh)
    }
    addM(metalBatch, materials.primaryMetal, 'avatar-bling-watch-case')
    addM(accentBatch, materials.accentMetal, 'avatar-bling-watch-bezel')
    addM(diamondBatch, materials.diamond, 'avatar-bling-watch-diamonds')
    addM(dialBatch, materials.watchDial, 'avatar-bling-watch-dial')
    addM(crystalBatch, materials.watchCrystal, 'avatar-bling-watch-crystal', 4)
    leftArm.add(groupL)
    created.push(groupL)
  }

  // ---- Right Wrist: Tightly-Interlocked Flat-Beveled Miami Cuban Bracelet ----
  const rightArm = bones.get('LowerArmR')
  const fitR = measureRocketboxWrist(bodyMesh, bones, 'R')
  if (rightArm && fitR) {
    const metalBatch = new GeomBatch()
    const diamondBatch = new GeomBatch()
    const onyxBatch = new GeomBatch()
    const cm = fitR.length / 28.4
    const t = fitR.length * 0.965
    const grow = 1.04
    const bandCentre = fitR.axis.clone().multiplyScalar(t)
      .addScaledVector(fitR.across, fitR.centerAcross)
      .addScaledVector(fitR.dorsal, fitR.centerDorsal)

    const linkScale = 0.78 * cm // ~9.5mm sleek heavy Miami Cuban bracelet
    const circum = Math.PI * (3 * (fitR.halfAcross + fitR.halfDorsal) - Math.sqrt((3 * fitR.halfAcross + fitR.halfDorsal) * (fitR.halfAcross + 3 * fitR.halfDorsal))) * grow
    const count = THREE.MathUtils.clamp(Math.round(circum / (linkScale * 0.62)), 32, 48)

    for (let i = 0; i < count; i += 1) {
      const ang = (i / count) * Math.PI * 2
      const pos = bandCentre.clone()
        .addScaledVector(fitR.across, Math.cos(ang) * fitR.halfAcross * grow)
        .addScaledVector(fitR.dorsal, Math.sin(ang) * fitR.halfDorsal * grow)
      const out = fitR.across.clone().multiplyScalar(Math.cos(ang) / fitR.halfAcross)
        .addScaledVector(fitR.dorsal, Math.sin(ang) / fitR.halfDorsal).normalize()
      const tang = new THREE.Vector3().crossVectors(fitR.axis, out).normalize()
      const basisM = makeBasis(tang, fitR.axis, out, new THREE.Vector3())
      const q = new THREE.Quaternion().setFromRotationMatrix(basisM)
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(fitR.axis, 0.34))
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(tang, ((i & 1) === 0 ? 1 : -1) * 0.22))
      metalBatch.addClone(linkTemplate, makeTRS(pos, q, new THREE.Vector3().setScalar(linkScale)))

      // Subtle flush micro-pavé diamonds on the flat outer face of each Cuban link
      for (const sgn of [-0.24, 0.24]) {
        const dp = pos.clone()
          .addScaledVector(tang, sgn * linkScale)
          .addScaledVector(out, linkScale * 0.24)
        diamondBatch.addClone(diamondTemplate, makeTRS(dp, q, new THREE.Vector3().setScalar(linkScale * 0.12)))
      }
    }

    const groupR = new THREE.Group()
    groupR.name = 'avatar-bling-bracelet-R'
    const gM = metalBatch.build()
    if (gM) {
      disposables.push(gM)
      const mesh = new THREE.Mesh(gM, materials.primaryMetal)
      mesh.name = 'avatar-bling-bracelet-metal'
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.renderOrder = 3
      groupR.add(mesh)
    }
    const gD = diamondBatch.build()
    if (gD) {
      disposables.push(gD)
      const mesh = new THREE.Mesh(gD, materials.diamond)
      mesh.name = 'avatar-bling-bracelet-diamonds'
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.renderOrder = 3
      groupR.add(mesh)
    }
    rightArm.add(groupR)
    created.push(groupR)
  }

  return created
}

function buildFingerRings(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  materials: {
    primaryMetal: THREE.MeshStandardMaterial
    accentMetal: THREE.MeshStandardMaterial
    diamond: THREE.MeshStandardMaterial
    onyx: THREE.MeshStandardMaterial
  },
  diamondTemplate: THREE.BufferGeometry,
  disposables: Array<{ dispose(): void }>
): THREE.Group[] {
  const bodyMesh = findSkinnedMeshByName(avatarRoot, /^body$/i)
  if (!bodyMesh) return []

  const skeleton = bodyMesh.skeleton
  const created: THREE.Group[] = []

  // Tasteful balanced luxury signet rings (Ring & Pinky left, Index & Pinky right)
  const ringSpecs: Array<{ boneName: string; childName: string; accent: boolean }> = [
    { boneName: 'Ring2L', childName: 'Ring3L', accent: false },
    { boneName: 'Pinky2L', childName: 'Pinky3L', accent: true },
    { boneName: 'Index2R', childName: 'Index3R', accent: false },
    { boneName: 'Pinky2R', childName: 'Pinky3R', accent: true },
  ]

  for (const spec of ringSpecs) {
    const fBone = bones.get(spec.boneName)
    const cBone = bones.get(spec.childName)
    if (!fBone || !cBone) continue
    const fIdx = skeleton.bones.indexOf(fBone)
    const cIdx = skeleton.bones.indexOf(cBone)
    if (fIdx < 0 || cIdx < 0) continue

    const childLocal = bindLocalOrigin(skeleton, fBone, cBone)
    const fLen = childLocal.length()
    if (fLen < 1e-8) continue
    const axis = childLocal.clone().divideScalar(fLen)

    const pts = collectMeshVerticesInBone(bodyMesh, fBone, new Set([fIdx]), 0.35)
    const slice = pts.filter(p => {
      const t = p.dot(axis)
      return t > fLen * 0.22 && t < fLen * 0.70
    })
    let minX = -fLen * 0.26, maxX = fLen * 0.26
    let minZ = -fLen * 0.26, maxZ = fLen * 0.26
    if (slice.length >= 6) {
      minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity
      for (const p of slice) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
        minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z)
      }
    }
    const cx = (minX + maxX) * 0.5
    const cz = (minZ + maxZ) * 0.5
    const rx = Math.max((maxX - minX) * 0.5, fLen * 0.22) * 1.07
    const rz = Math.max((maxZ - minZ) * 0.5, fLen * 0.22) * 1.07
    const yPos = fLen * 0.44
    const bandWidth = fLen * 0.22

    const metalBatch = new GeomBatch()
    const diamondBatch = new GeomBatch()
    const onyxBatch = new GeomBatch()

    // Smooth comfort-fit tapered ring band (wider toward dorsal signet, sleeker underneath)
    const ringBand = new THREE.TorusGeometry(1, 0.22, 10, 22)
    ringBand.rotateX(Math.PI / 2)
    ringBand.scale(rx, bandWidth * 1.05, rz)
    ringBand.translate(cx, yPos, cz)
    metalBatch.add(ringBand)

    // Sleek beveled octagonal/cushion signet bezel seated low & flush on top (+Z) of the band
    const topPos = new THREE.Vector3(cx, yPos, cz + rz + bandWidth * 0.12)
    const signetW = rx * 1.06
    const signetH = bandWidth * 1.12
    const signetDepth = bandWidth * 0.30
    const signetShape = createCushionOctagonShape(signetW, signetH, Math.min(signetW, signetH) * 0.28)
    const signetGeo = new THREE.ExtrudeGeometry(signetShape, {
      depth: signetDepth,
      bevelEnabled: true,
      bevelThickness: signetDepth * 0.32,
      bevelSize: signetW * 0.06,
      bevelSegments: 2,
    })
    signetGeo.translate(topPos.x, topPos.y, topPos.z - signetDepth * 0.5)
    metalBatch.add(signetGeo)

    // Satin dark onyx inset table cleanly proud of signetGeo's front face (+0.82*depth) so the solitaire pops!
    const onyxShape = createCushionOctagonShape(signetW * 0.72, signetH * 0.72, Math.min(signetW, signetH) * 0.20)
    const onyxGeo = new THREE.ExtrudeGeometry(onyxShape, {
      depth: signetDepth * 0.14,
      bevelEnabled: false,
    })
    onyxGeo.translate(topPos.x, topPos.y, topPos.z + signetDepth * 0.80)
    onyxBatch.add(onyxGeo)

    // Crisp single flush solitaire diamond set in the dark onyx signet face
    const dCenter = topPos.clone().add(new THREE.Vector3(0, 0, signetDepth * 0.96))
    const q = new THREE.Quaternion()
    diamondBatch.addClone(diamondTemplate, makeTRS(dCenter, q, new THREE.Vector3().setScalar(signetW * 0.21)))

    const ringGroup = new THREE.Group()
    ringGroup.name = `avatar-bling-ring-${spec.boneName}`
    const gM = metalBatch.build()
    if (gM) {
      disposables.push(gM)
      const mesh = new THREE.Mesh(gM, spec.accent ? materials.accentMetal : materials.primaryMetal)
      mesh.name = `avatar-bling-ring-${spec.boneName}-metal`
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.renderOrder = 3
      ringGroup.add(mesh)
    }
    const gD = diamondBatch.build()
    if (gD) {
      disposables.push(gD)
      const mesh = new THREE.Mesh(gD, materials.diamond)
      mesh.name = `avatar-bling-ring-${spec.boneName}-diamonds`
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.renderOrder = 3
      ringGroup.add(mesh)
    }

    const gO = onyxBatch.build()
    if (gO) {
      disposables.push(gO)
      const mesh = new THREE.Mesh(gO, materials.onyx)
      mesh.name = `avatar-bling-ring-${spec.boneName}-onyx`
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.renderOrder = 3
      ringGroup.add(mesh)
    }

    fBone.add(ringGroup)
    created.push(ringGroup)
  }

  return created
}

// ---------------------------------------------------------------------------
// Public API

export function createAvatarBling(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  personId: string | null | undefined
): AvatarBling | null {
  if (!isBlingPersonId(personId)) return null

  const palette = BLING_PALETTES[personId]
  avatarRoot.updateMatrixWorld(true)

  const disposables: Array<{ dispose(): void }> = []

  // Physically grounded luxury PBR materials — ZERO emissive on metals & satin roughness so UnrealBloomPass NEVER blows out!
  const primaryMetal = new THREE.MeshStandardMaterial({
    name: `bling-metal-primary-${personId}`,
    color: palette.primaryMetal,
    metalness: 0.87,
    roughness: palette.primaryRoughness,
    emissive: '#000000',
    emissiveIntensity: 0,
    envMapIntensity: 0.72,
  })

  const accentMetal = new THREE.MeshStandardMaterial({
    name: `bling-metal-accent-${personId}`,
    color: palette.accentMetal,
    metalness: 0.88,
    roughness: palette.accentRoughness,
    emissive: '#000000',
    emissiveIntensity: 0,
    envMapIntensity: 0.72,
  })

  const diamond = new THREE.MeshStandardMaterial({
    name: `bling-diamond-${personId}`,
    color: '#d0ddf0',
    metalness: 0.32,
    roughness: 0.22,
    emissive: palette.diamondEmissive,
    emissiveIntensity: palette.diamondEmissiveBase,
    envMapIntensity: 0.76,
  })

  const onyx = new THREE.MeshStandardMaterial({
    name: `bling-onyx-${personId}`,
    color: palette.onyxColor,
    metalness: 0.06,
    roughness: 0.58,
    emissive: '#000000',
    emissiveIntensity: 0,
    envMapIntensity: 0.32,
  })

  const glassesFrame = new THREE.MeshStandardMaterial({
    name: `bling-glasses-frame-${personId}`,
    color: palette.glassesFrame,
    metalness: 0.87,
    roughness: 0.30,
    emissive: '#000000',
    emissiveIntensity: 0,
    envMapIntensity: 0.76,
  })

  const hornTex = palette.glassesKind === 'cartierBuff' ? createBuffaloHornTexture() : null
  if (hornTex) disposables.push(hornTex)

  const glassesTemple = new THREE.MeshStandardMaterial({
    name: `bling-glasses-temple-${personId}`,
    color: hornTex ? '#ffffff' : palette.glassesTemple,
    map: hornTex,
    metalness: palette.glassesKind === 'cartierBuff' ? 0.04 : 0.08,
    roughness: palette.glassesKind === 'cartierBuff' ? 0.30 : 0.22,
    envMapIntensity: 0.68,
  })

  const glassesLens = new THREE.MeshStandardMaterial({
    name: `bling-glasses-lens-${personId}`,
    color: palette.glassesLens,
    metalness: 0.12,
    // (Round 12: 0.08 focused a lamp into a pin-point highlight that the bloom blew into a white flare
    // across the lens at some angles. A touch rougher keeps the sheen without the glare.)
    roughness: 0.2,
    transparent: true,
    opacity: palette.glassesLensOpacity,
    depthWrite: false,
    side: THREE.DoubleSide,
    envMapIntensity: 0.90,
  })

  const watchDial = new THREE.MeshStandardMaterial({
    name: `bling-watch-dial-${personId}`,
    color: palette.watchDial,
    metalness: 0.22,
    roughness: 0.42,
    envMapIntensity: 0.55,
  })

  const watchCrystal = new THREE.MeshStandardMaterial({
    name: `bling-watch-crystal-${personId}`,
    color: '#dce8f5',
    metalness: 0.10,
    roughness: 0.06,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
    envMapIntensity: 0.85,
  })

  const allMaterials: THREE.Material[] = [
    primaryMetal,
    accentMetal,
    diamond,
    onyx,
    glassesFrame,
    glassesTemple,
    glassesLens,
    watchDial,
    watchCrystal,
  ]
  disposables.push(...allMaterials)

  const linkTemplate = createCubanLinkTemplate()
  const diamondTemplate = createDiamondTemplate()

  const groups: THREE.Group[] = []

  const chestGroup = buildChestChains(
    avatarRoot,
    bones,
    palette,
    { primaryMetal, accentMetal, diamond, onyx },
    linkTemplate,
    diamondTemplate,
    disposables
  )
  if (chestGroup) groups.push(chestGroup)

  const headBuilt = buildHeadBling(
    avatarRoot,
    bones,
    palette,
    {
      primaryMetal,
      diamond,
      glassesFrame,
      glassesTemple,
      glassesLens,
    },
    diamondTemplate,
    disposables
  )
  if (headBuilt) groups.push(headBuilt.headGroup)

  const wristGroups = buildWristWatchAndBracelet(
    avatarRoot,
    bones,
    { primaryMetal, accentMetal, diamond, watchDial, watchCrystal },
    linkTemplate,
    diamondTemplate,
    disposables
  )
  groups.push(...wristGroups)

  const ringGroups = buildFingerRings(
    avatarRoot,
    bones,
    { primaryMetal, accentMetal, diamond, onyx },
    diamondTemplate,
    disposables
  )
  groups.push(...ringGroups)

  linkTemplate.dispose()
  diamondTemplate.dispose()

  const primaryGroup = chestGroup ?? headBuilt?.headGroup ?? groups[0] ?? new THREE.Group()
  const hatSet: AvatarAccessorySet = {
    groups: [],
    materials: [],
  }

  return {
    personId,
    group: primaryGroup,
    groups,
    hatSet,
    lowerGrill: headBuilt?.lowerGrill ?? null,
    lowerGrillBaseY: headBuilt?.lowerGrillBaseY ?? 0,
    lowerGrillJawDrop: headBuilt?.lowerGrillJawDrop ?? 0,
    diamondMaterials: [diamond],
    materials: allMaterials,
    disposables,
    sparklePhase: personId === 'male-adult-12' ? 0.7 : 2.4,
    pendant: (chestGroup?.userData.pendantSwing as PendantSwing | undefined) ?? null,
  }
}

/**
 * Updates the articulated lower grill to track the live AK_25_JawOpen morph
 * weight 1:1 and adds a restrained diamond specular glint under the table lamps.
 * Allocation-free per frame.
 */
export function updateAvatarBling(
  bling: AvatarBling | null,
  jawOpenWeight: number,
  time: number,
  reducedMotion = false
): void {
  if (!bling) return
  if (bling.lowerGrill) {
    const jaw = jawOpenWeight < 0 ? 0 : jawOpenWeight > 1 ? 1 : jawOpenWeight
    bling.lowerGrill.position.y = bling.lowerGrillBaseY - jaw * bling.lowerGrillJawDrop
  }
  const base = BLING_PALETTES[bling.personId].diamondEmissiveBase
  const wave = Math.max(0, Math.sin(time * 3.0 + bling.sparklePhase))
  const glint = base + 0.025 * wave * wave * wave
  for (let i = 0; i < bling.diamondMaterials.length; i += 1) {
    bling.diamondMaterials[i]!.emissiveIntensity = glint
  }
  if (bling.pendant) {
    if (reducedMotion) {
      // Reduced motion: the pendant lies still on the chest.
      const swing = bling.pendant
      if (swing.primed || swing.out !== 0 || swing.side !== 0) {
        swing.pivot.quaternion.identity()
        swing.out = 0
        swing.outV = 0
        swing.side = 0
        swing.sideV = 0
        swing.primed = false
      }
    } else {
      updatePendantSwing(bling.pendant, time)
    }
  }
}

const swingPos = new THREE.Vector3()
const swingVel = new THREE.Vector3()
const swingAcc = new THREE.Vector3()
const swingDown = new THREE.Vector3()
const swingQuat = new THREE.Quaternion()
const swingInv = new THREE.Quaternion()
const swingRoll = new THREE.Quaternion()
const swingUp = new THREE.Vector3()

/**
 * Round 12: the pendant hangs from its bail. Leaning in lets it fall a little off the chest, a
 * lurch or a punch makes it swing and settle; it never swings into the chest. Small and cheap:
 * two damped angles driven by gravity and the hinge's own acceleration.
 */
function updatePendantSwing(swing: PendantSwing, time: number) {
  const parent = swing.pivot.parent
  if (!parent) return
  const dt = Math.min(0.05, time - swing.lastTime)
  swing.lastTime = time
  swing.pivot.getWorldPosition(swingPos)
  if (!swing.primed || dt <= 0) {
    swing.lastPos.copy(swingPos)
    swing.lastVel.set(0, 0, 0)
    swing.primed = dt > 0 || swing.primed
    return
  }
  swingVel.copy(swingPos).sub(swing.lastPos).divideScalar(dt)
  swingAcc.copy(swingVel).sub(swing.lastVel).divideScalar(dt)
  swing.lastPos.copy(swingPos)
  swing.lastVel.copy(swingVel)
  // World down and the hinge acceleration, in the chest group's own space.
  parent.getWorldQuaternion(swingInv).invert()
  swingDown.set(0, -1, 0).applyQuaternion(swingInv)
  swingAcc.applyQuaternion(swingInv)
  // The model is in metres scaled by the avatar root: normalise the acceleration to gravity units.
  const scale = parent.matrixWorld.getMaxScaleOnAxis() || 1
  const hang = Math.max(0.2, -swingDown.dot(swingUp.crossVectors(swing.forward, swing.right)))
  const outGoal = Math.max(0, Math.atan2(swingDown.dot(swing.forward), hang))
  const sideGoal = Math.atan2(swingDown.dot(swing.right), hang)
  const accOut = THREE.MathUtils.clamp(swingAcc.dot(swing.forward) / (9.8 * scale), -3, 3)
  const accSide = THREE.MathUtils.clamp(swingAcc.dot(swing.right) / (9.8 * scale), -3, 3)
  const stiffness = 55
  const damping = 7
  swing.outV += (stiffness * (outGoal - swing.out) - damping * swing.outV - 14 * accOut) * dt
  swing.sideV += (stiffness * (sideGoal - swing.side) - damping * swing.sideV - 14 * accSide) * dt
  swing.out += swing.outV * dt
  swing.side += swing.sideV * dt
  // The chest stops it: it can lift off, never sink in.
  if (swing.out < 0) {
    swing.out = 0
    if (swing.outV < 0) swing.outV *= -0.25
  }
  if (swing.out > 0.45) {
    swing.out = 0.45
    swing.outV = Math.min(0, swing.outV)
  }
  swing.side = THREE.MathUtils.clamp(swing.side, -0.22, 0.22)
  swingQuat.setFromAxisAngle(swing.right, -swing.out)
  swingRoll.setFromAxisAngle(swing.forward, swing.side)
  swing.pivot.quaternion.copy(swingQuat).multiply(swingRoll)
}

export function disposeAvatarBling(bling: AvatarBling | null): void {
  if (!bling) return
  for (const group of bling.groups) group.removeFromParent()
  for (const resource of bling.disposables) resource.dispose()
}
