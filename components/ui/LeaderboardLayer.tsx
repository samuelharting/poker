'use client'

import { useEffect, useMemo, useState } from 'react'
import type { TableState } from '@/lib/poker/types'
import {
  formatLeaderboardBuyIns,
  sortLeaderboardRows,
  type LeaderboardRow,
  type LeaderboardSort,
} from '@/lib/poker/leaderboard'
import { boardShowsMoney, buildBoardModel, publishRoomLeaderboard } from '@/lib/poker/leaderboardBoard'
import { normalizePlayerUsername } from '@/lib/profile'
import { MOTION_MS } from '@/lib/motion'
import { usePresence } from '@/hooks/usePresence'
import '@/components/table/ledger.css'
import '@/components/table/leaderboard.css'

/** Any button can open the all-time board; the layer owns the dialog. */
export const OPEN_LEADERBOARD_EVENT = 'poker:open-leaderboard'

export function openLeaderboard() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(OPEN_LEADERBOARD_EVENT))
}

export function TrophyGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path d="M7.5 4.5h9v4.2a4.5 4.5 0 0 1-9 0z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M7.5 6.5H4.8v1.2a3 3 0 0 0 3 3M16.5 6.5h2.7v1.2a3 3 0 0 1-3 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 13.2v3.3M8.5 19.5h7M9.8 16.5h4.4v3H9.8z" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** P&L text for a row: dollars when the table prices chips, else chips. */
export function formatRowNet(row: Pick<LeaderboardRow, 'netCents' | 'netChips'>, showMoney: boolean): string {
  return formatLeaderboardBuyIns(row, showMoney)
}

export function LeaderboardTable({
  rows,
  sortBy,
  showMoney,
  youKey,
}: {
  rows: readonly LeaderboardRow[]
  sortBy: LeaderboardSort
  showMoney: boolean
  youKey: string | null
}) {
  const sorted = useMemo(() => sortLeaderboardRows(rows, sortBy), [rows, sortBy])
  if (sorted.length === 0) {
    return <p className="leaderboard-empty">No hands played yet. Finish a hand to get on the board.</p>
  }
  const score = (row: LeaderboardRow) => (sortBy === 'wins' ? row.wins : showMoney ? row.netCents : row.netChips)
  return (
    <div className="leaderboard-scroll">
      <table className="ledger-table leaderboard-table">
        <thead>
          <tr>
            <th scope="col" className="ledger-rank-col"><span className="landing-sr-only">Rank</span></th>
            <th scope="col">Player</th>
            <th scope="col">Wins</th>
            <th scope="col">Buy-ins</th>
            <th scope="col" className="leaderboard-minor">Hands</th>
            <th scope="col" className="leaderboard-minor">Best pot</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map(row => {
            // Ties share a rank (1, 2, 2, 4).
            const place = 1 + sorted.filter(other => score(other) > score(row)).length
            const medal = score(row) > 0 && place <= 3 ? place : 0
            const isYou = youKey !== null && row.key === youKey
            // Colour follows the number shown, so it can never contradict it.
            const shown = showMoney ? row.netCents : row.netChips
            const sign = shown > 0 ? 'up' : shown < 0 ? 'down' : 'even'
            return (
              <tr key={row.key} data-you={isYou ? 'true' : 'false'} data-medal={medal || undefined}>
                <td className="ledger-rank" aria-label={`Rank ${place}`}>
                  <span>{place}</span>
                </td>
                <th scope="row">
                  <span className="ledger-name">{isYou ? `${row.name} (you)` : row.name}</span>
                  {row.live && (
                    <span className="ledger-name-meta">
                      <span className="ledger-tag is-live">playing</span>
                    </span>
                  )}
                </th>
                <td>{row.wins.toLocaleString('en-US')}</td>
                <td className="ledger-net" data-sign={sign}>{formatRowNet(row, showMoney)}</td>
                <td className="leaderboard-minor">{row.handsPlayed.toLocaleString('en-US')}</td>
                <td className="leaderboard-minor">{row.biggestPot.toLocaleString('en-US')}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** The all-time leaderboard dialog, opened from the HUD or the toolbar. */
export function LeaderboardLayer({ tableState, yourId }: { tableState: TableState | null; yourId: string }) {
  const [open, setOpen] = useState(false)
  const [sortBy, setSortBy] = useState<LeaderboardSort>('net')

  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener(OPEN_LEADERBOARD_EVENT, show)
    return () => window.removeEventListener(OPEN_LEADERBOARD_EVENT, show)
  }, [])

  // The chalkboard on the 3D room's back wall shows the same board (top five).
  const boardRows = tableState?.leaderboard?.rows
  const boardChipValue = tableState ? tableState.ledger?.settings.chipValue ?? 1 : null
  useEffect(() => {
    publishRoomLeaderboard(boardChipValue === null ? null : buildBoardModel(boardRows ?? [], boardShowsMoney(boardChipValue)))
  }, [boardRows, boardChipValue])
  useEffect(() => () => publishRoomLeaderboard(null), [])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // Closing plays a short exit (clicks pass through at once), then unmounts.
  const presence = usePresence(open, MOTION_MS.exit)
  if (!presence.mounted) return null

  const rows = tableState?.leaderboard?.rows ?? []
  // Same rule as the night's ledger: chips priced at 1 are already dollars.
  const chipValue = tableState?.ledger?.settings.chipValue ?? 1
  const showMoney = chipValue !== 1
  const myName = tableState?.players.find(player => player.id === yourId)?.nickname
    ?? tableState?.lobbyPlayers.find(player => player.id === yourId)?.nickname
  const youKey = myName ? normalizePlayerUsername(myName) : null

  return (
    <div className="ledger-overlay" data-motion={presence.state} onClick={() => setOpen(false)}>
      <div
        className="ledger-dialog ledger-settle-card leaderboard-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="leaderboard-title"
        onClick={event => event.stopPropagation()}
      >
        <div className="ledger-settle-head">
          <div>
            <div className="table-panel-kicker">All time</div>
            <h2 id="leaderboard-title">Leaders</h2>
          </div>
          <button type="button" className="btn-subtle settings-close" autoFocus onClick={() => setOpen(false)}>
            Close
          </button>
        </div>
        <div className="ledger-settle-body">
          <div className="leaderboard-sort" role="group" aria-label="Sort by">
            <button type="button" aria-pressed={sortBy === 'net'} onClick={() => setSortBy('net')}>Buy-ins</button>
            <button type="button" aria-pressed={sortBy === 'wins'} onClick={() => setSortBy('wins')}>Wins</button>
          </div>
          <LeaderboardTable rows={rows} sortBy={sortBy} showMoney={showMoney} youKey={youKey} />
          <p className="ledger-note leaderboard-note">
            Every night at this table. Players still seated include tonight so far.
            {' Buy-ins: how far up or down each player is, to settle on Venmo.'}
          </p>
        </div>
      </div>
    </div>
  )
}
