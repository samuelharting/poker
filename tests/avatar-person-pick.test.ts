import { describe, expect, it } from 'vitest'
import { AVATAR_PERSON_OPTIONS } from '@/lib/profile'
import { ROCKETBOX_AVATAR_MODELS, assignRealisticPeople, rocketboxPersonForSeat, type RealisticSeatClaim } from '@/components/three/avatarModelCatalog'

const seat = (id: string, seatIndex: number, person?: RealisticSeatClaim['person']): RealisticSeatClaim => ({ id, seatIndex, ...(person ? { person } : {}) })

describe('who sits as whom', () => {
  it('has a body for every person the server can draw', () => {
    for (const id of AVATAR_PERSON_OPTIONS) expect(ROCKETBOX_AVATAR_MODELS[id]).toBeDefined()
  })

  it('seats people exactly as the server drew them, even when two share a person', () => {
    const people = assignRealisticPeople([seat('a', 0, 'male-adult-18'), seat('b', 1, 'male-adult-18'), seat('c', 2, 'male-adult-04')])
    expect([...people.entries()].sort()).toEqual([['a', 'male-adult-18'], ['b', 'male-adult-18'], ['c', 'male-adult-04']])
  })

  it('older server: each seat has its own person, four different ones for four players', () => {
    expect(assignRealisticPeople([seat('a', 0), seat('b', 3)]).get('b')).toBe(rocketboxPersonForSeat(3))
    const people = assignRealisticPeople([seat('a', 1), seat('b', 3), seat('c', 5), seat('d', 7)])
    expect(new Set(people.values()).size).toBe(4)
    const full = assignRealisticPeople(Array.from({ length: 8 }, (_, index) => seat(`p${index}`, index)))
    expect(new Set(full.values()).size).toBe(4)
  })

  it('is the same whatever order the players arrive in', () => {
    const players = [seat('a', 2, 'male-adult-12'), seat('b', 5), seat('c', 0), seat('d', 7)]
    expect([...assignRealisticPeople(players)].sort()).toEqual([...assignRealisticPeople([...players].reverse())].sort())
  })
})
