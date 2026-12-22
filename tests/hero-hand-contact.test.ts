import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createDirectSkeleton, createHandRig, createHandRigShape, HAND_JOINTS, mixHandAngles, poseHandRig, skinVertex } from '@/components/three/firstPersonHandRig'
import { buildRealisticHandGeometry, buildRiggedHandGeometry, realisticFlipShapes, realisticHandShapes, realisticHoldShape, realisticShapeReference } from '@/components/three/firstPersonHandRealistic'
import { getHandShapePoses } from '@/components/three/firstPersonHandMesh'
import { createHeroRig, loadHandSource, stubLoaders, type HeroRig } from './support/heroHandsRig'
import { getRailClearance, getRailFrame, getRailTop } from '@/components/three/firstPersonHands'
import { CHECK_RAPS, FOLD_GRIP_AT, FOLD_RELEASE_AT, getHeroGestureSeconds, getHeroPileHeight, getHeroRakePull, getPilePush, getWagerTravelSeconds, HERO_RAKE, WAGER_DEPART_SECONDS } from '@/components/three/firstPersonHandPose'
import { getPokerActionMotionProfile } from '@/components/three/pokerActionPose'
import { createJointedFist, PUNCH_FIST_THUMB } from '@/components/three/prankEffects'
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
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.08)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.035)
    })
  }
})

describe('hero bet: picked up off a stack of any height', () => {
  for (const levels of [1, 5, 9, 14]) for (const chips of [1, 4, 9]) {
    it(`${chips} chips off a pile ${levels} high`, async () => {
      const rig = await createHeroRig()
      const wager = rig.wager as unknown as { layoutCount: number; chipBasePositions: Array<{ x: number; y: number; z: number }>; handPushed: boolean; lift: number }
      wager.layoutCount = chips
      wager.chipBasePositions = Array.from({ length: chips }, (_, level) => ({ x: 0, y: 0.013 + level * 0.028, z: 0 }))
      wager.handPushed = true
      wager.lift = levels * 0.028
      const travel = getWagerTravelSeconds(getPokerActionMotionProfile('call', { playerId: 'me', actionKey: '', wagerIntensity: 0.3 }))
      let worst = 0
      const motion = watch(rig, 95, e => ({ cue: 'call' as ThreeActionCue, elapsedMs: e * 1000, wagerShare: 0.05 }), e => {
        const push = getPilePush(e, travel)
        if (push < 0.001 || push > 0.999) return
        const pile = new THREE.Vector3().lerpVectors(rig.wager.start, rig.wager.target, push)
        pile.y = 0.4 + getHeroPileHeight(push, wager.lift) + chips * 0.014
        // Within half a chip (seen from here) of the middle of the pile.
        worst = Math.max(worst, gap(rig, screen(rig, pinch(rig, 1)), screen(rig, pile)))
      })
      expect(worst, JSON.stringify(motion)).toBeLessThan(0.09)
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.09)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.05)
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

describe('hero fold: the cards stay in the muck', () => {
  it('lie still on the felt, face down, until the next hand', async () => {
    const rig = await createHeroRig()
    const cards = rig.hands.cards
    rig.frame.hand = 7
    for (let e = 0; e < 1.4; e += DT) rig.step(DT, { cue: 'fold' as ThreeActionCue, elapsedMs: e * 1000 })
    const seat = rig.seat as unknown as { playback: { key: string; cue: string; startedAtMs: number } }
    seat.playback = { key: 'fold', cue: 'fold', startedAtMs: (rig.time - 1.4) * 1000 }
    const world = () => cards.map(card => card.group.getWorldPosition(new THREE.Vector3()))
    for (let frame = 0; frame < 30; frame += 1) rig.step(DT, null)
    const laid = world()
    // (Turning the head does not take them along.)
    rig.camera.rotateY(0.05)
    for (let frame = 0; frame < 60 * 20; frame += 1) rig.step(DT, null)
    world().forEach((at, index) => {
      expect(cards[index]!.group.visible).toBe(true)
      expect(at.distanceTo(laid[index]!)).toBeLessThan(0.01)
      expect(cards[index]!.face).toBeNull()
      expect(new THREE.Vector3(0, 1, 0).applyQuaternion(cards[index]!.group.getWorldQuaternion(new THREE.Quaternion())).y).toBeLessThan(-0.99)
    })
    rig.frame.hand = 8
    rig.step(DT, null)
    expect(cards.some(card => card.group.visible)).toBe(false)
  })
})

describe('hero win: the pot is drawn in by the fingers', () => {
  it('the fingertips are round the heap all the while it is pulled', async () => {
    const rig = await createHeroRig()
    const a = rig.hands.anchors
    let worst = 0
    const motion = watch(rig, 200, e => ({ winnerSeconds: e }), e => {
      const pull = getHeroRakePull(e)
      if (e < HERO_RAKE.gatherFrom + 0.02 || pull > 0.99) return
      // (In world terms: the heap slides straight from the pot to the stack's foot, as the room moves it.)
      const pot = (rig.scene as unknown as { pot: { group: THREE.Group; payoutTargets: THREE.Vector3[] } }).pot
      const heap = screen(rig, new THREE.Vector3().lerpVectors(pot.group.position, pot.payoutTargets[0]!, pull))
      const reach = Math.max(a.rakeHalfW, a.rakeHeapHalfW) * rig.camera.aspect
      worst = Math.max(worst, gap(rig, screen(rig, threeTips(rig, 1)), heap) / reach)
      // The left lets go early and never crosses the hero's cards.
      if (pull < HERO_RAKE.leftOff * 0.3) worst = Math.max(worst, gap(rig, screen(rig, threeTips(rig, -1)), heap) / reach)
    })
    expect(worst).toBeLessThan(1.25)
    expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.075)
    expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.035)
  })
})

describe('hero look: a hand on the cards while they are bent', () => {
  for (const person of ['male-adult-12', 'male-adult-04'] as const) {
    it(person, async () => {
      const rig = await createHeroRig(person)
      let worst = 0
      const motion = watch(rig, 180, () => undefined, e => {
        rig.seat.peeking = e < 1.8
        if (rig.hands.peek.bend < 0.05) return
        // The fingers lie on the backs of the pair: the nearest fingertip is within a card's half length of its middle.
        const pair = rig.hands.cards[0]!.group.getWorldPosition(new THREE.Vector3()).add(rig.hands.cards[1]!.group.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5)
        worst = Math.max(worst, Math.min(rig.world(1, 'indexTip').distanceTo(pair), rig.world(1, 'middleTip').distanceTo(pair)))
      })
      expect(worst).toBeLessThan(0.055)
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.075)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.035)
    })
  }
})

describe('hero look, every style: the thumb and the fingers are on the cards', () => {
  for (const style of ['lift', 'corner', 'pickup', 'glance', 'cupped'] as const) for (const person of ['male-adult-12', 'female-party-01'] as const) {
    it(`${style}, ${person}`, async () => {
      const rig = await createHeroRig(person as 'male-adult-12')
      ;(rig.hands.dev as Record<string, unknown>).peekStyle = style
      const side = style === 'corner' ? -1 : 1
      const vertex = new THREE.Vector3()
      let worst = 0
      const motion = watch(rig, 150, () => null, e => {
        rig.seat.peeking = e < 1.7
        if (rig.hands.peek.bend < 1) return
        for (const site of ['thumbTip', 'indexTip'] as const) {
          const tip = rig.world(side, site)
          let near = 1
          for (const card of rig.hands.cards) for (const mesh of [card.faceMesh, card.backMesh]) {
            mesh.updateWorldMatrix(true, false)
            const position = mesh.geometry.getAttribute('position')
            for (let index = 0; index < position.count; index += 1) near = Math.min(near, vertex.fromBufferAttribute(position as THREE.BufferAttribute, index).applyMatrix4(mesh.matrixWorld).distanceTo(tip))
          }
          worst = Math.max(worst, near)
        }
      })
      // (A fingertip's middle is about 8 mm inside its skin.)
      expect(worst).toBeGreaterThan(0.002)
      expect(worst).toBeLessThan(0.016)
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.085)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.04)
    })
  }
})

describe('hero hands at rest', () => {
  for (const person of ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05'] as const) {
    it(`${person}: every fingertip and the thumb lie on the rail, nothing through it, over a long idle`, async () => {
      const rig = await createHeroRig(person)
      rig.hands.idle.next = Infinity
      const frame = getRailFrame(rig.hands, rig.camera)
      const at = new THREE.Vector3()
      for (let second = 0; second < 20; second += 1) {
        for (let step = 0; step < 30; step += 1) rig.step(DT, null)
        for (const side of [1, -1] as const) {
          const mesh = side === 1 ? rig.hands.right : rig.hands.left
          expect(Math.abs(getRailClearance(mesh, frame.origin, frame.up, frame.forward))).toBeLessThan(0.0015)
          for (const site of ['indexTip', 'middleTip', 'ringTip', 'littleTip', 'thumbTip'] as const) {
            at.copy(rig.world(side, site)).applyMatrix4(rig.camera.matrixWorldInverse).sub(frame.origin)
            // (A fingertip's middle is about 7 mm above its pad.)
            const over = at.dot(frame.up) - getRailTop(at.dot(frame.forward))
            expect(over, `${side} ${site} ${second}`).toBeLessThan(site === 'thumbTip' ? 0.022 : 0.0135)
          }
        }
      }
    })
  }
})

describe('hero idle moves', () => {
  it('are rare and small, all get their turn, and never the same one twice running', async () => {
    const rig = await createHeroRig()
    const { idle } = rig.hands
    const seen: Array<{ kind: number; at: number }> = []
    const motion = watch(rig, 60 * 420, () => null, () => {
      if (Number.isFinite(idle.at) && seen.at(-1)?.at !== idle.at) seen.push({ kind: idle.kind, at: idle.at })
    })
    expect(seen.length).toBeGreaterThan(12)
    expect(new Set(seen.map(move => move.kind)).size).toBe(2)
    for (let index = 1; index < seen.length; index += 1) {
      expect(seen[index]!.kind).not.toBe(seen[index - 1]!.kind)
      expect(seen[index]!.at - seen[index - 1]!.at).toBeGreaterThan(13)
    }
    expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.02)
  })

  for (const kind of [0, 1]) {
    it(`kind ${kind} stops at once when it is your turn`, async () => {
      const rig = await createHeroRig()
      const still = await createHeroRig()
      ;(rig.hands.dev as { idleNow: (kind: number) => void }).idleNow(kind)
      for (let frame = 0; frame < 14; frame += 1) { rig.step(DT, null); still.step(DT, null) }
      expect(Number.isFinite(rig.hands.idle.at)).toBe(true)
      still.hands.idle.next = Infinity
      rig.frame.turn = still.frame.turn = true
      const motion = watch(rig, 18, () => { still.step(DT, null); return null })
      expect(Number.isFinite(rig.hands.idle.at)).toBe(false)
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.05)
      // A third of a second on, the hands are where they would have been without it.
      for (const side of [1, -1] as const) expect(gap(rig, screen(rig, rig.world(side, 'indexTip')), screen(still, still.world(side, 'indexTip')))).toBeLessThan(0.02)
    })
  }
})

describe('hero hands at rest: alive, never still, never jumping', () => {
  it('the fingers move a little over a minute, and both hands stay where they lie', async () => {
    const rig = await createHeroRig()
    const seen: number[][] = []
    const motion = watch(rig, 60 * 60, () => undefined, () => seen.push([...rig.hands.rigs!.right.angles.slice(0, 12)]))
    const range = seen[0]!.map((_, joint) => Math.max(...seen.map(angles => angles[joint]!)) - Math.min(...seen.map(angles => angles[joint]!)))
    expect(Math.max(...range)).toBeGreaterThan(0.12)
    expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.02)
  })
})

describe('hero hands: one action cutting into another', () => {
  for (const [first, second, at] of [['bet', 'fold', 0.35], ['bet', 'check', 0.6], ['check', 'bet', 0.25], ['fold', 'ready', 0.3], ['all_in', 'ready', 0.5], ['call', 'ready', 0.2]] as const) {
    it(`${first} cut short at ${at} s by ${second}`, async () => {
      const rig = await createHeroRig()
      const motion = watch(rig, 100, e => (e < at ? { cue: first as ThreeActionCue, elapsedMs: e * 1000, wagerShare: first === 'all_in' ? 1 : 0.1 } : { cue: second as ThreeActionCue, elapsedMs: second === 'ready' ? 1e9 : (e - at) * 1000 }))
      expect(motion.step, JSON.stringify(motion)).toBeLessThan(0.105)
      expect(motion.kick, JSON.stringify(motion)).toBeLessThan(0.055)
    })
  }
})

describe('the jointed hand', () => {
  it('the fist of a punch is the same one it was as a mesh of its own', async () => {
    const source = await loadHandSource('male-adult-12')
    const drawn = getHandShapePoses()
    const relaxed = realisticShapeReference(drawn)
    const shapes = realisticHandShapes(drawn)
    const fist = { ...shapes[1]!, thumb: PUNCH_FIST_THUMB }
    const shade = new Float32Array(source.position.length / 3).fill(1)
    const own = buildRealisticHandGeometry(source, [fist], relaxed, shade).getAttribute('position')
    const jointed = buildRiggedHandGeometry(source, shapes[0]!, relaxed, HAND_JOINTS, shade)
    const mesh = createJointedFist(jointed, new THREE.MeshStandardMaterial(), createHandRigShape(source, shapes, relaxed))
    const at = new THREE.Vector3()
    let worst = 0
    for (let vertex = 0; vertex < own.count; vertex += 3) {
      if (own.getZ(vertex) > 0.1) continue
      skinVertex(jointed, mesh.skeleton.boneMatrices!, vertex, at)
      worst = Math.max(worst, Math.hypot(at.x - own.getX(vertex), at.y - own.getY(vertex), at.z - own.getZ(vertex)))
    }
    expect(worst).toBeLessThan(2e-4)
  })

  it('at a full weight is exactly the shape it was built from (fist, raised finger, card hold: the punch and the flip-off look as they did)', async () => {
    const source = await loadHandSource('male-adult-12')
    const drawn = getHandShapePoses()
    const relaxed = realisticShapeReference(drawn)
    const shapes = [...realisticHandShapes(drawn, 'male-adult-12'), realisticHoldShape(drawn), ...realisticFlipShapes(drawn, 'male-adult-12')]
    const shade = new Float32Array(source.position.length / 3).fill(1)
    const whole = buildRealisticHandGeometry(source, shapes, relaxed, shade)
    const jointed = buildRiggedHandGeometry(source, shapes[0]!, relaxed, HAND_JOINTS, shade)
    const rig = createHandRig(createHandRigShape(source, shapes, relaxed))
    const skeleton = createDirectSkeleton()
    const at = new THREE.Vector3()
    const base = whole.getAttribute('position')
    for (let shape = 0; shape < shapes.length; shape += 1) {
      rig.weights.fill(0)
      if (shape > 0) rig.weights[shape - 1] = 1
      mixHandAngles(rig, DT, true)
      poseHandRig(rig, skeleton)
      const morph = shape > 0 ? whole.morphAttributes.position![shape - 1]! : null
      let worst = 0
      for (let vertex = 0; vertex < base.count; vertex += 3) {
        // The hand and wrist (the far end of the sleeve hangs on a shoulder bone the joints leave out).
        if (base.getZ(vertex) > 0.1) continue
        skinVertex(jointed, skeleton.boneMatrices!, vertex, at)
        worst = Math.max(worst, Math.hypot(at.x - base.getX(vertex) - (morph?.getX(vertex) ?? 0), at.y - base.getY(vertex) - (morph?.getY(vertex) ?? 0), at.z - base.getZ(vertex) - (morph?.getZ(vertex) ?? 0)))
      }
      expect(worst, `shape ${shape}`).toBeLessThan(2e-4)
    }
  })
})
