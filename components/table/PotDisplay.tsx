'use client'

import { memo, useState } from 'react'
import type { Pot } from '@/lib/poker/types'
import { groupDigits } from '@/lib/formatChips'
import { MOTION_MS } from '@/lib/motion'
import { CountUpAmount } from './CountUpAmount'

interface PotDisplayProps {
  totalPot: number
  pots: Pot[]
  currentBet: number
  toCall: number
  /** Pots of 40 big blinds and up get a bigger bump and a light across the figure. */
  bigBlind?: number
}

/** A pot this many big blinds or more is "big" (a heavier bump when it grows). */
export const BIG_POT_BLINDS = 40

function formatAmount(amount: number): string {
  if (amount >= 1000000) return `$${(amount / 1000000).toFixed(2)}M`
  if (amount >= 10000) return `$${(amount / 1000).toFixed(1)}K`
  return `$${groupDigits(amount)}`
}

/**
 * Counts each growth of the pot: `tick` flips between 'a' and 'b' so the
 * CSS bump restarts (two keyframe names, same move) without a remount.
 */
function usePotTick(totalPot: number) {
  const [state, setState] = useState({ pot: totalPot, ticks: 0 })
  if (state.pot !== totalPot) {
    setState({ pot: totalPot, ticks: totalPot > state.pot ? state.ticks + 1 : state.ticks })
  }
  return state.ticks
}

export const PotDisplay = memo(function PotDisplay({ totalPot, pots, currentBet, toCall, bigBlind = 0 }: PotDisplayProps) {
  const ticks = usePotTick(totalPot)
  if (totalPot === 0 && currentBet === 0) return null

  // A "pot" only one player can win is their own uncalled chips coming back,
  // not a side pot: it stays in the total but is never listed as "Side 1".
  const contestedPots = pots.filter(pot => pot.eligiblePlayerIds.length > 1)
  const showBreakdown = contestedPots.length > 1
  const isBig = bigBlind > 0 && totalPot >= bigBlind * BIG_POT_BLINDS

  return (
    <div className="pot-display">
      <div
        className="pot-display-card"
        data-tick={ticks > 0 ? (ticks % 2 ? 'a' : 'b') : undefined}
        data-big={isBig ? 'true' : undefined}
      >
        <div className="pot-display-label">
          {showBreakdown ? 'Total Pot' : 'Pot'}
        </div>
        <div className="pot-display-value">
          <CountUpAmount value={totalPot} format={formatAmount} countFrom="shown" durationMs={MOTION_MS.tick} />
        </div>
        {isBig && ticks > 0 && <span key={ticks} className="motion-pot-sheen" aria-hidden="true" />}

        {showBreakdown && (
          <div className="pot-side-list">
            {contestedPots.map((pot, i) => (
              <div key={i} className="pot-side-row">
                {i === 0 ? 'Main' : `Side ${i}`}: {formatAmount(pot.amount)}
              </div>
            ))}
          </div>
        )}
      </div>

      {toCall > 0 && (
        <div className="pot-to-call">
          <span className="pot-to-call-label">To call</span>
          <span className="pot-to-call-value">{formatAmount(toCall)}</span>
        </div>
      )}
    </div>
  )
})
