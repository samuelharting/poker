import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Room } from 'partykit/server'
import PokerRoom, { STATE_VERSION } from '@/partykit/room'
import {
  MockRoom,
  disconnect,
  joinPlayer,
  lastMessage,
  messagesOf,
  seatPlayer,
  send,
} from './helpers/roomHarness'

/** New game (anyone who joined), leave and start a new game, and versioned saves. */

vi.setConfig({ testTimeout: 60_000 })

const STORAGE_KEY = 'room-data-v1'

interface Internals {
  data: {
    gameState: {
      phase: string
      handNumber: number
      players: Array<{ id: string; bet: number }>
      actingPlayerId: string | null
      currentBet: number
    }
    hostId: string | null
    connectionToPlayer?: Record<string, string>
    playerNicknames: Record<string, string>
    reconnectTokens: Record<string, string>
    spectatorIds: Record<string, true>
    ledger: { accounts: Record<string, unknown>; events: unknown[] }
    handHistory: unknown[]
    humansPresent?: boolean
    stateVersion?: number
  }
}

const internalsOf = (server: PokerRoom) => server as unknown as Internals

function roomWithStorage(values: Map<string, unknown>) {
  const room = new MockRoom()
  ;(room as unknown as { env: unknown }).env = {}
  ;(room as unknown as { storage: unknown }).storage = {
    setAlarm: vi.fn(),
    deleteAlarm: vi.fn(),
    get: vi.fn(async (key: string) => values.get(key)),
    put: vi.fn(async (key: string, value: unknown) => { values.set(key, value) }),
    delete: vi.fn(async (key: string) => values.delete(key)),
  }
  return room
}

function quietServer(room: MockRoom) {
  const server = new PokerRoom(room as unknown as Room)
  server.autoBeerRandom = () => 1
  const tunable = server as unknown as { botDrinkRandom?: () => number; botPeekRandom?: () => number }
  tunable.botDrinkRandom = () => 1
  tunable.botPeekRandom = () => 1
  return server
}

/** Host and a guest connected and seated, two bots, a hand dealt. */
async function liveTable(storage = new Map<string, unknown>()) {
  const room = roomWithStorage(storage)
  const server = quietServer(room)
  await server.onStart()
  const host = joinPlayer(server, room, 'c-host', 'Host')
  const guest = joinPlayer(server, room, 'c-guest', 'Guest')
  seatPlayer(server, host.connection)
  seatPlayer(server, guest.connection)
  send(server, host.connection, { type: 'add_bots', count: 2 })
  send(server, host.connection, { type: 'start_game' })
  return { storage, room, server, host, guest, internals: internalsOf(server) }
}

describe('new game (reset_table)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('mid-hand it needs the confirm, and leaves the table alone without it', async () => {
    vi.useFakeTimers()
    const { server, guest, internals } = await liveTable()
    const hand = internals.data.gameState.handNumber
    expect(hand).toBeGreaterThan(0)
    expect(internals.data.gameState.phase).toBe('in_hand')

    send(server, guest.connection, { type: 'reset_table' })

    expect(lastMessage(guest.connection, 'action_failed')?.message).toMatch(/hand is being played/)
    expect(internals.data.gameState.handNumber).toBe(hand)
    expect(internals.data.gameState.players.length).toBe(4)
    expect(internals.data.playerNicknames[guest.playerId]).toBe('Guest')
  })

  it('any seated player (not only the host) can start a new game, and everyone is told who did', async () => {
    vi.useFakeTimers()
    const { server, host, guest, internals } = await liveTable()
    send(server, guest.connection, { type: 'reset_table', confirmMidHand: true })
    expect(internals.data.gameState.players).toEqual([])
    expect(internals.data.gameState.handNumber).toBe(0)
    expect(Object.values(internals.data.playerNicknames).sort()).toEqual(['Guest', 'Host'])
    // The host stays host.
    expect(lastMessage(host.connection, 'private_session')?.isHost).toBe(true)
    for (const person of [host, guest]) {
      expect(lastMessage(person.connection, 'action_result')?.message).toBe('Guest started a new game. Take a seat to play.')
    }
  })

  it('anyone who joined can start a new game, even from the rail or the landing page (fromLobby)', async () => {
    vi.useFakeTimers()
    const { server, room, host, internals } = await liveTable()
    const rail = joinPlayer(server, room, 'c-rail', 'Rail')
    send(server, host.connection, { type: 'set_player_spectator', targetId: rail.playerId, spectator: true })
    // The landing page "Start new game" choice: joined, never seated, already confirmed.
    send(server, rail.connection, { type: 'reset_table', fromLobby: true, confirmMidHand: true })
    expect(internals.data.gameState.players).toEqual([])
    expect(internals.data.gameState.handNumber).toBe(0)
    expect(lastMessage(host.connection, 'action_result')?.message).toBe('Rail started a new game. Take a seat to play.')
    expect(Object.values(internals.data.playerNicknames).sort()).toEqual(['Guest', 'Host', 'Rail'])
  })

  it('landing "Start new game" mid-hand without the confirm leaves the hand alone', async () => {
    vi.useFakeTimers()
    const { server, room, internals } = await liveTable()
    const visitor = joinPlayer(server, room, 'c-visitor', 'Visitor')
    send(server, visitor.connection, { type: 'reset_table', fromLobby: true })
    expect(lastMessage(visitor.connection, 'action_failed')?.message).toMatch(/hand is being played/)
    expect(internals.data.gameState.players.length).toBe(4)
  })

  it('refuses a reset from a socket that never joined', async () => {
    vi.useFakeTimers()
    const { server, room, internals } = await liveTable()
    const lurker = room.addConnection('c-lurker')
    server.onConnect(lurker)
    send(server, lurker, { type: 'reset_table' })
    expect(lastMessage(lurker, 'action_failed')).toBeTruthy()
    expect(internals.data.gameState.players.length).toBe(4)
  })

  it('lets the host reset with humans connected, and puts everyone back in the lobby', async () => {
    vi.useFakeTimers()
    const { server, host, guest, internals } = await liveTable()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(internals.data.gameState.phase).toBe('in_hand')

    send(server, host.connection, { type: 'reset_table', confirmMidHand: true })

    const data = internals.data
    expect(data.gameState.players).toEqual([])
    expect(data.gameState.handNumber).toBe(0)
    expect(data.gameState.phase).not.toBe('in_hand')
    expect(data.handHistory).toEqual([])
    expect(data.ledger.events).toEqual([])
    expect(data.spectatorIds).toEqual({})
    expect(data.stateVersion).toBe(STATE_VERSION)
    expect(data.humansPresent).toBe(true)

    // Both people are still known by name, with new identities; the host stays host.
    const names = Object.values(data.playerNicknames).sort()
    expect(names).toEqual(['Guest', 'Host'])
    const hostSession = lastMessage(host.connection, 'private_session')
    const guestSession = lastMessage(guest.connection, 'private_session')
    expect(hostSession?.isHost).toBe(true)
    expect(guestSession?.isHost).toBe(false)
    expect(data.hostId).toBe(hostSession?.yourId)
    expect(data.playerNicknames[hostSession!.yourId]).toBe('Host')
    expect(data.playerNicknames[guestSession!.yourId]).toBe('Guest')
    expect(hostSession?.yourId).not.toBe(host.playerId)
    expect(data.reconnectTokens[guestSession!.yourId]).toBe(guestSession?.reconnectToken)

    // Each connected client got the fresh table as a lobby player.
    for (const person of [host, guest]) {
      const snapshot = lastMessage(person.connection, 'room_snapshot')
      expect(snapshot?.state.players).toEqual([])
      expect(snapshot?.state.handNumber).toBe(0)
      expect(snapshot?.state.lobbyPlayers.map(player => player.nickname).sort()).toEqual(['Guest', 'Host'])
      expect(snapshot?.state.lobbyPlayers.every(player => !player.isSeated)).toBe(true)
    }
    expect(lastMessage(guest.connection, 'room_snapshot')?.state.viewerId).toBe(guestSession?.yourId)
  })

  it('leaves no stray timers, and a fresh table with people connected stays put', async () => {
    vi.useFakeTimers()
    const { server, host, internals } = await liveTable()
    await vi.advanceTimersByTimeAsync(2_000)
    send(server, host.connection, { type: 'reset_table', confirmMidHand: true })
    await vi.advanceTimersByTimeAsync(2_000)
    // Only the presence check (when these open tabs stop counting) is left.
    expect(vi.getTimerCount()).toBeLessThanOrEqual(1)

    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(Object.keys(internals.data.playerNicknames).length).toBe(2)
    expect(internals.data.gameState.handNumber).toBe(0)
  })

  it('replaces the saved copy of the old table with the fresh one', async () => {
    vi.useFakeTimers()
    const { server, host, storage } = await liveTable()
    await vi.advanceTimersByTimeAsync(2_000)
    const before = JSON.parse(storage.get(STORAGE_KEY) as string)
    expect(before.gameState.players.length).toBe(4)

    send(server, host.connection, { type: 'reset_table', confirmMidHand: true })
    await vi.advanceTimersByTimeAsync(2_000)

    const after = JSON.parse(storage.get(STORAGE_KEY) as string)
    expect(after.gameState.players).toEqual([])
    expect(after.stateVersion).toBe(STATE_VERSION)
  })

  it('lets the re-admitted people sit again and play a normal hand', async () => {
    vi.useFakeTimers()
    const { server, host, guest, internals } = await liveTable()
    await vi.advanceTimersByTimeAsync(2_000)
    send(server, host.connection, { type: 'reset_table', confirmMidHand: true })

    seatPlayer(server, host.connection)
    seatPlayer(server, guest.connection)
    send(server, host.connection, { type: 'add_bots', count: 1 })
    send(server, host.connection, { type: 'start_game' })
    expect(internals.data.gameState.phase).toBe('in_hand')
    expect(internals.data.gameState.players.length).toBe(3)

    const hostId = lastMessage(host.connection, 'private_session')!.yourId
    const guestId = lastMessage(guest.connection, 'private_session')!.yourId
    for (let i = 0; i < 200 && internals.data.gameState.handNumber < 2; i += 1) {
      const state = internals.data.gameState
      if (state.phase === 'in_hand') {
        for (const [conn, id] of [[host.connection, hostId], [guest.connection, guestId]] as const) {
          if (state.actingPlayerId === id) {
            const me = state.players.find(player => player.id === id)!
            send(server, conn, { type: 'player_action', action: me.bet >= state.currentBet ? 'check' : 'call' })
          }
        }
      }
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(internals.data.gameState.handNumber).toBeGreaterThanOrEqual(2)
    expect(messagesOf(host.connection).some(message => message.type === 'action_failed')).toBe(false)
  })

  it('a watcher who never joined stays connected and sees the fresh table', async () => {
    vi.useFakeTimers()
    const { server, room, host } = await liveTable()
    const watcher = room.addConnection('c-watch')
    server.onConnect(watcher)
    send(server, host.connection, { type: 'reset_table', confirmMidHand: true })
    const snapshot = lastMessage(watcher, 'room_snapshot')
    expect(snapshot?.state.players).toEqual([])
    expect(snapshot?.state.viewerId).toBe('')
  })
})

describe('leaving', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('"Leave and start a new game" wipes the table; the leaver is not put back in the lobby', async () => {
    vi.useFakeTimers()
    const { server, host, guest, internals } = await liveTable()
    send(server, guest.connection, { type: 'leave_room', startNewGame: true })
    expect(internals.data.gameState.players).toEqual([])
    expect(internals.data.gameState.handNumber).toBe(0)
    expect(Object.values(internals.data.playerNicknames)).toEqual(['Host'])
    expect(internals.data.connectionToPlayer?.['c-guest']).toBeUndefined()
    expect(lastMessage(host.connection, 'action_result')?.message).toBe('Guest left and started a new game. Take a seat to play.')
  })

  it('a plain Leave keeps the game going when someone else is still here', async () => {
    vi.useFakeTimers()
    const { server, guest, internals } = await liveTable()
    const hand = internals.data.gameState.handNumber
    send(server, guest.connection, { type: 'leave_room' })
    expect(internals.data.gameState.handNumber).toBe(hand)
    expect(Object.values(internals.data.playerNicknames)).toContain('Host')
    expect(Object.values(internals.data.playerNicknames)).not.toContain('Guest')
    expect(internals.data.gameState.players.length).toBeGreaterThanOrEqual(3)
  })

  it('the last person to leave gets a fresh table, so nobody rejoins the old game', async () => {
    vi.useFakeTimers()
    const { server, room, host, guest, internals, storage } = await liveTable()
    send(server, guest.connection, { type: 'leave_room' })
    disconnect(server, room, guest.connection)
    expect(internals.data.gameState.handNumber).toBeGreaterThan(0)
    send(server, host.connection, { type: 'leave_room' })
    expect(internals.data.gameState.players).toEqual([])
    expect(internals.data.gameState.handNumber).toBe(0)
    expect(internals.data.playerNicknames).toEqual({})
    expect(internals.data.ledger.events).toEqual([])
    expect(internals.data.handHistory).toEqual([])
    expect(storage.has(STORAGE_KEY)).toBe(false)
    // The next visitor walks into an empty table.
    const next = joinPlayer(server, room, 'c-next', 'Next')
    expect(lastMessage(next.connection, 'room_snapshot')?.state.players).toEqual([])
  })
})

describe('versioned saves', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('writes the version with every save', async () => {
    vi.useFakeTimers()
    const { storage } = await liveTable()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(JSON.parse(storage.get(STORAGE_KEY) as string).stateVersion).toBe(STATE_VERSION)
  })

  it('restores a save of the current version', async () => {
    vi.useFakeTimers()
    const first = await liveTable()
    await vi.advanceTimersByTimeAsync(2_000)
    const second = quietServer(roomWithStorage(first.storage))
    await second.onStart()
    expect(internalsOf(second).data.gameState.players.length).toBe(4)
  })

  it.each([
    ['no version', (saved: Record<string, unknown>) => { delete saved.stateVersion }],
    ['an older version', (saved: Record<string, unknown>) => { saved.stateVersion = STATE_VERSION - 1 }],
    ['a newer version', (saved: Record<string, unknown>) => { saved.stateVersion = STATE_VERSION + 1 }],
  ])('discards a save with %s, starts fresh and deletes the stored copy', async (_label, mutate) => {
    vi.useFakeTimers()
    const first = await liveTable()
    await vi.advanceTimersByTimeAsync(2_000)
    const saved = JSON.parse(first.storage.get(STORAGE_KEY) as string)
    mutate(saved)
    first.storage.set(STORAGE_KEY, JSON.stringify(saved))
    vi.clearAllTimers()

    const second = quietServer(roomWithStorage(first.storage))
    await second.onStart()
    const data = internalsOf(second).data
    expect(data.gameState.players).toEqual([])
    expect(data.gameState.handNumber).toBe(0)
    expect(data.hostId).toBeNull()
    expect(data.playerNicknames).toEqual({})
    expect(first.storage.has(STORAGE_KEY)).toBe(false)
    expect(data.stateVersion).toBe(STATE_VERSION)
  })
})
