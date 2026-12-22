import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { CHIP_TRICK_HOLD_AT, CHIP_TRICK_LIFT, CHIP_TRICK_SECONDS, getChipTrickCarry } from '@/components/three/avatarAnimator'
import { StackChipTrick } from '@/components/three/chipTrickStack'
import { PERSONAL_STACK_MAX_CHIPS, PersonalChipStack } from '@/components/three/personalChipStack'

// The owner's rule: after an opponent plays with their chips the stack is exactly the stack it was,
// however the trick ended. (Chips used to be hidden behind stand-ins, and could stay hidden.)
const DT = 1 / 60
const RADIUS = 0.13

function table(money = 1000) {
  const chips = Array.from({ length: PERSONAL_STACK_MAX_CHIPS + 12 }, () => new THREE.Mesh())
  const stack = new PersonalChipStack(chips, RADIUS, 0.026)
  const group = new THREE.Group()
  let time = 0
  const run = (seconds: number, each?: (t: number) => void) => {
    for (let t = 0; t < seconds; t += DT) { time += DT; stack.update(time, DT, false, group, null); each?.(t) }
  }
  stack.sync(money, 1000, 0)
  run(6)
  const look = () => chips.filter(chip => chip.visible).map(chip => [chips.indexOf(chip), Number(chip.userData.denomination), ...chip.position.toArray(), ...chip.quaternion.toArray(), chip.scale.x].map(v => v.toFixed(6)).join()).sort()
  const trick = new StackChipTrick(stack, chips)
  const play = (kind: number, seconds: number) => run(seconds, t => trick.pose(kind, t - CHIP_TRICK_HOLD_AT, CHIP_TRICK_LIFT[kind]!, getChipTrickCarry(t, CHIP_TRICK_SECONDS[kind]!), 3))
  return { chips, stack, trick, run, look, play, now: () => time }
}
const near = new THREE.Vector3(0.3, 0, 0.3)

describe('an idle chip trick and the stack', () => {
  for (const kind of [0, 1]) {
    it(`leaves every chip exactly where it was (kind ${kind})`, () => {
      const t = table()
      const before = t.look()
      expect(t.trick.take(near, 6, RADIUS, t.now())).toBe(true)
      let moved = 0
      for (let round = 0; round < 4; round += 1) {
        t.play(kind, 2.2)
        expect(t.look()).toHaveLength(before.length)
        moved = Math.max(moved, t.look().filter((chip, i) => chip !== before[i]).length)
      }
      expect(moved).toBeGreaterThan(0)
      t.trick.release()
      expect(t.look()).toEqual(before)
    })

    it(`and when a turn cuts it short at any moment (kind ${kind})`, () => {
      const t = table(1700)
      const before = t.look()
      for (let cut = 0.1; cut < CHIP_TRICK_SECONDS[kind]!; cut += 0.23) {
        expect(t.trick.take(near, 6, RADIUS, t.now())).toBe(true)
        t.play(kind, cut)
        t.trick.release()
        expect(t.look(), `cut at ${cut.toFixed(2)}`).toEqual(before)
      }
    })
  }

  it('chips bet or won in the middle of it: the stack ends as one nobody touched', () => {
    for (const [from, to] of [[1000, 600], [1000, 1500], [3000, 0], [6000, 9000], [2000, 1990]] as const) {
      const t = table(from)
      const plain = table(from)
      expect(t.trick.take(near, 6, RADIUS, t.now())).toBe(true)
      t.play(0, 2.3); plain.run(2.3)
      t.stack.sync(to, 1000, t.now(), { leaveDelay: 0.4 }); plain.stack.sync(to, 1000, plain.now(), { leaveDelay: 0.4 })
      if (t.trick.overtaken) t.trick.release()
      else t.play(0, 0.3)
      t.trick.release()
      t.run(4); plain.run(4)
      expect(t.look(), `${from} to ${to}`).toEqual(plain.look())
    }
  })

  it('does not start on a stack whose chips are still moving', () => {
    const t = table()
    t.stack.sync(1600, 1000, t.now())
    expect(t.trick.take(near, 6, RADIUS, t.now())).toBe(false)
  })
})
