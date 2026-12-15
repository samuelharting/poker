import { describe, expect, it, vi } from 'vitest'
import type { Room } from 'partykit/server'
import PokerRoom from '@/partykit/room'
import { MockRoom, joinPlayer, seatPlayer, send, type RoomInternals } from './helpers/roomHarness'
import {
  MUSHROOM_SPAWN_EVERY_HANDS,
  MUSHROOM_SPAWN_JITTER_HANDS,
  dissolveHeldMushroom,
  rollAutoSpikeLands,
  createMushroomTable,
  getMushroomDueHand,
  getMushroomSpawnStretch,
  getSpikeBlockReason,
  maybeSpawnMushroom,
  refreshSuggestedVictim,
  scheduleNextMushroom,
  spikeWater,
  type MushroomCandidate,
  type MushroomTable,
} from '@/lib/mushroom'

/**
 * Owner: "the pill has to be rare when theres only like 2 people playing 3d
 * and 4 playing 2d". Only drink-capable (3D) players can get it, so the gap
 * stretches by seated humans / eligible humans, and nobody gets it (or is
 * picked to be spiked) twice in a row while someone else could.
 */

const human = (id: string): MushroomCandidate => ({ id, isBot: false })
const bot = (id: string): MushroomCandidate => ({ id, isBot: true })
/** No jitter: a 0.5 draw lands exactly on the base cadence. */
const middle = () => 0.5

function seeded(seed: number) {
  let value = seed
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648
    return value / 2_147_483_648
  }
}

describe('pill cadence scales with how few humans can hold it', () => {
  it('is rarer overall: about 60 hands between pills at a full 3D table, jitter in proportion', () => {
    expect(MUSHROOM_SPAWN_EVERY_HANDS).toBe(60)
    expect(MUSHROOM_SPAWN_JITTER_HANDS).toBe(6)
    expect(createMushroomTable(() => 0, 0).nextSpawnHand).toBe(54)
    expect(createMushroomTable(() => 0.999, 0).nextSpawnHand).toBe(66)
  })

  it('stretches the gap by seated humans over eligible humans, with no cap', () => {
    expect(getMushroomSpawnStretch(6, 2)).toBe(3)
    expect(getMushroomSpawnStretch(8, 2)).toBe(4)
    expect(getMushroomSpawnStretch(4, 4)).toBe(1)
    expect(getMushroomSpawnStretch(3, 2)).toBe(1.5)
    expect(getMushroomSpawnStretch(8, 1)).toBe(8)
    expect(getMushroomSpawnStretch(2, 0)).toBe(Infinity)
    // Never shorter than the base gap.
    expect(getMushroomSpawnStretch(1, 3)).toBe(1)
  })

  it('2 in 3D among 6 humans: due after 3x the usual gap, measured from when the wait began', () => {
    const table = createMushroomTable(middle, 10)
    expect(table.nextSpawnHand).toBe(10 + MUSHROOM_SPAWN_EVERY_HANDS)
    expect(getMushroomDueHand(table, 1)).toBe(10 + MUSHROOM_SPAWN_EVERY_HANDS)
    expect(getMushroomDueHand(table, 3)).toBe(10 + 3 * MUSHROOM_SPAWN_EVERY_HANDS)

    const eligible = [human('a3d'), human('b3d')]
    const due = 10 + 3 * MUSHROOM_SPAWN_EVERY_HANDS
    expect(maybeSpawnMushroom(table, due - 1, eligible, middle, { seatedHumanCount: 6 })).toBeNull()
    expect(maybeSpawnMushroom(table, due, eligible, middle, { seatedHumanCount: 6 })).not.toBeNull()
  })

  it('a full 3D table keeps the old ~30 hand cadence', () => {
    const table = createMushroomTable(middle, 0)
    const eligible = ['a', 'b', 'c', 'd'].map(human)
    expect(maybeSpawnMushroom(table, MUSHROOM_SPAWN_EVERY_HANDS - 1, eligible, middle, { seatedHumanCount: 4 })).toBeNull()
    expect(maybeSpawnMushroom(table, MUSHROOM_SPAWN_EVERY_HANDS, eligible, middle, { seatedHumanCount: 4 })).not.toBeNull()
  })

  it('reacts to the table as it is now: a stretched wait ends early once more people switch to 3D', () => {
    const table = createMushroomTable(middle, 0)
    const twoOfSix = [human('a'), human('b')]
    expect(maybeSpawnMushroom(table, 70, twoOfSix, middle, { seatedHumanCount: 6 })).toBeNull()
    const allSix = ['a', 'b', 'c', 'd', 'e', 'f'].map(human)
    expect(maybeSpawnMushroom(table, 70, allSix, middle, { seatedHumanCount: 6 })).not.toBeNull()
  })

  it('never spawns with fewer than two eligible players, however late', () => {
    const table = createMushroomTable(middle, 0)
    expect(maybeSpawnMushroom(table, 10_000, [human('solo')], middle, { seatedHumanCount: 5 })).toBeNull()
    expect(maybeSpawnMushroom(table, 10_000, [], middle)).toBeNull()
    // Bots alone never get one either.
    expect(maybeSpawnMushroom(table, 10_000, [bot('b1'), bot('b2')], middle)).toBeNull()
  })

  it('8 seated, only 2 on 3D: per person, no more often than if all 8 could get it (long run)', () => {
    const run = (eligible: MushroomCandidate[], hands: number, random: () => number) => {
      const table = createMushroomTable(random, 0)
      const counts = new Map<string, number>()
      for (let hand = 1; hand <= hands; hand += 1) {
        const holder = maybeSpawnMushroom(table, hand, eligible, random, { seatedHumanCount: 8 })
        if (holder) {
          counts.set(holder, (counts.get(holder) ?? 0) + 1)
          table.mushroom = null
          scheduleNextMushroom(table, hand, random)
        }
      }
      return counts
    }
    const hands = 200_000
    const two = run([human('a'), human('b')], hands, seeded(11))
    const eight = run(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(human), hands, seeded(11))
    const perTwo = ((two.get('a') ?? 0) + (two.get('b') ?? 0)) / 2
    const perEight = [...eight.values()].reduce((sum, count) => sum + count, 0) / 8
    // About one pill per 480 hands per person either way (60 hands x 8 people).
    expect(perEight).toBeGreaterThan(hands / 480 * 0.9)
    expect(perEight).toBeLessThan(hands / 480 * 1.1)
    expect(perTwo / perEight).toBeGreaterThan(0.9)
    expect(perTwo / perEight).toBeLessThan(1.1)
    // And neither 3D player is favoured over the other.
    expect(Math.abs((two.get('a') ?? 0) - (two.get('b') ?? 0))).toBeLessThanOrEqual(2)
  })

  it('per person, two 3D players among six humans get it about as often as at a full 3D table', () => {
    const run = (eligible: MushroomCandidate[], seatedHumanCount: number, hands: number, random: () => number) => {
      const table = createMushroomTable(random, 0)
      const counts = new Map<string, number>()
      for (let hand = 1; hand <= hands; hand += 1) {
        const holder = maybeSpawnMushroom(table, hand, eligible, random, { seatedHumanCount })
        if (holder) {
          counts.set(holder, (counts.get(holder) ?? 0) + 1)
          // Used up at once, so the next wait starts now.
          table.mushroom = null
          scheduleNextMushroom(table, hand, random)
        }
      }
      return counts
    }
    const hands = 36_000
    const mixed = run([human('a'), human('b')], 6, hands, seeded(7))
    const full = run(['a', 'b', 'c', 'd', 'e', 'f'].map(human), 6, hands, seeded(7))
    const perPersonMixed = ((mixed.get('a') ?? 0) + (mixed.get('b') ?? 0)) / 2
    const perPersonFull = [...full.values()].reduce((sum, count) => sum + count, 0) / 6
    // Both about one pill per 360 hands per person.
    expect(perPersonFull).toBeGreaterThan(hands / 360 * 0.85)
    expect(perPersonFull).toBeLessThan(hands / 360 * 1.15)
    expect(perPersonMixed / perPersonFull).toBeGreaterThan(0.85)
    expect(perPersonMixed / perPersonFull).toBeLessThan(1.15)
  })
})

describe("pill: the server's auto-spike draw is over every target", () => {
  it('lands on a drinker in proportion, and always when everyone can drink', () => {
    expect(rollAutoSpikeLands(3, 3, () => 0.99)).toBe(true)
    expect(rollAutoSpikeLands(0, 5, () => 0)).toBe(false)
    // 1 other 3D player among 7 other seated humans: lands 1 time in 7.
    const random = seeded(3)
    let landed = 0
    for (let i = 0; i < 70_000; i += 1) if (rollAutoSpikeLands(1, 7, random)) landed += 1
    expect(landed / 70_000).toBeGreaterThan(1 / 7 * 0.93)
    expect(landed / 70_000).toBeLessThan(1 / 7 * 1.07)
  })

  it('a miss dissolves the pill and schedules the next one as normal', () => {
    const table = createMushroomTable(middle, 0)
    table.mushroom = { status: 'held', holderId: 'amy', sinceHand: 70, suggestedVictimId: 'bob', autoSpikeAt: 1 }
    expect(dissolveHeldMushroom(table, 75, middle)).toBe('amy')
    expect(table.mushroom).toBeNull()
    expect(table.nextSpawnHand).toBe(75 + MUSHROOM_SPAWN_EVERY_HANDS)
    expect(table.scheduledAtHand).toBe(75)
  })
})

describe('pill: no repeats', () => {
  it('never gives it to the same holder twice in a row while someone else is eligible', () => {
    const table = createMushroomTable(middle, 0)
    const eligible = [human('a'), human('b'), human('c')]
    let last: string | null = null
    let hand = 0
    for (let round = 0; round < 40; round += 1) {
      hand = getMushroomDueHand(table, 1)
      // random 0 always points at the first candidate it may pick.
      const holder = maybeSpawnMushroom(table, hand, eligible, () => 0)
      expect(holder).not.toBeNull()
      expect(holder).not.toBe(last)
      last = holder
      table.mushroom = null
      scheduleNextMushroom(table, hand, middle)
    }
  })

  it('a lone human who just held it passes to a bot rather than repeat', () => {
    const table = createMushroomTable(middle, 0)
    table.lastHolderId = 'sam'
    // random 0 would normally choose the humans' pool (75% chance).
    const holder = maybeSpawnMushroom(table, MUSHROOM_SPAWN_EVERY_HANDS, [human('sam'), bot('bot_1')], () => 0)
    expect(holder).toBe('bot_1')
  })

  it('the same holder again only when nobody else is eligible', () => {
    const table = createMushroomTable(middle, 0)
    table.lastHolderId = 'sam'
    // Two candidates needed to spawn, so with sam and one other, the other gets it.
    expect(maybeSpawnMushroom(table, MUSHROOM_SPAWN_EVERY_HANDS, [human('sam'), human('kolton')], () => 0)).toBe('kolton')
  })

  it("the server's pick never spikes the same victim twice in a row while another target exists", () => {
    const table = createMushroomTable(middle, 0)
    table.lastVictimId = 'bob'
    table.mushroom = { status: 'held', holderId: 'amy', sinceHand: 1, suggestedVictimId: null, autoSpikeAt: null }
    // random 0 would pick bob (first target) if he were allowed.
    refreshSuggestedVictim(table, [human('amy'), human('bob'), human('cal')], false, () => 0)
    expect(table.mushroom.status === 'held' && table.mushroom.suggestedVictimId).toBe('cal')
  })

  it('a suggestion that is the last victim is replaced', () => {
    const table = createMushroomTable(middle, 0)
    table.lastVictimId = 'bob'
    table.mushroom = { status: 'held', holderId: 'amy', sinceHand: 1, suggestedVictimId: 'bob', autoSpikeAt: null }
    expect(refreshSuggestedVictim(table, [human('amy'), human('bob'), human('cal')], false, () => 0)).toBe(true)
    expect(table.mushroom.status === 'held' && table.mushroom.suggestedVictimId).toBe('cal')
  })

  it('the last victim is still picked when nobody else can be spiked', () => {
    const table = createMushroomTable(middle, 0)
    table.lastVictimId = 'bob'
    table.mushroom = { status: 'held', holderId: 'amy', sinceHand: 1, suggestedVictimId: null, autoSpikeAt: null }
    refreshSuggestedVictim(table, [human('amy'), human('bob')], false, () => 0)
    expect(table.mushroom.status === 'held' && table.mushroom.suggestedVictimId).toBe('bob')
  })

  it('spiking records the victim, and a holder cannot pick them again next time while someone else is there', () => {
    const table = createMushroomTable(middle, 0)
    table.mushroom = { status: 'held', holderId: 'amy', sinceHand: 1, suggestedVictimId: null, autoSpikeAt: null }
    expect(spikeWater(table, 'amy', 'Amy', 'bob', 2)).toEqual({ ok: true })
    expect(table.lastVictimId).toBe('bob')

    table.mushroom = { status: 'held', holderId: 'cal', sinceHand: 40, suggestedVictimId: null, autoSpikeAt: null }
    expect(getSpikeBlockReason(table, 'cal', 'bob', ['amy', 'bob', 'cal'])).toMatch(/someone else/)
    expect(getSpikeBlockReason(table, 'cal', 'amy', ['amy', 'bob', 'cal'])).toBeNull()
    // Only bob left to spike: allowed.
    expect(getSpikeBlockReason(table, 'cal', 'bob', ['bob', 'cal'])).toBeNull()
  })
})

describe('pill after a server restart', () => {
  it('counts the next pill from the restored hand number, not hand 0', async () => {
    vi.useFakeTimers()
    try {
      const values = new Map<string, unknown>()
      const makeRoom = () => {
        const room = new MockRoom()
        ;(room as unknown as { storage: unknown }).storage = {
          setAlarm: vi.fn(),
          deleteAlarm: vi.fn(),
          get: vi.fn(async (key: string) => values.get(key)),
          put: vi.fn(async (key: string, value: unknown) => { values.set(key, value) }),
          delete: vi.fn(async (key: string) => { values.delete(key) }),
        }
        return room
      }
      const firstRoom = makeRoom()
      const first = new PokerRoom(firstRoom as unknown as Room)
      await first.onStart()
      const a = joinPlayer(first, firstRoom, 'c1', 'Ann')
      seatPlayer(first, a.connection)
      ;(first as unknown as RoomInternals).data.gameState.handNumber = 200
      send(first, a.connection, { type: 'table_chat', message: 'save me' })
      await vi.advanceTimersByTimeAsync(400)
      expect(values.size).toBe(1)

      const second = new PokerRoom(makeRoom() as unknown as Room)
      await second.onStart()
      const restored = second as unknown as RoomInternals & { mushrooms: MushroomTable }
      expect(restored.data.gameState.handNumber).toBe(200)
      expect(restored.mushrooms.nextSpawnHand).toBeGreaterThanOrEqual(200 + MUSHROOM_SPAWN_EVERY_HANDS - MUSHROOM_SPAWN_JITTER_HANDS)
      expect(getMushroomDueHand(restored.mushrooms, 1)).toBeGreaterThan(201)
    } finally {
      vi.useRealTimers()
    }
  })
})
