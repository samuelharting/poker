import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { FELT_TOP_Y, RAIL_WIDTH } from '@/components/three/tableArt'
import { parseGltf } from '@/components/three/gltfLoader'
import {
  APRON_BOTTOM_DROP,
  FLOOR_SHADOW_HALF_SIZE,
  TABLE_AO_URL,
  TABLE_FLOOR_SHADOW_URL,
  TABLE_FLOOR_Y,
  TABLE_MODEL_URL,
  TABLE_UNDERSIDE_DROP,
  TRESTLE_FOOT_HALF_LENGTH,
  TRESTLE_XS,
  getApronProfile,
  getTrestleBoxes,
} from '@/components/three/tableStructure'
import { TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z, TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'

const repo = path.resolve(__dirname, '..')

describe('3D table structure', () => {
  it('the apron is a shallow band under the rail, not a drum down to the floor', () => {
    const profile = getApronProfile(RAIL_WIDTH, FELT_TOP_Y)
    for (const [offset, height] of profile) {
      // Never above the cloth, never wider than the rail.
      expect(height).toBeLessThan(FELT_TOP_Y)
      expect(offset).toBeLessThanOrEqual(RAIL_WIDTH)
    }
    const lowest = Math.min(...profile.map(([, y]) => y))
    expect(lowest).toBeCloseTo(FELT_TOP_Y - APRON_BOTTOM_DROP)
    // The top reads about a hand deep: most of the height to the floor is open air.
    expect(APRON_BOTTOM_DROP).toBeLessThan(0.5)
    expect(lowest - TABLE_FLOOR_Y).toBeGreaterThan(1.8)
    // It ends on the underside board, tucked in behind its own face.
    const last = profile[profile.length - 1]!
    expect(last[1]).toBeCloseTo(FELT_TOP_Y - TABLE_UNDERSIDE_DROP, 2)
    expect(last[0]).toBeLessThan(RAIL_WIDTH - 0.1)
  })

  it('the trestles stand on the floor under the top, clear of every seat', () => {
    const boxes = getTrestleBoxes(FELT_TOP_Y)
    const underside = FELT_TOP_Y - TABLE_UNDERSIDE_DROP
    let lowest = Infinity
    let highest = -Infinity
    for (const { center, size } of boxes) {
      lowest = Math.min(lowest, center[1] - size[1] / 2)
      highest = Math.max(highest, center[1] + size[1] / 2)
      // Every part sits inside the felt outline, so nothing pokes out past the top.
      const reachX = Math.abs(center[0]) + size[0] / 2
      const reachZ = Math.abs(center[2]) + size[2] / 2
      expect((reachX / TABLE_FELT_SEMI_AXIS_X) ** 2 + (reachZ / TABLE_FELT_SEMI_AXIS_Z) ** 2).toBeLessThan(1)
    }
    // On the floor (on its pads) and up to the underside board, no higher.
    expect(lowest).toBeGreaterThanOrEqual(TABLE_FLOOR_Y)
    expect(lowest).toBeLessThan(TABLE_FLOOR_Y + 0.1)
    expect(highest).toBeCloseTo(underside, 5)
    // Posts stay clear of where seated players' knees and feet go (1.5 units in from each chair).
    const posts = boxes.filter(({ size }) => size[1] > 1)
    expect(posts).toHaveLength(4)
    for (const [seatX, , seatZ] of Object.values(TABLE_SEAT_POSITIONS)) {
      const length = Math.hypot(seatX, seatZ)
      for (const reach of [0.5, 1, 1.5]) {
        const x = seatX * (1 - reach / length)
        const z = seatZ * (1 - reach / length)
        for (const { center, size } of posts) {
          const inside = Math.abs(x - center[0]) < size[0] / 2 + 0.15 && Math.abs(z - center[2]) < size[2] / 2 + 0.15
          expect(inside).toBe(false)
        }
      }
    }
  })

  it('the Blender build script uses the same numbers as the game', () => {
    const script = readFileSync(path.join(repo, 'scripts/blender/build_poker_table.py'), 'utf8')
    const number = (name: string) => {
      const match = script.match(new RegExp(`^${name} = ([^#\\n]+)`, 'm'))
      if (!match) throw new Error(`${name} not found in build_poker_table.py`)
      // Plain arithmetic only (numbers, FELT_Y, + - * and brackets).
      const expression = match[1]!.trim().replace(/FELT_Y/g, String(FELT_TOP_Y))
      expect(expression).toMatch(/^[\d\s.+\-*(),]+$/)
      return Function(`return [${expression.replace(/[()]/g, '')}]`)() as number[]
    }
    expect(number('FELT_A')[0]).toBeCloseTo(TABLE_FELT_SEMI_AXIS_X)
    expect(number('FELT_B')[0]).toBeCloseTo(TABLE_FELT_SEMI_AXIS_Z)
    expect(number('FELT_Y')[0]).toBeCloseTo(FELT_TOP_Y)
    expect(number('RAIL')[0]).toBeCloseTo(RAIL_WIDTH)
    expect(number('FLOOR')[0]).toBeCloseTo(TABLE_FLOOR_Y)
    expect(number('UNDERSIDE_Y')[0]).toBeCloseTo(FELT_TOP_Y - TABLE_UNDERSIDE_DROP)
    expect(number('APRON_BOTTOM')[0]).toBeCloseTo(FELT_TOP_Y - APRON_BOTTOM_DROP)
    expect(number('TRESTLE_X')[0]).toBeCloseTo(TRESTLE_XS[1])
    expect(-TRESTLE_XS[0]).toBeCloseTo(TRESTLE_XS[1])
    expect(number('FOOT_HALF')[0]).toBeCloseTo(TRESTLE_FOOT_HALF_LENGTH)
    expect(number('FLOOR_SHADOW_HALF')).toEqual([...FLOOR_SHADOW_HALF_SIZE])
  })

  it('ships the table model and its bakes, and keeps them small', () => {
    const size = (url: string) => {
      const file = path.join(repo, 'public', url)
      expect(existsSync(file), url).toBe(true)
      return statSync(file).size
    }
    // Meshopt packed: about 230 KB raw, under 100 KB as served (Brotli), and no Draco decoder to fetch.
    expect(size(TABLE_MODEL_URL)).toBeLessThan(300 * 1024)
    expect(size(TABLE_AO_URL)).toBeLessThan(300 * 1024)
    expect(size(TABLE_FLOOR_SHADOW_URL)).toBeLessThan(100 * 1024)
    // The model carries the three meshes the game swaps in, meshopt packed.
    const glb = readFileSync(path.join(repo, 'public', TABLE_MODEL_URL))
    expect(glb.toString('latin1', 0, 4)).toBe('glTF')
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'))
    expect(json.nodes.map((node: { name: string }) => node.name).sort()).toEqual(['table-metal', 'table-underside', 'table-wood'])
    expect(json.extensionsRequired).toContain('EXT_meshopt_compression')
    expect(json.extensionsRequired).not.toContain('KHR_draco_mesh_compression')
    for (const mesh of json.meshes) {
      const attributes = Object.keys(mesh.primitives[0].attributes)
      expect(attributes).toEqual(expect.arrayContaining(['POSITION', 'NORMAL', 'TEXCOORD_0', 'TEXCOORD_1']))
    }
  })

  it('decodes the packed table model the way the game loads it (meshopt, float attributes back)', async () => {
    const bytes = readFileSync(path.join(repo, 'public', TABLE_MODEL_URL))
    const gltf = await parseGltf(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
    for (const name of ['table-wood', 'table-underside', 'table-metal']) {
      const mesh = gltf.scene.getObjectByName(name) as import('three').Mesh | undefined
      expect(mesh?.isMesh, name).toBe(true)
      const geometry = mesh!.geometry
      for (const attribute of ['position', 'normal', 'uv', 'uv1']) {
        expect(geometry.getAttribute(attribute)?.array, `${name} ${attribute}`).toBeInstanceOf(Float32Array)
      }
      expect(geometry.index!.count).toBeGreaterThan(0)
    }
  })
})
