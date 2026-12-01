/**
 * Table GIFs: a player sends a GIF that pops up above their own seat for a few
 * seconds. Only links to GIPHY / Tenor media hosts are ever accepted, sent on
 * or rendered: every other client loads the URL, so an arbitrary link would
 * leak their IP to (and let anyone track them from) any server. The room
 * rebuilds the URL from its parsed parts (no query, no fragment, no
 * credentials) and clients check it again before drawing it.
 *
 * Pure module shared by the room server, the socket hook, the UI and tests.
 */

/** Exact media hostnames (no wildcard matching). */
export const GIF_HOST_ALLOWLIST: readonly string[] = [
  'media.giphy.com',
  'media0.giphy.com',
  'media1.giphy.com',
  'media2.giphy.com',
  'media3.giphy.com',
  'media4.giphy.com',
  'i.giphy.com',
  'media.tenor.com',
  'media1.tenor.com',
  'c.tenor.com',
]

export const GIF_MAX_URL_LENGTH = 300
/** One GIF per sender every this many milliseconds (server-enforced). */
export const GIF_COOLDOWN_MS = 4_000
/** How long a GIF stays up above its sender. */
export const GIF_DISPLAY_MS = 5_000
/** Events older than this (since this client received them) are never shown. */
export const GIF_STALE_MS = 6_000
/** Width/height hints outside 1..this are dropped. */
const GIF_MAX_DIMENSION = 4_000

const GIF_PATH_RE = /^\/[A-Za-z0-9._~\-/]+\.(gif|webp|mp4)$/

export type GifMediaKind = 'image' | 'video'

export interface GifEvent {
  id: string
  playerId: string
  url: string
  sentAt: number
  width?: number
  height?: number
}

/**
 * Returns the canonical https URL (host + path only) when `raw` is a GIPHY or
 * Tenor media link ending in .gif / .webp / .mp4, otherwise null.
 */
export function normalizeGifUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > GIF_MAX_URL_LENGTH) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password || parsed.port) return null
  const host = parsed.hostname.toLowerCase()
  if (!GIF_HOST_ALLOWLIST.includes(host)) return null
  const path = parsed.pathname
  if (!GIF_PATH_RE.test(path) || path.includes('..') || path.includes('//')) return null
  const canonical = `https://${host}${path}`
  return canonical.length <= GIF_MAX_URL_LENGTH ? canonical : null
}

export function isAllowedGifUrl(raw: unknown): raw is string {
  return typeof raw === 'string' && normalizeGifUrl(raw) === raw
}

export function gifMediaKind(url: string): GifMediaKind {
  return url.toLowerCase().endsWith('.mp4') ? 'video' : 'image'
}

/** Optional size hint: a whole number of pixels, or undefined. */
export function normalizeGifDimension(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  const value = Math.round(raw)
  return value >= 1 && value <= GIF_MAX_DIMENSION ? value : undefined
}

/**
 * Turns what a player pasted into a media URL, or null. Accepts direct media
 * links (GIPHY or Tenor) and GIPHY page links (giphy.com/gifs/<slug>-<id>,
 * giphy.com/embed/<id>, giphy.com/clips is not supported). Tenor page links
 * (tenor.com/view/...) cannot be turned into a media URL without a network
 * call, so those need the GIF's own address ("Copy image address").
 */
export function gifUrlFromPastedLink(raw: string): string | null {
  const direct = normalizeGifUrl(raw)
  if (direct) return direct
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  const host = parsed.hostname.toLowerCase()
  if (host !== 'giphy.com' && host !== 'www.giphy.com') return null
  const parts = parsed.pathname.split('/').filter(Boolean)
  let id = ''
  if ((parts[0] === 'gifs' || parts[0] === 'stickers') && parts[1]) {
    id = parts[1].split('-').pop() ?? ''
  } else if (parts[0] === 'embed' && parts[1]) {
    id = parts[1]
  }
  if (!/^[A-Za-z0-9]{5,40}$/.test(id)) return null
  return normalizeGifUrl(`https://media.giphy.com/media/${id}/giphy.gif`)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** Client-side re-check of a broadcast GIF event. Returns a clean copy or null. */
export function parseGifEvent(raw: unknown): GifEvent | null {
  if (!isObject(raw)) return null
  const { id, playerId, url, sentAt } = raw
  if (typeof id !== 'string' || !id || id.length > 64) return null
  if (typeof playerId !== 'string' || !playerId.trim() || playerId.length > 64) return null
  if (typeof sentAt !== 'number' || !Number.isFinite(sentAt)) return null
  if (!isAllowedGifUrl(url)) return null
  const width = normalizeGifDimension(raw.width)
  const height = normalizeGifDimension(raw.height)
  return {
    id,
    playerId,
    url,
    sentAt,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
  }
}

/** Only the newest GIF per sender, received within the stale window. */
export function latestGifsBySender<T extends { playerId: string; receivedAt: number }>(
  events: readonly T[],
  now: number,
  windowMs = GIF_DISPLAY_MS
): Map<string, T> {
  const latest = new Map<string, T>()
  for (const event of events) {
    if (now - event.receivedAt >= windowMs || now - event.receivedAt < -1_000) continue
    const current = latest.get(event.playerId)
    if (!current || event.receivedAt >= current.receivedAt) latest.set(event.playerId, event)
  }
  return latest
}

// ---------------------------------------------------------------------------
// Local preferences (this browser only).

export const SHOW_GIFS_STORAGE_KEY = 'poker-night:show-gifs'
export const RECENT_GIFS_STORAGE_KEY = 'poker-night:recent-gifs'
export const MAX_RECENT_GIFS = 8
export const SHOW_GIFS_CHANGE_EVENT = 'poker-night:show-gifs-change'

export interface RecentGif {
  url: string
  previewUrl?: string
  width?: number
  height?: number
}

function browserStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function readShowGifs(storage: Pick<Storage, 'getItem'> | null = browserStorage()): boolean {
  try {
    return storage?.getItem(SHOW_GIFS_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
}

export function writeShowGifs(show: boolean, storage: Pick<Storage, 'setItem'> | null = browserStorage()): void {
  try {
    storage?.setItem(SHOW_GIFS_STORAGE_KEY, show ? 'true' : 'false')
  } catch {
    // Storage blocked: the choice still applies for this page.
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof CustomEvent === 'function'
  ) {
    window.dispatchEvent(new CustomEvent(SHOW_GIFS_CHANGE_EVENT, { detail: show }))
  }
}

export function readRecentGifs(storage: Pick<Storage, 'getItem'> | null = browserStorage()): RecentGif[] {
  try {
    const parsed = JSON.parse(storage?.getItem(RECENT_GIFS_STORAGE_KEY) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return []
    const out: RecentGif[] = []
    for (const entry of parsed) {
      if (!isObject(entry)) continue
      const url = normalizeGifUrl(entry.url)
      if (!url || out.some(item => item.url === url)) continue
      const previewUrl = normalizeGifUrl(entry.previewUrl) ?? undefined
      out.push({
        url,
        ...(previewUrl ? { previewUrl } : {}),
        ...(normalizeGifDimension(entry.width) ? { width: normalizeGifDimension(entry.width) } : {}),
        ...(normalizeGifDimension(entry.height) ? { height: normalizeGifDimension(entry.height) } : {}),
      })
      if (out.length >= MAX_RECENT_GIFS) break
    }
    return out
  } catch {
    return []
  }
}

export function rememberRecentGif(
  gif: RecentGif,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = browserStorage()
): RecentGif[] {
  const url = normalizeGifUrl(gif.url)
  if (!url) return readRecentGifs(storage)
  const next = [{ ...gif, url }, ...readRecentGifs(storage).filter(item => item.url !== url)].slice(0, MAX_RECENT_GIFS)
  try {
    storage?.setItem(RECENT_GIFS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Storage blocked: recents just are not remembered.
  }
  return next
}
