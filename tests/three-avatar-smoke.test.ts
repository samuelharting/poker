import { describe, expect, it } from 'vitest'
import {
  applySmokePose,
  createSeatSmokeState,
  createSmokeRoster,
  getSmokeSpots,
  isSmoking,
  SMOKE_LIGHT_SECONDS,
  SMOKE_MAX_ACTIVE,
  stepSeatSmoke,
  stepSmokeSprings,
  type SeatSmokeInput,
  type SeatSmokeState,
  type SmokeRoster,
} from '@/components/three/avatarSmoke'
import { createHandTarget, HAND_SHAPES } from '@/components/three/avatarHands'
import type { AvatarPose } from '@/components/three/avatarAnimator'

// Smoke breaks: a winner lights up (or takes a long drag), rare random breaks, at most two
// smokers, the cigarette parked for a turn, and no pops anywhere in the motion.

type V = [number, number, number]
const anchors = {
  railR: [0.24, 0.7, -0.75] as V,
  railL: [-0.24, 0.7, -0.75] as V,
  cards: [0, 0.41, -1.57] as V,
  chest: [0, 1.1, -0.42] as V,
  chin: [0, 1.71, -0.6] as V,
  shoulderR: [0.5, 1.31, -0.18] as V,
  shoulderL: [-0.52, 1.32, -0.21] as V,
  stack: [0.67, 0.44, -1.25] as V,
  betSpot: [0, 0.43, -2.48] as V,
  tap: [0.16, 0.4, -1.21] as V,
  board: [0, 0.48, -4.11] as V,
  drinkRest: [-0.66, 0.4, -1.17] as V,
}

const DT = 1 / 60

function makePose(): AvatarPose {
  const zero = (): V => [0, 0, 0]
  return {
    bones: { Torso: zero(), Chest: zero(), Neck: zero(), Head: zero(), ShoulderR: zero(), ShoulderL: zero(), WristR: zero(), WristL: zero() },
    handR: [...anchors.railR] as V,
    handL: [...anchors.railL] as V,
    fingerCurlR: 0.1,
    fingerCurlL: 0.1,
    handShapeR: createHandTarget(),
    handShapeL: createHandTarget(),
    bodyPosition: zero(),
    bodyRotation: zero(),
    cardLift: 0,
    cardCorner: 0,
    cardTap: 0,
    cardSquare: 0,
    cardHold: 0,
    cardGuard: 0,
    cardTouch: 0,
    drinkLift: 0,
    middleFinger: 0,
    elbowOut: 0,
    elbowUp: 0,
    frameR: [0, 0, 0, 0],
    frameL: [0, 0, 0, 0],
    stackGrip: 0,
    headFollow: 0,
    stand: 0, hangR: 0, hangL: 0,
    strideAngle: 0,
    strideSwing: 0,
    walkLock: 0,
    lunge: 0,
    instant: false,
  }
}

function input(id: string, time: number, over: Partial<SeatSmokeInput> = {}): SeatSmokeInput {
  return { id, time, delta: DT, reducedMotion: false, eligible: true, winner: false, winHandsFree: 3, busy: false, urgent: false, quiet: true, ...over }
}

interface Sample {
  time: number
  mode: string
  handL: V
  handR: V
  frameL: number[]
  own: number
  ownR: number
  head: number
}

/** Runs one seat frame by frame; `script` returns the input overrides for each moment. */
function run(
  state: SeatSmokeState,
  roster: SmokeRoster,
  from: number,
  to: number,
  script: (time: number) => Partial<SeatSmokeInput> = () => ({}),
  id = 'p1'
): Sample[] {
  const samples: Sample[] = []
  for (let time = from; time < to; time += DT) {
    const frame = input(id, time, script(time))
    stepSeatSmoke(state, roster, frame)
    stepSmokeSprings(state, DT, frame.reducedMotion)
    const pose = makePose()
    if (!frame.reducedMotion) applySmokePose(state, pose, anchors)
    samples.push({
      time,
      mode: state.mode,
      handL: [...pose.handL] as V,
      handR: [...pose.handR] as V,
      frameL: [...pose.frameL],
      own: state.value.own,
      ownR: state.value.ownR,
      head: pose.bones.Head[0],
    })
  }
  return samples
}

function modesOf(samples: Sample[]) {
  const out: string[] = []
  for (const sample of samples) if (out[out.length - 1] !== sample.mode) out.push(sample.mode)
  return out
}

function dist(a: V, b: V) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** Largest speed (units/s) and largest change of velocity in one frame (units/s^2) of a point. */
function motion(samples: Sample[], pick: (sample: Sample) => V) {
  let speed = 0
  let accel = 0
  for (let index = 2; index < samples.length; index += 1) {
    const a = pick(samples[index - 2]!)
    const b = pick(samples[index - 1]!)
    const c = pick(samples[index]!)
    speed = Math.max(speed, dist(b, c) / DT)
    accel = Math.max(accel, Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1], c[2] - 2 * b[2] + a[2]) / (DT * DT))
  }
  return { speed, accel }
}

describe('smoke break: schedule', () => {
  it('a winner lights up once the win gesture has let go of the hands', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    const samples = run(state, roster, 0, 20, time => ({ winner: time >= 1 && time < 8, winHandsFree: 3 }))
    const lightAt = samples.find(sample => sample.mode === 'light')!.time
    // Win at 1 s, hands free 3 s later, blend-in starts 0.3 s before that.
    expect(lightAt).toBeGreaterThan(3.6)
    expect(lightAt).toBeLessThan(3.8)
    const holdAt = samples.find(sample => sample.mode === 'hold')!.time
    expect(holdAt - lightAt).toBeCloseTo(SMOKE_LIGHT_SECONDS, 1)
    expect(state.lit).toBe(true)
    expect(modesOf(samples).slice(0, 4)).toEqual(['idle', 'light', 'hold', 'drag'])
    expect(roster.active.has('p1')).toBe(true)
  })

  it('already smoking: a win is one long drag, not a second cigarette', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    run(state, roster, 0, 7, time => ({ force: time < DT ? 'win' : null }))
    expect(state.mode).toBe('hold')
    const samples = run(state, roster, 7, 12, time => ({ winner: time >= 7.2 }))
    const drag = samples.filter(sample => sample.mode === 'drag')
    expect(drag.length).toBeGreaterThan(0)
    // A long pull: the ember glows for well over a second.
    expect(drag[drag.length - 1]!.time - drag[0]!.time).toBeGreaterThan(3)
    expect(modesOf(samples)).toEqual(['hold', 'drag', 'hold'])
  })

  it('never more than two smokers; random breaks only start when nobody else smokes', () => {
    const roster = createSmokeRoster()
    const seats = ['a', 'b', 'c', 'd'].map(id => ({ id, state: createSeatSmokeState(id) }))
    let most = 0
    for (let time = 0; time < 30; time += DT) {
      for (const seat of seats) {
        stepSeatSmoke(seat.state, roster, input(seat.id, time, { winner: time >= 1, winHandsFree: 0.5 }))
        stepSmokeSprings(seat.state, DT)
      }
      most = Math.max(most, seats.filter(seat => isSmoking(seat.state)).length)
    }
    expect(most).toBe(SMOKE_MAX_ACTIVE)
    expect(roster.active.size).toBeLessThanOrEqual(SMOKE_MAX_ACTIVE)

    // Random breaks: over ten minutes of four idle seats, never two at once, and somebody smokes.
    const quietRoster = createSmokeRoster()
    const idle = ['e', 'f', 'g', 'h'].map(id => ({ id, state: createSeatSmokeState(id) }))
    let together = 0
    let anyone = false
    const starts = new Map<string, number>()
    for (let time = 0; time < 600; time += 1 / 30) {
      for (const seat of idle) {
        const before = seat.state.mode
        stepSeatSmoke(seat.state, quietRoster, input(seat.id, time, { delta: 1 / 30, quiet: false }))
        stepSmokeSprings(seat.state, 1 / 30)
        if (before === 'idle' && seat.state.mode === 'light' && !starts.has(seat.id)) starts.set(seat.id, time)
      }
      const count = idle.filter(seat => isSmoking(seat.state)).length
      together = Math.max(together, count)
      anyone = anyone || count > 0
    }
    expect(anyone).toBe(true)
    expect(together).toBe(1)
    // Each seat on its own clock.
    const times = [...starts.values()]
    expect(new Set(times.map(time => Math.round(time))).size).toBe(times.length)
  })

  it('their turn: the cigarette is parked in the ashtray, and picked up again afterwards', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    run(state, roster, 0, 7, time => ({ force: time < DT ? 'win' : null }))
    const samples = run(state, roster, 7, 20, time => ({ busy: time >= 7.5 && time < 12 }))
    expect(modesOf(samples)).toEqual(['hold', 'park', 'parked', 'resume', 'hold', 'drag'].slice(0, modesOf(samples).length))
    expect(modesOf(samples).slice(0, 5)).toEqual(['hold', 'park', 'parked', 'resume', 'hold'])
    const parkedAt = samples.find(sample => sample.mode === 'parked')!.time
    const parked = samples.find(sample => sample.mode === 'parked' && sample.time > parkedAt + 0.3)!
    // In the ashtray, still burning, and the arm handed back.
    expect(state.lit).toBe(true)
    expect(parked.own).toBeLessThan(0.05)
    const resume = samples.find(sample => sample.mode === 'resume')!
    expect(resume.time).toBeGreaterThan(13.2)
  })

  it('an action in the middle of lighting: the lighter goes down and the cigarette stays in the lips', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    const samples = run(state, roster, 0, 14, time => ({ force: time < DT ? 'win' : null, urgent: time >= 2.2 && time < 4.5 }))
    const modes = modesOf(samples)
    expect(modes.slice(0, 2)).toEqual(['light', 'lips'])
    // Not lit yet when it was cut short: it is lit afterwards, from the lips.
    expect(modes[2]).toBe('light')
    expect(state.lit).toBe(true)
    const during = samples.filter(sample => sample.time > 3 && sample.time < 4.4)
    expect(Math.max(...during.map(sample => Math.max(sample.own, sample.ownR)))).toBeLessThan(0.05)
  })

  it('stubs it out after a few drags and frees the slot', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    const samples = run(state, roster, 0, 120, time => ({ force: time < DT ? 'win' : null }))
    const modes = modesOf(samples)
    expect(modes).toContain('stub')
    expect(modes[modes.length - 1]).toBe('idle')
    expect(modes.filter(mode => mode === 'drag').length).toBeGreaterThanOrEqual(3)
    expect(state.lit).toBe(false)
    expect(roster.active.size).toBe(0)
  })

  it('reduced motion: no arm motion at all, the cigarette just rests lit in the ashtray', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    const samples = run(state, roster, 0, 12, time => ({ reducedMotion: true, winner: time >= 1, winHandsFree: 2 }))
    expect(modesOf(samples)).toEqual(['idle', 'parked'])
    expect(state.lit).toBe(true)
    expect(state.value.sTray).toBe(1)
    for (const sample of samples) {
      expect(sample.handL).toEqual(anchors.railL)
      expect(sample.handR).toEqual(anchors.railR)
    }
  })

  it('a seat that is not smoking leaves the pose alone', () => {
    const state = createSeatSmokeState('p1')
    stepSeatSmoke(state, createSmokeRoster(), input('p1', 1))
    stepSmokeSprings(state, DT)
    const pose = makePose()
    const shape = pose.handShapeL
    applySmokePose(state, pose, anchors)
    expect(pose).toEqual({ ...makePose(), handShapeL: pose.handShapeL, handShapeR: pose.handShapeR })
    expect(pose.handShapeL).toBe(shape)
  })
})

describe('smoke break: motion', () => {
  it('every frame of a whole session is smooth (no pops), interruptions included', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    const samples = [
      ...run(state, roster, 0, 9, time => ({ force: time < DT ? 'win' : null })),
      // A turn in the middle of a drag, then free again, then a long drag, then put out.
      ...run(state, roster, 9, 40, time => ({
        force: Math.abs(time - 9.5) < DT / 2 ? 'drag' : Math.abs(time - 22) < DT / 2 ? 'big' : Math.abs(time - 30) < DT / 2 ? 'stub' : null,
        busy: time >= 10.6 && time < 14,
      })),
    ]
    expect(modesOf(samples)).toEqual(expect.arrayContaining(['light', 'hold', 'drag', 'park', 'parked', 'resume', 'stub']))
    for (const pick of [(sample: Sample) => sample.handL, (sample: Sample) => sample.handR]) {
      const { speed, accel } = motion(samples, pick)
      // A relaxed arm: under about 1.3 m/s, and no single-frame jump (a 2 cm pop would be 70+).
      expect(speed).toBeLessThan(3.6)
      expect(accel).toBeLessThan(40)
    }
    for (let index = 1; index < samples.length; index += 1) {
      const a = samples[index - 1]!
      const b = samples[index]!
      for (let axis = 0; axis < 4; axis += 1) expect(Math.abs(b.frameL[axis]! - a.frameL[axis]!)).toBeLessThan(0.12)
      expect(Math.abs(b.head - a.head)).toBeLessThan(0.006)
    }
  })

  it('blends in and out of the pose in a quarter to four tenths of a second', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    const samples = run(state, roster, 0, 9, time => ({ force: time < DT ? 'win' : null, busy: time >= 7 }))
    const ease = (value: number) => value * value * (3 - 2 * value)
    const crossing = (list: Sample[], level: number, rising: boolean) =>
      list.find(sample => (rising ? ease(sample.own) >= level : ease(sample.own) <= level))!.time
    const blendIn = crossing(samples, 0.95, true) - crossing(samples, 0.05, true)
    expect(blendIn).toBeGreaterThan(0.2)
    expect(blendIn).toBeLessThan(0.42)
    const after = samples.filter(sample => sample.mode === 'park' || sample.mode === 'parked')
    const letGo = after.filter(sample => sample.time > after[0]!.time + 0.8)
    const blendOut = crossing(letGo, 0.05, false) - crossing(letGo, 0.95, false)
    expect(blendOut).toBeGreaterThan(0.2)
    expect(blendOut).toBeLessThan(0.42)
  })

  it('the cigarette hand goes up to the mouth and the head tips back to blow the smoke out', () => {
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    run(state, roster, 0, 7, time => ({ force: time < DT ? 'win' : null }))
    const samples = run(state, roster, 7, 12, time => ({ force: Math.abs(time - 7.1) < DT / 2 ? 'big' : null }))
    const top = samples.reduce((best, sample) => (sample.handL[1] > best.handL[1] ? sample : best))
    expect(top.handL[1]).toBeGreaterThan(anchors.chin[1] - 0.4)
    expect(Math.abs(top.handL[0])).toBeLessThan(0.3)
    expect(state.exhaleAt).toBeGreaterThan(top.time)
    expect(state.exhaleBig).toBe(true)
    // Head back (negative pitch) around the exhale.
    expect(Math.min(...samples.map(sample => sample.head))).toBeLessThan(-0.1)
    // The ember flared on the drag.
    expect(state.burn).toBeGreaterThan(0.05)
  })

  it('uses its own hand shapes and never writes into the animator hand target', () => {
    for (const id of ['cig', 'lighter', 'lighterStrike', 'cupFlame']) expect(HAND_SHAPES).toContain(id)
    const state = createSeatSmokeState('p1')
    const roster = createSmokeRoster()
    run(state, roster, 0, 7, time => ({ force: time < DT ? 'win' : null }))
    const pose = makePose()
    const animatorTarget = pose.handShapeL
    const before = Array.from(animatorTarget.weights)
    applySmokePose(state, pose, anchors)
    expect(Array.from(animatorTarget.weights)).toEqual(before)
    expect(pose.handShapeL).not.toBe(animatorTarget)
    expect(pose.handShapeL.weights[HAND_SHAPES.indexOf('cig')]).toBeGreaterThan(0.9)
    const total = Array.from(pose.handShapeL.weights).reduce((sum, weight) => sum + weight, 0)
    expect(total).toBeCloseTo(1, 4)
  })
})

describe('smoke break: props on the rail', () => {
  it('ashtray, pack and lighter sit on the rail, clear of the cards, the chips and the drink', () => {
    const spots = getSmokeSpots(anchors, { tray: [0, 0, 0], pack: [0, 0, 0], lighter: [0, 0, 0] })
    const flat = (a: V, b: V) => Math.hypot(a[0] - b[0], a[2] - b[2])
    for (const spot of [spots.tray, spots.pack, spots.lighter]) {
      expect(flat(spot, anchors.cards)).toBeGreaterThan(0.55)
      expect(flat(spot, anchors.stack)).toBeGreaterThan(0.3)
      expect(flat(spot, anchors.drinkRest)).toBeGreaterThan(0.2)
      // On the rail (behind the felt edge), and inside this seat's own width.
      expect(spot[2]).toBeGreaterThan(anchors.tap[2] + 0.1)
      expect(Math.abs(spot[0])).toBeLessThan(0.94)
    }
    // Ashtray on the cigarette hand's side, lighter on the other.
    expect(spots.tray[0]).toBeLessThan(anchors.railL[0])
    expect(spots.lighter[0]).toBeGreaterThan(anchors.railR[0])
  })
})
