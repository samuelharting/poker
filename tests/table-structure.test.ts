import { describe, expect, it } from 'vitest'
import { FELT_TOP_Y, RAIL_WIDTH } from '@/components/three/tableArt'
import {
  APRON_UNDERSIDE_DROP,
  PEDESTAL_XS,
  TABLE_FLOOR_Y,
  getApronProfile,
  getSkirtProfile,
  getPedestalProfile,
} from '@/components/three/tableStructure'
import { TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z, TABLE_SEAT_POSITIONS } from '@/components/three/tableWagerLayout'

describe('3D table structure', () => {
  it('the apron stays under the rail and tucks back so the top overhangs', () => {
    const profile = getApronProfile(RAIL_WIDTH, FELT_TOP_Y)
    for (const [offset, height] of profile) {
      // Never above the cloth, never wider than the rail.
      expect(height).toBeLessThan(FELT_TOP_Y)
      expect(offset).toBeLessThanOrEqual(RAIL_WIDTH)
    }
    const bottom = profile[profile.length - 1]!
    // A short apron that ends well inside the rail's outer edge: an undercut, not a drum.
    expect(bottom[1]).toBeGreaterThan(FELT_TOP_Y - 0.4)
    expect(bottom[0]).toBeLessThan(RAIL_WIDTH - 0.5)
    const skirtFoot = getSkirtProfile(FELT_TOP_Y).at(-1)!
    expect(skirtFoot[1]).toBeCloseTo(FELT_TOP_Y - APRON_UNDERSIDE_DROP)
    // Well clear of the floor (the pedestals show under it), yet below the seated players'
    // feet, which rest about a quarter unit under the seat.
    const lowest = Math.min(...getSkirtProfile(FELT_TOP_Y).map(([, y]) => y))
    expect(lowest).toBeGreaterThan(TABLE_FLOOR_Y + 1.2)
    expect(lowest).toBeLessThan(-0.35)
    // The skirt sits back under the rail, never proud of the apron face.
    for (const [offset] of getSkirtProfile(FELT_TOP_Y)) expect(offset).toBeLessThan(RAIL_WIDTH - 0.3)
  })

  it('the pedestals stand on the floor under the top, clear of every seat', () => {
    const profile = getPedestalProfile(FELT_TOP_Y)
    const ys = profile.map(point => point.y)
    expect(Math.min(...ys)).toBeCloseTo(TABLE_FLOOR_Y, 2)
    expect(Math.max(...ys)).toBeCloseTo(FELT_TOP_Y - APRON_UNDERSIDE_DROP, 5)
    const footRadius = Math.max(...profile.map(point => point.x)) * 1.15
    for (const x of PEDESTAL_XS) {
      // Inside the felt outline.
      expect(Math.abs(x) + footRadius).toBeLessThan(TABLE_FELT_SEMI_AXIS_X)
      // Feet stay clear of where seated players' feet go (a unit in from each chair).
      for (const [seatX, , seatZ] of Object.values(TABLE_SEAT_POSITIONS)) {
        const length = Math.hypot(seatX, seatZ)
        const feetX = seatX * (1 - 1 / length)
        const feetZ = seatZ * (1 - 1 / length)
        expect(Math.hypot((feetX - x) / 1.15, feetZ / 0.9)).toBeGreaterThan(footRadius / 1.15)
      }
    }
    expect(TABLE_FELT_SEMI_AXIS_Z).toBeGreaterThan(1)
  })
})
