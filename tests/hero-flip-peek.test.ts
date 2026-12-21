import { describe, expect, it } from 'vitest'
import {
  createHeroHandsAnchors,
  createHeroHandsPose,
  evaluateHeroHands,
  FLIP_POSE,
  getFlipOffHand,
  getFlipOffWrist,
  HERO_FLIP_OFF_SECONDS,
  type HeroHandsInput,
} from '@/components/three/firstPersonHandPose'
import { FLIP_OFF_SECONDS } from '@/components/three/avatarAnimator'
import { PEEK_CARDS, PEEK_STYLE_SPECS } from '@/components/three/firstPersonHands'
import { getPokerActionMotionProfile } from '@/components/three/pokerActionPose'
import type { ThreeActionCue } from '@/components/three/tableViewModel'
import { DEFAULT_PEEK_STYLE_3D, normalizePeekStyle3D, PEEK_STYLE_3D_LABELS, PEEK_STYLES_3D } from '@/lib/peekStyle'

function inputFor(extra: Partial<HeroHandsInput> = {}, cue: ThreeActionCue = 'ready', seconds = 99): HeroHandsInput {
  return {
    cue,
    elapsedMs: seconds * 1000,
    profile: getPokerActionMotionProfile(cue, { variant: 0, wagerIntensity: 0.5 }),
    peeking: false,
    winnerSeconds: -1,
    flickSeconds: -1,
    deal: null,
    time: 3,
    drunkLevel: 0,
    reducedMotion: false,
    anchors: createHeroHandsAnchors(),
    ...extra,
  }
}

const flipAt = (seconds: number, x: number, y = 0.1, extra: Partial<HeroHandsInput> = {}) =>
  evaluateHeroHands(inputFor({ flipOff: { seconds, x, y }, ...extra }), createHeroHandsPose())

describe('hero flip-off', () => {
  it('lasts as long as the avatars do', () => {
    expect(HERO_FLIP_OFF_SECONDS).toBe(FLIP_OFF_SECONDS)
  })

  it('uses the hand on the target side, unless that hand is busy and the other is free', () => {
    const input = inputFor()
    expect(getFlipOffHand(0.6, input, 0)).toBe(1)
    expect(getFlipOffHand(-0.6, input, 0)).toBe(-1)
    // Left hand holding the drink: the right gives the finger even for a target on the left.
    expect(getFlipOffHand(-0.6, inputFor({ leftAway: true }), 0)).toBe(1)
    // The right hand grips the cards in a look: it puts them down and goes up itself (no sweep across).
    expect(getFlipOffHand(0.6, input, 1)).toBe(1)
    // Pushing chips with the right: the left goes up.
    expect(getFlipOffHand(0.6, inputFor({}, 'bet', 0.2), 0)).toBe(-1)
  })

  it('puts the fingertip beside the face, never on it, and keeps the wrist on screen', () => {
    const anchors = createHeroHandsAnchors()
    const out = { x: 0, y: 0, lean: 0 }
    for (const [aimX, side] of [[0.7, 1], [-0.7, -1], [0, 1], [0, -1]] as const) {
      getFlipOffWrist(aimX, 0.15, side, anchors, out)
      expect(Math.abs(out.x)).toBeLessThanOrEqual(FLIP_POSE.edge)
      expect(out.y).toBeGreaterThanOrEqual(FLIP_POSE.low)
      expect(out.y).toBeLessThanOrEqual(FLIP_POSE.high)
      const tipX = out.x + Math.sin(out.lean) * FLIP_POSE.reach
      const tipY = out.y + Math.cos(out.lean) * FLIP_POSE.reach
      // The finger stops under the face or off to its side.
      expect(Math.abs(tipX - aimX) > 0.08 || tipY < 0.15 - 0.05).toBe(true)
    }
  })

  it('pushed aside by the pot readout, the finger still leans over toward a target straight across', () => {
    const anchors = { ...createHeroHandsAnchors(), potX: 0, potHalfW: 0.12, potTopY: -0.2, potBottomY: -0.32 }
    const out = { x: 0, y: 0, lean: 0 }
    getFlipOffWrist(0.02, 0.2, -1, anchors, out)
    expect(out.x).toBeLessThan(-0.12)
    expect(out.lean).toBeGreaterThan(0.1)
    expect(out.lean).toBeLessThanOrEqual(FLIP_POSE.aim)
  })

  it('a free hand on the far side stays on its own side of the cards and leans over (no sweep across)', () => {
    const anchors = createHeroHandsAnchors()
    const out = { x: 0, y: 0, lean: 0 }
    getFlipOffWrist(0.6, 0.2, -1, anchors, out)
    expect(out.x).toBeLessThan(anchors.cardsX)
    expect(out.lean).toBeGreaterThan(0.2)
    getFlipOffWrist(-0.6, 0.2, 1, anchors, out)
    expect(out.x).toBeGreaterThan(anchors.cardsX)
    expect(out.lean).toBeLessThan(-0.2)
  })

  it('rises into view, the middle finger up only once the fist is made, then goes home', () => {
    const rest = evaluateHeroHands(inputFor(), createHeroHandsPose())
    const early = flipAt(0.1, 0.6)
    expect(early.right.bird).toBeLessThan(0.05)
    const hold = flipAt(1.2, 0.6)
    expect(hold.right.fist).toBeGreaterThan(0.95)
    expect(hold.right.bird).toBeGreaterThan(0.95)
    expect(hold.right.flip).toBeGreaterThan(0.95)
    // The hand stands up off the rail: the wrist rises and the raised finger reaches well above the rest.
    expect(hold.right.y).toBeGreaterThan(rest.right.y + 0.1)
    expect(hold.right.y + FLIP_POSE.reach).toBeGreaterThan(rest.right.y + 0.5)
    expect(hold.right.depth).toBeGreaterThanOrEqual(FLIP_POSE.depth - 0.04)
    expect(hold.left.bird).toBe(0)
    // The bird never leads the fist.
    for (let t = 0; t < HERO_FLIP_OFF_SECONDS; t += 0.05) {
      const p = flipAt(t, 0.6)
      expect(p.right.bird).toBeLessThanOrEqual(p.right.fist + 1e-6)
    }
    const done = flipAt(HERO_FLIP_OFF_SECONDS + 0.01, 0.6)
    expect(done.right.bird).toBe(0)
    expect(done.right.flip).toBe(0)
  })

  it('reduced motion: the same pose, no jabs', () => {
    const a = flipAt(0.5, 0.6, 0.1, { reducedMotion: true })
    const b = flipAt(1.45, 0.6, 0.1, { reducedMotion: true })
    expect(a.right.depth).toBeCloseTo(b.right.depth, 6)
    expect(a.right.y).toBeCloseTo(b.right.y, 6)
  })

  it('a hand gripping the cards in a look puts them down before it goes up', () => {
    const looking = evaluateHeroHands(inputFor({ peeking: true, gripHand: -1, flipOff: { seconds: 1.2, x: -0.6, y: 0.1 } }), createHeroHandsPose())
    expect(looking.left.bird).toBeGreaterThan(0.9)
    expect(looking.left.hold).toBe(0)
    expect(looking.right.hold).toBe(0)
    expect(looking.cards.held).toBe(0)
  })
})

describe('3D peek styles', () => {
  it('has five styles with labels, a default, and falls back to the default', () => {
    // The first three ids are saved picks: they keep their places.
    expect([...PEEK_STYLES_3D]).toEqual(['lift', 'corner', 'pickup', 'glance', 'cupped'])
    expect(DEFAULT_PEEK_STYLE_3D).toBe('lift')
    expect(normalizePeekStyle3D('nope')).toBe('lift')
    expect(normalizePeekStyle3D('pickup')).toBe('pickup')
    // The stored id stays 'corner' (saved picks keep working); the look is the sideways one.
    expect(PEEK_STYLE_3D_LABELS.corner.name).toBe('Sideways')
    for (const style of PEEK_STYLES_3D) {
      const label = PEEK_STYLE_3D_LABELS[style]
      expect(label.name.length).toBeGreaterThan(0)
      // UI text rule: no em dashes.
      expect(`${label.name}${label.blurb}`).not.toMatch(/—/)
    }
  })

  it('every style has a spec with a sane clock (each part inside 0..1, in order)', () => {
    expect(PEEK_STYLE_SPECS.lift.cards).toBe(PEEK_CARDS)
    for (const style of PEEK_STYLES_3D) {
      const spec = PEEK_STYLE_SPECS[style]
      expect([1, -1]).toContain(spec.side)
      expect(spec.timing.up).toBeGreaterThan(0.3)
      expect(spec.timing.down).toBeGreaterThan(0.3)
      for (const part of [spec.timing.reach, spec.timing.slide, spec.timing.bend, spec.timing.guard]) {
        expect(part[0]).toBeGreaterThanOrEqual(0)
        expect(part[1]).toBeLessThanOrEqual(1)
        expect(part[1]).toBeGreaterThan(part[0]!)
      }
      // The faces show only once the cards are on the move toward the eye: the bend comes after the reach.
      expect(spec.timing.bend[0]).toBeGreaterThanOrEqual(spec.timing.reach[0])
    }
  })

  it('no style pops: each part of the look takes at least 0.16 s, up and down (the quick glance too)', () => {
    // (The peek parts drive the hand and cards straight, past the spring: a short window is a jump.)
    for (const style of PEEK_STYLES_3D) {
      const { timing } = PEEK_STYLE_SPECS[style]
      for (const part of [timing.reach, timing.slide, timing.bend, timing.guard]) {
        const width = part[1]! - part[0]!
        expect(width * timing.up, `${style} up`).toBeGreaterThanOrEqual(0.16)
        expect(width * timing.down, `${style} down`).toBeGreaterThanOrEqual(0.16)
      }
    }
  })
})
