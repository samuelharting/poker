import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  PERSONAL_STACK_MAX_CHIPS,
  PersonalChipStack,
  getColumnTop,
  getPersonalStackLayout,
  isClearLeaderStack,
} from '@/components/three/personalChipStack'

const START = 1000

describe('getPersonalStackLayout', () => {
  it('shows nothing for a busted player', () => {
    expect(getPersonalStackLayout(0, START)).toMatchObject({ tier: 'empty', total: 0, columns: [] })
  })

  it('grows through the tiers as the stack grows', () => {
    const tiers = [50, 150, 400, 1000, 1800, 3000, 5000].map(stack => getPersonalStackLayout(stack, START).tier)
    expect(tiers).toEqual(['crumbs', 'short', 'low', 'neat', 'rich', 'towers', 'wall'])
  })

  it('shows a short stack as a sad little pile and a few loose chips, a near-bust one as a chip or two', () => {
    const bust = getPersonalStackLayout(20, START)
    const crumbs = getPersonalStackLayout(60, START)
    const short = getPersonalStackLayout(200, START)
    const low = getPersonalStackLayout(400, START)
    expect(bust.total).toBe(1)
    expect(crumbs.total).toBe(2)
    // Loose chips lie flat on the felt, one each, a chip clear of the pile and of each other.
    for (const layout of [crumbs, short, low]) {
      const loose = layout.columns.filter(entry => entry.key.startsWith('loose'))
      expect(loose.length).toBeGreaterThan(0)
      for (const chip of loose) {
        expect(chip.denominations).toHaveLength(1)
        for (const other of layout.columns) {
          if (other !== chip) expect(Math.hypot(other.x - chip.x, other.z - chip.z)).toBeGreaterThan(0.27)
        }
      }
    }
    expect(short.total).toBeLessThanOrEqual(6)
    expect(Math.max(...short.columns.map(getColumnTop))).toBeLessThanOrEqual(4)
    expect(low.columns.filter(entry => !entry.key.startsWith('loose'))).toHaveLength(2)
    expect(low.total).toBeLessThan(getPersonalStackLayout(START, START).total / 2)
  })

  it('never shrinks as the stack grows and caps the chip count', () => {
    let previous = 0
    for (let stack = 10; stack <= 20000; stack += 10) {
      const { total } = getPersonalStackLayout(stack, START)
      expect(total).toBeLessThanOrEqual(PERSONAL_STACK_MAX_CHIPS)
      // Tier changes may re-shuffle, but the pile never visibly loses much.
      expect(total).toBeGreaterThanOrEqual(previous - 2)
      previous = Math.max(previous, total)
    }
    expect(previous).toBe(PERSONAL_STACK_MAX_CHIPS)
  })

  it('makes the difference dramatic: the buy-in is a few neat piles, 3x and 5x are towers in rows', () => {
    const average = getPersonalStackLayout(START, START)
    const triple = getPersonalStackLayout(3000, START)
    const five = getPersonalStackLayout(5000, START)
    const ten = getPersonalStackLayout(10000, START)
    expect(average.columns).toHaveLength(3)
    expect(Math.max(...average.columns.map(getColumnTop))).toBeLessThanOrEqual(9)
    expect(triple.columns).toHaveLength(6)
    expect(triple.total).toBeGreaterThan(average.total * 2.5)
    expect(five.total).toBeGreaterThan(triple.total)
    expect(ten.total).toBeGreaterThan(five.total)
    expect(ten.total).toBeGreaterThan(average.total * 4)
    // A big stack mixes in the high colours.
    expect(new Set(ten.columns.flatMap(entry => entry.denominations)).size).toBe(5)
  })

  it('grows toward the middle of the table and up, never sideways, and steps down toward the middle', () => {
    const neat = getPersonalStackLayout(START, START)
    const wall = getPersonalStackLayout(8000, START)
    const xs = (layout: typeof wall) => layout.columns.map(entry => entry.x)
    // Two columns wide, whatever the size.
    expect(Math.max(...xs(wall))).toBeCloseTo(Math.max(...xs(neat)), 5)
    expect(Math.min(...xs(wall))).toBeCloseTo(Math.min(...xs(neat)), 5)
    // Three rows, a chip apart, the tallest at the player (the largest z).
    const rows = [...new Set(wall.columns.map(entry => entry.z))].sort((a, b) => b - a)
    expect(rows).toHaveLength(3)
    expect(rows[0]! - rows[2]!).toBeLessThan(0.6)
    const height = (z: number) => Math.max(...wall.columns.filter(entry => entry.z === z).map(getColumnTop))
    expect(height(rows[0]!)).toBeGreaterThan(height(rows[1]!))
    expect(height(rows[1]!)).toBeGreaterThan(height(rows[2]!))
    // No taller than the old tower was: nothing climbs over a seated chest.
    expect(height(rows[0]!)).toBeLessThanOrEqual(27)
  })

  it('sorts rich stacks by denomination', () => {
    const rich = getPersonalStackLayout(2000, START)
    const denominations = rich.columns.map(entry => entry.denominations[0])
    expect(rich.columns).toHaveLength(4)
    expect(denominations).toEqual([...denominations].sort((a, b) => a! - b!))
  })

  it('builds the chip leader a pyramid: a level plinth with a crowned tower on it', () => {
    const plain = getPersonalStackLayout(6000, START)
    const leader = getPersonalStackLayout(6000, START, { leader: true })
    expect(plain.columns.find(entry => entry.key === 'crown')).toBeUndefined()
    const crown = leader.columns.find(entry => entry.key === 'crown')!
    const plinth = leader.columns.slice(0, 4)
    // The plinth is flat, and the crown rests right on top of it.
    expect(new Set(plinth.map(getColumnTop)).size).toBe(1)
    expect(crown.base).toBe(getColumnTop(plinth[0]!))
    expect(crown.denominations.slice(-3)).toEqual([3, 3, 3])
    expect(getColumnTop(crown)).toBeGreaterThan(Math.max(...plain.columns.map(getColumnTop)))
    expect(getColumnTop(crown)).toBeLessThanOrEqual(27)
    expect(leader.total).toBeLessThanOrEqual(PERSONAL_STACK_MAX_CHIPS)
    expect(Math.abs(leader.total - plain.total)).toBeLessThanOrEqual(8)
    // A leader who is not rich yet is stacked like anyone else.
    expect(getPersonalStackLayout(1100, START, { leader: true })).toEqual(getPersonalStackLayout(1100, START))
  })

  it('respects a height cap, crown included', () => {
    for (const leader of [false, true]) {
      const capped = getPersonalStackLayout(8000, START, { maxLevels: 11, leader })
      expect(Math.max(...capped.columns.map(getColumnTop))).toBeLessThanOrEqual(11)
      expect(capped.columns.length).toBeGreaterThanOrEqual(6)
    }
    const crown = getPersonalStackLayout(8000, START, { maxLevels: 11, leader: true }).columns.find(entry => entry.key === 'crown')!
    expect(crown.denominations.at(-1)).toBe(3)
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

describe('round 3: the own short stack, leader hysteresis, height caps', () => {
  const tallest = (layout: ReturnType<typeof getPersonalStackLayout>) => Math.max(...layout.columns.map(getColumnTop))

  it('stands the own short stack up so it shows over the rail, and still grows with the chips', () => {
    let last = 0
    for (const ratio of [0.02, 0.05, 0.1, 0.2, 0.3, 0.5]) {
      const plain = getPersonalStackLayout(START * ratio, START)
      const own = getPersonalStackLayout(START * ratio, START, { standShort: true })
      expect(tallest(own)).toBeGreaterThan(tallest(plain))
      expect(own.tier).toBe(plain.tier)
      expect(tallest(own)).toBeGreaterThanOrEqual(last)
      last = tallest(own)
    }
    // A healthy stack is the same either way.
    expect(getPersonalStackLayout(START, START, { standShort: true })).toEqual(getPersonalStackLayout(START, START))
  })

  it('takes the chip lead at a clear margin and keeps it through small swings', () => {
    expect(isClearLeaderStack(1100, 1000, false)).toBe(false)
    expect(isClearLeaderStack(1200, 1000, false)).toBe(true)
    // Once held, the flag stays down to a 4% margin: no flicker pot to pot.
    expect(isClearLeaderStack(1100, 1000, true)).toBe(true)
    expect(isClearLeaderStack(1030, 1000, true)).toBe(false)
    expect(isClearLeaderStack(0, 0, true)).toBe(false)
  })

  it('never builds over the height cap, leader or not, however rich', () => {
    for (const ratio of [1.5, 3, 5, 10, 40]) {
      for (const leader of [false, true]) {
        for (const maxLevels of [9, 18]) {
          expect(tallest(getPersonalStackLayout(START * ratio, START, { maxLevels, leader }))).toBeLessThanOrEqual(maxLevels)
        }
      }
    }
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
