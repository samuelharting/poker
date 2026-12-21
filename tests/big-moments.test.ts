import { describe, expect, it } from 'vitest'

import {
  MOMENT_CALLOUT_HOLD_MS,
  PAYOUT_FLIGHT_SECONDS,
  PAYOUT_STAGGER_SECONDS,
  RUNOUT_CALLOUT_DELAY_MS,
  RUNOUT_DEAL_SCALE,
  RUNOUT_MAX_SWEAT_MS,
  RUNOUT_MIN_SWEAT_MS,
  RUNOUT_ODDS_SLIDE_MS,
  RUNOUT_REVEAL_MS,
  RUNOUT_REVEAL_REDUCED_MS,
  SERVER_RIVER_HOLD_MS,
  classifyRunoutSwing,
  createRunoutMemory,
  detectCooler,
  detectRareHand,
  getNextRunoutChangeAt,
  getPayoutStream,
  getPresentedBoardCount,
  getPresentedOdds,
  getRunoutSweatMs,
  observeRunout,
} from '@/lib/poker/bigMoments'
import { ALL_IN_RUNOUT_RIVER_MS, ALL_IN_RUNOUT_TURN_MS, ALL_IN_RUNOUT_FLOP_MS } from '@/lib/poker/engine'
import { getShowdownTiming } from '@/lib/poker/showdown'
import {
  BOARD_CARD_DEAL_SECONDS,
  BOARD_TURN_FLIP_END,
  FLOP_FLIP_END,
  FLOP_SPREAD_SECONDS,
  getBoardCardOffsets,
  planBoardDeal,
} from '@/components/three/dealerDeal'
import type { Card, HandOddsSnapshot, HandWinner } from '@/lib/poker/types'

const card = (code: string): Card => {
  const suits = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' } as const
  return { rank: code.slice(0, -1) as Card['rank'], suit: suits[code.slice(-1) as keyof typeof suits] }
}
const cards = (codes: string) => codes.split(' ').map(card)

function odds(boardCount: number, rows: Array<[string, number, number?]>, handNumber = 7): HandOddsSnapshot {
  return {
    mode: 'all_in',
    handNumber,
    boardCount,
    exact: true,
    players: rows.map(([playerId, winPercent, tiePercent = 0]) => ({ playerId, winPercent, tiePercent })),
  }
}

const names = (id: string) => (id === 'me' ? 'You' : id === 'a' ? 'Nova' : id === 'b' ? 'Dan' : 'Player')

/** When a runout street's card is face up with no sweat (ms from its snapshot), as the 3D room deals it. */
function naturalFaceUpMs(slot: 3 | 4, byHand: boolean, scale: number) {
  const offset = getBoardCardOffsets(planBoardDeal([slot], { lead: byHand ? undefined : 0 }))[0]!
  return (offset + BOARD_CARD_DEAL_SECONDS * scale * BOARD_TURN_FLIP_END) * 1000
}

describe('runout pacing budget', () => {
  it('turns the river up, slides the odds and calls the swing before the winner is lit', () => {
    for (const players of [2, 3, 4]) {
      const highlightAfterRiver = SERVER_RIVER_HOLD_MS + getShowdownTiming(players).highlightAtMs
      expect(RUNOUT_REVEAL_MS.river + RUNOUT_ODDS_SLIDE_MS).toBeLessThan(highlightAfterRiver)
      expect(RUNOUT_REVEAL_MS.river + RUNOUT_CALLOUT_DELAY_MS).toBeLessThan(highlightAfterRiver)
    }
    // The server's hold still matches what the budget was written for.
    expect(ALL_IN_RUNOUT_RIVER_MS).toBe(SERVER_RIVER_HOLD_MS)
  })

  it('has every street face up before the next one is dealt', () => {
    expect(RUNOUT_REVEAL_MS.flop + RUNOUT_ODDS_SLIDE_MS * 0.5).toBeLessThan(ALL_IN_RUNOUT_FLOP_MS)
    expect(RUNOUT_REVEAL_MS.turn + RUNOUT_ODDS_SLIDE_MS * 0.5).toBeLessThan(ALL_IN_RUNOUT_TURN_MS)
  })

  it('lands the turn and the river on their beat whether the dealer or the deck deals', () => {
    for (const byHand of [true, false]) {
      for (const [slot, street] of [[3, 'turn'], [4, 'river']] as const) {
        const natural = naturalFaceUpMs(slot, byHand, RUNOUT_DEAL_SCALE[street])
        const sweat = getRunoutSweatMs(street, natural, false)
        expect(sweat).toBeGreaterThanOrEqual(RUNOUT_MIN_SWEAT_MS[street])
        expect(sweat).toBeLessThanOrEqual(RUNOUT_MAX_SWEAT_MS)
        // Face up on the beat (the minimum hold may only ever make it later, never earlier).
        expect(natural + sweat).toBeGreaterThanOrEqual(RUNOUT_REVEAL_MS[street] - 1)
        expect(natural + sweat).toBeLessThanOrEqual(RUNOUT_REVEAL_MS[street] + 1)
      }
    }
  })

  it('reveals the flop pile near its beat (no sweat on the flop)', () => {
    const offset = getBoardCardOffsets(planBoardDeal([0, 1, 2], { flopPile: true }))[0]!
    const faceUp = (offset + FLOP_SPREAD_SECONDS * FLOP_FLIP_END) * 1000
    expect(Math.abs(faceUp - RUNOUT_REVEAL_MS.flop)).toBeLessThan(250)
    expect(getRunoutSweatMs('flop', 100, false)).toBe(0)
  })

  it('never holds a card under reduced motion', () => {
    expect(getRunoutSweatMs('river', 300, true)).toBe(0)
    expect(getRunoutSweatMs('turn', 300, true)).toBe(0)
  })
})

describe('runout presentation clock', () => {
  const runout = (memory: ReturnType<typeof createRunoutMemory> | null, boardCount: number, now: number, handOdds?: HandOddsSnapshot, tabled = true) =>
    observeRunout(memory, { handNumber: 7, boardCount, tabledRunout: tabled, handOdds, runItTwice: false }, now)

  it('holds the board count and the odds until each street is face up', () => {
    let memory = runout(null, 0, 0, odds(0, [['a', 80], ['b', 20]]))
    memory = runout(memory, 3, 1_000, odds(3, [['a', 70], ['b', 30]]))
    expect(getPresentedBoardCount(memory, 3, 1_000, false)).toBe(0)
    expect(getPresentedOdds(memory, 0)?.boardCount).toBe(0)
    expect(getPresentedBoardCount(memory, 3, 1_000 + RUNOUT_REVEAL_MS.flop, false)).toBe(3)
    memory = runout(memory, 4, 4_000, odds(4, [['a', 90], ['b', 10]]))
    memory = runout(memory, 5, 7_000, odds(5, [['a', 0], ['b', 100]]))
    // The river came in but lies face down: the turn odds still show.
    expect(getPresentedBoardCount(memory, 5, 7_000 + 500, false)).toBe(4)
    expect(getPresentedOdds(memory, 4)?.boardCount).toBe(4)
    expect(getPresentedBoardCount(memory, 5, 7_000 + RUNOUT_REVEAL_MS.river, false)).toBe(5)
    expect(getPresentedOdds(memory, 5)?.players.find(row => row.playerId === 'b')?.winPercent).toBe(100)
  })

  it('keeps cards dealt before the all-in as they are', () => {
    // All-in on the turn: the flop and turn were already out.
    let memory = runout(null, 4, 0, odds(4, [['a', 80], ['b', 20]]))
    expect(getPresentedBoardCount(memory, 4, 0, false)).toBe(4)
    memory = runout(memory, 5, 2_000, odds(5, [['a', 100], ['b', 0]]))
    expect(getPresentedBoardCount(memory, 5, 2_100, false)).toBe(4)
  })

  it('does nothing for a hand that never went to a tabled runout', () => {
    let memory = runout(null, 3, 0, undefined, false)
    memory = runout(memory, 4, 100, undefined, false)
    expect(getPresentedBoardCount(memory, 4, 100, false)).toBe(4)
    expect(getNextRunoutChangeAt(memory, 100, false)).toBeNull()
  })

  it('uses the short beat under reduced motion and schedules the next change', () => {
    const memory = runout(runout(null, 0, 0), 3, 1_000)
    expect(getPresentedBoardCount(memory, 3, 1_000 + RUNOUT_REVEAL_REDUCED_MS, true)).toBe(3)
    expect(getNextRunoutChangeAt(memory, 1_000, false)).toBe(1_000 + RUNOUT_REVEAL_MS.flop)
  })

  it('starts over on a new hand and leaves run it twice alone', () => {
    const memory = runout(null, 3, 0)
    const fresh = observeRunout(memory, { handNumber: 8, boardCount: 0, tabledRunout: false, runItTwice: false }, 10)
    expect(fresh.seen).toBe(false)
    const twice = observeRunout(null, { handNumber: 9, boardCount: 3, tabledRunout: true, runItTwice: true }, 10)
    expect(twice.seen).toBe(false)
  })
})

describe('river swing callouts', () => {
  const memoryWith = (snapshots: HandOddsSnapshot[]) => {
    let memory = createRunoutMemory(7)
    for (const snapshot of snapshots) {
      memory = observeRunout(memory, { handNumber: 7, boardCount: snapshot.boardCount, tabledRunout: true, handOdds: snapshot, runItTwice: false }, 0)
    }
    return memory
  }

  it('calls a bad beat when the turn favourite loses on the river', () => {
    const callout = classifyRunoutSwing(memoryWith([
      odds(3, [['a', 70], ['b', 30]]),
      odds(4, [['a', 84], ['b', 16]]),
      odds(5, [['a', 0], ['b', 100]]),
    ]), names)
    expect(callout?.kind).toBe('bad_beat')
    expect(callout?.title).toBe('Bad beat')
    expect(callout?.detail).toBe('Nova was 84% before the river')
    expect(callout?.playerId).toBe('a')
  })

  it('calls runner runner when the winner needed both cards', () => {
    const callout = classifyRunoutSwing(memoryWith([
      odds(3, [['me', 4], ['b', 96]]),
      odds(4, [['me', 18], ['b', 82]]),
      odds(5, [['me', 100], ['b', 0]]),
    ]), names)
    expect(callout?.kind).toBe('runner_runner')
    expect(callout?.detail).toBe('You were 4% on the flop')
  })

  it('calls a blank turn then a river out a bad beat, not runner runner', () => {
    const callout = classifyRunoutSwing(memoryWith([
      odds(3, [['me', 8], ['b', 92]]),
      odds(4, [['me', 5], ['b', 95]]),
      odds(5, [['me', 100], ['b', 0]]),
    ]), names)
    expect(callout?.kind).toBe('bad_beat')
  })

  it('stays quiet for the favourite winning, a flip, a tie or no river odds', () => {
    expect(classifyRunoutSwing(memoryWith([odds(4, [['a', 84], ['b', 16]]), odds(5, [['a', 100], ['b', 0]])]), names)).toBeNull()
    expect(classifyRunoutSwing(memoryWith([odds(4, [['a', 60], ['b', 40]]), odds(5, [['a', 0], ['b', 100]])]), names)).toBeNull()
    expect(classifyRunoutSwing(memoryWith([odds(4, [['a', 84], ['b', 16]]), odds(5, [['a', 0, 100], ['b', 0, 100]])]), names)).toBeNull()
    expect(classifyRunoutSwing(memoryWith([odds(4, [['a', 84], ['b', 16]])]), names)).toBeNull()
  })

  it('holds a callout for a readable beat', () => {
    expect(MOMENT_CALLOUT_HOLD_MS).toBeGreaterThanOrEqual(2_000)
  })
})

describe('cooler', () => {
  const winner = (playerId: string): HandWinner => ({ playerId, amount: 400 })

  it('names a flush that ran into a full house', () => {
    const callout = detectCooler(3, [winner('a')], [
      { playerId: 'a', holeCards: cards('Kh Kd') },
      { playerId: 'b', holeCards: cards('Ah 2h') },
    ], cards('Kc 9h 9d 5h 3h'))
    expect(callout?.kind).toBe('cooler')
    expect(callout?.detail).toBe('Full house over flush')
  })

  it('stays quiet for small hands, splits and the board playing', () => {
    expect(detectCooler(3, [winner('a')], [
      { playerId: 'a', holeCards: cards('Kh Kd') },
      { playerId: 'b', holeCards: cards('Qh Qd') },
    ], cards('2c 7h 9d 5s 3h'))).toBeNull()
    expect(detectCooler(3, [winner('a'), winner('b')], [
      { playerId: 'a', holeCards: cards('Kh Kd') },
      { playerId: 'b', holeCards: cards('Ah 2h') },
    ], cards('Kc 9h 9d 5h 3h'))).toBeNull()
  })
})

describe('rare hands', () => {
  it('finds quads, a straight flush and a royal flush made with a hole card', () => {
    const quads = detectRareHand(1, [{ playerId: 'a', amount: 10, winningCards: cards('9s 9h 9d 9c Ah') }], cards('9d 9c Ah 4s 2d'), names)
    expect(quads?.kind).toBe('four_of_a_kind')
    expect(quads?.title).toBe('Four of a kind')
    expect(quads?.detail).toBe('Nova')
    expect(quads?.cards).toHaveLength(5)
    const straightFlush = detectRareHand(1, [{ playerId: 'me', amount: 10, winningCards: cards('9h 8h 7h 6h 5h') }], cards('7h 6h 5h Kd 2c'), names)
    expect(straightFlush?.title).toBe('Straight flush')
    const royal = detectRareHand(1, [{ playerId: 'b', amount: 10, winningCards: cards('Ah Kh Qh Jh Th') }], cards('Qh Jh Th 2d 3c'), names)
    expect(royal?.kind).toBe('royal_flush')
    expect(royal?.title).toBe('Royal flush')
  })

  it('skips a rare hand the board plays for everyone, and everyday hands', () => {
    expect(detectRareHand(1, [{ playerId: 'a', amount: 10, winningCards: cards('9s 9h 9d 9c Ah') }], cards('9s 9h 9d 9c 2d'), names)).toBeNull()
    expect(detectRareHand(1, [{ playerId: 'a', amount: 10, winningCards: cards('Ah Kh Qh Jh Th') }], cards('Ah Kh Qh Jh Th'), names)).toBeNull()
    expect(detectRareHand(1, [{ playerId: 'a', amount: 10, winningCards: cards('Ks Kh Kd 2c 2d') }], cards('Kd 2c 2d 7h 8s'), names)).toBeNull()
    expect(detectRareHand(1, [{ playerId: 'a', amount: 10 }], cards('Kd 2c 2d 7h 8s'), names)).toBeNull()
  })
})

describe('payout stream', () => {
  it('keeps the everyday payout as it was', () => {
    const stream = getPayoutStream(400, 20, false)
    expect(stream.staggerSeconds).toBe(PAYOUT_STAGGER_SECONDS)
    expect(stream.flightSeconds).toBe(PAYOUT_FLIGHT_SECONDS)
    expect(stream.big).toBe(false)
  })

  it('streams a big pot over longer, growing with the pot but capped', () => {
    const fifty = getPayoutStream(1_000, 20, true)
    const monster = getPayoutStream(100_000, 20, true)
    expect(fifty.staggerSeconds).toBeGreaterThan(PAYOUT_STAGGER_SECONDS * 2)
    expect(monster.staggerSeconds).toBeGreaterThan(fifty.staggerSeconds)
    expect(monster.staggerSeconds + monster.flightSeconds).toBeLessThanOrEqual(2.1)
    expect(monster.countMs).toBe(Math.round((monster.staggerSeconds + monster.flightSeconds) * 1000))
  })
})

describe('run it twice river sweat', () => {
  it('turns each run\'s river well before that run is called', async () => {
    const { RIT_RIVER_SWEAT_SECONDS } = await import('@/components/three/bigMoments3D')
    const { BOARD_DEAL_SECONDS } = await import('@/components/three/cardMeshes')
    const { BOARD_TURN_FLIP_END } = await import('@/components/three/dealerDeal')
    const { RUN_IT_TWICE_RIVER_HOLD_MS } = await import('@/lib/poker/showdown')
    // runItTwice3D launches a card 70% of a deal early; the river is dealt 1.18x slower, then sweats.
    const launch = -BOARD_DEAL_SECONDS * 0.7
    const faceUp = launch + BOARD_DEAL_SECONDS * RUNOUT_DEAL_SCALE.turn * BOARD_TURN_FLIP_END + RIT_RIVER_SWEAT_SECONDS
    expect(faceUp * 1000).toBeGreaterThan(300)
    expect(faceUp * 1000).toBeLessThan(RUN_IT_TWICE_RIVER_HOLD_MS - 600)
  })
})
