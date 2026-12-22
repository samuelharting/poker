import * as THREE from 'three'
import { drawSuit, type FeltLayout } from './sceneTextures'
import type { FeltPalette, ThemeTextureKind } from './tableThemes'
import { isTexturePaintDeferred, markCanvasPainted, markCanvasUnpainted, pixelImage, queueTexturePaint, trackAsyncTexturePaint } from './texturePaintQueue'
import {
  computePbrPixels,
  EXTRA_PBR_RECIPES,
  heightToNormal,
  PBR_RECIPES,
  recipeForKey,
  recipeMapSize,
  seededRandom,
  type BakedPbrPixels,
  type PbrRecipe,
} from './themeTexturePbr'

export { computeNamedPbrPixels, type BakedPbrPixels } from './themeTexturePbr'

/**
 * Canvas-painted textures for the table themes. Like the lounge's own art,
 * nothing ships as an image: every surface is drawn at runtime. Unlike the
 * lounge's cached textures, these belong to the active theme, so each one is
 * pushed into a `sink` and disposed when the theme is switched away.
 *
 * Without a DOM (unit tests) every painter returns a 1x1 placeholder so theme
 * builders stay runnable.
 */

export type TextureSink = THREE.Texture[]

interface PaintOptions {
  repeat?: readonly [number, number]
  /** Colour data (default) or linear data such as bump and roughness. */
  linear?: boolean
  anisotropy?: number
}

function placeholderTexture() {
  const texture = new THREE.DataTexture(new Uint8Array([24, 24, 28, 255]), 1, 1)
  texture.needsUpdate = true
  return texture
}

function paint(
  sink: TextureSink,
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D, width: number, height: number) => void,
  options: PaintOptions = {}
): THREE.Texture {
  let texture: THREE.Texture
  if (typeof document === 'undefined') {
    texture = placeholderTexture()
  } else {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (context) draw(context, width, height)
    texture = new THREE.CanvasTexture(canvas)
  }
  return finishTexture(sink, texture, options)
}

/**
 * Canvases whose bake is still queued (texturePaintQueue.ts), with the textures
 * already wrapped around them: each is re-uploaded once the pixels are in.
 */
const unpaintedCanvases = new Map<HTMLCanvasElement, THREE.Texture[]>()

const canvasSources = new WeakMap<HTMLCanvasElement, THREE.Texture['source']>()

/** Wraps a cached canvas (painted, or about to be) in a fresh texture the sink owns. */
function wrapCanvas(sink: TextureSink, canvas: HTMLCanvasElement | null, options: PaintOptions = {}) {
  const texture = finishTexture(sink, canvas ? new THREE.CanvasTexture(canvas) : placeholderTexture(), options)
  if (canvas) {
    // One Source per canvas: textures that differ only in repeat share one GPU upload.
    const source = canvasSources.get(canvas)
    if (source) texture.source = source
    else canvasSources.set(canvas, texture.source)
  }
  if (canvas) unpaintedCanvases.get(canvas)?.push(texture)
  return texture
}

function finishTexture(sink: TextureSink, texture: THREE.Texture, options: PaintOptions) {
  texture.colorSpace = options.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace
  texture.anisotropy = options.anisotropy ?? 8
  if (options.repeat) {
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.repeat.set(options.repeat[0], options.repeat[1])
  }
  // Static transform: no per-frame uv matrix rebuild (call updateMatrix after changing repeat).
  texture.matrixAutoUpdate = false
  texture.updateMatrix()
  sink.push(texture)
  return texture
}

// ---------------------------------------------------------------------------
// Procedural PBR: per-pixel fields (albedo, height, roughness) baked once into
// canvases, a Sobel pass turning height into a tangent-space normal map. The
// canvases are cached per recipe; every build wraps them in its own textures so
// a theme switch can dispose those freely.

/**
 * Off-thread baker for the named recipes, when the page has one (see
 * themeTextureWorkerClient.ts; the room installs it). It is injected rather
 * than imported so this module never pulls in the code that starts workers. Resolves to null when the bake has
 * to happen on the main thread after all.
 */
type PbrWorkerBaker = (key: string) => Promise<BakedPbrPixels | null>
let pbrWorkerBaker: PbrWorkerBaker | null = null

export function setPbrWorkerBaker(baker: PbrWorkerBaker | null) {
  pbrWorkerBaker = baker
}

/** Off-thread heightToNormal (themeTextureWorkerClient.ts reliefToNormalInWorker), injected like the baker above. */
let reliefWorker: ((relief: Float32Array, width: number, height: number, strength: number) => Promise<Uint8ClampedArray | null>) | null = null

export function setReliefWorker(worker: typeof reliefWorker) {
  reliefWorker = worker
}

interface PbrCanvases {
  albedo: HTMLCanvasElement
  normal: HTMLCanvasElement
  roughness: HTMLCanvasElement | null
}

const pbrCache = new Map<string, PbrCanvases | null>()

function blankCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function putPixels(canvas: HTMLCanvasElement, pixels: Uint8ClampedArray) {
  const context = canvas.getContext('2d')
  if (!context) return false
  const image = context.createImageData(canvas.width, canvas.height)
  image.data.set(pixels)
  context.putImageData(image, 0, 0)
  return true
}

/** Hands finished pixels to every texture wrapped around a canvas that was given out blank (three uploads them as they are). */
function fillBlank(canvas: HTMLCanvasElement, pixels: Uint8ClampedArray) {
  const source = canvasSources.get(canvas)
  const image = source ? pixelImage(pixels, canvas.width, canvas.height) : null
  if (source && image) source.data = image
  else putPixels(canvas, pixels)
}

function canvasFromPixels(width: number, height: number, pixels: Uint8ClampedArray) {
  const canvas = blankCanvas(width, height)
  return putPixels(canvas, pixels) ? canvas : null
}

/**
 * Bakes (once) and returns the canvases for a recipe, or null without a DOM /
 * 2D context. While a room is warming up the pixels are computed later (see
 * texturePaintQueue.ts): the canvases come back blank and every texture
 * wrapped around them is re-uploaded once they are painted.
 */
function bakePbr(key: string, recipe: PbrRecipe): PbrCanvases | null {
  if (pbrCache.has(key)) return pbrCache.get(key) ?? null
  if (typeof document === 'undefined') return null
  const probe = document.createElement('canvas').getContext('2d')
  if (!probe) {
    pbrCache.set(key, null)
    return null
  }
  const [width, height] = recipeMapSize(recipe, 'albedo')
  const normalSize = recipeMapSize(recipe, 'normal')
  const roughnessSize = recipeMapSize(recipe, 'roughness')
  if (isTexturePaintDeferred()) {
    const baked: PbrCanvases = {
      albedo: blankCanvas(width, height),
      normal: blankCanvas(...normalSize),
      roughness: recipe.noRoughness ? null : blankCanvas(...roughnessSize),
    }
    const canvases = [baked.albedo, baked.normal, baked.roughness].filter((canvas): canvas is HTMLCanvasElement => canvas !== null)
    for (const canvas of canvases) {
      unpaintedCanvases.set(canvas, [])
      markCanvasUnpainted(canvas)
    }
    pbrCache.set(key, baked)
    const finish = trackAsyncTexturePaint()
    const apply = (pixels: BakedPbrPixels) => {
      fillBlank(baked.albedo, pixels.albedo)
      fillBlank(baked.normal, pixels.normal)
      if (baked.roughness && pixels.roughness) fillBlank(baked.roughness, pixels.roughness)
      for (const canvas of canvases) {
        for (const texture of unpaintedCanvases.get(canvas) ?? []) texture.needsUpdate = true
        unpaintedCanvases.delete(canvas)
        markCanvasPainted(canvas)
      }
      finish()
    }
    // A worker bakes it when it can (the named recipes below); otherwise the
    // main thread does, between frames, as part of the paint queue.
    const onMainThread = () => queueTexturePaint(() => apply(computePbrPixels(recipe)), key)
    if (pbrWorkerBaker && recipeForKey(key) === recipe) {
      const startedAt = performance.now()
      pbrWorkerBaker(key).then(pixels => {
        if (!pixels || pixels.albedo.length !== width * height * 4) {
          onMainThread()
          return
        }
        apply(pixels)
        try {
          performance.measure(`p3d-bake-worker:${key}`, { start: startedAt, end: performance.now() })
        } catch {
          // Timeline entries are a diagnostic nicety only.
        }
      }, onMainThread)
    } else {
      onMainThread()
    }
    return baked
  }
  const pixels = computePbrPixels(recipe)
  const albedo = canvasFromPixels(width, height, pixels.albedo)
  const normal = canvasFromPixels(...normalSize, pixels.normal)
  const roughness = pixels.roughness ? canvasFromPixels(...roughnessSize, pixels.roughness) : null
  const baked = albedo && normal ? { albedo, normal, roughness } : null
  pbrCache.set(key, baked)
  return baked
}

export interface SurfaceSet {
  map: THREE.Texture
  normalMap: THREE.Texture | null
  roughnessMap: THREE.Texture | null
}

function wrapSet(sink: TextureSink, baked: PbrCanvases | null, options: PaintOptions): SurfaceSet {
  const map = wrapCanvas(sink, baked?.albedo ?? null, options)
  if (!baked) return { map, normalMap: null, roughnessMap: null }
  return {
    map,
    normalMap: wrapCanvas(sink, baked.normal, { ...options, linear: true }),
    roughnessMap: baked.roughness ? wrapCanvas(sink, baked.roughness, { ...options, linear: true }) : null,
  }
}

/**
 * Board edges of the paneling tile as fractions of its width (0 first, 1
 * last): the same layout generatePaneling draws (same seed, same first ten
 * draws). The prop layer splits its paneling sheets on these so a recoloured
 * board stops exactly at a groove.
 */
export function basementPanelingBoardEdges(): number[] {
  const random = seededRandom(0xba5e)
  const weights = Array.from({ length: 10 }, () => 0.72 + random() * 0.56)
  const total = weights.reduce((sum, value) => sum + value, 0)
  const edges = [0]
  let cursor = 0
  for (const weight of weights) {
    cursor += weight / total
    edges.push(Math.round(cursor * 1024) / 1024)
  }
  edges[edges.length - 1] = 1
  return edges
}

/** The braided rug's albedo + normal (its roughness is uniform). */
export function createBasementRugSet(sink: TextureSink, anisotropy = 8): SurfaceSet {
  return wrapSet(sink, bakePbr('basement-rug', PBR_RECIPES['basement-rug']), { anisotropy })
}

function displayFont() {
  if (typeof document === 'undefined') return "'Arial Black', sans-serif"
  const variable = getComputedStyle(document.documentElement).getPropertyValue('--font-unbounded').trim()
  return variable ? `${variable}, 'Arial Black', sans-serif` : "'Arial Black', sans-serif"
}

// ---------------------------------------------------------------------------
// Felt

/** The printed felt in a theme's colours. Same layout and UVs as the stock felt. */
export function createThemedFeltTexture(sink: TextureSink, layout: FeltLayout, palette: FeltPalette) {
  const width = 2048
  const height = Math.round(width * (layout.semiZ / layout.semiX))
  return paint(sink, width, height, (context) => {
    const toX = (worldX: number) => ((worldX + layout.semiX) / (layout.semiX * 2)) * width
    const toY = (worldZ: number) => ((worldZ + layout.semiZ) / (layout.semiZ * 2)) * height
    const scaleX = width / (layout.semiX * 2)
    const scaleY = height / (layout.semiZ * 2)
    const random = seededRandom(0x7e17)

    const pool = context.createRadialGradient(width / 2, height * 0.46, height * 0.08, width / 2, height / 2, width * 0.56)
    pool.addColorStop(0, palette.pool[0])
    pool.addColorStop(0.55, palette.pool[1])
    pool.addColorStop(1, palette.pool[2])
    context.fillStyle = pool
    context.fillRect(0, 0, width, height)

    context.globalAlpha = 0.07
    for (let fibre = 0; fibre < 20000; fibre += 1) {
      context.fillStyle = random() > 0.5 ? '#ffffff' : '#000008'
      context.fillRect(random() * width, random() * height, 1 + random() * 3, 1)
    }
    context.globalAlpha = 1

    for (let blotch = 0; blotch < 50; blotch += 1) {
      const bx = random() * width
      const by = random() * height
      const br = width * (0.03 + random() * 0.06)
      const blot = context.createRadialGradient(bx, by, 0, bx, by, br)
      blot.addColorStop(0, random() > 0.5 ? `rgba(${palette.highlight}, 0.05)` : `rgba(${palette.shade}, 0.07)`)
      blot.addColorStop(1, 'rgba(0, 0, 0, 0)')
      context.fillStyle = blot
      context.fillRect(bx - br, by - br, br * 2, br * 2)
    }

    // Pinstripe just inside the rail, then the betting line.
    context.strokeStyle = `rgba(${palette.line}, 0.3)`
    context.lineWidth = 3
    context.beginPath()
    context.ellipse(width / 2, height / 2, width / 2 - 34, height / 2 - 34, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = `rgba(${palette.shade}, 0.35)`
    context.lineWidth = 10
    context.beginPath()
    context.ellipse(width / 2, height / 2, width / 2 - 48, height / 2 - 48, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = `rgba(${palette.line}, 0.6)`
    context.lineWidth = 7
    context.beginPath()
    context.ellipse(width / 2, height / 2, layout.lineX * scaleX, layout.lineZ * scaleY, 0, 0, Math.PI * 2)
    context.stroke()
    context.strokeStyle = `rgba(${palette.line}, 0.22)`
    context.lineWidth = 3
    context.beginPath()
    context.ellipse(width / 2, height / 2, layout.lineX * scaleX + 22, layout.lineZ * scaleY + 22, 0, 0, Math.PI * 2)
    context.stroke()

    const cardW = layout.cardWidth * scaleX
    const cardH = layout.cardDepth * scaleY
    context.fillStyle = `rgba(${palette.shade}, 0.14)`
    for (const worldX of layout.boardXs) {
      const x = toX(worldX) - cardW / 2
      const y = toY(layout.boardZ) - cardH / 2
      const r = cardW * 0.1
      context.beginPath()
      context.moveTo(x + r, y)
      context.arcTo(x + cardW, y, x + cardW, y + cardH, r)
      context.arcTo(x + cardW, y + cardH, x, y + cardH, r)
      context.arcTo(x, y + cardH, x, y, r)
      context.arcTo(x, y, x + cardW, y, r)
      context.closePath()
      context.fill()
    }

    // Crest and table name between the board and the betting line, faint enough that
    // chips and cards stay the brightest things. Kept narrow, so it reads past the pot
    // on its left, and off the line. The lettering is stretched away from the seats
    // like road paint: they all read it at a shallow angle.
    const boardBottom = toY(layout.boardZ) + cardH / 2
    const lineBottom = height / 2 + layout.lineZ * scaleY
    const room = lineBottom - boardBottom
    const crestRadius = room * 0.2
    const crestCenterY = boardBottom + room * 0.32
    context.strokeStyle = `rgba(${palette.accent}, 0.3)`
    context.lineWidth = 4
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius, 0, Math.PI * 2)
    context.stroke()
    context.lineWidth = 2
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius * 0.8, 0, Math.PI * 2)
    context.stroke()
    drawSuit(context, 'spades', width / 2, crestCenterY + 2, crestRadius * 0.95, `rgba(${palette.accent}, 0.3)`)
    for (const side of [-1, 1]) {
      context.strokeStyle = `rgba(${palette.accent}, 0.22)`
      context.lineWidth = 3
      context.beginPath()
      context.moveTo(width / 2 + side * crestRadius * 1.4, crestCenterY)
      context.lineTo(width / 2 + side * crestRadius * 3.4, crestCenterY)
      context.stroke()
      drawSuit(context, side < 0 ? 'hearts' : 'diamonds', width / 2 + side * crestRadius * 3.9, crestCenterY, crestRadius * 0.5, `rgba(${palette.accent}, 0.24)`)
    }
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const fontSize = height * 0.0185
    context.font = `700 ${fontSize}px ${displayFont()}`
    const tracking = fontSize * 0.2
    const letters = [...palette.label]
    const widths = letters.map(letter => context.measureText(letter).width + tracking)
    const total = widths.reduce((sum, value) => sum + value, 0) - tracking
    const baseY = boardBottom + room * 0.76
    let cursor = -total / 2
    letters.forEach((letter, index) => {
      const advance = widths[index]!
      const mid = cursor + (advance - tracking) / 2
      cursor += advance
      context.save()
      context.translate(width / 2 + mid, baseY)
      context.scale(1, 1.6)
      context.fillStyle = `rgba(${palette.shade}, 0.24)`
      context.fillText(letter, 0.7, 1)
      context.fillStyle = `rgba(${palette.accent}, 0.55)`
      context.fillText(letter, 0, 0)
      context.restore()
    })
    const crestTopY = toY(layout.boardZ) - cardH / 2 - height * 0.12
    for (const [index, suit] of (['spades', 'hearts', 'clubs', 'diamonds'] as const).entries()) {
      drawSuit(context, suit, width / 2 + (index - 1.5) * height * 0.06, crestTopY, height * 0.036, `rgba(${palette.accent}, 0.18)`)
    }

    const vignette = context.createRadialGradient(width / 2, height / 2, height * 0.3, width / 2, height / 2, width * 0.52)
    vignette.addColorStop(0, 'rgba(0,0,0,0)')
    vignette.addColorStop(1, `rgba(${palette.shade}, 0.5)`)
    context.fillStyle = vignette
    context.fillRect(0, 0, width, height)
  })
}

// ---------------------------------------------------------------------------
// Neon, glints, posters

/** A soft four-point star used by the twinkling glints (chandelier crystals, stars). */
export function createSparkleTexture(sink: TextureSink) {
  return paint(sink, 64, 64, (context) => {
    context.clearRect(0, 0, 64, 64)
    const glow = context.createRadialGradient(32, 32, 0, 32, 32, 22)
    glow.addColorStop(0, 'rgba(255,255,255,1)')
    glow.addColorStop(0.25, 'rgba(255,255,255,0.45)')
    glow.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = glow
    context.fillRect(0, 0, 64, 64)
    context.strokeStyle = 'rgba(255,255,255,0.9)'
    context.lineCap = 'round'
    for (const [dx, dy, len, w] of [[1, 0, 30, 1.6], [0, 1, 30, 1.6], [0.7, 0.7, 14, 1], [0.7, -0.7, 14, 1]] as const) {
      context.lineWidth = w
      context.beginPath()
      context.moveTo(32 - dx * len, 32 - dy * len)
      context.lineTo(32 + dx * len, 32 + dy * len)
      context.stroke()
    }
  })
}

/** A radial glow (floor pools, bulb halos). RGB is "r, g, b". */
export function createRadialGlowTexture(sink: TextureSink, rgb: string, alpha: number) {
  return paint(sink, 256, 256, (context) => {
    const glow = context.createRadialGradient(128, 128, 0, 128, 128, 128)
    // A smooth bell that lands on zero with no slope: a straight ramp ends in a visible rim.
    for (let stop = 0; stop <= 16; stop += 1) {
      const t = stop / 16
      glow.addColorStop(t, `rgba(${rgb}, ${(alpha * Math.exp(-t * t * 3.2) * (1 - t * t) ** 2).toFixed(4)})`)
    }
    context.fillStyle = glow
    context.fillRect(0, 0, 256, 256)
  })
}

export interface AtlasRect { x: number; y: number; w: number; h: number }
export const BASEMENT_ATLAS_SIZE = 512
/** (Owner: no posters, pennants or calendars on the walls. The dartboard is the only printed piece.) */
export const BASEMENT_ATLAS: Readonly<Record<'dartboard', AtlasRect>> = {
  dartboard: { x: 0, y: 0, w: 512, h: 512 },
}

/** A regulation board's rings, as shares of its radius (451 mm across; the doubles end well inside the edge). */
const DART_RINGS = { bull: 0.032, outerBull: 0.075, trebleIn: 0.44, trebleOut: 0.51, doubleIn: 0.73, doubleOut: 0.8 } as const
const DART_NUMBERS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5] as const

/** The dartboard's face: black and cream beds, red and green scoring rings, numbers on the black surround. */
export function createBasementAtlasTexture(sink: TextureSink) {
  return paint(sink, BASEMENT_ATLAS_SIZE, BASEMENT_ATLAS_SIZE, (context, size) => {
    const c = size / 2
    const cream = '#f2e4be'
    const black = '#17130f'
    const red = '#dc3a30'
    const green = '#2f9f60'
    context.fillStyle = black
    context.fillRect(0, 0, size, size)
    const wedge = (inner: number, outer: number, segment: number, color: string) => {
      const start = (segment / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
      context.fillStyle = color
      context.beginPath()
      context.arc(c, c, c * outer, start, start + Math.PI / 10)
      context.arc(c, c, c * inner, start + Math.PI / 10, start, true)
      context.closePath()
      context.fill()
    }
    for (let segment = 0; segment < 20; segment += 1) {
      const dark = segment % 2 === 0
      wedge(DART_RINGS.outerBull, DART_RINGS.doubleOut, segment, dark ? black : cream)
      wedge(DART_RINGS.trebleIn, DART_RINGS.trebleOut, segment, dark ? red : green)
      wedge(DART_RINGS.doubleIn, DART_RINGS.doubleOut, segment, dark ? red : green)
    }
    for (const [radius, color] of [[DART_RINGS.outerBull, green], [DART_RINGS.bull, red]] as const) {
      context.fillStyle = color
      context.beginPath()
      context.arc(c, c, c * radius, 0, Math.PI * 2)
      context.fill()
    }
    // The wire spider catches the lamp.
    context.strokeStyle = 'rgba(190, 186, 176, 0.5)'
    context.lineWidth = 1.6
    for (const ratio of Object.values(DART_RINGS)) {
      context.beginPath()
      context.arc(c, c, c * ratio, 0, Math.PI * 2)
      context.stroke()
    }
    context.fillStyle = '#f4f0e4'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.font = `700 ${size * 0.075}px Arial, sans-serif`
    DART_NUMBERS.forEach((value, segment) => {
      const angle = (segment / 20) * Math.PI * 2 - Math.PI / 2
      const start = angle - Math.PI / 20
      context.beginPath()
      context.moveTo(c + Math.cos(start) * c * DART_RINGS.outerBull, c + Math.sin(start) * c * DART_RINGS.outerBull)
      context.lineTo(c + Math.cos(start) * c * DART_RINGS.doubleOut, c + Math.sin(start) * c * DART_RINGS.doubleOut)
      context.stroke()
      context.fillText(String(value), c + Math.cos(angle) * c * 0.898, c + Math.sin(angle) * c * 0.898)
    })
  })
}

/** Relief for the dartboard: sisal fibres and the raised wire spider. */
export function createBasementAtlasNormal(sink: TextureSink) {
  const key = 'basement-atlas-normal'
  let canvas = pbrCache.get(key)?.normal ?? null
  if (!pbrCache.has(key) && typeof document !== 'undefined') {
    const size = BASEMENT_ATLAS_SIZE
    const probe = document.createElement('canvas').getContext('2d')
    if (probe) {
      const target = canvas = blankCanvas(size, size)
      if (isTexturePaintDeferred()) {
        unpaintedCanvases.set(target, [])
        markCanvasUnpainted(target)
        const finish = trackAsyncTexturePaint()
        const apply = (pixels: Uint8ClampedArray | null) => {
          if (pixels) fillBlank(target, pixels)
          for (const texture of unpaintedCanvases.get(target) ?? []) texture.needsUpdate = true
          unpaintedCanvases.delete(target)
          markCanvasPainted(target)
          finish()
        }
        // The relief is drawn here (a fifth of a second), its normals worked out in a worker.
        queueTexturePaint(() => {
          const relief = paintBasementAtlasRelief()
          const here = () => queueTexturePaint(() => apply(relief && heightToNormal(relief, size, size, 0.2)), key)
          if (relief && reliefWorker) reliefWorker(relief, size, size, 0.2).then(pixels => (pixels ? apply(pixels) : here()), here)
          else here()
        }, `${key}-relief`)
      } else {
        const relief = paintBasementAtlasRelief()
        if (relief) putPixels(target, heightToNormal(relief, size, size, 0.2))
      }
    }
    pbrCache.set(key, canvas ? { albedo: canvas, normal: canvas, roughness: null } : null)
  }
  return wrapCanvas(sink, canvas, { linear: true })
}

/** The atlas relief as heights (null without a 2D context). */
function paintBasementAtlasRelief(): Float32Array | null {
  const size = BASEMENT_ATLAS_SIZE
  const heightCanvas = document.createElement('canvas')
  heightCanvas.width = size
  heightCanvas.height = size
  const context = heightCanvas.getContext('2d', { willReadFrequently: true })
  if (context) {
    const random = seededRandom(0xa7a5)
    const c = size / 2
    context.fillStyle = 'rgb(128,128,128)'
    context.fillRect(0, 0, size, size)
    for (let fibre = 0; fibre < 26000; fibre += 1) {
      const angle = random() * Math.PI * 2
      const radius = Math.sqrt(random()) * c
      const tone = 100 + random() * 60
      context.fillStyle = `rgb(${tone},${tone},${tone})`
      context.fillRect(c + Math.cos(angle) * radius, c + Math.sin(angle) * radius, 1.5, 1.5)
    }
    context.strokeStyle = 'rgb(240,240,240)'
    context.lineWidth = 2.2
    for (const ratio of Object.values(DART_RINGS)) {
      context.beginPath()
      context.arc(c, c, c * ratio, 0, Math.PI * 2)
      context.stroke()
    }
    for (let segment = 0; segment < 20; segment += 1) {
      const angle = (segment / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
      context.beginPath()
      context.moveTo(c + Math.cos(angle) * c * DART_RINGS.outerBull, c + Math.sin(angle) * c * DART_RINGS.outerBull)
      context.lineTo(c + Math.cos(angle) * c * DART_RINGS.doubleOut, c + Math.sin(angle) * c * DART_RINGS.doubleOut)
      context.stroke()
    }
    const pixels = context.getImageData(0, 0, size, size).data
    const relief = new Float32Array(size * size)
    for (let index = 0; index < relief.length; index += 1) relief[index] = (pixels[index * 4]! / 255) * 6
    return relief
  }
  return null
}

// ---------------------------------------------------------------------------
// Surfaces

/** Every surface kind is a basement surface baked per pixel as a full PBR set (see PBR_RECIPES). */
export const THEME_TEXTURE_KINDS = Object.keys(PBR_RECIPES) as ThemeTextureKind[]

/** One themed surface's colour map (own copy: safe to dispose with the theme). */
export function createSurfaceTexture(
  sink: TextureSink,
  kind: ThemeTextureKind,
  repeat?: readonly [number, number],
  anisotropy = 8
) {
  return wrapCanvas(sink, bakePbr(kind, PBR_RECIPES[kind])?.albedo ?? null, { repeat, anisotropy })
}

/** A themed surface with its normal and roughness maps. All textures land in the sink and share one repeat. */
export function createSurfaceSet(
  sink: TextureSink,
  kind: ThemeTextureKind,
  repeat?: readonly [number, number],
  anisotropy = 8
): SurfaceSet {
  return wrapSet(sink, bakePbr(kind, PBR_RECIPES[kind]), { repeat, anisotropy })
}

// ---------------------------------------------------------------------------
// Basement wood trim (baseboards, shelf, frames, mouldings)

/** Neutral stained-wood set; vertex colours on the trim tint it per piece. */
export function createTrimWoodSet(sink: TextureSink, anisotropy = 8): SurfaceSet {
  return wrapSet(sink, bakePbr('basement-trim', EXTRA_PBR_RECIPES['basement-trim']!), {
    repeat: [1, 1],
    anisotropy,
  })
}
