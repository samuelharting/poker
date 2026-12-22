'use client'

import { memo, useEffect, useState } from 'react'
import clsx from 'clsx'

import type { Card } from '@/lib/poker/types'
import { PlayingCard } from '@/components/ui/PlayingCard'

interface CommunityCardsProps {
  cards: Card[]
  highlightedCards?: Card[]
  /**
   * Rabbit cards: the streets nobody played, dealt into the free spots after a
   * hand that ended by a fold. Marked (dimmed, small label), never highlighted.
   */
  rabbitCards?: Card[]
}

/**
 * A new street lands face down in its spots at once (a short slide), then each
 * card turns over in order: the dealer's flop, not a fade. Only transform and
 * opacity move (the card's own rotateY flip, see cards.css / globals.css).
 */
const CARD_FLIP_START_MS = 140
const CARD_REVEAL_STAGGER_MS = 150
/** How long a card keeps its "just turned" class: the flip has finished by then. */
const CARD_REVEAL_SETTLE_MS = 520

export function getVisibleCommunityCardCount(cards: Card[]): number {
  return Math.min(cards.length, 5)
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const NO_CARDS: Card[] = []
const NO_INDEXES: readonly number[] = []

interface BoardReveal {
  /** Cards on the board, and how many of them were there before this street. */
  count: number
  from: number
  revealed: number
  revealing: readonly number[]
  /** Landed face down, waiting for their turn to flip. */
  dealt: readonly number[]
}

export const CommunityCards = memo(function CommunityCards({ cards: playedCards, highlightedCards = [], rabbitCards = NO_CARDS }: CommunityCardsProps) {
  const playedCount = getVisibleCommunityCardCount(playedCards)
  const rabbitCount = Math.min(rabbitCards.length, 5 - playedCount)
  const cards = rabbitCount > 0 ? [...playedCards.slice(0, playedCount), ...rabbitCards.slice(0, rabbitCount)] : playedCards
  // Played cards plus rabbit cards: both are dealt and turned the same way.
  const visibleCount = playedCount + rabbitCount
  const [board, setBoard] = useState<BoardReveal>(() => ({ count: visibleCount, from: visibleCount, revealed: visibleCount, revealing: NO_INDEXES, dealt: NO_INDEXES }))
  let shown = board
  // Compared while rendering: the new cards are face down in their spots from
  // the first paint, so no frame shows an empty spot or a face that has not turned yet.
  if (board.count !== visibleCount) {
    shown = visibleCount < board.count || prefersReducedMotion()
      ? { count: visibleCount, from: visibleCount, revealed: visibleCount, revealing: NO_INDEXES, dealt: NO_INDEXES }
      : {
        count: visibleCount,
        from: board.count,
        // Whatever a quicker street cut short is face up at once: nothing may stay face down for good.
        revealed: board.count,
        revealing: board.revealing,
        dealt: Array.from({ length: visibleCount - board.count }, (_, order) => board.count + order),
      }
    setBoard(shown)
  }
  const { from, revealed: revealedCount, revealing: revealingIndexes, dealt: dealtIndexes } = shown

  useEffect(() => {
    if (from >= visibleCount) return
    const timers: number[] = []
    let delay = CARD_FLIP_START_MS
    for (let index = from; index < visibleCount; index += 1) {
      timers.push(window.setTimeout(() => {
        setBoard(current => ({
          ...current,
          revealed: Math.max(current.revealed, index + 1),
          revealing: [...current.revealing, index],
          dealt: current.dealt.filter(item => item !== index),
        }))
      }, delay))
      delay += CARD_REVEAL_STAGGER_MS
    }
    // All of them settle together, after the last flip (the flip itself plays once).
    timers.push(window.setTimeout(() => {
      setBoard(current => ({ ...current, revealing: NO_INDEXES }))
    }, delay - CARD_REVEAL_STAGGER_MS + CARD_REVEAL_SETTLE_MS))
    return () => timers.forEach(timer => window.clearTimeout(timer))
  }, [from, visibleCount])

  return (
    <div
      className="community-cards"
      aria-label="Board cards"
      data-visible-count={visibleCount}
      data-played-count={playedCount}
      data-rabbit-count={rabbitCount > 0 ? rabbitCount : undefined}
    >
      {Array.from({ length: 5 }, (_, i) => {
        const card = cards[i]
        const isBoardCard = i < visibleCount && card !== undefined
        const isRevealed = i < revealedCount && isBoardCard
        const isAnimating = revealingIndexes.includes(i)
        const isDealt = isBoardCard && dealtIndexes.includes(i)
        const isRabbit = isBoardCard && i >= playedCount

        return (
          <div
            key={i}
            className={clsx(
              'community-card-slot',
              (isRevealed || isAnimating || isDealt) && 'is-live',
              isDealt && 'is-dealt',
              isAnimating && 'is-revealing',
              isRabbit && 'is-rabbit'
            )}
            data-rabbit={isRabbit ? 'true' : undefined}
          >
            {isRabbit && i === playedCount && (
              <span className="community-rabbit-label">Rabbit</span>
            )}
            <PlayingCard
              card={isBoardCard ? card : undefined}
              faceDown={!isRevealed}
              size="xl"
              className="community-card"
              highlighted={Boolean(card && !isRabbit && highlightedCards.some(
                highlighted => highlighted.rank === card.rank && highlighted.suit === card.suit
              ))}
            />
          </div>
        )
      })}
    </div>
  )
})
