import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  advanceAllInRunout,
  createInitialGameState,
  foldLeavingPlayer,
  getSplitPotKey,
  getSplitPotPlayers,
  isHandTabled,
  processAction,
  resolveRunItTwiceDecision,
  respondSplitPot,
  startHand,
  toTableState,
  voteRunItTwice,
} from '@/lib/poker/engine'
import { withVisibleHandOdds } from '@/lib/poker/odds'
import type { Card, InternalGameState, InternalPlayer } from '@/lib/poker/types'
import { bestReferenceHand, cardKey, compareReference } from './helpers/bruteForceHand'

/**
 * Seeded random hands straight through the engine (no room, no timers), so
 * thousands run in seconds. It checks what the room fuzzers do not: strict
 * clockwise turns, nobody asked to act without a decision, the exact 7-2 side
 * payment (7-2 is dealt far more often than chance), and leaves out of turn,
 * during a run-it-twice vote and during an all-in runout.
 *
 * More: SIM_SEED=<seed> SIM_HANDS=<n> npx vitest run tests/engine-simulation.test.ts
 */
const SEEDS = process.env.SIM_SEED ? [Number(process.env.SIM_SEED)] : [11, 12, 13]
const HANDS = Number(process.env.SIM_HANDS ?? 400)

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const isLive = (player: InternalPlayer) => player.status === 'active' || player.status === 'all_in'
const canAct = (player: InternalPlayer) => player.status === 'active' && player.stack > 0
const seatsAfter = (seat: number, other: number) => (other - seat - 1 + 16) % 8

function newPlayer(seatIndex: number, stack: number, id: string): InternalPlayer {
  return {
    id, nickname: id, stack, bet: 0, totalInPot: 0, status: 'waiting', isDealer: false, isSB: false, isBB: false,
    holeCards: [], showCards: 'none', isConnected: true, seatIndex, hasActedThisRound: false,
  }
}

function simulate(seed: number, hands: number) {
  const rand = mulberry32(seed)
  vi.spyOn(Math, 'random').mockImplementation(rand)
  const chance = (p: number) => rand() < p
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!
  const counts = { hands: 0, showdowns: 0, folds: 0, twice: 0, splits: 0, sidePots: 0, chopped: 0, bounties: 0, leaves: 0, rebuys: 0, rejected: 0 }

  let state = createInitialGameState('SIM')
  let joined = 0
  let deal = ''
  let log: string[] = []
  const fail = (message: string): never => {
    throw new Error(`[sim seed=${seed} hand=${state.handNumber} ${state.phase}/${state.round}] ${message}\n${deal}\n${log.join(' | ')}\nnow ${describePlayers()}`)
  }
  const describePlayers = () => state.players.map(p => `${p.id}@${p.seatIndex}:${p.status}:stack${p.stack}:bet${p.bet}:in${p.totalInPot}:${p.holeCards.map(cardKey).join('')}`).join(' ')
  const byId = (id: string) => state.players.find(player => player.id === id)!

  for (; counts.hands < hands; counts.hands += 1) {
    const gone = new Set<string>()
    // Between hands: people join, busted players rebuy or go, the rules change.
    state.players = state.players.filter(player => player.stack > 0 || chance(0.7))
    for (const player of state.players) {
      if (player.stack <= 0) { player.stack = 1000; counts.rebuys += 1 }
      if (chance(0.05)) player.stack = 1 + Math.floor(rand() * 45)
      player.status = 'waiting'
      player.isBot = chance(0.15)
    }
    while (state.players.length < 2 || (state.players.length < 8 && chance(0.25))) {
      const open = [0, 1, 2, 3, 4, 5, 6, 7].filter(seat => !state.players.some(player => player.seatIndex === seat))
      state.players.push(newPlayer(pick(open), pick([15, 100, 333, 1000, 1000, 2501]), `p${joined += 1}`))
    }
    state.players.sort((a, b) => a.seatIndex - b.seatIndex)
    state.pacedRunout = chance(0.5)
    state.sevenTwoRuleEnabled = chance(0.9)
    state.sevenTwoBountyMode = pick(['small_blind', 'percent'] as const)
    state.sevenTwoBountyPercent = pick([0, 2, 50])
    state.smallBlind = pick([1, 5, 10, 25])
    state.bigBlind = state.smallBlind * 2

    const startStacks = new Map(state.players.map(player => [player.id, player.stack]))
    const total = [...startStacks.values()].reduce((sum, chips) => sum + chips, 0)
    state = startHand(state)
    if (state.phase === 'in_hand' && chance(0.3)) dealSevenTwo(pick(state.players))
    log = []
    deal = `blinds ${state.smallBlind}/${state.bigBlind} button seat ${state.dealerSeatIndex} paced ${state.pacedRunout} players ${describePlayers()} deck ${state.deck.slice(0, 16).map(cardKey).join(' ')}`
    check(null)

    for (let step = 0; state.phase === 'in_hand'; step += 1) {
      if (step > 400) fail('the hand never ends')
      const before = state
      play(gone)
      check(before)
    }
    settle(startStacks, total)
    state.players = state.players.filter(player => !gone.has(player.id))
  }
  return counts

  function dealSevenTwo(player: InternalPlayer) {
    ;(['7', '2'] as const).forEach((rank, slot) => {
      const from = state.deck.findIndex(card => card.rank === rank)
      const old = player.holeCards[slot]!
      if (from < 0 || old.rank === rank) return
      player.holeCards[slot] = state.deck[from]!
      state.deck[from] = old
    })
  }

  function play(gone: Set<string>) {
    const split = getSplitPotPlayers(state)
    if (chance(0.06)) {
      const leaver = pick(state.players)
      log.push(`${leaver.id} leaves`)
      counts.leaves += 1
      gone.add(leaver.id)
      state = foldLeavingPlayer(state, leaver.id)
      return
    }
    const offered = state.splitPot?.status === 'offered' && state.splitPot.key === getSplitPotKey(state)
    if (split && chance(offered ? 0.5 : 0.1)) {
      const who = pick(split).id
      const agree = chance(0.8)
      log.push(`${who} split ${agree}`)
      if (!agree && !offered) return
      try {
        state = respondSplitPot(state, who, agree, getSplitPotKey(state)!)
      } catch (error) {
        fail(`a legal split answer was refused: ${(error as Error).message}`)
      }
      return
    }
    if (state.runItTwice?.status === 'voting') {
      const waiting = state.runItTwice.eligiblePlayerIds.filter(id => !state.runItTwice!.votes[id])
      if (chance(0.15)) {
        log.push('vote expires')
        state = resolveRunItTwiceDecision(state, false)
      } else {
        const voter = pick(waiting)
        const vote = chance(0.75) ? 'yes' : 'no'
        log.push(`${voter} votes ${vote}`)
        state = voteRunItTwice(state, voter, vote)
      }
      return
    }
    if (state.allInRunout) {
      log.push('next street')
      state = advanceAllInRunout(state)
      return
    }
    const actor = byId(state.actingPlayerId!)
    const max = actor.stack + actor.bet
    const roll = rand()
    const action = roll < 0.12 ? 'fold' : roll < 0.62 ? (actor.bet < state.currentBet ? 'call' : 'check') : roll < 0.88 ? 'raise' : 'all_in'
    const amount = action === 'raise' ? Math.min(max, state.currentBet + Math.max(state.lastRaiseSize, state.bigBlind) + Math.floor(rand() * rand() * max)) : undefined
    log.push(`${actor.id} ${action}${amount ?? ''}`)
    try {
      state = processAction(state, actor.id, action, amount)
    } catch (error) {
      if (action !== 'raise' && action !== 'all_in') fail(`a legal ${action} was refused: ${(error as Error).message}`)
      counts.rejected += 1
      state = processAction(state, actor.id, actor.bet < state.currentBet ? 'call' : 'check')
    }
  }

  function check(before: InternalGameState | null) {
    const inHand = state.phase === 'in_hand'
    if (inHand) {
      const actor = state.players.find(player => player.id === state.actingPlayerId)
      if (actor) {
        if (state.players[state.actingPlayerIndex] !== actor) fail('acting index and id disagree')
        if (!canAct(actor)) fail(`${actor.id} has the turn but cannot act`)
        // Someone else can still answer, or this player owes chips: otherwise there is nothing to decide.
        const others = state.players.filter(player => player.id !== actor.id)
        if (!others.some(canAct) && others.every(player => player.bet <= actor.bet)) fail(`${actor.id} is asked to act with nothing to decide`)
        if (before) checkTurnOrder(before, actor)
      } else if (!state.allInRunout && state.runItTwice?.status !== 'voting') {
        fail('nobody to act, no runout, no vote')
      }
    }
    const tabled = isHandTabled(state)
    for (const viewer of ['', ...state.players.map(player => player.id)]) {
      const view = toTableState(state, viewer)
      if (inHand && !tabled) {
        if (view.winners || view.bounty) fail('a result was sent during the hand')
        const withOdds = withVisibleHandOdds(view, { oddsMode: 'all_in' })
        if (withOdds.handOdds || withOdds.players.some(player => player.equityPercent !== undefined)) fail(`${viewer || 'a watcher'} got odds before the hands were tabled`)
      }
      for (const seat of view.players) {
        if (seat.id === viewer || !seat.holeCards?.length) continue
        const player = byId(seat.id)
        const shown = isLive(player) && (inHand ? tabled : state.round === 'showdown')
        if (!shown) fail(`${viewer || 'a watcher'} sees ${seat.id}'s cards`)
      }
      if (JSON.stringify(view).includes('"deck"')) fail('the deck was sent')
    }
  }

  /** The turn goes to the first seat clockwise that still has to act, and to the first seat left of the button on a new street. */
  function checkTurnOrder(before: InternalGameState, actor: InternalPlayer) {
    const sameStreet = before.round === state.round
    if (before.actingPlayerId === actor.id && sameStreet) return
    const from = sameStreet ? before.players.find(player => player.id === before.actingPlayerId)!.seatIndex : state.dealerSeatIndex
    const waiting = state.players
      .filter(player => canAct(player) && (!sameStreet || !player.hasActedThisRound || player.bet < state.currentBet))
      .sort((a, b) => seatsAfter(from, a.seatIndex) - seatsAfter(from, b.seatIndex))
    if (waiting[0]?.id !== actor.id) fail(`the turn went to ${actor.id}, not ${waiting[0]?.id}`)
  }

  function settle(startStacks: Map<string, number>, total: number) {
    const live = state.players.filter(isLive)
    const paid = new Map((state.winners ?? []).map(winner => [winner.playerId, winner.amount]))
    const pot = state.players.reduce((sum, player) => sum + player.totalInPot, 0)
    if ([...paid.values()].reduce((sum, chips) => sum + chips, 0) !== pot) fail(`paid ${JSON.stringify([...paid])} from a pot of ${pot}`)
    if (state.players.reduce((sum, player) => sum + player.stack, 0) !== total) fail(`${total} chips before the hand, not after`)

    const agreed = state.splitPot?.status === 'agreed'
    if (agreed) {
      counts.splits += 1
    } else if (live.length === 1) {
      counts.folds += 1
      if (paid.get(live[0]!.id) !== pot) fail('the last player in did not get the pot')
    } else {
      counts.showdowns += 1
      const twice = state.runItTwice?.status === 'accepted'
      if (twice) counts.twice += 1
      const boards = twice ? state.runItTwice!.boards!.map(run => run.cards) : [state.communityCards]
      const expected = referencePayouts(live, boards)
      for (const player of state.players) {
        if ((expected.get(player.id) ?? 0) !== (paid.get(player.id) ?? 0)) fail(`${player.id} was paid ${paid.get(player.id) ?? 0}, should be ${expected.get(player.id) ?? 0}`)
      }
    }

    // The 7-2 side payment, worked out from the rule: every other dealt-in player pays each hand once.
    const owed = new Map<string, number>()
    const holders = state.players.filter(player => paid.has(player.id) && player.holeCards.map(card => card.rank).sort().join('') === '27')
    const price = state.sevenTwoBountyMode === 'small_blind'
      ? state.smallBlind
      : state.sevenTwoBountyPercent > 0 ? Math.max(1, Math.floor(state.startingStack * state.sevenTwoBountyPercent / 100)) : 0
    let bounty = 0
    if (!agreed && state.sevenTwoRuleEnabled && holders.length > 0) {
      for (const player of state.players) {
        if (holders.includes(player) || player.holeCards.length !== 2) continue
        const had = startStacks.get(player.id)! - player.totalInPot + (paid.get(player.id) ?? 0)
        const fee = Math.min(price, had)
        owed.set(player.id, -fee)
        bounty += fee
      }
    }
    if ((state.bounty?.active ? state.bounty.amount : 0) !== bounty) fail(`7-2 paid ${JSON.stringify(state.bounty)}, should be ${bounty}`)
    if (bounty > 0) counts.bounties += 1
    let collected = 0
    for (const player of state.players) {
      const change = player.stack - (startStacks.get(player.id)! - player.totalInPot + (paid.get(player.id) ?? 0))
      if (holders.includes(player) && bounty > 0) collected += change
      else if (change !== (owed.get(player.id) ?? 0)) fail(`${player.id} moved ${change} chips outside the pot, should be ${owed.get(player.id) ?? 0}`)
    }
    if (collected !== bounty) fail(`7-2 holders got ${collected} of ${bounty}`)
  }

  /** Independent side pots: cut every stake at each live player's level, best hand takes each slice. */
  function referencePayouts(live: InternalPlayer[], boards: Card[][]) {
    const payouts = new Map<string, number>()
    let previous = 0
    const levels = [...new Set(live.map(player => player.totalInPot))].sort((a, b) => a - b)
    if (levels.length > 1) counts.sidePots += 1
    for (const level of levels) {
      const amount = state.players.reduce((sum, player) => sum + Math.max(0, Math.min(player.totalInPot, level) - previous), 0)
      previous = level
      const contenders = live.filter(player => player.totalInPot >= level)
      boards.forEach((board, run) => {
        const share = boards.length === 1 ? amount : run === 0 ? Math.ceil(amount / 2) : Math.floor(amount / 2)
        const scores = contenders.map(player => ({ player, score: bestReferenceHand([...player.holeCards, ...board]) }))
        const best = scores.reduce((top, entry) => (compareReference(entry.score, top.score) > 0 ? entry : top))
        const tied = scores.filter(entry => compareReference(entry.score, best.score) === 0)
          .sort((a, b) => seatsAfter(state.dealerSeatIndex, a.player.seatIndex) - seatsAfter(state.dealerSeatIndex, b.player.seatIndex))
        if (tied.length > 1) counts.chopped += 1
        tied.forEach(({ player }, index) => {
          payouts.set(player.id, (payouts.get(player.id) ?? 0) + Math.floor(share / tied.length) + (index < share % tied.length ? 1 : 0))
        })
      })
    }
    return payouts
  }
}

describe('simulation: random hands through the engine', () => {
  afterEach(() => { vi.restoreAllMocks() })

  for (const seed of SEEDS) {
    it(`keeps chips, turns, side pots, 7-2 and hidden cards right (seed ${seed})`, { timeout: 600_000 }, () => {
      const counts = simulate(seed, HANDS)
      if (process.env.SIM_HANDS) process.stderr.write(`[sim] seed=${seed} ${JSON.stringify(counts)}\n`)
      for (const kind of ['showdowns', 'folds', 'twice', 'splits', 'sidePots', 'chopped', 'bounties', 'leaves', 'rebuys'] as const) {
        expect(counts[kind], kind).toBeGreaterThan(0)
      }
    })
  }
})
