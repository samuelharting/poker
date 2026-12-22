/**
 * The all-time leaderboard on the back wall: a framed chalkboard with the top
 * five by P&L written in chalk (name, wins, P&L in green or red).
 *
 * Cheap on purpose: one mesh (the slate face plus the frame's four sides, all
 * in one geometry) and one canvas texture, painted again only when the board's
 * text changes. Lit by the room like the posters, with a faint emissive floor
 * so the chalk still reads in the dim corner.
 *
 * Data comes from the feed in lib/poker/leaderboardBoard.ts: the room page
 * publishes the snapshot's board, the landing page the public table status.
 * No data (null) keeps the board hidden.
 */
import * as THREE from 'three'
import { subscribeRoomLeaderboard, type BoardModel } from '@/lib/poker/leaderboardBoard'

/** The painting's coordinates; the canvas itself is half that (the board is about 160 px wide on a 1080p screen, 320 at 4K). */
const CANVAS_W = 1280
const CANVAS_H = 960
const CANVAS_SCALE = 0.5
/** The painted frame, in canvas pixels (the mesh's sides sample its outer edge). */
const FRAME_PX = 56
const BOARD_DEPTH = 0.075
/** The board's back stands this far off the wall, clear of the paneling battens. */
const WALL_GAP = 0.03

const CHALK = '#f2eee2'
const CHALK_DIM = '#c4c0b3'
const CHALK_UP = '#a6f0a0'
const CHALK_DOWN = '#ffa596'
const HAND_FONT = '"Segoe Print", "Chalkboard SE", "Bradley Hand", "Comic Sans MS", "Marker Felt", cursive'

export interface RoomLeaderboardBoardOptions {
  /** Centre of the board's face area, on the wall plane (z is the wall). */
  center: THREE.Vector3
  /** Width in world units (the height follows the canvas). */
  width?: number
  anisotropy?: number
  /** A new text waits for `settle` instead of being painted on the spot (it arrives with the win it counts). */
  paintLater?: boolean
}

/** Longest a new text waits for a still table. */
const PAINT_PATIENCE_MS = 12_000

export interface RoomLeaderboardBoard {
  mesh: THREE.Mesh
  /** The room shows it (basement theme, not the chill room); it still hides with no data. */
  setActive: (active: boolean) => void
  /** Every frame, with `paintLater`: paints a waiting text once the table is still. */
  settle: (still: () => boolean) => void
  /** True once after the board was repainted or shown or hidden (for render-on-demand loops). */
  takeChanged: () => boolean
  dispose: () => void
}

/** Small seeded random, so the slate's smudges are the same on every repaint. */
function seeded(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Face quad plus the frame's four sides, all in one geometry. The sides map to
 * a thin strip at the canvas edge, which is painted frame wood.
 */
function createBoardGeometry(width: number, height: number, depth: number) {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const edgeU = 6 / CANVAS_W
  const edgeV = 6 / CANVAS_H
  const quad = (
    corners: Array<[number, number, number]>,
    normal: [number, number, number],
    uv: Array<[number, number]>
  ) => {
    for (const index of [0, 1, 2, 0, 2, 3]) {
      positions.push(...corners[index])
      normals.push(...normal)
      uvs.push(...uv[index])
    }
  }
  const x = width / 2
  const y = height / 2
  // Face (counter-clockwise from bottom left, facing +z).
  quad([[-x, -y, depth], [x, -y, depth], [x, y, depth], [-x, y, depth]], [0, 0, 1], [[0, 0], [1, 0], [1, 1], [0, 1]])
  // Top and bottom sides: a strip of the top / bottom frame edge.
  quad([[-x, y, depth], [x, y, depth], [x, y, 0], [-x, y, 0]], [0, 1, 0], [[0, 1 - edgeV], [1, 1 - edgeV], [1, 1], [0, 1]])
  quad([[-x, -y, 0], [x, -y, 0], [x, -y, depth], [-x, -y, depth]], [0, -1, 0], [[0, 0], [1, 0], [1, edgeV], [0, edgeV]])
  // Left and right sides.
  quad([[-x, -y, 0], [-x, -y, depth], [-x, y, depth], [-x, y, 0]], [-1, 0, 0], [[0, 0], [edgeU, 0], [edgeU, 1], [0, 1]])
  quad([[x, -y, depth], [x, -y, 0], [x, y, 0], [x, y, depth]], [1, 0, 0], [[1 - edgeU, 0], [1, 0], [1, 1], [1 - edgeU, 1]])
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geometry
}

// ---------------------------------------------------------------------------
// Painting

/** Walnut frame with mitred corners, grain running along each rail. */
function paintFrame(ctx: CanvasRenderingContext2D) {
  const random = seeded(71)
  const w = CANVAS_W
  const h = CANVAS_H
  const f = FRAME_PX
  const rails: Array<{ path: Array<[number, number]>; horizontal: boolean; light: number }> = [
    { path: [[0, 0], [w, 0], [w - f, f], [f, f]], horizontal: true, light: 1.12 },
    { path: [[0, h], [w, h], [w - f, h - f], [f, h - f]], horizontal: true, light: 0.78 },
    { path: [[0, 0], [f, f], [f, h - f], [0, h]], horizontal: false, light: 0.95 },
    { path: [[w, 0], [w - f, f], [w - f, h - f], [w, h]], horizontal: false, light: 0.9 },
  ]
  for (const rail of rails) {
    ctx.save()
    ctx.beginPath()
    rail.path.forEach(([px, py], index) => (index ? ctx.lineTo(px, py) : ctx.moveTo(px, py)))
    ctx.closePath()
    ctx.clip()
    const base = Math.round(92 * rail.light)
    ctx.fillStyle = `rgb(${base}, ${Math.round(base * 0.64)}, ${Math.round(base * 0.38)})`
    ctx.fillRect(0, 0, w, h)
    // Grain: long thin streaks along the rail.
    for (let index = 0; index < 140; index += 1) {
      const dark = random() < 0.6
      ctx.strokeStyle = dark ? `rgba(30, 16, 8, ${0.12 + random() * 0.2})` : `rgba(190, 140, 90, ${0.05 + random() * 0.08})`
      ctx.lineWidth = 0.8 + random() * 2.2
      ctx.beginPath()
      if (rail.horizontal) {
        const gy = random() * h
        ctx.moveTo(0, gy)
        ctx.bezierCurveTo(w * 0.3, gy + (random() - 0.5) * 6, w * 0.7, gy + (random() - 0.5) * 6, w, gy + (random() - 0.5) * 4)
      } else {
        const gx = random() * w
        ctx.moveTo(gx, 0)
        ctx.bezierCurveTo(gx + (random() - 0.5) * 6, h * 0.3, gx + (random() - 0.5) * 6, h * 0.7, gx + (random() - 0.5) * 4, h)
      }
      ctx.stroke()
    }
    ctx.restore()
  }
  // Bevels: a lit outer edge, a dark inner lip where the slate sits.
  ctx.strokeStyle = 'rgba(255, 214, 160, 0.22)'
  ctx.lineWidth = 3
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3)
  ctx.strokeStyle = 'rgba(255, 214, 160, 0.14)'
  ctx.lineWidth = 2
  ctx.strokeRect(14, 14, w - 28, h - 28)
  ctx.strokeStyle = 'rgba(10, 5, 2, 0.75)'
  ctx.lineWidth = 6
  ctx.strokeRect(f - 3, f - 3, w - f * 2 + 6, h - f * 2 + 6)
  // Mitre seams.
  ctx.strokeStyle = 'rgba(20, 10, 4, 0.55)'
  ctx.lineWidth = 1.5
  for (const [x0, y0, x1, y1] of [[0, 0, f, f], [w, 0, w - f, f], [0, h, f, h - f], [w, h, w - f, h - f]]) {
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.lineTo(x1, y1)
    ctx.stroke()
  }
}

/** Dark slate with old erased writing and dust, heavier at the bottom near the tray. */
function paintSlate(ctx: CanvasRenderingContext2D) {
  const random = seeded(19)
  const x = FRAME_PX
  const y = FRAME_PX
  const w = CANVAS_W - FRAME_PX * 2
  const h = CANVAS_H - FRAME_PX * 2
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  const base = ctx.createLinearGradient(0, y, 0, y + h)
  base.addColorStop(0, '#26302b')
  base.addColorStop(1, '#1f2824')
  ctx.fillStyle = base
  ctx.fillRect(x, y, w, h)
  // Eraser swirls: wide, faint arcs of chalk dust.
  for (let index = 0; index < 26; index += 1) {
    const cx = x + random() * w
    const cy = y + random() * h
    const radius = 60 + random() * 180
    ctx.strokeStyle = `rgba(220, 225, 215, ${0.018 + random() * 0.03})`
    ctx.lineWidth = 18 + random() * 40
    ctx.beginPath()
    ctx.arc(cx, cy, radius, random() * Math.PI * 2, random() * Math.PI * 2 + 1.2 + random() * 2)
    ctx.stroke()
  }
  // Dust settling toward the tray.
  const dust = ctx.createLinearGradient(0, y + h * 0.7, 0, y + h)
  dust.addColorStop(0, 'rgba(210, 214, 204, 0)')
  dust.addColorStop(1, 'rgba(210, 214, 204, 0.08)')
  ctx.fillStyle = dust
  ctx.fillRect(x, y, w, h)
  // Fine grain.
  for (let index = 0; index < 4200; index += 1) {
    const light = random() < 0.5
    ctx.fillStyle = light ? `rgba(230, 232, 222, ${random() * 0.07})` : `rgba(0, 0, 0, ${random() * 0.12})`
    ctx.fillRect(x + random() * w, y + random() * h, 1 + random() * 2, 1 + random() * 2)
  }
  // Inner shadow under the frame lip.
  const shade = 22
  for (const [gx0, gy0, gx1, gy1, rx, ry, rw, rh] of [
    [0, y, 0, y + shade, x, y, w, shade],
    [x, 0, x + shade, 0, x, y, shade, h],
  ] as const) {
    const gradient = ctx.createLinearGradient(gx0, gy0, gx1, gy1)
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.45)')
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = gradient
    ctx.fillRect(rx, ry, rw, rh)
  }
  ctx.restore()
}

/** A chalk stick and a felt eraser resting on the bottom rail. */
function paintTray(ctx: CanvasRenderingContext2D) {
  const y = CANVAS_H - FRAME_PX + 14
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
  ctx.fillRect(CANVAS_W * 0.62 + 4, y + 6, 104, 18)
  ctx.fillStyle = '#efece2'
  ctx.fillRect(CANVAS_W * 0.62, y, 104, 16)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.16)'
  ctx.fillRect(CANVAS_W * 0.62, y + 11, 104, 5)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)'
  ctx.fillRect(CANVAS_W * 0.2 + 4, y - 2, 150, 30)
  ctx.fillStyle = '#3a3532'
  ctx.fillRect(CANVAS_W * 0.2, y - 6, 150, 18)
  ctx.fillStyle = '#8f877a'
  ctx.fillRect(CANVAS_W * 0.2, y + 12, 150, 12)
}

/**
 * Chalk text: written on a scratch layer, broken up with tiny gaps where the
 * chalk skipped, then laid on the slate with a soft dust halo.
 */
function createChalkWriter(target: CanvasRenderingContext2D) {
  const layer = document.createElement('canvas')
  layer.width = CANVAS_W
  layer.height = CANVAS_H
  const ink = layer.getContext('2d')!
  // Where the chalk skips: 9000 specks, laid down once and cut out of every text.
  const skips = document.createElement('canvas')
  skips.width = CANVAS_W
  skips.height = CANVAS_H
  const specks = skips.getContext('2d')!
  const random = seeded(7)
  for (let index = 0; index < 9000; index += 1) {
    specks.fillStyle = `rgba(0, 0, 0, ${0.35 + random() * 0.6})`
    const size = 1 + random() * 2.4
    specks.fillRect(FRAME_PX + random() * (CANVAS_W - FRAME_PX * 2), FRAME_PX + random() * (CANVAS_H - FRAME_PX * 2), size, size * (0.6 + random()))
  }
  // The empty board: some 5000 strokes that never change, painted once at the size they are shown.
  const board = document.createElement('canvas')
  board.width = CANVAS_W * CANVAS_SCALE
  board.height = CANVAS_H * CANVAS_SCALE
  const empty = board.getContext('2d')!
  empty.scale(CANVAS_SCALE, CANVAS_SCALE)
  paintSlate(empty)
  paintFrame(empty)
  paintTray(empty)
  return {
    /** The board with nothing written on it. */
    wipe() {
      target.save()
      target.setTransform(1, 0, 0, 1, 0, 0)
      target.clearRect(0, 0, board.width, board.height)
      target.drawImage(board, 0, 0)
      target.restore()
    },
    ink,
    begin() {
      ink.globalCompositeOperation = 'source-over'
      ink.clearRect(0, 0, CANVAS_W, CANVAS_H)
    },
    finish() {
      ink.globalCompositeOperation = 'destination-out'
      ink.drawImage(skips, 0, 0)
      ink.globalCompositeOperation = 'source-over'
      target.save()
      target.shadowColor = 'rgba(225, 230, 220, 0.3)'
      target.shadowBlur = 5
      target.globalAlpha = 0.94
      target.drawImage(layer, 0, 0)
      target.restore()
    },
  }
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, size: number, maxWidth: number, weight = '') {
  let next = size
  ctx.font = `${weight} ${next}px ${HAND_FONT}`.trim()
  while (next > 18 && ctx.measureText(text).width > maxWidth) {
    next -= 2
    ctx.font = `${weight} ${next}px ${HAND_FONT}`.trim()
  }
}

function paintLeaderboardBoard(model: BoardModel, writer: ReturnType<typeof createChalkWriter>) {
  writer.wipe()
  const { ink } = writer
  writer.begin()
  ink.textBaseline = 'alphabetic'
  ink.lineCap = 'round'
  const left = FRAME_PX + 54
  const right = CANVAS_W - FRAME_PX - 54
  const middle = CANVAS_W / 2

  // Title, underlined twice by hand.
  ink.fillStyle = CHALK
  ink.textAlign = 'center'
  fitFont(ink, 'ALL-TIME LEADERS', 86, right - left, 'bold')
  ink.fillText('ALL-TIME LEADERS', middle, FRAME_PX + 112)
  ink.strokeStyle = CHALK
  ink.lineWidth = 5
  ink.beginPath()
  ink.moveTo(left + 120, FRAME_PX + 140)
  ink.quadraticCurveTo(middle, FRAME_PX + 132, right - 120, FRAME_PX + 142)
  ink.stroke()
  ink.lineWidth = 3
  ink.beginPath()
  ink.moveTo(left + 200, FRAME_PX + 156)
  ink.quadraticCurveTo(middle, FRAME_PX + 150, right - 200, FRAME_PX + 158)
  ink.stroke()

  const nameX = left + 74
  const winsX = 760
  const netWidth = right - winsX - 80
  if (model.lines.length === 0) {
    ink.textAlign = 'center'
    ink.fillStyle = CHALK
    fitFont(ink, 'No games yet', 104, right - left)
    ink.fillText('No games yet', middle, CANVAS_H * 0.56)
    ink.fillStyle = CHALK_DIM
    fitFont(ink, 'Finish a hand to get on the board', 50, right - left)
    ink.fillText('Finish a hand to get on the board', middle, CANVAS_H * 0.56 + 92)
  } else {
    // Column heads.
    ink.fillStyle = CHALK_DIM
    ink.font = `40px ${HAND_FONT}`
    ink.textAlign = 'left'
    ink.fillText('Player', nameX, FRAME_PX + 222)
    ink.textAlign = 'center'
    ink.fillText('Wins', winsX, FRAME_PX + 222)
    ink.textAlign = 'right'
    ink.fillText('Buy-ins', right, FRAME_PX + 222)

    const top = FRAME_PX + 318
    const step = 118
    model.lines.forEach((line, index) => {
      const y = top + index * step
      ink.fillStyle = CHALK
      ink.textAlign = 'left'
      ink.font = `bold 64px ${HAND_FONT}`
      ink.fillText(String(line.rank), left, y)
      if (line.rank === 1 && index === 0) {
        // The leader's rank circled.
        ink.strokeStyle = CHALK
        ink.lineWidth = 4
        ink.beginPath()
        ink.ellipse(left + 18, y - 22, 40, 42, -0.2, 0.3, Math.PI * 2.15)
        ink.stroke()
      }
      fitFont(ink, line.name, 70, winsX - 70 - nameX)
      ink.fillText(line.name, nameX, y)
      ink.textAlign = 'center'
      ink.font = `66px ${HAND_FONT}`
      ink.fillText(line.wins, winsX, y)
      ink.textAlign = 'right'
      ink.fillStyle = line.sign === 'up' ? CHALK_UP : line.sign === 'down' ? CHALK_DOWN : CHALK
      fitFont(ink, line.net, 70, netWidth, 'bold')
      ink.fillText(line.net, right, y)
      if (index < model.lines.length - 1) {
        // A faint hand-ruled line between rows.
        ink.strokeStyle = 'rgba(236, 231, 218, 0.2)'
        ink.lineWidth = 2.5
        ink.beginPath()
        ink.moveTo(left, y + 36)
        ink.lineTo(right, y + 38)
        ink.stroke()
      }
    })
  }
  writer.finish()
}

export function createRoomLeaderboardBoard({ center, width = 2.4, anisotropy = 8, paintLater = false }: RoomLeaderboardBoardOptions): RoomLeaderboardBoard {
  const height = (width * CANVAS_H) / CANVAS_W
  const canvas = document.createElement('canvas')
  canvas.width = CANVAS_W * CANVAS_SCALE
  canvas.height = CANVAS_H * CANVAS_SCALE
  const ctx = canvas.getContext('2d')
  ctx?.scale(CANVAS_SCALE, CANVAS_SCALE)
  let writer: ReturnType<typeof createChalkWriter> | null = null
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.anisotropy = Math.max(1, anisotropy)
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.35,
    // A faint floor so the chalk stays readable in the dim corner; the room's lights do the rest.
    emissive: new THREE.Color('#ffffff'),
    emissiveMap: texture,
    emissiveIntensity: 0.28,
  })
  const mesh = new THREE.Mesh(createBoardGeometry(width, height, BOARD_DEPTH), material)
  mesh.name = 'room-leaderboard-board'
  mesh.position.set(center.x, center.y, center.z + WALL_GAP)
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  mesh.visible = false

  let active = true
  let model: BoardModel | null = null
  let paintedKey: string | null = null
  let changed = false
  /** When the text on the board went out of date (performance.now()); null: it is right. */
  let staleSince: number | null = null
  const refresh = (now = !paintLater) => {
    const visible = active && model !== null
    if (mesh.visible !== visible) changed = true
    mesh.visible = visible
    if (!model || !active || model.key === paintedKey) return
    if (!ctx) return
    if (!now && paintedKey !== null) {
      staleSince ??= performance.now()
      return
    }
    staleSince = null
    paintedKey = model.key
    changed = true
    paintLeaderboardBoard(model, writer ??= createChalkWriter(ctx))
    texture.needsUpdate = true
  }
  const unsubscribe = subscribeRoomLeaderboard(next => {
    model = next
    refresh()
  })

  return {
    mesh,
    setActive(next) {
      if (next === active) return
      active = next
      refresh()
    },
    settle(still) {
      if (staleSince !== null && (performance.now() - staleSince > PAINT_PATIENCE_MS || still())) refresh(true)
    },
    takeChanged() {
      const was = changed
      changed = false
      return was
    },
    dispose() {
      unsubscribe()
      mesh.removeFromParent()
      mesh.geometry.dispose()
      material.dispose()
      texture.dispose()
    },
  }
}
