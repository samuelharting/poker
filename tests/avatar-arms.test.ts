import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { ArmRecorder, ArmSeat, DT, loadArmRigs, PEOPLE, type ArmReport } from './helpers/armRig'
import { ARM_MOVES, clearDev, DEV } from './helpers/armMoves'
import { PunchScene, SmokeScene } from './helpers/armPranks'

/**
 * Every move an opponent's arms can make, on the real bodies at a side seat and a middle seat,
 * measured frame by frame: nothing may jump, bend past a human range, or pass through the body,
 * the head or the rail. (The owner: "the arms are always doing weird stuff." This is the check that
 * found why; a new move that trips it is not ready.) Units: seat units, about 0.37 m each.
 */
interface Limits { elbowSpeed: number; speed: number; accel: number; bend: number; inChest: number; inHead: number; inRail: number; rollIn: number; rollOut: number }
const CALM: Limits = { elbowSpeed: 5, speed: 6.2, accel: 200, bend: 62, inChest: 0.05, inHead: 0.03, inRail: 0.08, rollIn: 95, rollOut: 60 }
/** The all-in shove is meant to be fast; the raised finger turns the palm right round. */
const OWN: Record<string, Partial<Limits>> = {
  'all-in': { speed: 8, accel: 300, elbowSpeed: 5.4 }, 'allin-conviction': { speed: 8, accel: 300, elbowSpeed: 5.4 }, 'allin-nervous': { speed: 8, accel: 300, elbowSpeed: 5.4 },
  'flip-off-left': { rollOut: 125 }, 'flip-off-right': { rollOut: 125 },
}

function check(name: string, r: ArmReport, limits: Limits) {
  const say = (key: string) => `${name}: ${key} at ${r.when[key] ?? '?'}`
  for (const key of ['elbowSpeed', 'speed', 'accel', 'bend', 'inChest', 'inHead', 'inRail'] as const) expect.soft(r[key], say(key)).toBeLessThan(limits[key])
  expect.soft(-r.roll[0], say('roll-')).toBeLessThan(limits.rollIn)
  expect.soft(r.roll[1], say('roll+')).toBeLessThan(limits.rollOut)
}

beforeAll(async () => {
  vi.stubGlobal('self', globalThis)
  vi.stubGlobal('document', {
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }),
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  await loadArmRigs()
}, 120_000)
afterEach(() => { clearDev(); delete DEV.__animQuiet })

describe('opponents\' arms', { timeout: 120_000 }, () => {
  ARM_MOVES.forEach((move, index) => {
    it(move.name, () => {
      // Two bodies per move, turn about, so the four of them share the list.
      for (const [k, seat] of [1, 4].entries()) {
        const person = PEOPLE[(index + k * 2 + 1) % PEOPLE.length]!
        clearDev()
        const sim = new ArmSeat(person, seat)
        for (let i = 0; i < 180; i += 1) sim.step()
        move.setup?.(sim)
        const record = new ArmRecorder(sim)
        const flip = move.name.startsWith('flip-off') ? (move.name.endsWith('left') ? [-2, 1.7, -2] : [2, 1.7, -2]) as [number, number, number] : null
        for (let t = 0; t < move.seconds; t += DT) {
          const on = flip && t < 3.2
          sim.step({ ...(move.input?.(t, sim) ?? {}), ...(on ? { flipOff: { elapsed: t, target: flip } } : {}) }, on ? flip : null)
          record.add(t)
        }
        check(`${move.name} (${person}, seat ${seat})`, record.report, { ...CALM, ...OWN[move.name] })
      }
    })
  })

  it('at rest the arms are quiet: a hand hardly moves for half a minute', () => {
    for (const [k, person] of PEOPLE.entries()) {
      clearDev()
      const sim = new ArmSeat(person, k + 2)
      for (let i = 0; i < 240; i += 1) sim.step()
      const record = new ArmRecorder(sim)
      for (let t = 0; t < 30; t += DT) { sim.step(); record.add(t) }
      expect(record.report.speed, person).toBeLessThan(0.35)
      expect(record.report.elbowSpeed, person).toBeLessThan(0.6)
      expect(record.report.inChest, person).toBeLessThan(0.05)
    }
  })

  it('folded, the forearms stay on the rail and out of the body', () => {
    clearDev()
    const sim = new ArmSeat('male-adult-04', 3)
    for (let i = 0; i < 180; i += 1) sim.step()
    for (let i = 0; i < 240; i += 1) sim.step({ folded: true, hasCards: false })
    for (const side of ['R', 'L'] as const) {
      const arm = sim.measure(side)
      expect(arm.inChest).toBeLessThan(0.03)
      expect(Math.abs(arm.wrist.y - sim.anchors.railR[1])).toBeLessThan(0.12)
    }
  })

  it('the cigarette: elbow under the shoulder, filter on the lips, nothing through the face or chest', () => {
    for (const [person, seat] of [['male-adult-04', 4], ['business-male-05', 1], ['male-adult-18', 5]] as const) {
      clearDev()
      const scene = new SmokeScene(person, seat)
      const record = new ArmRecorder(scene.sim)
      for (let t = 0; t < 14; t += DT) {
        if (Math.abs(t - 7) < DT / 2) scene.force = 'drag'
        if (Math.abs(t - 11) < DT / 2) scene.force = 'stub'
        scene.step()
        record.add(t)
        if (Math.abs(t - 8.2) < DT / 2) {
          const arm = scene.sim.measure('L')
          expect(scene.smoke.lipGap, person).toBeLessThan(0.02)
          expect(arm.elbow.y, person).toBeLessThan(arm.wrist.y - 0.35)
          expect(arm.elbow.x, person).toBeLessThan(scene.sim.anchors.shoulderL[0] + 0.3)
        }
      }
      check(`cigarette (${person})`, record.report, { ...CALM, elbowSpeed: 6, rollOut: 120 })
    }
  })

  const lands = (from: number, to: number) => {
    clearDev()
    const scene = new PunchScene(PEOPLE[from % 4]!, from, PEOPLE[to % 4]!, to)
    const thrower = new ArmRecorder(scene.thrower)
    const target = new ArmRecorder(scene.target)
    let closest = 9
    let when = 0
    let arm = 0
    let impact = 0
    while (scene.t < 9) {
      const told = scene.step()
      if (!told.thrower && !told.target && scene.t > 4) break
      thrower.add(scene.t)
      target.add(scene.t)
      const cheek = scene.target.bone('Head').getWorldPosition(scene.target.root.position.clone())
      cheek.y += 0.16
      const gap = scene.thrower.bone('Middle2R').getWorldPosition(cheek.clone()).distanceTo(cheek)
      if (told.target?.punchedElapsed == null && gap < closest) { closest = gap; when = scene.t; arm = scene.thrower.measure('R').elbowAngle }
      if (!impact && told.target?.punchedElapsed != null) impact = scene.t
    }
    return { thrower: thrower.report, target: target.report, closest, arm, lead: impact - when }
  }

  it('one player punching a neighbour: the fist meets the head with a long arm, on the beat, and goes through nobody', () => {
    for (const [from, to] of [[3, 4], [4, 3], [1, 2], [2, 1], [6, 7], [7, 6], [5, 4]] as const) {
      const { thrower, target, closest, arm, lead } = lands(from, to)
      const name = `${from} hits ${to}`
      expect.soft(closest, name).toBeLessThan(0.3)
      expect.soft(arm, name).toBeGreaterThan(108)
      expect.soft(Math.abs(lead), name).toBeLessThan(0.06)
      check(`${name}, thrower`, thrower, { elbowSpeed: 21, speed: 21, accel: 520, bend: 62, inChest: 0.13, inHead: 0.03, inRail: 0.12, rollIn: 95, rollOut: 125 })
      check(`${name}, target`, target, { ...CALM, elbowSpeed: 7, accel: 220 })
    }
  })

  it('and across the table: they walk round without the body or the arms whipping about', () => {
    for (const [from, to] of [[3, 6], [6, 3], [1, 7], [7, 1], [2, 5]] as const) {
      const { thrower, closest, arm, lead } = lands(from, to)
      const name = `${from} walks to ${to}`
      expect.soft(closest, name).toBeLessThan(0.3)
      expect.soft(arm, name).toBeGreaterThan(95)
      expect.soft(Math.abs(lead), name).toBeLessThan(0.06)
      // (In the seat's space, so this includes the walk and the turns themselves; it used to be 126.)
      expect.soft(thrower.elbowSpeed, `${name} ${thrower.when.elbowSpeed}`).toBeLessThan(45)
      expect.soft(thrower.speed, name).toBeLessThan(32)
      expect.soft(thrower.inChest, `${name} ${thrower.when.inChest}`).toBeLessThan(0.25)
    }
  })
})
