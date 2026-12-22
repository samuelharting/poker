import { describe, expect, it } from 'vitest'
import { nearFirst } from '@/components/three/drawOrder'

const item = (id: number, material: number, options: { last?: boolean; order?: number; z?: number } = {}) => ({
  id, object: { userData: options.last ? { drawLast: true } : {} }, material: { id: material }, materialVariant: 0, groupOrder: 0, renderOrder: options.order ?? 0, z: options.z ?? 0,
}) as unknown as Parameters<typeof nearFirst>[0]

describe('nearFirst', () => {
  it('draws the hands, then the table and players, then the room', () => {
    const wall = item(1, 1, { last: true })
    const rug = item(2, 9, { last: true, order: 1 })
    const felt = item(3, 2)
    const player = item(4, 7, { order: 2 })
    const hand = item(5, 8, { order: 9 })
    expect([wall, rug, felt, player, hand].sort(nearFirst).map(entry => entry.id)).toEqual([5, 3, 4, 1, 2])
  })

  it('keeps draws of one material together, nearest first', () => {
    const list = [item(1, 5, { z: 0.9 }), item(2, 4), item(3, 5, { z: 0.2 })]
    expect(list.sort(nearFirst).map(entry => entry.id)).toEqual([2, 3, 1])
  })

  it('leaves a full-screen base layer first', () => {
    expect([item(1, 1, { order: 9 }), item(2, 2, { order: -1e9 })].sort(nearFirst).map(entry => entry.id)).toEqual([2, 1])
  })
})
