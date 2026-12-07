'use client'

import type { Card } from '@/lib/poker/types'
import clsx from 'clsx'
import React from 'react'

interface PlayingCardProps {
  card?: Card
  faceDown?: boolean
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  className?: string
  animateIn?: boolean
  highlighted?: boolean
}

const RANK_DISPLAY: Record<string, string> = {
  T: '10',
  J: 'J',
  Q: 'Q',
  K: 'K',
  A: 'A',
}

function getRankDisplay(rank: string): string {
  return RANK_DISPLAY[rank] ?? rank
}

/*
 * The same pips the 3D deck prints (drawSuit in components/three/sceneTextures.ts),
 * traced into a 64-unit box (centre 32, half-height 28) so the DOM cards and the
 * felt cards are one deck. Each suit is a single path; the club's lobes and stem
 * share one winding so they fill as one shape.
 */
const SUIT_PATHS: Record<Card['suit'], string> = {
  clubs:
    'M20.24 18a11.76 11.76 0 1 0 23.52 0a11.76 11.76 0 1 0 -23.52 0ZM7.36 34.24a11.76 11.76 0 1 0 23.52 0a11.76 11.76 0 1 0 -23.52 0ZM33.12 34.24a11.76 11.76 0 1 0 23.52 0a11.76 11.76 0 1 0 -23.52 0ZM23.6 31.44a8.4 8.4 0 1 0 16.8 0a8.4 8.4 0 1 0 -16.8 0ZM28.64 30.6Q30.32 52.16 20.24 60L43.76 60Q33.68 52.16 35.36 30.6Z',
  spades:
    'M32 4C40.4 17.44 60.56 26.4 58.88 40.4C57.2 52.72 42.08 54.4 34.24 44.88Q35.92 55.52 43.2 60L20.8 60Q28.08 55.52 29.76 44.88C21.92 54.4 6.8 52.72 5.12 40.4C3.44 26.4 23.6 17.44 32 4Z',
  hearts:
    'M32 58.6C25 49.36 3.44 37.6 4.56 21.92C5.68 5.12 26.96 3.44 32 19.12C37.04 3.44 58.32 5.12 59.44 21.92C60.56 37.6 39 49.36 32 58.6Z',
  diamonds:
    'M32 4Q41.52 22.48 53.84 32Q41.52 41.52 32 60Q22.48 41.52 10.16 32Q22.48 22.48 32 4Z',
}

function SuitIcon({ suit }: { suit: Card['suit'] }) {
  const className = `card-suit-icon card-suit-icon-${suit}`

  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      shapeRendering="geometricPrecision"
    >
      <path className="card-suit-main" d={SUIT_PATHS[suit]} />
    </svg>
  )
}

export function PlayingCard({
  card,
  faceDown = false,
  size = 'md',
  className,
  animateIn = false,
  highlighted = false,
}: PlayingCardProps) {
  const isRed = card?.suit === 'hearts' || card?.suit === 'diamonds'
  const showFaceDown = faceDown || !card
  const suitClass = card ? `card-suit-${card.suit}` : undefined
  const ariaLabel = card && !showFaceDown
    ? `${getRankDisplay(card.rank)} of ${card.suit}`
    : 'Face-down card'

  return (
    <div className={clsx('card-container', animateIn && 'card-deal-anim', className)}>
      <div
        className={clsx(
          'card',
          size === 'xl' && 'card-xl',
          size === 'lg' && 'card-lg',
          size === 'xs' && 'card-xs',
          size === 'sm' && 'card-sm',
          showFaceDown && 'face-down',
          highlighted && 'card-highlighted'
        )}
        aria-label={ariaLabel}
      >
        <div
          className={clsx('card-face', suitClass, isRed && 'red')}
          data-rank={card ? card.rank : undefined}
          data-court={card && (card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') ? 'true' : undefined}
        >
          {card && (
            <>
              <div className="card-corner card-corner-top">
                <span className={clsx('card-rank-top', card.rank === 'T' && 'is-wide')}>{getRankDisplay(card.rank)}</span>
                <span className={clsx('card-suit-top', suitClass)} aria-hidden="true">
                  <SuitIcon suit={card.suit} />
                </span>
              </div>
              <span className={clsx('card-center-suit', suitClass)} aria-hidden="true">
                <SuitIcon suit={card.suit} />
              </span>
              <div className="card-corner card-corner-bottom">
                <span className={clsx('card-rank-top', card.rank === 'T' && 'is-wide')}>{getRankDisplay(card.rank)}</span>
                <span className={clsx('card-suit-top', suitClass)} aria-hidden="true">
                  <SuitIcon suit={card.suit} />
                </span>
              </div>
            </>
          )}
        </div>

        <div className="card-back" />
      </div>
    </div>
  )
}
