import { beforeAll, describe, expect, it, vi } from 'vitest'
import { getBetLetGoAt, getBetTempo, sampleBetCarry, type BetCarryPlan } from '@/components/three/avatarBetCarry'
import { ArmSeat, DT, loadArmRigs, PEOPLE } from './helpers/armRig'
import { clearDev } from './helpers/armMoves'

/**
 * An opponent's hand is really on the chips it bets, from the moment they leave the stack until it
 * lets them go, however tall the stack (the chips ride avatarBetCarry's curve, as in the room).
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

const RADIUS = 0.13

function planFor(sim: ArmSeat, stackTop: number, height: number): BetCarryPlan {
  const { stack, betSpot } = sim.anchors
  const floor = stack[1] - 0.06
  const { depart, pace } = getBetTempo(sim.fixture.id)
  return { from: [stack[0] - 0.066, floor + stackTop, stack[2] - 0.034], to: [betSpot[0], floor, betSpot[2]], floor, height, spread: 0, size: 0.4, depart, travel: pace }
}

/** Signed gap from a fingertip to a squat cylinder of chips (negative = inside). */
function gapTo(p: { x: number; y: number; z: number }, base: [number, number, number], height: number) {
  const side = Math.hypot(p.x - base[0], p.z - base[2]) - RADIUS
  const up = Math.max(base[1] - p.y, p.y - base[1] - height)
  return side > 0 || up > 0 ? Math.hypot(Math.max(0, side), Math.max(0, up)) : Math.max(side, up)
}

describe('opponents bet with a hand on the chips', () => {
  for (const cue of ['call', 'raise'] as const) for (const top of [0, 0.06, 0.2, 0.38, 0.5]) {
    it(`${cue} off a stack ${top} high`, () => {
      for (const seat of [1, 2, 3, 4, 5, 6, 7]) {
        clearDev()
        const person = PEOPLE[seat % 4]!
        const sim = new ArmSeat(person, seat)
        for (let i = 0; i < 180; i += 1) sim.step({ stackHeight: top })
        const plan = planFor(sim, top, 0.084)
        sim.state.betCarry = plan
        sim.state.betCarryKey = 'bet-1'
        const letGo = plan.depart + getBetLetGoAt(plan)
        const base: [number, number, number] = [0, 0, 0]
        const at: string[] = []
        for (let t = 0; t < 2.6; t += DT) {
          sim.step({ cue, cueActive: t < 0.98, cueElapsedMs: t * 1000, actionKey: 'bet-1', wagerIntensity: 0.4, stackHeight: top })
          if (t < plan.depart || t > letGo - 0.05) continue
          sampleBetCarry(plan, t - plan.depart, base)
          const tips = ['Index4R', 'Middle4R', 'Ring4R', 'Thumb3R'].map(name => gapTo(sim.at(name), base, plan.height))
          if (process.env.SHOW && Math.round(t / DT) % 5 === 0) at.push(`${t.toFixed(2)}:${tips.map(g => g.toFixed(2)).join('/')}`)
          const name = `seat ${seat} ${person} at ${t.toFixed(2)} ${tips.map(g => g.toFixed(3))}`
          expect.soft(Math.min(tips[0]!, tips[1]!), name).toBeLessThan(0.06)
          expect.soft(tips[3], name).toBeLessThan(0.08)
          expect.soft(Math.min(...tips), name).toBeGreaterThan(-0.05)
        }
        if (process.env.SHOW) process.stderr.write(`${cue} ${top} s${seat} ${plan.depart.toFixed(2)} ${at.join('  ')}\n`)
      }
    })
  }
})
