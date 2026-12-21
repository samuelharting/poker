/**
 * All-time leaderboard: wins, hands and money per player identity (the
 * normalized nickname), kept across table sessions.
 *
 * A table session is one life of the room's RoomData: it ends when the table
 * resets (idle reset, New game, last one out) and the ledger and session stats
 * are wiped. Each session is folded into the lifetime totals exactly once (its
 * id is remembered), and while a session is running the board shows the
 * settled totals plus that session's live numbers. Nothing is ever added on a
 * join, reconnect or refresh, so those cannot double count.
 *
 * Bots never appear: their keys start with `bot:`.
 */

/** Settled totals for one player, from every session already folded in. */
export interface LifetimeRecord {
  key: string
  name: string
  handsPlayed: number
  wins: number
  /** Chips won minus chips bought in, over every settled session. */
  netChips: number
  /** The same, in cents, each session at its own chip value. */
  netCents: number
  biggestPot: number
  sessionsPlayed: number
  lastPlayedAt: number
}

export interface LifetimeStore {
  /** 2: every session is priced at $5 a buy-in (see parseLifetimeStore). */
  version: 2
  records: Record<string, LifetimeRecord>
  /** Sessions already folded in (newest last, capped). */
  foldedSessionIds: string[]
}

/** One player's numbers for the session in progress (or the one being folded). */
export interface SessionPlayerInput {
  key: string
  name: string
  handsPlayed: number
  wins: number
  biggestPot: number
  /** Ledger net: chips held or cashed out minus total bought in. */
  netChips: number
  /** Dollars per chip for this session. */
  chipValue: number
  /** Still at the table right now. */
  live?: boolean
}

export interface LeaderboardRow {
  key: string
  name: string
  wins: number
  handsPlayed: number
  netChips: number
  netCents: number
  biggestPot: number
  sessionsPlayed: number
  /** At the table right now: the numbers include the session in progress. */
  live: boolean
}

export interface LeaderboardSnapshot {
  rows: LeaderboardRow[]
}

export const LIFETIME_STORAGE_KEY = 'leaderboard-v1'
export const MAX_FOLDED_SESSION_IDS = 200
export const MAX_LEADERBOARD_ROWS = 100

export function createLifetimeStore(): LifetimeStore {
  return { version: 2, records: {}, foldedSessionIds: [] }
}

const finite = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

export function isBoardKey(key: string): boolean {
  return Boolean(key) && !key.startsWith('bot:')
}

/** Whole cents for a chip net at `chipValue` dollars a chip. */
export function chipsToCents(chips: number, chipValue: number): number {
  const value = Number.isFinite(chipValue) && chipValue > 0 ? chipValue : 1
  return Math.round(finite(chips) * value * 100)
}

/** A stored blob back to a store; anything malformed is dropped, never thrown. */
export function parseLifetimeStore(raw: unknown): LifetimeStore {
  const store = createLifetimeStore()
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return store
    }
  }
  if (!value || typeof value !== 'object') return store
  const parsed = value as Partial<LifetimeStore>
  // Version 1 kept each session at whatever chip price was set when it ended, and that price could
  // be changed mid-game, so nights were stored at $2 a buy-in. The table has always been $5 for
  // 1,000 chips: price those nights from their chips.
  const reprice = (parsed.version as number | undefined) !== 2
  if (parsed.records && typeof parsed.records === 'object') {
    for (const [key, record] of Object.entries(parsed.records)) {
      if (!isBoardKey(key) || !record || typeof record !== 'object') continue
      store.records[key] = {
        key,
        name: typeof record.name === 'string' && record.name ? record.name : key,
        handsPlayed: finite(record.handsPlayed),
        wins: finite(record.wins),
        netChips: finite(record.netChips),
        netCents: reprice ? chipsToCents(finite(record.netChips), 5 / 1000) : finite(record.netCents),
        biggestPot: finite(record.biggestPot),
        sessionsPlayed: finite(record.sessionsPlayed),
        lastPlayedAt: finite(record.lastPlayedAt),
      }
    }
  }
  if (Array.isArray(parsed.foldedSessionIds)) {
    store.foldedSessionIds = parsed.foldedSessionIds
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
      .slice(-MAX_FOLDED_SESSION_IDS)
  }
  return store
}

/** Did this session leave anything worth keeping for this player? */
function counts(input: SessionPlayerInput): boolean {
  return isBoardKey(input.key) && (input.handsPlayed > 0 || input.netChips !== 0)
}

/**
 * Adds a finished session to the lifetime totals. Folding the same session id
 * twice is a no-op. Returns whether anything changed.
 */
export function foldSession(
  store: LifetimeStore,
  sessionId: string,
  inputs: readonly SessionPlayerInput[],
  now = Date.now()
): boolean {
  if (!sessionId || store.foldedSessionIds.includes(sessionId)) return false
  const kept = inputs.filter(counts)
  if (kept.length === 0) return false
  for (const input of kept) {
    const record = store.records[input.key] ??= {
      key: input.key,
      name: input.name || input.key,
      handsPlayed: 0,
      wins: 0,
      netChips: 0,
      netCents: 0,
      biggestPot: 0,
      sessionsPlayed: 0,
      lastPlayedAt: 0,
    }
    record.name = input.name || record.name
    record.handsPlayed += Math.max(0, Math.floor(finite(input.handsPlayed)))
    record.wins += Math.max(0, Math.floor(finite(input.wins)))
    record.netChips += Math.trunc(finite(input.netChips))
    record.netCents += chipsToCents(input.netChips, input.chipValue)
    record.biggestPot = Math.max(record.biggestPot, Math.max(0, finite(input.biggestPot)))
    if (input.handsPlayed > 0) record.sessionsPlayed += 1
    record.lastPlayedAt = Math.max(record.lastPlayedAt, now)
  }
  store.foldedSessionIds.push(sessionId)
  if (store.foldedSessionIds.length > MAX_FOLDED_SESSION_IDS) {
    store.foldedSessionIds.splice(0, store.foldedSessionIds.length - MAX_FOLDED_SESSION_IDS)
  }
  return true
}

export type LeaderboardSort = 'net' | 'wins'

export function sortLeaderboardRows(rows: readonly LeaderboardRow[], by: LeaderboardSort): LeaderboardRow[] {
  return [...rows].sort((a, b) => (
    by === 'wins'
      ? b.wins - a.wins || b.netCents - a.netCents || b.netChips - a.netChips
      : b.netCents - a.netCents || b.netChips - a.netChips || b.wins - a.wins
  ) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
}

/**
 * The board right now: settled totals plus the session in progress (unless
 * that session was already folded in). Sorted by P&L, capped.
 */
export function buildLeaderboard(
  store: LifetimeStore,
  sessionId: string | null | undefined,
  session: readonly SessionPlayerInput[],
  maxRows = MAX_LEADERBOARD_ROWS
): LeaderboardSnapshot {
  const rows = new Map<string, LeaderboardRow>()
  for (const record of Object.values(store.records)) {
    if (!isBoardKey(record.key)) continue
    rows.set(record.key, {
      key: record.key,
      name: record.name,
      wins: record.wins,
      handsPlayed: record.handsPlayed,
      netChips: record.netChips,
      netCents: record.netCents,
      biggestPot: record.biggestPot,
      sessionsPlayed: record.sessionsPlayed,
      live: false,
    })
  }
  const sessionOpen = Boolean(sessionId) && !store.foldedSessionIds.includes(sessionId!)
  for (const input of session) {
    if (!isBoardKey(input.key)) continue
    const existing = rows.get(input.key)
    if (!sessionOpen || !counts(input)) {
      if (existing && input.live) existing.live = true
      continue
    }
    const row = existing ?? {
      key: input.key,
      name: input.name || input.key,
      wins: 0,
      handsPlayed: 0,
      netChips: 0,
      netCents: 0,
      biggestPot: 0,
      sessionsPlayed: 0,
      live: false,
    }
    row.name = input.name || row.name
    row.wins += Math.max(0, Math.floor(finite(input.wins)))
    row.handsPlayed += Math.max(0, Math.floor(finite(input.handsPlayed)))
    row.netChips += Math.trunc(finite(input.netChips))
    row.netCents += chipsToCents(input.netChips, input.chipValue)
    row.biggestPot = Math.max(row.biggestPot, Math.max(0, finite(input.biggestPot)))
    if (input.handsPlayed > 0) row.sessionsPlayed += 1
    row.live = row.live || Boolean(input.live)
    rows.set(input.key, row)
  }
  return { rows: sortLeaderboardRows([...rows.values()], 'net').slice(0, Math.max(0, maxRows)) }
}

/** Signed money text: +$12.50, -$3, $0. */
export function formatLeaderboardMoney(cents: number): string {
  const rounded = Math.round(finite(cents))
  const abs = Math.abs(rounded)
  const dollars = Math.floor(abs / 100).toLocaleString('en-US')
  const rest = abs % 100
  const body = `$${dollars}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`
  return rounded > 0 ? `+${body}` : rounded < 0 ? `-${body}` : body
}

/**
 * Signed buy-ins (how the group settles on Venmo): +2.8, -0.4, 0. From dollars when the
 * table prices chips ($5 a buy-in by default), else from chips (1,000 a buy-in).
 */
export function formatLeaderboardBuyIns(row: { netCents: number; netChips: number }, money: boolean): string {
  const buyIns = money ? finite(row.netCents) / (5 * 100) : finite(row.netChips) / 1000
  const rounded = Math.round(buyIns * 10) / 10
  const body = Math.abs(rounded).toLocaleString('en-US', { maximumFractionDigits: 1 })
  return rounded > 0 ? `+${body}` : rounded < 0 ? `-${body}` : '0'
}

/** Signed chip text: +1,200, -450, 0. */
export function formatLeaderboardChips(chips: number): string {
  const rounded = Math.trunc(finite(chips))
  const body = Math.abs(rounded).toLocaleString('en-US')
  return rounded > 0 ? `+${body}` : rounded < 0 ? `-${body}` : body
}
