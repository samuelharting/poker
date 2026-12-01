import { describe, expect, it } from 'vitest'
import { AVATAR_PERSON_OPTIONS, DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, normalizePlayerAvatarCustomization } from '@/lib/profile'
import { parseC2S } from '@/shared/protocol'
import {
  ROCKETBOX_AVATAR_MODELS,
  assignRealisticPeople,
  rocketboxPersonForSeat,
  type RealisticSeatClaim,
} from '@/components/three/avatarModelCatalog'

describe('person pick: profile validation', () => {
  it('keeps a valid pick and drops anything else', () => {
    expect(normalizePlayerAvatarCustomization({ person: 'male-adult-03' }).person).toBe('male-adult-03')
    expect('person' in normalizePlayerAvatarCustomization({ person: 'female-party-01' })).toBe(false)
    expect('person' in normalizePlayerAvatarCustomization({ person: 42 })).toBe(false)
    expect('person' in normalizePlayerAvatarCustomization({ person: '<script>' })).toBe(false)
  })

  it('keeps old saved profiles (no pick) valid and unchanged', () => {
    const old = { ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, modelKey: 'punk' }
    expect(normalizePlayerAvatarCustomization(old)).toEqual(old)
  })

  it('only offers the eight seated people (the party models stay with the companion)', () => {
    expect(AVATAR_PERSON_OPTIONS).toHaveLength(8)
    for (const id of AVATAR_PERSON_OPTIONS) expect(ROCKETBOX_AVATAR_MODELS[id]).toBeDefined()
  })

  it('the server sanitises the pick like the other profile fields', () => {
    const good = parseC2S(JSON.stringify({ type: 'update_avatar', avatar: { ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, person: 'female-adult-09' } }))
    expect(good && 'avatar' in good ? good.avatar?.person : null).toBe('female-adult-09')
    const bad = parseC2S(JSON.stringify({ type: 'update_avatar', avatar: { ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, person: 'female-party-02' } }))
    expect(bad && 'avatar' in bad ? Boolean(bad.avatar && 'person' in bad.avatar) : true).toBe(false)
  })
})

describe('person pick: who sits as whom', () => {
  const seat = (id: string, seatIndex: number, extra: Partial<RealisticSeatClaim> = {}): RealisticSeatClaim => ({ id, seatIndex, ...extra })

  it('gives everyone a different person while eight or fewer are seated', () => {
    const players = Array.from({ length: 8 }, (_, index) => seat(`p${index}`, index, index % 3 === 0 ? { person: 'male-adult-03' } : {}))
    const people = assignRealisticPeople(players)
    expect(new Set(people.values()).size).toBe(8)
  })

  it('is the same whatever order the players arrive in the snapshot', () => {
    const players = [
      seat('a', 2, { person: 'female-adult-12', seatedAt: 100 }),
      seat('b', 5, { person: 'female-adult-12', seatedAt: 50 }),
      seat('c', 0),
      seat('bot_x', 7),
    ]
    const one = assignRealisticPeople(players)
    const two = assignRealisticPeople([...players].reverse())
    expect([...one.entries()].sort()).toEqual([...two.entries()].sort())
  })

  it('twins: the earlier seated keeps the pick, the later one gets a free person of the same gender', () => {
    const people = assignRealisticPeople([
      seat('late', 1, { person: 'female-adult-12', seatedAt: 200 }),
      seat('early', 6, { person: 'female-adult-12', seatedAt: 100 }),
    ])
    expect(people.get('early')).toBe('female-adult-12')
    const other = people.get('late')!
    expect(other).not.toBe('female-adult-12')
    expect(ROCKETBOX_AVATAR_MODELS[other].gender).toBe('female')
  })

  it('without sit-down times (older server) the lower seat keeps a shared pick', () => {
    const people = assignRealisticPeople([seat('x', 4, { person: 'male-adult-10' }), seat('y', 2, { person: 'male-adult-10' })])
    expect(people.get('y')).toBe('male-adult-10')
    expect(people.get('x')).not.toBe('male-adult-10')
  })

  it('a later arrival never moves an earlier picker', () => {
    const before = assignRealisticPeople([seat('first', 3, { person: 'male-adult-04', seatedAt: 1 })])
    const after = assignRealisticPeople([
      seat('first', 3, { person: 'male-adult-04', seatedAt: 1 }),
      seat('second', 0, { person: 'male-adult-04', seatedAt: 2 }),
    ])
    expect(after.get('first')).toBe(before.get('first'))
  })

  it('no pick: each seat starts from its own person', () => {
    const people = assignRealisticPeople([seat('a', 0), seat('b', 3)])
    expect(people.get('a')).toBe(rocketboxPersonForSeat(0))
    expect(people.get('b')).toBe(rocketboxPersonForSeat(3))
  })
})
