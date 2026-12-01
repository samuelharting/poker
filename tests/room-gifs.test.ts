import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Connection } from 'partykit/server'
import {
  createHarness,
  joinPlayer,
  messagesOf,
  lastMessage,
  seatPlayer,
  send,
} from './helpers/roomHarness'
import { GIF_COOLDOWN_MS } from '@/lib/tableGifs'

const GIPHY = 'https://media2.giphy.com/media/v1.Y2lkPTc5/abc123XYZ/giphy.gif'

function gifEvents(connection: Connection) {
  return messagesOf(connection).filter(message => message.type === 'gif_event')
}

function failure(connection: Connection) {
  return lastMessage(connection, 'action_failed')?.message ?? lastMessage(connection, 'error')?.message
}

function seatedPair() {
  const harness = createHarness()
  const alice = joinPlayer(harness.server, harness.room, 'alice', 'Alice')
  seatPlayer(harness.server, alice.connection, 0)
  const bob = joinPlayer(harness.server, harness.room, 'bob', 'Bob')
  seatPlayer(harness.server, bob.connection, 1)
  return { ...harness, alice, bob }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('table GIFs (server)', () => {
  it('broadcasts a seated player\'s GIF to everyone with a canonical URL', () => {
    const { server, alice, bob } = seatedPair()
    send(server, alice.connection, {
      type: 'table_gif',
      url: `${GIPHY}?cid=tracking123&rid=giphy.gif#frag`,
      width: 320,
      height: 240,
    })

    for (const connection of [alice.connection, bob.connection]) {
      const event = lastMessage(connection, 'gif_event')?.event
      expect(event).toMatchObject({ playerId: alice.playerId, url: GIPHY, width: 320, height: 240 })
      expect(typeof event?.id).toBe('string')
      expect(typeof event?.sentAt).toBe('number')
    }
    expect(Object.keys(lastMessage(bob.connection, 'gif_event')!.event).sort())
      .toEqual(['height', 'id', 'playerId', 'sentAt', 'url', 'width'])
  })

  it('accepts Tenor media links and mp4 renditions', () => {
    vi.useFakeTimers()
    const { server, alice, bob } = seatedPair()
    send(server, alice.connection, { type: 'table_gif', url: 'https://media.tenor.com/AbC-12_x/funny-cat.gif' })
    expect(lastMessage(bob.connection, 'gif_event')?.event.url).toBe('https://media.tenor.com/AbC-12_x/funny-cat.gif')
    vi.advanceTimersByTime(GIF_COOLDOWN_MS)
    send(server, alice.connection, { type: 'table_gif', url: 'https://media0.giphy.com/media/abc/giphy.mp4' })
    expect(lastMessage(bob.connection, 'gif_event')?.event.url).toBe('https://media0.giphy.com/media/abc/giphy.mp4')
  })

  it.each([
    ['http (not https)', 'http://media.giphy.com/media/abc/giphy.gif'],
    ['unknown host', 'https://evil.example.com/media/abc/giphy.gif'],
    ['lookalike host', 'https://media.giphy.com.evil.com/abc/giphy.gif'],
    ['suffix trick', 'https://evilmedia.giphy.com/abc/giphy.gif'],
    ['page host, not media', 'https://giphy.com/gifs/abc.gif'],
    ['credentials', 'https://user:pw@media.giphy.com/media/abc/giphy.gif'],
    ['custom port', 'https://media.giphy.com:8443/media/abc/giphy.gif'],
    ['wrong extension', 'https://media.giphy.com/media/abc/giphy.html'],
    ['no extension', 'https://media.giphy.com/media/abc/'],
    ['javascript url', 'javascript:alert(1)//media.giphy.com/a.gif'],
    ['data url', 'data:image/gif;base64,R0lGODlhAQABAAAAACw='],
    ['too long', `https://media.giphy.com/media/${'a'.repeat(400)}/giphy.gif`],
    ['empty', ''],
  ])('refuses %s and broadcasts nothing', (_label, url) => {
    const { server, alice, bob } = seatedPair()
    send(server, alice.connection, { type: 'table_gif', url })
    expect(gifEvents(bob.connection)).toHaveLength(0)
    expect(gifEvents(alice.connection)).toHaveLength(0)
    expect(failure(alice.connection)).toBeTruthy()
  })

  it('rejects malformed messages', () => {
    const { server, alice, bob } = seatedPair()
    for (const raw of [
      JSON.stringify({ type: 'table_gif' }),
      JSON.stringify({ type: 'table_gif', url: 42 }),
      JSON.stringify({ type: 'table_gif', url: ['https://media.giphy.com/a/b.gif'] }),
      JSON.stringify({ type: 'table_gif', url: `https://media.giphy.com/${'x'.repeat(3000)}.gif` }),
      '{"type":"table_gif","url":',
    ]) {
      server.onMessage(raw, alice.connection)
    }
    expect(gifEvents(bob.connection)).toHaveLength(0)
  })

  it('drops bogus size hints but still sends the GIF', () => {
    const { server, alice, bob } = seatedPair()
    server.onMessage(JSON.stringify({ type: 'table_gif', url: GIPHY, width: -5, height: 'big' }), alice.connection)
    const event = lastMessage(bob.connection, 'gif_event')?.event
    expect(event?.url).toBe(GIPHY)
    expect(event?.width).toBeUndefined()
    expect(event?.height).toBeUndefined()
  })

  it('rate limits each sender to one GIF per cooldown', () => {
    vi.useFakeTimers()
    const { server, alice, bob } = seatedPair()
    send(server, alice.connection, { type: 'table_gif', url: GIPHY })
    send(server, alice.connection, { type: 'table_gif', url: GIPHY })
    expect(gifEvents(bob.connection)).toHaveLength(1)
    expect(failure(alice.connection)).toMatch(/Next GIF in/)

    // Another player is not held up by Alice's cooldown.
    send(server, bob.connection, { type: 'table_gif', url: GIPHY })
    expect(gifEvents(alice.connection)).toHaveLength(2)

    vi.advanceTimersByTime(GIF_COOLDOWN_MS - 1)
    send(server, alice.connection, { type: 'table_gif', url: GIPHY })
    expect(gifEvents(bob.connection)).toHaveLength(2)
    vi.advanceTimersByTime(1)
    send(server, alice.connection, { type: 'table_gif', url: GIPHY })
    expect(gifEvents(bob.connection)).toHaveLength(3)
  })

  it('refuses senders who are not seated (lobby, rail spectator) and unjoined sockets', () => {
    const { server, room, alice, bob } = seatedPair()
    const lobby = joinPlayer(server, room, 'lobby', 'Lobby')
    send(server, lobby.connection, { type: 'table_gif', url: GIPHY })
    expect(failure(lobby.connection)).toMatch(/seat/i)

    const rail = joinPlayer(server, room, 'rail', 'Rail')
    seatPlayer(server, rail.connection, 2)
    send(server, rail.connection, { type: 'set_player_spectator', targetId: rail.playerId, spectator: true })
    send(server, rail.connection, { type: 'table_gif', url: GIPHY })
    expect(failure(rail.connection)).toMatch(/seat/i)

    const stranger = room.addConnection('stranger')
    server.onConnect(stranger)
    send(server, stranger, { type: 'table_gif', url: GIPHY })
    expect(failure(stranger)).toMatch(/join/i)

    expect(gifEvents(alice.connection)).toHaveLength(0)
    expect(gifEvents(bob.connection)).toHaveLength(0)
  })
})
