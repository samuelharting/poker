import { TABLE_ROOM_CODE } from './roomCode'
import type { PublicLeaderboard } from './poker/leaderboardBoard'

/** What the game server says about the table before you join (GET /parties/<party>/<room>). */
export interface TableStatus {
  seated: number
  humans: number
  /** People connected right now (bots and forgotten tabs do not count). Older servers leave it out. */
  connected?: number
  inHand: boolean
  handNumber: number
  /**
   * Each seat by game seat index (0 is the near seat). Older servers leave it
   * out: then only the counts above are known.
   */
  seats?: SeatState[]
  /** The name over each taken chair, by game seat index (null: open). Older servers leave it out. */
  seatNames?: Array<string | null>
  /**
   * The all-time top five for the back-wall board. Older servers leave it out
   * (then the board stays hidden). Not checked here: a bad one must never cost
   * the page its status, so boardFromPublicStatus reads it defensively.
   */
  leaderboard?: PublicLeaderboard
}

export type SeatState = 'open' | 'taken' | 'bot'
const SEAT_STATES: ReadonlySet<string> = new Set(['open', 'taken', 'bot'])

const PARTYKIT_HOST = process.env.NEXT_PUBLIC_PARTYKIT_HOST ?? 'localhost:1999'
const PARTY_NAME = process.env.NEXT_PUBLIC_PARTY_NAME ?? 'main'
const LOCAL_HOST_PATTERN = /^(localhost|127\.0\.0\.1)(:\d+)?$/i

export function getTableStatusUrl(roomCode: string = TABLE_ROOM_CODE): string {
  const protocol = LOCAL_HOST_PATTERN.test(PARTYKIT_HOST) ? 'http' : 'https'
  return `${protocol}://${PARTYKIT_HOST}/parties/${PARTY_NAME}/${roomCode.toLowerCase()}`
}

export function isTableStatus(raw: unknown): raw is TableStatus {
  if (!raw || typeof raw !== 'object') return false
  const value = raw as Record<string, unknown>
  return (
    typeof value.seated === 'number' && Number.isFinite(value.seated) &&
    typeof value.humans === 'number' && Number.isFinite(value.humans) &&
    (value.connected === undefined || (typeof value.connected === 'number' && Number.isFinite(value.connected))) &&
    typeof value.inHand === 'boolean' &&
    typeof value.handNumber === 'number' && Number.isFinite(value.handNumber) &&
    (value.seats === undefined || (
      Array.isArray(value.seats) && value.seats.length <= 10 &&
      value.seats.every(seat => typeof seat === 'string' && SEAT_STATES.has(seat))
    )) &&
    (value.seatNames === undefined || (
      Array.isArray(value.seatNames) && value.seatNames.length <= 10 &&
      value.seatNames.every(name => name === null || (typeof name === 'string' && name.length <= 40))
    ))
  )
}

/** One plain line: "Game in progress: 4 players" or "Table is empty". */
export function describeTableStatus(status: TableStatus): string {
  if (status.seated <= 0) return 'Table is empty'
  return `Game in progress: ${status.seated} ${status.seated === 1 ? 'player' : 'players'}`
}

/** One read, no socket (a socket would count as a person at the table). Null on any failure. */
export async function fetchTableStatus(signal?: AbortSignal): Promise<TableStatus | null> {
  try {
    const response = await fetch(getTableStatusUrl(), { signal, cache: 'no-store' })
    if (!response.ok) return null
    const body: unknown = await response.json()
    return isTableStatus(body) ? body : null
  } catch {
    return null
  }
}

/** A game is running or left over: the landing page offers "Join game" and "Start new game". */
export function hasGameToJoin(status: TableStatus | null): boolean {
  return Boolean(status && (status.seated > 0 || status.handNumber > 0))
}

/** Starting over would wipe the game for people who are here now, so ask first. */
export function startNewGameNeedsConfirm(status: TableStatus | null): boolean {
  if (!status) return true
  return (status.connected ?? status.humans) > 0
}

/** Seat states for the landing map: the server's list, or (older servers) the first `seated` seats taken. */
export function seatStates(status: TableStatus | null, maxSeats = 8): SeatState[] | null {
  if (!status) return null
  if (status.seats && status.seats.length > 0) return status.seats
  const taken = Math.max(0, Math.min(maxSeats, status.seated))
  return Array.from({ length: maxSeats }, (_, index) => (index < taken ? 'taken' : 'open'))
}

const SEAT_REQUEST_KEY = 'poker_seat_request'

/** The landing page's chosen chair: the room asks for that seat when it sits you down. */
export function requestSeat(seatIndex: number, roomCode: string = TABLE_ROOM_CODE): void {
  try {
    sessionStorage.setItem(SEAT_REQUEST_KEY, JSON.stringify({ room: roomCode.toLowerCase(), seat: seatIndex }))
  } catch { /* blocked storage */ }
}

/** The chosen seat for this room, once (then forgotten). The server falls back to any open seat if it was taken. */
export function takeSeatRequest(roomCode: string): number | undefined {
  try {
    const raw = sessionStorage.getItem(SEAT_REQUEST_KEY)
    if (!raw) return undefined
    sessionStorage.removeItem(SEAT_REQUEST_KEY)
    const parsed = JSON.parse(raw) as { room?: unknown; seat?: unknown }
    if (parsed.room !== roomCode.toLowerCase()) return undefined
    return typeof parsed.seat === 'number' && Number.isInteger(parsed.seat) && parsed.seat >= 0 ? parsed.seat : undefined
  } catch {
    return undefined
  }
}

const START_NEW_KEY = 'poker_start_new_game'

/** The landing "Start new game" choice: the room page sends the reset once it has joined. */
export function requestStartNewGame(roomCode: string = TABLE_ROOM_CODE): void {
  try { sessionStorage.setItem(START_NEW_KEY, roomCode.toLowerCase()) } catch { /* blocked storage */ }
}

/** True once for the room that asked (then forgotten), so a reload never wipes the table again. */
export function takeStartNewGameRequest(roomCode: string): boolean {
  try {
    const wanted = sessionStorage.getItem(START_NEW_KEY)
    if (wanted !== roomCode.toLowerCase()) return false
    sessionStorage.removeItem(START_NEW_KEY)
    return true
  } catch {
    return false
  }
}
