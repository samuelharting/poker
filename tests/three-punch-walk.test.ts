import { describe, expect, it } from 'vitest'
import { computeAvatarTargetPose, createAvatarAnimatorState, getPunchWalkFrame, type AvatarAnimatorInput } from '@/components/three/avatarAnimator'
import {
  getPunchBeatTime,
  getPunchGestureSeconds,
  getPunchImpactAt,
  getPunchWalkProgress,
  getPunchWalkSecondsForLength,
  planPunchWalkWorld,
  PUNCH_ARM_REACH,
  PUNCH_CHEEK_DROP,
  PUNCH_CHEEK_IN,
  PUNCH_FIST_LENGTH,
  PUNCH_IMPACT_AT,
  PUNCH_IMPACT_HOLD_END,
  PUNCH_SIT_START,
  PUNCH_STAND_END,
  PUNCH_TOTAL_SECONDS,
  type PunchWalk,
} from '@/components/three/prankTimeline'

// World seat roots (x, z) as the room lays them out (hero at the bottom).
const SEATS: Record<number, [number, number]> = {
  1: [-5.28, -1.27],
  2: [-4.12, -2.75],
  3: [-2.26, -3.75],
  4: [0, -4.11],
  5: [2.26, -3.75],
  6: [4.12, -2.75],
  7: [5.28, -1.27],
}

/** Seat space for a seat facing the table centre: -z toward the centre. */
function toSeatSpace(seat: [number, number], p: [number, number]): [number, number] {
  const yaw = Math.atan2(-seat[0], -seat[1])
  const dx = p[0] - seat[0]
  const dz = p[1] - seat[1]
  // Undo the seat's yaw (forward (0,0,-1) turned by yaw points at the centre).
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return [dx * c - dz * s, dx * s + dz * c]
}

function plan(from: number, to: number): PunchWalk | null {
  const world = planPunchWalkWorld(SEATS[from]!, SEATS[to]!, Object.values(SEATS))
  if (!world) return null
  const path = world.path.map((p) => toSeatSpace(SEATS[from]!, p))
  const lengths = [0]
  for (let i = 1; i < path.length; i += 1) lengths.push(lengths[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]))
  const total = lengths[lengths.length - 1]!
  const spot = toSeatSpace(SEATS[from]!, world.spot)
  const ahead = toSeatSpace(SEATS[from]!, [world.spot[0] + Math.cos(world.facing), world.spot[1] + Math.sin(world.facing)])
  return { seconds: getPunchWalkSecondsForLength(total), path, lengths, total, spot, spotYaw: Math.atan2(-(ahead[0] - spot[0]), -(ahead[1] - spot[1])) }
}

describe('far-seat punch walk (round 11)', () => {
  it('neighbours side-step; seats further apart walk', () => {
    expect(planPunchWalkWorld(SEATS[3]!, SEATS[4]!)).toBeNull()
    expect(planPunchWalkWorld(SEATS[1]!, SEATS[2]!)).toBeNull()
    expect(planPunchWalkWorld(SEATS[3]!, SEATS[5]!)).not.toBeNull()
    expect(planPunchWalkWorld(SEATS[1]!, SEATS[7]!)).not.toBeNull()
  })

  it('goes round the outside, behind every chair, and stops between two chairs beside the target', () => {
    for (const [from, to] of [[1, 5], [3, 5], [1, 7], [6, 2], [2, 7]] as const) {
      const world = planPunchWalkWorld(SEATS[from]!, SEATS[to]!, Object.values(SEATS))!
      // Every arc point is outside the seat ring by about a metre.
      for (const p of world.path.slice(2, -1)) {
        const k = Math.hypot(p[0] / 5.45, p[1] / 4.12)
        expect(k).toBeGreaterThan(1.15)
        // Never through another seat (the chair and its sitter).
        for (const seat of Object.values(SEATS)) expect(Math.hypot(p[0] - seat[0], p[1] - seat[1])).toBeGreaterThan(0.9)
      }
      // Leaving the seat: a sideways step into the gap first, clear of the own pushed-back chair.
      const own = SEATS[from]!
      const beside = world.path[1]!
      expect(Math.hypot(beside[0] - own[0], beside[1] - own[1])).toBeGreaterThan(0.5)
      expect(Math.hypot(beside[0], beside[1])).toBeLessThan(Math.hypot(own[0], own[1]) + 0.35)
      // The spot is about a metre from the target seat, and clear of the other chairs.
      const t = SEATS[to]!
      const dT = Math.hypot(world.spot[0] - t[0], world.spot[1] - t[1])
      expect(dT).toBeGreaterThan(0.88)
      expect(dT).toBeLessThan(1.25)
      for (const [n, seat] of Object.entries(SEATS)) {
        if (Number(n) === to) continue
        expect(Math.hypot(world.spot[0] - seat[0], world.spot[1] - seat[1])).toBeGreaterThan(0.85)
      }
    }
  })

  it('takes about 1 to 1.5 s each way and keeps the whole punch under the 8 s cooldown', () => {
    for (const [from, to] of [[3, 5], [1, 5], [1, 7]] as const) {
      const walk = plan(from, to)!
      expect(walk.seconds).toBeGreaterThanOrEqual(0.8)
      expect(walk.seconds).toBeLessThanOrEqual(1.5)
      expect(getPunchGestureSeconds(walk.seconds)).toBeLessThan(7)
      expect(PUNCH_TOTAL_SECONDS + 2 * walk.seconds).toBeLessThan(8)
    }
  })

  it('the beat clock pauses for the walks, so the fist lands after arriving', () => {
    const w = 1.2
    expect(getPunchImpactAt(w)).toBeCloseTo(PUNCH_IMPACT_AT + w, 6)
    expect(getPunchBeatTime(getPunchImpactAt(w), w)).toBeCloseTo(PUNCH_IMPACT_AT, 6)
    // Frozen while walking out.
    expect(getPunchBeatTime(PUNCH_STAND_END + 0.3, w)).toBeCloseTo(getPunchBeatTime(PUNCH_STAND_END + 0.8, w), 6)
    // Out, there, back home.
    expect(getPunchWalkProgress(0.2, w)).toBe(0)
    expect(getPunchWalkProgress(getPunchImpactAt(w), w)).toBe(1)
    expect(getPunchWalkProgress(PUNCH_SIT_START + 2 * w + 0.1, w)).toBe(0)
  })

  it('the feet keep pace with the ground: the step cycle matches the distance covered', () => {
    const walk = plan(1, 5)!
    let last = getPunchWalkFrame(walk, PUNCH_STAND_END)
    let lastPos: [number, number] = [last.ox, last.oz]
    let lastPhase = last.phase
    let travelled = 0
    let phaseTravel = 0
    for (let t = PUNCH_STAND_END; t <= PUNCH_STAND_END + walk.seconds; t += 1 / 60) {
      const f = getPunchWalkFrame(walk, t)
      travelled += Math.hypot(f.ox - lastPos[0], f.oz - lastPos[1])
      phaseTravel += f.phase - lastPhase
      lastPos = [f.ox, f.oz]
      lastPhase = f.phase
      last = f
    }
    const steps = phaseTravel / Math.PI
    const stepLength = travelled / steps
    // Each step covers what one stride of the legs can (thigh swing about the hip, leg ~0.9 m).
    expect(stepLength).toBeLessThan(2 * 0.9 * Math.sin(last.swing) + 0.15)
    // Arrives at the spot, facing the table there.
    const at = getPunchWalkFrame(walk, getPunchImpactAt(walk.seconds) - 0.2)
    expect(at.ox).toBeCloseTo(walk.spot[0], 3)
    expect(at.oz).toBeCloseTo(walk.spot[1], 3)
    expect(at.yaw).toBeCloseTo(walk.spotYaw, 3)
    expect(at.walking).toBe(0)
    // Home again at the end, facing the table.
    const home = getPunchWalkFrame(walk, getPunchGestureSeconds(walk.seconds))
    expect(Math.hypot(home.ox, home.oz)).toBeLessThan(1e-6)
    expect(Math.abs(home.yaw)).toBeLessThan(1e-6)
  })
})

type V = [number, number, number]
const anchors = {
  railR: [0.3, 0.9, -0.9] as V, railL: [-0.3, 0.9, -0.9] as V, cards: [0, 0.5, -1.6] as V, chest: [0, 1.1, -0.3] as V,
  chin: [0, 1.5, -0.35] as V, shoulderR: [0.25, 1.35, -0.15] as V, shoulderL: [-0.25, 1.35, -0.15] as V,
  stack: [0.5, 0.5, -1.5] as V, betSpot: [0, 0.5, -2.4] as V, tap: [0.15, 0.5, -1.3] as V, board: [0, 0.5, -4] as V,
  drinkRest: [-0.5, 0.5, -1.5] as V,
}
function input(overrides: Partial<AvatarAnimatorInput> = {}): AvatarAnimatorInput {
  return {
    time: 10, delta: 1 / 60, reducedMotion: false, acting: false, folded: false, winner: false, loser: false,
    hasCards: true, cue: 'ready', cueElapsedMs: 0, cueActive: false, actionKey: '', playerId: 'p1',
    wagerIntensity: 0, lookYaw: 0, lookPitch: -0.035, tableHeat: 0, idleTell: 'calm', celebration: 'victory',
    realistic: true, anchors, ...overrides,
  }
}

describe('far-seat punch lands (round 11)', () => {
  it('the fist reaches the target jaw from the spot, coming from either side', () => {
    for (const [from, to] of [[1, 5], [5, 1], [2, 6], [6, 2], [1, 7], [7, 1], [3, 5], [5, 3]] as const) {
      const walk = plan(from, to)!
      const local = toSeatSpace(SEATS[from]!, SEATS[to]!)
      const head: V = [local[0], 1.55, local[1]]
      const state = createAvatarAnimatorState('walk' + from + to)
      // Run the beat up to the hit (the aim latches at the drive).
      let pose = computeAvatarTargetPose(state, input({ punch: { elapsed: 0.5, target: head, walk } }))
      for (let t = 0.5; t <= getPunchImpactAt(walk.seconds) + 0.001; t += 1 / 30) {
        pose = computeAvatarTargetPose(state, input({ time: 10 + t, punch: { elapsed: t, target: head, walk } }))
      }
      const hit = computeAvatarTargetPose(state, input({ time: 12, punch: { elapsed: getPunchImpactAt(walk.seconds), target: head, walk } }))
      // (Round 13 geometry: the contact point is the near cheek, PUNCH_CHEEK_IN in from the head
      // point toward the fist and PUNCH_CHEEK_DROP below it; the wrist stops a fist's length short.)
      const cheekLevel: V = [head[0], head[1] - PUNCH_CHEEK_DROP, head[2]]
      const gap = Math.hypot(hit.handR[0] - cheekLevel[0], hit.handR[1] - cheekLevel[1], hit.handR[2] - cheekLevel[2])
      expect(gap, from + '->' + to).toBeGreaterThan(PUNCH_FIST_LENGTH)
      expect(gap, from + '->' + to).toBeLessThan(PUNCH_FIST_LENGTH + PUNCH_CHEEK_IN + 0.04)
      // And the arm is not over-stretched: the wrist stays within a long arm of the hips.
      const body = Math.hypot(hit.handR[0] - hit.bodyPosition[0], hit.handR[2] - hit.bodyPosition[2])
      // (Hips to the right shoulder is up to about 0.4 on the rig.)
      // (Arms round: measured on the rig in avatar-arms.test.ts; they stand a hand further off so the arm lands long.)
      expect(body, from + '->' + to).toBeLessThan(PUNCH_ARM_REACH + 0.62)
      void pose
    }
  })

  it('reduced motion: no travel (the beat still waits, so the target reacts on time)', () => {
    const walk = plan(1, 5)!
    const pose = computeAvatarTargetPose(createAvatarAnimatorState('rm'), input({ reducedMotion: true, punch: { elapsed: 1.4, target: [0, 1.55, -6], walk } }))
    expect(Math.hypot(pose.bodyPosition[0], pose.bodyPosition[2])).toBeLessThan(1)
    expect(pose.strideSwing).toBe(0)
  })
})
