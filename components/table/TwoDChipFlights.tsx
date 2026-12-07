'use client'

import { useLayoutEffect, useRef } from 'react'

/**
 * 2D table motion: when a street ends the bets slide into the pot, and when a
 * hand is paid the pot slides to the winner. The bet pills unmount the moment
 * the server sweeps them, so this remembers where each pill last sat and flies
 * a small chip from there (Web Animations, under 250ms, nothing at all with
 * prefers-reduced-motion). Purely decorative: it reads the DOM the table
 * already drew and never changes it.
 */

const FLIGHT_MS = 200
/** The pot to the winner: a little stream of chips (each one under 250ms). */
const WIN_FLIGHT_MS = 240
const WIN_STAGGER_MS = 28
const WIN_CHIPS = 6
const BIG_WIN_CHIPS = 10

interface Point {
  x: number
  y: number
}

interface SeatBet {
  bet: number
  at: Point | null
}

export function TwoDChipFlights({
  players,
  winnerIds,
  big = false,
}: {
  players: ReadonlyArray<{ id: string; bet: number }>
  /** The players being paid right now (empty until the payout shows). */
  winnerIds: ReadonlyArray<string>
  /** A big pot or an all-in showdown: more chips, gold ones. */
  big?: boolean
}) {
  const layerRef = useRef<HTMLDivElement>(null)
  const lastBets = useRef(new Map<string, SeatBet>())
  const lastPot = useRef<Point | null>(null)
  const lastWinners = useRef('')
  // Only look at the DOM when a bet or the winners change (the table
  // re-renders every timer tick).
  const betsKey = players.map(player => `${player.id}:${player.bet}`).join('|')
  const winnersKey = winnerIds.join('|')

  useLayoutEffect(() => {
    const layer = layerRef.current
    const arena = layer?.parentElement
    if (!layer || !arena) return
    const reduce = typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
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

    const fly = (from: Point, to: Point, delay = 0, kind: 'bet' | 'win' = 'bet') => {
      if (reduce || typeof layer.animate !== 'function') return
      const chip = document.createElement('span')
      chip.className = kind === 'win' ? `pn-flight-chip is-win${big ? ' is-big' : ''}` : 'pn-flight-chip'
      chip.style.transform = `translate(${from.x}px, ${from.y}px)`
      layer.appendChild(chip)
      const animation = chip.animate(
        [
          { transform: `translate(${from.x}px, ${from.y}px) scale(1)`, opacity: 1 },
          { transform: `translate(${to.x}px, ${to.y}px) scale(0.8)`, opacity: kind === 'win' ? 0.4 : 0.15 },
        ],
        { duration: kind === 'win' ? WIN_FLIGHT_MS : FLIGHT_MS, delay, easing: 'cubic-bezier(0.3, 0.7, 0.3, 1)', fill: 'both' }
      )
      const done = () => chip.remove()
      animation.onfinish = done
      animation.oncancel = done
    }

    // Bets swept into the pot.
    const next = new Map<string, SeatBet>()
    for (const player of players) {
      const before = lastBets.current.get(player.id)
      if (before && before.bet > 0 && player.bet === 0 && before.at && potTarget) {
        fly(before.at, potTarget)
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
  }, [betsKey, winnersKey])

  return <div ref={layerRef} className="pn-flight-layer" aria-hidden="true" />
}
