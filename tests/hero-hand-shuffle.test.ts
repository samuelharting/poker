import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHeroRig, stubLoaders, type HeroRig } from './support/heroHandsRig'
import { canHeroShuffle, startHeroShuffle } from '@/components/three/firstPersonHands'
import { createShuffleState, HERO_DECK_LAYERS, HERO_SHUFFLE, HERO_SHUFFLE_MIN_SECONDS, HERO_SHUFFLE_SECONDS, layShuffleLayer, sampleHeroShuffle, shufflePath } from '@/components/three/firstPersonShuffle'

const DT = 1 / 60
beforeAll(() => stubLoaders())
afterAll(() => vi.unstubAllGlobals())

async function ready(person: Parameters<typeof createHeroRig>[0] = 'male-adult-12') {
  const rig = await createHeroRig(person)
  rig.frame.cards = []
  for (let frame = 0; frame < 10; frame += 1) rig.step(DT, null)
  rig.hands.shuffle.spot.set(0.04, 0.39, 2.15)
  rig.hands.shuffle.size = 0.36
  return rig
}

/** Steps `frames` and returns the biggest move and the biggest change of speed of wrists and fingertips (screen heights a frame). */
function run(rig: HeroRig, frames: number, each?: (t: number) => void) {
  const last = new Map<string, { x: number; y: number; vx: number; vy: number }>()
  const worst = { step: 0, kick: 0, at: '' }
  for (let frame = 0; frame < frames; frame += 1) {
    rig.step(DT, null)
    each?.(rig.time - rig.hands.shuffle.at)
    for (const side of [1, -1] as const) for (const site of ['palm', 'indexTip', 'thumbTip'] as const) {
      const at = rig.site(side, site)
      const x = at.x * rig.camera.aspect
      const before = last.get(`${side}${site}`)
      const vx = before ? x - before.x : 0
      const vy = before ? at.y - before.y : 0
      if (before && frame > 1) {
        worst.step = Math.max(worst.step, Math.hypot(vx, vy))
        const kick = Math.hypot(vx - before.vx, vy - before.vy)
        if (kick > worst.kick) { worst.kick = kick; worst.at = `${side}${site} ${(rig.time - rig.hands.shuffle.at).toFixed(2)}` }
      }
      last.set(`${side}${site}`, { x, y: at.y, vx, vy })
    }
  }
  return worst
}

describe('the shuffle, card by card', () => {
  const layer = (t: number, index: number) => {
    layShuffleLayer(sampleHeroShuffle(t, createShuffleState()), index)
    const { x, y } = shufflePath()
    return { x: [...x], y: [...y] }
  }

  it('starts and ends as one squared deck on the felt', () => {
    for (const t of [-1, 0, HERO_SHUFFLE_SECONDS, HERO_SHUFFLE_SECONDS + 1]) {
      expect(sampleHeroShuffle(t, createShuffleState()).draw).toBeCloseTo(0, 6)
      const heights = new Set<string>()
      for (let index = 0; index < HERO_DECK_LAYERS; index += 1) {
        const { x, y } = layer(t, index)
        expect(Math.abs(x[0]! + x.at(-1)!)).toBeLessThan(1e-6)
        expect(Math.max(...y) - Math.min(...y)).toBeLessThan(1e-6)
        heights.add(y[0]!.toFixed(5))
      }
      expect(heights.size).toBe(HERO_DECK_LAYERS)
    }
  })

  it('no card jumps, sinks through the rail or changes length', () => {
    let last: ReturnType<typeof layer>[] = []
    for (let t = 0; t <= HERO_SHUFFLE_SECONDS; t += DT) {
      const now = Array.from({ length: HERO_DECK_LAYERS }, (_, index) => layer(t, index))
      now.forEach((path, index) => {
        let length = 0
        for (let row = 0; row < path.x.length; row += 1) {
          expect(path.y[row]!).toBeGreaterThan(0)
          if (row) length += Math.hypot(path.x[row]! - path.x[row - 1]!, path.y[row]! - path.y[row - 1]!)
          const was = last[index]
          if (was) expect(Math.hypot(path.x[row]! - was.x[row]!, path.y[row]! - was.y[row]!)).toBeLessThan(0.02)
        }
        // (A card is 0.103 long; a little of a tight curve is lost between its rows.)
        expect(length).toBeGreaterThan(0.092)
        expect(length).toBeLessThan(0.109)
      })
      last = now
    }
  })
})

describe('the hero shuffles', () => {
  for (const person of ['male-adult-12', 'male-adult-04', 'female-party-01'] as const) {
    it(`${person}: both hands stay on the cards, and nothing jumps`, async () => {
      const rig = await ready(person as 'male-adult-12')
      expect(canHeroShuffle(rig.hands)).toBe(true)
      expect(startHeroShuffle(rig.hands, rig.time + 0.5, HERO_SHUFFLE_SECONDS)).toBe(true)
      const { shuffle } = rig.hands
      const position = shuffle.deck.mesh.geometry.getAttribute('position')
      const inverse = new THREE.Matrix4()
      const point = new THREE.Vector3()
      let worst = 0
      let held = 0
      const motion = run(rig, 240, t => {
        expect(shuffle.deck.mesh.visible).toBe(t > 0 && t < HERO_SHUFFLE.give[1])
        if (t < 0.05 || t > HERO_SHUFFLE.give[1] - 0.05) return
        held += 1
        inverse.copy(shuffle.deck.mesh.matrixWorld).invert()
        for (const side of [1, -1] as const) {
          // The nearest of the thumb and the working fingers to any card (a fingertip's middle is about 8 mm inside its skin).
          let near = 1
          for (const site of ['thumbTip', 'middleTip', 'ringTip', 'indexTip'] as const) {
            point.copy(rig.world(side, site)).applyMatrix4(inverse)
            for (let vertex = 0; vertex < position.count; vertex += 3) near = Math.min(near, Math.hypot(position.getX(vertex) - point.x, position.getY(vertex) - point.y, position.getZ(vertex) - point.z))
          }
          worst = Math.max(worst, near)
        }
      })
      expect(held).toBeGreaterThan(100)
      expect(worst).toBeLessThan(0.024)
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.075)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.035)
      // Done: hands free again, the deck back on the table.
      expect(shuffle.weight).toBe(0)
      expect(shuffle.held).toBe(false)
    })
  }

  it('shows backs only: the deck has no face material at all', async () => {
    const rig = await ready()
    const [back, edge] = rig.hands.shuffle.deck.mesh.material
    expect(rig.hands.shuffle.deck.mesh.material).toHaveLength(2)
    expect((back as THREE.MeshStandardMaterial).map).toBe(rig.hands.cards[0]!.backMaterial.map)
    expect((edge as THREE.MeshStandardMaterial).map).toBeNull()
  })

  it('is put down smoothly when the next hand, a prank or the glass cuts in', async () => {
    for (const at of [0.3, 0.9, 1.3, 1.7, 2.2]) {
      const rig = await ready()
      startHeroShuffle(rig.hands, rig.time + 0.45, HERO_SHUFFLE_SECONDS)
      let cut = false
      const motion = run(rig, 200, t => {
        if (!cut && t > at) {
          cut = true
          rig.frame.cards = [{ rank: 'A', suit: 's' }, { rank: 'K', suit: 'h' }] as unknown as typeof rig.frame.cards
        }
        if (t > at + 0.35 || (cut && !Number.isFinite(t))) expect(rig.hands.shuffle.held).toBe(false)
      })
      expect(motion.step, `${at} ${JSON.stringify(motion)}`).toBeLessThan(0.11)
      expect(motion.kick, `${at} ${JSON.stringify(motion)}`).toBeLessThan(0.055)
    }
  })

  it('is hurried when time is short, and left to the last dealer when there is none', async () => {
    const rig = await ready()
    expect(startHeroShuffle(rig.hands, rig.time, HERO_SHUFFLE_MIN_SECONDS - 0.1)).toBe(false)
    expect(startHeroShuffle(rig.hands, rig.time, 2)).toBe(true)
    expect(rig.hands.shuffle.rate).toBeCloseTo(HERO_SHUFFLE_SECONDS / 2)
    rig.frame.reducedMotion = true
    rig.step(DT, null)
    expect(rig.hands.shuffle.held).toBe(false)
    expect(canHeroShuffle(rig.hands)).toBe(false)
  })
})
