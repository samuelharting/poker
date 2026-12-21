'use client'

/** The GIF picker in the Table talk dock. Its own chunk: fetched when GIF is first pressed. */

import { useCallback, useEffect, useState } from 'react'
import {
  gifUrlFromPastedLink,
  normalizeGifDimension,
  normalizeGifUrl,
  readRecentGifs,
  rememberRecentGif,
  type RecentGif,
} from '@/lib/tableGifs'
import { GifMedia, hasDom } from './TableGifs'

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
