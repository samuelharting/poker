import { enableDrinking } from './helpers/enableDrinking'
import { describe, expect, it, vi, afterEach } from 'vitest'
import type { Connection, Room } from 'partykit/server'
import PokerRoom, { AUTO_FOLD_DELAY, AUTO_FOLD_GRACE_MS, AUTO_START_DELAY, BOT_ACTION_DELAY, BOT_ACTION_VARIATION_MS, BOT_STREET_OPEN_EXTRA_MS, HOST_DISCONNECT_GRACE_MS, PEEK_MAX_DURATION_MS } from '@/partykit/room'
import { getShowdownMinimumDurationMs } from '@/lib/poker/showdown'
import type { C2SMessage, S2CMessage } from '@/shared/protocol'
import type { PlayerAvatarCustomization } from '@/lib/profile'

type TypedMessage<T extends S2CMessage['type']> = Extract<S2CMessage, { type: T }>

class MockConnection {
  id: string
  uri: string
  readyState = 1
  socket: MockConnection
  state: unknown = null
  messages: S2CMessage[] = []

  constructor(id: string) {
    this.id = id
    this.uri = `ws://mock/${id}`
    this.socket = this
  }

  send(message: string | ArrayBuffer | ArrayBufferView) {
    if (typeof message !== 'string') {
      throw new Error('Expected string payload')
    }

    this.messages.push(JSON.parse(message) as S2CMessage)
  }

  setState(nextState: unknown) {
    this.state = typeof nextState === 'function'
      ? (nextState as (previous: unknown) => unknown)(this.state)
      : nextState
    return this.state
  }

  serializeAttachment() {}

  deserializeAttachment() {
    return null
  }
}

class MockRoom {
  readonly id = 'TEST01'
  readonly internalID = 'internal-test'
  readonly name = 'main'
  readonly env = {}
  readonly storage = {
    setAlarm: vi.fn(),
    deleteAlarm: vi.fn(),
  } as unknown as Room['storage']
  readonly blockConcurrencyWhile = async <T>(callback: () => Promise<T> | T) => await callback()
  readonly context = {
    parties: {},
    ai: {},
    vectorize: {},
    assets: { fetch: async () => null },
    bindings: { r2: {}, kv: {} },
  } as Room['context']
  readonly connections = new Map<string, Connection>()
  readonly parties = this.context.parties
  readonly analytics = {} as Room['analytics']

  broadcast = () => {}

  getConnection(id: string) {
    return this.connections.get(id)
  }

  getConnections() {
    return this.connections.values()
  }

  addConnection(id: string) {
    const connection = new MockConnection(id) as unknown as Connection
    this.connections.set(id, connection)
    return connection
  }

  removeConnection(id: string) {
    this.connections.delete(id)
  }
}

function createHarness() {
  const room = new MockRoom()
  const server = new PokerRoom(room as unknown as Room)
  enableDrinking(server)
  // Random thirst off unless a test turns it on.
  server.autoBeerRandom = () => 1
  return { room, server }
}

function connect(server: PokerRoom, room: MockRoom, id: string) {
  const connection = room.addConnection(id)
  server.onConnect(connection)
  return connection
}

function send(server: PokerRoom, connection: Connection, message: C2SMessage) {
  server.onMessage(JSON.stringify(message), connection)
}

function sendRaw(server: PokerRoom, connection: Connection, message: string) {
  server.onMessage(message, connection)
}

function lastMessage<T extends S2CMessage['type']>(
  connection: Connection,
  type: T
): TypedMessage<T> | undefined {
  const messages = (connection as unknown as MockConnection).messages
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.type === type) {
      return message as TypedMessage<T>
    }
  }
}

function joinPlayer(
  server: PokerRoom,
  room: MockRoom,
  connectionId: string,
  nickname: string,
  reconnectToken?: string,
  profile?: Partial<{
    email: string
    venmoUsername: string
    avatar: PlayerAvatarCustomization
  }>
) {
  const connection = connect(server, room, connectionId)
  send(server, connection, {
    type: 'join_room',
    nickname,
    email: profile?.email ?? `${connectionId}@example.com`,
    venmoUsername: profile?.venmoUsername ?? `@${connectionId}`,
    avatar: profile?.avatar,
    reconnectToken,
  })

  const session = lastMessage(connection, 'private_session')
  if (!session) {
    throw new Error(`Missing private_session for ${connectionId}`)
  }

  return {
    connection,
    playerId: session.yourId,
    reconnectToken: session.reconnectToken,
  }
}

function seatPlayer(server: PokerRoom, connection: Connection, seatIndex?: number) {
  send(server, connection, { type: 'seat_me', seatIndex })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('PokerRoom avatar customization', () => {
  const firstAvatar: PlayerAvatarCustomization = {
    modelKey: 'adventurer',
    hat: 'cowboy',
    glasses: 'aviator',
    jacket: 'western',
    jacketColor: 'gold',
    idleTell: 'card_peek',
    celebration: 'victory',
  }

  const updatedAvatar: PlayerAvatarCustomization = {
    modelKey: 'punk',
    hat: 'crown',
    glasses: 'shades',
    jacket: 'leather',
    jacketColor: 'violet',
    idleTell: 'table_drum',
    celebration: 'fist_pump',
  }

  it('publishes joined and updated avatar metadata for lobby and seated players', () => {
    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'avatar-alice', 'Alice', undefined, {
      avatar: firstAvatar,
    })
    const bob = joinPlayer(server, room, 'avatar-bob', 'Bob')

    expect(
      lastMessage(alice.connection, 'room_snapshot')?.state.lobbyPlayers
        .find(player => player.id === alice.playerId)?.avatar
    ).toEqual(firstAvatar)

    seatPlayer(server, alice.connection, 0)
    expect(
      lastMessage(alice.connection, 'room_snapshot')?.state.players
        .find(player => player.id === alice.playerId)?.avatar
    ).toEqual(firstAvatar)

    send(server, alice.connection, { type: 'update_avatar', avatar: updatedAvatar })
    const updatedSnapshot = lastMessage(alice.connection, 'room_snapshot')?.state
    expect(updatedSnapshot?.players.find(player => player.id === alice.playerId)?.avatar)
      .toEqual(updatedAvatar)
    expect(updatedSnapshot?.lobbyPlayers.find(player => player.id === alice.playerId)?.avatar)
      .toEqual(updatedAvatar)
    expect(
      lastMessage(bob.connection, 'room_snapshot')?.state.players
        .find(player => player.id === alice.playerId)?.avatar
    ).toEqual(updatedAvatar)
  })

  it('keeps legacy metadata optional and refreshes supplied avatar data on reconnect', () => {
    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'avatar-original', 'Alice')
    expect(
      lastMessage(alice.connection, 'room_snapshot')?.state.lobbyPlayers
        .find(player => player.id === alice.playerId)?.avatar
    ).toBeUndefined()

    const reconnected = joinPlayer(
      server,
      room,
      'avatar-reconnected',
      'Alice',
      alice.reconnectToken,
      { avatar: updatedAvatar }
    )

    expect(reconnected.playerId).toBe(alice.playerId)
    expect(
      lastMessage(reconnected.connection, 'room_snapshot')?.state.lobbyPlayers
        .find(player => player.id === alice.playerId)?.avatar
    ).toEqual(updatedAvatar)
  })
})

describe('PokerRoom run it twice consent', () => {
  it('waits for both heads-up players to say yes before dealing two boards', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-15T12:00:00.000Z'))

    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'twice-alice', 'Alice')
    const bob = joinPlayer(server, room, 'twice-bob', 'Bob')
    seatPlayer(server, alice.connection, 0)
    seatPlayer(server, bob.connection, 1)
    send(server, alice.connection, { type: 'start_game' })

    const byPlayerId = new Map([
      [alice.playerId, alice.connection],
      [bob.playerId, bob.connection],
    ])
    const firstActorId = lastMessage(alice.connection, 'room_snapshot')?.state.actingPlayerId
    if (!firstActorId) {
      throw new Error('Missing first actor')
    }

    send(server, byPlayerId.get(firstActorId)!, {
      type: 'player_action',
      action: 'all_in',
    })

    const secondActorId = lastMessage(alice.connection, 'room_snapshot')?.state.actingPlayerId
    if (!secondActorId) {
      throw new Error('Missing second actor')
    }
    send(server, byPlayerId.get(secondActorId)!, {
      type: 'player_action',
      action: 'call',
    })

    const pending = lastMessage(alice.connection, 'room_snapshot')?.state
    expect(pending?.runItTwice).toMatchObject({
      status: 'voting',
      votes: {},
    })
    expect(pending?.communityCards).toEqual([])

    send(server, alice.connection, { type: 'run_it_twice_vote', vote: 'yes' })
    const oneYes = lastMessage(alice.connection, 'room_snapshot')?.state
    expect(oneYes?.runItTwice?.status).toBe('voting')
    expect(oneYes?.runItTwice?.votes).toEqual({ [alice.playerId]: 'yes' })
    expect(oneYes?.runItTwice?.boards).toBeUndefined()

    send(server, bob.connection, { type: 'run_it_twice_vote', vote: 'yes' })
    const accepted = lastMessage(alice.connection, 'room_snapshot')?.state
    expect(accepted?.runItTwice?.status).toBe('accepted')
    expect(accepted?.runItTwice?.boards).toHaveLength(2)
    expect(accepted?.phase).toBe('between_hands')
  })
})

describe('PokerRoom showdown pacing', () => {
  it('holds auto-start through the full cinematic, including disconnected contenders', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-14T18:00:00.000Z'))

    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'showdown-alice', 'Alice')
    seatPlayer(server, alice.connection, 0)
    const bob = joinPlayer(server, room, 'showdown-bob', 'Bob')
    seatPlayer(server, bob.connection, 1)
    send(server, alice.connection, { type: 'start_game' })

    const internals = server as unknown as {
      data: {
        gameState: {
          phase: 'between_hands' | 'in_hand' | 'waiting'
          round: 'showdown' | string | null
          showdownAt?: number
          winners?: Array<{ playerId: string; amount: number }>
          pots: Array<{ amount: number; eligiblePlayerIds: string[] }>
          players: Array<{
            id: string
            status: string
            holeCards: Array<{ rank: string; suit: string }>
          }>
        }
        tableSettings: { autoStartDelay: number }
      }
      getAutoStartDelayMs: () => number
    }
    const state = internals.data.gameState
    const showdownAt = Date.now()

    state.phase = 'between_hands'
    state.round = 'showdown'
    state.showdownAt = showdownAt
    state.winners = [{ playerId: alice.playerId, amount: 40 }]
    state.pots = [{
      amount: 40,
      eligiblePlayerIds: [alice.playerId, bob.playerId],
    }]
    state.players.find(player => player.id === bob.playerId)!.status = 'disconnected'
    internals.data.tableSettings.autoStartDelay = 500

    const cinematicHold = getShowdownMinimumDurationMs(2)
    expect(internals.getAutoStartDelayMs()).toBe(cinematicHold)

    vi.setSystemTime(new Date(showdownAt + 250))
    expect(internals.getAutoStartDelayMs()).toBe(cinematicHold - 250)
  })

  it('blocks manual dealing and keeps a departing all-in contender through the reveal', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-14T19:00:00.000Z'))

    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'manual-showdown-alice', 'Alice')
    seatPlayer(server, alice.connection, 0)
    const bob = joinPlayer(server, room, 'manual-showdown-bob', 'Bob')
    seatPlayer(server, bob.connection, 1)
    const carol = joinPlayer(server, room, 'manual-showdown-carol', 'Carol')
    seatPlayer(server, carol.connection, 2)
    send(server, alice.connection, { type: 'start_game' })

    const internals = server as unknown as {
      data: {
        gameState: {
          phase: 'between_hands' | 'in_hand' | 'waiting'
          round: 'showdown' | string | null
          showdownAt?: number
          winners?: Array<{ playerId: string; amount: number }>
          pots: Array<{ amount: number; eligiblePlayerIds: string[] }>
          players: Array<{
            id: string
            status: string
            holeCards: Array<{ rank: string; suit: string }>
          }>
        }
      }
      finalizeState: () => void
      broadcastState: () => void
    }
    const state = internals.data.gameState
    const bobSeat = state.players.find(player => player.id === bob.playerId)!
    bobSeat.status = 'all_in'
    state.players.find(player => player.id === carol.playerId)!.status = 'folded'

    send(server, alice.connection, {
      type: 'set_player_spectator',
      targetId: bob.playerId,
      spectator: true,
    })

    const showdownAt = Date.now()
    state.phase = 'between_hands'
    state.round = 'showdown'
    state.showdownAt = showdownAt
    state.winners = [{ playerId: bob.playerId, amount: 60 }]
    state.pots = [{
      amount: 60,
      eligiblePlayerIds: [alice.playerId, bob.playerId],
    }]
    internals.finalizeState()
    internals.broadcastState()

    const revealSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const revealedBob = revealSnapshot?.state.players.find(player => player.id === bob.playerId)
    expect(revealedBob?.holeCards).toHaveLength(2)
    expect(revealSnapshot?.state.winners?.[0]?.playerId).toBe(bob.playerId)

    send(server, alice.connection, { type: 'start_game' })
    expect(lastMessage(alice.connection, 'action_failed')?.message).toContain('Showdown in progress')
    expect(internals.data.gameState.phase).toBe('between_hands')
    expect(internals.data.gameState.players.some(player => player.id === bob.playerId)).toBe(true)

    vi.setSystemTime(new Date(showdownAt + getShowdownMinimumDurationMs(2) + 1))
    send(server, alice.connection, { type: 'start_game' })

    const nextHandSnapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(nextHandSnapshot?.state.phase).toBe('in_hand')
    expect(nextHandSnapshot?.state.players.some(player => player.id === bob.playerId)).toBe(false)
    expect(nextHandSnapshot?.state.lobbyPlayers.find(player => player.id === bob.playerId)?.isSpectator)
      .toBe(true)
  })
})

describe('PokerRoom reconnect and session handling', () => {
  it('keeps a stable reconnect token, preserves the seat, and strips stale connections of private cards', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice-1', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob-1', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'start_game' })

    const aliceReconnect = joinPlayer(server, room, 'alice-2', 'Alice', alice.reconnectToken)
    expect(aliceReconnect.playerId).toBe(alice.playerId)
    expect(aliceReconnect.reconnectToken).toBe(alice.reconnectToken)

    const staleSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const staleAliceView = staleSnapshot?.state.players.find(player => player.id === alice.playerId)
    expect(staleAliceView?.holeCards).toBeUndefined()

    server.onClose(alice.connection)

    const freshSnapshot = lastMessage(aliceReconnect.connection, 'room_snapshot')
    const reconnectView = freshSnapshot?.state.players.find(player => player.id === alice.playerId)

    expect(reconnectView?.holeCards).toHaveLength(2)
    expect(reconnectView?.isConnected).toBe(true)

    const gameState = (server as unknown as { data: { gameState: { players: Array<{ id: string }> } } }).data.gameState
    expect(gameState.players.filter(player => player.id === alice.playerId)).toHaveLength(1)
  })

  it('rejects self-removal and safely transfers host when the host leaves', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    const bob = joinPlayer(server, room, 'bob', 'Bob')

    send(server, alice.connection, { type: 'remove_player', targetId: alice.playerId })
    expect(lastMessage(alice.connection, 'action_failed')?.message).toContain('leave room')

    send(server, alice.connection, { type: 'leave_room' })

    const bobSession = lastMessage(bob.connection, 'private_session')
    expect(bobSession?.yourId).toBe(bob.playerId)
    expect(bobSession?.isHost).toBe(true)

    const hostId = (server as unknown as { data: { hostId: string | null } }).data.hostId
    expect(hostId).toBe(bob.playerId)
  })

  it('transfers host authority when the host disconnects without sending leave_room', () => {
    vi.useFakeTimers()
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    const bob = joinPlayer(server, room, 'bob', 'Bob')

    room.removeConnection(alice.connection.id)
    server.onClose(alice.connection)

    expect(lastMessage(bob.connection, 'private_session')?.isHost).toBe(false)
    vi.advanceTimersByTime(HOST_DISCONNECT_GRACE_MS + 1)
    expect(lastMessage(bob.connection, 'private_session')?.isHost).toBe(true)
    send(server, bob.connection, { type: 'set_auto_start', enabled: true })
    expect(lastMessage(bob.connection, 'action_result')).toBeDefined()

    const hostId = (server as unknown as { data: { hostId: string | null } }).data.hostId
    expect(hostId).toBe(bob.playerId)
  })

  it('restores leadership to the first player who reconnects to an empty room', () => {
    vi.useFakeTimers()
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    room.removeConnection(alice.connection.id)
    server.onClose(alice.connection)

    const runtime = server as unknown as { data: { hostId: string | null } }
    expect(runtime.data.hostId).toBe(alice.playerId)
    vi.advanceTimersByTime(HOST_DISCONNECT_GRACE_MS + 1)
    expect(runtime.data.hostId).toBeNull()

    const reconnect = joinPlayer(server, room, 'alice-reconnect', 'Alice', alice.reconnectToken)
    expect(reconnect.playerId).toBe(alice.playerId)
    expect(lastMessage(reconnect.connection, 'private_session')?.isHost).toBe(true)
    expect(runtime.data.hostId).toBe(alice.playerId)
  })
})

describe('PokerRoom player profiles and stats', () => {
  it('exposes Venmo and room stats while keeping email private', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice', undefined, {
      email: 'ALICE@example.com',
      venmoUsername: 'alicepay',
    })
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob', undefined, {
      email: 'bob@example.com',
      venmoUsername: '@bobpay',
    })
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'start_game' })

    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const actingPlayerId = liveSnapshot?.state.actingPlayerId
    expect(actingPlayerId).toBeTruthy()

    const folder = actingPlayerId === alice.playerId ? alice : bob
    send(server, folder.connection, { type: 'player_action', action: 'fold' })

    const snapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(snapshot?.state.phase).toBe('between_hands')
    expect(JSON.stringify(snapshot?.state)).not.toContain('alice@example.com')
    expect(JSON.stringify(snapshot?.state)).not.toContain('bob@example.com')

    const winner = snapshot?.state.winners?.[0]
    expect(winner).toBeDefined()
    expect(winner?.venmoUsername).toMatch(/^@(alicepay|bobpay)$/)

    const winnerSeat = snapshot?.state.players.find(player => player.id === winner?.playerId)
    const foldedSeat = snapshot?.state.players.find(player => player.id === folder.playerId)

    expect(winnerSeat?.venmoUsername).toBe(winner?.venmoUsername)
    expect(winnerSeat?.stats?.handsPlayed).toBe(1)
    expect(winnerSeat?.stats?.wins).toBe(1)
    expect(winnerSeat?.stats?.totalWon).toBeGreaterThan(0)
    expect(winnerSeat?.stats?.foldRate).toBe(0)

    expect(foldedSeat?.stats?.handsPlayed).toBe(1)
    expect(foldedSeat?.stats?.folds).toBe(1)
    expect(foldedSeat?.stats?.wins).toBe(0)
    expect(foldedSeat?.stats?.foldRate).toBe(1)

    const lobbyWinner = snapshot?.state.lobbyPlayers.find(player => player.id === winner?.playerId)
    expect(lobbyWinner?.venmoUsername).toBe(winner?.venmoUsername)
    expect(lobbyWinner?.stats?.wins).toBe(1)
  })

  it('tracks normal win totals without exposing or storing a two-hand streak counter', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice', undefined, {
      email: 'alice@example.com',
      venmoUsername: '@alicepay',
    })
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob', undefined, {
      email: 'bob@example.com',
      venmoUsername: '@bobpay',
    })
    seatPlayer(server, bob.connection, 1)

    const internals = server as unknown as {
      data: {
        statsByUsername: Record<string, Record<string, unknown>>
        gameState: {
          phase: 'between_hands'
          handNumber: number
          players: Array<{ id: string; holeCards: unknown[] }>
          winners?: Array<{ playerId: string; amount: number }>
        }
      }
      recordHandsPlayedForCurrentHand: () => void
      recordCompletedHandStats: () => void
      recordFold: (playerId: string) => void
      buildSnapshotFor: (connId: string) => Extract<S2CMessage, { type: 'room_snapshot' }>
    }

    const completeHand = (handNumber: number, winnerId: string) => {
      internals.data.gameState.phase = 'between_hands'
      internals.data.gameState.handNumber = handNumber
      for (const player of internals.data.gameState.players) {
        player.holeCards = [
          { rank: 'A', suit: 'spades' },
          { rank: 'K', suit: 'hearts' },
        ]
      }
      internals.data.gameState.winners = [{ playerId: winnerId, amount: 120 }]
      internals.recordHandsPlayedForCurrentHand()
      internals.recordCompletedHandStats()
    }

    completeHand(1, alice.playerId)
    completeHand(2, alice.playerId)

    let snapshot = internals.buildSnapshotFor(alice.connection.id)
    let aliceSeat = snapshot.state.players.find(player => player.id === alice.playerId)
    let bobSeat = snapshot.state.players.find(player => player.id === bob.playerId)

    expect(aliceSeat?.stats?.handsPlayed).toBe(2)
    expect(aliceSeat?.stats?.wins).toBe(2)
    expect(aliceSeat?.stats).not.toHaveProperty('currentWinStreak')
    expect(bobSeat?.stats).not.toHaveProperty('currentWinStreak')
    expect(internals.data.statsByUsername.alice).not.toHaveProperty('currentWinStreak')

    internals.recordFold(alice.playerId)
    snapshot = internals.buildSnapshotFor(alice.connection.id)
    aliceSeat = snapshot.state.players.find(player => player.id === alice.playerId)
    expect(aliceSeat?.stats).not.toHaveProperty('currentWinStreak')

    completeHand(3, alice.playerId)
    completeHand(4, alice.playerId)
    completeHand(5, bob.playerId)

    snapshot = internals.buildSnapshotFor(alice.connection.id)
    aliceSeat = snapshot.state.players.find(player => player.id === alice.playerId)
    bobSeat = snapshot.state.players.find(player => player.id === bob.playerId)

    expect(aliceSeat?.stats?.wins).toBe(4)
    expect(bobSeat?.stats?.wins).toBe(1)
    expect(aliceSeat?.stats).not.toHaveProperty('currentWinStreak')
    expect(bobSeat?.stats).not.toHaveProperty('currentWinStreak')
  })

  it('tracks bot wins without storing streak companion state', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Host')
    seatPlayer(server, host.connection, 0)
    send(server, host.connection, { type: 'add_bots', count: 1 })

    const internals = server as unknown as {
      data: {
        statsByUsername: Record<string, Record<string, unknown>>
        gameState: {
          phase: 'between_hands'
          handNumber: number
          players: Array<{ id: string; isBot?: boolean; holeCards: unknown[] }>
          winners?: Array<{ playerId: string; amount: number }>
        }
      }
      recordHandsPlayedForCurrentHand: () => void
      recordCompletedHandStats: () => void
      buildSnapshotFor: (connId: string) => Extract<S2CMessage, { type: 'room_snapshot' }>
    }
    const bot = internals.data.gameState.players.find(player => player.isBot)
    expect(bot).toBeDefined()

    const completeBotWin = (handNumber: number) => {
      internals.data.gameState.phase = 'between_hands'
      internals.data.gameState.handNumber = handNumber
      for (const player of internals.data.gameState.players) {
        player.holeCards = [
          { rank: 'A', suit: 'spades' },
          { rank: 'Q', suit: 'hearts' },
        ]
      }
      internals.data.gameState.winners = [{ playerId: bot!.id, amount: 80 }]
      internals.recordHandsPlayedForCurrentHand()
      internals.recordCompletedHandStats()
    }

    completeBotWin(1)
    completeBotWin(2)

    const snapshot = internals.buildSnapshotFor(host.connection.id)
    const botSeat = snapshot.state.players.find(player => player.id === bot!.id)

    expect(botSeat?.isBot).toBe(true)
    expect(botSeat?.stats?.handsPlayed).toBe(2)
    expect(botSeat?.stats?.wins).toBe(2)
    expect(botSeat?.stats).not.toHaveProperty('currentWinStreak')
    expect(internals.data.statsByUsername[`bot:${bot!.id}`]).not.toHaveProperty('currentWinStreak')
  })
})

describe('PokerRoom timer handling', () => {
  it('keeps the original action deadline across a reconnect and clears it after the hand ends', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice-1', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob-1', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'start_game' })

    const snapshot = lastMessage(alice.connection, 'room_snapshot')
    const actingPlayerId = snapshot?.state.actingPlayerId
    expect(actingPlayerId).toBeTruthy()

    const acting = actingPlayerId === alice.playerId ? alice : bob
    const waiting = actingPlayerId === alice.playerId ? bob : alice

    vi.advanceTimersByTime(3_000)
    room.removeConnection((acting.connection as unknown as MockConnection).id)
    server.onClose(acting.connection)

    vi.advanceTimersByTime(3_000)
    const reconnect = joinPlayer(server, room, 'reconnect', actingPlayerId === alice.playerId ? 'Alice' : 'Bob', acting.reconnectToken)
    expect(reconnect.playerId).toBe(acting.playerId)

    // Reconnecting does not buy a fresh clock: the fold lands on the original deadline (plus the network grace).
    vi.advanceTimersByTime(AUTO_FOLD_DELAY - 6_000 - 1)

    const midHandSnapshot = lastMessage(reconnect.connection, 'room_snapshot') ?? lastMessage(waiting.connection, 'room_snapshot')
    expect(midHandSnapshot?.state.phase).toBe('in_hand')

    vi.advanceTimersByTime(AUTO_FOLD_GRACE_MS + 2)

    const endedSnapshot = lastMessage(reconnect.connection, 'room_snapshot') ?? lastMessage(waiting.connection, 'room_snapshot')
    expect(endedSnapshot?.state.phase).toBe('between_hands')

    const roomState = server as unknown as {
      autoFoldTimeout: ReturnType<typeof setTimeout> | null
      data: { gameState: { actionTimerStart: number | null } }
    }

    expect(roomState.autoFoldTimeout).toBeNull()
    expect(roomState.data.gameState.actionTimerStart).toBeNull()
  })

  it('folds and detaches a removed acting player without leaving a reconnect path behind', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 1)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 2)

    const carol = joinPlayer(server, room, 'carol', 'Carol')
    seatPlayer(server, carol.connection, 3)

    const dave = joinPlayer(server, room, 'dave', 'Dave')
    seatPlayer(server, dave.connection, 0)

    send(server, alice.connection, { type: 'start_game' })

    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(liveSnapshot?.state.actingPlayerId).toBe(dave.playerId)

    send(server, alice.connection, { type: 'remove_player', targetId: dave.playerId })

    const updatedSnapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(updatedSnapshot?.state.actingPlayerId).not.toBe(dave.playerId)

    const daveSeat = updatedSnapshot?.state.players.find(player => player.id === dave.playerId)
    expect(daveSeat?.status).toBe('folded')
    expect(daveSeat?.isConnected).toBe(false)

    const roomState = server as unknown as {
      autoFoldTimeout: ReturnType<typeof setTimeout> | null
      data: {
        reconnectTokens: Record<string, string>
      }
    }

    expect(roomState.data.reconnectTokens[dave.playerId]).toBeUndefined()
    expect(roomState.autoFoldTimeout).not.toBeNull()
  })

  it('marks a removed in-hand player as a spectator in lobby state', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    const carol = joinPlayer(server, room, 'carol', 'Carol')
    seatPlayer(server, carol.connection, 2)

    send(server, alice.connection, { type: 'start_game' })

    send(server, alice.connection, { type: 'remove_player', targetId: carol.playerId })

    const snapshot = lastMessage(alice.connection, 'room_snapshot')
    const lobbyCarol = snapshot?.state.lobbyPlayers.find(player => player.id === carol.playerId)

    expect(lobbyCarol?.isSpectator).toBe(true)
    expect(lobbyCarol?.status).toBe('spectating')
  })

  it('allows hosts to change chips and move players to spectator mode during a live hand', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    send(server, host.connection, { type: 'start_game' })

    send(server, host.connection, { type: 'adjust_player_stack', targetId: guest.playerId, amount: 175 })
    expect(lastMessage(host.connection, 'action_result')).toBeDefined()

    let snapshot = lastMessage(host.connection, 'room_snapshot')
    const guestAfterChips = snapshot?.state.players.find(player => player.id === guest.playerId)
    expect(guestAfterChips?.stack).toBeGreaterThan(900)

    send(server, host.connection, { type: 'set_player_spectator', targetId: guest.playerId, spectator: true })
    expect(lastMessage(host.connection, 'action_result')).toBeDefined()

    snapshot = lastMessage(host.connection, 'room_snapshot')
    const lobbyGuest = snapshot?.state.lobbyPlayers.find(player => player.id === guest.playerId)
    expect(lobbyGuest?.isSpectator).toBe(true)
  })

  it('shows live hands to a player once they move into spectator mode', () => {
    const { room, server } = createHarness()

    // Three-handed so the guest folding onto the rail leaves a live hand
    // (heads-up, their fold would end it on the spot).
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 1)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 0)

    const third = joinPlayer(server, room, 'third', 'Cara')
    seatPlayer(server, third.connection, 2)

    send(server, host.connection, { type: 'start_game' })
    send(server, host.connection, { type: 'set_player_spectator', targetId: guest.playerId, spectator: true })

    const spectatorSnapshot = lastMessage(guest.connection, 'room_snapshot')
    const hostSeatForSpectator = spectatorSnapshot?.state.players.find(player => player.id === host.playerId)
    const guestSeatForSpectator = spectatorSnapshot?.state.players.find(player => player.id === guest.playerId)

    // Spectators watch with every live hand and the odds visible.
    expect(spectatorSnapshot?.state.phase).toBe('in_hand')
    expect(spectatorSnapshot?.state.handOdds?.mode).toBe('spectator')
    expect(hostSeatForSpectator?.holeCards).toHaveLength(2)
    expect(hostSeatForSpectator?.equityPercent).toEqual(expect.any(Number))
    expect(guestSeatForSpectator?.status).toBe('folded')
    expect(guestSeatForSpectator?.holeCards).toHaveLength(2)
    expect(guestSeatForSpectator?.equityPercent).toBeUndefined()

    const hostSnapshot = lastMessage(host.connection, 'room_snapshot')
    const guestSeatForHost = hostSnapshot?.state.players.find(player => player.id === guest.playerId)
    expect(guestSeatForHost?.holeCards).toBeUndefined()
    expect(guestSeatForHost?.equityPercent).toBeUndefined()
  })

  it('keeps live opponents private after a seated player folds', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    const third = joinPlayer(server, room, 'third', 'Carol')
    seatPlayer(server, third.connection, 2)

    const players = [host, guest, third]
    send(server, host.connection, { type: 'start_game' })

    const liveSnapshot = lastMessage(host.connection, 'room_snapshot')
    const folder = players.find(player => player.playerId === liveSnapshot?.state.actingPlayerId)!
    send(server, folder.connection, { type: 'player_action', action: 'fold' })

    const foldedSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(foldedSnapshot?.state.phase).toBe('in_hand')
    expect(foldedSnapshot?.state.players.find(player => player.id === folder.playerId)?.holeCards)
      .toHaveLength(2)
    expect(
      foldedSnapshot?.state.players
        .filter(player => player.id !== folder.playerId)
        .every(player => player.holeCards === undefined)
    ).toBe(true)
    expect(foldedSnapshot?.state.players.every(player => player.showCards === 'none')).toBe(true)

    const activeOpponentId = foldedSnapshot?.state.players.find(player => player.status === 'active')?.id
    const activeOpponent = players.find(player => player.playerId === activeOpponentId)!
    const activeSnapshot = lastMessage(activeOpponent.connection, 'room_snapshot')
    expect(activeSnapshot?.state.players.find(player => player.id === activeOpponent.playerId)?.holeCards)
      .toHaveLength(2)
    expect(
      activeSnapshot?.state.players
        .filter(player => player.id !== activeOpponent.playerId)
        .every(player => player.holeCards === undefined)
    ).toBe(true)

    const nextActor = players.find(
      player => player.playerId === foldedSnapshot?.state.actingPlayerId
    )!
    send(server, nextActor.connection, { type: 'player_action', action: 'fold' })
    expect(lastMessage(host.connection, 'room_snapshot')?.state.phase).toBe('between_hands')

    send(server, host.connection, { type: 'start_game' })

    const nextHandFolderSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(nextHandFolderSnapshot?.state.phase).toBe('in_hand')
    expect(
      nextHandFolderSnapshot?.state.players.find(player => player.id === folder.playerId)?.status
    ).toBe('active')
    expect(
      nextHandFolderSnapshot?.state.players.find(player => player.id === folder.playerId)?.holeCards
    ).toHaveLength(2)
    expect(
      nextHandFolderSnapshot?.state.players
        .filter(player => player.id !== folder.playerId)
        .every(player => player.holeCards === undefined)
    ).toBe(true)
  })

  it('shows live cards and odds to spectators but not to players', { timeout: 30_000 }, () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    const rail = joinPlayer(server, room, 'rail', 'Charlie')
    send(server, host.connection, { type: 'set_player_spectator', targetId: rail.playerId, spectator: true })

    send(server, host.connection, { type: 'start_game' })

    const spectatorSnapshot = lastMessage(rail.connection, 'room_snapshot')
    const hostSeatForRail = spectatorSnapshot?.state.players.find(player => player.id === host.playerId)
    const guestSeatForRail = spectatorSnapshot?.state.players.find(player => player.id === guest.playerId)

    expect(spectatorSnapshot?.state.phase).toBe('in_hand')
    expect(spectatorSnapshot?.state.handOdds?.mode).toBe('spectator')
    expect(hostSeatForRail?.holeCards).toHaveLength(2)
    expect(guestSeatForRail?.holeCards).toHaveLength(2)
    expect(hostSeatForRail?.equityPercent).toEqual(expect.any(Number))
    expect(guestSeatForRail?.equityPercent).toEqual(expect.any(Number))

    const hostSnapshot = lastMessage(host.connection, 'room_snapshot')
    const guestSeatForHost = hostSnapshot?.state.players.find(player => player.id === guest.playerId)

    expect(guestSeatForHost?.holeCards).toBeUndefined()
    expect(guestSeatForHost?.equityPercent).toBeUndefined()
  })

  it('keeps fold-ended hands hidden from spectators until a player chooses to show', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    const rail = joinPlayer(server, room, 'rail', 'Charlie')
    send(server, host.connection, { type: 'set_player_spectator', targetId: rail.playerId, spectator: true })

    send(server, host.connection, { type: 'start_game' })
    const liveSnapshot = lastMessage(host.connection, 'room_snapshot')
    const folder = liveSnapshot?.state.actingPlayerId === host.playerId ? host : guest

    send(server, folder.connection, { type: 'player_action', action: 'fold' })

    const hiddenSnapshot = lastMessage(rail.connection, 'room_snapshot')
    expect(hiddenSnapshot?.state.phase).toBe('between_hands')
    expect(hiddenSnapshot?.state.round).not.toBe('showdown')
    expect(hiddenSnapshot?.state.players.every(player => player.holeCards === undefined)).toBe(true)
    expect(hiddenSnapshot?.state.players.every(player => player.showCards === 'none')).toBe(true)

    send(server, folder.connection, { type: 'set_show_cards', mode: 'both' })

    const shownSnapshot = lastMessage(rail.connection, 'room_snapshot')
    const shownFolder = shownSnapshot?.state.players.find(player => player.id === folder.playerId)
    const hiddenOpponent = shownSnapshot?.state.players.find(player => player.id !== folder.playerId)

    expect(shownFolder?.holeCards).toHaveLength(2)
    expect(shownFolder?.showCards).toBe('both')
    expect(hiddenOpponent?.holeCards).toBeUndefined()
    expect(hiddenOpponent?.showCards).toBe('none')
  })

  it('automatically turns a full-table entrant into a spectator who sees live hands', () => {
    const { room, server } = createHarness()
    const seated = Array.from({ length: 8 }, (_, index) => {
      const player = joinPlayer(server, room, `seat-${index}`, `Player ${index + 1}`)
      seatPlayer(server, player.connection, index)
      return player
    })

    send(server, seated[0]!.connection, { type: 'start_game' })

    const watcher = joinPlayer(server, room, 'watcher', 'Watcher')
    seatPlayer(server, watcher.connection)

    expect(lastMessage(watcher.connection, 'action_result')?.message)
      .toBe('Table is full. You are watching until a seat opens.')

    const snapshot = lastMessage(watcher.connection, 'room_snapshot')
    const lobbyWatcher = snapshot?.state.lobbyPlayers.find(player => player.id === watcher.playerId)
    expect(lobbyWatcher?.isSpectator).toBe(true)
    expect(lobbyWatcher?.stack).toBe(1_000)
    expect(snapshot?.state.players).toHaveLength(8)
    expect(snapshot?.state.phase).toBe('in_hand')
    expect(snapshot?.state.handOdds?.mode).toBe('spectator')
    expect(snapshot?.state.players.every(player => player.holeCards?.length === 2)).toBe(true)
  })

  it('seats a spectating bot immediately when the Players setting requests it', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)
    send(server, host.connection, { type: 'add_bots', count: 1 })

    const addedSnapshot = lastMessage(host.connection, 'room_snapshot')
    const bot = addedSnapshot?.state.lobbyPlayers.find(player => player.isBot)
    expect(bot).toBeDefined()

    send(server, host.connection, {
      type: 'set_player_spectator',
      targetId: bot!.id,
      spectator: true,
    })
    expect(lastMessage(host.connection, 'room_snapshot')?.state.players.some(player => player.id === bot!.id))
      .toBe(false)

    send(server, host.connection, {
      type: 'set_player_spectator',
      targetId: bot!.id,
      spectator: false,
    })

    expect(lastMessage(host.connection, 'action_result')?.message).toBe(`Seated ${bot!.nickname}.`)
    const reseated = lastMessage(host.connection, 'room_snapshot')?.state.players.find(player => player.id === bot!.id)
    expect(reseated?.isBot).toBe(true)
    expect(reseated?.status).toBe('waiting')
    expect(reseated?.stack).toBe(1_000)
  })

  it('lets zero-chip showdown losers reveal before moving them to the rail for the next hand', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const loser = joinPlayer(server, room, 'loser', 'Bob')
    seatPlayer(server, loser.connection, 1)

    const third = joinPlayer(server, room, 'third', 'Carol')
    seatPlayer(server, third.connection, 2)

    send(server, host.connection, { type: 'start_game' })

    const internals = server as unknown as {
      data: {
        gameState: {
          phase: 'between_hands' | 'in_hand' | 'waiting'
          round: string | null
          players: Array<{ id: string; stack: number; status: string }>
          winners?: Array<{ playerId: string; amount: number }>
        }
      }
      broadcastState: () => void
    }

    const winnerSeat = internals.data.gameState.players.find(player => player.id === host.playerId)!
    const loserSeat = internals.data.gameState.players.find(player => player.id === loser.playerId)!
    winnerSeat.stack = 1800
    loserSeat.stack = 0
    loserSeat.status = 'all_in'
    internals.data.gameState.phase = 'between_hands'
    internals.data.gameState.round = null
    internals.data.gameState.winners = [{ playerId: host.playerId, amount: 1800 }]

    internals.broadcastState()

    const revealSnapshot = lastMessage(host.connection, 'room_snapshot')
    const lobbyLoserDuringReveal = revealSnapshot?.state.lobbyPlayers.find(player => player.id === loser.playerId)

    expect(revealSnapshot?.state.players.some(player => player.id === loser.playerId)).toBe(true)
    expect(lobbyLoserDuringReveal?.isSpectator).toBe(false)

    send(server, loser.connection, { type: 'set_show_cards', mode: 'both' })
    const shownSnapshot = lastMessage(host.connection, 'room_snapshot')
    const shownLoser = shownSnapshot?.state.players.find(player => player.id === loser.playerId)
    expect(shownLoser?.showCards).toBe('both')
    expect(shownLoser?.holeCards).toHaveLength(2)

    send(server, host.connection, { type: 'start_game' })

    const nextHandSnapshot = lastMessage(host.connection, 'room_snapshot')
    const lobbyLoser = nextHandSnapshot?.state.lobbyPlayers.find(player => player.id === loser.playerId)
    expect(nextHandSnapshot?.state.phase).toBe('in_hand')
    expect(nextHandSnapshot?.state.players.some(player => player.id === loser.playerId)).toBe(false)
    expect(lobbyLoser?.isSpectator).toBe(true)
    expect(lobbyLoser?.status).toBe('spectating')
    expect(lobbyLoser?.stack).toBe(0)
  })

  it('shows live hands to busted spectators on the rail', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const busted = joinPlayer(server, room, 'busted', 'Bob')
    seatPlayer(server, busted.connection, 1)

    const third = joinPlayer(server, room, 'third', 'Carol')
    seatPlayer(server, third.connection, 2)

    send(server, host.connection, { type: 'start_game' })

    const internals = server as unknown as {
      data: {
        gameState: {
          phase: 'between_hands' | 'in_hand' | 'waiting'
          round: string | null
          players: Array<{ id: string; stack: number; status: string }>
          winners?: Array<{ playerId: string; amount: number }>
        }
      }
      broadcastState: () => void
    }

    const bustedSeat = internals.data.gameState.players.find(player => player.id === busted.playerId)!
    bustedSeat.stack = 0
    bustedSeat.status = 'all_in'
    internals.data.gameState.phase = 'between_hands'
    internals.data.gameState.round = null
    internals.data.gameState.winners = [{ playerId: host.playerId, amount: 120 }]
    internals.broadcastState()

    send(server, host.connection, { type: 'start_game' })

    const railSnapshot = lastMessage(busted.connection, 'room_snapshot')
    const hostSeatForRail = railSnapshot?.state.players.find(player => player.id === host.playerId)
    const thirdSeatForRail = railSnapshot?.state.players.find(player => player.id === third.playerId)

    expect(railSnapshot?.state.phase).toBe('in_hand')
    expect(railSnapshot?.state.players.some(player => player.id === busted.playerId)).toBe(false)
    expect(railSnapshot?.state.handOdds?.mode).toBe('spectator')
    expect(hostSeatForRail?.holeCards).toHaveLength(2)
    expect(thirdSeatForRail?.holeCards).toHaveLength(2)
    expect(hostSeatForRail?.equityPercent).toEqual(expect.any(Number))

    // Players still in the hand never see opponents' cards.
    const hostSnapshot = lastMessage(host.connection, 'room_snapshot')
    expect(hostSnapshot?.state.players.find(player => player.id === third.playerId)?.holeCards).toBeUndefined()
  })

  it('requires chips before a busted spectator can seat themselves again', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const busted = joinPlayer(server, room, 'busted', 'Bob')
    seatPlayer(server, busted.connection, 1)

    const third = joinPlayer(server, room, 'third', 'Carol')
    seatPlayer(server, third.connection, 2)

    send(server, host.connection, { type: 'start_game' })

    const internals = server as unknown as {
      data: {
        gameState: {
          phase: 'between_hands' | 'in_hand' | 'waiting'
          round: string | null
          players: Array<{ id: string; stack: number; status: string }>
          winners?: Array<{ playerId: string; amount: number }>
        }
      }
      broadcastState: () => void
    }

    const bustedSeat = internals.data.gameState.players.find(player => player.id === busted.playerId)!
    bustedSeat.stack = 0
    bustedSeat.status = 'all_in'
    internals.data.gameState.phase = 'between_hands'
    internals.data.gameState.round = null
    internals.data.gameState.winners = [{ playerId: host.playerId, amount: 120 }]
    internals.broadcastState()

    send(server, host.connection, { type: 'start_game' })

    send(server, busted.connection, { type: 'seat_me' })
    expect(lastMessage(busted.connection, 'action_failed')?.message).toContain('chips')

    send(server, host.connection, { type: 'adjust_player_stack', targetId: busted.playerId, amount: 500 })
    send(server, busted.connection, { type: 'seat_me' })

    const snapshot = lastMessage(busted.connection, 'room_snapshot')
    const reseated = snapshot?.state.players.find(player => player.id === busted.playerId)

    expect(reseated?.stack).toBe(500)
    expect(reseated?.status).toBe('waiting')
    expect(snapshot?.state.lobbyPlayers.find(player => player.id === busted.playerId)?.isSpectator).toBe(false)
    expect(snapshot?.state.players.some(player => player.id === third.playerId)).toBe(true)
  })

  it('moves a seated player to spectator mode when the host removes their last chips between hands', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    send(server, host.connection, { type: 'adjust_player_stack', targetId: guest.playerId, amount: -1000 })

    const snapshot = lastMessage(host.connection, 'room_snapshot')
    const lobbyGuest = snapshot?.state.lobbyPlayers.find(player => player.id === guest.playerId)

    expect(snapshot?.state.players.some(player => player.id === guest.playerId)).toBe(false)
    expect(lobbyGuest?.isSpectator).toBe(true)
    expect(lobbyGuest?.status).toBe('spectating')
    expect(lobbyGuest?.stack).toBe(0)
  })
})

describe('PokerRoom auto-start lifecycle', () => {
  it('waits for the creator to start the first hand after another player joins', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    vi.advanceTimersByTime(AUTO_START_DELAY + 10)

    const waitingSnapshot = lastMessage(host.connection, 'room_snapshot')
    expect(waitingSnapshot?.state.phase).toBe('waiting')
    expect(waitingSnapshot?.state.handNumber).toBe(0)
    expect(
      (server as unknown as { autoStartTimeout: ReturnType<typeof setTimeout> | null }).autoStartTimeout
    ).toBeNull()

    send(server, host.connection, { type: 'start_game' })

    const startedSnapshot = lastMessage(host.connection, 'room_snapshot')
    expect(startedSnapshot?.state.phase).toBe('in_hand')
    expect(startedSnapshot?.state.handNumber).toBe(1)
  })

  it('preserves leadership when a disconnected host returns within the grace period', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    send(server, host.connection, { type: 'set_auto_start', enabled: true })
    expect(lastMessage(host.connection, 'action_result')).toBeDefined()

    const runtime = server as unknown as {
      data: { gameState: { phase: string; handNumber: number }; autoStartEnabled: boolean }
    }
    runtime.data.gameState.phase = 'between_hands'
    runtime.data.gameState.handNumber = 1

    room.removeConnection(host.connection.id)
    server.onClose(host.connection)

    expect(lastMessage(guest.connection, 'private_session')?.isHost).toBe(false)
    vi.advanceTimersByTime(AUTO_START_DELAY + 10)
    const transferredSnapshot = lastMessage(guest.connection, 'room_snapshot')
    expect(transferredSnapshot?.state.phase).toBe('between_hands')

    const hostReconnect = joinPlayer(server, room, 'host-reconnect', 'Alice', host.reconnectToken)
    expect(hostReconnect.playerId).toBe(host.playerId)
    expect(lastMessage(hostReconnect.connection, 'private_session')?.isHost).toBe(true)

    vi.advanceTimersByTime(AUTO_START_DELAY + 10)
    expect(lastMessage(hostReconnect.connection, 'room_snapshot')?.state.phase).toBe('in_hand')
  })

  it('does not auto-start with fewer than 2 eligible active players', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    send(server, host.connection, { type: 'set_auto_start', enabled: true })
    expect(lastMessage(host.connection, 'action_result')).toBeDefined()

    ;(server as unknown as {
      data: {
        gameState: {
          phase: 'between_hands' | 'waiting'
          handNumber: number
          players: Array<{ id: string; stack: number; status: string }>
        }
      }
    }).data.gameState.phase = 'between_hands'
    ;(server as unknown as { data: { gameState: { handNumber: number } } }).data.gameState.handNumber = 1
    send(server, host.connection, { type: 'set_auto_start', enabled: true })
    expect(lastMessage(host.connection, 'action_result')).toBeDefined()

    vi.advanceTimersByTime(AUTO_START_DELAY + 10)
    expect(
      (server as unknown as { data: { gameState: { phase: string } } }).data.gameState.phase
    ).toBe('between_hands')
    expect(
      (server as unknown as { autoStartTimeout: ReturnType<typeof setTimeout> | null }).autoStartTimeout
    ).toBeNull()

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    vi.advanceTimersByTime(AUTO_START_DELAY + 10)
    expect(
      (server as unknown as { data: { gameState: { phase: string } } }).data.gameState.phase
    ).toBe('in_hand')
  })

  it('cleans action timer after an auto-started hand ends', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    ;(server as unknown as {
      data: { gameState: { phase: 'between_hands' | 'waiting'; handNumber: number } }
    }).data.gameState.phase = 'between_hands'
    ;(server as unknown as { data: { gameState: { handNumber: number } } }).data.gameState.handNumber = 1

    send(server, host.connection, { type: 'set_auto_start', enabled: true })
    vi.advanceTimersByTime(AUTO_START_DELAY + 10)

    const inHand = lastMessage(host.connection, 'room_snapshot')
    expect(inHand?.state.phase).toBe('in_hand')
    expect(inHand?.state.actionTimerStart).toBeTruthy()
    const roomRuntime = server as unknown as {
      autoFoldTimeout: ReturnType<typeof setTimeout> | null
      data: { gameState: { actionTimerStart: number | null } }
    }
    expect(roomRuntime.autoFoldTimeout).not.toBeNull()

    vi.advanceTimersByTime(AUTO_FOLD_DELAY + AUTO_FOLD_GRACE_MS + 10)

    const ended = lastMessage(host.connection, 'room_snapshot')
    expect(ended?.state.phase).toBe('between_hands')
    expect(roomRuntime.autoFoldTimeout).toBeNull()
    expect(roomRuntime.data.gameState.actionTimerStart).toBeNull()
  })
})

describe('PokerRoom protocol safety and host-only enforcement', () => {
  it('lets the host add local bots for testing', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    send(server, host.connection, { type: 'add_bots', count: 2 })

    const snapshot = lastMessage(host.connection, 'room_snapshot')
    expect(snapshot?.state.players).toHaveLength(3)
    expect(snapshot?.state.players.filter(player => player.isBot)).toHaveLength(2)
    expect(lastMessage(host.connection, 'action_result')?.message).toContain('Added 2 bots')
  })

  it('auto-acts when a bot has the turn', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    send(server, host.connection, { type: 'add_bots', count: 1 })
    const state = (server as unknown as {
      data: {
        gameState: {
          phase: 'waiting' | 'in_hand'
          actingPlayerId: string | null
          players: Array<{ id: string; isBot?: boolean }>
        }
      }
      syncActionTimer: (resetCurrentTimer?: boolean) => void
    }).data.gameState

    const bot = state.players.find(player => player.isBot)
    expect(bot).toBeDefined()

    send(server, host.connection, { type: 'start_game' })

    state.actingPlayerId = bot?.id ?? null
    ;(server as unknown as { syncActionTimer: (resetCurrentTimer?: boolean) => void }).syncActionTimer(true)

    vi.advanceTimersByTime(BOT_ACTION_DELAY + BOT_STREET_OPEN_EXTRA_MS + 50)

    const snapshot = lastMessage(host.connection, 'room_snapshot')
    expect(snapshot?.state.actingPlayerId).not.toBe(bot?.id)
  })

  it('gives the table time to see a new street before a bot opens it, and never paces bots like a clock', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)
    send(server, host.connection, { type: 'add_bots', count: 1 })
    send(server, host.connection, { type: 'start_game' })
    const internals = server as unknown as {
      data: { gameState: { actingPlayerId: string | null; players: Array<{ id: string; isBot?: boolean; hasActedThisRound: boolean }> } }
      syncActionTimer: (resetCurrentTimer?: boolean) => void
      clearBotAction: () => void
    }
    const bot = internals.data.gameState.players.find(player => player.isBot)!
    const waitFor = (pace: number, opening: boolean) => {
      server.botPaceRandom = () => pace
      internals.clearBotAction()
      internals.data.gameState.actingPlayerId = bot.id
      internals.data.gameState.players.forEach(player => { player.hasActedThisRound = !opening && player.id !== bot.id })
      const timers = vi.spyOn(globalThis, 'setTimeout')
      internals.syncActionTimer(true)
      const longest = Math.max(...timers.mock.calls.map(call => Number(call[1] ?? 0)).filter(ms => ms < 5000))
      timers.mockRestore()
      return longest
    }
    expect(waitFor(0, true)).toBe(BOT_ACTION_DELAY + BOT_STREET_OPEN_EXTRA_MS)
    expect(waitFor(0, false)).toBe(BOT_ACTION_DELAY)
    expect(waitFor(1, false)).toBe(BOT_ACTION_DELAY - BOT_ACTION_VARIATION_MS)
  })

  it('rejects malformed set_auto_start payloads safely', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const nonHost = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, nonHost.connection, 1)

    sendRaw(server, nonHost.connection, '{\"type\":\"set_auto_start\",\"enabled\":\"yes\"}')
    expect(lastMessage(nonHost.connection, 'error')?.message).toBe('Invalid message format')
    expect(lastMessage(nonHost.connection, 'action_failed')).toBeUndefined()
  })

  it('rejects malformed chat payloads without corrupting social snapshots', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const nonHost = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, nonHost.connection, 1)

    send(server, host.connection, { type: 'table_chat', message: 'Ready' })
    const beforeReconnect = lastMessage(host.connection, 'social_snapshot')
    expect(beforeReconnect?.social.chatLog[0]?.message).toBe('Ready')

    sendRaw(server, host.connection, '{\"type\":\"table_chat\",\"message\":{}}')
    expect(lastMessage(host.connection, 'error')?.message).toBe('Invalid message format')

    ;(server as unknown as { data: { gameState: { phase: 'between_hands' } } }).data.gameState.phase = 'between_hands'
    room.removeConnection(host.connection.id)
    server.onClose(host.connection)

    const reconnect = joinPlayer(server, room, 'host-reconnect', 'Alice', host.reconnectToken)
    const socialAfterReconnect = lastMessage(reconnect.connection, 'social_snapshot')
    expect(Array.isArray(socialAfterReconnect?.social.active)).toBe(true)
    expect(Array.isArray(socialAfterReconnect?.social.chatLog)).toBe(true)
    const chatLog = socialAfterReconnect?.social.chatLog
    expect(Array.isArray(chatLog)).toBe(true)
    if (chatLog) {
      expect(chatLog.every(
        entry => typeof entry.id === 'string' &&
          entry.id.length > 0 &&
          typeof entry.playerId === 'string' &&
          typeof entry.nickname === 'string' &&
          typeof entry.message === 'string' &&
          typeof entry.createdAt === 'number'
      )).toBe(true)
    }
  })

  it('keeps bounty metadata in snapshots and clears it when a new hand starts', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    const state = server as unknown as {
      data: {
        gameState: {
          bounty?: {
            active: boolean
            amount: number
            contributors: string[]
            recipientPlayerIds: string[]
            reason: string
          }
          phase: 'between_hands' | 'in_hand'
          players: Array<{ id: string; id2?: string }>
        }
      }
    }
    ;(server as unknown as { data: { gameState: { phase: 'between_hands' | 'waiting' } } }).data.gameState.phase = 'between_hands'
    send(server, host.connection, { type: 'set_auto_start', enabled: true })
    expect(lastMessage(host.connection, 'action_result')).toBeDefined()

    state.data.gameState.bounty = {
      active: true,
      amount: 100,
      contributors: [guest.playerId],
      recipientPlayerIds: [host.playerId],
      reason: 'forced fixture',
    }
    state.data.gameState.phase = 'between_hands'
    ;(server as unknown as { broadcastState: () => void }).broadcastState()

    const preStartHost = lastMessage(host.connection, 'room_snapshot')
    expect(preStartHost?.state.autoStartEnabled).toBe(true)
    expect(preStartHost?.state.bounty?.active).toBe(true)

    send(server, host.connection, { type: 'start_game' })
    const postStartHost = lastMessage(host.connection, 'room_snapshot')
    const postStartGuest = lastMessage(guest.connection, 'room_snapshot')
    expect(Object.prototype.hasOwnProperty.call(postStartHost?.state ?? {}, 'autoStartEnabled')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(postStartGuest?.state ?? {}, 'autoStartEnabled')).toBe(true)
    expect(postStartHost?.state.bounty).toBeUndefined()
    expect(postStartGuest?.state.bounty).toBeUndefined()
  })

  it('does not expose room internals through room snapshots', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    ;(server as unknown as { data: { gameState: { phase: 'between_hands' } } }).data.gameState.phase = 'between_hands'
    send(server, host.connection, { type: 'set_auto_start', enabled: true })
    ;(server as unknown as { broadcastState: () => void }).broadcastState()

    const hostSnapshot = lastMessage(host.connection, 'room_snapshot')?.state as unknown as Record<string, unknown>
    const guestSnapshot = lastMessage(guest.connection, 'room_snapshot')?.state as unknown as Record<string, unknown>

    expect(hostSnapshot?.autoStartEnabled).toBe(true)
    expect(guestSnapshot?.autoStartEnabled).toBe(true)

    expect(Object.prototype.hasOwnProperty.call(hostSnapshot ?? {}, 'reconnectTokens')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(guestSnapshot ?? {}, 'gameState')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(hostSnapshot ?? {}, 'connectionToPlayer')).toBe(false)
  })

  it('rejects every creator-only table control from non-host clients', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const nonHost = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, nonHost.connection, 1)

    send(server, nonHost.connection, { type: 'set_auto_start', enabled: true })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('Only the game creator')

    send(server, nonHost.connection, { type: 'update_table_settings', smallBlind: 25, bigBlind: 50 })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('Only the game creator')

    send(server, nonHost.connection, { type: 'add_bots', count: 1 })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('Only the game creator')

    send(server, nonHost.connection, { type: 'adjust_player_stack', targetId: host.playerId, amount: 125 })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('Only the game creator')

    send(server, nonHost.connection, { type: 'set_player_spectator', targetId: host.playerId, spectator: true })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('Only the game creator')

    send(server, nonHost.connection, { type: 'remove_player', targetId: host.playerId })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('Only the game creator')

    // Rebuys are self-serve now, but never a way to mint chips at a full stack.
    send(server, nonHost.connection, { type: 'rebuy', amount: 500 })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('below the $1,000 buy-in')

    send(server, nonHost.connection, { type: 'start_game' })
    expect(lastMessage(nonHost.connection, 'action_failed')?.message).toContain('Only the game creator')

    const snapshot = lastMessage(nonHost.connection, 'room_snapshot')
    const hostInLobby = snapshot?.state.lobbyPlayers.find(player => player.id === host.playerId)
    expect(snapshot?.state.smallBlind).toBe(10)
    expect(snapshot?.state.bigBlind).toBe(20)
    expect(snapshot?.state.players).toHaveLength(2)
    expect(hostInLobby?.stack).toBe(1_000)
    expect(hostInLobby?.isSpectator).toBe(false)
    expect(snapshot?.state.phase).toBe('waiting')
  })

  it('steady blind schedule steps the blinds up the ladder once 30 minutes have passed, at the end of a hand', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))
    const { room, server } = createHarness()
    // Nobody touches the table for 30 minutes here; keep their open tabs counting as people.
    server.idleSocketStaleMs = 24 * 60 * 60_000
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)
    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    send(server, host.connection, { type: 'update_table_settings', blindSchedule: 'steady' })
    expect(lastMessage(host.connection, 'room_snapshot')?.state).toMatchObject({ blindSchedule: 'steady', smallBlind: 10, bigBlind: 20 })

    send(server, host.connection, { type: 'start_game' })
    vi.advanceTimersByTime(30 * 60_000)
    const hooks = server as unknown as { raiseBlindsIfDue: (now?: number) => void; broadcastState: () => void; data: { gameState: { phase: string } } }
    hooks.data.gameState.phase = 'between_hands'
    hooks.raiseBlindsIfDue()
    hooks.broadcastState()
    const after = lastMessage(host.connection, 'room_snapshot')!.state
    expect(after.smallBlind).toBe(15)
    expect(after.bigBlind).toBe(30)
    // Only once per level.
    hooks.raiseBlindsIfDue(Date.now() + 10 * 60_000)
    hooks.broadcastState()
    expect(lastMessage(host.connection, 'room_snapshot')!.state.smallBlind).toBe(15)
  })

  it('gives extra time to a player facing an all-in', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)
    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)
    send(server, host.connection, { type: 'start_game' })

    const live = lastMessage(host.connection, 'room_snapshot')!.state
    const aliceId = live.players.find(player => player.nickname === 'Alice')!.id
    const [shover, caller] = live.actingPlayerId === aliceId ? [host, guest] : [guest, host]
    expect(live.actionTimerDuration).toBe(AUTO_FOLD_DELAY)
    send(server, shover.connection, { type: 'player_action', action: 'all_in' })

    const facing = lastMessage(caller.connection, 'room_snapshot')!.state
    expect(facing.actionTimerDuration).toBe(AUTO_FOLD_DELAY + 15_000)
    const runtime = server as unknown as { autoFoldDeadline: number | null }
    expect(runtime.autoFoldDeadline).toBe(Date.now() + AUTO_FOLD_DELAY + 15_000)
  })

  it('rejects invalid table-setting ranges and relationships', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    send(server, host.connection, {
      type: 'update_table_settings',
      smallBlind: 100,
      bigBlind: 50,
      startingStack: 200,
      actionTimerDuration: 1_000,
      autoStartDelay: 60_000,
      sevenTwoBountyPercent: 150,
    })

    expect(lastMessage(host.connection, 'action_failed')?.message)
      .toContain('Use valid blinds')
    const snapshot = lastMessage(host.connection, 'room_snapshot')
    expect(snapshot?.state.smallBlind).toBe(10)
    expect(snapshot?.state.bigBlind).toBe(20)
    expect(snapshot?.state.startingStack).toBe(1_000)
    expect(snapshot?.state.actionTimerDuration).toBe(AUTO_FOLD_DELAY)
    expect(snapshot?.state.autoStartDelay).toBe(7_000)
    expect(snapshot?.state.sevenTwoBountyPercent).toBe(2)
  })

  it('queues table-setting changes during a live hand and applies them after it ends', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const nonHost = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, nonHost.connection, 1)

    send(server, host.connection, { type: 'start_game' })
    expect(lastMessage(nonHost.connection, 'room_snapshot')?.state.phase).toBe('in_hand')

    vi.advanceTimersByTime(1_000)

    send(server, host.connection, {
      type: 'update_table_settings',
      smallBlind: 50,
      bigBlind: 100,
      startingStack: 2_000,
      actionTimerDuration: 5_000,
      rabbitHuntingEnabled: false,
    })

    expect(lastMessage(host.connection, 'action_result')?.message)
      .toBe('Settings saved. Changes will apply automatically next hand.')

    const snapshot = lastMessage(nonHost.connection, 'room_snapshot')
    expect(snapshot?.state.phase).toBe('in_hand')
    expect(snapshot?.state.smallBlind).toBe(10)
    expect(snapshot?.state.bigBlind).toBe(20)
    expect(snapshot?.state.startingStack).toBe(1_000)
    expect(snapshot?.state.actionTimerDuration).toBe(AUTO_FOLD_DELAY)
    expect(snapshot?.state.rabbitHuntingEnabled).toBe(true)
    expect(snapshot?.state.pendingTableSettings).toMatchObject({
      smallBlind: 50,
      bigBlind: 100,
      startingStack: 2_000,
      actionTimerDuration: 5_000,
      rabbitHuntingEnabled: false,
    })

    const runtime = server as unknown as {
      autoFoldDeadline: number | null
    }
    expect(snapshot?.state.actionTimerStart).toBe(Date.now() - 1_000)
    expect(runtime.autoFoldDeadline).toBe(Date.now() + AUTO_FOLD_DELAY - 1_000)

    const actingPlayer = snapshot?.state.actingPlayerId === host.playerId ? host : nonHost
    send(server, actingPlayer.connection, { type: 'player_action', action: 'fold' })

    const betweenHands = lastMessage(nonHost.connection, 'room_snapshot')
    expect(betweenHands?.state.phase).toBe('between_hands')
    expect(betweenHands?.state.smallBlind).toBe(50)
    expect(betweenHands?.state.bigBlind).toBe(100)
    expect(betweenHands?.state.startingStack).toBe(2_000)
    expect(betweenHands?.state.actionTimerDuration).toBe(5_000)
    expect(betweenHands?.state.rabbitHuntingEnabled).toBe(false)
    expect(betweenHands?.state.pendingTableSettings).toBeUndefined()
  })
})

describe('PokerRoom social protocol', () => {
  it('broadcasts chat to seated participants and keeps chat log entries', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'table_chat', message: '  Welcome to the table!  ' })

    const aliceSocial = lastMessage(alice.connection, 'social_snapshot')
    const bobSocial = lastMessage(bob.connection, 'social_snapshot')

    const hasBobView = bobSocial?.social.chatLog.some(entry =>
      entry.message === 'Welcome to the table!' &&
      entry.nickname === 'Alice'
    )
    expect(hasBobView).toBe(true)
    expect(aliceSocial?.social.active.some(entry =>
      entry.playerId === alice.playerId &&
      entry.message === 'Welcome to the table!'
    )).toBe(true)
  })

  it('places a targeted message on the recipient seat and retains its target in chat history', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, {
      type: 'table_chat',
      message: 'Nice hand',
      targetId: bob.playerId,
    })

    const social = lastMessage(bob.connection, 'social_snapshot')
    const activeMessage = social?.social.active.find(entry => entry.playerId === alice.playerId)
    expect(activeMessage?.message).toBe('Nice hand')
    expect(activeMessage?.messageTargetPlayerId).toBe(bob.playerId)
    expect(social?.social.chatLog.some(entry => (
      entry.playerId === alice.playerId &&
      entry.targetPlayerId === bob.playerId &&
      entry.message === 'Nice hand'
    ))).toBe(true)
  })

  it('broadcasts live emotes and keeps target metadata for targeted emotes', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'table_emote', emote: '👋' })

    let social = lastMessage(bob.connection, 'social_snapshot')
    const selfEmote = social?.social.active.find(entry =>
      entry.playerId === alice.playerId &&
      entry.emote === '👋'
    )

    expect(selfEmote?.targetPlayerId).toBeUndefined()
    expect(typeof selfEmote?.emoteExpiresAt).toBe('number')

    send(server, alice.connection, { type: 'table_emote', emote: '😂', targetId: bob.playerId })

    social = lastMessage(bob.connection, 'social_snapshot')
    const targetedEmote = social?.social.active.find(entry =>
      entry.playerId === alice.playerId &&
      entry.emote === '😂'
    )

    expect(targetedEmote?.targetPlayerId).toBe(bob.playerId)
    expect(social?.social.chatLog.some(entry =>
      entry.playerId === alice.playerId &&
      entry.message === 'to Bob: 😂'
    )).toBe(true)
  })

  it('surfaces malformed emote payloads through explicit error messaging', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    send(server, alice.connection, { type: 'table_emote', emote: 'unknown_emote' })
    expect(
      lastMessage(alice.connection, 'error')?.message ??
      lastMessage(alice.connection, 'action_failed')?.message
    ).toMatch(/Invalid message format|Unknown emote/)
  })

  it('reveals one hand only after consent and expires permission before the next hand', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)
    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)
    const carol = joinPlayer(server, room, 'carol', 'Carol')
    seatPlayer(server, carol.connection, 2)
    const players = [alice, bob, carol]

    send(server, alice.connection, { type: 'start_game' })
    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const folder = players.find(player => player.playerId === liveSnapshot?.state.actingPlayerId)!
    const [target, privatePlayer] = players.filter(player => player.playerId !== folder.playerId)

    send(server, folder.connection, { type: 'player_action', action: 'fold' })
    send(server, folder.connection, { type: 'request_card_reveal', targetId: target!.playerId })

    const pendingTargetSnapshot = lastMessage(target!.connection, 'room_snapshot')
    expect(pendingTargetSnapshot?.state.cardRevealRequests).toContainEqual(expect.objectContaining({
      requesterId: folder.playerId,
      targetId: target!.playerId,
      status: 'pending',
    }))
    expect(lastMessage(folder.connection, 'action_result')?.message).toBeUndefined()

    send(server, target!.connection, {
      type: 'respond_card_reveal',
      requesterId: folder.playerId,
      allow: true,
    })

    const approvedRequesterSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(approvedRequesterSnapshot?.state.players.find(player => player.id === target!.playerId)?.holeCards)
      .toHaveLength(2)
    expect(approvedRequesterSnapshot?.state.players.find(player => player.id === target!.playerId)?.showCards)
      .toBe('both')
    expect(approvedRequesterSnapshot?.state.players.find(player => player.id === privatePlayer!.playerId)?.holeCards)
      .toBeUndefined()
    expect(lastMessage(target!.connection, 'action_result')?.message).toBeUndefined()

    const unrelatedSnapshot = lastMessage(privatePlayer!.connection, 'room_snapshot')
    expect(unrelatedSnapshot?.state.players.find(player => player.id === target!.playerId)?.holeCards)
      .toBeUndefined()

    const finalActorId = approvedRequesterSnapshot?.state.actingPlayerId
    const finalFolder = players.find(player => player.playerId === finalActorId)!
    send(server, finalFolder.connection, { type: 'player_action', action: 'fold' })

    const endedSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(endedSnapshot?.state.phase).toBe('between_hands')
    expect(endedSnapshot?.state.cardRevealRequests).toContainEqual(expect.objectContaining({
      requesterId: folder.playerId,
      targetId: target!.playerId,
      status: 'approved',
    }))
    expect(endedSnapshot?.state.players.find(player => player.id === target!.playerId)?.holeCards)
      .toHaveLength(2)

    send(server, alice.connection, { type: 'start_game' })
    const nextHandSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(nextHandSnapshot?.state.phase).toBe('in_hand')
    expect(nextHandSnapshot?.state.cardRevealRequests).toEqual([])
    expect(nextHandSnapshot?.state.players.find(player => player.id === target!.playerId)?.holeCards)
      .toBeUndefined()
  })

  it('keeps cards hidden when the owner denies a request', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)
    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)
    const carol = joinPlayer(server, room, 'carol', 'Carol')
    seatPlayer(server, carol.connection, 2)
    const players = [alice, bob, carol]

    send(server, alice.connection, { type: 'start_game' })
    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const folder = players.find(player => player.playerId === liveSnapshot?.state.actingPlayerId)!
    const target = players.find(player => player.playerId !== folder.playerId)!

    send(server, folder.connection, { type: 'player_action', action: 'fold' })
    send(server, folder.connection, { type: 'request_card_reveal', targetId: target.playerId })
    send(server, target.connection, {
      type: 'respond_card_reveal',
      requesterId: folder.playerId,
      allow: false,
    })

    const deniedSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(deniedSnapshot?.state.cardRevealRequests).toContainEqual(expect.objectContaining({
      targetId: target.playerId,
      status: 'denied',
    }))
    expect(deniedSnapshot?.state.players.find(player => player.id === target.playerId)?.holeCards)
      .toBeUndefined()

    send(server, folder.connection, { type: 'request_card_reveal', targetId: target.playerId })
    expect(lastMessage(folder.connection, 'action_failed')?.message).toContain('keep their cards hidden')
  })

  it('lets a heads-up folder request the winning hand during the reveal window', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice-heads-up-request', 'Alice')
    seatPlayer(server, alice.connection, 0)
    const bob = joinPlayer(server, room, 'bob-heads-up-request', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'start_game' })
    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const folder = liveSnapshot?.state.actingPlayerId === alice.playerId ? alice : bob
    const winner = folder.playerId === alice.playerId ? bob : alice

    send(server, folder.connection, { type: 'player_action', action: 'fold' })
    expect(lastMessage(folder.connection, 'room_snapshot')?.state.phase).toBe('between_hands')

    send(server, folder.connection, { type: 'request_card_reveal', targetId: winner.playerId })
    expect(lastMessage(winner.connection, 'room_snapshot')?.state.cardRevealRequests)
      .toContainEqual(expect.objectContaining({
        requesterId: folder.playerId,
        targetId: winner.playerId,
        status: 'pending',
      }))

    send(server, winner.connection, {
      type: 'respond_card_reveal',
      requesterId: folder.playerId,
      allow: true,
    })

    const approvedSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(approvedSnapshot?.state.players.find(player => player.id === winner.playerId)?.holeCards)
      .toHaveLength(2)
  })

  it('immediately shows a bot hand when a folded player requests it', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice-bot-card-request', 'Alice')
    seatPlayer(server, alice.connection, 0)
    send(server, alice.connection, { type: 'add_bots', count: 2 })
    send(server, alice.connection, { type: 'start_game' })

    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const internals = server as unknown as {
      data: { gameState: { actingPlayerId: string | null } }
    }
    internals.data.gameState.actingPlayerId = alice.playerId

    send(server, alice.connection, { type: 'player_action', action: 'fold' })
    const foldedSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const bot = foldedSnapshot?.state.players.find(player => player.isBot)
    expect(bot).toBeDefined()

    send(server, alice.connection, { type: 'request_card_reveal', targetId: bot!.id })

    const shownSnapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(shownSnapshot?.state.cardRevealRequests).toContainEqual(expect.objectContaining({
      requesterId: alice.playerId,
      targetId: bot!.id,
      status: 'approved',
    }))
    expect(shownSnapshot?.state.players.find(player => player.id === bot!.id)?.holeCards)
      .toHaveLength(2)
    expect(lastMessage(alice.connection, 'action_result')?.message).toBeUndefined()
  })

  it('lets a folded player show their cards to the table', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'start_game' })

    const snapshot = lastMessage(alice.connection, 'room_snapshot')
    const actingPlayerId = snapshot?.state.actingPlayerId
    const folder = actingPlayerId === alice.playerId ? alice : bob
    const observer = actingPlayerId === alice.playerId ? bob : alice

    send(server, folder.connection, { type: 'player_action', action: 'fold' })
    send(server, folder.connection, { type: 'set_show_cards', mode: 'both' })

    const observerSnapshot = lastMessage(observer.connection, 'room_snapshot')
    const foldedSeat = observerSnapshot?.state.players.find(player => player.id === folder.playerId)

    expect(foldedSeat?.showCards).toBe('both')
    expect(foldedSeat?.holeCards).toHaveLength(2)
  })

  it('lets a live winner show cards to opponents after the hand is over', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'start_game' })

    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const actingPlayerId = liveSnapshot?.state.actingPlayerId
    const folder = actingPlayerId === alice.playerId ? alice : bob
    const winner = actingPlayerId === alice.playerId ? bob : alice

    send(server, folder.connection, { type: 'player_action', action: 'fold' })

    const endedSnapshot = lastMessage(folder.connection, 'room_snapshot')
    expect(endedSnapshot?.state.phase).toBe('between_hands')

    send(server, winner.connection, { type: 'set_show_cards', mode: 'both' })

    const opponentSnapshot = lastMessage(folder.connection, 'room_snapshot')
    const shownWinnerSeat = opponentSnapshot?.state.players.find(player => player.id === winner.playerId)

    expect(shownWinnerSeat?.status).not.toBe('folded')
    expect(shownWinnerSeat?.showCards).toBe('both')
    expect(shownWinnerSeat?.holeCards).toHaveLength(2)
  })

  it('keeps folded players from showing cards while a multi-way hand is still live', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    const carol = joinPlayer(server, room, 'carol', 'Carol')
    seatPlayer(server, carol.connection, 2)

    send(server, alice.connection, { type: 'start_game' })

    const snapshot = lastMessage(alice.connection, 'room_snapshot')
    const actingPlayerId = snapshot?.state.actingPlayerId
    const players = [alice, bob, carol]
    const folder = players.find(player => player.playerId === actingPlayerId)!
    const observer = players.find(player => player.playerId !== folder.playerId)!

    send(server, folder.connection, { type: 'player_action', action: 'fold' })
    send(server, folder.connection, { type: 'set_show_cards', mode: 'both' })

    expect(lastMessage(folder.connection, 'action_failed')?.message)
      .toContain('after the hand has a winner')

    const observerSnapshot = lastMessage(observer.connection, 'room_snapshot')
    const foldedSeat = observerSnapshot?.state.players.find(player => player.id === folder.playerId)

    expect(observerSnapshot?.state.phase).toBe('in_hand')
    expect(foldedSeat?.status).toBe('folded')
    expect(foldedSeat?.showCards).toBe('none')
    expect(foldedSeat?.holeCards).toBeUndefined()
  })

  it('keeps active players from showing cards mid-hand before they fold', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob', 'Bob')
    seatPlayer(server, bob.connection, 1)

    const carol = joinPlayer(server, room, 'carol', 'Carol')
    seatPlayer(server, carol.connection, 2)

    send(server, alice.connection, { type: 'start_game' })

    const snapshot = lastMessage(alice.connection, 'room_snapshot')
    const actingPlayerId = snapshot?.state.actingPlayerId
    const activePlayer = [alice, bob, carol].find(player => player.playerId === actingPlayerId)!

    send(server, activePlayer.connection, { type: 'set_show_cards', mode: 'both' })

    expect(lastMessage(activePlayer.connection, 'action_failed')?.message)
      .toContain('after the hand has a winner')
  })
})

describe('PokerRoom rabbit hunting', () => {
  it('syncs the rabbit hunting setting through a creator update', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)

    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    // On by default; the host can still turn it off.
    const initialSnapshot = lastMessage(host.connection, 'room_snapshot')
    expect(initialSnapshot?.state.rabbitHuntingEnabled).toBe(true)

    send(server, host.connection, { type: 'update_table_settings', rabbitHuntingEnabled: false })
    expect(lastMessage(host.connection, 'action_result')?.message).toBe('Updated table settings.')

    const hostSnapshot = lastMessage(host.connection, 'room_snapshot')
    const guestSnapshot = lastMessage(guest.connection, 'room_snapshot')

    expect(hostSnapshot?.state.rabbitHuntingEnabled).toBe(false)
    expect(guestSnapshot?.state.rabbitHuntingEnabled).toBe(false)
  })

  it('deals the rabbit cards for everyone by default after a fold-ended hand, with no request and no extra wait', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice-rabbit', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob-rabbit', 'Bob')
    seatPlayer(server, bob.connection, 1)

    // No setting is touched: rabbit hunting is on by default.
    send(server, alice.connection, { type: 'start_game' })

    const serverAny = server as unknown as {
      data: {
        gameState: {
          deck: Array<{ rank: string; suit: string }>
        }
      }
    }
    serverAny.data.gameState.deck = [
      { rank: '3', suit: 'spades' },
      { rank: 'A', suit: 'spades' },
      { rank: 'K', suit: 'hearts' },
      { rank: 'Q', suit: 'clubs' },
      { rank: '4', suit: 'diamonds' },
      { rank: 'J', suit: 'spades' },
      { rank: '5', suit: 'clubs' },
      { rank: '9', suit: 'hearts' },
    ]

    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const actingPlayerId = liveSnapshot?.state.actingPlayerId
    const folder = actingPlayerId === alice.playerId ? alice : bob

    send(server, folder.connection, { type: 'player_action', action: 'fold' })

    const finalSnapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(finalSnapshot?.state.phase).toBe('between_hands')
    expect(finalSnapshot?.state.rabbitHuntingEnabled).toBe(true)
    // The hunted streets never join the played board.
    expect(finalSnapshot?.state.communityCards).toEqual([])
    expect(finalSnapshot?.state.rabbitCards).toEqual([
      { rank: 'A', suit: 'spades' },
      { rank: 'K', suit: 'hearts' },
      { rank: 'Q', suit: 'clubs' },
      { rank: 'J', suit: 'spades' },
      { rank: '9', suit: 'hearts' },
    ])
    expect(finalSnapshot?.state.recentActions[0]).toContain('Rabbit hunt:')

    // Everyone gets the same cards; nobody asked for them.
    const winner = folder === alice ? bob : alice
    for (const viewer of [alice, bob]) {
      const seen = lastMessage(viewer.connection, 'room_snapshot')?.state
      expect(seen?.rabbitCards).toEqual(finalSnapshot?.state.rabbitCards)
      // The result is the fold win, untouched by the rabbit cards.
      expect(seen?.winners).toHaveLength(1)
      expect(seen?.winners?.[0]?.playerId).toBe(winner.playerId)
      expect(seen?.winners?.[0]?.handDescription).toBeUndefined()
      expect(seen?.handHistory?.[0]?.board).toEqual([])
      expect(seen?.handHistory?.[0]?.endedBy).toBe('fold')
      // Nobody's hole cards are turned over by it.
      for (const player of seen?.players ?? []) {
        if (player.id !== viewer.playerId) expect(player.holeCards ?? []).toEqual([])
      }
    }

    // The next hand deals after the usual pause, not later.
    vi.advanceTimersByTime(AUTO_START_DELAY - 1)
    expect(lastMessage(alice.connection, 'room_snapshot')?.state.phase).toBe('between_hands')
    vi.advanceTimersByTime(2)
    const next = lastMessage(alice.connection, 'room_snapshot')?.state
    expect(next?.phase).toBe('in_hand')
    expect(next?.rabbitCards).toBeUndefined()
  })

  it('lets any joined player manually rabbit hunt after a folded hand', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'))

    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice-manual-rabbit', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob-manual-rabbit', 'Bob')
    seatPlayer(server, bob.connection, 1)

    // With the setting off nothing is dealt on its own; the old request still works.
    send(server, alice.connection, { type: 'update_table_settings', rabbitHuntingEnabled: false })
    send(server, alice.connection, { type: 'start_game' })

    const serverAny = server as unknown as {
      data: {
        gameState: {
          deck: Array<{ rank: string; suit: string }>
        }
      }
    }
    serverAny.data.gameState.deck = [
      { rank: '3', suit: 'spades' },
      { rank: 'A', suit: 'spades' },
      { rank: 'K', suit: 'hearts' },
      { rank: 'Q', suit: 'clubs' },
      { rank: '4', suit: 'diamonds' },
      { rank: 'J', suit: 'spades' },
      { rank: '5', suit: 'clubs' },
      { rank: '9', suit: 'hearts' },
    ]

    const liveSnapshot = lastMessage(alice.connection, 'room_snapshot')
    const folder = liveSnapshot?.state.actingPlayerId === alice.playerId ? alice : bob

    send(server, folder.connection, { type: 'player_action', action: 'fold' })

    const foldedSnapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(foldedSnapshot?.state.phase).toBe('between_hands')
    expect(foldedSnapshot?.state.communityCards).toEqual([])

    vi.advanceTimersByTime(AUTO_START_DELAY - 1)
    send(server, bob.connection, { type: 'rabbit_hunt' } as C2SMessage)

    const result = lastMessage(bob.connection, 'action_result')
    const finalSnapshot = lastMessage(alice.connection, 'room_snapshot')

    expect(result?.message).toBe('Rabbit hunt revealed the board.')
    // The hunted streets never join the played board.
    expect(finalSnapshot?.state.communityCards).toEqual([])
    expect(finalSnapshot?.state.rabbitCards).toEqual([
      { rank: 'A', suit: 'spades' },
      { rank: 'K', suit: 'hearts' },
      { rank: 'Q', suit: 'clubs' },
      { rank: 'J', suit: 'spades' },
      { rank: '9', suit: 'hearts' },
    ])
    expect(finalSnapshot?.state.recentActions[0]).toContain('Rabbit hunt:')

    vi.advanceTimersByTime(AUTO_START_DELAY - 1)
    expect(lastMessage(alice.connection, 'room_snapshot')?.state.phase).toBe('between_hands')
    expect(lastMessage(alice.connection, 'room_snapshot')?.state.rabbitCards).toHaveLength(5)

    vi.advanceTimersByTime(2)
    expect(lastMessage(alice.connection, 'room_snapshot')?.state.phase).toBe('in_hand')
  })
})

describe('PokerRoom snapshots include bounty metadata', () => {
  it('exposes bounty details in room snapshots after a 7-2 bounty hand', () => {
    const { room, server } = createHarness()

    const alice = joinPlayer(server, room, 'alice-1', 'Alice')
    seatPlayer(server, alice.connection, 0)

    const bob = joinPlayer(server, room, 'bob-1', 'Bob')
    seatPlayer(server, bob.connection, 1)

    send(server, alice.connection, { type: 'start_game' })

    const serverAny = server as unknown as {
      data: {
        gameState: {
          players: Array<{
            id: string
            isSB: boolean
            isBB: boolean
            holeCards: Array<{ rank: string; suit: string }>
            status: string
            totalInPot: number
            stack: number
          }>
          phase: string
          round: string | null
          communityCards: Array<{ rank: string; suit: string }>
          bigBlind: number
          smallBlind: number
          bounty?: {
            active: boolean
            amount: number
            contributors: string[]
            recipientPlayerIds: string[]
            reason: string
          }
          winners?: Array<{ playerId: string; amount: number; handDescription?: string }>
        }
      }
    }

    const state = serverAny.data.gameState
    const winner = state.players[0]!
    const loser = state.players[1]!

    state.bounty = {
      active: true,
      amount: state.bigBlind,
      contributors: [loser.id],
      recipientPlayerIds: [winner.id],
      reason: 'test bounty payout',
    }
    state.winners = [
      { playerId: winner.id, amount: state.bigBlind + state.smallBlind },
    ]
    state.phase = 'between_hands'
    state.round = null

    ;(server as unknown as { broadcastState: () => void }).broadcastState()

    const snapshot = lastMessage(alice.connection, 'room_snapshot')
    expect(snapshot?.state.phase).toBe('between_hands')
    expect(snapshot?.state.bounty?.active).toBe(true)
    expect(snapshot?.state.bounty?.amount).toBe(state.bigBlind)
    expect(snapshot?.state.bounty?.contributors).toEqual([loser.id])
    expect(snapshot?.state.bounty?.recipientPlayerIds).toEqual([winner.id])
  })
})

describe('PokerRoom fun mode', () => {
  it('turns drinking off immediately, sobers everyone up and keeps Lady Luck', () => {
    const { room, server } = createHarness()

    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)
    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    expect(lastMessage(host.connection, 'room_snapshot')?.state.funModeEnabled).toBe(true)

    send(server, guest.connection, { type: 'order_drink', kind: 'beer' })
    const drinker = lastMessage(host.connection, 'room_snapshot')?.state.players.find(player => player.nickname === 'Bob')
    expect(drinker?.drinks?.beers).toBe(1)

    send(server, host.connection, { type: 'update_table_settings', funModeEnabled: false })
    expect(lastMessage(host.connection, 'action_result')?.message).toBe('Drinking off: no drinks, everything else stays on.')
    const off = lastMessage(guest.connection, 'room_snapshot')?.state
    expect(off?.funModeEnabled).toBe(false)
    expect(off?.pendingTableSettings).toBeUndefined()
    expect(off?.players.find(player => player.nickname === 'Bob')?.drinks?.beers).toBe(0)

    send(server, guest.connection, { type: 'order_drink', kind: 'beer' })
    expect(lastMessage(guest.connection, 'action_failed')?.message).toBe('Drinking is off at this table')

    send(server, host.connection, { type: 'update_table_settings', funModeEnabled: true })
    expect(lastMessage(guest.connection, 'room_snapshot')?.state.funModeEnabled).toBe(true)
  })

  it('only lets the table creator toggle fun mode', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'host', 'Alice')
    seatPlayer(server, host.connection, 0)
    const guest = joinPlayer(server, room, 'guest', 'Bob')
    seatPlayer(server, guest.connection, 1)

    send(server, guest.connection, { type: 'update_table_settings', funModeEnabled: false })
    expect(lastMessage(host.connection, 'room_snapshot')?.state.funModeEnabled).toBe(true)
  })
})

describe('PokerRoom bot drinks', () => {
  it('bots order a drink mid-hand in fun mode so drinking shows up at bot tables', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-15T12:00:00.000Z'))
    const { room, server } = createHarness()
    server.botDrinkRandom = () => 0
    const host = joinPlayer(server, room, 'drink-host', 'Alice')
    seatPlayer(server, host.connection, 0)
    send(server, host.connection, { type: 'add_bots', count: 2 })
    send(server, host.connection, { type: 'start_game' })

    vi.advanceTimersByTime(1600)
    const bots = lastMessage(host.connection, 'room_snapshot')?.state.players.filter(player => player.isBot) ?? []
    expect(bots.length).toBe(2)
    expect(bots.map(bot => bot.drinks?.beers)).toEqual([1, 1])
    vi.useRealTimers()
  })

  it('bots stay sober when fun mode is off', () => {
    vi.useFakeTimers()
    const { room, server } = createHarness()
    server.botDrinkRandom = () => 0
    const host = joinPlayer(server, room, 'dry-host', 'Alice')
    seatPlayer(server, host.connection, 0)
    send(server, host.connection, { type: 'add_bots', count: 2 })
    send(server, host.connection, { type: 'update_table_settings', funModeEnabled: false })
    send(server, host.connection, { type: 'start_game' })

    vi.advanceTimersByTime(12000)
    const bots = lastMessage(host.connection, 'room_snapshot')?.state.players.filter(player => player.isBot) ?? []
    expect(bots.every(bot => (bot.drinks?.beers ?? 0) === 0)).toBe(true)
    vi.useRealTimers()
  })
})

describe('PokerRoom peeking at hole cards', () => {
  function startHeadsUp(prefix: string) {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, `${prefix}-host`, 'Alice')
    seatPlayer(server, host.connection, 0)
    const guest = joinPlayer(server, room, `${prefix}-guest`, 'Bob')
    seatPlayer(server, guest.connection, 1)
    send(server, host.connection, { type: 'start_game' })
    return { room, server, host, guest }
  }

  const seatOf = (connection: Connection, playerId: string) =>
    lastMessage(connection, 'room_snapshot')?.state.players.find(player => player.id === playerId)

  it('shows everyone that a player is peeking without leaking the cards', () => {
    vi.useFakeTimers()
    const { server, host, guest } = startHeadsUp('peek')
    expect(seatOf(guest.connection, host.playerId)?.isPeeking).toBeUndefined()

    send(server, host.connection, { type: 'peek_cards', peeking: true })
    const seenByGuest = seatOf(guest.connection, host.playerId)
    expect(seenByGuest?.isPeeking).toBe(true)
    expect(seenByGuest?.holeCards).toBeUndefined()
    expect(seatOf(host.connection, host.playerId)?.isPeeking).toBe(true)

    send(server, host.connection, { type: 'peek_cards', peeking: false })
    expect(seatOf(guest.connection, host.playerId)?.isPeeking).toBeUndefined()
  })

  it('ignores peeks outside a live hand and from spectators', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'idle-host', 'Alice')
    seatPlayer(server, host.connection, 0)
    const watcher = joinPlayer(server, room, 'idle-watcher', 'Cara')

    send(server, host.connection, { type: 'peek_cards', peeking: true })
    send(server, watcher.connection, { type: 'peek_cards', peeking: true })
    const players = lastMessage(host.connection, 'room_snapshot')?.state.players ?? []
    expect(players.some(player => player.isPeeking)).toBe(false)
  })

  it('clears the peek when the hand ends or the peeker folds', () => {
    vi.useFakeTimers()
    const { server, host, guest } = startHeadsUp('peek-end')
    send(server, host.connection, { type: 'peek_cards', peeking: true })
    send(server, guest.connection, { type: 'peek_cards', peeking: true })
    const acting = lastMessage(host.connection, 'room_snapshot')?.state.actingPlayerId
    const actingConn = acting === host.playerId ? host.connection : guest.connection
    send(server, actingConn, { type: 'player_action', action: 'fold' })

    const players = lastMessage(host.connection, 'room_snapshot')?.state.players ?? []
    expect(players.some(player => player.isPeeking)).toBe(false)
  })

  it('drops a peek the client never lowers', () => {
    vi.useFakeTimers()
    const { server, host, guest } = startHeadsUp('peek-stuck')
    send(server, host.connection, { type: 'peek_cards', peeking: true })
    expect(seatOf(guest.connection, host.playerId)?.isPeeking).toBe(true)
    vi.advanceTimersByTime(PEEK_MAX_DURATION_MS + 50)
    expect(seatOf(guest.connection, host.playerId)?.isPeeking).toBeUndefined()
  })

  it('rate-limits peek spam but always honours putting the cards down', () => {
    vi.useFakeTimers()
    const { server, host, guest } = startHeadsUp('peek-spam')
    const guestMessages = (guest.connection as unknown as MockConnection).messages
    const before = guestMessages.length
    for (let index = 0; index < 20; index += 1) {
      send(server, host.connection, { type: 'peek_cards', peeking: index % 2 === 0 })
    }
    const snapshotsSent = guestMessages.slice(before).filter(message => message.type === 'room_snapshot').length
    expect(snapshotsSent).toBeLessThanOrEqual(8)

    send(server, host.connection, { type: 'peek_cards', peeking: true })
    expect(seatOf(guest.connection, host.playerId)?.isPeeking).toBeUndefined()
    vi.advanceTimersByTime(2100)
    send(server, host.connection, { type: 'peek_cards', peeking: true })
    expect(seatOf(guest.connection, host.playerId)?.isPeeking).toBe(true)
  })

  it('bots glance at their cards shortly after the deal', () => {
    vi.useFakeTimers()
    const { room, server } = createHarness()
    server.botPeekRandom = () => 0
    const host = joinPlayer(server, room, 'peek-bots', 'Alice')
    seatPlayer(server, host.connection, 0)
    send(server, host.connection, { type: 'add_bots', count: 2 })
    send(server, host.connection, { type: 'start_game' })

    vi.advanceTimersByTime(600)
    const bots = lastMessage(host.connection, 'room_snapshot')?.state.players.filter(player => player.isBot) ?? []
    expect(bots.filter(bot => bot.status !== 'folded').every(bot => bot.isPeeking)).toBe(true)
    expect(bots.every(bot => bot.holeCards === undefined)).toBe(true)
  })
})
