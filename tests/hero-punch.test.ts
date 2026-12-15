import { describe, expect, it } from 'vitest'
import {
  createHeroHandsAnchors,
  createHeroHandsPose,
  evaluateHeroHands,
  getPunchContact,
  getPunchDepth,
  getRestX,
  getRestY,
  HAND_DEPTH,
  HERO_PUNCH,
  HERO_PUNCH_SECONDS,
  MIN_HAND_DEPTH,
  type HeroHandsInput,
} from '@/components/three/firstPersonHandPose'
import { getPokerActionMotionProfile } from '@/components/three/pokerActionPose'
import { PUNCH_IMPACT_AT, PUNCH_IMPACT_HOLD_END } from '@/components/three/prankTimeline'
import { holeFacesShown } from '@/components/three/firstPersonHands'

const TAN = Math.tan((60 * Math.PI) / 360)

function poseAt(seconds: number, x: number, y: number, extra: Partial<HeroHandsInput> = {}) {
  const anchors = createHeroHandsAnchors()
  const out = createHeroHandsPose()
  evaluateHeroHands({
    cue: 'ready', elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0, wagerIntensity: 0.5 }),
    peeking: false, winnerSeconds: -1, flickSeconds: -1, deal: null, time: 3, drunkLevel: 0, reducedMotion: false,
    anchors, punch: { seconds, x, y }, ...extra,
  }, out)
  return { out, anchors }
}

/** Where the knuckles and the elbow are, in metres in the lens's space. */
function arm(seconds: number, x: number, y: number) {
  const { out, anchors } = poseAt(seconds, x, y)
  const hand = out.right
  const knuckles = [hand.x * hand.depth * TAN * anchors.aspect, hand.y * hand.depth * TAN, -hand.depth]
  const elbow = [out.punch.elbowX, out.punch.elbowY, out.punch.elbowZ]
  return { out, hand, knuckles, elbow, length: Math.hypot(knuckles[0]! - elbow[0]!, knuckles[1]! - elbow[1]!, knuckles[2]! - elbow[2]!) }
}

// Faces across the table, at the far left, at the far right and next to the hero (NDC).
const TARGETS: Array<[string, number, number]> = [['across', 0, 0.3], ['far left', -0.7, 0.31], ['far right', 0.7, 0.31], ['neighbour', 0.95, 0.2]]

describe("the hero's own punch", () => {
  it('lands when the avatars punch does, and is over in good time', () => {
    expect(HERO_PUNCH.driveEnd).toBeLessThanOrEqual(PUNCH_IMPACT_AT)
    expect(HERO_PUNCH.driveEnd).toBeGreaterThan(PUNCH_IMPACT_AT - 0.06)
    expect(HERO_PUNCH.holdEnd).toBe(PUNCH_IMPACT_HOLD_END)
    expect(HERO_PUNCH_SECONDS).toBeLessThan(2.6)
  })

  for (const [name, x, y] of TARGETS) {
    it(`the knuckles are on the jaw at contact (${name})`, () => {
      const { out, hand } = arm(PUNCH_IMPACT_AT, x, y)
      const contact = getPunchContact(x, y, createHeroHandsAnchors(), { x: 0, y: 0 })
      // On the target, under the eye line by about half a fist (the head stays in sight over it), on screen.
      expect(Math.abs(hand.x - contact.x)).toBeLessThan(0.04)
      expect(Math.abs(hand.y - contact.y)).toBeLessThan(0.03)
      expect(contact.y).toBeLessThan(y - 0.05)
      expect(contact.y).toBeGreaterThan(y - 0.2)
      expect(Math.abs(contact.x)).toBeLessThanOrEqual(HERO_PUNCH.edgeX)
      expect(Math.abs(contact.x - x)).toBeLessThan(0.2)
      // A closed fist, turned palm down, thrown by the right hand, taken straight (no spring lag).
      expect(hand.fist).toBeGreaterThan(0.97)
      expect(hand.punch).toBeGreaterThan(0.97)
      expect(out.punch.side).toBe(1)
      expect(out.punch.roll).toBeGreaterThan(1)
      expect(out.punch.direct).toBeGreaterThan(0.97)
    })

    it(`the arm is as long as the drawn arm at full reach, its end out of sight (${name})`, () => {
      const { hand, elbow, length, out } = arm(HERO_PUNCH.driveEnd, x, y)
      void out
      // Knuckles to the end of the sleeve: the drawn arm is about 0.58 m, so the end is at or past the tail point.
      expect(length).toBeGreaterThan(0.4)
      expect(length).toBeLessThan(0.6)
      expect(hand.depth).toBeGreaterThanOrEqual(MIN_HAND_DEPTH)
      // The tail point is below the bottom of the view by more than the sleeve's own half width.
      const tailNdcY = elbow[1]! / (-elbow[2]! * TAN)
      expect(tailNdcY).toBeLessThan(-1.4)
    })
  }

  it('winds up before it goes: the fist is drawn back nearer the eye, then drives out fast', () => {
    const guard = arm(HERO_PUNCH.raiseEnd, 0, 0.3).hand
    const cocked = arm(HERO_PUNCH.driveStart, 0, 0.3).hand
    const hit = arm(HERO_PUNCH.driveEnd, 0, 0.3).hand
    expect(cocked.depth).toBeLessThan(guard.depth - 0.1)
    expect(cocked.x).toBeGreaterThan(guard.x + 0.15)
    expect(hit.depth).toBeGreaterThan(cocked.depth + 0.15)
    expect(HERO_PUNCH.driveEnd - HERO_PUNCH.driveStart).toBeLessThan(0.14)
    // Shut before it is up, and all through the wind-up.
    for (const t of [0.3, 0.6, 0.9, 1.1]) expect(arm(t, 0, 0.3).hand.fist).toBeGreaterThan(0.95)
  })

  it('starts and ends on the rail, hand open again', () => {
    const anchors = createHeroHandsAnchors()
    for (const t of [0, HERO_PUNCH_SECONDS - 0.001]) {
      const { hand } = arm(t, 0.4, 0.3)
      expect(Math.abs(hand.x - getRestX(1, anchors))).toBeLessThan(0.02)
      expect(Math.abs(hand.y - getRestY(1))).toBeLessThan(0.03)
      expect(Math.abs(hand.depth - HAND_DEPTH)).toBeLessThan(0.01)
      expect(hand.punch).toBeLessThan(0.02)
      expect(hand.fist).toBeLessThan(0.3)
    }
    expect(poseAt(HERO_PUNCH_SECONDS + 0.01, 0.4, 0.3).out.punch.side).toBe(0)
  })

  it('moves smoothly: outside the drive, no channel of the target leaps in a frame', () => {
    const DT = 1 / 60
    let previous = arm(0, -0.5, 0.3)
    for (let t = DT; t < HERO_PUNCH_SECONDS; t += DT) {
      const now = arm(t, -0.5, 0.3)
      const driving = t > HERO_PUNCH.driveStart - DT && t < HERO_PUNCH.driveEnd + 2 * DT
      if (!driving) {
        expect(Math.abs(now.hand.x - previous.hand.x), `x at ${t.toFixed(3)}`).toBeLessThan(0.045)
        expect(Math.abs(now.hand.y - previous.hand.y), `y at ${t.toFixed(3)}`).toBeLessThan(0.03)
        expect(Math.abs(now.hand.depth - previous.hand.depth), `depth at ${t.toFixed(3)}`).toBeLessThan(0.02)
        expect(Math.abs(now.out.punch.roll - previous.out.punch.roll), `roll at ${t.toFixed(3)}`).toBeLessThan(0.12)
      }
      expect(Math.abs(now.hand.fist - previous.hand.fist), `fist at ${t.toFixed(3)}`).toBeLessThan(0.12)
      previous = now
    }
  })

  it('the other hand goes over onto the cards and guards them through the swing, then rests again', () => {
    const anchors = createHeroHandsAnchors()
    for (let t = 0; t < HERO_PUNCH_SECONDS; t += 0.05) {
      const { out } = poseAt(t, 0.3, 0.3)
      // Never far from its rest spot (it slides onto the cards' edge, it does not travel), never thrown.
      expect(Math.abs(out.left.x - getRestX(-1, anchors))).toBeLessThan(0.045)
      expect(Math.abs(out.left.y - getRestY(-1))).toBeLessThan(0.03)
      expect(out.left.punch).toBe(0)
    }
    // On the cards for the whole swing (toward them, spread over their edge) and home at the end.
    for (const t of [0.6, 1.0, PUNCH_IMPACT_AT, 1.4]) {
      const { out } = poseAt(t, 0.3, 0.3)
      expect(out.punch.guard).toBeGreaterThan(0.9)
      expect(out.left.x).toBeGreaterThan(getRestX(-1, anchors) + 0.02)
    }
    const end = poseAt(HERO_PUNCH_SECONDS - 0.02, 0.3, 0.3).out
    expect(end.punch.guard).toBeLessThan(0.05)
  })

  it('a look at the cards is put down first, and reduced motion draws no punch', () => {
    const looking = poseAt(0.5, 0, 0.3, { peeking: true })
    expect(looking.out.cards.held).toBe(0)
    expect(looking.out.right.hold).toBe(0)
    // The whole punch: neither hand holds the cards or stands guard in a look (the cards lie flat,
    // so their faces go: see holeFacesShown); the left hand guards them on the rail instead.
    for (let t = 0; t < HERO_PUNCH_SECONDS; t += 0.05) {
      const { out } = poseAt(t, 0, 0.3, { peeking: true })
      expect(out.cards.held).toBe(0)
      expect(out.right.hold).toBe(0)
      expect(out.left.hold).toBe(0)
    }
    const calm = poseAt(PUNCH_IMPACT_AT, 0, 0.3, { reducedMotion: true })
    expect(calm.out.right.punch).toBe(0)
    expect(calm.out.punch.side).toBe(0)
  })

  it('a nearer target is hit nearer: the reach follows the arm, never the far wall', () => {
    const view = { aspect: 16 / 9, tanHalf: TAN }
    const across = getPunchDepth(0, 0.2, view, HERO_PUNCH.tail[0])
    const side = getPunchDepth(-0.7, 0.2, view, HERO_PUNCH.tail[0] - 0.7 * HERO_PUNCH.tailLean)
    // A wider lens (a narrow window) changes the metres, not the rule.
    expect(getPunchDepth(0, 0.2, { aspect: 1.2, tanHalf: Math.tan((66 * Math.PI) / 360) }, HERO_PUNCH.tail[0])).toBeGreaterThan(0.55)
    expect(across).toBeGreaterThan(0.6)
    expect(across).toBeLessThan(0.8)
    expect(side).toBeLessThan(across)
    expect(side).toBeGreaterThanOrEqual(MIN_HAND_DEPTH)
  })
})

describe('the peek rule while punching', () => {
  it('faces only while really looking with the edge lifted, or once revealed', () => {
    expect(holeFacesShown(true, true, 0.4, false)).toBe(true)
    // Look key still held, but the hand let go for the punch and the cards are flat again: face down.
    expect(holeFacesShown(true, true, 0, false)).toBe(false)
    expect(holeFacesShown(true, false, 0.4, false)).toBe(false)
    expect(holeFacesShown(false, true, 0.4, true)).toBe(false)
    expect(holeFacesShown(true, false, 0, true)).toBe(true)
  })
})
