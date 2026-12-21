'use client'

import type { Card, HandHistoryEntry, SeatPlayer } from '@/lib/poker/types'
import { describeHandOutcome } from '@/lib/poker/handHistory'
import { formatAmount, getMobileSeatName } from './seatLabels'

const HISTORY_SUIT_GLYPHS: Record<Card['suit'], string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

function HistoryCards({ cards, label }: { cards: Card[]; label: string }) {
  if (cards.length === 0) {
    return <span className="hand-history-muted">No flop</span>
  }

  return (
    <span className="hand-history-cards" aria-label={`${label}: ${cards.map(card => `${card.rank === 'T' ? '10' : card.rank} of ${card.suit}`).join(', ')}`}>
      {cards.map((card, index) => (
        <span
          key={`${card.rank}${card.suit}${index}`}
          className={`hand-history-card is-${card.suit}`}
          aria-hidden="true"
        >
          {card.rank === 'T' ? '10' : card.rank}{HISTORY_SUIT_GLYPHS[card.suit]}
        </span>
      ))}
    </span>
  )
}

/** "Last hands": winners, amount, board and shown hands, newest first. */
export function HandHistoryList({
  history,
  players,
  yourId,
}: {
  history: HandHistoryEntry[]
  players: ReadonlyArray<Pick<SeatPlayer, 'id' | 'isBot' | 'nickname'>>
  yourId: string
}) {
  if (history.length === 0) {
    return <div className="settings-section-copy hand-history-empty">Finished hands show up here.</div>
  }

  const nameOf = (playerId: string, nickname: string) => {
    if (playerId === yourId) {
      return 'You'
    }
    const player = players.find(candidate => candidate.id === playerId)
    return player ? getMobileSeatName(player) : nickname
  }

  return (
    <ol className="hand-history-list" aria-label="Last hands">
      {history.map(entry => (
        <li key={entry.handNumber} className="hand-history-entry">
          <div className="hand-history-head">
            <span>Hand #{entry.handNumber}</span>
            <span>{entry.endedBy === 'fold' ? 'Everyone folded' : entry.endedBy === 'split' ? 'Split pot' : 'Showdown'} · Pot {formatAmount(entry.pot)}</span>
          </div>
          {entry.winners.map(winner => (
            <div key={winner.playerId} className="hand-history-winner">
              <b>{nameOf(winner.playerId, winner.nickname)}</b>
              <strong>+{formatAmount(winner.amount)}</strong>
              {winner.handDescription && <small>{winner.handDescription}</small>}
            </div>
          ))}
          {entry.boards?.length ? entry.boards.map((board, index) => (
            <div key={index} className="hand-history-row">
              <span className="hand-history-label">Run {index + 1}</span>
              <HistoryCards cards={board} label={`Run ${index + 1}`} />
            </div>
          )) : (
            <div className="hand-history-row">
              <span className="hand-history-label">Board</span>
              <HistoryCards cards={entry.board} label="Board" />
            </div>
          )}
          {entry.shown.map(hand => (
            <div key={hand.playerId} className="hand-history-row">
              <span className="hand-history-label">{nameOf(hand.playerId, hand.nickname)}</span>
              <HistoryCards cards={hand.cards} label={`${hand.nickname} showed`} />
            </div>
          ))}
          {entry.outcomes?.length ? (
            <ul className="hand-history-outcomes" aria-label={`How hand ${entry.handNumber} ended for each player`}>
              {entry.outcomes.map(outcome => (
                <li key={outcome.playerId} className={`hand-history-outcome is-${outcome.result}${outcome.reason ? ` is-${outcome.reason}` : ''}`}>
                  <span className="hand-history-label">{nameOf(outcome.playerId, outcome.nickname)}</span>
                  <span>{describeHandOutcome(outcome)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  )
}
