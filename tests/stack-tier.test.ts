import { describe, expect, it } from 'vitest'
import { getChipLeaderId, getStackTier } from '@/components/table/stackTier'

describe('2D chip pile tiers', () => {
  it('sizes a stack against the buy-in', () => {
    expect(getStackTier(0, 1000)).toBe('none')
    expect(getStackTier(150, 1000)).toBe('short')
    expect(getStackTier(249, 1000)).toBe('short')
    expect(getStackTier(250, 1000)).toBe('low')
    expect(getStackTier(749, 1000)).toBe('low')
    expect(getStackTier(1000, 1000)).toBe('mid')
    expect(getStackTier(1999, 1000)).toBe('mid')
    expect(getStackTier(2000, 1000)).toBe('big')
    expect(getStackTier(9000, 1000)).toBe('big')
  })

  it('gives the leader look only to a clear leader with a real lead', () => {
    expect(getStackTier(3600, 1000, true)).toBe('leader')
    expect(getStackTier(1300, 1000, true)).toBe('leader')
    // Barely ahead of the buy-in: still just a normal pile.
    expect(getStackTier(1100, 1000, true)).toBe('mid')
  })

  it('finds one chip leader, and none on a tie at the top', () => {
    expect(getChipLeaderId([{ id: 'a', stack: 1000 }, { id: 'b', stack: 1000 }])).toBeNull()
    expect(getChipLeaderId([{ id: 'a', stack: 900 }, { id: 'b', stack: 2100 }, { id: 'c', stack: 400 }])).toBe('b')
    expect(getChipLeaderId([{ id: 'a', stack: 2100 }, { id: 'b', stack: 2100 }, { id: 'c', stack: 400 }])).toBeNull()
    expect(getChipLeaderId([{ id: 'a', stack: 5000 }])).toBeNull()
  })

  it('falls back to the stack itself when there is no buy-in', () => {
    expect(getStackTier(500, 0)).toBe('mid')
  })
})
