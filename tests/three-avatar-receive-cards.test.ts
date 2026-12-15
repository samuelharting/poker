import { describe, expect, it } from 'vitest'
import {
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'

// Round 12: on the deal, each player looks down at the new cards and squares them, in their own beat.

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
    hasCards: false, cue: 'ready', cueElapsedMs: 0, cueActive: false, actionKey: '', playerId: 'p1',
    wagerIntensity: 0, lookYaw: 0, lookPitch: -0.035, tableHeat: 0, idleTell: 'calm', celebration: 'victory',
    realistic: true, anchors, ...overrides,
  }
}

function dist(a: number[], b: number[]) {
  return Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)
}

describe('receiving the hole cards (Round 12)', () => {
  it('reaches toward the new cards a beat after the deal, then goes back', () => {
    const state = createAvatarAnimatorState('deal-a')
    computeAvatarTargetPose(state, input({ time: 10, hasCards: false }))
    const start = computeAvatarTargetPose(state, input({ time: 10.02, hasCards: true }))
    const startD = dist(start.handR, anchors.cards)
    const peakT = state.dealtAt + 0.6
    const mid = computeAvatarTargetPose(state, input({ time: peakT, hasCards: true }))
    const midD = dist(mid.handR, anchors.cards)
    expect(midD).toBeLessThan(startD - 0.05)
    const after = computeAvatarTargetPose(state, input({ time: state.dealtAt + 2.5, hasCards: true }))
    expect(dist(after.handR, anchors.cards)).toBeGreaterThan(midD + 0.05)
  })

  it('stays still under reduced motion', () => {
    const state = createAvatarAnimatorState('deal-b')
    computeAvatarTargetPose(state, input({ time: 10, hasCards: false, reducedMotion: true }))
    const a = computeAvatarTargetPose(state, input({ time: 10.02, hasCards: true, reducedMotion: true }))
    const handA = [...a.handR]
    const b = computeAvatarTargetPose(state, input({ time: state.dealtAt + 0.6, hasCards: true, reducedMotion: true }))
    expect(dist(b.handR, handA)).toBeLessThan(0.03)
  })
})
