import { afterEach, describe, expect, it } from 'vitest'
import {
  IDLE_LEAN_BACK,
  IDLE_SIP,
  IDLE_SQUARE_CHIPS,
  LIFE_IDLES,
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  lifeIdleWeight,
  updateAvatarAnimator,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'

// Arms round. Two things are pinned here.
// 1. The arm fixes: the fold toss stays inside arm's reach (the trunk used to dive after it), the
//    all-in hands ride over the felt instead of in it, the bet hand comes home unhurried.
// 2. The life idles (chin rub, knuckles, watch, sip, lean back, drumming, squaring the chips):
//    sparse, different per player, never over the hole cards, never up at the name plate.

type V = [number, number, number]
const anchors = {
  railR: [0.3, 0.9, -0.9] as V,
  railL: [-0.3, 0.9, -0.9] as V,
  cards: [0, 0.5, -1.6] as V,
  chest: [0, 1.1, -0.3] as V,
  chin: [0, 1.5, -0.35] as V,
  shoulderR: [0.25, 1.35, -0.15] as V,
  shoulderL: [-0.25, 1.35, -0.15] as V,
  stack: [0.5, 0.5, -1.5] as V,
  betSpot: [0, 0.5, -2.4] as V,
  tap: [0.15, 0.5, -1.3] as V,
  board: [0, 0.5, -4] as V,
  drinkRest: [-0.5, 0.5, -1.5] as V,
}

function input(overrides: Partial<AvatarAnimatorInput> = {}): AvatarAnimatorInput {
  return {
    time: 10, delta: 1 / 30, reducedMotion: false, acting: false, folded: false, winner: false, loser: false,
    hasCards: true, cue: 'ready', cueElapsedMs: 0, cueActive: false, actionKey: '', playerId: 'p1',
    wagerIntensity: 0, lookYaw: 0, lookPitch: -0.035, tableHeat: 0, idleTell: 'calm', celebration: 'victory',
    realistic: true, stackHeight: 0.12, anchors, ...overrides,
  }
}

const G = globalThis as { __idleForce?: number; __animQuiet?: boolean; __cardRest?: number }
afterEach(() => {
  delete G.__idleForce
  delete G.__animQuiet
  delete G.__cardRest
})

/** Plays the table for `seconds` and reports every big idle that started. */
function watch(seedName: string, seconds: number, overrides: Partial<AvatarAnimatorInput> = {}) {
  const state = createAvatarAnimatorState(seedName)
  const kinds: number[] = []
  let sips = 0
  let wasOn = false
  for (let i = 0; i < seconds * 30; i += 1) {
    updateAvatarAnimator(state, input({ time: 5 + i / 30, ...overrides }))
    const on = Number.isFinite(state.bigIdleStartedAt)
    if (on && !wasOn) kinds.push(state.bigIdleKind)
    wasOn = on
    if (state.sipRequest) {
      sips += 1
      state.sipRequest = false
    }
  }
  return { kinds, sips, state }
}

describe('arm fixes (arms round)', () => {
  it('the fold toss lets go within a hand of the cards, not half a metre out', () => {
    let farthest = 0
    for (let ms = 0; ms <= 1600; ms += 20) {
      const state = createAvatarAnimatorState('folder')
      const pose = computeAvatarTargetPose(state, input({ cue: 'fold', cueActive: true, cueElapsedMs: ms, actionKey: 'f1' }))
      farthest = Math.max(farthest, anchors.cards[2] - pose.handR[2], anchors.cards[2] - pose.handL[2])
    }
    // The old toss reached 0.48 past the cards on this table.
    expect(farthest).toBeLessThan(0.2)
    expect(farthest).toBeGreaterThan(-0.2)
  })

  it('the all-in keeps both wrists over the felt through the shove', () => {
    let lowest = Infinity
    let deepestLean = 0
    const restZ = computeAvatarTargetPose(createAvatarAnimatorState('shover'), input()).bodyPosition[2]
    for (let ms = 0; ms <= 1700; ms += 20) {
      const state = createAvatarAnimatorState('shover')
      const pose = computeAvatarTargetPose(state, input({ cue: 'all_in', cueActive: true, cueElapsedMs: ms, actionKey: 'a1', wagerIntensity: 1 }))
      lowest = Math.min(lowest, pose.handR[1] - anchors.stack[1], pose.handL[1] - anchors.stack[1])
      deepestLean = Math.max(deepestLean, restZ - pose.bodyPosition[2])
    }
    expect(lowest).toBeGreaterThan(0.05)
    // Still a lean into the shove, but not a dive.
    expect(deepestLean).toBeGreaterThan(0.08)
    expect(deepestLean).toBeLessThan(0.3)
  })

  it('the bet hand is still on its way home when the cue ends (no snap back to the rail)', () => {
    const state = createAvatarAnimatorState('bettor')
    const at = (ms: number) => computeAvatarTargetPose(state, input({ cue: 'bet', cueActive: true, cueElapsedMs: ms, actionKey: 'b1', wagerIntensity: 0.3 })).handR
    let fastest = 0
    let last = [...at(0)]
    for (let ms = 20; ms <= 1500; ms += 20) {
      const now = at(ms)
      fastest = Math.max(fastest, Math.hypot(now[0] - last[0]!, now[1] - last[1]!, now[2] - last[2]!) / 0.02)
      last = [...now]
    }
    // Target speed in seat units per second: the old return covered the whole reach in 0.14 s.
    expect(fastest).toBeLessThan(6)
  })

  it('gives every player their own habits (lean, slouch and tilt are not one number)', () => {
    const tilt: number[] = []
    const lean: number[] = []
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      G.__animQuiet = true
      const state = createAvatarAnimatorState(name)
      const pose = computeAvatarTargetPose(state, input())
      tilt.push(pose.bones.Head[2])
      lean.push(pose.bones.Torso[2])
    }
    // Some players tilt the head one way while leaning the other.
    expect(tilt.some((t, i) => Math.sign(t) !== Math.sign(lean[i]!))).toBe(true)
    expect(tilt.some((t, i) => Math.sign(t) === Math.sign(lean[i]!))).toBe(true)
  })
})

describe('life idles (arms round)', () => {
  it('every life idle keeps the hands off the hole cards and below the top of the head', () => {
    for (const kind of LIFE_IDLES) {
      for (const seedName of ['one', 'two', 'three', 'four']) {
        G.__animQuiet = true
        delete G.__idleForce
        const rest = computeAvatarTargetPose(createAvatarAnimatorState(seedName), input())
        const restHands = [[...rest.handR], [...rest.handL]]
        const restZ = rest.bodyPosition[2]
        // (The dev hook replays the idle for as long as it is set.)
        G.__idleForce = kind
        const state = createAvatarAnimatorState(seedName)
        let moved = 0
        for (let i = 0; i < 30 * 7; i += 1) {
          const pose = updateAvatarAnimator(state, input({ time: 5 + i / 30, canSip: true }))
          for (const hand of [pose.handR, pose.handL]) {
            for (const value of hand) expect(Number.isFinite(value)).toBe(true)
            // Name plates float over the head: no hand goes above the chin line plus a little.
            expect(hand[1]).toBeLessThan(anchors.chin[1] + 0.02)
            // Over the hole cards (a 0.3 by 0.24 patch round them, low over the felt)?
            const overCards = Math.abs(hand[0] - anchors.cards[0]) < 0.15 && Math.abs(hand[2] - anchors.cards[2]) < 0.12 && hand[1] < anchors.cards[1] + 0.2
            expect(overCards, `kind ${kind} seed ${seedName} frame ${i}`).toBe(false)
          }
          const reach = (hand: number[], home: number[]) => Math.hypot(hand[0]! - home[0]!, hand[1]! - home[1]!, hand[2]! - home[2]!)
          moved = Math.max(moved, reach(pose.handR, restHands[0]!) + reach(pose.handL, restHands[1]!) + Math.abs(pose.bodyPosition[2] - restZ) + pose.handShapeR.drum + pose.handShapeL.drum)
        }
        // The sip is played by the room (glass and drink); every other idle visibly does something.
        if (kind !== IDLE_SIP) expect(moved, `kind ${kind} seed ${seedName}`).toBeGreaterThan(0.1)
      }
    }
  })

  it('stays sparse: a player does a big idle a couple of times a minute at most', () => {
    for (const seedName of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
      const { kinds } = watch(seedName, 600, { canSip: true })
      expect(kinds.length).toBeGreaterThan(8)
      expect(kinds.length).toBeLessThan(25)
      for (let i = 1; i < kinds.length; i += 1) {
        if (LIFE_IDLES.includes(kinds[i] as (typeof LIFE_IDLES)[number])) expect(kinds[i]).not.toBe(kinds[i - 1])
      }
    }
  }, 60_000)

  it('differs per player: favourites are not shared, and the table shows most of the set', () => {
    const favourites = new Set<number>()
    const seen = new Set<number>()
    for (const seedName of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']) {
      const state = createAvatarAnimatorState(seedName)
      const ranked = [...LIFE_IDLES].sort((a, b) => lifeIdleWeight(state.seed, b) - lifeIdleWeight(state.seed, a))
      favourites.add(ranked[0]!)
      for (const kind of watch(seedName, 600, { canSip: true }).kinds) if (kind >= 11) seen.add(kind)
    }
    expect(favourites.size).toBeGreaterThanOrEqual(3)
    expect(seen.size).toBeGreaterThanOrEqual(6)
  }, 60_000)

  it('only sips when the room can show a glass, and asks for it exactly once per sip', () => {
    let withGlass = 0
    for (const seedName of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
      const dry = watch(seedName, 400)
      expect(dry.kinds).not.toContain(IDLE_SIP)
      expect(dry.sips).toBe(0)
      const wet = watch(seedName, 600, { canSip: true })
      expect(wet.sips).toBe(wet.kinds.filter(kind => kind === IDLE_SIP).length)
      withGlass += wet.sips
    }
    expect(withGlass).toBeGreaterThan(0)
  }, 60_000)

  it('never squares up chips that are not there', () => {
    for (const seedName of ['p1', 'p2', 'p3', 'p4']) {
      expect(watch(seedName, 500, { stackHeight: 0 }).kinds).not.toContain(IDLE_SQUARE_CHIPS)
    }
  }, 60_000)

  it('starts nothing while the hands are busy (smoke break) and nothing new under reduced motion', () => {
    for (const seedName of ['p1', 'p2', 'p3']) {
      expect(watch(seedName, 300, { idleBlocked: true, canSip: true }).kinds).toEqual([])
      const calm = watch(seedName, 600, { reducedMotion: true, canSip: true })
      expect(calm.sips).toBe(0)
      for (const kind of calm.kinds) expect(kind).toBeLessThan(11)
    }
  }, 60_000)

  it('the lean back comes back in: hands and body are home again after it', () => {
    G.__idleForce = IDLE_LEAN_BACK
    G.__animQuiet = true
    // (Hands round 2: home is where the player keeps their hands; this one keeps them on the rail.)
    G.__cardRest = 0
    const state = createAvatarAnimatorState('leaner')
    let farthest = 0
    let pose = updateAvatarAnimator(state, input({ time: 5 }))
    const restZ = pose.bodyPosition[2]
    for (let i = 1; i < 30 * 10; i += 1) {
      if (i === 30 * 6) delete G.__idleForce
      pose = updateAvatarAnimator(state, input({ time: 5 + i / 30 }))
      farthest = Math.max(farthest, pose.bodyPosition[2] - restZ)
    }
    expect(farthest).toBeGreaterThan(0.06)
    expect(farthest).toBeLessThan(0.2)
    expect(Math.abs(pose.handR[1] - anchors.railR[1])).toBeLessThan(0.12)
  })
})
