import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Connection } from 'partykit/server'
import { MAX_CLIENT_MESSAGE_CHARS, SOCIAL_BURST, SOCIAL_REFILL_MS } from '@/partykit/room'
import { createInitialGameState, processAction, startHand } from '@/lib/poker/engine'
import type { InternalGameState, InternalPlayer, TableState } from '@/lib/poker/types'
import { createHarness, joinPlayer, lastMessage, seatPlayer, send } from './helpers/roomHarness'

const MINUTE = 60_000

function setup(names = ['Ann', 'Ben']) {
  const { room, server, internals } = createHarness()
  server.idleSocketStaleMs = 24 * 60 * MINUTE
  const players = names.map((name, index) => {
    const joined = joinPlayer(server, room, `c${index}`, name)
    seatPlayer(server, joined.connection, index)
    return { name, ...joined }
  })
  const snapshot = (index = 0): TableState => lastMessage(players[index]!.connection, 'room_snapshot')!.state
  const actor = () => players.find(player => player.playerId === internals.data.gameState.actingPlayerId)!
  const row = (name: string) => snapshot().ledger!.rows.find(candidate => candidate.name === name)!
  return { room, server, internals, players, host: players[0]!.connection, snapshot, actor, row }
}

/** What the settings form really sends: every general field, touched or not. */
function saveForm(table: ReturnType<typeof setup>, changes: Record<string, unknown> = {}) {
  const state = table.snapshot()
  const saved = { ...state, ...state.pendingTableSettings }
  send(table.server, table.host, {
    type: 'update_table_settings',
    smallBlind: saved.smallBlind,
    bigBlind: saved.bigBlind,
    startingStack: saved.startingStack,
    actionTimerDuration: saved.actionTimerDuration,
    autoStartDelay: saved.autoStartDelay!,
    rabbitHuntingEnabled: saved.rabbitHuntingEnabled,
    sevenTwoRuleEnabled: saved.sevenTwoRuleEnabled,
    sevenTwoBountyPercent: saved.sevenTwoBountyPercent,
    sevenTwoBountyMode: saved.sevenTwoBountyMode!,
    ...changes,
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-08T20:00:00.000Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the price of a chip', () => {
  it('does not change what people owe when the host changes the starting stack mid-session', () => {
    const table = setup()
    send(table.server, table.host, { type: 'start_game' })
    send(table.server, table.actor().connection, { type: 'player_action', action: 'all_in' })
    send(table.server, table.actor().connection, { type: 'player_action', action: 'fold' })
    const before = table.snapshot().ledger!
    expect(before.settings.chipValue).toBe(0.005)
    expect(before.payments[0]!.cents).toBeGreaterThan(0)

    send(table.server, table.host, { type: 'update_table_settings', startingStack: 2_000 })
    const after = table.snapshot().ledger!
    expect(after.buyInAmount).toBe(2_000)
    expect(after.settings.chipValue).toBe(0.005)
    expect(after.payments).toEqual(before.payments)
  })

  it('still sells the first starting stack for the default price when nobody has bought in yet', () => {
    const { room, server } = createHarness()
    const host = joinPlayer(server, room, 'c1', 'Ann')
    send(server, host.connection, { type: 'update_table_settings', startingStack: 2_000 })
    seatPlayer(server, host.connection)
    expect(lastMessage(host.connection, 'room_snapshot')!.state.ledger!.settings.chipValue).toBe(5 / 2_000)
  })
})

describe('saving the settings form', () => {
  it('works after rising blinds passed a tenth of the starting stack', () => {
    const table = setup()
    const internals = table.internals as unknown as { data: { tableSettings: { smallBlind: number; bigBlind: number } } }
    send(table.server, table.host, { type: 'update_table_settings', smallBlind: 50, bigBlind: 100 })
    // The schedule got here by itself.
    Object.assign(internals.data.tableSettings, { smallBlind: 100, bigBlind: 200 })
    Object.assign(table.internals.data.gameState, { smallBlind: 100, bigBlind: 200 })
    send(table.server, table.host, { type: 'set_venmo', venmoUsername: '' })

    saveForm(table, { sevenTwoRuleEnabled: false })
    expect(table.snapshot()).toMatchObject({ sevenTwoRuleEnabled: false, startingStack: 1_000, bigBlind: 200 })
    // A stack the host does change still has to cover ten big blinds.
    saveForm(table, { startingStack: 1_500 })
    expect(lastMessage(table.host, 'action_failed')?.message).toContain('10 big blinds')
    expect(table.snapshot().startingStack).toBe(1_000)
  })

  it('mid-hand does not undo a blind raise that lands when the hand ends', () => {
    const table = setup()
    send(table.server, table.host, { type: 'start_game' })
    saveForm(table, { rabbitHuntingEnabled: false })
    vi.setSystemTime(Date.now() + 6 * MINUTE)
    send(table.server, table.actor().connection, { type: 'player_action', action: 'fold' })
    expect(table.snapshot()).toMatchObject({ phase: 'between_hands', smallBlind: 15, bigBlind: 30, rabbitHuntingEnabled: false })
  })

  it('while someone faces an all-in does not make the longer clock permanent', () => {
    const table = setup()
    send(table.server, table.host, { type: 'start_game' })
    send(table.server, table.actor().connection, { type: 'player_action', action: 'all_in' })
    expect(table.snapshot().actionTimerDuration).toBe(25_000)
    saveForm(table, { rabbitHuntingEnabled: false })
    const { tableSettings, pendingTableSettings } = (table.internals as unknown as {
      data: { tableSettings: { actionTimerDuration: number }; pendingTableSettings: Record<string, unknown> }
    }).data
    expect(tableSettings.actionTimerDuration).toBe(10_000)
    expect(pendingTableSettings).toEqual({ rabbitHuntingEnabled: false })
  })
})

describe('blind schedule', () => {
  it('starts its first level with the first deal, not while people sit down', () => {
    const table = setup()
    vi.setSystemTime(Date.now() + 20 * MINUTE)
    send(table.server, table.host, { type: 'start_game' })
    expect(table.snapshot()).toMatchObject({ phase: 'in_hand', smallBlind: 10, bigBlind: 20 })
    vi.setSystemTime(Date.now() + 6 * MINUTE)
    send(table.server, table.actor().connection, { type: 'player_action', action: 'fold' })
    expect(table.snapshot().smallBlind).toBe(15)
  })
})

describe('nobody left to answer', () => {
  const engineTable = (stacks: Record<string, number>): InternalGameState => ({
    ...createInitialGameState('T'),
    players: Object.entries(stacks).map(([id, stack], seatIndex) => ({
      id, nickname: id, stack, seatIndex, bet: 0, totalInPot: 0, status: 'waiting', isDealer: false, isSB: false, isBB: false,
      holeCards: [], showCards: 'none', isConnected: true, hasActedThisRound: false,
    } as InternalPlayer)),
  })

  it('a small blind that already covers a shorter big blind is not asked to call (and cannot time out of the hand)', () => {
    // Seat 1 has the button and the small blind; seat 0 posts its last 5 as the big blind.
    const state = startHand(engineTable({ short: 5, big: 1_000 }))
    expect(state.players.find(player => player.id === 'big')!.isSB).toBe(true)
    expect(state.actingPlayerId).toBeNull()
    expect(state.runItTwice?.status).toBe('voting')
    // The uncalled part of the small blind is back.
    expect(state.players.map(player => player.totalInPot)).toEqual([5, 5])
    expect(state.players.reduce((sum, player) => sum + player.stack + player.totalInPot, 0)).toBe(1_005)
  })

  it('a big blind facing only a shove for less is not asked either', () => {
    let state = startHand(engineTable({ a: 1_000, b: 1_000, c: 1_000 }))
    const button = state.players.find(player => player.isDealer)!
    const sb = state.players.find(player => player.isSB)!
    expect(state.actingPlayerId).toBe(button.id)
    button.stack = 15
    state = processAction(state, button.id, 'all_in')
    state = processAction(state, sb.id, 'fold')
    expect(state.actingPlayerId).toBeNull()
    expect(state.runItTwice?.status).toBe('voting')
  })

  it('a bigger raise from someone who left can still be called for their chips', () => {
    let state = startHand(engineTable({ a: 1_000, b: 1_000, c: 1_000 }))
    const button = state.players.find(player => player.isDealer)!
    const sb = state.players.find(player => player.isSB)!
    const bb = state.players.find(player => player.isBB)!
    sb.stack = 5
    state = processAction(state, button.id, 'raise', 100)
    state = processAction(state, sb.id, 'all_in')
    expect(state.actingPlayerId).toBe(bb.id)
    expect(state.currentBet).toBe(100)
  })
})

describe('leaving while all-in', () => {
  it('still counts the win of a player who left before the board ran out', () => {
    const table = setup(['Ann', 'Ben', 'Cat'])
    send(table.server, table.host, { type: 'start_game' })
    const leaver = table.players[1]!
    for (let guard = 0; guard < 6 && table.internals.data.gameState.runItTwice?.status !== 'voting'; guard += 1) {
      const actor = table.actor()
      send(table.server, actor.connection, { type: 'player_action', action: actor === table.players[2] ? 'fold' : 'all_in' })
    }
    const state = table.internals.data.gameState
    expect(state.runItTwice?.status).toBe('voting')
    // Aces against seven-deuce, on a board that changes nothing.
    state.players[1]!.holeCards = [{ rank: 'A', suit: 'spades' }, { rank: 'A', suit: 'hearts' }]
    state.players[0]!.holeCards = [{ rank: '7', suit: 'clubs' }, { rank: '3', suit: 'diamonds' }]
    state.deck = (['2', 'K', 'Q', '9', '2', '8', '2', '4'] as const).map((rank, index) => ({ rank, suit: index % 2 ? 'spades' : 'diamonds' }))
    send(table.server, leaver.connection, { type: 'leave_room' })
    vi.advanceTimersByTime(12_000)
    const board = table.snapshot().leaderboard!.rows.find(row => row.name === 'Ben')!
    expect(board.netChips).toBeGreaterThan(0)
    expect(board.wins).toBe(1)
  })
})

describe('odd names and messages', () => {
  it.each(['constructor', '__proto__', 'bot:bob'])('a player called %s gets a normal buy-in', name => {
    const table = setup(['Ann', name])
    expect(table.internals.data.gameState.players.map(player => player.stack)).toEqual([1_000, 1_000])
    expect(table.row(name)).toMatchObject({ boughtIn: 1_000, chips: 1_000, isBot: false, where: 'seated' })
    send(table.server, table.host, { type: 'start_game' })
    send(table.server, table.actor().connection, { type: 'player_action', action: 'fold' })
    const rows = table.snapshot().leaderboard!.rows
    expect(rows.map(row => row.handsPlayed)).toEqual([1, 1])
    expect(rows.reduce((sum, row) => sum + row.netChips, 0)).toBe(0)
  })

  it('a target id that is an object built-in never becomes a player', () => {
    const table = setup()
    for (const targetId of ['constructor', '__proto__', 'toString']) {
      send(table.server, table.host, { type: 'adjust_player_stack', targetId, amount: 500 })
      send(table.server, table.host, { type: 'set_player_spectator', targetId, spectator: true })
      send(table.server, table.host, { type: 'remove_player', targetId })
    }
    expect(table.snapshot().lobbyPlayers).toHaveLength(2)
    expect(table.snapshot().ledger!.totalChips).toBe(2_000)
  })

  it('refuses a chip change too big to count exactly', () => {
    const table = setup()
    send(table.server, table.host, { type: 'adjust_player_stack', targetId: table.players[1]!.playerId, amount: 1e300 })
    expect(table.snapshot().ledger!.totalChips).toBe(2_000)
  })

  it('taking chips from someone who never bought in does not cost them their buy-in', () => {
    const table = setup()
    const late = joinPlayer(table.server, table.room, 'late', 'Cat')
    send(table.server, table.host, { type: 'adjust_player_stack', targetId: late.playerId, amount: -100 })
    seatPlayer(table.server, late.connection)
    expect(table.row('Cat')).toMatchObject({ boughtIn: 1_000, chips: 1_000 })
  })

  it('ignores a huge message and slows down a chat flood', () => {
    const table = setup()
    const chatLog = (conn: Connection) => lastMessage(conn, 'social_snapshot')!.social.chatLog
    table.server.onMessage(JSON.stringify({ type: 'table_chat', message: 'x'.repeat(MAX_CLIENT_MESSAGE_CHARS) }), table.host)
    expect(chatLog(table.host)).toHaveLength(0)

    for (let index = 0; index < 100; index += 1) {
      send(table.server, table.host, index % 2 ? { type: 'table_chat', message: `m${index}` } : { type: 'table_emote', emote: '👍' })
    }
    expect(chatLog(table.players[1]!.connection)).toHaveLength(SOCIAL_BURST)
    // Everyone else can still talk, and the sender gets their turn back.
    send(table.server, table.players[1]!.connection, { type: 'table_chat', message: 'hello' })
    vi.setSystemTime(Date.now() + SOCIAL_REFILL_MS)
    send(table.server, table.host, { type: 'table_chat', message: 'sorry' })
    expect(chatLog(table.host).slice(0, 2).map(entry => entry.message)).toEqual(['sorry', 'hello'])
  })

  it('one socket joining under many names leaves one lobby player, and a seat it walked away from is not "here"', () => {
    const table = setup()
    const conn = table.room.addConnection('hopper')
    table.server.onConnect(conn)
    for (let index = 0; index < 50; index += 1) send(table.server, conn, { type: 'join_room', nickname: `Name ${index}` })
    expect(table.snapshot().lobbyPlayers.map(player => player.nickname).sort()).toEqual(['Ann', 'Ben', 'Name 49'])

    seatPlayer(table.server, conn)
    send(table.server, conn, { type: 'join_room', nickname: 'Someone Else' })
    expect(table.snapshot().players.find(player => player.nickname === 'Name 49')?.isConnected).toBe(false)
    expect(table.row('Name 49')).toMatchObject({ boughtIn: 1_000, chips: 1_000 })
  })
})
