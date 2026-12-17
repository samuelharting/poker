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
  it('keeps a valid pick and drops removed or invalid IDs', () => {
    expect(normalizePlayerAvatarCustomization({ person: 'male-adult-04' }).person).toBe('male-adult-04')
    expect(normalizePlayerAvatarCustomization({ person: 'male-adult-12' }).person).toBe('male-adult-12')
    expect(normalizePlayerAvatarCustomization({ person: 'male-adult-18' }).person).toBe('male-adult-18')
    expect(normalizePlayerAvatarCustomization({ person: 'business-male-05' }).person).toBe('business-male-05')
    expect(normalizePlayerAvatarCustomization({ person: 'male-adult-03' }).person).toBeUndefined()
    expect('person' in normalizePlayerAvatarCustomization({ person: 'male-adult-03' })).toBe(false)
    expect('person' in normalizePlayerAvatarCustomization({ person: 'female-adult-01' })).toBe(false)
    expect('person' in normalizePlayerAvatarCustomization({ person: 'female-party-01' })).toBe(false)
    expect('person' in normalizePlayerAvatarCustomization({ person: 42 })).toBe(false)
    expect('person' in normalizePlayerAvatarCustomization({ person: '<script>' })).toBe(false)
  })

  it('keeps old saved profiles (no pick) valid and unchanged', () => {
    const old = { ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, modelKey: 'punk' }
    expect(normalizePlayerAvatarCustomization(old)).toEqual(old)
  })

  it('only offers the four seated people (the party models stay with the companion)', () => {
    expect(AVATAR_PERSON_OPTIONS).toEqual(['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05'])
    for (const id of AVATAR_PERSON_OPTIONS) expect(ROCKETBOX_AVATAR_MODELS[id]).toBeDefined()
  })

  it('the server sanitises the pick like the other profile fields', () => {
    const good = parseC2S(JSON.stringify({ type: 'update_avatar', avatar: { ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, person: 'male-adult-12' } }))
    expect(good && 'avatar' in good ? good.avatar?.person : null).toBe('male-adult-12')
    const stale = parseC2S(JSON.stringify({ type: 'update_avatar', avatar: { ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, person: 'female-adult-09' } }))
    expect(stale && 'avatar' in stale ? Boolean(stale.avatar && 'person' in stale.avatar) : true).toBe(false)
    const bad = parseC2S(JSON.stringify({ type: 'update_avatar', avatar: { ...DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, person: 'female-party-02' } }))
    expect(bad && 'avatar' in bad ? Boolean(bad.avatar && 'person' in bad.avatar) : true).toBe(false)
  })
})

describe('person pick: who sits as whom', () => {
  const seat = (id: string, seatIndex: number, extra: Partial<RealisticSeatClaim> = {}): RealisticSeatClaim => ({ id, seatIndex, ...extra })

  it('takes the four people in turn across an 8-seat table without crashing', () => {
    const players = Array.from({ length: 8 }, (_, index) => seat(`p${index}`, index))
    const people = assignRealisticPeople(players)
    const order = ['male-adult-04', 'male-adult-12', 'male-adult-18', 'business-male-05']
    expect(people.size).toBe(8)
    expect(new Set(people.values())).toEqual(new Set(order))
    for (let index = 0; index < 8; index += 1) {
      expect(people.get(`p${index}`)).toBe(order[index % 4])
    }
  })

  it('four seated: everyone is a different person', () => {
    const people = assignRealisticPeople([seat('a', 1), seat('b', 3), seat('c', 5), seat('d', 7)])
    expect(new Set(people.values()).size).toBe(4)
  })

  it('is the same whatever order the players arrive in the snapshot', () => {
    const players = [
      seat('a', 2, { person: 'male-adult-12', seatedAt: 100 }),
      seat('b', 5, { person: 'male-adult-12', seatedAt: 50 }),
      seat('c', 0),
      seat('bot_x', 7),
    ]
    const one = assignRealisticPeople(players)
    const two = assignRealisticPeople([...players].reverse())
    expect([...one.entries()].sort()).toEqual([...two.entries()].sort())
  })

  it('twins: the earlier seated keeps the pick, the later one gets the next free person', () => {
    const people = assignRealisticPeople([
      seat('late', 1, { person: 'male-adult-12', seatedAt: 200 }),
      seat('early', 6, { person: 'male-adult-12', seatedAt: 100 }),
    ])
    expect(people.get('early')).toBe('male-adult-12')
    const other = people.get('late')!
    expect(other).toBe('male-adult-18')
    expect(ROCKETBOX_AVATAR_MODELS[other].gender).toBe('male')
  })

  it('without sit-down times (older server) the lower seat keeps a shared pick', () => {
    const people = assignRealisticPeople([seat('x', 4, { person: 'male-adult-04' }), seat('y', 2, { person: 'male-adult-04' })])
    expect(people.get('y')).toBe('male-adult-04')
    expect(people.get('x')).toBe('male-adult-12')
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
