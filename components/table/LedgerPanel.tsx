'use client'

import { useEffect, useState } from 'react'
import type { LobbyPlayer, SeatPlayer, TableState } from '@/lib/poker/types'
import type { C2SMessage } from '@/shared/protocol'
import {
  DEFAULT_LEDGER_SETTINGS,
  buildVenmoPayLink,
  describeRebuyBlock,
  formatCents,
  formatSettlementSummary,
  getRebuyBlockReason,
  venmoHandle,
  type LedgerRow,
  type LedgerSnapshot,
} from '@/lib/poker/ledger'
import './ledger.css'

/** The ledger messages a client can send (rebuy, settle-up, Venmo, money rules). */
export type LedgerC2SMessage =
  | Extract<C2SMessage, { type: 'rebuy' | 'settle_up' | 'set_venmo' }>
  | { type: 'update_table_settings'; allowRebuys?: boolean; maxRebuys?: number }

/** Any button can ask for a rebuy; the LedgerLayer owns the confirmation. */
export const REBUY_REQUEST_EVENT = 'poker:rebuy-request'

export function requestRebuy() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REBUY_REQUEST_EVENT))
  }
}

const EMPTY_LEDGER: LedgerSnapshot = {
  settings: DEFAULT_LEDGER_SETTINGS,
  buyInAmount: 0,
  rows: [],
  payments: [],
  totalBoughtIn: 0,
  totalChips: 0,
  events: [],
  settleUpAt: null,
}

/** A rebuy counted as chips ("1,000 chips"), so it never shares a "$" with real cash. */
export function formatStackChips(amount: number): string {
  return `${Math.max(0, Math.round(amount)).toLocaleString('en-US')} chips`
}

/** Real-money price of one rebuy ("$5"), or null when the table has no buy-in price. */
export function formatRebuyCash(amount: number, chipValue: number): string | null {
  if (chipValue === 1 || amount <= 0) return null
  return `$${(Math.round(amount * chipValue * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
}

export function formatChips(amount: number): string {
  return `$${Math.max(0, Math.round(amount)).toLocaleString('en-US')}`
}

function formatNetChips(amount: number): string {
  if (amount === 0) return '$0'
  return `${amount > 0 ? '+' : '-'}$${Math.abs(Math.round(amount)).toLocaleString('en-US')}`
}

export interface RebuyStatus {
  /** Ledger row for this viewer, if they have bought in. */
  row?: LedgerRow
  canRebuy: boolean
  /** The rebuy would wait for the hand in progress to end. */
  queues: boolean
  reason: string | null
  amount: number
  rebuysLeft: number | null
}

/** What the viewer's Rebuy button should do, mirroring the server rule. */
export function getRebuyStatus(state: TableState, yourId: string): RebuyStatus {
  const ledger = state.ledger ?? EMPTY_LEDGER
  const amount = ledger.buyInAmount || state.startingStack
  const row = ledger.rows.find(candidate => candidate.playerId === yourId)
  const me: SeatPlayer | undefined = state.players.find(player => player.id === yourId)
  const lobbyMe: LobbyPlayer | undefined = state.lobbyPlayers.find(player => player.id === yourId)
  const settings = ledger.settings
  const rebuysUsed = row?.rebuys ?? 0
  const rebuysLeft = settings.maxRebuys > 0 ? Math.max(0, settings.maxRebuys - rebuysUsed) : null
  if (!yourId || (!me && !lobbyMe?.isSpectator)) {
    return { row, canRebuy: false, queues: false, reason: 'Take a seat first.', amount, rebuysLeft }
  }
  const chips = me ? me.stack : Math.max(0, lobbyMe?.stack ?? 0)
  const blocked = getRebuyBlockReason({
    settings,
    rebuysUsed,
    chips,
    startingStack: amount,
    queued: Boolean(row?.rebuyQueued),
  })
  const queues = state.phase === 'in_hand' && Boolean(me) && (me!.status === 'active' || me!.status === 'all_in')
  return {
    row,
    canRebuy: !blocked,
    queues,
    reason: blocked ? describeRebuyBlock(blocked, amount, settings.maxRebuys) : null,
    amount,
    rebuysLeft,
  }
}

/**
 * Who is up, who is down, and the fewest payments that square the night.
 * Shown on the end-of-night card.
 */
export function SettleUpSummary({
  ledger,
  yourId,
  inHand = false,
}: {
  ledger: LedgerSnapshot
  yourId: string
  inHand?: boolean
}) {
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')
  const chipValue = ledger.settings.chipValue
  const showMoney = chipValue !== 1
  // Ranked: biggest winner first (ties keep the server's order).
  const humanRows = [...ledger.rows].sort((a, b) => b.net - a.net)
  const formatDollars = (chips: number) => {
    const cents = Math.round(chips * chipValue * 100)
    const sign = cents > 0 ? '+' : cents < 0 ? '-' : ''
    return `${sign}$${(Math.abs(cents) / 100).toLocaleString(undefined, { minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`
  }

  useEffect(() => {
    if (copied === 'idle') return
    const timer = window.setTimeout(() => setCopied('idle'), 2200)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(formatSettlementSummary(ledger))
      setCopied('done')
    } catch {
      setCopied('failed')
    }
  }

  if (humanRows.length === 0) {
    return <div className="ledger-empty">Nobody has bought in yet. Buy-ins show up here once players sit down.</div>
  }

  return (
    <div className="ledger-summary">
      <table className="ledger-table">
        <thead>
          <tr>
            <th scope="col" className="ledger-rank-col"><span className="landing-sr-only">Rank</span></th>
            <th scope="col">Player</th>
            <th scope="col">In</th>
            <th scope="col">Now</th>
            <th scope="col">Net</th>
          </tr>
        </thead>
        <tbody>
          {humanRows.map(row => {
            const isYou = Boolean(yourId) && row.playerId === yourId
            // Ties share a rank (1, 2, 2, 4), like a real leaderboard.
            const place = 1 + humanRows.filter(other => other.net > row.net).length
            const medal = row.net > 0 && place <= 3 ? place : 0
            return (
              <tr key={row.key} data-you={isYou ? 'true' : 'false'} data-where={row.where} data-medal={medal || undefined}>
                <td className="ledger-rank" aria-label={`Rank ${place}`}>
                  <span>{place}</span>
                </td>
                <th scope="row">
                  <span className="ledger-name">{isYou ? `${row.name} (you)` : row.isBot ? row.name.replace(/^Bot\s+/i, '') : row.name}</span>
                  <span className="ledger-name-meta">
                    {row.isBot && <span className="ledger-tag">bot</span>}
                    {row.where === 'left' && <span className="ledger-tag">left</span>}
                    {row.where === 'rail' && <span className="ledger-tag">rail</span>}
                    {row.rebuys > 0 && <span className="ledger-tag">{row.rebuys} rebuy{row.rebuys === 1 ? '' : 's'}</span>}
                    {row.rebuyQueued && <span className="ledger-tag is-queued">rebuy next hand</span>}
                  </span>
                </th>
                <td>{formatChips(row.boughtIn)}</td>
                <td>{formatChips(row.chips)}</td>
                <td className="ledger-net" data-sign={row.net > 0 ? 'up' : row.net < 0 ? 'down' : 'even'}>
                  {formatNetChips(row.net)}
                  {showMoney && row.net !== 0 && <small className="ledger-net-dollars">{formatDollars(row.net)} cash</small>}
                </td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr>
            <td />
            <th scope="row">Table</th>
            <td>{formatChips(ledger.totalBoughtIn)}</td>
            <td>{formatChips(ledger.totalChips)}</td>
            <td className="ledger-net" data-sign="even">$0</td>
          </tr>
        </tfoot>
      </table>

      <div className="ledger-payments" aria-label="Payments to settle up">
        <div className="ledger-payments-head">
          <span className="ledger-subtitle">Who pays who</span>
          {showMoney && <span className="ledger-rate">1 chip = ${chipValue}</span>}
        </div>
        {ledger.payments.length === 0 ? (
          <div className="ledger-even">Everyone is square. Nobody owes anybody.</div>
        ) : (
          <ol className="ledger-payment-list">
            {ledger.payments.map(payment => {
              const fromYou = ledger.rows.find(row => row.key === payment.fromKey)?.playerId === yourId && Boolean(yourId)
              const toYou = ledger.rows.find(row => row.key === payment.toKey)?.playerId === yourId && Boolean(yourId)
              const handle = venmoHandle(payment.toVenmoUsername)
              const link = buildVenmoPayLink(payment.toVenmoUsername, payment.cents)
              return (
                <li key={`${payment.fromKey}-${payment.toKey}`} className="ledger-payment" data-you={fromYou || toYou ? 'true' : 'false'}>
                  <span className="ledger-payment-copy">
                    <strong>{fromYou ? 'You' : payment.fromName}</strong>
                    {fromYou ? ' pay ' : ' pays '}
                    <strong>{toYou ? 'you' : payment.toName}</strong>{' '}
                    <span className="ledger-payment-amount">{formatCents(payment.cents)}</span>
                    {showMoney && <span className="ledger-payment-chips"> ({formatChips(payment.chips)} in chips)</span>}
                  </span>
                  {link ? (
                    <a
                      className={`ledger-venmo ${fromYou ? 'is-primary' : ''}`}
                      href={link}
                      target="_blank"
                      rel="noreferrer noopener"
                      aria-label={`Pay ${payment.toName} ${formatCents(payment.cents)} on Venmo (@${handle})`}
                    >
                      @{handle}
                    </a>
                  ) : (
                    <span className="ledger-venmo-missing">no Venmo</span>
                  )}
                </li>
              )
            })}
          </ol>
        )}
        {inHand && <div className="ledger-note">Hand in progress: chips in the pot still count for whoever bet them.</div>}
        <button type="button" className="btn-subtle ledger-copy" onClick={copySummary}>
          {copied === 'done' ? 'Copied for the group chat' : copied === 'failed' ? 'Copy failed' : 'Copy settle-up'}
        </button>
      </div>
    </div>
  )
}

/** On the settle-up card: your Venmo name, so whoever owes you gets a pay link. */
export function VenmoField({ saved, isConnected, onSave }: {
  saved: string
  isConnected: boolean
  onSave: (venmoUsername: string) => void
}) {
  const savedName = saved.replace(/^@/, '')
  const [draft, setDraft] = useState(savedName)
  useEffect(() => setDraft(savedName), [savedName])
  const name = draft.trim().replace(/^@/, '')
  const changed = name !== savedName
  const valid = name === '' || /^[A-Za-z0-9_-]{2,30}$/.test(name)

  return (
    <form
      className="ledger-venmo-form"
      onSubmit={event => {
        event.preventDefault()
        if (valid && changed) onSave(name)
      }}
    >
      <label className="ledger-venmo-field">
        <span>Your Venmo, so people can pay you</span>
        <span className="ledger-venmo-input">
          <span aria-hidden="true">@</span>
          <input
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={31}
            placeholder="your-handle"
            aria-label="Venmo username"
            aria-invalid={!valid}
            value={draft}
            onChange={event => setDraft(event.target.value)}
          />
        </span>
      </label>
      <button type="submit" className="btn-subtle" disabled={!isConnected || !valid || !changed}>{changed || !savedName ? 'Save' : 'Saved'}</button>
    </form>
  )
}
