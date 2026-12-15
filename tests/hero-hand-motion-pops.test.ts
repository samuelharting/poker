import { describe, expect, it } from 'vitest'
import {
  createHandVelocity,
  createHeroHandsAnchors,
  createHeroHandsPose,
  evaluateHeroHands,
  followHandPose,
  type HeroHandsInput,
  type HeroHandsPose,
} from '@/components/three/firstPersonHandPose'
import { getPokerActionMotionProfile, type PokerActionVariant } from '@/components/three/pokerActionPose'
import type { ThreeActionCue } from '@/components/three/tableViewModel'

/** The finger channels (what the morphs show): a pop is one of these leaping in a single frame. */
const FINGERS = ['fist', 'open', 'pinch', 'flutter', 'hold', 'bird'] as const
const DT = 1 / 60

type Script = (frame: number, t: number) => Partial<HeroHandsInput>

/** Runs the hero's hands through a script at a fixed 60 fps; returns the largest one-frame change of any finger channel. */
function run(script: Script, seconds: number) {
  const anchors = createHeroHandsAnchors()
  const target = createHeroHandsPose()
  const shown = createHeroHandsPose()
  const velocity = { right: createHandVelocity(), left: createHandVelocity() }
  let worst = { d: 0, at: 0, side: '', channel: '' }
  let previous: HeroHandsPose | null = null
  const frames = Math.round(seconds / DT)
  for (let frame = 0; frame < frames; frame += 1) {
    const t = frame * DT
    const input: HeroHandsInput = {
      cue: 'ready', elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0, wagerIntensity: 0.5 }),
      peeking: false, winnerSeconds: -1, flickSeconds: -1, deal: null, time: t, drunkLevel: 0, reducedMotion: false,
      anchors, ...script(frame, t),
    }
    evaluateHeroHands(input, target)
    followHandPose(shown.right, target.right, DT, frame === 0, velocity.right)
    followHandPose(shown.left, target.left, DT, frame === 0, velocity.left)
    if (previous) {
      for (const side of ['right', 'left'] as const) {
        for (const channel of FINGERS) {
          const d = Math.abs(shown[side][channel] - previous[side][channel])
          if (d > worst.d) worst = { d, at: Math.round(t * 1000), side, channel }
        }
      }
    }
    previous = structuredClone(shown)
  }
  if (process.env.POP_LOG) console.log('POP', JSON.stringify(worst))
  return worst
}

/** An action that begins 0.6 s in and plays out, then the hands go back to rest. */
const action = (cue: ThreeActionCue, variant: PokerActionVariant): Script => (_frame, t) => {
  const start = 0.6
  if (t < start) return { turn: true }
  return { cue, elapsedMs: (t - start) * 1000, profile: getPokerActionMotionProfile(cue, { variant, wagerIntensity: cue === 'all_in' ? 1 : 0.5 }), turn: t < start + 0.05 }
}

describe('hero hand motions: no finger pops at a steady 60 fps', () => {
  // A critically damped spring at the fingers' smooth times moves at most about 0.15 a frame for a
  // full change of shape: more than that is a shape skipping the spring (a pop).
  const LIMIT = 0.16
  for (const cue of ['bet', 'raise', 'call', 'check', 'fold', 'all_in'] as const) {
    for (const variant of [0, 1, 2] as const) {
      it(`${cue} (style ${variant})`, () => {
        const worst = run(action(cue, variant), 4)
        expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
      })
    }
  }

  it('flip-off, start to finish', () => {
    const worst = run((_f, t) => (t < 0.5 || t > 3.7 ? {} : { flipOff: { seconds: t - 0.5, x: 0.4, y: 0.25 } }), 5)
    expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
  })

  it('a look at the cards, start to finish', () => {
    const worst = run((_f, t) => ({ peeking: t > 0.5 && t < 2.5 }), 4)
    expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
  })

  it('winning (raking the pot in)', () => {
    const worst = run((_f, t) => ({ winnerSeconds: t < 0.5 ? -1 : t - 0.5, hasCards: true }), 4.5)
    expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
  })

  it('punched: the flinch, at rest and while looking at the cards', () => {
    for (const peeking of [false, true]) {
      const worst = run((_f, t) => ({ peeking, hitSeconds: t < 0.8 ? -1 : t - 0.8 }), 3)
      expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
    }
  })
})

describe('hero hands when punched', () => {
  const at = (hitSeconds: number, extra: Partial<HeroHandsInput> = {}) => {
    const out = createHeroHandsPose()
    evaluateHeroHands({
      cue: 'ready', elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0 }), peeking: false,
      winnerSeconds: -1, flickSeconds: -1, deal: null, time: 5, drunkLevel: 0, reducedMotion: false,
      anchors: createHeroHandsAnchors(), hitSeconds, ...extra,
    }, out)
    return out
  }
  it('both hands jerk up with the fingers flung open, the left a beat behind, then settle back to rest', () => {
    const rest = at(-1)
    const hit = at(0.12)
    expect(hit.right.y).toBeGreaterThan(rest.right.y + 0.05)
    expect(hit.right.open).toBeGreaterThan(0.4)
    expect(hit.right.y - rest.right.y).toBeGreaterThan(hit.left.y - rest.left.y)
    expect(at(0.2).left.y).toBeGreaterThan(rest.left.y + 0.05)
    const end = at(1.2)
    expect(end.right.y).toBeCloseTo(rest.right.y, 5)
    expect(end.right.open).toBeCloseTo(rest.right.open, 5)
  })
  it('reduced motion: no flinch', () => {
    const rest = at(-1, { reducedMotion: true })
    expect(at(0.12, { reducedMotion: true }).right.y).toBe(rest.right.y)
  })
})
