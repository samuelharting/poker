'use client'

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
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

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const NO_CARDS: Card[] = []

export const CommunityCards = memo(function CommunityCards({ cards: playedCards, highlightedCards = [], rabbitCards = NO_CARDS }: CommunityCardsProps) {
  const playedCount = getVisibleCommunityCardCount(playedCards)
  const rabbitCount = Math.min(rabbitCards.length, 5 - playedCount)
  const cards = rabbitCount > 0 ? [...playedCards.slice(0, playedCount), ...rabbitCards.slice(0, rabbitCount)] : playedCards
  // Played cards plus rabbit cards: both are dealt and turned the same way.
  const visibleCount = playedCount + rabbitCount
  const [revealedCount, setRevealedCount] = useState(visibleCount)
  const [revealingIndexes, setRevealingIndexes] = useState<number[]>([])
  /** Landed face down, waiting for their turn to flip. */
  const [dealtIndexes, setDealtIndexes] = useState<number[]>([])
  const isFirstRenderRef = useRef(true)
  const previousVisibleCountRef = useRef(visibleCount)

  // Layout effect: the new cards are face down in their spots before the first
  // paint, so no frame shows an empty spot or a face that has not turned yet.
  useIsomorphicLayoutEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false
      previousVisibleCountRef.current = visibleCount
      setRevealedCount(visibleCount)
      return
    }

    const previousVisibleCount = previousVisibleCountRef.current
    previousVisibleCountRef.current = visibleCount

    if (visibleCount <= previousVisibleCount || prefersReducedMotion()) {
      setRevealedCount(visibleCount)
      setRevealingIndexes([])
      setDealtIndexes([])
      return
    }

    const fresh: number[] = []
    for (let index = previousVisibleCount; index < visibleCount; index += 1) fresh.push(index)
    setRevealedCount(previousVisibleCount)
    setDealtIndexes(fresh)

    const timers = fresh.flatMap((index, order) => {
      const delay = CARD_FLIP_START_MS + order * CARD_REVEAL_STAGGER_MS
      return [
        window.setTimeout(() => {
          setRevealedCount(current => Math.max(current, index + 1))
          setRevealingIndexes(current => (current.includes(index) ? current : [...current, index]))
          setDealtIndexes(current => current.filter(item => item !== index))
        }, delay),
        window.setTimeout(() => {
          setRevealingIndexes(current => current.filter(item => item !== index))
        }, delay + CARD_REVEAL_SETTLE_MS),
      ]
    })

    return () => {
      timers.forEach(timer => window.clearTimeout(timer))
      // Cut short (a new street or hand): nothing may stay face down for good.
      setRevealedCount(current => Math.max(current, Math.min(previousVisibleCountRef.current, 5)))
      setDealtIndexes([])
    }
  }, [visibleCount])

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
