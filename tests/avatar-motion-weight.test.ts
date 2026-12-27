import { beforeAll, describe, expect, it, vi } from 'vitest'
import { ArmSeat, DT, loadArmRigs, PEOPLE } from './helpers/armRig'
import { ARM_MOVES, clearDev } from './helpers/armMoves'

/**
 * Opponents move like bodies with weight: a long reach does not throw the head forward in a frame
 * or two, and the elbow does not whirl round the arm as the hand comes back in.
 * (Seat units, about 0.37 m. Before: head 156 a second squared, elbow 388 degrees a second.)
 */
beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', {
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  await loadArmRigs()
}, 120_000)

describe('opponents move with weight', () => {
  for (const name of ['all-in', 'bigwin-rake', 'fold-1', 'call']) {
    it(name, () => {
      const move = ARM_MOVES.find(entry => entry.name === name)!
      for (const seat of [1, 3, 5, 7]) for (const person of PEOPLE) {
        clearDev()
        const sim = new ArmSeat(person, seat)
        for (let i = 0; i < 90; i += 1) sim.step({})
        const last = sim.at('Head').clone()
        const speed = last.clone().setScalar(0)
        const swivel = { L: sim.measure('L').swivel ?? 0, R: sim.measure('R').swivel ?? 0 }
        let headJerk = 0
        let swing = 0
        for (let t = 0; t < 4; t += DT) {
          sim.step(move.input?.(t, sim) ?? {})
          const head = sim.at('Head')
          const now = head.clone().sub(last).divideScalar(DT)
          headJerk = Math.max(headJerk, now.distanceTo(speed) / DT)
          speed.copy(now)
          last.copy(head)
          for (const side of ['L', 'R'] as const) {
            const next = sim.measure(side).swivel ?? swivel[side]
            const turn = Math.abs(((next - swivel[side] + 540) % 360) - 180) / DT
            swing = Math.max(swing, turn)
            swivel[side] = next
          }
        }
        expect.soft(headJerk, `${name} ${person} seat ${seat}: head`).toBeLessThan(45)
        expect.soft(swing, `${name} ${person} seat ${seat}: elbow round the arm`).toBeLessThan(230)
      }
    }, 60_000)
  }
})
