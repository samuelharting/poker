import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Connection, Room } from 'partykit/server'
import PokerRoom from '@/partykit/room'
import type { InternalGameState, TableState } from '@/lib/poker/types'
import type { LedgerSnapshot } from '@/lib/poker/ledger'
import type { LeaderboardRow } from '@/lib/poker/leaderboard'
import { mergeRoomSnapshot, type C2SMessage } from '@/shared/protocol'
import { MockRoom, disconnect, joinPlayer, messagesOf, send } from './helpers/roomHarness'

/**
 * What room-fuzz.test.ts leaves out: server restarts from storage, table
 * resets and the all-time board, split pots, settings changes, junk messages,
 * odd nicknames, kept snapshots, and an independent scan of every raw message
 * for cards its receiver must not see.
 *
 * More: CHAOS_SEED=<seed> CHAOS_STEPS=<n> npx vitest run tests/room-chaos-fuzz.test.ts
 */
const SEEDS = process.env.CHAOS_SEED ? [Number(process.env.CHAOS_SEED)] : [1, 2, 3, 4]
const STEPS = Number(process.env.CHAOS_STEPS ?? 300)

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Internals {
  data: {
    gameState: InternalGameState
    hostId: string | null
    spectatorIds: Record<string, true>
    pendingSpectators: Record<string, true>
    spectatorStacks: Record<string, unknown>
    membership: { departedStacks: Record<string, unknown> }
    cardRevealRequests: Record<string, { requesterId: string; targetId: string; handNumber: number; status: string }>
    ledger: { pendingRebuys: Record<string, true> }
  }
  buildLedgerSnapshot(): LedgerSnapshot
  buildLeaderboardSnapshot(): { rows: LeaderboardRow[] }
}

interface Human { name: string; conn: Connection | null; token: string; playerId: string }

const NAMES = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve', 'constructor', '__proto__', 'bot:bob']

function storageRoom(values: Map<string, unknown>) {
  const room = new MockRoom()
  ;(room as unknown as { storage: unknown }).storage = {
    setAlarm: () => {},
    deleteAlarm: () => {},
    get: async (key: string) => values.get(key),
    put: async (key: string, value: unknown) => { values.set(key, value) },
    delete: async (key: string) => values.delete(key),
  }
  return room
}

async function runChaos(seed: number) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-08T20:00:00.000Z'))
  vi.spyOn(console, 'warn').mockImplementation((...args) => { throw new Error(`server warned: ${args.join(' ')}`) })
  const rand = mulberry32(seed)
  vi.spyOn(Math, 'random').mockImplementation(rand)
  const chance = (p: number) => rand() < p
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!
  const values = new Map<string, unknown>()
  const counts = { hands: 0, restarts: 0, resets: 0, splits: 0, scanned: 0 }
  let connCount = 0
  let lastOp = 'start'
  let lastHand = 0
  let room!: MockRoom
  let server!: PokerRoom
  let leak: string | null = null
  /** Settled net per board key, kept by the test itself. */
  const settled = new Map<string, number>()
  const settledSessions = new Set<string>()
  const merged = new Map<string, TableState>()
  const srv = () => server as unknown as Internals
  const state = () => srv().data.gameState
  const fail = (message: string): never => {
    throw new Error(`[chaos seed=${seed} hand=${state().handNumber} ${state().phase}/${state().round}] ${message} (last op ${lastOp})`)
  }

  const start = async () => {
    room = storageRoom(values)
    server = new PokerRoom(room as unknown as Room)
    server.autoBeerRandom = () => 1
    const add = room.addConnection.bind(room)
    room.addConnection = id => {
      const conn = add(id)
      const mock = conn as unknown as { send(raw: string): void }
      const original = mock.send.bind(mock)
      mock.send = raw => {
        scan(id, raw)
        if (!raw.startsWith('{"type":"room_snapshot"')) original(raw)
      }
      return conn
    }
    // A session settles once, with the nets it ends on (a last leaver folds first).
    const settling = server as unknown as { foldCurrentSession(): void }
    const original = settling.foldCurrentSession.bind(server)
    settling.foldCurrentSession = () => {
      if (!settledSessions.has(sessionId())) {
        settledSessions.add(sessionId())
        counts.resets += 1
        for (const [key, net] of nets()) settled.set(key, (settled.get(key) ?? 0) + net)
      }
      original()
    }
    await server.onStart()
  }

  /** Independent rule for who may see which hole cards, applied to the raw text. */
  function scan(connId: string, raw: string) {
    if (leak || !raw.includes('"rank"') && !raw.startsWith('{"type":"room_snapshot"')) return
    const message = JSON.parse(raw) as { type: string; state: TableState; kept?: string[] }
    if (message.type !== 'room_snapshot') { leak = `cards inside a ${message.type}`; return }
    counts.scanned += 1
    const full = mergeRoomSnapshot(merged.get(connId) ?? null, message.state, message.kept)
    merged.set(connId, full)
    const real = state()
    const fresh = srv().buildLedgerSnapshot()
    if (JSON.stringify(full.ledger) !== JSON.stringify(fresh)) leak = `kept ledger of ${connId} is stale`
    const viewer = message.state.viewerId ?? ''
    const inHand = real.phase === 'in_hand'
    const live = real.players.filter(player => player.holeCards.length === 2 && (player.status === 'active' || player.status === 'all_in'))
    const canBet = live.filter(player => player.status === 'active' && player.stack > 0)
    const voting = real.runItTwice?.status === 'voting'
    const tabled = inHand && !real.actingPlayerId && canBet.length <= 1 && !voting
    const watcher = Boolean(viewer) && Boolean(srv().data.spectatorIds[viewer] || srv().data.pendingSpectators[viewer]) &&
      !live.some(player => player.id === viewer)
    for (const seat of message.state.players) {
      const shown = seat.holeCards?.length ?? 0
      if (shown === 0 || seat.id === viewer) continue
      const player = real.players.find(candidate => candidate.id === seat.id)!
      const isLive = live.includes(player)
      const approved = Object.values(srv().data.cardRevealRequests).some(request => (
        request.requesterId === viewer && request.targetId === seat.id && request.handNumber === real.handNumber && request.status === 'approved'
      ))
      const allowed = inHand
        ? (tabled && isLive) || (!voting && (watcher || approved))
        : real.round === 'showdown' || approved || player.showCards !== 'none'
      if (!allowed) leak = `${viewer || connId} sees ${seat.nickname}'s cards`
    }
    // No other field may carry a card of the running hand (or the next cards of the deck).
    const rest = {
      ...message.state,
      players: message.state.players.map(player => ({ ...player, holeCards: undefined })),
      communityCards: undefined,
      rabbitCards: undefined,
      handHistory: undefined,
      ...(inHand ? {} : { winners: undefined, runItTwice: undefined }),
    }
    if (JSON.stringify(rest).includes('"rank"')) leak = `cards outside the seats for ${viewer || connId}`
    if (raw.includes('"deck"')) leak = 'the deck was sent'
    if (inHand && full.handHistory?.some(entry => entry.handNumber === real.handNumber)) leak = 'history of a running hand'
  }

  const humans: Human[] = NAMES.slice(0, 2 + Math.floor(rand() * 7)).map(name => ({ name, conn: null, token: '', playerId: '' }))
  const op = (human: Human, message: C2SMessage) => {
    if (!human.conn) return
    lastOp = `${human.name} ${JSON.stringify(message)}`
    send(server, human.conn, message)
  }
  const join = (human: Human) => {
    connCount += 1
    lastOp = `${human.name} joins`
    const joined = joinPlayer(server, room, `k${connCount}`, human.name, chance(0.7) && human.token ? human.token : undefined)
    if (!joined.playerId) return
    if (chance(0.6)) send(server, joined.connection, { type: 'join_room', nickname: human.name, reconnectToken: joined.reconnectToken, caps: ['snapshot-kept-v1'] })
    Object.assign(human, { conn: joined.connection, token: joined.reconnectToken, playerId: joined.playerId })
  }
  const drop = (human: Human) => {
    if (!human.conn) return
    lastOp = `${human.name} drops`
    const conn = human.conn
    human.conn = null
    merged.delete(conn.id)
    disconnect(server, room, conn)
  }
  const nets = () => new Map(srv().buildLedgerSnapshot().rows.filter(row => !row.isBot).map(row => [row.key, row.net]))
  const boughtIn = () => JSON.stringify(srv().buildLedgerSnapshot().rows.map(row => [row.key, row.boughtIn]).sort())
  const sessionId = () => (srv().data as unknown as { sessionId: string }).sessionId

  function check() {
    if (leak) fail(leak)
    const ledger = srv().buildLedgerSnapshot()
    if (ledger.totalChips !== ledger.totalBoughtIn) fail(`books off: ${ledger.totalChips} chips, ${ledger.totalBoughtIn} bought in`)
    const owed = new Map<string, number>()
    for (const payment of ledger.payments) {
      if (!Number.isInteger(payment.cents) || payment.cents <= 0) fail(`payment of ${payment.cents} cents`)
      owed.set(payment.toKey, (owed.get(payment.toKey) ?? 0) + payment.cents)
      owed.set(payment.fromKey, (owed.get(payment.fromKey) ?? 0) - payment.cents)
    }
    for (const row of ledger.rows) {
      const cents = row.net * ledger.settings.chipValue * 100
      if (Math.abs((owed.get(row.key) ?? 0) - cents) > ledger.rows.length) fail(`${row.name} settles ${owed.get(row.key)} cents for a net of ${cents}`)
    }
    for (const player of state().players) {
      for (const chips of [player.stack, player.bet, player.totalInPot]) {
        if (!Number.isSafeInteger(chips) || chips < 0) fail(`${player.nickname} has ${chips} chips`)
      }
    }
    const current = nets()
    const board = new Map(srv().buildLeaderboardSnapshot().rows.map(row => [row.key, row.netChips]))
    for (const key of new Set([...settled.keys(), ...current.keys()])) {
      const want = (settled.get(key) ?? 0) + (current.get(key) ?? 0)
      if ((board.get(key) ?? 0) !== want) fail(`the all-time board says ${board.get(key)} for ${key}, really ${want}`)
    }
  }

  /** Nobody touches anything: a hand must still end by itself. */
  function finishHand() {
    lastOp = 'waiting for the hand to end'
    const hand = state().handNumber
    for (let second = 0; state().phase === 'in_hand' && state().handNumber === hand; second += 1) {
      if (second > 20 * 60) fail('the hand never ends by itself')
      vi.advanceTimersByTime(1_000)
    }
  }

  await start()
  for (const human of humans) { join(human); op(human, { type: 'seat_me' }) }
  op(humans[0]!, { type: 'start_game' })

  for (let step = 0; step < STEPS; step += 1) {
    const human = pick(humans)
    const host = humans.find(candidate => candidate.conn && candidate.playerId === srv().data.hostId)
    const actor = humans.find(candidate => candidate.conn && candidate.playerId === state().actingPlayerId)
    const queued = Object.keys(srv().data.ledger.pendingRebuys).length > 0
    const books = boughtIn()
    let freeOfBuyIns = !queued
    const roll = rand()
    if (roll < 0.45 && actor) {
      const player = state().players.find(candidate => candidate.id === actor.playerId)!
      const action = pick(['call', 'call', 'check', 'fold', 'raise', 'all_in'] as const)
      op(actor, { type: 'player_action', action, ...(action === 'raise' ? { amount: state().currentBet + state().bigBlind * (1 + Math.floor(rand() * 4)) + (chance(0.3) ? player.stack : 0) } : {}) })
    } else if (roll < 0.5) {
      const key = lastKey(human)
      const splitting = state().splitPot?.status === 'offered'
      if (key) op(human, { type: 'split_pot', agree: chance(0.85), key })
      if (splitting && state().splitPot?.status === 'agreed') counts.splits += 1
    } else if (roll < 0.54) {
      op(human, { type: 'run_it_twice_vote', vote: chance(0.8) ? 'yes' : 'no' })
    } else if (roll < 0.62) {
      lastOp = 'time passes'
      vi.advanceTimersByTime(500 + Math.floor(rand() * 9_000))
    } else if (roll < 0.66) {
      drop(human)
    } else if (roll < 0.74) {
      if (!human.conn) join(human)
    } else if (roll < 0.8) {
      freeOfBuyIns = false
      op(human, { type: 'rebuy' })
      op(human, { type: 'seat_me' })
    } else if (roll < 0.815) {
      // The last person out resets the table; everyone else just leaves.
      if (human.conn) {
        const session = sessionId()
        op(human, { type: 'leave_room' })
        if (sessionId() !== session) freeOfBuyIns = false
        drop(human)
      }
    } else if (roll < 0.83 && host) {
      if (human !== host) {
        const conn = human.conn
        op(host, { type: 'remove_player', targetId: human.playerId || 'constructor' })
        if (conn) drop(human)
      }
    } else if (roll < 0.86) {
      freeOfBuyIns = false
      op(human, { type: 'set_player_spectator', targetId: human.playerId, spectator: chance(0.4) })
      if (host && chance(0.4)) op(host, { type: 'set_player_spectator', targetId: pick(humans).playerId || 'x', spectator: chance(0.5) })
    } else if (roll < 0.875) {
      op(human, { type: 'set_sitting_out', sittingOut: chance(0.4) })
    } else if (roll < 0.895 && host) {
      freeOfBuyIns = false
      const amount = pick([-5_000, -250, 1.5, 333, 1e300, 2e9])
      op(host, { type: 'adjust_player_stack', targetId: pick([pick(humans).playerId, 'constructor', '__proto__', 'nobody']) || 'x', amount })
    } else if (roll < 0.915 && host) {
      op(host, pick<C2SMessage>([
        { type: 'update_table_settings', smallBlind: 25, bigBlind: 50, startingStack: 1_000 },
        { type: 'update_table_settings', startingStack: pick([1_000, 1_500, 3_000]) },
        { type: 'update_table_settings', allowRebuys: chance(0.9), maxRebuys: pick([0, 0, 3]) },
        { type: 'update_table_settings', sevenTwoBountyMode: 'percent', sevenTwoBountyPercent: 12.5 },
        { type: 'update_table_settings', blindSchedule: 'hyper' },
      ]))
    } else if (roll < 0.925 && host) {
      freeOfBuyIns = false
      op(host, { type: 'add_bots', count: 1 })
    } else if (roll < 0.94) {
      op(human, { type: 'request_card_reveal', targetId: pick(state().players)?.id ?? 'x' })
      op(pick(humans), { type: 'respond_card_reveal', requesterId: human.playerId || 'x', allow: chance(0.7) })
      op(human, { type: 'set_show_cards', mode: pick(['both', 'left', 'none'] as const) })
      op(human, { type: 'rabbit_hunt' })
    } else if (roll < 0.965) {
      if (human.conn) {
        const junk = pick(['', '{', 'null', '[]', '{"type":"join_room"}', '{"type":"player_action","action":"raise","amount":"1e999"}',
          '{"type":"player_action","action":"raise","amount":-50}', '{"type":"player_action","action":"raise","amount":20.5}',
          '{"type":"seat_me","seatIndex":-1}', '{"type":"table_chat","message":"hi","targetId":"constructor"}',
          '{"type":"__proto__"}', `{"type":"table_chat","message":"${'x'.repeat(200_000)}"}`])
        lastOp = `junk ${junk.slice(0, 80)}`
        server.onMessage(junk, human.conn)
      }
    } else if (roll < 0.975) {
      finishHand()
      freeOfBuyIns = false
    } else if (roll < 0.99) {
      // Deploy or crash: only what storage holds survives.
      lastOp = 'restart'
      vi.advanceTimersByTime(400)
      const chips = srv().buildLedgerSnapshot().totalChips
      const saved = boughtIn()
      const queuedNow = Object.keys(srv().data.ledger.pendingRebuys).length > 0
      vi.clearAllTimers()
      merged.clear()
      for (const candidate of humans) candidate.conn = null
      counts.restarts += 1
      await start()
      if (!queuedNow && srv().buildLedgerSnapshot().totalChips !== chips) fail(`restart turned ${chips} chips into ${srv().buildLedgerSnapshot().totalChips}`)
      if (!queuedNow && boughtIn() !== saved) fail('a restart changed the buy-ins')
      freeOfBuyIns = false
      if (chance(0.3)) finishHand()
    } else if (chance(0.3) && human.conn) {
      const session = sessionId()
      op(human, { type: 'reset_table', confirmMidHand: chance(0.7) })
      if (sessionId() !== session) {
        freeOfBuyIns = false
        for (const candidate of humans) {
          if (!candidate.conn) { candidate.token = ''; continue }
          const session2 = messagesOf(candidate.conn).filter(message => message.type === 'private_session').at(-1)
          if (session2?.type === 'private_session') Object.assign(candidate, { playerId: session2.yourId, token: session2.reconnectToken })
        }
      }
    }
    if (freeOfBuyIns && Object.keys(srv().data.ledger.pendingRebuys).length === 0 && boughtIn() !== books) fail('someone was charged a buy-in they did not ask for')
    check()

    // Keep the table alive.
    if (step % 25 === 24) {
      for (const candidate of humans) {
        if (!candidate.conn) join(candidate)
        op(candidate, { type: 'set_sitting_out', sittingOut: false })
        op(candidate, { type: 'rebuy' })
        op(candidate, { type: 'seat_me' })
      }
      const dealer = humans.find(candidate => candidate.conn && candidate.playerId === srv().data.hostId)
      if (dealer) op(dealer, { type: 'start_game' })
      check()
    }
    if (state().handNumber !== lastHand) counts.hands += 1
    lastHand = state().handNumber
  }
  return counts

  function lastKey(human: Human) {
    return human.conn ? merged.get(human.conn.id)?.splitPot?.key : undefined
  }
}

describe('chaos: restarts, resets, splits, settings and junk', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  for (const seed of SEEDS) {
    it(`keeps the books, the board and the cards right (seed ${seed})`, { timeout: 600_000 }, async () => {
      const counts = await runChaos(seed)
      expect(counts.restarts).toBeGreaterThan(0)
      expect(counts.scanned).toBeGreaterThan(0)
      if (process.env.CHAOS_STEPS) process.stderr.write(`[chaos] seed=${seed} ${JSON.stringify(counts)}\n`)
    })
  }
})
