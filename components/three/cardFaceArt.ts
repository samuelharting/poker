/**
 * The printed deck: every card face and the card back, painted on a 2D canvas.
 *
 * One deck design for the whole room, a casino "jumbo index" poker deck: a big
 * rank over its suit in the top-left corner and again turned round in the
 * bottom-right, the standard pip patterns on the number cards (lower pips
 * upside down), one large pip on the aces (an ornate one on the ace of spades),
 * and two-way court figures on the jack, queen and king. Nothing here is
 * copied artwork: the court figures are drawn from plain shapes.
 *
 * No imports on purpose: the painters run in the room, in tests (fake canvas)
 * and in a bare page that renders a contact sheet of the deck.
 */

export type CardArtSuit = 'clubs' | 'diamonds' | 'hearts' | 'spades'

/** Card length over width (poker size, 2.5 x 3.5 in). */
export const CARD_ART_ASPECT = 88 / 63

/** All sizes are in card widths. */
export interface CardFaceLayout {
  /** Height of the index rank's capital. */
  capHeight: number
  /** Left edge of the index column. */
  indexLeft: number
  /** Top of the index rank. */
  indexTop: number
  /** Width of the index column (a "10" is condensed to fit). */
  indexWidth: number
  /** Height of the suit under the rank, and the gap between them. */
  suitSize: number
  suitGap: number
  /** Half the distance between the two pip columns. */
  pipSpread: number
  pipSize: number
  /** Top pip row, as a fraction of the card's length (the bottom row mirrors it). */
  pipTop: number
  /** Size of an ace's single pip. */
  aceSize: number
  /** The suit stands beside the rank, not under it (a "peek" index: all of it shows in a lifted corner). */
  suitBeside?: boolean
  /** The index ink is spread this much all round (card widths): a heavier rank and suit, still crisp. */
  bold?: number
}

export const CARD_FACE_LAYOUTS = {
  /**
   * The hero's own hole cards: only the end he bends up off the rail is ever read, so the
   * suit stands beside the rank and the whole index shows in that strip. Drawn very large (the
   * rank about 40% taller than the other players' cards, the suit as tall as the rank) and
   * heavy, so a quick look tells a spade from a club and a heart from a diamond at once. The
   * pips are drawn smaller and lower, clear of it.
   */
  hole: { capHeight: 0.34, indexLeft: 0.045, indexTop: 0.045, indexWidth: 0.3, suitSize: 0.3, suitGap: 0.03, pipSpread: 0.16, pipSize: 0.13, pipTop: 0.345, aceSize: 0.4, suitBeside: true, bold: 0.012 },
  /** Other players' hole cards: a jumbo index, rank over suit. */
  standard: { capHeight: 0.24, indexLeft: 0.05, indexTop: 0.058, indexWidth: 0.235, suitSize: 0.165, suitGap: 0.034, pipSpread: 0.125, pipSize: 0.158, pipTop: 0.2, aceSize: 0.46 },
  /** Community cards, read across the table: the larger "magnum" index, pips drawn in closer. */
  board: { capHeight: 0.34, indexLeft: 0.045, indexTop: 0.05, indexWidth: 0.3, suitSize: 0.22, suitGap: 0.034, pipSpread: 0.085, pipSize: 0.135, pipTop: 0.215, aceSize: 0.4 },
} as const satisfies Record<string, CardFaceLayout>

type PipColumn = -1 | 0 | 1
/** [column, position down the pip field 0..1]. */
type PipSpot = readonly [PipColumn, number]

const SIDES = (rows: readonly number[]): PipSpot[] => rows.flatMap(row => [[-1, row], [1, row]] as PipSpot[])

/** The standard pip patterns of the number cards. */
export const PIP_PATTERNS: Readonly<Record<string, readonly PipSpot[]>> = {
  '2': [[0, 0], [0, 1]],
  '3': [[0, 0], [0, 0.5], [0, 1]],
  '4': SIDES([0, 1]),
  '5': [...SIDES([0, 1]), [0, 0.5]],
  '6': SIDES([0, 0.5, 1]),
  '7': [...SIDES([0, 0.5, 1]), [0, 0.25]],
  '8': [...SIDES([0, 0.5, 1]), [0, 0.25], [0, 0.75]],
  '9': [...SIDES([0, 1 / 3, 2 / 3, 1]), [0, 0.5]],
  T: [...SIDES([0, 1 / 3, 2 / 3, 1]), [0, 1 / 6], [0, 5 / 6]],
}

export interface PipPlacement {
  /** Centre, in card widths from the card's top-left corner. */
  x: number
  y: number
  /** Pips in the lower half of the card are printed upside down. */
  flipped: boolean
}

/** Where a number card's pips are printed (empty for aces and court cards). */
export function getPipPlacements(rank: string, layout: CardFaceLayout = CARD_FACE_LAYOUTS.standard): PipPlacement[] {
  const pattern = PIP_PATTERNS[rank === '10' ? 'T' : rank]
  if (!pattern) return []
  const top = layout.pipTop * CARD_ART_ASPECT
  const span = (1 - layout.pipTop * 2) * CARD_ART_ASPECT
  return pattern.map(([column, row]) => ({ x: 0.5 + column * layout.pipSpread, y: top + row * span, flipped: row > 0.5 + 1e-6 }))
}

export function isCourtRank(rank: string) {
  return rank === 'J' || rank === 'Q' || rank === 'K'
}

/** Faces printed in more than paper and one ink (the two-tone print sharpener must leave them alone). */
export function isMultiColourFace(rank: string, suit: CardArtSuit) {
  return isCourtRank(rank) || (rank === 'A' && suit === 'spades')
}

type Ctx = CanvasRenderingContext2D

const STOCK = '#fcfbf7'
const INK = '#17191d'
const COURT_RED = '#c8222e'
const COURT_BLUE = '#1d4a9c'
const COURT_GOLD = '#f1c232'
const COURT_SKIN = '#fbefdc'
const COURT_STEEL = '#cfd8e3'
const COURT_WHITE = '#fffdf8'
/** Bold grotesque, like the indices of casino jumbo decks. System fonts only: the print never waits on a web font. */
const INDEX_FONT = "Arial, 'Helvetica Neue', Helvetica, 'Liberation Sans', sans-serif"
/** Cap height of the index font, in ems (used when the canvas cannot measure). */
const INDEX_CAP = 0.716

/** A suit pip centred on (x, y), `size` tall. */
export function drawSuitShape(context: Ctx, suit: CardArtSuit, x: number, y: number, size: number, color: string, flipped = false, weight = 0) {
  const s = size / 2
  context.save()
  context.translate(x, y)
  if (flipped) context.rotate(Math.PI)
  context.fillStyle = color
  // (A heavier print: the outline is stroked in the same ink, round-jointed, so the shape only swells.)
  if (weight > 0) {
    context.strokeStyle = color
    context.lineWidth = weight
    context.lineJoin = 'round'
  }
  const ink = () => {
    context.fill()
    if (weight > 0) context.stroke()
  }
  context.beginPath()
  switch (suit) {
    case 'hearts':
      context.moveTo(0, s * 0.96)
      context.bezierCurveTo(-s * 0.22, s * 0.6, -s * 1.0, s * 0.18, -s * 0.96, -s * 0.4)
      context.bezierCurveTo(-s * 0.93, -s * 0.98, -s * 0.16, -s * 1.04, 0, -s * 0.48)
      context.bezierCurveTo(s * 0.16, -s * 1.04, s * 0.93, -s * 0.98, s * 0.96, -s * 0.4)
      context.bezierCurveTo(s * 1.0, s * 0.18, s * 0.22, s * 0.6, 0, s * 0.96)
      break
    case 'diamonds':
      context.moveTo(0, -s)
      context.quadraticCurveTo(s * 0.3, -s * 0.38, s * 0.74, 0)
      context.quadraticCurveTo(s * 0.3, s * 0.38, 0, s)
      context.quadraticCurveTo(-s * 0.3, s * 0.38, -s * 0.74, 0)
      context.quadraticCurveTo(-s * 0.3, -s * 0.38, 0, -s)
      break
    case 'spades':
      context.moveTo(0, -s)
      context.bezierCurveTo(s * 0.28, -s * 0.54, s * 1.0, -s * 0.2, s * 0.94, s * 0.3)
      context.bezierCurveTo(s * 0.88, s * 0.74, s * 0.34, s * 0.8, s * 0.07, s * 0.44)
      context.quadraticCurveTo(s * 0.12, s * 0.84, s * 0.4, s)
      context.lineTo(-s * 0.4, s)
      context.quadraticCurveTo(-s * 0.12, s * 0.84, -s * 0.07, s * 0.44)
      context.bezierCurveTo(-s * 0.34, s * 0.8, -s * 0.88, s * 0.74, -s * 0.94, s * 0.3)
      context.bezierCurveTo(-s * 1.0, -s * 0.2, -s * 0.28, -s * 0.54, 0, -s)
      break
    case 'clubs': {
      const r = s * 0.43
      context.arc(0, -s * 0.52, r, 0, Math.PI * 2)
      context.moveTo(-s * 0.48 + r, s * 0.1)
      context.arc(-s * 0.48, s * 0.1, r, 0, Math.PI * 2)
      context.moveTo(s * 0.48 + r, s * 0.1)
      context.arc(s * 0.48, s * 0.1, r, 0, Math.PI * 2)
      context.moveTo(s * 0.3, -s * 0.04)
      context.arc(0, -s * 0.04, s * 0.3, 0, Math.PI * 2)
      ink()
      context.beginPath()
      context.moveTo(-s * 0.1, -s * 0.05)
      context.quadraticCurveTo(-s * 0.06, s * 0.72, -s * 0.4, s)
      context.lineTo(s * 0.4, s)
      context.quadraticCurveTo(s * 0.06, s * 0.72, s * 0.1, -s * 0.05)
      break
    }
  }
  context.closePath()
  ink()
  context.restore()
}

function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/** Blank stock per print size: the same 700 flecks are under every card, so they are drawn once. */
const stock = new Map<string, HTMLCanvasElement>()

/** White card stock with a faint warm tint and a little paper tooth. */
function paintStock(context: Ctx, width: number, height: number) {
  const key = `${width}x${height}`
  let sheet = stock.get(key)
  if (!sheet && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const blank = canvas.getContext('2d')
    if (blank && typeof blank.drawImage === 'function') {
      drawStock(blank, width, height)
      stock.set(key, sheet = canvas)
    }
  }
  if (sheet) context.drawImage(sheet, 0, 0)
  else drawStock(context, width, height)
}

function drawStock(context: Ctx, width: number, height: number) {
  context.fillStyle = STOCK
  context.fillRect(0, 0, width, height)
  const random = seeded(0x9a9e12)
  for (let fleck = 0; fleck < 700; fleck += 1) {
    context.fillStyle = random() > 0.5 ? 'rgba(255, 255, 255, 0.5)' : 'rgba(110, 96, 70, 0.035)'
    const length = (2 + random() * 5) * (width / 512)
    context.save()
    context.translate(random() * width, random() * height)
    context.rotate(random() * Math.PI)
    context.fillRect(0, 0, length, width / 560)
    context.restore()
  }
}

interface GlyphBox { text: string; left: number; width: number }

/** The index: rank over suit, in the top-left corner. Call again on a half-turned canvas for the other corner. */
function drawIndex(context: Ctx, u: number, rank: string, suit: CardArtSuit, ink: string, layout: CardFaceLayout) {
  const label = rank === 'T' ? '10' : rank
  const capHeight = layout.capHeight * u
  const size = capHeight / INDEX_CAP
  context.font = `bold ${size}px ${INDEX_FONT}`
  context.textAlign = 'left'
  context.textBaseline = 'alphabetic'
  let measured = 0
  const glyphs: GlyphBox[] = [...label].map(text => {
    const metrics = context.measureText(text) as TextMetrics | undefined
    const left = metrics?.actualBoundingBoxLeft ?? 0
    const right = metrics?.actualBoundingBoxRight ?? size * 0.6
    if (metrics?.actualBoundingBoxAscent) measured = Math.max(measured, metrics.actualBoundingBoxAscent)
    return { text, left, width: left + right }
  })
  // A "10" is set tight, like on any deck.
  const gap = size * 0.05
  const natural = glyphs.reduce((sum, glyph) => sum + glyph.width, 0) + gap * (glyphs.length - 1)
  const scaleY = capHeight / (measured || capHeight)
  // (Two figures are squeezed a little further, so a "10" keeps clear of the pips beside it.)
  const scaleX = Math.min(scaleY * 0.94, (layout.indexWidth * (glyphs.length > 1 ? 0.9 : 1) * u) / natural)
  const centre = (layout.indexLeft + layout.indexWidth / 2) * u
  context.save()
  context.translate(centre - (natural * scaleX) / 2, (layout.indexTop + layout.capHeight) * u)
  context.scale(scaleX, scaleY)
  context.fillStyle = ink
  const weight = (layout.bold ?? 0) * u
  if (weight > 0) {
    context.strokeStyle = ink
    context.lineJoin = 'round'
    context.lineWidth = weight / Math.max(scaleX, scaleY)
  }
  let x = 0
  for (const glyph of glyphs) {
    context.fillText(glyph.text, x + glyph.left, 0)
    if (weight > 0) context.strokeText(glyph.text, x + glyph.left, 0)
    x += glyph.width + gap
  }
  context.restore()
  if (layout.suitBeside) drawSuitShape(context, suit, (layout.indexLeft + layout.indexWidth + layout.suitGap + layout.suitSize / 2) * u, (layout.indexTop + layout.capHeight / 2) * u, layout.suitSize * u, ink, false, weight)
  else drawSuitShape(context, suit, centre, (layout.indexTop + layout.capHeight + layout.suitGap + layout.suitSize / 2) * u, layout.suitSize * u, ink, false, weight)
}

/** Bottom edge of the index block (card widths). */
function indexBottom(layout: CardFaceLayout) {
  return layout.suitBeside ? layout.indexTop + Math.max(layout.capHeight, layout.suitSize) : layout.indexTop + layout.capHeight + layout.suitGap + layout.suitSize
}

// ---------------------------------------------------------------------------
// Ace of spades: one big ornate pip.
// ---------------------------------------------------------------------------

function paintAceOfSpades(context: Ctx, u: number, height: number, ink: string, layout: CardFaceLayout) {
  const cx = u / 2
  const cy = height / 2
  const size = layout.aceSize * 1.5 * u
  drawSuitShape(context, 'spades', cx, cy - size * 0.03, size, ink)
  // Engraved lines inside the pip: a white keyline, a small white spade and a dark core.
  context.save()
  context.translate(cx, cy - size * 0.06)
  context.strokeStyle = STOCK
  context.lineWidth = size * 0.014
  const s = size * 0.36
  context.beginPath()
  context.moveTo(0, -s)
  context.bezierCurveTo(s * 0.28, -s * 0.54, s * 1.0, -s * 0.2, s * 0.94, s * 0.3)
  context.bezierCurveTo(s * 0.88, s * 0.74, s * 0.34, s * 0.8, 0, s * 0.5)
  context.bezierCurveTo(-s * 0.34, s * 0.8, -s * 0.88, s * 0.74, -s * 0.94, s * 0.3)
  context.bezierCurveTo(-s * 1.0, -s * 0.2, -s * 0.28, -s * 0.54, 0, -s)
  context.closePath()
  context.stroke()
  context.restore()
  drawSuitShape(context, 'spades', cx, cy - size * 0.05, size * 0.42, STOCK)
  drawSuitShape(context, 'diamonds', cx, cy - size * 0.065, size * 0.17, ink)
  // Rays fanning out of the keyline.
  context.save()
  context.translate(cx, cy + size * 0.02)
  context.strokeStyle = STOCK
  context.lineWidth = size * 0.008
  for (let ray = -4; ray <= 4; ray += 1) {
    if (ray === 0) continue
    const angle = Math.PI / 2 + ray * 0.2
    context.beginPath()
    context.moveTo(Math.cos(angle) * size * 0.25, Math.sin(angle) * size * 0.2 + size * 0.02)
    context.lineTo(Math.cos(angle) * size * 0.33, Math.sin(angle) * size * 0.27 + size * 0.02)
    context.stroke()
  }
  context.restore()
  // A laurel spray under the stem, each side.
  for (const side of [-1, 1]) {
    for (let leaf = 0; leaf < 6; leaf += 1) {
      const t = leaf / 5
      const angle = side * (0.35 + t * 0.95)
      const radius = size * 0.6
      const x = cx + Math.sin(angle) * radius
      const y = cy + size * 0.02 + Math.cos(angle) * radius * 0.94
      context.save()
      context.translate(x, y)
      context.rotate(-angle + side * 1.0)
      context.fillStyle = ink
      context.beginPath()
      context.ellipse(0, 0, size * 0.014, size * 0.04, 0, 0, Math.PI * 2)
      context.fill()
      context.restore()
    }
  }
}

// ---------------------------------------------------------------------------
// Court cards: a framed panel holding a figure drawn twice, the second a half turn of the first.
// ---------------------------------------------------------------------------

interface CourtPalette { main: string; second: string; hair: string }

function courtPalette(suit: CardArtSuit): CourtPalette {
  // Same four printing colours on every court card; the suits trade which one leads.
  if (suit === 'hearts') return { main: COURT_RED, second: COURT_BLUE, hair: COURT_GOLD }
  if (suit === 'diamonds') return { main: COURT_BLUE, second: COURT_RED, hair: COURT_GOLD }
  if (suit === 'spades') return { main: COURT_BLUE, second: COURT_RED, hair: INK }
  return { main: COURT_RED, second: COURT_BLUE, hair: INK }
}

const LINE = 0.0075

function outline(context: Ctx, fill: string | null, width = LINE) {
  if (fill) {
    context.fillStyle = fill
    context.fill()
  }
  context.lineWidth = width
  context.strokeStyle = INK
  context.stroke()
}

function polygon(context: Ctx, points: ReadonlyArray<readonly [number, number]>) {
  context.beginPath()
  points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)))
  context.closePath()
}

function circle(context: Ctx, x: number, y: number, radius: number) {
  context.beginPath()
  context.arc(x, y, radius, 0, Math.PI * 2)
}

/**
 * One half of a court figure (head at the top), in card-width units with the
 * head centred on x = 0. The robe runs on well past the middle of the card: the
 * caller clips it along the split.
 */
function drawCourtFigure(context: Ctx, rank: string, suit: CardArtSuit) {
  const { main, second, hair } = courtPalette(suit)
  const hairLine = hair === INK ? COURT_WHITE : INK
  context.lineJoin = 'round'
  context.lineCap = 'round'

  // Robe.
  context.beginPath()
  context.moveTo(-0.4, 0.69)
  context.quadraticCurveTo(-0.27, 0.57, -0.1, 0.535)
  context.lineTo(0.1, 0.535)
  context.quadraticCurveTo(0.27, 0.57, 0.4, 0.69)
  context.lineTo(0.4, 1.1)
  context.lineTo(-0.4, 1.1)
  context.closePath()
  outline(context, main)
  context.save()
  context.clip()
  // Brocade: rows of small gold lozenges.
  context.fillStyle = COURT_GOLD
  for (let row = 0; row < 9; row += 1) {
    for (let column = -6; column <= 6; column += 1) {
      const x = column * 0.066 + (row % 2 === 0 ? 0 : 0.033)
      const y = 0.59 + row * 0.058
      polygon(context, [[x, y - 0.017], [x + 0.012, y], [x, y + 0.017], [x - 0.012, y]])
      context.fill()
    }
  }
  context.restore()

  // Lapels in the second colour, edged in gold.
  for (const side of [-1, 1]) {
    polygon(context, [[side * 0.045, 0.55], [side * 0.2, 0.565], [side * 0.31, 0.8], [side * 0.17, 0.88], [side * 0.045, 0.72]])
    outline(context, second)
    context.beginPath()
    context.moveTo(side * 0.19, 0.6)
    context.lineTo(side * 0.275, 0.79)
    context.lineTo(side * 0.17, 0.85)
    context.lineWidth = 0.014
    context.strokeStyle = COURT_GOLD
    context.stroke()
  }
  // Front band with jewels.
  context.beginPath()
  context.rect(-0.045, 0.54, 0.09, 0.6)
  outline(context, COURT_GOLD)
  for (let jewel = 0; jewel < 8; jewel += 1) {
    const y = 0.6 + jewel * 0.062
    polygon(context, [[0, y - 0.022], [0.022, y], [0, y + 0.022], [-0.022, y]])
    outline(context, jewel % 2 === 0 ? second : main, 0.005)
  }

  // Ermine collar.
  context.beginPath()
  context.moveTo(-0.215, 0.575)
  context.quadraticCurveTo(0, 0.665, 0.215, 0.575)
  context.lineWidth = 0.066
  context.strokeStyle = INK
  context.stroke()
  context.lineWidth = 0.052
  context.strokeStyle = COURT_WHITE
  context.stroke()
  context.fillStyle = INK
  for (let tick = -3; tick <= 3; tick += 1) {
    const x = tick * 0.058
    const y = 0.62 - Math.abs(tick) * Math.abs(tick) * 0.0048
    context.beginPath()
    context.ellipse(x, y, 0.006, 0.013, 0, 0, Math.PI * 2)
    context.fill()
  }

  // Neck.
  context.beginPath()
  context.rect(-0.05, 0.47, 0.1, 0.1)
  outline(context, COURT_SKIN)

  // What the figure holds, on its left (our right).
  if (rank === 'K') {
    // Sword.
    polygon(context, [[0.262, 0.125], [0.29, 0.175], [0.29, 0.56], [0.234, 0.56], [0.234, 0.175]])
    outline(context, COURT_STEEL)
    context.beginPath()
    context.moveTo(0.262, 0.16)
    context.lineTo(0.262, 0.55)
    context.lineWidth = 0.005
    context.stroke()
    context.beginPath()
    context.rect(0.19, 0.555, 0.145, 0.03)
    outline(context, COURT_GOLD)
    context.beginPath()
    context.rect(0.245, 0.585, 0.034, 0.1)
    outline(context, second)
    circle(context, 0.262, 0.7, 0.024)
    outline(context, COURT_GOLD)
  } else if (rank === 'Q') {
    // Flower.
    context.beginPath()
    context.moveTo(0.262, 0.7)
    context.quadraticCurveTo(0.285, 0.5, 0.265, 0.3)
    context.lineWidth = 0.013
    context.strokeStyle = INK
    context.stroke()
    for (const [x, y, turn] of [[0.3, 0.44, 0.7], [0.238, 0.5, -0.7]] as const) {
      context.beginPath()
      context.ellipse(x, y, 0.017, 0.043, turn, 0, Math.PI * 2)
      outline(context, second, 0.005)
    }
    for (let petal = 0; petal < 5; petal += 1) {
      const angle = (petal / 5) * Math.PI * 2 - Math.PI / 2
      circle(context, 0.265 + Math.cos(angle) * 0.04, 0.24 + Math.sin(angle) * 0.04, 0.033)
      outline(context, suit === 'hearts' || suit === 'clubs' ? COURT_WHITE : COURT_RED, 0.005)
    }
    circle(context, 0.265, 0.24, 0.024)
    outline(context, COURT_GOLD, 0.005)
  } else {
    // Halberd.
    context.beginPath()
    context.rect(0.256, 0.15, 0.018, 0.56)
    outline(context, COURT_GOLD, 0.005)
    polygon(context, [[0.265, 0.105], [0.248, 0.165], [0.282, 0.165]])
    outline(context, COURT_STEEL, 0.005)
    context.beginPath()
    context.moveTo(0.274, 0.175)
    context.quadraticCurveTo(0.345, 0.225, 0.274, 0.3)
    context.closePath()
    outline(context, COURT_STEEL, 0.005)
    context.beginPath()
    context.moveTo(0.256, 0.19)
    context.lineTo(0.215, 0.22)
    context.lineTo(0.256, 0.25)
    context.closePath()
    outline(context, COURT_STEEL, 0.005)
  }
  // The hand on it, over a cuff.
  context.beginPath()
  context.rect(0.2, 0.655, 0.125, 0.05)
  outline(context, COURT_GOLD)
  context.beginPath()
  context.ellipse(0.262, 0.622, 0.05, 0.04, 0, 0, Math.PI * 2)
  outline(context, COURT_SKIN)
  context.lineWidth = 0.005
  for (const y of [0.606, 0.624, 0.642]) {
    context.beginPath()
    context.moveTo(0.225, y)
    context.lineTo(0.27, y)
    context.stroke()
  }

  // Queen's veil hangs behind the hair.
  if (rank === 'Q') {
    for (const side of [-1, 1]) {
      context.beginPath()
      context.moveTo(side * 0.1, 0.235)
      context.quadraticCurveTo(side * 0.2, 0.3, side * 0.205, 0.585)
      context.lineTo(side * 0.12, 0.6)
      context.lineTo(side * 0.07, 0.3)
      context.closePath()
      outline(context, second)
    }
  }

  // Hair.
  for (const side of [-1, 1]) {
    context.beginPath()
    if (rank === 'K') {
      context.moveTo(side * 0.075, 0.25)
      context.bezierCurveTo(side * 0.17, 0.26, side * 0.19, 0.36, side * 0.165, 0.43)
      context.bezierCurveTo(side * 0.2, 0.5, side * 0.14, 0.56, side * 0.085, 0.52)
      context.lineTo(side * 0.07, 0.4)
    } else if (rank === 'Q') {
      context.moveTo(side * 0.07, 0.25)
      context.bezierCurveTo(side * 0.16, 0.27, side * 0.17, 0.4, side * 0.155, 0.5)
      context.bezierCurveTo(side * 0.165, 0.56, side * 0.12, 0.6, side * 0.075, 0.585)
      context.lineTo(side * 0.07, 0.42)
    } else {
      context.moveTo(side * 0.075, 0.26)
      context.bezierCurveTo(side * 0.16, 0.27, side * 0.165, 0.38, side * 0.15, 0.45)
      context.bezierCurveTo(side * 0.21, 0.47, side * 0.19, 0.535, side * 0.13, 0.515)
      context.lineTo(side * 0.075, 0.47)
    }
    context.closePath()
    outline(context, hair)
    // Curls.
    context.strokeStyle = hairLine
    context.lineWidth = 0.005
    for (const y of rank === 'J' ? [0.34, 0.41] : [0.33, 0.4, 0.47]) {
      context.beginPath()
      context.arc(side * 0.128, y, 0.024, side > 0 ? -0.6 : Math.PI - 2.2, side > 0 ? 2.2 : Math.PI + 0.6)
      context.stroke()
    }
  }

  // Face.
  context.beginPath()
  context.moveTo(-0.092, 0.33)
  context.bezierCurveTo(-0.095, 0.24, 0.095, 0.24, 0.092, 0.33)
  context.bezierCurveTo(0.094, 0.42, 0.05, 0.495, 0, 0.5)
  context.bezierCurveTo(-0.05, 0.495, -0.094, 0.42, -0.092, 0.33)
  context.closePath()
  outline(context, COURT_SKIN)

  if (rank === 'K') {
    // Beard and moustache.
    context.beginPath()
    context.moveTo(-0.09, 0.39)
    context.bezierCurveTo(-0.1, 0.5, -0.05, 0.56, 0, 0.565)
    context.bezierCurveTo(0.05, 0.56, 0.1, 0.5, 0.09, 0.39)
    context.bezierCurveTo(0.06, 0.435, 0.03, 0.425, 0, 0.42)
    context.bezierCurveTo(-0.03, 0.425, -0.06, 0.435, -0.09, 0.39)
    context.closePath()
    outline(context, hair)
    context.strokeStyle = hairLine
    context.lineWidth = 0.005
    for (const [x, y] of [[-0.045, 0.49], [0.045, 0.49], [0, 0.525], [-0.06, 0.45], [0.06, 0.45]] as const) {
      context.beginPath()
      context.arc(x, y, 0.018, 0.3, Math.PI - 0.3)
      context.stroke()
    }
  }

  // Features.
  context.strokeStyle = INK
  context.lineWidth = 0.0085
  for (const side of [-1, 1]) {
    context.beginPath()
    context.moveTo(side * 0.022, 0.332)
    context.quadraticCurveTo(side * 0.045, 0.318, side * 0.07, 0.332)
    context.stroke()
  }
  for (const side of [-1, 1]) {
    context.beginPath()
    context.ellipse(side * 0.044, 0.357, 0.021, 0.0105, 0, 0, Math.PI * 2)
    outline(context, COURT_WHITE, 0.0055)
    circle(context, side * 0.044, 0.357, 0.0085)
    context.fillStyle = INK
    context.fill()
  }
  context.lineWidth = 0.007
  context.beginPath()
  context.moveTo(0.004, 0.35)
  context.lineTo(-0.008, 0.408)
  context.lineTo(0.012, 0.41)
  context.stroke()
  if (rank === 'K') {
    context.lineWidth = 0.011
    for (const side of [-1, 1]) {
      context.beginPath()
      context.moveTo(0, 0.428)
      context.quadraticCurveTo(side * 0.03, 0.418, side * 0.058, 0.44)
      context.stroke()
    }
    context.fillStyle = COURT_RED
    context.beginPath()
    context.ellipse(0, 0.452, 0.018, 0.007, 0, 0, Math.PI * 2)
    context.fill()
  } else {
    context.beginPath()
    context.ellipse(0, 0.443, rank === 'Q' ? 0.022 : 0.02, rank === 'Q' ? 0.0095 : 0.006, 0, 0, Math.PI * 2)
    context.fillStyle = rank === 'Q' ? COURT_RED : INK
    context.fill()
  }

  // Headwear.
  if (rank === 'J') {
    // Flat cap with a band and a feather.
    context.beginPath()
    context.moveTo(-0.115, 0.262)
    context.bezierCurveTo(-0.16, 0.15, 0.14, 0.13, 0.12, 0.262)
    context.closePath()
    outline(context, second)
    context.beginPath()
    context.rect(-0.105, 0.248, 0.21, 0.034)
    outline(context, COURT_GOLD)
    context.beginPath()
    context.moveTo(0.085, 0.22)
    context.bezierCurveTo(0.12, 0.13, 0.19, 0.12, 0.2, 0.19)
    context.bezierCurveTo(0.17, 0.165, 0.14, 0.18, 0.105, 0.235)
    context.closePath()
    outline(context, COURT_WHITE, 0.006)
  } else {
    const points = rank === 'K' ? 5 : 3
    const half = 0.107
    const top = rank === 'K' ? 0.13 : 0.155
    // The cap inside the crown.
    context.beginPath()
    context.moveTo(-half + 0.008, 0.245)
    context.quadraticCurveTo(0, top - 0.03, half - 0.008, 0.245)
    context.closePath()
    outline(context, main)
    // The crown: a band rising to points.
    context.beginPath()
    context.moveTo(-half, 0.278)
    context.lineTo(-half - 0.012, top + 0.035)
    for (let point = 0; point < points; point += 1) {
      const x0 = -half - 0.012 + (point / points) * (half * 2 + 0.024)
      const x1 = -half - 0.012 + ((point + 1) / points) * (half * 2 + 0.024)
      const middle = (x0 + x1) / 2
      const peak = top + Math.abs(middle) * 0.12
      if (point > 0) context.lineTo(x0, 0.215)
      context.lineTo(middle, peak)
      if (point === points - 1) context.lineTo(x1, top + 0.035)
    }
    context.lineTo(half, 0.278)
    context.closePath()
    outline(context, COURT_GOLD)
    context.beginPath()
    context.moveTo(-half, 0.25)
    context.lineTo(half, 0.25)
    context.lineWidth = 0.005
    context.stroke()
    for (let point = 0; point < points; point += 1) {
      const middle = -half - 0.012 + ((point + 0.5) / points) * (half * 2 + 0.024)
      circle(context, middle, top + Math.abs(middle) * 0.12 - 0.006, 0.014)
      outline(context, rank === 'K' ? COURT_RED : COURT_WHITE, 0.005)
    }
    for (let jewel = -2; jewel <= 2; jewel += 1) {
      circle(context, jewel * 0.04, 0.264, 0.0095)
      outline(context, jewel % 2 === 0 ? second : main, 0.004)
    }
  }
}

function paintCourt(context: Ctx, u: number, height: number, rank: string, suit: CardArtSuit, layout: CardFaceLayout) {
  const aspect = height / u
  const left = 0.13
  const right = 0.87
  // A wide index (suit beside rank) takes the whole top of the card: the panel starts under it, and the figures are drawn smaller.
  const wide = layout.suitBeside === true
  const top = wide ? indexBottom(layout) + 0.03 : 0.085
  const bottom = aspect - top
  // The index stands in a notch cut out of the panel's corner.
  const notchX = wide ? left : layout.indexLeft + layout.indexWidth + 0.03
  const notchY = wide ? top : indexBottom(layout) + 0.03
  const panel: Array<readonly [number, number]> = [
    [notchX, top], [right, top], [right, aspect - notchY], [1 - notchX, aspect - notchY], [1 - notchX, bottom],
    [left, bottom], [left, notchY], [notchX, notchY],
  ]
  // The figure stands a little clear of the notch.
  const centre = 0.5 + Math.max(0, notchX - 0.3) * 0.9
  // Split between the two half figures: a slanted line through the card's centre.
  const slant = 0.085
  const middle = aspect / 2

  context.save()
  context.scale(u, u)
  polygon(context, panel)
  context.fillStyle = COURT_WHITE
  context.fill()
  context.save()
  context.clip()
  for (const turned of [false, true]) {
    context.save()
    if (turned) {
      context.translate(1, aspect)
      context.rotate(Math.PI)
    }
    polygon(context, [[-0.1, -0.1], [1.1, -0.1], [1.1, middle - slant * 1.6], [-0.1, middle + slant * 1.6]])
    context.clip()
    context.translate(centre, wide ? top - 0.1 : 0)
    if (wide) context.scale(0.84, 0.84)
    drawCourtFigure(context, rank, suit)
    context.restore()
  }
  // The sash that hides the join.
  context.beginPath()
  context.moveTo(-0.1, middle + slant * 1.6)
  context.lineTo(1.1, middle - slant * 1.6)
  context.lineWidth = 0.05
  context.strokeStyle = INK
  context.stroke()
  context.lineWidth = 0.036
  context.strokeStyle = COURT_GOLD
  context.stroke()
  context.restore()
  // Frame: a blue keyline, like the boxed court cards of most decks.
  polygon(context, panel)
  context.lineJoin = 'miter'
  context.lineWidth = 0.009
  context.strokeStyle = COURT_BLUE
  context.stroke()
  context.restore()
}

/** Paints a whole card face. `ink` is the suit's print colour (red, black, or a four-colour-deck ink). */
export function paintCardFace(
  context: Ctx,
  width: number,
  height: number,
  rank: string,
  suit: CardArtSuit,
  ink: string,
  layout: CardFaceLayout = CARD_FACE_LAYOUTS.standard
) {
  const u = width
  paintStock(context, width, height)
  if (isCourtRank(rank)) {
    paintCourt(context, u, height, rank, suit, layout)
  } else if (rank === 'A') {
    if (suit === 'spades') paintAceOfSpades(context, u, height, ink, layout)
    else drawSuitShape(context, suit, u / 2, height / 2, layout.aceSize * u, ink)
  } else {
    for (const pip of getPipPlacements(rank, layout)) drawSuitShape(context, suit, pip.x * u, pip.y * u, layout.pipSize * u, ink, pip.flipped)
  }
  drawIndex(context, u, rank, suit, ink, layout)
  context.save()
  context.translate(width, height)
  context.rotate(Math.PI)
  drawIndex(context, u, rank, suit, ink, layout)
  context.restore()
}

/**
 * The hero's hole card as he reads it turned sideways (the Sideways peek): the same print as
 * the hole face (see CARD_FACE_LAYOUTS.hole) laid out across the card turned a quarter turn, so
 * its index stands upright along a long edge, in the corner the thumb bends up (and, turned
 * round, in the opposite one). Only that edge is ever seen: the rest is plain stock (a pip
 * there would show half cut off under the index).
 */
export function paintSidewaysCardFace(
  context: Ctx,
  width: number,
  height: number,
  rank: string,
  suit: CardArtSuit,
  ink: string,
  layout: CardFaceLayout = CARD_FACE_LAYOUTS.hole
) {
  paintStock(context, width, height)
  // Landscape: the card's length runs across, its width down (in card widths: height / width by 1).
  const u = width
  context.save()
  context.translate(width, 0)
  context.rotate(Math.PI / 2)
  drawIndex(context, u, rank, suit, ink, layout)
  context.translate(height, width)
  context.rotate(Math.PI)
  drawIndex(context, u, rank, suit, ink, layout)
  context.restore()
}

// ---------------------------------------------------------------------------
// The back: one design for every card.
// ---------------------------------------------------------------------------

const BACK_RED = '#a81b29'
const BACK_RED_DEEP = '#8f1522'

/**
 * A classic bordered back: white margin, a red panel filled with a diamond
 * lattice, a keyline frame with corner fans and a round centre medallion.
 * The same either way up, like every real back.
 */
export function paintCardBack(context: Ctx, width: number, height: number) {
  const u = width
  const aspect = height / u
  context.fillStyle = STOCK
  context.fillRect(0, 0, width, height)
  context.save()
  context.scale(u, u)
  const margin = 0.07
  const panel = { x: margin, y: margin, w: 1 - margin * 2, h: aspect - margin * 2 }
  const rounded = (inset: number, radius: number) => {
    const x = panel.x + inset
    const y = panel.y + inset
    const w = panel.w - inset * 2
    const h = panel.h - inset * 2
    context.beginPath()
    context.moveTo(x + radius, y)
    context.arcTo(x + w, y, x + w, y + h, radius)
    context.arcTo(x + w, y + h, x, y + h, radius)
    context.arcTo(x, y + h, x, y, radius)
    context.arcTo(x, y, x + radius, y, radius)
    context.closePath()
  }
  rounded(0, 0.03)
  context.fillStyle = BACK_RED
  context.fill()

  // Lattice field inside the frame.
  context.save()
  rounded(0.062, 0.012)
  context.clip()
  const cx = 0.5
  const cy = aspect / 2
  const step = (panel.w - 0.124) / 7
  context.strokeStyle = STOCK
  context.lineWidth = 0.0075
  context.beginPath()
  for (let line = -24; line <= 24; line += 1) {
    const offset = line * step
    context.moveTo(cx + offset - aspect, cy - aspect)
    context.lineTo(cx + offset + aspect, cy + aspect)
    context.moveTo(cx + offset + aspect, cy - aspect)
    context.lineTo(cx + offset - aspect, cy + aspect)
  }
  context.stroke()
  // A small diamond in each cell.
  context.fillStyle = STOCK
  for (let row = -14; row <= 14; row += 1) {
    for (let column = -8; column <= 8; column += 1) {
      const x = cx + column * step + (row % 2 === 0 ? step / 2 : 0)
      const y = cy + row * (step / 2)
      const r = 0.0105
      polygon(context, [[x, y - r * 1.3], [x + r, y], [x, y + r * 1.3], [x - r, y]])
      context.fill()
    }
  }
  context.restore()

  // Frame band between the panel edge and the lattice: solid red with a white keyline each side and a row of beads.
  context.strokeStyle = STOCK
  context.lineWidth = 0.008
  rounded(0.018, 0.022)
  context.stroke()
  context.lineWidth = 0.006
  rounded(0.062, 0.012)
  context.stroke()
  context.fillStyle = STOCK
  const beadInset = 0.04
  const beadsAcross = 19
  const beadsDown = Math.round(beadsAcross * ((panel.h - beadInset * 2) / (panel.w - beadInset * 2)))
  for (let bead = 0; bead <= beadsAcross; bead += 1) {
    const x = panel.x + beadInset + (bead / beadsAcross) * (panel.w - beadInset * 2)
    for (const y of [panel.y + beadInset, panel.y + panel.h - beadInset]) {
      circle(context, x, y, 0.0068)
      context.fill()
    }
  }
  for (let bead = 1; bead < beadsDown; bead += 1) {
    const y = panel.y + beadInset + (bead / beadsDown) * (panel.h - beadInset * 2)
    for (const x of [panel.x + beadInset, panel.x + panel.w - beadInset]) {
      circle(context, x, y, 0.0068)
      context.fill()
    }
  }

  // Corner fans.
  for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
    const x = sx > 0 ? panel.x + 0.062 : panel.x + panel.w - 0.062
    const y = sy > 0 ? panel.y + 0.062 : panel.y + panel.h - 0.062
    context.save()
    context.translate(x, y)
    context.scale(sx, sy)
    context.beginPath()
    context.moveTo(0, 0)
    context.lineTo(0.15, 0)
    context.quadraticCurveTo(0.13, 0.13, 0, 0.15)
    context.closePath()
    context.fillStyle = BACK_RED_DEEP
    context.fill()
    context.lineWidth = 0.006
    context.strokeStyle = STOCK
    context.stroke()
    for (let rib = 1; rib <= 4; rib += 1) {
      const angle = (rib / 5) * (Math.PI / 2)
      context.beginPath()
      context.moveTo(Math.cos(angle) * 0.03, Math.sin(angle) * 0.03)
      context.lineTo(Math.cos(angle) * 0.125, Math.sin(angle) * 0.125)
      context.lineWidth = 0.0045
      context.stroke()
    }
    context.restore()
  }

  // Centre medallion: rings round an eight-point star.
  circle(context, cx, cy, 0.19)
  context.fillStyle = STOCK
  context.fill()
  circle(context, cx, cy, 0.172)
  context.fillStyle = BACK_RED_DEEP
  context.fill()
  context.strokeStyle = STOCK
  context.lineWidth = 0.006
  circle(context, cx, cy, 0.14)
  context.stroke()
  for (let bead = 0; bead < 24; bead += 1) {
    const angle = (bead / 24) * Math.PI * 2
    circle(context, cx + Math.cos(angle) * 0.156, cy + Math.sin(angle) * 0.156, 0.0058)
    context.fillStyle = STOCK
    context.fill()
  }
  context.beginPath()
  for (let point = 0; point < 16; point += 1) {
    const angle = (point / 16) * Math.PI * 2 - Math.PI / 2
    const radius = point % 2 === 0 ? 0.125 : 0.052
    const x = cx + Math.cos(angle) * radius
    const y = cy + Math.sin(angle) * radius
    if (point === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  }
  context.closePath()
  context.fillStyle = STOCK
  context.fill()
  circle(context, cx, cy, 0.034)
  context.fillStyle = BACK_RED
  context.fill()
  context.restore()
}
