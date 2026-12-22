import { describe, expect, it } from 'vitest'
import {
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  PEEK_CARD_TILT,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'
import { createAvatarHandsState, fingerBias } from '@/components/three/avatarHands'

// Round 10: opponent wins, losses and idles vary by seat and never repeat back to back; every
// hand has its own finger set; the peek lifts the cards a little instead of standing them up.

const anchors = {
  railR: [0.3, 0.9, -0.9] as [number, number, number],
  railL: [-0.3, 0.9, -0.9] as [number, number, number],
  cards: [0, 0.5, -1.6] as [number, number, number],
  chest: [0, 1.1, -0.3] as [number, number, number],
  chin: [0, 1.5, -0.35] as [number, number, number],
  shoulderR: [0.25, 1.35, -0.15] as [number, number, number],
  shoulderL: [-0.25, 1.35, -0.15] as [number, number, number],
  stack: [0.5, 0.5, -1.5] as [number, number, number],
  betSpot: [0, 0.5, -2.4] as [number, number, number],
  tap: [0.15, 0.5, -1.3] as [number, number, number],
  board: [0, 0.5, -4] as [number, number, number],
  drinkRest: [-0.5, 0.5, -1.5] as [number, number, number],
}

function input(overrides: Partial<AvatarAnimatorInput> = {}): AvatarAnimatorInput {
  return {
    time: 10,
    delta: 1 / 60,
    reducedMotion: false,
    acting: false,
    folded: false,
    winner: false,
    loser: false,
    hasCards: true,
    cue: 'ready',
    cueElapsedMs: 0,
    cueActive: false,
    actionKey: '',
    playerId: 'p1',
    wagerIntensity: 0,
    lookYaw: 0,
    lookPitch: -0.035,
    tableHeat: 0,
    idleTell: 'calm',
    celebration: 'victory',
    realistic: true,
    anchors,
    ...overrides,
  }
}

describe('round 10: realistic win and loss beats', () => {
  it('never plays the same win beat twice in a row for one player, and seats differ', () => {
    const state = createAvatarAnimatorState('p-win-a')
    let last = -1
    for (let hand = 0; hand < 12; hand += 1) {
      const t = 100 + hand * 20
      computeAvatarTargetPose(state, input({ time: t, winner: true }))
      expect(state.realWinBeat).not.toBe(last)
      last = state.realWinBeat
      computeAvatarTargetPose(state, input({ time: t + 10 }))
    }
    const beats = new Set<number>()
    for (const id of ['s1', 's2', 's3', 's4', 's5', 's6', 's7']) {
      const s = createAvatarAnimatorState(id)
      computeAvatarTargetPose(s, input({ time: 50, winner: true }))
      beats.add(s.realWinBeat)
    }
    expect(beats.size).toBeGreaterThan(1)
  })

  it('never takes two losses in a row the same way', () => {
    const state = createAvatarAnimatorState('p-lose')
    let last = -1
    for (let hand = 0; hand < 12; hand += 1) {
      const t = 100 + hand * 20
      computeAvatarTargetPose(state, input({ time: t, loser: true }))
      expect(state.loserStyle % 5).not.toBe(last)
      last = state.loserStyle % 5
      computeAvatarTargetPose(state, input({ time: t + 10 }))
    }
  })

  it('a small win fist stays low (below the shoulder) and the beat lets go within a few seconds', () => {
    const state = createAvatarAnimatorState('p-fist')
    computeAvatarTargetPose(state, input({ time: 0, winner: true }))
    state.realWinBeat = 1
    let highest = -Infinity
    for (let t = 1.2; t < 3; t += 0.05) {
      const pose = computeAvatarTargetPose(state, input({ time: t, winner: true }))
      highest = Math.max(highest, pose.handR[1], pose.handL[1])
    }
    expect(highest).toBeLessThan(anchors.shoulderR[1] - 0.2)
    const rest = computeAvatarTargetPose(createAvatarAnimatorState('p-fist'), input({ time: 6 }))
    const late = computeAvatarTargetPose(state, input({ time: 6, winner: true }))
    // Long after the beat both hands are back near the rail (no fist frozen in the air).
    expect(Math.abs(late.handR[1] - rest.handR[1])).toBeLessThan(0.08)
    expect(Math.abs(late.handL[1] - rest.handL[1])).toBeLessThan(0.08)
  })
})

describe('round 10: new realistic idles', () => {
  const idle = (kind: number, seconds: number) => {
    const state = createAvatarAnimatorState('p-idle')
    ;(globalThis as { __idleForce?: number }).__idleForce = kind
    try {
      computeAvatarTargetPose(state, input({ time: 0 }))
      return computeAvatarTargetPose(state, input({ time: seconds }))
    } finally {
      ;(globalThis as { __idleForce?: number }).__idleForce = undefined
    }
  }

  it('restacking puts the hand over the chip stack, on the table side of it', () => {
    const pose = idle(8, 1.6)
    expect(Math.hypot(pose.handR[0] - anchors.stack[0], pose.handR[2] - anchors.stack[2])).toBeLessThan(0.15)
    expect(pose.handR[1]).toBeGreaterThan(anchors.stack[1] + 0.03)
    expect(pose.handR[2]).toBeLessThan(anchors.stack[2] + 0.02)
  })

  it('the glance at the own cards brings the head down and a hand to the cards', () => {
    const rest = computeAvatarTargetPose(createAvatarAnimatorState('p-idle'), input({ time: 1.2 }))
    const pose = idle(10, 1.2)
    expect(pose.bones.Head[0]!).toBeGreaterThan(rest.bones.Head[0]! + 0.1)
    const hand = pose.handR[2] < pose.handL[2] ? pose.handR : pose.handL
    expect(Math.abs(hand[2] - anchors.cards[2])).toBeLessThan(0.3)
  })

  it('shifting in the seat lifts the body a little and leaves a new posture behind', () => {
    const state = createAvatarAnimatorState('p-shift')
    const before = state.postureTarget
    ;(globalThis as { __idleForce?: number }).__idleForce = 9
    let lift = 0
    try {
      const sat = computeAvatarTargetPose(state, input({ time: 0 })).bodyPosition[1]
      for (let t = 0.1; t < 2.6; t += 0.1) lift = Math.max(lift, computeAvatarTargetPose(state, input({ time: t })).bodyPosition[1] - sat)
    } finally {
      ;(globalThis as { __idleForce?: number }).__idleForce = undefined
    }
    expect(lift).toBeGreaterThan(0.02)
    expect(Math.abs(state.postureTarget)).toBeGreaterThan(0.5)
    void before
  })
})

describe('round 10: hands and peek', () => {
  it('every hand gets its own small finger set', () => {
    const a = fingerBias(0.12, 1)
    const b = fingerBias(0.73, 1)
    const c = fingerBias(0.12, 2)
    let diff = 0
    let largest = 0
    for (let i = 0; i < a.length; i += 1) {
      diff += Math.abs(a[i]! - b[i]!) + Math.abs(a[i]! - c[i]!)
      largest = Math.max(largest, Math.abs(a[i]!), Math.abs(b[i]!))
    }
    expect(diff).toBeGreaterThan(0.2)
    // Small: at most about 7 degrees.
    expect(largest).toBeLessThan(0.13)
    const state = createAvatarHandsState(0.4)
    expect(Array.from(state.R.bias)).not.toEqual(Array.from(state.L.bias))
  })

  it('the opponent peek lifts the near edge a little, not like an open book', () => {
    expect(PEEK_CARD_TILT).toBeGreaterThan(0.3)
    expect(PEEK_CARD_TILT).toBeLessThan(0.6)
  })
})
