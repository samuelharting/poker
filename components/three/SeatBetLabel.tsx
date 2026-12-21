'use client'

import { useEffect, useRef, useState } from 'react'
import { CountUpAmount } from '@/components/table/CountUpAmount'
import { groupDigits } from '@/lib/formatChips'
import { MOTION_MS, prefersReducedMotion } from '@/lib/motion'
import { getBetMarker, type BetMarkerKind } from './tableBetMarkers'
import type { ThreePlayerView } from './tableViewModel'

interface ShownBet {
  amount: number
  tag: string
  kind: BetMarkerKind
  actionKey: string
}

const formatBet = (amount: number) => `$${groupDigits(amount)}`

/**
 * An opponent's bet label on the felt (3D table). Each new action pops it in
 * and the amount ticks up from what they had in before (a raise from $40 to
 * $120 counts 40 to 120). When the chips are pulled in, or the hand ends, the
 * label stays a moment to fade and drift off instead of vanishing.
 * Outside the (scaled) plate button, so it sits exactly on the chips.
 */
export function SeatBetLabel({ player, show }: { player: ThreePlayerView; show: boolean }) {
  const marker = getBetMarker(player)
  const live: ShownBet | null = show
    ? { amount: player.bet, tag: marker.tag, kind: marker.kind, actionKey: player.actionKey || 'bet' }
    : null

  // What this label counts up from: the amount the previous action left in.
  const startRef = useRef({ key: live?.actionKey ?? '', from: 0, last: 0 })
  if (live && live.actionKey !== startRef.current.key) {
    startRef.current = { key: live.actionKey, from: startRef.current.last, last: live.amount }
  } else if (live) {
    startRef.current.last = live.amount
  } else {
    startRef.current.last = 0
  }

  // The last label shown, kept through its exit.
  const [leaving, setLeaving] = useState<ShownBet | null>(null)
  const [lastLive, setLastLive] = useState<ShownBet | null>(live)
  if ((live?.actionKey ?? null) !== (lastLive?.actionKey ?? null) || live?.amount !== lastLive?.amount) {
    setLastLive(live)
    setLeaving(!live && lastLive && !prefersReducedMotion() ? lastLive : null)
  }

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => setLeaving(null), MOTION_MS.bubbleOut)
    return () => window.clearTimeout(timer)
  }, [leaving])

  const bet = live ?? leaving
  if (!bet) return null
  return (
    <span
      key={bet.actionKey}
      className="cinematic-seat-bet"
      data-kind={bet.kind}
      data-leaving={live ? undefined : 'true'}
      aria-hidden={live ? undefined : true}
      aria-label={live ? `${player.nickname}: ${bet.tag} ${bet.amount.toLocaleString()}` : undefined}
    >
      <small aria-hidden="true">{bet.tag}</small>
      <b aria-hidden="true">
        <CountUpAmount value={bet.amount} format={formatBet} countFrom={startRef.current.from} durationMs={MOTION_MS.tick} />
      </b>
    </span>
  )
}
