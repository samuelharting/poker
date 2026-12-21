'use client'

import { memo, useLayoutEffect, useRef } from 'react'

/**
 * 2D table motion, all of it transform and opacity (Web Animations, nothing
 * at all with prefers-reduced-motion). Purely decorative: it reads the DOM the
 * table already drew and never changes what it shows.
 * - A new hand: each seat's cards are dealt from the middle of the table, one
 *   seat after another from the dealer's left.
 * - A street ends: the bets slide into the pot. The bet pills unmount the
 *   moment the server sweeps them, so this remembers where each pill last sat.
 * - A hand is paid: a stream of chips slides from the pot to the winner.
 */

const BET_FLIGHT_MS = 300
// Phone calm: one chip per bet and a short stream to the winner (big pots no longer pour more).
const BET_CHIPS = 1
const BET_STAGGER_MS = 45
/** The pot to the winner: a little stream of chips. */
const WIN_FLIGHT_MS = 420
const WIN_STAGGER_MS = 50
const WIN_CHIPS = 4
const BIG_WIN_CHIPS = 4
/** Dealing: each seat's pair flies in this long, the next seat this much later. */
const DEAL_FLIGHT_MS = 300
const DEAL_SEAT_GAP_MS = 55
const EASE_SLIDE = 'cubic-bezier(0.25, 0.75, 0.3, 1)'

interface Point {
  x: number
  y: number
}

interface SeatBet {
  bet: number
  at: Point | null
}

export interface ChipFlightPlayer {
  id: string
  bet: number
  seatIndex?: number
  isDealer?: boolean
  hasCards?: boolean
}

/** Seats in dealing order: the first seat left of the button, round the table, the button last. */
export function getDealOrder(players: ReadonlyArray<ChipFlightPlayer>): string[] {
  const dealt = players
    .filter(player => player.hasCards && typeof player.seatIndex === 'number')
    .sort((a, b) => (a.seatIndex ?? 0) - (b.seatIndex ?? 0))
  const button = dealt.findIndex(player => player.isDealer)
  if (button < 0) return dealt.map(player => player.id)
  return [...dealt.slice(button + 1), ...dealt.slice(0, button + 1)].map(player => player.id)
}

export const TwoDChipFlights = memo(function TwoDChipFlights({
  players,
  winnerIds,
  big = false,
  dealKey = null,
}: {
  players: ReadonlyArray<ChipFlightPlayer>
  /** The players being paid right now (empty until the payout shows). */
  winnerIds: ReadonlyArray<string>
  /** A big pot or an all-in showdown: more chips, gold ones. */
  big?: boolean
  /** The running hand (null between hands): a new value deals the cards. */
  dealKey?: number | null
}) {
  const layerRef = useRef<HTMLDivElement>(null)
  const lastBets = useRef(new Map<string, SeatBet>())
  const lastPot = useRef<Point | null>(null)
  const lastWinners = useRef('')
  // The hand already on the table when this mounts is not dealt again
  // (a reload or a seat change mid-hand).
  const lastDeal = useRef<number | null>(dealKey)
  // Only look at the DOM when a bet, the winners or the hand change (the
  // table re-renders every timer tick).
  const betsKey = players.map(player => `${player.id}:${player.bet}`).join('|')
  const winnersKey = winnerIds.join('|')

  useLayoutEffect(() => {
    const layer = layerRef.current
    const arena = layer?.parentElement
    if (!layer || !arena) return
    const reduce = typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const canAnimate = !reduce && typeof layer.animate === 'function'
    const base = layer.getBoundingClientRect()
    const centreOf = (element: Element | null | undefined): Point | null => {
      if (!element) return null
      const rect = element.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return null
      return { x: rect.left + rect.width / 2 - base.left, y: rect.top + rect.height / 2 - base.top }
    }
    const anchorOf = (playerId: string) =>
      arena.querySelector(`[data-gif-anchor="${CSS.escape(playerId)}"]`)

    const pot = centreOf(arena.querySelector('.mobile-board-zone .pot-display'))
      ?? centreOf(arena.querySelector('.mobile-board-zone .community-cards'))
    const potTarget = pot ?? lastPot.current

    // A chip on a short arc: it lifts a little on the way, lands, then is gone.
    const fly = (from: Point, to: Point, delay: number, kind: 'bet' | 'win') => {
      if (!canAnimate) return
      const chip = document.createElement('span')
      chip.className = kind === 'win' ? `pn-flight-chip is-win${big ? ' is-big' : ''}` : 'pn-flight-chip'
      chip.style.transform = `translate(${from.x}px, ${from.y}px)`
      layer.appendChild(chip)
      const lift = Math.min(28, Math.hypot(to.x - from.x, to.y - from.y) * 0.12)
      const mid = { x: from.x + (to.x - from.x) * 0.55, y: from.y + (to.y - from.y) * 0.55 - lift }
      const animation = chip.animate(
        [
          { transform: `translate(${from.x}px, ${from.y}px) scale(1)`, opacity: 1 },
          { transform: `translate(${mid.x}px, ${mid.y}px) scale(1.08)`, opacity: 1, offset: 0.55 },
          { transform: `translate(${to.x}px, ${to.y}px) scale(0.86)`, opacity: 1, offset: 0.9 },
          { transform: `translate(${to.x}px, ${to.y}px) scale(0.7)`, opacity: 0 },
        ],
        { duration: kind === 'win' ? WIN_FLIGHT_MS : BET_FLIGHT_MS, delay, easing: EASE_SLIDE, fill: 'both' }
      )
      const done = () => chip.remove()
      animation.onfinish = done
      animation.oncancel = done
    }

    // A new hand: deal each seat's cards in from the middle of the table.
    if (dealKey !== null && dealKey !== lastDeal.current && canAnimate) {
      const from = potTarget ?? centreOf(arena)
      if (from) {
        getDealOrder(players).forEach((playerId, order) => {
          const anchor = anchorOf(playerId)
          const targets = anchor?.matches('.mobile-hero-lane')
            ? [...anchor.querySelectorAll('.own-card-slot')]
            : [...(anchor?.querySelectorAll('.mobile-seat-puck .mobile-edge-seat-cards') ?? [])]
          targets.forEach((element, index) => {
            const at = centreOf(element)
            if (!at) return
            ;(element as HTMLElement).animate(
              [
                { transform: `translate(${from.x - at.x}px, ${from.y - at.y}px) scale(0.45) rotate(-14deg)`, opacity: 0 },
                { opacity: 1, offset: 0.25 },
                { transform: 'none', opacity: 1 },
              ],
              { duration: DEAL_FLIGHT_MS, delay: order * DEAL_SEAT_GAP_MS + index * 70, easing: EASE_SLIDE, fill: 'backwards' }
            )
          })
        })
      }
    }
    lastDeal.current = dealKey

    // Bets swept into the pot.
    const next = new Map<string, SeatBet>()
    for (const player of players) {
      const before = lastBets.current.get(player.id)
      if (before && before.bet > 0 && player.bet === 0 && before.at && potTarget) {
        for (let index = 0; index < BET_CHIPS; index += 1) {
          fly({ x: before.at.x + index * 4, y: before.at.y - index * 3 }, potTarget, index * BET_STAGGER_MS, 'bet')
        }
      }
      const pill = player.bet > 0 ? anchorOf(player.id)?.querySelector('.mobile-bet-indicator') : null
      next.set(player.id, { bet: player.bet, at: centreOf(pill) ?? (player.bet > 0 ? before?.at ?? null : null) })
    }
    lastBets.current = next

    // The pot paid to the winner(s).
    if (winnersKey && winnersKey !== lastWinners.current && potTarget) {
      for (const winnerId of winnerIds) {
        const anchor = anchorOf(winnerId)
        const target = centreOf(anchor?.querySelector('.mobile-edge-seat, .mobile-hero-seat') ?? anchor)
        if (!target) continue
        const count = big ? BIG_WIN_CHIPS : WIN_CHIPS
        for (let index = 0; index < count; index += 1) {
          // A loose stream, not one dot: each chip leaves a little off centre.
          const spread = (index % 3 - 1) * 9
          const from = { x: potTarget.x + spread, y: potTarget.y + ((index * 7) % 3 - 1) * 5 }
          fly(from, { x: target.x + spread * 0.6, y: target.y }, index * WIN_STAGGER_MS, 'win')
        }
      }
    }
    lastWinners.current = winnersKey
    if (pot) lastPot.current = pot
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the keys stand for players / winnerIds
  }, [betsKey, winnersKey, dealKey])

  return <div ref={layerRef} className="pn-flight-layer" aria-hidden="true" />
})
