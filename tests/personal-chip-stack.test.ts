import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  PERSONAL_STACK_MAX_CHIPS,
  PersonalChipStack,
  getColumnTop,
  CHIPS_PER_BUY_IN,
  getPersonalStackLayout,
  isClearLeaderStack,
} from '@/components/three/personalChipStack'

const START = 1000

describe('getPersonalStackLayout', () => {
  it('shows nothing for a busted player', () => {
    expect(getPersonalStackLayout(0, START)).toMatchObject({ tier: 'empty', total: 0, columns: [] })
  })

  const tops = (stack: number, options = {}) => getPersonalStackLayout(stack, START, options).columns.map(getColumnTop)

  it('grows through the tiers as the stack grows', () => {
    const tiers = [50, 150, 400, 1000, 1800, 3000, 5000].map(stack => getPersonalStackLayout(stack, START).tier)
    expect(tiers).toEqual(['crumbs', 'short', 'low', 'neat', 'rich', 'towers', 'wall'])
  })

  it('shows the money as chips of one value: twice the stack is twice the chips', () => {
    expect(getPersonalStackLayout(START, START).total).toBe(CHIPS_PER_BUY_IN)
    for (const times of [0.1, 0.5, 2, 3]) {
      expect(getPersonalStackLayout(START * times, START).total).toBe(Math.round(CHIPS_PER_BUY_IN * times))
    }
    expect(getPersonalStackLayout(1, START).total).toBe(1)
  })

  it('crowns only a big stack, with a few black chips on top', () => {
    const black = (stack: number) => getPersonalStackLayout(stack, START).columns.flatMap(entry => entry.denominations).filter(chip => chip === 3).length
    expect(black(START)).toBe(0)
    expect(black(2000)).toBeGreaterThan(0)
    expect(black(4000)).toBeGreaterThan(black(2000))
    expect(black(20_000)).toBeLessThanOrEqual(18)
    for (const entry of getPersonalStackLayout(4000, START).columns) expect(entry.denominations).toEqual([...entry.denominations].sort())
  })

  it('never shrinks as the stack grows and caps the chip count', () => {
    let previous = 0
    for (let stack = 10; stack <= 20000; stack += 10) {
      const { total } = getPersonalStackLayout(stack, START)
      expect(total).toBeLessThanOrEqual(PERSONAL_STACK_MAX_CHIPS)
      expect(total).toBeGreaterThanOrEqual(previous)
      previous = total
    }
    expect(previous).toBe(PERSONAL_STACK_MAX_CHIPS)
  })

  it('stands a big stack in rows of towers, stepped down toward the middle, no wider than two piles', () => {
    const wall = getPersonalStackLayout(8000, START)
    expect(wall.columns).toHaveLength(6)
    expect(new Set(wall.columns.map(entry => entry.x)).size).toBe(2)
    const rows = [...new Set(wall.columns.map(entry => entry.z))].sort((a, b) => b - a)
    expect(rows).toHaveLength(3)
    const height = (z: number) => Math.max(...wall.columns.filter(entry => entry.z === z).map(getColumnTop))
    expect(height(rows[0]!)).toBeGreaterThan(height(rows[1]!))
    expect(height(rows[1]!)).toBeGreaterThan(height(rows[2]!))
  })

  it('respects a height cap and spreads out instead', () => {
    for (const maxLevels of [9, 20, 28]) {
      for (const ratio of [0.5, 1.5, 3, 5, 10, 40]) {
        expect(Math.max(...tops(START * ratio, { maxLevels }))).toBeLessThanOrEqual(maxLevels)
      }
      expect(getPersonalStackLayout(START * 40, START, { maxLevels }).total).toBe(Math.min(PERSONAL_STACK_MAX_CHIPS, maxLevels * 6))
    }
  })

  it('moves the own last chips out from under the rail', () => {
    expect(getPersonalStackLayout(100, START, { standShort: true }).columns[0]!.z).toBeLessThan(getPersonalStackLayout(100, START).columns[0]!.z)
    expect(getPersonalStackLayout(START, START, { standShort: true })).toEqual(getPersonalStackLayout(START, START))
  })
})

function makeChips(count: number) {
  const group = new THREE.Group()
  return Array.from({ length: count }, () => {
    const chip = new THREE.Mesh()
    group.add(chip)
    return chip
  })
}

describe('PersonalChipStack', () => {
  it('drops new chips in and lifts spent chips away without popping', () => {
    const chips = makeChips(PERSONAL_STACK_MAX_CHIPS + 12)
    const stack = new PersonalChipStack(chips, 0.044, 0.042)
    const group = new THREE.Group()
    stack.sync(START, START, 0)
    stack.update(0.001, 0.016, false, group, null)
    // Nothing is visible before its staggered drop starts... then all land.
    for (let time = 0; time < 3; time += 0.05) stack.update(time, 0.05, false, group, null)
    const shown = () => chips.filter(chip => chip.visible).length
    expect(shown()).toBe(stack.count)

    // A bet: the stack shrinks; the leaving chips fade out over a few frames.
    stack.sync(600, START, 3)
    stack.update(3.02, 0.02, false, group, null)
    expect(shown()).toBeGreaterThan(stack.count)
    for (let time = 3.02; time < 5; time += 0.05) stack.update(time, 0.05, false, group, null)
    expect(shown()).toBe(stack.count)
  })

  it('still shows the stack when no frame ran during the drop-in (load hold, hidden tab)', () => {
    const chips = makeChips(PERSONAL_STACK_MAX_CHIPS)
    const stack = new PersonalChipStack(chips, 0.044, 0.042)
    const group = new THREE.Group()
    stack.sync(START, START, 0)
    // The first frame after the sync comes long after the drop-in window closed.
    stack.update(30, 0.016, false, group, null)
    expect(chips.filter(chip => chip.visible).length).toBe(stack.count)
    expect(stack.count).toBeGreaterThan(0)
  })

  it('stacks a little differently for every player (no cloned stacks)', () => {
    const placements = [3, 11, 29].map(seed => {
      const chips = makeChips(PERSONAL_STACK_MAX_CHIPS + 12)
      const stack = new PersonalChipStack(chips, 0.044, 0.042, seed)
      stack.sync(1000, START, 0, { reducedMotion: true })
      return chips.filter(chip => chip.visible).map(chip => `${chip.position.x.toFixed(3)},${chip.position.z.toFixed(3)}`).sort().join('|')
    })
    expect(new Set(placements).size).toBe(placements.length)
  })

  it('keeps chips that still have a place when the stack grows', () => {
    const chips = makeChips(PERSONAL_STACK_MAX_CHIPS + 12)
    const stack = new PersonalChipStack(chips, 0.044, 0.042)
    const group = new THREE.Group()
    stack.sync(1000, START, 0, { reducedMotion: true })
    const before = chips.filter(chip => chip.visible)
    stack.sync(1200, START, 1)
    stack.update(1.01, 0.01, false, group, null)
    // Every chip that was standing is still standing (the new ones are queued).
    expect(before.every(chip => chip.visible)).toBe(true)
  })
})

describe('chip leader hysteresis', () => {
  it('takes the chip lead at a clear margin and keeps it through small swings', () => {
    expect(isClearLeaderStack(1100, 1000, false)).toBe(false)
    expect(isClearLeaderStack(1200, 1000, false)).toBe(true)
    // Once held, the flag stays down to a 4% margin: no flicker pot to pot.
    expect(isClearLeaderStack(1100, 1000, true)).toBe(true)
    expect(isClearLeaderStack(1030, 1000, true)).toBe(false)
    expect(isClearLeaderStack(0, 0, true)).toBe(false)
  })
})

describe('a pot landing on the stack', () => {
  it('grows chip by chip, each one appearing in place at its own moment', () => {
    const chips = Array.from({ length: PERSONAL_STACK_MAX_CHIPS }, () => new THREE.Mesh())
    const stack = new PersonalChipStack(chips, 0.044, 0.042)
    const group = new THREE.Group()
    stack.sync(300, START, 0)
    stack.settle()
    const shown = () => chips.filter(chip => chip.visible).length
    const before = shown()
    stack.sync(1500, START, 10)
    const total = stack.arrivalCount
    expect(total).toBeGreaterThan(5)
    stack.bookArrivals(rank => 11 + rank * 0.1, 10)
    stack.update(10.9, 1 / 60, false, group, null)
    const waiting = shown()
    expect(waiting).toBeLessThanOrEqual(before)
    let last = waiting
    for (let rank = 0; rank < total; rank += 1) {
      const place = stack.getArrivalPoint(rank, new THREE.Vector3())
      stack.update(11 + rank * 0.1 + 0.001, 1 / 60, false, group, null)
      expect(shown()).toBe(last + 1)
      last = shown()
      // It is set down on the spot, never dropped from above.
      expect(chips.some(chip => chip.visible && chip.position.distanceTo(place) < 0.005)).toBe(true)
    }
    stack.update(40, 1 / 60, false, group, null)
    expect(shown()).toBe(stack.count)
  })
})
