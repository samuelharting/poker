'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import type { TableState } from '@/lib/poker/types'
import type { RoomNotice, SessionEnded } from '@/hooks/useRoom'
import { getRebuyStatus, requestRebuy } from '@/components/table/LedgerPanel'
import { useBannerLane } from '@/lib/bannerLane'
import './membership-layer.css'

const NOTICE_LIFETIME_MS = 5_000

const SESSION_COPY: Record<SessionEnded['reason'], { title: string; action: string }> = {
  kicked: { title: 'You were removed from the table', action: 'Rejoin table' },
  replaced: { title: 'Open in another tab', action: 'Play in this tab' },
  name_taken: { title: 'That nickname is taken', action: 'Try again' },
}

export function getNoticeText(notice: RoomNotice, yourId: string): string {
  if (notice.kind === 'host_changed' && notice.playerId && notice.playerId === yourId) {
    return 'You are now the host'
  }
  if (notice.kind === 'ledger') return shortLedgerText(notice.message)
  return notice.message
}

/**
 * Chip changes as a short toast: "Nova +$2,600", "Dan -$100" instead of
 * "Sam removed $100 from Bot Dan" (the LOG keeps the full line).
 */
export function shortLedgerText(message: string): string {
  const name = (raw: string) => raw.replace(/^Bot\s+/i, '').trim()
  const money = /(\$[\d,.]+[KkMm]?)/.source
  const added = new RegExp(`^(.+?) added ${money} to (.+)$`).exec(message)
  const removed = new RegExp(`^(.+?) removed ${money} from (.+)$`).exec(message)
  const match = added ?? removed
  if (!match) return message
  const [, actor, amount, target] = match
  const who = /^their own stack$/i.test(target!) ? actor! : target!
  return `${name(who)} ${added ? '+' : '-'}${amount}`
}

/** Which "you are not playing" bar shows: out of chips mid-hand, sitting out, or none. */
export function getSitOutBar(tableState: TableState | null, yourId: string): 'busted' | 'away' | null {
  const me = tableState?.players.find(player => player.id === yourId)
  if (!me) return null
  // No chips and not in the hand (an all-in player also shows a $0 stack).
  const isLiveInHand = Boolean(me.hasCards && (me.status === 'active' || me.status === 'all_in'))
  const isBusted = me.stack <= 0 && !isLiveInHand
  // Busted mid-hand: say so right away and point at the rebuy. Between hands
  // the cashier card (desktop) or the between-hands dock (phones) takes over.
  if (isBusted) return tableState?.phase === 'in_hand' ? 'busted' : null
  return me.isAway ? 'away' : null
}

interface MembershipLayerProps {
  tableState: TableState | null
  yourId: string
  isConnected: boolean
  sessionEnded: SessionEnded | null
  notices: RoomNotice[]
  onDismissNotice: (id: string) => void
  onSetSittingOut: (sittingOut: boolean) => void
}

/**
 * Seat-membership feedback that sits above both the 3D and 2D tables:
 * the "your session ended" screen, table notices (new host), and the
 * "Sitting out - I'm back" bar for players benched after missed hands.
 */
export function MembershipLayer({
  tableState,
  yourId,
  isConnected,
  sessionEnded,
  notices,
  onDismissNotice,
  onSetSittingOut,
}: MembershipLayerProps) {
  const latestNotice = notices[notices.length - 1]

  useEffect(() => {
    if (!latestNotice) return
    const timer = window.setTimeout(() => onDismissNotice(latestNotice.id), NOTICE_LIFETIME_MS)
    return () => window.clearTimeout(timer)
  }, [latestNotice, onDismissNotice])
  // One toast at a time in the top lane (bounty, Lady Luck, notices).
  const noticeHasLane = useBannerLane(latestNotice ? `notice:${latestNotice.id}` : null)

  if (sessionEnded) {
    const copy = SESSION_COPY[sessionEnded.reason]
    return (
      <div className="membership-ended" role="alertdialog" aria-modal="true" aria-labelledby="membership-ended-title">
        <div className="membership-ended-card">
          <h2 id="membership-ended-title">{copy.title}</h2>
          {sessionEnded.message && <p>{sessionEnded.message}</p>}
          <div className="membership-ended-actions">
            <button type="button" className="btn-gold" onClick={() => window.location.reload()}>
              {copy.action}
            </button>
            <Link href="/" className="membership-ended-home">Back to lobby</Link>
          </div>
        </div>
      </div>
    )
  }

  const me = tableState?.players.find(player => player.id === yourId)
  const bar = getSitOutBar(tableState, yourId)
  const showBustedBar = bar === 'busted'
  const isSittingOut = bar === 'away'
  const rebuy = showBustedBar && tableState ? getRebuyStatus(tableState, yourId) : null
  // Still holding live cards: the bar slims down and moves off the hand.
  const holdingCards = Boolean(me?.hasCards && me.status !== 'folded') ? 'true' : 'false'

  return (
    <>
      {latestNotice && noticeHasLane && (
        <div
          className="membership-notice"
          data-kind={latestNotice.kind}
          role="status"
          aria-live="polite"
          key={latestNotice.id}
        >
          <span className="membership-notice-icon" aria-hidden="true">
            {latestNotice.kind === 'ledger' ? '$' : latestNotice.kind === 'error' ? '!' : '★'}
          </span>
          <span>{getNoticeText(latestNotice, yourId)}</span>
        </div>
      )}
      {showBustedBar && rebuy && (
        <div className="membership-sitout is-busted" data-holding-cards={holdingCards} role="status" aria-live="polite">
          <span className="membership-sitout-copy">
            <strong>Out of chips</strong>
            <span>
              {rebuy.canRebuy
                ? 'Rebuy now and you are dealt into the next hand.'
                : rebuy.reason ?? 'Ask the host for chips to keep playing.'}
            </span>
          </span>
          {rebuy.canRebuy && (
            <button
              type="button"
              className="btn-gold membership-sitout-back"
              disabled={!isConnected}
              onClick={requestRebuy}
            >
              Rebuy
            </button>
          )}
        </div>
      )}
      {isSittingOut && (
        <div className="membership-sitout" data-holding-cards={holdingCards} role="status" aria-live="polite">
          <span className="membership-sitout-copy">
            <strong>Sitting out</strong>
            <span>You keep your seat and chips but are not dealt in.</span>
          </span>
          <button
            type="button"
            className="btn-gold membership-sitout-back"
            disabled={!isConnected}
            onClick={() => onSetSittingOut(false)}
          >
            I&apos;m back
          </button>
        </div>
      )}
    </>
  )
}
