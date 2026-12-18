'use client'

/**
 * Table GIFs (see lib/tableGifs.ts): the picker in the Table talk dock, the
 * "Show GIFs" preference, and the layer that pops each GIF above its sender.
 *
 * Placement reuses what is already on screen instead of projecting anything
 * again: in the desktop 3D room every opponent's nameplate is moved each frame
 * by the room's own head-anchor projection (projectSeatOverlays), so the card
 * follows that plate's box; on the 2D tables it follows the seat box. Each
 * card tries above / beside / below its anchor and takes the spot that stays
 * on screen and off the board, the hero's cards and the action buttons.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  GIF_DISPLAY_MS,
  SHOW_GIFS_CHANGE_EVENT,
  SHOW_GIFS_STORAGE_KEY,
  gifMediaKind,
  gifUrlFromPastedLink,
  latestGifsBySender,
  normalizeGifDimension,
  normalizeGifUrl,
  readRecentGifs,
  readShowGifs,
  rememberRecentGif,
  writeShowGifs,
  type RecentGif,
} from '@/lib/tableGifs'

export interface TableGifEvent {
  id: string
  playerId: string
  url: string
  width?: number
  height?: number
  receivedAt: number
}

// ---------------------------------------------------------------------------
// Preference

/** True only in a real browser (not node tests or the SSR pass). */
function hasDom(): boolean {
  return typeof window !== 'undefined'
    && typeof document !== 'undefined'
    && typeof window.addEventListener === 'function'
    && Boolean(document.body)
}

/** "Show GIFs" (default on). Off renders no GIF at all, so nothing is fetched. */
export function useShowGifs(): [boolean, (show: boolean) => void] {
  const [show, setShow] = useState(true)
  useEffect(() => {
    // Node / SSR test renders have no window: keep the default (on).
    if (!hasDom()) return
    setShow(readShowGifs())
    const onChange = (event: Event) => setShow((event as CustomEvent<boolean>).detail !== false)
    const onStorage = (event: StorageEvent) => {
      if (event.key === SHOW_GIFS_STORAGE_KEY) setShow(readShowGifs())
    }
    window.addEventListener(SHOW_GIFS_CHANGE_EVENT, onChange)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(SHOW_GIFS_CHANGE_EVENT, onChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  const update = useCallback((next: boolean) => {
    setShow(next)
    writeShowGifs(next)
  }, [])
  return [show, update]
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (!hasDom() || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(query.matches)
    sync()
    query.addEventListener?.('change', sync)
    return () => query.removeEventListener?.('change', sync)
  }, [])
  return reduced
}

// ---------------------------------------------------------------------------
// Placement (pure, tested)

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

export type GifSide = 'above' | 'right' | 'left' | 'below'

const EDGE_MARGIN = 8
const ANCHOR_GAP = 10

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return w > 0 && h > 0 ? w * h : 0
}

/**
 * Where a w x h card goes for an anchor box: the first side (above, then the
 * side facing the screen centre, the other side, below) that fits without
 * covering an avoid zone, else the side that covers the least. Always clamped
 * inside the viewport.
 */
export function placeGifCard(
  anchor: Rect,
  size: { w: number; h: number },
  viewport: { width: number; height: number },
  avoid: readonly Rect[],
  preferred: GifSide = 'above'
): { x: number; y: number; side: GifSide } {
  const cx = (anchor.left + anchor.right) / 2
  const cy = (anchor.top + anchor.bottom) / 2
  const inward: GifSide = cx < viewport.width / 2 ? 'right' : 'left'
  const order: GifSide[] = [preferred, 'above', inward, inward === 'right' ? 'left' : 'right', 'below']
  const sides = order.filter((side, index) => order.indexOf(side) === index)
  const clampX = (x: number) => Math.min(Math.max(x, EDGE_MARGIN), Math.max(EDGE_MARGIN, viewport.width - size.w - EDGE_MARGIN))
  const clampY = (y: number) => Math.min(Math.max(y, EDGE_MARGIN), Math.max(EDGE_MARGIN, viewport.height - size.h - EDGE_MARGIN))
  let best: { x: number; y: number; side: GifSide; score: number } | null = null
  sides.forEach((side, rank) => {
    const rawX = side === 'above' || side === 'below'
      ? cx - size.w / 2
      : side === 'right' ? anchor.right + ANCHOR_GAP : anchor.left - ANCHOR_GAP - size.w
    const rawY = side === 'above'
      ? anchor.top - ANCHOR_GAP - size.h
      : side === 'below' ? anchor.bottom + ANCHOR_GAP : cy - size.h / 2
    const x = clampX(rawX)
    const y = clampY(rawY)
    const box = { left: x, top: y, right: x + size.w, bottom: y + size.h }
    const covered = avoid.reduce((sum, zone) => sum + overlapArea(box, zone), 0)
    // Clamping that drags the card onto its own seat is the next worst thing.
    const onAnchor = overlapArea(box, anchor) * 0.5
    const drift = Math.abs(x - rawX) + Math.abs(y - rawY)
    const score = covered * 4 + onAnchor + drift * 2 + rank * 40
    if (!best || score < best.score) best = { x, y, side, score }
  })
  const chosen = best ?? { x: clampX(cx - size.w / 2), y: clampY(anchor.top - size.h), side: 'above' as GifSide }
  return { x: chosen.x, y: chosen.y, side: chosen.side }
}

/** Card size for a GIF: fixed max width, height from its aspect when known. */
export function gifCardSize(maxWidth: number, width?: number, height?: number): { w: number; h: number } {
  const pad = 12
  const mediaW = maxWidth - pad
  const aspect = width && height ? height / width : 0.75
  const mediaH = Math.round(Math.min(Math.max(mediaW * aspect, mediaW * 0.4), mediaW * 1.25))
  return { w: maxWidth, h: mediaH + pad }
}

// ---------------------------------------------------------------------------
// Layer

const AVOID_SELECTORS = [
  '.community-cards',
  '.own-hand-area',
  '.betting-tray',
  '.mobile-betting-panel',
  '.pre-action-dock',
  '.check-fold-pre-action-dock',
  '.social-dock-panel',
  '.social-dock-toggle',
  '.drink-controls',
  '.hand-odds-dock',
  '.spectator-watch-bar',
  // Other players' nameplates / seat boxes (never hide who is who).
  '.desktop-3d-stage .cinematic-seat-panel',
  '.mobile-edge-seat-position',
  // Top bars: the desktop corner dock and the 2D toolbar.
  '.room-hud-main',
  '.hud-dock',
  '.pn-toolbar',
]

function toRect(rect: DOMRect): Rect | null {
  return rect.width > 0 && rect.height > 0
    ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    : null
}

function collectAvoidRects(is3d: boolean, width: number, height: number): Rect[] {
  const zones: Rect[] = []
  for (const selector of AVOID_SELECTORS) {
    document.querySelectorAll(selector).forEach(element => {
      const rect = toRect(element.getBoundingClientRect())
      if (rect) zones.push(rect)
    })
  }
  if (is3d) {
    // The 3D board and the hero's hands are drawn in the canvas: keep the
    // centre of the felt (around the pot readout, which sits just in front of
    // the board) and the bottom-centre hands area clear.
    const pot = document.querySelector('.table-surface .pot-display')
    const potRect = pot ? toRect(pot.getBoundingClientRect()) : null
    const boardX = potRect ? (potRect.left + potRect.right) / 2 : width / 2
    const boardY = potRect ? potRect.top : height * 0.55
    const halfW = Math.min(width * 0.2, 320)
    zones.push({ left: boardX - halfW, top: boardY - height * 0.2, right: boardX + halfW, bottom: boardY + 24 })
    zones.push({ left: width * 0.28, top: height * 0.66, right: width * 0.72, bottom: height })
  }
  return zones
}

/**
 * First person (3D): you have no plate, so your own GIF sits by the Table
 * talk button, or beside the open chat panel (never on top of either).
 */
function findHero3dAnchor(): { rect: Rect; preferred: GifSide } | null {
  const panel = document.querySelector('.social-dock-panel')
  const panelRect = panel ? toRect(panel.getBoundingClientRect()) : null
  if (panelRect) return { rect: panelRect, preferred: 'right' }
  const toggle = document.querySelector('.social-dock-toggle')
  const toggleRect = toggle ? toRect(toggle.getBoundingClientRect()) : null
  return toggleRect ? { rect: toggleRect, preferred: 'above' } : null
}

function findAnchor(playerId: string, isHero: boolean, is3d: boolean): Rect | null {
  const id = CSS.escape(playerId)
  if (is3d) {
    if (isHero) return findHero3dAnchor()?.rect ?? null
    const panel = document.querySelector(`.desktop-3d-stage [data-seat-player="${id}"] .cinematic-seat-panel`)
    const panelRect = panel ? toRect(panel.getBoundingClientRect()) : null
    if (panelRect) return panelRect
    const plate = document.querySelector(`.desktop-3d-stage [data-seat-player="${id}"]`)
    return plate ? toRect(plate.getBoundingClientRect()) : null
  }
  const seat = document.querySelector(`[data-gif-anchor="${id}"]`)
  if (!seat) return null
  // Your own lane also holds your hole cards: anchor on the seat box beside them.
  const heroSeat = seat.querySelector('.mobile-hero-seat')
  const heroRect = heroSeat ? toRect(heroSeat.getBoundingClientRect()) : null
  return heroRect ?? toRect(seat.getBoundingClientRect())
}

interface Placement {
  x: number
  y: number
  side: GifSide
}

export function GifPopLayer({
  events,
  seatedIds,
  yourId,
  is3d,
  compact,
}: {
  events: readonly TableGifEvent[]
  /** Only GIFs from players currently at the table are shown. */
  seatedIds: ReadonlySet<string>
  yourId: string
  is3d: boolean
  /** Phones / 2D: smaller cards. */
  compact: boolean
}) {
  const [showGifs] = useShowGifs()
  const reducedMotion = usePrefersReducedMotion()
  const [now, setNow] = useState(() => Date.now())
  const [mounted, setMounted] = useState(false)
  // The portal needs document.body: never mount it in a node / SSR render.
  useEffect(() => setMounted(hasDom()), [])

  const live = useMemo(() => {
    if (!showGifs) return []
    return Array.from(latestGifsBySender(events, now).values()).filter(event => seatedIds.has(event.playerId))
  }, [events, now, seatedIds, showGifs])

  // Tick while anything is up (dismiss + pop-out timing).
  useEffect(() => {
    const newest = events.reduce((latest, event) => Math.max(latest, event.receivedAt), 0)
    if (!hasDom() || !showGifs || Date.now() - newest > GIF_DISPLAY_MS) return
    setNow(Date.now())
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNow(current)
      // Everything has expired: stop ticking until the next GIF arrives.
      if (current - newest > GIF_DISPLAY_MS) window.clearInterval(timer)
    }, 250)
    return () => window.clearInterval(timer)
  }, [events, showGifs])

  const maxWidth = compact ? 110 : 180
  const cardsRef = useRef(new Map<string, HTMLDivElement>())
  const [placements, setPlacements] = useState<Record<string, Placement>>({})
  const liveKey = live.map(event => event.id).join(',')

  // Follow the anchors while GIFs are up: read every box first, then write.
  useLayoutEffect(() => {
    if (live.length === 0 || !hasDom()) return
    let frame = 0
    let lastAvoidAt = -Infinity
    let avoid: Rect[] = []
    const update = (time: number) => {
      const width = window.innerWidth
      const height = window.innerHeight
      if (time - lastAvoidAt > 300) {
        avoid = collectAvoidRects(is3d, width, height)
        lastAvoidAt = time
      }
      const next: Record<string, Placement> = {}
      for (const event of live) {
        const isHero = event.playerId === yourId
        const anchor = findAnchor(event.playerId, isHero, is3d)
        if (!anchor) continue
        const size = gifCardSize(maxWidth, event.width, event.height)
        const preferred = is3d && isHero ? findHero3dAnchor()?.preferred ?? 'above' : 'above'
        next[event.id] = placeGifCard(anchor, size, { width, height }, avoid, preferred)
      }
      for (const [id, placement] of Object.entries(next)) {
        const element = cardsRef.current.get(id)
        if (element) {
          element.style.transform = `translate3d(${Math.round(placement.x)}px, ${Math.round(placement.y)}px, 0)`
          element.dataset.side = placement.side
          element.dataset.placed = 'true'
        }
      }
      setPlacements(previous => {
        const changed = Object.keys(next).length !== Object.keys(previous).length
          || Object.entries(next).some(([id, placement]) => previous[id]?.side !== placement.side
            // 3D positions are written straight to the DOM every frame; 2D ones go through state.
            || (!is3d && (Math.round(previous[id]!.x) !== Math.round(placement.x) || Math.round(previous[id]!.y) !== Math.round(placement.y))))
        return changed ? next : previous
      })
      // 3D plates follow the camera every frame; 2D seats only move when the
      // layout does (tray opens, board deals), so a slow re-check is enough.
      if (is3d) frame = window.requestAnimationFrame(update)
    }
    update(performance.now())
    const slowTimer = is3d ? 0 : window.setInterval(() => update(performance.now()), 300)
    const onResize = () => update(performance.now())
    window.addEventListener('resize', onResize)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearInterval(slowTimer)
      window.removeEventListener('resize', onResize)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveKey, is3d, yourId, maxWidth, mounted])

  if (!mounted || live.length === 0) return null

  return createPortal(
    <div className="table-gif-layer" data-reduced-motion={reducedMotion ? 'true' : 'false'} aria-hidden="true">
      {live.map(event => {
        const size = gifCardSize(maxWidth, event.width, event.height)
        const leaving = now - event.receivedAt > GIF_DISPLAY_MS - 260
        const placement = placements[event.id]
        return (
          <div
            key={event.id}
            ref={element => {
              if (element) cardsRef.current.set(event.id, element)
              else cardsRef.current.delete(event.id)
            }}
            className="table-gif-card"
            data-side={placement?.side ?? 'above'}
            data-placed={placement ? 'true' : 'false'}
            style={{
              width: size.w,
              height: size.h,
              ...(placement && !is3d ? { transform: `translate3d(${Math.round(placement.x)}px, ${Math.round(placement.y)}px, 0)` } : {}),
            } as CSSProperties}
          >
            <div className={`table-gif-card-inner ${leaving ? 'is-leaving' : ''}`}>
              <GifMedia url={event.url} />
              <span className="table-gif-tail" />
            </div>
          </div>
        )
      })}
    </div>,
    document.body
  )
}

/** Renders only re-validated media URLs; never anything else. */
function GifMedia({ url, alt = '' }: { url: string; alt?: string }) {
  const clean = normalizeGifUrl(url)
  if (!clean) return null
  return gifMediaKind(clean) === 'video' ? (
    <video
      className="table-gif-media"
      src={clean}
      muted
      loop
      autoPlay
      playsInline
      preload="auto"
      disablePictureInPicture
      disableRemotePlayback
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="table-gif-media"
      src={clean}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      draggable={false}
    />
  )
}

// ---------------------------------------------------------------------------
// Picker

const GIPHY_KEY = process.env.NEXT_PUBLIC_GIPHY_KEY ?? ''
const GIPHY_LIMIT = 24

interface PickerGif {
  id: string
  previewUrl: string
  url: string
  width?: number
  height?: number
  title: string
}

interface GiphyRendition {
  url?: string
  width?: string
  height?: string
}

interface GiphyGif {
  id?: string
  title?: string
  images?: Record<string, GiphyRendition | undefined>
}

/** Small fixed-height rendition for the grid, downsized for the table. */
export function pickerGifFromGiphy(gif: GiphyGif): PickerGif | null {
  const images = gif.images ?? {}
  const preview = normalizeGifUrl(images.fixed_height_small?.url ?? images.fixed_width_small?.url ?? images.preview_gif?.url)
  const display = images.downsized?.url ? images.downsized : images.fixed_height
  const url = normalizeGifUrl(display?.url)
  if (!preview || !url || typeof gif.id !== 'string') return null
  return {
    id: gif.id,
    previewUrl: preview,
    url,
    width: normalizeGifDimension(Number(display?.width)),
    height: normalizeGifDimension(Number(display?.height)),
    title: typeof gif.title === 'string' ? gif.title.slice(0, 80) : 'GIF',
  }
}

async function fetchGiphy(query: string, signal: AbortSignal): Promise<PickerGif[]> {
  const params = new URLSearchParams({
    api_key: GIPHY_KEY,
    limit: String(GIPHY_LIMIT),
    rating: 'pg-13',
    bundle: 'messaging_non_clips',
  })
  const endpoint = query ? 'search' : 'trending'
  if (query) params.set('q', query.slice(0, 50))
  const response = await fetch(`https://api.giphy.com/v1/gifs/${endpoint}?${params.toString()}`, {
    signal,
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) throw new Error(`GIPHY ${response.status}`)
  const body = (await response.json()) as { data?: GiphyGif[] }
  return (body.data ?? []).map(pickerGifFromGiphy).filter((gif): gif is PickerGif => gif !== null)
}

export function GifPicker({
  isConnected,
  onSend,
  onClose,
}: {
  isConnected: boolean
  /** Returns false when the link was refused before sending. */
  onSend: (url: string, width?: number, height?: number) => boolean
  onClose: () => void
}) {
  const [recent, setRecent] = useState<RecentGif[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PickerGif[]>([])
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const [pasted, setPasted] = useState('')
  const [pasteError, setPasteError] = useState('')
  const hasKey = GIPHY_KEY.length > 0

  useEffect(() => setRecent(readRecentGifs()), [])

  useEffect(() => {
    if (!hasKey || !hasDom()) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setStatus('loading')
      fetchGiphy(query.trim(), controller.signal)
        .then(list => {
          setResults(list)
          setStatus('idle')
        })
        .catch(() => {
          if (!controller.signal.aborted) setStatus('error')
        })
    }, query ? 350 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [hasKey, query])

  const send = useCallback((gif: RecentGif) => {
    if (!isConnected) return
    if (onSend(gif.url, gif.width, gif.height)) {
      setRecent(rememberRecentGif(gif))
      onClose()
    }
  }, [isConnected, onClose, onSend])

  const submitPasted = () => {
    const url = gifUrlFromPastedLink(pasted)
    if (!url) {
      setPasteError(/tenor\.com\/view\//i.test(pasted)
        ? 'Tenor page links can’t be used: right-click the GIF and copy its image address.'
        : 'Paste a GIPHY or Tenor GIF link.')
      return
    }
    setPasteError('')
    setPasted('')
    send({ url })
  }

  return (
    <div className="gif-picker" role="dialog" aria-label="Send a GIF">
      {hasKey ? (
        <input
          type="search"
          className="gif-picker-search"
          value={query}
          maxLength={50}
          placeholder="Search GIPHY"
          onChange={event => setQuery(event.target.value)}
          aria-label="Search GIFs"
        />
      ) : (
        <div className="gif-picker-paste">
          <input
            type="url"
            value={pasted}
            placeholder="Paste a GIPHY or Tenor GIF link"
            onChange={event => {
              setPasted(event.target.value)
              setPasteError('')
            }}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submitPasted()
              }
            }}
            aria-label="GIF link"
          />
          <button type="button" disabled={!isConnected || !pasted.trim()} onClick={submitPasted}>
            Send
          </button>
          {pasteError && <p className="gif-picker-error" role="alert">{pasteError}</p>}
        </div>
      )}

      {recent.length > 0 && (
        <div className="gif-picker-section">
          <span className="gif-picker-label">Recent</span>
          <div className="gif-picker-grid is-recent">
            {recent.map(gif => (
              <GifPickerTile key={gif.url} previewUrl={gif.previewUrl ?? gif.url} title="Recent GIF" disabled={!isConnected} onPick={() => send(gif)} />
            ))}
          </div>
        </div>
      )}

      {hasKey && (
        <div className="gif-picker-section">
          <span className="gif-picker-label">{query.trim() ? 'Results' : 'Trending'}</span>
          {status === 'error' ? (
            <p className="gif-picker-note">GIPHY didn&rsquo;t answer. Try again in a moment.</p>
          ) : results.length === 0 && status === 'loading' ? (
            <p className="gif-picker-note">Loading&hellip;</p>
          ) : results.length === 0 ? (
            <p className="gif-picker-note">No GIFs found.</p>
          ) : (
            <div className="gif-picker-grid">
              {results.map(gif => (
                <GifPickerTile
                  key={gif.id}
                  previewUrl={gif.previewUrl}
                  title={gif.title}
                  disabled={!isConnected}
                  onPick={() => send({ url: gif.url, previewUrl: gif.previewUrl, width: gif.width, height: gif.height })}
                />
              ))}
            </div>
          )}
          <span className="gif-picker-attribution">Powered by GIPHY</span>
        </div>
      )}
    </div>
  )
}

function GifPickerTile({
  previewUrl,
  title,
  disabled,
  onPick,
}: {
  previewUrl: string
  title: string
  disabled: boolean
  onPick: () => void
}) {
  return (
    <button type="button" className="gif-picker-tile" disabled={disabled} onClick={onPick} aria-label={`Send ${title || 'GIF'}`}>
      <GifMedia url={previewUrl} alt="" />
    </button>
  )
}
