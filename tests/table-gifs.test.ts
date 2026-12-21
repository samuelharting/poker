import { describe, expect, it } from 'vitest'
import {
  GIF_HOST_ALLOWLIST,
  MAX_RECENT_GIFS,
  gifMediaKind,
  gifUrlFromPastedLink,
  isAllowedGifUrl,
  latestGifsBySender,
  normalizeGifUrl,
  parseGifEvent,
  readRecentGifs,
  readShowGifs,
  rememberRecentGif,
} from '@/lib/tableGifs'
import { parseC2S, parseS2C } from '@/shared/protocol'
import { pickerGifFromGiphy } from '@/components/table/GifPicker'
import { gifCardSize, placeGifCard } from '@/components/table/TableGifs'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

describe('normalizeGifUrl (client + server validator)', () => {
  it('accepts every allowlisted media host and strips query / fragment', () => {
    for (const host of GIF_HOST_ALLOWLIST) {
      expect(normalizeGifUrl(`https://${host}/media/abc/giphy.gif?cid=1#x`)).toBe(`https://${host}/media/abc/giphy.gif`)
    }
    expect(normalizeGifUrl('https://MEDIA.GIPHY.COM/media/abc/200.webp')).toBe('https://media.giphy.com/media/abc/200.webp')
    expect(normalizeGifUrl('  https://c.tenor.com/x/y.mp4  ')).toBe('https://c.tenor.com/x/y.mp4')
  })

  it.each([
    'http://media.giphy.com/media/abc/giphy.gif',
    'https://evil.com/giphy.gif',
    'https://media.giphy.com.evil.com/a.gif',
    'https://xmedia.giphy.com/a.gif',
    'https://giphy.com/gifs/a.gif',
    'https://tenor.com/view/a.gif',
    'https://media.giphy.com/media/abc/giphy.svg',
    'https://media.giphy.com/media/abc/giphy',
    'https://media.giphy.com/media/a%20b/x.gif',
    'https://media.giphy.com/media/a"onerror=x/b.gif',
    'https://a:b@media.giphy.com/a.gif',
    'https://media.giphy.com:444/a.gif',
    'javascript:alert(1)',
    'not a url',
    '',
  ])('rejects %s', url => {
    expect(normalizeGifUrl(url)).toBeNull()
  })

  it('rejects non-strings and over-long links', () => {
    expect(normalizeGifUrl(undefined)).toBeNull()
    expect(normalizeGifUrl(42)).toBeNull()
    expect(normalizeGifUrl(`https://media.giphy.com/${'a'.repeat(300)}.gif`)).toBeNull()
  })

  it('isAllowedGifUrl only passes already-canonical URLs', () => {
    expect(isAllowedGifUrl('https://media.giphy.com/media/a/giphy.gif')).toBe(true)
    expect(isAllowedGifUrl('https://media.giphy.com/media/a/giphy.gif?x=1')).toBe(false)
  })

  it('knows video from image renditions', () => {
    expect(gifMediaKind('https://media.tenor.com/a/b.mp4')).toBe('video')
    expect(gifMediaKind('https://media.tenor.com/a/b.gif')).toBe('image')
  })
})

describe('pasted links', () => {
  it('turns GIPHY page and embed links into media URLs', () => {
    expect(gifUrlFromPastedLink('https://giphy.com/gifs/cat-funny-JIX9t2j0ZTN9S'))
      .toBe('https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif')
    expect(gifUrlFromPastedLink('https://giphy.com/embed/JIX9t2j0ZTN9S'))
      .toBe('https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif')
  })

  it('takes direct media links as they are and refuses the rest', () => {
    expect(gifUrlFromPastedLink('https://media.tenor.com/abc/x.gif')).toBe('https://media.tenor.com/abc/x.gif')
    expect(gifUrlFromPastedLink('https://tenor.com/view/funny-cat-gif-12345')).toBeNull()
    expect(gifUrlFromPastedLink('https://example.com/gifs/cat-abc12345')).toBeNull()
    expect(gifUrlFromPastedLink('https://giphy.com/gifs/<script>')).toBeNull()
  })
})

describe('protocol', () => {
  it('re-validates gif_event on the client and drops anything off the allowlist', () => {
    const good = { id: 'g1', playerId: 'p1', url: 'https://i.giphy.com/media/a/giphy.gif', sentAt: 1, width: 200, height: 150 }
    expect(parseS2C(JSON.stringify({ type: 'gif_event', event: good }))).toEqual({ type: 'gif_event', event: good })
    for (const url of ['https://evil.com/a.gif', 'https://media.giphy.com/a.gif?track=1', 42]) {
      expect(parseS2C(JSON.stringify({ type: 'gif_event', event: { ...good, url } }))).toBeNull()
    }
    expect(parseS2C(JSON.stringify({ type: 'gif_event', event: { ...good, playerId: '' } }))).toBeNull()
    expect(parseGifEvent({ ...good, width: 'x', height: -1 })).toEqual({ id: 'g1', playerId: 'p1', url: good.url, sentAt: 1 })
  })

  it('shape-checks table_gif (the room does the real validation)', () => {
    expect(parseC2S(JSON.stringify({ type: 'table_gif', url: 'https://media.giphy.com/a/b.gif', width: 100 })))
      .toEqual({ type: 'table_gif', url: 'https://media.giphy.com/a/b.gif', width: 100 })
    expect(parseC2S(JSON.stringify({ type: 'table_gif' }))).toBeNull()
    expect(parseC2S(JSON.stringify({ type: 'table_gif', url: {} }))).toBeNull()
  })
})

describe('display rules', () => {
  it('keeps the newest GIF per sender and drops expired ones', () => {
    const events = [
      { id: 'a', playerId: 'p1', receivedAt: 1_000 },
      { id: 'b', playerId: 'p1', receivedAt: 2_000 },
      { id: 'c', playerId: 'p2', receivedAt: 100 },
    ]
    const live = latestGifsBySender(events, 3_000)
    expect(live.get('p1')?.id).toBe('b')
    expect(live.has('p2')).toBe(true)
    expect(latestGifsBySender(events, 6_000).has('p2')).toBe(false)
    expect(latestGifsBySender(events, 7_000).size).toBe(0)
  })

  it('places a card above its seat, inside the viewport, off the board', () => {
    const viewport = { width: 1000, height: 800 }
    const size = { w: 180, h: 140 }
    const seat = { left: 400, top: 400, right: 600, bottom: 460 }
    const above = placeGifCard(seat, size, viewport, [])
    expect(above).toMatchObject({ side: 'above', x: 410, y: 250 })

    // A seat at the very top would push the card off screen: it moves beside or below.
    const topSeat = { left: 400, top: 10, right: 600, bottom: 70 }
    const fromTop = placeGifCard(topSeat, size, viewport, [])
    expect(fromTop.side).not.toBe('above')
    expect(fromTop.y).toBeGreaterThanOrEqual(8)

    // The board sits right above the seat: the card goes elsewhere.
    const board = { left: 300, top: 200, right: 700, bottom: 395 }
    const avoided = placeGifCard(seat, size, viewport, [board])
    expect(avoided.side).not.toBe('above')
    const box = { left: avoided.x, top: avoided.y, right: avoided.x + size.w, bottom: avoided.y + size.h }
    expect(box.right <= board.left || box.left >= board.right || box.bottom <= board.top || box.top >= board.bottom).toBe(true)

    // Near the right edge the card stays fully on screen.
    const edge = placeGifCard({ left: 950, top: 500, right: 1000, bottom: 540 }, size, viewport, [])
    expect(edge.x + size.w).toBeLessThanOrEqual(viewport.width - 8)
  })

  it('sizes cards from the GIF aspect within the max width', () => {
    expect(gifCardSize(180).w).toBe(180)
    expect(gifCardSize(110, 400, 200).h).toBe(Math.round(98 * 0.5) + 12)
    expect(gifCardSize(110, 100, 1000).h).toBeLessThanOrEqual(Math.round(98 * 1.25) + 12)
  })
})

describe('picker data', () => {
  it('uses a small rendition for the grid and downsized for the table', () => {
    const gif = pickerGifFromGiphy({
      id: 'abc',
      title: 'Cat',
      images: {
        fixed_height_small: { url: 'https://media3.giphy.com/media/v1.Y2lk/abc/100.gif?cid=x', width: '133', height: '100' },
        downsized: { url: 'https://media3.giphy.com/media/v1.Y2lk/abc/giphy-downsized.gif?cid=x', width: '480', height: '360' },
      },
    })
    expect(gif).toEqual({
      id: 'abc',
      title: 'Cat',
      previewUrl: 'https://media3.giphy.com/media/v1.Y2lk/abc/100.gif',
      url: 'https://media3.giphy.com/media/v1.Y2lk/abc/giphy-downsized.gif',
      width: 480,
      height: 360,
    })
    expect(pickerGifFromGiphy({ id: 'x', images: { downsized: { url: 'https://evil.com/a.gif' } } })).toBeNull()
  })

  it('stores up to the recent limit, newest first, deduped and validated', () => {
    const storage = memoryStorage({ 'poker-night:recent-gifs': JSON.stringify([{ url: 'https://evil.com/a.gif' }]) })
    expect(readRecentGifs(storage)).toEqual([])
    for (let index = 0; index < MAX_RECENT_GIFS + 3; index += 1) {
      rememberRecentGif({ url: `https://media.giphy.com/media/g${index}/giphy.gif` }, storage)
    }
    rememberRecentGif({ url: 'https://media.giphy.com/media/g5/giphy.gif' }, storage)
    const recent = readRecentGifs(storage)
    expect(recent).toHaveLength(MAX_RECENT_GIFS)
    expect(recent[0]!.url).toBe('https://media.giphy.com/media/g5/giphy.gif')
    expect(new Set(recent.map(item => item.url)).size).toBe(recent.length)
  })

  it('Show GIFs defaults on', () => {
    expect(readShowGifs(memoryStorage())).toBe(true)
    expect(readShowGifs(memoryStorage({ 'poker-night:show-gifs': 'false' }))).toBe(false)
    expect(readShowGifs(null)).toBe(true)
  })
})
