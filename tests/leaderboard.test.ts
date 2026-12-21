import { describe, expect, it } from 'vitest'
import {
  buildLeaderboard,
  chipsToCents,
  createLifetimeStore,
  foldSession,
  formatLeaderboardChips,
  formatLeaderboardMoney,
  parseLifetimeStore,
  sortLeaderboardRows,
  type SessionPlayerInput,
} from '@/lib/poker/leaderboard'

const input = (over: Partial<SessionPlayerInput> & { key: string }): SessionPlayerInput => ({
  name: over.key,
  handsPlayed: 10,
  wins: 2,
  biggestPot: 100,
  netChips: 0,
  chipValue: 0.01,
  ...over,
})

describe('nights stored before the fixed buy-in', () => {
  it('prices them at $5 for 1,000 chips once, and leaves newer stores alone', () => {
    const record = { key: 'test', name: 'test', handsPlayed: 66, wins: 10, netChips: -1000, netCents: -200, biggestPot: 1700, sessionsPlayed: 1, lastPlayedAt: 1 }
    const old = parseLifetimeStore({ version: 1, records: { test: record }, foldedSessionIds: ['a'] })
    expect(old.records.test!.netCents).toBe(-500)
    expect(parseLifetimeStore(JSON.stringify(old)).records.test!.netCents).toBe(-500)
    expect(parseLifetimeStore({ version: 2, records: { test: { ...record, netCents: -123 } }, foldedSessionIds: [] }).records.test!.netCents).toBe(-123)
  })
})

describe('leaderboard math', () => {
  it('folds a session: P&L is cash out minus bought in, in chips and at the session chip value', () => {
    const store = createLifetimeStore()
    // Alice bought 1000 + a 1000 rebuy and left with 2600: +600. Bob bought 1000, busted: -1000.
    foldSession(store, 's1', [
      input({ key: 'alice', name: 'Alice', netChips: 2600 - 2000, wins: 5, biggestPot: 900 }),
      input({ key: 'bob', name: 'Bob', netChips: 0 - 1000, wins: 1, biggestPot: 300 }),
    ], 1000)
    expect(store.records.alice).toMatchObject({ netChips: 600, netCents: 600, wins: 5, handsPlayed: 10, biggestPot: 900, sessionsPlayed: 1 })
    expect(store.records.bob).toMatchObject({ netChips: -1000, netCents: -1000, sessionsPlayed: 1 })

    // Second night at $0.05 a chip: dollars use that night's value, chips just add.
    foldSession(store, 's2', [
      input({ key: 'alice', name: 'Alice', netChips: -200, chipValue: 0.05, biggestPot: 400 }),
      input({ key: 'bob', name: 'Bob', netChips: 200, chipValue: 0.05, biggestPot: 1200 }),
    ], 2000)
    expect(store.records.alice).toMatchObject({ netChips: 400, netCents: 600 - 1000, biggestPot: 900, sessionsPlayed: 2, handsPlayed: 20, wins: 7 })
    expect(store.records.bob).toMatchObject({ netChips: -800, netCents: -1000 + 1000, biggestPot: 1200, sessionsPlayed: 2 })
  })

  it('folding the same session twice changes nothing', () => {
    const store = createLifetimeStore()
    const night = [input({ key: 'alice', netChips: 500 }), input({ key: 'bob', netChips: -500 })]
    expect(foldSession(store, 's1', night)).toBe(true)
    const once = JSON.stringify(store.records)
    expect(foldSession(store, 's1', night)).toBe(false)
    expect(JSON.stringify(store.records)).toBe(once)
  })

  it('leaves out bots, empty keys and people who never played', () => {
    const store = createLifetimeStore()
    foldSession(store, 's1', [
      input({ key: 'bot:abc', netChips: 900 }),
      input({ key: '', netChips: 5 }),
      input({ key: 'watcher', handsPlayed: 0, wins: 0, netChips: 0 }),
      input({ key: 'alice', netChips: -900 }),
    ])
    expect(Object.keys(store.records)).toEqual(['alice'])
    const board = buildLeaderboard(store, 's2', [input({ key: 'bot:xyz', netChips: 50 }), input({ key: 'lurker', handsPlayed: 0, wins: 0 })])
    expect(board.rows.map(row => row.key)).toEqual(['alice'])
  })

  it('live board = settled totals + the session in progress, and stops adding it once folded', () => {
    const store = createLifetimeStore()
    foldSession(store, 'old', [input({ key: 'alice', netChips: 300, wins: 4, handsPlayed: 20, biggestPot: 250 })])
    const live = [input({ key: 'alice', netChips: -100, wins: 1, handsPlayed: 5, biggestPot: 600, live: true }), input({ key: 'carl', netChips: 100, live: true })]

    const board = buildLeaderboard(store, 'now', live)
    const alice = board.rows.find(row => row.key === 'alice')!
    expect(alice).toMatchObject({ netChips: 200, netCents: 200, wins: 5, handsPlayed: 25, biggestPot: 600, sessionsPlayed: 2, live: true })
    expect(board.rows.find(row => row.key === 'carl')).toMatchObject({ netChips: 100, sessionsPlayed: 1, live: true })

    foldSession(store, 'now', live)
    const after = buildLeaderboard(store, 'now', live)
    expect(after.rows.find(row => row.key === 'alice')).toMatchObject({ netChips: 200, wins: 5, handsPlayed: 25, sessionsPlayed: 2 })
  })

  it('sorts by P&L by default, or by wins', () => {
    const store = createLifetimeStore()
    foldSession(store, 's', [
      input({ key: 'a', netChips: 100, wins: 1 }),
      input({ key: 'b', netChips: -50, wins: 9 }),
      input({ key: 'c', netChips: 400, wins: 3 }),
    ])
    const board = buildLeaderboard(store, null, [])
    expect(board.rows.map(row => row.key)).toEqual(['c', 'a', 'b'])
    expect(sortLeaderboardRows(board.rows, 'wins').map(row => row.key)).toEqual(['b', 'c', 'a'])
  })

  it('survives a save and load, and drops junk', () => {
    const store = createLifetimeStore()
    foldSession(store, 's1', [input({ key: 'alice', name: 'Alice', netChips: 1234, chipValue: 0.25 })])
    const loaded = parseLifetimeStore(JSON.stringify(store))
    expect(loaded).toEqual(store)
    expect(parseLifetimeStore('not json')).toEqual(createLifetimeStore())
    expect(parseLifetimeStore(undefined)).toEqual(createLifetimeStore())
    const junk = parseLifetimeStore({ records: { 'bot:x': { wins: 3 }, bob: { wins: 'lots', netChips: 5 } }, foldedSessionIds: [1, 's'] })
    expect(Object.keys(junk.records)).toEqual(['bob'])
    expect(junk.records.bob).toMatchObject({ wins: 0, netChips: 5, name: 'bob' })
    expect(junk.foldedSessionIds).toEqual(['s'])
  })

  it('formats money and chips with a sign', () => {
    expect(chipsToCents(-333, 0.25)).toBe(-8325)
    expect(formatLeaderboardMoney(1250)).toBe('+$12.50')
    expect(formatLeaderboardMoney(-300)).toBe('-$3')
    expect(formatLeaderboardMoney(0)).toBe('$0')
    expect(formatLeaderboardChips(1200)).toBe('+1,200')
    expect(formatLeaderboardChips(-45)).toBe('-45')
  })
})
