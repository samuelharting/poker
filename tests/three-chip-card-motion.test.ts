import { describe, expect, it } from 'vitest'
import {
  CHIP_SETTLE_SECONDS,
  MAX_WAGER_CHIPS,
  TABLE_POT_POSITION,
  TABLE_VISUAL_SEATS,
  WAGER_CHIPS_PER_COLUMN,
  createChipPose,
  getFeltHopLift,
  getPotPileLayout,
  FELT_ROUTE_STRIDE,
  getFeltBow,
  getSegmentRectSpan,
  planFeltRoute,
  getTableWagerAnchor,
  getTableWagerStartPoint,
  getWagerChipCount,
  getWagerChipLayout,
  getWagerSplashBounds,
  getWagerSplashLayout,
  hashMotionSeed,
  interpolateWagerArc,
  motionUnit,
  sampleChipNudge,
  sampleChipSlump,
  sampleChipToss,
  type FeltRect,
} from '@/components/three/tableWagerLayout'
import {
  BOARD_TURN_FLIP_END,
  BOARD_TURN_SLIDE_END,
  DEAL_TOUCHDOWN,
  FOLD_LAND_AT,
  FOLD_RELEASE_AT,
  FOLD_STOP_AT,
  createBoardTurnSample,
  createDealtCardSample,
  createFoldTossSample,
  sampleBoardCardTurn,
  sampleDealtCard,
  sampleFoldToss,
} from '@/components/three/dealerDeal'
import { BOARD_CARD_DEPTH, BOARD_CARD_TILT, BOARD_CARD_WIDTH, BOARD_XS, BOARD_Z } from '@/components/three/tableArt'

// The renderer's chip (DesktopPokerRoom3D.tsx).
const RADIUS = 0.13
const HEIGHT = 0.042
const LEVEL = HEIGHT + 0.002
const PITCH = RADIUS * 2 + 0.014

const splash = (count: number, seed: number, mess: number, slump = false) =>
  getWagerSplashLayout(count, { pitch: PITCH, chipRadius: RADIUS, chipHeight: HEIGHT, levelHeight: LEVEL, seed, mess, slump, pushX: -0.4, pushZ: -1 })

const seeds = Array.from({ length: 40 }, (_, index) => hashMotionSeed(`player-${index}:hand-${index * 7}:street-${index % 4}`))

describe('deterministic motion seeds', () => {
  it('hashes a key to the same seed every time and spreads units over 0..1', () => {
    expect(hashMotionSeed('p1:42:raise')).toBe(hashMotionSeed('p1:42:raise'))
    expect(hashMotionSeed('p1:42:raise')).not.toBe(hashMotionSeed('p1:43:raise'))
    const units = seeds.flatMap(seed => [1, 2, 3, 4].map(salt => motionUnit(seed, salt)))
    expect(Math.min(...units)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...units)).toBeLessThan(1)
    const mean = units.reduce((sum, unit) => sum + unit, 0) / units.length
    expect(mean).toBeGreaterThan(0.35)
    expect(mean).toBeLessThan(0.65)
  })
})

describe('bet splash layout', () => {
  it('is the same for the same seed (replays and every client agree)', () => {
    expect(splash(17, seeds[3]!, 0.7)).toEqual(splash(17, seeds[3]!, 0.7))
    expect(splash(17, seeds[3]!, 0.7)).not.toEqual(splash(17, seeds[4]!, 0.7))
  })

  it('never rests a chip outside the betting spot or back toward the player', () => {
    const bounds = getWagerSplashBounds(PITCH, RADIUS)
    for (const seed of seeds) {
      for (const count of [1, 3, 5, 6, 7, 12, 13, 19, 25, MAX_WAGER_CHIPS]) {
        for (const [mess, slump] of [[0, false], [0.5, false], [1, false], [1, true]] as const) {
          const chips = splash(count, seed, mess, slump)
          expect(chips).toHaveLength(count)
          for (const chip of chips) {
            expect(chip.x).toBeGreaterThanOrEqual(bounds.minX - 1e-9)
            expect(chip.x).toBeLessThanOrEqual(bounds.maxX + 1e-9)
            expect(chip.z).toBeGreaterThanOrEqual(bounds.minZ - 1e-9)
            expect(chip.z).toBeLessThanOrEqual(bounds.maxZ + 1e-9)
            // Never sunk into the felt, never higher than a full column.
            expect(chip.y).toBeGreaterThanOrEqual(HEIGHT / 2 - 1e-9)
            expect(chip.y).toBeLessThanOrEqual(HEIGHT / 2 + (WAGER_CHIPS_PER_COLUMN + 1) * LEVEL)
            expect(Number.isFinite(chip.rx + chip.ry + chip.rz)).toBe(true)
          }
        }
      }
    }
    // The spot is exactly the footprint of the old neat five-column all-in: no chip centre
    // rests anywhere a tidy bet's could not (labels, the hand's reach and the neighbours still fit).
    const tidy = getWagerChipLayout(MAX_WAGER_CHIPS, PITCH)
    expect(bounds.maxX).toBeCloseTo(Math.max(...tidy.map(slot => slot.x)), 9)
    expect(bounds.minX).toBeCloseTo(Math.min(...tidy.map(slot => slot.x)), 9)
    expect(bounds.minZ).toBeCloseTo(Math.min(...tidy.map(slot => slot.z)), 9)
    expect(bounds.maxZ).toBeLessThanOrEqual(0.0065)
  }, 30_000)

  it('grounds every toppled chip on the felt or across two columns, and keeps stacked chips in order', () => {
    for (const seed of seeds) {
      const chips = splash(24, seed, 1, true)
      for (const chip of chips) {
        if (!chip.loose) continue
        const lean = Math.acos(Math.cos(chip.rx) * Math.cos(chip.rz))
        if (chip.level === 0) {
          // Flat on the felt, or leaning with its lower rim on it.
          expect(chip.y).toBeCloseTo(RADIUS * Math.sin(lean) + (HEIGHT / 2) * Math.cos(lean), 2)
        } else {
          // Lying across two neighbouring columns, tipped toward the lower one.
          expect(lean).toBeLessThan(0.95)
          expect(chip.y).toBeGreaterThan(HEIGHT)
        }
      }
      const stacked = chips.filter(chip => !chip.loose)
      for (const chip of stacked) expect(chip.y).toBeCloseTo(HEIGHT / 2 + chip.level * LEVEL, 9)
    }
  })

  it('reads bet size: a blind is a few low chips, a shove is a wide messy pile', () => {
    let blindLoose = 0
    let shoveLoose = 0
    for (const seed of seeds) {
      const blind = splash(getWagerChipCount(20, 20), seed, 0.25)
      const shove = splash(getWagerChipCount(2_000, 20), seed, 1, true)
      expect(Math.max(...shove.map(chip => chip.x)) - Math.min(...shove.map(chip => chip.x))).toBeGreaterThan(PITCH)
      blindLoose += blind.filter(chip => chip.loose).length
      shoveLoose += shove.filter(chip => chip.loose).length
    }
    // More chips and more mess means more of them off their columns.
    expect(shoveLoose).toBeGreaterThan(blindLoose * 2)
    expect(shoveLoose / seeds.length).toBeGreaterThanOrEqual(1)
    // A calm small bet still is not a perfect cylinder every time.
    expect(blindLoose).toBeGreaterThan(0)
  })

  it('pushes each chip out in a tidy column (the pose the hand carries) before it slumps', () => {
    const chips = splash(14, seeds[9]!, 0.8)
    const columns = new Set(chips.map(chip => `${chip.neatX.toFixed(4)},${chip.neatZ.toFixed(4)}`))
    expect(columns.size).toBe(Math.ceil(14 / WAGER_CHIPS_PER_COLUMN))
    chips.forEach((chip, index) => expect(chip.neatY).toBeCloseTo(HEIGHT / 2 + (index % WAGER_CHIPS_PER_COLUMN) * LEVEL, 9))
  })
})

describe('pot pile', () => {
  const pile = getPotPileLayout(MAX_WAGER_CHIPS, { chipRadius: RADIUS, chipHeight: HEIGHT, radiusX: 0.56, radiusZ: 0.44, seed: 0x706f7421 })

  it('stays inside the old mound footprint and low on the felt', () => {
    expect(pile).toHaveLength(MAX_WAGER_CHIPS)
    for (const chip of pile) {
      expect((chip.x * chip.x) / (0.56 * 0.56) + (chip.z * chip.z) / (0.44 * 0.44)).toBeLessThanOrEqual(1 + 1e-9)
      expect(chip.y).toBeGreaterThanOrEqual(HEIGHT / 2 - 1e-9)
      // Never taller than the old four-chip centre column plus a leaning chip.
      expect(chip.y).toBeLessThan(0.3)
    }
  })

  it('is a loose pile: chips on the felt, on each other and leaning', () => {
    const onFelt = pile.filter(chip => chip.level === 0).length
    const leaning = pile.filter(chip => Math.abs(chip.rx) + Math.abs(chip.rz) > 0.15).length
    expect(onFelt).toBeGreaterThanOrEqual(6)
    expect(onFelt).toBeLessThan(MAX_WAGER_CHIPS)
    expect(leaning).toBeGreaterThanOrEqual(3)
  })

  it('only ever grows: a smaller pot is the first chips of the bigger one', () => {
    for (const count of [1, 4, 9, 20]) {
      const small = getPotPileLayout(count, { chipRadius: RADIUS, chipHeight: HEIGHT, radiusX: 0.56, radiusZ: 0.44, seed: 0x706f7421 })
      expect(small).toEqual(pile.slice(0, count))
    }
    // A small pot is compact, not three chips scattered over the whole footprint.
    const first = pile.slice(0, 4)
    expect(Math.max(...first.map(chip => Math.hypot(chip.x, chip.z)))).toBeLessThan(0.4)
  })
})

describe('chip samplers', () => {
  const rest = { x: 0.2, y: HEIGHT / 2 + LEVEL, z: -0.1, rx: 0.3, ry: 1.1, rz: -0.2 }
  const toss = (t: number, seed = seeds[1]!) => {
    const pose = createChipPose()
    const done = sampleChipToss(pose, t, 0.4, 1.2, 0.11, 1.5, rest.x, rest.y, rest.z, rest.rx, rest.ry, rest.rz, 0.5, 1, 1, seed)
    return { pose, done }
  }

  it('starts in the hand and ends exactly at rest', () => {
    const start = toss(0).pose
    expect([start.x, start.y, start.z]).toEqual([1.2, 0.11, 1.5])
    const end = toss(0.4 + CHIP_SETTLE_SECONDS)
    expect(end.done).toBe(true)
    expect(end.pose).toEqual(rest)
    expect(toss(5).pose).toEqual(rest)
    expect(toss(0.3).done).toBe(false)
  })

  it('arcs, then bounces low and settles without ever sinking into what it lands on', () => {
    let peak = 0
    let previous = toss(0).pose
    let longestStep = 0
    for (let step = 1; step <= 240; step += 1) {
      const t = (step / 240) * (0.4 + CHIP_SETTLE_SECONDS)
      const { pose } = toss(t)
      peak = Math.max(peak, pose.y)
      if (t > 0.4) {
        expect(pose.y).toBeGreaterThanOrEqual(rest.y - 1e-9)
        expect(pose.y).toBeLessThan(rest.y + 0.08)
      }
      longestStep = Math.max(longestStep, Math.hypot(pose.x - previous.x, pose.y - previous.y, pose.z - previous.z))
      previous = { ...pose }
    }
    expect(peak).toBeGreaterThan(0.45)
    // No teleporting between frames (240 samples over 0.74s).
    expect(longestStep).toBeLessThan(0.05)
  })

  it('gives every client the same throw for the same seed and a different one otherwise', () => {
    expect(toss(0.52).pose).toEqual(toss(0.52).pose)
    expect(toss(0.52, seeds[1]!).pose).not.toEqual(toss(0.52, seeds[2]!).pose)
  })

  it('slumps from the tidy stack to the rest pose', () => {
    const pose = createChipPose()
    sampleChipSlump(pose, 0, 0, 0.2, 0, rest.x, rest.y, rest.z, rest.rx, rest.ry, rest.rz, true, seeds[5]!)
    expect([pose.x, pose.y, pose.z]).toEqual([0, 0.2, 0])
    expect(Math.abs(pose.rx) + Math.abs(pose.rz)).toBe(0)
    sampleChipSlump(pose, -3, 0, 0.2, 0, rest.x, rest.y, rest.z, rest.rx, rest.ry, rest.rz, true, seeds[5]!)
    expect([pose.x, pose.y, pose.z]).toEqual([0, 0.2, 0])
    sampleChipSlump(pose, 1, 0, 0.2, 0, rest.x, rest.y, rest.z, rest.rx, rest.ry, rest.rz, true, seeds[5]!)
    expect(pose).toEqual(rest)
  })

  it('nudges a resting chip exactly from one pose to the other', () => {
    const pose = createChipPose()
    sampleChipNudge(pose, 0, 1, 2, 3, 0.1, 0.2, 0.3, rest.x, rest.y, rest.z, rest.rx, rest.ry, rest.rz)
    expect(pose).toEqual({ x: 1, y: 2, z: 3, rx: 0.1, ry: 0.2, rz: 0.3 })
    sampleChipNudge(pose, 1, 1, 2, 3, 0.1, 0.2, 0.3, rest.x, rest.y, rest.z, rest.rx, rest.ry, rest.rz)
    expect(pose).toEqual(rest)
  })

  it('writes the carry arc into the caller\'s tuple instead of allocating', () => {
    const out: [number, number, number] = [9, 9, 9]
    const start = getTableWagerStartPoint(2)
    const end = getTableWagerAnchor(2)
    expect(interpolateWagerArc(start, end, 0.5, 0.2, out)).toBe(out)
    expect(out).toEqual([...interpolateWagerArc(start, end, 0.5, 0.2)])
    interpolateWagerArc(start, end, 1, 0.2, out)
    expect(out).toEqual([...end])
  })
})

describe('sliding chips and the board', () => {
  // The renderer's keep-out (BOARD_KEEP_OUT): the low-lying board plus room for a chip (less beside the cards and at their near edge, which is on the felt).
  const board: FeltRect = {
    minX: BOARD_XS[0]! - BOARD_CARD_WIDTH / 2 - 0.08,
    maxX: BOARD_XS[4]! + BOARD_CARD_WIDTH / 2 + 0.08,
    minZ: BOARD_Z - (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT) - 0.16,
    maxZ: BOARD_Z + (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT) + 0.02,
  }
  const inside = (x: number, z: number) => x > board.minX && x < board.maxX && z > board.minZ && z < board.maxZ
  const HOP = 0.55

  it('never has a bet or the pot resting inside the board keep-out', () => {
    for (const seat of TABLE_VISUAL_SEATS) {
      const anchor = getTableWagerAnchor(seat)
      expect(inside(anchor[0], anchor[2])).toBe(false)
    }
    expect(inside(TABLE_POT_POSITION[0], TABLE_POT_POSITION[2])).toBe(false)
  })

  it('clears the board cards on every sweep line that crosses them and stays on the felt otherwise', () => {
    let crossing = 0
    let flat = 0
    for (const seat of TABLE_VISUAL_SEATS) {
      const from = getTableWagerAnchor(seat)
      const span: [number, number] = [1, 0]
      const crosses = getSegmentRectSpan(from[0], from[2], TABLE_POT_POSITION[0], TABLE_POT_POSITION[2], board, span)
      if (crosses) crossing += 1
      else flat += 1
      let peak = 0
      for (let step = 0; step <= 400; step += 1) {
        const s = step / 400
        const x = from[0] + (TABLE_POT_POSITION[0] - from[0]) * s
        const z = from[2] + (TABLE_POT_POSITION[2] - from[2]) * s
        const lift = crosses ? getFeltHopLift(s, span[0], span[1], HOP) : 0
        peak = Math.max(peak, lift)
        // Over the board it is at full height (well above the propped cards' tops).
        if (inside(x, z)) expect(lift).toBeCloseTo(HOP, 6)
      }
      if (crosses) {
        expect(span[1]).toBeGreaterThan(span[0])
        expect(getFeltHopLift(0, span[0], span[1], HOP)).toBe(0)
        expect(getFeltHopLift(1, span[0], span[1], HOP)).toBe(0)
      } else {
        expect(peak).toBe(0)
      }
    }
    // The far seats sweep over the board; the hero and the near side do not.
    expect(crossing).toBeGreaterThanOrEqual(1)
    expect(flat).toBeGreaterThanOrEqual(1)
    // The hop is higher than a propped card's top edge.
    expect(HOP).toBeGreaterThan(BOARD_CARD_DEPTH * Math.sin(BOARD_CARD_TILT) + 0.1)
  })

  it('reports no span for a line that misses, and leaves the output alone', () => {
    const span: [number, number] = [1, 0]
    expect(getSegmentRectSpan(-4, 2, 4, 2, board, span)).toBe(false)
    expect(span).toEqual([1, 0])
    expect(getSegmentRectSpan(0, -3, 0, 3, board, span)).toBe(true)
    expect(span[0]).toBeGreaterThan(0)
    expect(span[1]).toBeLessThan(1)
  })
})

describe('the way across the felt', () => {
  const card = (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT)
  const board = { minX: -1.7, maxX: 1.7, minZ: -card - 0.16, maxZ: card + 0.1 }
  const walk = (a: readonly [number, number], b: readonly [number, number], route: number[]) => Array.from({ length: 201 }, (_, step) => {
    const t = step / 200
    return [a[0] + (b[0] - a[0]) * t + route[0]! * getFeltBow(t), a[1] + (b[1] - a[1]) * t + route[1]! * getFeltBow(t)] as const
  })

  it('goes straight, without a hop, over an empty board', () => {
    const route = new Array<number>(FELT_ROUTE_STRIDE).fill(9)
    planFeltRoute(0, -1.63, 0, 0.86, null, [], 2, route)
    expect(route).toEqual([0, 0, 1, 0])
  })

  it('takes a side seat\'s pot round the end of the board, flat on the felt, from anywhere in the pile', () => {
    for (const seat of [-1, 1]) for (const x of [-1.1, -0.4, 0, 0.5, 1.1]) {
      const from = [x, TABLE_POT_POSITION[2]] as const
      const to = [seat * 3.2, -1.5] as const
      const route: number[] = []
      planFeltRoute(from[0], from[1], to[0], to[1], board, [], 2.8, route)
      expect(route[2]).toBeGreaterThan(route[3]!)
      for (const [px, pz] of walk(from, to, route)) {
        expect(px > board.minX + 0.03 && px < board.maxX - 0.03 && pz > board.minZ + 0.03 && pz < board.maxZ - 0.03).toBe(false)
      }
    }
  })

  it('hops the cards when no bow goes round them', () => {
    const route: number[] = []
    planFeltRoute(0, 0.86, 0, -2.5, board, [], 1, route)
    expect(route[0]).toBeCloseTo(0, 9)
    expect(route[3]).toBeGreaterThan(route[2]!)
  })

  it('bends round a stack in between and never out over the rail', () => {
    const stack = [-3.6, -1.6, 0.45]
    const from = [-4, -1.0] as const
    const to = [-2.9, -2.1] as const
    const route: number[] = []
    planFeltRoute(from[0], from[1], to[0], to[1], null, stack, 2, route)
    expect(Math.hypot(route[0]!, route[1]!)).toBeGreaterThan(0)
    for (const [x, z] of walk(from, to, route)) expect(Math.hypot(x - stack[0]!, z - stack[1]!)).toBeGreaterThan(0.42)
    // Toward the middle of the table.
    expect(route[0]! + route[1]!).toBeGreaterThan(0)
  })

  it('keeps a pile on one side of the board when told which', () => {
    const board = { minX: -1.7, maxX: 0.4, minZ: -0.5, maxZ: 0.4 }
    const route: number[] = []
    const side = planFeltRoute(-1.8, -1.2, -0.5, 0.86, board, [], 3.4, route)
    expect(Math.abs(side)).toBe(1)
    for (let x = -1; x <= 1; x += 0.1) {
      const went = planFeltRoute(-1.8, -1.2, x, 0.86, board, [], 3.4, route, 0, side)
      expect([0, side]).toContain(went)
    }
  })

  it('asks for no more room beside a thing than it has where it ends, but still never goes through it', () => {
    const route: number[] = []
    planFeltRoute(-3, 0, 3, 0, null, [3, 0.1, 0.5], 2, route)
    expect(route).toEqual([0, 0, 1, 0])
    // From close beside a stack to the far side of it.
    planFeltRoute(-3.9, -1.3, -2.98, -2.07, null, [-3.5, -1.65, 0.6], 2, route)
    expect(Math.hypot(route[0]!, route[1]!)).toBeGreaterThan(0.4)
  })
})

describe('dealt card motion', () => {
  it('leaves the hand, touches down short and stops exactly square', () => {
    const sample = createDealtCardSample()
    sampleDealtCard(0, 0.3, 1, sample)
    expect(sample.travel).toBe(0)
    expect(sample.height).toBe(1)
    expect(Math.abs(sample.spin)).toBeGreaterThan(Math.PI)
    sampleDealtCard(DEAL_TOUCHDOWN, 0.3, 1, sample)
    expect(sample.height).toBe(0)
    expect(sample.travel).toBeGreaterThan(0.6)
    expect(sample.travel).toBeLessThan(0.95)
    sampleDealtCard(1, 0.3, 1, sample)
    expect(sample).toMatchObject({ travel: 1, height: 0, lift: 0, spin: 0 })
  })

  it('only ever moves forward, low over the felt, slowing through the slide', () => {
    const sample = createDealtCardSample()
    let previous = -1
    let airSpeed = 0
    let lastSlideSpeed = Number.POSITIVE_INFINITY
    for (let step = 0; step <= 200; step += 1) {
      const p = step / 200
      sampleDealtCard(p, 0.71, 1, sample)
      expect(sample.travel).toBeGreaterThanOrEqual(previous)
      expect(sample.lift).toBeLessThan(0.1)
      expect(sample.lift).toBeGreaterThanOrEqual(0)
      const speed = sample.travel - previous
      if (step > 0 && p < DEAL_TOUCHDOWN) airSpeed = Math.max(airSpeed, speed)
      if (p > DEAL_TOUCHDOWN + 0.02) {
        expect(speed).toBeLessThanOrEqual(lastSlideSpeed + 1e-9)
        lastSlideSpeed = speed
      }
      previous = sample.travel
    }
    // Friction: it ends far slower than it flew.
    expect(lastSlideSpeed).toBeLessThan(airSpeed * 0.2)
  })

  it('spins one way or the other by seed, the same on every client', () => {
    const a = sampleDealtCard(0.2, 0.2, 1, createDealtCardSample()).spin
    const b = sampleDealtCard(0.2, 0.8, 1, createDealtCardSample()).spin
    expect(Math.sign(a)).toBe(-Math.sign(b))
    expect(sampleDealtCard(0.2, 0.2, 1, createDealtCardSample()).spin).toBe(a)
  })
})

describe('board card turn', () => {
  it('slides out face down, turns over, rocks and ends exactly at rest', () => {
    const sample = createBoardTurnSample()
    sampleBoardCardTurn(BOARD_TURN_SLIDE_END * 0.5, 0.4, sample)
    expect(sample.turn).toBe(0)
    expect(sample.travel).toBeGreaterThan(0)
    sampleBoardCardTurn(BOARD_TURN_SLIDE_END, 0.4, sample)
    expect(sample.travel).toBe(1)
    expect(sample.turn).toBe(0)
    sampleBoardCardTurn((BOARD_TURN_SLIDE_END + BOARD_TURN_FLIP_END) / 2, 0.4, sample)
    expect(sample.turn).toBeGreaterThan(0.1)
    expect(sample.turn).toBeLessThan(0.6)
    sampleBoardCardTurn((BOARD_TURN_FLIP_END + 1) / 2, 0.4, sample)
    expect(sample.turn).toBe(1)
    expect(sample.rock).toBeGreaterThan(0.01)
    sampleBoardCardTurn(1, 0.4, sample)
    expect(sample).toMatchObject({ travel: 1, height: 0, lift: 0, spin: 0, turn: 1, rock: 0 })
  })

  it('turns monotonically and is still moving as it lands on its prop (the slap)', () => {
    const sample = createBoardTurnSample()
    let previous = 0
    let lastStep = 0
    for (let step = 0; step <= 300; step += 1) {
      const p = BOARD_TURN_SLIDE_END + (step / 300) * (BOARD_TURN_FLIP_END - BOARD_TURN_SLIDE_END)
      sampleBoardCardTurn(Math.min(p, BOARD_TURN_FLIP_END - 1e-9), 0.4, sample)
      expect(sample.turn).toBeGreaterThanOrEqual(previous - 1e-12)
      lastStep = sample.turn - previous
      previous = sample.turn
    }
    expect(previous).toBeGreaterThan(0.99)
    expect(lastStep).toBeGreaterThan(0.002)
  })
})

describe('fold toss', () => {
  it('flies, lands, skids to a stop and is gone by the end of the cue', () => {
    const sample = createFoldTossSample()
    sampleFoldToss(FOLD_RELEASE_AT, 0.3, sample)
    expect(sample).toMatchObject({ flight: 0, skid: 0, spread: 0, fade: 0 })
    sampleFoldToss((FOLD_RELEASE_AT + FOLD_LAND_AT) / 2, 0.3, sample)
    expect(sample.arc).toBeGreaterThan(0.05)
    expect(sample.skid).toBe(0)
    sampleFoldToss(FOLD_LAND_AT, 0.3, sample)
    expect(sample.flight).toBe(1)
    expect(sample.arc).toBeCloseTo(0, 9)
    const yawAtLanding = sample.yaw
    sampleFoldToss(FOLD_STOP_AT, 0.3, sample)
    expect(sample.skid).toBe(1)
    expect(sample.spread).toBe(1)
    expect(Math.abs(sample.yaw)).toBeGreaterThan(Math.abs(yawAtLanding))
    sampleFoldToss(1, 0.3, sample)
    expect(sample.fade).toBe(1)
  })
})
