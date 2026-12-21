import { evaluateHand, compareHands } from './evaluator'
import { ALL_IN_RUNOUT_FLOP_MS, ALL_IN_RUNOUT_RIVER_MS, ALL_IN_RUNOUT_TABLED_MS, ALL_IN_RUNOUT_TURN_MS } from './engine'
import { withVisibleHandOdds } from './odds'
import type { Card, HandWinner, SeatPlayer, TableState } from './types'

/**
 * Development only (hooks/useRoom `__pokerDev.moments`): scripted table
 * states that force a big moment on this screen, so it can be reviewed
 * without rigging a deck. Each script copies the live table, keeps the real
 * seats, and replays the server's own all-in pacing (engine.ts holds) on the
 * client; nothing is sent to the server.
 */

export interface DevMomentStep {
  /** ms after the script starts. */
  atMs: number
  state: TableState
  /** Stamp showdownAt with the moment this step is applied (the showdown clock starts then). */
  showdown?: boolean
}

export interface DevRunoutOptions {
  /** The two hands that go all-in: [hero, villain], card codes like 'As', 'Td'. */
  hands?: [string[], string[]]
  /** The five board cards in deal order. */
  board?: string[]
  /** The street the money went in: the board shows this much when the hands are tabled. */
  allInAt?: 'preflop' | 'flop' | 'turn'
  /** Pot in big blinds (both stacks go in). */
  potBlinds?: number
  /** Run it twice: a second board (deal order); the hand is shown as two runs from the tabled board. */
  secondBoard?: string[]
}

const SUITS = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' } as const

export function parseCard(code: string): Card {
  const suit = SUITS[code.slice(-1).toLowerCase() as keyof typeof SUITS]
  const rank = code.slice(0, -1).toUpperCase().replace('10', 'T') as Card['rank']
  if (!suit || !rank) throw new Error(`Bad card code ${code}`)
  return { rank, suit }
}

/** Ready-made moments (window.__forceRunout('badbeat') and friends). */
export const DEV_MOMENT_PRESETS: Record<string, DevRunoutOptions> = {
  // The favourite (you, aces) is 95% on the turn and the river pairs the kings.
  badbeat: { hands: [['As', 'Ah'], ['Kd', 'Kc']], board: ['7c', '2d', '9s', 'Jh', 'Ks'], allInAt: 'preflop', potBlinds: 120 },
  // Runner-runner hearts: about 4% on the flop.
  runner: { hands: [['7h', '6h'], ['Ac', 'Ad']], board: ['Kh', '9c', '2d', '4h', 'Jh'], allInAt: 'flop', potBlinds: 90 },
  // The favourite holds: no callout, just the tense runout.
  plain: { hands: [['Ah', 'Kh'], ['Qs', 'Qd']], board: ['Qc', '8h', '3s', '5d', '2c'], allInAt: 'preflop', potBlinds: 60 },
  // A flush runs into a full house.
  cooler: { hands: [['Ah', '2h'], ['Kd', 'Kc']], board: ['Kh', '9h', '9d', '5h', '3h'], allInAt: 'flop', potBlinds: 100 },
  // Four of a kind (the villain's pocket nines).
  quads: { hands: [['Ah', 'Kd'], ['9s', '9h']], board: ['9d', '4s', 'Ac', '9c', '2d'], allInAt: 'preflop', potBlinds: 80 },
  // A straight flush.
  straightflush: { hands: [['8h', '7h'], ['Ks', 'Kd']], board: ['6h', '5h', 'Kc', '2s', '4h'], allInAt: 'flop', potBlinds: 80 },
  // A royal flush.
  royal: { hands: [['Ah', 'Kh'], ['Qs', 'Qd']], board: ['Qh', 'Jh', '3c', 'Th', '2s'], allInAt: 'preflop', potBlinds: 150 },
  // A monster pot that the favourite simply wins (the payout stream).
  // (The other seat wins: when you win, your own hands rake the pot instead.)
  bigpot: { hands: [['Jc', 'Td'], ['Kh', 'Ks']], board: ['Kd', '7s', '4c', '2h', '9d'], allInAt: 'flop', potBlinds: 220 },
  // Run it twice from the flop: the two runs split.
  twice: { hands: [['Ah', 'Kh'], ['Qs', 'Qd']], board: ['Kc', '8h', '3s', '5d', '2c'], secondBoard: ['Kc', '8h', '3s', 'Qc', '4d'], allInAt: 'flop', potBlinds: 100 },
}

function boardCountFor(allInAt: DevRunoutOptions['allInAt']) {
  return allInAt === 'turn' ? 4 : allInAt === 'flop' ? 3 : 0
}

function roundFor(count: number): TableState['round'] {
  return count >= 5 ? 'river' : count === 4 ? 'turn' : count === 3 ? 'flop' : 'preflop'
}

function bestHand(holeCards: Card[], board: Card[]) {
  return evaluateHand([...holeCards, ...board])
}

/** The two seats that play the moment: you (when seated) and the next seat with chips. */
function pickPlayers(base: TableState, yourId: string): [SeatPlayer, SeatPlayer] | null {
  const seated = [...base.players].sort((left, right) => left.seatIndex - right.seatIndex)
  const hero = seated.find(player => player.id === yourId) ?? seated[0]
  const villain = seated.find(player => player.id !== hero?.id)
  return hero && villain ? [hero, villain] : null
}

function settleWinners(players: Array<{ id: string; holeCards: Card[] }>, board: Card[], pot: number): HandWinner[] {
  const results = players.map(player => ({ id: player.id, result: bestHand(player.holeCards, board) }))
  results.sort((left, right) => compareHands(right.result, left.result))
  const best = results.filter(entry => compareHands(entry.result, results[0]!.result) === 0)
  return best.map((entry, index) => ({
    playerId: entry.id,
    amount: Math.floor(pot / best.length) + (index === 0 ? pot % best.length : 0),
    handDescription: entry.result.description,
    winningCards: entry.result.cards.map(card => ({ ...card })),
  }))
}

/**
 * The scripted all-in: tabled, then each street on the server's holds, then
 * the showdown (or a run it twice). Returns the states to apply in order.
 */
export function buildDevRunoutScript(base: TableState, yourId: string, options: DevRunoutOptions = DEV_MOMENT_PRESETS.badbeat!): DevMomentStep[] {
  const pair = pickPlayers(base, yourId)
  if (!pair) return []
  const [hero, villain] = pair
  const hands = (options.hands ?? DEV_MOMENT_PRESETS.badbeat!.hands!).map(codes => codes.map(parseCard)) as [Card[], Card[]]
  const board = (options.board ?? DEV_MOMENT_PRESETS.badbeat!.board!).map(parseCard)
  const bigBlind = Math.max(1, base.bigBlind || 20)
  const pot = Math.round((options.potBlinds ?? 100) * bigBlind)
  const startCount = boardCountFor(options.allInAt)
  const handNumber = base.handNumber + 1000
  const ids = new Set([hero.id, villain.id])

  const playersAt = (live: boolean, stacksAfter?: Map<string, number>): SeatPlayer[] => base.players.map(player => {
    if (!ids.has(player.id)) {
      // Everyone else folded out of this one.
      const { holeCards: _drop, ...rest } = player
      return { ...rest, hasCards: false, showCards: 'none', status: 'folded', bet: 0, totalInPot: 0, lastAction: 'Fold', isPeeking: false }
    }
    const holeCards = player.id === hero.id ? hands[0] : hands[1]
    return {
      ...player,
      holeCards: holeCards.map(card => ({ ...card })),
      hasCards: true,
      showCards: 'both',
      status: 'all_in',
      bet: 0,
      totalInPot: pot / 2,
      stack: stacksAfter?.get(player.id) ?? 0,
      lastAction: 'All-in',
      // One id for the shove, so the ALL IN banner plays once (not again on every street).
      lastActionId: `dev-${handNumber}-${player.id}-all-in`,
      isPeeking: false,
    }
  })

  const inHand = (count: number): TableState => withVisibleHandOdds({
    ...base,
    phase: 'in_hand',
    handNumber,
    round: roundFor(count),
    players: playersAt(true),
    communityCards: board.slice(0, count),
    pots: [{ amount: pot, eligiblePlayerIds: [hero.id, villain.id] }],
    totalPot: pot,
    currentBet: 0,
    actingPlayerId: null,
    actionTimerStart: null,
    allInRunout: { nextStreetAt: 0 },
    winners: undefined,
    showdownAt: undefined,
    runItTwice: undefined,
    splitPot: undefined,
    bounty: undefined,
    rabbitCards: undefined,
  }, { oddsMode: 'all_in' })

  const steps: DevMomentStep[] = []
  let at = 0
  steps.push({ atMs: at, state: inHand(startCount) })
  at += ALL_IN_RUNOUT_TABLED_MS

  const live = [{ id: hero.id, holeCards: hands[0] }, { id: villain.id, holeCards: hands[1] }]

  if (options.secondBoard) {
    // Run it twice: both said yes on the tabled board; the show starts now (its own clock).
    const second = options.secondBoard.map(parseCard)
    const half = [Math.ceil(pot / 2), Math.floor(pot / 2)]
    const runs = [board, second].map((cards, run) => ({ cards, winners: settleWinners(live, cards, half[run]!) }))
    const totals = new Map<string, number>()
    for (const run of runs) for (const winner of run.winners) totals.set(winner.playerId, (totals.get(winner.playerId) ?? 0) + winner.amount)
    const winners: HandWinner[] = [...totals.entries()].map(([playerId, amount]) => ({
      playerId,
      amount,
      handDescription: runs.map(run => run.winners.find(winner => winner.playerId === playerId)?.handDescription).filter(Boolean).join(' / '),
      winningCards: runs[0]!.winners.find(winner => winner.playerId === playerId)?.winningCards,
    }))
    steps.push({
      atMs: at,
      showdown: true,
      state: {
        ...inHand(startCount),
        handOdds: undefined,
        allInRunout: undefined,
        phase: 'between_hands',
        round: 'showdown',
        communityCards: board,
        players: playersAt(false, totals),
        winners,
        runItTwice: {
          status: 'accepted',
          eligiblePlayerIds: [hero.id, villain.id],
          votes: { [hero.id]: 'yes', [villain.id]: 'yes' },
          sharedCardCount: startCount,
          boards: runs,
        },
      },
    })
    return steps
  }

  for (let count = Math.max(3, startCount + (startCount === 0 ? 3 : 1)); count <= 5; count += 1) {
    if (count === 3 || count > startCount) steps.push({ atMs: at, state: inHand(count) })
    at += count === 3 ? ALL_IN_RUNOUT_FLOP_MS : count === 4 ? ALL_IN_RUNOUT_TURN_MS : ALL_IN_RUNOUT_RIVER_MS
  }

  const winners = settleWinners(live, board, pot)
  const after = new Map(winners.map(winner => [winner.playerId, winner.amount]))
  steps.push({
    atMs: at,
    showdown: true,
    state: {
      ...inHand(5),
      handOdds: undefined,
      allInRunout: undefined,
      phase: 'between_hands',
      round: 'showdown',
      players: playersAt(false, after),
      winners,
    },
  })
  return steps
}
