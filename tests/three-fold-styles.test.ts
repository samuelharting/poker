import { describe, expect, it } from 'vitest'
import {
  createFoldStyleTossSample,
  FOLD_STYLE_TIMING,
  FOLD_STYLES,
  pickFoldStyle,
  sampleFoldStyleToss,
} from '@/components/three/avatarFoldStyles'
import { createAvatarAnimatorState, updateAvatarAnimator, type AvatarAnimatorInput } from '@/components/three/avatarAnimator'

// Hands round 4: several fold styles, picked per fold, never the same twice in a row.

type V = [number, number, number]
const anchors = {
  railR: [0.24, 0.7, -0.78] as V,
  railL: [-0.24, 0.7, -0.78] as V,
  cards: [0, 0.41, -1.39] as V,
  chest: [0, 1.1, -0.43] as V,
  chin: [0, 1.72, -0.58] as V,
  shoulderR: [0.5, 1.32, -0.29] as V,
  shoulderL: [-0.5, 1.33, -0.13] as V,
  stack: [0.65, 0.44, -1.25] as V,
  betSpot: [0, 0.43, -2.6] as V,
  tap: [0.16, 0.4, -1.21] as V,
  board: [0, 0.48, -4.38] as V,
  drinkRest: [-0.66, 0.4, -1.17] as V,
}

function input(overrides: Partial<AvatarAnimatorInput> = {}): AvatarAnimatorInput {
  return {
    time: 10, delta: 1 / 60, reducedMotion: false, acting: false, folded: false, winner: false, loser: false,
    hasCards: true, cue: 'ready', cueElapsedMs: 0, cueActive: false, actionKey: '', playerId: 'p1',
    wagerIntensity: 0, lookYaw: 0, lookPitch: -0.035, tableHeat: 0, idleTell: 'calm', celebration: 'victory',
    realistic: true, stackHeight: 0.12, anchors, ...overrides,
  }
}

describe('fold styles', () => {
  it('are picked the same on every client, never twice in a row, and players differ', () => {
    const seen = new Set<number>()
    for (const player of ['a', 'b', 'c', 'd', 'e', 'f']) {
      let previous = -1
      const mine = new Set<number>()
      for (let fold = 0; fold < 40; fold += 1) {
        const style = pickFoldStyle(player, `k${fold}`, (fold % 5) / 4, previous)
        expect(style).toBe(pickFoldStyle(player, `k${fold}`, (fold % 5) / 4, previous))
        expect(style).not.toBe(previous)
        expect(style).toBeGreaterThanOrEqual(0)
        expect(style).toBeLessThan(FOLD_STYLES.length)
        mine.add(style)
        seen.add(style)
        previous = style
      }
      // A player has variety (one style they never use).
      expect(mine.size).toBeGreaterThanOrEqual(3)
    }
    // (All but the frisbee spin, which only the dev hook plays.)
    expect(seen.has(FOLD_STYLES.indexOf('spin'))).toBe(false)
    expect(seen.size).toBe(FOLD_STYLES.length - 1)
  })

  it('moves the cards smoothly from the release to the muck, then fades them', () => {
    const out = createFoldStyleTossSample()
    FOLD_STYLE_TIMING.forEach((timing, style) => {
      let last: number[] | null = null
      for (let t = timing.release; t <= 1; t += 1 / 240) {
        sampleFoldStyleToss(style, t, 0.3, out)
        const now = [out.flight, out.skid, out.arc, out.yaw, out.fade]
        if (last) now.forEach((value, index) => expect(Math.abs(value - last![index]!)).toBeLessThan(0.3))
        last = now
      }
      sampleFoldStyleToss(style, timing.stop + 0.001, 0.3, out)
      expect(out.skid).toBeGreaterThan(0.99)
      sampleFoldStyleToss(style, 0.999, 0.3, out)
      expect(out.fade).toBeGreaterThan(0.9)
    })
  })

  it('every style plays through the fold cue with no hand jump', () => {
    FOLD_STYLES.forEach((_, style) => {
      const state = createAvatarAnimatorState('fold-style')
      state.foldStyleForce = style
      let last: V | null = null
      let maxStep = 0
      for (let i = 0; i < 120; i += 1) {
        const time = 10 + i / 60
        const elapsed = Math.max(0, (i - 20) / 60) * 1000
        const folding = i >= 20 && elapsed < 980
        const pose = updateAvatarAnimator(state, input({ time, cue: folding ? 'fold' : 'ready', cueActive: folding, cueElapsedMs: elapsed, actionKey: 'f1', folded: i >= 70 }))
        const hand = pose.handR as V
        if (last) maxStep = Math.max(maxStep, Math.hypot(hand[0] - last[0], hand[1] - last[1], hand[2] - last[2]))
        last = [hand[0], hand[1], hand[2]]
      }
      expect(state.foldStyle).toBe(style)
      // Springs carry the hand: fast moves, never a teleport (60 fps).
      expect(maxStep).toBeLessThan(0.09)
    })
  })
})
