import { describe, expect, it } from 'vitest'
import type { Connection } from 'partykit/server'
import type { TableState } from '@/lib/poker/types'
import {
  createHarness,
  joinPlayer,
  lastMessage,
  messagesOf,
  seatPlayer,
  send,
  tableChips,
  type RoomInternals,
} from './helpers/roomHarness'

/**
 * Server side of the heads-up split-pot button: only the two live players can
 * offer or accept, stale taps are ignored, and an agreed split lands in the
 * ledger, stats, leaderboard and hand history as a split (never as a win).
 */

const snapshot = (connection: Connection): TableState => lastMessage(connection, 'room_snapshot')!.state

function setup(players = 3) {
  const { room, server, internals: raw } = createHarness()
  const internals = raw as RoomInternals
  const names = ['Sam', 'Alex', 'Folder']
  const seated = names.slice(0, players).map((name, seat) => {
    const joined = joinPlayer(server, room, `c-${name}`, name)
    seatPlayer(server, joined.connection, seat)
    return joined
  })
  const rail = joinPlayer(server, room, 'c-rail', 'Rail')
  send(server, seated[0]!.connection, { type: 'set_player_spectator', targetId: rail.playerId, spectator: true })
  send(server, seated[0]!.connection, { type: 'start_game' })
  expect(internals.data.gameState.phase).toBe('in_hand')
  const byId = Object.fromEntries(seated.map(player => [player.playerId, player.connection])) as Record<string, Connection>
  return { room, server, internals, seated, rail, byId }
}

function failures(connection: Connection): string[] {
  return messagesOf(connection).flatMap(message => (message.type === 'action_failed' ? [message.message] : []))
}

/** Folder folds, the small blind calls: Sam and Alex heads-up preflop. */
function headsUp() {
  const ctx = setup(3)
  const { server, internals, seated, byId } = ctx
  const folder = seated[2]!
  for (let guard = 0; guard < 6 && internals.data.gameState.actingPlayerId; guard += 1) {
    const state = internals.data.gameState
    const actorId = state.actingPlayerId!
    const me = state.players.find(player => player.id === actorId)!
    const folderOut = state.players.find(player => player.id === folder.playerId)!.status === 'folded'
    if (actorId === folder.playerId) {
      send(server, byId[actorId]!, { type: 'player_action', action: 'fold' })
    } else if (me.bet < state.currentBet) {
      send(server, byId[actorId]!, { type: 'player_action', action: 'call' })
      if (folderOut) break
    } else break
  }
  expect(internals.data.gameState.round).toBe('preflop')
  const live = internals.data.gameState.players.filter(player => player.status !== 'folded')
  expect(live).toHaveLength(2)
  return { ...ctx, folder, liveIds: live.map(player => player.id) }
}

describe('split pot in the room', () => {
  it('both agree: the hand ends, chips are conserved, and nobody gets a win', () => {
    const { server, internals, seated, byId, liveIds, folder, rail } = headsUp()
    const [a, b] = liveIds as [string, string]
    const total = tableChips(internals)

    const view = snapshot(byId[a]!).splitPot!
    // Both live players matched the big blind; any blind the folder posted is dead money in the split.
    const potIn = internals.data.gameState.players.reduce((sum, player) => sum + player.totalInPot, 0)
    const share = Math.round(potIn / 2)
    expect(view).toMatchObject({ status: 'open', share })
    expect([...view.playerIds].sort()).toEqual([...liveIds].sort())
    // The rail and the folded player see the same public state; the client shows them no button.
    expect(snapshot(rail.connection).splitPot?.status).toBe('open')

    send(server, byId[a]!, { type: 'split_pot', agree: true, key: view.key })
    const offered = snapshot(byId[b]!).splitPot!
    expect(offered).toMatchObject({ status: 'offered', proposerId: a })

    send(server, byId[b]!, { type: 'split_pot', agree: true, key: offered.key })
    const state = internals.data.gameState
    expect(state.phase).toBe('between_hands')
    expect(state.splitPot?.status).toBe('agreed')
    expect(tableChips(internals)).toBe(total)

    const after = snapshot(byId[a]!)
    expect(after.splitPot).toMatchObject({ status: 'agreed', share })
    const other = after.players.find(player => player.id === b)!
    expect(other.holeCards).toBeUndefined()

    // Stats: dealt in counts, a split is not a win and adds nothing to totalWon.
    for (const id of liveIds) {
      const lobby = after.lobbyPlayers.find(player => player.id === id)!
      expect(lobby.stats).toMatchObject({ handsPlayed: 1, wins: 0, totalWon: 0 })
    }
    const folderStats = after.lobbyPlayers.find(player => player.id === folder.playerId)!.stats
    expect(folderStats).toMatchObject({ handsPlayed: 1, folds: 1, wins: 0 })

    // Ledger: net is chips minus buy-in, still sums to zero, and matches the stacks.
    const ledger = after.ledger!
    expect(ledger.rows.reduce((sum, row) => sum + row.net, 0)).toBe(0)
    for (const player of seated) {
      const row = ledger.rows.find(entry => entry.name === player.connection.id.slice(2))!
      const stack = state.players.find(entry => entry.id === player.playerId)!.stack
      expect(row.net).toBe(stack - 1000)
    }
    // Leaderboard (live session): both humans listed, no wins.
    const board = after.leaderboard?.rows ?? []
    expect(board.length).toBeGreaterThanOrEqual(3)
    for (const row of board) expect(row.wins).toBe(0)

    // Hand history: one entry, marked as a split, no hands shown.
    const entry = after.handHistory![0]!
    expect(entry.endedBy).toBe('split')
    expect(entry.shown).toEqual([])
    expect(entry.outcomes!.filter(outcome => outcome.result === 'split')).toHaveLength(2)
    expect(after.handHistory!.filter(item => item.handNumber === entry.handNumber)).toHaveLength(1)
  })

  it('a bet clears the offer and a tap on the old amount is ignored', () => {
    const { server, internals, byId, liveIds } = headsUp()
    const actorId = internals.data.gameState.actingPlayerId!
    const waiting = liveIds.find(id => id !== actorId)!
    const oldKey = snapshot(byId[waiting]!).splitPot!.key
    send(server, byId[waiting]!, { type: 'split_pot', agree: true, key: oldKey })
    expect(internals.data.gameState.splitPot?.status).toBe('offered')

    send(server, byId[actorId]!, { type: 'player_action', action: 'raise', amount: 60 })
    expect(internals.data.gameState.splitPot).toBeUndefined()
    const fresh = snapshot(byId[actorId]!).splitPot!
    expect(fresh.status).toBe('open')
    expect(fresh.key).not.toBe(oldKey)

    // Racing the bet: accepting the old offer must not end the hand.
    send(server, byId[actorId]!, { type: 'split_pot', agree: true, key: oldKey })
    expect(failures(byId[actorId]!).at(-1)).toMatch(/pot changed/)
    expect(internals.data.gameState.phase).toBe('in_hand')
    expect(internals.data.gameState.splitPot).toBeUndefined()
  })

  it('a new street clears the offer', () => {
    const { server, internals, byId, liveIds } = headsUp()
    const actorId = internals.data.gameState.actingPlayerId!
    const waiting = liveIds.find(id => id !== actorId)!
    send(server, byId[waiting]!, { type: 'split_pot', agree: true, key: snapshot(byId[waiting]!).splitPot!.key })
    send(server, byId[actorId]!, { type: 'player_action', action: 'check' })
    expect(internals.data.gameState.round).toBe('flop')
    expect(internals.data.gameState.splitPot).toBeUndefined()
    expect(snapshot(byId[waiting]!).splitPot?.status).toBe('open')
  })

  it('refuses the folded player, the rail, and a table with three live players', () => {
    const three = setup(3)
    const anyKey = 'whatever'
    send(three.server, three.seated[0]!.connection, { type: 'split_pot', agree: true, key: anyKey })
    expect(failures(three.seated[0]!.connection).at(-1)).toMatch(/last two players/)
    expect(snapshot(three.seated[0]!.connection).splitPot).toBeUndefined()
    expect(three.internals.data.gameState.splitPot).toBeUndefined()

    const { server, internals, folder, rail, byId, liveIds } = headsUp()
    const key = snapshot(byId[liveIds[0]!]!).splitPot!.key
    send(server, folder.connection, { type: 'split_pot', agree: true, key })
    expect(failures(folder.connection).at(-1)).toMatch(/two players still in/)
    send(server, rail.connection, { type: 'split_pot', agree: true, key })
    expect(failures(rail.connection).at(-1)).toMatch(/two players still in/)
    expect(internals.data.gameState.splitPot).toBeUndefined()
  })
})
