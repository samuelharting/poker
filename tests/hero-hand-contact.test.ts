import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHeroRig, stubLoaders, type HeroRig } from './support/heroHandsRig'
import { getRailClearance, getRailFrame } from '@/components/three/firstPersonHands'
import { CHECK_RAPS, FOLD_GRIP_AT, FOLD_RELEASE_AT, getHeroGestureSeconds, getHeroRakePull, getPilePush, getWagerTravelSeconds, HERO_RAKE, WAGER_DEPART_SECONDS } from '@/components/three/firstPersonHandPose'
import { getPokerActionMotionProfile } from '@/components/three/pokerActionPose'
import type { ThreeActionCue } from '@/components/three/tableViewModel'

/**
 * Every action of the hero's hands, run through the real rig (the real body's hand, springs, joints and
 * placement) from the seated camera: are the fingers on the chips or cards all the while those move, do
 * the knuckles land on the rail, and does nothing jump. Distances are on the screen (NDC heights: 0.01 is
 * about 5 px at 1080p), since the hands ride near the lens and the chips lie on the table beyond.
 */
const DT = 1 / 60
beforeAll(() => stubLoaders())
afterAll(() => vi.unstubAllGlobals())

const screen = (rig: HeroRig, world: THREE.Vector3) => world.clone().project(rig.camera)
const gap = (rig: HeroRig, a: THREE.Vector3, b: THREE.Vector3) => Math.hypot((a.x - b.x) * rig.camera.aspect, a.y - b.y)
const tips = (rig: HeroRig, side: 1 | -1) => rig.world(side, 'indexTip').add(rig.world(side, 'middleTip')).multiplyScalar(0.5)
const pinch = (rig: HeroRig, side: 1 | -1) => tips(rig, side).add(rig.world(side, 'thumbTip')).multiplyScalar(0.5)
const threeTips = (rig: HeroRig, side: 1 | -1) => rig.world(side, 'indexTip').add(rig.world(side, 'middleTip')).add(rig.world(side, 'ringTip')).multiplyScalar(1 / 3)

/** Where the middle of the hero's pile is `e` seconds into a wager (animateWagers' path along the felt). */
function pileAt(rig: HeroRig, e: number, travel: number) {
  return new THREE.Vector3().lerpVectors(rig.wager.start, rig.wager.target, getPilePush(e, travel)).setY(0.4)
}
function layPile(rig: HeroRig, count: number, columns: number) {
  const wager = rig.wager as unknown as { layoutCount: number; chipBasePositions: Array<{ x: number; z: number }> }
  wager.layoutCount = count
  wager.chipBasePositions = Array.from({ length: count }, (_, k) => ({ x: ((Math.floor((k * columns) / count) % 2) - (columns > 1 ? 0.5 : 0)) * 0.274, z: (columns > 2 ? 0.5 - Math.floor((k * columns) / count / 2) : 0) * 0.274 }))
}

/** Steps a gesture and watches the drawn fingertips and wrists for jumps (per frame, NDC heights) and for sudden changes of speed. */
function watch(rig: HeroRig, frames: number, force: (e: number) => Parameters<HeroRig['step']>[1], each?: (e: number) => void) {
  const last = new Map<string, { at: THREE.Vector3; v: THREE.Vector2 }>()
  const worst = { step: 0, stepAt: '', kick: 0, kickAt: '' }
  for (let frame = 0; frame < frames; frame += 1) {
    const e = frame * DT
    rig.step(DT, force(e))
    each?.(e)
    for (const side of [1, -1] as const) {
      const mesh = side === 1 ? rig.hands.right : rig.hands.left
      const points = { wrist: mesh.getWorldPosition(new THREE.Vector3()), tip: rig.world(side, 'indexTip'), thumb: rig.world(side, 'thumbTip') }
      for (const [name, world] of Object.entries(points)) {
        const key = `${side}${name}`
        const at = screen(rig, world)
        const previous = last.get(key)
        const v = previous ? new THREE.Vector2((at.x - previous.at.x) * rig.camera.aspect, at.y - previous.at.y) : new THREE.Vector2()
        if (previous && frame > 1) {
          if (v.length() > worst.step) { worst.step = v.length(); worst.stepAt = `${key} ${e.toFixed(3)}` }
          const kick = v.clone().sub(previous.v).length()
          if (kick > worst.kick) { worst.kick = kick; worst.kickAt = `${key} ${e.toFixed(3)}` }
        }
        last.set(key, { at, v })
      }
    }
  }
  return worst
}

describe('hero bet: the chips move only under the fingers', () => {
  for (const [cue, count, columns, share] of [['call', 4, 1, 0.05], ['bet', 6, 1, 0.1], ['raise', 12, 2, 0.35], ['all_in', 24, 4, 1]] as const) {
    it(cue, async () => {
      const rig = await createHeroRig()
      layPile(rig, count, columns)
      const profile = getPokerActionMotionProfile(cue, { playerId: 'me', actionKey: '', wagerIntensity: 0.3 })
      const travel = getWagerTravelSeconds(profile)
      let worstGap = 0
      let reached = Infinity
      const both = cue === 'all_in'
      const size = rig.hands.anchors
      const motion = watch(rig, Math.ceil((getHeroGestureSeconds(cue, profile) + 0.4) / DT), e => ({ cue, elapsedMs: e * 1000, wagerShare: share }), e => {
        const push = getPilePush(e, travel)
        const pile = screen(rig, pileAt(rig, e, travel))
        const distance = Math.min(gap(rig, screen(rig, pinch(rig, 1)), pile), gap(rig, screen(rig, threeTips(rig, 1)), pile))
        // On the pile: within its own half width or height of its middle.
        const own = Math.max(size.pileHalfW * rig.camera.aspect, size.pileUp) * 1.25
        if (distance < own) reached = Math.min(reached, e)
        if (push > 0.001 && push < 0.999) {
          worstGap = Math.max(worstGap, distance / own)
          if (both && e > WAGER_DEPART_SECONDS + 0.12) worstGap = Math.max(worstGap, gap(rig, screen(rig, threeTips(rig, -1)), pile) / own)
        }
      })
      // The fingers are there before the chips leave, and never off them while they move.
      expect(reached).toBeLessThanOrEqual(WAGER_DEPART_SECONDS + 1e-6)
      expect(worstGap, JSON.stringify(motion)).toBeLessThan(1)
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.075)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.035)
    })
  }
})

describe('hero check: the knuckles knock on the rail', () => {
  it('is clear of the rail between the raps and on it at each', async () => {
    const rig = await createHeroRig()
    const frame = getRailFrame(rig.hands, rig.camera)
    const at: Array<[number, number]> = []
    const motion = watch(rig, 75, e => ({ cue: 'check' as ThreeActionCue, elapsedMs: e * 1000 }), e => at.push([e, getRailClearance(rig.hands.right, frame.origin, frame.up, frame.forward)]))
    const near = (time: number) => Math.min(...at.filter(([e]) => Math.abs(e - time) < 0.02).map(([, c]) => c))
    const between = (from: number, to: number) => Math.max(...at.filter(([e]) => e > from && e < to).map(([, c]) => c))
    expect(near(CHECK_RAPS.first)).toBeLessThan(0.004)
    expect(near(CHECK_RAPS.first)).toBeGreaterThan(-0.004)
    // (25 mm up before the first knock at the drawn size.)
    expect(between(0.1, CHECK_RAPS.first)).toBeGreaterThan(0.02)
    expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.09)
  })
})

describe('hero fold: the cards ride in the fingers', () => {
  it('the hand comes to the cards; from there they stay at the pinch until the release', async () => {
    const rig = await createHeroRig()
    const tempos = { snap: 1.25, toss: 1.05, slide: 0.9 }
    const profile = getPokerActionMotionProfile('fold', { playerId: 'me', actionKey: '', wagerIntensity: 0.3 })
    const tempo = tempos[profile.foldStyle as keyof typeof tempos] ?? 0.9
    const rest = rig.hands.cards[0]!.group.getWorldPosition(new THREE.Vector3())
    let held: number | null = null
    let drift = 0
    let early = 0
    let gripGap = Infinity
    const motion = watch(rig, 90, e => ({ cue: 'fold' as ThreeActionCue, elapsedMs: e * 1000 }), e => {
      const t = e * tempo
      const card = rig.hands.cards[0]!.group.getWorldPosition(new THREE.Vector3())
      if (t < FOLD_GRIP_AT) early = Math.max(early, card.distanceTo(rest))
      else if (t < FOLD_RELEASE_AT - 0.03) {
        const distance = card.distanceTo(pinch(rig, -1))
        if (held === null) { held = distance; gripGap = distance }
        drift = Math.max(drift, Math.abs(distance - held))
      }
    })
    // They lie still until the fingers have them.
    expect(early).toBeLessThan(1e-4)
    // The pinch is on the pair (its middle is within a card's length), and holds.
    expect(gripGap).toBeLessThan(0.075)
    expect(drift).toBeLessThan(0.006)
    expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.085)
    expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.035)
  })
})

describe('hero win: the pot is drawn in by the fingers', () => {
  it('the fingertips are round the heap all the while it is pulled', async () => {
    const rig = await createHeroRig()
    const a = rig.hands.anchors
    let worst = 0
    const motion = watch(rig, 200, e => ({ winnerSeconds: e }), e => {
      const pull = getHeroRakePull(e)
      if (e < HERO_RAKE.pullFrom || pull > 0.999) return
      const x = a.rakeMeetX + (a.rakeHomeX - a.rakeMeetX) * pull
      const y = a.rakeMeetY + (a.rakeHomeY - a.rakeMeetY) * pull
      for (const side of [1, -1] as const) worst = Math.max(worst, gap(rig, screen(rig, threeTips(rig, side)), new THREE.Vector3(x, y, 0)))
    })
    expect(worst).toBeLessThan(0.15)
    expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.075)
    expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.035)
  })
})

describe('hero hands: one action cutting into another', () => {
  for (const [first, second, at] of [['bet', 'fold', 0.35], ['bet', 'check', 0.6], ['check', 'bet', 0.25], ['fold', 'ready', 0.3], ['all_in', 'ready', 0.5], ['call', 'ready', 0.2]] as const) {
    it(`${first} cut short at ${at} s by ${second}`, async () => {
      const rig = await createHeroRig()
      const motion = watch(rig, 100, e => (e < at ? { cue: first as ThreeActionCue, elapsedMs: e * 1000, wagerShare: first === 'all_in' ? 1 : 0.1 } : { cue: second as ThreeActionCue, elapsedMs: second === 'ready' ? 1e9 : (e - at) * 1000 }))
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.1)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.055)
    })
  }
})
