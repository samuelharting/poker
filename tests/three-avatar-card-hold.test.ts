import { describe, expect, it } from 'vitest'
import {
  CORNER_GRIP_X,
  CORNER_PITCH,
  CORNER_ROLL,
  FINGER_PAD,
  HOLD_FAN,
  HOLD_GRIP_X,
  HOLD_GRIP_Z,
  HOLD_PITCH,
  HOLE_CARD_LENGTH,
  HOLE_CARD_SPREAD,
  HOLE_CARD_WIDTH,
  HOLD_TIP_Z,
  HOLE_CARD_STACK_GAP,
  blendHeldPose,
  followHoldFingers,
  getHeldCentre,
  getHeldFaceNormal,
  getHeldPoint,
  HINGE_X,
  HINGE_Z,
  HOLE_PAIR_HALF_WIDTH,
  MAX_CARD_PITCH,
  NEAR_GRIP_Z,
  PEEK_GRIP_X,
  TAP_GRIP_X,
  MAX_CARD_ROLL,
  PEEK_PITCH,
  TAP_PITCH,
  followFingers,
  getHoleCardsPose,
  getLiftedFaceNormal,
  getLiftedPoint,
  getRequestedLift,
  type CardPoint,
  type HoleCardsLift,
} from '@/components/three/avatarCardHold'
import {
  CARD_FIDGET_CORNER,
  CARD_FIDGET_SQUARE,
  CARD_FIDGET_TAP,
  createAvatarAnimatorState,
  updateAvatarAnimator,
  type AvatarAnchors,
  type AvatarAnimatorInput,
} from '@/components/three/avatarAnimator'

const P = (): CardPoint => ({ x: 0, y: 0, z: 0 })
const half = HOLE_CARD_LENGTH / 2

describe('hole cards: lifted the way a hand lifts them', () => {
  it('the cards are sized to the hands: poker proportions, shorter than a hand, the pair narrower than two', () => {
    expect(HOLE_CARD_LENGTH).toBeCloseTo(HOLE_CARD_WIDTH * 88 / 63, 9)
    // An avatar's hand, wrist to middle fingertip, measured in the room: 0.39 seat units.
    const HAND = 0.39
    expect(HOLE_CARD_LENGTH).toBeLessThan(HAND)
    expect(2 * HOLE_PAIR_HALF_WIDTH).toBeLessThan(2 * HAND * 0.6)
    // Not toys either: still bigger than real cards (63 x 88 mm; a seat unit is about 0.48 m).
    expect(HOLE_CARD_WIDTH).toBeGreaterThan(0.063 / 0.48)
    // The two overlap like a dealt pair, the second never fully covering the first.
    expect(HOLE_CARD_SPREAD * 2).toBeLessThan(HOLE_CARD_WIDTH)
    expect(HOLE_CARD_SPREAD * 2).toBeGreaterThan(HOLE_CARD_WIDTH * 0.3)
  })

  it('a peek hinges on the far edge: it stays on the felt while the near edge comes up', () => {
    const lift = { pitch: PEEK_PITCH, roll: 0 }
    for (const x of [-HINGE_X, 0, HINGE_X]) {
      const hinge = getLiftedPoint(lift, x, HINGE_Z, P())
      expect(Math.abs(hinge.y)).toBeLessThan(1e-9)
      expect(hinge.z).toBeCloseTo(HINGE_Z, 9)
    }
    const near = getLiftedPoint(lift, 0, half, P())
    expect(near.y).toBeCloseTo((half - HINGE_Z) * Math.sin(PEEK_PITCH), 9)
    // No part of the pair goes under the felt, even the far corners of cards turned a little.
    for (const x of [-HINGE_X, HINGE_X]) {
      for (const z of [HINGE_Z, -half, 0, half]) expect(getLiftedPoint(lift, x, z, P()).y).toBeGreaterThanOrEqual(-1e-9)
    }
  })

  it('a corner peek keeps the opposite far corner down and raises the near corner most', () => {
    for (const side of [1, -1]) {
      const lift = { pitch: CORNER_PITCH, roll: CORNER_ROLL * side }
      const pivot = getLiftedPoint(lift, -side * HINGE_X, HINGE_Z, P())
      expect(Math.hypot(pivot.x + side * HINGE_X, pivot.y, pivot.z - HINGE_Z)).toBeLessThan(1e-9)
      const corners = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sz]) => getLiftedPoint(lift, sx! * HINGE_X, sz! > 0 ? half : HINGE_Z, P()))
      for (const c of corners) expect(c.y).toBeGreaterThanOrEqual(-1e-9)
      const nearCorner = getLiftedPoint(lift, side * HINGE_X, half, P())
      expect(nearCorner.y).toBe(Math.max(...corners.map(c => c.y)))
      // A few centimetres (seat units are about 0.48 m), not a card stood on end.
      expect(nearCorner.y).toBeGreaterThan(0.05)
      expect(nearCorner.y).toBeLessThan(0.15)
    }
  })

  it('the group pose and the point transform agree (the room and the hands use one hinge)', () => {
    const lift = { pitch: 0.3, roll: -0.08 }
    const pose = getHoleCardsPose(lift, { offset: [0, 0, 0], rotation: [0, 0, 0] })
    expect(pose.rotation).toEqual([-0.3, 0, -0.08])
    // Rotating a point by the group's Euler (XYZ) about its own origin, then offsetting, must land where getLiftedPoint says.
    const [a, , r] = pose.rotation
    const rot = (x: number, y: number, z: number) => {
      const x1 = Math.cos(r) * x - Math.sin(r) * y
      const y1 = Math.sin(r) * x + Math.cos(r) * y
      return [x1, Math.cos(a) * y1 - Math.sin(a) * z, Math.sin(a) * y1 + Math.cos(a) * z]
    }
    for (const [x, z] of [[0.3, 0.2], [-0.41, -0.33], [0.1, 0.33]] as const) {
      const viaGroup = rot(x, 0, z).map((v, i) => v + pose.offset[i]!)
      const viaPoint = getLiftedPoint(lift, x, z, P())
      expect(viaGroup[0]).toBeCloseTo(viaPoint.x, 9)
      expect(viaGroup[1]).toBeCloseTo(viaPoint.y, 9)
      expect(viaGroup[2]).toBeCloseTo(viaPoint.z, 9)
    }
  })

  it('PEEK RULE: a lifted face only ever turns toward its owner, never toward another seat', () => {
    // Every other seat's eye is above the felt and either toward the table (-z) or out to the side;
    // a side-on neighbour on a straight side can even be a little behind the card line (+z).
    // Directions from the cards to any eye: elevation at least ~13 degrees, and at most
    // as far back (+z) as it is up.
    const eyes: CardPoint[] = []
    for (let az = 0; az < 360; az += 7.5) {
      for (const up of [0.23, 0.35, 0.6, 1]) {
        const x = Math.sin(az * Math.PI / 180)
        const z = -Math.cos(az * Math.PI / 180)
        if (z > up) continue
        eyes.push({ x, y: up, z })
      }
    }
    const worstDot = (n: CardPoint) => {
      let worst = -Infinity
      for (const eye of eyes) worst = Math.max(worst, n.x * eye.x + n.y * eye.y + n.z * eye.z)
      return worst
    }
    const lifts: HoleCardsLift[] = []
    for (let p = 0; p <= MAX_CARD_PITCH + 1e-9; p += 0.05) {
      for (const r of [-MAX_CARD_ROLL, -CORNER_ROLL, 0, CORNER_ROLL, MAX_CARD_ROLL]) lifts.push({ pitch: Math.max(p, Math.abs(r) * 0.6), roll: r })
    }
    // And everything the hands ask for, combined.
    for (const peek of [0, 0.5, 1]) for (const corner of [-1, 0, 1]) for (const tap of [0, 1]) lifts.push(getRequestedLift({ peek, corner, tap }, { pitch: 0, roll: 0 }))
    for (const lift of lifts) {
      const n = getLiftedFaceNormal(lift, P())
      // From a point of the card toward the eye; the eye is far, so the direction is the same across the card.
      // (One assertion per lift on the worst eye: thousands of expect calls timed out under a loaded run.)
      expect(worstDot(n)).toBeLessThan(0)
    }
    // (Hands round 2) The two-hand pick-up, at every weight and blended over any hinge lift: the
    // face still looks down and back, never at another seat. The fan turns each card about its
    // own face normal, so it cannot change this.
    for (let h = 0; h <= 1 + 1e-9; h += 0.05) {
      const held = getHeldFaceNormal(h, P())
      expect(worstDot(held)).toBeLessThan(0)
      for (const lift of lifts) {
        const pose = blendHeldPose(getHoleCardsPose(lift, { offset: [0, 0, 0], rotation: [0, 0, 0] }), h, null, { offset: [0, 0, 0], rotation: [0, 0, 0] })
        // The face normal of a face-down card (0, -1, 0) under the group's XYZ Euler.
        const [a, , r] = pose.rotation
        const n = { x: Math.sin(r), y: -Math.cos(a) * Math.cos(r), z: -Math.sin(a) * Math.cos(r) }
        expect(worstDot(n)).toBeLessThan(0)
      }
    }
    expect(HOLD_PITCH).toBeLessThan(Math.PI / 4)
    expect(HOLD_FAN).toBeLessThan(0.2)
  })

  it('cards follow the fingers: a lagging hand lifts them less, an absent hand not at all, never above the tips', () => {
    const request = { peek: 1, corner: 0, tap: 0 }
    const asked = getRequestedLift(request, { pitch: 0, roll: 0 })
    const edgeR = getLiftedPoint(asked, PEEK_GRIP_X, NEAR_GRIP_Z, P())
    const edgeL = getLiftedPoint(asked, -PEEK_GRIP_X, NEAR_GRIP_Z, P())
    // Fingers right on the lifted edge: the full lift.
    const on = followFingers(request, { right: { ...edgeR, y: edgeR.y + FINGER_PAD }, left: { ...edgeL, y: edgeL.y + FINGER_PAD } }, { pitch: 0, roll: 0 })
    expect(on.pitch).toBeCloseTo(asked.pitch, 6)
    // Hands only half way up: the edge stays under them.
    const low = followFingers(request, { right: { ...edgeR, y: edgeR.y * 0.5 + FINGER_PAD }, left: { ...edgeL, y: edgeL.y * 0.5 + FINGER_PAD } }, { pitch: 0, roll: 0 })
    const lowEdge = getLiftedPoint(low, PEEK_GRIP_X, NEAR_GRIP_Z, P())
    expect(lowEdge.y).toBeLessThanOrEqual(edgeR.y * 0.5 + 2e-3)
    expect(low.pitch).toBeGreaterThan(0)
    // Hands still on the rail, well behind the cards: nothing lifts.
    const away = followFingers(request, { right: { x: 0.3, y: 0.25, z: half + 0.4 }, left: { x: -0.3, y: 0.25, z: half + 0.4 } }, { pitch: 0, roll: 0 })
    expect(away.pitch).toBe(0)
    // No finger rig at all: the request as it is.
    expect(followFingers(request, null, { pitch: 0, roll: 0 }).pitch).toBeCloseTo(PEEK_PITCH, 9)
  })

  it('a corner follows the hand on its own side only', () => {
    const request = { peek: 0, corner: 1, tap: 0 }
    const asked = getRequestedLift(request, { pitch: 0, roll: 0 })
    const corner = getLiftedPoint(asked, CORNER_GRIP_X, NEAR_GRIP_Z, P())
    const right = followFingers(request, { right: { ...corner, y: corner.y + FINGER_PAD }, left: null }, { pitch: 0, roll: 0 })
    expect(right.roll).toBeCloseTo(asked.roll, 6)
    // The left hand at that spot does not lift the right corner.
    const wrongHand = followFingers(request, { right: null, left: { ...corner, y: corner.y + FINGER_PAD } }, { pitch: 0, roll: 0 })
    expect(wrongHand.roll).toBe(0)
  })

  it('a tap follows the tapping hand, on either side', () => {
    for (const side of [1, -1]) {
      const request = { peek: 0, corner: 0, tap: side }
      const asked = getRequestedLift(request, { pitch: 0, roll: 0 })
      expect(asked.pitch).toBeCloseTo(TAP_PITCH, 9)
      const edge = getLiftedPoint(asked, side * TAP_GRIP_X, NEAR_GRIP_Z, P())
      const tip = { ...edge, y: edge.y + FINGER_PAD }
      const right = side > 0 ? tip : null
      const left = side > 0 ? null : tip
      expect(followFingers(request, { right, left }, { pitch: 0, roll: 0 }).pitch).toBeCloseTo(TAP_PITCH, 6)
      // The other hand there does not tap them.
      expect(followFingers(request, { right: left, left: right }, { pitch: 0, roll: 0 }).pitch).toBe(0)
    }
  })
})

const V = (x: number, y: number, z: number) => [x, y, z] as [number, number, number]
const anchors: AvatarAnchors = {
  railR: V(0.3, 0.9, -0.9),
  railL: V(-0.3, 0.9, -0.9),
  cards: V(0, 0.5, -1.6),
  chest: V(0, 1.1, -0.3),
  chin: V(0, 1.5, -0.35),
  shoulderR: V(0.25, 1.35, -0.15),
  shoulderL: V(-0.25, 1.35, -0.15),
  stack: V(0.5, 0.5, -1.5),
  betSpot: V(0, 0.5, -2.4),
  tap: V(0.15, 0.5, -1.3),
  board: V(0, 0.5, -4),
  drinkRest: V(-0.5, 0.5, -1.5),
}

function input(overrides: Partial<AvatarAnimatorInput> = {}): AvatarAnimatorInput {
  return {
    time: 10,
    delta: 1 / 30,
    reducedMotion: false,
    acting: false,
    folded: false,
    winner: false,
    loser: false,
    hasCards: true,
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
    realistic: true,
    anchors,
    ...overrides,
  }
}

describe('card fidgets (animator)', () => {
  const play = (kind: number, seconds: number, step = 1 / 30) => {
    const state = createAvatarAnimatorState('fidget-seat')
    const g = globalThis as { __cardFidget?: number; __animQuiet?: boolean }
    g.__cardFidget = kind
    g.__animQuiet = true
    const out: Array<ReturnType<typeof updateAvatarAnimator>> = []
    try {
      // Cards dealt a while ago (the deal's own look-and-square is over).
      updateAvatarAnimator(state, input({ time: 0 }))
      for (let t = 3; t < 3 + seconds; t += step) {
        const p = updateAvatarAnimator(state, input({ time: t, delta: step }))
        out.push({ ...p, handR: [...p.handR] as [number, number, number], handL: [...p.handL] as [number, number, number] })
      }
    } finally {
      g.__cardFidget = undefined
      g.__animQuiet = undefined
    }
    return { out, state }
  }

  it('a corner peek lifts one corner a little, with no eye-badge tell, then puts it down', () => {
    const { out, state } = play(CARD_FIDGET_CORNER, 3)
    const corner = out.map(p => Math.abs(p.cardCorner))
    expect(Math.max(...corner)).toBeGreaterThan(0.6)
    expect(corner[corner.length - 1]).toBeLessThan(0.1)
    // Never the real peek: no two-hand lift, no badge.
    expect(Math.max(...out.map(p => p.cardLift))).toBeLessThan(0.01)
    expect(state.peekTell).toBe(0)
  })

  it('taps the near edge twice and squares the pair, smoothly (no frame-to-frame jumps)', () => {
    for (const [kind, key] of [[CARD_FIDGET_TAP, 'cardTap'], [CARD_FIDGET_SQUARE, 'cardSquare']] as const) {
      const { out } = play(kind, 2.4)
      const v = out.map(p => Math.abs(p[key]))
      expect(Math.max(...v)).toBeGreaterThan(kind === CARD_FIDGET_TAP ? 0.3 : 0.6)
      for (let i = 1; i < v.length; i += 1) expect(Math.abs(v[i]! - v[i - 1]!)).toBeLessThan(0.25)
      // The wrists travel, they do not teleport.
      for (let i = 1; i < out.length; i += 1) {
        const a = out[i - 1]!.handR
        const b = out[i]!.handR
        expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeLessThan(0.2)
      }
    }
  })

  it('squared cards stay squared after the hands let go, until the cards are gone', () => {
    const { state } = play(CARD_FIDGET_SQUARE, 2.6)
    expect(state.cardsSquared).toBeGreaterThan(0.6)
    const after = updateAvatarAnimator(state, input({ time: 9 }))
    expect(after.cardSquare).toBeGreaterThan(0.5)
    updateAvatarAnimator(state, input({ time: 9.1, hasCards: false }))
    expect(state.cardsSquared).toBe(0)
  })

  it('no fidget with the cards folded or gone', () => {
    const state = createAvatarAnimatorState('fidget-seat')
    const g = globalThis as { __cardFidget?: number }
    g.__cardFidget = CARD_FIDGET_CORNER
    try {
      updateAvatarAnimator(state, input({ time: 0 }))
      for (let t = 3; t < 5; t += 1 / 30) {
        const p = updateAvatarAnimator(state, input({ time: t, folded: true }))
        expect(Math.abs(p.cardCorner)).toBeLessThan(1e-3)
      }
    } finally {
      g.__cardFidget = undefined
    }
  })
})

describe('hole cards: the two-hand pick-up (hands round 2)', () => {
  it('the pair comes up off the felt whole, the far edge never under it, the near edge highest', () => {
    for (let h = 0.05; h <= 1 + 1e-9; h += 0.05) {
      for (const x of [-HOLE_PAIR_HALF_WIDTH, 0, HOLE_PAIR_HALF_WIDTH]) {
        const far = getHeldPoint(h, x, -half - 0.02, P())
        const near = getHeldPoint(h, x, half, P())
        expect(far.y).toBeGreaterThan(0)
        expect(near.y).toBeGreaterThan(far.y)
        // And toward the owner, not out over the table.
        expect(getHeldPoint(h, x, 0, P()).z).toBeGreaterThan(0)
      }
    }
    // Held, the pair is a hand's height off the felt, not up at the face.
    const top = getHeldPoint(1, 0, half, P())
    expect(top.y).toBeGreaterThan(0.18)
    expect(top.y).toBeLessThan(0.4)
  })

  it('the pair is only carried while both hands are at the cards: one hand, or none, leaves it down', () => {
    const at = (side: 1 | -1) => ({ x: side * 0.06, y: 0.15, z: HOLD_TIP_Z })
    expect(followHoldFingers(1, { right: at(1), left: at(-1) })).toBeCloseTo(1, 6)
    expect(followHoldFingers(1, { right: at(1), left: null })).toBe(0)
    expect(followHoldFingers(1, { right: at(1), left: { x: -0.3, y: 0.3, z: half + 0.4 } })).toBe(0)
    expect(followHoldFingers(0, { right: at(1), left: at(-1) })).toBe(0)
    // No finger rig: the request as it is.
    expect(followHoldFingers(0.7, null)).toBeCloseTo(0.7, 9)
  })

  it('held, the backs lie just under the fingertips, and the far edge never touches the felt', () => {
    for (const h of [0.3, 0.6, 1]) {
      const tips = { right: { x: 0.05, y: 0.3, z: 0.1 }, left: { x: -0.05, y: 0.3, z: 0.1 } }
      const c = getHeldCentre(h, tips, P())
      // The tip spot on the backs, turned by the hold's pitch, lands a finger's pad under the tips.
      const a = HOLD_PITCH * h
      const spotY = c.y + Math.cos(a) * (HOLE_CARD_STACK_GAP + 0.004 + FINGER_PAD) + Math.sin(a) * HOLD_TIP_Z
      expect(spotY).toBeCloseTo(0.3, 6)
      // Fingertips right down at the felt: the pair stops with its far edge just over it.
      const low = getHeldCentre(h, { right: { x: 0.05, y: 0, z: 0.1 }, left: { x: -0.05, y: 0, z: 0.1 } }, P())
      expect(low.y - Math.sin(a) * half).toBeGreaterThan(0)
    }
  })

  it('a full hold replaces the hinge pose; none keeps it', () => {
    const hinge = getHoleCardsPose({ pitch: PEEK_PITCH, roll: 0 }, { offset: [0, 0, 0], rotation: [0, 0, 0] })
    const keep = blendHeldPose(hinge, 0, null, { offset: [0, 0, 0], rotation: [0, 0, 0] })
    expect(keep.rotation[0]).toBeCloseTo(hinge.rotation[0], 9)
    expect(keep.offset[1]).toBeCloseTo(hinge.offset[1], 9)
    const full = blendHeldPose(hinge, 1, null, { offset: [0, 0, 0], rotation: [0, 0, 0] })
    expect(full.rotation[0]).toBeCloseTo(-HOLD_PITCH, 9)
    const centre = getHeldPoint(1, 0, 0, P())
    expect(full.offset[1]).toBeCloseTo(centre.y, 9)
    expect(full.offset[2]).toBeCloseTo(centre.z, 9)
  })
})
