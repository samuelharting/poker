/**
 * Set dressing laid over the game's basement (it never builds walls of its
 * own): a back bar with bottles, warm wall sconces, extra framed posters and
 * felt pennants, the title sign's board and a few faint haze cards.
 *
 * Every builder only pushes coloured parts into the kit's merge buckets, so
 * the whole dressing costs one draw per bucket. No lights are added: the
 * sconces and the bar backlight are self-lit parts plus additive glow cards,
 * so the light count (baked into every lit program) never changes.
 */
import * as THREE from 'three'
import { glowCard, quad, type Kit } from './kit'
import { ART, BAR, RESERVED, ROOM, SCONCES } from './roomLayout'
import { ATLAS, atlasUv, type AtlasRect } from './textures'
import { box, cylinder, seeded, tint } from './util'

const WALL = ROOM.backZ

/** Remaps a 0..1 UV quad into an atlas rect. */
function toAtlas(geometry: THREE.BufferGeometry, rect: AtlasRect) {
  const { u0, u1, v0, v1 } = atlasUv(rect)
  const uv = geometry.getAttribute('uv')
  for (let index = 0; index < uv.count; index += 1) {
    uv.setXY(index, u0 + uv.getX(index) * (u1 - u0), v0 + uv.getY(index) * (v1 - v0))
  }
  return geometry
}

// ---------------------------------------------------------------------------
// Back bar

interface BottleShape {
  /** Lathe profile as [radius, y] from the base up (glass outer surface). */
  profile: Array<[number, number]>
  glass: string
  liquid: string
  fill: number
  label: string | null
  cap: string
}

/** Real proportions at the game's 2.3 units per metre (a fifth of whisky is about 0.68 tall). */
function bottleShapes(): BottleShape[] {
  const whisky: Array<[number, number]> = [[0, 0], [0.082, 0], [0.088, 0.012], [0.088, 0.4], [0.07, 0.47], [0.034, 0.52], [0.03, 0.62], [0.032, 0.64], [0.03, 0.66], [0, 0.66]]
  const wine: Array<[number, number]> = [[0, 0], [0.066, 0], [0.07, 0.012], [0.07, 0.42], [0.05, 0.52], [0.026, 0.58], [0.024, 0.74], [0, 0.74]]
  const squat: Array<[number, number]> = [[0, 0], [0.1, 0], [0.104, 0.014], [0.104, 0.3], [0.09, 0.36], [0.036, 0.4], [0.032, 0.5], [0, 0.5]]
  const gin: Array<[number, number]> = [[0, 0], [0.076, 0], [0.08, 0.01], [0.08, 0.46], [0.062, 0.52], [0.03, 0.56], [0.028, 0.66], [0, 0.66]]
  return [
    { profile: whisky, glass: '#8a6a40', liquid: '#7a3a0c', fill: 0.78, label: '#e9dcc0', cap: '#1a1410' },
    { profile: wine, glass: '#1a2a14', liquid: '#1e060a', fill: 0.85, label: '#d8cdb5', cap: '#6a1420' },
    { profile: squat, glass: '#9a7a50', liquid: '#a0500e', fill: 0.62, label: '#1c1c1c', cap: '#c9a24a' },
    { profile: gin, glass: '#5a7a80', liquid: '#9ab8b4', fill: 0.7, label: '#f0ece0', cap: '#203a5a' },
    { profile: whisky, glass: '#7a5a34', liquid: '#4e2008', fill: 0.5, label: '#141414', cap: '#b08a48' },
    { profile: squat, glass: '#2a1c10', liquid: '#2a1006', fill: 0.9, label: '#c9a24a', cap: '#141414' },
  ]
}

function lathe(profile: Array<[number, number]>, scale: number, segments = 18) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r * scale, y)), segments)
}

function addBottle(kit: Kit, shape: BottleShape, x: number, y: number, z: number, yaw: number) {
  const { profile } = shape
  const glass = lathe(profile, 1).rotateY(yaw).translate(x, y, z)
  kit.glass.push(tint(glass, shape.glass))
  // Liquid: the inner body up to the fill line (scaled in so it sits inside the glass).
  const bodyTop = profile.reduce((top, [r, h]) => (r >= profile[1]![0] * 0.95 ? Math.max(top, h) : top), 0)
  const level = Math.max(0.05, bodyTop * shape.fill)
  const inner: Array<[number, number]> = [[0, 0.012], [profile[1]![0] * 0.9, 0.012], [profile[1]![0] * 0.9, level], [0, level]]
  kit.liquid.push(tint(lathe(inner, 1, 14).translate(x, y, z), shape.liquid))
  if (shape.label) {
    const radius = profile[3]![0] * 1.012
    const height = Math.min(0.2, bodyTop * 0.42)
    const label = new THREE.CylinderGeometry(radius, radius, height, 18, 1, true, yaw + Math.PI * 0.55, Math.PI * 0.9)
    kit.liquid.push(tint(label.translate(x, y + bodyTop * 0.42, z), shape.label))
  }
  const top = profile[profile.length - 1]![1]
  const neck = profile[profile.length - 2]![0]
  kit.metal.push(tint(cylinder(neck * 1.15, neck * 1.15, 0.05, x, y + top - 0.02, z, 12), shape.cap))
}

function addRocksGlass(kit: Kit, x: number, y: number, z: number, whisky: boolean) {
  const profile: Array<[number, number]> = [[0, 0], [0.072, 0], [0.078, 0.02], [0.08, 0.2], [0.074, 0.2], [0.07, 0.03], [0, 0.03]]
  kit.glass.push(tint(lathe(profile, 1, 20).translate(x, y, z), '#d8d2c4'))
  if (whisky) kit.liquid.push(tint(cylinder(0.068, 0.066, 0.05, x, y + 0.055, z, 16), '#9a5418'))
}

/**
 * Back bar: low cabinet with a stone top, a smoked mirror behind two floating
 * shelves of bottles on brass brackets, warm LED strips under the shelves and
 * a few bottles and glasses on the counter.
 */
export function buildBackBar(kit: Kit) {
  const { x0, x1, counterY, depth, shelves, mirrorTop } = BAR
  const cx = (x0 + x1) / 2
  const width = x1 - x0
  const floor = ROOM.floorY
  const random = seeded(0xba5e)

  // Cabinet: dark stained panels, a recessed kick and a thick top.
  kit.wood.push(tint(box(width, counterY - floor - 0.2, depth - 0.06, cx, (counterY + floor + 0.2) / 2 - 0.04, WALL + (depth - 0.06) / 2), '#3a2416'))
  kit.wood.push(tint(box(width - 0.1, 0.16, depth - 0.16, cx, floor + 0.08, WALL + (depth - 0.16) / 2), '#1a120c'))
  for (let door = 0; door < 3; door += 1) {
    const w = (width - 0.2) / 3
    const dx = x0 + 0.1 + w * (door + 0.5)
    kit.wood.push(tint(box(w - 0.08, counterY - floor - 0.48, 0.03, dx, (counterY + floor + 0.2) / 2 - 0.08, WALL + depth - 0.05), '#4a2e1c'))
    kit.metal.push(tint(cylinder(0.012, 0.012, 0.18, dx + w / 2 - 0.12, counterY - 0.45, WALL + depth - 0.01, 8), '#c9a24a'))
  }
  // Counter: dark stone slab with a rounded front.
  kit.mirror.push(tint(box(width + 0.12, 0.08, depth + 0.06, cx, counterY + 0.04, WALL + (depth + 0.06) / 2), '#1c1a18'))

  // Smoked mirror and its wood surround.
  const mirrorBottom = counterY + 0.12
  const mirrorH = mirrorTop - mirrorBottom
  kit.mirror.push(tint(quad(width - 0.16, mirrorH, cx, (mirrorTop + mirrorBottom) / 2, WALL + 0.025, '+z'), '#6a5a4a'))
  for (const side of [-1, 1]) kit.wood.push(tint(box(0.09, mirrorH + 0.1, 0.07, cx + side * (width / 2 - 0.045), (mirrorTop + mirrorBottom) / 2, WALL + 0.035), '#2c1c12'))
  kit.wood.push(tint(box(width + 0.1, 0.14, 0.12, cx, mirrorTop + 0.07, WALL + 0.06), '#2c1c12'))

  const shapes = bottleShapes()
  for (const [level, shelfY] of shelves.entries()) {
    const shelfDepth = 0.36
    kit.wood.push(tint(box(width - 0.2, 0.05, shelfDepth, cx, shelfY, WALL + shelfDepth / 2 + 0.03), '#4a2e1c'))
    // Brass edge and brackets.
    kit.metal.push(tint(box(width - 0.2, 0.018, 0.012, cx, shelfY + 0.016, WALL + shelfDepth + 0.036), '#c9a24a'))
    for (const bx of [x0 + 0.35, x1 - 0.35]) kit.metal.push(tint(box(0.03, 0.12, shelfDepth - 0.05, bx, shelfY - 0.08, WALL + shelfDepth / 2), '#8a6a32'))
    // Warm LED strip under the shelf, and the light it throws down the mirror and onto the next shelf.
    kit.emissive.push(tint(box(width - 0.3, 0.012, 0.02, cx, shelfY - 0.032, WALL + 0.12), '#ffb060', 5))
    glowCard(kit, width - 0.1, 0.95, cx, shelfY - 0.42, WALL + 0.03, '+z', '#ff9a48', 0.6)
    // Bottles, tallest at the back, a few deliberately out of line.
    let x = x0 + 0.26
    let index = level * 3
    while (x < x1 - 0.24) {
      const shape = shapes[index % shapes.length]!
      const r = shape.profile[1]![0]
      if (x + r > x1 - 0.2) break
      const z = WALL + 0.16 + (random() - 0.5) * 0.08
      addBottle(kit, shape, x + r, shelfY + 0.025, z, random() * Math.PI * 2)
      x += r * 2 + 0.035 + random() * 0.05
      index += 1 + Math.floor(random() * 2)
    }
  }
  // Under-counter glow up the mirror base (a hidden strip behind the counter's back edge).
  glowCard(kit, width - 0.1, 0.8, cx, counterY + 0.45, WALL + 0.03, '+z', '#ff9a48', 0.4)

  // Counter top: a bottle out, two rocks glasses (one poured), a bar mat.
  addBottle(kit, shapes[0]!, x0 + 0.55, counterY + 0.08, WALL + depth - 0.32, 0.6)
  addRocksGlass(kit, x0 + 0.95, counterY + 0.08, WALL + depth - 0.24, true)
  addRocksGlass(kit, x0 + 1.2, counterY + 0.08, WALL + depth - 0.38, false)
  kit.wood.push(tint(box(0.8, 0.012, 0.22, x1 - 0.7, counterY + 0.086, WALL + depth - 0.25), '#141210'))
}

// ---------------------------------------------------------------------------
// Sconces

/** Brass backplate, swan-neck arm and a pleated fabric shade that glows; light pools up and down the wall. */
export function buildSconces(kit: Kit) {
  for (const sconce of SCONCES) {
    const { x, y } = sconce
    const z = WALL
    kit.metal.push(tint(cylinder(0.11, 0.11, 0.03, 0, 0, 0, 20).rotateX(Math.PI / 2).translate(x, y - 0.35, z + 0.015), '#b08a48'))
    const arm = new THREE.TorusGeometry(0.17, 0.014, 6, 16, Math.PI / 2).rotateY(Math.PI / 2).rotateX(Math.PI).translate(x, y - 0.18, z + 0.03)
    kit.metal.push(tint(arm, '#b08a48'))
    kit.metal.push(tint(cylinder(0.03, 0.03, 0.06, x, y - 0.17, z + 0.2, 10), '#b08a48'))
    // Shade: a tapered drum, lit from inside (bright at the open rims).
    const shade = new THREE.CylinderGeometry(0.16, 0.22, 0.28, 24, 3, true).translate(x, y, z + 0.2)
    kit.emissive.push(tint(shade, '#ffc890', 1.15))
    kit.emissive.push(tint(new THREE.RingGeometry(0.02, 0.2, 20).rotateX(Math.PI / 2).translate(x, y - 0.13, z + 0.2), '#ffd8a8', 4))
    kit.emissive.push(tint(new THREE.RingGeometry(0.02, 0.15, 20).rotateX(-Math.PI / 2).translate(x, y + 0.13, z + 0.2), '#ffd8a8', 3))
    // Scallops of light on the panelling above and below, plus a soft halo.
    glowCard(kit, 1.2, 1.7, x, y + 0.95, z + 0.02, '+z', '#ffae60', 0.55)
    glowCard(kit, 1.0, 1.3, x, y - 0.8, z + 0.02, '+z', '#ff9e50', 0.35)
    glowCard(kit, 2.6, 2.6, x, y, z + 0.03, '+z', '#ff9850', 0.12)
  }
}

// ---------------------------------------------------------------------------
// Posters and pennants

/** Framed, glazed posters and tacked felt pennants from the art atlas. */
export function buildArt(kit: Kit) {
  for (const item of ART) {
    const rect = ATLAS[item.rect]
    const width = item.width
    const height = (width * rect.h) / rect.w
    const tilt = item.tilt ?? 0
    if (item.rect.startsWith('pennant')) {
      // Felt triangle, hoist at the left, with a slight droop and wave.
      const flag = new THREE.PlaneGeometry(width, height, 10, 2)
      const position = flag.getAttribute('position')
      const uv = flag.getAttribute('uv')
      for (let index = 0; index < position.count; index += 1) {
        const t = position.getX(index) / width + 0.5
        const v = position.getY(index) / height
        // Taper to a point; the UVs follow, so the painted triangle is not squashed.
        const squeeze = 1 - Math.max(0, t - 0.1) / 0.9 * 0.97
        position.setY(index, v * height * squeeze)
        position.setZ(index, Math.sin(t * Math.PI * 1.4) * 0.03 * t + 0.012)
        uv.setY(index, 0.5 + v * squeeze)
      }
      toAtlas(flag, rect)
      flag.rotateZ(tilt).translate(item.x, item.y, WALL)
      flag.computeVertexNormals()
      kit.art.push(tint(flag, '#ffffff'))
      kit.metal.push(tint(cylinder(0.016, 0.016, 0.012, 0, 0, 0, 10).rotateX(Math.PI / 2).translate(item.x - width / 2 + 0.04, item.y + height * 0.4, WALL + 0.02), '#c8a040'))
      continue
    }
    const art = toAtlas(new THREE.PlaneGeometry(width, height), rect).rotateZ(tilt).translate(item.x, item.y, WALL + 0.02)
    kit.art.push(tint(art, '#ffffff'))
    // Mat board, then a moulded frame (black or gilt), then glass.
    const frameColor = item.rect === 'teamPhoto' ? '#b69458' : '#17120e'
    const fw = 0.07
    const parts: THREE.BufferGeometry[] = [
      box(width + 0.12, height + 0.12, 0.012, 0, 0, 0.008),
      box(width + 0.12 + fw * 2, fw, 0.05, 0, height / 2 + 0.06 + fw / 2, 0.025),
      box(width + 0.12 + fw * 2, fw, 0.05, 0, -height / 2 - 0.06 - fw / 2, 0.025),
      box(fw, height + 0.12, 0.05, -width / 2 - 0.06 - fw / 2, 0, 0.025),
      box(fw, height + 0.12, 0.05, width / 2 + 0.06 + fw / 2, 0, 0.025),
    ]
    parts.forEach((part, index) => {
      part.rotateZ(tilt).translate(item.x, item.y, WALL)
      kit.wood.push(tint(part, index === 0 ? '#e6dcc6' : frameColor))
    })
    kit.pictureGlass.push(tint(quad(width + 0.12, height + 0.12, 0, 0, 0, '+z').rotateZ(tilt).translate(item.x, item.y, WALL + 0.045), '#ffffff'))
  }
}

// ---------------------------------------------------------------------------
// Haze

/** A few large, faint haze cards hanging in the back half of the room (static). */
export function buildHaze(kit: Kit) {
  const cards: Array<[number, number, number, number, number, number]> = [
    // x, y, z, w, h, strength
    [-1.6, 3.6, -7.6, 9, 4.2, 0.05],
    [3.4, 4.6, -6.4, 8, 3.6, 0.04],
    [-2.2, 2.6, -8.7, 5, 2.4, 0.05],
  ]
  for (const [x, y, z, w, h, strength] of cards) kit.haze.push(tint(quad(w, h, x, y, z, '+z'), '#ffcf9a', strength))
}

// ---------------------------------------------------------------------------
// Title sign board

/** Distance of the sign board's face from the back wall (it stands proud of the game's own sign). */
export const SIGN_BOARD_FRONT = 0.3

/**
 * The board the landing's HOME GAME neon is mounted on: a black painted panel
 * in a thin dark-brass frame, bolted off the wall on four stand-offs. It is
 * wide enough to cover the game's own (off-centre) sign behind it.
 */
export function buildSignBoard(kit: Kit) {
  const { x, y, w, h } = RESERVED.neon
  const depth = 0.1
  const z = WALL + SIGN_BOARD_FRONT - depth / 2
  // Matte black paint (a glossy board caught the wall wash light as a hot spot).
  kit.wood.push(tint(box(w, h, depth, x, y, z), '#141210'))
  const frame = 0.06
  for (const [fw, fh, dx, dy] of [
    [w + frame * 2, frame, 0, h / 2 + frame / 2],
    [w + frame * 2, frame, 0, -h / 2 - frame / 2],
    [frame, h, -w / 2 - frame / 2, 0],
    [frame, h, w / 2 + frame / 2, 0],
  ] as const) {
    kit.metal.push(tint(box(fw, fh, depth + 0.03, x + dx, y + dy, z + 0.01), '#6a5232'))
  }
  for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
    kit.metal.push(tint(cylinder(0.05, 0.05, 0.03, 0, 0, 0, 12).rotateX(Math.PI / 2).translate(x + dx * (w / 2 - 0.22), y + dy * (h / 2 - 0.2), WALL + SIGN_BOARD_FRONT + 0.01), '#8a8e92'))
  }
  // A short shadow line under the board where it stands off the wall.
  kit.wood.push(tint(box(w - 0.4, 0.04, SIGN_BOARD_FRONT - depth, x, y - h / 2 + 0.1, WALL + (SIGN_BOARD_FRONT - depth) / 2), '#0a0806'))
}
