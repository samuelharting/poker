'use client'

import { memo, useLayoutEffect, useRef } from 'react'
import { groupDigits } from '@/lib/formatChips'

/**
 * 2D table motion, all of it transform and opacity (Web Animations, nothing
 * at all with prefers-reduced-motion). Purely decorative: it reads the DOM the
 * table already drew and never changes what it shows.
 * - A new hand: each seat's cards are dealt from the middle of the table, one
 *   seat after another from the dealer's left.
 * - A street ends (or everyone folds): each bet's own chips slide into the pot.
 *   The bet pills unmount the moment the server sweeps them, so this keeps a
 *   copy of each one and remembers where it lay.
 * - A hand is paid: the pot itself, chips and figure, slides to the winner.
 */

const BET_FLIGHT_MS = 320
/** The pot on its way to the winner. */
const WIN_FLIGHT_MS = 620
/** The cards of a new hand. */
const DEAL_FLIGHT_MS = 300
const DEAL_SEAT_GAP_MS = 60
const EASE_SLIDE = 'cubic-bezier(0.32, 0.72, 0.24, 1)'

interface Point {
  x: number
  y: number
}

interface SeatBet {
  bet: number
  at: Point | null
  /** A copy of the bet's chips, for the slide into the pot. */
  chips: Node | null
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
  potAmount,
  dealKey = null,
}: {
  players: ReadonlyArray<ChipFlightPlayer>
  /** The players being paid right now (empty until the payout shows). */
  winnerIds: ReadonlyArray<string>
  /** The figure on the pot (0 once it is paid). */
  potAmount: number
  /** The running hand (null between hands): a new value deals the cards. */
  dealKey?: number | null
}) {
  const layerRef = useRef<HTMLDivElement>(null)
  const lastBets = useRef(new Map<string, SeatBet>())
  const lastPot = useRef<{ at: Point; node: Node } | null>(null)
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

    const potElement = arena.querySelector('.mobile-pot-wrap')
    const pot = centreOf(potElement?.querySelector('.pot-display'))
    const potTarget = pot ?? lastPot.current?.at ?? centreOf(arena.querySelector('.mobile-board-zone .community-cards'))

    // Copied chips travel from one place to another: transform and opacity only.
    const fly = (node: Node | null, from: Point, to: Point, kind: 'bet' | 'pot', delay = 0) => {
      if (!canAnimate || !node) return
      const flight = document.createElement('span')
      flight.className = `pn-flight is-${kind}`
      flight.appendChild(node)
      layer.appendChild(flight)
      const at = (point: Point, scale: number) => `translate(${point.x}px, ${point.y}px) translate(-50%, -50%) scale(${scale})`
      const animation = flight.animate(
        [
          { transform: at(from, 1), opacity: 1 },
          { transform: at(to, kind === 'pot' ? 0.9 : 1), opacity: 1, offset: 0.86 },
          { transform: at(to, kind === 'pot' ? 0.8 : 1), opacity: 0 },
        ],
        { duration: kind === 'pot' ? WIN_FLIGHT_MS : BET_FLIGHT_MS, delay, easing: EASE_SLIDE, fill: 'both' }
      )
      const done = () => flight.remove()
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
    const handJustEnded = dealKey === null && lastDeal.current !== null
    lastDeal.current = dealKey

    // Bets swept into the pot: a street ended, or the hand did with bets still out.
    let swept = false
    const next = new Map<string, SeatBet>()
    for (const player of players) {
      const before = lastBets.current.get(player.id)
      if (before && before.bet > 0 && (player.bet === 0 || handJustEnded) && before.at && potTarget) {
        fly(before.chips, before.at, potTarget, 'bet')
        swept = true
      }
      const live = player.bet > 0 && dealKey !== null
      const pill = live ? anchorOf(player.id)?.querySelector('.mobile-bet-indicator') : null
      next.set(player.id, {
        bet: live ? player.bet : 0,
        at: centreOf(pill) ?? (live ? before?.at ?? null : null),
        chips: pill?.querySelector('.chip-pile')?.cloneNode(true) ?? (live ? before?.chips ?? null : null),
      })
    }
    lastBets.current = next

    // The pot goes to the winner. Split between several, each gets the chips without the total.
    if (winnersKey && winnersKey !== lastWinners.current && potTarget) {
      for (const winnerId of winnerIds) {
        const anchor = anchorOf(winnerId)
        const target = centreOf(anchor?.querySelector('.mobile-edge-seat, .mobile-hero-seat') ?? anchor)
        const node = lastPot.current?.node.cloneNode(true) ?? null
        if (winnerIds.length > 1) (node as Element | null)?.querySelector('.pn-flight-figure')?.remove()
        if (target) fly(node, potTarget, target, 'pot', swept ? BET_FLIGHT_MS * 0.8 : 0)
      }
    }
    lastWinners.current = winnersKey
    if (pot && potElement) {
      const node = document.createElement('span')
      node.className = 'pn-flight-pot'
      const chips = potElement.querySelector('.pot-pile')?.cloneNode(true) as Element | undefined
      if (chips) {
        chips.classList.remove('pot-pile')
        node.appendChild(chips)
      }
      const figure = document.createElement('span')
      figure.className = 'pn-flight-figure'
      figure.textContent = `$${groupDigits(potAmount)}`
      node.appendChild(figure)
      lastPot.current = { at: pot, node }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the keys stand for players / winnerIds
  }, [betsKey, winnersKey, dealKey, potAmount])

  return <div ref={layerRef} className="pn-flight-layer" aria-hidden="true" />
})
