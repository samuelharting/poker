/**
 * The room shell: vertical plank walls with baked corner and floor occlusion
 * in the vertex colours, a plank ceiling between heavy beams, baseboards, a
 * frieze rail and crown, the plank floor and the raised lounge riser.
 */
import * as THREE from 'three'
import { quad, type Kit } from './kit'
import { RISER, RISER_TOP, ROOM } from './roomLayout'
import { WOOD_TILE } from './textures'
import { box, projectUv, projectUvLong, shadeColors, tint } from './util'

const UV = 1 / WOOD_TILE
/** Trim and beams use a coarser scale so board joints rarely cross a narrow part. */
const TRIM_UV = 1 / (WOOD_TILE * 1.7)

function wallShade(ceilingY: number) {
  return (x: number, y: number, z: number) => {
    const floor = z < RISER.z1 && x > RISER.x0 ? RISER_TOP : ROOM.floorY
    const fromFloor = Math.max(0, y - floor)
    const fromCeiling = Math.max(0, ceilingY - y)
    const fromSide = ROOM.sideX - Math.abs(x)
    const fromBack = z - ROOM.backZ
    let s = 1
    s -= 0.5 * Math.exp(-fromFloor / 0.8)
    s -= 0.45 * Math.exp(-fromCeiling / 0.9)
    s -= 0.35 * Math.exp(-Math.min(fromSide, fromBack) / 1.3)
    // Upper wall falls off a little: the practicals sit low, the ceiling eats light.
    s *= 0.82 + 0.18 * THREE.MathUtils.smoothstep(ceilingY - y, 0.5, 4)
    return Math.max(0.2, s)
  }
}

export function buildShell(kit: Kit, ceilingY: number) {
  const height = ceilingY - ROOM.floorY
  const midY = (ceilingY + ROOM.floorY) / 2
  const shade = wallShade(ceilingY)
  const depth = ROOM.frontZ - ROOM.backZ
  const midZ = (ROOM.frontZ + ROOM.backZ) / 2

  // ---- Walls ---------------------------------------------------------------
  const back = quad(ROOM.sideX * 2, height, 0, midY, ROOM.backZ, '+z', 64, 24)
  const left = quad(depth, height, -ROOM.sideX, midY, midZ, '+x', 48, 24)
  const right = quad(depth, height, ROOM.sideX, midY, midZ, '-x', 48, 24)
  for (const wall of [back, left, right]) {
    projectUv(wall, UV)
    kit.shell.push(shadeColors(tint(wall, '#ffffff'), shade))
  }

  // ---- Ceiling: darker boards running across the room ----------------------
  const ceiling = quad(ROOM.sideX * 2, depth, 0, ceilingY, midZ, 'down', 24, 16)
  projectUv(ceiling, UV * 0.8)
  kit.shell.push(shadeColors(tint(ceiling, '#6a5a4c'), (x, _y, z) => {
    const edge = Math.min(ROOM.sideX - Math.abs(x), z - ROOM.backZ)
    return 1 - 0.45 * Math.exp(-edge / 1.4)
  }))

  // ---- Beams: joists front to back, one deep girder across -----------------
  const beamDepth = 0.78
  for (const x of [-10, -5, 0, 5, 10]) {
    const beam = box(0.6, beamDepth, depth, x, ceilingY - beamDepth / 2, midZ)
    kit.wood.push(shadeColors(tint(projectUvLong(beam, TRIM_UV), '#7a5a40'), (_x, y) => (y < ceilingY - beamDepth + 0.05 ? 1 : 0.75)))
  }
  for (const z of [ROOM.backZ + 0.36, -4.4, 2.6]) {
    const girder = box(ROOM.sideX * 2, 1.0, 0.72, 0, ceilingY - 0.5, z)
    kit.wood.push(tint(projectUvLong(girder, TRIM_UV), '#6e5038'))
  }

  // ---- Trim: baseboards, frieze rail, crown ---------------------------------
  const trimColor = '#4e3626'
  const runs: Array<{ along: 'x' | 'z'; at: number; from: number; to: number; inward: number; floor: number }> = [
    { along: 'x', at: ROOM.backZ, from: -ROOM.sideX, to: RISER.x0, inward: 1, floor: ROOM.floorY },
    { along: 'x', at: ROOM.backZ, from: RISER.x0, to: ROOM.sideX, inward: 1, floor: RISER_TOP },
    { along: 'z', at: -ROOM.sideX, from: ROOM.backZ, to: ROOM.frontZ, inward: 1, floor: ROOM.floorY },
    { along: 'z', at: ROOM.sideX, from: RISER.z1, to: ROOM.frontZ, inward: -1, floor: ROOM.floorY },
    { along: 'z', at: ROOM.sideX, from: ROOM.backZ, to: RISER.z1, inward: -1, floor: RISER_TOP },
  ]
  const run = (r: (typeof runs)[number], y: number, h: number, d: number, color: string) => {
    const length = r.to - r.from
    const mid = (r.to + r.from) / 2
    const offset = r.at + (r.inward * d) / 2
    const geometry = r.along === 'x' ? box(length, h, d, mid, y, offset) : box(d, h, length, offset, y, mid)
    kit.wood.push(tint(projectUvLong(geometry, TRIM_UV), color))
  }
  for (const r of runs) {
    run(r, r.floor + 0.2, 0.4, 0.08, trimColor)
    run(r, r.floor + 0.42, 0.05, 0.11, '#3c2a1e')
  }
  const fullRuns = [
    { along: 'x' as const, at: ROOM.backZ, from: -ROOM.sideX, to: ROOM.sideX, inward: 1, floor: 0 },
    { along: 'z' as const, at: -ROOM.sideX, from: ROOM.backZ, to: ROOM.frontZ, inward: 1, floor: 0 },
    { along: 'z' as const, at: ROOM.sideX, from: ROOM.backZ, to: ROOM.frontZ, inward: -1, floor: 0 },
  ]
  for (const r of fullRuns) {
    // Frieze rail a little under the ceiling, crown at the top.
    run(r, ceilingY - 1.35, 0.14, 0.1, '#5a3e2a')
    run(r, ceilingY - 0.16, 0.32, 0.2, trimColor)
    run(r, ceilingY - 0.36, 0.08, 0.26, '#3c2a1e')
  }

  // ---- Floor ----------------------------------------------------------------
  const floor = quad(ROOM.sideX * 2, depth, 0, ROOM.floorY, midZ, 'up', 32, 24)
  projectUv(floor, UV * 0.85)
  kit.floor.push(shadeColors(tint(floor, '#8a7868'), (x, _y, z) => {
    const edge = Math.min(ROOM.sideX - Math.abs(x), z - ROOM.backZ)
    // Contact darkening along the walls and the riser front.
    const riser = x > RISER.x0 ? Math.max(0, z - RISER.z1) : 99
    return 1 - 0.45 * Math.exp(-edge / 1.1) - 0.4 * Math.exp(-riser / 0.6)
  }))

  // ---- Riser: deck on top (floor material), fascia and nosing ----------------
  const riserW = RISER.x1 - RISER.x0
  const riserD = RISER.z1 - RISER.z0
  const deck = quad(riserW, riserD, (RISER.x0 + RISER.x1) / 2, RISER_TOP, (RISER.z0 + RISER.z1) / 2, 'up', 24, 6)
  projectUv(deck, UV * 0.85)
  kit.floor.push(shadeColors(tint(deck, '#7a6858'), (_x, _y, z) => 1 - 0.4 * Math.exp(-(z - RISER.z0) / 0.9)))
  kit.wood.push(tint(projectUvLong(box(riserW, RISER.height - 0.08, 0.06, (RISER.x0 + RISER.x1) / 2, ROOM.floorY + (RISER.height - 0.08) / 2, RISER.z1 - 0.03), TRIM_UV), '#3e2b1e'))
  kit.wood.push(tint(projectUvLong(box(0.06, RISER.height - 0.08, riserD, RISER.x0 + 0.03, ROOM.floorY + (RISER.height - 0.08) / 2, (RISER.z0 + RISER.z1) / 2), TRIM_UV), '#3e2b1e'))
  kit.wood.push(tint(projectUvLong(box(riserW + 0.1, 0.1, 0.16, (RISER.x0 + RISER.x1) / 2 + 0.05, RISER_TOP - 0.03, RISER.z1 + 0.02), TRIM_UV), '#5a3e2a'))
  kit.wood.push(tint(projectUvLong(box(0.16, 0.1, riserD, RISER.x0 - 0.02, RISER_TOP - 0.03, (RISER.z0 + RISER.z1) / 2), TRIM_UV), '#5a3e2a'))
}
