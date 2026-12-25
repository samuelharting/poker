import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Room } from 'partykit/server'
import PokerRoom from '@/partykit/room'
import { MockRoom, disconnect, joinPlayer, seatPlayer, send, type RoomInternals } from './helpers/roomHarness'

/** Timers that must survive a restart, a dropped socket or a quick next hand. */

function tableWith(values = new Map<string, unknown>()) {
  const room = new MockRoom()
  const alarm: { at: number | null } = { at: null }
  ;(room as unknown as { storage: unknown }).storage = {
    setAlarm: vi.fn((at: number) => { alarm.at = at }),
    deleteAlarm: vi.fn(() => { alarm.at = null }),
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => { values.set(key, value) },
    delete: async (key: string) => values.delete(key),
  }
  const server = new PokerRoom(room as unknown as Room)
  server.botPeekRandom = () => 1
  const internals = server as unknown as RoomInternals
  return { room, server, internals, alarm, values }
}
type Table = ReturnType<typeof tableWith>
type Joined = ReturnType<typeof joinPlayer>

function sit({ server, room }: Table, names: string[]): Joined[] {
  return names.map((name, index) => {
    const joined = joinPlayer(server, room, `c${index}`, name)
    seatPlayer(server, joined.connection)
    return joined
  })
}
const state = (table: Table) => table.internals.data.gameState
function act(table: Table, players: Joined[], action: 'fold' | 'call' | 'check' | 'all_in') {
  const actor = players.find(player => player.playerId === state(table).actingPlayerId)!
  send(table.server, actor.connection, { type: 'player_action', action })
}

describe('timers after restarts, drops and quick deals', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

  it('waits for everyone to reconnect after a restart before dealing the next hand', async () => {
    const first = tableWith()
    const players = sit(first, ['Ann', 'Bob', 'Cat'])
    send(first.server, players[0]!.connection, { type: 'start_game' })
    act(first, players, 'fold')
    for (let i = 0; i < 12 && state(first).phase === 'in_hand'; i += 1) {
      const actor = state(first).players.find(player => player.id === state(first).actingPlayerId)!
      act(first, players, actor.bet < state(first).currentBet ? 'call' : 'check')
    }
    expect(state(first).round).toBe('showdown')
    const hand = state(first).handNumber
    await vi.advanceTimersByTimeAsync(500)
    vi.clearAllTimers()

    // The server is gone long enough for the showdown to be over.
    vi.setSystemTime(Date.now() + 60_000)
    const second = tableWith(first.values)
    await second.server.onStart()
    joinPlayer(second.server, second.room, 'n0', 'Ann', players[0]!.reconnectToken)
    joinPlayer(second.server, second.room, 'n1', 'Bob', players[1]!.reconnectToken)
    await vi.advanceTimersByTimeAsync(3_000)
    joinPlayer(second.server, second.room, 'n2', 'Cat', players[2]!.reconnectToken)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(state(second).handNumber).toBe(hand + 1)
    expect(state(second).players.filter(player => player.holeCards.length === 2)).toHaveLength(3)
  })

  it('keeps the backup alarm for a run it twice vote when a socket drops', () => {
    const table = tableWith()
    const players = sit(table, ['Ann', 'Bob'])
    send(table.server, players[0]!.connection, { type: 'start_game' })
    act(table, players, 'all_in')
    act(table, players, 'call')
    const vote = state(table).runItTwice!
    expect(vote.status).toBe('voting')
    expect(table.alarm.at).toBe(vote.expiresAt)
    disconnect(table.server, table.room, players[1]!.connection)
    expect(table.alarm.at).toBe(vote.expiresAt)

    send(table.server, players[0]!.connection, { type: 'run_it_twice_vote', vote: 'no' })
    const runout = state(table).allInRunout!
    expect(table.alarm.at).toBe(runout.nextStreetAt)
    const back = joinPlayer(table.server, table.room, 'c9', 'Bob', players[1]!.reconnectToken)
    disconnect(table.server, table.room, back.connection)
    expect(table.alarm.at).toBe(runout.nextStreetAt)
  })

  it('does not ask the last player with chips to act after the host takes the other stack away', () => {
    const table = tableWith()
    const players = sit(table, ['Ann', 'Bob'])
    send(table.server, players[0]!.connection, { type: 'start_game' })
    act(table, players, 'call')
    act(table, players, 'check')
    const waiting = players.find(player => player.playerId !== state(table).actingPlayerId)!
    send(table.server, players[0]!.connection, { type: 'adjust_player_stack', targetId: waiting.playerId, amount: -5_000 })
    expect(state(table).actingPlayerId).toBeNull()
    expect(state(table).runItTwice?.status).toBe('voting')
    vi.advanceTimersByTime(25_000)
    expect(state(table).players.reduce((sum, player) => sum + player.stack + (state(table).phase === 'in_hand' ? player.totalInPot : 0), 0)).toBe(1_020)
  })

  it('clears a leaver from their chair even when the hand before ended moments ago', () => {
    const table = tableWith()
    const players = sit(table, ['Ann', 'Bob', 'Cat'])
    const [ann, bob, cat] = players as [Joined, Joined, Joined]
    send(table.server, ann.connection, { type: 'start_game' })
    // Hand 1: Cat leaves mid-hand, the others fold it out. Their chair clears after the reveal.
    send(table.server, cat.connection, { type: 'leave_room' })
    while (state(table).phase === 'in_hand') act(table, players, 'fold')
    vi.advanceTimersByTime(1_000)
    // The host deals at once, and Bob leaves during hand 2.
    send(table.server, ann.connection, { type: 'start_game' })
    expect(state(table).handNumber).toBe(2)
    send(table.server, bob.connection, { type: 'leave_room' })
    expect(state(table).phase).toBe('between_hands')
    vi.advanceTimersByTime(30_000)
    expect(state(table).players.map(player => player.nickname)).toEqual(['Ann'])
  })
})
