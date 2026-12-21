import * as THREE from 'three'
import { markFarDetail } from './drawBudget'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { AvatarAccessorySet } from './avatarCustomization'
import { createJewelrySwing, isJewelrySwingAtRest, restJewelrySwing, updateJewelrySwing, type JewelrySwing } from './jewelrySwing'
import { secondaryClock, secondaryMeter, secondaryMotionEnabled, secondaryMotionGain, type SwingTuning } from './secondarySpring'

/**
 * Loud 3D jewelry for the Rocketbox realistic avatars (`male-adult-04`, `male-adult-12`,
 * `male-adult-18` and `business-male-05`): "rappers playing poker". Every piece is measured from the
 * avatar's live SkinnedMesh bind geometry in bone-local space, so scales
 * (including the 100x CharacterArmature scale) and surface offsets are exact.
 *
 * Per avatar:
 *  - a stack of heavy Cuban link and tennis chains with a big iced pendant (Chest)
 *  - dental-arch grillz: upper + jaw-tracking lower (Head)
 *  - solitaire ear studs, designer shades (Head)
 *  - an iced watch (LowerArmL), a Cuban or tennis bracelet (LowerArmR), signet rings
 *
 * The look (metal, pendant, chain stack, watch) comes from the player's seed, so
 * two players on the same body do not match (`getBlingLook`).
 *
 * Shine, in three cheap layers:
 *  - polished metal reflecting a small studio environment of its own (`getJewelryEnvMap`)
 *  - faceted stones whose reflections turn slowly
 *  - a handful of tiny star glints per piece that flash for a moment and go out
 *    (`GLINT_*`; one shared shader)
 *
 * Draw calls: the pieces are modelled one by one (per bone, per material), then
 * `consolidateBling` bakes a player's whole set into a handful of rigidly skinned meshes:
 * metal, stones, temple arms, glass and one Points object for every glint. Each vertex rides
 * exactly one mount (the group on its bone, the pendant hinge, the lower grill), so the
 * picture is the same and a player costs about 6 jewelry draws instead of about 35.
 */

export type BlingPersonId = 'male-adult-04' | 'male-adult-12' | 'male-adult-18' | 'business-male-05'

/**
 * How finely the pieces are modelled. `seated` (the default) is for the table: every player is
 * seen from a seat at least a metre away, where a chain link is a few pixels and a glasses rim
 * a pixel or two wide. There a round needs fewer sides and a link no eye: same picture, about
 * half the triangles. `full` keeps every segment, for close-ups.
 */
export type BlingDetail = 'full' | 'seated'

/** The detail of the set being built (createAvatarBling sets it for the length of one build). */
let buildDetail: BlingDetail = 'seated'

/** A segment count: `full` when building at full detail, else `seated`. */
function lod(full: number, seated: number): number {
  return buildDetail === 'full' ? full : seated
}

const BLING_PERSON_IDS: ReadonlySet<string> = new Set<BlingPersonId>([
  'male-adult-04',
  'male-adult-12',
  'male-adult-18',
  'business-male-05',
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

export type BlingMetalTone = 'gold' | 'ice' | 'rose'
export type BlingPendantKind = 'spade' | 'crownChip' | 'dollar' | 'diamondSuit'
/**
 * `single`: one Cuban with the pendant. `cubanTennis`: a collar Cuban and the pendant on a row of
 * stones. `doubleCuban`: a collar Cuban and a longer one with the pendant. All polished metal: at
 * the table a link is three pixels wide, so stones on the links only ever read as flicker.
 */
export type BlingChainLayout = 'single' | 'doubleCuban' | 'cubanTennis'

/** What one player wears. */
export interface BlingLook {
  /** Main metal: yellow gold, white gold ("ice") or rose gold. The accent metal is the opposite. */
  tone: BlingMetalTone
  pendant: BlingPendantKind
  chains: BlingChainLayout
  /** Watch dial colour. `icedDial` paves the dial with stones as well. */
  watchDial: string
  icedDial: boolean
  /** A ring of small stones round each ear stud. */
  studHalo: boolean
  /** Bigger stones on the grill. */
  icedGrill: boolean
  /** A Cuban link bracelet, or one row of stones. */
  bracelet: 'cuban' | 'tennis'
  /** Shades. Fewer than half wear them: the eyes and brows do the acting. */
  shades: boolean
  /** A grill on the teeth: a few players only (on everyone it was a white speck in each mouth). */
  grill: boolean
  /** Signet rings worn, 0 to 2. */
  rings: 0 | 1 | 2
  /** Start phase of this player's sparkle, so the table never flashes in step. */
  sparklePhase: number
}

const TONE_CYCLE: readonly BlingMetalTone[] = ['gold', 'ice', 'gold', 'gold', 'rose', 'gold']
const PENDANT_CYCLE: readonly BlingPendantKind[] = ['spade', 'crownChip', 'dollar', 'diamondSuit']
const CHAIN_CYCLE: readonly BlingChainLayout[] = ['single', 'cubanTennis', 'single', 'doubleCuban']
/** Black, emerald, navy, oxblood. */
const DIAL_CYCLE: readonly string[] = ['#090c12', '#0b3a29', '#0e2750', '#3b0f16']

/** With no seed each body keeps one fixed look. */
const PERSON_DEFAULT_LOOKS: Record<BlingPersonId, BlingLook> = {
  'male-adult-12': {
    tone: 'gold',
    pendant: 'spade',
    chains: 'doubleCuban',
    watchDial: DIAL_CYCLE[0]!,
    icedDial: false,
    studHalo: false,
    icedGrill: false,
    bracelet: 'cuban',
    shades: true,
    grill: true,
    rings: 2,
    sparklePhase: 0.7,
  },
  'male-adult-04': {
    tone: 'ice',
    pendant: 'crownChip',
    chains: 'cubanTennis',
    watchDial: DIAL_CYCLE[2]!,
    icedDial: true,
    studHalo: true,
    icedGrill: true,
    bracelet: 'tennis',
    shades: true,
    grill: false,
    rings: 1,
    sparklePhase: 2.4,
  },
  // Hood up, all ice: a diamond pendant on one chain.
  'male-adult-18': {
    tone: 'ice',
    pendant: 'diamondSuit',
    chains: 'single',
    watchDial: DIAL_CYCLE[0]!,
    icedDial: true,
    studHalo: false,
    icedGrill: true,
    bracelet: 'cuban',
    shades: true,
    grill: true,
    rings: 1,
    sparklePhase: 4.1,
  },
  // Black jacket, white tee, rose gold.
  'business-male-05': {
    tone: 'rose',
    pendant: 'dollar',
    chains: 'doubleCuban',
    watchDial: DIAL_CYCLE[3]!,
    icedDial: false,
    studHalo: true,
    icedGrill: false,
    bracelet: 'tennis',
    shades: false,
    grill: false,
    rings: 1,
    sparklePhase: 5.3,
  },
}

function hashVariant(text: string): number {
  // FNV-1a, then a mix so short seeds ("1", "2") still spread over every bit.
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 16
  h = Math.imul(h, 2246822507)
  h ^= h >>> 13
  h = Math.imul(h, 3266489909)
  h ^= h >>> 16
  return h >>> 0
}

/**
 * The jewelry a player wears. `variant` is the player's seed (their id): the same seed always
 * gives the same look, on every screen. With no seed the body's own default look is used.
 */
export function getBlingLook(personId: BlingPersonId, variant?: string | number | null): BlingLook {
  if (variant === null || variant === undefined || variant === '') return PERSON_DEFAULT_LOOKS[personId]
  const n = hashVariant(`${personId}:${variant}`)
  const tone = TONE_CYCLE[n % TONE_CYCLE.length]!
  // (A second roll for the later fields: the first one's bits are spent.)
  const m = hashVariant(`${variant}:${personId}:wear`)
  return {
    tone,
    pendant: PENDANT_CYCLE[(n >>> 5) % PENDANT_CYCLE.length]!,
    chains: CHAIN_CYCLE[(n >>> 9) % CHAIN_CYCLE.length]!,
    watchDial: DIAL_CYCLE[(n >>> 13) % DIAL_CYCLE.length]!,
    icedDial: ((n >>> 16) % 3) === 0,
    studHalo: ((n >>> 19) & 1) === 1,
    icedGrill: tone === 'ice' || ((n >>> 20) & 1) === 1,
    bracelet: ((n >>> 22) % 3) === 0 ? 'tennis' : 'cuban',
    shades: m % 100 < 42,
    grill: (m >>> 8) % 100 < 25,
    rings: ((m >>> 16) % 3) as 0 | 1 | 2,
    sparklePhase: ((n >>> 8) % 628) / 100,
  }
}

export interface AvatarBling {
  personId: BlingPersonId
  /** What this player wears (from their seed). */
  look: BlingLook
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
  /** Stone materials: their reflections turn slowly in updateAvatarBling. */
  diamondMaterials: THREE.MeshStandardMaterial[]
  /** All lit materials owned by this bling rig (for fold tinting and disposal). */
  materials: THREE.Material[]
  /** The star glints' material (this rig's own uniforms, the shared program). */
  glintMaterial: THREE.ShaderMaterial
  /** The rig's glints: one Points object for the whole set. */
  glints: THREE.Points[]
  /** The merged meshes the set is drawn by (metal, stones, temple arms, glass). */
  meshes: THREE.SkinnedMesh[]
  /** Every modelled piece that went into the merged meshes. */
  parts: BlingPart[]
  /** The mounts the merged meshes are skinned to (its bone texture is this rig's own). */
  skeleton: THREE.Skeleton | null
  /** Every GPU resource (geometries, textures, materials) owned by this bling rig. */
  disposables: Array<{ dispose(): void }>
  sparklePhase: number
  /** Pendant hinge (Round 12): swings a little off the chest with the body's motion. It hangs from the last chain. */
  pendant: JewelrySwing | null
  /** (Secondary motion) Each chain's hinge at the back of the neck: the chains lag the torso. */
  chains: JewelrySwing[]
}

/** One chain of the stack while it is modelled: its own batches and where it hangs from. */
interface ChainBuild {
  primary: GeomBatch
  accent: GeomBatch
  diamonds: GeomBatch
  glints: GlintBatch
  /** The back of the loop, where it hangs over the neck (chest group space). */
  hinge: THREE.Vector3
  /** Its lowest point at the front (chest group space): the weight it swings by. */
  lowest: THREE.Vector3
  /** How far it drapes down the chest. */
  drop: number
}

/**
 * (Secondary motion) How the chains swing. A collar chain lies snug and barely moves; the long one
 * carrying the pendant swings slower and further. Tuned against `drop` (chest units, u ~ 28 cm).
 * Reach: the length a change of the torso's speed is divided by (the real drop would be a free
 * pendulum; these are a few times longer, so it reads as heavy gold lying on a chest, not a rope).
 */
function getChainTuning(drop: number, u: number): SwingTuning {
  const long = THREE.MathUtils.clamp((drop / u - 0.15) / 0.32, 0, 1)
  return {
    omega: THREE.MathUtils.lerp(12, 8, long),
    zeta: THREE.MathUtils.lerp(0.5, 0.34, long),
    outMax: THREE.MathUtils.lerp(0.04, 0.12, long),
    outMin: 0,
    sideMax: THREE.MathUtils.lerp(0.02, 0.045, long),
    bounce: 0.2,
    hang: 0.7,
    hangDeadZone: 0.12,
  }
}

function getChainReach(drop: number, u: number): number {
  const long = THREE.MathUtils.clamp((drop / u - 0.15) / 0.32, 0, 1)
  return u * THREE.MathUtils.lerp(4.2, 2.4, long)
}

/** The pendant (Round 12 numbers, now on the exact spring): stiffness 55, damping 7, 14 g^-1 throw. */
const PENDANT_SWING_TUNING: SwingTuning = {
  omega: Math.sqrt(55),
  zeta: 7 / (2 * Math.sqrt(55)),
  outMax: 0.45,
  outMin: 0,
  sideMax: 0.22,
  bounce: 0.25,
  hang: 1,
  hangDeadZone: 0,
}
/** About 0.7 m (14 g^-1 of throw per unit of the support's change of speed), in chest units. */
const PENDANT_REACH_UNITS = 2.5

interface BlingPalette {
  look: BlingLook
  primaryMetal: string
  primaryRoughness: number
  accentMetal: string
  accentRoughness: number
  /** The white metal stones are set in (whichever of the two metals is white). */
  whiteIsPrimary: boolean
  onyxColor: string
  glassesFrame: string
  glassesTemple: string
  glassesLens: string
  glassesLensOpacity: number
  watchDial: string
  pendantKind: BlingPendantKind
  glassesKind: 'cartierBuff' | 'navigatorShades'
  /** The body wears its hood up: the ears are under cloth, so no ear studs. */
  hoodUp?: boolean
}

/** Polished yellow gold: bright and saturated, not the brown of a dim reflection. */
export const BLING_YELLOW_GOLD = '#ffc640'
/** Platinum: a real grey metal, so its highlights stand out instead of the whole chain going white. */
export const BLING_WHITE_GOLD = '#c4cad3'
export const BLING_ROSE_GOLD = '#f2a983'
/**
 * Polished, but not a mirror. Across the table a link is a few pixels: a sharper reflection puts a
 * white pixel next to a black one and the chain crawls; this keeps a soft band along the curve.
 */
export const BLING_METAL_ROUGHNESS = 0.28

const TONE_METALS: Record<BlingMetalTone, { primary: string; accent: string }> = {
  gold: { primary: BLING_YELLOW_GOLD, accent: BLING_WHITE_GOLD },
  ice: { primary: BLING_WHITE_GOLD, accent: BLING_YELLOW_GOLD },
  rose: { primary: BLING_ROSE_GOLD, accent: BLING_WHITE_GOLD },
}

const PERSON_GLASSES: Record<BlingPersonId, Pick<BlingPalette, 'glassesTemple' | 'glassesLens' | 'glassesLensOpacity' | 'glassesKind' | 'onyxColor' | 'hoodUp'>> = {
  // Rimless Cartier Buffs with horn temples.
  'male-adult-12': {
    onyxColor: '#0b0d12',
    glassesTemple: '#ded3be',
    glassesLens: '#483219',
    glassesLensOpacity: 0.46,
    glassesKind: 'cartierBuff',
  },
  // Dark navigators.
  'male-adult-04': {
    onyxColor: '#0b0e15',
    glassesTemple: '#14161c',
    glassesLens: '#12161e',
    glassesLensOpacity: 0.64,
    glassesKind: 'navigatorShades',
  },
  // Blacked-out navigators under the hood.
  'male-adult-18': {
    onyxColor: '#0a0c12',
    glassesTemple: '#101216',
    glassesLens: '#0b0d12',
    glassesLensOpacity: 0.8,
    glassesKind: 'navigatorShades',
    hoodUp: true,
  },
  // Rimless Buffs, dark horn temples, rose-brown lens.
  'business-male-05': {
    onyxColor: '#0b0d12',
    glassesTemple: '#3a2a20',
    glassesLens: '#4a2a22',
    glassesLensOpacity: 0.52,
    glassesKind: 'cartierBuff',
  },
}

function resolvePalette(personId: BlingPersonId, look: BlingLook): BlingPalette {
  const metals = TONE_METALS[look.tone]
  return {
    look,
    primaryMetal: metals.primary,
    primaryRoughness: BLING_METAL_ROUGHNESS,
    accentMetal: metals.accent,
    accentRoughness: BLING_METAL_ROUGHNESS,
    whiteIsPrimary: look.tone === 'ice',
    glassesFrame: metals.primary,
    watchDial: look.watchDial,
    pendantKind: look.pendant,
    ...PERSON_GLASSES[personId],
  }
}

/** A small seeded random stream (mulberry32). */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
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
 * A small pavé stone: table and crown only (unit girdle radius, table facing +Z). It sits flush
 * in the metal, so the girdle and pavilion would never be seen. 24 triangles.
 */
function createPaveTemplate(): THREE.BufferGeometry {
  const segs = 8
  const rTable = 0.54
  const zTable = 0.36
  const positions: number[] = []
  for (let i = 0; i < segs; i += 1) {
    const a0 = (i / segs) * Math.PI * 2
    const a1 = ((i + 1) / segs) * Math.PI * 2
    const g0 = a0 + Math.PI / segs
    const g1 = a1 + Math.PI / segs
    const t0 = [Math.cos(a0) * rTable, Math.sin(a0) * rTable, zTable]
    const t1 = [Math.cos(a1) * rTable, Math.sin(a1) * rTable, zTable]
    const e0 = [Math.cos(g0), Math.sin(g0), 0]
    const e1 = [Math.cos(g1), Math.sin(g1), 0]
    positions.push(0, 0, zTable, ...t0, ...t1)
    positions.push(...t0, ...e0, ...t1)
    positions.push(...t1, ...e0, ...e1)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.computeVertexNormals()
  return geo
}

/**
 * Flat-beveled Miami Cuban link (unit scale: long along X, wide along Y, the flat diamond-cut
 * face along +Z / -Z). Heavy and solid with a tight eye. About 140 triangles: a chain is a
 * hundred of these, and the old 400-triangle link made the jewelry most of the scene.
 */
function createCubanLinkTemplate(solid = false, detail: BlingDetail = 'full'): THREE.BufferGeometry {
  const outerRx = 0.78
  const outerRy = 0.5
  const innerRx = 0.24
  const innerRy = 0.11

  const makeStadium = (rx: number, ry: number, steps: number): THREE.Vector2[] => {
    const pts: THREE.Vector2[] = []
    // Slightly squared oval (superellipse) for the heavy Cuban profile.
    for (let i = 0; i < steps; i += 1) {
      const a = (i / steps) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      pts.push(new THREE.Vector2(
        Math.sign(c) * Math.pow(Math.abs(c), 0.8) * rx,
        Math.sign(s) * Math.pow(Math.abs(s), 0.8) * ry
      ))
    }
    return pts
  }

  // `solid`: the plain link for the back of the neck (behind the head and collar): no eye, fewer sides.
  // Seated: the eye is a pixel or less across and the next link half covers it: no eye.
  const seated = detail === 'seated'
  // (Fewer outline sides do show: the bevel's highlights move. The eye does not.)
  const shape = new THREE.Shape(makeStadium(outerRx, outerRy, solid ? 8 : 12))
  if (!solid && !seated) shape.holes.push(new THREE.Path(makeStadium(innerRx, innerRy, 6).reverse()))

  const depth = 0.3
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.11,
    bevelSegments: 1,
  })
  geo.translate(0, 0, -depth * 0.5)
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo
  if (nonIndexed !== geo) geo.dispose()
  nonIndexed.computeVertexNormals()
  return nonIndexed
}

/** The little collet a tennis-chain stone sits in (unit: the stone's girdle radius, open end +Z). */
function createTennisCupTemplate(): THREE.BufferGeometry {
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.0, -0.5),
    new THREE.Vector2(0.8, -0.5),
    new THREE.Vector2(1.14, 0.1),
    new THREE.Vector2(0.96, 0.12),
  ]
  const geo = new THREE.LatheGeometry(profile, 8)
  // Lathe turns about Y: stand it up along +Z.
  geo.rotateX(Math.PI / 2)
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo
  if (nonIndexed !== geo) geo.dispose()
  nonIndexed.computeVertexNormals()
  return nonIndexed
}

/**
 * A copy of a stamp without the triangles that face -Z. On a chain that lies on the chest the
 * underside of a link (its back cap and back bevel) only ever faces the body: nobody can see it.
 */
function withoutUnderside(template: THREE.BufferGeometry): THREE.BufferGeometry {
  const position = template.getAttribute('position')
  const normal = template.getAttribute('normal')
  const keptPositions: number[] = []
  const keptNormals: number[] = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const face = new THREE.Vector3()
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i)
    b.fromBufferAttribute(position, i + 1)
    c.fromBufferAttribute(position, i + 2)
    face.copy(c).sub(b).cross(a.sub(b)).normalize()
    if (face.z < -0.3) continue
    for (let k = 0; k < 3; k += 1) {
      keptPositions.push(position.getX(i + k), position.getY(i + k), position.getZ(i + k))
      keptNormals.push(normal.getX(i + k), normal.getY(i + k), normal.getZ(i + k))
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(keptPositions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(keptNormals, 3))
  return geo
}

interface BlingTemplates {
  link: THREE.BufferGeometry
  /** The chest chains' link: `link` without its hidden underside. */
  linkFront: THREE.BufferGeometry
  linkBack: THREE.BufferGeometry
  diamond: THREE.BufferGeometry
  pave: THREE.BufferGeometry
  cup: THREE.BufferGeometry
}

/** `withoutUnderside`, disposing the source. */
function frontOnly(template: THREE.BufferGeometry): THREE.BufferGeometry {
  const front = withoutUnderside(template)
  template.dispose()
  return front
}

const sharedTemplates: Partial<Record<BlingDetail, BlingTemplates>> = {}

/**
 * Stamp geometries for the detail being built, built once and shared by every rig (never drawn
 * themselves, never disposed).
 */
function getBlingTemplates(): BlingTemplates {
  const detail = buildDetail
  let templates = sharedTemplates[detail]
  if (!templates) {
    const link = createCubanLinkTemplate(false, detail)
    templates = {
      link,
      linkFront: withoutUnderside(link),
      // (Seated: the back-of-the-neck links and the tennis collets lose the side that lies on the body.)
      linkBack: detail === 'full' ? createCubanLinkTemplate(true, detail) : frontOnly(createCubanLinkTemplate(true, detail)),
      diamond: createDiamondTemplate(),
      pave: createPaveTemplate(),
      cup: detail === 'full' ? createTennisCupTemplate() : frontOnly(createTennisCupTemplate()),
    }
    sharedTemplates[detail] = templates
  }
  return templates
}

// ---------------------------------------------------------------------------
// Star glints

/**
 * Collects the spots on one piece (one bone group) where a stone may flash. Built into a single
 * small Points object: one draw call, no per-frame work on the CPU.
 */
class GlintBatch {
  private readonly positions: number[] = []
  private readonly dirs: number[] = []
  private readonly seeds: number[] = []

  constructor(private readonly rand: () => number) {}

  /**
   * `dir`: the way the stone faces (a glint only shows from the front). `size`: the star's
   * width in the group's own units. `warm` 0..1: icy white to candle white.
   */
  add(position: THREE.Vector3, dir: THREE.Vector3, size: number, warm = 0.15) {
    this.positions.push(
      position.x + dir.x * size * 0.04,
      position.y + dir.y * size * 0.04,
      position.z + dir.z * size * 0.04
    )
    this.dirs.push(dir.x, dir.y, dir.z)
    this.seeds.push(
      this.rand(),
      GLINT_RATE_MIN + this.rand() * (GLINT_RATE_MAX - GLINT_RATE_MIN),
      size,
      THREE.MathUtils.clamp(warm + (this.rand() - 0.5) * 0.3, 0, 1)
    )
  }

  get count() {
    return this.seeds.length / 4
  }

  build(
    material: THREE.ShaderMaterial,
    name: string,
    parent: THREE.Object3D,
    disposables: Array<{ dispose(): void }>,
    offset?: THREE.Vector3
  ): THREE.Points | null {
    if (this.seeds.length === 0) return null
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('aDir', new THREE.Float32BufferAttribute(this.dirs, 3))
    geometry.setAttribute('aSeed', new THREE.Float32BufferAttribute(this.seeds, 4))
    if (offset) geometry.translate(-offset.x, -offset.y, -offset.z)
    disposables.push(geometry)
    const points = new THREE.Points(geometry, material)
    points.name = name
    points.renderOrder = 5
    points.castShadow = false
    points.receiveShadow = false
    parent.add(points)
    return points
  }
}

// ---------------------------------------------------------------------------
// Pavé fields

function pointInPolygon(x: number, y: number, poly: readonly THREE.Vector2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i]!
    const b = poly[j]!
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function distanceToPolygonEdge(x: number, y: number, poly: readonly THREE.Vector2[]): number {
  let best = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i]!
    const b = poly[j]!
    const ex = b.x - a.x
    const ey = b.y - a.y
    const len = ex * ex + ey * ey
    const t = len > 1e-20 ? THREE.MathUtils.clamp(((x - a.x) * ex + (y - a.y) * ey) / len, 0, 1) : 0
    best = Math.min(best, Math.hypot(x - (a.x + ex * t), y - (a.y + ey * t)))
  }
  return best
}

/**
 * Stone centres packed (honeycomb) inside a flat outline, each at least `inset` from the edge:
 * an "iced out" field. `skip` cuts a hole (a raised centre piece).
 */
function paveInside(
  poly: readonly THREE.Vector2[],
  spacing: number,
  inset: number,
  skip?: readonly THREE.Vector2[]
): THREE.Vector2[] {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const p of poly) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
  }
  const out: THREE.Vector2[] = []
  if (!(spacing > 0) || !Number.isFinite(minX)) return out
  const rowStep = spacing * 0.866
  const cx = (minX + maxX) * 0.5
  let row = 0
  for (let y = minY; y <= maxY; y += rowStep, row += 1) {
    const shift = (row & 1) === 0 ? 0 : spacing * 0.5
    const cols = Math.ceil((maxX - minX) / spacing) + 1
    for (let c = -cols; c <= cols; c += 1) {
      const x = cx + c * spacing + shift
      if (x < minX || x > maxX) continue
      if (!pointInPolygon(x, y, poly)) continue
      if (distanceToPolygonEdge(x, y, poly) < inset) continue
      if (skip && (pointInPolygon(x, y, skip) || distanceToPolygonEdge(x, y, skip) < inset)) continue
      out.push(new THREE.Vector2(x, y))
      if (out.length >= 260) return out
    }
  }
  return out
}

function scalePolygon(poly: readonly THREE.Vector2[], k: number, dy = 0): THREE.Vector2[] {
  return poly.map(p => new THREE.Vector2(p.x * k, p.y * k + dy))
}

let sharedHornTexture: THREE.CanvasTexture | null = null

/** One horn grain for every pair of Buffs at the table (shared, never disposed with a rig). */
function getBuffaloHornTexture(): THREE.CanvasTexture | null {
  sharedHornTexture ??= createBuffaloHornTexture()
  return sharedHornTexture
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

/** Ace-of-Spades outline centred on the origin (`height` tall). */
function createSpadeShape(height: number): THREE.Shape {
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
  return shape
}

/** Extruded 3D Ace-of-Spades silhouette centered around origin, facing +Z. */
function createSpadeGeometry(height: number, depth: number, bevel = 0.08): THREE.BufferGeometry {
  const extrude = new THREE.ExtrudeGeometry(createSpadeShape(height), {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * bevel * 2.2,
    bevelSize: height * bevel * 0.28,
    bevelSegments: 1,
    curveSegments: 8,
  })
  extrude.translate(0, 0, -depth * 0.5)
  return extrude
}

/** The diamond suit: a tall rhombus with slightly hollow sides, centred on the origin. */
function createDiamondSuitShape(height: number): THREE.Shape {
  const h = height * 0.5
  const w = height * 0.37
  const pull = 0.3
  const shape = new THREE.Shape()
  shape.moveTo(0, h)
  shape.quadraticCurveTo(w * pull, h * pull, w, 0)
  shape.quadraticCurveTo(w * pull, -h * pull, 0, -h)
  shape.quadraticCurveTo(-w * pull, -h * pull, -w, 0)
  shape.quadraticCurveTo(-w * pull, h * pull, 0, h)
  return shape
}

/** The S of a dollar sign as a centre line (two arcs), `height` tall over all with stroke `stroke`. */
function createDollarCentreLine(height: number, stroke: number, steps = 30): THREE.Vector2[] {
  const r = (height - stroke) * 0.25
  const pts: THREE.Vector2[] = []
  const half = Math.floor(steps / 2)
  // Upper bowl: from the upper right tip, over the top, round the left, down to the middle.
  for (let i = 0; i <= half; i += 1) {
    const a = THREE.MathUtils.lerp(Math.PI * 0.14, Math.PI * 1.5, i / half)
    pts.push(new THREE.Vector2(Math.cos(a) * r, r + Math.sin(a) * r))
  }
  // Lower bowl: from the middle, round the right, under, up to the lower left tip.
  for (let i = 1; i <= half; i += 1) {
    const a = THREE.MathUtils.lerp(Math.PI * 0.5, -Math.PI * 0.86, i / half)
    pts.push(new THREE.Vector2(Math.cos(a) * r, -r + Math.sin(a) * r))
  }
  return pts
}

/** A flat ribbon of width `stroke` along a centre line, as a closed outline. */
function createRibbonShape(line: readonly THREE.Vector2[], stroke: number): THREE.Shape {
  const left: THREE.Vector2[] = []
  const right: THREE.Vector2[] = []
  for (let i = 0; i < line.length; i += 1) {
    const prev = line[Math.max(0, i - 1)]!
    const next = line[Math.min(line.length - 1, i + 1)]!
    const tx = next.x - prev.x
    const ty = next.y - prev.y
    const len = Math.hypot(tx, ty) || 1
    const nx = -ty / len
    const ny = tx / len
    left.push(new THREE.Vector2(line[i]!.x + nx * stroke * 0.5, line[i]!.y + ny * stroke * 0.5))
    right.push(new THREE.Vector2(line[i]!.x - nx * stroke * 0.5, line[i]!.y - ny * stroke * 0.5))
  }
  return new THREE.Shape([...left, ...right.reverse()])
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

  // Every ray below runs level (at one height up the body), so only the triangles that cross that
  // height can be hit: they are sorted into thin slices once. Testing the whole body for each of the
  // few hundred rays of a chain set was a third of a second per player.
  const triangleCount = tris.length / 9
  const spans = new Float64Array(triangleCount * 4)
  let lowest = Infinity
  let highest = -Infinity
  for (let t = 0; t < triangleCount; t += 1) {
    let hLo = Infinity, hHi = -Infinity, rLo = Infinity, rHi = -Infinity
    for (let corner = 0; corner < 9; corner += 3) {
      a.set(tris[t * 9 + corner]!, tris[t * 9 + corner + 1]!, tris[t * 9 + corner + 2]!).sub(neckOrigin)
      const h = a.dot(up)
      const r = a.dot(right)
      hLo = Math.min(hLo, h)
      hHi = Math.max(hHi, h)
      rLo = Math.min(rLo, r)
      rHi = Math.max(rHi, r)
    }
    // (A hair of slack: the dot products round differently from the ray test.)
    const slack = unit * 1e-4
    spans[t * 4] = hLo - slack
    spans[t * 4 + 1] = hHi + slack
    spans[t * 4 + 2] = rLo - slack
    spans[t * 4 + 3] = rHi + slack
    lowest = Math.min(lowest, hLo - slack)
    highest = Math.max(highest, hHi + slack)
  }
  const SLICES = 160
  const sliceOf = (h: number) => Math.min(SLICES - 1, Math.max(0, Math.floor(((h - lowest) / (highest - lowest)) * SLICES)))
  const slices: number[][] = Array.from({ length: SLICES }, () => [])
  for (let t = 0; t < triangleCount; t += 1) {
    const last = sliceOf(spans[t * 4 + 1]!)
    for (let slice = sliceOf(spans[t * 4]!); slice <= last; slice += 1) slices[slice]!.push(t)
  }

  const frontAt = (r: number, h: number): number => {
    rayOrigin.copy(neckOrigin)
      .addScaledVector(right, r)
      .addScaledVector(up, h)
      .addScaledVector(forward, unit * 1.4)
    ray.set(rayOrigin, rayDir)
    let best = -Infinity
    for (const t of slices[sliceOf(h)]!) {
      if (h < spans[t * 4]! || h > spans[t * 4 + 1]! || r < spans[t * 4 + 2]! || r > spans[t * 4 + 3]!) continue
      const i = t * 9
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
    for (const t of slices[sliceOf(h)]!) {
      if (h < spans[t * 4]! || h > spans[t * 4 + 1]!) continue
      const i = t * 9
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
  /** `tennis`: one row of stones in small collets, in place of Cuban links. */
  style?: 'cuban' | 'tennis'
  metalBatch: GeomBatch
  diamondBatch: GeomBatch
  glints: GlintBatch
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

/** How far past its own loop a chain may be pushed out by a collar before it goes under the cloth. */
const COLLAR_REACH = 1.12

function addCubanChain(
  fit: ChestFit,
  spec: CubanChainSpec,
  templates: BlingTemplates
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
          // Only so far: past that the chain goes under the collar, as a real one does. (Following
          // the cloth all the way out laid it over the shoulders like a harness.)
          const boost = Math.min(wantRad / curRad, COLLAR_REACH)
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
  // Cuban: densely overlapped links, a solid curb ribbon with no gaps. Tennis: stones edge to edge.
  const tennis = spec.style === 'tennis'
  const linkCount = tennis
    ? THREE.MathUtils.clamp(Math.round(curveLen / (spec.linkScale * 1.02)), 40, 150)
    : THREE.MathUtils.clamp(Math.round(curveLen / (spec.linkScale * 0.7)), 32, 110)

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
    const rear = outward.dot(fit.forward) < -0.25
    const frontFactor = THREE.MathUtils.clamp(outward.dot(fit.forward), 0, 1)
    outward.lerp(fit.forward, frontFactor * 0.78).normalize()
    outward.addScaledVector(tangent, -outward.dot(tangent)).normalize()
    binormal.crossVectors(outward, tangent).normalize()

    // Authentic Miami Cuban curb interlock: tight uniform curb pitch + crisp alternating weave
    const basisMat = makeBasis(tangent, binormal, outward, new THREE.Vector3())
    baseQuat.setFromRotationMatrix(basisMat)
    if (tennis) {
      // A stone in a collet, facing out. Round the back of the neck the collets go bare.
      const stoneR = spec.linkScale * 0.47
      scaleVec.set(stoneR, stoneR, stoneR)
      linkMat.compose(linkCenter, baseQuat, scaleVec)
      spec.metalBatch.addClone(templates.cup, linkMat)
      if (frontFactor > 0.02) {
        spec.diamondBatch.addClone(templates.pave, linkMat)
        if (i % 2 === 0) spec.glints.add(linkCenter, outward, spec.linkScale * 2.8)
      }
      continue
    }

    const tiltSign = (i & 1) === 0 ? 1 : -1
    pitchQuat.setFromAxisAngle(binormal, 0.24)
    rollQuat.setFromAxisAngle(tangent, tiltSign * 0.13)
    baseQuat.premultiply(pitchQuat).premultiply(rollQuat)

    scaleVec.set(spec.linkScale, spec.linkScale, spec.linkScale)
    linkMat.compose(linkCenter, baseQuat, scaleVec)
    spec.metalBatch.addClone(rear ? templates.linkBack : templates.linkFront, linkMat)

    // Stones set on the flat top facet of the front links
    if (frontFactor > 0.22 && spec.diamondsPerLink > 0) {
      const dRad = spec.linkScale * 0.15
      scaleVec.set(dRad, dRad, dRad)
      for (let d = 0; d < spec.diamondsPerLink; d += 1) {
        const spread = spec.diamondsPerLink === 1 ? 0 : ((d / (spec.diamondsPerLink - 1)) - 0.5) * 0.64
        dPos.copy(linkCenter)
          .addScaledVector(tangent, spread * spec.linkScale * 0.70)
          .addScaledVector(binormal, ((d & 1) === 0 ? 1 : -1) * spec.linkScale * 0.18)
          .addScaledVector(outward, spec.linkScale * 0.27)
        linkMat.compose(dPos, baseQuat, scaleVec)
        spec.diamondBatch.addClone(templates.pave, linkMat)
        if (d === 0 && i % 3 === 0) spec.glints.add(dPos, outward, spec.linkScale * 1.9, 0.45)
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
    glint: THREE.ShaderMaterial
  },
  rand: () => number,
  glintPoints: THREE.Points[],
  disposables: Array<{ dispose(): void }>
): THREE.Group | null {
  const chest = bones.get('Chest')
  if (!chest) return null
  const fit = measureRocketboxChest(avatarRoot, bones)
  if (!fit) return null

  const templates = getBlingTemplates()
  const u = fit.unit // ~0.00280 (= ~28 cm)
  // ---- The chain stack (thick: it has to read from across the table) ----
  // (Secondary motion) Each chain is modelled into its own batches and hung from its own hinge at
  // the back of the neck, so it can lag the torso on its own beat (see ChainBuild below).
  const collarLink = u * 0.046 // ~13 mm (was 17 mm: a harness, not a chain)
  const midLink = u * 0.041 // ~12 mm
  const tennisStone = u * 0.03 // ~8 mm stones in a row
  const layout = palette.look.chains
  const chains: ChainBuild[] = []
  const chain = (spec: Omit<CubanChainSpec, 'metalBatch' | 'diamondBatch' | 'glints' | 'clearance'>) => {
    const primary = new GeomBatch()
    const accent = new GeomBatch()
    const diamonds = new GeomBatch()
    const glints = new GlintBatch(rand)
    // Stones are set in white metal, whichever of the two metals that is.
    const white = palette.whiteIsPrimary ? primary : accent
    const built = addCubanChain(fit, {
      metalBatch: spec.style === 'tennis' ? white : primary,
      diamondBatch: diamonds,
      glints,
      clearance: spec.linkScale * (spec.style === 'tennis' ? 0.95 : 0.46),
      ...spec,
    }, templates)
    // The hinge: the back of this chain's loop, where it hangs over the neck.
    const hinge = fit.neckOrigin.clone()
      .addScaledVector(fit.up, spec.baseH)
      .addScaledVector(fit.forward, fit.neckCenterF - (fit.neckHalfF * spec.widthScale + u * 0.02))
    chains.push({ primary, accent, diamonds, glints, hinge, lowest: built.lowestPoint.clone(), drop: spec.drop })
    return built
  }

  let pendantChain: { lowestPoint: THREE.Vector3; lowestH: number }
  if (layout === 'doubleCuban') {
    // A slim collar Cuban and a second Cuban carrying the pendant.
    chain({ baseH: u * 0.05, drop: u * 0.25, widthScale: 0.86, vPinch: 0.06, dropPower: 1.5, linkScale: midLink * 0.92, diamondsPerLink: 0 })
    pendantChain = chain({ baseH: u * 0.03, drop: u * 0.5, widthScale: 0.92, vPinch: 0.3, dropPower: 1.24, linkScale: midLink, diamondsPerLink: 0 })
  } else if (layout === 'cubanTennis') {
    // A collar Cuban, and the pendant on a row of stones.
    chain({ baseH: u * 0.05, drop: u * 0.25, widthScale: 0.86, vPinch: 0.06, dropPower: 1.5, linkScale: collarLink, diamondsPerLink: 0 })
    pendantChain = chain({ baseH: u * 0.03, drop: u * 0.5, widthScale: 0.92, vPinch: 0.3, dropPower: 1.24, linkScale: tennisStone, diamondsPerLink: 1, style: 'tennis' })
  } else {
    // One good chain with the pendant.
    pendantChain = chain({ baseH: u * 0.04, drop: u * 0.46, widthScale: 0.9, vPinch: 0.26, dropPower: 1.26, linkScale: midLink * 1.08, diamondsPerLink: 0 })
  }

  // ---- A big iced pendant (~8.5 cm, was ~5.4) on the upper-mid chest ----
  const pendantSize = u * 0.3
  const bailHeight = u * 0.058
  const pendantH = pendantChain.lowestH - bailHeight * 0.70 - pendantSize * 0.48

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
  const chainLowF = pendantChain.lowestPoint.clone().sub(fit.neckOrigin).dot(fit.forward)
  const chestFront = validSurfs.length > 0 ? Math.max(...validSurfs) : chainLowF
  const slope = (Number.isFinite(topSurf) && Number.isFinite(botSurf))
    ? THREE.MathUtils.clamp(Math.atan2(topSurf - botSurf, pendantSize * 0.84), -0.16, 0.14)
    : 0

  const pendantDepth = u * 0.024
  const pendantCenter = fit.neckOrigin.clone()
    .addScaledVector(fit.up, pendantH)
    .addScaledVector(fit.forward, Math.max(chestFront + u * 0.03, chainLowF - u * 0.004))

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
  const pendGlints = new GlintBatch(rand)
  const pendWhite = palette.whiteIsPrimary ? pendPrimary : pendAccent
  const pendGold = palette.whiteIsPrimary ? pendAccent : pendPrimary

  /** A point in the pendant's own frame (x right, y up, z off the chest). */
  const at = (x: number, y: number, z: number) => pendantCenter.clone()
    .addScaledVector(pRight, x)
    .addScaledVector(pUp, y)
    .addScaledVector(pForward, z)
  const glintSize = pendantSize * 0.5
  /** One stone on the pendant; `flash` is the chance it gets a star glint of its own. */
  const stone = (x: number, y: number, z: number, radius: number, flash: number, big = false) => {
    const p = at(x, y, z)
    pendDiamond.addClone(big ? templates.diamond : templates.pave, makeTRS(p, pendantQuat, new THREE.Vector3().setScalar(radius)))
    if (flash >= 1 || rand() < flash) pendGlints.add(at(x, y, z + radius * 0.4), pForward, big ? glintSize * 1.5 : glintSize)
  }
  const extrudeFlat = (shape: THREE.Shape, depth: number, bevel: number) => {
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel * 0.8,
      bevelSegments: 1,
      curveSegments: 8,
    })
    geo.translate(0, 0, -depth * 0.5)
    return geo
  }

  // Sculpted beveled tapered box-bail linking the pendant chain to the pendant top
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

  // 3 stones down the front of the bail
  for (let b = -1; b <= 1; b += 1) {
    const bp = bailCenter.clone()
      .addScaledVector(pUp, b * bailHeight * 0.26)
      .addScaledVector(pForward, bailHeight * 0.37)
    pendDiamond.addClone(templates.pave, makeTRS(bp, pendantQuat, new THREE.Vector3().setScalar(bailHeight * 0.17)))
  }

  const S = pendantSize
  const D = pendantDepth
  if (palette.pendantKind === 'spade') {
    // Ace of spades: a polished rim, the whole face paved with stones, a raised spade in the middle.
    pendPrimary.add(createSpadeGeometry(S, D, 0.08), pendantFrame)
    const field = createSpadeShape(S * 0.8).getPoints(6)
    const plate = extrudeFlat(new THREE.Shape(field), D * 0.14, 0)
    plate.translate(0, 0, D * 0.74)
    pendWhite.add(plate, pendantFrame)
    const mini = createSpadeShape(S * 0.36).getPoints(5)
    const miniGeo = createSpadeGeometry(S * 0.36, D * 0.3, 0.06)
    miniGeo.translate(0, S * 0.01, D * 1.0)
    pendGold.add(miniGeo, pendantFrame)
    const spots = paveInside(field, S * 0.064, S * 0.028, scalePolygon(mini, 1.08, S * 0.01))
    for (const p of spots) stone(p.x, p.y, D * 0.8, S * 0.031, 0.14)
    stone(0, S * 0.02, D * 1.2, S * 0.05, 1, true)
  } else if (palette.pendantKind === 'diamondSuit') {
    // The diamond suit, iced: a gold rim, a paved field, one big stone in a raised collet.
    const rim = extrudeFlat(createDiamondSuitShape(S), D, D * 0.18)
    pendPrimary.add(rim, pendantFrame)
    const field = createDiamondSuitShape(S * 0.84).getPoints(6)
    const plate = extrudeFlat(new THREE.Shape(field), D * 0.14, 0)
    plate.translate(0, 0, D * 0.72)
    pendWhite.add(plate, pendantFrame)
    const colletR = S * 0.105
    const collet = new THREE.CylinderGeometry(colletR, colletR * 1.12, D * 0.5, 10)
    pendGold.add(collet, makeBasis(pRight, pForward, pUp.clone().negate(), at(0, 0, D * 0.95)))
    const skip: THREE.Vector2[] = []
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * Math.PI * 2
      skip.push(new THREE.Vector2(Math.cos(a) * colletR * 1.1, Math.sin(a) * colletR * 1.1))
    }
    const spots = paveInside(field, S * 0.064, S * 0.028, skip)
    for (const p of spots) stone(p.x, p.y, D * 0.8, S * 0.031, 0.14)
    stone(0, 0, D * 1.22, colletR * 0.86, 1, true)
  } else if (palette.pendantKind === 'dollar') {
    // A fat dollar sign: the bar in polished metal behind, the S a ribbon of stones.
    const stroke = S * 0.2
    const line = createDollarCentreLine(S * 0.92, stroke)
    const ribbon = extrudeFlat(createRibbonShape(line, stroke), D, D * 0.2)
    pendPrimary.add(ribbon, pendantFrame)
    const bar = extrudeFlat(createRoundedRectShape(S * 0.085, S * 1.04, S * 0.03), D * 0.8, D * 0.12)
    bar.translate(0, 0, -D * 0.5)
    pendGold.add(bar, pendantFrame)
    const inner = extrudeFlat(createRibbonShape(line, stroke * 0.72), D * 0.14, 0)
    inner.translate(0, 0, D * 0.72)
    pendWhite.add(inner, pendantFrame)
    // Two rows of stones along the S.
    let travelled = 0
    let next = 0
    const step = S * 0.062
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1]!
      const b = line[i]!
      const seg = a.distanceTo(b)
      while (next <= travelled + seg) {
        const t = (next - travelled) / seg
        const x = THREE.MathUtils.lerp(a.x, b.x, t)
        const y = THREE.MathUtils.lerp(a.y, b.y, t)
        const nx = -(b.y - a.y) / seg
        const ny = (b.x - a.x) / seg
        for (const side of [-1, 1]) {
          stone(x + nx * side * stroke * 0.18, y + ny * side * stroke * 0.18, D * 0.8, S * 0.031, 0.16)
        }
        next += step
      }
      travelled += seg
    }
  } else {
    // A casino chip medallion: knurled rim, a ring of stones, a crown on a dark face.
    const chipRadius = S * 0.50

    // Stepped beveled coin (LatheGeometry around Y, mapped to pForward)
    const coinProfile: THREE.Vector2[] = [
      new THREE.Vector2(0.0, -D * 0.5),
      new THREE.Vector2(chipRadius * 0.96, -D * 0.5),
      new THREE.Vector2(chipRadius * 1.0, -D * 0.32),
      new THREE.Vector2(chipRadius * 1.0, D * 0.34),
      new THREE.Vector2(chipRadius * 0.94, D * 0.54),
      new THREE.Vector2(chipRadius * 0.7, D * 0.54),
      new THREE.Vector2(chipRadius * 0.66, D * 0.34),
      new THREE.Vector2(0.0, D * 0.34),
    ]
    pendPrimary.add(new THREE.LatheGeometry(coinProfile, 28), makeBasis(pRight, pForward, pUp.clone().negate(), pendantCenter))

    // 20 coin-edge notches round the rim
    for (let i = 0; i < 20; i += 1) {
      const ang = (i / 20) * Math.PI * 2
      const radial = pRight.clone().multiplyScalar(Math.cos(ang)).addScaledVector(pUp, Math.sin(ang))
      const tang = pRight.clone().multiplyScalar(-Math.sin(ang)).addScaledVector(pUp, Math.cos(ang))
      const ridgePos = pendantCenter.clone().addScaledVector(radial, chipRadius * 1.005)
      const ridge = new THREE.CylinderGeometry(D * 0.10, D * 0.10, D * 0.68, 5)
      pendPrimary.add(ridge, makeBasis(radial, pForward, tang, ridgePos))
    }

    // Dark centre face
    const innerDisc = new THREE.CylinderGeometry(chipRadius * 0.66, chipRadius * 0.66, D * 0.16, 24)
    pendOnyx.add(innerDisc, makeBasis(pRight, pForward, pUp.clone().negate(), at(0, 0, D * 0.44)))

    // Two rings of stones in the wide bezel
    for (const [count, rad, size] of [[30, 0.9, 0.05], [24, 0.76, 0.052]] as const) {
      for (let i = 0; i < count; i += 1) {
        const ang = (i / count) * Math.PI * 2 + (rad < 0.8 ? Math.PI / count : 0)
        stone(Math.cos(ang) * chipRadius * rad, Math.sin(ang) * chipRadius * rad, D * 0.58, chipRadius * size, 0.16)
      }
    }

    // Crown in the other metal on the dark face
    const crownW = chipRadius * 1.0
    const crownH = chipRadius * 0.72
    const crownGeo = createCrownGeometry(crownW, crownH, D * 0.38)
    const crownY = -chipRadius * 0.03
    pendAccent.add(crownGeo, makeBasis(pRight, pUp, pForward, at(0, crownY, D * 0.74)))

    // Stones on the crown's tips and band
    const tipOffsets: Array<[number, number]> = [
      [-0.49, 0.33], [-0.19, 0.44], [0, 0.52], [0.19, 0.44], [0.49, 0.33],
    ]
    for (const [tx, ty] of tipOffsets) stone(tx * crownW, crownY + ty * crownH, D * 1.02, chipRadius * 0.06, tx === 0 ? 1 : 0.3)
    for (const k of [-1, 0, 1]) stone(k * crownW * 0.22, crownY - crownH * 0.28, D * 1.04, chipRadius * 0.055, 0.2)
  }

  const group = new THREE.Group()
  group.name = 'avatar-bling-chest'

  // (Secondary motion) Each chain on its own hinge group; its pieces sit in the hinge's space.
  const chainSwings: JewelrySwing[] = []
  chains.forEach((built, index) => {
    const mount = new THREE.Group()
    mount.name = `avatar-bling-chain-${index}`
    mount.position.copy(built.hinge)
    group.add(mount)
    const addChainMesh = (batch: GeomBatch, mat: THREE.MeshStandardMaterial, name: string) => {
      const geom = batch.build()
      if (!geom) return
      geom.translate(-built.hinge.x, -built.hinge.y, -built.hinge.z)
      disposables.push(geom)
      const mesh = new THREE.Mesh(geom, mat)
      mesh.name = name
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.renderOrder = 3
      mount.add(mesh)
    }
    addChainMesh(built.primary, materials.primaryMetal, `avatar-bling-chains-${index}-primary`)
    addChainMesh(built.accent, materials.accentMetal, `avatar-bling-chains-${index}-accent`)
    addChainMesh(built.diamonds, materials.diamond, `avatar-bling-chains-${index}-diamonds`)
    const points = built.glints.build(materials.glint, `avatar-bling-chains-${index}-glints`, mount, disposables, built.hinge)
    if (points) glintPoints.push(points)
    chainSwings.push(createJewelrySwing(
      mount, fit.right, fit.forward, built.lowest, getChainReach(built.drop, u), getChainTuning(built.drop, u)
    ))
  })
  // The pendant hangs from the last (longest) chain: its hinge rides that chain's swing.
  const pendantMount = chainSwings[chainSwings.length - 1]?.pivot ?? group
  const mountOrigin = pendantMount === group ? new THREE.Vector3() : pendantMount.position
  const hinge = bailCenter.clone().addScaledVector(pUp, bailHeight * 0.5)
  const pivot = new THREE.Group()
  pivot.name = 'avatar-bling-pendant'
  pivot.position.copy(hinge).sub(mountOrigin)
  pendantMount.add(pivot)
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
  const pendantPoints = pendGlints.build(materials.glint, 'avatar-bling-pendant-glints', pivot, disposables, hinge)
  if (pendantPoints) glintPoints.push(pendantPoints)
  group.userData.pendantSwing = createJewelrySwing(
    pivot, pRight, pForward, pendantCenter.clone().sub(mountOrigin), u * PENDANT_REACH_UNITS, PENDANT_SWING_TUNING
  ) satisfies JewelrySwing
  group.userData.chainSwings = chainSwings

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
    bevelSegments: 1,
    curveSegments: 3,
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
  diamondTemplate: THREE.BufferGeometry,
  iced: boolean,
  glints: GlintBatch | null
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
      const dRadius = tw * (iced ? 0.21 : 0.165)
      const dScale = new THREE.Vector3(dRadius, dRadius, dRadius * 0.65)
      for (const dy of [-0.16, 0.16]) {
        const dp = pos.clone()
          .addScaledVector(forward, toothThick * 0.66)
          .add(new THREE.Vector3(0, dy * th, 0))
        diamondBatch.addClone(diamondTemplate, makeTRS(dp, quat, dScale))
        if (glints && isCentral && dy > 0) glints.add(dp, forward, tw * 1.9, 0.3)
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
  diamondTemplate: THREE.BufferGeometry,
  halo: boolean,
  glints: GlintBatch
) {
  const cm = fit.eyeSpacing / 6.7
  const studRadius = (halo ? 0.4 : 0.47) * cm // a loud ~9 mm stud (or ~8 mm inside a ring of stones)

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
    glints.add(gemPos.clone().addScaledVector(out, studRadius * 0.4), out, studRadius * 5.5)
    if (halo) {
      const pave = getBlingTemplates().pave
      const haloR = studRadius * 1.42
      metalBatch.add(new THREE.TorusGeometry(haloR, studRadius * 0.24, 5, 14), makeBasis(tangent, orthoUp, out, seat.clone().addScaledVector(out, studRadius * 0.22)))
      for (let h = 0; h < 12; h += 1) {
        const ang = (h / 12) * Math.PI * 2
        const hp = seat.clone()
          .addScaledVector(tangent, Math.cos(ang) * haloR)
          .addScaledVector(orthoUp, Math.sin(ang) * haloR)
          .addScaledVector(out, studRadius * 0.4)
        diamondBatch.addClone(pave, makeTRS(hp, q, new THREE.Vector3().setScalar(studRadius * 0.26)))
      }
    }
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
    bevelSegments: lod(2, 1),
    curveSegments: lod(16, 8),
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
      curveSegments: lod(18, 10),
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
          curveSegments: lod(12, 3),
        })
        plateGeo.translate(0, 0, -0.06 * cm)
        frameBatch.add(plateGeo, makeTRS(mp, q, new THREE.Vector3(1, 1, 1)))
      }
    } else {
      // Sleek Sculpted Navigator: continuous seamless beveled metallic rim around the lens!
      const rimPad = 0.18 * cm
      const outerRimShape = createDesignerLensShape(lensW + rimPad * 2, lensH + rimPad * 2, side, 'navigatorShades')
      const holePts = lensShape.getPoints(lod(24, 12)).reverse()
      outerRimShape.holes.push(new THREE.Path(holePts))
      const rimGeo = new THREE.ExtrudeGeometry(outerRimShape, {
        depth: 0.22 * cm,
        bevelEnabled: true,
        bevelThickness: 0.045 * cm,
        bevelSize: 0.04 * cm,
        bevelSegments: lod(2, 1),
        curveSegments: lod(18, 10),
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
    const hingeTube = new THREE.TubeGeometry(hingeCurve, lod(12, 6), isCartier ? 0.125 * cm : 0.145 * cm, lod(8, 6), false)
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
      curveSegments: lod(12, 3),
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
    const padArm = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([padStart, padMid, padEnd]), lod(8, 4), 0.055 * cm, lod(6, 4), false)
    frameBatch.add(padArm)
    const pad = new THREE.SphereGeometry(0.18 * cm, lod(8, 6), lod(6, 4))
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
  frameBatch.add(new THREE.TubeGeometry(mainBridgeCurve, lod(14, 8), isCartier ? 0.115 * cm : 0.125 * cm, lod(8, 6), false))

  // Sleek upper brow bar on navigator shades / delicate secondary Cartier C-bar
  const topBarY = glassY + (isCartier ? lensH * 0.30 : lensH * 0.44)
  const topBridgeSpan = isCartier ? innerSpan * 0.96 : innerSpan * 1.15
  const topBridgeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(fit.teethCenterX - topBridgeSpan, topBarY, bridgeZ - 0.06 * cm),
    new THREE.Vector3(fit.teethCenterX, topBarY + (isCartier ? 0.10 : 0.06) * cm, bridgeZ + 0.10 * cm),
    new THREE.Vector3(fit.teethCenterX + topBridgeSpan, topBarY, bridgeZ - 0.06 * cm),
  ])
  frameBatch.add(new THREE.TubeGeometry(topBridgeCurve, lod(14, 8), isCartier ? 0.085 * cm : 0.115 * cm, lod(8, 6), false))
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
    glint: THREE.ShaderMaterial
  },
  diamondTemplate: THREE.BufferGeometry,
  rand: () => number,
  glintPoints: THREE.Points[],
  disposables: Array<{ dispose(): void }>
): {
  headGroup: THREE.Group
  lowerGrill: THREE.Group | null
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

  const headGlints = new GlintBatch(rand)
  if (palette.look.grill) buildGrillArch(fit, true, primaryBatch, diamondBatch, diamondTemplate, palette.look.icedGrill, headGlints)
  if (!palette.hoodUp) addEarStuds(fit, primaryBatch, diamondBatch, diamondTemplate, palette.look.studHalo, headGlints)
  if (palette.look.shades) addDesignerShades(fit, palette, frameBatch, templeBatch, lensBatch, diamondBatch, diamondTemplate)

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
  const headPoints = headGlints.build(materials.glint, 'avatar-bling-head-glints', headGroup, disposables)
  if (headPoints) glintPoints.push(headPoints)

  // Articulated Lower Grill (tracks AK_25_JawOpen every frame)
  const cm = fit.eyeSpacing / 6.7
  const lowerGrill = new THREE.Group()
  lowerGrill.name = 'avatar-bling-lower-grill'
  const lowerGrillBaseY = fit.upperTeethY - 0.68 * cm
  lowerGrill.position.set(0, lowerGrillBaseY, 0)

  const lowerMetalBatch = new GeomBatch()
  const lowerDiamondBatch = new GeomBatch()
  if (palette.look.grill) buildGrillArch(fit, false, lowerMetalBatch, lowerDiamondBatch, diamondTemplate, palette.look.icedGrill, null)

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
    lowerGrill: palette.look.grill ? lowerGrill : null,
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
    bevelSegments: 1,
    curveSegments: 2,
  })
  geo.translate(0, 0, -radialThick * 0.26)
  if (buildDetail === 'full') return geo
  // Seated: the side that lies on the wrist is never seen.
  const front = withoutUnderside(geo)
  geo.dispose()
  return front
}

function buildWristWatchAndBracelet(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  palette: BlingPalette,
  materials: {
    primaryMetal: THREE.MeshStandardMaterial
    accentMetal: THREE.MeshStandardMaterial
    diamond: THREE.MeshStandardMaterial
    watchDial: THREE.MeshStandardMaterial
    watchCrystal: THREE.MeshStandardMaterial
    glint: THREE.ShaderMaterial
  },
  linkTemplate: THREE.BufferGeometry,
  diamondTemplate: THREE.BufferGeometry,
  rand: () => number,
  glintPoints: THREE.Points[],
  disposables: Array<{ dispose(): void }>
): THREE.Group[] {
  const paveTemplate = getBlingTemplates().pave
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
    const watchGlints = new GlintBatch(rand)

    const cm = fitL.length / 28.4
    const t = fitL.length * 0.96
    const grow = 1.035
    const bandCentre = fitL.axis.clone().multiplyScalar(t)
      .addScaledVector(fitL.across, fitL.centerAcross)
      .addScaledVector(fitL.dorsal, fitL.centerDorsal)

    // Beveled 3-link Oyster/President bracelet wrapping snugly around the wrist
    const linkCount = 16
    const bandCircum = Math.PI * (3 * (fitL.halfAcross + fitL.halfDorsal) - Math.sqrt((3 * fitL.halfAcross + fitL.halfDorsal) * (fitL.halfAcross + 3 * fitL.halfDorsal))) * grow
    const linkStep = bandCircum / linkCount
    const linkAxial = 2.15 * cm
    const linkThick = 0.4 * cm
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
    const caseRadius = 2.35 * cm // a 47 mm statement watch (was 40)
    const caseHeight = 0.86 * cm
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
    metalBatch.add(new THREE.LatheGeometry(caseProfile, lod(32, 20)), caseBasis)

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
          curveSegments: lod(12, 3),
        })
        lugGeo.translate(0, 0, -caseHeight * 0.28)
        metalBatch.add(lugGeo, makeBasis(fitL.across, fitL.axis, fitL.dorsal, lugPos))
      }
    }

    // Iced-out bezel (Players round 2): a full ring of stones on a polished seat, where the
    // fluted metal bezel was.
    const bezelPos = caseBase.clone().addScaledVector(fitL.dorsal, caseHeight * 0.42)
    const bezelRing = new THREE.TorusGeometry(caseRadius * 0.9, 0.2 * cm, lod(8, 6), lod(36, 22))
    accentBatch.add(bezelRing, makeBasis(fitL.across, fitL.axis, fitL.dorsal, bezelPos))
    const bezelStones = 22
    for (let f = 0; f < bezelStones; f += 1) {
      const ang = (f / bezelStones) * Math.PI * 2
      const radial = fitL.across.clone().multiplyScalar(Math.cos(ang)).addScaledVector(fitL.axis, Math.sin(ang))
      const fp = bezelPos.clone().addScaledVector(radial, caseRadius * 0.9).addScaledVector(fitL.dorsal, 0.16 * cm)
      diamondBatch.addClone(paveTemplate, makeTRS(fp, caseQuat, new THREE.Vector3().setScalar(caseRadius * 0.12)))
      if (f % 4 === 0) watchGlints.add(fp, fitL.dorsal, caseRadius * 1.5)
    }

    // Recessed deep sunray dial
    const dialPos = caseBase.clone().addScaledVector(fitL.dorsal, caseHeight * 0.36)
    dialBatch.add(
      new THREE.CylinderGeometry(caseRadius * 0.78, caseRadius * 0.78, 0.08 * cm, lod(28, 18)),
      makeBasis(fitL.across, fitL.dorsal, fitL.axis, dialPos)
    )

    if (palette.look.icedDial) {
      // Iced-out dial: the whole face paved with stones under the hands.
      const ring: THREE.Vector2[] = []
      for (let k = 0; k < 16; k += 1) {
        const a = (k / 16) * Math.PI * 2
        ring.push(new THREE.Vector2(Math.cos(a) * caseRadius * 0.56, Math.sin(a) * caseRadius * 0.56))
      }
      for (const spot of paveInside(ring, caseRadius * 0.17, caseRadius * 0.02)) {
        const sp = dialPos.clone()
          .addScaledVector(fitL.across, spot.x)
          .addScaledVector(fitL.axis, spot.y)
          .addScaledVector(fitL.dorsal, 0.045 * cm)
        diamondBatch.addClone(paveTemplate, makeTRS(sp, caseQuat, new THREE.Vector3().setScalar(caseRadius * 0.08)))
      }
    }
    watchGlints.add(dialPos.clone().addScaledVector(fitL.dorsal, 0.3 * cm), fitL.dorsal, caseRadius * 2.2)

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
      // A stone at every hour (bigger at the quarters).
      const dp = dialPos.clone().addScaledVector(radial, caseRadius * 0.72).addScaledVector(fitL.dorsal, 0.09 * cm)
      diamondBatch.addClone(paveTemplate, makeTRS(dp, caseQuat, new THREE.Vector3().setScalar((isCard ? 0.15 : 0.1) * cm)))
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
      new THREE.CylinderGeometry(caseRadius * 0.78, caseRadius * 0.78, 0.04 * cm, lod(28, 18)),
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
    const watchPoints = watchGlints.build(materials.glint, 'avatar-bling-watch-glints', groupL, disposables)
    if (watchPoints) glintPoints.push(watchPoints)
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

    const braceletGlints = new GlintBatch(rand)
    const tennisBracelet = palette.look.bracelet === 'tennis'
    const linkScale = (tennisBracelet ? 0.66 : 1.1) * cm // a fat ~13 mm Cuban, or a row of ~6 mm stones
    const circum = Math.PI * (3 * (fitR.halfAcross + fitR.halfDorsal) - Math.sqrt((3 * fitR.halfAcross + fitR.halfDorsal) * (fitR.halfAcross + 3 * fitR.halfDorsal))) * grow
    const count = tennisBracelet
      ? THREE.MathUtils.clamp(Math.round(circum / (linkScale * 1.02)), 20, 60)
      : THREE.MathUtils.clamp(Math.round(circum / (linkScale * 0.7)), 18, 44)
    const cupTemplate = getBlingTemplates().cup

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
      if (tennisBracelet) {
        const stoneScale = new THREE.Vector3().setScalar(linkScale * 0.47)
        metalBatch.addClone(cupTemplate, makeTRS(pos, q, stoneScale))
        diamondBatch.addClone(paveTemplate, makeTRS(pos, q, stoneScale))
        if (i % 3 === 0) braceletGlints.add(pos, out, linkScale * 3.2)
        continue
      }
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(fitR.axis, 0.34))
      q.premultiply(new THREE.Quaternion().setFromAxisAngle(tang, ((i & 1) === 0 ? 1 : -1) * 0.22))
      // (Seated: the side of each link that lies on the wrist is left out, as on the chest chains.)
      metalBatch.addClone(buildDetail === 'full' ? linkTemplate : getBlingTemplates().linkFront, makeTRS(pos, q, new THREE.Vector3().setScalar(linkScale)))

      // Subtle flush micro-pavé diamonds on the flat outer face of each Cuban link
      for (const sgn of [-0.24, 0.24]) {
        const dp = pos.clone()
          .addScaledVector(tang, sgn * linkScale)
          .addScaledVector(out, linkScale * 0.27)
        diamondBatch.addClone(paveTemplate, makeTRS(dp, q, new THREE.Vector3().setScalar(linkScale * 0.15)))
        if (sgn > 0 && i % 4 === 0) braceletGlints.add(dp, out, linkScale * 2.0, 0.4)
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
    const braceletPoints = braceletGlints.build(materials.glint, 'avatar-bling-bracelet-glints', groupR, disposables)
    if (braceletPoints) glintPoints.push(braceletPoints)
    rightArm.add(groupR)
    created.push(groupR)
  }

  return created
}

function buildFingerRings(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  count: number,
  materials: {
    primaryMetal: THREE.MeshStandardMaterial
    accentMetal: THREE.MeshStandardMaterial
    diamond: THREE.MeshStandardMaterial
    onyx: THREE.MeshStandardMaterial
    glint: THREE.ShaderMaterial
  },
  diamondTemplate: THREE.BufferGeometry,
  rand: () => number,
  glintPoints: THREE.Points[],
  disposables: Array<{ dispose(): void }>
): THREE.Group[] {
  const bodyMesh = findSkinnedMeshByName(avatarRoot, /^body$/i)
  if (!bodyMesh) return []

  const skeleton = bodyMesh.skeleton
  const created: THREE.Group[] = []

  // At most one signet a hand: four stones on two hands were four white specks.
  const ringSpecs: Array<{ boneName: string; childName: string; accent: boolean }> = [
    { boneName: 'Pinky2R', childName: 'Pinky3R', accent: false },
    { boneName: 'Ring2L', childName: 'Ring3L', accent: false },
  ].slice(0, count)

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
    const ringBand = new THREE.TorusGeometry(1, 0.27, 7, 18)
    ringBand.rotateX(Math.PI / 2)
    ringBand.scale(rx, bandWidth * 1.05, rz)
    ringBand.translate(cx, yPos, cz)
    metalBatch.add(ringBand)

    // Sleek beveled octagonal/cushion signet bezel seated low & flush on top (+Z) of the band
    const topPos = new THREE.Vector3(cx, yPos, cz + rz + bandWidth * 0.12)
    // Big signets: they have to show on a hand across the table.
    const signetW = rx * 1.55
    const signetH = bandWidth * 1.9
    const signetDepth = bandWidth * 0.4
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

    // One small stone in the onyx face.
    const dCenter = topPos.clone().add(new THREE.Vector3(0, 0, signetDepth * 0.96))
    diamondBatch.addClone(diamondTemplate, makeTRS(dCenter, new THREE.Quaternion(), new THREE.Vector3().setScalar(signetW * 0.17)))
    const ringGlints = new GlintBatch(rand)
    ringGlints.add(dCenter.clone().add(new THREE.Vector3(0, 0, signetW * 0.12)), new THREE.Vector3(0, 0, 1), signetW * 3.4)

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

    const ringPoints = ringGlints.build(materials.glint, `avatar-bling-ring-${spec.boneName}-glints`, ringGroup, disposables)
    if (ringPoints) glintPoints.push(ringPoints)
    fBone.add(ringGroup)
    created.push(ringGroup)
  }

  return created
}

// ---------------------------------------------------------------------------
// Shine: the jewelry's own studio environment, and the star glints

/** envMapIntensity of the polished metals and of the stones in the jewelry's own environment. */
export const JEWELRY_METAL_ENV = 1.0
export const JEWELRY_DIAMOND_ENV = 1.0
/** Radians per second the stones' reflections turn. */
export const DIAMOND_SPARKLE_TURN = 0.55

const JEWELRY_ENV_WIDTH = 512
const JEWELRY_ENV_HEIGHT = 256

let jewelryEnvMap: THREE.DataTexture | null = null

/**
 * A small painted studio for the jewelry to reflect, in real light units (half float, so the
 * lights can be brighter than white): a dim warm room, a big soft light overhead, tall strip
 * lights all round (every seat faces a different way, so the studio is the same from every
 * side), a little green from the felt below, and a scatter of hard pin lights for the stones.
 *
 * Why the jewelry has its own: gold only looks like bright yellow gold when it has something
 * bright to reflect, and the basement is dark. And with no envMap of its own, three swaps a
 * material's envMapIntensity for the scene's, so the jewelry could not be tuned apart from the room.
 *
 * Shared by every rig and never disposed. three prefilters it once on first use.
 */
export function getJewelryEnvMap(): THREE.DataTexture {
  if (jewelryEnvMap) return jewelryEnvMap
  const W = JEWELRY_ENV_WIDTH
  const H = JEWELRY_ENV_HEIGHT
  const rgb = new Float32Array(W * H * 3)
  const stripCount = 6
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  for (let j = 0; j < H; j += 1) {
    // Row 0 is straight down, the last row straight up.
    const elev = ((j + 0.5) / H - 0.5) * Math.PI
    const deg = THREE.MathUtils.radToDeg(elev)
    for (let i = 0; i < W; i += 1) {
      const az = ((i + 0.5) / W) * 360
      // The room: dim and warm, a touch brighter at eye level.
      const room = 0.05 + 0.1 * Math.exp(-(deg * deg) / (2 * 22 * 22))
      let r = room * 1.0
      let g = room * 0.78
      let b = room * 0.58
      // Felt bounce from below.
      const felt = smooth(-12, -45, deg) * 0.1
      r += felt * 0.35
      g += felt * 1.0
      b += felt * 0.5
      // The soft box overhead.
      const top = smooth(48, 72, deg) * JEWELRY_ENV_TOP_LIGHT
      r += top * 1.0
      g += top * 0.93
      b += top * 0.8
      // Tall strip lights all round, warm and cool in turn, dark between them (contrast is what
      // makes metal read as polished).
      const cell = 360 / stripCount
      const k = Math.floor(az / cell)
      const off = Math.abs(az - (k + 0.5) * cell)
      const strip = (1 - smooth(5, 11, off)) * smooth(-6, 4, deg) * (1 - smooth(34, 46, deg)) * JEWELRY_ENV_STRIP_LIGHT
      const cool = (k & 1) === 1
      r += strip * (cool ? 0.86 : 1.0)
      g += strip * (cool ? 0.93 : 0.95)
      b += strip * (cool ? 1.0 : 0.84)
      const o = (j * W + i) * 3
      rgb[o] = r
      rgb[o + 1] = g
      rgb[o + 2] = b
    }
  }
  // Pin lights (a fixed scatter, the same on every machine): what a facet flashes when it lines up.
  const rand = seededRandom(7)
  for (let n = 0; n < 44; n += 1) {
    const cx = rand() * W
    const cy = H * (0.44 + 0.42 * rand())
    const radius = 1.3 + rand() * 1.5
    const power = JEWELRY_ENV_PIN_LIGHT * (0.5 + rand())
    const coolPin = n % 3 === 0
    const reach = Math.ceil(radius * 2.5)
    for (let dy = -reach; dy <= reach; dy += 1) {
      const y = Math.round(cy) + dy
      if (y < 0 || y >= H) continue
      for (let dx = -reach; dx <= reach; dx += 1) {
        const x = ((Math.round(cx) + dx) % W + W) % W
        const fall = Math.exp(-(dx * dx + dy * dy) / (radius * radius))
        const o = (y * W + x) * 3
        rgb[o] += power * fall * (coolPin ? 0.9 : 1.0)
        rgb[o + 1] += power * fall * 0.97
        rgb[o + 2] += power * fall * (coolPin ? 1.0 : 0.9)
      }
    }
  }
  const data = new Uint16Array(W * H * 4)
  const one = THREE.DataUtils.toHalfFloat(1)
  for (let p = 0; p < W * H; p += 1) {
    data[p * 4] = THREE.DataUtils.toHalfFloat(Math.min(rgb[p * 3]!, 60000))
    data[p * 4 + 1] = THREE.DataUtils.toHalfFloat(Math.min(rgb[p * 3 + 1]!, 60000))
    data[p * 4 + 2] = THREE.DataUtils.toHalfFloat(Math.min(rgb[p * 3 + 2]!, 60000))
    data[p * 4 + 3] = one
  }
  const texture = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.name = 'bling-jewelry-env'
  texture.needsUpdate = true
  jewelryEnvMap = texture
  return texture
}

/**
 * The studio already filtered for one renderer (deferredPmrem.ts). Without it three filters the
 * equirectangular map itself on the first draw: a second-long freeze as the first player sits down.
 */
let bakedJewelryEnv: THREE.Texture | null = null
export function setBakedJewelryEnv(texture: THREE.Texture | null) {
  bakedJewelryEnv = texture
}
export function clearBakedJewelryEnv(texture: THREE.Texture) {
  if (bakedJewelryEnv === texture) bakedJewelryEnv = null
}

/** Light levels of the painted studio (1 = paper white). */
export const JEWELRY_ENV_TOP_LIGHT = 1.1
export const JEWELRY_ENV_STRIP_LIGHT = 1.7
export const JEWELRY_ENV_PIN_LIGHT = 5

/**
 * Star glints. Each one is a tiny four-point star that sits dark, flares for a moment and goes
 * out again: a sparkle that catches the light, never a steady glow. When it fires depends on how
 * the stone is turned to the eye (so a moving hand or a breathing chest sets them off) plus a slow
 * clock of its own (so a still player still twinkles now and then).
 */
/** How sharp a flash is: brightness = sin(phase) ^ this. Higher = shorter flashes. */
export const GLINT_SHARPNESS = 90
/** Each glint's own clock, radians of phase per second (one flash per full turn). */
export const GLINT_RATE_MIN = 0.7
export const GLINT_RATE_MAX = 1.6
/** How much one radian of turning the stone moves its phase. */
export const GLINT_ORIENT_GAIN = 22
/** Peak light of a glint's core (1 = paper white; over it, so the very centre goes white and blooms a little). */
export const GLINT_PEAK = 2.2
/** Star size limits on screen, in pixels. */
export const GLINT_MIN_PX = 6
export const GLINT_MAX_PX = 34
/** Under reduced motion the glints hold still, and dimmer. */
export const GLINT_REDUCED_GAIN = 0.55

/** Brightness (0..1) of a glint at a phase angle. The same curve the shader runs. */
export function getGlintPulse(phase: number): number {
  const s = Math.sin(phase)
  return s <= 0 ? 0 : Math.pow(s, GLINT_SHARPNESS)
}

const GLINT_VERTEX = /* glsl */ `
attribute vec3 aDir;
attribute vec4 aSeed;
attribute float aJoint;
uniform highp sampler2D boneTexture;
uniform float uTime;
uniform float uGain;
uniform float uHalfHeight;
varying float vLevel;
varying float vWarm;
// The mount this glint rides (the same matrices the merged jewelry is skinned with).
mat4 jointMatrix(float i) {
  int size = textureSize(boneTexture, 0).x;
  int j = int(i) * 4;
  int x = j % size;
  int y = j / size;
  return mat4(
    texelFetch(boneTexture, ivec2(x, y), 0),
    texelFetch(boneTexture, ivec2(x + 1, y), 0),
    texelFetch(boneTexture, ivec2(x + 2, y), 0),
    texelFetch(boneTexture, ivec2(x + 3, y), 0)
  );
}
void main() {
  mat4 joint = jointMatrix(aJoint);
  vec4 mv = viewMatrix * (joint * vec4(position, 1.0));
  vec3 n = normalize(mat3(viewMatrix) * (mat3(joint) * aDir));
  vec3 toEye = normalize(-mv.xyz);
  float scale = length(joint[0].xyz);
  // Stand a little toward the eye, clear of the metal round the stone (the star is depth tested
  // as one point, so a neighbouring link would swallow it whole).
  mv.xyz += toEye * aSeed.z * scale * 0.3;
  float facing = smoothstep(0.05, 0.4, dot(n, toEye));
  float phase = dot(n, vec3(0.71, 0.46, 0.54)) * ${GLINT_ORIENT_GAIN.toFixed(1)} + aSeed.x * 6.2832 + uTime * aSeed.y;
  float level = pow(max(0.0, sin(phase)), ${GLINT_SHARPNESS.toFixed(1)}) * facing * uGain;
  vLevel = level;
  vWarm = aSeed.w;
  float px = aSeed.z * scale * projectionMatrix[1][1] * uHalfHeight / max(0.05, -mv.z);
  if (level < 0.02) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  } else {
    gl_PointSize = clamp(px, ${GLINT_MIN_PX.toFixed(1)}, ${GLINT_MAX_PX.toFixed(1)}) * (0.6 + 0.4 * level);
    gl_Position = projectionMatrix * mv;
  }
}
`

const GLINT_FRAGMENT = /* glsl */ `
varying float vLevel;
varying float vWarm;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float core = exp(-dot(p, p) * 18.0);
  float rays = exp(-abs(p.x) * 22.0 - abs(p.y) * 3.0) + exp(-abs(p.y) * 22.0 - abs(p.x) * 3.0);
  float edge = 1.0 - smoothstep(0.7, 1.0, max(abs(p.x), abs(p.y)));
  float a = (core + rays * 0.5) * edge * vLevel;
  vec3 tint = mix(vec3(0.8, 0.9, 1.0), vec3(1.0, 0.95, 0.84), vWarm);
  gl_FragColor = vec4(tint * a * ${GLINT_PEAK.toFixed(2)}, 1.0);
}
`

/**
 * The most direct light (the table lamp, the neon) a jewelry surface may throw back, 1 = paper
 * white. Polished metal and stones mirror a lamp as a pin of light thousands of times over white,
 * and the bloom smears that into a white flare across a face or a hand. Capped, the surface
 * still catches the lamp, and the shine comes from the studio reflections, whose levels are ours.
 */
export const JEWELRY_DIRECT_CAP_METAL = 1.0
export const JEWELRY_DIRECT_CAP_STONE = 2.0

const DIRECT_CAP_ANCHOR = '#include <lights_fragment_end>'

/**
 * Every merged vertex rides exactly one mount with full weight, so one bone matrix is the whole
 * skin: three's stock chunk would fetch four.
 */
const SKINBASE_ANCHOR = '#include <skinbase_vertex>'
const SINGLE_BONE_SKINBASE = `#ifdef USE_SKINNING
  mat4 boneMatX = getBoneMatrix( skinIndex.x );
  mat4 boneMatY = boneMatX;
  mat4 boneMatZ = boneMatX;
  mat4 boneMatW = boneMatX;
#endif`

function capDirectSpecular<T extends THREE.MeshStandardMaterial>(material: T, cap: number): T {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace(SKINBASE_ANCHOR, SINGLE_BONE_SKINBASE)
    shader.fragmentShader = shader.fragmentShader.replace(
      DIRECT_CAP_ANCHOR,
      `${DIRECT_CAP_ANCHOR}
  {
    float blingPeak = max(reflectedLight.directSpecular.r, max(reflectedLight.directSpecular.g, reflectedLight.directSpecular.b));
    reflectedLight.directSpecular *= min(1.0, ${cap.toFixed(2)} / max(blingPeak, 0.0001));
  }`
    )
  }
  material.customProgramCacheKey = () => `bling-direct-cap-${cap.toFixed(2)}`
  return material
}

/** One of the two layers the watch crystal is drawn as: together they cover 8%. */
const WATCH_CRYSTAL_LAYER_OPACITY = 1 - Math.sqrt(1 - 0.08)

/** No cap on the lamp light a surface throws back (the dial, the glass). */
const NO_DIRECT_CAP = 1000

/**
 * What one piece is made of, carried per vertex (`blingSurf`: roughness, metalness, reflection
 * level, direct-light cap) next to its vertex colour. Pieces that differ only in these numbers
 * (the two golds, the glasses frame, the dial, the onyx) can then share one material and one draw.
 */
interface BlingSurface {
  color: THREE.Color
  opacity: number
  roughness: number
  metalness: number
  /** Reflection level, as a multiple of the merged material's own. */
  env: number
  cap: number
}

function surfaceOf(material: THREE.MeshStandardMaterial, env: number, cap: number, opacity = 1): BlingSurface {
  return { color: material.color.clone(), opacity, roughness: material.roughness, metalness: material.metalness, env, cap }
}

/** A lit material that reads roughness, metalness, reflection level and cap from `blingSurf`. */
function readSurfacePerVertex<T extends THREE.MeshStandardMaterial>(material: T): T {
  material.vertexColors = true
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 blingSurf;\nvarying vec4 vBlingSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vBlingSurf = blingSurf;')
      .replace(SKINBASE_ANCHOR, SINGLE_BONE_SKINBASE)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vBlingSurf;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = vBlingSurf.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = vBlingSurf.y;')
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n  radiance *= vBlingSurf.z;\n  iblIrradiance *= vBlingSurf.z;')
      .replace(
        DIRECT_CAP_ANCHOR,
        `${DIRECT_CAP_ANCHOR}
  {
    float blingPeak = max(reflectedLight.directSpecular.r, max(reflectedLight.directSpecular.g, reflectedLight.directSpecular.b));
    reflectedLight.directSpecular *= min(1.0, vBlingSurf.w / max(blingPeak, 0.0001));
  }`
      )
  }
  material.customProgramCacheKey = () => 'bling-surface-per-vertex'
  return material
}

function createGlintMaterial(name: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name,
    uniforms: {
      uTime: { value: 0 },
      uGain: { value: 1 },
      uHalfHeight: { value: 400 },
      boneTexture: { value: null },
    },
    vertexShader: GLINT_VERTEX,
    fragmentShader: GLINT_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  })
}

// ---------------------------------------------------------------------------
// One player's set as a handful of draws

/** One modelled piece of a set, as it went into the merged meshes (what it is, how big, how heavy). */
export interface BlingPart {
  /** The piece's name, e.g. `avatar-bling-pendant-primary`. */
  name: string
  kind: 'mesh' | 'glints'
  /** The merged object it is drawn by. */
  drawnBy: string
  /** Triangles (a mesh) or stars (glints). */
  count: number
  /** Its bounding box size in its mount's own units. */
  size: THREE.Vector3
}

type BlingBucket = 'metal' | 'stones' | 'temples' | 'glass'

interface BlingRoute {
  bucket: BlingBucket
  /** Per-vertex look, for the buckets whose material reads it. */
  surface?: BlingSurface
}

interface ConsolidatedBling {
  parts: BlingPart[]
  meshes: THREE.SkinnedMesh[]
  glints: THREE.Points | null
  skeleton: THREE.Skeleton | null
}

const BUCKET_NAMES: Record<BlingBucket, string> = {
  metal: 'avatar-bling-metal',
  stones: 'avatar-bling-stones',
  temples: 'avatar-bling-temples',
  glass: 'avatar-bling-glass',
}

const noRaycast = () => {}

/**
 * Bakes every modelled piece (a mesh per bone group and material, a Points per piece) into one
 * skinned mesh per bucket and one Points for all glints. The "bones" are the pieces' own mounts
 * (the group on each body bone, the pendant hinge, the lower grill): each vertex keeps its
 * position in its mount's space and follows that one mount, so nothing moves on screen.
 */
function consolidateBling(
  groups: readonly THREE.Group[],
  routes: ReadonlyMap<THREE.Material, BlingRoute>,
  bucketMaterials: Record<BlingBucket, THREE.MeshStandardMaterial>,
  glintMaterial: THREE.ShaderMaterial,
  host: THREE.Object3D,
  disposables: Array<{ dispose(): void }>
): ConsolidatedBling {
  const parts: BlingPart[] = []
  const joints: THREE.Object3D[] = []
  const jointIndex = new Map<THREE.Object3D, number>()
  const jointOf = (mount: THREE.Object3D) => {
    let index = jointIndex.get(mount)
    if (index === undefined) {
      index = joints.length
      joints.push(mount)
      jointIndex.set(mount, index)
    }
    return index
  }

  interface Source { geometry: THREE.BufferGeometry; joint: number; surface?: BlingSurface }
  const meshSources: Record<BlingBucket, Source[]> = { metal: [], stones: [], temples: [], glass: [] }
  const glintSources: Source[] = []
  const consumed: Array<THREE.Mesh | THREE.Points> = []
  const box = new THREE.Box3()

  for (const group of groups) {
    group.traverse(object => {
      const mesh = object as THREE.Mesh
      const points = object as THREE.Points
      if (!mesh.isMesh && !points.isPoints) return
      const mount = object.parent
      if (!mount) return
      object.updateMatrix()
      let geometry = mesh.geometry
      if (geometry.index) geometry = geometry.toNonIndexed()
      // (The builders leave every piece at its mount's origin: this is only a guard.)
      if (!object.matrix.equals(IDENTITY)) {
        if (geometry === mesh.geometry) geometry = geometry.clone()
        geometry.applyMatrix4(object.matrix)
      }
      box.setFromBufferAttribute(geometry.getAttribute('position') as THREE.BufferAttribute)
      const count = geometry.getAttribute('position').count
      if (points.isPoints) {
        glintSources.push({ geometry, joint: jointOf(mount) })
        parts.push({ name: object.name, kind: 'glints', drawnBy: 'avatar-bling-glints', count, size: box.getSize(new THREE.Vector3()) })
      } else {
        const route = routes.get(mesh.material as THREE.Material)
        if (!route) return
        meshSources[route.bucket].push({ geometry, joint: jointOf(mount), surface: route.surface })
        parts.push({ name: object.name, kind: 'mesh', drawnBy: BUCKET_NAMES[route.bucket], count: count / 3, size: box.getSize(new THREE.Vector3()) })
      }
      consumed.push(mesh)
    })
  }
  if (joints.length === 0) return { parts, meshes: [], glints: null, skeleton: null }

  // The mounts are plain groups, not Bones: a Skeleton only ever reads their world matrices.
  const skeleton = new THREE.Skeleton(joints as unknown as THREE.Bone[], joints.map(() => new THREE.Matrix4()))
  skeleton.computeBoneTexture()

  const meshes: THREE.SkinnedMesh[] = []
  for (const bucket of Object.keys(meshSources) as BlingBucket[]) {
    const sources = meshSources[bucket]
    if (sources.length === 0) continue
    const material = bucketMaterials[bucket]
    const perVertex = material.vertexColors
    const withAlpha = perVertex && material.transparent
    const withUv = material.map !== null
    let total = 0
    for (const source of sources) total += source.geometry.getAttribute('position').count
    const position = new Float32Array(total * 3)
    const normal = new Float32Array(total * 3)
    const uv = withUv ? new Float32Array(total * 2) : null
    const skinIndex = new Uint8Array(total * 4)
    const skinWeight = new Uint8Array(total * 4)
    const colorSize = withAlpha ? 4 : 3
    const color = perVertex ? new Float32Array(total * colorSize) : null
    const surf = perVertex ? new Float32Array(total * 4) : null
    let at = 0
    for (const source of sources) {
      const g = source.geometry
      const count = g.getAttribute('position').count
      position.set(g.getAttribute('position').array as Float32Array, at * 3)
      normal.set(g.getAttribute('normal').array as Float32Array, at * 3)
      const sourceUv = g.getAttribute('uv')
      if (uv && sourceUv) uv.set(sourceUv.array as Float32Array, at * 2)
      const surface = source.surface
      for (let i = at; i < at + count; i += 1) {
        skinIndex[i * 4] = source.joint
        skinWeight[i * 4] = 255
        if (color && surf && surface) {
          color[i * colorSize] = surface.color.r
          color[i * colorSize + 1] = surface.color.g
          color[i * colorSize + 2] = surface.color.b
          if (withAlpha) color[i * colorSize + 3] = surface.opacity
          surf[i * 4] = surface.roughness
          surf[i * 4 + 1] = surface.metalness
          surf[i * 4 + 2] = surface.env
          surf[i * 4 + 3] = surface.cap
        }
      }
      at += count
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
    if (uv) geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4))
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4, true))
    if (color) geometry.setAttribute('color', new THREE.BufferAttribute(color, colorSize))
    if (surf) geometry.setAttribute('blingSurf', new THREE.BufferAttribute(surf, 4))
    disposables.push(geometry)
    const merged = new THREE.SkinnedMesh(geometry, material)
    merged.name = BUCKET_NAMES[bucket]
    // Identity bind: the vertices already sit in their mounts' own spaces.
    merged.bind(skeleton, new THREE.Matrix4())
    merged.castShadow = false
    merged.receiveShadow = false
    merged.renderOrder = bucket === 'glass' ? 4 : 3
    // The stones sit flush in the metal and the temple arms lie against the head: in the AO
    // normal pass they only add triangles (same-frame A/B: no visible change). Read by the AO
    // pass's skip test, if it honours `userData.skipAmbientOcclusion`.
    if (bucket === 'stones' || bucket === 'temples') merged.userData.skipAmbientOcclusion = true
    // Low tiers: stones and temple arms are a few pixels from the seated camera (see drawBudget).
    if (bucket === 'stones' || bucket === 'temples') markFarDetail(merged)
    // The set spans the whole upper body and moves with it: like the body's own meshes, it is
    // not culled (a bind-pose bounding sphere would be wrong the moment an arm moves).
    merged.frustumCulled = false
    merged.raycast = noRaycast
    host.add(merged)
    meshes.push(merged)
  }

  let glints: THREE.Points | null = null
  if (glintSources.length > 0) {
    let total = 0
    for (const source of glintSources) total += source.geometry.getAttribute('position').count
    const position = new Float32Array(total * 3)
    const dir = new Float32Array(total * 3)
    const seed = new Float32Array(total * 4)
    const joint = new Float32Array(total)
    let at = 0
    for (const source of glintSources) {
      const g = source.geometry
      const count = g.getAttribute('position').count
      position.set(g.getAttribute('position').array as Float32Array, at * 3)
      dir.set(g.getAttribute('aDir').array as Float32Array, at * 3)
      seed.set(g.getAttribute('aSeed').array as Float32Array, at * 4)
      joint.fill(source.joint, at, at + count)
      at += count
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
    geometry.setAttribute('aDir', new THREE.BufferAttribute(dir, 3))
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4))
    geometry.setAttribute('aJoint', new THREE.BufferAttribute(joint, 1))
    disposables.push(geometry)
    glintMaterial.uniforms.boneTexture!.value = skeleton.boneTexture
    glints = new THREE.Points(geometry, glintMaterial)
    glints.name = 'avatar-bling-glints'
    glints.renderOrder = 5
    glints.castShadow = false
    glints.receiveShadow = false
    glints.frustumCulled = false
    glints.raycast = noRaycast
    // Low tiers: the sparkle points are far detail (see drawBudget).
    markFarDetail(glints)
    host.add(glints)
  }

  // The modelled pieces themselves are no longer drawn: only their mounts stay in the rig.
  for (const object of consumed) {
    object.removeFromParent()
    object.geometry.dispose()
    const kept = disposables.indexOf(object.geometry)
    if (kept >= 0) disposables.splice(kept, 1)
  }
  return { parts, meshes, glints, skeleton }
}

const IDENTITY = new THREE.Matrix4()

// ---------------------------------------------------------------------------
// Public API

/**
 * Builds one player's jewelry onto their avatar. `variant` is the player's seed (their id): it
 * picks the look, so two players on the same body wear different pieces.
 */
export function createAvatarBling(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  personId: string | null | undefined,
  variant?: string | number | null,
  options: { detail?: BlingDetail } = {}
): AvatarBling | null {
  if (!isBlingPersonId(personId)) return null
  const steps = buildAvatarBling(avatarRoot, bones, personId, variant)
  for (;;) {
    const step = runBlingStep(steps, options.detail)
    if (step.done) return step.value
  }
}

/**
 * The same set, one piece per `pause` (the chains, the head, the wrists...): a full table's worth
 * built in one go held the page for a second and a half. `pause` resolves false to give up.
 */
export async function createAvatarBlingInSteps(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  personId: string | null | undefined,
  variant: string | number | null | undefined,
  pause: () => Promise<boolean>
): Promise<AvatarBling | null> {
  if (!isBlingPersonId(personId)) return null
  const steps = buildAvatarBling(avatarRoot, bones, personId, variant)
  for (;;) {
    const step = runBlingStep(steps)
    if (step.done) return step.value
    if (!await pause()) return null
  }
}

/** One step of a build, at its own level of detail (several builds may be under way). */
function runBlingStep(steps: Generator<void, AvatarBling>, detail: BlingDetail = 'seated') {
  const before = buildDetail
  buildDetail = detail
  try {
    return steps.next()
  } finally {
    buildDetail = before
  }
}

function* buildAvatarBling(
  avatarRoot: THREE.Object3D,
  bones: ReadonlyMap<string, THREE.Bone>,
  personId: BlingPersonId,
  variant?: string | number | null
): Generator<void, AvatarBling> {

  const look = getBlingLook(personId, variant)
  const palette = resolvePalette(personId, look)
  const rand = seededRandom(hashVariant(`${personId}:${variant ?? ''}:glints`))
  avatarRoot.updateMatrixWorld(true)

  const disposables: Array<{ dispose(): void }> = []

  // Polished metal (full metalness) and icy faceted stones, reflecting the jewelry's own small
  // studio. No emissive anywhere: nothing glows, it only reflects.
  const jewelryEnv = bakedJewelryEnv ?? getJewelryEnvMap()

  // What each piece is made of. The builders hand these to the pieces they model; they are
  // never drawn themselves: `consolidateBling` folds the pieces into the four drawn materials below.
  const primaryMetal = new THREE.MeshStandardMaterial({ color: palette.primaryMetal, metalness: 1, roughness: palette.primaryRoughness })
  const accentMetal = new THREE.MeshStandardMaterial({ color: palette.accentMetal, metalness: 1, roughness: palette.accentRoughness })
  const onyx = new THREE.MeshStandardMaterial({ color: palette.onyxColor, metalness: 0.06, roughness: 0.42 })
  // (The frames sit on the face: kept satin so no highlight flares over the eyes.)
  const glassesFrame = new THREE.MeshStandardMaterial({ color: palette.glassesFrame, metalness: 1, roughness: 0.3 })
  const watchDial = new THREE.MeshStandardMaterial({ color: palette.watchDial, metalness: 0.5, roughness: 0.34 })
  // (Round 12: a lens roughness of 0.08 focused a lamp into a pin-point highlight that the bloom blew
  // into a white flare across the lens at some angles. A touch rougher keeps the sheen without the glare.)
  const lensSource = new THREE.MeshStandardMaterial({ color: palette.glassesLens, metalness: 0.12, roughness: 0.2 })
  const watchCrystal = new THREE.MeshStandardMaterial({ color: '#dce8f5', metalness: 0.1, roughness: 0.06 })

  // Drawn: polished metal (full metalness by default; each vertex carries its own piece's numbers).
  const metal = readSurfacePerVertex(new THREE.MeshStandardMaterial({
    name: `bling-metal-${personId}`,
    color: '#ffffff',
    metalness: 1,
    roughness: BLING_METAL_ROUGHNESS,
    envMap: jewelryEnv,
    envMapIntensity: JEWELRY_METAL_ENV,
  }))

  // Icy stones: a white, near-mirror body. The stone geometry has flat facets, so each facet
  // reflects a different patch of the studio: some dark, some white, a few a hard pin light.
  // Not full metal: the white body underneath keeps a facet that faces the dark from going black.
  const diamond = capDirectSpecular(new THREE.MeshStandardMaterial({
    name: `bling-diamond-${personId}`,
    color: '#f2f7ff',
    metalness: 0.72,
    roughness: 0.07,
    envMap: jewelryEnv,
    envMapIntensity: JEWELRY_DIAMOND_ENV,
  }), JEWELRY_DIRECT_CAP_STONE)
  diamond.envMapRotation.set(0, look.sparklePhase, 0)

  const hornTex = palette.glassesKind === 'cartierBuff' ? getBuffaloHornTexture() : null

  const glassesTemple = new THREE.MeshStandardMaterial({
    name: `bling-glasses-temple-${personId}`,
    color: hornTex ? '#ffffff' : palette.glassesTemple,
    map: hornTex,
    metalness: palette.glassesKind === 'cartierBuff' ? 0.04 : 0.08,
    roughness: palette.glassesKind === 'cartierBuff' ? 0.30 : 0.22,
    envMapIntensity: 0.68,
  })

  // Lenses and the watch crystal: see-through, reflecting the room.
  const glass = readSurfacePerVertex(new THREE.MeshStandardMaterial({
    name: `bling-glass-${personId}`,
    color: '#ffffff',
    metalness: 0.12,
    roughness: 0.2,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    envMapIntensity: 0.90,
  }))

  const glint = createGlintMaterial(`bling-glints-${personId}`)

  const allMaterials: THREE.Material[] = [metal, diamond, glassesTemple, glass]
  disposables.push(...allMaterials, glint)

  const routes = new Map<THREE.Material, BlingRoute>([
    [primaryMetal, { bucket: 'metal', surface: surfaceOf(primaryMetal, 1, JEWELRY_DIRECT_CAP_METAL) }],
    [accentMetal, { bucket: 'metal', surface: surfaceOf(accentMetal, 1, JEWELRY_DIRECT_CAP_METAL) }],
    [glassesFrame, { bucket: 'metal', surface: surfaceOf(glassesFrame, 0.7 / JEWELRY_METAL_ENV, JEWELRY_DIRECT_CAP_METAL) }],
    [watchDial, { bucket: 'metal', surface: surfaceOf(watchDial, 0.6 / JEWELRY_METAL_ENV, NO_DIRECT_CAP) }],
    // (A near-black stone: what little it reflects, it now reflects from the jewelry's studio.)
    [onyx, { bucket: 'metal', surface: surfaceOf(onyx, 1, NO_DIRECT_CAP) }],
    [diamond, { bucket: 'stones' }],
    [glassesTemple, { bucket: 'temples' }],
    [lensSource, { bucket: 'glass', surface: surfaceOf(lensSource, 1, NO_DIRECT_CAP, palette.glassesLensOpacity) }],
    // The crystal is a thin closed disc and the glass is drawn two-sided: two layers of this
    // opacity add up to the crystal's 8%.
    [watchCrystal, { bucket: 'glass', surface: surfaceOf(watchCrystal, 1, NO_DIRECT_CAP, WATCH_CRYSTAL_LAYER_OPACITY) }],
  ])
  const glassesLens = lensSource

  const templates = getBlingTemplates()
  const linkTemplate = templates.link
  const diamondTemplate = templates.diamond

  const groups: THREE.Group[] = []
  const glintPoints: THREE.Points[] = []

  const chestGroup = buildChestChains(
    avatarRoot,
    bones,
    palette,
    { primaryMetal, accentMetal, diamond, onyx, glint },
    rand,
    glintPoints,
    disposables
  )
  if (chestGroup) groups.push(chestGroup)
  yield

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
      glint,
    },
    diamondTemplate,
    rand,
    glintPoints,
    disposables
  )
  if (headBuilt) groups.push(headBuilt.headGroup)
  yield

  const wristGroups = buildWristWatchAndBracelet(
    avatarRoot,
    bones,
    palette,
    { primaryMetal, accentMetal, diamond, watchDial, watchCrystal, glint },
    linkTemplate,
    diamondTemplate,
    rand,
    glintPoints,
    disposables
  )
  groups.push(...wristGroups)
  yield

  const ringGroups = buildFingerRings(
    avatarRoot,
    bones,
    look.rings,
    { primaryMetal, accentMetal, diamond, onyx, glint },
    diamondTemplate,
    rand,
    glintPoints,
    disposables
  )
  groups.push(...ringGroups)
  yield

  const primaryGroup = chestGroup ?? headBuilt?.headGroup ?? groups[0] ?? new THREE.Group()
  const consolidated = consolidateBling(
    groups,
    routes,
    { metal, stones: diamond, temples: glassesTemple, glass },
    glint,
    primaryGroup,
    disposables
  )
  for (const source of [primaryMetal, accentMetal, onyx, glassesFrame, watchDial, lensSource, watchCrystal]) source.dispose()
  const hatSet: AvatarAccessorySet = {
    groups: [],
    materials: [],
  }

  return {
    personId,
    look,
    group: primaryGroup,
    groups,
    hatSet,
    lowerGrill: headBuilt?.lowerGrill ?? null,
    lowerGrillBaseY: headBuilt?.lowerGrillBaseY ?? 0,
    lowerGrillJawDrop: headBuilt?.lowerGrillJawDrop ?? 0,
    diamondMaterials: [diamond],
    materials: allMaterials,
    glintMaterial: glint,
    glints: consolidated.glints ? [consolidated.glints] : [],
    meshes: consolidated.meshes,
    parts: consolidated.parts,
    skeleton: consolidated.skeleton,
    disposables,
    sparklePhase: look.sparklePhase,
    pendant: (chestGroup?.userData.pendantSwing as JewelrySwing | undefined) ?? null,
    chains: (chestGroup?.userData.chainSwings as JewelrySwing[] | undefined) ?? [],
  }
}

const FOLD_BASELINE_GREEN = new THREE.Color('#f2f7ff').g

/**
 * Per frame: the lower grill follows the jaw, the stones' reflections turn, the glints' clock
 * runs, the pendant swings. No allocation.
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
  // The stones' reflections turn slowly, so each facet meets the studio's lights at its own
  // moment (nothing in the scene moves). Held still under reduced motion.
  const turn = reducedMotion ? bling.sparklePhase : bling.sparklePhase + time * DIAMOND_SPARKLE_TURN
  let fold = 1
  for (let i = 0; i < bling.diamondMaterials.length; i += 1) {
    const mat = bling.diamondMaterials[i]!
    mat.envMapRotation.set(0.3 * Math.sin(turn * 0.7), turn, 0)
    // A folded player's jewelry is dimmed through its material colours: the glints follow.
    if (i === 0) fold = Math.min(1, mat.color.g / FOLD_BASELINE_GREEN)
  }
  const uniforms = bling.glintMaterial.uniforms
  uniforms.uTime!.value = reducedMotion ? bling.sparklePhase : time + bling.sparklePhase * 10
  uniforms.uGain!.value = fold * fold * (reducedMotion ? GLINT_REDUCED_GAIN : 1)
  updateBlingSwings(bling, time, reducedMotion || !secondaryMotionEnabled())
}

/**
 * (Secondary motion) The chains lag the torso and the pendant swings from the longest one. The
 * chains go first: the pendant's hinge rides its chain, so that chain's world matrix is brought up
 * to date before the pendant reads it. Still (in the modelled pose) under reduced motion and on
 * the low render tiers.
 */
function updateBlingSwings(bling: AvatarBling, time: number, still: boolean) {
  if (still) {
    for (const swing of bling.chains) if (!isJewelrySwingAtRest(swing) || swing.support.primed) restJewelrySwing(swing)
    if (bling.pendant && (!isJewelrySwingAtRest(bling.pendant) || bling.pendant.support.primed)) restJewelrySwing(bling.pendant)
    return
  }
  const startedAt = secondaryClock()
  const gain = secondaryMotionGain()
  for (const swing of bling.chains) {
    updateJewelrySwing(swing, time, gain)
    swing.pivot.updateMatrix()
    swing.pivot.updateWorldMatrix(false, false)
  }
  if (bling.pendant) updateJewelrySwing(bling.pendant, time, gain)
  secondaryMeter(startedAt)
}

export function disposeAvatarBling(bling: AvatarBling | null): void {
  if (!bling) return
  for (const group of bling.groups) group.removeFromParent()
  for (const resource of bling.disposables) resource.dispose()
  bling.skeleton?.dispose()
}
