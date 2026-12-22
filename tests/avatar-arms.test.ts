import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { ArmRecorder, ArmSeat, DT, loadArmRigs, PEOPLE, type ArmReport } from './helpers/armRig'
import { ARM_MOVES, clearDev, DEV } from './helpers/armMoves'
import { PunchScene, SmokeScene } from './helpers/armPranks'
import { applySeatMove, createSeatMoveFrame, getSeatMoveSeconds, sampleSeatMove } from '@/components/three/seatArrival'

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

  it('no finger goes through the table, and a hand kept on the cards really lies on them', () => {
    const joints = ['Index', 'Middle', 'Ring', 'Pinky'].flatMap(name => [`${name}3`, `${name}4`]).concat('Thumb3')
    for (const [index, move] of ARM_MOVES.entries()) {
      clearDev()
      const sim = new ArmSeat(PEOPLE[(index + 1) % PEOPLE.length]!, index % 2 ? 1 : 4)
      for (let i = 0; i < 180; i += 1) sim.step()
      move.setup?.(sim)
      const { cards, railR } = sim.anchors
      let deep = 0
      let when = ''
      for (let t = 0; t < move.seconds; t += DT) {
        sim.step(move.input?.(t, sim) ?? {})
        for (const side of ['R', 'L']) for (const joint of joints) {
          const p = sim.at(joint + side)
          if (p.z > railR[2] - 0.36 || cards[1] - 0.02 - p.y <= deep) continue
          deep = cards[1] - 0.02 - p.y
          when = `${joint}${side} at ${t.toFixed(2)}`
        }
      }
      expect.soft(deep, `${move.name}: ${when}`).toBeLessThan(0.03)
    }
    for (const person of PEOPLE) for (const rest of [1, 3]) for (const hand of [1, -1] as const) {
      clearDev()
      DEV.__cardRest = rest
      const sim = new ArmSeat(person, 4)
      sim.state.cardHand = hand
      for (let i = 0; i < 260; i += 1) sim.step()
      const { cards } = sim.anchors
      const tips = ['Index4', 'Middle4', 'Ring4'].map(name => sim.at(name + (hand > 0 ? 'R' : 'L')))
      const name = `${person} rest ${rest} ${hand > 0 ? 'right' : 'left'}`
      expect.soft(Math.min(...tips.map(p => p.y)) - cards[1], name).toBeGreaterThan(0)
      expect.soft(Math.min(...tips.map(p => p.y)) - cards[1], name).toBeLessThan(0.07)
      // Out in front of the hand, not folded away under it.
      expect.soft(sim.at(`Wrist${hand > 0 ? 'R' : 'L'}`).z - Math.min(...tips.map(p => p.z)), name).toBeGreaterThan(0.24)
    }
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

  it('walking in and out: long swinging arms with the elbow by the ribs, one hand on the chair', () => {
    for (const leaving of [false, true]) for (const from of [{ x: 7, z: 3 }, { x: -6, z: 2 }]) {
      clearDev()
      const sim = new ArmSeat('male-adult-12', 4)
      const frame = createSeatMoveFrame()
      const total = getSeatMoveSeconds(from, leaving)
      let t = 0
      sim.overlay = pose => { sampleSeatMove(t, leaving, from, frame); applySeatMove(pose, frame, sim.anchors.shoulderR, sim.anchors.bodyZ ?? 0) }
      for (let i = 0; i < 60; i += 1) sim.step({ hasCards: false })
      let swing = [9, -9]
      let held = 0
      for (; t < total; t += DT) {
        sim.step({ hasCards: false })
        const name = `${leaving ? 'out' : 'in'} from ${from.x} at ${t.toFixed(2)}`
        const free = sim.measure(frame.chairHand > 0 ? 'L' : 'R')
        const holding = sim.measure(frame.chairHand > 0 ? 'R' : 'L')
        expect.soft(free.inChest, name).toBeLessThan(0.05)
        expect.soft(free.bend, name).toBeLessThan(62)
        if (frame.walk < 0.99 || t < 0.4) continue
        // The upper arm hangs (it used to stick out level, hands by the hips), the hand swings past the leg.
        expect.soft(Math.hypot(free.elbow.x - free.shoulder.x, free.elbow.z - free.shoulder.z), name).toBeLessThan(0.52)
        expect.soft(free.elbowAngle, name).toBeGreaterThan(118)
        const forward = -(free.wrist.x - free.shoulder.x) * Math.sin(frame.yaw) - (free.wrist.z - free.shoulder.z) * Math.cos(frame.yaw)
        swing = [Math.min(swing[0]!, forward), Math.max(swing[1]!, forward)]
        if (Math.abs(holding.wrist.y - 1.56) < 0.08) held += DT
      }
      expect(swing[1]! - swing[0]!).toBeGreaterThan(0.5)
      expect(held).toBeGreaterThan(0.6)
    }
  })

  it('a hand drawn slowly up to the face and past its middle never jumps to the other side', () => {
    clearDev()
    const sim = new ArmSeat('male-adult-18', 5)
    let t = 0
    sim.overlay = pose => {
      const head = sim.at('Head')
      pose.handL = [head.x + 0.1, head.y + 0.13, head.z - 0.42 + 0.3 * (0.5 - 0.5 * Math.cos(t * 1.4))]
    }
    for (let i = 0; i < 90; i += 1) sim.step()
    const record = new ArmRecorder(sim)
    for (; t < 9; t += DT) { sim.step(); record.add(t, ['L']) }
    expect(record.report.speed, record.report.when.speed).toBeLessThan(1.6)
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

  /** The punching arm between the wind-up and the recoil: elbow over the fist, ahead of it, chin to shoulder, stretch, wrist and fold. */
  interface PunchForm { elbowUp: number; elbowAhead: number; hunch: number; stretch: number; wrist: number; flip: number; snap: number }
  const goodForm = (form: PunchForm, name: string) => {
    // The elbow stays under and behind the fist, and never swaps sides.
    expect.soft(form.elbowUp, `${name} elbow up`).toBeLessThan(-0.08)
    expect.soft(form.elbowAhead, `${name} elbow ahead`).toBeLessThan(0.12)
    expect.soft(form.flip, `${name} elbow turns per frame`).toBeLessThan(22)
    // No hump: the shoulder stays well under the head. A long arm, never a locked one; a straight wrist.
    expect.soft(form.hunch, `${name} shoulder`).toBeGreaterThan(0.3)
    expect.soft(form.stretch, `${name} stretch`).toBeLessThan(0.98)
    expect.soft(form.wrist, `${name} wrist`).toBeLessThan(25)
    // The head goes as the fist gets there: within two frames.
    expect.soft(Math.abs(form.snap), `${name} head snap`).toBeLessThan(0.035)
  }

  const lands = (from: number, to: number) => {
    clearDev()
    const scene = new PunchScene(PEOPLE[from % 4]!, from, PEOPLE[to % 4]!, to)
    const thrower = new ArmRecorder(scene.thrower)
    const target = new ArmRecorder(scene.target)
    let closest = 9
    let when = 0
    let arm = 0
    let impact = 0
    const form: PunchForm = { elbowUp: -9, elbowAhead: -9, hunch: 9, stretch: 0, wrist: 0, flip: 0, snap: 0 }
    let bent: THREE.Vector3 | null = null
    let headWas: THREE.Vector3 | null = null
    while (scene.t < 9) {
      const told = scene.step()
      if (!told.thrower && !told.target && scene.t > 4) break
      thrower.add(scene.t)
      target.add(scene.t)
      const cheek = scene.target.bone('Head').getWorldPosition(scene.target.root.position.clone())
      cheek.y += 0.16
      const gap = scene.thrower.bone('Middle2R').getWorldPosition(cheek.clone()).distanceTo(cheek)
      if (!form.snap && gap < closest) { closest = gap; when = scene.t; arm = scene.thrower.measure('R').elbowAngle }
      if (!impact && told.target?.punchedElapsed != null) impact = scene.t
      const beat = told.thrower?.punch?.beat ?? 0
      if (beat > 0.95 && beat < 1.65) {
        const m = scene.thrower.measure('R')
        const line = m.wrist.clone().sub(m.shoulder)
        const flat = line.clone().setY(0).normalize()
        form.elbowUp = Math.max(form.elbowUp, m.elbow.y - m.wrist.y)
        form.elbowAhead = Math.max(form.elbowAhead, m.elbow.clone().sub(m.wrist).dot(flat))
        form.hunch = Math.min(form.hunch, scene.thrower.at('Head').y - m.shoulder.y)
        form.stretch = Math.max(form.stretch, m.stretch)
        form.wrist = Math.max(form.wrist, m.bend)
        line.normalize()
        const fold = m.elbow.clone().sub(m.shoulder)
        fold.addScaledVector(line, -fold.dot(line)).normalize()
        if (bent) form.flip = Math.max(form.flip, THREE.MathUtils.radToDeg(bent.angleTo(fold)))
        bent = fold
      }
      const head = scene.target.at('Head')
      if (!form.snap && headWas && head.distanceTo(headWas) > 0.02 && impact) form.snap = scene.t
      headWas = head
    }
    return { thrower: thrower.report, target: target.report, closest, arm, lead: impact - when, form: { ...form, snap: form.snap - when } }
  }

  it('one player punching a neighbour: the fist meets the head with a long arm, on the beat, and goes through nobody', () => {
    for (const [from, to] of [[3, 4], [4, 3], [1, 2], [2, 1], [6, 7], [7, 6], [5, 4]] as const) {
      const { thrower, target, closest, arm, lead, form } = lands(from, to)
      const name = `${from} hits ${to}`
      goodForm(form, name)
      expect.soft(closest, name).toBeLessThan(0.32)
      expect.soft(arm, name).toBeGreaterThan(108)
      expect.soft(Math.abs(lead), name).toBeLessThan(0.08)
      check(`${name}, thrower`, thrower, { elbowSpeed: 21, speed: 21, accel: 560, bend: 62, inChest: 0.13, inHead: 0.03, inRail: 0.12, rollIn: 95, rollOut: 125 })
      check(`${name}, target`, target, { ...CALM, elbowSpeed: 7, accel: 220 })
    }
  })

  it('and across the table: they walk round without the body or the arms whipping about', () => {
    for (const [from, to] of [[3, 6], [6, 3], [1, 7], [7, 1], [2, 5]] as const) {
      const { thrower, closest, arm, lead, form } = lands(from, to)
      const name = `${from} walks to ${to}`
      goodForm(form, name)
      expect.soft(closest, name).toBeLessThan(0.32)
      expect.soft(arm, name).toBeGreaterThan(95)
      expect.soft(Math.abs(lead), name).toBeLessThan(0.08)
      // (In the seat's space, so this includes the walk and the turns themselves; it used to be 126.)
      expect.soft(thrower.elbowSpeed, `${name} ${thrower.when.elbowSpeed}`).toBeLessThan(45)
      expect.soft(thrower.speed, name).toBeLessThan(32)
      expect.soft(thrower.inChest, `${name} ${thrower.when.inChest}`).toBeLessThan(0.25)
    }
  })
})
