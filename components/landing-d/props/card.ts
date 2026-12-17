import * as THREE from 'three'
import { CARD_FACE_LAYOUTS, paintCardBack, paintCardFace, type CardArtSuit } from '@/components/three/cardFaceArt'
import { getSuitInk } from '@/lib/suitColors'
import { Disposer, makeCanvas, makeCanvasTexture, makeDataTexture, type Prop } from './shared'

/**
 * A playing card: the game's own printed deck (components/three/cardFaceArt.ts, imported
 * as is: it is pure canvas code) on a bowed, round-cornered card with a cut edge, a linen
 * emboss and a thin clear varnish. Geometry is copied from components/three/cardMeshes.ts.
 *
 * Units are metres at real size: a 63 x 88 mm poker card.
 */
export const CARD_WIDTH = 0.063
export const CARD_ASPECT = 88 / 63
/** Thickness of the stock, in card widths. */
const CARD_THICKNESS = 0.008
const CARD_CORNER_RADIUS = 0.055

export type CardSuitInput = CardArtSuit | 's' | 'h' | 'd' | 'c' | '♠' | '♥' | '♦' | '♣'
export type CardRankInput = 'A' | 'K' | 'Q' | 'J' | 'T' | '10' | '9' | '8' | '7' | '6' | '5' | '4' | '3' | '2' | string

export interface CardOptions {
  rank: CardRankInput
  suit: CardSuitInput
  faceUp: boolean
  /** Card width in metres (default 0.063). Length is width * 88/63. */
  width?: number
  /** 0 = dead flat, 1 = the natural bow of a card lying on felt (default 1). */
  bow?: number
  /** Index style: 'standard' jumbo index (default) or 'board' (bigger index, read from afar). */
  layout?: 'standard' | 'board'
  /** Four-colour deck inks (default false: red and black). */
  fourColor?: boolean
}

export interface CardProp extends Prop<THREE.Group> {
  /** Card size in world units. */
  width: number
  length: number
}

const SUIT_ALIASES: Record<string, CardArtSuit> = {
  s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs',
  '♠': 'spades', '♥': 'hearts', '♦': 'diamonds', '♣': 'clubs',
  spades: 'spades', hearts: 'hearts', diamonds: 'diamonds', clubs: 'clubs',
}

function normalizeRank(rank: string) {
  const upper = rank.trim().toUpperCase()
  return upper === 'T' ? '10' : upper
}

// ---------------------------------------------------------------------------
// Geometry (copied from the game's buildCardGeometry).
// ---------------------------------------------------------------------------

const CARD_BEND_ACROSS = 0.011
const CARD_BEND_ALONG = 0.004
const CARD_BEND_TWIST = 0.007

function cardBend(x: number, z: number, depth: number) {
  const u = x * 2
  const v = (z * 2) / depth
  return CARD_BEND_ACROSS * u * u + CARD_BEND_ALONG * v * v + CARD_BEND_TWIST * (u * v + 1) * 0.5
}

interface CardGeometrySet {
  face: THREE.BufferGeometry
  back: THREE.BufferGeometry
  edge: THREE.BufferGeometry
  dispose(): void
}

/** Unit card (width 1, length 88/63), face up, lying on y = 0 (bow >= 0). */
function buildCardGeometry(bow: number): CardGeometrySet {
  const depth = CARD_ASPECT
  const radius = CARD_CORNER_RADIUS
  const arcSegments = 14
  const columns = 12
  const interiorRows = 16
  const half = { x: 0.5, y: depth / 2 }
  const faceY = CARD_THICKNESS / 2

  const rows: Array<{ y: number; span: number }> = []
  for (let step = 0; step <= arcSegments; step += 1) {
    const angle = (step / arcSegments) * (Math.PI / 2)
    rows.push({ y: -half.y + radius * (1 - Math.cos(angle)), span: half.x - radius * (1 - Math.sin(angle)) })
  }
  for (let row = 1; row <= interiorRows; row += 1) {
    const t = row / (interiorRows + 1)
    rows.push({ y: -half.y + radius + t * (depth - radius * 2), span: half.x })
  }
  for (let step = arcSegments; step >= 0; step -= 1) {
    const angle = (step / arcSegments) * (Math.PI / 2)
    rows.push({ y: half.y - radius * (1 - Math.cos(angle)), span: half.x - radius * (1 - Math.sin(angle)) })
  }
  const stride = columns + 1

  const buildFace = (sign: 1 | -1) => {
    const positions: number[] = []
    const uvs: number[] = []
    const indices: number[] = []
    for (const row of rows) {
      for (let column = 0; column <= columns; column += 1) {
        const shapeX = -row.span + (column / columns) * row.span * 2
        const z = -row.y
        const worldX = sign > 0 ? shapeX : -shapeX
        positions.push(worldX, faceY * (1 + sign) + bow * cardBend(worldX, z, depth), z)
        uvs.push(shapeX + 0.5, row.y / depth + 0.5)
      }
    }
    for (let row = 0; row < rows.length - 1; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const a = row * stride + column
        const b = a + 1
        const c = a + stride
        const d = c + 1
        indices.push(a, b, c, b, d, c)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    return geometry
  }
  const face = buildFace(1)
  const back = buildFace(-1)

  const loop: number[] = []
  for (let column = 0; column < columns; column += 1) loop.push(column)
  for (let row = 0; row < rows.length - 1; row += 1) loop.push(row * stride + columns)
  for (let column = columns; column > 0; column -= 1) loop.push((rows.length - 1) * stride + column)
  for (let row = rows.length - 1; row > 0; row -= 1) loop.push(row * stride)
  const edgePositions: number[] = []
  const edgeIndices: number[] = []
  const frontPosition = face.getAttribute('position')
  const backPosition = back.getAttribute('position')
  const backOf = (index: number) => {
    const row = Math.floor(index / stride)
    const column = index % stride
    return row * stride + (columns - column)
  }
  loop.forEach(index => {
    edgePositions.push(frontPosition.getX(index), frontPosition.getY(index), frontPosition.getZ(index))
    const other = backOf(index)
    edgePositions.push(backPosition.getX(other), backPosition.getY(other), backPosition.getZ(other))
  })
  const sides = loop.length
  const outward = new THREE.Vector3()
  const along = new THREE.Vector3()
  const down = new THREE.Vector3(0, -1, 0)
  const cross = new THREE.Vector3()
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides
    const a = index * 2
    const b = next * 2
    outward.set(edgePositions[a * 3]!, 0, edgePositions[a * 3 + 2]!)
    along.set(edgePositions[b * 3]! - edgePositions[a * 3]!, edgePositions[b * 3 + 1]! - edgePositions[a * 3 + 1]!, edgePositions[b * 3 + 2]! - edgePositions[a * 3 + 2]!)
    const facing = cross.crossVectors(along, down).dot(outward)
    if (facing < 0) edgeIndices.push(a, a + 1, b, b, a + 1, b + 1)
    else edgeIndices.push(a, b, a + 1, b, b + 1, a + 1)
  }
  const edge = new THREE.BufferGeometry()
  edge.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3))
  edge.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((edgePositions.length / 3) * 2), 2))
  edge.setIndex(edgeIndices)
  edge.computeVertexNormals()
  return {
    face,
    back,
    edge,
    dispose: () => {
      face.dispose()
      back.dispose()
      edge.dispose()
    },
  }
}

// ---------------------------------------------------------------------------
// Textures.
// ---------------------------------------------------------------------------

const LINEN_REPEAT = new THREE.Vector2(9, 9 * CARD_ASPECT)

/** Tileable linen (air-cushion) emboss: a fine crosshatch of pressed dimples. */
function createLinenNormal() {
  const size = 64
  const cells = 8
  const data = new Uint8Array(size * size * 4)
  const frequency = (Math.PI * 2 * cells) / size
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const u = (i + 0.5) * frequency
      const v = (j + 0.5) * frequency
      const dx = Math.cos(u) * Math.sin(v) + 0.35 * Math.cos(u * 2 + v * 2)
      const dy = Math.sin(u) * Math.cos(v) + 0.35 * Math.cos(u * 2 + v * 2)
      const nx = -dx * 0.55
      const ny = -dy * 0.55
      const length = Math.hypot(nx, ny, 1)
      const o = (j * size + i) * 4
      data[o] = Math.round((nx / length * 0.5 + 0.5) * 255)
      data[o + 1] = Math.round((ny / length * 0.5 + 0.5) * 255)
      data[o + 2] = Math.round((1 / length * 0.5 + 0.5) * 255)
      data[o + 3] = 255
    }
  }
  const texture = makeDataTexture(data, size, size, { wrap: true, anisotropy: 8 })
  texture.repeat.copy(LINEN_REPEAT)
  return texture
}

/** Tileable roughness (G): the varnish is a touch glossier on the emboss ridges and wears unevenly. */
function createFinishRoughness() {
  const size = 64
  const data = new Uint8Array(size * size * 4)
  const tau = Math.PI * 2
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const u = (i + 0.5) / size
      const v = (j + 0.5) / size
      const blotch = Math.sin(tau * (u + 2 * v)) * Math.sin(tau * (2 * u - v) + 1.3) * 0.5 + Math.sin(tau * (3 * u + v) + 0.7) * 0.25
      const tooth = Math.sin(tau * 8 * u) * Math.sin(tau * 8 * v)
      const roughness = 0.46 + blotch * 0.08 - tooth * 0.05
      const o = (j * size + i) * 4
      data[o] = 255
      data[o + 1] = Math.round(Math.min(1, Math.max(0, roughness)) * 255)
      data[o + 2] = 0
      data[o + 3] = 255
    }
  }
  const texture = makeDataTexture(data, size, size, { wrap: true, anisotropy: 4 })
  texture.repeat.copy(LINEN_REPEAT)
  return texture
}

const TEXTURE_WIDTH = 1024
const TEXTURE_HEIGHT = Math.round(TEXTURE_WIDTH * CARD_ASPECT)

function createFaceTexture(rank: string, suit: CardArtSuit, layout: 'standard' | 'board', fourColor: boolean) {
  const { canvas, context } = makeCanvas(TEXTURE_WIDTH, TEXTURE_HEIGHT)
  paintCardFace(context, TEXTURE_WIDTH, TEXTURE_HEIGHT, rank, suit, getSuitInk(suit, fourColor ? 'four' : 'two'), CARD_FACE_LAYOUTS[layout])
  return makeCanvasTexture(canvas)
}

function createBackTexture() {
  const { canvas, context } = makeCanvas(TEXTURE_WIDTH, TEXTURE_HEIGHT)
  paintCardBack(context, TEXTURE_WIDTH, TEXTURE_HEIGHT)
  return makeCanvasTexture(canvas)
}

function stockMaterial(map: THREE.Texture, linen: THREE.Texture, roughness: THREE.Texture, ownsMap: boolean) {
  const material = new THREE.MeshPhysicalMaterial({
    map,
    color: '#fbfaf6',
    roughness: 1,
    roughnessMap: roughness,
    metalness: 0,
    normalMap: linen,
    normalScale: new THREE.Vector2(0.3, 0.3),
    clearcoat: 0.4,
    clearcoatRoughness: 0.28,
    // A coated sheet scatters a little light along its surface at grazing angles.
    sheen: 0.25,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color('#ffffff'),
  })
  if (ownsMap) {
    const dispose = material.dispose.bind(material)
    material.dispose = () => {
      map.dispose()
      dispose()
    }
  }
  return material
}

// ---------------------------------------------------------------------------
// Factory.
// ---------------------------------------------------------------------------

/**
 * A single card lying on y = 0, centred on the origin, its long side along Z with the
 * top of the print toward -Z (so it reads upright from a camera on +Z). Face down cards
 * show the game's red lattice back. Three meshes: face, back, cut edge.
 */
export function createCard(options: CardOptions): CardProp {
  const disposer = new Disposer()
  const rank = normalizeRank(options.rank)
  const suit = SUIT_ALIASES[String(options.suit).toLowerCase()] ?? SUIT_ALIASES[String(options.suit)] ?? 'spades'
  const width = options.width ?? CARD_WIDTH
  const bow = options.bow ?? 1
  const layout = options.layout ?? 'standard'
  const fourColor = options.fourColor ?? false

  // Face-down cards are built with the bow inverted, then turned over: the bow still cups up.
  const geometry = disposer.shared(`card-geo:${bow}:${options.faceUp ? 1 : -1}`, () => buildCardGeometry(options.faceUp ? bow : -bow))
  const linen = disposer.shared('card-linen-normal', createLinenNormal)
  const roughness = disposer.shared('card-finish-roughness', createFinishRoughness)
  const faceMaterial = disposer.shared(`card-face:${rank}:${suit}:${layout}:${fourColor}`, () =>
    stockMaterial(createFaceTexture(rank, suit, layout, fourColor), linen, roughness, true))
  const backMaterial = disposer.shared('card-back', () => stockMaterial(createBackTexture(), linen, roughness, true))
  const edgeMaterial = disposer.shared('card-edge', () => new THREE.MeshStandardMaterial({ color: '#efebe0', roughness: 0.78, metalness: 0 }))

  const group = new THREE.Group()
  group.name = `card-${rank}${suit[0]}`
  const inner = new THREE.Group()
  const face = new THREE.Mesh(geometry.face, faceMaterial)
  const back = new THREE.Mesh(geometry.back, backMaterial)
  const edge = new THREE.Mesh(geometry.edge, edgeMaterial)
  face.name = 'card-face'
  back.name = 'card-back'
  edge.name = 'card-edge'
  for (const mesh of [face, back, edge]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
    inner.add(mesh)
  }
  if (!options.faceUp) inner.rotation.z = Math.PI
  inner.scale.setScalar(width)
  inner.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(inner)
  inner.position.y = -box.min.y
  group.add(inner)

  return {
    object: group,
    width,
    length: width * CARD_ASPECT,
    dispose: disposer.dispose,
  }
}
