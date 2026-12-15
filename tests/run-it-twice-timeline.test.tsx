import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  RunItTwiceBoards,
  getRunItTwiceOdds,
  getRunItTwicePayingWinnerIds,
  getRunItTwicePendingWinnings,
} from '@/components/table/RunItTwice'
import {
  RUN_IT_TWICE_RIVER_HOLD_MS,
  RUN_IT_TWICE_SUMMARY_HOLD_MS,
  RUN_IT_TWICE_TURN_HOLD_MS,
  SHOWDOWN_AUTO_START_BUFFER_MS,
  getRunItTwiceProgress,
  getRunItTwiceTimeline,
  getShowdownMinimumDurationMs,
  getShowdownPresentation,
  getShowdownTiming,
} from '@/lib/poker/showdown'
import type { Card, RunItTwiceState, SeatPlayer } from '@/lib/poker/types'

const SUIT: Record<string, Card['suit']> = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' }
const cards = (...keys: string[]): Card[] => keys.map(key => ({ rank: key[0] as Card['rank'], suit: SUIT[key[1]!]! }))

function seat(id: string, nickname: string, seatIndex: number, hole: string[]): SeatPlayer {
  return {
    id, nickname, seatIndex, stack: 0, bet: 0, status: 'all_in', isDealer: false, isSB: false, isBB: false,
    hasCards: true, holeCards: cards(...hole), showCards: 'both', isConnected: true,
  } as unknown as SeatPlayer
}

const players = [seat('a', 'Alice', 0, ['As', 'Ah']), seat('b', 'Bob', 1, ['Ks', 'Kh'])]

function accepted(overrides: Partial<RunItTwiceState> = {}): RunItTwiceState {
  return {
    status: 'accepted',
    eligiblePlayerIds: ['a', 'b'],
    votes: { a: 'yes', b: 'yes' },
    sharedCardCount: 3,
    boards: [
      { cards: cards('2c', '7d', '9s', 'Jc', '3h'), winners: [{ playerId: 'a', amount: 500, handDescription: 'Pair of Aces', winningCards: cards('As', 'Ah', 'Jc', '9s', '7d') }] },
      { cards: cards('2c', '7d', '9s', 'Kd', '4h'), winners: [{ playerId: 'b', amount: 500, handDescription: 'Three of a Kind, Kings', winningCards: cards('Ks', 'Kh', 'Kd', '9s', '7d') }] },
    ],
    ...overrides,
  }
}

/** Face-up card keys in a markup string, in order. */
function faces(markup: string): string[] {
  return Array.from(markup.matchAll(/aria-label="(\w+) of (\w+)"/g)).map(match => `${match[1]} of ${match[2]}`)
}

describe('run it twice timeline (one clock for every screen and the server)', () => {
  it('deals each run street by street with the river held longer, run 2 only after run 1 is called', () => {
    for (const shared of [0, 3, 4]) {
      const timeline = getRunItTwiceTimeline(shared)
      for (const run of [0, 1] as const) {
        const at = timeline.cardAtMs[run]
        for (let index = 0; index < shared; index += 1) expect(at[index]).toBe(0)
        for (let index = Math.max(shared, 1); index < 5; index += 1) expect(at[index]!).toBeGreaterThanOrEqual(at[index - 1]!)
        expect(timeline.runResultAtMs[run] - at[4]!).toBe(RUN_IT_TWICE_RIVER_HOLD_MS)
      }
      expect(RUN_IT_TWICE_RIVER_HOLD_MS).toBeGreaterThan(RUN_IT_TWICE_TURN_HOLD_MS)
      // Nothing of run 2 lands before run 1's winner has been called out.
      expect(Math.min(...timeline.cardAtMs[1].slice(shared))).toBeGreaterThan(timeline.runResultAtMs[0])
      expect(timeline.summaryAtMs).toBeGreaterThan(timeline.runResultAtMs[1])
      expect(timeline.completeAtMs - timeline.summaryAtMs).toBe(RUN_IT_TWICE_SUMMARY_HOLD_MS)
      expect(timeline.beats.map(beat => beat.kind).at(-1)).toBe('done')
    }
  })

  it('keeps the whole show short: about 9 to 13 s from accept to the next deal', () => {
    for (const shared of [0, 3, 4]) {
      const total = getShowdownMinimumDurationMs(2, { runItTwiceSharedCardCount: shared })
      expect(total).toBe(getRunItTwiceTimeline(shared).completeAtMs + SHOWDOWN_AUTO_START_BUFFER_MS)
      expect(total).toBeGreaterThanOrEqual(8_000)
      expect(total).toBeLessThanOrEqual(13_500)
    }
  })

  it('maps elapsed time to what is on screen, the same for a reloaded client', () => {
    const timeline = getRunItTwiceTimeline(3)
    const start = getRunItTwiceProgress(timeline, 0)
    expect(start.beat.kind).toBe('intro')
    expect(start.visibleCardCounts).toEqual([3, 3])
    const turn1 = getRunItTwiceProgress(timeline, timeline.cardAtMs[0][3]!)
    expect(turn1.visibleCardCounts).toEqual([4, 3])
    expect(turn1.beat).toMatchObject({ kind: 'street', run: 0, street: 'turn' })
    const result1 = getRunItTwiceProgress(timeline, timeline.runResultAtMs[0] + 10)
    expect(result1.runDecided).toEqual([true, false])
    expect(result1.visibleCardCounts).toEqual([5, 3])
    const river2 = getRunItTwiceProgress(timeline, timeline.cardAtMs[1][4]! + 5)
    expect(river2.visibleCardCounts).toEqual([5, 5])
    expect(river2.runDecided).toEqual([true, false])
    const summary = getRunItTwiceProgress(timeline, timeline.summaryAtMs)
    expect(summary.summary).toBe(true)
    expect(summary.complete).toBe(false)
    expect(getRunItTwiceProgress(timeline, timeline.completeAtMs).complete).toBe(true)
    // Pure: the same elapsed time always gives the same picture.
    expect(getRunItTwiceProgress(timeline, 5_123)).toEqual(getRunItTwiceProgress(timeline, 5_123))
  })

  it('drives the shared showdown stages: payout is the summary, the clock wakes at every card', () => {
    const timeline = getRunItTwiceTimeline(4)
    const timing = getShowdownTiming(2, { runItTwiceSharedCardCount: 4 })
    expect(timing.highlightAtMs).toBe(timeline.runResultAtMs[1])
    expect(timing.payoutAtMs).toBe(timeline.summaryAtMs)
    expect(timing.completeAtMs).toBe(timeline.completeAtMs)
    const presentation = getShowdownPresentation({
      phase: 'between_hands', round: 'showdown', winners: [{}], showdownAt: 1_000, serverNow: 1_000 + timeline.runResultAtMs[0] + 1,
      participantIds: ['a', 'b'], runItTwiceSharedCardCount: 4,
    })
    expect(presentation.runItTwice?.runDecided).toEqual([true, false])
    expect(presentation.payoutStarted).toBe(false)
    expect(presentation.nextTransitionAtMs).toBe(timeline.beats.find(beat => beat.kind === 'lead')!.atMs)
  })
})

describe('run it twice boards on the clock', () => {
  it('shows only cards that have landed: no spoilers before they are dealt', () => {
    const timeline = getRunItTwiceTimeline(3)
    const markup = renderToStaticMarkup(<RunItTwiceBoards runItTwice={accepted()} players={players} elapsedMs={100} />)
    expect(faces(markup)).toEqual(['2 of clubs', '7 of diamonds', '9 of spades'])
    expect(markup).toContain('Running it twice')
    expect(markup).not.toContain('+$500')

    const midRun2 = renderToStaticMarkup(
      <RunItTwiceBoards runItTwice={accepted()} players={players} elapsedMs={timeline.cardAtMs[1][3]! + 10} />
    )
    expect(faces(midRun2)).toHaveLength(6)
    expect(midRun2).not.toContain('4 of hearts')
    expect(midRun2).toContain('Alice')
    expect(midRun2.match(/class="rit-run-result"/g)).toHaveLength(1)
    // Odds for run 2 while it deals.
    expect(midRun2).toContain('Run 2 odds')
  })

  it('calls each run out with the winner, amount and hand', () => {
    const timeline = getRunItTwiceTimeline(3)
    const markup = renderToStaticMarkup(
      <RunItTwiceBoards runItTwice={accepted()} players={players} elapsedMs={timeline.runResultAtMs[0] + 5} yourId="a" />
    )
    expect(markup).toContain('You win $500 with Pair of Aces')
    expect(markup).toContain('data-rit-beat="run1-result"')
  })

  it('ends on a summary: who got what per run and in total (same winner twice)', () => {
    const same = accepted({
      boards: [
        { cards: cards('2c', '7d', '9s', 'Jc', '3h'), winners: [{ playerId: 'a', amount: 500 }] },
        { cards: cards('2c', '7d', '9s', 'Qd', '4h'), winners: [{ playerId: 'a', amount: 500 }] },
      ],
    })
    const markup = renderToStaticMarkup(<RunItTwiceBoards runItTwice={same} players={players} />)
    expect(markup).toContain('rit-summary')
    expect(markup.match(/class="rit-summary-row"/g)).toHaveLength(1)
    expect(markup).toContain('+$1,000')
  })

  it('names a split within a run and handles three contenders', () => {
    const three = [...players, seat('c', 'Cara', 2, ['Qs', 'Qh'])]
    const split = accepted({
      eligiblePlayerIds: ['a', 'b', 'c'],
      boards: [
        { cards: cards('2c', '7d', '9s', 'Tc', 'Jh'), winners: [{ playerId: 'a', amount: 300, handDescription: 'Straight' }, { playerId: 'b', amount: 300, handDescription: 'Straight' }] },
        { cards: cards('2c', '7d', '9s', 'Qd', '4h'), winners: [{ playerId: 'c', amount: 450 }, { playerId: 'a', amount: 150 }] },
      ],
    })
    const timeline = getRunItTwiceTimeline(3)
    const markup = renderToStaticMarkup(
      <RunItTwiceBoards runItTwice={split} players={three} elapsedMs={timeline.runResultAtMs[0] + 5} />
    )
    expect(markup).toContain('Split: Alice and Bob, $300 each with Straight')
    const summary = renderToStaticMarkup(<RunItTwiceBoards runItTwice={split} players={three} />)
    expect(summary.match(/class="rit-summary-row"/g)).toHaveLength(3)
  })

  it('pays run by run: pending winnings and the chip flight targets follow the clock', () => {
    const state = accepted()
    const timeline = getRunItTwiceTimeline(3)
    const at = (ms: number) => getRunItTwiceProgress(timeline, ms)
    expect([...getRunItTwicePendingWinnings(state, at(0))!]).toEqual([['a', 500], ['b', 500]])
    expect([...getRunItTwicePendingWinnings(state, at(timeline.runResultAtMs[0]))!]).toEqual([['b', 500]])
    expect(getRunItTwicePendingWinnings(state, at(timeline.runResultAtMs[1]))!.size).toBe(0)
    expect(getRunItTwicePayingWinnerIds(state, at(timeline.runResultAtMs[0] + 1))).toEqual(['a'])
    expect(getRunItTwicePayingWinnerIds(state, at(timeline.cardAtMs[1][3]!))).toEqual([])
    expect(getRunItTwicePayingWinnerIds(state, at(timeline.runResultAtMs[1] + 1))).toEqual(['b'])
    expect(getRunItTwicePayingWinnerIds(state, at(timeline.summaryAtMs))).toEqual([])
  })
})

describe('run it twice odds per run', () => {
  it('is exact with one card to come and counts the other run\'s cards as dead', () => {
    const hands = [{ id: 'a', holeCards: cards('As', 'Ah') }, { id: 'b', holeCards: cards('Ks', 'Kh') }]
    const odds = getRunItTwiceOdds(hands, cards('2c', '7d', '9s', 'Jc'))!
    // Bob needs one of the two kings left: 2 of 44.
    expect(odds.get('b')).toBe(Math.round((2 / 44) * 100))
    const dead = getRunItTwiceOdds(hands, cards('2c', '7d', '9s', 'Jc'), cards('Kd', 'Kc'))!
    expect(dead.get('b')).toBe(0)
    expect(dead.get('a')).toBe(100)
  })
})
