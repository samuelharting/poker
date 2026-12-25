import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHeroRig, stubLoaders, type HeroRig } from './support/heroHandsRig'
import type { ThreeActionCue } from '@/components/three/tableViewModel'

/**
 * How the hero's forearms swing (not only where the hands go). The elbow is a point off screen and the wrist
 * takes up the difference, so a hand that turns fast can whip the whole sleeve round: it once did, at 550 deg/s.
 */
const DEG = 180 / Math.PI
/** The fastest a forearm may turn (deg/s), and the most that may change in 1/60 s. */
const SWING_MAX = 150
const KICK_MAX = 80
/** The most the wrist bends in any of them (deg). */
const BEND_MAX = 36

type Force = Parameters<HeroRig['step']>[1]

function swing(rig: HeroRig, fps: number, seconds: number, force: (e: number) => Force) {
  const dt = 1 / fps
  for (let step = 0; step < fps; step += 1) rig.step(dt, null)
  const last: Array<{ aim: THREE.Vector3; rate: number } | null> = [null, null]
  const worst = { rate: 0, rateAt: '', kick: 0, kickAt: '', bend: 0 }
  for (let e = 0; e < seconds; e += dt) {
    rig.step(dt, force(e))
    for (const side of [1, -1] as const) {
      const mesh = side === 1 ? rig.hands.right : rig.hands.left
      const joints = side === 1 ? rig.hands.rigs!.right : rig.hands.rigs!.left
      const aim = joints.forearm.clone()
      worst.bend = Math.max(worst.bend, Math.acos(Math.min(1, aim.z)) * DEG)
      aim.x *= side
      aim.applyQuaternion(mesh.quaternion)
      const slot = side === 1 ? 0 : 1
      const before = last[slot]
      const rate = before ? (aim.angleTo(before.aim) * DEG) / dt : 0
      if (rate > worst.rate) { worst.rate = rate; worst.rateAt = `${side} ${e.toFixed(2)}` }
      const kick = before ? Math.abs(rate - before.rate) * (fps / 60) : 0
      if (kick > worst.kick) { worst.kick = kick; worst.kickAt = `${side} ${e.toFixed(2)}` }
      last[slot] = { aim, rate }
    }
  }
  return worst
}

const cue = (name: ThreeActionCue, share = 0) => (e: number): Force => ({ cue: name, elapsedMs: e * 1000, wagerShare: share })
const GESTURES: ReadonlyArray<[string, number, (e: number) => Force]> = [
  ['call', 2.4, cue('call', 0.05)],
  ['raise', 2.4, cue('raise', 0.35)],
  ['all in', 2.4, cue('all_in', 1)],
  ['check', 1.6, cue('check')],
  ['fold', 2, cue('fold')],
  ['win, pump', 4.4, e => ({ winnerSeconds: e, winStyle: 1 })],
  ['win, palms', 4.4, e => ({ winnerSeconds: e, winStyle: 2 })],
  ['raise cut short', 2, e => e < 0.5 ? { cue: 'raise', elapsedMs: e * 1000, wagerShare: 0.35 } : null],
]

describe('hero arms: no gesture whips the forearm round', () => {
  beforeAll(() => stubLoaders())
  afterAll(() => vi.unstubAllGlobals())
  for (const person of ['male-adult-18', 'male-adult-04', 'business-male-05'] as const) for (const fps of [60, 30]) for (const [name, seconds, force] of GESTURES) {
    it(`${name}, ${person}, ${fps} fps`, async () => {
      const worst = swing(await createHeroRig(person), fps, seconds, force)
      expect(worst.rate, JSON.stringify(worst)).toBeLessThan(SWING_MAX)
      expect(worst.kick, JSON.stringify(worst)).toBeLessThan(KICK_MAX)
      expect(worst.bend, JSON.stringify(worst)).toBeLessThan(BEND_MAX)
    })
  }
})
