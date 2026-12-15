import { describe, expect, it } from 'vitest'
import {
  createHandVelocity,
  createHeroHandsAnchors,
  createHeroHandsPose,
  evaluateHeroHands,
  followHandPose,
  getIdleSquareSeconds,
  getIdleTap,
  IDLE_SQUARE_EVERY,
  IDLE_TAP_EVERY,
  LOSE_SECONDS,
  TURN_TAP_EVERY,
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

  for (const x of [0.4, -0.4]) {
    it(`flip-off, start to finish (target ${x > 0 ? 'right' : 'left'})`, () => {
      const worst = run((_f, t) => (t < 0.5 || t > 3.7 ? {} : { flipOff: { seconds: t - 0.5, x, y: 0.25 } }), 5)
      expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
    })
  }

  it('a look at the cards, start to finish', () => {
    const worst = run((_f, t) => ({ peeking: t > 0.5 && t < 2.5 }), 4)
    expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
  })

  it('winning (raking the pot in)', () => {
    const worst = run((_f, t) => ({ winnerSeconds: t < 0.5 ? -1 : t - 0.5, hasCards: true }), 4.5)
    expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
  })

  it('the two hole cards landing: the left hand squares them up', () => {
    const worst = run((_f, t) => {
      if (t < 0.5) return { hasCards: false }
      const second = t >= 0.85
      const since = second ? t - 0.85 : t - 0.5
      return { hasCards: second, received: since < 1.15 ? { seconds: since, count: second ? 2 : 1 } : null }
    }, 3)
    expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
  })

  it('punched: the flinch, at rest and while looking at the cards', () => {
    for (const peeking of [false, true]) {
      const worst = run((_f, t) => ({ peeking, hitSeconds: t < 0.8 ? -1 : t - 0.8 }), 3)
      expect(worst.d, JSON.stringify(worst)).toBeLessThan(LIMIT)
    }
  })
})

describe('hero hands: punched, and cards dealt', () => {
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
  it('a dealt card: the left hand goes to the cards\' left edge with flat fingers, then home', () => {
    const anchors = createHeroHandsAnchors()
    const rest = at(-1)
    const touch = at(-1, { received: { seconds: 0.3, count: 2 } })
    expect(touch.left.x).toBeGreaterThan(rest.left.x + 0.012)
    expect(touch.left.x).toBeLessThan(anchors.cardsX - anchors.cardsHalfW * 0.5)
    expect(touch.left.fist).toBeLessThan(rest.left.fist + 1e-6)
    expect(at(-1, { received: { seconds: 0.3, count: 1 } }).left.x).toBeLessThan(touch.left.x)
    const after = at(-1, { received: { seconds: 1.14, count: 2 } })
    expect(Math.abs(after.left.x - rest.left.x)).toBeLessThan(0.01)
    // Never while looking at the cards.
    expect(at(-1, { peeking: true, received: { seconds: 0.3, count: 2 } }).left.x).toBeCloseTo(at(-1, { peeking: true }).left.x, 5)
  })

  it('reduced motion: no flinch', () => {
    const rest = at(-1, { reducedMotion: true })
    expect(at(0.12, { reducedMotion: true }).right.y).toBe(rest.right.y)
  })
})

describe('hero hands: living idle', () => {
  it('a long idle stretch (squaring, the odd tap, the breath) never pops', () => {
    const worst = run(() => ({ hasCards: true }), 50)
    expect(worst.d, JSON.stringify(worst)).toBeLessThan(0.16)
  })

  it('squares the cards now and then, never while they are looked at, and out of step with the taps', () => {
    const at = (time: number, extra: Partial<HeroHandsInput> = {}) => {
      const anchors = createHeroHandsAnchors()
      const base: HeroHandsInput = {
        cue: 'ready', elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0, wagerIntensity: 0.5 }),
        peeking: false, winnerSeconds: -1, flickSeconds: -1, deal: null, time, drunkLevel: 0, reducedMotion: false, anchors, hasCards: true, ...extra,
      }
      return evaluateHeroHands(base, createHeroHandsPose()).left.x
    }
    // Find a squaring and check the hand reaches toward the cards in it, and not with no cards or while looking.
    let start = 0
    while (getIdleSquareSeconds(start) < 0) start += 0.05
    const mid = start + 0.35
    // In a squaring the left hand moves only because there are cards to square; out of one, cards make no difference.
    expect(Math.abs(at(mid) - at(mid, { hasCards: false }))).toBeGreaterThan(0.005)
    expect(at(mid + 5)).toBeCloseTo(at(mid + 5, { hasCards: false }), 6)
    expect(getIdleSquareSeconds(start - 1)).toBe(-1)
    // Off with reduced motion: the pose is the plain rest.
    expect(at(mid, { reducedMotion: true })).toBeCloseTo(at(mid + 3, { reducedMotion: true }), 6)
    // Periods share no small common multiple with each other or the turn drum (never fall into step).
    for (const [a, b] of [[IDLE_SQUARE_EVERY, IDLE_TAP_EVERY], [IDLE_SQUARE_EVERY, TURN_TAP_EVERY], [IDLE_TAP_EVERY, TURN_TAP_EVERY]]) {
      const ratio = a! / b!
      for (let n = 1; n <= 6; n += 1) expect(Math.abs(ratio * n - Math.round(ratio * n))).toBeGreaterThan(0.02)
    }
    expect(getIdleTap(0)).toBeGreaterThanOrEqual(0)
  })
})

describe('hero hands: win and loss reactions', () => {
  for (const winStyle of [0, 1, 2]) {
    it(`win style ${winStyle}: raked in and celebrated without a pop`, () => {
      const worst = run((_, t) => ({ hasCards: true, winStyle, winnerSeconds: t > 0.5 ? t - 0.5 : -1 }), 4.5)
      expect(worst.d, JSON.stringify(worst)).toBeLessThan(0.16)
    })
  }
  for (const loseStyle of [0, 1]) {
    it(`loss style ${loseStyle}: short, no pop, and over well before the next deal`, () => {
      const worst = run((_, t) => ({ hasCards: true, loseStyle, loseSeconds: t > 0.5 ? t - 0.5 : -1 }), 3)
      expect(worst.d, JSON.stringify(worst)).toBeLessThan(0.16)
      expect(LOSE_SECONDS).toBeLessThanOrEqual(2)
      const pose = (loseSeconds: number, extra: Partial<HeroHandsInput> = {}) => {
        const anchors = createHeroHandsAnchors()
        return evaluateHeroHands({
          cue: 'ready', elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0, wagerIntensity: 0.5 }),
          peeking: false, winnerSeconds: -1, flickSeconds: -1, deal: null, time: 3, drunkLevel: 0, reducedMotion: false, anchors, hasCards: true, loseStyle, loseSeconds, ...extra,
        }, createHeroHandsPose())
      }
      // It moves the hands mid-reaction, and is gone (plain idle) once over; reduced motion: none at all.
      expect(Math.abs(pose(0.5).right.pitch - pose(-1).right.pitch)).toBeGreaterThan(0.03)
      expect(pose(LOSE_SECONDS + 0.01).right.pitch).toBeCloseTo(pose(-1).right.pitch, 6)
      expect(pose(0.5, { reducedMotion: true }).right.pitch).toBeCloseTo(pose(-1, { reducedMotion: true }).right.pitch, 6)
      // Never while looking at the cards.
      expect(pose(0.5, { peeking: true }).right.pitch).toBeCloseTo(pose(-1, { peeking: true }).right.pitch, 6)
    })
  }
})
