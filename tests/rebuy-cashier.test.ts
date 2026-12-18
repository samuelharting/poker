import { describe, expect, it } from 'vitest'
import type { TableState } from '@/lib/poker/types'
import {
  REBUY_HEADLINES,
  formatTemptation,
  getRebuyTemptation,
  pickRebuyHeadline,
} from '@/components/table/rebuyCashier'

function tableWith(players: Array<{ id: string; nickname: string; stack: number }>): TableState {
  return { players } as unknown as TableState
}

describe('rebuy cashier copy', () => {
  it('picks a headline for any seed', () => {
    for (const seed of [0, 1, 2, 3, 4, 5, 999, -7, 3.6]) {
      expect(REBUY_HEADLINES).toContain(pickRebuyHeadline(seed))
    }
    expect(pickRebuyHeadline(Number.NaN)).toBe(REBUY_HEADLINES[0])
  })

  it('keeps the headlines plain: no emojis and no em dashes', () => {
    for (const line of REBUY_HEADLINES) {
      expect(line).not.toMatch(/\u2014/)
      expect(line).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })

  it('names the biggest stack that is not yours, in chips', () => {
    const state = tableWith([
      { id: 'me', nickname: 'Sam', stack: 9000 },
      { id: 'a', nickname: 'Mike', stack: 4502 },
      { id: 'b', nickname: 'Ana', stack: 1200 },
    ])
    const temptation = getRebuyTemptation(state, 'me')
    expect(temptation).toEqual({ name: 'Mike', chips: 4502 })
    expect(formatTemptation(temptation!)).toBe('Mike has 4,502 chips.')
    expect(formatTemptation(temptation!)).not.toContain('$')
  })

  it('shortens long names and skips empty stacks', () => {
    const state = tableWith([
      { id: 'me', nickname: 'Sam', stack: 0 },
      { id: 'a', nickname: 'Bartholomew the Great', stack: 2000 },
      { id: 'b', nickname: 'Zero', stack: 0 },
    ])
    expect(getRebuyTemptation(state, 'me')?.name).toBe('Bartholomew t…')
    expect(getRebuyTemptation(tableWith([{ id: 'me', nickname: 'Sam', stack: 0 }]), 'me')).toBeNull()
  })
})
