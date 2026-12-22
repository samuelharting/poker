import { describe, expect, it } from 'vitest'
import {
  computeAvatarTargetPose,
  createAvatarAnimatorState,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'
import { HAND_SHAPES } from '@/components/three/avatarHands'
import {
  PUNCH_CHAIR_IN_END,
  PUNCH_CHEEK_DROP,
  PUNCH_CHEEK_IN,
  PUNCH_CONTACT_LAG,
  PUNCH_FIST_LENGTH,
  PUNCH_FOLLOW_END,
  PUNCH_GESTURE_SECONDS,
  PUNCH_IMPACT_AT,
  PUNCH_IMPACT_HOLD_END,
  PUNCH_LAND_REACH,
  PUNCH_SHAKE_END,
  PUNCH_SHAKE_START,
  PUNCH_SIT_END,
  PUNCH_SIT_START,
  PUNCH_STAND_END,
  PUNCH_TARGET_GLARE_START,
  PUNCH_TARGET_REACT_SECONDS,
  PUNCH_TOTAL_SECONDS,
  PUNCH_WINDUP_END,
  PUNCH_WINDUP_START,
} from '@/components/three/prankTimeline'
import { PUNCH_COOLDOWN_MS } from '@/lib/pranks'

// Round 11 punch: a readable beat, a real fist, contact on the jaw for neighbours.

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
    time: 10, delta: 1 / 60, reducedMotion: false, acting: false, folded: false, winner: false, loser: false,
    hasCards: true, cue: 'ready', cueElapsedMs: 0, cueActive: false, actionKey: '', playerId: 'p1',
    wagerIntensity: 0, lookYaw: 0, lookPitch: -0.035, tableHeat: 0, idleTell: 'calm', celebration: 'victory',
    realistic: true, anchors, ...overrides,
  }
}

const fistWeight = (pose: ReturnType<typeof computeAvatarTargetPose>) => pose.handShapeR.weights[HAND_SHAPES.indexOf('fist')]!

/** A neighbour to the right: their head (eye height anchor) about 2.2 to the side. */
const neighbour: V = [2.2, 1.55, -0.45]
const jawOf = (t: V): V => {
  const dx = t[0] - anchors.shoulderR[0]
  const dz = t[2] - anchors.shoulderR[2]
  const h = Math.hypot(dx, dz)
  // (Round 13: the contact point is the near cheek, sized to the real rig.)
  return [t[0] - (dx / h) * PUNCH_CHEEK_IN, t[1] - PUNCH_CHEEK_DROP, t[2] - (dz / h) * PUNCH_CHEEK_IN]
}

describe('punch timeline', () => {
  it('reads as stand, wind-up, fast drive, hold, follow-through, shake, sit; and fits the cooldown', () => {
    expect(PUNCH_STAND_END).toBeLessThan(PUNCH_WINDUP_END)
    expect(PUNCH_WINDUP_END - PUNCH_WINDUP_START).toBeGreaterThan(0.35)
    // The drive itself is quick.
    expect(PUNCH_IMPACT_AT - PUNCH_WINDUP_END).toBeLessThan(0.18)
    // Two to three frames of hold at 24 fps or more.
    expect(PUNCH_IMPACT_HOLD_END - PUNCH_IMPACT_AT).toBeGreaterThanOrEqual(0.08)
    expect(PUNCH_FOLLOW_END).toBeLessThan(PUNCH_SHAKE_START)
    expect(PUNCH_SHAKE_START).toBeLessThan(PUNCH_SHAKE_END)
    expect(PUNCH_SIT_START).toBeLessThan(PUNCH_SIT_END)
    expect(PUNCH_SIT_END).toBeLessThanOrEqual(PUNCH_GESTURE_SECONDS)
    expect(PUNCH_CHAIR_IN_END).toBeLessThanOrEqual(PUNCH_GESTURE_SECONDS)
    expect(PUNCH_TARGET_GLARE_START).toBeLessThan(PUNCH_TARGET_REACT_SECONDS)
    expect(PUNCH_CONTACT_LAG).toBeGreaterThanOrEqual(0)
    expect(PUNCH_TOTAL_SECONDS * 1000).toBeLessThan(PUNCH_COOLDOWN_MS)
  })
})

describe('puncher', () => {
  it('holds a closed fist from the wind-up through the follow-through', () => {
    for (const e of [PUNCH_WINDUP_START + 0.15, PUNCH_WINDUP_END, PUNCH_IMPACT_AT, PUNCH_IMPACT_HOLD_END, PUNCH_FOLLOW_END - 0.05]) {
      const pose = computeAvatarTargetPose(createAvatarAnimatorState('fist'), input({ punch: { elapsed: e, target: neighbour } }))
      expect(fistWeight(pose)).toBeGreaterThan(0.9)
      expect(pose.fingerCurlR).toBeGreaterThan(0.9)
    }
  })

  it('lands the knuckles on a neighbour\'s jaw (wrist one fist-length short), standing behind the rail', () => {
    const state = createAvatarAnimatorState('reach')
    let pose = computeAvatarTargetPose(state, input({ punch: { elapsed: 0.5, target: neighbour } }))
    for (const e of [PUNCH_WINDUP_END - 0.1, PUNCH_WINDUP_END + 0.02, PUNCH_IMPACT_AT]) {
      pose = computeAvatarTargetPose(state, input({ punch: { elapsed: e, target: neighbour } }))
    }
    const jaw = jawOf(neighbour)
    const gap = Math.hypot(pose.handR[0] - jaw[0], pose.handR[1] - jaw[1], pose.handR[2] - jaw[2])
    // The wrist stops one fist length short, so the knuckles are on the cheek.
    expect(Math.abs(gap - PUNCH_FIST_LENGTH)).toBeLessThan(0.03)
    // The body moved toward the target with a side step (a long arm away), hips behind the rail.
    expect(pose.bodyPosition[0]).toBeGreaterThan(0.08)
    expect(pose.bodyPosition[2]).toBeGreaterThanOrEqual(-0.36)
    // Not over-reached: the wrist is within a bent arm of where the shoulder stands.
    expect(Math.hypot(neighbour[0] - anchors.shoulderR[0], neighbour[2] - anchors.shoulderR[2])).toBeLessThan(PUNCH_LAND_REACH)
  })

  it('does not chase the target once the drive has started (aim latched)', () => {
    const a = createAvatarAnimatorState('latch')
    computeAvatarTargetPose(a, input({ punch: { elapsed: PUNCH_WINDUP_END + 0.01, target: neighbour } }))
    const moved: V = [neighbour[0] + 0.3, neighbour[1], neighbour[2] - 0.2]
    const hit = computeAvatarTargetPose(a, input({ punch: { elapsed: PUNCH_IMPACT_AT, target: moved } }))
    const b = createAvatarAnimatorState('latch')
    computeAvatarTargetPose(b, input({ punch: { elapsed: PUNCH_WINDUP_END + 0.01, target: neighbour } }))
    const still = computeAvatarTargetPose(b, input({ punch: { elapsed: PUNCH_IMPACT_AT, target: neighbour } }))
    expect(hit.handR[0]).toBeCloseTo(still.handR[0], 5)
    expect(hit.handR[2]).toBeCloseTo(still.handR[2], 5)
  })

  it('for a far seat leans over the table with the left hand planted on the rail, hips behind it', () => {
    const far: V = [3.8, 1.55, -3.2]
    const pose = computeAvatarTargetPose(createAvatarAnimatorState('far'), input({ punch: { elapsed: PUNCH_IMPACT_AT, target: far } }))
    expect(pose.bodyPosition[2]).toBeGreaterThanOrEqual(-0.36)
    expect(Math.abs(pose.handL[2] - (anchors.railL[2] - 0.1))).toBeLessThan(0.05)
    expect(pose.bones.Chest[0] + pose.bones.Torso[0]).toBeGreaterThan(0.45)
  })

  it('shakes the hand out loose after the punch, then is seated again', () => {
    const shake = computeAvatarTargetPose(createAvatarAnimatorState('shake'), input({ punch: { elapsed: (PUNCH_SHAKE_START + PUNCH_SHAKE_END) / 2, target: neighbour } }))
    expect(fistWeight(shake)).toBeLessThan(0.2)
    const sat = computeAvatarTargetPose(createAvatarAnimatorState('shake'), input({ punch: { elapsed: PUNCH_SIT_END + 0.01, target: neighbour } }))
    expect(sat.stand).toBe(0)
  })
})

describe('punched', () => {
  it('drops held cards flat at once and glares back at the puncher', () => {
    const peek = computeAvatarTargetPose(createAvatarAnimatorState('t'), input({ punchedElapsed: 0.1, punchedSide: 1 }))
    expect(peek.cardLift).toBe(0)
    const from: V = [-2.2, 1.55, -0.5]
    const glare = computeAvatarTargetPose(createAvatarAnimatorState('t'), input({ punchedElapsed: PUNCH_TARGET_GLARE_START + 0.5, punchedSide: 1, punchedFrom: from }))
    const none = computeAvatarTargetPose(createAvatarAnimatorState('t'), input({ punchedElapsed: PUNCH_TARGET_GLARE_START + 0.5, punchedSide: 1, punchedFrom: null }))
    // The puncher is to the left (-x): the head turns left (positive yaw).
    expect(glare.bones.Head[1]).toBeGreaterThan(none.bones.Head[1] + 0.2)
  })
})
