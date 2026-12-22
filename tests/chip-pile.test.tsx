import { describe, expect, it } from 'vitest'
import { getChipPile, PILE_CHIPS_PER_BUY_IN } from '@/components/table/ChipPile'

const count = (amount: number, options?: Parameters<typeof getChipPile>[2]) => (
  getChipPile(amount, 1000, options).reduce((sum, column) => sum + column.chips, 0)
)

describe('2D chip piles', () => {
  it('is as big as the money: twice the chips for twice the money', () => {
    expect(getChipPile(0, 1000)).toEqual([])
    expect(count(5)).toBe(1)
    expect(count(500)).toBe(PILE_CHIPS_PER_BUY_IN / 2)
    expect(count(1000)).toBe(PILE_CHIPS_PER_BUY_IN)
    expect(count(2000)).toBe(PILE_CHIPS_PER_BUY_IN * 2)
  })

  it('stays inside its size however big the stack is', () => {
    const pile = getChipPile(1_000_000, 1000, { columns: 2, levels: 14 })
    expect(pile).toHaveLength(2)
    expect(Math.max(...pile.map(column => column.chips))).toBe(14)
  })

  it('is all red until a pile is big, then wears a few black chips on top', () => {
    const black = (amount: number) => getChipPile(amount, 1000).reduce((sum, column) => sum + column.black, 0)
    expect(black(1000)).toBe(0)
    expect(black(2000)).toBeGreaterThan(0)
    expect(black(100_000)).toBeLessThanOrEqual(9)
  })
})
