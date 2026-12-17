import { describe, expect, it } from 'vitest'
import {
  CHIP_TRICK_SECONDS,
  createAvatarAnimatorState,
  getChipTrickCarry,
  updateAvatarAnimator,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'

// Hands round 3: idle chip tricks (a riffle or a knuckle roll). Sparse, each player on their own
// clock, only while the cards rest, never while acting or peeking, and the chips go in and out of
// the hand smoothly (the room carries them with getChipTrickCarry).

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
    time: 10, delta: 1 / 30, reducedMotion: false, acting: false, folded: false, winner: false, loser: false,
    hasCards: true, cue: 'ready', cueElapsedMs: 0, cueActive: false, actionKey: '', playerId: 'p1',
    wagerIntensity: 0, lookYaw: 0, lookPitch: -0.035, tableHeat: 0, idleTell: 'calm', celebration: 'victory',
    realistic: true, stackHeight: 0.12, anchors, chipTricks: true, ...overrides,
  }
}

function play(seed: string, seconds: number, overrides: (t: number) => Partial<AvatarAnimatorInput> = () => ({})) {
  const state = createAvatarAnimatorState(seed)
  const starts: number[] = []
  let was = false
  let maxStep = 0
  let last: V | null = null
  for (let i = 0; i < seconds * 30; i += 1) {
    const time = 5 + i / 30
    const pose = updateAvatarAnimator(state, input({ time, ...overrides(time) }))
    const on = Number.isFinite(state.chipTrickAt)
    if (on && !was) starts.push(time)
    was = on
    const hand = (anchors.stack[0] > 0 ? pose.handR : pose.handL) as V
    if (last) maxStep = Math.max(maxStep, Math.hypot(hand[0] - last[0], hand[1] - last[1], hand[2] - last[2]))
    last = [hand[0], hand[1], hand[2]]
  }
  return { starts, maxStep, state }
}

describe('idle chip tricks', () => {
  it('happen now and then, each player on their own clock', () => {
    const a = play('trick-a', 240).starts
    const b = play('trick-b', 240).starts
    expect(a.length).toBeGreaterThan(0)
    expect(b.length).toBeGreaterThan(0)
    // Sparse: well under one a minute on average... and never the same moments at two seats.
    expect(a.length).toBeLessThanOrEqual(8)
    expect(a[0]).not.toBeCloseTo(b[0]!, 1)
  })

  it('never while acting, peeking, folded, without cards, or when the room cannot show chips', () => {
    for (const block of [{ acting: true }, { peeking: true }, { folded: true }, { hasCards: false }, { chipTricks: false }, { realistic: false }, { reducedMotion: true }] as Partial<AvatarAnimatorInput>[]) {
      expect(play('trick-a', 200, () => block).starts).toEqual([])
    }
  })

  it('stops at once when the player has to act, and the hand never jumps', () => {
    const { starts } = play('trick-a', 240)
    const first = starts[0]!
    const cut = first + 2.5
    const run = play('trick-a', 240, t => ({ acting: t >= cut }))
    expect(Number.isFinite(run.state.chipTrickAt)).toBe(false)
    // The animator's springs carry the hand: no frame-to-frame teleport through the trick or its cut.
    expect(run.maxStep).toBeLessThan(0.08)
  })

  it('takes the chips into the hand and puts them back smoothly', () => {
    for (const duration of CHIP_TRICK_SECONDS) {
      expect(getChipTrickCarry(0, duration)).toBe(0)
      expect(getChipTrickCarry(duration, duration)).toBe(0)
      expect(getChipTrickCarry(duration / 2, duration)).toBe(1)
      let prev = 0
      for (let t = 0; t <= duration; t += 1 / 60) {
        const c = getChipTrickCarry(t, duration)
        expect(Math.abs(c - prev)).toBeLessThan(0.06)
        prev = c
      }
    }
  })
})
