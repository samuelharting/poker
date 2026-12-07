'use client'

import type { Card } from '@/lib/poker/types'
import clsx from 'clsx'
import React, { type CSSProperties } from 'react'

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

/*
 * Standard pip layouts, as printed on a real deck. x: 0 left column, 1 centre,
 * 2 right column. y: 0 top row to 1 bottom row of the pip field. Pips below the
 * middle are printed upside down, so the card reads the same both ways up.
 */
type Pip = [x: 0 | 1 | 2, y: number]
const L = 0, M = 1, R = 2
const SIDE_3: Pip[] = [[L, 0], [R, 0], [L, 0.5], [R, 0.5], [L, 1], [R, 1]]
const SIDE_4: Pip[] = [[L, 0], [R, 0], [L, 1 / 3], [R, 1 / 3], [L, 2 / 3], [R, 2 / 3], [L, 1], [R, 1]]
export const PIP_LAYOUTS: Record<string, Pip[]> = {
  A: [[M, 0.5]],
  '2': [[M, 0], [M, 1]],
  '3': [[M, 0], [M, 0.5], [M, 1]],
  '4': [[L, 0], [R, 0], [L, 1], [R, 1]],
  '5': [[L, 0], [R, 0], [M, 0.5], [L, 1], [R, 1]],
  '6': SIDE_3,
  '7': [...SIDE_3, [M, 0.25]],
  '8': [...SIDE_3, [M, 0.25], [M, 0.75]],
  '9': [...SIDE_4, [M, 0.5]],
  T: [...SIDE_4, [M, 1 / 6], [M, 5 / 6]],
}

type PipStyle = CSSProperties & { '--pip-x': number; '--pip-y': number }

function CardPips({ card }: { card: Card }) {
  const layout = PIP_LAYOUTS[card.rank]
  if (!layout) return null
  return (
    <div className="card-pips" data-count={card.rank === 'A' ? 'ace' : String(layout.length)} aria-hidden="true">
      {layout.map(([x, y], index) => (
        <span
          key={index}
          className={clsx('card-pip', y > 0.5 && 'is-down')}
          style={{ '--pip-x': x / 2, '--pip-y': y } as PipStyle}
        >
          <SuitIcon suit={card.suit} />
        </span>
      ))}
    </div>
  )
}

/*
 * Court cards: a framed, two-way figure (the top half turned 180 degrees for
 * the bottom), drawn here in plain shapes in the traditional red, blue and
 * gold. K wears a crown and holds a sword, Q a flower, J a cap and a leaf.
 */
const COURT_INK = { red: '#c8202f', blue: '#22468f', gold: '#e1a92c', skin: '#f7dcc0', line: '#1d1a17', paper: '#fffdf8' }

function CourtHalf({ rank, suit }: { rank: 'J' | 'Q' | 'K'; suit: Card['suit'] }) {
  const c = COURT_INK
  return (
    <g>
      {/* Robe and shoulders */}
      <path d="M6 48 C7 40 11 35 18 33 L42 33 C49 35 53 40 54 48 Z" fill={rank === 'Q' ? c.red : c.blue} stroke={c.line} strokeWidth="0.7" />
      <path d="M18 33 L30 46 L42 33 Z" fill={rank === 'Q' ? c.blue : c.red} stroke={c.line} strokeWidth="0.6" />
      <path d="M21 33 L30 42 L39 33" fill="none" stroke={c.gold} strokeWidth="1.6" />
      <path d="M10 44 h6 M44 44 h6 M12 40 h4 M44 40 h4" stroke={c.gold} strokeWidth="1" />
      {/* Hair behind the face */}
      {rank === 'Q' && <path d="M21 16 C17 24 18 32 22 34 L38 34 C42 32 43 24 39 16 Z" fill={c.gold} stroke={c.line} strokeWidth="0.6" />}
      {rank === 'J' && <path d="M22 17 C19 22 19 28 22 31 L38 31 C41 28 41 22 38 17 Z" fill="#8a5a2b" stroke={c.line} strokeWidth="0.6" />}
      {/* Face */}
      <ellipse cx="30" cy="22.5" rx="7" ry="8.4" fill={c.skin} stroke={c.line} strokeWidth="0.7" />
      <circle cx="27.4" cy="21.5" r="0.9" fill={c.line} />
      <circle cx="32.6" cy="21.5" r="0.9" fill={c.line} />
      <path d="M28 26.6 q2 1.2 4 0" fill="none" stroke={c.red} strokeWidth="0.8" strokeLinecap="round" />
      {rank === 'K' && (
        <path d="M23.4 24.5 C24 32 27 34.5 30 34.5 C33 34.5 36 32 36.6 24.5 C34.5 27.5 25.5 27.5 23.4 24.5 Z" fill="#f2f0ea" stroke={c.line} strokeWidth="0.6" />
      )}
      {/* Headwear */}
      {rank === 'K' && (
        <>
          <path d="M21.5 15 L21 5.5 L25.5 10 L30 3.5 L34.5 10 L39 5.5 L38.5 15 Z" fill={c.gold} stroke={c.line} strokeWidth="0.7" strokeLinejoin="round" />
          <rect x="21.5" y="13" width="17" height="3" fill={c.red} stroke={c.line} strokeWidth="0.5" />
        </>
      )}
      {rank === 'Q' && (
        <>
          <path d="M22.5 15 L23 8.5 L26.5 11.5 L30 7 L33.5 11.5 L37 8.5 L37.5 15 Z" fill={c.gold} stroke={c.line} strokeWidth="0.7" strokeLinejoin="round" />
          <circle cx="30" cy="10.6" r="1.1" fill={c.red} />
        </>
      )}
      {rank === 'J' && (
        <>
          <path d="M20.5 16.5 C21 9 39 8 40 15 L40.5 17 L20 17.5 Z" fill={c.red} stroke={c.line} strokeWidth="0.7" />
          <path d="M37 12 C43 6 48 6 50 4" fill="none" stroke={c.gold} strokeWidth="1.4" strokeLinecap="round" />
        </>
      )}
      {/* What they hold */}
      {rank === 'K' && (
        <>
          <path d="M12 46 L12 10" stroke="#9aa3ad" strokeWidth="2" />
          <path d="M8.5 37 h7" stroke={c.gold} strokeWidth="2" strokeLinecap="round" />
          <path d="M12 10 l-1 -2.5 h2 z" fill="#9aa3ad" />
        </>
      )}
      {rank === 'Q' && (
        <>
          <path d="M47 46 L47 31" stroke="#2f7a3a" strokeWidth="1.2" />
          <circle cx="47" cy="29" r="3.2" fill={c.red} stroke={c.line} strokeWidth="0.5" />
          <circle cx="47" cy="29" r="1.1" fill={c.gold} />
        </>
      )}
      {rank === 'J' && (
        <>
          <path d="M48 46 L48 16" stroke="#8a5a2b" strokeWidth="1.4" />
          <path d="M48 12 C52 16 52 21 48 24 C44 21 44 16 48 12 Z" fill="#2f7a3a" stroke={c.line} strokeWidth="0.5" />
        </>
      )}
      {/* The suit, in the frame's top corner */}
      <g transform="translate(5.5 5) scale(0.14)" className="card-court-suit">
        <path d={SUIT_PATHS[suit]} />
      </g>
    </g>
  )
}

function CourtArt({ card }: { card: Card }) {
  const rank = card.rank as 'J' | 'Q' | 'K'
  return (
    <svg className="card-court" viewBox="0 0 60 96" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect x="0.8" y="0.8" width="58.4" height="94.4" rx="1.5" fill={COURT_INK.paper} stroke="currentColor" strokeWidth="1.2" />
      <rect x="2.6" y="2.6" width="54.8" height="90.8" rx="1" fill="none" stroke={COURT_INK.gold} strokeWidth="0.7" />
      <svg x="2.6" y="2.6" width="54.8" height="90.8" viewBox="0 0 60 96" preserveAspectRatio="none">
        <CourtHalf rank={rank} suit={card.suit} />
        <g transform="rotate(180 30 48)">
          <CourtHalf rank={rank} suit={card.suit} />
        </g>
        <path d="M2 48 H58" stroke="currentColor" strokeWidth="0.6" />
      </svg>
    </svg>
  )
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
              {/* Full-size faces only (cards-real.css): real pips or the court figure. */}
              {card.rank === 'J' || card.rank === 'Q' || card.rank === 'K'
                ? <CourtArt card={card} />
                : <CardPips card={card} />}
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
