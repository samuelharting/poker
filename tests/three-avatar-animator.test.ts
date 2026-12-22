import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  restingHands,
  FLIP_OFF_SECONDS,
  LIVE_PEEK_MIN_HOLD_SECONDS,
  getFlipOffHand,
  slapClap,
  winnerPointFocus,
  winnerPointsLeft,
  updateAvatarAnimator,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'
import {
  getPunchChairBack,
  PUNCH_CHAIR_BACK_END,
  PUNCH_CHAIR_IN_END,
  PUNCH_CHAIR_IN_START,
  PUNCH_GESTURE_SECONDS,
  PUNCH_IMPACT_AT,
  PUNCH_SIT_END,
  PUNCH_TARGET_REACT_SECONDS,
  PUNCH_WINDUP_END,
} from '@/components/three/prankTimeline'
import { HAND_SHAPES } from '@/components/three/avatarHands'
import { ARM_MAX_EXTENSION, getArmChain, getArmOvershoot, orientBoneFrame, solveArmIK } from '@/components/three/avatarIK'

const anchors = {
  railR: [0.3, 0.9, -0.9] as [number, number, number],
  railL: [-0.3, 0.9, -0.9] as [number, number, number],
  cards: [0, 0.5, -1.6] as [number, number, number],
  chest: [0, 1.1, -0.3] as [number, number, number],
  chin: [0, 1.5, -0.35] as [number, number, number],
  shoulderR: [0.25, 1.35, -0.15] as [number, number, number],
  shoulderL: [-0.25, 1.35, -0.15] as [number, number, number],
  stack: [0.5, 0.5, -1.5] as [number, number, number],
  betSpot: [0, 0.5, -2.4] as [number, number, number],
  tap: [0.15, 0.5, -1.3] as [number, number, number],
  board: [0, 0.5, -4] as [number, number, number],
  drinkRest: [-0.5, 0.5, -1.5] as [number, number, number],
}

function input(overrides: Partial<AvatarAnimatorInput> = {}): AvatarAnimatorInput {
  return {
    time: 10,
    delta: 1 / 60,
    reducedMotion: true,
    acting: false,
    folded: false,
    winner: false,
    loser: false,
    hasCards: false,
    cue: 'ready',
    cueElapsedMs: 0,
    cueActive: false,
    actionKey: '',
    playerId: 'p1',
    wagerIntensity: 0,
    lookYaw: 0,
    lookPitch: -0.035,
    tableHeat: 0,
    idleTell: 'calm',
    celebration: 'victory',
    anchors,
    ...overrides,
  }
}

describe('avatar animator: hand-offs', () => {
  it('the fold cue hands over to the folded-arms rest without a jump', () => {
    const state = createAvatarAnimatorState('p-fold')
    // Folded from the moment the cue starts (the server marks it with the action).
    computeAvatarTargetPose(state, input({ time: 9, folded: true, cue: 'fold', cueActive: true, cueElapsedMs: 0, actionKey: 'f1' }))
    const last = computeAvatarTargetPose(state, input({ time: 9.97, folded: true, cue: 'fold', cueActive: true, cueElapsedMs: 975, actionKey: 'f1' }))
    const end = { r: [...last.handR], l: [...last.handL], chest: last.bones.Chest[0] }
    const after = computeAvatarTargetPose(state, input({ time: 9.99, folded: true, cue: 'fold', cueActive: false, cueElapsedMs: 990, actionKey: 'f1' }))
    for (let axis = 0; axis < 3; axis += 1) {
      expect(Math.abs(after.handR[axis]! - end.r[axis]!)).toBeLessThan(0.03)
      expect(Math.abs(after.handL[axis]! - end.l[axis]!)).toBeLessThan(0.03)
    }
    expect(Math.abs(after.bones.Chest[0] - end.chest)).toBeLessThan(0.05)
  })

  it('a slow clap swings open slowly and closes fast', () => {
    expect(slapClap(0.05)).toBe(0)
    expect(slapClap(0.72)).toBeCloseTo(1, 5)
    // Opening (0.12 -> 0.72) takes twice as long as closing (0.72 -> 1).
    expect(slapClap(0.42)).toBeGreaterThan(0.4)
    expect(slapClap(0.95)).toBeLessThan(0.4)
    expect(slapClap(1.05)).toBe(slapClap(0.05))
  })
})

describe('avatar animator', () => {
  it('rests both hands on the rail when idle', () => {
    const pose = computeAvatarTargetPose(createAvatarAnimatorState('p1'), input())
    // Forearms out on the crown of the cushion, in front of the shoulders.
    expect(pose.handR[1]).toBeCloseTo(anchors.railR[1], 1)
    expect(pose.handR[2]).toBeLessThan(anchors.railR[2] - 0.05)
    expect(pose.handR[2]).toBeGreaterThan(anchors.railR[2] - 0.35)
    expect(pose.handR[2]).toBeLessThan(anchors.shoulderR[2] - 0.2)
    expect(pose.handL[0]).toBeLessThan(0)
    expect(pose.handR[0]).toBeGreaterThan(0)
  })

  it('varies the resting hands between players', () => {
    const styles = new Set<number>()
    for (let index = 0; index < 40; index += 1) styles.add(restingHands(anchors, index / 40).style)
    expect(styles.size).toBe(4)
    for (let index = 0; index < 40; index += 1) {
      const rest = restingHands(anchors, index / 40)
      // Hands never overlap: the wrists stay well apart.
      expect(rest.right[0] - rest.left[0]).toBeGreaterThan(0.26)
      // Wrists on the player's side of the crown (never down its inner
      // slope), with a relaxed curl.
      for (const wrist of [rest.right, rest.left]) {
        expect(wrist[2]).toBeLessThan(anchors.railR[2] - 0.04)
        expect(wrist[2]).toBeGreaterThan(anchors.railR[2] - 0.2)
      }
      expect(rest.curlR).toBeLessThanOrEqual(0.2)
      expect(rest.curlL).toBeLessThanOrEqual(0.2)
    }
  })

  it('throws both hands above the shoulders for a victory celebration', () => {
    const state = createAvatarAnimatorState('p1')
    computeAvatarTargetPose(state, input({ winner: true, time: 0 }))
    const pose = computeAvatarTargetPose(state, input({ winner: true, time: 2 }))
    expect(pose.handR[1]).toBeGreaterThan(anchors.shoulderR[1] + 0.4)
    expect(pose.handL[1]).toBeGreaterThan(anchors.shoulderL[1] + 0.4)
    expect(pose.bodyPosition[1]).toBeGreaterThan(0.1)
  })

  it('folds the arms and sits back after folding', () => {
    const state = createAvatarAnimatorState('p1')
    computeAvatarTargetPose(state, input({ folded: true, time: 0 }))
    const pose = computeAvatarTargetPose(state, input({ folded: true, time: 3 }))
    // Hands cross the body: right hand ends up left of centre and vice versa.
    expect(pose.handR[0]).toBeLessThan(0)
    expect(pose.handL[0]).toBeGreaterThan(0)
    expect(pose.bodyPosition[2]).toBeGreaterThan(0)
  })

  it('brings a hand to the chin or the rail while thinking on their turn', () => {
    const state = createAvatarAnimatorState('p1')
    computeAvatarTargetPose(state, input({ acting: true, time: 0 }))
    const pose = computeAvatarTargetPose(state, input({ acting: true, time: 2 }))
    const nearChin = Math.hypot(pose.handR[1] - anchors.chin[1], pose.handR[2] - anchors.chin[2]) < 0.25
    const nearRail = Math.abs(pose.handR[1] - anchors.railR[1]) < 0.25
    expect(nearChin || nearRail).toBe(true)
  })

  it('smooths state changes with springs instead of snapping', () => {
    const state = createAvatarAnimatorState('p1')
    const base = { reducedMotion: false }
    updateAvatarAnimator(state, input({ ...base, time: 0 }))
    const first = updateAvatarAnimator(state, input({ ...base, winner: true, time: 0.016 }))
    // One frame after winning the hand has only started to rise.
    expect(first.handR[1]).toBeLessThan(anchors.shoulderR[1] + 0.2)
    let pose = first
    for (let frame = 0; frame < 120; frame += 1) {
      pose = updateAvatarAnimator(state, input({ ...base, winner: true, time: 0.016 * (frame + 2) }))
    }
    expect(pose.handR[1]).toBeGreaterThan(anchors.shoulderR[1] + 0.3)
  })
})

describe('live peek tell', () => {
  const peekInput = (time: number, peeking: boolean) => input({ time, peeking, hasCards: true, reducedMotion: false })

  it('lifts the cards high, leans in and cocks the head so the tell reads across the table', () => {
    const state = createAvatarAnimatorState('p1')
    const rest = computeAvatarTargetPose(state, peekInput(0, false))
    let pose = rest
    for (let t = 0.1; t <= 1.5; t += 0.1) pose = computeAvatarTargetPose(state, peekInput(t, true))
    expect(pose.cardLift).toBeGreaterThan(0.95)
    // Leans over the cards (negative z is toward the table) and the elbows come out.
    expect(pose.bodyPosition[2]).toBeLessThan(rest.bodyPosition[2] - 0.05)
    expect(pose.elbowOut).toBeGreaterThan(0.3)
    // A clear sideways head cock, whichever side this seat favours.
    expect(Math.abs(pose.bones.Head[2]!)).toBeGreaterThan(0.12)
    // Hands come up well above the cards' resting height.
    expect(pose.handR[1]).toBeGreaterThan(anchors.cards[1] + 0.13) // Round 10: a lower lift (PEEK_CARD_TILT 0.45), hands lower with it
  })

  it('keeps a quick tap on show for the minimum hold, then lets the cards down', () => {
    const state = createAvatarAnimatorState('p1')
    computeAvatarTargetPose(state, peekInput(0, true))
    // The owner's tap ended almost at once, but observers still see the look.
    const held = computeAvatarTargetPose(state, peekInput(LIVE_PEEK_MIN_HOLD_SECONDS - 0.1, false))
    expect(held.cardLift).toBeGreaterThan(0.95)
    let pose = held
    for (let t = LIVE_PEEK_MIN_HOLD_SECONDS; t < LIVE_PEEK_MIN_HOLD_SECONDS + 1.5; t += 0.1) {
      pose = computeAvatarTargetPose(state, peekInput(t, false))
    }
    expect(pose.cardLift).toBeLessThan(0.05)
  })
})

describe('animator stability', () => {
  it('never launches the avatar at low frame rates during actions', () => {
    const state = createAvatarAnimatorState('slow-frames')
    let time = 0
    for (let frame = 0; frame < 400; frame += 1) {
      const delta = frame % 7 === 0 ? 0.1 : 0.05
      time += delta
      const cue = (['call', 'raise', 'all_in', 'check', 'fold'] as const)[Math.floor(frame / 40) % 5]!
      const pose = updateAvatarAnimator(state, input({
        reducedMotion: false,
        time,
        delta,
        cue,
        cueActive: frame % 40 < 20,
        cueElapsedMs: (frame % 40) * delta * 1000,
        acting: frame % 80 < 40,
      }))
      for (const value of [...pose.bodyPosition, ...pose.handR, ...pose.handL]) {
        expect(Number.isFinite(value)).toBe(true)
        expect(Math.abs(value)).toBeLessThan(6)
      }
      expect(Math.abs(pose.bodyPosition[2])).toBeLessThanOrEqual(0.45)
    }
  })
})

describe('arm IK', () => {
  it('places the wrist on a reachable target', () => {
    const upper = new THREE.Bone()
    const lower = new THREE.Bone()
    const hand = new THREE.Bone()
    upper.add(lower)
    lower.add(hand)
    lower.position.set(0, -0.35, 0)
    hand.position.set(0, -0.4, 0)
    const root = new THREE.Group()
    root.add(upper)
    root.updateMatrixWorld(true)

    const chain = getArmChain(upper, lower, hand)!
    const target = new THREE.Vector3(0.2, -0.3, -0.45)
    solveArmIK(chain, target, new THREE.Vector3(1, -1, 1))
    root.updateMatrixWorld(true)
    const wrist = hand.getWorldPosition(new THREE.Vector3())
    expect(wrist.distanceTo(target)).toBeLessThan(0.01)
  })

  it('stretches toward unreachable targets without breaking the chain', () => {
    const upper = new THREE.Bone()
    const lower = new THREE.Bone()
    const hand = new THREE.Bone()
    upper.add(lower)
    lower.add(hand)
    lower.position.set(0, -0.35, 0)
    hand.position.set(0, -0.4, 0)
    upper.updateMatrixWorld(true)

    solveArmIK(getArmChain(upper, lower, hand)!, new THREE.Vector3(0, 0, -3), new THREE.Vector3(1, 0, 0))
    upper.updateMatrixWorld(true)
    const wrist = hand.getWorldPosition(new THREE.Vector3())
    // Soft elbows: the arm reaches ~90% of its length, never locked straight.
    expect(wrist.length()).toBeGreaterThan(0.75 * ARM_MAX_EXTENSION - 0.01)
    expect(wrist.length()).toBeLessThan(0.75 * 0.97)
    expect(wrist.z).toBeLessThan(-0.6)
    // ...and reports how far it fell short so the torso can lean in.
    expect(getArmOvershoot(getArmChain(upper, lower, hand)!, new THREE.Vector3(0, 0, -3))).toBeGreaterThan(2)
  })

  it('turns a hand so its fingers point up with the knuckles facing a target', () => {
    const wrist = new THREE.Bone()
    const middle = new THREE.Bone()
    const index = new THREE.Bone()
    const pinky = new THREE.Bone()
    wrist.add(middle, index, pinky)
    middle.position.set(0, 0, -0.1)
    index.position.set(0.03, 0, -0.1)
    pinky.position.set(-0.03, 0, -0.1)
    const root = new THREE.Group()
    root.add(wrist)
    root.updateMatrixWorld(true)
    orientBoneFrame(wrist, middle, index, pinky, new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0))
    root.updateMatrixWorld(true)
    const up = middle.getWorldPosition(new THREE.Vector3()).sub(wrist.getWorldPosition(new THREE.Vector3())).normalize()
    const side = pinky.getWorldPosition(new THREE.Vector3()).sub(index.getWorldPosition(new THREE.Vector3())).normalize()
    expect(up.y).toBeGreaterThan(0.99)
    expect(side.x).toBeGreaterThan(0.99)
  })
})

describe('flick-off, pass-out and reactions', () => {
  const target: [number, number, number] = [0.4, 1.5, -3.5]

  it('throws the arm out toward the target at face height and holds it', () => {
    const state = createAvatarAnimatorState('p1')
    const holdPose = computeAvatarTargetPose(state, input({ flipOff: { elapsed: 1.2, target } }))
    const shoulder = anchors.shoulderR
    const reach = Math.hypot(holdPose.handR[0] - shoulder[0], holdPose.handR[2] - shoulder[2])
    expect(reach).toBeGreaterThan(0.5)
    expect(holdPose.handR[1]).toBeGreaterThan(shoulder[1])
    expect(holdPose.middleFinger).toBeCloseTo(1, 2)
    expect(holdPose.fingerCurlR).toBeCloseTo(1, 2)
    // Head and chest turn toward the target (target is to the right: negative yaw).
    expect(Math.sign(holdPose.bones.Head[1])).toBe(Math.sign(Math.atan2(-(target[0] - shoulder[0]), -(target[2] - shoulder[2]))))
    // Still readable for most of the gesture, then released.
    const late = computeAvatarTargetPose(createAvatarAnimatorState('p1'), input({ flipOff: { elapsed: 2.3, target } }))
    expect(late.middleFinger).toBeGreaterThan(0.9)
    const done = computeAvatarTargetPose(createAvatarAnimatorState('p1'), input({ flipOff: { elapsed: FLIP_OFF_SECONDS + 0.01, target } }))
    expect(done.middleFinger).toBe(0)
  })

  it('uses the hand on the target side so the arm never crosses the body', () => {
    expect(getFlipOffHand([2, 1.5, -1])).toBe('R')
    expect(getFlipOffHand([-2, 1.5, -1])).toBe('L')
    const pose = computeAvatarTargetPose(createAvatarAnimatorState('p1'), input({ flipOff: { elapsed: 1.2, target: [-2, 1.5, -1] } }))
    expect(pose.handL[0]).toBeLessThan(anchors.shoulderL[0] - 0.3)
  })

  it('never flicks anyone off while passed out', () => {
    const pose = computeAvatarTargetPose(createAvatarAnimatorState('p1'), input({ passedOut: true, flipOff: { elapsed: 1.2, target } }))
    expect(pose.middleFinger).toBe(0)
  })

  it('passes out with forearms folded on the rail and elbows splayed', () => {
    const pose = computeAvatarTargetPose(createAvatarAnimatorState('p1'), input({ passedOut: true }))
    expect(pose.elbowOut).toBe(1)
    // Wrists cross toward the middle, resting at rail height.
    expect(pose.handR[0]).toBeLessThan(anchors.railR[0])
    expect(pose.handL[0]).toBeGreaterThan(anchors.railL[0])
    expect(Math.abs(pose.handR[1] - anchors.railR[1])).toBeLessThan(0.12)
    // Slumped forward over them, head rolled onto a cheek.
    expect(pose.bones.Chest[0]).toBeGreaterThan(0.5)
    expect(Math.abs(pose.bones.Head[2])).toBeGreaterThan(0.5)
  })

  it('sways more the drunker they are', () => {
    const swayAt = (drunkLevel: number) => {
      // The swing, side to side: how each player habitually slouches is not sway.
      let max = Number.NEGATIVE_INFINITY
      let min = Number.POSITIVE_INFINITY
      for (let step = 0; step < 120; step += 1) {
        const pose = computeAvatarTargetPose(createAvatarAnimatorState('p1'), input({ reducedMotion: false, drunkLevel, time: step * 0.1 }))
        max = Math.max(max, pose.bones.Torso[2])
        min = Math.min(min, pose.bones.Torso[2])
      }
      return max - min
    }
    expect(swayAt(8)).toBeGreaterThan(swayAt(2) * 2)
  })

  it('rakes the pot in, then crouches before popping up to celebrate', () => {
    const state = createAvatarAnimatorState('p1')
    computeAvatarTargetPose(state, input({ reducedMotion: false, winner: true, time: 0 }))
    const rake = computeAvatarTargetPose(state, input({ reducedMotion: false, winner: true, time: 0.4 }))
    // Both hands reach out over the felt toward the pot.
    expect(rake.handR[2]).toBeLessThan(anchors.cards[2])
    expect(rake.handL[2]).toBeLessThan(anchors.cards[2])
    const antic = computeAvatarTargetPose(state, input({ reducedMotion: false, winner: true, time: 1.12 }))
    const up = computeAvatarTargetPose(state, input({ reducedMotion: false, winner: true, time: 1.9 }))
    expect(antic.bodyPosition[1]).toBeLessThan(up.bodyPosition[1])
    expect(up.bodyPosition[1]).toBeGreaterThan(0.1)
  })

  it('pushes chips with the chips: hand at the stack as they leave, out front as they land', () => {
    const cueInput = (cue: 'bet' | 'call' | 'raise' | 'all_in', ms: number, wagerIntensity = 0) =>
      computeAvatarTargetPose(createAvatarAnimatorState('p1'), input({ cue, cueActive: true, cueElapsedMs: ms, wagerIntensity }))
    const atGrab = cueInput('bet', 340)
    // (People round: the wrist sits just behind the near column and
    // over its top, so the fingers hook over the front column instead of sinking into it.)
    expect(Math.hypot(atGrab.handR[0] - anchors.stack[0], atGrab.handR[2] - anchors.stack[2])).toBeLessThan(0.4)
    expect(atGrab.handR[2]).toBeGreaterThan(anchors.stack[2] + 0.04)
    const atLand = cueInput('bet', 1000)
    expect(atLand.handR[2]).toBeLessThan(anchors.stack[2] - 0.3)
    // A big raise brings the second hand in and leans further.
    const small = cueInput('raise', 800, 0)
    const huge = cueInput('raise', 800, 1)
    expect(huge.bones.Chest[0]).toBeGreaterThan(small.bones.Chest[0])
    expect(huge.handL[2]).toBeLessThan(small.handL[2] - 0.3)
    // The fingers hold the chips' edge; the hand is never a fist.
    expect(cueInput('call', 500).fingerCurlR).toBeLessThan(0.3)
    // All-in: both arms sweep forward and the chin comes up at the hold.
    const shove = cueInput('all_in', 700)
    expect(shove.handR[2]).toBeLessThan(anchors.stack[2])
    expect(shove.handL[2]).toBeLessThan(anchors.stack[2])
  })
})

describe('avatar animator: the winner points at the pot', () => {
  // Win 1.0 s (rake) + 2.5 s (celebration) + 0.7 s into the flair: arm out, mid-jab.
  const POINT_TIME = 4.2
  const withBoard = (x: number) => ({ ...anchors, board: [x, 0.5, -5] as [number, number, number] })
  const pointPose = (boardX: number, id: string, reducedMotion = false) => {
    const state = createAvatarAnimatorState(id)
    const a = withBoard(boardX)
    computeAvatarTargetPose(state, input({ reducedMotion, winner: true, time: 0, anchors: a }))
    state.winFlair = 2
    return computeAvatarTargetPose(state, input({ reducedMotion, winner: true, time: POINT_TIME, anchors: a }))
  }

  it('uses the arm on the pot side, never across the chest', () => {
    for (const [boardX, left] of [[-0.3, true], [0.3, false], [-0.16, true], [0.2, false]] as const) {
      const pose = pointPose(boardX, 'p-side')
      const hand = left ? pose.handL : pose.handR
      const shoulder = left ? anchors.shoulderL : anchors.shoulderR
      const rest = left ? pose.handR : pose.handL
      const frame = left ? pose.frameL : pose.frameR
      // Out in front of the shoulder and still on its own side of the midline.
      expect(shoulder[2] - hand[2]).toBeGreaterThan(0.55)
      expect(Math.sign(hand[0])).toBe(Math.sign(shoulder[0]))
      expect(Math.abs(hand[0])).toBeGreaterThan(0.1)
      // A deliberate pointing hand frame; the other hand is back on its own side.
      expect(frame[0]).toBeGreaterThan(0.9)
      expect(Math.sign(rest[0])).toBe(Math.sign(left ? anchors.shoulderR[0] : anchors.shoulderL[0]))
      // The fingers aim along the line to the pot: yaw toward the midline when the pot is inboard.
      expect(Number.isFinite(frame[1]!)).toBe(true)
    }
  })

  it('picks a hand by seed when the pot is dead ahead, deterministically', () => {
    const ahead = withBoard(0)
    expect(winnerPointsLeft(ahead, 0.2)).toBe(false)
    expect(winnerPointsLeft(ahead, 0.8)).toBe(true)
    expect(winnerPointsLeft(withBoard(-0.4), 0.2)).toBe(true)
    expect(winnerPointsLeft(withBoard(0.4), 0.8)).toBe(false)
    const a = pointPose(-0.3, 'same')
    const b = pointPose(-0.3, 'same')
    expect(Array.from(a.handL)).toEqual(Array.from(b.handL))
  })

  it('adds no motion under reduced motion', () => {
    const pose = pointPose(-0.3, 'p-reduced', true)
    // The celebration's own pose holds (arms up beside the shoulders); no arm is thrown out at the pot.
    expect(anchors.shoulderL[2] - pose.handL[2]).toBeLessThan(0.4)
    expect(anchors.shoulderR[2] - pose.handR[2]).toBeLessThan(0.4)
    expect(winnerPointFocus(0, 2, POINT_TIME, true)).toBe(0)
  })

  // The same win, sampled at any time since it began (rake included).
  const pointAt = (time: number, boardX = -0.3, id = 'p-time') => {
    const state = createAvatarAnimatorState(id)
    const a = withBoard(boardX)
    computeAvatarTargetPose(state, input({ reducedMotion: false, winner: true, time: 0, anchors: a }))
    state.winFlair = 2
    return computeAvatarTargetPose(state, input({ reducedMotion: false, winner: true, time, anchors: a }))
  }

  it('winds up with the elbow raised and the fist drawn back, then thrusts out level at the pot', () => {
    for (const boardX of [-0.3, 0.3]) {
      const left = boardX < 0
      const sh = left ? anchors.shoulderL : anchors.shoulderR
      const windUp = pointAt(3.5, boardX)
      const hand = left ? windUp.handL : windUp.handR
      // Cocked: close to the shoulder, at or above it, the elbow lifted.
      expect(sh[2] - hand[2]).toBeLessThan(0.3)
      expect(hand[1]).toBeGreaterThan(sh[1])
      expect(windUp.elbowUp).toBeGreaterThan(0.5)
      // Thrown: a full arm out in front, about shoulder height (never down at the player's own cards).
      const thrown = pointAt(4.0, boardX)
      const out = left ? thrown.handL : thrown.handR
      expect(sh[2] - out[2]).toBeGreaterThan(0.65)
      expect(out[1] - sh[1]).toBeGreaterThan(-0.03)
      expect(out[1] - sh[1]).toBeLessThan(0.25)
      expect(thrown.elbowUp).toBeLessThan(0.1)
    }
  })

  it('holds the pointing arm out for a couple of seconds, then hands over to the lounge', () => {
    for (const time of [4.2, 4.8, 5.4, 5.9]) {
      const pose = pointAt(time)
      expect(anchors.shoulderL[2] - pose.handL[2]).toBeGreaterThan(0.6)
    }
    const lounge = pointAt(7.4)
    expect(anchors.shoulderL[2] - lounge.handL[2]).toBeLessThan(0.3)
  })

  it('leans into the jab and turns the shoulder toward the pot', () => {
    const wound = pointAt(3.5)
    const jab = pointAt(4.1)
    // Chest pitches into the jab; the torso turns opposite ways in the wind-up and the thrust.
    expect(jab.bones.Chest[0]).toBeGreaterThan(wound.bones.Chest[0])
    expect(Math.sign(jab.bones.Torso[1])).not.toBe(Math.sign(wound.bones.Torso[1]))
    // And leans a little forward over the table.
    expect(jab.bodyPosition[2]).toBeLessThan(wound.bodyPosition[2])
  })

  it('is deterministic: the same win gives the same pose every time', () => {
    for (const boardX of [-0.4, 0, 0.4]) {
      const a = pointAt(4.4, boardX, 'seed-a')
      const b = pointAt(4.4, boardX, 'seed-a')
      expect(Array.from(a.handL)).toEqual(Array.from(b.handL))
      expect(Array.from(a.handR)).toEqual(Array.from(b.handR))
      expect(Array.from(a.bones.Torso)).toEqual(Array.from(b.bones.Torso))
    }
  })

  it('stays well clear of the face and the chest', () => {
    for (const boardX of [-0.4, -0.1, 0.1, 0.4]) {
      for (const time of [3.4, 3.6, 3.9, 4.2, 5.0]) {
        const pose = pointAt(time, boardX)
        const left = winnerPointsLeft(withBoard(boardX), createAvatarAnimatorState('p-time').seed)
        const hand = left ? pose.handL : pose.handR
        const sh = left ? anchors.shoulderL : anchors.shoulderR
        // On its own side of the midline, outboard of the head, never across the chest.
        expect(Math.sign(hand[0])).toBe(Math.sign(sh[0]))
        expect(Math.abs(hand[0])).toBeGreaterThan(0.15)
      }
    }
  })

  it('puts the eyes on the pot only during the point beat', () => {
    expect(winnerPointFocus(0, 2, 0.5, false)).toBe(0)
    expect(winnerPointFocus(0, 2, POINT_TIME, false)).toBeGreaterThan(0.9)
    // Locked on from the wind-up through the hold, released as the lounge starts.
    expect(winnerPointFocus(0, 2, 3.3, false)).toBeGreaterThan(0.5)
    expect(winnerPointFocus(0, 2, 5.6, false)).toBeGreaterThan(0.9)
    expect(winnerPointFocus(0, 2, 6.4, false)).toBeLessThan(0.1)
    expect(winnerPointFocus(0, 1, POINT_TIME, false)).toBe(0)
    expect(winnerPointFocus(0, 2, 9, false)).toBe(0)
    expect(winnerPointFocus(Number.NEGATIVE_INFINITY, 2, POINT_TIME, false)).toBe(0)
  })
})

describe('punch prank: puncher and target poses', () => {
  const target: [number, number, number] = [0.25, 1.55, -3.4]

  it('slides the chair back while standing and pulls it back in when sitting', () => {
    expect(getPunchChairBack(0)).toBe(0)
    expect(getPunchChairBack(PUNCH_CHAIR_BACK_END)).toBeCloseTo(1, 5)
    expect(getPunchChairBack(PUNCH_CHAIR_IN_START)).toBeCloseTo(1, 5)
    expect(getPunchChairBack((PUNCH_CHAIR_IN_START + PUNCH_CHAIR_IN_END) / 2)).toBeCloseTo(0.5, 2)
    expect(getPunchChairBack(PUNCH_CHAIR_IN_END)).toBe(0)
  })

  it('stands up, leans over the table, drives a right fist at the target face, then sits back down', () => {
    const windup = computeAvatarTargetPose(
      createAvatarAnimatorState('puncher'),
      input({ punch: { elapsed: PUNCH_WINDUP_END, target } })
    )
    const impact = computeAvatarTargetPose(
      createAvatarAnimatorState('puncher'),
      input({ punch: { elapsed: PUNCH_IMPACT_AT, target } })
    )
    expect(impact.stand).toBeGreaterThan(0.8)
    expect(impact.bodyPosition[1]).toBeGreaterThan(0.35)
    expect(impact.bodyPosition[1]).toBeLessThan(0.55)
    // The hips stay behind the rail.
    expect(impact.bodyPosition[2]).toBeGreaterThan(-0.1)
    // Legs stay grounded vertically (no bodyRotation[0] kick-back); forward lean lives in Torso + Chest.
    expect(Math.abs(impact.bodyRotation[0])).toBeLessThan(0.05)
    expect(impact.bones.Torso[0] + impact.bones.Chest[0]).toBeGreaterThan(0.4)
    expect(impact.handShapeR.weights[HAND_SHAPES.indexOf('fist')]!).toBeGreaterThan(0.8)
    expect(impact.fingerCurlR).toBeGreaterThan(0.8)
    // (The solver lays the fist along the forearm: no frame of its own, so the wrist stays straight.)
    expect(impact.frameR[0]).toBeLessThan(0.05)
    // Fist drives well forward from the cocked wind-up straight toward the target.
    expect(impact.handR[2]).toBeLessThan(windup.handR[2] - 0.6)
    expect(impact.handR[2]).toBeLessThan(anchors.shoulderR[2] - 1.0)

    const seated = computeAvatarTargetPose(
      createAvatarAnimatorState('puncher'),
      input({ punch: { elapsed: PUNCH_SIT_END + 0.05, target } })
    )
    expect(seated.stand).toBe(0)
    const done = computeAvatarTargetPose(
      createAvatarAnimatorState('puncher'),
      input({ punch: { elapsed: PUNCH_GESTURE_SECONDS + 0.1, target } })
    )
    expect(done.stand).toBe(0)
  })

  it('snaps the target head back on impact, wobbles dazed, then recovers', () => {
    const idle = computeAvatarTargetPose(createAvatarAnimatorState('target'), input())
    const impact = computeAvatarTargetPose(
      createAvatarAnimatorState('target'),
      input({ punchedElapsed: 0.08 })
    )
    expect(impact.bones.Head[0]).toBeLessThan(-0.3)
    expect(impact.bodyPosition[2]).toBeGreaterThan(idle.bodyPosition[2] + 0.05)

    const dazed = computeAvatarTargetPose(
      createAvatarAnimatorState('target'),
      input({ punchedElapsed: 1.2 })
    )
    const dazeHeadTilt = Math.abs(dazed.bones.Head[1] - idle.bones.Head[1]) + Math.abs(dazed.bones.Head[2] - idle.bones.Head[2])
    expect(dazeHeadTilt).toBeGreaterThan(0.15)
    // (Round 11: the hand on the side that was hit rubs the jaw.)
    expect(Math.max(dazed.handR[1], dazed.handL[1])).toBeGreaterThan(anchors.railR[1] + 0.3)
    expect(dazed.headFollow).toBeGreaterThan(0.5)

    // Directional snap: hit from left (side = 1) snaps head right (-yaw, +roll); hit from right (side = -1) mirrors.
    const snapRight = computeAvatarTargetPose(
      createAvatarAnimatorState('target-dir'),
      input({ punchedElapsed: 0.08, punchedSide: 1 })
    )
    const snapLeft = computeAvatarTargetPose(
      createAvatarAnimatorState('target-dir'),
      input({ punchedElapsed: 0.08, punchedSide: -1 })
    )
    expect(snapRight.bones.Head[1]).toBeLessThan(-0.2)
    expect(snapLeft.bones.Head[1]).toBeGreaterThan(0.2)
    expect(Math.sign(snapRight.bones.Head[2])).toBe(-Math.sign(snapLeft.bones.Head[2]))

    const recovered = computeAvatarTargetPose(
      createAvatarAnimatorState('target'),
      input({ punchedElapsed: PUNCH_TARGET_REACT_SECONDS + 0.1 })
    )
    expect(recovered.bones.Head[0]).toBeCloseTo(idle.bones.Head[0], 4)
    expect(recovered.bodyPosition[1]).toBeCloseTo(idle.bodyPosition[1], 4)
    expect(recovered.bodyPosition[2]).toBeCloseTo(idle.bodyPosition[2], 4)
  })

  it('ignores punch poses when the avatar is passed out', () => {
    const plainPassedOut = computeAvatarTargetPose(createAvatarAnimatorState('ko'), input({ passedOut: true }))
    const asPuncher = computeAvatarTargetPose(
      createAvatarAnimatorState('ko'),
      input({ passedOut: true, punch: { elapsed: PUNCH_IMPACT_AT, target } })
    )
    const asTarget = computeAvatarTargetPose(
      createAvatarAnimatorState('ko'),
      input({ passedOut: true, punchedElapsed: 0.08 })
    )
    expect(asPuncher.stand).toBe(0)
    expect(asPuncher.bodyPosition).toEqual(plainPassedOut.bodyPosition)
    expect(asTarget.bones.Head).toEqual(plainPassedOut.bones.Head)
  })
})
