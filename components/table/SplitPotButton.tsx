'use client'

import { useEffect, useState } from 'react'

import type { SeatPlayer, SplitPotView } from '@/lib/poker/types'

interface SplitPotButtonProps {
  splitPot: SplitPotView | undefined
  players: SeatPlayer[]
  yourId: string
  isConnected: boolean
  variant: 'desktop' | 'mobile'
  /** agree true: offer, or accept the other player's offer. false: cancel yours or turn theirs down. */
  onRespond: (agree: boolean, key: string) => void
}

/** Same money rules as the pot display ($1,234, $12.5K, $1.25M). */
export function formatSplitAmount(amount: number): string {
  if (amount >= 1000000) return `$${(amount / 1000000).toFixed(2)}M`
  if (amount >= 10000) return `$${(amount / 1000).toFixed(1)}K`
  return `$${Math.round(amount).toLocaleString()}`
}

function shortName(player: Pick<SeatPlayer, 'nickname' | 'isBot'> | undefined): string {
  if (!player) return 'Your opponent'
  const name = (player.isBot ? player.nickname.replace(/^Bot\s+/i, '') : player.nickname).trim() || player.nickname
  return name.length <= 12 ? name : (name.split(/\s+/)[0] ?? name).slice(0, 12)
}

/**
 * Heads-up "Split $X" button. Only the two live players see it, from the deal
 * to the showdown. One taps to offer; the other sees the offer highlighted and
 * taps to accept (or No). Tapping your own offer again withdraws it. The
 * server owns the rules: this only sends the key of the pot it showed.
 */
export function SplitPotButton({ splitPot, players, yourId, isConnected, variant, onRespond }: SplitPotButtonProps) {
  // The key of the pot we just tapped on: stay disabled until the server answers.
  const [sentKey, setSentKey] = useState<string | null>(null)
  const stateKey = splitPot ? `${splitPot.status}:${splitPot.key}:${splitPot.proposerId ?? ''}` : ''
  useEffect(() => {
    setSentKey(null)
  }, [stateKey])

  if (!splitPot || splitPot.status === 'agreed' || !yourId || !splitPot.playerIds.includes(yourId)) {
    return null
  }

  const amount = formatSplitAmount(splitPot.share)
  const opponent = players.find(player => player.id !== yourId && splitPot.playerIds.includes(player.id))
  // Bots never offer or accept a split, so the button would go nowhere.
  if (opponent?.isBot) return null
  const offeredByMe = splitPot.status === 'offered' && splitPot.proposerId === yourId
  const offeredToMe = splitPot.status === 'offered' && splitPot.proposerId !== yourId
  const busy = !isConnected || sentKey === stateKey

  const send = (agree: boolean) => {
    if (busy) return
    setSentKey(stateKey)
    onRespond(agree, splitPot.key)
  }

  const state = offeredToMe ? 'incoming' : offeredByMe ? 'waiting' : 'idle'

  return (
    <div
      className="split-pot-dock"
      data-variant={variant}
      data-state={state}
      role="group"
      aria-label="Split the pot"
    >
      {offeredToMe ? (
        <>
          <span className="split-pot-note" role="status" aria-live="polite">
            {shortName(opponent)} wants to split.
          </span>
          <button
            type="button"
            className="split-pot-btn is-accept"
            disabled={busy}
            onClick={() => send(true)}
            aria-label={`Accept the split: ${amount} each`}
          >
            Split {amount}?
          </button>
          <button
            type="button"
            className="split-pot-no"
            disabled={busy}
            onClick={() => send(false)}
            aria-label="Turn down the split"
          >
            No
          </button>
        </>
      ) : offeredByMe ? (
        <button
          type="button"
          className="split-pot-btn is-waiting"
          disabled={busy}
          onClick={() => send(false)}
          aria-label={`Split ${amount} offered. Tap to cancel.`}
          title="Tap to cancel your offer"
        >
          <span>Split {amount} offered</span>
          <small>Tap to cancel</small>
        </button>
      ) : (
        <button
          type="button"
          className="split-pot-btn"
          disabled={busy}
          onClick={() => send(true)}
          aria-label={`Offer to split the pot, ${amount} each`}
          title={`Offer ${shortName(opponent)} a split, ${amount} each. Both must agree.`}
        >
          Split {amount}
        </button>
      )}
    </div>
  )
}
