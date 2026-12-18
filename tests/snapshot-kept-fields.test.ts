import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Connection, Room } from 'partykit/server'
import PokerRoom from '@/partykit/room'
import {
  KEPT_SNAPSHOT_KEYS,
  SNAPSHOT_KEPT_CAPABILITY,
  mergeRoomSnapshot,
  parseC2S,
  parseS2C,
  type C2SMessage,
} from '@/shared/protocol'
import type { Card, TableState } from '@/lib/poker/types'
import { MockRoom } from './helpers/roomHarness'
import { enableDrinking } from './helpers/enableDrinking'

/**
 * Snapshots skip the big table-wide fields (hand history, ledger, leaderboard,
 * lobby) when a connection already has them. These tests prove the client's
 * merged view is exactly what the old full snapshot would have been, and that
 * the new format never shows anyone else's hole cards.
 */

/** Keeps every raw frame, so a test can look at exactly what went over the wire. */
class RawConnection {
  readonly uri: string
  readyState = 1
  state: unknown = null
  frames: string[] = []
  socket = this
  constructor(readonly id: string) {
    this.uri = `ws://mock/${id}`
  }
  send(message: string) {
    this.frames.push(message)
  }
  close() {}
  setState(next: unknown) {
    this.state = next
    return next
  }
  serializeAttachment() {}
  deserializeAttachment() {
    return null
  }
}

interface Viewer {
  conn: RawConnection
  playerId: string
  token: string
  /** The client's merged table, rebuilt frame by frame like hooks/useRoom does. */
  merged: TableState | null
  read: number
}

function setup() {
  const room = new MockRoom()
  const server = new PokerRoom(room as unknown as Room)
  enableDrinking(server)
  server.autoBeerRandom = () => 1
  const tunable = server as unknown as { botDrinkRandom?: () => number; botPeekRandom?: () => number }
  tunable.botDrinkRandom = () => 1
  tunable.botPeekRandom = () => 1
  const internals = server as unknown as {
    data: { gameState: { phase: string; actingPlayerId: string | null; currentBet: number; players: Array<{ id: string; bet: number; holeCards: Card[] }> } }
    buildSnapshotFor(connId: string): { state: TableState }
  }

  const send = (conn: RawConnection, message: C2SMessage) => server.onMessage(JSON.stringify(message), conn as unknown as Connection)

  const open = (id: string) => {
    const conn = new RawConnection(id)
    ;(room.connections as Map<string, Connection>).set(id, conn as unknown as Connection)
    server.onConnect(conn as unknown as Connection)
    return conn
  }

  const join = (id: string, nickname: string, caps: boolean, token?: string): Viewer => {
    const conn = open(id)
    send(conn, {
      type: 'join_room',
      nickname,
      ...(token ? { reconnectToken: token } : {}),
      ...(caps ? { caps: [SNAPSHOT_KEPT_CAPABILITY] } : {}),
    })
    const viewer: Viewer = { conn, playerId: '', token: '', merged: null, read: 0 }
    pump(viewer)
    return viewer
  }

  /** Replays new frames through the same merge the client uses. */
  const pump = (viewer: Viewer) => {
    for (; viewer.read < viewer.conn.frames.length; viewer.read += 1) {
      const msg = parseS2C(viewer.conn.frames[viewer.read]!)
      if (msg?.type === 'room_snapshot') viewer.merged = mergeRoomSnapshot(viewer.merged, msg.state, msg.kept)
      if (msg?.type === 'private_session') {
        viewer.playerId = msg.yourId
        viewer.token = msg.reconnectToken
      }
    }
  }

  const stripClock = (state: TableState | null) => {
    if (!state) return state
    const { serverNow: _serverNow, ...rest } = state
    return JSON.parse(JSON.stringify(rest)) as Omit<TableState, 'serverNow'>
  }

  /** The merged view must equal the full snapshot the server would build for this socket right now. */
  const expectMatchesFull = (viewer: Viewer) => {
    pump(viewer)
    const full = internals.buildSnapshotFor(viewer.conn.id).state
    expect(stripClock(viewer.merged)).toEqual(stripClock(full))
  }

  return { server, room, internals, send, open, join, pump, expectMatchesFull }
}

const cardJson = (card: Card) => JSON.stringify(card)

describe('room snapshots with kept fields', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('parses the capability and the kept list, and drops unknown keys', () => {
    const join = parseC2S(JSON.stringify({ type: 'join_room', nickname: 'Ann', caps: [SNAPSHOT_KEPT_CAPABILITY, 'nonsense', 7] }))
    expect(join).toMatchObject({ type: 'join_room', caps: [SNAPSHOT_KEPT_CAPABILITY] })
    const legacyJoin = parseC2S(JSON.stringify({ type: 'join_room', nickname: 'Ann' }))
    expect(legacyJoin && 'caps' in legacyJoin).toBe(false)

    const snapshot = parseS2C(JSON.stringify({ type: 'room_snapshot', state: { players: [] }, kept: ['ledger', 'players', 'handHistory'] }))
    expect(snapshot).toMatchObject({ type: 'room_snapshot', kept: ['ledger', 'handHistory'] })
  })

  it('merges only allowlisted keys and keeps the old object for them', () => {
    const history = [{ handNumber: 1 }] as unknown as TableState['handHistory']
    const previous = { handHistory: history, players: [{ id: 'a' }], winners: [{ playerId: 'a' }] } as unknown as TableState
    const next = { players: [{ id: 'b' }] } as unknown as TableState
    const merged = mergeRoomSnapshot(previous, next, ['handHistory'])!
    expect(merged.handHistory).toBe(history)
    expect(merged.players).toEqual([{ id: 'b' }])
    // Not kept, so a missing field stays missing (winners must never go stale).
    expect(merged.winners).toBeUndefined()
    // No kept list: a full snapshot, used as is (an older server).
    expect(mergeRoomSnapshot(previous, next, undefined)).toBe(next)
  })

  it('a capable client sees exactly the full snapshot, and opponents hole cards never reach it', () => {
    vi.useFakeTimers()
    const t = setup()
    const ann = t.join('c-ann', 'Ann', true)
    const bob = t.join('c-bob', 'Bob', true)
    const old = t.join('c-old', 'Olga', false)
    const rail = t.join('c-rail', 'Rail', true)
    for (const viewer of [ann, bob, old]) t.send(viewer.conn, { type: 'seat_me' })
    t.send(ann.conn, { type: 'start_game' })

    const viewers = [ann, bob, old, rail]
    const keptSeen = new Set<string>()
    let legacyKept = 0
    const scanned = new Map<RawConnection, number>()
    const checkAll = () => {
      for (const viewer of viewers) t.expectMatchesFull(viewer)
      const state = t.internals.data.gameState
      for (const viewer of [ann, bob, old]) {
        const from = scanned.get(viewer.conn) ?? 0
        scanned.set(viewer.conn, viewer.conn.frames.length)
        for (const frame of viewer.conn.frames.slice(from)) {
          const msg = JSON.parse(frame) as { type: string; kept?: string[] }
          if (msg.type !== 'room_snapshot') continue
          if (viewer === old && msg.kept) legacyKept += 1
          for (const key of msg.kept ?? []) keptSeen.add(key)
        }
        if (state.phase !== 'in_hand') continue
        const handNumber = (state as unknown as { handNumber: number }).handNumber
        const merged = viewer.merged!
        for (const seat of state.players) {
          if (seat.id === viewer.playerId || seat.holeCards.length !== 2) continue
          // Live hand: the merged view has no face for anyone else's cards...
          expect(merged.players.find(player => player.id === seat.id)?.holeCards ?? []).toHaveLength(0)
          // ...and no frame of this hand carried both of them anywhere (hand
          // history is left out: it only holds finished hands).
          for (const frame of viewer.conn.frames.slice(-12)) {
            const msg = JSON.parse(frame) as { state?: { handNumber?: number; handHistory?: unknown } }
            if (msg.state && msg.state.handNumber !== handNumber) continue
            if (msg.state) delete msg.state.handHistory
            const text = JSON.stringify(msg)
            expect(text.includes(cardJson(seat.holeCards[0]!)) && text.includes(cardJson(seat.holeCards[1]!))).toBe(false)
          }
        }
      }
    }

    checkAll()
    const byId = () => Object.fromEntries(viewers.map(viewer => [viewer.playerId, viewer]))
    for (let step = 0; step < 240; step += 1) {
      const state = t.internals.data.gameState
      if (state.phase === 'in_hand' && state.actingPlayerId) {
        const actor = byId()[state.actingPlayerId]
        if (!actor) break
        const seat = state.players.find(player => player.id === state.actingPlayerId)!
        t.send(actor.conn, { type: 'player_action', action: seat.bet >= state.currentBet ? 'check' : 'call' })
      } else {
        vi.advanceTimersByTime(1_000)
      }
      checkAll()
      // Mid-session reconnect: a fresh socket gets a full table again.
      if (step === 40) {
        ;(t.room.connections as Map<string, Connection>).delete(ann.conn.id)
        t.server.onClose(ann.conn as unknown as Connection)
        const back = t.join('c-ann-2', 'Ann', true, ann.token)
        viewers[0] = back
        Object.assign(ann, back)
        checkAll()
      }
    }

    expect((t.internals.data.gameState as unknown as { handNumber: number }).handNumber).toBeGreaterThanOrEqual(3)
    // The big table-wide fields really were skipped for capable sockets, never for the old one.
    expect(keptSeen.has('handHistory')).toBe(true)
    expect(keptSeen.has('ledger')).toBe(true)
    expect([...keptSeen].every(key => (KEPT_SNAPSHOT_KEYS as readonly string[]).includes(key))).toBe(true)
    expect(legacyKept).toBe(0)
    // Drink state goes out compact (default fields dropped) and comes back whole.
    const lastCompact = JSON.parse(bob.conn.frames.filter(frame => frame.startsWith('{"type":"room_snapshot"')).at(-1)!) as { state: TableState }
    const compactDrinks = lastCompact.state.players[0]!.drinks as unknown as Record<string, unknown>
    expect('hungover' in compactDrinks).toBe(false)
    expect(bob.merged!.players[0]!.drinks!.hungover).toBe(false)
  }, 30_000)

  it('the first snapshot after a (re)join is always complete', () => {
    vi.useFakeTimers()
    const t = setup()
    const ann = t.join('c-ann', 'Ann', true)
    const bob = t.join('c-bob', 'Bob', true)
    t.send(ann.conn, { type: 'seat_me' })
    t.send(bob.conn, { type: 'seat_me' })
    t.send(ann.conn, { type: 'start_game' })
    vi.advanceTimersByTime(3_000)
    const again = t.join('c-bob-2', 'Bob', true, bob.token)
    const snapshots = again.conn.frames.map(frame => JSON.parse(frame) as { type: string; kept?: string[] }).filter(msg => msg.type === 'room_snapshot')
    expect(snapshots.length).toBeGreaterThan(0)
    expect(snapshots[0]!.kept).toBeUndefined()
    // The first one after join_room is complete too.
    expect(snapshots[1]?.kept).toBeUndefined()
    t.expectMatchesFull(again)
  })

  it('answers a liveness ping with a pong and nothing else', () => {
    const t = setup()
    const ann = t.join('c-ann', 'Ann', true)
    const before = ann.conn.frames.length
    const activity = (t.server as unknown as { connActiveAt: Map<string, number> }).connActiveAt
    const activeAt = activity.get(ann.conn.id)
    t.send(ann.conn, { type: 'ping' })
    expect(ann.conn.frames.slice(before).map(frame => JSON.parse(frame).type)).toEqual(['pong'])
    // A ping is the tab talking, not the person: it must not keep a stale seat "active".
    expect(activity.get(ann.conn.id)).toBe(activeAt)
    expect(parseS2C('{"type":"pong"}')).toEqual({ type: 'pong' })
  })
})
