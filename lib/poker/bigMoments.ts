import { evaluateHand } from './evaluator'
import type { Card, HandOddsSnapshot, HandResult, HandWinner } from './types'

/**
 * The big beats of a hand, presented on the client only (the server's timing
 * is untouched): a tense all-in runout with a sweat before the river, a quiet
 * callout when the favourite loses on the river, a streamed payout for a big
 * pot and a small banner for a rare hand.
 *
 * The server deals an all-in runout one street at a time and holds each one
 * (engine.ts ALL_IN_RUNOUT_*: 2.3 s after the flop and the turn, 1.7 s after
 * the river before the showdown). The client cannot deal ahead, so it slows
 * what it has been sent: the turn and river are dealt a touch slower and the
 * river lies face down for a beat before it is turned. Everything that would
 * give the card away (the odds, the hand names) waits for the same moment.
 */

export type RunoutStreet = 'flop' | 'turn' | 'river'

export function getRunoutStreet(boardCount: number): RunoutStreet | null {
  if (boardCount === 3) return 'flop'
  if (boardCount === 4) return 'turn'
  if (boardCount === 5) return 'river'
  return null
}

/** Cards on the board before a street lands (3 -> 0, 4 -> 3, 5 -> 4). */
export function getBoardCountBefore(boardCount: number): number {
  if (boardCount >= 5) return 4
  if (boardCount === 4) return 3
  return 0
}

/**
 * Milliseconds from a runout street's snapshot to its card(s) lying face up
 * on the felt. The 3D board holds the card face down for as long as it takes
 * to land the turn on this beat (getRunoutSweatMs), and the odds, the hand
 * names and the 2D board are released on it.
 */
export const RUNOUT_REVEAL_MS: Readonly<Record<RunoutStreet, number>> = {
  flop: 1_120,
  turn: 1_650,
  river: 2_150,
}
/** Under reduced motion the cards fade in where they lie: no slow deal, no sweat. */
export const RUNOUT_REVEAL_REDUCED_MS = 380
/** The turn and the river of a runout are dealt a touch slower (board card deal time x this). */
export const RUNOUT_DEAL_SCALE: Readonly<Record<RunoutStreet, number>> = {
  flop: 1,
  turn: 1.18,
  river: 1.3,
}
/** The least time a runout card lies face down before it is turned (the river is the sweat). */
export const RUNOUT_MIN_SWEAT_MS: Readonly<Record<RunoutStreet, number>> = {
  flop: 0,
  turn: 120,
  river: 480,
}
/** Never sit on a card longer than this, however early it landed. */
export const RUNOUT_MAX_SWEAT_MS = 1_250
/** The odds bars slide to their new figures over this long once the card is up. */
export const RUNOUT_ODDS_SLIDE_MS = 800
/** A swing callout waits this long after the river is up (the card settles first). */
export const RUNOUT_CALLOUT_DELAY_MS = 420
/** How long a callout or a rare-hand banner stays up. */
export const MOMENT_CALLOUT_HOLD_MS = 2_800
export const RARE_HAND_HOLD_MS = 3_400

/** Server holds (engine.ts): after the river, before the showdown. */
export const SERVER_RIVER_HOLD_MS = 1_700

export function getRunoutRevealDelayMs(street: RunoutStreet, reducedMotion: boolean): number {
  return reducedMotion ? RUNOUT_REVEAL_REDUCED_MS : RUNOUT_REVEAL_MS[street]
}

/**
 * How long (ms) a runout card should lie face down before it is turned, so it
 * comes face up on its reveal beat. `naturalFaceUpMs` is when it would be face
 * up with no hold (from the street's snapshot).
 */
export function getRunoutSweatMs(street: RunoutStreet, naturalFaceUpMs: number, reducedMotion: boolean): number {
  if (reducedMotion || street === 'flop') return 0
  const wanted = RUNOUT_REVEAL_MS[street] - (Number.isFinite(naturalFaceUpMs) ? naturalFaceUpMs : 0)
  return Math.min(RUNOUT_MAX_SWEAT_MS, Math.max(RUNOUT_MIN_SWEAT_MS[street], wanted))
}

// ---------------------------------------------------------------------------
// The runout presentation clock: which board cards and which odds may show.
// ---------------------------------------------------------------------------

export interface RunoutMemory {
  handNumber: number
  /** performance.now() when each runout street (board count 3, 4, 5) was first seen. */
  arrivals: Partial<Record<3 | 4 | 5, number>>
  /** The all-in odds as sent for each board count (0, 3, 4, 5). */
  odds: Partial<Record<number, HandOddsSnapshot>>
  /** A tabled all-in runout was seen this hand. */
  seen: boolean
  /** Board cards at the last observation (-1 before the first). */
  lastBoardCount: number
}

export function createRunoutMemory(handNumber: number): RunoutMemory {
  return { handNumber, arrivals: {}, odds: {}, seen: false, lastBoardCount: -1 }
}

export interface RunoutObservation {
  handNumber: number
  /** Board cards the server has dealt (the played board, no rabbit cards). */
  boardCount: number
  /** Hands are tabled and the board is being run out (or the river was just run out). */
  tabledRunout: boolean
  handOdds?: HandOddsSnapshot | null
  /** A run it twice is voting or running: it has its own show. */
  runItTwice: boolean
}

/**
 * Notes what a new snapshot brought (call on every render; it is idempotent).
 * Returns the same memory, or a fresh one for a new hand.
 */
export function observeRunout(memory: RunoutMemory | null, input: RunoutObservation, nowMs: number): RunoutMemory {
  const next = memory && memory.handNumber === input.handNumber ? memory : createRunoutMemory(input.handNumber)
  if (input.runItTwice) return next
  const wasSeen = next.seen
  if (input.tabledRunout) next.seen = true
  // Only streets dealt during the runout are paced: cards already out when it began are just there.
  const grew = next.lastBoardCount >= 0 && input.boardCount > next.lastBoardCount
  if (wasSeen && grew && input.tabledRunout && input.boardCount >= 3 && input.boardCount <= 5) {
    const count = input.boardCount as 3 | 4 | 5
    if (next.arrivals[count] === undefined) next.arrivals[count] = nowMs
  }
  next.lastBoardCount = Math.max(next.lastBoardCount, input.boardCount)
  const odds = input.handOdds
  if (odds && odds.mode === 'all_in' && odds.handNumber === input.handNumber && next.odds[odds.boardCount] === undefined) {
    next.odds[odds.boardCount] = odds
  }
  return next
}

/** When the street that brought the board to `boardCount` is face up (ms, performance clock), or null when it was not paced. */
export function getStreetRevealAt(memory: RunoutMemory, boardCount: 3 | 4 | 5, reducedMotion: boolean): number | null {
  const arrived = memory.arrivals[boardCount]
  if (arrived === undefined) return null
  return arrived + getRunoutRevealDelayMs(getRunoutStreet(boardCount)!, reducedMotion)
}

/** Board cards the table may show right now (the rest are still face down or on their way). */
export function getPresentedBoardCount(memory: RunoutMemory, boardCount: number, nowMs: number, reducedMotion: boolean): number {
  let count = Math.max(0, Math.min(5, boardCount))
  while (count >= 3) {
    const revealAt = getStreetRevealAt(memory, count as 3 | 4 | 5, reducedMotion)
    if (revealAt === null || nowMs >= revealAt) break
    count = getBoardCountBefore(count)
  }
  return count
}

/** The odds to show for `presentedBoardCount` cards: the newest sent for that board or an earlier one. */
export function getPresentedOdds(memory: RunoutMemory, presentedBoardCount: number): HandOddsSnapshot | null {
  for (let count = presentedBoardCount; count >= 0; count -= 1) {
    const odds = memory.odds[count]
    if (odds) return odds
  }
  return null
}

/** The next moment the presented runout changes (ms, performance clock), or null. */
export function getNextRunoutChangeAt(memory: RunoutMemory, nowMs: number, reducedMotion: boolean): number | null {
  let next: number | null = null
  for (const count of [3, 4, 5] as const) {
    const at = getStreetRevealAt(memory, count, reducedMotion)
    if (at === null) continue
    for (const candidate of [at, at + RUNOUT_CALLOUT_DELAY_MS, at + RUNOUT_ODDS_SLIDE_MS]) {
      if (candidate > nowMs && (next === null || candidate < next)) next = candidate
    }
  }
  return next
}

// ---------------------------------------------------------------------------
// Callouts: an equity swing on the river, a cooler, a rare hand.
// ---------------------------------------------------------------------------

export type MomentKind =
  | 'bad_beat'
  | 'runner_runner'
  | 'cooler'
  | 'royal_flush'
  | 'straight_flush'
  | 'four_of_a_kind'

export interface MomentCallout {
  kind: MomentKind
  /** Stable for one hand and one kind (replays never restart it). */
  key: string
  title: string
  detail: string | null
  /** The player the moment belongs to (the winner, or for a bad beat the one who lost it). */
  playerId: string | null
}

/** The figure as the odds pill shows it ("84%"). */
function percent(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0%'
  if (value < 1) return 'under 1%'
  return `${Math.round(Math.min(99, value))}%`
}

function winOf(snapshot: HandOddsSnapshot | undefined, playerId: string): number | null {
  const row = snapshot?.players.find(player => player.playerId === playerId)
  return row ? row.winPercent : null
}

/** Below this the winner needed both the turn and the river (on the flop). */
export const RUNNER_RUNNER_FLOP_MAX = 10
/** The turn card must lift the winner by this many points to count as the first runner. */
const RUNNER_RUNNER_TURN_GAIN = 4
/** The river took it from a hand this far ahead on the turn. */
export const BAD_BEAT_TURN_MIN = 75

/**
 * The river just landed on a tabled all-in: did the favourite lose it? Uses
 * only the odds the whole table was shown. A tie, or a hand that was already
 * ahead, is no story.
 *   - Runner runner: on the flop the winner was at most 10% and still behind on the turn.
 *   - Bad beat: someone was 75% or more on the turn and lost on the river.
 */
export function classifyRunoutSwing(
  memory: RunoutMemory,
  nameOf: (playerId: string) => string
): MomentCallout | null {
  const final = memory.odds[5]
  if (!final) return null
  const outright = final.players.filter(player => player.winPercent >= 99.5)
  if (outright.length !== 1) return null
  const winnerId = outright[0]!.playerId
  const turn = memory.odds[4]
  const flop = memory.odds[3]
  const winnerTurn = winOf(turn, winnerId)
  const winnerFlop = winOf(flop, winnerId)
  const key = (kind: MomentKind) => `${memory.handNumber}:${kind}:${winnerId}`

  // Runner runner: the turn had to help (a blank turn then a river out is a bad beat).
  if (winnerFlop !== null && winnerTurn !== null && winnerFlop <= RUNNER_RUNNER_FLOP_MAX && winnerTurn < 50 && winnerTurn >= winnerFlop + RUNNER_RUNNER_TURN_GAIN) {
    return {
      kind: 'runner_runner',
      key: key('runner_runner'),
      title: 'Runner runner',
      detail: `${nameOf(winnerId)} ${nameOf(winnerId) === 'You' ? 'were' : 'was'} ${percent(winnerFlop)} on the flop`,
      playerId: winnerId,
    }
  }
  if (turn && winnerTurn !== null) {
    const favourite = turn.players
      .filter(player => player.playerId !== winnerId)
      .sort((left, right) => right.winPercent - left.winPercent)[0]
    if (favourite && favourite.winPercent >= BAD_BEAT_TURN_MIN && winnerTurn < 100 - BAD_BEAT_TURN_MIN + 5) {
      const loser = nameOf(favourite.playerId)
      return {
        kind: 'bad_beat',
        key: key('bad_beat'),
        title: 'Bad beat',
        detail: `${loser} ${loser === 'You' ? 'were' : 'was'} ${percent(favourite.winPercent)} before the river`,
        playerId: favourite.playerId,
      }
    }
  }
  return null
}

const RANK_TITLES: Record<number, string> = {
  4: 'Straight',
  5: 'Flush',
  6: 'Full house',
  7: 'Four of a kind',
  8: 'Straight flush',
  9: 'Royal flush',
}

function bestOf(cards: readonly Card[]): HandResult | null {
  if (cards.length < 5) return null
  try {
    return evaluateHand([...cards])
  } catch {
    return null
  }
}

function sameCard(left: Card, right: Card) {
  return left.rank === right.rank && left.suit === right.suit
}

export interface ShowdownHand {
  playerId: string
  holeCards: readonly Card[]
}

/**
 * Two big hands met and the bigger one won, no luck involved: a flush or
 * better lost at a showdown where the winner was not drawing (no swing story).
 * Only with one outright winner and every hand face up.
 */
export function detectCooler(
  handNumber: number,
  winners: readonly HandWinner[],
  hands: readonly ShowdownHand[],
  board: readonly Card[]
): MomentCallout | null {
  const winnerIds = new Set(winners.map(winner => winner.playerId))
  if (winnerIds.size !== 1 || board.length < 5) return null
  const winnerId = [...winnerIds][0]!
  const winnerHand = hands.find(hand => hand.playerId === winnerId)
  if (!winnerHand || winnerHand.holeCards.length !== 2) return null
  const winning = bestOf([...winnerHand.holeCards, ...board])
  if (!winning) return null
  let bestLoser: HandResult | null = null
  for (const hand of hands) {
    if (hand.playerId === winnerId || hand.holeCards.length !== 2) continue
    const result = bestOf([...hand.holeCards, ...board])
    if (result && (!bestLoser || result.rankIndex > bestLoser.rankIndex)) bestLoser = result
  }
  if (!bestLoser || bestLoser.rankIndex < 5) return null
  // A board that plays for both is a split, not a cooler.
  if (bestLoser.rankIndex === winning.rankIndex && bestLoser.cards.every(card => board.some(item => sameCard(item, card)))) return null
  return {
    kind: 'cooler',
    key: `${handNumber}:cooler:${winnerId}`,
    title: 'Cooler',
    detail: `${RANK_TITLES[winning.rankIndex] ?? winning.description} over ${(RANK_TITLES[bestLoser.rankIndex] ?? bestLoser.description).toLowerCase()}`,
    playerId: winnerId,
  }
}

export interface RareHand extends MomentCallout {
  kind: 'royal_flush' | 'straight_flush' | 'four_of_a_kind'
  /** The five cards that make it (they get the shimmer). */
  cards: Card[]
}

/**
 * A royal flush, a straight flush or four of a kind won at a showdown, made
 * with at least one of the winner's own cards (a hand the board plays for
 * everyone is nobody's moment). First winner wins the banner.
 */
export function detectRareHand(
  handNumber: number,
  winners: readonly HandWinner[],
  board: readonly Card[],
  nameOf: (playerId: string) => string
): RareHand | null {
  for (const winner of winners) {
    const cards = winner.winningCards ?? []
    if (cards.length !== 5) continue
    const result = bestOf(cards)
    if (!result || result.rankIndex < 7) continue
    const onBoard = (card: Card) => board.some(item => sameCard(item, card))
    if (cards.every(onBoard)) continue
    if (result.rankIndex === 7) {
      // Quads all on the board play for everyone too.
      const counts = new Map<string, number>()
      for (const card of cards) counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1)
      const quadRank = [...counts.entries()].find(([, count]) => count === 4)?.[0]
      if (quadRank && cards.filter(card => card.rank === quadRank).every(onBoard)) continue
    }
    const kind = result.rankIndex === 9 ? 'royal_flush' : result.rankIndex === 8 ? 'straight_flush' : 'four_of_a_kind'
    return {
      kind,
      key: `${handNumber}:${kind}:${winner.playerId}`,
      title: RANK_TITLES[result.rankIndex]!,
      detail: nameOf(winner.playerId),
      playerId: winner.playerId,
      cards: cards.map(card => ({ ...card })),
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// The payout: a big pot streams onto the winner's stack.
// ---------------------------------------------------------------------------

/** The everyday payout (DesktopPokerRoom3D's pot): launch window and each chip's slide. */
export const PAYOUT_STAGGER_SECONDS = 0.42
export const PAYOUT_FLIGHT_SECONDS = 0.6

export interface PayoutStream {
  /** Window over which the pot's chips leave, one after another. */
  staggerSeconds: number
  /** Each chip's slide to the winner's stack. */
  flightSeconds: number
  /** The winner's stack readout counts up over this long, so it ends with the last chip. */
  countMs: number
  big: boolean
}

export function getPayoutStream(potAmount: number, bigBlind: number, big: boolean): PayoutStream {
  if (!big) {
    return {
      staggerSeconds: PAYOUT_STAGGER_SECONDS,
      flightSeconds: PAYOUT_FLIGHT_SECONDS,
      countMs: Math.round((PAYOUT_STAGGER_SECONDS + PAYOUT_FLIGHT_SECONDS) * 1000),
      big: false,
    }
  }
  const blinds = bigBlind > 0 && Number.isFinite(potAmount) ? potAmount / bigBlind : 50
  // 50 big blinds sets off over 0.9 s; a monster pot over 1.3 s.
  const size = Math.min(1, Math.max(0, (blinds - 50) / 150))
  // (Close together and not too fast, so it reads as one pile being pushed, not chips thrown one by one.)
  const staggerSeconds = 0.88 + 0.4 * size
  const flightSeconds = 0.75
  return {
    staggerSeconds,
    flightSeconds,
    countMs: Math.round((staggerSeconds + flightSeconds) * 1000),
    big: true,
  }
}
