import { describe, expect, it } from 'vitest'
import { shareUnchanged } from '@/lib/shareUnchanged'

const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T

describe('shareUnchanged', () => {
  const table = {
    serverNow: 1,
    players: [
      { id: 'a', stack: 100, holeCards: [{ rank: 'A', suit: 'spades' }] },
      { id: 'b', stack: 200 },
    ],
    winners: undefined as undefined | Array<{ id: string }>,
  }

  it('keeps the old objects for everything that did not change', () => {
    const next = { ...copy(table), serverNow: 2 }
    next.players[1]!.stack = 150
    const shared = shareUnchanged(table, next)
    expect(shared).toEqual(next)
    expect(shared.players[0]).toBe(table.players[0])
    expect(shared.players[1]).not.toBe(table.players[1])
    expect(shared.players).not.toBe(table.players)
  })

  it('returns the very same object when nothing changed', () => {
    const same = copy({ a: [1, 2, { b: null }] })
    expect(shareUnchanged(same, copy(same))).toBe(same)
  })

  it('never carries a removed field or list item over', () => {
    const shared = shareUnchanged({ a: 1, cards: [1, 2, 3] }, { cards: [1, 2] } as Record<string, unknown>)
    expect(shared).toEqual({ cards: [1, 2] })
    // A field that turned undefined is a change, not a match.
    expect('x' in shareUnchanged({}, { x: undefined })).toBe(true)
  })

  it('does not change its inputs', () => {
    const before = copy(table)
    const next = { ...copy(table), serverNow: 9 }
    const nextCopy = copy(next)
    shareUnchanged(table, next)
    expect(copy(table)).toEqual(before)
    expect(copy(next)).toEqual(nextCopy)
  })
})
