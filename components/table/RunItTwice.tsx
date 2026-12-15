'use client'

import { useEffect, useMemo, useState, type CSSProperties } from 'react'

import type { Card, HandWinner, RunItTwiceState, SeatPlayer } from '@/lib/poker/types'
import { PlayingCard } from '@/components/ui/PlayingCard'
import { compareHands, evaluateHand } from '@/lib/poker/evaluator'
import {
  RUN_IT_TWICE_CARD_FLIP_MS,
  getRunItTwiceProgress,
  getRunItTwiceTimeline,
  type RunItTwiceProgress,
  type RunItTwiceStreet,
} from '@/lib/poker/showdown'

interface RunItTwicePromptProps {
  runItTwice: RunItTwiceState
  players: SeatPlayer[]
  yourId: string
  isConnected: boolean
  onVote: (vote: 'yes' | 'no') => void
}

type ClockStyle = CSSProperties & { '--rit-clock': string }

function formatAmount(amount: number): string {
  return `$${amount.toLocaleString()}`
}

/** Short seat-style name: "You", no "Bot " prefix, first word of a long name. */
export function getRunItTwiceName(player: Pick<SeatPlayer, 'id' | 'nickname'> | undefined, yourId?: string): string {
  if (!player) return 'Player'
  if (yourId && player.id === yourId) return 'You'
  const name = player.nickname.replace(/^Bot\s+/i, '').trim() || player.nickname
  if (name.length <= 11) return name
  return name.split(/\s+/)[0] ?? name
}

export function RunItTwicePrompt({
  runItTwice,
  players,
  yourId,
  isConnected,
  onVote,
}: RunItTwicePromptProps) {
  const [now, setNow] = useState(() => Date.now())
  const [openedAt] = useState(() => Date.now())

  useEffect(() => {
    if (runItTwice.status !== 'voting') {
      return
    }

    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [runItTwice.status])

  const eligiblePlayers = useMemo(
    () => runItTwice.eligiblePlayerIds
      .map(playerId => players.find(player => player.id === playerId))
      .filter((player): player is SeatPlayer => Boolean(player)),
    [players, runItTwice.eligiblePlayerIds]
  )
  const isEligible = runItTwice.eligiblePlayerIds.includes(yourId)
  const myVote = runItTwice.votes[yourId]
  const expiresAt = runItTwice.expiresAt ?? now
  const msLeft = Math.max(0, expiresAt - now)
  const secondsLeft = Math.ceil(msLeft / 1000)
  const windowMs = Math.max(1, expiresAt - Math.min(openedAt, expiresAt - 1))
  const clockStyle: ClockStyle = { '--rit-clock': `${Math.round((msLeft / windowMs) * 100)}%` }
  const canVote = isEligible && !myVote

  return (
    <section
      className="run-it-twice-prompt rit-offer"
      role="dialog"
      aria-labelledby="run-it-twice-title"
      aria-describedby="run-it-twice-description"
      data-voted={myVote ? 'true' : 'false'}
      data-can-vote={canVote ? 'true' : 'false'}
    >
      <div className="rit-offer-head">
        <div className="rit-offer-copy">
          <h2 id="run-it-twice-title">Run it twice?</h2>
          <p id="run-it-twice-description">
            Two boards, half the pot on each. Both players must say yes.
            {' '}Cards stay face down until you both decide.
          </p>
        </div>
        <span
          className="rit-offer-clock"
          style={clockStyle}
          role="timer"
          aria-label={`${secondsLeft} seconds left`}
        >
          {secondsLeft}
        </span>
      </div>

      <ul className="rit-offer-votes" aria-label="Player votes">
        {eligiblePlayers.map(player => {
          const vote = runItTwice.votes[player.id]
          return (
            <li key={player.id} className="rit-offer-vote" data-vote={vote ?? 'waiting'}>
              <span>{player.id === yourId ? 'You' : player.nickname}</span>
              <strong>{vote === 'yes' ? 'Yes' : vote === 'no' ? 'No' : 'Waiting'}</strong>
            </li>
          )
        })}
      </ul>

      {canVote ? (
        <div className="rit-offer-actions" role="group" aria-label="Run it twice vote">
          <button
            type="button"
            className="rit-offer-once"
            disabled={!isConnected || secondsLeft === 0}
            onClick={() => onVote('no')}
          >
            Once
          </button>
          <button
            type="button"
            className="rit-offer-twice"
            disabled={!isConnected || secondsLeft === 0}
            onClick={() => onVote('yes')}
          >
            Twice
          </button>
        </div>
      ) : (
        <p className="rit-offer-waiting" role="status">
          {myVote === 'yes'
            ? 'Yes locked in. Waiting for the other player.'
            : myVote === 'no'
              ? 'Running it once'
              : 'Waiting for both players'}
        </p>
      )}
    </section>
  )
}

function sameCard(a: Card, b: Card): boolean {
  return a.rank === b.rank && a.suit === b.suit
}

function cardId(card: Card): string {
  return `${card.rank}${card.suit}`
}

// ---------- odds per run ----------

interface RunOddsHand {
  id: string
  holeCards: Card[]
}

const SUITS: Card['suit'][] = ['spades', 'hearts', 'diamonds', 'clubs']
const RANKS: Card['rank'][] = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
const MONTE_CARLO_SAMPLES = 1_200

/**
 * Win chance (0-100) of each hand on one run, given the cards of that run
 * already down and every card already out of the deck (the other run too).
 * Exact for one or two cards to come, a fixed-seed sample otherwise.
 */
export function getRunItTwiceOdds(
  hands: RunOddsHand[],
  board: Card[],
  deadCards: Card[] = []
): Map<string, number> | null {
  if (hands.length < 2 || hands.some(hand => hand.holeCards.length !== 2) || board.length > 5) {
    return null
  }
  const known = new Set([...board, ...deadCards, ...hands.flatMap(hand => hand.holeCards)].map(cardId))
  const deck = SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit }) as Card)).filter(card => !known.has(cardId(card)))
  const missing = 5 - board.length
  const shares = new Map(hands.map(hand => [hand.id, 0]))
  let total = 0

  const score = (runout: Card[]) => {
    const full = [...board, ...runout]
    let best: ReturnType<typeof evaluateHand> | null = null
    let bestIds: string[] = []
    for (const hand of hands) {
      const result = evaluateHand([...hand.holeCards, ...full])
      const cmp = best ? compareHands(result, best) : 1
      if (cmp > 0) {
        best = result
        bestIds = [hand.id]
      } else if (cmp === 0) {
        bestIds.push(hand.id)
      }
    }
    for (const id of bestIds) shares.set(id, (shares.get(id) ?? 0) + 1 / bestIds.length)
    total += 1
  }

  if (missing === 0) {
    score([])
  } else if (missing === 1) {
    for (const card of deck) score([card])
  } else if (missing === 2) {
    for (let a = 0; a < deck.length; a += 1) {
      for (let b = a + 1; b < deck.length; b += 1) score([deck[a]!, deck[b]!])
    }
  } else {
    let seed = 0x2f6b1d
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed / 2_147_483_648
    }
    for (let sample = 0; sample < MONTE_CARLO_SAMPLES; sample += 1) {
      const pool = [...deck]
      const runout: Card[] = []
      for (let pick = 0; pick < missing; pick += 1) {
        runout.push(pool.splice(Math.floor(random() * pool.length), 1)[0]!)
      }
      score(runout)
    }
  }

  return new Map([...shares].map(([id, share]) => [id, total > 0 ? Math.round((share / total) * 100) : 0]))
}

// ---------- the paced boards ----------

const STREET_LABEL: Record<RunItTwiceStreet, string> = { flop: 'Flop', turn: 'Turn', river: 'River' }

function winnerLine(winners: HandWinner[], nameOf: (id: string) => string): string {
  if (winners.length === 0) return ''
  const hands = Array.from(new Set(winners.map(winner => winner.handDescription).filter(Boolean)))
  const handCopy = hands.length > 0 ? ` with ${hands.join(' / ')}` : ''
  if (winners.length === 1) {
    const winner = winners[0]!
    const verb = nameOf(winner.playerId) === 'You' ? 'win' : 'wins'
    return `${nameOf(winner.playerId)} ${verb} ${formatAmount(winner.amount)}${handCopy}`
  }
  const amounts = Array.from(new Set(winners.map(winner => winner.amount)))
  const names = winners.map(winner => nameOf(winner.playerId)).join(' and ')
  return amounts.length === 1
    ? `Split: ${names}, ${formatAmount(amounts[0]!)} each${handCopy}`
    : `${winners.map(winner => `${nameOf(winner.playerId)} ${formatAmount(winner.amount)}`).join(', ')}${handCopy}`
}

interface RunItTwiceBoardsProps {
  runItTwice: RunItTwiceState
  players: SeatPlayer[]
  /** Ms since showdownAt on the shared showdown clock. Omitted: the finished show. */
  elapsedMs?: number | null
  yourId?: string
}

export function RunItTwiceBoards({ runItTwice, players, elapsedMs, yourId }: RunItTwiceBoardsProps) {
  const boards = runItTwice.status === 'accepted' && runItTwice.boards?.length === 2 ? runItTwice.boards : null
  const shared = Math.max(0, Math.min(5, runItTwice.sharedCardCount ?? 0))
  const timeline = useMemo(() => getRunItTwiceTimeline(shared), [shared])
  const at = typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) ? elapsedMs : timeline.completeAtMs
  const progress: RunItTwiceProgress = getRunItTwiceProgress(timeline, at)
  const nameOf = (playerId: string) => getRunItTwiceName(players.find(player => player.id === playerId), yourId)

  // Odds only when every contender's cards are on the table for this viewer.
  const contenders = useMemo(() => runItTwice.eligiblePlayerIds
    .map(id => players.find(player => player.id === id))
    .filter((player): player is SeatPlayer => Boolean(player))
    .map(player => ({ id: player.id, holeCards: player.holeCards ?? [] })),
  [players, runItTwice.eligiblePlayerIds])
  const oddsKey = boards
    ? `${progress.activeRun ?? '-'}:${progress.visibleCardCounts.join(',')}:${contenders.map(hand => hand.holeCards.map(cardId).join('')).join('|')}`
    : ''
  const activeOdds = useMemo(() => {
    if (!boards || progress.activeRun === null || progress.runDecided[progress.activeRun]) return null
    const run = progress.activeRun
    const board = boards[run]!.cards.slice(0, progress.visibleCardCounts[run])
    const dead = run === 1 ? boards[0]!.cards.slice(shared) : []
    return getRunItTwiceOdds(contenders, board, dead)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- oddsKey stands for the run, landed cards and hands
  }, [oddsKey])

  if (!boards) {
    return null
  }

  const sharedCards = boards[0]!.cards.slice(0, shared)
  const decidedRun = progress.activeRun !== null && progress.runDecided[progress.activeRun] ? progress.activeRun : null
  const highlightsFor = (run: 0 | 1) => boards[run]!.winners.flatMap(winner => winner.winningCards ?? [])
  // Shared cards light up for the run being called out; in the summary only if both runs used them.
  const sharedHighlights = decidedRun !== null
    ? highlightsFor(decidedRun)
    : progress.summary
      ? highlightsFor(0).filter(card => highlightsFor(1).some(other => sameCard(card, other)))
      : []
  const beatKey = progress.complete
    ? 'done'
    : progress.beat.kind === 'street'
      ? `run${(progress.beat.run ?? 0) + 1}-${progress.beat.street}`
      : progress.beat.run !== null
        ? `run${progress.beat.run + 1}-${progress.beat.kind}`
        : progress.beat.kind

  const caption = (() => {
    if (progress.summary) return null
    const beat = progress.beat
    if (beat.kind === 'intro') return { lead: 'Running it twice', rest: '' }
    const run = beat.run ?? 0
    if (beat.kind === 'result') return { lead: `Run ${run + 1}`, rest: winnerLine(boards[run]!.winners, nameOf) }
    if (beat.kind === 'street' && beat.street) return { lead: `Run ${run + 1}`, rest: STREET_LABEL[beat.street] }
    return { lead: `Run ${run + 1}`, rest: '' }
  })()

  const totals = new Map<string, [number, number]>()
  boards.forEach((board, run) => {
    for (const winner of board.winners) {
      const row = totals.get(winner.playerId) ?? [0, 0]
      row[run] += winner.amount
      totals.set(winner.playerId, row)
    }
  })

  return (
    <section
      className="rit"
      aria-label="Run it twice"
      data-rit-beat={beatKey}
      data-shared={shared}
      data-active-run={progress.activeRun === null ? 'none' : progress.activeRun + 1}
      data-summary={progress.summary ? 'true' : 'false'}
    >
      <div className="rit-grid" data-has-shared={shared > 0 ? 'true' : 'false'}>
        {shared > 0 ? (
          <div className="rit-shared" aria-label={`Shared by both runs: ${sharedCards.length} cards`}>
            {sharedCards.map(card => (
              <div key={cardId(card)} className="rit-card is-shared">
                <PlayingCard
                  card={card}
                  size="xl"
                  className="community-card"
                  highlighted={sharedHighlights.some(other => sameCard(card, other))}
                />
              </div>
            ))}
          </div>
        ) : null}
        {boards.map((board, boardIndex) => {
          const run = boardIndex as 0 | 1
          const visible = progress.visibleCardCounts[run]
          const decided = progress.runDecided[run]
          const isActive = progress.activeRun === run
          const winners = board.winners
          const highlighted = decided ? highlightsFor(run) : []
          const state = decided ? 'decided' : visible > shared ? 'dealing' : isActive ? 'dealing' : 'waiting'
          // The river is the sweat: odds go quiet once the board is out, until the call.
          const runOdds = isActive && !decided && visible < 5 ? activeOdds : null
          return (
            <div
              key={`run-${run + 1}`}
              className="rit-run"
              data-rit-run={run + 1}
              data-state={state}
              data-active={isActive ? 'true' : 'false'}
              aria-label={`Run ${run + 1}`}
            >
              <span className="rit-run-label" aria-hidden="true">
                <small>Run</small>
                <b>{run + 1}</b>
              </span>
              <div className="rit-run-cards">
                {board.cards.slice(shared).map((card, offset) => {
                  const index = shared + offset
                  const landedAt = timeline.cardAtMs[run][index] ?? 0
                  if (index >= visible) {
                    return <div key={`slot-${index}`} className="rit-card is-slot" aria-hidden="true" />
                  }
                  const fresh = at - landedAt < RUN_IT_TWICE_CARD_FLIP_MS
                  return (
                    <div
                      key={cardId(card)}
                      className={`rit-card is-runout${fresh ? ' is-fresh' : ''}${decided && !highlighted.some(other => sameCard(card, other)) ? ' is-dim' : ''}`}
                    >
                      <PlayingCard
                        card={card}
                        size="xl"
                        className="community-card"
                        highlighted={highlighted.some(other => sameCard(card, other))}
                      />
                    </div>
                  )
                })}
              </div>
              <div className="rit-run-side" aria-live="polite">
                {decided && winners.length > 0 ? (
                  <div className="rit-run-result" data-split={winners.length > 1 ? 'true' : 'false'}>
                    {winners.map(winner => (
                      <span key={winner.playerId} className="rit-run-winner">
                        <b>{nameOf(winner.playerId)}</b>
                        <strong>+{formatAmount(winner.amount)}</strong>
                        {winner.handDescription ? <small>{winner.handDescription}</small> : null}
                      </span>
                    ))}
                  </div>
                ) : runOdds ? (
                  <div className="rit-run-odds" aria-label={`Run ${run + 1} odds`}>
                    {contenders.map(hand => (
                      <span key={hand.id}>
                        <b>{nameOf(hand.id)}</b>
                        <strong>{runOdds.get(hand.id) ?? 0}%</strong>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>

      {caption ? (
        <p className="rit-caption" role="status" aria-live="polite" data-kind={progress.beat.kind}>
          <b>{caption.lead}</b>
          {caption.rest ? <span>{caption.rest}</span> : null}
        </p>
      ) : (
        <div className="rit-summary" role="status" aria-live="polite">
          <div className="rit-summary-row is-head" aria-hidden="true">
            <span />
            <span>Run 1</span>
            <span>Run 2</span>
            <span>Total</span>
          </div>
          {[...totals].map(([playerId, [first, second]]) => (
            <div key={playerId} className="rit-summary-row">
              <b>{nameOf(playerId)}</b>
              <span>{first > 0 ? `+${formatAmount(first)}` : '-'}</span>
              <span>{second > 0 ? `+${formatAmount(second)}` : '-'}</span>
              <strong>+{formatAmount(first + second)}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * Winnings not yet paid out on the run-it-twice clock: each run pays when its
 * winner is called out, so stacks and the pot move run by run.
 */
export function getRunItTwicePendingWinnings(
  runItTwice: RunItTwiceState | null | undefined,
  progress: Pick<RunItTwiceProgress, 'runDecided'> | null | undefined
): Map<string, number> | null {
  if (!runItTwice || runItTwice.status !== 'accepted' || runItTwice.boards?.length !== 2 || !progress) return null
  const pending = new Map<string, number>()
  runItTwice.boards.forEach((board, run) => {
    if (progress.runDecided[run as 0 | 1]) return
    for (const winner of board.winners) pending.set(winner.playerId, (pending.get(winner.playerId) ?? 0) + winner.amount)
  })
  return pending
}

/** The winners of the run being called out right now (chips fly to them), else none. */
export function getRunItTwicePayingWinnerIds(
  runItTwice: RunItTwiceState | null | undefined,
  progress: RunItTwiceProgress | null | undefined
): string[] {
  if (!runItTwice?.boards || !progress || progress.summary || progress.activeRun === null) return []
  if (!progress.runDecided[progress.activeRun]) return []
  return runItTwice.boards[progress.activeRun]?.winners.map(winner => winner.playerId) ?? []
}
