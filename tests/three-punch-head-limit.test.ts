import { describe, expect, it } from 'vitest'
import {
  HEAD_THROW_MAX_BACK,
  HEAD_THROW_MAX_ROLL,
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  updateAvatarAnimator,
  type AvatarAnimatorInput,
  type AvatarPose,
} from '@/components/three/avatarAnimator'

// Arms round: after a punch landed, the victim's face pointed at the ceiling for a few frames.
// Measured in the room: the head's up axis tipped 88 degrees for 0.4 s. The sideways throw
// (roll over torso, chest, neck and head) summed to about 1.3 rad and stacked on the back pitch.
// The summed roll and the summed back pitch are now capped, on the target and on the sprung pose.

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

const rollOf = (p: AvatarPose) => p.bones.Torso[2] + p.bones.Chest[2] + p.bones.Neck[2] + p.bones.Head[2] + p.bodyRotation[2]
const backOf = (p: AvatarPose) => -(p.bones.Torso[0] + p.bones.Chest[0] + p.bones.Neck[0] + p.bones.Head[0] + p.bodyRotation[0])

const DIRECTIONS: Array<[string, V, number]> = [
  ['front', [0, 1.5, -1.2], -1],
  ['right', [1.2, 1.5, 0.05], -1],
  ['left', [-1.2, 1.5, 0.05], 1],
  ['behind right', [0.9, 1.5, 0.6], -1],
  ['behind left', [-0.9, 1.5, 0.6], 1],
]

describe('punched head stays readable (arms round)', () => {
  it('never tips the head past the roll and back limits, through the springs, for any seat or direction', () => {
    for (const seedName of ['kb', 'a', 'zz9', 'seat-4', 'Nova']) {
      for (const [, from, side] of DIRECTIONS) {
        const state = createAvatarAnimatorState(seedName)
        for (let i = 0; i < 90; i += 1) updateAvatarAnimator(state, input({ time: 8 + i / 60 }))
        let worstRoll = 0
        let worstBack = 0
        for (let frame = 0; frame <= 180; frame += 1) {
          const t = frame / 60
          const pose = updateAvatarAnimator(state, input({ time: 10 + t, punchedElapsed: t, punchedSide: side, punchedFrom: from }))
          worstRoll = Math.max(worstRoll, Math.abs(rollOf(pose)))
          worstBack = Math.max(worstBack, backOf(pose))
        }
        expect(worstRoll).toBeLessThanOrEqual(HEAD_THROW_MAX_ROLL + 0.02)
        expect(worstBack).toBeLessThanOrEqual(HEAD_THROW_MAX_BACK + 0.02)
        // Tipped sideways and thrown back at once: well short of lying flat (about 50 degrees at most).
        expect(Math.hypot(worstRoll, worstBack)).toBeLessThan(0.95)
      }
    }
  })

  it('still knocks the head clearly sideways, away from the fist', () => {
    const idle = computeAvatarTargetPose(createAvatarAnimatorState('kb'), input({}))
    const right = computeAvatarTargetPose(createAvatarAnimatorState('kb'), input({ punchedElapsed: 0.12, punchedSide: -1, punchedFrom: [1.2, 1.5, 0.05] }))
    const left = computeAvatarTargetPose(createAvatarAnimatorState('kb'), input({ punchedElapsed: 0.12, punchedSide: 1, punchedFrom: [-1.2, 1.5, 0.05] }))
    expect(Math.abs(rollOf(right) - rollOf(idle))).toBeGreaterThan(0.35)
    expect(Math.sign(rollOf(right) - rollOf(idle))).toBe(-Math.sign(rollOf(left) - rollOf(idle)))
    // The head itself still tips on the neck (the whole throw is scaled, not taken from the head alone).
    expect(Math.abs(right.bones.Head[2] - idle.bones.Head[2])).toBeGreaterThan(0.12)
  })

  it('leaves the chip bonk as it was (well inside the limits)', () => {
    for (const t of [0.03, 0.05, 0.08, 0.12, 0.3]) {
      const pose = computeAvatarTargetPose(createAvatarAnimatorState('kb'), input({ bonkElapsed: t }))
      expect(Math.abs(rollOf(pose))).toBeLessThan(HEAD_THROW_MAX_ROLL)
      expect(backOf(pose)).toBeLessThan(HEAD_THROW_MAX_BACK - 0.25)
    }
  })
})
