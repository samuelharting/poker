import { afterEach, describe, expect, it, vi } from 'vitest'
import { TABLE_OUTFITS, drawTableLook, sameLook, type TableLook } from '@/lib/tableLook'
import { createThreeTableViewModel } from '@/components/three/tableViewModel'
import { createHarness, joinPlayer, lastMessage, send } from './helpers/roomHarness'

afterEach(() => { vi.useRealTimers() })

describe('drawing a look', () => {
  it('is the same for the same player and session, and differs between sessions', () => {
    expect(drawTableLook('s1:sam', [])).toEqual(drawTableLook('s1:sam', []))
    const people = new Set(Array.from({ length: 40 }, (_, index) => drawTableLook(`s${index}:sam`, []).person))
    expect(people.size).toBe(4)
  })

  it('fills a table without twins: four different people first, never the same suit', () => {
    for (let session = 0; session < 50; session += 1) {
      const looks: TableLook[] = []
      for (let seat = 0; seat < 8; seat += 1) looks.push(drawTableLook(`s${session}:p${seat}`, looks))
      expect(new Set(looks.slice(0, 4).map(look => look.person)).size).toBe(4)
      expect(new Set(looks.map(look => look.outfit)).size).toBe(TABLE_OUTFITS)
    }
  })

  it('gives motion styles too', () => {
    const looks = Array.from({ length: 60 }, (_, index) => drawTableLook(`s:p${index}`, []))
    expect(new Set(looks.map(look => look.idleTell)).size).toBe(4)
    expect(new Set(looks.map(look => look.celebration)).size).toBe(4)
  })
})

describe('looks at the table', () => {
  const seat = (server: Parameters<typeof send>[0], connection: Parameters<typeof send>[1], seatIndex: number) =>
    send(server, connection, { type: 'seat_me', seatIndex })
  const lookOf = (connection: Parameters<typeof send>[1], id: string) =>
    lastMessage(connection, 'room_snapshot')!.state.players.find(player => player.id === id)?.avatar as TableLook | undefined

  it('every screen gets the same looks, with no twins at a full table', () => {
    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'a', 'Alice')
    const bob = joinPlayer(server, room, 'b', 'Bob')
    seat(server, alice.connection, 0)
    seat(server, bob.connection, 1)
    send(server, alice.connection, { type: 'add_bots', count: 6 })
    const mine = lastMessage(alice.connection, 'room_snapshot')!.state
    const theirs = lastMessage(bob.connection, 'room_snapshot')!.state
    expect(mine.players).toHaveLength(8)
    expect(theirs.players.map(player => player.avatar)).toEqual(mine.players.map(player => player.avatar))
    const looks = mine.players.map(player => player.avatar as TableLook)
    looks.forEach((look, index) => looks.slice(index + 1).forEach(other => expect(sameLook(look, other)).toBe(false)))
    // And the 3D room draws exactly those people and suits.
    const view = createThreeTableViewModel(mine, alice.playerId)
    for (const player of view.players) {
      const look = lookOf(alice.connection, player.id)!
      expect(player.avatarProfile).toMatchObject({ realisticPerson: look.person, outfit: look.outfit, idleTell: look.idleTell, celebration: look.celebration })
    }
  })

  it('a reconnect, or others coming and going, never changes a look', () => {
    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'a', 'Alice')
    const bob = joinPlayer(server, room, 'b', 'Bob')
    seat(server, alice.connection, 0)
    seat(server, bob.connection, 1)
    const before = lookOf(alice.connection, bob.playerId)
    expect(before).toBeDefined()
    send(server, alice.connection, { type: 'add_bots', count: 3 })
    const back = joinPlayer(server, room, 'b2', 'Bob', bob.reconnectToken)
    expect(back.playerId).toBe(bob.playerId)
    expect(lookOf(alice.connection, bob.playerId)).toEqual(before)
    // Leaving the room and joining again under the same name, too.
    send(server, back.connection, { type: 'leave_room' })
    const again = joinPlayer(server, room, 'b3', 'Bob')
    seat(server, again.connection, 5)
    const seated = lastMessage(alice.connection, 'room_snapshot')!.state.players.find(player => player.nickname === 'Bob')
    expect(seated?.avatar).toEqual(before)
  })

  it('ignores the saved pick an older client still sends', () => {
    const { room, server } = createHarness()
    const alice = joinPlayer(server, room, 'a', 'Alice')
    seat(server, alice.connection, 0)
    const before = lookOf(alice.connection, alice.playerId)
    const other = before!.person === 'male-adult-04' ? 'male-adult-12' : 'male-adult-04'
    server.onMessage(JSON.stringify({ type: 'update_avatar', avatar: { modelKey: 'punk', person: other } }), alice.connection)
    expect(lastMessage(alice.connection, 'action_failed')).toBeUndefined()
    server.onMessage(JSON.stringify({ type: 'join_room', nickname: 'Alice', reconnectToken: alice.reconnectToken, avatar: { person: other } }), alice.connection)
    expect(lookOf(alice.connection, alice.playerId)).toEqual(before)
  })
})
