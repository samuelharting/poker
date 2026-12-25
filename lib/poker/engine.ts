import type {
  Card,
  BountyMetadata,
  InternalGameState,
  InternalPlayer,
  BettingRound,
  SeatPlayer,
  ShowCardsMode,
  SplitPotView,
  TableState,
} from './types'
import { freshShuffledDeck, dealCards } from './deck'
import {
  buildSidePots,
  calculateMinRaise,
  countActionablePlayers,
  countPlayersInHand,
  findPlayerIndex,
  isRoundComplete,
} from './betting'
import { compareHands, evaluateHand } from './evaluator'

export const RUN_IT_TWICE_VOTE_DURATION_MS = 12_000

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function cloneState(state: InternalGameState): InternalGameState {
  return JSON.parse(JSON.stringify(state)) as InternalGameState
}

function addAction(state: InternalGameState, message: string): void {
  state.recentActions = [message, ...state.recentActions].slice(0, 20)
}

export function setPlayerLastAction(
  state: InternalGameState,
  player: InternalPlayer,
  action: string
): void {
  state.actionSequence = (state.actionSequence ?? 0) + 1
  player.lastAction = action
  player.lastActionId = `${state.handNumber}:${state.actionSequence}`
}


function getActivePlayers(state: InternalGameState): InternalPlayer[] {
  return state.players.filter(
    p => p.status === 'active' || p.status === 'all_in'
  )
}

function seatIndexToPlayerIndex(
  players: InternalPlayer[],
  seatIndex: number
): number {
  return players.findIndex(p => p.seatIndex === seatIndex)
}

const SEAT_COUNT = 8

/** The nearest seat counter-clockwise (to the right) whose seat passes the test. */
function previousSeat(fromSeat: number, isEligible: (seat: number) => boolean): number {
  for (let i = 1; i <= SEAT_COUNT; i++) {
    const seat = (fromSeat - i + SEAT_COUNT) % SEAT_COUNT
    if (isEligible(seat)) return seat
  }
  return fromSeat
}

/** The nearest seat clockwise (to the left) whose seat passes the test. */
function followingSeat(fromSeat: number, isEligible: (seat: number) => boolean): number {
  for (let i = 1; i <= SEAT_COUNT; i++) {
    const seat = (fromSeat + i) % SEAT_COUNT
    if (isEligible(seat)) return seat
  }
  return fromSeat
}

/**
 * Button and blinds for the next hand, among the seats being dealt in.
 *
 * The big blind moves forward exactly one player every hand (the next player
 * dealt in after last hand's big blind), so nobody skips it when someone busts
 * or leaves, and nobody pays it twice in a row. The small blind is last hand's
 * big blind; if that player is gone the small blind is dead (nobody posts it).
 * The button sits just to the right of the blinds, always on a live player.
 * Heads-up the button posts the small blind (acts first preflop, last after).
 */
function chooseBlindPositions(
  s: InternalGameState,
  dealt: Set<number>
): { button: number; smallBlind: number | null; bigBlind: number } {
  const isDealt = (seat: number) => dealt.has(seat)
  const previous = s.blindPositions
  // Continue from last hand only if the button was not moved by hand since.
  const bigBlind = previous && previous.button === s.dealerSeatIndex
    ? followingSeat(previous.bigBlind, isDealt)
    : null

  if (bigBlind === null) {
    // First hand (or a reset): button to the next player, blinds after it.
    const buttonSeat = followingSeat(s.dealerSeatIndex, isDealt)
    if (dealt.size === 2) {
      return { button: buttonSeat, smallBlind: buttonSeat, bigBlind: followingSeat(buttonSeat, isDealt) }
    }
    const sb = followingSeat(buttonSeat, isDealt)
    return { button: buttonSeat, smallBlind: sb, bigBlind: followingSeat(sb, isDealt) }
  }

  if (dealt.size === 2) {
    const other = followingSeat(bigBlind, isDealt)
    return { button: other, smallBlind: other, bigBlind }
  }

  const smallBlind = previous!.bigBlind !== bigBlind && isDealt(previous!.bigBlind)
    ? previous!.bigBlind
    : null
  const button = previousSeat(smallBlind ?? bigBlind, seat => isDealt(seat) && seat !== bigBlind)
  return { button, smallBlind, bigBlind }
}

/** Find the next occupied seat index (clockwise) */
function nextSeatIndex(
  players: InternalPlayer[],
  fromSeatIndex: number,
  predicate: (p: InternalPlayer) => boolean
): number {
  const maxSeat = 8
  for (let i = 1; i <= maxSeat; i++) {
    const seat = (fromSeatIndex + i) % maxSeat
    const player = players.find(p => p.seatIndex === seat)
    if (player && predicate(player)) return seat
  }
  return fromSeatIndex
}

function isSevenTwoBountyHand(holeCards: InternalPlayer['holeCards']): boolean {
  if (holeCards.length !== 2) return false
  const ranks = new Set(holeCards.map(card => card.rank))
  return ranks.has('7') && ranks.has('2')
}

function isEligibleBountyPayer(player: InternalPlayer, recipientIds: Set<string>): boolean {
  if (recipientIds.has(player.id)) return false
  if (player.stack <= 0) return false

  // Only players who were actually dealt into the hand should pay the bounty.
  // This includes players who later folded, but excludes players who were never in the hand.
  if (player.holeCards.length !== 2) {
    return false
  }

  if (
    player.status === 'disconnected' ||
    player.status === 'waiting' ||
    player.status === 'sitting_out'
  ) {
    return false
  }

  return true
}

function formatBoardCards(cards: Card[]): string {
  return cards.map(card => `${card.rank}${card.suit[0]}`).join(' ')
}

function getRabbitHuntStartRound(state: InternalGameState): BettingRound | null {
  if (state.communityCards.length === 0) {
    return 'preflop'
  }
  if (state.communityCards.length === 3) {
    return 'flop'
  }
  if (state.communityCards.length === 4) {
    return 'turn'
  }

  if (state.round === 'preflop' || state.round === 'flop' || state.round === 'turn') {
    return state.round
  }

  return null
}

function applyRabbitHuntRunout(state: InternalGameState, force = false): boolean {
  if (
    (!force && !state.rabbitHuntingEnabled) ||
    state.communityCards.length >= 5 ||
    (state.rabbitCards?.length ?? 0) > 0
  ) {
    return false
  }

  const startRound = getRabbitHuntStartRound(state)
  if (!startRound) {
    return false
  }

  // The real board stays as played; the hunted streets live in rabbitCards.
  const reveals: string[] = []
  const rabbitCards: Card[] = []
  let currentRound: BettingRound | null = startRound

  while (state.communityCards.length + rabbitCards.length < 5) {
    switch (currentRound) {
      case 'preflop': {
        dealCards(state.deck, 1)
        const flop = dealCards(state.deck, 3)
        rabbitCards.push(...flop)
        reveals.push(`flop ${formatBoardCards(flop)}`)
        currentRound = 'flop'
        break
      }
      case 'flop': {
        dealCards(state.deck, 1)
        const turn = dealCards(state.deck, 1)
        rabbitCards.push(...turn)
        reveals.push(`turn ${formatBoardCards(turn)}`)
        currentRound = 'turn'
        break
      }
      case 'turn': {
        dealCards(state.deck, 1)
        const river = dealCards(state.deck, 1)
        rabbitCards.push(...river)
        reveals.push(`river ${formatBoardCards(river)}`)
        currentRound = 'river'
        break
      }
      default:
        return false
    }
  }

  if (reveals.length > 0) {
    state.rabbitCards = rabbitCards
    addAction(state, `Rabbit hunt: ${reveals.join(' | ')}`)
  }

  return reveals.length > 0
}

export function runRabbitHunt(state: InternalGameState): InternalGameState {
  const s = cloneState(state)

  if (
    s.phase !== 'between_hands' ||
    !s.winners?.length ||
    s.communityCards.length >= 5 ||
    (s.rabbitCards?.length ?? 0) > 0
  ) {
    throw new Error('Rabbit hunt is available after a folded hand before the river')
  }

  if (!applyRabbitHuntRunout(s, true)) {
    throw new Error('Rabbit hunt is available after a folded hand before the river')
  }

  return s
}

/**
 * Winners of a split pot in seat order starting left of the button: odd chips
 * go one at a time to the first of them (TDA).
 */
function orderFromButton(s: InternalGameState, playerIds: string[]): string[] {
  const distance = (id: string) => {
    const seat = s.players.find(player => player.id === id)?.seatIndex ?? 0
    return (seat - s.dealerSeatIndex - 1 + SEAT_COUNT * 2) % SEAT_COUNT
  }
  return [...playerIds].sort((a, b) => distance(a) - distance(b))
}

/** Split a pot evenly; leftover chips go one each to the first winners left of the button. */
function splitPotShares(s: InternalGameState, amount: number, winnerIds: string[]): Array<[string, number]> {
  const ordered = orderFromButton(s, winnerIds)
  const share = Math.floor(amount / ordered.length)
  const remainder = amount - share * ordered.length
  return ordered.map((id, index) => [id, share + (index < remainder ? 1 : 0)])
}

function splitAmountByWeight(
  amount: number,
  recipients: string[],
  recipientWeights: Map<string, number>
): Map<string, number> {
  const shares = new Map<string, number>()
  if (amount <= 0 || recipients.length === 0) {
    return shares
  }

  const totalWeight = recipients.reduce((sum, id) => sum + (recipientWeights.get(id) ?? 0), 0)
  if (totalWeight <= 0) {
    const evenShare = Math.floor(amount / recipients.length)
    let remainder = amount - evenShare * recipients.length
    for (const id of recipients) {
      shares.set(id, evenShare)
    }
    for (let i = 0; i < remainder; i += 1) {
      const id = recipients[i % recipients.length]!
      shares.set(id, (shares.get(id) ?? 0) + 1)
    }
    return shares
  }

  let remaining = amount
  for (const id of recipients) {
    const share = Math.floor(((recipientWeights.get(id) ?? 0) * amount) / totalWeight)
    shares.set(id, share)
    remaining -= share
  }

  for (let i = 0; i < remaining; i += 1) {
    const id = recipients[i % recipients.length]!
    shares.set(id, (shares.get(id) ?? 0) + 1)
  }

  return shares
}

function applyBountyPayout(
  state: InternalGameState,
  winnerTotals: Map<string, number>
): BountyMetadata {
  const bySmallBlind = state.sevenTwoBountyMode === 'small_blind'
  if (!state.sevenTwoRuleEnabled || (!bySmallBlind && !(state.sevenTwoBountyPercent > 0))) {
    return {
      active: false,
      amount: 0,
      percentage: state.sevenTwoBountyPercent,
      contributors: [],
      recipientPlayerIds: [],
      reason: state.sevenTwoRuleEnabled ? '7-2 bounty set to 0%' : '7-2 rule disabled',
    }
  }

  const recipientPlayerIds = Array.from(winnerTotals.keys()).filter(id => {
    const idx = findPlayerIndex(state.players, id)
    return idx >= 0 && isSevenTwoBountyHand(state.players[idx]!.holeCards)
  })

  if (recipientPlayerIds.length === 0) {
    return {
      active: false,
      amount: 0,
      percentage: state.sevenTwoBountyPercent,
      contributors: [],
      recipientPlayerIds,
      reason: 'No 7-2 hand in winner list',
    }
  }

  const recipientSet = new Set(recipientPlayerIds)
  const contributors = state.players.filter(player => isEligibleBountyPayer(player, recipientSet))
  if (contributors.length === 0) {
    return {
      active: false,
      amount: 0,
      percentage: state.sevenTwoBountyPercent,
      contributors: [],
      recipientPlayerIds,
      reason: 'No eligible bounty contributors',
    }
  }

  const bountyContribution = bySmallBlind
    ? Math.max(1, state.smallBlind)
    : Math.max(1, Math.floor((state.startingStack * state.sevenTwoBountyPercent) / 100))

  let amount = 0
  const contributorIds: string[] = []
  for (const player of contributors) {
    const contribution = Math.min(bountyContribution, player.stack)
    player.stack -= contribution
    if (contribution > 0) {
      amount += contribution
      contributorIds.push(player.id)
    }
  }

  if (amount === 0) {
    return {
      active: false,
      amount: 0,
      percentage: state.sevenTwoBountyPercent,
      contributors: contributorIds,
      recipientPlayerIds,
      reason: 'No eligible bounty contributor had chips',
    }
  }

  const weightedRecipients = recipientPlayerIds.sort((a, b) => {
    const diff = (winnerTotals.get(b) ?? 0) - (winnerTotals.get(a) ?? 0)
    if (diff !== 0) return diff
    return a.localeCompare(b)
  })
  const recipientShare = splitAmountByWeight(amount, weightedRecipients, winnerTotals)

  for (const [recipientId, share] of recipientShare) {
    const idx = findPlayerIndex(state.players, recipientId)
    if (idx >= 0) {
      state.players[idx]!.stack += share
    }
  }

  return {
    active: true,
    amount,
    percentage: state.sevenTwoBountyPercent,
    contributors: contributorIds,
    recipientPlayerIds,
    reason: bySmallBlind
      ? `${recipientPlayerIds.length} winner(s) with 7-2 collected one small blind (${bountyContribution}) from each eligible opponent`
      : `${recipientPlayerIds.length} winner(s) with 7-2 collected ${state.sevenTwoBountyPercent}% of the table buy-in from each eligible opponent`,
  }
}

function applyHandPayouts(
  state: InternalGameState,
  winnerTotals: Map<string, number>,
  winnerDescriptions: Map<string, string>,
  winnerCards: Map<string, Card[]> = new Map()
): void {
  for (const [playerId, amount] of Array.from(winnerTotals.entries())) {
    const idx = findPlayerIndex(state.players, playerId)
    if (idx >= 0) {
      state.players[idx]!.stack += amount
      state.players[idx]!.lastAction = `Won $${amount}`
    }
  }

  const bounty = applyBountyPayout(state, winnerTotals)

  state.bounty = bounty

  state.winners = Array.from(winnerTotals.entries()).map(([playerId, amount]) => ({
    playerId,
    amount,
    handDescription: winnerDescriptions.get(playerId),
    winningCards: winnerCards.get(playerId),
  }))

  if (bounty.active) {
    addAction(
      state,
      `${bounty.recipientPlayerIds
        .map(id => state.players.find(player => player.id === id)?.nickname ?? 'Player')
        .join(', ')} won the 7-2 bounty $${bounty.amount}`
    )
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Initialize a fresh game state for a room.
 * Players may already be sitting; this just sets up the structure.
 */
export function createInitialGameState(
  roomCode: string,
  smallBlind = 10,
  bigBlind = 20,
  startingStack = 1000,
  actionTimerDuration = 13000
): InternalGameState {
  return {
    roomCode,
    phase: 'waiting',
    round: null,
    players: [],
    deck: [],
    communityCards: [],
    pots: [],
    totalPot: 0,
    currentBet: 0,
    lastRaiseSize: bigBlind,
    minRaise: bigBlind * 2,
    actingPlayerId: null,
    actingPlayerIndex: -1,
    dealerSeatIndex: 0,
    smallBlind,
    bigBlind,
    startingStack,
    actionTimerStart: null,
    actionTimerDuration,
    rabbitHuntingEnabled: false,
    sevenTwoRuleEnabled: true,
    sevenTwoBountyPercent: 2,
    handNumber: 0,
    actionSequence: 0,
    recentActions: [],
  }
}

/**
 * Start a new hand.
 * Assigns dealer button, posts blinds, deals hole cards.
 */
export function startHand(state: InternalGameState): InternalGameState {
  const s = cloneState(state)

  const eligible = s.players.filter(
    p => p.stack > 0 && p.status !== 'sitting_out' && p.status !== 'disconnected'
  )

  if (eligible.length < 2) {
    throw new Error('Need at least 2 players with chips to start a hand')
  }

  // Reset per-hand state
  s.phase = 'in_hand'
  s.round = 'preflop'
  s.communityCards = []
  s.rabbitCards = undefined
  s.pots = []
  s.totalPot = 0
  s.currentBet = s.bigBlind
  s.lastRaiseSize = s.bigBlind
  s.minRaise = s.bigBlind * 2
  s.winners = undefined
  s.bounty = undefined
  s.showdownAt = undefined
  s.runItTwice = undefined
  s.splitPot = undefined
  s.allInRunout = undefined
  s.handNumber += 1

  // Reset all players
  for (const player of s.players) {
    player.bet = 0
    player.totalInPot = 0
    player.holeCards = []
    player.hasActedThisRound = false
    player.actedAtBet = undefined
    player.lastAction = undefined
    player.lastActionId = undefined
    player.isDealer = false
    player.isSB = false
    player.isBB = false
    player.showCards = 'none'
    if (player.stack > 0 && player.status !== 'sitting_out' && player.status !== 'disconnected') {
      player.status = 'active'
    } else if (player.stack === 0) {
      player.status = 'sitting_out'
    }
  }

  const { button, smallBlind: sbSeatIndex, bigBlind: bbSeatIndex } = chooseBlindPositions(
    s,
    new Set(eligible.map(player => player.seatIndex))
  )
  s.dealerSeatIndex = button
  s.blindPositions = { button, smallBlind: sbSeatIndex, bigBlind: bbSeatIndex }

  // Assign dealer, SB, BB
  const dealerPlayerIdx = seatIndexToPlayerIndex(s.players, s.dealerSeatIndex)
  if (dealerPlayerIdx >= 0) {
    s.players[dealerPlayerIdx]!.isDealer = true
  }

  const sbPlayerIdx = sbSeatIndex === null ? -1 : seatIndexToPlayerIndex(s.players, sbSeatIndex)
  const bbPlayerIdx = seatIndexToPlayerIndex(s.players, bbSeatIndex)

  // Post small blind (none when it is dead: last hand's big blind left or busted)
  if (sbPlayerIdx >= 0) {
    const sbPlayer = s.players[sbPlayerIdx]!
    s.players[sbPlayerIdx]!.isSB = true
    const sbAmount = Math.min(s.smallBlind, sbPlayer.stack)
    sbPlayer.bet = sbAmount
    sbPlayer.totalInPot = sbAmount
    sbPlayer.stack -= sbAmount
    if (sbPlayer.stack === 0) sbPlayer.status = 'all_in'
    addAction(s, `${sbPlayer.nickname} posts small blind $${sbAmount}`)
  }

  // Post big blind
  if (bbPlayerIdx >= 0) {
    const bbPlayer = s.players[bbPlayerIdx]!
    s.players[bbPlayerIdx]!.isBB = true
    const bbAmount = Math.min(s.bigBlind, bbPlayer.stack)
    bbPlayer.bet = bbAmount
    bbPlayer.totalInPot = bbAmount
    bbPlayer.stack -= bbAmount
    if (bbPlayer.stack === 0) bbPlayer.status = 'all_in'
    addAction(s, `${bbPlayer.nickname} posts big blind $${bbAmount}`)
  }

  // Deal hole cards (2 per player, in seat order)
  s.deck = freshShuffledDeck()
  for (const player of eligible) {
    const idx = findPlayerIndex(s.players, player.id)
    if (idx >= 0) {
      s.players[idx]!.holeCards = dealCards(s.deck, 2)
    }
  }

  // First to act preflop = player after BB
  const firstActSeatIndex = nextSeatIndex(
    s.players,
    bbSeatIndex,
    p => p.status === 'active' && p.stack > 0
  )
  const firstActIdx = seatIndexToPlayerIndex(s.players, firstActSeatIndex)
  const firstActor = firstActIdx >= 0 ? s.players[firstActIdx]! : null

  s.totalPot = s.players.reduce((sum, p) => sum + p.totalInPot, 0)
  addAction(s, `Hand #${s.handNumber} started`)

  if (firstActor && firstActor.status === 'active' && firstActor.stack > 0 && !nobodyLeftToAnswer(s)) {
    s.actingPlayerId = firstActor.id
    s.actingPlayerIndex = firstActIdx
    s.actionTimerStart = Date.now()
    return s
  }

  // The blinds put everyone (or everyone but one player, who already covers
  // them) all-in: there is nothing to decide, so run the board out
  // instead of handing the turn to an all-in player (which stalls the hand).
  s.actingPlayerId = null
  s.actingPlayerIndex = -1
  s.actionTimerStart = null
  return advanceRound(s)
}

/**
 * Whether this player may put in more than a call right now (raise, or an
 * all-in bigger than the call). No-Limit rules (TDA / Robert's Rules):
 * - they must have chips beyond the call, and someone else must be able to
 *   answer (not everyone else all-in);
 * - a player who has not acted yet this street may always raise;
 * - a player who already acted may raise again only once the bet has grown
 *   by at least a full raise since they acted. An all-in for less than a full
 *   raise does not reopen the betting to them (they may only call or fold),
 *   but several short all-ins that add up to a full raise do.
 */
function playerMayRaise(state: InternalGameState, player: InternalPlayer): boolean {
  if (player.status !== 'active' || player.stack <= 0) return false
  if (player.stack <= Math.max(0, state.currentBet - player.bet)) return false
  const othersCanAnswer = state.players.some(other => (
    other.id !== player.id && other.status === 'active' && other.stack > 0
  ))
  if (!othersCanAnswer) return false
  if (!player.hasActedThisRound) return true
  const fullRaise = Math.max(state.lastRaiseSize, state.bigBlind)
  return state.currentBet - (player.actedAtBet ?? 0) >= fullRaise
}

/** True when it is this player's turn and they may raise (not just call or fold). */
export function canPlayerRaise(state: InternalGameState, playerId: string): boolean {
  if (state.phase !== 'in_hand' || state.actingPlayerId !== playerId) return false
  const player = state.players.find(candidate => candidate.id === playerId)
  return Boolean(player) && playerMayRaise(state, player!)
}

function bettingNotReopenedError(state: InternalGameState, player: InternalPlayer): Error {
  const othersCanAnswer = state.players.some(other => (
    other.id !== player.id && other.status === 'active' && other.stack > 0
  ))
  return new Error(othersCanAnswer
    ? 'The all-in was less than a full raise, so betting is not reopened to you: call or fold'
    : 'Everyone else is all-in: you can only call or fold')
}

/**
 * Process a player action (fold, check, call, raise, all_in).
 * Returns new state or throws on invalid action.
 */
export function processAction(
  state: InternalGameState,
  playerId: string,
  action: 'fold' | 'check' | 'call' | 'raise' | 'all_in',
  amount?: number
): InternalGameState {
  const s = cloneState(state)

  if (s.actingPlayerId !== playerId) {
    throw new Error(`Not your turn. Acting player is ${s.actingPlayerId}`)
  }

  const playerIdx = findPlayerIndex(s.players, playerId)
  if (playerIdx < 0) throw new Error('Player not found')

  const player = s.players[playerIdx]!

  if (player.status !== 'active') {
    throw new Error(`Player ${player.nickname} cannot act (status: ${player.status})`)
  }

  const mayRaise = playerMayRaise(s, player)
  player.hasActedThisRound = true
  player.lastAction = undefined
  player.lastActionId = undefined

  switch (action) {
    case 'fold': {
      player.status = 'folded'
      setPlayerLastAction(s, player, 'Folded')
      addAction(s, `${player.nickname} folds`)

      // Check if everyone else folded
      const playersLeft = getActivePlayers(s)
      if (playersLeft.length === 1) {
        // Award pot to last player
        return awardLastPlayer(s, playersLeft[0]!.id)
      }
      break
    }

    case 'check': {
      if (player.bet < s.currentBet) {
        throw new Error(
          `Cannot check, must call $${s.currentBet - player.bet} or fold`
        )
      }
      setPlayerLastAction(s, player, 'Checked')
      addAction(s, `${player.nickname} checks`)
      break
    }

    case 'call': {
      const callAmount = Math.min(s.currentBet - player.bet, player.stack)
      player.bet += callAmount
      player.totalInPot += callAmount
      player.stack -= callAmount
      if (player.stack === 0) {
        player.status = 'all_in'
        setPlayerLastAction(s, player, 'All-in')
        addAction(s, `${player.nickname} calls all-in $${player.totalInPot}`)
      } else {
        setPlayerLastAction(s, player, `Called $${callAmount}`)
        addAction(s, `${player.nickname} calls $${callAmount}`)
      }
      break
    }

    case 'raise': {
      if (amount === undefined) throw new Error('Raise amount required')
      // A "raise" for the whole stack is an all-in: it may be a call for less
      // or an incomplete raise, and must follow the all-in rules (never lower
      // the bet to match, never reopen the betting on a short raise).
      if (amount === player.stack + player.bet) {
        return processAction(state, playerId, 'all_in')
      }
      if (!Number.isFinite(amount) || !Number.isInteger(amount)) {
        throw new Error('Raise amount must be a whole number of chips')
      }
      const raiseExtra = amount - player.bet
      if (raiseExtra > player.stack) {
        throw new Error(`Not enough chips: need $${raiseExtra}, have $${player.stack}`)
      }
      if (!mayRaise) {
        throw bettingNotReopenedError(s, player)
      }
      const minRaise = calculateMinRaise(s.currentBet, s.lastRaiseSize, s.bigBlind)
      if (amount < minRaise) {
        throw new Error(`Minimum ${s.currentBet > 0 ? 'raise' : 'bet'} is $${minRaise}, got $${amount}`)
      }
      const oldBet = s.currentBet
      s.lastRaiseSize = amount - oldBet
      s.currentBet = amount
      s.minRaise = calculateMinRaise(s.currentBet, s.lastRaiseSize, s.bigBlind)
      player.stack -= raiseExtra
      player.bet = amount
      player.totalInPot += raiseExtra
      if (player.stack === 0) {
        player.status = 'all_in'
        setPlayerLastAction(s, player, `All-in $${amount}`)
      } else {
        setPlayerLastAction(s, player, `Raised $${amount}`)
      }
      // Reset other players' hasActedThisRound so they can re-act
      for (const p of s.players) {
        if (p.id !== playerId && (p.status === 'active' || p.status === 'all_in')) {
          if (p.status === 'active') p.hasActedThisRound = false
        }
      }
      addAction(s, `${player.nickname} raises to $${amount}`)
      break
    }

    case 'all_in': {
      const allInAmount = player.stack + player.bet
      const oldCurrentBet = s.currentBet
      if (allInAmount > oldCurrentBet && !mayRaise) {
        throw bettingNotReopenedError(s, player)
      }
      player.totalInPot += player.stack
      player.bet = allInAmount
      player.stack = 0
      player.status = 'all_in'
      setPlayerLastAction(s, player, `All-in $${allInAmount}`)

      // If this all-in constitutes a raise, update current bet
      if (allInAmount > oldCurrentBet) {
        const raiseSize = allInAmount - oldCurrentBet
        // A full raise reopens the betting to everyone; a short one does not
        // (players who already acted may only call it or fold).
        if (raiseSize >= Math.max(s.lastRaiseSize, s.bigBlind)) {
          s.lastRaiseSize = raiseSize
          for (const p of s.players) {
            if (p.id !== playerId && p.status === 'active') {
              p.hasActedThisRound = false
            }
          }
        }
        s.currentBet = allInAmount
      }
      s.minRaise = calculateMinRaise(s.currentBet, s.lastRaiseSize, s.bigBlind)

      addAction(s, `${player.nickname} goes all-in for $${allInAmount}`)
      break
    }
  }

  // Remember the bet this player answered: only a full raise past it reopens
  // the betting to them.
  if (player.status !== 'folded') {
    player.actedAtBet = s.currentBet
  }

  s.totalPot = s.players.reduce((sum, p) => sum + p.totalInPot, 0)
  s.actionTimerStart = null

  // Advance to next actor or next round
  return advanceAction(s)
}

/**
 * True when one player still has chips behind, everyone else in the hand is
 * all-in, and that player's bet already covers them (a big blind facing a
 * shove for less, a small blind facing a shorter big blind). They have nothing
 * to decide: asking them could only get a won hand folded by a timeout.
 */
function nobodyLeftToAnswer(state: InternalGameState): boolean {
  const live = getActivePlayers(state)
  const canAct = live.filter(player => player.status === 'active' && player.stack > 0)
  if (live.length < 2 || canAct.length !== 1) return false
  const last = canAct[0]!
  // Folded players count too: calling a raise whose maker left wins their chips.
  return state.players.every(player => player.bet <= last.bet)
}

/** Move action to next player, or advance to next betting round. */
function advanceAction(state: InternalGameState): InternalGameState {
  const s = state

  // Check if only one player remains
  const playersInHand = getActivePlayers(s)
  if (playersInHand.length <= 1) {
    if (playersInHand.length === 1) {
      return awardLastPlayer(s, playersInHand[0]!.id)
    }
    return s
  }

  if (nobodyLeftToAnswer(s)) {
    return advanceRound(s)
  }

  // Check if round is complete
  const activePlayers = s.players.filter(p => p.status === 'active' && p.stack > 0)

  if (activePlayers.length === 0 || isRoundComplete(s.players.filter(p => p.status === 'active'), s.currentBet)) {
    // Also check: if all remaining are all-in or only 1 actionable
    if (activePlayers.length <= 1 && countPlayersInHand(s.players) >= 2) {
      return advanceRound(s)
    }
    if (isRoundComplete(s.players.filter(p => p.status === 'active' && p.stack > 0), s.currentBet)) {
      return advanceRound(s)
    }
  }

  // Find next player to act: anyone who has not acted yet, and anyone who did
  // act but now faces more (an all-in for less than a full raise leaves them
  // owing the difference: they may call it or fold, never be skipped).
  let nextIdx = s.actingPlayerIndex
  let found = false
  for (let i = 1; i <= s.players.length; i++) {
    const idx = (s.actingPlayerIndex + i) % s.players.length
    const p = s.players[idx]!
    if (p.status === 'active' && p.stack > 0 && (!p.hasActedThisRound || p.bet < s.currentBet)) {
      nextIdx = idx
      found = true
      break
    }
  }

  if (!found) {
    return advanceRound(s)
  }

  s.actingPlayerIndex = nextIdx
  s.actingPlayerId = s.players[nextIdx]!.id
  s.actionTimerStart = Date.now()

  return s
}

/**
 * Fold a player who is leaving the hand (kicked, left, moved to the rail),
 * whether or not it is their turn. The acting player folds through the normal
 * flow; anyone else is folded in place, and the pot is awarded at once when
 * that leaves a single contender. All-in players are untouched: their chips
 * are already committed and they can still win what they are eligible for.
 */
export function foldLeavingPlayer(
  state: InternalGameState,
  playerId: string
): InternalGameState {
  if (state.phase !== 'in_hand') return state

  const playerIdx = findPlayerIndex(state.players, playerId)
  if (playerIdx < 0 || state.players[playerIdx]!.status !== 'active') return state

  if (state.actingPlayerId === playerId) {
    return processAction(state, playerId, 'fold')
  }

  const s = cloneState(state)
  const player = s.players[playerIdx]!
  player.status = 'folded'
  player.hasActedThisRound = true
  setPlayerLastAction(s, player, 'Folded')
  addAction(s, `${player.nickname} folds`)

  const playersLeft = getActivePlayers(s)
  if (playersLeft.length === 1) {
    return awardLastPlayer(s, playersLeft[0]!.id)
  }

  return closeDecidedBetting(s)
}

/**
 * Someone other than the player on turn just stopped being able to bet (left,
 * or has no chips behind). If that leaves the player on turn alone against
 * all-ins they already cover, there is nothing to ask them: run the board out.
 */
export function closeDecidedBetting(state: InternalGameState): InternalGameState {
  if (state.phase !== 'in_hand' || !state.actingPlayerId || !nobodyLeftToAnswer(state)) return state
  return advanceRound(state)
}

/**
 * Advance to the next betting round (flop → turn → river → showdown).
 * Deals community cards and resets bets.
 */
export function advanceRound(state: InternalGameState): InternalGameState {
  return advanceRoundStep(state, false)
}

/** How long each beat of a paced all-in runout holds before the next card. */
export const ALL_IN_RUNOUT_TABLED_MS = 1_900
/**
 * Hold after a declined (or timed out) run-it-twice vote. The hands stay face
 * down during the vote, so they flip only now: the full tabled beat.
 */
export const ALL_IN_RUNOUT_AFTER_VOTE_MS = ALL_IN_RUNOUT_TABLED_MS
export const ALL_IN_RUNOUT_FLOP_MS = 2_300
export const ALL_IN_RUNOUT_TURN_MS = 2_300
export const ALL_IN_RUNOUT_RIVER_MS = 1_700

function getAllInRunoutHoldMs(round: BettingRound | null, justTabled: boolean, afterVote = false): number {
  if (justTabled) return afterVote ? ALL_IN_RUNOUT_AFTER_VOTE_MS : ALL_IN_RUNOUT_TABLED_MS
  if (round === 'flop') return ALL_IN_RUNOUT_FLOP_MS
  if (round === 'turn') return ALL_IN_RUNOUT_TURN_MS
  return ALL_IN_RUNOUT_RIVER_MS
}

function pauseForAllInRunout(s: InternalGameState, justTabled: boolean): InternalGameState {
  s.allInRunout = {
    nextStreetAt: Date.now() + getAllInRunoutHoldMs(s.round, justTabled, Boolean(s.runItTwice)),
  }
  s.actingPlayerId = null
  s.actingPlayerIndex = -1
  s.actionTimerStart = null
  return s
}

type ClosableState = {
  phase: InternalGameState['phase']
  actingPlayerId: string | null
  currentBet: number
  runItTwice?: InternalGameState['runItTwice']
  players: ReadonlyArray<Pick<InternalPlayer, 'status' | 'stack' | 'bet'> & { holeCards?: unknown[]; hasCards?: boolean }>
}

/**
 * True once no more betting can happen this hand: at least two players are
 * still live, nobody holds the action, and at most one live player could
 * still bet (everyone else is all-in) with that player's bet already matched.
 * From here the board only runs out, so the hands are tabled.
 */
export function isBettingClosed(state: ClosableState): boolean {
  if (state.phase !== 'in_hand' || state.actingPlayerId) {
    return false
  }
  if (state.runItTwice && state.runItTwice.status === 'accepted') {
    return false
  }
  const live = state.players.filter(player => (
    (player.status === 'active' || player.status === 'all_in') &&
    (player.hasCards ?? (player.holeCards?.length ?? 0) > 0)
  ))
  if (live.length < 2) {
    return false
  }
  const actionable = live.filter(player => player.status === 'active' && player.stack > 0)
  if (actionable.length > 1) {
    return false
  }
  return actionable.every(player => player.bet >= state.currentBet)
}

/**
 * True when the live hands are face up for the whole table: betting is closed
 * and no run-it-twice vote is pending. The players decide on running it twice
 * blind; the cards flip once the vote is settled (yes, no or timed out).
 */
export function isHandTabled(state: ClosableState): boolean {
  return isBettingClosed(state) && state.runItTwice?.status !== 'voting'
}

/**
 * Deal the next street of a paced all-in runout (or resolve the showdown
 * after the river). Returns the state unchanged when no runout is pending.
 */
export function advanceAllInRunout(state: InternalGameState): InternalGameState {
  if (state.phase !== 'in_hand' || !state.allInRunout) {
    return state
  }
  const s = cloneState(state)
  s.allInRunout = undefined
  return advanceRoundStep(s, true)
}

function advanceRoundStep(state: InternalGameState, continuingRunout: boolean): InternalGameState {
  const s = cloneState(state)
  s.allInRunout = undefined

  // Collect bets into pots (an uncalled bet goes back first)
  refundUnclaimableChips(s)
  s.pots = buildSidePots(s.players)
  s.totalPot = s.pots.reduce((sum, p) => sum + p.amount, 0)

  // Reset per-round state
  for (const player of s.players) {
    player.bet = 0
    player.hasActedThisRound = false
    player.actedAtBet = undefined
  }
  s.currentBet = 0
  s.lastRaiseSize = s.bigBlind
  s.minRaise = s.bigBlind

  const playersInHand = getActivePlayers(s)

  // If only 1 or fewer players can act, run out the board automatically
  const actionable = countActionablePlayers(s.players)

  // Pause a true heads-up all-in before dealing another street. The room owns
  // the vote and will only resume with two boards after both players consent.
  if (
    !continuingRunout &&
    !s.runItTwice &&
    s.communityCards.length < 5 &&
    playersInHand.length === 2 &&
    actionable <= 1 &&
    playersInHand.every(player => !player.isBot)
  ) {
    const now = Date.now()
    s.runItTwice = {
      status: 'voting',
      eligiblePlayerIds: playersInHand.map(player => player.id),
      votes: {},
      sharedCardCount: s.communityCards.length,
      expiresAt: now + RUN_IT_TWICE_VOTE_DURATION_MS,
    }
    s.actingPlayerId = null
    s.actingPlayerIndex = -1
    s.actionTimerStart = null
    addAction(s, 'Run it twice offered to both players')
    return s
  }

  // Betting just closed with a board still to come: table the hands and hold
  // a beat before the next card so the table can see who is ahead.
  if (
    s.pacedRunout &&
    !continuingRunout &&
    s.round !== 'river' &&
    actionable <= 1 &&
    playersInHand.length >= 2
  ) {
    return pauseForAllInRunout(s, true)
  }

  switch (s.round) {
    case 'preflop': {
      s.round = 'flop'
      // Burn + deal 3
      dealCards(s.deck, 1) // burn
      s.communityCards = dealCards(s.deck, 3)
      addAction(s, `Flop: ${s.communityCards.map(c => `${c.rank}${c.suit[0]}`).join(' ')}`)
      break
    }
    case 'flop': {
      s.round = 'turn'
      dealCards(s.deck, 1) // burn
      s.communityCards.push(...dealCards(s.deck, 1))
      addAction(s, `Turn: ${s.communityCards[3]!.rank}${s.communityCards[3]!.suit[0]}`)
      break
    }
    case 'turn': {
      s.round = 'river'
      dealCards(s.deck, 1) // burn
      s.communityCards.push(...dealCards(s.deck, 1))
      addAction(s, `River: ${s.communityCards[4]!.rank}${s.communityCards[4]!.suit[0]}`)
      break
    }
    case 'river': {
      return resolveShowdown(s)
    }
    default:
      return s
  }

  // If all remaining players are all-in, run out the board
  if (actionable <= 1 && playersInHand.length >= 2) {
    if (s.pacedRunout) {
      return pauseForAllInRunout(s, false)
    }
    return advanceRound(s)
  }

  // First to act post-flop = first active player left of dealer
  const firstActSeat = nextSeatIndex(
    s.players,
    s.dealerSeatIndex,
    p => p.status === 'active' && p.stack > 0
  )
  const firstActIdx = seatIndexToPlayerIndex(s.players, firstActSeat)

  if (firstActIdx >= 0) {
    s.actingPlayerId = s.players[firstActIdx]!.id
    s.actingPlayerIndex = firstActIdx
    s.actionTimerStart = Date.now()
  } else {
    s.actingPlayerId = null
    s.actingPlayerIndex = -1
  }

  return s
}

/**
 * Chips put in above what any player still in the hand put in can never be
 * won by anyone: a player who bet, was called all-in for less, and then left
 * or was folded out. They go back to whoever put them in (an uncalled bet)
 * instead of vanishing from the side pots.
 */
function refundUnclaimableChips(s: InternalGameState, returnUncalled = true): void {
  const contenders = s.players.filter(player => player.status !== 'folded' && player.holeCards.length === 2)
  if (contenders.length === 0) return
  const refund = (player: InternalPlayer, cap: number) => {
    if (player.totalInPot <= cap) return
    const excess = player.totalInPot - cap
    player.totalInPot = cap
    player.bet = Math.max(0, player.bet - excess)
    player.stack += excess
    addAction(s, `$${excess} uncalled returned to ${player.nickname}`)
  }
  const cap = Math.max(...contenders.map(player => player.totalInPot))
  for (const player of s.players) refund(player, cap)

  // The uncalled part of the biggest bet (more than anyone else put in) goes
  // straight back to the bettor before the showdown: it is never part of a
  // pot, never "won". (A hand won by folds pays the winner every chip anyway.)
  if (!returnUncalled || contenders.length < 2) return
  const ranked = [...s.players].sort((a, b) => b.totalInPot - a.totalInPot)
  const top = ranked[0]
  const second = ranked[1]?.totalInPot ?? 0
  if (top && top.totalInPot > second) refund(top, second)
}

/**
 * Award all pots to the last remaining player (everyone else folded).
 */
function awardLastPlayer(
  state: InternalGameState,
  winnerId: string
): InternalGameState {
  const s = state
  if (s.phase === 'between_hands' && s.winners) {
    return s
  }

  const winnerIdx = findPlayerIndex(s.players, winnerId)
  if (winnerIdx < 0) return s

  const winner = s.players[winnerIdx]!
  refundUnclaimableChips(s, false)

  // Build final pots
  s.pots = buildSidePots(s.players)
  s.totalPot = s.pots.reduce((sum, p) => sum + p.amount, 0)

  // Award everything
  const winnerTotals = new Map<string, number>([[winnerId, s.totalPot]])
  const winnerDescriptions = new Map<string, string>()
  const winnerCards = new Map<string, Card[]>()
  if (winner.holeCards.length === 2 && s.communityCards.length >= 3) {
    const result = evaluateHand([...winner.holeCards, ...s.communityCards])
    winnerDescriptions.set(winnerId, result.description)
    winnerCards.set(winnerId, result.cards)
  }
  applyHandPayouts(s, winnerTotals, winnerDescriptions, winnerCards)
  addAction(s, `${winner.nickname} wins $${s.totalPot}`)
  applyRabbitHuntRunout(s)
  s.allInRunout = undefined
  // A pending run-it-twice vote dies with the hand: it must never pay out again.
  if (s.runItTwice?.status === 'voting') {
    s.runItTwice = undefined
  }
  s.phase = 'between_hands'
  s.round = null
  s.actingPlayerId = null
  s.actingPlayerIndex = -1
  return s
}

function dealRunItTwiceBoard(state: InternalGameState, sharedCards: Card[]): Card[] {
  const board = [...sharedCards]

  if (board.length === 0) {
    dealCards(state.deck, 1)
    board.push(...dealCards(state.deck, 3))
  }

  if (board.length === 3) {
    dealCards(state.deck, 1)
    board.push(...dealCards(state.deck, 1))
  }

  if (board.length === 4) {
    dealCards(state.deck, 1)
    board.push(...dealCards(state.deck, 1))
  }

  return board
}

function resolveRunItTwiceBoards(state: InternalGameState): InternalGameState {
  const s = cloneState(state)
  const voteState = s.runItTwice
  if (!voteState || voteState.status !== 'voting') {
    throw new Error('Run it twice is not awaiting votes')
  }

  refundUnclaimableChips(s)
  s.pots = buildSidePots(s.players)
  s.totalPot = s.pots.reduce((sum, pot) => sum + pot.amount, 0)

  const sharedCards = [...s.communityCards]
  const boards = [
    dealRunItTwiceBoard(s, sharedCards),
    dealRunItTwiceBoard(s, sharedCards),
  ]
  const combinedWinnerTotals = new Map<string, number>()
  const combinedWinnerDescriptions = new Map<string, string>()
  const combinedWinnerCards = new Map<string, Card[]>()
  const boardWinnerTotals = boards.map(() => new Map<string, number>())
  const boardWinnerDescriptions = boards.map(() => new Map<string, string>())
  const boardWinnerCards = boards.map(() => new Map<string, Card[]>())

  for (const pot of s.pots) {
    const boardShares = [Math.ceil(pot.amount / 2), Math.floor(pot.amount / 2)]

    boards.forEach((board, boardIndex) => {
      const potAmount = boardShares[boardIndex] ?? 0
      if (potAmount <= 0) {
        return
      }

      const contenders = pot.eligiblePlayerIds
        .map(playerId => {
          const player = s.players.find(candidate => candidate.id === playerId)
          if (!player || player.holeCards.length !== 2) {
            return null
          }

          return {
            playerId,
            result: evaluateHand([...player.holeCards, ...board]),
          }
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
        .sort((a, b) => compareHands(b.result, a.result))

      if (contenders.length === 0) {
        return
      }

      const bestResult = contenders[0]!.result
      const winners = contenders.filter(({ result }) => compareHands(result, bestResult) === 0)
      const shares = new Map(splitPotShares(s, potAmount, winners.map(winner => winner.playerId)))

      winners.forEach(winner => {
        const playerId = winner.playerId
        const amount = shares.get(playerId) ?? 0
        boardWinnerTotals[boardIndex]!.set(
          playerId,
          (boardWinnerTotals[boardIndex]!.get(playerId) ?? 0) + amount
        )
        boardWinnerDescriptions[boardIndex]!.set(playerId, winner.result.description)
        boardWinnerCards[boardIndex]!.set(playerId, winner.result.cards)
        combinedWinnerTotals.set(playerId, (combinedWinnerTotals.get(playerId) ?? 0) + amount)
      })
    })
  }

  // The combined result is shown next to run 1's board (communityCards), so
  // never pair it with a hand made on the other run: name each run's hand,
  // and only highlight cards from run 1.
  for (const playerId of combinedWinnerTotals.keys()) {
    const runDescriptions = boards
      .map((_, boardIndex) => boardWinnerDescriptions[boardIndex]!.get(playerId))
    const [first, second] = runDescriptions
    const description = first && second
      ? first === second ? `${first} (both runs)` : `Run 1: ${first} / Run 2: ${second}`
      : first
        ? `Run 1: ${first}`
        : second
          ? `Run 2: ${second}`
          : undefined
    if (description) combinedWinnerDescriptions.set(playerId, description)
    const runOneCards = boardWinnerCards[0]!.get(playerId)
    if (runOneCards) combinedWinnerCards.set(playerId, runOneCards)
  }

  applyHandPayouts(
    s,
    combinedWinnerTotals,
    combinedWinnerDescriptions,
    combinedWinnerCards
  )

  const startedAt = Date.now()
  const resolvedBoards = boards.map((cards, boardIndex) => ({
    cards,
    winners: Array.from(boardWinnerTotals[boardIndex]!.entries()).map(([playerId, amount]) => ({
      playerId,
      amount,
      handDescription: boardWinnerDescriptions[boardIndex]!.get(playerId),
      winningCards: boardWinnerCards[boardIndex]!.get(playerId),
    })),
  }))
  s.communityCards = boards[0]!
  s.runItTwice = {
    ...voteState,
    status: 'accepted',
    startedAt,
    boards: resolvedBoards,
  }
  s.round = 'showdown'
  s.allInRunout = undefined
  s.actingPlayerId = null
  s.actingPlayerIndex = -1
  s.actionTimerStart = null
  s.showdownAt = startedAt
  s.phase = 'between_hands'

  resolvedBoards.forEach((board, index) => {
    const winnerCopy = board.winners
      .map(winner => {
        const player = s.players.find(candidate => candidate.id === winner.playerId)
        return `${player?.nickname ?? 'Player'} ${winner.amount}`
      })
      .join(', ')
    addAction(s, `Run ${index + 1}: ${formatBoardCards(board.cards)} - ${winnerCopy}`)
  })

  return s
}

export function resolveRunItTwiceDecision(
  state: InternalGameState,
  runTwice: boolean
): InternalGameState {
  const voteState = state.runItTwice
  if (!voteState || voteState.status !== 'voting' || state.phase !== 'in_hand') {
    throw new Error('Run it twice is not awaiting votes')
  }

  if (runTwice) {
    return resolveRunItTwiceBoards(state)
  }

  const s = cloneState(state)
  s.runItTwice = {
    ...s.runItTwice!,
    status: 'declined',
  }
  addAction(s, 'Run it twice declined - dealing one board')
  return advanceRound(s)
}

export function voteRunItTwice(
  state: InternalGameState,
  playerId: string,
  vote: 'yes' | 'no'
): InternalGameState {
  const voteState = state.runItTwice
  if (!voteState || voteState.status !== 'voting' || state.phase !== 'in_hand') {
    throw new Error('Run it twice is not available')
  }

  if (!voteState.eligiblePlayerIds.includes(playerId)) {
    throw new Error('Only the two players still in the hand can vote')
  }

  if (voteState.votes[playerId]) {
    throw new Error('Your run it twice vote is already locked in')
  }

  const s = cloneState(state)
  s.runItTwice!.votes[playerId] = vote
  const player = s.players.find(candidate => candidate.id === playerId)
  addAction(s, `${player?.nickname ?? 'Player'} voted ${vote} to run it twice`)

  if (vote === 'no') {
    return resolveRunItTwiceDecision(s, false)
  }

  const bothAccepted = s.runItTwice!.eligiblePlayerIds.every(
    eligibleId => s.runItTwice!.votes[eligibleId] === 'yes'
  )

  return bothAccepted ? resolveRunItTwiceDecision(s, true) : s
}

// ---------------------------------------------------------------------------
// Split pot (heads-up deal)
// ---------------------------------------------------------------------------
//
// When exactly two players are still live (everyone else folded, or only two
// were dealt in), either may offer to split the pot and the other may accept.
// On agreement the hand ends at once with no cards shown:
//  - chips above the bigger live commitment are unclaimable and go back to
//    whoever put them in (same rule as refundUnclaimableChips);
//  - chips up to the smaller live commitment (both players' and the dead
//    money folded players left at that level) are the pot both could win:
//    split evenly, odd chip to the first of the two left of the button (the
//    same TDA rule as a chopped showdown pot);
//  - chips between the two commitments can only be won by the bigger one:
//    that player's own part is an uncalled bet returned to them, and any
//    folded players' dead money at that level is a side pot paid to them.
// An offer stands only while the hand looks the same: same hand, street and
// chips in the pot (getSplitPotKey). A bet, a new street or the end of the
// hand voids it without anyone having to clear it.

/** Two live players (not folded, holding cards) while the hand is still being played, else null. */
export function getSplitPotPlayers(state: InternalGameState): InternalPlayer[] | null {
  if (state.phase !== 'in_hand' || state.round === null || state.round === 'showdown') return null
  if (state.runItTwice?.status === 'accepted') return null
  const live = state.players.filter(player => player.status !== 'folded' && player.holeCards.length === 2)
  if (live.length !== 2) return null
  const order = orderFromButton(state, live.map(player => player.id))
  return order.map(id => live.find(player => player.id === id)!)
}

/** Fingerprint an offer is tied to: hand, street, board size, chips in, and the two players. */
export function getSplitPotKey(state: InternalGameState): string | null {
  const players = getSplitPotPlayers(state)
  if (!players) return null
  const chipsIn = state.players.reduce((sum, player) => sum + player.totalInPot, 0)
  return [
    state.handNumber,
    state.round,
    state.communityCards.length,
    chipsIn,
    players.map(player => player.id).join('|'),
  ].join(':')
}

export interface SplitPotPlan {
  /** The two live players, first left of the button first. */
  playerIds: string[]
  /** Chips both could win (split evenly). */
  contested: number
  /** What each of the two wins from the split (the bigger one also takes dead money only they could win). */
  winnings: Record<string, number>
  /** Uncalled chips going straight back to whoever put them in (live or folded). */
  returned: Record<string, number>
  /** Folded players' chips above the smaller live commitment: only the bigger one can win them. */
  deadSide: number
  /** The live player who put in more (the first of the two when equal). */
  biggerId: string
}

/** Pure: how the pot would be split right now, or null when a split is not available. */
export function planSplitPot(state: InternalGameState): SplitPotPlan | null {
  const players = getSplitPotPlayers(state)
  if (!players) return null
  const [first, second] = players as [InternalPlayer, InternalPlayer]
  const low = Math.min(first.totalInPot, second.totalInPot)
  const high = Math.max(first.totalInPot, second.totalInPot)
  const bigger = first.totalInPot >= second.totalInPot ? first : second

  let contested = 0
  let deadAboveLow = 0
  const returned: Record<string, number> = {}
  for (const player of state.players) {
    const chips = player.totalInPot
    contested += Math.min(chips, low)
    if (player.id !== bigger.id) {
      deadAboveLow += Math.min(chips, high) - Math.min(chips, low)
    }
    if (chips > high) returned[player.id] = chips - high
  }
  if (high > low) returned[bigger.id] = (returned[bigger.id] ?? 0) + (high - low)

  const winnings: Record<string, number> = {}
  for (const [id, amount] of splitPotShares(state, contested, players.map(player => player.id))) {
    winnings[id] = amount
  }
  if (deadAboveLow > 0) winnings[bigger.id] = (winnings[bigger.id] ?? 0) + deadAboveLow

  return {
    playerIds: players.map(player => player.id),
    contested,
    winnings,
    returned,
    deadSide: deadAboveLow,
    biggerId: bigger.id,
  }
}

/** The live offer, if it still matches the hand; a stale one counts as none. */
function getStandingSplitOffer(state: InternalGameState): InternalGameState['splitPot'] | null {
  const deal = state.splitPot
  if (!deal || deal.status !== 'offered') return null
  const key = getSplitPotKey(state)
  return key !== null && deal.key === key ? deal : null
}

/** Drops an offer the hand has moved past (bet, street, hand over). Mutates. */
export function pruneStaleSplitOffer(state: InternalGameState): void {
  if (state.splitPot?.status === 'offered' && !getStandingSplitOffer(state)) {
    state.splitPot = undefined
  }
}

/** Public view of the split button for every client (no viewer-specific data). */
export function getSplitPotView(state: InternalGameState): SplitPotView | undefined {
  const deal = state.splitPot
  if (deal?.status === 'agreed') {
    if (state.phase !== 'between_hands') return undefined
    return {
      status: 'agreed',
      playerIds: deal.playerIds,
      key: deal.key,
      share: Math.round((deal.contested ?? 0) / 2),
      proposerId: deal.proposerId,
      ...(deal.payouts ? { payouts: deal.payouts } : {}),
    }
  }
  const plan = planSplitPot(state)
  const key = getSplitPotKey(state)
  if (!plan || key === null) return undefined
  const offer = getStandingSplitOffer(state)
  return {
    status: offer ? 'offered' : 'open',
    playerIds: plan.playerIds,
    key,
    share: Math.round(plan.contested / 2),
    ...(offer ? { proposerId: offer.proposerId } : {}),
  }
}

function resolveSplitPot(state: InternalGameState, proposerId: string): InternalGameState {
  const s = cloneState(state)
  const plan = planSplitPot(s)
  const key = getSplitPotKey(s)
  if (!plan || key === null) throw new Error('Split pot is only for two players heads-up')

  for (const [playerId, amount] of Object.entries(plan.returned)) {
    const player = s.players.find(candidate => candidate.id === playerId)
    if (!player || amount <= 0) continue
    player.stack += amount
    player.totalInPot -= amount
    player.bet = Math.max(0, player.bet - amount)
    addAction(s, `$${amount} uncalled returned to ${player.nickname}`)
  }

  const payouts: Record<string, number> = {}
  for (const playerId of plan.playerIds) {
    const player = s.players.find(candidate => candidate.id === playerId)!
    const amount = plan.winnings[playerId] ?? 0
    player.stack += amount
    player.lastAction = 'Split pot'
    payouts[playerId] = amount + (plan.returned[playerId] ?? 0)
  }

  const deadSide = plan.deadSide
  s.pots = [
    { amount: plan.contested, eligiblePlayerIds: [...plan.playerIds] },
    { amount: deadSide, eligiblePlayerIds: [plan.biggerId] },
  ].filter(pot => pot.amount > 0)
  s.totalPot = plan.contested + deadSide
  s.winners = plan.playerIds.map(playerId => ({ playerId, amount: plan.winnings[playerId] ?? 0 }))
  // No 7-2 bounty: no hand is shown, nobody won outright.
  s.bounty = undefined
  s.splitPot = {
    status: 'agreed',
    proposerId,
    playerIds: plan.playerIds,
    key,
    payouts,
    contested: plan.contested,
  }

  const names = plan.playerIds.map(id => s.players.find(player => player.id === id)?.nickname ?? 'Player')
  addAction(s, `${names.join(' and ')} split the pot ($${plan.contested})`)

  s.allInRunout = undefined
  // A pending run-it-twice vote dies with the hand: it must never pay out again.
  if (s.runItTwice?.status === 'voting') s.runItTwice = undefined
  s.phase = 'between_hands'
  s.round = null
  s.actingPlayerId = null
  s.actingPlayerIndex = -1
  return s
}

/**
 * One of the two live players taps the split button. `agree` true offers (or,
 * when the other player already offered, accepts and ends the hand); false
 * withdraws your offer or turns down theirs. `key` is the fingerprint the
 * player saw: if the hand has moved on since, the tap is stale and rejected.
 */
export function respondSplitPot(
  state: InternalGameState,
  playerId: string,
  agree: boolean,
  key: string
): InternalGameState {
  const players = getSplitPotPlayers(state)
  const currentKey = getSplitPotKey(state)
  if (!players || currentKey === null) {
    throw new Error('Split pot is only for the last two players in a hand')
  }
  if (!players.some(player => player.id === playerId)) {
    throw new Error('Only the two players still in the hand can split the pot')
  }
  if (key !== currentKey) {
    throw new Error('The pot changed. Check the new split amount.')
  }

  const offer = getStandingSplitOffer(state)
  const me = players.find(player => player.id === playerId)!

  if (!agree) {
    if (!offer) throw new Error('There is no split offer to cancel')
    const s = cloneState(state)
    s.splitPot = undefined
    if (offer.proposerId !== playerId) addAction(s, `${me.nickname} turned down the split`)
    return s
  }

  if (!offer) {
    const s = cloneState(state)
    s.splitPot = {
      status: 'offered',
      proposerId: playerId,
      playerIds: players.map(player => player.id),
      key: currentKey,
    }
    addAction(s, `${me.nickname} offered to split the pot`)
    return s
  }

  if (offer.proposerId === playerId) {
    return state
  }

  return resolveSplitPot(state, offer.proposerId)
}

/**
 * Resolve the showdown: evaluate hands, award pots, handle split pots.
 */
export function resolveShowdown(state: InternalGameState): InternalGameState {
  const s = cloneState(state)
  if (s.phase === 'between_hands' && s.winners) {
    return s
  }

  s.round = 'showdown'
  s.actingPlayerId = null
  s.actingPlayerIndex = -1

  // Finalize pots
  refundUnclaimableChips(s)
  s.pots = buildSidePots(s.players)
  s.totalPot = s.pots.reduce((sum, p) => sum + p.amount, 0)

  const communityCards = s.communityCards

  // Evaluate every hand still contesting a pot: anyone who has not folded and
  // holds two cards. Status alone must never drop a live hand from the
  // showdown (its cards are tabled to everyone, so it must also be judged).
  const handResults = new Map<
    string,
    ReturnType<typeof evaluateHand>
  >()
  const contestingIds = new Set(s.pots.flatMap(pot => pot.eligiblePlayerIds))

  for (const player of s.players) {
    const contesting = player.status === 'active' || player.status === 'all_in' || contestingIds.has(player.id)
    if (contesting && player.status !== 'folded' && player.holeCards.length === 2) {
      const allCards = [...player.holeCards, ...communityCards]
      try {
        handResults.set(player.id, evaluateHand(allCards))
      } catch {
        // Player has incomplete hand (shouldn't happen)
      }
    }
  }

  // Award each pot
  const winnerTotals = new Map<string, number>()
  const winnerDescriptions = new Map<string, string>()
  const winnerCards = new Map<string, Card[]>()

  for (const pot of s.pots) {
    let eligible = pot.eligiblePlayerIds.filter(id => handResults.has(id))

    if (eligible.length === 0) {
      // Nobody left who can claim this layer (should not happen): give it to
      // the best live hand rather than letting the chips disappear.
      eligible = Array.from(handResults.keys())
      if (eligible.length === 0) continue
    }

    if (eligible.length === 1) {
      const id = eligible[0]!
      winnerTotals.set(id, (winnerTotals.get(id) ?? 0) + pot.amount)
      const result = handResults.get(id)
      if (result) {
        winnerDescriptions.set(id, result.description)
        winnerCards.set(id, result.cards)
      }
      continue
    }

    // Find best hand(s)
    const sorted = eligible
      .map(id => ({ id, result: handResults.get(id)! }))
      .sort((a, b) => compareHands(b.result, a.result))

    const bestResult = sorted[0]!.result
    const winners = sorted.filter(
      ({ result }) => compareHands(result, bestResult) === 0
    )

    // Split pot: odd chips go to the first winners left of the button
    for (const [id, amount] of splitPotShares(s, pot.amount, winners.map(winner => winner.id))) {
      const result = handResults.get(id)!
      winnerTotals.set(id, (winnerTotals.get(id) ?? 0) + amount)
      winnerDescriptions.set(id, result.description)
      winnerCards.set(id, result.cards)
    }
  }

  applyHandPayouts(s, winnerTotals, winnerDescriptions, winnerCards)

  // Log results
  for (const w of s.winners ?? []) {
    const player = s.players.find(p => p.id === w.playerId)
    if (player) {
      addAction(
        s,
        `${player.nickname} wins $${w.amount}${w.handDescription ? ` with ${w.handDescription}` : ''}`
      )
    }
  }

  s.showdownAt = Date.now()
  s.phase = 'between_hands'
  return s
}

/**
 * Prepare the state for the next hand.
 * Removes busted players, rotates dealer, resets hand state.
 */
export function prepareNextHand(state: InternalGameState): InternalGameState {
  const s = cloneState(state)

  s.phase = 'between_hands'
  s.round = null
  s.communityCards = []
  s.winners = undefined
  s.showdownAt = undefined
  s.runItTwice = undefined
  s.splitPot = undefined
  s.allInRunout = undefined
  s.actingPlayerId = null
  s.actingPlayerIndex = -1

  // Sit out players with no chips
  for (const player of s.players) {
    if (player.stack === 0) {
      player.status = 'sitting_out'
    } else if (player.status !== 'disconnected' && player.status !== 'sitting_out') {
      player.status = 'active'
    }
    player.bet = 0
    player.totalInPot = 0
    player.holeCards = []
    player.hasActedThisRound = false
    player.actedAtBet = undefined
    player.showCards = 'none'
    player.lastAction = undefined
    player.lastActionId = undefined
    player.isDealer = false
    player.isSB = false
    player.isBB = false
  }

  s.pots = []
  s.totalPot = 0
  s.currentBet = 0
  s.bounty = undefined
  s.rabbitCards = undefined

  return s
}

/**
 * Convert internal game state to a public TableState for a specific viewer.
 * Sanitizes hole cards for every viewer. During a live hand, only the owner
 * can see their cards. Once the hand ends, showdown participants are revealed
 * automatically and everyone else remains hidden unless they opt in.
 */
export function toTableState(
  state: InternalGameState,
  viewerPlayerId: string,
  options: {
    permittedHoleCardPlayerIds?: readonly string[]
  } = {}
): TableState {
  const permittedHoleCardPlayerIds = new Set(options.permittedHoleCardPlayerIds ?? [])
  const canRevealOptInCards = state.phase === 'between_hands' && Boolean(state.winners?.length)
  const isShowdownReveal = canRevealOptInCards && state.round === 'showdown'
  const showdownParticipantIds = new Set(
    isShowdownReveal
      ? state.pots.flatMap(pot => pot.eligiblePlayerIds)
      : []
  )
  const isShowdownParticipant = (player: InternalPlayer): boolean => (
    isShowdownReveal &&
    player.holeCards.length > 0 &&
    (
      showdownParticipantIds.has(player.id) ||
      player.status === 'active' ||
      player.status === 'all_in'
    )
  )

  // Standard all-in etiquette: once betting is closed every live hand is
  // tabled for the whole table (players and spectators alike), but only after
  // a run-it-twice vote is settled: nobody decides having seen the cards.
  const isTabledRunout = isHandTabled(state)
  const isTabledHand = (player: InternalPlayer): boolean => (
    isTabledRunout &&
    player.holeCards.length === 2 &&
    (player.status === 'active' || player.status === 'all_in')
  )

  const revealCards = (player: InternalPlayer): Card[] | undefined => {
    if (player.holeCards.length === 0) {
      return undefined
    }

    if (isShowdownParticipant(player) || isTabledHand(player)) {
      return player.holeCards
    }

    if (permittedHoleCardPlayerIds.has(player.id)) {
      return player.holeCards
    }

    if (!canRevealOptInCards) {
      return undefined
    }

    if (player.showCards === 'both') {
      return player.holeCards
    }

    if (player.showCards === 'left' && player.holeCards.length > 0) {
      return [player.holeCards[0] as Card]
    }

    if (player.showCards === 'right' && player.holeCards.length > 0) {
      return [player.holeCards[Math.min(player.holeCards.length - 1, 1)] as Card]
    }

    return undefined
  }

  const visibleShowCards = (player: InternalPlayer): ShowCardsMode => {
    if (permittedHoleCardPlayerIds.has(player.id) && player.holeCards.length > 0) {
      return 'both'
    }

    if (
      isShowdownParticipant(player) ||
      isTabledHand(player)
    ) {
      return 'both'
    }

    return canRevealOptInCards ? player.showCards : 'none'
  }

  const publicWinners = state.winners?.map(winner => {
    const winningPlayer = state.players.find(player => player.id === winner.playerId)
    const canRevealWinningHand = Boolean(
      winningPlayer && (
        isShowdownParticipant(winningPlayer) ||
        permittedHoleCardPlayerIds.has(winningPlayer.id) ||
        (canRevealOptInCards && winningPlayer.showCards === 'both')
      )
    )

    return canRevealWinningHand
      ? winner
      : {
          ...winner,
          handDescription: undefined,
          winningCards: undefined,
        }
  })

  const splitPotView = getSplitPotView(state)

  return {
    roomCode: state.roomCode,
    phase: state.phase,
    serverNow: Date.now(),
    round: state.round,
    players: state.players.map((p): SeatPlayer => ({
      id: p.id,
      nickname: p.nickname,
      isBot: p.isBot,
      stack: p.stack,
      bet: p.bet,
      totalInPot: p.totalInPot,
      status: p.status,
      isDealer: p.isDealer,
      isSB: p.isSB,
      isBB: p.isBB,
      holeCards: p.id === viewerPlayerId ? p.holeCards : revealCards(p),
      hasCards: p.holeCards.length > 0,
      showCards: visibleShowCards(p),
      isConnected: p.isConnected,
      lastAction: p.lastAction,
      lastActionId: p.lastActionId,
      seatIndex: p.seatIndex,
      hasActedThisRound: p.hasActedThisRound,
    })),
    communityCards: state.communityCards,
    ...(state.rabbitCards?.length ? { rabbitCards: state.rabbitCards } : {}),
    pots: state.pots,
    totalPot: state.totalPot,
    currentBet: state.currentBet,
    minRaise: state.minRaise,
    actingPlayerId: state.actingPlayerId,
    ...(viewerPlayerId && state.phase === 'in_hand' && state.actingPlayerId === viewerPlayerId
      ? { canRaise: canPlayerRaise(state, viewerPlayerId) }
      : {}),
    dealerSeatIndex: state.dealerSeatIndex,
    smallBlind: state.smallBlind,
    bigBlind: state.bigBlind,
    startingStack: state.startingStack,
    actionTimerStart: state.actionTimerStart,
    actionTimerDuration: state.actionTimerDuration,
    rabbitHuntingEnabled: state.rabbitHuntingEnabled,
    sevenTwoRuleEnabled: state.sevenTwoRuleEnabled,
    sevenTwoBountyPercent: state.sevenTwoBountyPercent,
    sevenTwoBountyMode: state.sevenTwoBountyMode ?? 'percent',
    handNumber: state.handNumber,
    actionSequence: state.actionSequence ?? 0,
    showdownAt: state.showdownAt,
    runItTwice: state.runItTwice,
    ...(splitPotView ? { splitPot: splitPotView } : {}),
    ...(state.phase === 'in_hand' && state.allInRunout ? { allInRunout: state.allInRunout } : {}),
    recentActions: state.recentActions,
    lobbyPlayers: [],
    winners: publicWinners,
    bounty: state.bounty,
  }
}
