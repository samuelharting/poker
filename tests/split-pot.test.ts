import { describe, expect, it } from 'vitest'
import {
  createInitialGameState,
  getSplitPotKey,
  getSplitPotView,
  planSplitPot,
  processAction,
  pruneStaleSplitOffer,
  resolveRunItTwiceDecision,
  respondSplitPot,
  startHand,
  toTableState,
} from '@/lib/poker/engine'
import { buildHandHistoryEntry, describeHandOutcome } from '@/lib/poker/handHistory'
import type { Card, InternalGameState, InternalPlayer } from '@/lib/poker/types'

function addPlayer(state: InternalGameState, id: string, nickname: string, seat: number, stack = 1000) {
  const player: InternalPlayer = {
    id,
    nickname,
    stack,
    bet: 0,
    totalInPot: 0,
    status: 'active',
    isDealer: false,
    isSB: false,
    isBB: false,
    holeCards: [],
    showCards: 'none',
    isConnected: true,
    seatIndex: seat,
    hasActedThisRound: false,
  }
  state.players.push(player)
  state.players.sort((a, b) => a.seatIndex - b.seatIndex)
}

function table(count: number): InternalGameState {
  const state = createInitialGameState('SPLIT')
  const names = ['Alice', 'Bob', 'Cara', 'Dan']
  for (let index = 0; index < count; index += 1) addPlayer(state, `p${index + 1}`, names[index]!, index)
  return startHand(state)
}

const chips = (state: InternalGameState) =>
  state.players.reduce((sum, player) => sum + player.stack + (state.phase === 'in_hand' ? player.totalInPot : 0), 0)

const actor = (state: InternalGameState) => state.actingPlayerId!
const other = (state: InternalGameState, id: string) => state.players.find(player => player.id !== id && player.status !== 'folded')!.id
const byId = (state: InternalGameState, id: string) => state.players.find(player => player.id === id)!
const key = (state: InternalGameState) => getSplitPotKey(state)!

const c = (rank: Card['rank'], suit: Card['suit']): Card => ({ rank, suit })

/** A hand-built heads-up spot: `live` are [id, chipsIn, status]; others folded with their chips in. */
function spot(
  live: Array<[string, number, InternalPlayer['status']?]>,
  folded: Array<[string, number]> = [],
  dealerSeatIndex = 0
): InternalGameState {
  const state = createInitialGameState('SPOT')
  let seat = 0
  for (const [id, chipsIn, status] of live) {
    addPlayer(state, id, id.toUpperCase(), seat++, 1000)
    const player = byId(state, id)
    player.totalInPot = chipsIn
    player.status = status ?? 'active'
    player.holeCards = [c('2', 'clubs'), c('7', 'hearts')]
  }
  for (const [id, chipsIn] of folded) {
    addPlayer(state, id, id.toUpperCase(), seat++, 1000)
    const player = byId(state, id)
    player.totalInPot = chipsIn
    player.status = 'folded'
    player.holeCards = [c('3', 'clubs'), c('4', 'hearts')]
  }
  state.phase = 'in_hand'
  state.round = 'flop'
  state.handNumber = 7
  state.dealerSeatIndex = dealerSeatIndex
  state.communityCards = [c('A', 'spades'), c('K', 'spades'), c('Q', 'spades')]
  return state
}

function agree(state: InternalGameState, proposer: string, accepter: string) {
  const offered = respondSplitPot(state, proposer, true, key(state))
  return respondSplitPot(offered, accepter, true, key(offered))
}

describe('split pot: propose and accept', () => {
  it('offers, then ends the hand with an even split when the other player accepts', () => {
    let state = table(2)
    const total = chips(state)
    // Small blind calls: 20 each in, 40 in the pot.
    state = processAction(state, actor(state), 'call')
    const a = actor(state)
    const b = other(state, a)
    expect(getSplitPotView(state)).toMatchObject({ status: 'open', share: 20 })

    state = respondSplitPot(state, a, true, key(state))
    expect(getSplitPotView(state)).toMatchObject({ status: 'offered', proposerId: a, share: 20 })
    // The proposer tapping again does nothing.
    expect(respondSplitPot(state, a, true, key(state))).toBe(state)

    const stacksBefore = new Map(state.players.map(player => [player.id, player.stack]))
    state = respondSplitPot(state, b, true, key(state))
    expect(state.phase).toBe('between_hands')
    expect(state.round).toBeNull()
    expect(state.actingPlayerId).toBeNull()
    expect(state.splitPot).toMatchObject({ status: 'agreed', proposerId: a, contested: 40 })
    expect(byId(state, a).stack - stacksBefore.get(a)!).toBe(20)
    expect(byId(state, b).stack - stacksBefore.get(b)!).toBe(20)
    expect(state.winners?.map(winner => winner.amount)).toEqual([20, 20])
    expect(state.bounty).toBeUndefined()
    expect(chips(state)).toBe(total)
    expect(getSplitPotView(state)).toMatchObject({ status: 'agreed', share: 20 })
  })

  it('never shows the hole cards to anyone else, and logs a split in the hand history', () => {
    let state = table(3)
    state = processAction(state, actor(state), 'fold')
    state = processAction(state, actor(state), 'call')
    const live = state.players.filter(player => player.status !== 'folded').map(player => player.id)
    state = agree(state, live[0]!, live[1]!)

    for (const viewer of ['', 'p1', 'p2', 'p3']) {
      const view = toTableState(state, viewer)
      for (const player of view.players) {
        if (player.id !== viewer) expect(player.holeCards, `${viewer} sees ${player.id}`).toBeUndefined()
      }
      expect(view.winners?.every(winner => !winner.handDescription && !winner.winningCards)).toBe(true)
    }

    const entry = buildHandHistoryEntry(toTableState(state, ''), 1)!
    expect(entry.endedBy).toBe('split')
    expect(entry.pot).toBe(40)
    expect(entry.shown).toEqual([])
    const outcomes = entry.outcomes!
    expect(outcomes.filter(outcome => outcome.result === 'split').map(outcome => outcome.playerId).sort()).toEqual([...live].sort())
    expect(outcomes.find(outcome => outcome.result === 'folded')).toBeTruthy()
    expect(describeHandOutcome(outcomes.find(outcome => outcome.result === 'split')!)).toBe('split the pot')
  })

  it('lets the proposer cancel and the other player turn it down', () => {
    let state = table(2)
    state = processAction(state, actor(state), 'call')
    const a = actor(state)
    const b = other(state, a)
    state = respondSplitPot(state, a, true, key(state))
    state = respondSplitPot(state, a, false, key(state))
    expect(getSplitPotView(state)?.status).toBe('open')

    state = respondSplitPot(state, b, true, key(state))
    state = respondSplitPot(state, a, false, key(state))
    expect(getSplitPotView(state)?.status).toBe('open')
    expect(state.phase).toBe('in_hand')
    expect(() => respondSplitPot(state, a, false, key(state))).toThrow(/no split offer/)
  })

  it('works on any street, not only preflop', () => {
    let state = table(2)
    state = processAction(state, actor(state), 'call')
    state = processAction(state, actor(state), 'check')
    expect(state.round).toBe('flop')
    state = processAction(state, actor(state), 'raise', 60)
    state = processAction(state, actor(state), 'call')
    expect(state.round).toBe('turn')
    const total = chips(state)
    const a = actor(state)
    state = agree(state, a, other(state, a))
    expect(state.splitPot?.contested).toBe(160)
    expect(chips(state)).toBe(total)
  })
})

describe('split pot: offer clears when the hand moves', () => {
  it('a bet voids the offer and changes the amount shown', () => {
    let state = table(2)
    state = processAction(state, actor(state), 'call')
    state = processAction(state, actor(state), 'check')
    const first = actor(state)
    const second = other(state, first)
    const staleKey = key(state)
    state = respondSplitPot(state, second, true, staleKey)
    expect(getSplitPotView(state)?.status).toBe('offered')

    state = processAction(state, first, 'raise', 40)
    expect(getSplitPotView(state)).toMatchObject({ status: 'open', share: 20 })
    expect(state.splitPot?.status).toBe('offered')
    pruneStaleSplitOffer(state)
    expect(state.splitPot).toBeUndefined()
    // Accepting what was on screen before the bet is refused.
    expect(() => respondSplitPot(state, first, true, staleKey)).toThrow(/pot changed/)
  })

  it('a new street voids the offer even when no chips went in', () => {
    let state = table(2)
    state = processAction(state, actor(state), 'call')
    const a = actor(state)
    const b = other(state, a)
    state = respondSplitPot(state, b, true, key(state))
    state = processAction(state, a, 'check')
    expect(state.round).toBe('flop')
    expect(getSplitPotView(state)?.status).toBe('open')
    pruneStaleSplitOffer(state)
    expect(state.splitPot).toBeUndefined()
  })

  it('the end of the hand voids it, and the next hand starts clean', () => {
    let state = table(2)
    state = processAction(state, actor(state), 'call')
    const a = actor(state)
    state = respondSplitPot(state, other(state, a), true, key(state))
    state = processAction(state, a, 'fold')
    expect(state.phase).toBe('between_hands')
    expect(getSplitPotView(state)).toBeUndefined()
    expect(toTableState(state, '').splitPot).toBeUndefined()
    state = startHand(state)
    expect(state.splitPot).toBeUndefined()
  })
})

describe('split pot: who may use it', () => {
  it('is not offered, and is refused, with three live players', () => {
    let state = table(3)
    expect(getSplitPotView(state)).toBeUndefined()
    expect(planSplitPot(state)).toBeNull()
    expect(() => respondSplitPot(state, 'p1', true, 'anything')).toThrow(/last two players/)
    state = processAction(state, actor(state), 'call')
    expect(getSplitPotView(state)).toBeUndefined()
  })

  it('refuses a folded player or a stranger', () => {
    let state = table(3)
    const folder = actor(state)
    state = processAction(state, folder, 'fold')
    expect(() => respondSplitPot(state, folder, true, key(state))).toThrow(/two players still in/)
    expect(() => respondSplitPot(state, 'nobody', true, key(state))).toThrow(/two players still in/)
  })

  it('is gone at the showdown and between hands', () => {
    let state = table(2)
    state = processAction(state, actor(state), 'call')
    for (let guard = 0; guard < 8 && state.phase === 'in_hand'; guard += 1) {
      state = processAction(state, actor(state), 'check')
    }
    expect(state.phase).toBe('between_hands')
    expect(getSplitPotView(state)).toBeUndefined()
    expect(() => respondSplitPot(state, 'p1', true, 'x')).toThrow()
  })
})

describe('split pot: chip math', () => {
  it('gives the odd chip to the first of the two left of the button', () => {
    // 50 + 50 live, 1 dead chip folded: 101 contested.
    const state = spot([['a', 50], ['b', 50]], [['c', 1]], 0)
    const plan = planSplitPot(state)!
    expect(plan.contested).toBe(101)
    // Button at seat 0 (a): b at seat 1 is first to its left.
    expect(plan.winnings).toEqual({ b: 51, a: 50 })
    expect(getSplitPotView(state)?.share).toBe(51)

    const moved = spot([['a', 50], ['b', 50]], [['c', 1]], 1)
    expect(planSplitPot(moved)!.winnings).toEqual({ a: 51, b: 50 })

    const total = chips(state)
    const done = agree(state, 'a', 'b')
    expect(chips(done)).toBe(total)
    expect(byId(done, 'b').stack).toBe(1051)
    expect(byId(done, 'a').stack).toBe(1050)
  })

  it('returns an unmatched bet to the bettor and splits only what both put in', () => {
    // a bet 100 into b's 40: 60 is uncalled.
    const state = spot([['a', 100], ['b', 40]])
    const plan = planSplitPot(state)!
    expect(plan.contested).toBe(80)
    expect(plan.returned).toEqual({ a: 60 })
    expect(plan.winnings).toEqual({ b: 40, a: 40 })
    const total = chips(state)
    const done = agree(state, 'a', 'b')
    expect(chips(done)).toBe(total)
    expect(byId(done, 'a').stack).toBe(1100)
    expect(byId(done, 'b').stack).toBe(1040)
    expect(done.splitPot?.payouts).toEqual({ a: 100, b: 40 })
  })

  it('all-in for less: the side pot only the bigger stack could win goes to them', () => {
    // b all-in for 30, a in for 100, c folded after putting in 60.
    const state = spot([['a', 100], ['b', 30, 'all_in']], [['c', 60]])
    const plan = planSplitPot(state)!
    // Main pot: 30 from each of the three.
    expect(plan.contested).toBe(90)
    // c's 30 above b's all-in is a side pot b is not in: a's.
    expect(plan.deadSide).toBe(30)
    expect(plan.returned).toEqual({ a: 70 })
    expect(plan.winnings).toEqual({ b: 45, a: 75 })
    const total = chips(state)
    const done = agree(state, 'b', 'a')
    expect(chips(done)).toBe(total)
    expect(byId(done, 'a').stack).toBe(1000 + 75 + 70)
    expect(byId(done, 'b').stack).toBe(1045)
    expect(byId(done, 'c').stack).toBe(1000)
    expect(done.pots).toEqual([
      { amount: 90, eligiblePlayerIds: ['b', 'a'] },
      { amount: 30, eligiblePlayerIds: ['a'] },
    ])
  })

  it('folded chips above both live players go back to whoever put them in', () => {
    // c bet 150 then folded to a's all-in re-raise... chips above 100 nobody live can win.
    const state = spot([['a', 100, 'all_in'], ['b', 100, 'all_in']], [['c', 150]])
    const plan = planSplitPot(state)!
    expect(plan.contested).toBe(300)
    expect(plan.returned).toEqual({ c: 50 })
    const total = chips(state)
    const done = agree(state, 'a', 'b')
    expect(chips(done)).toBe(total)
    expect(byId(done, 'c').stack).toBe(1050)
    expect(byId(done, 'a').stack + byId(done, 'b').stack).toBe(2300)
  })

  it('kills a pending run-it-twice vote so it can never pay again', () => {
    let state = table(2)
    state = { ...state, pacedRunout: true }
    state = processAction(state, actor(state), 'all_in')
    state = processAction(state, actor(state), 'call')
    expect(state.runItTwice?.status).toBe('voting')
    const total = chips(state)
    const [a, b] = state.players.map(player => player.id)
    state = agree(state, a!, b!)
    expect(state.runItTwice).toBeUndefined()
    expect(state.allInRunout).toBeUndefined()
    expect(chips(state)).toBe(total)
    expect(() => resolveRunItTwiceDecision(state, true)).toThrow()
    expect(state.players.map(player => player.stack)).toEqual([1000, 1000])
  })
})
