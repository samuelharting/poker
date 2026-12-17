import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  describeTableStatus,
  getTableStatusUrl,
  hasGameToJoin,
  isTableStatus,
  requestSeat,
  requestStartNewGame,
  seatStates,
  startNewGameNeedsConfirm,
  takeSeatRequest,
  takeStartNewGameRequest,
} from '@/lib/tableStatus'

describe('landing page table status line', () => {
  it('says one plain line', () => {
    expect(describeTableStatus({ seated: 0, humans: 0, inHand: false, handNumber: 0 })).toBe('Table is empty')
    expect(describeTableStatus({ seated: 4, humans: 2, inHand: true, handNumber: 31 })).toBe('Game in progress: 4 players')
    expect(describeTableStatus({ seated: 1, humans: 1, inHand: false, handNumber: 0 })).toBe('Game in progress: 1 player')
  })

  it('accepts only a well formed status (an old server answers 404 or junk)', () => {
    expect(isTableStatus({ seated: 2, humans: 2, inHand: false, handNumber: 3 })).toBe(true)
    expect(isTableStatus({ seated: 2, humans: 2, connected: 1, inHand: false, handNumber: 3 })).toBe(true)
    expect(isTableStatus({ seated: 2, humans: 2, connected: 'x', inHand: false, handNumber: 3 })).toBe(false)
    expect(isTableStatus({ seated: '2' })).toBe(false)
    expect(isTableStatus({ seated: 2, humans: 1, inHand: false, handNumber: 3, seats: ['taken', 'bot', 'open'] })).toBe(true)
    expect(isTableStatus({ seated: 2, humans: 1, inHand: false, handNumber: 3, seats: ['taken', 'chair'] })).toBe(false)
    expect(isTableStatus({ seated: 2, humans: 1, inHand: false, handNumber: 3, seats: 'open' })).toBe(false)
    expect(isTableStatus({ seated: 2, humans: 1, inHand: false, handNumber: 3, seatNames: ['Sam', null, 'Bot Ava'] })).toBe(true)
    expect(isTableStatus({ seated: 2, humans: 1, inHand: false, handNumber: 3, seatNames: ['Sam', 4] })).toBe(false)
    expect(isTableStatus({ seated: 2, humans: 1, inHand: false, handNumber: 3, seatNames: 'Sam' })).toBe(false)
    expect(isTableStatus(null)).toBe(false)
  })

  it('reads the one table over plain HTTP locally', () => {
    expect(getTableStatusUrl()).toMatch(/\/parties\/main\/1$/)
  })
})

describe('landing "Join game" / "Start new game" choices', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('offers the two choices only when a game is running or left over', () => {
    expect(hasGameToJoin(null)).toBe(false)
    expect(hasGameToJoin({ seated: 0, humans: 0, inHand: false, handNumber: 0 })).toBe(false)
    expect(hasGameToJoin({ seated: 3, humans: 1, inHand: true, handNumber: 12 })).toBe(true)
    expect(hasGameToJoin({ seated: 0, humans: 0, inHand: false, handNumber: 40 })).toBe(true)
  })

  it('asks first only when other people are connected', () => {
    expect(startNewGameNeedsConfirm({ seated: 4, humans: 2, connected: 2, inHand: true, handNumber: 9 })).toBe(true)
    expect(startNewGameNeedsConfirm({ seated: 2, humans: 0, connected: 0, inHand: false, handNumber: 9 })).toBe(false)
    // Seated people left over from an old game but nobody connected: no need to ask.
    expect(startNewGameNeedsConfirm({ seated: 3, humans: 1, connected: 0, inHand: false, handNumber: 9 })).toBe(false)
    // Unknown status: ask, to be safe.
    expect(startNewGameNeedsConfirm(null)).toBe(true)
  })

  it('hands the request to the room page exactly once, for that room only', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
    })
    requestStartNewGame('1')
    expect(takeStartNewGameRequest('dev-other')).toBe(false)
    expect(takeStartNewGameRequest('1')).toBe(true)
    // A reload must not wipe the table again.
    expect(takeStartNewGameRequest('1')).toBe(false)
  })

  it('hands the chosen chair to the room page once, for that room only', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
    })
    requestSeat(5, '1')
    expect(takeSeatRequest('1')).toBe(5)
    expect(takeSeatRequest('1')).toBeUndefined()
    requestSeat(2, '1')
    expect(takeSeatRequest('dev-other')).toBeUndefined()
  })

  it('reads seat states from the server, or from the count on older servers', () => {
    expect(seatStates(null)).toBeNull()
    expect(seatStates({ seated: 2, humans: 1, inHand: false, handNumber: 1, seats: ['open', 'taken', 'bot'] }))
      .toEqual(['open', 'taken', 'bot'])
    expect(seatStates({ seated: 2, humans: 2, inHand: false, handNumber: 1 }, 4)).toEqual(['taken', 'taken', 'open', 'open'])
  })
})
