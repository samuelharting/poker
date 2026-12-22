import * as THREE from 'three'
import { FAR_DETAIL_LAYER, markFarDetail } from './drawBudget'
import {
  getBoardCardFaceTexture,
  getCardFaceTexture,
  getHoleCardFaceTexture,
  getHoleSideCardFaceTexture,
  type CardSuit,
  type SuitColorMode,
} from './sceneTextures'
import { getSuitInk } from '@/lib/suitColors'
import { isMultiColourFace, paintCardBack } from './cardFaceArt'
import {
  BOARD_CARD_DEPTH,
  BOARD_CARD_TILT,
  BOARD_CARD_WIDTH,
  BOARD_STAND_DEPTH,
  BOARD_STAND_HEIGHT,
  BOARD_XS,
  BOARD_Z,
  FELT_TOP_Y,
} from './tableArt'
import {
  BOARD_CARD_DEAL_SECONDS,
  BOARD_TURN_SLIDE_END,
  BURN_DEAL_SECONDS,
  BURN_SPIN_SCALE,
  createBoardTurnSample,
  createDealtCardSample,
  createFlopSpreadSample,
  expApproach,
  FLOP_SPREAD_SECONDS,
  getWinnerLift,
  sampleBoardCardTurn,
  getTurnBend,
  sampleDealtCard,
  sampleFlopSpread,
} from './dealerDeal'
import { hashMotionSeed, motionUnit } from './tableWagerLayout'

export interface CardFace {
  rank: string
  suit: CardSuit
}

const CARD_THICKNESS = 0.01
/** Corner radius in card widths: an eighth of an inch on a 2.5 inch card. */
export const CARD_CORNER_RADIUS = 0.055

// ---------------------------------------------------------------------------
// Card stock textures: the printed back (canvas, sRGB) and the finish maps
// (linen emboss normal + roughness, computed into linear DataTextures so they
// need no canvas read-back). Cached, shared by every card, created on first use.
// ---------------------------------------------------------------------------

const cardTextures = new Map<string, THREE.Texture>()

function shareCardTexture<T extends THREE.Texture>(key: string, texture: T) {
  texture.name = key
  // Shared by every card: per-seat disposal (disposeObject) must leave it alone.
  texture.userData.shared = true
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.matrixAutoUpdate = false
  texture.updateMatrix()
  cardTextures.set(key, texture)
  return texture
}

/** Frees the GPU copies (scene teardown). The cached objects re-upload if they are used again. */
export function disposeCardTextures() {
  for (const texture of cardTextures.values()) texture.dispose()
}

/**
 * The printed back (see paintCardBack): a classic bordered design, a red panel
 * of white diamond lattice inside a plain white margin, with a centre
 * medallion. The same on every card and either way up, like every real back.
 */
function getCasinoCardBackTexture() {
  const cached = cardTextures.get('casino-card-back') as THREE.CanvasTexture | undefined
  if (cached) return cached
  const width = 512
  const height = Math.round(width * (88 / 63))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) paintCardBack(context, width, height)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  // The lattice is seen at grazing angles on the felt: full anisotropy keeps it from smearing.
  texture.anisotropy = 16
  return shareCardTexture('casino-card-back', texture)
}

/** Embossed cells across the card's width / along its length ("linen" or air-cushion finish). */
const CARD_LINEN_REPEAT = new THREE.Vector2(7, 7 * (88 / 63))

/** Tileable tangent-space normal map of a linen finish: a fine crosshatch of pressed dimples. */
function getCardLinenNormalTexture() {
  const cached = cardTextures.get('card-linen-normal') as THREE.DataTexture | undefined
  if (cached) return cached
  const size = 64
  const cells = 8
  const data = new Uint8Array(size * size * 4)
  const frequency = (Math.PI * 2 * cells) / size
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      // height = sin(fu) * sin(fv) plus a finer weave; the slopes are analytic.
      const u = (i + 0.5) * frequency
      const v = (j + 0.5) * frequency
      const dx = Math.cos(u) * Math.sin(v) + 0.35 * Math.cos(u * 2 + v * 2)
      const dy = Math.sin(u) * Math.cos(v) + 0.35 * Math.cos(u * 2 + v * 2)
      const nx = -dx * 0.55
      const ny = -dy * 0.55
      const length = Math.hypot(nx, ny, 1)
      const offset = (j * size + i) * 4
      data[offset] = Math.round((nx / length * 0.5 + 0.5) * 255)
      data[offset + 1] = Math.round((ny / length * 0.5 + 0.5) * 255)
      data[offset + 2] = Math.round((1 / length * 0.5 + 0.5) * 255)
      data[offset + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  texture.colorSpace = THREE.NoColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.copy(CARD_LINEN_REPEAT)
  texture.anisotropy = 8
  texture.needsUpdate = true
  return shareCardTexture('card-linen-normal', texture)
}

/** Tileable roughness (green channel): the coating is a touch glossier on the emboss ridges and wears unevenly. */
function getCardFinishRoughnessTexture() {
  const cached = cardTextures.get('card-finish-roughness') as THREE.DataTexture | undefined
  if (cached) return cached
  const size = 64
  const data = new Uint8Array(size * size * 4)
  const tau = Math.PI * 2
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const u = (i + 0.5) / size
      const v = (j + 0.5) / size
      const blotch = Math.sin(tau * (u + 2 * v)) * Math.sin(tau * (2 * u - v) + 1.3) * 0.5 + Math.sin(tau * (3 * u + v) + 0.7) * 0.25
      const tooth = Math.sin(tau * 8 * u) * Math.sin(tau * 8 * v)
      const roughness = 0.5 + blotch * 0.09 - tooth * 0.05
      const offset = (j * size + i) * 4
      data[offset] = 255
      data[offset + 1] = Math.round(Math.min(1, Math.max(0, roughness)) * 255)
      data[offset + 2] = 0
      data[offset + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  texture.colorSpace = THREE.NoColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.repeat.copy(CARD_LINEN_REPEAT)
  texture.anisotropy = 4
  texture.needsUpdate = true
  return shareCardTexture('card-finish-roughness', texture)
}

/**
 * How a card was set down: a hair off its spot and not quite square. Fixed for
 * a given id (so it never shimmers) and purely a transform: it never affects
 * which face a card shows. `x`/`z` are in table units, `yaw` in radians.
 */
export function getCardPlacementJitter(id: string) {
  let hash = 2166136261
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  const unit = (salt: number) => {
    let value = (hash ^ Math.imul(salt, 0x9e3779b1)) >>> 0
    value = Math.imul(value ^ (value >>> 16), 0x85ebca6b) >>> 0
    value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35) >>> 0
    return ((value ^ (value >>> 16)) >>> 0) / 4294967295 * 2 - 1
  }
  return { x: unit(1) * 0.012, z: unit(2) * 0.008, yaw: unit(3) * 0.022 }
}

function roundedCardShape(width: number, depth: number, radius: number) {
  const shape = new THREE.Shape()
  const x = -width / 2
  const y = -depth / 2
  shape.moveTo(x + radius, y)
  shape.lineTo(x + width - radius, y)
  shape.quadraticCurveTo(x + width, y, x + width, y + radius)
  shape.lineTo(x + width, y + depth - radius)
  shape.quadraticCurveTo(x + width, y + depth, x + width - radius, y + depth)
  shape.lineTo(x + radius, y + depth)
  shape.quadraticCurveTo(x, y + depth, x, y + depth - radius)
  shape.lineTo(x, y + radius)
  shape.quadraticCurveTo(x, y, x + radius, y)
  return shape
}

export interface CardGeometry {
  face: THREE.BufferGeometry
  back: THREE.BufferGeometry
  edge: THREE.BufferGeometry
}

let sharedGeometry: CardGeometry | null = null

export interface CardGeometryOptions {
  /** Corner radius (card widths). */
  radius?: number
  /** Thickness of the stock (card widths). */
  thickness?: number
  /** Rows of the face grid between the rounded ends (more rows hold a tighter curl). */
  interiorRows?: number
  /** 0 = dead flat, 1 = the slight natural bow of a card lying on the felt. */
  bow?: number
  /** Extra bend (sagitta, card widths): edges raised toward the printed face across the width / along the length. */
  across?: number
  along?: number
}

/**
 * Real stock is never perfectly flat: it bows across its width, curls a little
 * along its length and picks up a slight twist. Unit-card space, always >= 0 so
 * a card lying on the felt never dips into it (the lowest corner just touches).
 */
const CARD_BEND_ACROSS = 0.011
const CARD_BEND_ALONG = 0.004
const CARD_BEND_TWIST = 0.007

function cardBend(x: number, z: number, depth: number) {
  const u = x * 2
  const v = (z * 2) / depth
  return CARD_BEND_ACROSS * u * u + CARD_BEND_ALONG * v * v + CARD_BEND_TWIST * (u * v + 1) * 0.5
}

/**
 * Unit card geometry (width 1). Callers scale the group to the size they need.
 * The faces are a gridded rounded rectangle (not a two-triangle plate) so they
 * can hold a bend; the edge band follows the same bent outline.
 */
function getCardGeometry() {
  if (sharedGeometry) return sharedGeometry
  sharedGeometry = buildCardGeometry()
  // Shared by every card: per-seat disposal must leave these alone.
  for (const geometry of [sharedGeometry.face, sharedGeometry.back, sharedGeometry.edge]) geometry.userData.shared = true
  return sharedGeometry
}

/** Paper in motion: the bends a card can hold, in steps fine enough never to be seen stepping. */
export const CARD_CURL_STEP = 0.011
const CARD_CURL_LEVELS = 18
const curledGeometry = new Map<number, CardGeometry>()

function getCurledGeometry(across: number, along: number): CardGeometry {
  // One way at a time: the stiffer bend wins (paper that is bowed one way will not bow the other).
  const crosswise = Math.abs(across) >= Math.abs(along)
  const level = Math.max(-CARD_CURL_LEVELS, Math.min(CARD_CURL_LEVELS, Math.round((crosswise ? across : along) / CARD_CURL_STEP)))
  if (level === 0) return getCardGeometry()
  const key = level + (crosswise ? 100 : 200)
  let geometry = curledGeometry.get(key)
  if (!geometry) {
    const curl = level * CARD_CURL_STEP
    geometry = buildCardGeometry(crosswise ? { across: curl } : { along: curl })
    for (const part of [geometry.face, geometry.back, geometry.edge]) {
      part.userData.shared = true
      part.userData.curled = true
    }
    curledGeometry.set(key, geometry)
  }
  return geometry
}

/**
 * Bends a card's stock for this frame (0, 0 = lying as ever). The mesh swaps between a handful of
 * shared, ready-bent sheets: no shader, no upload while it moves. A card with its own geometry
 * (the hero's, bent by his fingers) is left alone.
 */
export function setCardBend(card: CardMesh, across: number, along = 0) {
  if (card.edgeMesh.geometry.userData.shared !== true) return
  const geometry = getCurledGeometry(across, along)
  if (card.edgeMesh.geometry === geometry.edge) return
  card.faceMesh.geometry = geometry.face
  card.backMesh.geometry = geometry.back
  card.edgeMesh.geometry = geometry.edge
}

/** Height of a card's middle (card widths) so its lowest point just rests: turned `flip` about its long axis, bowed by `across`. */
export function getTurnedCardLift(flip: number, across: number) {
  // Its cross-section is half * u + bow * u * u for u in -1..1: the lowest point is an edge, or inside the bow.
  const half = 0.5 * Math.abs(Math.sin(flip))
  const bow = across * Math.cos(flip)
  return bow > 0 && half < 2 * bow ? (half * half) / (4 * bow) : Math.max(0, half - bow)
}

/**
 * A card geometry of its own (not the table's shared one): the hero's hole cards are seen from a
 * forearm's length, bent in the hand, so they get rounder corners, a stock thick enough to show
 * its cut edge, and a finer grid. The caller owns it (dispose it).
 */
export function buildCardGeometry(options: CardGeometryOptions = {}): CardGeometry {
  const depth = 88 / 63
  const radius = options.radius ?? CARD_CORNER_RADIUS
  // Enough steps that the rounded corners stay round even when a card fills the screen.
  const arcSegments = 12
  const columns = 10
  const interiorRows = options.interiorRows ?? 14
  const bow = options.bow ?? 1
  const across = options.across ?? 0
  const along = options.along ?? 0
  const half = { x: 0.5, y: depth / 2 }
  // (The sheet does not stretch: its edges come in as it bows, 8/3 of the sagitta squared over its length.)
  const drawInX = 1 - (8 / 3) * across * across
  const drawInZ = 1 - (8 / 3) * (along / depth) * (along / depth)
  const faceY = (options.thickness ?? CARD_THICKNESS) / 2 + 0.0005

  // Row list (shape-space y, half-extent in x): a quarter-circle run at each
  // end so the corners are truly rounded, uniform rows in between.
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
        // rotateX(-PI/2) sends shape-y to world -z.
        const z = -row.y
        // The back is the front turned over (rotateZ(PI)): mirrored in x, same UVs.
        const worldX = sign > 0 ? shapeX : -shapeX
        const curl = across * 4 * worldX * worldX + along * ((z * 2) / depth) ** 2
        positions.push(worldX * drawInX, sign * faceY + bow * cardBend(worldX, z, depth) + curl, z * drawInZ)
        uvs.push(shapeX + 0.5, row.y / depth + 0.5)
      }
    }
    for (let row = 0; row < rows.length - 1; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const a = row * stride + column
        const b = a + 1
        const c = a + stride
        const d = c + 1
        // Columns run +x for the front and -x for the back, so one winding
        // yields +Y normals on the front and -Y normals on the back.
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

  // Edge band: walk the outline of the front and join it to the back's.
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
    // The back's vertex at the same physical outline point has the mirrored column.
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
  for (let index = 0; index < sides; index += 1) {
    const next = (index + 1) % sides
    const a = index * 2
    const b = next * 2
    // (front_i, back_i, front_next, back_next); winding checked against the outward direction.
    const outward = new THREE.Vector3(edgePositions[a * 3]!, 0, edgePositions[a * 3 + 2]!)
    const edgeA = new THREE.Vector3(edgePositions[b * 3]! - edgePositions[a * 3]!, edgePositions[b * 3 + 1]! - edgePositions[a * 3 + 1]!, edgePositions[b * 3 + 2]! - edgePositions[a * 3 + 2]!)
    const down = new THREE.Vector3(0, -1, 0)
    const facing = new THREE.Vector3().crossVectors(edgeA, down).dot(outward)
    if (facing < 0) edgeIndices.push(a, a + 1, b, b, a + 1, b + 1)
    else edgeIndices.push(a, b, a + 1, b, b + 1, a + 1)
  }
  const edge = new THREE.BufferGeometry()
  edge.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3))
  edge.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(edgePositions.length / 3 * 2), 2))
  edge.setIndex(edgeIndices)
  edge.computeVertexNormals()
  return { face, back, edge }
}

/**
 * Card faces must stay readable under any stage light (winner accent, light
 * cone, key spot glare). The lit result is re-expressed as one scalar light
 * level applied to the printed albedo, clamped to a band, so paper never
 * clips to white, ink never lifts to grey, and the face never feeds bloom.
 */
export const CARD_LIGHT_MIN = 0.5
export const CARD_LIGHT_MAX = 0.9

/**
 * `sheen` (0 = none) lets a capped sliver of the coating's specular highlight
 * ride on top of the clamped print, so the stock reads as coated paper/plastic
 * (the highlight follows the linen emboss and the card's bow) without ever
 * washing out a rank: the cap is a few percent of full white.
 */
function clampCardLighting<T extends THREE.MeshStandardMaterial>(material: T, sheen = 0): T {
  const sheenCode = sheen > 0
    ? /* glsl */ `
        float cardGloss = dot(totalSpecular, cardLuma);
        #ifdef USE_CLEARCOAT
          cardGloss += dot(clearcoatSpecularDirect + clearcoatSpecularIndirect, cardLuma) * material.clearcoat;
        #endif
        outgoingLight += vec3(1.0, 0.985, 0.95) * min(cardGloss * 0.7, ${sheen.toFixed(3)});
        // Paper sheen: coated stock brightens toward grazing angles (Fresnel), a soft lift
        // across the whole card that follows its bow and tilt, scaled by how lit the card is
        // so it never glows in shade. Capped well under the sheen ceiling: ranks stay ink-dark.
        float cardFacing = clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
        float cardFresnel = pow(1.0 - cardFacing, 4.0);
        outgoingLight += vec3(1.0, 0.985, 0.95) * cardFresnel * ${(sheen * 0.6).toFixed(3)} * clamp(cardLight, 0.0, 1.0);`
    : ''
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `{
        const vec3 cardLuma = vec3(0.2126, 0.7152, 0.0722);
        float cardAlbedo = max(dot(diffuseColor.rgb, cardLuma), 0.04);
        float cardLight = dot(outgoingLight, cardLuma) / cardAlbedo;
        outgoingLight = diffuseColor.rgb * vec3(1.0, 0.985, 0.95) * clamp(cardLight, ${CARD_LIGHT_MIN.toFixed(2)}, ${CARD_LIGHT_MAX.toFixed(2)});${sheenCode}
      }
      #include <opaque_fragment>`
    )
  }
  material.customProgramCacheKey = () => `poker-card-clamped-light-${sheen.toFixed(3)}`
  return material
}

/** Highlight ceilings (fraction of full white) for the printed face and the back. */
const CARD_FACE_SHEEN = 0.045
const CARD_BACK_SHEEN = 0.08

/**
 * Printed faces are two-tone (paper + one suit ink), so when a card is
 * magnified past its texture (close-ups, a card filling the screen) the
 * bilinear ramp at each glyph edge can be re-thresholded into a crisp,
 * screen-space antialiased edge instead of a soft, stair-stepped blur. The
 * paper behind a partly-inked texel is recovered from the known ink, so the
 * paper tint and fibres survive. Off at normal distances (mipmaps win there).
 */
interface CardFaceUniforms {
  uCardInk: { value: THREE.Color }
  uCardSharp: { value: number }
}

function sharpenCardFace<T extends THREE.MeshStandardMaterial>(material: T): T {
  clampCardLighting(material, CARD_FACE_SHEEN)
  const uniforms: CardFaceUniforms = { uCardInk: { value: new THREE.Color('#111111') }, uCardSharp: { value: 0 } }
  material.userData.cardFace = uniforms
  const clamp = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    clamp.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uCardInk;\nuniform float uCardSharp;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        #ifdef USE_MAP
        {
          vec2 cardTexels = fwidth(vMapUv) * vec2(textureSize(map, 0));
          float cardPixelsPerTexel = 1.0 / max(max(cardTexels.x, cardTexels.y), 1e-5);
          float cardSharp = uCardSharp * smoothstep(1.3, 2.6, cardPixelsPerTexel);
          vec3 cardTexel = diffuseColor.rgb;
          if (cardSharp > 0.001) {
            // Cubic B-spline reconstruction (4 bilinear taps): bilinear
            // isolines wobble at every texel boundary once thresholded.
            vec2 cardSize = vec2(textureSize(map, 0));
            vec2 cardSt = vMapUv * cardSize - 0.5;
            vec2 cardI = floor(cardSt);
            vec2 cardF = cardSt - cardI;
            vec2 cardF2 = cardF * cardF;
            vec2 cardF3 = cardF2 * cardF;
            vec2 cardW0 = (1.0 - 3.0 * cardF + 3.0 * cardF2 - cardF3) / 6.0;
            vec2 cardW1 = (4.0 - 6.0 * cardF2 + 3.0 * cardF3) / 6.0;
            vec2 cardW2 = (1.0 + 3.0 * cardF + 3.0 * cardF2 - 3.0 * cardF3) / 6.0;
            vec2 cardW3 = cardF3 / 6.0;
            vec2 cardG0 = cardW0 + cardW1;
            vec2 cardG1 = cardW2 + cardW3;
            vec2 cardH0 = (cardI - 0.5 + cardW1 / cardG0) / cardSize;
            vec2 cardH1 = (cardI + 1.5 + cardW3 / cardG1) / cardSize;
            vec3 cardCubic =
              cardG0.y * (cardG0.x * textureLod(map, vec2(cardH0.x, cardH0.y), 0.0).rgb + cardG1.x * textureLod(map, vec2(cardH1.x, cardH0.y), 0.0).rgb) +
              cardG1.y * (cardG0.x * textureLod(map, vec2(cardH0.x, cardH1.y), 0.0).rgb + cardG1.x * textureLod(map, vec2(cardH1.x, cardH1.y), 0.0).rgb);
            cardTexel = diffuse * cardCubic;
          }
          const vec3 cardLumaW = vec3(0.2126, 0.7152, 0.0722);
          float cardInkL = dot(uCardInk, cardLumaW);
          float cardT = clamp((0.86 - dot(cardTexel, cardLumaW)) / max(0.86 - cardInkL, 0.05), 0.0, 1.0);
          vec3 cardPaper = cardT < 0.85 ? (cardTexel - uCardInk * cardT) / (1.0 - cardT) : vec3(0.93, 0.88, 0.76);
          float cardK = clamp(0.7 / cardPixelsPerTexel, 0.02, 0.5);
          float cardInk = smoothstep(0.5 - cardK, 0.5 + cardK, cardT);
          diffuseColor.rgb = mix(cardTexel, mix(clamp(cardPaper, 0.0, 1.0), uCardInk, cardInk), cardSharp);
        }
        #endif`
      )
  }
  material.customProgramCacheKey = () => 'poker-card-face-sharp'
  return material
}

/** The cut edge of the stock: bright white board, uncoated. */
const edgeMaterial = () => clampCardLighting(new THREE.MeshStandardMaterial({
  color: '#f6f2e8',
  roughness: 0.7,
  metalness: 0,
}))

/** Coated card stock: a thin clear varnish over a linen-embossed sheet. */
function createCardStockMaterial(normalStrength: number) {
  return new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    // The roughness map carries the value (about 0.5, uneven).
    roughness: 1,
    roughnessMap: getCardFinishRoughnessTexture(),
    metalness: 0,
    normalMap: getCardLinenNormalTexture(),
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    clearcoat: 0.45,
    clearcoatRoughness: 0.32,
    envMapIntensity: 0.4,
  })
}

export interface CardMesh {
  group: THREE.Group
  faceMaterial: THREE.MeshStandardMaterial
  backMaterial: THREE.MeshStandardMaterial
  face: CardFace | null
  /** Suit-color mode the current face texture was painted for. */
  suitMode: SuitColorMode
  /** Propped up on a stand: its shadow is the footprint, not a lifted card's. */
  propped: boolean
  /** A community card: printed with the big board index (see getBoardCardFaceTexture). */
  boardPrint: boolean
  /** The hero's own hole card: printed with a jumbo corner index (see getHoleCardFaceTexture); 'side' while he reads it turned sideways (getHoleSideCardFaceTexture). */
  holePrint?: boolean | 'side'
  /** The print the face texture was last chosen for (a change of `holePrint` repaints the same face). */
  printedAs?: boolean | 'side'
  faceMesh: THREE.Mesh
  backMesh: THREE.Mesh
  /** The cut edge of the stock. */
  edgeMesh: THREE.Mesh
  /** Soft contact shadow kept flat on the felt under the card (see cullHiddenCardSide). */
  shadowMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>
}

let cardShadowTexture: THREE.CanvasTexture | null = null
let cardShadowGeometry: THREE.PlaneGeometry | null = null
const CARD_SHADOW_OPACITY = 0.62

/** A blurred rounded rectangle: a card's soft contact shadow on the felt. */
function getCardShadowTexture() {
  if (cardShadowTexture) return cardShadowTexture
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 80
  const context = canvas.getContext('2d')
  if (context) {
    // Two layers: a wide, faint penumbra and a tight, darker contact core just inside the
    // card's footprint, so a card on the felt reads as touching it, not floating over a blur.
    const layer = (blur: number, alpha: number, inset: number) => {
      context.filter = `blur(${blur}px)`
      context.fillStyle = `rgba(0, 0, 0, ${alpha})`
      context.beginPath()
      context.roundRect?.(12 + inset, 12 + inset, 40 - inset * 2, 56 - inset * 2, 6)
      if (!context.roundRect) context.rect(12 + inset, 12 + inset, 40 - inset * 2, 56 - inset * 2)
      context.fill()
    }
    layer(7, 0.5, -1)
    layer(2.5, 0.6, 2)
  }
  cardShadowTexture = new THREE.CanvasTexture(canvas)
  cardShadowTexture.matrixAutoUpdate = false
  return cardShadowTexture
}

function createCardShadow() {
  // Unit-card space (width 1): the blur spills ~20% past each edge.
  cardShadowGeometry ??= new THREE.PlaneGeometry(1.6, (88 / 63) * 1.43).rotateX(-Math.PI / 2)
  const mesh = new THREE.Mesh(cardShadowGeometry, new THREE.MeshBasicMaterial({
    map: getCardShadowTexture(),
    transparent: true,
    opacity: CARD_SHADOW_OPACITY,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    // A flat decal: one pass is enough (transparent + DoubleSide otherwise draws it twice).
    forceSinglePass: true,
  }))
  mesh.name = 'card-contact-shadow'
  mesh.userData.contactShadow = true
  mesh.renderOrder = 1
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  // Low tiers drop it (see drawBudget): the instanced batch shadows stay.
  markFarDetail(mesh)
  return mesh
}

/**
 * A physical card: printed face on +Y, designed back on -Y, cream edge. The
 * group's +Y points up from the felt, so rotating it by PI on Z shows the back.
 */
export function createCardMesh(width: number): CardMesh {
  const geometry = getCardGeometry()
  const group = new THREE.Group()
  group.name = 'playing-card'
  const faceMaterial = sharpenCardFace(createCardStockMaterial(0.3))
  const backMaterial = clampCardLighting(createCardStockMaterial(0.4), CARD_BACK_SHEEN)
  backMaterial.map = getCasinoCardBackTexture()

  const faceMesh = new THREE.Mesh(geometry.face, faceMaterial)
  faceMesh.castShadow = false
  faceMesh.receiveShadow = true
  const backMesh = new THREE.Mesh(geometry.back, backMaterial)
  backMesh.receiveShadow = true
  const edgeMesh = new THREE.Mesh(geometry.edge, edgeMaterial())
  edgeMesh.castShadow = false
  edgeMesh.receiveShadow = true
  const shadowMesh = createCardShadow()
  group.add(edgeMesh, faceMesh, backMesh, shadowMesh)
  group.scale.setScalar(width)

  const card: CardMesh = { group, faceMaterial, backMaterial, face: null, suitMode: activeSuitMode, propped: false, boardPrint: false, faceMesh, backMesh, edgeMesh, shadowMesh }
  setCardFace(card, null)
  return card
}

/** Suit-color mode every new face texture is painted for (settings toggle). */
let activeSuitMode: SuitColorMode = 'two'

export function getActiveSuitMode() {
  return activeSuitMode
}

export function setCardFace(card: CardMesh, face: CardFace | null, mode: SuitColorMode = activeSuitMode) {
  const sameFace = card.face?.rank === face?.rank && card.face?.suit === face?.suit
  if (sameFace && card.suitMode === mode && card.faceMaterial.map && card.printedAs === card.holePrint) return
  card.printedAs = card.holePrint
  card.face = face
  card.suitMode = mode
  const printed = card.faceMaterial.map !== null
  card.faceMaterial.map = face
    ? card.boardPrint
      ? getBoardCardFaceTexture(face.rank, face.suit, mode)
      : card.holePrint === 'side' ? getHoleSideCardFaceTexture(face.rank, face.suit, mode) : card.holePrint ? getHoleCardFaceTexture(face.rank, face.suit, mode) : getCardFaceTexture(face.rank, face.suit, mode)
    : getCasinoCardBackTexture()
  const faceUniforms = card.faceMaterial.userData.cardFace as CardFaceUniforms | undefined
  if (faceUniforms) {
    // Only a number card or a plain ace is two-tone (paper and one ink); the court cards,
    // the ace of spades and the back art (shown while face-down) are not.
    faceUniforms.uCardSharp.value = face && !isMultiColourFace(face.rank, face.suit) ? 1 : 0
    if (face) faceUniforms.uCardInk.value.set(getSuitInk(face.suit, mode))
  }
  // (One print for another is only a different texture: the shader stays.)
  if (!printed) card.faceMaterial.needsUpdate = true
}

/**
 * Switches every card to the given suit-color mode without recreating meshes:
 * only the cached per-mode textures are swapped. Returns true if it changed.
 */
export function applySuitColorMode(cards: Iterable<CardMesh>, mode: SuitColorMode) {
  const changed = activeSuitMode !== mode
  activeSuitMode = mode
  for (const card of cards) setCardFace(card, card.face, mode)
  return changed
}

const cardUp = new THREE.Vector3()
const cardToCamera = new THREE.Vector3()
const cardWorld = new THREE.Vector3()

/**
 * Only one printed side of a card can face the camera, so skip the draw for
 * the other (backface culling would discard its pixels anyway, but the draw
 * call itself is the cost). Call once per frame after cards are posed.
 */
export function cullHiddenCardSide(card: CardMesh, cameraPosition: THREE.Vector3) {
  const group = card.group
  if (!group.visible) return
  group.updateWorldMatrix(true, false)
  const elements = group.matrixWorld.elements
  cardUp.set(elements[4]!, elements[5]!, elements[6]!)
  cardWorld.setFromMatrixPosition(group.matrixWorld)
  const facing = cardUp.dot(cardToCamera.subVectors(cameraPosition, cardWorld))
  // (A bowed card can show a bit of both.)
  const bowed = card.edgeMesh.geometry.userData.curled === true
  card.faceMesh.visible = bowed || facing > -1e-4
  card.backMesh.visible = bowed || facing < 1e-4
  placeCardShadow(card, elements)
}

const shadowWorld = new THREE.Matrix4()
const shadowParentInverse = new THREE.Matrix4()
const shadowQuaternion = new THREE.Quaternion()
const shadowScale = new THREE.Vector3()
const shadowPosition = new THREE.Vector3()
const shadowYawAxis = new THREE.Vector3(0, 1, 0)

/**
 * Keeps the card's contact shadow flat on the felt right under it (whatever
 * the card's tilt or flip), fading as the card lifts off or turns on edge.
 */
function placeCardShadow(card: CardMesh, elements: ArrayLike<number>) {
  const shadow = card.shadowMesh
  const unitScale = Math.hypot(elements[0]!, elements[1]!, elements[2]!)
  const flat = Math.abs(cardUp.y) / Math.max(1e-6, unitScale)
  // A propped card rests on its stand: full-strength footprint shadow.
  const lift = card.propped ? 0 : cardWorld.y - FELT_TOP_Y
  // A card parked out of sight under the table (waiting for its deal) casts nothing.
  if (cardWorld.y < FELT_TOP_Y - 0.1) {
    shadow.visible = false
    return
  }
  const liftFade = 1 - THREE.MathUtils.smoothstep(lift, 0.01, 0.26)
  const edgeFade = card.propped ? 1 : THREE.MathUtils.smoothstep(flat, 0.35, 0.85)
  // Follow the fold fade (the card's own materials go transparent as it goes).
  const cardOpacity = card.faceMaterial.transparent ? card.faceMaterial.opacity : 1
  const opacity = CARD_SHADOW_OPACITY * liftFade * (0.35 + 0.65 * edgeFade) * cardOpacity
  shadow.visible = opacity > 0.01 && unitScale > 0.01
  if (!shadow.visible) return
  shadow.material.opacity = opacity
  // Card's long axis yaw, laid flat; a lifted card's shadow spreads and softens.
  const yaw = Math.atan2(elements[8]!, elements[10]!)
  shadowQuaternion.setFromAxisAngle(shadowYawAxis, yaw)
  const spread = unitScale * (1 + Math.max(0, lift) * 2)
  // A propped card only covers the felt under its footprint (plus a soft spill).
  // A tilted card (a peek, a pick-up, a flip) only covers its footprint seen from above: each
  // axis shrinks with how far it tips out of the felt's plane (never under a third: the blur).
  const footX = card.propped ? 1 : Math.max(0.34, Math.hypot(elements[0]!, elements[2]!) / Math.max(1e-6, unitScale))
  const footZ = card.propped ? 0.42 + 0.58 * flat : Math.max(0.34, Math.hypot(elements[8]!, elements[10]!) / Math.max(1e-6, unitScale))
  shadowScale.set(spread * footX, 1, spread * footZ)
  // (A propped card's shadow lies a little toward its resting edge: the raised end hides the rest from the seat.)
  shadowPosition.set(cardWorld.x, FELT_TOP_Y + 0.003, cardWorld.z + (card.propped ? 0.1 * unitScale : 0))
  shadowWorld.compose(shadowPosition, shadowQuaternion, shadowScale)
  shadowParentInverse.copy(card.group.matrixWorld).invert()
  shadow.matrix.multiplyMatrices(shadowParentInverse, shadowWorld)
  shadow.matrixWorldNeedsUpdate = true
}

export function disposeCardMesh(card: CardMesh) {
  card.group.removeFromParent()
  card.faceMaterial.dispose()
  card.backMaterial.dispose()
  card.group.traverse(object => {
    const mesh = object as THREE.Mesh
    if (mesh.isMesh && !Array.isArray(mesh.material) && mesh.material !== card.faceMaterial && mesh.material !== card.backMaterial) {
      mesh.material.dispose()
    }
  })
}

interface BoardSlot {
  card: CardMesh
  key: string
  dealtAt: number
  /** Scene time the card started being swept off the felt (-inf while dealt). */
  leavingAt: number
  highlighted: boolean
  /** A rabbit card (dealt after a fold, never played): it lies a little dimmed. */
  rabbit: boolean
  /** Face albedo scalar (1 = normal; non-winning board cards dim at showdown). */
  dim: number
  highlightMaterial: THREE.MeshBasicMaterial
  highlightMesh: THREE.Mesh
  /** The small lip the propped card is seated in. */
  stand: THREE.Mesh
  /** Where the card left the dealer's hand (world), once it has launched. */
  origin: THREE.Vector3
  /** The launch point has been asked for (once per deal of this slot). */
  launched: boolean
  /** The card flies from `origin` (the dealer's hand) instead of the deck point. */
  fromHand: boolean
  /** Where this particular card came to rest: a hair off its spot, not quite square. */
  slop: { x: number; z: number; yaw: number }
  /** 0..1, fixed for this card: which way and how much it turns as it is pitched (same on every client). */
  spinSeed: number
  /** +1 or -1: which way round the card is turned face up (every card of a street the same way). */
  flipSide: number
  /** -1: dealt on its own (slide, turn, rock). 0..2: its place in a flop dealt as one pile (turned and spread, sampleFlopSpread). */
  spreadIndex: number
  /** The pile's seed (slot 0's spin seed), so all three flop cards fly as one. */
  pileSeed: number
  /** Seconds from leaving the hand to lying still (BOARD_DEAL_SECONDS, or FLOP_SPREAD_SECONDS in a pile). */
  dealSeconds: number
  /** Scene time this card was first lit as part of the winning hand (-inf while not lit). */
  litAt: number
  /**
   * Seconds it lies face down on its spot before it is turned (an all-in
   * runout's sweat; 0 otherwise). Its whole deal takes dealSeconds + this.
   */
  sweatSeconds: number
  /** How hard it lands as it is turned (1 = as ever; a river that turns the hand lands heavier). */
  weight: number
  /** Scene time a rare hand's shimmer runs along its rim (-inf: none). */
  shimmerAt: number
}

/** A burned card: pitched face down onto the burn pile beside the deck before its street. */
export interface BurnCard {
  card: CardMesh
  /** Scene time it leaves the hand (-inf: not in play this hand). */
  launchAt: number
  launched: boolean
  fromHand: boolean
  origin: THREE.Vector3
  /** Which burn of the schedule it is (asked of the dealer's hand as it launches). */
  scheduleIndex: number
  seed: number
  /** Scene time it started being swept off with the board (-inf while lying there). */
  leavingAt: number
}

export interface BoardRuntime {
  group: THREE.Group
  slots: BoardSlot[]
  visibleCount: number
  clearedAt: number
  /** Shared stand geometry/material, disposed with the scene. */
  disposables: Array<{ dispose(): void }>
  /**
   * When set, asked once as a card launches: write where it leaves the dealer's
   * hand (world) into `out` and return true, or return false to fly from the deck.
   */
  launch?: (slotIndex: number, out: THREE.Vector3) => boolean
  /** The same for a burn card (`scheduleIndex` = which burn of the current deal). */
  launchBurn?: (scheduleIndex: number, out: THREE.Vector3) => boolean
  /** How high (table units) a card hops on its way in: over another board lying between (run it twice, the second row). */
  hop: number
  /** Where the finished board goes: the deck (tableDeck.ts keeps it up to date). */
  sweepTo: { position: THREE.Vector3; yaw: number; size: number }
  /** Where the deck lies: cards nobody deals by hand come off the top of it, burns lie beside it. */
  deckTop: THREE.Vector3
  burnPile: { position: THREE.Vector3; yaw: number }
  /** Burn cards (one per street), and how many are in play this hand. */
  burns: BurnCard[]
  burnCount: number
  /** Scene time of the last animateBoardRuntime (frame-rate independent fades). */
  lastAnimAt: number
  /** The whole row steps back (run it twice: the run not being dealt). 1 = normal. */
  restDim: number
  /** Scene time restDim last changed (the row keeps drawing while it eases). */
  restDimAt: number
}

export interface BoardSyncOptions {
  /** A whole flop dealt in this sync goes out as one pile, turned and spread (main board only). */
  flopSpread?: boolean
  /** Burn cards to pitch before the new cards: seconds after the deal starts (same clock as dealOffsets). */
  burnOffsets?: readonly number[]
}

/**
 * The dealer's deck: one low point on the far felt, just right of the muck and
 * behind the far betting line. Hole cards and the board both launch from here.
 */
export const DEAL_DECK_POINT = new THREE.Vector3(0.45, FELT_TOP_Y + 0.05, -2.0)
/** Radians the board leans back toward the hero's seat (see BOARD_CARD_TILT). */
const BOARD_TILT = BOARD_CARD_TILT
/** How far the card's bottom edge sinks into its stand's slot. */
const STAND_SINK = 0
/** World Z of the card's bottom edge (where its stand sits) relative to the slot centre. */
const STAND_Z_OFFSET = (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_TILT)
/** Height of the group's centre so the tilted card's bottom edge rests in the stand. */
function proppedLift(angle: number, sink: number) {
  return Math.sin(angle) * BOARD_CARD_DEPTH * 0.5 + sink
}
/** Seconds a new board waits for the last one to start clearing. */
export const BOARD_CLEAR_SECONDS = 0.34
/** A board card is its full size this long after it leaves the deck. */
const BOARD_GROW_SECONDS = 0.2
/** The finished board swept in: pushed into a pile, turned over as one, slid home to the deck. */
export const BOARD_SWEEP_SECONDS = 1.1
const SWEEP_PUSH_SECONDS = 0.42
const SWEEP_TURN_SECONDS = 0.34
const SWEEP_SLIDE_FROM = 0.6
/**
 * The burn pile: face down on the far felt by the deck, in the gap between the
 * two far seats' lines (seats 4 and 5) and beyond the betting line, so neither
 * seat's folded cards land on it (they come to rest about 2.2 out, either side;
 * checked 2026-12-21). Its long side lies along that gap, each burn a little off
 * the one under it. (Burns are the deck's own size, tableDeck.ts, and lie beside it once there is a dealer.)
 */
export const BURN_PILE_POINT = new THREE.Vector3(0.6, FELT_TOP_Y + 0.006, -2.06)
const BURN_PILE_YAW = -0.28
/** Under reduced motion cards and burns are not flown in: they fade in (and out) over this long. */
export const REDUCED_MOTION_FADE_SECONDS = 0.28
/** The flop pile: gap between the cards (table units) while they lie on each other. */
const FLOP_PILE_GAP = 0.007

/** A rounded-rect frame (outer minus inner) lying flat on the XZ plane. */
function roundedFrameGeometry(width: number, depth: number, radius: number, border: number) {
  const outer = roundedCardShape(width + border * 2, depth + border * 2, radius + border)
  outer.holes.push(roundedCardShape(width, depth, radius))
  const geometry = new THREE.ShapeGeometry(outer, 6)
  geometry.rotateX(-Math.PI / 2)
  return geometry
}

/** Five community cards that deal out of the far side and flip onto the felt. */
export function createBoardRuntime(scene: THREE.Scene): BoardRuntime {
  const group = new THREE.Group()
  group.name = 'board-cards-3d'
  scene.add(group)

  // Winning cards get a thin gold rim hugging the card (in card-unit space, so
  // it tilts and lifts with the card) instead of any brightening of the face.
  const rimGeometry = roundedFrameGeometry(1.0, 88 / 63, CARD_CORNER_RADIUS, 0.07)

  // (The five slot guides are printed into the felt now: tableArt FELT_GUIDES.)

  // Each card leans back in a small dark-walnut stand with a brass lip, so it
  // reads as physically propped rather than floating.
  const standShape = roundedCardShape(BOARD_CARD_WIDTH * 1.08, BOARD_STAND_DEPTH, 0.045)
  const standGeometry = new THREE.ExtrudeGeometry(standShape, {
    depth: BOARD_STAND_HEIGHT,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
    bevelSegments: 2,
    curveSegments: 6,
  })
  standGeometry.rotateX(-Math.PI / 2)
  const standMaterial = new THREE.MeshStandardMaterial({ color: '#2e1c12', roughness: 0.42, metalness: 0.25 })
  const disposables: Array<{ dispose(): void }> = [rimGeometry, standGeometry, standMaterial]

  const slots: BoardSlot[] = BOARD_XS.map(x => {
    const card = createCardMesh(BOARD_CARD_WIDTH)
    card.propped = true
    card.boardPrint = true
    card.group.position.set(x, FELT_TOP_Y + 0.008, BOARD_Z)
    const stand = new THREE.Mesh(standGeometry, standMaterial)
    stand.name = 'board-card-stand'
    stand.position.set(x, FELT_TOP_Y + 0.002, BOARD_Z + STAND_Z_OFFSET)
    stand.castShadow = false
    stand.receiveShadow = true
    stand.visible = false
    group.add(stand)
    card.group.visible = false
    group.add(card.group)

    const highlightMaterial = new THREE.MeshBasicMaterial({
      color: '#f2c766',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
    const highlightMesh = new THREE.Mesh(rimGeometry, highlightMaterial)
    highlightMesh.name = 'board-card-winning-rim'
    highlightMesh.visible = false
    card.group.add(highlightMesh)

    return {
      card,
      key: '',
      dealtAt: Number.NEGATIVE_INFINITY,
      leavingAt: Number.NEGATIVE_INFINITY,
      highlighted: false,
      rabbit: false,
      dim: 1,
      highlightMaterial,
      highlightMesh,
      stand,
      origin: new THREE.Vector3(),
      launched: false,
      fromHand: false,
      slop: { x: 0, z: 0, yaw: 0 },
      spinSeed: 0,
      flipSide: 1,
      spreadIndex: -1,
      pileSeed: 0,
      dealSeconds: BOARD_DEAL_SECONDS,
      litAt: Number.NEGATIVE_INFINITY,
      sweatSeconds: 0,
      weight: 1,
      shimmerAt: Number.NEGATIVE_INFINITY,
    }
  })

  const burns: BurnCard[] = [0, 1, 2].map(index => {
    const card = createCardMesh(BOARD_CARD_WIDTH)
    card.group.name = 'burn-card'
    card.group.visible = false
    setCardFace(card, null)
    group.add(card.group)
    return {
      card,
      launchAt: Number.NEGATIVE_INFINITY,
      launched: false,
      fromHand: false,
      origin: new THREE.Vector3(),
      scheduleIndex: index,
      seed: 0,
      leavingAt: Number.NEGATIVE_INFINITY,
    }
  })

  return { group, slots, visibleCount: 0, clearedAt: Number.NEGATIVE_INFINITY, disposables, burns,
    sweepTo: { position: DEAL_DECK_POINT.clone(), yaw: 0, size: BOARD_CARD_WIDTH * 0.4 },
    deckTop: DEAL_DECK_POINT.clone(),
    hop: 0,
    burnPile: { position: BURN_PILE_POINT.clone(), yaw: BURN_PILE_YAW },
     burnCount: 0, lastAnimAt: Number.NEGATIVE_INFINITY, restDim: 1, restDimAt: Number.NEGATIVE_INFINITY }
}

/**
 * Fades a whole card (0 = gone, 1 = solid). Its materials only go see-through
 * while it is fading (the see-through programs are linked at load: the room's
 * fade warm-up card), and its contact shadow follows the face's opacity.
 */
export function setCardOpacity(card: CardMesh, opacity: number) {
  const fading = opacity < 0.999
  const edge = card.edgeMesh.material as THREE.MeshStandardMaterial
  for (const material of [card.faceMaterial, card.backMaterial, edge]) {
    if (material.transparent !== fading) {
      material.transparent = fading
      material.depthWrite = !fading
      material.needsUpdate = true
    }
    material.opacity = fading ? Math.max(0, opacity) : 1
  }
}

/** Face brightness of rabbit cards: clearly not part of the hand, still easy to read. */
const BOARD_RABBIT_DIM = 0.38

export function syncBoardRuntime(
  board: BoardRuntime,
  cards: ReadonlyArray<{ rank: string; suit: CardSuit; rabbit?: boolean }>,
  highlighted: ReadonlyArray<{ rank: string; suit: CardSuit }>,
  now: number,
  /** Scene time new cards may start dealing (e.g. once the bets are swept in). */
  notBefore = Number.NEGATIVE_INFINITY,
  /**
   * Seconds after the deal starts that each newly dealt card launches, in deal
   * order (a dealer avatar pitching them); default is a quick 0.16s stagger.
   */
  dealOffsets?: readonly number[],
  options: BoardSyncOptions = {}
): number | null {
  const count = Math.min(5, cards.length)
  let dealtThisSync = 0
  let startAt: number | null = null
  // A whole flop arriving in this one sync goes out as one pile (when the caller wants it).
  const pile = options.flopSpread === true && count >= 3 && [0, 1, 2].every(index => {
    const card = cards[index]
    return Boolean(card) && board.slots[index]!.key !== `${card!.rank}${card!.suit}`
  })
  board.slots.forEach((slot, index) => {
    const card = cards[index]
    if (!card || index >= count) {
      // A finished board is swept off (flip + slide to the muck) instead of
      // vanishing in one frame; animateBoardRuntime hides it when done.
      if (slot.key && slot.card.group.visible && slot.leavingAt === Number.NEGATIVE_INFINITY) {
        slot.leavingAt = now
        board.clearedAt = now
      }
      slot.key = ''
      slot.highlighted = false
      slot.rabbit = false
      slot.litAt = Number.NEGATIVE_INFINITY
      slot.shimmerAt = Number.NEGATIVE_INFINITY
      return
    }
    const key = `${card.rank}${card.suit}`
    if (slot.key !== key) {
      slot.key = key
      slot.leavingAt = Number.NEGATIVE_INFINITY
      // Flop cards deal together with a stagger; turn and river on their own.
      // A new deal waits for the previous board to finish clearing.
      const clearing = Math.max(0, board.clearedAt + BOARD_CLEAR_SECONDS + 0.12 - now)
      const base = Math.max(now + clearing, notBefore)
      const inPile = pile && index <= 2
      slot.dealtAt = base + (dealOffsets
        ? dealOffsets[Math.min(dealtThisSync, dealOffsets.length - 1)] ?? 0
        : inPile ? 0 : (pile ? dealtThisSync - 2 : dealtThisSync) * 0.16)
      slot.launched = false
      slot.fromHand = false
      slot.slop = getCardPlacementJitter(`board:${index}:${key}`)
      slot.spinSeed = motionUnit(hashMotionSeed(`board:${index}:${key}`), 1)
      slot.spreadIndex = inPile ? index : -1
      slot.dealSeconds = inPile ? FLOP_SPREAD_SECONDS : BOARD_DEAL_SECONDS
      slot.litAt = Number.NEGATIVE_INFINITY
      slot.sweatSeconds = 0
      slot.weight = 1
      slot.shimmerAt = Number.NEGATIVE_INFINITY
      if (inPile && index === 0) {
        slot.pileSeed = slot.spinSeed
      }
      // Rabbit cards are dimmed from the moment they are dealt (the room only
      // draws while something moves, so a fade after landing might never run).
      slot.dim = card.rabbit === true ? BOARD_RABBIT_DIM : 1
      slot.card.faceMaterial.color.setScalar(slot.dim)
      startAt = base
      dealtThisSync += 1
      setCardFace(slot.card, { rank: card.rank, suit: card.suit })
    }
    slot.card.group.visible = true
    slot.rabbit = card.rabbit === true
    slot.highlighted = !slot.rabbit && highlighted.some(item => item.rank === card.rank && item.suit === card.suit)
  })
  if (pile) {
    // The pile flies on slot 0's seed and is turned the same way round.
    const seed = board.slots[0]!.spinSeed
    for (let index = 0; index < 3; index += 1) {
      board.slots[index]!.pileSeed = seed
      board.slots[index]!.flipSide = board.slots[0]!.flipSide
    }
  }
  // Burn cards for the streets dealt now, on the same clock. A fresh flop starts a fresh pile.
  if (startAt !== null && options.burnOffsets && options.burnOffsets.length > 0) {
    if (board.slots[0]!.dealtAt >= startAt && board.burnCount > 0) {
      for (const burn of board.burns) burn.card.group.visible = false
      board.burnCount = 0
    }
    options.burnOffsets.forEach((offset, scheduleIndex) => {
      if (board.burnCount >= board.burns.length) return
      const burn = board.burns[board.burnCount]!
      board.burnCount += 1
      burn.launchAt = startAt! + offset
      burn.launched = false
      burn.fromHand = false
      burn.scheduleIndex = scheduleIndex
      burn.leavingAt = Number.NEGATIVE_INFINITY
      burn.seed = motionUnit(hashMotionSeed(`burn:${board.burnCount}:${cards.map(card => `${card.rank}${card.suit}`).join('')}`), 1)
      burn.card.group.visible = true
    })
  }
  if (count === 0 && board.burnCount > 0) {
    // The hand is over: the burn pile goes to the muck with the board.
    board.burns.forEach((burn, index) => {
      if (burn.card.group.visible && burn.leavingAt === Number.NEGATIVE_INFINITY) burn.leavingAt = now + 0.05 + index * 0.03
    })
    board.burnCount = 0
    board.clearedAt = now
  }
  board.visibleCount = count
  // When the new cards' deal begins (null when nothing new was dealt).
  return startAt
}

const scratch = new THREE.Vector3()
const slotTarget = new THREE.Vector3()
const pileTarget = new THREE.Vector3()
const cardNormal = new THREE.Vector3()
const cardEuler = new THREE.Euler()
const boardTurn = createBoardTurnSample()
const flopSpread = createFlopSpreadSample()
const burnSample = createDealtCardSample()

/**
 * Seconds from a board card leaving the hand to lying at rest (slide, turn,
 * rock: see sampleBoardCardTurn for how that time is shared out). Reveal
 * timing elsewhere counts on this total; retune the shares, not the total.
 * (A flop dealt as one pile takes FLOP_SPREAD_SECONDS instead: see BoardSlot.dealSeconds.)
 */
export const BOARD_DEAL_SECONDS = BOARD_CARD_DEAL_SECONDS
/** How far toward the seated player (of its resting spot) a board card lies face down before it is turned. */
const BOARD_FACE_DOWN_FORWARD = 0.16
/** A single board card swings in through this line, clear of the far edges of the cards on the felt. */
const BOARD_APPROACH_Z = -1.25
/** Share of the turn's rock (BOARD_TURN_ROCK, sized for the old upright board) the low-lying card dips by. */
const BOARD_ROCK_SHARE = 0.6

/** Face brightness of board cards outside the winning hand once the winners are lit. */
const BOARD_LOSER_DIM = 0.55
/** How fast (per second) a board card's face eases to its new brightness (the old 0.12 a frame at 60 fps). */
const BOARD_DIM_RATE = 7.7
/**
 * The winning hand's board cards wear a faint, steady warm rim (the owner found
 * the old pulsing gold one too much): it fades in over WIN_RIM_FADE_SECONDS.
 */
export const WIN_RIM_OPACITY = 0.3
const WIN_RIM_FADE_SECONDS = 0.45

/** Where board slot `index` comes to rest (its spot plus the slop it was set down with), into `out`. */
function getSlotRest(slot: BoardSlot, index: number, out: THREE.Vector3) {
  // A dealt card never lands dead on its mark. The in-plane turn would dip
  // one bottom corner of the propped card into the felt, so it rides up by that much.
  const slop = slot.slop
  const slopLift = Math.abs(slop.yaw) * (BOARD_CARD_WIDTH / 2) * Math.sin(BOARD_TILT)
  return out.set(BOARD_XS[index]! + slop.x, FELT_TOP_Y + 0.008 + slopLift, BOARD_Z + slop.z)
}

/**
 * A board card's deal progress (0..1) at scene `time`. With a sweat it slides
 * out face down as ever, then lies still on its spot for `sweatSeconds`
 * before it is turned (the clock simply stops at the end of the slide).
 */
export function getBoardSlotProgress(slot: Pick<BoardSlot, 'dealtAt' | 'dealSeconds' | 'sweatSeconds' | 'spreadIndex'>, time: number) {
  let elapsed = time - slot.dealtAt
  if (slot.sweatSeconds > 0 && slot.spreadIndex < 0) {
    const slideEnd = slot.dealSeconds * BOARD_TURN_SLIDE_END
    if (elapsed > slideEnd) elapsed = Math.max(slideEnd, elapsed - slot.sweatSeconds)
  }
  return THREE.MathUtils.clamp(elapsed / slot.dealSeconds, 0, 1)
}

/** One slow pass of light along the rims of a rare hand's cards, then the rim is steady again. */
export const RIM_SHIMMER_SECONDS = 2.2
const RIM_SHIMMER_PEAK = 0.42
const RIM_SHIMMER_STEP_SECONDS = 0.13
const RIM_SHIMMER_PULSE_SECONDS = 0.7

/** Extra rim opacity `since` seconds into a shimmer, for the card at `order` (left to right). */
export function getRimShimmer(since: number, order: number): number {
  if (!(since >= 0) || since >= RIM_SHIMMER_SECONDS) return 0
  // Two soft passes, the second fainter, each a sine bump running left to right.
  let total = 0
  for (const [start, level] of [[0, 1], [0.95, 0.55]] as const) {
    const local = (since - start - order * RIM_SHIMMER_STEP_SECONDS) / RIM_SHIMMER_PULSE_SECONDS
    if (local > 0 && local < 1) total += RIM_SHIMMER_PEAK * level * Math.sin(local * Math.PI) ** 2
  }
  return total
}

export function animateBoardRuntime(board: BoardRuntime, time: number, reducedMotion: boolean) {
  const dt = Number.isFinite(board.lastAnimAt) ? Math.min(0.25, Math.max(0, time - board.lastAnimAt)) : 1
  board.lastAnimAt = time
  const winnersLit = board.slots.some(slot => slot.highlighted && slot.card.group.visible && slot.leavingAt === Number.NEGATIVE_INFINITY)
  let litOrder = 0
  board.slots.forEach((slot, index) => {
    const group = slot.card.group
    if (!group.visible) {
      slot.stand.visible = false
      return
    }
    const slop = slot.slop
    getSlotRest(slot, index, slotTarget)

    if (slot.leavingAt !== Number.NEGATIVE_INFINITY) {
      if (reducedMotion) {
        // No sweep: the board simply fades where it lies.
        const fade = THREE.MathUtils.clamp((time - slot.leavingAt) / REDUCED_MOTION_FADE_SECONDS, 0, 1)
        slot.highlightMesh.visible = false
        if (fade >= 1) {
          group.visible = false
          slot.leavingAt = Number.NEGATIVE_INFINITY
          setCardOpacity(slot.card, 1)
          return
        }
        setCardOpacity(slot.card, 1 - THREE.MathUtils.smoothstep(fade, 0, 1))
        return
      }
      // Swept in like a dealer does it: from the far right the cards are pushed one onto the next
      // into a pile on the first spot, the pile is turned over as one, and it slides home to the deck.
      const since = time - slot.leavingAt
      slot.stand.visible = false
      slot.highlightMesh.visible = false
      if (since >= BOARD_SWEEP_SECONDS) {
        group.visible = false
        slot.leavingAt = Number.NEGATIVE_INFINITY
        setCardBend(slot.card, 0)
        group.scale.setScalar(BOARD_CARD_WIDTH)
        return
      }
      const last = BOARD_XS.length - 1
      const push = THREE.MathUtils.smoothstep(since / SWEEP_PUSH_SECONDS, 0, 1)
      const front = THREE.MathUtils.lerp(BOARD_XS[last]! + 0.1, BOARD_XS[0]!, push)
      // It lies still until the pushed cards reach it, then goes along on top of the next.
      const x = Math.min(slotTarget.x, front + index * 0.012)
      const flatFrom = SWEEP_PUSH_SECONDS * 0.8 * (1 - index / last)
      const lean = BOARD_TILT * (1 - THREE.MathUtils.smoothstep(since, flatFrom - 0.12, flatFrom + 0.04))
      const turnT = THREE.MathUtils.clamp((since - SWEEP_PUSH_SECONDS) / SWEEP_TURN_SECONDS, 0, 1)
      const flip = Math.PI * (0.4 * THREE.MathUtils.smoothstep(turnT, 0, 1) + 0.6 * Math.pow(turnT, 2.2))
      const bend = -0.75 * getTurnBend(turnT)
      const slideT = THREE.MathUtils.clamp((since - SWEEP_SLIDE_FROM) / (BOARD_SWEEP_SECONDS - SWEEP_SLIDE_FROM), 0, 1)
      const slide = 1 - Math.pow(1 - THREE.MathUtils.smoothstep(slideT, 0, 1), 1.35)
      const home = board.sweepTo
      const size = BOARD_CARD_WIDTH + (home.size - BOARD_CARD_WIDTH) * slide
      const yaw = slop.yaw * (1 - push) + home.yaw * slide
      cardEuler.set(lean, yaw, flip)
      cardNormal.set(0, 1, 0).applyEuler(cardEuler)
      const stack = (index + 0.5) * FLOP_PILE_GAP * (0.3 + 0.7 * THREE.MathUtils.smoothstep(slotTarget.x - x, 0, 0.2))
      group.position.set(
        x + (home.position.x - x) * slide + cardNormal.x * stack,
        FELT_TOP_Y + 0.008 + (BOARD_CARD_DEPTH / 2) * Math.sin(lean) + size * getTurnedCardLift(flip, bend)
          + cardNormal.y * stack + 5 * FLOP_PILE_GAP * Math.max(0, -cardNormal.y) + 0.05 * THREE.MathUtils.smoothstep(slide, 0.85, 1),
        slotTarget.z + (home.position.z - slotTarget.z) * slide + cardNormal.z * stack
      )
      group.rotation.set(lean, yaw, flip)
      group.scale.setScalar(size)
      setCardBend(slot.card, bend)
      return
    }

    group.scale.setScalar(BOARD_CARD_WIDTH)
    if (time < slot.dealtAt && !reducedMotion) {
      // Parked out of sight until the previous board has cleared.
      group.position.set(DEAL_DECK_POINT.x, -10, DEAL_DECK_POINT.z)
      slot.highlightMesh.visible = false
      slot.stand.visible = false
      return
    }
    // Under reduced motion it is simply there, faded in on its beat.
    setCardOpacity(slot.card, reducedMotion ? THREE.MathUtils.smoothstep((time - slot.dealtAt) / REDUCED_MOTION_FADE_SECONDS, 0, 1) : 1)
    const progress = reducedMotion ? 1 : getBoardSlotProgress(slot, time)
    if (!slot.launched) {
      // First frame in the air: ask where the dealer's hand is right now.
      slot.launched = true
      // (A flop pile leaves the hand as one: every card asks for the first card's release.)
      slot.fromHand = !reducedMotion && board.launch !== undefined && board.launch(slot.spreadIndex > 0 ? 0 : index, slot.origin)
      if (!slot.fromHand) slot.origin.copy(board.deckTop)
    }
    const origin = slot.origin
    // It leaves the deck a deck card and is its full (easy to read) board size by the time it is down.
    const out = reducedMotion ? 1 : THREE.MathUtils.smoothstep((time - slot.dealtAt) / BOARD_GROW_SECONDS, 0, 1)
    group.scale.setScalar(board.sweepTo.size + (BOARD_CARD_WIDTH - board.sweepTo.size) * out)
    if (slot.spreadIndex >= 0 && !reducedMotion) {
      // The flop as one pile (sampleFlopSpread): pitched face down onto the first spot,
      // turned over as one, then run out left to right, each card falling back onto its lean.
      const pileSlot = board.slots[0]!
      getSlotRest(pileSlot, 0, pileTarget)
      const sample = sampleFlopSpread(progress, slot.spreadIndex, slot.pileSeed, flopSpread)
      const flip = Math.PI * (1 - sample.turn)
      const lean = Math.max(0, BOARD_TILT * sample.lean)
      const pileZ = pileTarget.z + BOARD_FACE_DOWN_FORWARD * (1 - THREE.MathUtils.smoothstep(sample.turn, 0.1, 0.9))
      // Square on the pile, then its own little slop as it is spread out.
      const yaw = pileSlot.slop.yaw + (slop.yaw - pileSlot.slop.yaw) * sample.spread + sample.spin
      const spotX = pileTarget.x + (slotTarget.x - pileTarget.x) * sample.spread
      const spotY = pileTarget.y + (slotTarget.y - pileTarget.y) * sample.spread
      const spotZ = pileZ + (slotTarget.z - pileZ) * sample.spread
      group.rotation.set(lean, yaw, flip * slot.flipSide)
      // Stacked along the face normal, so the pile turns over as one block (never
      // interpenetrating on edge) and the card that ends on top is the one spread furthest.
      // Face down that order is upside down, so the whole pile rides up by its height.
      cardEuler.set(lean, yaw, flip * slot.flipSide)
      cardNormal.set(0, 1, 0).applyEuler(cardEuler)
      setCardBend(slot.card, sample.bend, sample.flex)
      const stack = slot.spreadIndex * FLOP_PILE_GAP * sample.stacked
      const pileRaise = 2 * FLOP_PILE_GAP * Math.max(0, -cardNormal.y)
      group.position.set(
        origin.x + (spotX - origin.x) * sample.travel + cardNormal.x * stack,
        spotY + (origin.y - spotY) * sample.height + sample.lift
          + (BOARD_CARD_DEPTH / 2) * Math.sin(lean)
          + BOARD_CARD_WIDTH * getTurnedCardLift(flip, sample.bend)
          + cardNormal.y * stack + pileRaise,
        origin.z + (spotZ - origin.z) * sample.travel + cardNormal.z * stack
      )
    } else {
      // Pitched low and flat, face down, it lands short and slides to a stop just
      // in front of its spot; then it is turned over sideways, about its own long
      // axis like a dealer turns a card (it never stands up taller than half its
      // width, so it does not loom over the table mid-turn), is set back onto its
      // spot as it comes round, and settles onto its low lean toward the seated
      // player. The last frame is the resting pose exactly.
      const turn = sampleBoardCardTurn(progress, slot.spinSeed, boardTurn)
      // A heavy card (a river that turns the hand) rocks harder as it lands.
      if (slot.weight !== 1) turn.rock *= slot.weight
      const flip = Math.PI * (1 - turn.turn)
      // The lean comes in over the second half of the turn; the rock is a small dip of the raised edge.
      const lean = Math.max(0, BOARD_TILT * THREE.MathUtils.smoothstep(turn.turn, 0.45, 1) - turn.rock * BOARD_ROCK_SHARE)
      const restZ = slotTarget.z + BOARD_FACE_DOWN_FORWARD * (1 - THREE.MathUtils.smoothstep(turn.turn, 0.1, 0.9))
      // The turn and river come round behind the cards already lying there, never through them.
      const swing = index >= 3 && origin.z < 0.5 ? 2 * turn.travel * (1 - turn.travel) : 0
      group.position.set(
        origin.x + (slotTarget.x - origin.x) * turn.travel + swing * (slotTarget.x - (origin.x + slotTarget.x) / 2),
        slotTarget.y + (origin.y - slotTarget.y) * turn.height + turn.lift + board.hop * Math.sin(turn.travel * Math.PI)
          + (BOARD_CARD_DEPTH / 2) * Math.sin(lean)
          + BOARD_CARD_WIDTH * getTurnedCardLift(flip, turn.bend),
        origin.z + (restZ - origin.z) * turn.travel + swing * (BOARD_APPROACH_Z - (origin.z + restZ) / 2)
      )
      // (Euler XYZ: the turn about the card's long axis first, then its yaw, then the lean.)
      group.rotation.set(lean + turn.tiltX * 0.6, slop.yaw + turn.spin, flip * slot.flipSide + turn.tiltZ * 0.6)
      setCardBend(slot.card, turn.bend, turn.flex)
    }
    // The dark stands were removed: the card rests directly on the felt.
    slot.stand.visible = false

    // Winning cards rise a hair, one after another on a soft spring, and wear a faint
    // steady warm rim; the face itself is never brightened so ranks and suits stay crisp.
    if (slot.highlighted && progress >= 1) {
      if (slot.litAt === Number.NEGATIVE_INFINITY) slot.litAt = time
    } else {
      slot.litAt = Number.NEGATIVE_INFINITY
    }
    const lit = slot.litAt !== Number.NEGATIVE_INFINITY
    const litFor = lit ? time - slot.litAt : 0
    const rim = (lit ? WIN_RIM_OPACITY * THREE.MathUtils.smoothstep(litFor / WIN_RIM_FADE_SECONDS, 0, 1) : 0) +
      (reducedMotion ? 0 : getRimShimmer(time - slot.shimmerAt, index))
    slot.highlightMesh.visible = rim > 0.002
    slot.highlightMaterial.opacity = rim
    if (lit && !reducedMotion) group.position.y += getWinnerLift(litFor, litOrder)
    if (lit) litOrder += 1
    // Once the winning five are lit, the board cards that are not part of the
    // winning hand step back a little (cheap: one albedo scalar, no new draw).
    const dimTarget = (slot.rabbit
      ? BOARD_RABBIT_DIM
      : winnersLit && !slot.highlighted && progress >= 1 ? BOARD_LOSER_DIM : 1) * board.restDim
    const eased = expApproach(slot.dim, dimTarget, BOARD_DIM_RATE, dt)
    const dim = reducedMotion || Math.abs(dimTarget - eased) < 0.005 ? dimTarget : eased
    if (dim !== slot.dim) {
      slot.dim = dim
      slot.card.faceMaterial.color.setScalar(dim)
    }
  })
  animateBurnCards(board, time, reducedMotion)
}

/** True while a board card or a burn card is still moving or fading (the table is not still). */
export function isBoardMoving(board: BoardRuntime, time: number) {
  for (const slot of board.slots) {
    if (slot.card.group.visible && time < slot.dealtAt + slot.dealSeconds + slot.sweatSeconds + 0.3) return true
    if (slot.litAt !== Number.NEGATIVE_INFINITY && time < slot.litAt + 1) return true
    if (time - slot.shimmerAt < RIM_SHIMMER_SECONDS) return true
  }
  if (time - board.restDimAt < 1) return true
  for (const burn of board.burns) {
    if (burn.card.group.visible && (time < burn.launchAt + BURN_DEAL_SECONDS + 0.2 || burn.leavingAt !== Number.NEGATIVE_INFINITY)) return true
  }
  return false
}

/**
 * The burn pile: each burn card is pitched face down (a dealt card with less
 * spin) from the dealer's hand, or the deck, onto the pile beside the deck,
 * a little off the one under it, and goes to the muck with the board.
 */
function animateBurnCards(board: BoardRuntime, time: number, reducedMotion: boolean) {
  board.burns.forEach((burn, index) => {
    const group = burn.card.group
    if (!group.visible) return
    // Its place on the pile: a hair off the one under it, never quite square.
    const jitterX = (motionUnit(hashMotionSeed(`burn-x:${index}`), 1) - 0.5) * 0.04
    const jitterZ = (motionUnit(hashMotionSeed(`burn-z:${index}`), 1) - 0.5) * 0.04
    const restYaw = board.burnPile.yaw + (burn.seed - 0.5) * 0.16
    const size = board.sweepTo.size
    const pile = board.burnPile.position
    pileTarget.set(pile.x + jitterX, BURN_PILE_POINT.y + index * 0.004, pile.z + jitterZ)
    if (burn.leavingAt !== Number.NEGATIVE_INFINITY) {
      const leave = THREE.MathUtils.clamp((time - burn.leavingAt) / (reducedMotion ? REDUCED_MOTION_FADE_SECONDS : BOARD_CLEAR_SECONDS), 0, 1)
      if (leave >= 1) {
        group.visible = false
        burn.leavingAt = Number.NEGATIVE_INFINITY
        burn.launchAt = Number.NEGATIVE_INFINITY
        group.scale.setScalar(size)
        setCardOpacity(burn.card, 1)
        return
      }
      if (reducedMotion) {
        setCardOpacity(burn.card, 1 - THREE.MathUtils.smoothstep(leave, 0, 1))
        return
      }
      // Pushed back into the deck, squaring up as it goes.
      const slide = THREE.MathUtils.smoothstep(leave, 0, 1)
      group.position.lerpVectors(pileTarget, board.sweepTo.position, slide)
      group.position.y = pileTarget.y
      group.rotation.set(0, restYaw + (board.sweepTo.yaw - restYaw) * slide, Math.PI)
      group.scale.setScalar(size)
      return
    }
    if (time < burn.launchAt && !reducedMotion) {
      group.position.set(DEAL_DECK_POINT.x, -10, DEAL_DECK_POINT.z)
      return
    }
    setCardOpacity(burn.card, reducedMotion ? THREE.MathUtils.smoothstep((time - burn.launchAt) / REDUCED_MOTION_FADE_SECONDS, 0, 1) : 1)
    if (!burn.launched) {
      burn.launched = true
      burn.fromHand = !reducedMotion && board.launchBurn !== undefined && board.launchBurn(burn.scheduleIndex, burn.origin)
      if (!burn.fromHand) burn.origin.copy(board.deckTop)
    }
    const origin = burn.origin
    const progress = reducedMotion ? 1 : THREE.MathUtils.clamp((time - burn.launchAt) / BURN_DEAL_SECONDS, 0, 1)
    group.scale.setScalar(size)
    const dealt = sampleDealtCard(progress, burn.seed, BURN_SPIN_SCALE, burnSample)
    group.position.set(
      origin.x + (pileTarget.x - origin.x) * dealt.travel,
      pileTarget.y + (origin.y - pileTarget.y) * dealt.height + dealt.lift,
      origin.z + (pileTarget.z - origin.z) * dealt.travel
    )
    // Face down all the way: the burn is never seen.
    group.rotation.set(dealt.tiltX * 0.6, restYaw + dealt.spin, Math.PI + dealt.tiltZ * 0.6)
    setCardBend(burn.card, 0, dealt.flex)
  })
}

// ---------------------------------------------------------------------------
// Instanced face-down cards (draw-call budget)
// ---------------------------------------------------------------------------

/** Hidden layer for cards the batch draws (the camera never renders it). */
const CARD_BATCH_PROXY_LAYER = 3
const CARD_BATCH_CAPACITY = 96

/**
 * The opponents' resting, face-down hole cards all look alike: the same back print, the same
 * edge, the same shared geometry. Each frame the batch takes every such card (solid, back side
 * toward the camera, standard stock) and draws them all as two instanced meshes (back, edge):
 * two draws in the scene pass and two in the AO pass for the whole table instead of two and
 * two per card. Anything else (a card fading out, a card face up, the hero's own cards with
 * their own geometry) is left to draw itself, exactly as before. Same materials, same
 * matrices, so the same pixels.
 */
/** Plain face-down cards with no mesh of their own (the deck, tableDeck.ts): one matrix each, and one soft shadow for the lot. */
export interface LooseCards {
  count: number
  /** Backs before this one are covered by the cards on top: only their cut edges are drawn. */
  backFrom: number
  matrices: THREE.Matrix4[]
  shadow: THREE.Matrix4
  shadowOpacity: number
}

export interface CardBatch {
  back: THREE.InstancedMesh
  edge: THREE.InstancedMesh
  /** Contact shadows on the felt (opacity per card in the instance colour's red). */
  shadow: THREE.InstancedMesh
  /** The stock material each batched card must still be using (else it draws itself). */
  edgeColor: THREE.Color
}

export function createCardBatch(scene: THREE.Scene): CardBatch {
  const sample = createCardMesh(1)
  const geometry = getCardGeometry()
  const make = (shape: THREE.BufferGeometry, material: THREE.Material, name: string) => {
    const mesh = new THREE.InstancedMesh(shape, material, CARD_BATCH_CAPACITY)
    mesh.name = name
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.count = 0
    mesh.visible = false
    scene.add(mesh)
    return mesh
  }
  const edgeMaterialShared = sample.edgeMesh.material as THREE.MeshStandardMaterial
  // The contact shadow's look, with its opacity read per instance: the print is black,
  // so the instance colour only matters through the alpha it scales. (In the fragment
  // shader three exposes the instance colour as USE_COLOR / vColor.)
  const shadowMaterial = sample.shadowMesh.material
  shadowMaterial.opacity = 1
  shadowMaterial.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n#ifdef USE_COLOR\n\tdiffuseColor.a *= vColor.r;\n#endif'
    )
  }
  shadowMaterial.customProgramCacheKey = () => 'card-contact-shadow-instanced'
  const shadow = make(sample.shadowMesh.geometry, shadowMaterial, 'card-batch-shadows')
  shadow.receiveShadow = false
  shadow.renderOrder = sample.shadowMesh.renderOrder
  shadow.userData.contactShadow = true
  shadow.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CARD_BATCH_CAPACITY * 3).fill(1), 3)
  const batch: CardBatch = {
    back: make(geometry.back, sample.backMaterial, 'card-batch-backs'),
    edge: make(geometry.edge, edgeMaterialShared, 'card-batch-edges'),
    shadow,
    edgeColor: edgeMaterialShared.color.clone(),
  }
  sample.faceMaterial.dispose()
  return batch
}

function isDrawn(object: THREE.Object3D, scene: THREE.Scene) {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (node === scene) return true
    if (!node.visible) return false
  }
  return false
}

/** Call once per frame after cullHiddenCardSide has run for these cards. */
export function updateCardBatch(batch: CardBatch, cards: Iterable<CardMesh>, scene: THREE.Scene, loose?: LooseCards) {
  const geometry = getCardGeometry()
  const backTexture = getCasinoCardBackTexture()
  let backs = 0
  let edges = 0
  let shadows = 0
  const shadowTexture = getCardShadowTexture()
  const shadowTint = batch.shadow.instanceColor!.array as Float32Array
  for (const card of cards) {
    const back = card.backMesh
    const edge = card.edgeMesh
    const edgeMaterial = edge.material as THREE.MeshStandardMaterial
    const drawn = isDrawn(card.group, scene)
    // The cut edge: any solid card on the standard stock (face up or down).
    const edgeBatched = drawn && edges < CARD_BATCH_CAPACITY && edge.visible
      && edge.geometry === geometry.edge
      && !edgeMaterial.transparent && edgeMaterial.opacity === 1 && edgeMaterial.visible
      && edgeMaterial.color.equals(batch.edgeColor)
    // The printed back: only while it is the side toward the camera.
    const backBatched = drawn && backs < CARD_BATCH_CAPACITY
      && back.visible && !card.faceMesh.visible
      && back.geometry === geometry.back
      && card.backMaterial.map === backTexture
      && !card.backMaterial.transparent && card.backMaterial.opacity === 1 && card.backMaterial.visible
    // The contact shadow (placed and faded by cullHiddenCardSide).
    const shadowMesh = card.shadowMesh
    // Not the board's: those sit among the slot glows and stands, where the draw order of
    // transparent things shows (measured), so they keep their own draws.
    const shadowBatched = drawn && shadows < CARD_BATCH_CAPACITY && shadowMesh.visible
      && !card.boardPrint && !card.propped
      && shadowMesh.geometry === cardShadowGeometry && shadowMesh.material.map === shadowTexture
      && shadowMesh.material.visible
    back.layers.set(backBatched ? CARD_BATCH_PROXY_LAYER : 0)
    edge.layers.set(edgeBatched ? CARD_BATCH_PROXY_LAYER : 0)
    // Unbatched, it keeps its own draw on the far-detail layer (dropped on the low tiers, see drawBudget).
    shadowMesh.layers.set(shadowBatched ? CARD_BATCH_PROXY_LAYER : FAR_DETAIL_LAYER)
    if (!backBatched && !edgeBatched && !shadowBatched) continue
    card.group.updateWorldMatrix(true, false)
    if (shadowBatched) {
      shadowMesh.updateWorldMatrix(false, false)
      batch.shadow.setMatrixAt(shadows, shadowMesh.matrixWorld)
      const opacity = shadowMesh.material.opacity
      shadowTint[shadows * 3] = opacity
      shadowTint[shadows * 3 + 1] = opacity
      shadowTint[shadows * 3 + 2] = opacity
      shadows += 1
    }
    if (backBatched) {
      back.updateWorldMatrix(false, false)
      batch.back.setMatrixAt(backs, back.matrixWorld)
      backs += 1
    }
    if (edgeBatched) {
      edge.updateWorldMatrix(false, false)
      batch.edge.setMatrixAt(edges, edge.matrixWorld)
      edges += 1
    }
  }
  if (loose) {
    for (let index = 0; index < loose.count && backs < CARD_BATCH_CAPACITY && edges < CARD_BATCH_CAPACITY; index += 1) {
      if (index >= loose.backFrom) {
        batch.back.setMatrixAt(backs, loose.matrices[index]!)
        backs += 1
      }
      batch.edge.setMatrixAt(edges, loose.matrices[index]!)
      edges += 1
    }
    if (loose.shadowOpacity > 0.01 && shadows < CARD_BATCH_CAPACITY) {
      batch.shadow.setMatrixAt(shadows, loose.shadow)
      shadowTint.fill(loose.shadowOpacity * CARD_SHADOW_OPACITY, shadows * 3, shadows * 3 + 3)
      shadows += 1
    }
  }
  for (const [mesh, count] of [[batch.back, backs], [batch.edge, edges], [batch.shadow, shadows]] as const) {
    mesh.count = count
    mesh.visible = count > 0
    if (count > 0) mesh.instanceMatrix.needsUpdate = true
  }
  if (shadows > 0) batch.shadow.instanceColor!.needsUpdate = true
}
