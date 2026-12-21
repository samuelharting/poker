import * as THREE from 'three'
import { drawSuit, type FeltLayout } from './sceneTextures'
import type { FeltPalette, ThemeTextureKind } from './tableThemes'
import { isTexturePaintDeferred, markCanvasPainted, markCanvasUnpainted, queueTexturePaint, trackAsyncTexturePaint } from './texturePaintQueue'
import {
  computePbrPixels,
  EXTRA_PBR_RECIPES,
  heightToNormal,
  PBR_RECIPES,
  recipeForKey,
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

/** Wraps a cached canvas (painted, or about to be) in a fresh texture the sink owns. */
function wrapCanvas(sink: TextureSink, canvas: HTMLCanvasElement | null, options: PaintOptions = {}) {
  const texture = finishTexture(sink, canvas ? new THREE.CanvasTexture(canvas) : placeholderTexture(), options)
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
  const { width, height } = recipe
  if (isTexturePaintDeferred()) {
    const baked: PbrCanvases = {
      albedo: blankCanvas(width, height),
      normal: blankCanvas(width, height),
      roughness: recipe.noRoughness ? null : blankCanvas(width, height),
    }
    const canvases = [baked.albedo, baked.normal, baked.roughness].filter((canvas): canvas is HTMLCanvasElement => canvas !== null)
    for (const canvas of canvases) {
      unpaintedCanvases.set(canvas, [])
      markCanvasUnpainted(canvas)
    }
    pbrCache.set(key, baked)
    const finish = trackAsyncTexturePaint()
    const apply = (pixels: BakedPbrPixels) => {
      putPixels(baked.albedo, pixels.albedo)
      putPixels(baked.normal, pixels.normal)
      if (baked.roughness && pixels.roughness) putPixels(baked.roughness, pixels.roughness)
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
  const normal = canvasFromPixels(width, height, pixels.normal)
  const roughness = pixels.roughness ? canvasFromPixels(width, height, pixels.roughness) : null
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

    // Crest and table name, faint enough that chips and cards stay the brightest things.
    const crestY = toY(layout.boardZ) + cardH / 2 + height * 0.14
    const crestRadius = height * 0.05
    const crestCenterY = crestY - height * 0.035
    context.strokeStyle = `rgba(${palette.accent}, 0.26)`
    context.lineWidth = 5
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius, 0, Math.PI * 2)
    context.stroke()
    context.lineWidth = 2
    context.beginPath()
    context.arc(width / 2, crestCenterY, crestRadius * 0.8, 0, Math.PI * 2)
    context.stroke()
    drawSuit(context, 'spades', width / 2, crestCenterY + 2, crestRadius * 0.95, `rgba(${palette.accent}, 0.26)`)
    for (const side of [-1, 1]) {
      context.strokeStyle = `rgba(${palette.accent}, 0.2)`
      context.lineWidth = 3
      context.beginPath()
      context.moveTo(width / 2 + side * crestRadius * 1.35, crestCenterY)
      context.lineTo(width / 2 + side * crestRadius * 4.2, crestCenterY)
      context.stroke()
      drawSuit(context, side < 0 ? 'hearts' : 'diamonds', width / 2 + side * crestRadius * 4.6, crestCenterY, crestRadius * 0.42, `rgba(${palette.accent}, 0.2)`)
    }
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const fontSize = height * 0.03
    context.font = `700 ${fontSize}px ${displayFont()}`
    const tracking = fontSize * 0.3
    const letters = [...palette.label]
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
      context.fillStyle = `rgba(${palette.shade}, 0.24)`
      context.fillText(letter, 0.7, 1.2)
      context.fillStyle = `rgba(${palette.accent}, 0.5)`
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
    glow.addColorStop(0, `rgba(${rgb}, ${alpha})`)
    glow.addColorStop(0.5, `rgba(${rgb}, ${alpha * 0.35})`)
    glow.addColorStop(1, `rgba(${rgb}, 0)`)
    context.fillStyle = glow
    context.fillRect(0, 0, 256, 256)
  })
}

export interface AtlasRect { x: number; y: number; w: number; h: number }
export const BASEMENT_ATLAS_SIZE = 1024
export const BASEMENT_ATLAS: Readonly<Record<'posterA' | 'posterB' | 'dartboard' | 'pennant' | 'calendar', AtlasRect>> = {
  posterA: { x: 0, y: 0, w: 400, h: 560 },
  posterB: { x: 420, y: 0, w: 400, h: 560 },
  dartboard: { x: 0, y: 580, w: 360, h: 360 },
  pennant: { x: 380, y: 580, w: 360, h: 200 },
  calendar: { x: 760, y: 580, w: 240, h: 330 },
}

/** The basement's wall dressing in one atlas: two posters, a dartboard, a pennant and a calendar. */
export function createBasementAtlasTexture(sink: TextureSink) {
  return paint(sink, BASEMENT_ATLAS_SIZE, BASEMENT_ATLAS_SIZE, (context) => {
    const family = displayFont()
    // Transparent between items so the pennant's triangle can be alpha-tested.
    context.clearRect(0, 0, BASEMENT_ATLAS_SIZE, BASEMENT_ATLAS_SIZE)

    // Poster A: retro hold'em night.
    const a = BASEMENT_ATLAS.posterA
    const skyA = context.createLinearGradient(0, a.y, 0, a.y + a.h)
    skyA.addColorStop(0, '#1a3a5e')
    skyA.addColorStop(1, '#0c1b2e')
    context.fillStyle = skyA
    context.fillRect(a.x, a.y, a.w, a.h)
    context.strokeStyle = '#e8c872'
    context.lineWidth = 8
    context.strokeRect(a.x + 14, a.y + 14, a.w - 28, a.h - 28)
    drawSuit(context, 'spades', a.x + a.w / 2, a.y + 230, 190, '#f0d58a')
    context.textAlign = 'center'
    context.fillStyle = '#f6ecd0'
    context.font = `800 46px ${family}`
    context.fillText('TEXAS', a.x + a.w / 2, a.y + 410)
    context.fillText("HOLD'EM", a.x + a.w / 2, a.y + 462)
    context.fillStyle = '#e8c872'
    context.font = `600 20px ${family}`
    context.fillText('FRIDAY NIGHTS', a.x + a.w / 2, a.y + 506)

    // Poster B: lucky sevens.
    const b = BASEMENT_ATLAS.posterB
    const skyB = context.createLinearGradient(0, b.y, 0, b.y + b.h)
    skyB.addColorStop(0, '#7a1a1e')
    skyB.addColorStop(1, '#3a0c10')
    context.fillStyle = skyB
    context.fillRect(b.x, b.y, b.w, b.h)
    for (let ray = 0; ray < 16; ray += 1) {
      const angle = (ray / 16) * Math.PI * 2
      context.strokeStyle = 'rgba(255, 210, 120, 0.12)'
      context.lineWidth = 16
      context.beginPath()
      context.moveTo(b.x + b.w / 2, b.y + 240)
      context.lineTo(b.x + b.w / 2 + Math.cos(angle) * 360, b.y + 240 + Math.sin(angle) * 360)
      context.stroke()
    }
    context.fillStyle = '#ffd36a'
    context.font = `800 300px ${family}`
    context.fillText('7', b.x + b.w / 2, b.y + 360)
    context.fillStyle = '#fff1d0'
    context.font = `800 40px ${family}`
    context.fillText('FEELING LUCKY?', b.x + b.w / 2, b.y + 484)
    context.strokeStyle = '#ffd36a'
    context.lineWidth = 6
    context.strokeRect(b.x + 14, b.y + 14, b.w - 28, b.h - 28)

    // Dartboard.
    const d = BASEMENT_ATLAS.dartboard
    const cx = d.x + d.w / 2
    const cy = d.y + d.h / 2
    context.fillStyle = '#1b1410'
    context.beginPath()
    context.arc(cx, cy, d.w / 2 - 2, 0, Math.PI * 2)
    context.fill()
    for (let segment = 0; segment < 20; segment += 1) {
      const start = (segment / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
      const end = start + Math.PI / 10
      for (const [inner, outer, evenColor, oddColor] of [
        [0.18, 0.55, '#e8dcc0', '#16120e'],
        [0.55, 0.62, '#2f8f4e', '#c0302c'],
        [0.62, 0.9, '#e8dcc0', '#16120e'],
        [0.9, 0.97, '#2f8f4e', '#c0302c'],
      ] as const) {
        context.fillStyle = segment % 2 === 0 ? evenColor : oddColor
        context.beginPath()
        context.arc(cx, cy, (d.w / 2) * outer, start, end)
        context.arc(cx, cy, (d.w / 2) * inner, end, start, true)
        context.closePath()
        context.fill()
      }
    }
    context.fillStyle = '#2f8f4e'
    context.beginPath()
    context.arc(cx, cy, d.w * 0.09, 0, Math.PI * 2)
    context.fill()
    context.fillStyle = '#c0302c'
    context.beginPath()
    context.arc(cx, cy, d.w * 0.04, 0, Math.PI * 2)
    context.fill()

    // Pennant.
    const p = BASEMENT_ATLAS.pennant
    context.fillStyle = '#c0572a'
    context.beginPath()
    context.moveTo(p.x, p.y)
    context.lineTo(p.x + p.w, p.y + p.h / 2)
    context.lineTo(p.x, p.y + p.h)
    context.closePath()
    context.fill()
    context.fillStyle = '#f1e2b8'
    context.font = `800 54px ${family}`
    context.textAlign = 'left'
    context.fillText('ALL IN', p.x + 26, p.y + p.h / 2 + 18)

    // Wall calendar.
    const c = BASEMENT_ATLAS.calendar
    context.fillStyle = '#efe6d2'
    context.fillRect(c.x, c.y, c.w, c.h)
    context.fillStyle = '#a02a2a'
    context.fillRect(c.x, c.y, c.w, 70)
    context.fillStyle = '#fff'
    context.textAlign = 'center'
    context.font = `800 30px ${family}`
    context.fillText('POKER', c.x + c.w / 2, c.y + 44)
    context.fillStyle = '#403a30'
    context.font = `600 20px ${family}`
    for (let row = 0; row < 5; row += 1) {
      for (let col = 0; col < 7; col += 1) {
        const day = row * 7 + col + 1
        if (day > 31) continue
        context.fillText(String(day), c.x + 22 + col * 33, c.y + 108 + row * 40)
      }
    }
    context.strokeStyle = '#c02a2a'
    context.lineWidth = 4
    context.beginPath()
    context.arc(c.x + 22 + 4 * 33, c.y + 100 + 2 * 40, 17, 0, Math.PI * 2)
    context.stroke()

    // Age the paper: sun-faded ink, yellowed edges, foxing, fold creases, grain.
    const random = seededRandom(0xa9e)
    for (const rect of [a, b, c]) {
      context.save()
      context.beginPath()
      context.rect(rect.x, rect.y, rect.w, rect.h)
      context.clip()
      context.fillStyle = 'rgba(236, 222, 190, 0.07)'
      context.fillRect(rect.x, rect.y, rect.w, rect.h)
      const midX = rect.x + rect.w / 2
      const midY = rect.y + rect.h / 2
      const edge = context.createRadialGradient(midX, midY, Math.min(rect.w, rect.h) * 0.3, midX, midY, Math.max(rect.w, rect.h) * 0.72)
      edge.addColorStop(0, 'rgba(130, 96, 44, 0)')
      edge.addColorStop(1, 'rgba(130, 96, 44, 0.3)')
      context.fillStyle = edge
      context.fillRect(rect.x, rect.y, rect.w, rect.h)
      for (let spot = 0; spot < 26; spot += 1) {
        const x = rect.x + random() * rect.w
        const y = rect.y + random() * rect.h
        const radius = 1.5 + random() * 6
        context.fillStyle = `rgba(120, 78, 30, ${0.08 + random() * 0.16})`
        context.beginPath()
        context.arc(x, y, radius, 0, Math.PI * 2)
        context.fill()
      }
      if (rect !== c) {
        for (const [x0, y0, x1, y1] of [[midX, rect.y, midX, rect.y + rect.h], [rect.x, midY, rect.x + rect.w, midY]] as const) {
          context.strokeStyle = 'rgba(255, 248, 230, 0.2)'
          context.lineWidth = 2
          context.beginPath()
          context.moveTo(x0, y0)
          context.lineTo(x1, y1)
          context.stroke()
          context.strokeStyle = 'rgba(30, 20, 10, 0.16)'
          context.lineWidth = 1
          context.beginPath()
          context.moveTo(x0 + 1.5, y0 + 1.5)
          context.lineTo(x1 + 1.5, y1 + 1.5)
          context.stroke()
        }
      }
      for (let speck = 0; speck < 2500; speck += 1) {
        context.fillStyle = random() > 0.5 ? 'rgba(255, 250, 235, 0.06)' : 'rgba(40, 26, 10, 0.06)'
        context.fillRect(rect.x + random() * rect.w, rect.y + random() * rect.h, 1, 1)
      }
      context.restore()
    }
    // Pennant felt nap, kept inside the triangle.
    context.save()
    context.beginPath()
    context.moveTo(p.x, p.y)
    context.lineTo(p.x + p.w, p.y + p.h / 2)
    context.lineTo(p.x, p.y + p.h)
    context.closePath()
    context.clip()
    for (let speck = 0; speck < 1800; speck += 1) {
      context.fillStyle = random() > 0.5 ? 'rgba(255, 220, 180, 0.07)' : 'rgba(40, 10, 0, 0.09)'
      context.fillRect(p.x + random() * p.w, p.y + random() * p.h, 2, 1)
    }
    context.restore()
  })
}

/**
 * Relief for the wall-art atlas: poster fold creases and paper cockle, the
 * dartboard's sisal fibres and raised wire spider, the pennant's felt nap.
 */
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
          if (pixels) putPixels(target, pixels)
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
    context.fillStyle = 'rgb(128,128,128)'
    context.fillRect(0, 0, size, size)
    for (const rect of [BASEMENT_ATLAS.posterA, BASEMENT_ATLAS.posterB, BASEMENT_ATLAS.calendar]) {
      for (let blot = 0; blot < 18; blot += 1) {
        const x = rect.x + random() * rect.w
        const y = rect.y + random() * rect.h
        const radius = 20 + random() * 60
        const cockle = context.createRadialGradient(x, y, 0, x, y, radius)
        const tone = random() > 0.5 ? 150 : 108
        cockle.addColorStop(0, `rgba(${tone},${tone},${tone},0.5)`)
        cockle.addColorStop(1, `rgba(${tone},${tone},${tone},0)`)
        context.fillStyle = cockle
        context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
      }
    }
    context.filter = 'blur(1.5px)'
    context.strokeStyle = 'rgb(70,70,70)'
    context.lineWidth = 3
    for (const rect of [BASEMENT_ATLAS.posterA, BASEMENT_ATLAS.posterB]) {
      context.beginPath()
      context.moveTo(rect.x + rect.w / 2, rect.y)
      context.lineTo(rect.x + rect.w / 2, rect.y + rect.h)
      context.moveTo(rect.x, rect.y + rect.h / 2)
      context.lineTo(rect.x + rect.w, rect.y + rect.h / 2)
      context.stroke()
    }
    context.filter = 'none'
    const d = BASEMENT_ATLAS.dartboard
    const cx = d.x + d.w / 2
    const cy = d.y + d.h / 2
    for (let fibre = 0; fibre < 26000; fibre += 1) {
      const angle = random() * Math.PI * 2
      const radius = Math.sqrt(random()) * d.w * 0.49
      const tone = 90 + random() * 80
      context.fillStyle = `rgb(${tone},${tone},${tone})`
      context.fillRect(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, 1.5, 1.5)
    }
    context.strokeStyle = 'rgb(240,240,240)'
    context.lineWidth = 2.2
    for (const ratio of [0.09, 0.18, 0.55, 0.62, 0.9, 0.97]) {
      context.beginPath()
      context.arc(cx, cy, (d.w / 2) * ratio, 0, Math.PI * 2)
      context.stroke()
    }
    for (let segment = 0; segment < 20; segment += 1) {
      const angle = (segment / 20) * Math.PI * 2 - Math.PI / 2 - Math.PI / 20
      context.beginPath()
      context.moveTo(cx + Math.cos(angle) * d.w * 0.09, cy + Math.sin(angle) * d.w * 0.09)
      context.lineTo(cx + Math.cos(angle) * d.w * 0.485, cy + Math.sin(angle) * d.w * 0.485)
      context.stroke()
    }
    const p = BASEMENT_ATLAS.pennant
    for (let speck = 0; speck < 5000; speck += 1) {
      const tone = 100 + random() * 56
      context.fillStyle = `rgb(${tone},${tone},${tone})`
      context.fillRect(p.x + random() * p.w, p.y + random() * p.h, 2, 2)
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

/** Faint fingerprints and dust for picture glass, as a roughness map (bright = matte). */
export function createGlassSmudgeTexture(sink: TextureSink) {
  return paint(sink, 256, 256, (context, width, height) => {
    context.fillStyle = 'rgb(18,18,18)'
    context.fillRect(0, 0, width, height)
    const random = seededRandom(0x6a55)
    for (let smudge = 0; smudge < 14; smudge += 1) {
      const x = random() * width
      const y = random() * height
      const radius = 6 + random() * 22
      const blot = context.createRadialGradient(x, y, 0, x, y, radius)
      blot.addColorStop(0, `rgba(120,120,120,${0.25 + random() * 0.3})`)
      blot.addColorStop(1, 'rgba(120,120,120,0)')
      context.fillStyle = blot
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    }
    for (let speck = 0; speck < 500; speck += 1) {
      context.fillStyle = `rgba(160,160,160,${random() * 0.5})`
      context.fillRect(random() * width, random() * height, 1, 1)
    }
  }, { linear: true, repeat: [1, 1] })
}
