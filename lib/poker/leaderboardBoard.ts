/**
 * What the all-time board on the back wall of the 3D room shows: the top five
 * by P&L, as plain lines (no three.js here, so the room page and the landing
 * page can feed it without pulling the 3D code in).
 *
 * The 3D board (components/three/roomLeaderboardBoard.ts) listens to one
 * small feed: the room page publishes the snapshot's board, the landing page
 * publishes the public table status. `null` means "nothing known", and the
 * board then stays hidden; an empty list draws "No games yet".
 */
import {
  formatLeaderboardChips,
  formatLeaderboardMoney,
  sortLeaderboardRows,
  type LeaderboardRow,
} from './leaderboard'

export const BOARD_ROW_COUNT = 5
export const BOARD_NAME_MAX = 14

/** The numbers the board needs for one player (a LeaderboardRow has more). */
export type BoardSourceRow = Pick<LeaderboardRow, 'name' | 'wins' | 'netChips' | 'netCents'>

export interface BoardLine {
  /** Shared on ties (1, 2, 2, 4). */
  rank: number
  name: string
  wins: string
  net: string
  sign: 'up' | 'down' | 'even'
}

export interface BoardModel {
  lines: BoardLine[]
  /** P&L in dollars (the table prices chips) or in chips. */
  money: boolean
  /** Same text, same key: the board repaints only when this changes. */
  key: string
}

/** The top five as the public table status carries them (GET /parties/main/<room>). */
export interface PublicLeaderboard {
  money: boolean
  rows: BoardSourceRow[]
}

const finite = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** Trimmed, one line, and short enough for the board ("..." when cut). */
export function boardName(name: string, max = BOARD_NAME_MAX): string {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim() || 'Player'
  const chars = Array.from(clean)
  return chars.length <= max ? clean : `${chars.slice(0, Math.max(1, max - 3)).join('').trimEnd()}...`
}

/** The same "money or chips" rule as the Leaders panel. */
export function boardShowsMoney(chipValue: number | null | undefined): boolean {
  return typeof chipValue === 'number' && Number.isFinite(chipValue) && chipValue > 0 && chipValue !== 1
}

export function buildBoardModel(rows: readonly BoardSourceRow[], money: boolean, count = BOARD_ROW_COUNT): BoardModel {
  const full: LeaderboardRow[] = rows.map((row, index) => ({
    key: String(index),
    name: String(row.name ?? ''),
    wins: Math.max(0, Math.floor(finite(row.wins))),
    netChips: Math.trunc(finite(row.netChips)),
    netCents: Math.round(finite(row.netCents)),
    handsPlayed: 0,
    biggestPot: 0,
    sessionsPlayed: 0,
    live: false,
  }))
  const score = (row: LeaderboardRow) => (money ? row.netCents : row.netChips)
  // Sort by the number shown, so the order and the colours always agree.
  const sorted = [...sortLeaderboardRows(full, 'net')].sort((a, b) => score(b) - score(a))
  const top = sorted.slice(0, Math.max(0, count))
  const lines = top.map(row => {
    const shown = score(row)
    return {
      rank: 1 + sorted.filter(other => score(other) > shown).length,
      name: boardName(row.name),
      wins: String(row.wins),
      net: money ? formatLeaderboardMoney(row.netCents) : formatLeaderboardChips(row.netChips),
      sign: shown > 0 ? 'up' as const : shown < 0 ? 'down' as const : 'even' as const,
    }
  })
  const key = `${money ? '$' : 'c'}|${lines.map(line => `${line.rank}:${line.name}:${line.wins}:${line.net}`).join('|')}`
  return { lines, money, key }
}

/** The public status's top five (or anything malformed) to a board; absent means unknown. */
export function boardFromPublicStatus(raw: unknown): BoardModel | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<PublicLeaderboard>
  if (!Array.isArray(value.rows)) return null
  const rows = value.rows
    .filter((row): row is BoardSourceRow => Boolean(row) && typeof row === 'object' && typeof (row as BoardSourceRow).name === 'string')
    .slice(0, 20)
  return buildBoardModel(rows, value.money === true)
}

// ---------------------------------------------------------------------------
// The feed: one current board for whichever page is up.

type Listener = (model: BoardModel | null) => void
let current: BoardModel | null = null
const listeners = new Set<Listener>()

export function publishRoomLeaderboard(model: BoardModel | null) {
  if (model === current || (model && current && model.key === current.key)) return
  current = model
  listeners.forEach(listener => listener(current))
}

export function getRoomLeaderboard(): BoardModel | null {
  return current
}

/** Called right away with the current board, then on every change. Returns the unsubscribe. */
export function subscribeRoomLeaderboard(listener: Listener): () => void {
  listeners.add(listener)
  listener(current)
  return () => { listeners.delete(listener) }
}
