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
  tv: { x: -2.4, y: 4.75, w: 4.0, h: 2.5 },
  neon: { x: 2.85, y: 4.9, w: 4.8, h: 2.2 },
} as const satisfies Record<string, WallRect>

/** Raised lounge platform along the right two thirds of the back wall (the couch sits on it). */
export const RISER = { x0: -2.2, x1: ROOM.sideX, z0: ROOM.backZ, z1: -6.85, height: 0.85 } as const
export const RISER_TOP = ROOM.floorY + RISER.height

/** Back bar against the back wall, under the TV. */
export const BAR = { x0: -7.7, x1: -3.0, counterY: -0.1, depth: 1.1 } as const

export const COUCH = { x: 2.85, z: -8.25, length: 6.2 } as const
export const FLOOR_LAMP = new THREE.Vector3(-1.35, RISER_TOP, -8.75)

/** Sconces: position of the shade centre and which wall they hang on. */
export const SCONCES: ReadonlyArray<{ x: number; y: number; z: number; wall: 'back' | 'right' | 'left' }> = [
  { x: 11.35, y: 4.3, z: ROOM.backZ, wall: 'back' },
  { x: -9.9, y: 4.3, z: ROOM.backZ, wall: 'back' },
  { x: ROOM.sideX, y: 4.9, z: -6.1, wall: 'right' },
  { x: ROOM.sideX, y: 4.9, z: -1.2, wall: 'right' },
  { x: -ROOM.sideX, y: 4.9, z: -5.6, wall: 'left' },
]

/** Seats the chairs go at (TABLE_SEAT_POSITIONS keys; 0 is the camera seat). */
export const DEFAULT_CHAIR_SEATS = [1, 2, 3, 4, 5, 6, 7] as const
