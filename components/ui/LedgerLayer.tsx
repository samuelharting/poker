'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { TableState } from '@/lib/poker/types'
import { emitTableSound } from '@/lib/audio/tableSoundBus'
import {
  REBUY_REQUEST_EVENT,
  SettleUpSummary,
  VenmoField,
  formatRebuyCash,
  formatStackChips,
  getRebuyStatus,
  requestRebuy,
  type LedgerC2SMessage,
} from '@/components/table/LedgerPanel'
import {
  formatTemptationChips,
  getRebuyTemptation,
  pickRebuyHeadline,
} from '@/components/table/rebuyCashier'
import '@/components/table/ledger.css'

function settleSeenKey(roomCode: string) {
  return `poker_settle_seen_${roomCode}`
}

function readSeen(roomCode: string): number {
  try {
    return Number(window.sessionStorage.getItem(settleSeenKey(roomCode)) ?? 0) || 0
  } catch {
    return 0
  }
}

function writeSeen(roomCode: string, at: number) {
  try {
    window.sessionStorage.setItem(settleSeenKey(roomCode), String(at))
  } catch {
    // Storage off: the card just shows again after a reload.
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** The fresh stack ticking up from 0 like a payout meter (static under reduced motion). */
function StackCountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0))

  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(value)
      return
    }
    let frame = 0
    const startedAt = performance.now()
    const duration = 950
    const tick = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration)
      setShown(Math.round(value * (1 - Math.pow(1 - t, 3))))
      if (t < 1) frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frame)
  }, [value])

  return <>{shown.toLocaleString('en-US')}</>
}

/** Who's out of chips right now, the same rule for both layouts. */
function isViewerBusted(tableState: TableState | null, yourId: string): boolean {
  if (!tableState || !yourId) return false
  const rebuy = getRebuyStatus(tableState, yourId)
  const me = tableState.players.find(player => player.id === yourId)
  const lobbyMe = tableState.lobbyPlayers.find(player => player.id === yourId)
  const handResultShowing = Boolean(tableState.winners?.length)
  return Boolean(
    (lobbyMe?.isSpectator && !me && lobbyMe.stack <= 0 && rebuy.row) ||
    (me && me.stack <= 0 && tableState.phase !== 'in_hand' && !handResultShowing)
  )
}

/** Time the confirm button gets to play its cash-in pop before the dialog closes. */
const CASH_IN_MS = 420

/**
 * Money moments above both table layouts: the rebuy confirmation, the
 * out-of-chips card on the desktop table (phones use the between-hands dock)
 * and the end-of-night settle-up card the host pops for everyone.
 */
export function LedgerLayer({
  tableState,
  yourId,
  roomCode,
  isConnected,
  isTwoDLayout,
  settingsOpen,
  onSendLedgerMessage,
}: {
  tableState: TableState | null
  yourId: string
  roomCode: string
  isConnected: boolean
  isTwoDLayout: boolean
  settingsOpen: boolean
  onSendLedgerMessage: (message: LedgerC2SMessage) => void
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [seenSettleAt, setSeenSettleAt] = useState<number | null>(null)
  // The cashier card: one headline per bust, and "Not now" folds it to a pill until the next bust.
  const [headlineSeed, setHeadlineSeed] = useState(0)
  const [cashierFolded, setCashierFolded] = useState(false)
  const [cashingIn, setCashingIn] = useState(false)
  const cashInTimer = useRef<number | null>(null)
  const busted = isViewerBusted(tableState, yourId)

  useEffect(() => {
    if (busted) {
      setHeadlineSeed(Math.floor(Math.random() * 1000))
    } else {
      setCashierFolded(false)
    }
  }, [busted])

  useEffect(() => () => {
    if (cashInTimer.current !== null) window.clearTimeout(cashInTimer.current)
  }, [])

  useEffect(() => {
    setSeenSettleAt(readSeen(roomCode))
  }, [roomCode])

  useEffect(() => {
    const open = () => setConfirmOpen(true)
    window.addEventListener(REBUY_REQUEST_EVENT, open)
    return () => window.removeEventListener(REBUY_REQUEST_EVENT, open)
  }, [])

  const settleUpAt = tableState?.ledger?.settleUpAt ?? null
  const showSettle = Boolean(settleUpAt && seenSettleAt !== null && settleUpAt > seenSettleAt)
  const dismissSettle = useCallback(() => {
    if (!settleUpAt) return
    writeSeen(roomCode, settleUpAt)
    setSeenSettleAt(settleUpAt)
  }, [roomCode, settleUpAt])

  useEffect(() => {
    if (!confirmOpen && !showSettle) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (confirmOpen) setConfirmOpen(false)
      else dismissSettle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmOpen, dismissSettle, showSettle])

  if (!tableState || !yourId) {
    return null
  }

  const rebuy = getRebuyStatus(tableState, yourId)
  const isBusted = busted
  const showBustedCard = !isTwoDLayout && isBusted && !settingsOpen && !confirmOpen && !showSettle
  const ledger = tableState.ledger
  const chipValue = ledger?.settings.chipValue ?? 1
  // Real-money price of one rebuy, when the table uses a buy-in price.
  const buyInDollars = formatRebuyCash(rebuy.amount, chipValue)
  // Chips are counted as chips here, so they never sit next to real money in the same "$".
  const stackChips = formatStackChips(rebuy.amount)
  const temptation = rebuy.canRebuy ? getRebuyTemptation(tableState, yourId) : null
  const headline = pickRebuyHeadline(headlineSeed)

  const confirmRebuy = () => {
    if (cashingIn) return
    onSendLedgerMessage({ type: 'rebuy' })
    // The chips land with a payout rattle (the sound engine drops it when muted or no 3D room is up).
    emitTableSound('chips_payout', 0, 0, 2.6, 14, 0.7, 0.6)
    if (prefersReducedMotion()) {
      setConfirmOpen(false)
      return
    }
    setCashingIn(true)
    cashInTimer.current = window.setTimeout(() => {
      cashInTimer.current = null
      setCashingIn(false)
      setConfirmOpen(false)
    }, CASH_IN_MS)
  }

  return (
    <>
      {showBustedCard && rebuy.canRebuy && cashierFolded && (
        <button
          type="button"
          className="ledger-busted-card is-cashier is-folded"
          disabled={!isConnected}
          onClick={() => setCashierFolded(false)}
          aria-label={`Out of chips. Open the cashier to rebuy ${stackChips}${buyInDollars ? ` for ${buyInDollars} cash` : ''}.`}
        >
          <span className="ledger-busted-chips" aria-hidden="true">
            <i /><i /><i /><i />
          </span>
          <span className="ledger-busted-pill-copy">
            <small>Cashier open</small>
            <b>Rebuy {buyInDollars ? `· ${buyInDollars} cash` : stackChips}</b>
          </span>
        </button>
      )}

      {showBustedCard && !(rebuy.canRebuy && cashierFolded) && (
        <div
          className={`ledger-busted-card ${rebuy.canRebuy ? 'is-cashier' : ''}`}
          role="status"
          aria-live="polite"
        >
          <span className="ledger-busted-chips" aria-hidden="true">
            <i /><i /><i /><i />
          </span>
          {rebuy.canRebuy && (
            <span className="ledger-busted-stack">
              <b aria-hidden="true"><StackCountUp value={rebuy.amount} /></b>
              <small aria-hidden="true">chips</small>
            </span>
          )}
          <div className="ledger-busted-copy">
            <small>{rebuy.canRebuy ? 'Out of chips · cashier open' : 'Out of chips'}</small>
            <strong>{rebuy.canRebuy ? headline : "You're out of chips"}</strong>
            <span className="ledger-busted-price">
              {rebuy.canRebuy
                ? (buyInDollars
                    ? `Costs ${buyInDollars} cash on the settle-up.`
                    : "You're dealt straight into the next hand.")
                : rebuy.reason ?? 'Ask the host for chips to keep playing.'}
            </span>
            {/* Flavour only, and it moves with every bet: kept out of the live region. */}
            {temptation && (
              <em className="ledger-busted-tempt" aria-hidden="true">
                <span>{temptation.name}</span> {formatTemptationChips(temptation)}
              </em>
            )}
          </div>
          {rebuy.canRebuy && (
            <div className="ledger-busted-actions">
              <button
                type="button"
                className="btn-gold ledger-busted-cta"
                disabled={!isConnected}
                onClick={requestRebuy}
                aria-label={`Rebuy ${stackChips}${buyInDollars ? ` for ${buyInDollars} cash` : ''}`}
              >
                <span>Rebuy</span>
                <b>{buyInDollars ? `${buyInDollars} cash` : stackChips}</b>
              </button>
              <button type="button" className="ledger-busted-later" onClick={() => setCashierFolded(true)}>
                Not now
              </button>
            </div>
          )}
        </div>
      )}

      {confirmOpen && (
        <div className="ledger-overlay" onClick={() => setConfirmOpen(false)}>
          <div
            className={`ledger-dialog ledger-confirm${cashingIn ? ' is-cashing-in' : ''}`}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="ledger-confirm-title"
            aria-describedby="ledger-confirm-copy"
            onClick={event => event.stopPropagation()}
          >
            <h2 id="ledger-confirm-title">Rebuy {stackChips}?</h2>
            <p id="ledger-confirm-copy">
              {rebuy.canRebuy
                ? <>
                    Adds {stackChips} to your stack and to your buy-in on the leaderboard
                    {rebuy.row ? ` (you'd be in for ${formatStackChips(rebuy.row.boughtIn + rebuy.amount)})` : ''}.
                    {rebuy.queues ? ' You are in a hand, so it lands as soon as this hand ends.' : ''}
                    {buyInDollars ? ` It costs ${buyInDollars} cash, settled at the end of the night.` : ''}
                    {rebuy.rebuysLeft !== null ? ` ${rebuy.rebuysLeft - 1} rebuy${rebuy.rebuysLeft - 1 === 1 ? '' : 's'} left after this.` : ''}
                  </>
                : rebuy.reason}
            </p>
            <div className="ledger-dialog-actions">
              <button type="button" className="btn-subtle" onClick={() => setConfirmOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-gold ledger-confirm-cta"
                autoFocus
                disabled={!isConnected || !rebuy.canRebuy || cashingIn}
                onClick={confirmRebuy}
              >
                {rebuy.queues ? 'Rebuy after this hand' : `Rebuy ${stackChips}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSettle && ledger && !confirmOpen && (
        <div className="ledger-overlay" onClick={dismissSettle}>
          <div
            className="ledger-dialog ledger-settle-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ledger-settle-title"
            onClick={event => event.stopPropagation()}
          >
            <div className="ledger-settle-head">
              <div>
                <div className="table-panel-kicker">End of the night</div>
                <h2 id="ledger-settle-title">Settle up</h2>
              </div>
              <button type="button" className="btn-subtle settings-close" onClick={dismissSettle}>
                Close
              </button>
            </div>
            <div className="ledger-settle-body">
              <SettleUpSummary ledger={ledger} yourId={yourId} inHand={tableState.phase === 'in_hand'} />
              {rebuy.row && (
                <VenmoField
                  saved={rebuy.row.venmoUsername ?? ''}
                  isConnected={isConnected}
                  onSave={venmoUsername => onSendLedgerMessage({ type: 'set_venmo', venmoUsername })}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
