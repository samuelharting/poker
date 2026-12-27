import { getTurnedCardLift } from '@/components/three/cardMeshes'
import { getSlapBend, getTurnBend } from '@/components/three/dealerDeal'
import { describe, expect, it } from 'vitest'
import {
  BOARD_CARD_DEAL_SECONDS,
  createFlopSpreadSample,
  createShowdownFlipSample,
  DEAL_BOARD_LEAD_SECONDS,
  expApproach,
  FLOP_FLIP_END,
  FLOP_PILE_LAND,
  FLOP_SPREAD_SECONDS,
  FLOP_SPREAD_START,
  buildBoardDealSchedule,
  findDealCard,
  getBoardCardOffsets,
  getBurnOffsets,
  getWinnerLift,
  isWholeFlop,
  planBoardDeal,
  sampleFlopSpread,
  sampleShowdownFlip,
  SHOWDOWN_FLIP_LIFT,
  SHOWDOWN_FLIP_SECONDS,
  springStep,
  WINNER_LIFT,
  WINNER_LIFT_SECONDS,
  WINNER_LIFT_STAGGER_SECONDS,
} from '@/components/three/dealerDeal'
import { getSplitCut, getSplitPile, getSplitPileOffsets, SPLIT_CUT_SECONDS, SPLIT_DIVIDE_SECONDS, SPLIT_PILE_GAP } from '@/components/three/tableWagerLayout'

/** Largest change of `f` between consecutive frames of `seconds` at `fps` (f takes 0..1 progress). */
function maxStep(f: (u: number) => number, seconds: number, fps: number) {
  const frames = Math.ceil(seconds * fps)
  let worst = 0
  let last = f(0)
  for (let frame = 1; frame <= frames + 2; frame += 1) {
    const value = f(Math.min(1.2, frame / (seconds * fps)))
    worst = Math.max(worst, Math.abs(value - last))
    last = value
  }
  return worst
}

describe('springStep', () => {
  it('is exactly 0 before it starts and exactly 1 from its end on', () => {
    expect(springStep(-0.5)).toBe(0)
    expect(springStep(0)).toBe(0)
    expect(springStep(1)).toBe(1)
    expect(springStep(3)).toBe(1)
    expect(springStep(Number.NaN)).toBe(0)
  })

  it('overshoots once, by a tasteful amount for its damping, and settles', () => {
    let peak = 0
    for (let u = 0; u <= 1; u += 0.001) peak = Math.max(peak, springStep(u, 0.6, 11))
    expect(peak).toBeGreaterThan(1.03)
    expect(peak).toBeLessThan(1.13)
    // Heavier damping overshoots less.
    let calm = 0
    for (let u = 0; u <= 1; u += 0.001) calm = Math.max(calm, springStep(u, 0.85, 11))
    expect(calm).toBeLessThan(peak)
    expect(Math.abs(springStep(0.95, 0.6, 11) - 1)).toBeLessThan(0.01)
  })

  it('never jumps between frames at 30 or 60 fps over a half-second spring', () => {
    // (A quick spring covers at most a fifth of its way in one 60 fps frame.)
    expect(maxStep(u => springStep(u), 0.5, 60)).toBeLessThan(0.2)
    expect(maxStep(u => springStep(u), 0.5, 30)).toBeLessThan(0.4)
  })
})

describe('expApproach', () => {
  it('closes the same gap in the same time whatever the frame rate', () => {
    const run = (fps: number) => {
      let value = 1
      for (let frame = 0; frame < fps; frame += 1) value = expApproach(value, 0.55, 7.7, 1 / fps)
      return value
    }
    expect(run(30)).toBeCloseTo(run(60), 10)
    expect(run(144)).toBeCloseTo(run(60), 10)
    expect(expApproach(1, 0.55, 7.7, 1)).toBeCloseTo(run(60), 10)
    // No time, no change.
    expect(expApproach(0.8, 0.2, 7.7, 0)).toBe(0.8)
  })
})

describe('flop dealt as one pile, turned and spread', () => {
  const sample = createFlopSpreadSample()
  const at = (progress: number, index: number, seed = 0.37) => ({ ...sampleFlopSpread(progress, index, seed, sample) })

  it('ends exactly at rest for every card', () => {
    for (const index of [0, 1, 2]) {
      expect(at(1, index)).toMatchObject({ travel: 1, height: 0, lift: 0, spin: 0, turn: 1, rock: 0, spread: 1, lean: 1, stacked: 0 })
      expect(at(4, index)).toEqual(at(1, index))
    }
  })

  it('moves the three cards as one pile until it is spread (same seed: same flight, same turn)', () => {
    for (let p = 0; p < FLOP_SPREAD_START; p += 0.01) {
      const [a, b, c] = [at(p, 0), at(p, 1), at(p, 2)]
      for (const key of ['travel', 'height', 'lift', 'spin', 'turn'] as const) {
        expect(b[key]).toBeCloseTo(a[key], 12)
        expect(c[key]).toBeCloseTo(a[key], 12)
      }
      expect(b.spread).toBe(0)
      expect(c.spread).toBe(0)
      expect(a.lean).toBe(0)
    }
  })

  it('is face down while it slides and face up before it is spread', () => {
    expect(at(FLOP_PILE_LAND * 0.9, 1).turn).toBe(0)
    expect(at(FLOP_FLIP_END, 1).turn).toBe(1)
    let last = 0
    for (let p = 0; p <= 1; p += 0.005) {
      const turn = at(p, 2).turn
      expect(turn).toBeGreaterThanOrEqual(last - 1e-12)
      last = turn
    }
  })

  it('spreads left to right: the top card runs furthest, the middle card never passes it', () => {
    for (let p = FLOP_SPREAD_START; p <= 1; p += 0.005) {
      const middle = at(p, 1).spread * 1
      const top = at(p, 2).spread * 2
      expect(top).toBeGreaterThanOrEqual(middle - 1e-9)
    }
  })

  it('only leans a card back once it lies clear of its neighbours (cards are 0.88 of a spot wide)', () => {
    for (let p = 0; p <= 1; p += 0.002) {
      const s1 = at(p, 1).spread
      const s2 = at(p, 2).spread * 2
      if (at(p, 0).lean > 0) expect(s1).toBeGreaterThan(0.88)
      if (at(p, 1).lean > 0) {
        expect(s1).toBeGreaterThan(0.88)
        expect(s2 - s1).toBeGreaterThan(0.88)
      }
      if (at(p, 2).lean > 0) expect(s2 - s1).toBeGreaterThan(0.88)
    }
  })

  it('drops off the pile only as it leaves it, and its lean settles on a small spring', () => {
    let lastStacked = 1
    let peakLean = 0
    for (let p = 0; p <= 1; p += 0.002) {
      const s = at(p, 2)
      expect(s.stacked).toBeLessThanOrEqual(lastStacked + 1e-12)
      lastStacked = s.stacked
      peakLean = Math.max(peakLean, s.lean)
      expect(s.lift).toBeGreaterThanOrEqual(0)
    }
    expect(peakLean).toBeGreaterThan(1)
    expect(peakLean).toBeLessThan(1.15)
  })

  it('has no pops at 30 or 60 fps', () => {
    for (const index of [0, 1, 2]) {
      for (const key of ['travel', 'turn', 'spread', 'lean', 'stacked'] as const) {
        const step60 = maxStep(u => sampleFlopSpread(u, index, 0.61, sample)[key], FLOP_SPREAD_SECONDS, 60)
        const step30 = maxStep(u => sampleFlopSpread(u, index, 0.61, sample)[key], FLOP_SPREAD_SECONDS, 30)
        // (The lean is a card dropping back onto its prop, a quicker fall than the rest; `stacked`
        // scales a gap of a few millimetres, so its pace is never seen.)
        const limit = key === 'lean' || key === 'stacked' ? 0.2 : 0.13
        expect(step60).toBeLessThan(limit)
        expect(step30).toBeLessThan(limit * 2)
      }
    }
  })

  it('is the same on every client for the same seed', () => {
    expect(at(0.1, 2, 0.81)).toEqual(at(0.1, 2, 0.81))
    expect(at(0.1, 2, 0.81).spin).not.toBe(at(0.1, 2, 0.12).spin)
  })
})

describe('board plan with the flop as one pile', () => {
  it('releases the whole flop at one moment, after its burn', () => {
    const plan = planBoardDeal([0, 1, 2], { flopPile: true })
    expect(plan.map(entry => entry.kind)).toEqual(['burn', 'flop', 'flop', 'flop'])
    const offsets = getBoardCardOffsets(plan)
    expect(offsets[0]).toBe(offsets[1])
    expect(offsets[1]).toBe(offsets[2])
    expect(offsets[0]!).toBeGreaterThan(plan[0]!.offset)
    expect(getBurnOffsets(plan)).toEqual([plan[0]!.offset])
  })

  it('pitches the pile with one stroke of the dealer\'s hand (no jump between strokes of the same moment)', () => {
    const targets = [0, 1, 2, 3, 4].map(slot => [slot - 2, 0.45, 0] as [number, number, number])
    const schedule = buildBoardDealSchedule(10, planBoardDeal([0, 1, 2, 3, 4], { flopPile: true }), targets)
    expect(schedule.cards.map(card => card.kind)).toEqual(['burn', 'flop', 'burn', 'turn', 'burn', 'river'])
    expect(findDealCard(schedule, 'board', 0, 0, 0)).toBe(1)
    expect(findDealCard(schedule, 'board', 1, 0, 0)).toBe(-1)
    // Dealt card by card, every card keeps its own stroke.
    expect(buildBoardDealSchedule(10, planBoardDeal([0, 1, 2]), targets).cards).toHaveLength(4)
  })

  it('leaves the plan as it was without the option, or without a whole flop', () => {
    expect(planBoardDeal([0, 1, 2])).toEqual(planBoardDeal([0, 1, 2], {}))
    expect(planBoardDeal([3], { flopPile: true })).toEqual(planBoardDeal([3]))
    expect(isWholeFlop([0, 1, 2])).toBe(true)
    expect(isWholeFlop([3])).toBe(false)
  })

  it('gives the turn and river of a runout time after the spread, and starts at once with no lead', () => {
    const pile = planBoardDeal([0, 1, 2, 3, 4], { flopPile: true, lead: 0 })
    const flopAt = getBoardCardOffsets(pile)[0]!
    const turnAt = getBoardCardOffsets(pile)[3]!
    expect(pile[0]!.offset).toBe(0)
    expect(turnAt - flopAt).toBeGreaterThan(FLOP_SPREAD_SECONDS + 0.2)
    // ...as long after the spread as the old turn came after the third single flop card had landed.
    const old = getBoardCardOffsets(planBoardDeal([0, 1, 2, 3, 4], { lead: 0 }))
    expect(turnAt - (flopAt + FLOP_SPREAD_SECONDS)).toBeCloseTo(old[3]! - (old[2]! + BOARD_CARD_DEAL_SECONDS), 9)
    expect(getBurnOffsets(pile)).toHaveLength(3)
    const spread = planBoardDeal([0, 1, 2, 3, 4])
    expect(spread[0]!.offset).toBe(DEAL_BOARD_LEAD_SECONDS)
    // The flop on its own still takes about as long as three single cards did.
    expect(FLOP_SPREAD_SECONDS).toBeGreaterThan(BOARD_CARD_DEAL_SECONDS)
    expect(FLOP_SPREAD_SECONDS).toBeLessThan(2)
  })
})

describe('showdown flip', () => {
  const out = createShowdownFlipSample()

  it('starts as it lay and ends turned over, exactly at rest', () => {
    expect(sampleShowdownFlip(0, out)).toMatchObject({ turn: 0, lift: 0, bend: 0 })
    expect(sampleShowdownFlip(1, out)).toMatchObject({ turn: 1, lift: 0, bend: 0 })
    expect(sampleShowdownFlip(2, out)).toMatchObject({ turn: 1, lift: 0, bend: 0 })
  })

  it('lifts while it turns, never sinks, and bounces once on landing', () => {
    let peak = 0
    let last = 0
    let landed = false
    let bounced = false
    for (let t = 0; t <= 1; t += 0.005) {
      const s = sampleShowdownFlip(t, out)
      expect(s.lift).toBeGreaterThanOrEqual(0)
      expect(s.turn).toBeGreaterThanOrEqual(last - 1e-12)
      last = s.turn
      peak = Math.max(peak, s.lift)
      if (s.turn > 0.99 && s.lift < 0.002) landed = true
      if (landed && s.lift > 0.004) bounced = true
    }
    expect(peak).toBeCloseTo(SHOWDOWN_FLIP_LIFT, 3)
    expect(bounced).toBe(true)
  })

  it('has no pops at 30 or 60 fps', () => {
    expect(maxStep(u => sampleShowdownFlip(u, out).turn, SHOWDOWN_FLIP_SECONDS, 60)).toBeLessThan(0.16)
    expect(maxStep(u => sampleShowdownFlip(u, out).turn, SHOWDOWN_FLIP_SECONDS, 30)).toBeLessThan(0.32)
    expect(maxStep(u => sampleShowdownFlip(u, out).lift, SHOWDOWN_FLIP_SECONDS, 60)).toBeLessThan(0.015)
  })
})

describe('winning board cards', () => {
  it('rise a hair on a soft spring, one after another, and stay up', () => {
    expect(getWinnerLift(0, 0)).toBe(0)
    expect(getWinnerLift(WINNER_LIFT_STAGGER_SECONDS * 2 - 0.001, 2)).toBe(0)
    expect(getWinnerLift(WINNER_LIFT_SECONDS, 0)).toBe(WINNER_LIFT)
    expect(getWinnerLift(10, 4)).toBe(WINNER_LIFT)
    let peak = 0
    for (let t = 0; t < 1.5; t += 0.005) peak = Math.max(peak, getWinnerLift(t, 0))
    expect(peak).toBeLessThan(WINNER_LIFT * 1.2)
    // A hair: a few centimetres at table scale, not a jump.
    expect(WINNER_LIFT).toBeLessThan(0.05)
  })
})

describe('split pot cut', () => {
  it('is still at both ends and exact outside the cut', () => {
    expect(getSplitCut(Number.NEGATIVE_INFINITY)).toBe(0)
    expect(getSplitCut(0)).toBe(0)
    expect(getSplitCut(SPLIT_CUT_SECONDS)).toBe(1)
    expect(getSplitCut(5)).toBe(1)
    // Nearly no movement in the first and last frames.
    expect(getSplitCut(1 / 60)).toBeLessThan(0.03)
    expect(1 - getSplitCut(SPLIT_CUT_SECONDS - 1 / 60)).toBeLessThan(0.01)
  })

  it('only ever moves forward, quickest early (a shove the felt drags to a stop)', () => {
    let last = 0
    let fastestAt = 0
    let fastest = 0
    for (let t = 0; t <= SPLIT_CUT_SECONDS + 0.05; t += 1 / 240) {
      const v = getSplitCut(t)
      expect(v).toBeGreaterThanOrEqual(last)
      if (v - last > fastest) { fastest = v - last; fastestAt = t }
      last = v
    }
    expect(fastestAt).toBeLessThan(SPLIT_CUT_SECONDS / 2)
    expect(maxStep(u => getSplitCut(u * SPLIT_CUT_SECONDS), SPLIT_CUT_SECONDS, 60)).toBeLessThan(0.1)
    expect(maxStep(u => getSplitCut(u * SPLIT_CUT_SECONDS), SPLIT_CUT_SECONDS, 30)).toBeLessThan(0.2)
    // The piles sit a beat before they go.
    expect(SPLIT_DIVIDE_SECONDS - SPLIT_CUT_SECONDS).toBeGreaterThan(0.2)
  })

  it('deals the chips out to the piles in turn, each pile a compact mound from the bottom', () => {
    const out = { pile: 0, rank: 0 }
    const seen = [0, 1, 2, 3, 4, 5, 6].map(index => ({ ...getSplitPile(index, 2, out) }))
    expect(seen.map(entry => entry.pile)).toEqual([0, 1, 0, 1, 0, 1, 0])
    expect(seen.map(entry => entry.rank)).toEqual([0, 0, 1, 1, 2, 2, 3])
    expect(getSplitPile(5, 3, out)).toEqual({ pile: 2, rank: 1 })
    expect(getSplitPile(3, 0, out)).toEqual({ pile: 0, rank: 3 })
  })

  it('holds every pile in front of the board, still a clear gap apart and in its winners\' order', () => {
    const out: number[] = []
    for (const directions of [[-4, -0.9, -0.6, -3.7], [4, -0.9, 0.6, -3.7], [-4, -0.9, 0, -4, 4, -0.9], [0, -4, 0.1, 2]]) {
      getSplitPileOffsets(directions, out, -0.06)
      for (let pile = 0; pile < out.length / 2; pile += 1) {
        expect(out[pile * 2 + 1]).toBeGreaterThanOrEqual(-0.06)
        for (let other = 0; other < pile; other += 1) {
          expect(Math.hypot(out[pile * 2]! - out[other * 2]!, out[pile * 2 + 1]! - out[other * 2 + 1]!)).toBeGreaterThan(SPLIT_PILE_GAP - 1e-6)
        }
      }
    }
    getSplitPileOffsets([-4, -0.9, -0.6, -3.7], out, -0.06)
    expect(out[0]).toBeLessThan(out[2]!)
  })

  it('lays the piles side by side across the way out, each on its own winner\'s side', () => {
    // Winners up-left and up-right of the pot (z negative is away).
    const out: number[] = []
    getSplitPileOffsets([-1, -1, 1, -1.2], out)
    expect(out).toHaveLength(4)
    expect(out[0]!).toBeLessThan(0)
    expect(out[2]!).toBeGreaterThan(0)
    expect(Math.hypot(out[2]! - out[0]!, out[3]! - out[1]!)).toBeCloseTo(SPLIT_PILE_GAP, 9)
    // Listed the other way round, each pile still goes to its own side.
    getSplitPileOffsets([1, -1.2, -1, -1], out)
    expect(out[0]!).toBeGreaterThan(0)
    expect(out[2]!).toBeLessThan(0)
    // Straight across from each other: still two separate piles.
    getSplitPileOffsets([1, 0, -1, 0], out)
    expect(Math.hypot(out[2]! - out[0]!, out[3]! - out[1]!)).toBeCloseTo(SPLIT_PILE_GAP, 9)
    // Three ways: evenly spaced.
    getSplitPileOffsets([-1, -1, 0, -1, 1, -1], out)
    expect(out[0]!).toBeLessThan(out[2]!)
    expect(out[2]!).toBeLessThan(out[4]!)
  })
})

describe('paper cards', () => {
  it('never lets a bowed, turning card cut the felt', () => {
    for (let flip = 0; flip <= Math.PI; flip += 0.05) {
      for (let across = -0.2; across <= 0.2; across += 0.04) {
        const lift = getTurnedCardLift(flip, across)
        let lowest = Infinity
        for (let u = -1; u <= 1.0001; u += 0.05) lowest = Math.min(lowest, lift + u * 0.5 * Math.sin(flip) + across * u * u * Math.cos(flip))
        expect(lowest).toBeGreaterThan(-1e-3)
        expect(lift).toBeLessThan(0.75)
      }
    }
  })

  it('is bowed through a turn and dead flat before and after it', () => {
    expect(getTurnBend(0)).toBe(0)
    expect(getTurnBend(1)).toBe(0)
    expect(getTurnBend(0.35)).toBeLessThan(-0.12)
    expect(getSlapBend(1)).toBe(0)
  })
})
