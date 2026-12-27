export const TABLE_VISUAL_SEATS = [0, 1, 2, 3, 4, 5, 6, 7] as const

export type TableVisualSeat = (typeof TABLE_VISUAL_SEATS)[number]
export type TableVec3 = readonly [number, number, number]

/**
 * Canonical desktop seat layout: the hero sits at the near edge and the seven
 * opponents form a horseshoe around the far half, all inside the first-person
 * camera's field of view (nobody sits beside the camera, off-screen).
 * Opponents are spaced every 24° around the felt ellipse from 198° to 342°. Keep the renderer and wager geometry on this
 * shared coordinate system so committed chips cannot drift away from a seat.
 */
export const TABLE_SEAT_POSITIONS = {
  0: [0, -0.08, 4.48],
  1: [-5.28, 0.02, -1.27],
  2: [-4.12, 0.02, -2.75],
  3: [-2.26, 0.02, -3.75],
  4: [0, 0.02, -4.11],
  5: [2.26, 0.02, -3.75],
  6: [4.12, 0.02, -2.75],
  7: [5.28, 0.02, -1.27],
} as const satisfies Record<TableVisualSeat, TableVec3>

export const TABLE_SEAT_SCALES = {
  // Real perspective already shrinks the far seats; don't make them dolls.
  0: 1,
  1: 1,
  2: 1,
  3: 1,
  4: 1,
  5: 1,
  6: 1,
  7: 1,
} as const satisfies Record<TableVisualSeat, number>

/** The visible felt is a radius-2.96 cylinder stretched 1.56x on X. */
export const TABLE_FELT_SEMI_AXIS_X = 2.96 * 1.56
export const TABLE_FELT_SEMI_AXIS_Z = 2.96

/** The existing gold betting line is a radius-1.63 ring stretched 1.62x. */
export const TABLE_WAGER_SEMI_AXIS_X = 1.63 * 1.62
export const TABLE_WAGER_SEMI_AXIS_Z = 1.63

/** Matches FELT_TOP_Y in tableArt.ts: chip stacks sit directly on the felt. */
export const TABLE_WAGER_Y = 0.4
/** Enough for a pushed all-in to read as a real pile (see getWagerChipCount). */
export const MAX_WAGER_CHIPS = 45
/** Chips per wager column before the pile spreads into another column. */
export const WAGER_CHIPS_PER_COLUMN = 9

/**
 * The collected pot lies in the middle of the table, just in front of the board's foot and short of the
 * hero's betting spot: a wide, shallow pile (TABLE_POT_RADIUS_*, the reach of its chips' centres), so
 * the first-person camera looks over it at the cards.
 */
export const TABLE_POT_POSITION: TableVec3 = [0, TABLE_WAGER_Y, 0.86]
export const TABLE_POT_RADIUS_X = 1.15
export const TABLE_POT_RADIUS_Z = 0.2
/** As many chips as the pile holds and still lets the board be read over it (how it looks, not a bet's size). */
export const TABLE_POT_MAX_CHIPS = 60

/**
 * How many of a raked bet's `chips` become part of a pile that already has `lying`. The first street's
 * all do. After that the pile takes a share, smaller the fuller it is, so every street visibly adds to
 * it; the others slide in under the chips already there.
 */
export function getPotShare(chips: number, lying: number, max = TABLE_POT_MAX_CHIPS): number {
  const room = Math.max(0, max - lying)
  return Math.min(room, chips <= 0 ? 0 : Math.ceil(chips * room / max))
}

const SEAT_EDGE_INSET = 0.88
const DEFAULT_WAGER_ARC_HEIGHT = 0.34

/**
 * Chips the last call (or shove) of a street puts in. The engine closes the street in the same step, so
 * the snapshot already shows every bet at zero: only the player's new action and what they have put
 * into the whole hand tell. 0 when this sync is not one.
 */
export function getClosingChips(
  before: { actionKey: string; committed: number },
  player: { actionKey: string; bet: number; committed?: number },
  isWager: boolean
): number {
  if (!isWager || player.bet > 0 || !player.actionKey || player.actionKey === before.actionKey) return 0
  return Math.max(0, (player.committed ?? 0) - before.committed)
}

/** Returns the persistent committed-chip position on the inward betting line. */
export function getTableWagerAnchor(visualSeat: TableVisualSeat): TableVec3 {
  return pointOnEllipseTowardSeat(
    TABLE_SEAT_POSITIONS[visualSeat],
    TABLE_WAGER_SEMI_AXIS_X,
    TABLE_WAGER_SEMI_AXIS_Z,
    TABLE_WAGER_Y
  )
}

/** Returns the animation origin just inside the felt edge nearest the player. */
export function getTableWagerStartPoint(visualSeat: TableVisualSeat): TableVec3 {
  return pointOnEllipseTowardSeat(
    TABLE_SEAT_POSITIONS[visualSeat],
    TABLE_FELT_SEMI_AXIS_X * SEAT_EDGE_INSET,
    TABLE_FELT_SEMI_AXIS_Z * SEAT_EDGE_INSET,
    TABLE_WAGER_Y
  )
}

/**
 * Converts a monetary wager into a readable, bounded number of physical chips.
 * The displayed amount remains authoritative; this count is visual density.
 * Grows with the square root of the bet, so size reads at a glance: a blind is a few chips,
 * a pot-sized raise about ten, a buy-in twenty, and a monster shove a spread pile of 40.
 */
export function getWagerChipCount(
  bet: number,
  bigBlind: number,
  maxChips = MAX_WAGER_CHIPS
): number {
  if (!Number.isFinite(bet) || bet <= 0) return 0

  const chipUnit = Number.isFinite(bigBlind) && bigBlind > 0 ? bigBlind : 1
  const cap = Number.isFinite(maxChips)
    ? Math.max(1, Math.floor(maxChips))
    : MAX_WAGER_CHIPS

  const count = Math.round(0.6 + 2.8 * Math.sqrt(bet / chipUnit))
  return Math.min(cap, Math.max(1, count))
}

/** The two chip styles in play (indices into CHIP_DENOMINATIONS): red, and a few black ones in big piles. */
export const CHIP_STYLES = [0, 3] as const
/** From this many chips on, a bet or the pot shows some black ones. */
const BIG_PILE = 18

export interface WagerChipSlot {
  /** Local offsets: +x runs along the betting line, -z in toward the table centre. */
  x: number
  z: number
  level: number
  /** Index into CHIP_DENOMINATIONS (see CHIP_STYLES). */
  denomination: number
}

/**
 * Column footprints (in chip pitches) for 1-5 columns: a row along the line,
 * then a second row pushed further in (never back toward the player's cards).
 */
const WAGER_COLUMN_SPOTS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[0, 0]],
  [[-0.5, 0], [0.5, 0]],
  [[-0.5, 0], [0.5, 0], [0, -0.86]],
  [[-1, 0], [0, 0], [1, 0], [0.5, -0.86]],
  [[-1, 0], [0, 0], [1, 0], [-0.5, -0.86], [0.5, -0.86]],
]

/**
 * Physical layout for `count` wager chips: neat columns of up to six that
 * spread along the betting line as the bet grows (a big bet or all-in is a
 * pushed-out pile, not a taller tower). All one colour.
 */
export function getWagerChipLayout(count: number, pitch: number): WagerChipSlot[] {
  const total = Math.max(0, Math.min(MAX_WAGER_CHIPS, Math.floor(count)))
  const columns = Math.max(1, Math.min(WAGER_COLUMN_SPOTS.length, Math.ceil(total / WAGER_CHIPS_PER_COLUMN)))
  const spots = WAGER_COLUMN_SPOTS[columns - 1]!
  const slots: WagerChipSlot[] = []
  for (let index = 0; index < total; index += 1) {
    const column = index % columns
    const level = Math.floor(index / columns)
    const [spotX, spotZ] = spots[column]!
    slots.push({
      x: spotX * pitch,
      z: spotZ * pitch,
      level,
      denomination: CHIP_STYLES[0],
    })
  }
  return slots
}

/**
 * Smoothly carries chips between two table points. Progress is clamped and
 * eased so both endpoints have zero velocity; the vertical arc also settles
 * exactly onto the table at each end.
 */
export function interpolateWagerArc(
  start: TableVec3,
  end: TableVec3,
  progress: number,
  arcHeight = DEFAULT_WAGER_ARC_HEIGHT,
  /** Written and returned instead of a new array when given (per-frame callers). */
  out?: [number, number, number]
): TableVec3 {
  const result: [number, number, number] = out ?? [0, 0, 0]
  const clampedProgress = clamp01(progress)
  if (clampedProgress === 0 || clampedProgress === 1) {
    const point = clampedProgress === 0 ? start : end
    result[0] = point[0]
    result[1] = point[1]
    result[2] = point[2]
    return result
  }

  const easedProgress = smoothstep(clampedProgress)
  const lift = Math.sin(easedProgress * Math.PI) * Math.max(0, arcHeight)
  const x = lerp(start[0], end[0], easedProgress)
  const y = lerp(start[1], end[1], easedProgress) + lift
  const z = lerp(start[2], end[2], easedProgress)
  result[0] = x
  result[1] = y
  result[2] = z
  return result
}

function pointOnEllipseTowardSeat(
  seatPosition: TableVec3,
  semiAxisX: number,
  semiAxisZ: number,
  y: number
): TableVec3 {
  const seatDistance = Math.hypot(seatPosition[0], seatPosition[2])
  if (seatDistance === 0) return [0, y, 0]

  const directionX = seatPosition[0] / seatDistance
  const directionZ = seatPosition[2] / seatDistance
  const radius = 1 / Math.sqrt(
    (directionX * directionX) / (semiAxisX * semiAxisX) +
    (directionZ * directionZ) / (semiAxisZ * semiAxisZ)
  )

  return [directionX * radius, y, directionZ * radius]
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return value === Number.POSITIVE_INFINITY ? 1 : 0
  return Math.max(0, Math.min(1, value))
}

function smoothstep(progress: number): number {
  return progress * progress * (3 - 2 * progress)
}

function lerp(start: number, end: number, progress: number): number {
  return start + (end - start) * progress
}

function clampRange(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

// ---------------------------------------------------------------------------
// Chip motion. Everything below is pure and deterministic: a seed (hashed from
// an action or hand key that every client shares) picks the mess, and each
// sampler is a closed-form function of elapsed time. Nothing is integrated
// frame to frame, so a replay or a late joiner sees exactly the same settle,
// and the samplers write into a caller-owned object (no per-frame garbage).
// ---------------------------------------------------------------------------

/** 32-bit FNV-1a of an action / hand key: the seed all clients derive the same motion from. */
export function hashMotionSeed(key: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** A stateless 0..1 value for (seed, salt). */
export function motionUnit(seed: number, salt: number): number {
  let t = (seed + Math.imul(salt + 1, 0x9e3779b1)) >>> 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Position + rotation of one chip. Rotation is an Euler in 'XZY' order (spin about the chip's own axis first, then the lean). */
export interface ChipPose {
  x: number
  y: number
  z: number
  rx: number
  ry: number
  rz: number
}

export function createChipPose(): ChipPose {
  return { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 }
}

/** Writes the XZY-order lean (rx, rz) that tips a chip's top face `angle` radians toward the unit direction (dx, dz). */
function leanToward(out: { rx: number; rz: number }, angle: number, dx: number, dz: number) {
  const sin = Math.sin(angle)
  out.rz = -Math.asin(clampRange(sin * dx, -1, 1))
  out.rx = Math.atan2(sin * dz, Math.cos(angle))
}

export interface WagerSplashChip extends ChipPose {
  /** 0 = touching the felt (grounded by a contact shadow). */
  level: number
  /** Index into CHIP_DENOMINATIONS. */
  denomination: number
  /** Toppled off its column (leaning on it or lying beside it). */
  loose: boolean
  /** Where the chip rides in the tidy stack that is pushed out, before it slumps to rest. */
  neatX: number
  neatY: number
  neatZ: number
}

export interface WagerSplashOptions {
  /** Centre-to-centre spacing of neighbouring columns. */
  pitch: number
  chipRadius: number
  chipHeight: number
  /** Vertical spacing of stacked chips. */
  levelHeight: number
  seed: number
  /** 0 = hand-squared stacks, 1 = a proper mess. */
  mess: number
  /** A shoved stack: the columns lean over in the push direction and shed their tops. */
  slump?: boolean
  /** Push direction in layout space (defaults to straight in, -z). Never used toward +z. */
  pushX?: number
  pushZ?: number
}

/**
 * The area chip CENTRES may rest in, in layout space: exactly the footprint of
 * the widest column layout (getWagerChipLayout's five columns), so a messy bet
 * never covers more felt than a tidy all-in always has: labels, the hand's
 * reach and the neighbours' spots stay right. Nothing rests toward +z (the
 * player's own cards) beyond the old hand-stacked slop.
 */
export function getWagerSplashBounds(pitch: number, _chipRadius?: number): FeltRect {
  return {
    minX: -pitch,
    maxX: pitch,
    minZ: -0.86 * pitch,
    maxZ: 0.0065,
  }
}

const splashLean = { rx: 0, rz: 0 }

/**
 * Resting layout of a bet as it really lands: columns of up to six filled one
 * after the other (so a growing bet only adds chips; the ones already out
 * barely move), each a little sheared, with some of the top chips off them:
 * lying on the felt beside the column, leaning against it, bridging two
 * columns where there is no felt left, or just sitting askew on top. A bigger
 * or messier bet sheds more; a shoved all-in (`slump`) leans over the way it
 * was pushed. Deterministic for a seed; resting spots stay inside
 * getWagerSplashBounds.
 */
export function getWagerSplashLayout(count: number, options: WagerSplashOptions): WagerSplashChip[] {
  const total = Math.max(0, Math.min(MAX_WAGER_CHIPS, Math.floor(count)))
  const chips: WagerSplashChip[] = []
  if (total === 0) return chips
  const { pitch, chipRadius: radius, chipHeight: height, levelHeight, seed } = options
  const mess = clamp01(options.mess)
  const slump = Boolean(options.slump)
  const bounds = getWagerSplashBounds(pitch, radius)
  const columns = Math.max(1, Math.min(WAGER_COLUMN_SPOTS.length, Math.ceil(total / WAGER_CHIPS_PER_COLUMN)))
  const spots = WAGER_COLUMN_SPOTS[columns - 1]!

  // Push direction, never back toward the player.
  let pushX = options.pushX ?? 0
  let pushZ = Math.min(0, options.pushZ ?? -1)
  const pushLength = Math.hypot(pushX, pushZ)
  if (pushLength < 1e-4) {
    pushX = 0
    pushZ = -1
  } else {
    pushX /= pushLength
    pushZ /= pushLength
  }

  const columnSeeds: number[] = []
  const firsts: number[] = []
  const sizes: number[] = []
  /** Top chips that came off each column, and how many are still on it. */
  const spills: number[] = []
  const standing: number[] = []
  /** A chip lies across this column's top: nothing more may leave or perch on it. */
  const capped: boolean[] = []

  for (let column = 0; column < columns; column += 1) {
    const inColumn = Math.min(WAGER_CHIPS_PER_COLUMN, total - column * WAGER_CHIPS_PER_COLUMN)
    const columnSeed = (seed + Math.imul(column + 1, 7919)) >>> 0
    let spill = inColumn >= 3 ? Math.floor(motionUnit(columnSeed, 1) * (1 + 2.2 * mess)) : 0
    if (slump && inColumn >= 3) spill += 1
    spill = Math.max(0, Math.min(spill, inColumn - 2, 3))
    columnSeeds.push(columnSeed)
    firsts.push(chips.length)
    sizes.push(inColumn)
    spills.push(spill)
    standing.push(inColumn)
    capped.push(false)
    for (let slot = 0; slot < inColumn; slot += 1) {
      const chipSeed = (columnSeed + Math.imul(slot + 1, 104729)) >>> 0
      chips.push({
        x: 0,
        y: 0,
        z: 0,
        rx: 0,
        ry: motionUnit(chipSeed, 1) * Math.PI * 2,
        rz: 0,
        level: slot,
        // A big bet carries a black chip on top of each full column.
        denomination: CHIP_STYLES[total >= BIG_PILE && slot === WAGER_CHIPS_PER_COLUMN - 1 ? 1 : 0],
        loose: false,
        neatX: spots[column]![0] * pitch,
        neatY: height / 2 + slot * levelHeight,
        neatZ: spots[column]![1] * pitch,
      })
    }
  }

  // 1) Toppled chips claim a spot on the felt: flat beside their column or leaning against it.
  const feltSpots: Array<readonly [number, number]> = []
  for (let column = 0; column < columns; column += 1) {
    const spotX = spots[column]![0] * pitch
    const spotZ = spots[column]![1] * pitch
    const stackHeight = (sizes[column]! - spills[column]!) * levelHeight
    for (let extra = 0; extra < spills[column]!; extra += 1) {
      const chip = chips[firsts[column]! + sizes[column]! - 1 - extra]!
      const chipSeed = (columnSeeds[column]! + Math.imul(extra + 1, 15485863)) >>> 0
      const stackedBelow = sizes[column]! - spills[column]!
      const leans = stackedBelow >= 2 && stackedBelow <= 4 && motionUnit(chipSeed, 1) < 0.55
      for (let attempt = 0; attempt < 10 && !chip.loose; attempt += 1) {
        // Golden-ratio steps through the inward half-plane; a shove tries its own direction first.
        let dirX: number
        let dirZ: number
        if (slump && attempt < 2) {
          const wander = (motionUnit(chipSeed, 3 + attempt) - 0.5) * 1.1
          dirX = pushX * Math.cos(wander) - pushZ * Math.sin(wander)
          dirZ = pushX * Math.sin(wander) + pushZ * Math.cos(wander)
        } else {
          const turn = motionUnit(chipSeed, 2) + attempt * 0.381966
          const angle = Math.PI + (turn - Math.floor(turn)) * Math.PI
          dirX = Math.cos(angle)
          dirZ = Math.sin(angle)
        }
        if (dirZ > 0) continue
        let distance: number
        let restY: number
        let lean = 0
        if (leans) {
          // Lower rim on the felt, resting on the column's top edge.
          const sin = Math.min(0.9, stackHeight / (radius * 1.8))
          lean = Math.asin(sin)
          const contact = stackHeight / sin
          distance = radius + (contact - radius) * Math.cos(lean)
          restY = radius * sin + (height / 2) * Math.cos(lean)
        } else {
          distance = radius * 2 + 0.008 + 0.03 * motionUnit(chipSeed, 5)
          restY = height / 2
        }
        const x = spotX + dirX * distance
        const z = spotZ + dirZ * distance
        if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue
        let clear = true
        for (let other = 0; other < columns && clear; other += 1) {
          if (other === column) continue
          if (Math.hypot(x - spots[other]![0] * pitch, z - spots[other]![1] * pitch) < radius * 2 + 0.012) clear = false
        }
        for (let other = 0; other < feltSpots.length && clear; other += 1) {
          if (Math.hypot(x - feltSpots[other]![0], z - feltSpots[other]![1]) < radius * 1.9) clear = false
        }
        if (!clear) continue
        chip.x = x
        chip.y = restY
        chip.z = z
        chip.level = 0
        chip.loose = true
        if (leans) {
          // The top face tips away from the column it rests on.
          leanToward(splashLean, lean, dirX, dirZ)
          chip.rx = splashLean.rx
          chip.rz = splashLean.rz
        } else {
          chip.rx = (motionUnit(chipSeed, 6) - 0.5) * 0.03
          chip.rz = (motionUnit(chipSeed, 7) - 0.5) * 0.03
        }
        feltSpots.push([x, z])
        standing[column] = standing[column]! - 1
      }
    }
  }

  // 2) No felt left (a big bet fills its spot): the chip slides onto the pile itself and lies
  // across two columns, or in the dimple between three, tipped toward the lower side.
  const perches: Array<{ members: number[]; x: number; z: number; chip: number }> = []
  for (let a = 0; a < columns; a += 1) {
    for (let b = a + 1; b < columns; b += 1) {
      if (Math.hypot(spots[a]![0] - spots[b]![0], spots[a]![1] - spots[b]![1]) > 1.05) continue
      perches.push({ members: [a, b], x: ((spots[a]![0] + spots[b]![0]) / 2) * pitch, z: ((spots[a]![1] + spots[b]![1]) / 2) * pitch, chip: -1 })
      for (let c = b + 1; c < columns; c += 1) {
        if (Math.hypot(spots[a]![0] - spots[c]![0], spots[a]![1] - spots[c]![1]) > 1.05) continue
        if (Math.hypot(spots[b]![0] - spots[c]![0], spots[b]![1] - spots[c]![1]) > 1.05) continue
        perches.push({
          members: [a, b, c],
          x: ((spots[a]![0] + spots[b]![0] + spots[c]![0]) / 3) * pitch,
          z: ((spots[a]![1] + spots[b]![1] + spots[c]![1]) / 3) * pitch,
          chip: -1,
        })
      }
    }
  }
  for (let column = 0; column < columns && perches.length > 0; column += 1) {
    let unplaced = spills[column]! - (sizes[column]! - standing[column]!)
    const startAt = Math.floor(motionUnit(columnSeeds[column]!, 4) * perches.length)
    for (let step = 0; step < perches.length && unplaced > 0 && standing[column]! > 2; step += 1) {
      const perch = perches[(startAt + step) % perches.length]!
      if (perch.chip >= 0 || !perch.members.includes(column)) continue
      // One chip per hollow: never where another already lies.
      if (perches.some(other => other.chip >= 0 && Math.hypot(other.x - perch.x, other.z - perch.z) < radius * 1.8)) continue
      // The top chip still on the column is the one that goes.
      let top = -1
      for (let slot = sizes[column]! - 1; slot >= 0 && top < 0; slot -= 1) {
        if (!chips[firsts[column]! + slot]!.loose) top = firsts[column]! + slot
      }
      if (top < 0) break
      chips[top]!.loose = true
      perch.chip = top
      capped[column] = true
      standing[column] = standing[column]! - 1
      unplaced -= 1
    }
  }
  // Every column's height is final now: rest each perched chip on the columns under it.
  for (const perch of perches) {
    if (perch.chip < 0) continue
    const chip = chips[perch.chip]!
    let mean = 0
    let lowest = Number.POSITIVE_INFINITY
    let highest = 0
    let downX = 0
    let downZ = 0
    for (const member of perch.members) {
      const top = standing[member]! * levelHeight
      mean += top / perch.members.length
      lowest = Math.min(lowest, top)
      highest = Math.max(highest, top)
    }
    for (const member of perch.members) {
      // Downhill is away from the taller columns.
      const weight = standing[member]! * levelHeight - mean
      downX -= (spots[member]![0] * pitch - perch.x) * weight
      downZ -= (spots[member]![1] * pitch - perch.z) * weight
      capped[member] = true
    }
    const lean = Math.min(0.6, Math.asin(Math.min(1, (highest - lowest) / pitch)))
    const down = Math.hypot(downX, downZ)
    chip.x = perch.x
    chip.z = perch.z
    chip.y = (lean >= 0.6 ? highest : mean) + (height / 2) * Math.cos(lean)
    if (down > 1e-6 && lean > 1e-4) {
      leanToward(splashLean, lean, downX / down, downZ / down)
      chip.rx = splashLean.rx
      chip.rz = splashLean.rz
    } else {
      chip.rx = 0
      chip.rz = 0
    }
    chip.level = Math.max(1, Math.round(mean / levelHeight))
  }

  // 3) The chips still on each column, bottom to top, each a little further over; one that
  // wanted to topple but found nowhere to go sits askew on top.
  for (let column = 0; column < columns; column += 1) {
    const columnSeed = columnSeeds[column]!
    const spotX = spots[column]![0] * pitch
    const spotZ = spots[column]![1] * pitch
    // The column's lean: in the push direction when shoved, any inward direction otherwise.
    let shearX: number
    let shearZ: number
    if (slump) {
      const wander = (motionUnit(columnSeed, 2) - 0.5) * 0.7
      shearX = pushX * Math.cos(wander) - pushZ * Math.sin(wander)
      shearZ = Math.min(0, pushX * Math.sin(wander) + pushZ * Math.cos(wander))
    } else {
      const angle = Math.PI + motionUnit(columnSeed, 2) * Math.PI
      shearX = Math.cos(angle)
      shearZ = Math.sin(angle)
    }
    // (A column with a chip lying across its top stays nearly plumb under it.)
    const shear = (slump
      ? 0.016 + 0.016 * motionUnit(columnSeed, 3)
      : 0.003 + 0.015 * mess * motionUnit(columnSeed, 3)) * (capped[column] ? 0.35 : 1)
    const wobble = 0.012 + 0.014 * mess
    const askewFrom = capped[column] ? Number.POSITIVE_INFINITY : sizes[column]! - spills[column]!
    let level = 0
    for (let slot = 0; slot < sizes[column]!; slot += 1) {
      const chip = chips[firsts[column]! + slot]!
      if (chip.loose) continue
      const chipSeed = (columnSeed + Math.imul(slot + 1, 104729)) >>> 0
      const askew = slot >= askewFrom ? radius * (0.24 + 0.2 * motionUnit(chipSeed, 6)) : 0
      chip.x = clampRange(spotX + shearX * (shear * level + askew) + (motionUnit(chipSeed, 2) - 0.5) * wobble, bounds.minX, bounds.maxX)
      chip.z = clampRange(spotZ + shearZ * (shear * level + askew) + (motionUnit(chipSeed, 3) - 0.5) * wobble, bounds.minZ, bounds.maxZ)
      chip.y = height / 2 + level * levelHeight
      chip.rx = level === 0 ? 0 : (motionUnit(chipSeed, 4) - 0.5) * 0.04
      chip.rz = level === 0 ? 0 : (motionUnit(chipSeed, 5) - 0.5) * 0.04
      chip.level = level
      level += 1
    }
  }
  return chips
}

export interface PotPileChip extends ChipPose {
  level: number
  denomination: number
}

export interface PotPileOptions {
  chipRadius: number
  chipHeight: number
  /** Semi-axes of the ellipse chip centres stay inside. */
  radiusX: number
  radiusZ: number
  seed: number
}

/**
 * The pot as a loose pile: chips dropped one after another, each coming to
 * rest flat on the felt, flat on the chips under it, or leaning off the edge
 * of one. Chip `i` only ever rests on chips before it, so any prefix is itself
 * a valid pile: the pot grows through the hand without re-arranging.
 */
export function getPotPileLayout(count: number, options: PotPileOptions): PotPileChip[] {
  const { chipRadius: radius, chipHeight: height, radiusX, radiusZ, seed } = options
  const chips: PotPileChip[] = []
  const total = Math.max(0, Math.floor(count))
  const reach = radius * 2 * 0.92
  for (let index = 0; index < total; index += 1) {
    const chipSeed = (seed + Math.imul(index + 1, 2654435761)) >>> 0
    // Small pots stay compact; the pile spreads to its full footprint by about a dozen chips.
    const grow = Math.min(1, Math.sqrt((index + 0.6) / 12))
    let bestX = 0
    let bestZ = 0
    let bestTop = Number.POSITIVE_INFINITY
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const angle = index * 2.399963 + attempt * 1.3 + motionUnit(chipSeed, attempt) * 0.9
      const rho = index === 0 ? 0 : grow * Math.sqrt(0.08 + 0.92 * motionUnit(chipSeed, 10 + attempt))
      const x = Math.cos(angle) * rho * radiusX
      const z = Math.sin(angle) * rho * radiusZ
      let top = 0
      for (const other of chips) {
        if (Math.hypot(other.x - x, other.z - z) < reach) top = Math.max(top, other.y + height / 2)
      }
      // A dropped chip finds the low ground.
      if (top < bestTop - 1e-6) {
        bestTop = top
        bestX = x
        bestZ = z
      }
    }

    // What it rests on: the highest chips under it, and which side they are on.
    let supportX = 0
    let supportZ = 0
    let supports = 0
    for (const other of chips) {
      if (Math.hypot(other.x - bestX, other.z - bestZ) >= reach) continue
      if (other.y + height / 2 < bestTop - height * 0.4) continue
      supportX += other.x - bestX
      supportZ += other.z - bestZ
      supports += 1
    }
    const chip: PotPileChip = {
      x: bestX,
      y: height / 2,
      z: bestZ,
      rx: 0,
      ry: motionUnit(chipSeed, 20) * Math.PI * 2,
      rz: 0,
      level: 0,
      denomination: CHIP_STYLES[index >= BIG_PILE && motionUnit(chipSeed, 21) < 0.3 ? 1 : 0],
    }
    if (supports > 0) {
      supportX /= supports
      supportZ /= supports
      const offset = Math.hypot(supportX, supportZ)
      if (offset < radius * 0.42) {
        // Sitting squarely on the chips below.
        chip.y = bestTop + height / 2
        chip.rx = (motionUnit(chipSeed, 22) - 0.5) * 0.06
        chip.rz = (motionUnit(chipSeed, 23) - 0.5) * 0.06
        chip.level = 1
      } else {
        // Half on, half off: the far rim drops to whatever is under that side.
        const dirX = supportX / offset
        const dirZ = supportZ / offset
        let low = 0
        for (const other of chips) {
          const dx = other.x - bestX
          const dz = other.z - bestZ
          if (Math.hypot(dx, dz) >= reach || dx * dirX + dz * dirZ >= 0) continue
          if (other.y + height / 2 < bestTop - height * 0.4) low = Math.max(low, other.y + height / 2)
        }
        const lever = radius + Math.min(offset, radius)
        const lean = Math.asin(Math.min(0.85, (bestTop - low) / lever))
        chip.y = low + radius * Math.sin(lean) + (height / 2) * Math.cos(lean)
        leanToward(splashLean, lean, -dirX, -dirZ)
        chip.rx = splashLean.rx
        chip.rz = splashLean.rz
        chip.level = low === 0 ? 0 : 1
      }
    }
    chips.push(chip)
  }
  return chips
}

/** Seconds a tossed chip takes to stop moving after it first touches down (bounces, skid, wobble). */
export const CHIP_SETTLE_SECONDS = 0.34

/**
 * A tossed chip, `t` seconds after it left the hand: a ballistic arc with spin
 * (and `tumbleTurns` end-over-end flips), then two damped bounces while it
 * skids the last few centimetres and its wobble dies into the rest pose.
 * At and after `flight + CHIP_SETTLE_SECONDS` the result is exactly the rest
 * pose. Returns true once settled.
 */
export function sampleChipToss(
  out: ChipPose,
  t: number,
  flight: number,
  fromX: number,
  fromY: number,
  fromZ: number,
  restX: number,
  restY: number,
  restZ: number,
  restRx: number,
  restRy: number,
  restRz: number,
  arc: number,
  tumbleTurns: number,
  energy: number,
  seed: number
): boolean {
  const total = flight + CHIP_SETTLE_SECONDS
  if (t >= total) {
    out.x = restX
    out.y = restY
    out.z = restZ
    out.rx = restRx
    out.ry = restRy
    out.rz = restRz
    return true
  }
  const direction = motionUnit(seed, 2) < 0.5 ? -1 : 1
  const spin = direction * (1.2 + 2.2 * motionUnit(seed, 3)) * Math.PI * (0.5 + 0.5 * energy)
  if (t <= 0) {
    out.x = fromX
    out.y = fromY
    out.z = fromZ
    out.rx = 0
    out.ry = restRy + spin
    out.rz = 0
    return false
  }
  const dx = restX - fromX
  const dz = restZ - fromZ
  const length = Math.hypot(dx, dz)
  const skid = Math.min(length * 0.5, (0.035 + 0.075 * motionUnit(seed, 1)) * energy)
  const landX = length > 1e-5 ? restX - (dx / length) * skid : restX
  const landZ = length > 1e-5 ? restZ - (dz / length) * skid : restZ
  // The spin runs down through the whole throw and stops dead on the rest yaw.
  const remaining = 1 - t / total
  out.ry = restRy + spin * remaining * remaining
  if (t < flight) {
    const p = t / flight
    const hang = Math.sin(p * Math.PI)
    out.x = fromX + (landX - fromX) * p
    out.z = fromZ + (landZ - fromZ) * p
    out.y = fromY + (restY - fromY) * p + arc * 4 * p * (1 - p)
    out.rx = direction * tumbleTurns * Math.PI * 2 * p + hang * (motionUnit(seed, 4) - 0.5) * 0.44
    out.rz = hang * (motionUnit(seed, 5) - 0.5) * 0.5
    return false
  }
  const since = t - flight
  const q = since / CHIP_SETTLE_SECONDS
  const slide = 1 - (1 - q) * (1 - q) * (1 - q)
  out.x = landX + (restX - landX) * slide
  out.z = landZ + (restZ - landZ) * slide
  const hop = (0.03 + 0.03 * motionUnit(seed, 6)) * energy
  let bounce = 0
  if (q < 0.46) {
    const s = q / 0.46
    bounce = hop * 4 * s * (1 - s)
  } else if (q < 0.74) {
    const s = (q - 0.46) / 0.28
    bounce = hop * 0.3 * 4 * s * (1 - s)
  }
  out.y = restY + bounce
  // A coin's rattle: the lean runs round the rim and dies away into the rest pose.
  const settle = q * q * (3 - 2 * q)
  const rattle = 0.2 * energy * (1 - q) * (1 - q) * Math.min(1, q * 8)
  const phase = since * 30 + motionUnit(seed, 7) * Math.PI * 2
  out.rx = restRx * settle + rattle * Math.cos(phase)
  out.rz = restRz * settle + rattle * Math.sin(phase)
  return false
}

/**
 * A chip of a pushed stack coming to rest: `progress` 0 is its place in the
 * tidy stack (neat*), 1 is exactly the rest pose. The stack's foot stops and
 * the chips above carry on; loose ones hop off and rattle down.
 */
export function sampleChipSlump(
  out: ChipPose,
  progress: number,
  neatX: number,
  neatY: number,
  neatZ: number,
  restX: number,
  restY: number,
  restZ: number,
  restRx: number,
  restRy: number,
  restRz: number,
  loose: boolean,
  seed: number
) {
  const e = clamp01(progress)
  if (e >= 1) {
    out.x = restX
    out.y = restY
    out.z = restZ
    out.rx = restRx
    out.ry = restRy
    out.rz = restRz
    return
  }
  const k = 1 - (1 - e) * (1 - e) * (1 - e)
  out.x = neatX + (restX - neatX) * k
  out.z = neatZ + (restZ - neatZ) * k
  out.y = neatY + (restY - neatY) * k + (loose ? Math.sin(e * Math.PI) * 0.022 : 0)
  const rattle = (loose ? 0.16 : 0.04) * (1 - e) * (1 - e) * Math.min(1, e * 6)
  const phase = e * 13 + motionUnit(seed, 7) * Math.PI * 2
  out.rx = restRx * k + rattle * Math.cos(phase)
  out.rz = restRz * k + rattle * Math.sin(phase)
  out.ry = restRy - (1 - k) * (motionUnit(seed, 8) - 0.5) * (loose ? 2.4 : 0.5)
}

/** A chip already on the felt being nudged from one pose to another (`progress` 0..1, exact at both ends). */
export function sampleChipNudge(
  out: ChipPose,
  progress: number,
  fromX: number,
  fromY: number,
  fromZ: number,
  fromRx: number,
  fromRy: number,
  fromRz: number,
  restX: number,
  restY: number,
  restZ: number,
  restRx: number,
  restRy: number,
  restRz: number
) {
  const k = smoothstep(clamp01(progress))
  if (k >= 1) {
    out.x = restX
    out.y = restY
    out.z = restZ
    out.rx = restRx
    out.ry = restRy
    out.rz = restRz
    return
  }
  out.x = fromX + (restX - fromX) * k
  out.y = fromY + (restY - fromY) * k
  out.z = fromZ + (restZ - fromZ) * k
  out.rx = fromRx + (restRx - fromRx) * k
  out.ry = fromRy + (restRy - fromRy) * k
  out.rz = fromRz + (restRz - fromRz) * k
}

export interface FeltRect {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/**
 * The stretch of the straight line a -> b that lies over `rect`, as fractions
 * of the way along it written to out[0] (in) and out[1] (out). Returns false
 * (and leaves `out` alone) when the line misses the rectangle.
 */
export function getSegmentRectSpan(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  rect: FeltRect,
  out: [number, number] | Float32Array
): boolean {
  let enter = 0
  let leave = 1
  const dx = bx - ax
  const dz = bz - az
  // Liang-Barsky clip against the four edges.
  for (let edge = 0; edge < 4; edge += 1) {
    const p = edge === 0 ? -dx : edge === 1 ? dx : edge === 2 ? -dz : dz
    const q = edge === 0 ? ax - rect.minX : edge === 1 ? rect.maxX - ax : edge === 2 ? az - rect.minZ : rect.maxZ - az
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
      continue
    }
    const r = q / p
    if (p < 0) {
      if (r > leave) return false
      if (r > enter) enter = r
    } else {
      if (r < enter) return false
      if (r < leave) leave = r
    }
  }
  if (leave - enter < 1e-6) return false
  out[0] = enter
  out[1] = leave
  return true
}

/**
 * Height above the felt for something sliding from a to b that has to hop a
 * keep-out (the propped board): 0 at both ends, `height` for the whole of
 * [spanIn, spanOut], eased up and down over a short run either side.
 */
export function getFeltHopLift(travel: number, spanIn: number, spanOut: number, height: number): number {
  const s = clamp01(travel)
  const runUp = Math.min(0.24, spanIn)
  const runDown = Math.min(0.24, 1 - spanOut)
  const up = runUp < 1e-4 ? (s > 0 ? 1 : 0) : smoothstep(clamp01((s - (spanIn - runUp)) / runUp))
  const down = runDown < 1e-4 ? (s < 1 ? 1 : 0) : 1 - smoothstep(clamp01((s - spanOut) / runDown))
  return height * Math.min(up, down)
}

/** Floats per route in planFeltRoute's `out`: the bow (x, z), then where it hops (in, out; in > out = it never does). */
export const FELT_ROUTE_STRIDE = 4
const FELT_ROUTE_SAMPLES = 24
const FELT_ROUTE_BOW_STEP = 0.2
/** The share of its distance to a thing beside it that a route must keep as it sets off or arrives. */
const FELT_ROUTE_NEAR = 0.8

/** Whether the bowed line a -> b goes through `rect` or one of the round things (x, z, radius each). */
function isFeltRouteBlocked(
  ax: number, az: number, bx: number, bz: number, bowX: number, bowZ: number,
  rect: FeltRect | null, circles: ArrayLike<number>
): boolean {
  const reach = Math.max(
    0.86,
    Math.hypot(ax / TABLE_FELT_SEMI_AXIS_X, az / TABLE_FELT_SEMI_AXIS_Z),
    Math.hypot(bx / TABLE_FELT_SEMI_AXIS_X, bz / TABLE_FELT_SEMI_AXIS_Z)
  )
  for (let step = 1; step < FELT_ROUTE_SAMPLES; step += 1) {
    const t = step / FELT_ROUTE_SAMPLES
    const bow = getFeltBow(t)
    const x = ax + (bx - ax) * t + bowX * bow
    const z = az + (bz - az) * t + bowZ * bow
    // (Never out over the rail: no nearer to it than where it starts or ends.)
    if ((bowX !== 0 || bowZ !== 0) && Math.hypot(x / TABLE_FELT_SEMI_AXIS_X, z / TABLE_FELT_SEMI_AXIS_Z) > reach) return true
    if (rect && x > rect.minX && x < rect.maxX && z > rect.minZ && z < rect.maxZ) return true
    for (let index = 0; index + 2 < circles.length; index += 3) {
      const cx = circles[index]!
      const cz = circles[index + 1]!
      // (What it starts or ends close beside asks only for as much room as there is there.)
      const radius = Math.min(circles[index + 2]!, FELT_ROUTE_NEAR * Math.hypot(ax - cx, az - cz), FELT_ROUTE_NEAR * Math.hypot(bx - cx, bz - cz))
      if (Math.hypot(x - cx, z - cz) < radius) return true
    }
  }
  return false
}

/** How much of its bow a route has at `travel` (0 at both ends, a half in the middle). */
export function getFeltBow(travel: number): number {
  const s = clamp01(travel)
  return 2 * s * (1 - s)
}

/**
 * The way across the felt from a to b: straight when nothing stands there, else the flattest bow to
 * either side that goes round the board (`rect`) and the round things (`circles`: x, z, radius each).
 * Where no bow of `maxBow` or less does, it goes straight and hops the board. Writes FELT_ROUTE_STRIDE
 * floats at `at`. Planned once, as the thing sets off; following it is getFeltBow and getFeltHopLift.
 * `onlySide` (-1 or 1, as returned) keeps a pile together: no chip of it goes round the other end.
 * Returns the side it went round (0: straight, or a hop).
 */
export function planFeltRoute(
  ax: number, az: number, bx: number, bz: number,
  rect: FeltRect | null, circles: ArrayLike<number>, maxBow: number,
  out: number[] | Float32Array, at = 0, onlySide = 0
): number {
  out[at] = 0
  out[at + 1] = 0
  out[at + 2] = 1
  out[at + 3] = 0
  const length = Math.hypot(bx - ax, bz - az)
  if (length < 1e-4 || !isFeltRouteBlocked(ax, az, bx, bz, 0, 0, rect, circles)) return 0
  const sideX = -(bz - az) / length
  const sideZ = (bx - ax) / length
  for (let bow = FELT_ROUTE_BOW_STEP; bow <= maxBow + 1e-6; bow += FELT_ROUTE_BOW_STEP) {
    for (let side = -1; side <= 1; side += 2) {
      if (side === -onlySide) continue
      const x = sideX * bow * side
      const z = sideZ * bow * side
      if (isFeltRouteBlocked(ax, az, bx, bz, x, z, rect, circles)) continue
      out[at] = x
      out[at + 1] = z
      return side
    }
  }
  if (!rect || !getSegmentRectSpan(ax, az, bx, bz, rect, hopSpan)) return 0
  out[at + 2] = hopSpan[0]
  out[at + 3] = hopSpan[1]
  return 0
}
const hopSpan: [number, number] = [1, 0]

/**
 * How far above the felt a bet's label nib sits: just over the pile's top, so the
 * label never hides the chips it names (an empty pile uses `fallback`).
 */
export function getWagerLabelLift(count: number, chipHeight: number, fallback: number): number {
  const total = Math.max(0, Math.min(MAX_WAGER_CHIPS, Math.floor(count)))
  if (total === 0) return fallback
  const columns = Math.max(1, Math.min(5, Math.ceil(total / WAGER_CHIPS_PER_COLUMN)))
  const levels = Math.min(WAGER_CHIPS_PER_COLUMN, Math.ceil(total / columns))
  return levels * chipHeight + 0.04
}

// ---------------------------------------------------------------------------
// A split pot: before it is shipped, the pot is cut into one pile per winner
// (the dealer's hand parting the chips), the piles sit a beat so everyone can
// see the chop, then each pile slides to its winner.

/** Seconds from the cut starting to the piles setting off (cut, then a short hold). */
export const SPLIT_DIVIDE_SECONDS = 0.66
/** Seconds the chips take to slide apart into their piles. */
export const SPLIT_CUT_SECONDS = 0.38
/** Centre to centre (table units) of neighbouring piles: two clear heaps side by side (chips are 0.26 across). */
export const SPLIT_PILE_GAP = 0.9
/** How far the piles are drawn out of the middle toward the winners (all of them together). */
export const SPLIT_PILE_REACH = 0.06

/**
 * Where each winner's pile goes when a pot is cut (offsets from the pot's middle,
 * x/z pairs into `out`), given the direction to each winner (x/z pairs, any length):
 * side by side across the way the chips will go, each on its own winner's side,
 * so no pile has to cross another on its way out. None goes further back than `minZ`
 * (the board's foot is there): it is held in front of it, and the piles move apart sideways instead.
 */
export function getSplitPileOffsets(directions: readonly number[], out: number[], minZ = Number.NEGATIVE_INFINITY) {
  const piles = Math.floor(directions.length / 2)
  out.length = piles * 2
  let meanX = 0
  let meanZ = 0
  for (let index = 0; index < piles; index += 1) {
    const x = directions[index * 2]!
    const z = directions[index * 2 + 1]!
    const length = Math.hypot(x, z) || 1
    meanX += x / length
    meanZ += z / length
  }
  let meanLength = Math.hypot(meanX, meanZ)
  // (Winners straight across from each other: cut across the line between them.)
  if (meanLength < 1e-3) {
    meanX = -(directions[1] ?? 0)
    meanZ = directions[0] ?? 1
    meanLength = Math.hypot(meanX, meanZ) || 1
  }
  meanX /= meanLength
  meanZ /= meanLength
  // Across: perpendicular to the mean direction. A pile's place along it follows its winner's side.
  const acrossX = -meanZ
  const acrossZ = meanX
  const order: number[] = []
  for (let index = 0; index < piles; index += 1) order.push(index)
  const side = (index: number) => {
    const x = directions[index * 2]!
    const z = directions[index * 2 + 1]!
    return (x * acrossX + z * acrossZ) / (Math.hypot(x, z) || 1)
  }
  order.sort((a, b) => side(a) - side(b) || a - b)
  order.forEach((pile, place) => {
    const along = (place - (piles - 1) / 2) * SPLIT_PILE_GAP
    out[pile * 2] = acrossX * along + meanX * SPLIT_PILE_REACH
    out[pile * 2 + 1] = Math.max(minZ, acrossZ * along + meanZ * SPLIT_PILE_REACH)
  })
  if (minZ === Number.NEGATIVE_INFINITY || piles < 2) return out
  // Held back piles have come closer: side by side again, SPLIT_PILE_GAP apart, about the same middle.
  order.sort((a, b) => out[a * 2]! - out[b * 2]! || side(a) - side(b))
  let x = 0
  let middle = 0
  let spreadFrom = 0
  const middleBefore = order.reduce((sum, pile) => sum + out[pile * 2]!, 0) / piles
  order.forEach((pile, place) => {
    if (place > 0) {
      const before = order[place - 1]!
      const dz = out[pile * 2 + 1]! - out[before * 2 + 1]!
      x += Math.max(out[pile * 2]! - spreadFrom, Math.sqrt(Math.max(0, SPLIT_PILE_GAP * SPLIT_PILE_GAP - dz * dz)))
    }
    spreadFrom = out[pile * 2]!
    out[pile * 2] = x
    middle += x / piles
  })
  for (const pile of order) out[pile * 2] = out[pile * 2]! - middle + middleBefore
  return out
}

/**
 * How far through the cut the chips are, `since` seconds after it started:
 * exactly 0 before, exactly 1 from SPLIT_CUT_SECONDS on, a quick shove that the
 * felt drags to a stop in between (no linear slide).
 */
export function getSplitCut(since: number): number {
  if (!(since > 0)) return 0
  const u = since / SPLIT_CUT_SECONDS
  if (u >= 1) return 1
  // Still at both ends; fastest a third of the way in (the hand's shove), then the felt's drag.
  const rest = 1 - u
  return 1 - rest * rest * rest * (1 + 3 * u)
}

/** Which pile chip `index` of the pot goes to, and its place in that pile (0 = bottom of the mound). */
export function getSplitPile(index: number, piles: number, out: { pile: number; rank: number }) {
  const count = Math.max(1, Math.floor(piles))
  out.pile = ((index % count) + count) % count
  out.rank = Math.floor(index / count)
  return out
}
