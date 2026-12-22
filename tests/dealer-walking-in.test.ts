import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { findDealingSeat, type DealerSeatLike } from '../components/three/dealerDealRuntime'

const seat = (move?: object) => ({
  playerId: 'd', root: new THREE.Group(), avatar: { bones: new Map() }, anchors: {} as DealerSeatLike['anchors'],
  isHero: false, cards: new THREE.Group(), cardLocalZ: 0, move,
})
const players = [{ id: 'd', isDealer: true, isHero: false, isOutOfHand: false }]
const deals = (move?: object) => findDealingSeat(players, new Map([['d', seat(move)]]), false, () => true) !== null

describe('a dealer who is still walking to their chair', () => {
  it('does not deal by hand: the cards would fly out of their fingers from across the room', () => {
    expect(deals({ startedAt: 3, leaving: false })).toBe(false)
  })
  it('deals by hand once they are sitting', () => {
    expect(deals()).toBe(true)
  })
})
