/**
 * Procedural textures for the back room: knotty plank wood (albedo, normal,
 * roughness), leather grain, a poster and pennant atlas, and a haze card.
 * Everything is generated on the main thread at most 1024 px square.
 */
import * as THREE from 'three'
import { canvasTexture, clamp01, dataTexture, heightToNormal, makeCanvas, periodicNoise, seeded, smoothstep, Tracker } from './util'

// ---------------------------------------------------------------------------
// Plank wood

/** Planks across one texture tile. One tile spans WOOD_TILE world units. */
export const PLANKS_PER_TILE = 6
export const WOOD_TILE = 3.3

export interface WoodMaps {
  map: THREE.Texture
  normalMap: THREE.Texture
  roughnessMap: THREE.Texture
}

/**
 * Vertical tongue-and-groove boards in a warm dark stain: per-board tone and
 * grain frequency, wavy cathedral grain with fine pores, a few knots with the
 * grain flowing round them, and V-grooves at the joints. Tiles both ways.
 */
export function createPlankWood(size: number, anisotropy: number, tracker: Tracker): WoodMaps {
  const random = seeded(0x5eed_a11)
  const warpNoise = periodicNoise(11, 12, 5)
  const fineWarp = periodicNoise(12, 48, 14)
  const pores = periodicNoise(13, 384, 10)
  const blotch = periodicNoise(14, 10, 4)
  const palette = [
    [118, 70, 38], [98, 56, 30], [132, 80, 44], [86, 48, 26], [110, 64, 34], [124, 72, 36],
  ]
  const boards = Array.from({ length: PLANKS_PER_TILE }, (_, index) => ({
    color: palette[(index * 4 + 1) % palette.length],
    tone: 0.86 + random() * 0.22,
    freq: 5 + random() * 5,
    phase: random() * 10,
    rough: (random() - 0.5) * 0.08,
    knots: Array.from({ length: random() < 0.65 ? 1 + Math.floor(random() * 2) : 0 }, () => ({
      x: 0.25 + random() * 0.5,
      y: random(),
      r: 0.035 + random() * 0.03,
    })),
  }))

  const albedo = new Uint8Array(size * size * 4)
  const height = new Float32Array(size * size)
  const roughSize = Math.max(64, size >> 1)
  const rough = new Uint8Array(roughSize * roughSize * 4)
  const roughField = new Float32Array(size * size)

  for (let j = 0; j < size; j += 1) {
    const v = j / size
    for (let i = 0; i < size; i += 1) {
      const u = i / size
      const across = u * PLANKS_PER_TILE
      const index = Math.min(PLANKS_PER_TILE - 1, Math.floor(across))
      const board = boards[index]
      const lx = across - index

      // Knots: dark core, grain swirling round them.
      let knotWarp = 0
      let knotDark = 0
      for (const knot of board.knots) {
        let dy = v - knot.y
        dy -= Math.round(dy)
        const dx = (lx - knot.x) / PLANKS_PER_TILE
        const d = Math.sqrt(dx * dx * 9 + dy * dy) / knot.r
        knotWarp += Math.sign(dx || 1) * Math.exp(-d * 0.6) * 0.9
        knotDark = Math.max(knotDark, smoothstep(1.2, 0.35, d))
      }

      const warp = warpNoise(u, v) * 2.2 + fineWarp(u, v) * 0.5 + knotWarp
      const g = lx * board.freq + warp + board.phase + v
      const ring = 0.5 + 0.5 * Math.sin(g * Math.PI * 2)
      const late = Math.pow(ring, 5) // dark latewood lines
      const pore = pores(u, v) + 0.5
      const blot = blotch(u, v) + 0.5

      // Joint: a V-groove a few pixels wide at each board edge.
      const edge = Math.min(lx, 1 - lx) * (size / PLANKS_PER_TILE)
      const groove = smoothstep(5, 0.5, edge)

      let shade = board.tone * (1.02 - late * 0.3 - pore * 0.12) * (0.92 + blot * 0.14)
      shade *= 1 - knotDark * 0.55
      shade *= 1 - groove * 0.7
      const o = (j * size + i) * 4
      const c = board.color
      // Latewood leans redder and darker; earlywood keeps the orange.
      albedo[o] = Math.round(clamp01((c[0] * shade + late * -6) / 255) * 255)
      albedo[o + 1] = Math.round(clamp01((c[1] * shade * (1 - late * 0.08)) / 255) * 255)
      albedo[o + 2] = Math.round(clamp01((c[2] * shade * (1 - late * 0.15)) / 255) * 255)
      albedo[o + 3] = 255

      height[j * size + i] = -late * 0.35 - pore * 0.12 - groove * 2.2 - knotDark * 0.25
      roughField[j * size + i] = 0.5 + board.rough + late * 0.12 + pore * 0.08 + groove * 0.3 - knotDark * 0.08
    }
  }
  const step = size / roughSize
  for (let j = 0; j < roughSize; j += 1) {
    for (let i = 0; i < roughSize; i += 1) {
      const value = Math.round(clamp01(roughField[Math.floor(j * step) * size + Math.floor(i * step)]) * 255)
      const o = (j * roughSize + i) * 4
      rough[o] = value
      rough[o + 1] = value
      rough[o + 2] = value
      rough[o + 3] = 255
    }
  }
  const normal = heightToNormal(height, size, (size / 1024) * 1.6)
  const map = tracker.add(dataTexture(albedo, size, THREE.SRGBColorSpace, anisotropy))
  const normalMap = tracker.add(dataTexture(normal, size, THREE.NoColorSpace, anisotropy))
  const roughnessMap = tracker.add(dataTexture(rough, roughSize, THREE.NoColorSpace, anisotropy))
  // DataTextures are not flipped; keep row 0 = v 0.
  for (const texture of [map, normalMap, roughnessMap]) texture.flipY = false
  return { map, normalMap, roughnessMap }
}

// ---------------------------------------------------------------------------
// Leather

/** Pebbled hide with soft creases: a tileable normal map (neutral albedo comes from colour). */
export function createLeatherNormal(size: number, anisotropy: number, tracker: Tracker) {
  const pebbleA = periodicNoise(21, 96, 96)
  const pebbleB = periodicNoise(22, 192, 192)
  const crease = periodicNoise(23, 7, 7)
  const creaseB = periodicNoise(24, 15, 15)
  const field = new Float32Array(size * size)
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const u = i / size
      const v = j / size
      const pebble = Math.abs(pebbleA(u, v)) * 0.7 + Math.abs(pebbleB(u, v)) * 0.4
      const c = 1 - Math.min(1, Math.abs(crease(u, v) + creaseB(u, v) * 0.5) * 9)
      field[j * size + i] = pebble * 0.55 - c * c * 0.9
    }
  }
  const texture = tracker.add(dataTexture(heightToNormal(field, size, (size / 512) * 2.2), size, THREE.NoColorSpace, anisotropy))
  texture.flipY = false
  return texture
}

// ---------------------------------------------------------------------------
// Poster and pennant atlas

export interface AtlasRect {
  x: number
  y: number
  w: number
  h: number
}

export const ATLAS_SIZE = 1024
export const ATLAS = {
  batter: { x: 0, y: 0, w: 336, h: 480 },
  fight: { x: 344, y: 0, w: 336, h: 480 },
  racer: { x: 688, y: 0, w: 336, h: 480 },
  gridiron: { x: 0, y: 488, w: 336, h: 480 },
  aces: { x: 344, y: 488, w: 336, h: 480 },
  teamPhoto: { x: 688, y: 488, w: 336, h: 236 },
  pennantA: { x: 688, y: 732, w: 336, h: 132 },
  pennantB: { x: 688, y: 872, w: 336, h: 132 },
} as const satisfies Record<string, AtlasRect>

/** Atlas rect to UV bounds (CanvasTexture is flipped: canvas top is v = 1). */
export function atlasUv(rect: AtlasRect) {
  return {
    u0: rect.x / ATLAS_SIZE,
    u1: (rect.x + rect.w) / ATLAS_SIZE,
    v0: 1 - (rect.y + rect.h) / ATLAS_SIZE,
    v1: 1 - rect.y / ATLAS_SIZE,
  }
}

const SERIF = "Georgia, 'Times New Roman', serif"
const BLOCK = "'Arial Black', Impact, 'Helvetica Neue', Arial, sans-serif"

function agedPaper(ctx: CanvasRenderingContext2D, r: AtlasRect, base: string, seed: number) {
  const random = seeded(seed)
  ctx.fillStyle = base
  ctx.fillRect(r.x, r.y, r.w, r.h)
  // Mottling and foxing.
  for (let n = 0; n < 60; n += 1) {
    const x = r.x + random() * r.w
    const y = r.y + random() * r.h
    const rad = 6 + random() * 40
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad)
    g.addColorStop(0, `rgba(90,60,20,${0.03 + random() * 0.05})`)
    g.addColorStop(1, 'rgba(90,60,20,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2)
  }
}

function vignette(ctx: CanvasRenderingContext2D, r: AtlasRect, strength = 0.45) {
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  const g = ctx.createRadialGradient(cx, cy, Math.min(r.w, r.h) * 0.3, cx, cy, Math.max(r.w, r.h) * 0.75)
  g.addColorStop(0, 'rgba(40,24,10,0)')
  g.addColorStop(1, `rgba(40,24,10,${strength})`)
  ctx.fillStyle = g
  ctx.fillRect(r.x, r.y, r.w, r.h)
}

function text(ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number, font: string, color: string, maxWidth?: number) {
  ctx.font = `${size}px ${font}`
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(value, x, y, maxWidth)
}

/** Simple figure from capsules: enough to read as an athlete when out of focus. */
function limb(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, width: number) {
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.lineTo(x1, y1)
  ctx.stroke()
}

function paintBatter(ctx: CanvasRenderingContext2D, r: AtlasRect) {
  agedPaper(ctx, r, '#e8d8b4', 1)
  const sky = ctx.createLinearGradient(0, r.y + 40, 0, r.y + 340)
  sky.addColorStop(0, '#1f3b63')
  sky.addColorStop(1, '#6b8fb0')
  ctx.fillStyle = sky
  ctx.fillRect(r.x + 22, r.y + 70, r.w - 44, 290)
  // Diamond and dirt.
  ctx.fillStyle = '#9a6a3c'
  ctx.beginPath()
  ctx.moveTo(r.x + 22, r.y + 360)
  ctx.lineTo(r.x + r.w / 2, r.y + 300)
  ctx.lineTo(r.x + r.w - 22, r.y + 360)
  ctx.fill()
  ctx.fillStyle = '#3f6b34'
  ctx.fillRect(r.x + 22, r.y + 300, r.w - 44, 12)
  // Batter mid swing.
  const cx = r.x + r.w / 2
  const by = r.y + 250
  ctx.strokeStyle = '#f2efe6'
  limb(ctx, cx, by - 70, cx + 6, by, 34) // torso
  ctx.strokeStyle = '#e9e4d8'
  limb(ctx, cx + 4, by, cx - 26, by + 70, 18)
  limb(ctx, cx + 6, by, cx + 34, by + 66, 18)
  ctx.strokeStyle = '#c99d78'
  limb(ctx, cx - 4, by - 58, cx - 46, by - 74, 12)
  limb(ctx, cx + 8, by - 58, cx - 40, by - 80, 12)
  ctx.strokeStyle = '#6b4424'
  limb(ctx, cx - 44, by - 78, cx + 40, by - 150, 9) // bat
  ctx.fillStyle = '#c99d78'
  ctx.beginPath()
  ctx.arc(cx + 2, by - 92, 16, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#9c1e24'
  ctx.beginPath()
  ctx.arc(cx + 2, by - 98, 17, Math.PI, 0)
  ctx.fill()
  ctx.fillRect(cx + 2, by - 100, 22, 6)
  text(ctx, 'OPENING DAY', cx, r.y + 42, 38, BLOCK, '#9c1e24', r.w - 40)
  text(ctx, 'SUNDAY DOUBLEHEADER', cx, r.y + 392, 22, SERIF, '#1f2a3a', r.w - 50)
  text(ctx, 'GATES OPEN AT NOON', cx, r.y + 426, 18, SERIF, '#3a3020', r.w - 60)
  ctx.strokeStyle = '#9c1e24'
  ctx.lineWidth = 4
  ctx.strokeRect(r.x + 10, r.y + 10, r.w - 20, r.h - 20)
  vignette(ctx, r)
}

function paintFight(ctx: CanvasRenderingContext2D, r: AtlasRect) {
  agedPaper(ctx, r, '#efe2c2', 2)
  const cx = r.x + r.w / 2
  ctx.fillStyle = '#b8261e'
  ctx.fillRect(r.x, r.y, r.w, 110)
  text(ctx, 'FRIDAY', cx, r.y + 36, 34, BLOCK, '#f6e7c4')
  text(ctx, 'NIGHT FIGHTS', cx, r.y + 80, 40, BLOCK, '#f6e7c4', r.w - 30)
  // Two boxers squared up, silhouetted against a yellow burst.
  const burst = ctx.createRadialGradient(cx, r.y + 250, 10, cx, r.y + 250, 150)
  burst.addColorStop(0, '#f6c948')
  burst.addColorStop(1, '#d4832a')
  ctx.fillStyle = burst
  ctx.fillRect(r.x + 16, r.y + 118, r.w - 32, 250)
  ctx.strokeStyle = '#1b130e'
  ctx.fillStyle = '#1b130e'
  for (const side of [-1, 1]) {
    const x = cx + side * 62
    limb(ctx, x, r.y + 200, x - side * 4, r.y + 290, 40)
    limb(ctx, x, r.y + 290, x + side * 18, r.y + 360, 18)
    limb(ctx, x, r.y + 290, x - side * 16, r.y + 360, 18)
    limb(ctx, x, r.y + 210, x - side * 50, r.y + 222, 14)
    ctx.beginPath()
    ctx.arc(x - side * 56, r.y + 220, 15, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.arc(x, r.y + 172, 20, 0, Math.PI * 2)
    ctx.fill()
  }
  text(ctx, 'TEN ROUNDS', cx, r.y + 400, 30, BLOCK, '#1b130e')
  text(ctx, 'MAIN EVENT  8 PM', cx, r.y + 440, 20, SERIF, '#7a1a14')
  vignette(ctx, r, 0.5)
}

function paintRacer(ctx: CanvasRenderingContext2D, r: AtlasRect) {
  const cx = r.x + r.w / 2
  const bg = ctx.createLinearGradient(0, r.y, 0, r.y + r.h)
  bg.addColorStop(0, '#f2a93b')
  bg.addColorStop(0.55, '#e0662a')
  bg.addColorStop(1, '#5a1e14')
  ctx.fillStyle = bg
  ctx.fillRect(r.x, r.y, r.w, r.h)
  // Speed lines.
  ctx.strokeStyle = 'rgba(255,240,200,0.35)'
  for (let n = 0; n < 14; n += 1) limb(ctx, r.x + 10, r.y + 180 + n * 12, r.x + 120 + n * 9, r.y + 180 + n * 12, 3)
  // A low racer in profile.
  ctx.fillStyle = '#1e4a7a'
  ctx.beginPath()
  ctx.moveTo(r.x + 50, r.y + 300)
  ctx.quadraticCurveTo(r.x + 120, r.y + 240, r.x + 200, r.y + 250)
  ctx.lineTo(r.x + 300, r.y + 280)
  ctx.lineTo(r.x + 300, r.y + 305)
  ctx.lineTo(r.x + 50, r.y + 315)
  ctx.fill()
  ctx.fillStyle = '#f4efe2'
  ctx.beginPath()
  ctx.arc(r.x + 175, r.y + 278, 18, 0, Math.PI * 2)
  ctx.fill()
  text(ctx, '7', r.x + 175, r.y + 279, 24, BLOCK, '#1e4a7a')
  ctx.fillStyle = '#111'
  for (const x of [r.x + 95, r.x + 262]) {
    ctx.beginPath()
    ctx.arc(x, r.y + 315, 26, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#9a9a9a'
  for (const x of [r.x + 95, r.x + 262]) {
    ctx.beginPath()
    ctx.arc(x, r.y + 315, 10, 0, Math.PI * 2)
    ctx.fill()
  }
  text(ctx, 'GRAND PRIX', cx, r.y + 60, 44, BLOCK, '#fff3d6', r.w - 30)
  text(ctx, 'COASTAL CIRCUIT', cx, r.y + 104, 22, SERIF, '#fff3d6')
  text(ctx, '500 LAPS', cx, r.y + 400, 36, BLOCK, '#f6d27a')
  text(ctx, 'SUMMER CLASSIC', cx, r.y + 440, 18, SERIF, '#f2dcc0')
  vignette(ctx, r, 0.35)
}

function paintGridiron(ctx: CanvasRenderingContext2D, r: AtlasRect) {
  agedPaper(ctx, r, '#e9dcc0', 4)
  const cx = r.x + r.w / 2
  ctx.fillStyle = '#21452c'
  ctx.fillRect(r.x + 18, r.y + 90, r.w - 36, 280)
  ctx.strokeStyle = 'rgba(240,235,220,0.5)'
  for (let n = 0; n < 6; n += 1) limb(ctx, r.x + 18, r.y + 120 + n * 46, r.x + r.w - 18, r.y + 120 + n * 46, 2)
  // Runner with the ball tucked.
  ctx.strokeStyle = '#7a1f2a'
  limb(ctx, cx, r.y + 190, cx + 14, r.y + 260, 40)
  ctx.strokeStyle = '#d8cfba'
  limb(ctx, cx + 14, r.y + 262, cx - 30, r.y + 330, 18)
  limb(ctx, cx + 14, r.y + 262, cx + 56, r.y + 316, 18)
  ctx.strokeStyle = '#7a1f2a'
  limb(ctx, cx + 4, r.y + 200, cx + 44, r.y + 230, 14)
  limb(ctx, cx - 4, r.y + 200, cx - 46, r.y + 172, 14)
  ctx.fillStyle = '#5b3a1c'
  ctx.beginPath()
  ctx.ellipse(cx + 44, r.y + 232, 18, 11, -0.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#c8a040'
  ctx.beginPath()
  ctx.arc(cx + 2, r.y + 160, 22, 0, Math.PI * 2)
  ctx.fill()
  text(ctx, 'HOMECOMING', cx, r.y + 46, 38, BLOCK, '#7a1f2a', r.w - 30)
  text(ctx, 'STATE CHAMPIONS', cx, r.y + 404, 26, BLOCK, '#21452c', r.w - 30)
  text(ctx, 'SEASON OF 1987', cx, r.y + 440, 20, SERIF, '#3a3020')
  vignette(ctx, r)
}

function paintAces(ctx: CanvasRenderingContext2D, r: AtlasRect) {
  const cx = r.x + r.w / 2
  ctx.fillStyle = '#14271f'
  ctx.fillRect(r.x, r.y, r.w, r.h)
  ctx.strokeStyle = '#c8a050'
  ctx.lineWidth = 5
  ctx.strokeRect(r.x + 14, r.y + 14, r.w - 28, r.h - 28)
  ctx.lineWidth = 1.5
  ctx.strokeRect(r.x + 24, r.y + 24, r.w - 48, r.h - 48)
  // Fanned aces.
  for (let n = 0; n < 4; n += 1) {
    ctx.save()
    ctx.translate(cx, r.y + 330)
    ctx.rotate((n - 1.5) * 0.24)
    ctx.fillStyle = '#f3ead6'
    ctx.fillRect(-56, -210, 112, 160)
    ctx.fillStyle = n % 2 ? '#b0222a' : '#151515'
    ctx.font = `bold 30px ${SERIF}`
    ctx.textAlign = 'left'
    ctx.fillText('A', -48, -180)
    ctx.restore()
  }
  text(ctx, 'ACES HIGH', cx, r.y + 66, 46, SERIF, '#e2c27a', r.w - 40)
  text(ctx, 'CARD ROOM', cx, r.y + 384, 30, BLOCK, '#e2c27a')
  text(ctx, 'HIGH STAKES  LOW LIGHTS', cx, r.y + 428, 16, SERIF, '#c8b080', r.w - 50)
  vignette(ctx, r, 0.55)
}

function paintTeamPhoto(ctx: CanvasRenderingContext2D, r: AtlasRect) {
  const random = seeded(6)
  ctx.fillStyle = '#d9cfb6'
  ctx.fillRect(r.x, r.y, r.w, r.h)
  const photo = { x: r.x + 18, y: r.y + 16, w: r.w - 36, h: r.h - 62 }
  const g = ctx.createLinearGradient(0, photo.y, 0, photo.y + photo.h)
  g.addColorStop(0, '#8a8476')
  g.addColorStop(1, '#4a463e')
  ctx.fillStyle = g
  ctx.fillRect(photo.x, photo.y, photo.w, photo.h)
  // Three rows of players: heads and shoulders in sepia.
  for (let row = 0; row < 3; row += 1) {
    const count = 7 + row
    for (let n = 0; n < count; n += 1) {
      const x = photo.x + 22 + (n + 0.5) * ((photo.w - 44) / count)
      const y = photo.y + 46 + row * 46
      ctx.fillStyle = `rgb(${200 + random() * 30},${178 + random() * 20},${140 + random() * 20})`
      ctx.beginPath()
      ctx.arc(x, y, 9, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = row === 2 ? '#2a2620' : '#e6e0d0'
      ctx.fillRect(x - 13, y + 10, 26, 30)
    }
  }
  text(ctx, 'THE REGULARS', r.x + r.w / 2, r.y + r.h - 24, 24, SERIF, '#2a2218')
  vignette(ctx, photo, 0.5)
}

/** Felt pennant: drawn as the full triangle filling the rect (hoist at the left). */
function paintPennant(ctx: CanvasRenderingContext2D, r: AtlasRect, felt: string, ink: string, label: string) {
  ctx.fillStyle = felt
  ctx.fillRect(r.x, r.y, r.w, r.h)
  ctx.fillStyle = ink
  ctx.fillRect(r.x, r.y, 34, r.h)
  // Text sits in the fat end of the triangle so it survives the taper.
  ctx.save()
  ctx.translate(r.x + 34 + (r.w - 34) * 0.4, r.y + r.h / 2)
  ctx.font = `${Math.round(r.h * 0.34)}px ${BLOCK}`
  ctx.fillStyle = ink
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, 0, 0, (r.w - 34) * 0.66)
  ctx.restore()
  ctx.strokeStyle = ink
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(r.x + 34, r.y + 8)
  ctx.lineTo(r.x + r.w - 4, r.y + r.h / 2)
  ctx.lineTo(r.x + 34, r.y + r.h - 8)
  ctx.stroke()
}

export function createArtAtlas(anisotropy: number, tracker: Tracker) {
  const { canvas, context } = makeCanvas(ATLAS_SIZE, ATLAS_SIZE)
  context.fillStyle = '#2a1e14'
  context.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE)
  const paint = () => {
    paintBatter(context, ATLAS.batter)
    paintFight(context, ATLAS.fight)
    paintRacer(context, ATLAS.racer)
    paintGridiron(context, ATLAS.gridiron)
    paintAces(context, ATLAS.aces)
    paintTeamPhoto(context, ATLAS.teamPhoto)
    paintPennant(context, ATLAS.pennantA, '#7a1a22', '#f1e3c0', 'ALL IN')
    paintPennant(context, ATLAS.pennantB, '#1d3557', '#f2c14e', 'HOME TEAM')
  }
  paint()
  const texture = tracker.add(canvasTexture(canvas, anisotropy))
  return texture
}

// ---------------------------------------------------------------------------
// Haze

/** Soft streaky haze card: white with feathered alpha (tinted by the material). */
export function createHazeTexture(tracker: Tracker) {
  const size = 256
  const { canvas, context } = makeCanvas(size, size)
  const image = context.createImageData(size, size)
  const streak = periodicNoise(31, 6, 3)
  const puff = periodicNoise(32, 4, 4)
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const u = i / size
      const v = j / size
      const fx = smoothstep(0, 0.3, u) * smoothstep(1, 0.7, u)
      const fy = smoothstep(0, 0.35, v) * smoothstep(1, 0.6, v)
      const n = 0.55 + streak(u, v * 0.5) * 0.7 + puff(u, v) * 0.6
      const a = clamp01(n) * fx * fy
      const o = (j * size + i) * 4
      image.data[o] = 255
      image.data[o + 1] = 255
      image.data[o + 2] = 255
      image.data[o + 3] = Math.round(a * 255)
    }
  }
  context.putImageData(image, 0, 0)
  const texture = tracker.add(new THREE.CanvasTexture(canvas))
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
