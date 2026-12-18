/**
 * Room coordinates (world units, the game's: about 2.3 units per metre).
 * The table is centred on the origin, felt top y = 0.4, rail peak y = 0.66.
 * Camera side is +z; the back wall faces it at z = -9.45.
 */
import * as THREE from 'three'

export const ROOM = {
  floorY: -2,
  /** Default ceiling height (the game's basement). Override with `ceilingY`. */
  ceilingY: 7.6,
  backZ: -9.45,
  /** Side walls at x = -sideX and x = +sideX. */
  sideX: 12.38,
  /** The side walls run from the back wall to here (behind the camera). */
  frontZ: 11,
} as const

/** A rectangle on the back wall kept clear of art (centre x, y; size w, h). */
export interface WallRect {
  x: number
  y: number
  w: number
  h: number
}

/** Kept clear by default: the game's TV (roomTv.ts) and the HOME GAME neon slot. */
export const RESERVED = {
  /** The game's TV, moved to the far left so it never competes with the title sign. */
  tv: { x: -8.6, y: 5.15, w: 4.0, h: 2.5 },
  /** The landing's HOME GAME title sign, centred high on the back wall (covers the game's own off-centre sign). */
  neon: { x: 0, y: 5.0, w: 10.8, h: 2.3 },
} as const satisfies Record<string, WallRect>

/** Raised lounge platform along the right two thirds of the back wall (the couch sits on it). */
export const RISER = { x0: -2.2, x1: ROOM.sideX, z0: ROOM.backZ, z1: -6.85, height: 0.85 } as const
export const RISER_TOP = ROOM.floorY + RISER.height

/**
 * Back bar on the back wall, centred under the title sign between the game's
 * TEXAS HOLD'EM poster (x -4.6) and its "7" poster (x 3.4): a low cabinet, a
 * smoked mirror and two lit shelves of bottles, seen over the far chairs.
 */
export const BAR = { x0: -1.37, x1: 1.37, counterY: -0.12, depth: 0.78, shelves: [1.02, 2.02], mirrorTop: 3.05 } as const

export const COUCH = { x: 2.85, z: -8.25, length: 6.2 } as const
export const FLOOR_LAMP = new THREE.Vector3(-1.35, RISER_TOP, -8.75)

/**
 * Sconces: shade centre and wall. A matched pair just outside the title board,
 * below the game's wall pieces (the TV here at the far left, the game's
 * dartboard at x 7 and the chalkboard at x 9.2 on the right).
 */
export const SCONCES: ReadonlyArray<{ x: number; y: number; z: number; wall: 'back' | 'right' | 'left' }> = [
  { x: -6.15, y: 3.6, z: ROOM.backZ, wall: 'back' },
  { x: 6.15, y: 3.6, z: ROOM.backZ, wall: 'back' },
]

/**
 * Extra framed posters and pennants. Empty: the owner keeps the walls to the
 * TV, the neon, the dartboard, the fridge and the chalkboard.
 */
export const ART: ReadonlyArray<{ rect: 'batter' | 'fight' | 'racer' | 'gridiron' | 'aces' | 'teamPhoto' | 'pennantA' | 'pennantB'; x: number; y: number; width: number; tilt?: number }> = []

/** Seats the chairs go at (TABLE_SEAT_POSITIONS keys; 0 is the camera seat). */
export const DEFAULT_CHAIR_SEATS = [1, 2, 3, 4, 5, 6, 7] as const
