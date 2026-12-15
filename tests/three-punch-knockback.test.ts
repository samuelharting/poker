import { describe, expect, it } from 'vitest'
import {
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'
import { getIncomingPunchPath } from '@/components/three/prankEffects'

// Round 12: the punched head is knocked back like the chip bonk, only much harder, and
// straight away from the fist. The hero sees the fist swing in from the puncher's side.

type V = [number, number, number]
const anchors = {
  railR: [0.3, 0.9, -0.9] as V,
  railL: [-0.3, 0.9, -0.9] as V,
  cards: [0, 0.5, -1.6] as V,
  chest: [0, 1.1, -0.3] as V,
  chin: [0, 1.5, -0.35] as V,
  shoulderR: [0.25, 1.35, -0.15] as V,
  shoulderL: [-0.25, 1.35, -0.15] as V,
  stack: [0.5, 0.5, -1.5] as V,
  betSpot: [0, 0.5, -2.4] as V,
  tap: [0.15, 0.5, -1.3] as V,
  board: [0, 0.5, -4] as V,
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

const pose = (overrides: Partial<AvatarAnimatorInput>) => computeAvatarTargetPose(createAvatarAnimatorState('kb'), input(overrides))
const idle = pose({})
/** How far the head is thrown back (head + neck + chest pitch, negative is back), against idle. */
const backPitch = (p: ReturnType<typeof pose>) =>
  (p.bones.Head[0] + p.bones.Neck[0] + p.bones.Chest[0]) - (idle.bones.Head[0] + idle.bones.Neck[0] + idle.bones.Chest[0])
const tilt = (p: ReturnType<typeof pose>) => Math.abs(p.bones.Head[2] - idle.bones.Head[2]) + Math.abs(p.bones.Head[1] - idle.bones.Head[1])

const fromRight: V = [1.2, 1.5, 0.05]
const fromLeft: V = [-1.2, 1.5, 0.05]

describe('punched target knock-back (Round 12)', () => {
  it('throws the head back much harder than a chip bonk', () => {
    const bonkPeak = Math.min(...[0.03, 0.05, 0.08, 0.12].map(t => backPitch(pose({ bonkElapsed: t }))))
    // (Round 13 / players round 2) A hit from straight in front throws the head back 1.5x the
    // bonk. A hit from the side goes more sideways (a face-to-the-ceiling throw read wrong from the
    // side), but it is still clearly harder back than the bonk, and far harder back plus sideways.
    const peakFrom = (from: V) => Math.min(...[0.05, 0.08, 0.12].map(t => backPitch(pose({ punchedElapsed: t, punchedSide: -1, punchedFrom: from }))))
    expect(bonkPeak).toBeLessThan(-0.2)
    expect(peakFrom([0, 1.5, -1.2])).toBeLessThan(bonkPeak * 1.5)
    const punchPeak = peakFrom(fromRight)
    expect(punchPeak).toBeLessThan(bonkPeak * 1.25)
    const bonkAll = -bonkPeak + tilt(pose({ bonkElapsed: 0.05 }))
    expect(-punchPeak + tilt(pose({ punchedElapsed: 0.08, punchedSide: -1, punchedFrom: fromRight }))).toBeGreaterThan(bonkAll * 1.6)
    // Sideways too: more tip and turn than the bonk.
    const bonkTilt = tilt(pose({ bonkElapsed: 0.05 }))
    expect(tilt(pose({ punchedElapsed: 0.08, punchedSide: -1, punchedFrom: fromRight }))).toBeGreaterThan(bonkTilt * 1.3)
  })

  it('holds the extreme for a beat before easing back', () => {
    const at = (t: number) => backPitch(pose({ punchedElapsed: t, punchedSide: -1, punchedFrom: fromRight }))
    expect(at(0.16)).toBeLessThan(at(0.06) * 0.85)
    expect(Math.abs(at(1.0))).toBeLessThan(Math.abs(at(0.1)) * 0.6)
  })

  it('moves the body away from the fist', () => {
    const right = pose({ punchedElapsed: 0.2, punchedSide: -1, punchedFrom: fromRight })
    const left = pose({ punchedElapsed: 0.2, punchedSide: 1, punchedFrom: fromLeft })
    // Hit from the right: the body goes left (-x); from the left: right (+x). Both rock back (+z).
    expect(right.bodyPosition[0]).toBeLessThan(idle.bodyPosition[0] - 0.04)
    expect(left.bodyPosition[0]).toBeGreaterThan(idle.bodyPosition[0] + 0.04)
    expect(right.bodyPosition[2]).toBeGreaterThan(idle.bodyPosition[2] + 0.1)
    expect(Math.sign(right.bones.Head[2] - idle.bones.Head[2])).toBe(-Math.sign(left.bones.Head[2] - idle.bones.Head[2]))
    // A punch from in front throws the head further back than one from beside the chair.
    const front = pose({ punchedElapsed: 0.08, punchedSide: -1, punchedFrom: [0.3, 1.5, -1.5] })
    expect(backPitch(front)).toBeLessThan(backPitch(pose({ punchedElapsed: 0.08, punchedSide: -1, punchedFrom: fromRight })))
  })

  it('still reads with reduced motion, without the rebound', () => {
    const calm = pose({ punchedElapsed: 0.1, punchedSide: -1, punchedFrom: fromRight, reducedMotion: true })
    expect(calm.bones.Head[0]).toBeLessThan(-0.3)
    const pitchAt = (reducedMotion: boolean) => pose({ punchedElapsed: 0.72, punchedSide: -1, punchedFrom: fromRight, reducedMotion }).bones.Head[0]
    expect(pitchAt(false)).toBeGreaterThan(pitchAt(true))
  })
})

describe('incoming fist for the hero (Round 12)', () => {
  it('comes in from the puncher side, cocks, then drives to just short of the lens', () => {
    for (const side of [1, -1]) {
      const start = getIncomingPunchPath(-0.55, side, null)
      const cocked = getIncomingPunchPath(-0.17, side, null)
      const hit = getIncomingPunchPath(0, side, null)
      const out = getIncomingPunchPath(0.3, side, null)
      expect(Math.sign(start.x)).toBe(side)
      expect(Math.abs(start.x)).toBeGreaterThan(1)
      expect(Math.sign(cocked.x)).toBe(side)
      expect(Math.abs(cocked.x)).toBeLessThan(1)
      expect(Math.abs(hit.x)).toBeLessThan(0.1)
      expect(hit.z).toBeGreaterThan(cocked.z)
      expect(hit.z).toBeLessThan(-0.3)
      expect(Math.sign(out.x)).toBe(side)
    }
    // The drive speeds up into the face.
    const a = getIncomingPunchPath(-0.12, 1, null)
    const b = getIncomingPunchPath(-0.06, 1, null)
    const c = getIncomingPunchPath(0, 1, null)
    expect(Math.abs(c.x - b.x)).toBeGreaterThan(Math.abs(b.x - a.x))
  })
})
