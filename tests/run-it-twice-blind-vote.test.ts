import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Connection } from 'partykit/server'
import { RUN_IT_TWICE_VOTE_DURATION_MS, createInitialGameState, processAction, startHand, toTableState } from '@/lib/poker/engine'
import { clearHandOddsCache } from '@/lib/poker/odds'
import { RUN_IT_TWICE_INTRO_MS, getRunItTwiceTimeline, getShowdownRevealOffsets } from '@/lib/poker/showdown'
import type { TableState } from '@/lib/poker/types'
import {
  connect,
  createHarness,
  disconnect,
  joinPlayer,
  lastMessage,
  messagesOf,
  seatPlayer,
  send,
  type RoomInternals,
} from './helpers/roomHarness'
import { findSnapshotProblems } from './helpers/snapshotInvariants'

/**
 * Owner: "you have to decide to run it twice before you see their cards".
 * While the vote is open the server must not send anyone another player's
 * hole cards, odds or equity: not the voters, not a folded player, not the
 * rail, not a busted player, not a socket that never joined, not a voter who
 * reconnects. Once the vote is settled the hands are tabled for everyone.
 */

type Viewer = { name: string; connection: Connection; playerId: string }

function snapshot(connection: Connection): TableState {
  return lastMessage(connection, 'room_snapshot')!.state
}

function setupVote() {
  const { room, server, internals: raw } = createHarness()
  const internals = raw as RoomInternals
  const sam = joinPlayer(server, room, 'c-sam', 'Sam')
  seatPlayer(server, sam.connection, 0)
  const alex = joinPlayer(server, room, 'c-alex', 'Alex')
  seatPlayer(server, alex.connection, 1)
  const folder = joinPlayer(server, room, 'c-fold', 'Folder')
  seatPlayer(server, folder.connection, 2)
  const busted = joinPlayer(server, room, 'c-bust', 'Busted')
  seatPlayer(server, busted.connection, 3)
  const rail = joinPlayer(server, room, 'c-rail', 'Rail')
  send(server, sam.connection, { type: 'set_player_spectator', targetId: rail.playerId, spectator: true })
  // Out of chips before the hand: seated, never dealt in.
  internals.data.gameState.players.find(player => player.id === busted.playerId)!.stack = 0
  const stranger = connect(server, room, 'c-stranger')

  send(server, sam.connection, { type: 'start_game' })
  expect(internals.data.gameState.phase).toBe('in_hand')
  const byId: Record<string, Connection> = {
    [sam.playerId]: sam.connection,
    [alex.playerId]: alex.connection,
    [folder.playerId]: folder.connection,
  }
  let shoved = false
  for (let guard = 0; guard < 12 && internals.data.gameState.actingPlayerId; guard += 1) {
    const actor = internals.data.gameState.actingPlayerId
    const action = actor === folder.playerId ? 'fold' : shoved ? 'call' : 'all_in'
    send(server, byId[actor]!, { type: 'player_action', action })
    if (action === 'all_in') shoved = true
  }
  expect(internals.data.gameState.runItTwice?.status).toBe('voting')

  const viewers: Viewer[] = [
    { name: 'voter Sam', ...sam },
    { name: 'voter Alex', ...alex },
    { name: 'folded player', ...folder },
    { name: 'busted player', ...busted },
    { name: 'spectator', ...rail },
    { name: 'socket that never joined', connection: stranger, playerId: '' },
  ]
  return { room, server, internals, sam, alex, folder, busted, rail, viewers }
}

function expectBlind(viewer: Viewer) {
  const view = snapshot(viewer.connection)
  expect(view.runItTwice?.status, viewer.name).toBe('voting')
  expect(view.handOdds, `${viewer.name}: broadcast odds`).toBeUndefined()
  for (const player of view.players) {
    if (player.id !== viewer.playerId) {
      expect(player.holeCards, `${viewer.name} sees ${player.nickname}'s cards`).toBeUndefined()
    }
    expect(player.equityPercent, `${viewer.name} sees ${player.nickname}'s equity`).toBeUndefined()
  }
  expect(findSnapshotProblems(view)).toEqual([])
}

/** Every snapshot sent since `from` (per viewer) was blind. */
function expectEverySnapshotBlind(viewer: Viewer, from: number) {
  const sent = messagesOf(viewer.connection).slice(from)
  for (const message of sent) {
    if (message.type !== 'room_snapshot' || message.state.runItTwice?.status !== 'voting') continue
    for (const player of message.state.players) {
      if (player.id !== viewer.playerId) expect(player.holeCards, viewer.name).toBeUndefined()
      expect(player.equityPercent, viewer.name).toBeUndefined()
    }
    expect(message.state.handOdds, viewer.name).toBeUndefined()
  }
}

function expectTabled(viewer: Viewer, voters: string[]) {
  const view = snapshot(viewer.connection)
  for (const id of voters) {
    expect(view.players.find(player => player.id === id)!.holeCards, `${viewer.name} after the vote`).toHaveLength(2)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  clearHandOddsCache()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('run it twice is decided blind', { timeout: 30_000 }, () => {
  it('sends nobody another player\'s cards or odds while the vote is open', () => {
    const setup = setupVote()
    for (const viewer of setup.viewers) expectBlind(viewer)
    // Your own cards stay yours.
    const samView = snapshot(setup.sam.connection)
    expect(samView.players.find(player => player.id === setup.sam.playerId)!.holeCards).toHaveLength(2)
    // The busted player really was never dealt in (the server moves them to the rail).
    const bustedSeat = setup.internals.data.gameState.players.find(player => player.id === setup.busted.playerId)
    expect(bustedSeat?.holeCards ?? []).toHaveLength(0)
  })

  it('stays blind after one yes, and through a reconnect mid-vote', () => {
    const setup = setupVote()
    const marks = setup.viewers.map(viewer => messagesOf(viewer.connection).length)
    send(setup.server, setup.sam.connection, { type: 'run_it_twice_vote', vote: 'yes' })
    expect(setup.internals.data.gameState.runItTwice?.status).toBe('voting')
    setup.viewers.forEach((viewer, index) => expectEverySnapshotBlind(viewer, marks[index]!))

    const token = lastMessage(setup.alex.connection, 'private_session')!.reconnectToken
    disconnect(setup.server, setup.room, setup.alex.connection)
    const back = joinPlayer(setup.server, setup.room, 'c-alex-2', 'Alex', token)
    expect(back.playerId).toBe(setup.alex.playerId)
    expectBlind({ name: 'reconnected voter', ...back })
    expectEverySnapshotBlind({ name: 'reconnected voter', ...back }, 0)
    expect(snapshot(back.connection).players.find(player => player.id === back.playerId)!.holeCards).toHaveLength(2)
  })

  it('flips the cards for everyone once both say yes', () => {
    const setup = setupVote()
    const voters = [setup.sam.playerId, setup.alex.playerId]
    send(setup.server, setup.sam.connection, { type: 'run_it_twice_vote', vote: 'yes' })
    send(setup.server, setup.alex.connection, { type: 'run_it_twice_vote', vote: 'yes' })
    expect(setup.internals.data.gameState.runItTwice?.status).toBe('accepted')
    for (const viewer of setup.viewers) expectTabled(viewer, voters)
    // The folded player's cards stay private.
    const samView = snapshot(setup.sam.connection)
    expect(samView.players.find(player => player.id === setup.folder.playerId)!.holeCards).toBeUndefined()
  })

  it('flips the cards for everyone once someone says no', () => {
    const setup = setupVote()
    send(setup.server, setup.alex.connection, { type: 'run_it_twice_vote', vote: 'no' })
    expect(setup.internals.data.gameState.runItTwice?.status).toBe('declined')
    for (const viewer of setup.viewers) {
      expectTabled(viewer, [setup.sam.playerId, setup.alex.playerId])
      expect(snapshot(viewer.connection).handOdds?.mode).toBe('all_in')
    }
  })

  it('stays blind until the vote times out, then flips', () => {
    const setup = setupVote()
    vi.advanceTimersByTime(RUN_IT_TWICE_VOTE_DURATION_MS - 500)
    expect(setup.internals.data.gameState.runItTwice?.status).toBe('voting')
    for (const viewer of setup.viewers) expectBlind(viewer)
    vi.advanceTimersByTime(1_000)
    expect(setup.internals.data.gameState.runItTwice?.status).toBe('declined')
    for (const viewer of setup.viewers) expectTabled(viewer, [setup.sam.playerId, setup.alex.playerId])
  })

  it('a human all-in against a bot gets no vote and the normal all-in reveal', () => {
    let state = createInitialGameState('BOT')
    for (const [index, id] of ['sam', 'bot_one'].entries()) {
      state.players.push({
        id, nickname: id, stack: 1000, bet: 0, totalInPot: 0, status: 'waiting',
        isDealer: false, isSB: false, isBB: false, holeCards: [], showCards: 'none',
        isConnected: true, seatIndex: index, hasActedThisRound: false, isBot: id.startsWith('bot_'),
      })
    }
    state = startHand({ ...state, pacedRunout: true })
    state = processAction(state, state.actingPlayerId!, 'all_in')
    state = processAction(state, state.actingPlayerId!, 'call')
    expect(state.runItTwice).toBeUndefined()
    expect(state.allInRunout).toBeDefined()
    expect(toTableState(state, 'sam').players.find(player => player.id === 'bot_one')!.holeCards).toHaveLength(2)
  })
})

describe('run it twice reveal order on screen', () => {
  it('both hands flip right after the accept, before Run 1 deals its first card', () => {
    const offsets = getShowdownRevealOffsets(['sam', 'kolton'], { runItTwice: true })
    expect(offsets).toHaveLength(4)
    const firstCardAt = Math.min(...getRunItTwiceTimeline(0).cardAtMs[0].filter(ms => typeof ms === 'number' && ms > 0))
    expect(Math.max(...offsets.map(offset => offset.offsetMs))).toBeLessThan(Math.min(firstCardAt, RUN_IT_TWICE_INTRO_MS))
    // A normal showdown keeps its own slower reveal.
    expect(getShowdownRevealOffsets(['sam', 'kolton'])[0]!.offsetMs).toBeGreaterThan(offsets[0]!.offsetMs)
  })
})
