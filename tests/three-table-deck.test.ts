import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildShuffleSchedule, createDealerPose, getDealerPose, type DealerAnchors } from '@/components/three/dealerDeal'
import { ARRIVE_SECONDS, createSeatMoveFrame, LEAVE_SECONDS, sampleSeatMove } from '@/components/three/seatArrival'
import { createTableDeck, DECK_LAYERS, feltSlide, getDeckLayer, getNextDealer, SHUFFLE_SECONDS, updateTableDeck, type DeckFrame } from '@/components/three/tableDeck'

const layer = () => ({ x: 0, y: 0, z: 0, yaw: 0, roll: 0 })

describe('table deck', () => {
  it('riffles from one squared deck back to one squared deck, no layer ever under the felt', () => {
    for (let index = 0; index < DECK_LAYERS; index += 1) {
      const rest = getDeckLayer(index, DECK_LAYERS, -1, layer())
      expect(getDeckLayer(index, DECK_LAYERS, SHUFFLE_SECONDS, layer())).toEqual(rest)
      const start = getDeckLayer(index, DECK_LAYERS, 0.001, layer())
      expect(Math.abs(start.x - rest.x) + Math.abs(start.y - rest.y)).toBeLessThan(0.02)
      for (let t = 0; t <= SHUFFLE_SECONDS; t += 1 / 120) expect(getDeckLayer(index, DECK_LAYERS, t, layer()).y).toBeGreaterThanOrEqual(-1e-6)
    }
  })

  it('weaves every layer into its own place', () => {
    const heights = new Set<string>()
    for (let index = 0; index < DECK_LAYERS; index += 1) heights.add(getDeckLayer(index, DECK_LAYERS, SHUFFLE_SECONDS * 0.7, layer()).y.toFixed(3))
    expect(heights.size).toBe(DECK_LAYERS)
  })

  it('slides like a card on cloth: pushed, then braked', () => {
    expect(feltSlide(0)).toBe(0)
    expect(feltSlide(1)).toBe(1)
    let last = 0
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const at = feltSlide(t)
      expect(at).toBeGreaterThanOrEqual(last - 1e-9)
      expect(at - last).toBeLessThan(0.05)
      last = at
    }
  })

  it('gives the next deal to the next player round who can play', () => {
    const player = (id: string, visualSeat: number, extra = {}) => ({ id, visualSeat, isDealer: false, stack: 100, status: 'active', ...extra })
    expect(getNextDealer([player('a', 0), player('b', 2, { isDealer: true }), player('c', 4, { stack: 0 }), player('d', 6)])).toBe('d')
    expect(getNextDealer([player('a', 0), player('b', 2, { isDealer: true }), player('d', 6, { awayLabel: 'Away' })])).toBe('a')
    expect(getNextDealer([])).toBeNull()
  })

  it('is thinner the more cards are out, and never flies apart under reduced motion', () => {
    const deck = createTableDeck()
    const frame: DeckFrame = { time: 1, delta: 1 / 60, reducedMotion: false, handNumber: 1, dealer: null, nextDealer: null, dealing: false, out: 0, camera: new THREE.Object3D() }
    updateTableDeck(deck, frame)
    expect(deck.loose.count).toBe(DECK_LAYERS)
    updateTableDeck(deck, { ...frame, out: 17 })
    expect(deck.loose.count).toBe(DECK_LAYERS - 9)
    updateTableDeck(deck, { ...frame, out: 17, reducedMotion: true })
    expect(deck.loose.count).toBe(DECK_LAYERS - 9)
  })
})

describe('shuffling hands', () => {
  const anchors: DealerAnchors = { chin: [0, 1.4, -0.3], chest: [0, 1, -0.2], shoulderR: [0.24, 1.2, -0.1], shoulderL: [-0.24, 1.2, -0.1], railR: [0.3, 0.9, -0.9], railL: [-0.3, 0.9, -0.9], tap: [0.15, 0.5, -1.3], cards: [0, 0.5, -1.6], board: [0, 0.5, -4] }
  it('keeps a hand either side of the deck, and lets go at the end', () => {
    const schedule = buildShuffleSchedule(0, 1, 1, 0.6)
    const pose = createDealerPose()
    for (let t = 0; t <= schedule.duration; t += 1 / 60) {
      getDealerPose(t, schedule, anchors, pose)
      expect(pose.handR[0]).toBeGreaterThan(pose.handL[0] + 0.2)
    }
    expect(getDealerPose(1.5, schedule, anchors, pose).weight).toBe(1)
    expect(getDealerPose(schedule.duration, schedule, anchors, pose).weight).toBeLessThan(0.01)
    expect(getDealerPose(schedule.duration + 0.1, schedule, anchors, pose).weight).toBe(0)
  })
})

describe('sitting down and getting up', () => {
  it('ends an arrival, and starts a leave, exactly in the chair', () => {
    const frame = sampleSeatMove(ARRIVE_SECONDS, false, 1, createSeatMoveFrame())
    expect(frame).toEqual(createSeatMoveFrame())
    const leave = sampleSeatMove(0, true, 1, createSeatMoveFrame())
    expect(Math.abs(leave.x) + Math.abs(leave.z) + Math.abs(leave.y) + Math.abs(leave.chairZ) + leave.stand).toBeLessThan(1e-6)
    expect(sampleSeatMove(LEAVE_SECONDS, true, 1, createSeatMoveFrame()).done).toBe(true)
  })

  it('never jumps, either way', () => {
    for (const leaving of [false, true]) {
      let last = sampleSeatMove(0, leaving, -1, createSeatMoveFrame())
      for (let t = 1 / 60; t < (leaving ? LEAVE_SECONDS : ARRIVE_SECONDS); t += 1 / 60) {
        const at = sampleSeatMove(t, leaving, -1, createSeatMoveFrame())
        expect(Math.hypot(at.x - last.x, at.z - last.z)).toBeLessThan(0.09)
        expect(Math.abs(at.y - last.y)).toBeLessThan(0.05)
        expect(Math.abs(at.yaw - last.yaw)).toBeLessThan(0.3)
        last = at
      }
    }
  })
})
