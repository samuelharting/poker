import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  ROOM_BIG_POT_BLINDS,
  RoomMoments,
  SWELL_SECONDS,
  TENSION_IN_SECONDS,
  momentHash,
  swellEnvelope,
  type RoomMomentsInput,
} from '@/components/three/roomMoments'
import {
  NEON_LETTER_FLOOR,
  RoomLife,
  collapseNeonLetter,
  VIGNETTE_HUSH,
  WASH_HUSH_DIM,
  bulbShimmer,
  neonLetterFlicker,
} from '@/components/three/roomLife'
import { DogBrain, type RoomDog } from '@/components/three/roomDog'
import type { ThreeTableViewModel } from '@/components/three/tableViewModel'

const FPS = 60

function input(overrides: Partial<RoomMomentsInput>): RoomMomentsInput {
  return { time: 0, handNumber: 1, inHand: true, potBlinds: 0, allInKey: null, winner: false, showdown: false, reducedMotion: false, ...overrides }
}

describe('room moments', () => {
  it('hashes a hand the same way every time, spread over 0..1', () => {
    expect(momentHash(12, 1)).toBe(momentHash(12, 1))
    expect(momentHash(12, 1)).not.toBe(momentHash(12, 2))
    const values = Array.from({ length: 2000 }, (_, hand) => momentHash(hand, 3))
    for (const value of values) {
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
    const low = values.filter(value => value < 0.3).length / values.length
    expect(low).toBeGreaterThan(0.25)
    expect(low).toBeLessThan(0.35)
  })

  it('an all-in: one cue per hand, the hush comes in over about a second and lets go after the win', () => {
    const moments = new RoomMoments()
    let cues = 0
    let seen = 0
    let hushAt = Number.NaN
    for (let frame = 0; frame <= 20 * FPS; frame += 1) {
      const time = frame / FPS
      // Two players shove (two action keys), then a winner at 8 s, then the next hand at 12 s.
      const hand = time < 12 ? 7 : 8
      const allInKey = time < 2 ? null : time < 4 ? 'a' : time < 12 ? 'b' : null
      moments.update(input({ time, handNumber: hand, inHand: time < 8 || time >= 12, allInKey, winner: time >= 8 && time < 12, potBlinds: 10 }))
      if (moments.cueSerial !== seen) {
        seen = moments.cueSerial
        cues += 1
        expect(moments.cue).toBe('allin')
        expect(moments.cueHand).toBe(7)
      }
      if (Number.isNaN(hushAt) && moments.hush >= 0.999) hushAt = time
      if (time > 11.5 && time < 12) expect(moments.hush).toBe(0)
    }
    expect(cues).toBe(1)
    expect(hushAt - 2).toBeGreaterThan(TENSION_IN_SECONDS - 0.1)
    expect(hushAt - 2).toBeLessThan(TENSION_IN_SECONDS + 0.1)
  })

  it('a huge pot swells the lamp once and lets it settle; a small pot does nothing', () => {
    const moments = new RoomMoments()
    let peak = 0
    let after = 0
    for (let frame = 0; frame <= 14 * FPS; frame += 1) {
      const time = frame / FPS
      moments.update(input({ time, handNumber: 3, inHand: time < 1, winner: time >= 1, potBlinds: ROOM_BIG_POT_BLINDS + 6, showdown: time >= 1 }))
      peak = Math.max(peak, moments.swell)
      if (time > 1 + SWELL_SECONDS + 0.1) after = Math.max(after, moments.swell)
    }
    expect(peak).toBeCloseTo(1, 3)
    expect(after).toBe(0)
    // The big-pot cue covers the showdown (one wake-up per hand).
    expect(moments.cueSerial).toBe(1)
    expect(moments.cue).toBe('bigpot')

    const small = new RoomMoments()
    for (let frame = 0; frame <= 5 * FPS; frame += 1) {
      small.update(input({ time: frame / FPS, handNumber: 4, inHand: false, winner: true, potBlinds: ROOM_BIG_POT_BLINDS - 1 }))
    }
    expect(small.swell).toBe(0)
    expect(small.cueSerial).toBe(0)
  })

  it('a showdown cues once per hand', () => {
    const moments = new RoomMoments()
    for (let frame = 0; frame <= 6 * FPS; frame += 1) {
      const time = frame / FPS
      moments.update(input({ time, handNumber: time < 3 ? 5 : 6, inHand: false, showdown: true, winner: true, potBlinds: 4 }))
    }
    expect(moments.cueSerial).toBe(2)
    expect(moments.cue).toBe('showdown')
    expect(moments.cueHand).toBe(6)
  })

  it('reduced motion: the dog is still told, the room never changes', () => {
    const moments = new RoomMoments()
    for (let frame = 0; frame <= 4 * FPS; frame += 1) {
      moments.update(input({ time: frame / FPS, allInKey: 'x', reducedMotion: true }))
      expect(moments.hush).toBe(0)
      expect(moments.swell).toBe(0)
    }
    expect(moments.cueSerial).toBe(1)
  })

  it('the swell envelope rises, holds and falls inside its length', () => {
    expect(swellEnvelope(-1)).toBe(0)
    expect(swellEnvelope(0)).toBe(0)
    expect(swellEnvelope(2)).toBe(1)
    expect(swellEnvelope(SWELL_SECONDS)).toBe(0)
    let last = swellEnvelope(0)
    for (let t = 1 / FPS; t < SWELL_SECONDS; t += 1 / FPS) {
      const value = swellEnvelope(t)
      expect(Math.abs(value - last)).toBeLessThan(0.05)
      last = value
    }
  })

  it('a forced all-in hush holds, then lets go on release', () => {
    const moments = new RoomMoments()
    moments.update(input({ time: 0, inHand: false }))
    moments.force('allin', 0)
    for (let frame = 1; frame <= 3 * FPS; frame += 1) moments.update(input({ time: frame / FPS, inHand: false }))
    expect(moments.hush).toBe(1)
    moments.release()
    for (let frame = 3 * FPS + 1; frame <= 7 * FPS; frame += 1) moments.update(input({ time: frame / FPS, inHand: false }))
    expect(moments.hush).toBe(0)
  })
})

describe('room life', () => {
  it('the neon letter flickers now and then, briefly, never out', () => {
    let off = 0
    let flickers = 0
    let wasOff = false
    const seconds = 600
    for (let frame = 0; frame <= seconds * FPS; frame += 1) {
      const value = neonLetterFlicker(frame / FPS)
      expect(value).toBeGreaterThanOrEqual(NEON_LETTER_FLOOR - 1e-9)
      expect(value).toBeLessThanOrEqual(1)
      const dipped = value < 0.98
      if (dipped) off += 1
      if (dipped && !wasOff) flickers += 1
      wasOff = dipped
    }
    // About one short flicker every half minute or so; dimmed well under 5% of the time.
    expect(flickers).toBeGreaterThan(seconds / 60)
    expect(off / (seconds * FPS)).toBeLessThan(0.05)
    expect(neonLetterFlicker(123.4)).toBe(neonLetterFlicker(123.4))
  })

  it('the bulb glow only shimmers', () => {
    for (let t = 0; t < 60; t += 0.013) {
      const value = bulbShimmer(t)
      expect(value).toBeGreaterThan(0.97)
      expect(value).toBeLessThan(1.03)
    }
  })

  function makeView(overrides: Partial<ThreeTableViewModel> = {}) {
    return { handNumber: 9, phase: 'in_hand', pot: 100, bigBlind: 10, players: [], allInAnnouncement: null, ...overrides } as unknown as ThreeTableViewModel
  }

  function makeLife(simple = false) {
    const brain = new DogBrain(4)
    const wash = new THREE.PointLight('#ffffff', 5)
    const vignette = { value: 0.32 }
    const life = new RoomLife({ dog: { brain } as unknown as RoomDog, wash, vignette, simple })
    return { life, brain, wash, vignette }
  }

  it('an all-in hushes the edges (wash and vignette) and wakes the dog; the win lets go', () => {
    const { life, brain, wash, vignette } = makeLife()
    const allIn = makeView({ allInAnnouncement: { actionKey: 'k', visualSeat: 2 } as ThreeTableViewModel['allInAnnouncement'] })
    for (let frame = 0; frame <= 3 * FPS; frame += 1) {
      const time = frame / FPS
      life.update(time, 1 / FPS, false, true, 0, allIn, null)
      brain.update(time, false, life.dogInput)
    }
    expect(wash.intensity).toBeCloseTo(5 * (1 - WASH_HUSH_DIM), 5)
    expect(vignette.value).toBeCloseTo(0.32 + VIGNETTE_HUSH, 5)
    expect(life.tvGlow).toBeLessThan(1)
    expect(brain.awakeUntil).toBeGreaterThan(3)
    const done = makeView({ phase: 'between_hands', players: [{ isWinner: true, isHero: false, visibleCards: [] }] as unknown as ThreeTableViewModel['players'] })
    for (let frame = 3 * FPS + 1; frame <= 8 * FPS; frame += 1) life.update(frame / FPS, 1 / FPS, false, true, 0, done, null)
    expect(wash.intensity).toBeCloseTo(5, 5)
    expect(vignette.value).toBeCloseTo(0.32, 5)
    expect(life.tvGlow).toBe(1)
  })

  it('tiers 2 and 3, a low-tier device or the baked room, reduced motion and the lounge leave the room as it is', () => {
    const cases: Array<[number, boolean, boolean, boolean]> = [[2, false, true, false], [3, false, true, false], [0, false, true, true], [0, true, true, false], [0, false, false, false]]
    for (const [quality, reducedMotion, basement, simple] of cases) {
      const { life, wash, vignette } = makeLife(simple)
      const allIn = makeView({ allInAnnouncement: { actionKey: 'k', visualSeat: 2 } as ThreeTableViewModel['allInAnnouncement'] })
      for (let frame = 0; frame <= 3 * FPS; frame += 1) life.update(frame / FPS, 1 / FPS, reducedMotion, basement, quality, allIn, null)
      expect(wash.intensity).toBe(5)
      expect(vignette.value).toBe(0.32)
      expect(life.lampGain).toBe(1)
      expect(life.tvGlow).toBe(1)
    }
  })

  it('a low-tier device still wakes the dog, and its neon sign is one draw per mesh', () => {
    const { life, brain } = makeLife(true)
    const sign = new THREE.MeshStandardMaterial()
    const letter = sign.clone()
    const dispose = vi.spyOn(letter, 'dispose')
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), [sign, letter])
    mesh.name = 'theme-neon-sign'
    const root = new THREE.Group()
    root.add(mesh)
    const allIn = makeView({ allInAnnouncement: { actionKey: 'k', visualSeat: 2 } as ThreeTableViewModel['allInAnnouncement'] })
    for (let frame = 0; frame <= 2 * FPS; frame += 1) {
      life.update(frame / FPS, 1 / FPS, false, true, 0, allIn, root)
      brain.update(frame / FPS, false, life.dogInput)
    }
    expect(mesh.material).toBe(sign)
    expect(dispose).toHaveBeenCalled()
    expect(brain.awakeUntil).toBeGreaterThan(2)
    expect(life.dogInput.hush).toBeGreaterThan(0.9)
    // Twice is harmless.
    expect(() => collapseNeonLetter(root)).not.toThrow()
  })

  it('a theme change to the wash level becomes the new base', () => {
    const { life, wash } = makeLife()
    const view = makeView()
    life.update(0, 1 / FPS, false, true, 0, view, null)
    wash.intensity = 9
    life.update(1 / FPS, 1 / FPS, false, true, 0, view, null)
    expect(wash.intensity).toBe(9)
  })

  it('the haze swell eases instead of stepping', () => {
    const { life } = makeLife()
    const won = makeView({ phase: 'between_hands', players: [{ isWinner: true, isHero: false, visibleCards: [] }] as unknown as ThreeTableViewModel['players'] })
    let last = 0
    for (let frame = 0; frame <= 3 * FPS; frame += 1) {
      life.update(frame / FPS, 1 / FPS, false, true, 0, won, null)
      expect(life.airBoost - last).toBeLessThan(0.05)
      last = life.airBoost
    }
    expect(life.airBoost).toBeGreaterThan(0.99)
  })

  it('applies the neon: the letter dips on its own, the sign only hums', () => {
    const { life } = makeLife()
    const sign = new THREE.MeshStandardMaterial()
    sign.userData.baseEmissive = 2
    const letter = sign.clone()
    letter.userData.neonLetter = true
    const view = makeView({ phase: 'waiting' })
    let lowest = Infinity
    let signLowest = Infinity
    for (let frame = 0; frame <= 120 * FPS; frame += 1) {
      const time = frame / FPS
      life.update(time, 1 / FPS, false, true, 0, view, null)
      life.applyNeon([sign, letter], time, false, true)
      lowest = Math.min(lowest, letter.emissiveIntensity / 2)
      signLowest = Math.min(signLowest, sign.emissiveIntensity / 2)
    }
    expect(lowest).toBeLessThan(0.6)
    expect(signLowest).toBeGreaterThan(0.96)
  })
})
