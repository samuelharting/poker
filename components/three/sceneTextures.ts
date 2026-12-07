import * as THREE from 'three'
import { getSuitInk, type SuitColorMode } from '@/lib/suitColors'
import { isTexturePaintDeferred, queueTexturePaint } from './texturePaintQueue'

/**
 * Canvas-painted textures for the stylized desktop room. Everything is drawn at
 * runtime so the scene ships no image assets, and every texture is cached so
 * repeated cards/chips share one GPU upload.
 */

export type CardSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'

export const CARD_ASPECT = 88 / 63
const CARD_TEXTURE_WIDTH = 512
const CARD_TEXTURE_HEIGHT = Math.round(CARD_TEXTURE_WIDTH * CARD_ASPECT)

export type { SuitColorMode } from '@/lib/suitColors'

const textureCache = new Map<string, THREE.CanvasTexture>()
const redrawers = new Map<string, () => void>()
let fontsHooked = false

function getDisplayFontFamily() {
  if (typeof document === 'undefined') return 'Arial Black, sans-serif'
  const variable = getComputedStyle(document.documentElement)
    .getPropertyValue('--font-unbounded')
    .trim()
  return variable ? `${variable}, 'Arial Black', sans-serif` : "'Arial Black', sans-serif"
}

function hookFontsReady() {
  if (fontsHooked || typeof document === 'undefined' || !document.fonts) return
  fontsHooked = true
  void document.fonts.ready.then(() => {
    for (const [key, redraw] of redrawers) {
      redraw()
      const texture = textureCache.get(key)
      if (texture) texture.needsUpdate = true
    }
  })
}

function cachedCanvasTexture(
  key: string,
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
  options: {
    repeat?: boolean
    colorSpace?: THREE.ColorSpace
    /** No lettering in it: skip the repaint when web fonts finish loading. */
    fontFree?: boolean
    anisotropy?: number
    /**
     * A per-pixel bake nobody reads back: while a room is warming up it is
     * painted later (texturePaintQueue.ts) and the texture re-uploaded then.
     */
    deferPaint?: boolean
  } = {}
) {
  const cached = textureCache.get(key)
  if (cached) return cached

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable for scene textures.')

  const redraw = () => {
    context.clearRect(0, 0, width, height)
    draw(context, width, height)
  }
  const paintLater = options.deferPaint === true && isTexturePaintDeferred()
  if (!paintLater) redraw()
  if (!options.fontFree) {
    redrawers.set(key, redraw)
    hookFontsReady()
  }

  const texture = new THREE.CanvasTexture(canvas)
  if (paintLater) {
    queueTexturePaint(() => {
      redraw()
      texture.needsUpdate = true
    }, key)
  }
  texture.name = key
  // Cached for every table and seat: per-object disposal (disposeObject) must leave it alone.
  texture.userData.shared = true
  texture.colorSpace = options.colorSpace ?? THREE.SRGBColorSpace
  texture.anisotropy = options.anisotropy ?? 8
  if (options.repeat) {
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
  }
  // Static transform: skip the per-material, per-frame uv matrix rebuild.
  // Callers that set repeat/offset afterwards must call texture.updateMatrix().
  texture.matrixAutoUpdate = false
  texture.updateMatrix()
  textureCache.set(key, texture)
  return texture
}

function roundedRectPath(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  context.beginPath()
  context.moveTo(x + radius, y)
  context.arcTo(x + width, y, x + width, y + height, radius)
  context.arcTo(x + width, y + height, x, y + height, radius)
  context.arcTo(x, y + height, x, y, radius)
  context.arcTo(x, y, x + width, y, radius)
  context.closePath()
}

/** Draws a suit pip centred on (x, y) with the given height. */
export function drawSuit(
  context: CanvasRenderingContext2D,
  suit: CardSuit,
  x: number,
  y: number,
  size: number,
  color = getSuitInk(suit)
) {
  const s = size / 2
  context.save()
  context.translate(x, y)
  context.fillStyle = color
  context.beginPath()
  switch (suit) {
    case 'hearts':
      context.moveTo(0, s * 0.95)
      context.bezierCurveTo(-s * 0.25, s * 0.62, -s * 1.02, s * 0.2, -s * 0.98, -s * 0.36)
      context.bezierCurveTo(-s * 0.94, -s * 0.96, -s * 0.18, -s * 1.02, 0, -s * 0.46)
      context.bezierCurveTo(s * 0.18, -s * 1.02, s * 0.94, -s * 0.96, s * 0.98, -s * 0.36)
      context.bezierCurveTo(s * 1.02, s * 0.2, s * 0.25, s * 0.62, 0, s * 0.95)
      break
    case 'diamonds':
      context.moveTo(0, -s)
      context.quadraticCurveTo(s * 0.34, -s * 0.34, s * 0.78, 0)
      context.quadraticCurveTo(s * 0.34, s * 0.34, 0, s)
      context.quadraticCurveTo(-s * 0.34, s * 0.34, -s * 0.78, 0)
      context.quadraticCurveTo(-s * 0.34, -s * 0.34, 0, -s)
      break
    case 'spades':
      context.moveTo(0, -s)
      context.bezierCurveTo(s * 0.3, -s * 0.52, s * 1.02, -s * 0.2, s * 0.96, s * 0.3)
      context.bezierCurveTo(s * 0.9, s * 0.74, s * 0.36, s * 0.8, s * 0.08, s * 0.46)
      context.quadraticCurveTo(s * 0.14, s * 0.84, s * 0.4, s * 1)
      context.lineTo(-s * 0.4, s * 1)
      context.quadraticCurveTo(-s * 0.14, s * 0.84, -s * 0.08, s * 0.46)
      context.bezierCurveTo(-s * 0.36, s * 0.8, -s * 0.9, s * 0.74, -s * 0.96, s * 0.3)
      context.bezierCurveTo(-s * 1.02, -s * 0.2, -s * 0.3, -s * 0.52, 0, -s)
      break
    case 'clubs': {
      const r = s * 0.42
      context.arc(0, -s * 0.5, r, 0, Math.PI * 2)
      context.moveTo(-s * 0.46 + r, s * 0.08)
      context.arc(-s * 0.46, s * 0.08, r, 0, Math.PI * 2)
      context.moveTo(s * 0.46 + r, s * 0.08)
      context.arc(s * 0.46, s * 0.08, r, 0, Math.PI * 2)
      // Fill the joint where the three lobes meet (they leave a small hole there).
      context.moveTo(s * 0.3, -s * 0.02)
      context.arc(0, -s * 0.02, s * 0.3, 0, Math.PI * 2)
      context.fill()
      context.beginPath()
      context.moveTo(-s * 0.12, -s * 0.05)
      context.quadraticCurveTo(-s * 0.06, s * 0.72, -s * 0.42, s * 1)
      context.lineTo(s * 0.42, s * 1)
      context.quadraticCurveTo(s * 0.06, s * 0.72, s * 0.1, s * 0.05)
      break
    }
  }
  context.closePath()
  context.fill()
  context.restore()
}

function paintCardBase(context: CanvasRenderingContext2D, width: number, height: number) {
  const radius = width * 0.09
  // Stock-coloured ground under the printed face: the mesh edge and its rounded
  // corners run a hair past the artwork, and transparent (black) texels there
  // read as a dark outline around every card.
  context.fillStyle = '#ebe2cb'
  context.fillRect(0, 0, width, height)
  roundedRectPath(context, 1, 1, width - 2, height - 2, radius)
  const face = context.createLinearGradient(0, 0, width, height)
  face.addColorStop(0, '#fffdf6')
  face.addColorStop(1, '#f3e9d2')
  context.fillStyle = face
  context.fill()
  context.lineWidth = 3
  context.strokeStyle = 'rgba(80, 60, 30, 0.22)'
  context.stroke()
  // Paper: fine fibre flecks and a faint worn edge, so a card is stock, not a flat sticker.
  context.save()
  roundedRectPath(context, 1, 1, width - 2, height - 2, radius)
  context.clip()
  const random = seededRandom(0x9a9e12)
  for (let fleck = 0; fleck < 1400; fleck += 1) {
    const light = random() > 0.55
    context.fillStyle = light ? 'rgba(255, 255, 255, 0.35)' : 'rgba(120, 95, 50, 0.07)'
    const length = 2 + random() * 5
    context.save()
    context.translate(random() * width, random() * height)
    context.rotate(random() * Math.PI)
    context.fillRect(0, 0, length, 0.9)
    context.restore()
  }
  const wear = context.createLinearGradient(0, 0, 0, height)
  wear.addColorStop(0, 'rgba(120, 95, 50, 0.1)')
  wear.addColorStop(0.06, 'rgba(120, 95, 50, 0)')
  wear.addColorStop(0.94, 'rgba(120, 95, 50, 0)')
  wear.addColorStop(1, 'rgba(120, 95, 50, 0.12)')
  context.fillStyle = wear
  context.fillRect(0, 0, width, height)
  context.restore()
}

/**
 * A rounded, high-contrast card face: jumbo rank plus a suit pip in the top
 * corner, a big centre pip and a smaller mirrored index. Textures are cached per
 * suit-color mode so toggling four-color suits just swaps maps.
 */
export function getCardFaceTexture(rank: string, suit: CardSuit, mode: SuitColorMode = 'two') {
  return cachedCanvasTexture(`card-face-${mode}-${rank}-${suit}`, CARD_TEXTURE_WIDTH, CARD_TEXTURE_HEIGHT, (context, width, height) => {
    paintCardBase(context, width, height)
    const color = getSuitInk(suit, mode)
    const label = rank === 'T' ? '10' : rank
    const font = getDisplayFontFamily()

    context.fillStyle = color
    context.textAlign = 'center'
    context.textBaseline = 'alphabetic'
    const wide = label.length > 1
    const indexSize = wide ? width * 0.28 : width * 0.34
    // One index column (rank over a small pip), repeated rotated 180deg in the
    // opposite corner, with a single centred pip between them: the classic
    // balanced layout, so nothing crowds the corners or drifts off-centre.
    const drawIndex = () => {
      context.font = `800 ${indexSize}px ${font}`
      context.fillText(label, width * 0.19, height * 0.2)
      drawSuit(context, suit, width * 0.19, height * 0.285, width * 0.17, color)
    }
    drawIndex()
    drawSuit(context, suit, width * 0.5, height * 0.5, width * 0.42, color)

    context.save()
    context.translate(width, height)
    context.rotate(Math.PI)
    drawIndex()
    context.restore()
  })
}

/**
 * The community cards' face. They lie low on the felt and are read across the table at a shallow
 * angle, so the print is a TV-table one: one very large rank with its suit beside it at the far
 * (top) end, one big pip below, and no upside-down second index (nobody reads the board from the far side).
 */
const BOARD_PRINT_STRETCH = 1.22

export function getBoardCardFaceTexture(rank: string, suit: CardSuit, mode: SuitColorMode = 'two') {
  return cachedCanvasTexture(`card-board-face-${mode}-${rank}-${suit}`, CARD_TEXTURE_WIDTH, CARD_TEXTURE_HEIGHT, (context, width, height) => {
    paintCardBase(context, width, height)
    const color = getSuitInk(suit, mode)
    const label = rank === 'T' ? '10' : rank
    const wide = label.length > 1
    context.fillStyle = color
    context.textAlign = 'center'
    context.textBaseline = 'alphabetic'
    context.font = `800 ${wide ? width * 0.47 : width * 0.6}px ${getDisplayFontFamily()}`
    // Printed a little tall (BOARD_PRINT_STRETCH): seen along the felt it comes out in proportion.
    context.save()
    context.scale(1, BOARD_PRINT_STRETCH)
    const row = (y: number) => (height * y) / BOARD_PRINT_STRETCH
    context.fillText(label, wide ? width * 0.33 : width * 0.3, row(0.43))
    drawSuit(context, suit, wide ? width * 0.78 : width * 0.72, row(0.26), wide ? width * 0.3 : width * 0.38, color)
    drawSuit(context, suit, width * 0.5, row(0.72), width * 0.5, color)
    context.restore()
  })
}

/**
 * The hero's own hole cards. They are looked at by bending one end up off the rail, so only that
 * end is ever read: each end carries one jumbo index, the rank with its suit beside it, filling
 * the lifted strip (HOLE_PRINT_STRIP of the card's length), and the middle a single pip. The two
 * ends are the same print turned round, like any card.
 */
export const HOLE_PRINT_STRIP = 0.36

export function getHoleCardFaceTexture(rank: string, suit: CardSuit, mode: SuitColorMode = 'two') {
  return cachedCanvasTexture(`card-hole-face-${mode}-${rank}-${suit}`, CARD_TEXTURE_WIDTH, CARD_TEXTURE_HEIGHT, (context, width, height) => {
    paintCardBase(context, width, height)
    const color = getSuitInk(suit, mode)
    const label = rank === 'T' ? '10' : rank
    const wide = label.length > 1
    const font = getDisplayFontFamily()
    const strip = height * HOLE_PRINT_STRIP
    const drawIndex = () => {
      context.fillStyle = color
      context.textAlign = 'center'
      context.textBaseline = 'alphabetic'
      // The rank stands as tall as the strip allows; a "10" is set narrower so its suit still fits beside it.
      context.font = `800 ${wide ? width * 0.4 : width * 0.47}px ${font}`
      context.fillText(label, wide ? width * 0.27 : width * 0.22, strip * 0.82)
      drawSuit(context, suit, wide ? width * 0.68 : width * 0.58, strip * 0.52, wide ? width * 0.27 : width * 0.31, color)
    }
    drawIndex()
    drawSuit(context, suit, width * 0.5, height * 0.5, width * 0.26, color)
    context.save()
    context.translate(width, height)
    context.rotate(Math.PI)
    drawIndex()
    context.restore()
  })
}

/** Stylized ruby card back with a cream frame, lattice and brass medallion. */
export function getCardBackTexture() {
  return cachedCanvasTexture('card-back', CARD_TEXTURE_WIDTH, CARD_TEXTURE_HEIGHT, (context, width, height) => {
    const radius = width * 0.09
    context.fillStyle = '#efe4cb'
    context.fillRect(0, 0, width, height)
    roundedRectPath(context, 1, 1, width - 2, height - 2, radius)
    context.fillStyle = '#fff4de'
    context.fill()

    const inset = width * 0.07
    roundedRectPath(context, inset, inset, width - inset * 2, height - inset * 2, radius * 0.6)
    const body = context.createLinearGradient(0, 0, 0, height)
    body.addColorStop(0, '#c9303f')
    body.addColorStop(1, '#8e1a2b')
    context.fillStyle = body
    context.fill()

    context.save()
    context.clip()
    context.strokeStyle = 'rgba(255, 214, 150, 0.22)'
    context.lineWidth = 3
    const step = width * 0.11
    for (let offset = -height; offset < width + height; offset += step) {
      context.beginPath()
      context.moveTo(offset, 0)
      context.lineTo(offset + height, height)
      context.moveTo(offset, height)
      context.lineTo(offset + height, 0)
      context.stroke()
    }
    context.restore()

    context.lineWidth = 4
    context.strokeStyle = 'rgba(255, 226, 170, 0.75)'
    roundedRectPath(context, inset * 1.6, inset * 1.6, width - inset * 3.2, height - inset * 3.2, radius * 0.45)
    context.stroke()

    const cx = width / 2
    const cy = height / 2
    const medallion = context.createRadialGradient(cx - 10, cy - 12, 4, cx, cy, width * 0.24)
    medallion.addColorStop(0, '#ffe7ad')
    medallion.addColorStop(0.7, '#d9a441')
    medallion.addColorStop(1, '#9c6f22')
    context.fillStyle = medallion
    context.beginPath()
    context.arc(cx, cy, width * 0.2, 0, Math.PI * 2)
    context.fill()
    context.lineWidth = 3
    context.strokeStyle = '#6d4a13'
    context.stroke()
    drawSuit(context, 'spades', cx, cy + 2, width * 0.2, '#5a1320')
  })
}

export const CHIP_DENOMINATIONS = [
  { body: '#e2505c', spot: '#fff4de', rim: '#8e1a2b' },
  { body: '#3f7fe0', spot: '#fff4de', rim: '#1d3f7a' },
  { body: '#1faa76', spot: '#fff4de', rim: '#0b5e47' },
  { body: '#23272e', spot: '#f2c766', rim: '#0a0c10' },
  { body: '#8e6cf0', spot: '#fff4de', rim: '#4a33a0' },
] as const

/** Chip side band: body colour with the classic rectangular edge spots. */
export function getChipEdgeTexture(index: number) {
  const style = CHIP_DENOMINATIONS[index % CHIP_DENOMINATIONS.length]!
  return cachedCanvasTexture(`chip-edge-${index}`, 256, 32, (context, width, height) => {
    context.fillStyle = style.body
    context.fillRect(0, 0, width, height)
    // Six slim inlay stripes with a hairline seam top and bottom: reads as a
    // moulded chip edge, and stays a stripe (not a checkerboard) in a stack.
    context.fillStyle = style.spot
    const spots = 6
    for (let spot = 0; spot < spots; spot += 1) {
      const pitch = width / spots
      context.fillRect(spot * pitch + pitch * 0.32, 4, pitch * 0.36, height - 8)
    }
    context.fillStyle = style.rim
    context.fillRect(0, 0, width, 4)
    context.fillRect(0, height - 4, width, 4)
    context.fillStyle = 'rgba(0,0,0,0.18)'
    context.fillRect(0, 0, width, 3)
    context.fillRect(0, height - 3, width, 3)
  })
}

/** Chip face: rim spots, inner ring and a centred inlay disc. */
export function getChipFaceTexture(index: number) {
  const style = CHIP_DENOMINATIONS[index % CHIP_DENOMINATIONS.length]!
  return cachedCanvasTexture(`chip-face-${index}`, 256, 256, (context, width) => {
    const c = width / 2
    context.fillStyle = style.body
    context.beginPath()
    context.arc(c, c, c, 0, Math.PI * 2)
    context.fill()

    context.fillStyle = style.spot
    for (let spot = 0; spot < 8; spot += 1) {
      const angle = (spot / 8) * Math.PI * 2
      context.save()
      context.translate(c + Math.cos(angle) * c * 0.84, c + Math.sin(angle) * c * 0.84)
      context.rotate(angle)
      context.fillRect(-c * 0.1, -c * 0.16, c * 0.2, c * 0.32)
      context.restore()
    }

    context.strokeStyle = style.spot
    context.lineWidth = c * 0.05
    context.setLineDash([c * 0.12, c * 0.08])
    context.beginPath()
    context.arc(c, c, c * 0.58, 0, Math.PI * 2)
    context.stroke()
    context.setLineDash([])

    // Ivory inlay (never paper white): it sits under the key spot on every
    // chip on the table and was the brightest thing in the frame.
    const inlay = context.createRadialGradient(c - c * 0.09, c - c * 0.09, 2, c, c, c * 0.5)
    inlay.addColorStop(0, '#eee3c6')
    inlay.addColorStop(1, '#d8c9a4')
    context.fillStyle = inlay
    context.beginPath()
    context.arc(c, c, c * 0.44, 0, Math.PI * 2)
    context.fill()
    // Moulded ring around the inlay and a fine outer rim line.
    context.lineWidth = c * 0.03
    context.strokeStyle = style.rim
    context.beginPath()
    context.arc(c, c, c * 0.455, 0, Math.PI * 2)
    context.stroke()
    context.lineWidth = c * 0.025
    context.strokeStyle = 'rgba(0, 0, 0, 0.28)'
    context.beginPath()
    context.arc(c, c, c * 0.985, 0, Math.PI * 2)
    context.stroke()
    // Inner spade mark on the inlay and a ring of tiny pips.
    drawSuit(context, 'spades', c, c + c * 0.02, c * 0.3, style.rim)
    context.fillStyle = style.rim
    for (let pip = 0; pip < 24; pip += 1) {
      const angle = (pip / 24) * Math.PI * 2
      context.beginPath()
      context.arc(c + Math.cos(angle) * c * 0.36, c + Math.sin(angle) * c * 0.36, c * 0.014, 0, Math.PI * 2)
      context.fill()
    }
    // Fine mould grain so the plastic is not perfectly flat colour.
    const random = seededRandom(0xc41b + index)
    for (let speck = 0; speck < 900; speck += 1) {
      context.fillStyle = random() > 0.5 ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.06)'
      context.fillRect(random() * width, random() * width, 1.5, 1.5)
    }
  })
}

export interface FeltLayout {
  /** Felt ellipse semi-axes in world units. */
  semiX: number
  semiZ: number
  /** Betting line ellipse semi-axes. */
  lineX: number
  lineZ: number
  /** Board card guide centres (world X) and size. */
  boardXs: readonly number[]
  boardZ: number
  cardWidth: number
  cardDepth: number
}

/**
 * The printed felt: radial light pool, woven fibre noise, gold betting line,
 * card guides, a crest and table name. UVs map the felt ellipse bounding box.
 */
export function getFeltTexture(layout: FeltLayout) {
  const width = 2048
  const height = Math.round(width * (layout.semiZ / layout.semiX))
  return cachedCanvasTexture('felt-print', width, height, (context) => {
    const toX = (worldX: number) => ((worldX + layout.semiX) / (layout.semiX * 2)) * width
    const toY = (worldZ: number) => ((worldZ + layout.semiZ) / (layout.semiZ * 2)) * height
    const scaleX = width / (layout.semiX * 2)
    const scaleY = height / (layout.semiZ * 2)

    const pool = context.createRadialGradient(width / 2, height * 0.46, height * 0.08, width / 2, height / 2, width * 0.56)
    pool.addColorStop(0, '#1caf80')
    pool.addColorStop(0.55, '#128c66')
    pool.addColorStop(1, '#0a5541')
    context.fillStyle = pool
    context.fillRect(0, 0, width, height)

    let seed = 0x5eed
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    context.globalAlpha = 0.07
    for (let fibre = 0; fibre < 26000; fibre += 1) {
      const x = random() * width
      const y = random() * height
      context.fillStyle = random() > 0.5 ? '#ffffff' : '#00140e'
      context.fillRect(x, y, 1 + random() * 3, 1)
    }
    context.globalAlpha = 1

    // Low-frequency cloth mottling and a few worn patches where hands rest.
    for (let blotch = 0; blotch < 70; blotch += 1) {
      const bx = random() * width
      const by = random() * height
      const br = width * (0.03 + random() * 0.06)
      const blot = context.createRadialGradient(bx, by, 0, bx, by, br)
      const light = random() > 0.5
      blot.addColorStop(0, light ? 'rgba(120, 255, 200, 0.045)' : 'rgba(0, 20, 12, 0.06)')
      blot.addColorStop(1, 'rgba(0, 0, 0, 0)')
      context.fillStyle = blot
      context.fillRect(bx - br, by - br, br * 2, br * 2)
    }

    // Printed pinstripe just inside the rail, like a casino layout's border.
    context.save()
    context.strokeStyle = 'rgba(255, 223, 150, 0.28)'
    context.lineWidth = 3
    context.beginPath()
    context.ellipse(width / 2, height / 2, width / 2 - 34, height / 2 - 34, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = 'rgba(0, 30, 20, 0.35)'
    context.lineWidth = 10
    context.beginPath()
    context.ellipse(width / 2, height / 2, width / 2 - 48, height / 2 - 48, 0, 0, Math.PI * 2)
    context.stroke()
    context.restore()

    context.save()
    context.strokeStyle = 'rgba(255, 223, 150, 0.55)'
    context.lineWidth = 7
    context.beginPath()
    context.ellipse(width / 2, height / 2, layout.lineX * scaleX, layout.lineZ * scaleY, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = 'rgba(255, 223, 150, 0.2)'
    context.lineWidth = 3
    context.beginPath()
    context.ellipse(width / 2, height / 2, layout.lineX * scaleX + 22, layout.lineZ * scaleY + 22, 0, 0, Math.PI * 2)
    context.stroke()
    context.restore()

    // Board slot outlines live in 3D (cardMeshes' slotOutlines) so they never
    // double up with a printed guide; the felt only carries a soft dish under them.
    const cardW = layout.cardWidth * scaleX
    const cardH = layout.cardDepth * scaleY
    for (const worldX of layout.boardXs) {
      roundedRectPath(context, toX(worldX) - cardW / 2, toY(layout.boardZ) - cardH / 2, cardW, cardH, cardW * 0.1)
      context.fillStyle = 'rgba(0, 24, 16, 0.12)'
      context.fill()
    }

    const font = getDisplayFontFamily()
    const crestY = toY(layout.boardZ) + cardH / 2 + height * 0.14
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    // Printed house crest: a gold medallion ring with a spade and the game name
    // on a gentle arc beneath. Faint, so chips and cards stay the brightest
    // things on the felt.
    const crestRadius = height * 0.05
    const crestCenterY = crestY - height * 0.035
    context.strokeStyle = 'rgba(255, 226, 160, 0.24)'
    context.lineWidth = 5
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius, 0, Math.PI * 2)
    context.stroke()
    context.lineWidth = 2
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius * 0.8, 0, Math.PI * 2)
    context.stroke()
    drawSuit(context, 'spades', width / 2, crestCenterY + 2, crestRadius * 0.95, 'rgba(255, 226, 160, 0.24)')
    for (const side of [-1, 1]) {
      context.strokeStyle = 'rgba(255, 226, 160, 0.2)'
      context.lineWidth = 3
      context.beginPath()
      context.moveTo(width / 2 + side * crestRadius * 1.35, crestCenterY)
      context.lineTo(width / 2 + side * crestRadius * 4.2, crestCenterY)
      context.stroke()
      drawSuit(context, side < 0 ? 'hearts' : 'diamonds', width / 2 + side * crestRadius * 4.6, crestCenterY, crestRadius * 0.42, 'rgba(255, 226, 160, 0.2)')
    }
    // The room already says POKER NIGHT (neon + HUD); the felt just names the
    // game. Embroidered look: a dark drop under a warm gold fill, wide tracking
    // and a straight baseline so it reads from the seat.
    const label = 'NO LIMIT HOLD’EM'
    const fontSize = height * 0.03
    context.font = `700 ${fontSize}px ${font}`
    const tracking = fontSize * 0.3
    const letters = [...label]
    const widths = letters.map(letter => context.measureText(letter).width + tracking)
    const total = widths.reduce((sum, value) => sum + value, 0) - tracking
    const baseY = crestCenterY + crestRadius * 1.9
    let cursor = -total / 2
    letters.forEach((letter, index) => {
      const advance = widths[index]!
      const mid = cursor + (advance - tracking) / 2
      cursor += advance
      context.save()
      context.translate(width / 2 + mid, baseY)
      // Embroidered, not extruded: a faint, tight shade under a softer gold fill.
      context.fillStyle = 'rgba(0, 28, 18, 0.22)'
      context.fillText(letter, 0.7, 1.2)
      context.fillStyle = 'rgba(255, 228, 165, 0.5)'
      context.fillText(letter, 0, 0)
      context.restore()
    })

    const crestTopY = toY(layout.boardZ) - cardH / 2 - height * 0.12
    for (const [index, suit] of (['spades', 'hearts', 'clubs', 'diamonds'] as const).entries()) {
      drawSuit(
        context,
        suit,
        width / 2 + (index - 1.5) * height * 0.06,
        crestTopY,
        height * 0.036,
        'rgba(255, 236, 190, 0.18)'
      )
    }

    const vignette = context.createRadialGradient(width / 2, height / 2, height * 0.3, width / 2, height / 2, width * 0.52)
    vignette.addColorStop(0, 'rgba(0,0,0,0)')
    vignette.addColorStop(1, 'rgba(0, 20, 14, 0.5)')
    context.fillStyle = vignette
    context.fillRect(0, 0, width, height)
  })
}

/** Small tileable leather grain used as a bump map on the rail. */
export function getLeatherBumpTexture() {
  return cachedCanvasTexture('leather-bump', 256, 256, (context, width, height) => {
    context.fillStyle = '#808080'
    context.fillRect(0, 0, width, height)
    let seed = 0x1ea7
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0x100000000
    }
    for (let blob = 0; blob < 900; blob += 1) {
      const shade = Math.round(96 + random() * 80)
      context.fillStyle = `rgb(${shade},${shade},${shade})`
      context.beginPath()
      context.arc(random() * width, random() * height, 1 + random() * 3.2, 0, Math.PI * 2)
      context.fill()
    }
  }, { repeat: true, colorSpace: THREE.NoColorSpace })
}

function seededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/** Fine tileable cloth weave, used as a bump map on the felt at a high repeat. */
export function getFeltWeaveTexture() {
  return cachedCanvasTexture('felt-weave', 64, 64, (context, width, height) => {
    context.fillStyle = '#808080'
    context.fillRect(0, 0, width, height)
    // Over-under twill: alternating short horizontal and vertical threads.
    for (let y = 0; y < height; y += 4) {
      for (let x = 0; x < width; x += 4) {
        const over = ((x + y) / 4) % 2 === 0
        context.fillStyle = over ? '#9c9c9c' : '#6a6a6a'
        context.fillRect(x, y, over ? 4 : 2, over ? 2 : 4)
      }
    }
    const random = seededRandom(0xfe17)
    context.globalAlpha = 0.35
    for (let speck = 0; speck < 260; speck += 1) {
      context.fillStyle = random() > 0.5 ? '#b0b0b0' : '#505050'
      context.fillRect(random() * width, random() * height, 1, 1)
    }
    context.globalAlpha = 1
  }, { repeat: true, colorSpace: THREE.NoColorSpace })
}

/**
 * Padded leather rail wrap. U runs around the table (one tile per 1.6 world
 * units), V runs across the cushion from the felt lip (0) to the underside (1).
 * Painted: oxblood leather grain, a seam between padded panels, and two rows
 * of cream saddle stitching.
 */
export function getRailLeatherTexture() {
  return cachedCanvasTexture('rail-leather', 512, 256, (context, width, height) => {
    const base = context.createLinearGradient(0, 0, 0, height)
    base.addColorStop(0, '#2c1210')
    base.addColorStop(0.18, '#4a1d1a')
    base.addColorStop(0.5, '#5a2420')
    base.addColorStop(0.82, '#431a17')
    base.addColorStop(1, '#1e0c0a')
    context.fillStyle = base
    context.fillRect(0, 0, width, height)

    const random = seededRandom(0x1ea7)
    for (let blob = 0; blob < 1600; blob += 1) {
      const light = random() > 0.5
      context.fillStyle = light ? 'rgba(255, 210, 190, 0.05)' : 'rgba(0, 0, 0, 0.1)'
      context.beginPath()
      context.arc(random() * width, random() * height, 0.8 + random() * 2.4, 0, Math.PI * 2)
      context.fill()
    }

    // Panel seam: a soft pinched crease where two padded panels meet.
    // Narrow, crisp crease with a lit lip on the pad side: reads as a sewn
    // panel join rather than a dark smudge.
    const seam = context.createLinearGradient(0, 0, 5, 0)
    seam.addColorStop(0, 'rgba(0,0,0,0.42)')
    seam.addColorStop(0.5, 'rgba(0,0,0,0.16)')
    seam.addColorStop(0.8, 'rgba(255,200,170,0.08)')
    seam.addColorStop(1, 'rgba(0,0,0,0)')
    context.fillStyle = seam
    context.fillRect(0, 0, 5, height)
    const seamEnd = context.createLinearGradient(width - 5, 0, width, 0)
    seamEnd.addColorStop(0, 'rgba(0,0,0,0)')
    seamEnd.addColorStop(0.2, 'rgba(255,200,170,0.08)')
    seamEnd.addColorStop(0.5, 'rgba(0,0,0,0.16)')
    seamEnd.addColorStop(1, 'rgba(0,0,0,0.42)')
    context.fillStyle = seamEnd
    context.fillRect(width - 5, 0, 5, height)

    for (const v of [0.2, 0.74]) {
      const y = v * height
      // Fine, tonal saddle stitching: a shallow groove with short thread dashes
      // that read as texture up close and not as a dashed guide line from afar.
      context.fillStyle = 'rgba(0, 0, 0, 0.3)'
      context.fillRect(0, y - 2.5, width, 1.5)
      context.fillStyle = 'rgba(214, 186, 140, 0.6)'
      for (let x = 2; x < width; x += 8) context.fillRect(x, y - 0.8, 4.5, 1.8)
    }
  }, { repeat: true })
}

/** Walnut veneer for the table apron: horizontal grain with lacquer banding. */
export function getWalnutTexture() {
  return cachedCanvasTexture('walnut-apron', 512, 256, (context, width, height) => {
    const base = context.createLinearGradient(0, 0, 0, height)
    base.addColorStop(0, '#6b3d22')
    base.addColorStop(0.5, '#56301b')
    base.addColorStop(1, '#3c2114')
    context.fillStyle = base
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0x3a1ee7)
    for (let line = 0; line < 140; line += 1) {
      const y = random() * height
      const amplitude = 0.5 + random() * 1.5
      const phase = random() * Math.PI * 2
      context.strokeStyle = random() > 0.5 ? 'rgba(30, 14, 6, 0.28)' : 'rgba(150, 90, 50, 0.16)'
      context.lineWidth = 0.6 + random() * 1.6
      context.beginPath()
      for (let x = 0; x <= width; x += 16) {
        const offset = Math.sin((x / width) * Math.PI * 4 + phase) * amplitude
        if (x === 0) context.moveTo(x, y + offset)
        else context.lineTo(x, y + offset)
      }
      context.stroke()
    }
    // Brass-coloured inlay lines near the top lip and the kick band.
    for (const [v, color] of [[0.16, 'rgba(226, 186, 102, 0.7)'], [0.9, 'rgba(226, 186, 102, 0.55)']] as const) {
      context.fillStyle = color
      context.fillRect(0, v * height, width, 3)
    }
  }, { repeat: true })
}

/**
 * Button-tufted (chesterfield) upholstery tile: diamond creases with a button
 * at every crossing. Neutral grey so the per-chair colour tints it.
 */
export function getTuftedLeatherTexture(bump = false) {
  return cachedCanvasTexture(bump ? 'tufted-bump' : 'tufted-color', 128, 128, (context, width, height) => {
    // Pillow shading inside each diamond: bright centre, darker toward creases.
    context.fillStyle = bump ? '#707070' : '#b8b8b8'
    context.fillRect(0, 0, width, height)
    const centres: Array<[number, number]> = [[width / 2, height / 2], [0, 0], [width, 0], [0, height], [width, height]]
    const buttons: Array<[number, number]> = [[width / 2, 0], [0, height / 2], [width, height / 2], [width / 2, height]]
    for (const [x, y] of centres) {
      const pillow = context.createRadialGradient(x, y, 2, x, y, width * 0.52)
      pillow.addColorStop(0, bump ? '#e8e8e8' : '#ffffff')
      pillow.addColorStop(0.7, bump ? '#8a8a8a' : '#d6d6d6')
      pillow.addColorStop(1, bump ? '#404040' : '#9a9a9a')
      context.fillStyle = pillow
      context.beginPath()
      context.moveTo(x, y - height / 2)
      context.lineTo(x + width / 2, y)
      context.lineTo(x, y + height / 2)
      context.lineTo(x - width / 2, y)
      context.closePath()
      context.fill()
    }
    context.strokeStyle = bump ? '#2a2a2a' : 'rgba(40, 40, 40, 0.55)'
    context.lineWidth = 2
    context.beginPath()
    context.moveTo(width / 2, 0)
    context.lineTo(width, height / 2)
    context.lineTo(width / 2, height)
    context.lineTo(0, height / 2)
    context.closePath()
    context.stroke()
    for (const [x, y] of buttons) {
      const button = context.createRadialGradient(x - 1, y - 1, 0.5, x, y, 6)
      button.addColorStop(0, bump ? '#303030' : '#8a8a8a')
      button.addColorStop(0.6, bump ? '#101010' : '#3c3c3c')
      button.addColorStop(1, bump ? '#505050' : 'rgba(60,60,60,0)')
      context.fillStyle = button
      context.beginPath()
      context.arc(x, y, 6, 0, Math.PI * 2)
      context.fill()
    }
  }, { repeat: true, colorSpace: bump ? THREE.NoColorSpace : THREE.SRGBColorSpace })
}

/**
 * Beer body, painted top (v=1) to bottom (v=0): pale gold under the head, deep
 * amber toward the base, with streams of tiny rising bubbles. Also used as a
 * faint emissive map so the pint glows a little like it is lit from behind.
 */
export function getBeerLiquidTexture() {
  return cachedCanvasTexture('drink-beer-liquid', 512, 256, (context, width, height) => {
    const body = context.createLinearGradient(0, 0, 0, height)
    body.addColorStop(0, '#fbd062')
    body.addColorStop(0.18, '#f6b532')
    body.addColorStop(0.6, '#e8901a')
    body.addColorStop(1, '#a95a0a')
    context.fillStyle = body
    context.fillRect(0, 0, width, height)
    // Warm back-lit column: brighter across the middle of the visible face.
    const across = context.createLinearGradient(0, 0, width, 0)
    across.addColorStop(0, 'rgba(120, 50, 0, 0.3)')
    across.addColorStop(0.25, 'rgba(255, 220, 130, 0.1)')
    across.addColorStop(0.5, 'rgba(120, 50, 0, 0.18)')
    across.addColorStop(0.75, 'rgba(255, 220, 130, 0.1)')
    across.addColorStop(1, 'rgba(120, 50, 0, 0.3)')
    context.fillStyle = across
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0xbee12)
    // The wrap is ~1.6x wider per pixel than tall: squash bubbles to stay round.
    const bubble = (x: number, y: number, radius: number) => {
      context.beginPath()
      context.ellipse(x, y, radius / 1.6, radius, 0, 0, Math.PI * 2)
      context.fill()
    }
    // Carbonation: thin rising threads of pinpoint bubbles.
    for (let stream = 0; stream < 34; stream += 1) {
      const x = random() * width
      const drift = (random() - 0.5) * 10
      const size = 0.8 + random() * 0.9
      const rise = 0.45 + random() * 0.55
      for (let index = 0; index < 22; index += 1) {
        const t = index / 22
        context.fillStyle = `rgba(255, 244, 205, ${0.3 + t * 0.5})`
        bubble(x + drift * t + (random() - 0.5) * 1.6, height - 6 - t * height * rise, size * (0.7 + t * 0.9))
      }
    }
    // A haze of micro bubbles and a dark heel at the glass bottom.
    for (let index = 0; index < 700; index += 1) {
      context.fillStyle = `rgba(255, 236, 180, ${0.05 + random() * 0.14})`
      bubble(random() * width, height * (0.5 + random() * 0.5), 0.6 + random() * 1)
    }
    const heel = context.createLinearGradient(0, height * 0.88, 0, height)
    heel.addColorStop(0, 'rgba(60, 20, 0, 0)')
    heel.addColorStop(1, 'rgba(60, 20, 0, 0.45)')
    context.fillStyle = heel
    context.fillRect(0, height * 0.88, width, height * 0.12)
  })
}

/** Beer head: cream foam made of visible bubble cells, a touch of amber at the base. */
export function getBeerFoamTexture() {
  return cachedCanvasTexture('drink-beer-foam', 512, 128, (context, width, height) => {
    const body = context.createLinearGradient(0, 0, 0, height)
    body.addColorStop(0, '#f6ead0')
    body.addColorStop(0.7, '#eddcb6')
    body.addColorStop(1, '#e4c98c')
    context.fillStyle = body
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0xf0a4)
    for (let cell = 0; cell < 900; cell += 1) {
      const x = random() * width
      const y = random() * height
      const radius = 1.4 + random() * 4
      context.fillStyle = `rgba(255, 253, 244, ${0.25 + random() * 0.4})`
      context.beginPath()
      context.ellipse(x, y, radius, radius * 0.9, 0, 0, Math.PI * 2)
      context.fill()
      context.strokeStyle = `rgba(190, 150, 84, ${0.08 + random() * 0.14})`
      context.lineWidth = 0.8
      context.stroke()
    }
  })
}

/**
 * Glass surface: condensation beads and a few run marks. RGB is the bead
 * highlight, alpha modulates the glass opacity (beads and runs read denser).
 */
export function getGlassDropletTexture() {
  return cachedCanvasTexture('drink-glass-droplets', 512, 256, (context, width, height) => {
    context.clearRect(0, 0, width, height)
    context.fillStyle = 'rgba(255, 255, 255, 0.5)'
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0xd20e)
    // Vertical sheen bands so the wall reads as curved glass.
    for (const [u, w, a] of [[0.14, 0.03, 0.5], [0.3, 0.012, 0.35], [0.66, 0.02, 0.22], [0.82, 0.025, 0.3]] as const) {
      const band = context.createLinearGradient((u - w) * width, 0, (u + w) * width, 0)
      band.addColorStop(0, 'rgba(255,255,255,0)')
      band.addColorStop(0.5, `rgba(255,255,255,${a})`)
      band.addColorStop(1, 'rgba(255,255,255,0)')
      context.fillStyle = band
      context.fillRect((u - w) * width, 0, w * 2 * width, height)
    }
    for (let bead = 0; bead < 420; bead += 1) {
      const x = random() * width
      const y = random() * height
      const radius = 0.9 + random() * 2.2
      context.fillStyle = 'rgba(255, 255, 255, 0.95)'
      context.beginPath()
      context.arc(x, y, radius, 0, Math.PI * 2)
      context.fill()
      context.fillStyle = 'rgba(190, 215, 228, 0.6)'
      context.beginPath()
      context.arc(x + radius * 0.25, y + radius * 0.3, radius * 0.55, 0, Math.PI * 2)
      context.fill()
    }
    for (let run = 0; run < 16; run += 1) {
      const x = random() * width
      const y = random() * height * 0.7
      const length = 24 + random() * 80
      context.strokeStyle = 'rgba(255, 255, 255, 0.7)'
      context.lineWidth = 1.3
      context.beginPath()
      context.moveTo(x, y)
      context.lineTo(x + (random() - 0.5) * 3, y + length)
      context.stroke()
      context.fillStyle = 'rgba(255, 255, 255, 0.95)'
      context.beginPath()
      context.arc(x, y + length, 2.1, 0, Math.PI * 2)
      context.fill()
    }
  })
}

/** Water body: faint cool gradient, deeper toward the base, with a few micro bubbles. */
export function getWaterLiquidTexture() {
  return cachedCanvasTexture('drink-water-liquid', 64, 128, (context, width, height) => {
    const body = context.createLinearGradient(0, 0, 0, height)
    body.addColorStop(0, '#b9e6f6')
    body.addColorStop(0.5, '#86cde6')
    body.addColorStop(1, '#4a9fc4')
    context.fillStyle = body
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0x3a7e)
    for (let bubble = 0; bubble < 60; bubble += 1) {
      context.fillStyle = `rgba(255, 255, 255, ${0.15 + random() * 0.4})`
      context.beginPath()
      context.arc(random() * width, random() * height, 0.5 + random() * 1.1, 0, Math.PI * 2)
      context.fill()
    }
  })
}

/** Lemon wheel seen face-on: rind, pith and radial segments. */
export function getLemonWheelTexture() {
  return cachedCanvasTexture('drink-lemon-wheel', 128, 128, (context, width) => {
    const c = width / 2
    context.fillStyle = '#e8c322'
    context.fillRect(0, 0, width, width)
    context.fillStyle = '#f7efc0'
    context.beginPath()
    context.arc(c, c, c * 0.9, 0, Math.PI * 2)
    context.fill()
    const segments = 9
    for (let index = 0; index < segments; index += 1) {
      const a0 = (index / segments) * Math.PI * 2 + 0.05
      const a1 = ((index + 1) / segments) * Math.PI * 2 - 0.05
      const pulp = context.createRadialGradient(c, c, 4, c, c, c * 0.78)
      pulp.addColorStop(0, '#f7dc54')
      pulp.addColorStop(1, '#eec32a')
      context.fillStyle = pulp
      context.beginPath()
      context.moveTo(c + Math.cos((a0 + a1) / 2) * 6, c + Math.sin((a0 + a1) / 2) * 6)
      context.arc(c, c, c * 0.78, a0, a1)
      context.closePath()
      context.fill()
    }
    context.fillStyle = '#f7efc0'
    context.beginPath()
    context.arc(c, c, 5, 0, Math.PI * 2)
    context.fill()
  })
}

/** Tileable wool carpet pile: rows of tufted loops, used as a bump map at a very high repeat. */
export function getCarpetWeaveTexture() {
  return cachedCanvasTexture('carpet-weave', 64, 64, (context, width, height) => {
    context.fillStyle = '#808080'
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0xca9e7)
    // Staggered rows of round tufts.
    for (let row = 0; row < 8; row += 1) {
      for (let column = 0; column < 8; column += 1) {
        const x = column * 8 + (row % 2 ? 4 : 0) + 4
        const y = row * 8 + 4
        const shade = 150 + Math.round(random() * 50)
        const tuft = context.createRadialGradient(x, y, 0.5, x, y, 4.4)
        tuft.addColorStop(0, `rgb(${shade},${shade},${shade})`)
        tuft.addColorStop(1, 'rgb(96,96,96)')
        context.fillStyle = tuft
        context.beginPath()
        context.arc(x, y, 4.2, 0, Math.PI * 2)
        context.fill()
      }
    }
    context.globalAlpha = 0.3
    for (let speck = 0; speck < 220; speck += 1) {
      context.fillStyle = random() > 0.5 ? '#c0c0c0' : '#505050'
      context.fillRect(random() * width, random() * height, 1, 1)
    }
    context.globalAlpha = 1
  }, { repeat: true, colorSpace: THREE.NoColorSpace })
}

/**
 * Fine brushed-metal grain: long scratches that run along U (U follows the
 * table's rail), varying strongly across V. Used as a roughness and bump map.
 */
export function getBrushedMetalTexture() {
  return cachedCanvasTexture('brushed-metal', 128, 256, paintBrushedMetal, { repeat: true, colorSpace: THREE.NoColorSpace, fontFree: true })
}

function paintBrushedMetal(context: CanvasRenderingContext2D, width: number, height: number) {
  {
    const random = seededRandom(0xb2a55)
    for (let row = 0; row < height; row += 1) {
      const level = 118 + Math.round(random() * 60)
      context.fillStyle = `rgb(${level},${level},${level})`
      context.fillRect(0, row, width, 1)
    }
    // Long, faint scratches drifting a little across rows.
    for (let scratch = 0; scratch < 120; scratch += 1) {
      const y = random() * height
      const light = random() > 0.5
      context.strokeStyle = light ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.16)'
      context.lineWidth = 0.6 + random() * 0.8
      context.beginPath()
      context.moveTo(0, y)
      context.lineTo(width, y + (random() - 0.5) * 1.6)
      context.stroke()
    }
  }
}

// ---------------------------------------------------------------------------
// Photoreal surface maps for the table and chairs
//
// Each material paints ONE greyscale height field and derives its normal map
// (sobel), its roughness and its albedo detail from that field, so grain,
// creases and stitches line up in every channel. All of it is cached like the
// rest of this file and freed by disposeSceneTextures.

const heightFields = new Map<string, Uint8Array>()
const TAU = Math.PI * 2

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
const smooth = (edge0: number, edge1: number, value: number) => {
  const t = clamp01((value - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/**
 * Shared sobel helper: turns a single-channel height field (0..255, row 0 at
 * the top like a canvas) into tangent-space normal map pixels (RGBA, OpenGL
 * convention, ready for a CanvasTexture with the default flipY).
 */
export function heightToNormalPixels(
  heights: ArrayLike<number>,
  width: number,
  height: number,
  strength = 1,
  wrapX = true,
  wrapY = true
) {
  const out = new Uint8ClampedArray(width * height * 4)
  const scale = strength / 255
  for (let y = 0; y < height; y += 1) {
    const yUp = y > 0 ? y - 1 : wrapY ? height - 1 : 0
    const yDown = y < height - 1 ? y + 1 : wrapY ? 0 : height - 1
    const rowUp = yUp * width
    const row = y * width
    const rowDown = yDown * width
    for (let x = 0; x < width; x += 1) {
      const xl = x > 0 ? x - 1 : wrapX ? width - 1 : 0
      const xr = x < width - 1 ? x + 1 : wrapX ? 0 : width - 1
      const tl = heights[rowUp + xl]!
      const t = heights[rowUp + x]!
      const tr = heights[rowUp + xr]!
      const l = heights[row + xl]!
      const r = heights[row + xr]!
      const bl = heights[rowDown + xl]!
      const b = heights[rowDown + x]!
      const br = heights[rowDown + xr]!
      const dx = (tr + 2 * r + br - tl - 2 * l - bl) * scale
      // Canvas rows run down while V runs up, so a height rising down the
      // canvas tilts the normal toward +V.
      const dy = (bl + 2 * b + br - tl - 2 * t - tr) * scale
      const inverse = 1 / Math.sqrt(dx * dx + dy * dy + 1)
      const o = (row + x) * 4
      out[o] = (-dx * inverse * 0.5 + 0.5) * 255
      out[o + 1] = (dy * inverse * 0.5 + 0.5) * 255
      out[o + 2] = (inverse * 0.5 + 0.5) * 255
      out[o + 3] = 255
    }
  }
  return out
}

/** Paints a greyscale height canvas once and keeps its red channel. */
function heightField(
  key: string,
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
  post?: (field: Uint8Array) => void
) {
  const cached = heightFields.get(key)
  if (cached) return cached
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Canvas 2D is unavailable for scene textures.')
  draw(context, width, height)
  const rgba = context.getImageData(0, 0, width, height).data
  const field = new Uint8Array(width * height)
  for (let index = 0; index < field.length; index += 1) field[index] = rgba[index * 4]!
  post?.(field)
  heightFields.set(key, field)
  return field
}

/** A cached texture whose pixels are computed, not drawn (normal, roughness, derived albedo). */
function cachedPixelTexture(
  key: string,
  width: number,
  height: number,
  pixels: () => Uint8ClampedArray,
  options: { colorSpace?: THREE.ColorSpace; anisotropy?: number } = {}
) {
  return cachedCanvasTexture(key, width, height, (context) => {
    const image = context.createImageData(width, height)
    image.data.set(pixels())
    context.putImageData(image, 0, 0)
  }, { repeat: true, fontFree: true, deferPaint: true, colorSpace: options.colorSpace ?? THREE.NoColorSpace, anisotropy: options.anisotropy ?? 16 })
}

function greyPixels(count: number, valueAt: (index: number) => number) {
  const out = new Uint8ClampedArray(count * 4)
  for (let index = 0; index < count; index += 1) {
    const value = valueAt(index)
    const o = index * 4
    out[o] = value
    out[o + 1] = value
    out[o + 2] = value
    out[o + 3] = 255
  }
  return out
}

/** Smooth tiling value noise in -0.5..0.5 over the unit square. */
function periodicNoise(seed: number, cellsX: number, cellsY: number) {
  const random = seededRandom(seed)
  const grid = new Float32Array(cellsX * cellsY)
  for (let index = 0; index < grid.length; index += 1) grid[index] = random() - 0.5
  return (u: number, v: number) => {
    const x = (u - Math.floor(u)) * cellsX
    const y = (v - Math.floor(v)) * cellsY
    const x0 = Math.floor(x) % cellsX
    const y0 = Math.floor(y) % cellsY
    const x1 = (x0 + 1) % cellsX
    const y1 = (y0 + 1) % cellsY
    let fx = x - Math.floor(x)
    let fy = y - Math.floor(y)
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    const top = grid[y0 * cellsX + x0]! * (1 - fx) + grid[y0 * cellsX + x1]! * fx
    const bottom = grid[y1 * cellsX + x0]! * (1 - fx) + grid[y1 * cellsX + x1]! * fx
    return top * (1 - fy) + bottom * fy
  }
}

// --- Felt -------------------------------------------------------------------

const FELT_FIBRE_SIZE = 1024

function feltFibreField() {
  const cached = heightFields.get('felt-fibre')
  if (cached) return cached
  const size = FELT_FIBRE_SIZE
  const lift = new Float32Array(size * size)
  const random = seededRandom(0xfe17)
  // Individual fibres, rasterised straight into the height field (soft-edged,
  // wrapping at the tile edges). Most lie along the nap, the rest any way they fell.
  for (let fibre = 0; fibre < 60000; fibre += 1) {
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
      // Fade the two ends so a fibre tapers instead of ending in a dot.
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
  // Soften the strokes (wrapping 3x3 blur): fibres read as fuzz, not scratches.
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
  // Matted clumps (the slow lumpiness of pressed wool) and per-texel fuzz.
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
  heightFields.set('felt-fibre', field)
  return field
}

/** Tileable wool-fibre normal map for the felt (one tile covers about 2.4 world units). */
export function getFeltFibreNormalTexture() {
  return cachedPixelTexture('felt-fibre-normal', FELT_FIBRE_SIZE, FELT_FIBRE_SIZE, () =>
    heightToNormalPixels(feltFibreField(), FELT_FIBRE_SIZE, FELT_FIBRE_SIZE, 0.9))
}

/**
 * Felt data map on the same tile: G is roughness (three reads G), B is a
 * fibre shade the felt shader multiplies into the albedo (mean 0.5 = no
 * change), so the print sits in the cloth instead of floating over it.
 */
export function getFeltFibreDataTexture() {
  return cachedPixelTexture('felt-fibre-data', FELT_FIBRE_SIZE, FELT_FIBRE_SIZE, () => {
    const field = feltFibreField()
    const out = new Uint8ClampedArray(field.length * 4)
    for (let index = 0; index < field.length; index += 1) {
      const lift = field[index]! - 128
      const o = index * 4
      out[o] = 255
      out[o + 1] = 228 + lift * 0.4
      out[o + 2] = 128 + lift * 1.25
      out[o + 3] = 255
    }
    return out
  })
}

/**
 * Nap map across the whole felt (not tiled): where the pile was brushed one way
 * or the other and where hands have worn it. Drives the sheen, so it shows as
 * soft light and dark patches at grazing angles and never tints the print.
 */
export function getFeltNapTexture() {
  return cachedCanvasTexture('felt-nap', 512, 320, (context, width, height) => {
    context.fillStyle = '#a2a2a2'
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0x9a9f)
    for (let patch = 0; patch < 46; patch += 1) {
      const x = random() * width
      const y = random() * height
      const radius = 30 + random() * 90
      const tone = random() > 0.5 ? '255,255,255' : '0,0,0'
      const blob = context.createRadialGradient(x, y, 0, x, y, radius)
      blob.addColorStop(0, `rgba(${tone},0.13)`)
      blob.addColorStop(1, `rgba(${tone},0)`)
      context.fillStyle = blob
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    }
    // Sweeps of a hand or a chip rake across the pile.
    context.lineCap = 'round'
    for (let sweep = 0; sweep < 16; sweep += 1) {
      context.strokeStyle = random() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)'
      context.lineWidth = 22 + random() * 44
      const x = random() * width
      const y = random() * height
      context.beginPath()
      context.moveTo(x, y)
      context.quadraticCurveTo(
        x + (random() - 0.5) * 220, y + (random() - 0.5) * 160,
        x + (random() - 0.5) * 320, y + (random() - 0.5) * 200
      )
      context.stroke()
    }
  }, { fontFree: true })
}

// --- Padded rail leather ----------------------------------------------------

const LEATHER_W = 1024
const LEATHER_H = 512
/** Stitch rows across the cushion: V runs from the felt lip (0) to the wood (1). */
const LEATHER_STITCH_V = [0.25, 0.7] as const
const LEATHER_STITCHES = 84
let leatherFieldCache: { heights: Uint8Array; thread: Uint8Array } | null = null

/** Cellular (Worley) crease distance on a jittered grid that tiles in X: 0 on a crease, growing into the pebble. */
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

function leatherFields() {
  if (leatherFieldCache) return leatherFieldCache
  const width = LEATHER_W
  const height = LEATHER_H
  const heights = new Uint8Array(width * height)
  const thread = new Uint8Array(width * height)
  // Pebble grain: small cells whose borders are the creases, crossed by a
  // coarser network of deeper natural wrinkles, over lumpy padding.
  const pebble = creaseNetwork(0x1ea7, 5.5, width, height)
  const wrinkle = creaseNetwork(0x77e1, 34, width, height)
  // Bend the lookups so cell borders wander like hide, not like tile grout.
  const bendX = periodicNoise(0xbe4d, 40, 20)
  const bendY = periodicNoise(0xbe4e, 40, 20)
  const lumps = periodicNoise(0x10b5, 9, 5)
  const tooth = periodicNoise(0x700f, 256, 128)
  const pitch = width / LEATHER_STITCHES
  const half = pitch * 0.31
  const stitchRows = LEATHER_STITCH_V.map(v => (1 - v) * height)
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
      let isThread = 0
      for (const y0 of stitchRows) {
        const dy = y - y0
        if (dy < -40 || dy > 40) continue
        // The thread pulls a groove into the hide and every hole pinches a
        // pucker across the seam; the stitch itself stands proud.
        const along = x / pitch
        const hole = Math.abs(along - Math.round(along)) * pitch
        value -= 62 * Math.exp(-((dy / 6.5) ** 2))
        value -= 46 * Math.exp(-((hole / 3.4) ** 2)) * Math.exp(-((dy / 14) ** 2))
        if (hole * hole + dy * dy < 4.2) value = 24
        // Stitch: a slightly slanted segment between two holes.
        const sx = x - (Math.floor(along) + 0.5) * pitch
        const t = Math.max(-half, Math.min(half, sx))
        const distance = Math.hypot(sx - t, dy + (t / half) * 1.2)
        if (distance < 2.3) {
          const cover = smooth(2.3, 1.2, distance)
          value = value * (1 - cover) + (214 + 30 * Math.cos((distance / 2.3) * 1.4)) * cover
          if (cover > 0.5) isThread = 1
        }
      }
      const index = y * width + x
      heights[index] = value < 0 ? 0 : value > 255 ? 255 : value
      thread[index] = isThread
    }
  }
  leatherFieldCache = { heights, thread }
  return leatherFieldCache
}

export interface SurfaceMaps {
  map: THREE.CanvasTexture
  normalMap: THREE.CanvasTexture
  roughnessMap: THREE.CanvasTexture
}

/**
 * Padded rail hide, one 2.2-unit tile around the table: a NEUTRAL albedo (the
 * material colour is the dye, so every theme tints it cleanly), a pebble-grain
 * normal map with stitched, puckered seams, and a roughness map with polished
 * wear where forearms rest. V runs from the felt lip (0) to the wood (1); both
 * ends fall into shadow where the cushion tucks under.
 */
export function getRailLeatherMaps(): SurfaceMaps {
  const count = LEATHER_W * LEATHER_H
  const map = cachedPixelTexture('rail-hide-albedo', LEATHER_W, LEATHER_H, () => {
    const { heights, thread } = leatherFields()
    const mottle = periodicNoise(0x70a1, 7, 4)
    return greyPixels(count, index => {
      const u = (index % LEATHER_W) / LEATHER_W
      const v = 1 - Math.floor(index / LEATHER_W) / LEATHER_H
      const tuck = (0.3 + 0.7 * smooth(0, 0.1, v)) * (0.34 + 0.66 * (1 - smooth(0.84, 1, v)))
      if (thread[index]) return 232 * tuck
      // Creases hold dirt and dye; pebble tops are rubbed a little paler.
      return (0.8 + (heights[index]! - 180) * 0.0011 + mottle(u, v) * 0.08) * 255 * tuck
    })
  }, { colorSpace: THREE.SRGBColorSpace })
  const normalMap = cachedPixelTexture('rail-hide-normal', LEATHER_W, LEATHER_H, () =>
    heightToNormalPixels(leatherFields().heights, LEATHER_W, LEATHER_H, 1, true, false))
  const roughnessMap = cachedPixelTexture('rail-hide-roughness', LEATHER_W, LEATHER_H, () => {
    const { heights, thread } = leatherFields()
    const wear = periodicNoise(0x3ea2, 5, 2)
    return greyPixels(count, index => {
      const u = (index % LEATHER_W) / LEATHER_W
      const v = 1 - Math.floor(index / LEATHER_W) / LEATHER_H
      if (thread[index]) return 255
      // Forearms polish the crown of the roll, unevenly around the table.
      const crest = Math.exp(-(((v - 0.45) / 0.17) ** 2)) * (0.45 + wear(u, v) * 1.1)
      return clamp01(0.86 - (heights[index]! - 180) * 0.002 - Math.max(0, crest) * 0.17) * 255
    })
  })
  return { map, normalMap, roughnessMap }
}

// --- Varnished wood ---------------------------------------------------------

const WOOD_W = 1024
const WOOD_H = 512

interface WoodFields {
  albedo: Uint8ClampedArray
  heights: Uint8Array
  roughness: Uint8ClampedArray
}

let woodFieldCache: WoodFields | null = null

function woodFields(): WoodFields {
  if (woodFieldCache) return woodFieldCache
  const random = seededRandom(0x3a1ee7)
  // One random value per fibre row, blurred to three scales. Rows are sampled
  // through a wavy warp, so every streak runs the length of the board and tiles.
  const rows = (blur: number) => {
    let values = new Float32Array(WOOD_H)
    for (let index = 0; index < WOOD_H; index += 1) values[index] = random() - 0.5
    for (let pass = 0; pass < (blur > 0 ? 2 : 0); pass += 1) {
      const next = new Float32Array(WOOD_H)
      for (let index = 0; index < WOOD_H; index += 1) {
        let sum = 0
        for (let offset = -blur; offset <= blur; offset += 1) sum += values[(index + offset + WOOD_H) % WOOD_H]!
        next[index] = sum / (blur * 2 + 1)
      }
      values = next
    }
    let peak = 1e-6
    for (let index = 0; index < WOOD_H; index += 1) peak = Math.max(peak, Math.abs(values[index]!))
    for (let index = 0; index < WOOD_H; index += 1) values[index] = (values[index]! / peak) * 0.5
    return values
  }
  const fine = rows(0)
  const fineB = rows(1)
  const mid = rows(3)
  const broad = rows(22)
  const sample = (values: Float32Array, y: number) => {
    const wrapped = ((y % WOOD_H) + WOOD_H) % WOOD_H
    const y0 = Math.floor(wrapped)
    const f = wrapped - y0
    return values[y0]! * (1 - f) + values[(y0 + 1) % WOOD_H]! * f
  }
  const count = WOOD_W * WOOD_H
  const albedo = new Uint8ClampedArray(count * 4)
  const heights = new Uint8Array(count)
  const roughness = new Uint8ClampedArray(count * 4)
  const light = [186, 128, 76] as const
  const dark = [90, 52, 26] as const
  for (let y = 0; y < WOOD_H; y += 1) {
    const v = y / WOOD_H
    for (let x = 0; x < WOOD_W; x += 1) {
      const u = x / WOOD_W
      const warp = 9 * Math.sin(TAU * (u + 0.12 * Math.sin(TAU * v)))
        + 4.5 * Math.sin(TAU * (2 * u + v) + 1.7)
        + 2 * Math.sin(TAU * (5 * u + 2 * v) + 4.1)
      const warpB = 6 * Math.sin(TAU * (u - v) + 0.6) + 3 * Math.sin(TAU * 3 * u + 2.2)
      const yy = y + warp
      const yyB = y + warpB
      // Growth rings: pale earlywood easing into a dark latewood line.
      const ring = (yy / WOOD_H) * 8 + sample(broad, yy) * 1.6 + 0.35 * Math.sin(TAU * u + 0.5) * Math.sin(TAU * v)
      const t = ring - Math.floor(ring)
      const late = smooth(0.5, 0.9, t) * (1 - smooth(0.93, 1, t))
      const streak = sample(fine, yy) * 0.55 + sample(mid, yy) * 0.6 + sample(fineB, yyB) * 0.4
      const k = clamp01(0.4 + 0.4 * late + 0.55 * streak + 0.25 * sample(broad, yyB))
      const index = y * WOOD_W + x
      const o = index * 4
      albedo[o] = light[0] + (dark[0] - light[0]) * k
      albedo[o + 1] = light[1] + (dark[1] - light[1]) * k
      albedo[o + 2] = light[2] + (dark[2] - light[2]) * k
      albedo[o + 3] = 255
      heights[index] = Math.max(0, Math.min(255, 150 - late * 24 + streak * 34))
      const rough = clamp01(0.82 + late * 0.1 - streak * 0.12) * 255
      roughness[o] = rough
      roughness[o + 1] = rough
      roughness[o + 2] = rough
      roughness[o + 3] = 255
    }
  }
  // Open pores: short dark dashes along the grain, sunk and a touch rougher.
  for (let pore = 0; pore < 3200; pore += 1) {
    const x0 = Math.floor(random() * WOOD_W)
    const y0 = Math.floor(random() * WOOD_H)
    const length = 4 + Math.floor(random() * 15)
    for (let step = 0; step < length; step += 1) {
      const index = y0 * WOOD_W + ((x0 + step) % WOOD_W)
      const o = index * 4
      albedo[o] = albedo[o]! * 0.74
      albedo[o + 1] = albedo[o + 1]! * 0.74
      albedo[o + 2] = albedo[o + 2]! * 0.74
      heights[index] = Math.max(0, heights[index]! - 26)
      const rough = Math.min(255, roughness[o]! + 22)
      roughness[o] = rough
      roughness[o + 1] = rough
      roughness[o + 2] = rough
    }
  }
  woodFieldCache = { albedo, heights, roughness }
  return woodFieldCache
}

/**
 * Table wood (apron, base): grain albedo, a grain normal map and a roughness
 * map from one field. Grain runs along U; one tile is 3.2 x 1.6 world units.
 * Kept apart from getWalnutTexture, which the room dressing shares and resizes.
 */
export function getTableWoodMaps(): SurfaceMaps {
  return {
    map: cachedPixelTexture('table-wood-albedo', WOOD_W, WOOD_H, () => woodFields().albedo, { colorSpace: THREE.SRGBColorSpace }),
    normalMap: cachedPixelTexture('table-wood-normal', WOOD_W, WOOD_H, () =>
      heightToNormalPixels(woodFields().heights, WOOD_W, WOOD_H, 1)),
    roughnessMap: cachedPixelTexture('table-wood-roughness', WOOD_W, WOOD_H, () => woodFields().roughness),
  }
}

// --- Brushed metal ----------------------------------------------------------

/** Normal map of the brushed-metal scratches (same pattern as getBrushedMetalTexture). */
export function getBrushedMetalNormalTexture() {
  return cachedPixelTexture('brushed-metal-normal', 128, 256, () =>
    heightToNormalPixels(heightField('brushed-metal', 128, 256, paintBrushedMetal), 128, 256, 0.7))
}

// --- Tufted chair leather ---------------------------------------------------

const TUFT_SIZE = 512

let tuftFieldCache: { heights: Uint8Array; shade: Uint8Array } | null = null

function tuftFields() {
  if (tuftFieldCache) return tuftFieldCache
  const count = TUFT_SIZE * TUFT_SIZE
  const heights = new Uint8Array(count)
  const shade = new Uint8Array(count)
  const grain = periodicNoise(0x7af7, 128, 128)
  const wrapDistance = (a: number, b: number) => {
    const d = Math.abs(a - b)
    return Math.min(d, 1 - d)
  }
  for (let y = 0; y < TUFT_SIZE; y += 1) {
    const v = y / TUFT_SIZE
    for (let x = 0; x < TUFT_SIZE; x += 1) {
      const u = x / TUFT_SIZE
      // Distance to the diamond crease lines |u - .5| + |v - .5| = .5.
      const crease = Math.abs(Math.abs(u - 0.5) + Math.abs(v - 0.5) - 0.5) * 0.7071
      const pillow = 1 - Math.exp(-crease / 0.07)
      // Buttons sit where the creases cross: mid-edges of the tile.
      const button = Math.min(
        Math.hypot(wrapDistance(u, 0.5), wrapDistance(v, 0)),
        Math.hypot(wrapDistance(u, 0), wrapDistance(v, 0.5))
      )
      const dimple = Math.exp(-((button / 0.085) ** 2))
      const stud = smooth(0.036, 0.024, button)
      const index = y * TUFT_SIZE + x
      heights[index] = Math.max(0, Math.min(255, 38 + 190 * pillow * (1 - 0.85 * dimple) + stud * 64 + grain(u, v) * 9))
      shade[index] = clamp01(0.62 + 0.38 * pillow - 0.26 * dimple * (1 - stud) + grain(u, v) * 0.03) * 255
    }
  }
  tuftFieldCache = { heights, shade }
  return tuftFieldCache
}

/**
 * Button-tufted upholstery with real relief: a neutral albedo (the chair colour
 * tints it) and a normal map with pillowed diamonds, sunk buttons and fine grain.
 */
export function getTuftedLeatherMaps() {
  const count = TUFT_SIZE * TUFT_SIZE
  return {
    map: cachedPixelTexture('tufted-hide-albedo', TUFT_SIZE, TUFT_SIZE, () => {
      const { shade } = tuftFields()
      return greyPixels(count, index => shade[index]!)
    }, { colorSpace: THREE.SRGBColorSpace }),
    normalMap: cachedPixelTexture('tufted-hide-normal', TUFT_SIZE, TUFT_SIZE, () =>
      heightToNormalPixels(tuftFields().heights, TUFT_SIZE, TUFT_SIZE, 3.6)),
  }
}

/** Releases every cached texture (used when the scene is torn down). */
export function disposeSceneTextures() {
  for (const texture of textureCache.values()) texture.dispose()
  textureCache.clear()
  redrawers.clear()
  heightFields.clear()
  woodFieldCache = null
  tuftFieldCache = null
  leatherFieldCache = null
}
