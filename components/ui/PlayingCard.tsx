'use client'

import type { Card } from '@/lib/poker/types'
import clsx from 'clsx'
import React, { memo, type CSSProperties } from 'react'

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
  if (card.rank === 'A' && card.suit === 'spades') {
    return (
      <div className="card-pips" data-count="ace" data-ornate="true" aria-hidden="true">
        <span className="card-pip" style={{ '--pip-x': 0.5, '--pip-y': 0.5 } as PipStyle}>
          <AceOfSpades />
        </span>
      </div>
    )
  }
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
 * Court cards: a framed, two-way figure. One half is drawn, then turned 180
 * degrees for the other half (a true mirror, like a real deck). Every court
 * wears its suit's colours and holds its suit's object:
 *   K  spades sword, hearts sword behind the head, clubs orb, diamonds axe
 *   Q  spades sceptre, hearts rose, clubs tulip, diamonds lily
 *   J  spades halberd, hearts leaf, clubs quill, diamonds torch
 * Plain fills and strokes only: no ids, filters or gradients, because many
 * cards render on one page and some of them are hidden.
 */
type CourtRank = 'J' | 'Q' | 'K'
interface CourtInk { robe: string; robe2: string; trim: string; hair: string; ink: string }
const LINE = '#1d1a17'
const SKIN = '#f6d9bd'
const GOLD = '#e2a62a'
const RED = '#c62032'
const BLUE = '#203f8e'
const PAPER = '#fffdf8'
const STEEL = '#a9b2bc'
export const COURT_INKS: Record<Card['suit'], CourtInk> = {
  spades: { robe: BLUE, robe2: RED, trim: GOLD, hair: '#2c2118', ink: '#111417' },
  hearts: { robe: RED, robe2: BLUE, trim: GOLD, hair: '#8a4a1e', ink: '#d0202f' },
  clubs: { robe: '#1f5a3a', robe2: GOLD, trim: RED, hair: '#3b2a1b', ink: '#111417' },
  diamonds: { robe: GOLD, robe2: RED, trim: BLUE, hair: '#a8642a', ink: '#d0202f' },
}

function CourtHeld({ rank, suit, k }: { rank: CourtRank; suit: Card['suit']; k: CourtInk }) {
  // Everything is held in the right hand (viewer's right), clear of the corner pip.
  const hand = <ellipse cx="49" cy="38.5" rx="3.2" ry="2.6" fill={SKIN} stroke={LINE} strokeWidth="0.5" />
  if (rank === 'K') {
    if (suit === 'spades') return (
      <g>
        <path d="M49 47 V6" stroke={STEEL} strokeWidth="2.2" /><path d="M49 47 V6" stroke={LINE} strokeWidth="0.35" />
        <path d="M47.9 6 L49 2.5 L50.1 6 Z" fill={STEEL} stroke={LINE} strokeWidth="0.35" />
        <path d="M44.5 35 H53.5" stroke={GOLD} strokeWidth="1.8" strokeLinecap="round" />
        {hand}
      </g>
    )
    if (suit === 'hearts') return (
      <g>
        <path d="M51 44 L15 3.5" stroke={STEEL} strokeWidth="2" /><path d="M51 44 L15 3.5" stroke={LINE} strokeWidth="0.3" />
        <path d="M45.6 34.6 L50.2 30.4" stroke={GOLD} strokeWidth="1.8" strokeLinecap="round" />
        {hand}
      </g>
    )
    if (suit === 'clubs') return (
      <g>
        <circle cx="49" cy="31" r="5" fill={GOLD} stroke={LINE} strokeWidth="0.6" />
        <path d="M44 31 H54 M49 26 V36" stroke={LINE} strokeWidth="0.45" />
        <path d="M49 26 V21.5 M47.2 23.2 H50.8" stroke={GOLD} strokeWidth="1.2" />
        <circle cx="47.2" cy="29.4" r="1.1" fill={PAPER} opacity="0.7" />
        {hand}
      </g>
    )
    return (
      <g>
        <path d="M49 47 V7" stroke="#7a4f2a" strokeWidth="1.6" />
        <path d="M49 9 C55 9 57 14 56 19 C54 17 51 16.5 49 17 Z" fill={STEEL} stroke={LINE} strokeWidth="0.5" />
        <path d="M49 9 C44.5 10 43.5 13.5 44.5 16.5 C46 15.2 47.5 15 49 15.2 Z" fill={STEEL} stroke={LINE} strokeWidth="0.5" />
        {hand}
      </g>
    )
  }
  if (rank === 'Q') {
    if (suit === 'spades') return (
      <g>
        <path d="M49 47 V12" stroke={GOLD} strokeWidth="1.6" /><path d="M49 47 V12" stroke={LINE} strokeWidth="0.3" />
        <path d="M49 6 C51.5 8 51.5 10.5 49 12.5 C46.5 10.5 46.5 8 49 6 Z M45.5 11 C46.5 13 48 13 49 12.5 M52.5 11 C51.5 13 50 13 49 12.5" fill={GOLD} stroke={LINE} strokeWidth="0.45" />
        {hand}
      </g>
    )
    const bloom = suit === 'hearts' ? RED : suit === 'clubs' ? GOLD : BLUE
    return (
      <g>
        <path d="M49 46 C48 38 50 30 49 22" fill="none" stroke="#2f7a3a" strokeWidth="1.1" />
        <path d="M49 32 C53 30 55 31 56 33 C53 34 51 34 49 32 Z" fill="#2f7a3a" stroke={LINE} strokeWidth="0.35" />
        <circle cx="49" cy="19.5" r="3.6" fill={bloom} stroke={LINE} strokeWidth="0.5" />
        <path d="M46.5 19 C47.5 17.5 50.5 17.5 51.5 19 M47.4 21 C48.4 22 49.6 22 50.6 21" fill="none" stroke={LINE} strokeWidth="0.35" />
        <circle cx="49" cy="19.5" r="1" fill={suit === 'clubs' ? RED : GOLD} />
        {hand}
      </g>
    )
  }
  if (suit === 'spades') return (
    <g>
      <path d="M49 47 V5" stroke="#7a4f2a" strokeWidth="1.3" />
      <path d="M49 5 L51 9 L49 12 Z M49 9.5 C53.5 9.5 55 12.5 54.5 15.5 C52.5 14 50.5 13.8 49 14 Z" fill={STEEL} stroke={LINE} strokeWidth="0.45" />
      {hand}
    </g>
  )
  if (suit === 'hearts') return (
    <g>
      <path d="M49 46 V16" stroke="#2f7a3a" strokeWidth="1" />
      <path d="M49 9 C54.5 13 54.5 20 49 24 C43.5 20 43.5 13 49 9 Z" fill="#2f7a3a" stroke={LINE} strokeWidth="0.5" />
      <path d="M49 11 V23 M49 15 L46.5 13.5 M49 18 L51.5 16.5 M49 20 L46.5 18.5" stroke="#bfe3a8" strokeWidth="0.35" />
      {hand}
    </g>
  )
  if (suit === 'clubs') return (
    <g>
      <path d="M50 46 C50 34 49 20 46 8" fill="none" stroke={LINE} strokeWidth="0.6" />
      <path d="M46 8 C52 11 54 19 51 30 C49 25 46.5 18 46 8 Z" fill={PAPER} stroke={LINE} strokeWidth="0.45" />
      <path d="M47.2 12 L51.5 14 M47.8 16 L52 18.5 M48.5 20 L52 23" stroke={k.robe} strokeWidth="0.35" />
      {hand}
    </g>
  )
  return (
    <g>
      <path d="M49 47 V16" stroke="#7a4f2a" strokeWidth="1.5" />
      <path d="M46.6 16 H51.4 L50.6 19 H47.4 Z" fill={GOLD} stroke={LINE} strokeWidth="0.4" />
      <path d="M49 6 C52.5 9 52 13 49 15.5 C46 13 45.5 9 49 6 Z" fill="#f08a1c" stroke={LINE} strokeWidth="0.45" />
      <path d="M49 9.5 C50.5 11 50.3 13 49 14.2 C47.7 13 47.5 11 49 9.5 Z" fill="#ffe27a" />
      {hand}
    </g>
  )
}

function CourtHalf({ rank, suit }: { rank: CourtRank; suit: Card['suit'] }) {
  const k = COURT_INKS[suit]
  const fold = 'rgba(29, 26, 23, 0.38)'
  return (
    <g>
      {/* Sleeves and robe: wide shoulders that fill the frame */}
      <path d="M1.5 48 V41 C3 34 9 30.5 18 29.5 H42 C51 30.5 57 34 58.5 41 V48 Z" fill={k.robe} stroke={LINE} strokeWidth="0.7" />
      <path d="M5 47 C6 41 9 37 14 34.5 M10 47 C10.5 42 12.5 38.5 16 36.5 M55 47 C54 41 51 37 46 34.5" fill="none" stroke={fold} strokeWidth="0.5" />
      {/* Sleeve bands: trim with a row of studs */}
      <path d="M3.5 44.5 C6 38.5 10.5 34.5 17 32.5" fill="none" stroke={k.trim} strokeWidth="2.4" />
      <path d="M3.5 44.5 C6 38.5 10.5 34.5 17 32.5" fill="none" stroke={LINE} strokeWidth="0.35" strokeDasharray="0.6 1.8" />
      <path d="M56.5 44.5 C54 38.5 49.5 34.5 43 32.5" fill="none" stroke={k.trim} strokeWidth="2.4" />
      {/* Front panel with chevrons */}
      <path d="M22.5 29.5 H37.5 L35 48 H25 Z" fill={k.robe2} stroke={LINE} strokeWidth="0.6" />
      <path d="M25 34 L30 37 L35 34 M25.3 38.5 L30 41.5 L34.7 38.5 M25.6 43 L30 46 L34.4 43" fill="none" stroke={k.trim} strokeWidth="1.1" />
      <path d="M24 32 L25.5 47 M36 32 L34.5 47" stroke={fold} strokeWidth="0.4" />
      {/* Collar: ermine for the king and queen, a zigzag ruff for the jack */}
      {rank === 'J' ? (
        <path d="M18 30 L20.5 33 L23 30.5 L25.5 33.5 L28 31 L30 34 L32 31 L34.5 33.5 L37 30.5 L39.5 33 L42 30 L40 28 H20 Z" fill={PAPER} stroke={LINE} strokeWidth="0.5" />
      ) : (
        <g>
          <path d="M16.5 30 C21 34.5 39 34.5 43.5 30 C40 27 20 27 16.5 30 Z" fill={PAPER} stroke={LINE} strokeWidth="0.55" />
          <path d="M21 30.6 v1.4 M25 31.6 v1.4 M30 32 v1.4 M35 31.6 v1.4 M39 30.6 v1.4" stroke={LINE} strokeWidth="0.8" strokeLinecap="round" />
        </g>
      )}
      {/* Hair behind the face */}
      {rank === 'Q' && <path d="M22 12 C16.5 18 17 27 19 31 H41 C43 27 43.5 18 38 12 Z" fill={k.hair} stroke={LINE} strokeWidth="0.55" />}
      {rank === 'J' && <path d="M22.5 12 C19.5 17 19.5 24 21.5 28 C23 27 24 25 24 22 H36 C36 25 37 27 38.5 28 C40.5 24 40.5 17 37.5 12 Z" fill={k.hair} stroke={LINE} strokeWidth="0.55" />}
      {rank === 'K' && <path d="M22.5 13 C20.5 18 21 23 22.5 26 H37.5 C39 23 39.5 18 37.5 13 Z" fill={k.hair} stroke={LINE} strokeWidth="0.55" />}
      {/* Neck and face */}
      <path d="M27.5 25 H32.5 V29.5 H27.5 Z" fill={SKIN} stroke={LINE} strokeWidth="0.4" />
      <ellipse cx="30" cy="19.4" rx="6" ry="7.4" fill={SKIN} stroke={LINE} strokeWidth="0.65" />
      <path d="M26 16.6 q1.5 -1 3 0 M31 16.6 q1.5 -1 3 0" fill="none" stroke={LINE} strokeWidth="0.45" />
      <path d="M26.4 18.4 q1.1 -0.8 2.2 0 q-1.1 0.7 -2.2 0 Z M31.4 18.4 q1.1 -0.8 2.2 0 q-1.1 0.7 -2.2 0 Z" fill={LINE} />
      <path d="M30 18.6 L29.1 21.8 L30.4 22" fill="none" stroke={LINE} strokeWidth="0.4" />
      <path d="M28.3 23.6 q1.7 0.9 3.4 0" fill="none" stroke={RED} strokeWidth="0.75" strokeLinecap="round" />
      <circle cx="26.6" cy="21.6" r="1.1" fill="#ef9f9a" opacity="0.55" />
      <circle cx="33.4" cy="21.6" r="1.1" fill="#ef9f9a" opacity="0.55" />
      {rank === 'K' && (
        <g>
          <path d="M24.3 21 C24.2 28 27 31 30 31 C33 31 35.8 28 35.7 21 C34.5 24.5 32 25.2 30 25.2 C28 25.2 25.5 24.5 24.3 21 Z" fill={k.hair} stroke={LINE} strokeWidth="0.5" />
          <path d="M26.5 23.2 C28 22.3 29.5 22.6 30 23 C30.5 22.6 32 22.3 33.5 23.2" fill="none" stroke={k.hair} strokeWidth="1.1" strokeLinecap="round" />
          <path d="M28 26.5 C28.5 28.5 29 29.5 30 30 M32 26.5 C31.5 28.5 31 29.5 30 30" fill="none" stroke={fold} strokeWidth="0.35" />
        </g>
      )}
      {rank === 'Q' && <path d="M24.2 14.5 C26 11 34 11 35.8 14.5 C33 13.4 27 13.4 24.2 14.5 Z" fill={k.hair} />}
      {/* Headwear */}
      {rank === 'K' && (
        <g>
          <path d="M21.6 13 L21 3.5 L24.6 7.6 L27.2 1.8 L30 6.6 L32.8 1.8 L35.4 7.6 L39 3.5 L38.4 13 Z" fill={GOLD} stroke={LINE} strokeWidth="0.65" strokeLinejoin="round" />
          <path d="M21.6 10.4 H38.4 V13.4 H21.6 Z" fill={k.robe2 === GOLD ? RED : k.robe2} stroke={LINE} strokeWidth="0.45" />
          <circle cx="25" cy="11.9" r="0.75" fill={PAPER} /><circle cx="30" cy="11.9" r="0.9" fill={k.robe === GOLD ? BLUE : k.robe} stroke={PAPER} strokeWidth="0.3" /><circle cx="35" cy="11.9" r="0.75" fill={PAPER} />
          <circle cx="21" cy="3.4" r="0.8" fill={PAPER} stroke={LINE} strokeWidth="0.3" /><circle cx="27.2" cy="1.8" r="0.8" fill={PAPER} stroke={LINE} strokeWidth="0.3" />
          <circle cx="32.8" cy="1.8" r="0.8" fill={PAPER} stroke={LINE} strokeWidth="0.3" /><circle cx="39" cy="3.4" r="0.8" fill={PAPER} stroke={LINE} strokeWidth="0.3" />
        </g>
      )}
      {rank === 'Q' && (
        <g>
          <path d="M23 13 L23.4 7 L26.4 9.6 L30 4.6 L33.6 9.6 L36.6 7 L37 13 Z" fill={GOLD} stroke={LINE} strokeWidth="0.6" strokeLinejoin="round" />
          <path d="M23 11.4 H37" stroke={LINE} strokeWidth="0.35" />
          <circle cx="30" cy="4.2" r="0.9" fill={PAPER} stroke={LINE} strokeWidth="0.3" />
          <circle cx="23.4" cy="6.8" r="0.7" fill={PAPER} stroke={LINE} strokeWidth="0.3" /><circle cx="36.6" cy="6.8" r="0.7" fill={PAPER} stroke={LINE} strokeWidth="0.3" />
          <circle cx="30" cy="9.6" r="1" fill={k.robe2 === GOLD ? RED : k.robe2} stroke={LINE} strokeWidth="0.3" />
        </g>
      )}
      {rank === 'J' && (
        <g>
          <path d="M20.5 13.8 C20 7 39.5 5.6 40.5 12 L41 14 L20.2 14.6 Z" fill={k.robe2} stroke={LINE} strokeWidth="0.6" />
          <path d="M20.3 12.4 L40.8 11.8 L41 14 L20.2 14.6 Z" fill={k.trim} stroke={LINE} strokeWidth="0.45" />
          <path d="M37 9 C41 4 46 3 50 4 C46 5 42 7.5 39 10.5" fill={PAPER} stroke={LINE} strokeWidth="0.45" />
        </g>
      )}
      <CourtHeld rank={rank} suit={suit} k={k} />
      {/* The suit pip in the frame's corner */}
      <g transform="translate(2.6 2.6) scale(0.15)" fill={k.ink}>
        <path d={SUIT_PATHS[suit]} />
      </g>
    </g>
  )
}

function CourtArt({ card }: { card: Card }) {
  const rank = card.rank as CourtRank
  const k = COURT_INKS[card.suit]
  return (
    <svg className="card-court" viewBox="0 0 60 96" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect x="0.7" y="0.7" width="58.6" height="94.6" rx="1.2" fill={PAPER} stroke={k.ink} strokeWidth="1.1" />
      <svg x="2.4" y="2.4" width="55.2" height="91.2" viewBox="0 0 60 96" preserveAspectRatio="none">
        <CourtHalf rank={rank} suit={card.suit} />
        <g transform="rotate(180 30 48)">
          <CourtHalf rank={rank} suit={card.suit} />
        </g>
        <path d="M0 48 H60" stroke={LINE} strokeWidth="0.5" />
      </svg>
      <rect x="2.4" y="2.4" width="55.2" height="91.2" rx="0.6" fill="none" stroke={GOLD} strokeWidth="0.6" />
    </svg>
  )
}

/* Jumbo faces (phones): the court's own headwear over the pip, in a small frame. */
function CourtBadge({ card }: { card: Card }) {
  const k = COURT_INKS[card.suit]
  const rank = card.rank as CourtRank
  return (
    <svg className="card-court-badge" viewBox="0 0 40 52" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="38" height="50" rx="3" fill="#fbf1d6" stroke={k.ink} strokeWidth="1.4" />
      <rect x="3.4" y="3.4" width="33.2" height="45.2" rx="1.8" fill="none" stroke={GOLD} strokeWidth="1" />
      {rank === 'K' && <path d="M9 21 L8 8 L14 14 L20 5 L26 14 L32 8 L31 21 Z" fill={GOLD} stroke={LINE} strokeWidth="1.1" strokeLinejoin="round" />}
      {rank === 'Q' && <path d="M10 21 L10.5 11 L15.5 15 L20 8 L24.5 15 L29.5 11 L30 21 Z" fill={GOLD} stroke={LINE} strokeWidth="1.1" strokeLinejoin="round" />}
      {rank === 'Q' && <circle cx="20" cy="7.6" r="1.8" fill={PAPER} stroke={LINE} strokeWidth="0.7" />}
      {rank === 'J' && <path d="M8.5 21 C8 11 31 9 31.5 19 L32 21.5 Z" fill={k.robe2} stroke={LINE} strokeWidth="1.1" />}
      {rank === 'J' && <path d="M27 13 C30 8 34 6.5 36 7 C33 8.5 31 11 29.5 14" fill={PAPER} stroke={LINE} strokeWidth="0.8" />}
      <path d="M9 18.5 H31" stroke={k.robe === GOLD ? RED : k.robe} strokeWidth="2.6" />
      <g transform="translate(9 23) scale(0.34)" fill={k.ink}>
        <path d={SUIT_PATHS[card.suit]} />
      </g>
    </svg>
  )
}

/* The ace of spades: the big spade with an inner keyline and filigree, in a scrolled ring. */
function AceOfSpades() {
  const leaves = Array.from({ length: 16 }, (_, i) => i * 22.5)
  return (
    <svg className="card-ace-art" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <circle cx="50" cy="52" r="45" fill="none" stroke="currentColor" strokeWidth="0.8" />
      <circle cx="50" cy="52" r="41.5" fill="none" stroke="currentColor" strokeWidth="0.4" strokeDasharray="1 1.6" />
      {leaves.map(a => (
        <g key={a} transform={`rotate(${a} 50 52)`}>
          <path d="M50 4.5 C52.6 6.6 52.6 9.6 50 11.2 C47.4 9.6 47.4 6.6 50 4.5 Z" fill="currentColor" />
        </g>
      ))}
      <g transform="translate(16 18) scale(1.06)">
        <path d={SUIT_PATHS.spades} fill="currentColor" />
        <g transform="translate(32 34) scale(0.74) translate(-32 -34)">
          <path d={SUIT_PATHS.spades} fill="none" stroke="#fffdf8" strokeWidth="1.3" />
        </g>
        <path d="M32 17 C35 22 38 25 38 29.5 C38 33 35 34.5 32 32.5 C29 34.5 26 33 26 29.5 C26 25 29 22 32 17 Z" fill="#fffdf8" />
        <path d="M32 21 C33.6 24 35.2 26 35.2 28.8 C35.2 30.6 33.8 31.2 32 30 C30.2 31.2 28.8 30.6 28.8 28.8 C28.8 26 30.4 24 32 21 Z" fill="currentColor" />
        <path d="M21 36 C24 33.5 27 34.5 28.5 37 C26 37.2 24 38.4 22.6 40.5 M43 36 C40 33.5 37 34.5 35.5 37 C38 37.2 40 38.4 41.4 40.5" fill="none" stroke="#fffdf8" strokeWidth="1.1" strokeLinecap="round" />
        <circle cx="32" cy="40" r="1.6" fill="#fffdf8" />
      </g>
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

export const PlayingCard = memo(function PlayingCard({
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
              {(card.rank === 'J' || card.rank === 'Q' || card.rank === 'K') && <CourtBadge card={card} />}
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
})
