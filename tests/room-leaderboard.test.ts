import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Connection, Room } from 'partykit/server'
import PokerRoom from '@/partykit/room'
import { LIFETIME_STORAGE_KEY, type LeaderboardRow } from '@/lib/poker/leaderboard'
import {
  MockRoom,
  disconnect,
  joinPlayer,
  lastMessage,
  seatPlayer,
  send,
  type RoomInternals,
} from './helpers/roomHarness'

/** A MockRoom whose storage outlives the server instance, like a Durable Object's. */
function roomWithStorage(values: Map<string, unknown>) {
  const room = new MockRoom()
  ;(room as unknown as { storage: unknown }).storage = {
    setAlarm: vi.fn(),
    deleteAlarm: vi.fn(),
    get: vi.fn(async (key: string) => values.get(key)),
    put: vi.fn(async (key: string, value: unknown) => { values.set(key, value) }),
    delete: vi.fn(async (key: string) => values.delete(key)),
  }
  return room
}

async function startServer(storage: Map<string, unknown>) {
  const room = roomWithStorage(storage)
  const server = new PokerRoom(room as unknown as Room)
  server.autoBeerRandom = () => 1
  const tunable = server as unknown as { botDrinkRandom?: () => number; botPeekRandom?: () => number; idleSocketStaleMs: number }
  tunable.botDrinkRandom = () => 1
  tunable.botPeekRandom = () => 1
  tunable.idleSocketStaleMs = 365 * 24 * 60 * 60_000
  await server.onStart()
  return { room, server, internals: server as unknown as RoomInternals & { data: { ledger: unknown } } }
}

type Internals = {
  data: { gameState: RoomInternals['data']['gameState']; sessionId?: string }
  buildLedgerSnapshot(): { rows: Array<{ key: string; net: number; isBot: boolean }> }
  buildLeaderboardSnapshot(): { rows: LeaderboardRow[] }
  resetTable(arriving?: string, options?: { force?: boolean }): boolean
}
const internalsOf = (server: PokerRoom) => server as unknown as Internals

function boardOf(connection: Connection) {
  return lastMessage(connection, 'room_snapshot')?.state.leaderboard?.rows ?? []
}

/** Whoever is to act folds, so one hand ends at once with a winner. */
function foldOneHand(server: PokerRoom, byId: Record<string, Connection>) {
  const state = internalsOf(server).data.gameState
  expect(state.phase).toBe('in_hand')
  const actor = state.actingPlayerId!
  send(server, byId[actor]!, { type: 'player_action', action: 'fold' })
  expect(internalsOf(server).data.gameState.phase).toBe('between_hands')
}

async function headsUp(storage = new Map<string, unknown>()) {
  const { room, server } = await startServer(storage)
  const alice = joinPlayer(server, room, 'c-a', 'Alice')
  const bob = joinPlayer(server, room, 'c-b', 'Bob')
  seatPlayer(server, alice.connection)
  seatPlayer(server, bob.connection)
  send(server, alice.connection, { type: 'start_game' })
  const byId = { [alice.playerId]: alice.connection, [bob.playerId]: bob.connection }
  return { storage, room, server, alice, bob, byId }
}

const pick = (rows: LeaderboardRow[]) =>
  Object.fromEntries(rows.map(row => [row.key, { wins: row.wins, hands: row.handsPlayed, net: row.netChips, cents: row.netCents, pot: row.biggestPot, sessions: row.sessionsPlayed }]))

describe('all-time leaderboard on the table server', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the live session: wins, hands and the same P&L as the ledger, summing to zero', async () => {
    vi.useFakeTimers()
    const { server, alice, byId } = await headsUp()
    foldOneHand(server, byId)

    const rows = boardOf(alice.connection)
    expect(rows.map(row => row.key).sort()).toEqual(['alice', 'bob'])
    expect(rows.every(row => row.live && row.handsPlayed === 1 && row.sessionsPlayed === 1)).toBe(true)
    expect(rows.reduce((sum, row) => sum + row.wins, 0)).toBe(1)
    expect(rows.reduce((sum, row) => sum + row.netChips, 0)).toBe(0)
    const ledgerNet = Object.fromEntries(internalsOf(server).buildLedgerSnapshot().rows.map(row => [row.key, row.net]))
    for (const row of rows) expect(row.netChips).toBe(ledgerNet[row.key])
    const winner = rows.find(row => row.wins === 1)!
    expect(winner.netChips).toBeGreaterThan(0)
    expect(winner.biggestPot).toBeGreaterThan(0)
    // The default buy-in price applies: chips become cents.
    expect(Math.sign(winner.netCents)).toBe(1)
  })

  it('puts the top five on the public table status, names and numbers only', async () => {
    vi.useFakeTimers()
    const { server, alice, byId } = await headsUp()
    foldOneHand(server, byId)
    const board = server.getPublicStatus().leaderboard
    const rows = boardOf(alice.connection)
    expect(board?.rows).toEqual(rows.slice(0, 5).map(row => ({ name: row.name, wins: row.wins, netChips: row.netChips, netCents: row.netCents })))
    expect(typeof board?.money).toBe('boolean')
    expect(JSON.stringify(board)).not.toContain('"key"')
  })

  it('leaves bots off the board', async () => {
    vi.useFakeTimers()
    const { room, server } = await startServer(new Map())
    const host = joinPlayer(server, room, 'c-h', 'Host')
    seatPlayer(server, host.connection)
    send(server, host.connection, { type: 'add_bots', count: 3 })
    send(server, host.connection, { type: 'start_game' })
    await vi.advanceTimersByTimeAsync(60_000)
    const ledger = internalsOf(server).buildLedgerSnapshot()
    expect(ledger.rows.some(row => row.isBot)).toBe(true)
    expect(internalsOf(server).buildLeaderboardSnapshot().rows.map(row => row.key)).toEqual(['host'])
  })

  it('does not double count on a refresh, a token reconnect or a same-name rejoin', async () => {
    vi.useFakeTimers()
    const { room, server, alice, bob, byId } = await headsUp()
    foldOneHand(server, byId)
    const before = pick(internalsOf(server).buildLeaderboardSnapshot().rows)

    // Refresh: socket drops, comes back with the reconnect token.
    disconnect(server, room, alice.connection)
    const back = joinPlayer(server, room, 'c-a2', 'Alice', alice.reconnectToken)
    expect(back.playerId).toBe(alice.playerId)
    expect(pick(boardOf(back.connection))).toEqual(before)

    // Bob leaves the table and rejoins under the same name: his carried stack comes back.
    send(server, bob.connection, { type: 'leave_room' })
    expect(pick(internalsOf(server).buildLeaderboardSnapshot().rows)).toEqual(before)
    disconnect(server, room, bob.connection)
    const bob2 = joinPlayer(server, room, 'c-b2', 'bob')
    seatPlayer(server, bob2.connection)
    expect(pick(internalsOf(server).buildLeaderboardSnapshot().rows)).toEqual(before)
  })

  it('a mid-session restart restores the same board without adding the session twice', async () => {
    vi.useFakeTimers()
    const storage = new Map<string, unknown>()
    const { server, byId } = await headsUp(storage)
    foldOneHand(server, byId)
    const before = pick(internalsOf(server).buildLeaderboardSnapshot().rows)
    await vi.advanceTimersByTimeAsync(400)

    const second = await startServer(storage)
    expect(pick(internalsOf(second.server).buildLeaderboardSnapshot().rows)).toEqual(before)
    expect(internalsOf(second.server).data.sessionId).toBe(internalsOf(server).data.sessionId)
  })

  it('a table reset settles the session into lifetime storage, which outlives the reset and a restart', async () => {
    vi.useFakeTimers()
    const storage = new Map<string, unknown>()
    const { server, byId } = await headsUp(storage)
    foldOneHand(server, byId)
    const before = pick(internalsOf(server).buildLeaderboardSnapshot().rows)
    const oldSession = internalsOf(server).data.sessionId

    expect(internalsOf(server).resetTable(undefined, { force: true })).toBe(true)
    expect(storage.has('room-data-v1')).toBe(false)
    expect(typeof storage.get(LIFETIME_STORAGE_KEY)).toBe('string')
    expect(internalsOf(server).data.sessionId).not.toBe(oldSession)
    const afterReset = internalsOf(server).buildLeaderboardSnapshot().rows
    expect(pick(afterReset)).toEqual(before)
    expect(afterReset.every(row => !row.live)).toBe(true)

    // Restart on the empty table: the board is still there.
    const second = await startServer(storage)
    expect(pick(internalsOf(second.server).buildLeaderboardSnapshot().rows)).toEqual(before)

    // A second night adds on top, and folding it counts a second session.
    const alice = joinPlayer(second.server, second.room, 'n-a', 'Alice')
    const bob = joinPlayer(second.server, second.room, 'n-b', 'Bob')
    seatPlayer(second.server, alice.connection)
    seatPlayer(second.server, bob.connection)
    send(second.server, alice.connection, { type: 'start_game' })
    foldOneHand(second.server, { [alice.playerId]: alice.connection, [bob.playerId]: bob.connection })
    internalsOf(second.server).resetTable(undefined, { force: true })
    const total = pick(internalsOf(second.server).buildLeaderboardSnapshot().rows)
    expect(total.alice!.hands).toBe(2)
    expect(total.bob!.hands).toBe(2)
    expect(total.alice!.sessions).toBe(2)
    expect(total.alice!.wins + total.bob!.wins).toBe(2)
    expect(total.alice!.net + total.bob!.net).toBe(0)
  })

  it('folding is once per session even if the reset path runs twice', async () => {
    vi.useFakeTimers()
    const storage = new Map<string, unknown>()
    const { server, byId } = await headsUp(storage)
    foldOneHand(server, byId)
    const fold = (server as unknown as { foldCurrentSession(): void })
    fold.foldCurrentSession()
    fold.foldCurrentSession()
    const rows = internalsOf(server).buildLeaderboardSnapshot().rows
    expect(rows.every(row => row.handsPlayed === 1 && row.sessionsPlayed === 1)).toBe(true)
    expect(rows.reduce((sum, row) => sum + row.netChips, 0)).toBe(0)
  })
})
