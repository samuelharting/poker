/**
 * Paints one frame of the basement TV onto a 2D canvas. No three.js here, so
 * the dev preview page (`/dev/tv`) and the 3D room share the same painter.
 * The words live in `lib/tvNews.ts`.
 */
import {
  TV_CHANNEL,
  TV_HEADLINES,
  TV_SCHEDULE,
  TV_SCREENSAVER_TEXT,
  TV_TICKER,
  type TvHeadline,
  type TvScene,
} from '@/lib/tvNews'

export const TV_CANVAS = { width: 480, height: 270 } as const

export type TvMode = 'news' | 'nosignal'

export type TvFrameInfo = {
  mode: TvMode
  /** Rough colour the screen throws on the wall, for the glow. */
  glow: string
}

/** Which mode the TV is in at time `t` (seconds) and how far into it. */
export function tvModeAt(t: number): { mode: TvMode; local: number; cycle: number } {
  const cycle = TV_SCHEDULE.newsSeconds + TV_SCHEDULE.screensaverSeconds
  const at = ((t % cycle) + cycle) % cycle
  const lap = Math.floor(t / cycle)
  if (at < TV_SCHEDULE.newsSeconds) return { mode: 'news', local: at, cycle: lap }
  return { mode: 'nosignal', local: at - TV_SCHEDULE.newsSeconds, cycle: lap }
}

/** Paints the frame for time `t`. `force` pins a mode (the dev page buttons). */
export function paintTvFrame(ctx: CanvasRenderingContext2D, t: number, force?: TvMode | null): TvFrameInfo {
  const auto = tvModeAt(t)
  const mode = force ?? auto.mode
  const local = force ? t : auto.local
  const info = mode === 'news' ? paintNews(ctx, local, force ? 0 : auto.cycle) : paintNoSignal(ctx, local)
  paintScanlines(ctx)
  return info
}

// ---------------------------------------------------------------------------
// Helpers

const W = TV_CANVAS.width
const H = TV_CANVAS.height
const FONT = 'Arial, Helvetica, sans-serif'

function seeded(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/**
 * Maps a story slot to a headline slot through a per-lap shuffle, so the news
 * loop plays the headlines in a random order and never repeats one in a lap.
 */
export function shuffledIndex(slot: number, count: number) {
  const lap = Math.floor(slot / count)
  const order = Array.from({ length: count }, (_, i) => i)
  const rand = seeded(lap * 2654435761 + 1013904223)
  for (let i = count - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = order[i]!
    order[i] = order[j]!
    order[j] = tmp
  }
  return order[slot % count]!
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, size: number, weight = 'bold') {
  let px = size
  ctx.font = `${weight} ${px}px ${FONT}`
  while (px > 8 && ctx.measureText(text).width > maxWidth) {
    px -= 1
    ctx.font = `${weight} ${px}px ${FONT}`
  }
  return px
}

function paintScanlines(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = 'rgba(0,0,0,0.10)'
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1)
  const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.62)
  vignette.addColorStop(0, 'rgba(0,0,0,0)')
  vignette.addColorStop(1, 'rgba(0,0,0,0.45)')
  ctx.fillStyle = vignette
  ctx.fillRect(0, 0, W, H)
}

function clockText(t: number) {
  // A fake late-night clock that starts at 11:40 PM and runs with the TV.
  const minutes = (23 * 60 + 40 + Math.floor(t / 60)) % (24 * 60)
  const h24 = Math.floor(minutes / 60)
  const m = minutes % 60
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`
}

// ---------------------------------------------------------------------------
// News

export const IDENT_SECONDS = 2.2

function paintNews(ctx: CanvasRenderingContext2D, local: number, cycle = 0): TvFrameInfo {
  if (local < IDENT_SECONDS) return paintIdent(ctx, local)
  const story = local - IDENT_SECONDS
  const index = Math.floor(story / TV_SCHEDULE.headlineSeconds)
  // Each news block carries on where the last one stopped, so every story comes round,
  // not just the first block's worth.
  const perBlock = Math.max(1, Math.ceil((TV_SCHEDULE.newsSeconds - IDENT_SECONDS) / TV_SCHEDULE.headlineSeconds))
  const headline = TV_HEADLINES[shuffledIndex(cycle * perBlock + index, TV_HEADLINES.length)]!
  const into = story - index * TV_SCHEDULE.headlineSeconds

  // Slow Ken Burns pan and zoom over the drawn background.
  ctx.save()
  const zoom = 1.08 + 0.03 * Math.sin(into * 0.12)
  const panX = Math.sin(index * 1.7 + into * 0.05) * 12
  ctx.translate(W / 2 + panX, H / 2)
  ctx.scale(zoom, zoom)
  ctx.translate(-W / 2, -H / 2)
  paintScene(ctx, headline.scene, local, index)
  ctx.restore()

  paintBug(ctx, local)
  paintLowerThird(ctx, headline, into)
  paintTicker(ctx, local)
  return { mode: 'news', glow: SCENE_GLOW[headline.scene] }
}

const SCENE_GLOW: Record<TvScene, string> = {
  capitol: '#6f86c8',
  chart: '#4f9a8a',
  memorial: '#5a72c8',
  map: '#5e86b8',
  city: '#8a90b8',
  weather: '#6aa0e0',
  studio: '#4a6ad8',
}

function paintIdent(ctx: CanvasRenderingContext2D, local: number): TvFrameInfo {
  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#0b1a4a')
  bg.addColorStop(1, '#1e3f9a')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)
  // Sweeping light band.
  const sweep = (local / IDENT_SECONDS) * (W + 200) - 100
  const band = ctx.createLinearGradient(sweep - 80, 0, sweep + 80, 0)
  band.addColorStop(0, 'rgba(255,255,255,0)')
  band.addColorStop(0.5, 'rgba(255,255,255,0.25)')
  band.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = band
  ctx.fillRect(0, 0, W, H)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold 78px ${FONT}`
  ctx.fillText(TV_CHANNEL.name, W / 2, H * 0.43)
  ctx.fillStyle = '#c8102e'
  ctx.fillRect(W * 0.28, H * 0.6, W * 0.44, 3)
  ctx.fillStyle = '#dfe6ff'
  fitFont(ctx, TV_CHANNEL.fullName, W * 0.8, 20)
  ctx.fillText(TV_CHANNEL.fullName, W / 2, H * 0.68)
  ctx.font = `12px ${FONT}`
  ctx.fillText(TV_CHANNEL.slogan, W / 2, H * 0.78)
  ctx.textAlign = 'left'
  return { mode: 'news', glow: '#3a5ad0' }
}

function paintBug(ctx: CanvasRenderingContext2D, local: number) {
  const x = W - 100
  const y = 10
  const bugFill = ctx.createLinearGradient(0, y, 0, y + 32)
  bugFill.addColorStop(0, 'rgba(40,70,170,0.95)')
  bugFill.addColorStop(1, 'rgba(8,18,64,0.95)')
  ctx.fillStyle = bugFill
  ctx.fillRect(x, y, 88, 32)
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold 26px ${FONT}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(TV_CHANNEL.name, x + 44, y + 17)
  ctx.fillStyle = '#c8102e'
  ctx.fillRect(x, y + 32, 88, 18)
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold 14px ${FONT}`
  // The dot blinks once a second.
  ctx.fillText(Math.floor(local) % 2 ? 'LIVE' : '● LIVE', x + 44, y + 42)
  ctx.textAlign = 'left'
}

/** Splits a headline into at most two lines, as even as possible, at the current font. */
function wrapTwo(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  if (ctx.measureText(text).width <= maxWidth) return [text]
  const words = text.split(' ')
  let best = 1
  let bestWidth = Infinity
  for (let cut = 1; cut < words.length; cut += 1) {
    const width = Math.max(ctx.measureText(words.slice(0, cut).join(' ')).width, ctx.measureText(words.slice(cut).join(' ')).width)
    if (width < bestWidth) {
      bestWidth = width
      best = cut
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')]
}

// Seen from the table the screen is only ~235 px wide, so the type is big and chunky.
const TICKER_H = 34
const BAR_H = 70

function paintLowerThird(ctx: CanvasRenderingContext2D, headline: TvHeadline, into: number) {
  // Slides in from the left over the first half second of each story.
  const slide = Math.min(1, into / 0.5)
  const ease = 1 - (1 - slide) * (1 - slide)
  const x = 10 - (1 - ease) * (W + 20)
  const width = W - 20
  const top = H - TICKER_H - BAR_H - 32

  // Red tag.
  ctx.textBaseline = 'middle'
  ctx.font = `bold 18px ${FONT}`
  const tagWidth = ctx.measureText(headline.tag).width + 22
  const tagFill = ctx.createLinearGradient(0, top, 0, top + 26)
  tagFill.addColorStop(0, '#ee2a48')
  tagFill.addColorStop(1, '#a00a22')
  ctx.fillStyle = tagFill
  ctx.fillRect(x, top, tagWidth, 26)
  ctx.fillStyle = '#ffffff'
  ctx.fillText(headline.tag, x + 11, top + 14)
  ctx.fillStyle = 'rgba(200,16,46,0.85)'
  ctx.fillRect(x + tagWidth, top + 22, width - tagWidth, 4)

  // White headline bar, up to two lines.
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.fillRect(x + 3, top + 30, width, BAR_H)
  const barFill = ctx.createLinearGradient(0, top + 26, 0, top + 26 + BAR_H)
  barFill.addColorStop(0, '#ffffff')
  barFill.addColorStop(1, '#d9dce4')
  ctx.fillStyle = barFill
  ctx.fillRect(x, top + 26, width, BAR_H)
  // One soft light sweep across the bar, a second after the story comes up.
  const sweepX = x - 200 + (into - 1) * 140
  const sweep = ctx.createLinearGradient(sweepX - 60, 0, sweepX + 60, 0)
  sweep.addColorStop(0, 'rgba(255,255,255,0)')
  sweep.addColorStop(0.5, 'rgba(255,255,255,0.7)')
  sweep.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = sweep
  ctx.fillRect(x, top + 26, width, BAR_H)
  // Navy accent strip on the left edge.
  ctx.fillStyle = '#0a1a5a'
  ctx.fillRect(x, top + 26, 6, BAR_H)
  ctx.fillStyle = '#0a0f24'
  let px = 30
  let lines: string[] = [headline.text]
  for (; px >= 16; px -= 1) {
    ctx.font = `bold ${px}px ${FONT}`
    lines = wrapTwo(ctx, headline.text, width - 22)
    if (lines.every(line => ctx.measureText(line).width <= width - 22)) break
  }
  const lineH = px + 3
  const firstY = top + 26 + BAR_H / 2 - ((lines.length - 1) * lineH) / 2 + 1
  lines.forEach((line, i) => ctx.fillText(line, x + 14, firstY + i * lineH))
}

const TICKER_TEXT = TV_TICKER.join('   •   ') + '   •   '

function paintTicker(ctx: CanvasRenderingContext2D, local: number) {
  const top = H - TICKER_H
  const clockW = 92
  const tickerFill = ctx.createLinearGradient(0, top, 0, H)
  tickerFill.addColorStop(0, '#16246a')
  tickerFill.addColorStop(1, '#060b2a')
  ctx.fillStyle = tickerFill
  ctx.fillRect(0, top, W, TICKER_H)
  ctx.fillStyle = '#ffd23c'
  ctx.fillRect(0, top, W, 2)
  ctx.font = `bold 20px ${FONT}`
  ctx.textBaseline = 'middle'
  const span = ctx.measureText(TICKER_TEXT).width
  const offset = (local * 30) % span
  ctx.save()
  ctx.beginPath()
  ctx.rect(clockW, top, W - clockW, TICKER_H)
  ctx.clip()
  ctx.fillStyle = '#ffd23c'
  for (let x = clockW - offset; x < W; x += span) ctx.fillText(TICKER_TEXT, x, top + TICKER_H / 2 + 1)
  ctx.restore()
  // Clock box on the left of the crawl.
  ctx.fillStyle = '#c8102e'
  ctx.fillRect(0, top, clockW, TICKER_H)
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold 16px ${FONT}`
  ctx.textAlign = 'center'
  ctx.fillText(clockText(local), clockW / 2, top + TICKER_H / 2 + 1)
  ctx.textAlign = 'left'
}

// ---------------------------------------------------------------------------
// Drawn backgrounds (no photos, no people)

function paintScene(ctx: CanvasRenderingContext2D, scene: TvScene, t: number, seed: number) {
  switch (scene) {
    case 'capitol': return paintCapitol(ctx)
    case 'chart': return paintChart(ctx, t, seed)
    case 'memorial': return paintMemorial(ctx, t)
    case 'map': return paintMap(ctx, t)
    case 'city': return paintCity(ctx, seed, false)
    case 'weather': return paintWeather(ctx, t)
    case 'studio': return paintStudio(ctx)
  }
}

function sky(ctx: CanvasRenderingContext2D, top: string, bottom: string) {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  g.addColorStop(0, top)
  g.addColorStop(1, bottom)
  ctx.fillStyle = g
  ctx.fillRect(-40, -40, W + 80, H + 80)
}

function stars(ctx: CanvasRenderingContext2D, count: number, maxY: number, t: number) {
  const random = seeded(4242)
  for (let i = 0; i < count; i += 1) {
    const x = random() * (W + 80) - 40
    const y = random() * maxY
    const twinkle = 0.4 + 0.6 * Math.abs(Math.sin(t * (0.5 + random()) + i))
    ctx.fillStyle = `rgba(255,255,255,${0.7 * twinkle})`
    ctx.fillRect(x, y, random() < 0.2 ? 2 : 1, random() < 0.2 ? 2 : 1)
  }
}

function sunGlow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, 'rgba(255,200,120,0)')
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
}

function paintCapitol(ctx: CanvasRenderingContext2D) {
  sky(ctx, '#1c2a60', '#e0905a')
  stars(ctx, 30, H * 0.3, 0)
  sunGlow(ctx, W * 0.2, H * 0.68, 140, 'rgba(255,190,110,0.55)')
  ctx.fillStyle = '#3f5a3a'
  ctx.fillRect(-40, H * 0.72, W + 80, H)
  const cx = W / 2
  const base = H * 0.72
  ctx.fillStyle = '#e8e2d2'
  // Wings, body, steps.
  ctx.fillRect(cx - 170, base - 46, 340, 46)
  ctx.fillRect(cx - 70, base - 70, 140, 70)
  ctx.fillStyle = '#cfc8b6'
  for (let i = 0; i < 4; i += 1) ctx.fillRect(cx - 80 - i * 6, base - 6 + i * 2, 160 + i * 12, 2)
  // Columns.
  ctx.fillStyle = '#bdb6a2'
  for (let i = 0; i < 8; i += 1) ctx.fillRect(cx - 62 + i * 17, base - 62, 5, 56)
  for (let i = 0; i < 12; i += 1) {
    ctx.fillRect(cx - 160 + i * 9, base - 38, 3, 32)
    ctx.fillRect(cx + 62 + i * 9, base - 38, 3, 32)
  }
  // Drum and dome.
  ctx.fillStyle = '#e8e2d2'
  ctx.fillRect(cx - 44, base - 98, 88, 28)
  ctx.beginPath()
  ctx.ellipse(cx, base - 98, 46, 42, 0, Math.PI, 0)
  ctx.fill()
  ctx.fillRect(cx - 5, base - 152, 10, 14)
  // Flag.
  ctx.fillStyle = '#555'
  ctx.fillRect(cx + 120, base - 110, 2, 64)
  ctx.fillStyle = '#b22234'
  ctx.fillRect(cx + 122, base - 110, 26, 16)
  ctx.fillStyle = '#fff'
  ctx.fillRect(cx + 122, base - 104, 26, 3)
}

function paintChart(ctx: CanvasRenderingContext2D, t: number, seed: number) {
  sky(ctx, '#06261f', '#0c3a30')
  ctx.strokeStyle = 'rgba(120,220,180,0.15)'
  ctx.lineWidth = 1
  for (let x = 0; x <= W; x += 30) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke()
  }
  for (let y = 0; y <= H; y += 30) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
  }
  const random = seeded(seed * 97 + 13)
  const points: [number, number][] = []
  let y = H * 0.62
  for (let x = 20; x <= W - 20; x += 20) {
    y -= (random() - 0.3) * 14
    points.push([x, Math.max(30, Math.min(H * 0.66, y))])
  }
  // The line draws itself across over a few seconds.
  const shown = Math.min(points.length, 2 + Math.floor((t % 9) * 3))
  ctx.strokeStyle = '#ff4a4a'
  ctx.lineWidth = 3
  ctx.beginPath()
  points.slice(0, shown).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)))
  ctx.stroke()
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold 34px ${FONT}`
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('+3.4%', 24, 62)
  ctx.font = `bold 12px ${FONT}`
  ctx.fillStyle = '#9fe0c8'
  ctx.fillText('PRICES, LAST 12 MONTHS', 26, 80)
}

function skyline(ctx: CanvasRenderingContext2D, seed: number, base: number, color: string, lit: string | null) {
  const random = seeded(seed)
  for (let x = -40; x < W + 40; ) {
    const w = 18 + random() * 30
    const h = 30 + random() * 90
    ctx.fillStyle = color
    ctx.fillRect(x, base - h, w, h)
    if (lit) {
      ctx.fillStyle = lit
      for (let wy = base - h + 6; wy < base - 6; wy += 9) {
        for (let wx = x + 4; wx < x + w - 4; wx += 7) if (random() < 0.35) ctx.fillRect(wx, wy, 3, 4)
      }
    }
    x += w + 2
  }
}

function paintMemorial(ctx: CanvasRenderingContext2D, t: number) {
  sky(ctx, '#02040e', '#0d1838')
  stars(ctx, 70, H * 0.7, t)
  // Two tall beams of light into the night sky.
  for (const x of [W * 0.44, W * 0.56]) {
    const beam = ctx.createLinearGradient(0, 0, 0, H * 0.75)
    beam.addColorStop(0, 'rgba(150,180,255,0.05)')
    beam.addColorStop(1, `rgba(190,210,255,${0.55 + 0.05 * Math.sin(t * 2)})`)
    ctx.fillStyle = beam
    ctx.beginPath()
    ctx.moveTo(x - 6, H * 0.75)
    ctx.lineTo(x + 6, H * 0.75)
    ctx.lineTo(x + 14, -40)
    ctx.lineTo(x - 14, -40)
    ctx.fill()
  }
  skyline(ctx, 7, H * 0.8, '#050712', 'rgba(255,220,140,0.55)')
  ctx.fillStyle = '#03040a'
  ctx.fillRect(-40, H * 0.8, W + 80, H)
}

function paintMap(ctx: CanvasRenderingContext2D, t: number) {
  sky(ctx, '#0b2a52', '#123a6a')
  ctx.strokeStyle = 'rgba(160,200,255,0.12)'
  for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke() }
  for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke() }
  // Rough, made-up land shapes: a coast on the right, a peninsula below.
  ctx.fillStyle = '#c9b48a'
  ctx.beginPath()
  ctx.moveTo(W * 0.48, -20)
  ctx.bezierCurveTo(W * 0.5, H * 0.2, W * 0.46, H * 0.35, W * 0.52, H * 0.5)
  ctx.bezierCurveTo(W * 0.55, H * 0.6, W * 0.5, H * 0.75, W * 0.56, H + 20)
  ctx.lineTo(W + 40, H + 20)
  ctx.lineTo(W + 40, -20)
  ctx.fill()
  ctx.fillStyle = '#b8a37a'
  ctx.beginPath()
  ctx.moveTo(-40, H * 0.7)
  ctx.bezierCurveTo(W * 0.15, H * 0.62, W * 0.35, H * 0.72, W * 0.44, H * 0.9)
  ctx.lineTo(W * 0.42, H + 20)
  ctx.lineTo(-40, H + 20)
  ctx.fill()
  // Border lines.
  ctx.strokeStyle = 'rgba(90,70,40,0.6)'
  ctx.setLineDash([4, 3])
  ctx.beginPath()
  ctx.moveTo(W * 0.6, H * 0.1)
  ctx.lineTo(W * 0.64, H * 0.45)
  ctx.lineTo(W * 0.6, H * 0.8)
  ctx.stroke()
  ctx.setLineDash([])
  // Pulsing pin.
  const px = W * 0.56
  const py = H * 0.4
  const pulse = (t % 1.5) / 1.5
  ctx.strokeStyle = `rgba(255,60,60,${1 - pulse})`
  ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(px, py, 6 + pulse * 22, 0, Math.PI * 2); ctx.stroke()
  ctx.fillStyle = '#ff3c3c'
  ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.font = `bold 13px ${FONT}`
  ctx.textBaseline = 'alphabetic'
  ctx.fillText('MIDDLE EAST', px + 12, py - 6)
}

function paintCity(ctx: CanvasRenderingContext2D, seed: number, night: boolean) {
  sky(ctx, night ? '#050a1e' : '#6a8cc8', night ? '#1a2850' : '#e8c8a0')
  sunGlow(ctx, W * 0.78, H * 0.3, 120, 'rgba(255,230,170,0.6)')
  // A few flat clouds.
  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  for (const [cx, cy, cw] of [[80, 50, 90], [300, 35, 120], [420, 80, 70]] as const) {
    ctx.beginPath()
    ctx.ellipse(cx, cy, cw / 2, 9, 0, 0, Math.PI * 2)
    ctx.ellipse(cx - cw * 0.15, cy - 7, cw / 4, 9, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  skyline(ctx, 31 + seed, H * 0.7, '#5a6478', null)
  skyline(ctx, 57 + seed, H * 0.78, '#2c3446', 'rgba(255,230,160,0.6)')
  ctx.fillStyle = '#22252c'
  ctx.fillRect(-40, H * 0.78, W + 80, H)
  ctx.fillStyle = '#e8d060'
  for (let x = -40; x < W + 40; x += 34) ctx.fillRect(x, H * 0.86, 18, 3)
}

function paintWeather(ctx: CanvasRenderingContext2D, t: number) {
  sky(ctx, '#1a4a8a', '#2a6ab0')
  ctx.fillStyle = '#3d8a4a'
  ctx.beginPath()
  ctx.moveTo(-40, H * 0.3)
  ctx.bezierCurveTo(W * 0.3, H * 0.2, W * 0.6, H * 0.4, W + 40, H * 0.25)
  ctx.lineTo(W + 40, H + 20)
  ctx.lineTo(-40, H + 20)
  ctx.fill()
  // A big snow band sweeping across.
  ctx.fillStyle = 'rgba(230,240,255,0.35)'
  ctx.beginPath()
  ctx.ellipse(W * 0.35 + Math.sin(t * 0.3) * 30, H * 0.45, 150, 60, -0.3, 0, Math.PI * 2)
  ctx.fill()
  const random = seeded(99)
  ctx.fillStyle = '#ffffff'
  for (let i = 0; i < 60; i += 1) {
    const x = (random() * W + t * 8) % W
    const y = (random() * H + t * 30) % H
    ctx.fillRect(x, y, 2, 2)
  }
  ctx.font = `bold 22px ${FONT}`
  ctx.textBaseline = 'alphabetic'
  for (const [x, y, temp] of [[90, 90, '28°'], [250, 70, '31°'], [370, 120, '24°']] as const) {
    ctx.fillStyle = 'rgba(0,0,0,0.4)'
    ctx.fillText(temp, x + 2, y + 2)
    ctx.fillStyle = '#ffffff'
    ctx.fillText(temp, x, y)
  }
}

function paintStudio(ctx: CanvasRenderingContext2D) {
  sky(ctx, '#071848', '#1a3a9a')
  ctx.strokeStyle = 'rgba(120,170,255,0.35)'
  ctx.lineWidth = 3
  for (let i = 0; i < 5; i += 1) {
    ctx.beginPath()
    ctx.arc(W / 2, H * 1.2, 120 + i * 40, Math.PI * 1.1, Math.PI * 1.9)
    ctx.stroke()
  }
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.font = `bold 44px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(TV_CHANNEL.name, W / 2, H * 0.3)
  ctx.textAlign = 'left'
  // Anchor desk.
  ctx.fillStyle = '#0c1430'
  ctx.fillRect(W * 0.18, H * 0.55, W * 0.64, H * 0.2)
  ctx.fillStyle = '#c8102e'
  ctx.fillRect(W * 0.18, H * 0.55, W * 0.64, 4)
}

// ---------------------------------------------------------------------------
// No signal: the bouncing logo

const LOGO_COLORS = ['#ff4040', '#40d0ff', '#ffd23c', '#5cff6a', '#ff5ce0', '#ff9a2a', '#a07aff', '#ffffff']

/** Triangle wave: where a point moving at `speed` sits in [0, range], and how many walls it has hit. */
function bounce(t: number, speed: number, range: number, phase: number) {
  const travelled = t * speed + phase
  const hits = Math.floor(travelled / range)
  const into = travelled - hits * range
  return { pos: hits % 2 === 0 ? into : range - into, hits }
}

const CORNER_EVERY = 35

function paintNoSignal(ctx: CanvasRenderingContext2D, local: number): TvFrameInfo {
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, W, H)
  const logoW = 150
  const logoH = 52
  // Speeds chosen so a wall-to-wall run takes 7 s across and 5 s down: the
  // logo lands exactly in a corner every 35 s (first one 10 s in).
  const clock = local + CORNER_EVERY - 10
  const bx = bounce(clock, (W - logoW) / 7, W - logoW, 0)
  const by = bounce(clock, (H - logoH) / 5, H - logoH, 0)
  const sinceCorner = clock % CORNER_EVERY
  const cornerFlash = sinceCorner < 1.2 ? 1 - sinceCorner / 1.2 : 0
  const color = LOGO_COLORS[(bx.hits + by.hits) % LOGO_COLORS.length]!
  const x = bx.pos
  const y = by.pos

  ctx.fillStyle = color
  ctx.shadowColor = color
  ctx.shadowBlur = 14 + cornerFlash * 40
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  fitFont(ctx, TV_SCREENSAVER_TEXT, logoW, 30)
  ctx.fillText(TV_SCREENSAVER_TEXT, x + logoW / 2, y + logoH * 0.32)
  // The four suits under the name.
  ctx.font = `bold 18px ${FONT}`
  ctx.fillText('♠  ♥  ♦  ♣', x + logoW / 2, y + logoH * 0.8)
  ctx.shadowBlur = 0
  ctx.textAlign = 'left'

  // Old-TV on-screen text, blinking.
  if (Math.floor(local * 1.2) % 2 === 0) {
    ctx.fillStyle = '#3cff5a'
    ctx.font = `bold 14px ${FONT}`
    ctx.textBaseline = 'top'
    ctx.fillText('AV 1', 14, 12)
    ctx.fillText('NO SIGNAL', 14, 30)
  }
  return { mode: 'nosignal', glow: color }
}
