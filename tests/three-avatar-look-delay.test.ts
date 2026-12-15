import { describe, expect, it } from 'vitest'
import {
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'

// Round 12: players notice the action moving a beat late, each at their own pace.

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

describe('late, personal reaction to the action (Round 12)', () => {
  it('does not turn on the same frame the action moves, then turns', () => {
    const state = createAvatarAnimatorState('look-a')
    computeAvatarTargetPose(state, input({ time: 10, lookYaw: 0 }))
    const now = computeAvatarTargetPose(state, input({ time: 10.02, lookYaw: 0.8 }))
    const later = computeAvatarTargetPose(state, input({ time: 10.7, lookYaw: 0.8 }))
    expect(later.bones.Head[1] - now.bones.Head[1]).toBeGreaterThan(0.25)
  })

  it('gives different players different reaction times', () => {
    const delays = ['p-a', 'p-b', 'p-c', 'p-d', 'p-e', 'p-f', 'p-g', 'p-h'].map(id => {
      const state = createAvatarAnimatorState(id)
      computeAvatarTargetPose(state, input({ time: 10, lookYaw: 0 }))
      computeAvatarTargetPose(state, input({ time: 10.01, lookYaw: 0.8 }))
      return state.lookNoticeAt - 10.01
    })
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(0.07)
    expect(Math.max(...delays)).toBeLessThanOrEqual(0.51)
    expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(0.06)
  })
})
