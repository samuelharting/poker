import { describe, expect, it } from 'vitest'
import { createHeroHandsAnchors, createHeroHandsPose, evaluateHeroHands, HERO_PUNCH, HERO_PUNCH_SECONDS } from '@/components/three/firstPersonHandPose'
import { getPokerActionMotionProfile } from '@/components/three/pokerActionPose'

const TAN = Math.tan((60 * Math.PI) / 360)

/** The knuckles (metres in the lens's space) of the hero's own punch at `seconds`. */
function knuckles(seconds: number) {
  const anchors = createHeroHandsAnchors()
  const out = createHeroHandsPose()
  evaluateHeroHands({
    cue: 'ready', elapsedMs: 99999, profile: getPokerActionMotionProfile('ready', { variant: 0, wagerIntensity: 0.5 }),
    peeking: false, winnerSeconds: -1, flickSeconds: -1, deal: null, time: 3, drunkLevel: 0, reducedMotion: false,
    anchors, punch: { seconds, x: 0.02, y: 0.3 },
  }, out)
  const h = out.right
  return [h.x * h.depth * TAN * anchors.aspect, h.y * h.depth * TAN, -h.depth]
}

function speed(t: number) {
  const dt = 1 / 240
  const a = knuckles(t - dt)
  const b = knuckles(t + dt)
  return Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!) / (2 * dt)
}

describe("the hero's punch flows (hands round)", () => {
  it('the fist does not stop dead between coming up and drawing back', () => {
    let slowest = Infinity
    for (let t = HERO_PUNCH.raiseEnd * 0.7; t <= HERO_PUNCH.raiseEnd * 1.3; t += 1 / 120) slowest = Math.min(slowest, speed(t))
    expect(slowest).toBeGreaterThan(0.15)
  })

  it('the arm runs from the rebound straight on home, no stop in between', () => {
    let slowest = Infinity
    for (let t = HERO_PUNCH.recoilEnd - 0.1; t <= HERO_PUNCH.recoilEnd + 0.15; t += 1 / 120) slowest = Math.min(slowest, speed(t))
    expect(slowest).toBeGreaterThan(0.2)
  })

  it('the drive is by far the fastest part, and the fist is still on the jaw for the hold', () => {
    let drive = 0
    let rest = 0
    for (let t = 0.02; t < HERO_PUNCH_SECONDS - 0.02; t += 1 / 120) {
      const v = speed(t)
      if (t > HERO_PUNCH.driveStart && t < HERO_PUNCH.driveEnd + 0.02) drive = Math.max(drive, v)
      else if (t > HERO_PUNCH.driveEnd + 0.06) rest = Math.max(rest, v)
    }
    expect(drive).toBeGreaterThan(4 * rest)
    expect(speed((HERO_PUNCH.driveEnd + HERO_PUNCH.holdEnd) / 2 + 0.02)).toBeLessThan(0.5)
  })
})
