'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { preload } from 'react-dom'
import { preloadRoomFirstFrameAssets } from '@/lib/roomAssets'
import { TABLE_ROOM_CODE } from '@/lib/roomCode'
import { loadStoredPlayerProfile, saveStoredPlayerProfile, validatePlayerProfile } from '@/lib/profile'
import { fetchTableStatus, requestSeat, seatStates, type TableStatus } from '@/lib/tableStatus'
import { boardFromPublicStatus, publishRoomLeaderboard } from '@/lib/poker/leaderboardBoard'
import './landing-d.css'

/** The live room. Its chunk is only fetched once the page has painted (see the arming effect). */
const LandingScene = dynamic(() => import('./scene/LandingScene'), { ssr: false, loading: () => null })

const ROOM_PATH = `/room/${TABLE_ROOM_CODE}`
const MAX_SEATS = 8
/** If the scene has not said it is ready by now, check whether it failed. */
const READY_CHECK_MS = 9000
/** The status read is one HTTP call; after this long with no answer, say so. */
const STATUS_GIVE_UP_MS = 6000
/** The "Pick a chair" hint fades in this long after the room shows. */
const HINT_DELAY_MS = 900

type SceneState = 'still' | 'waiting' | 'loading' | 'ready'
/** `undefined`: still asking. `null`: the game server did not answer. */
type StatusRead = TableStatus | null | undefined

/**
 * Small machines or data saver: keep the drawn room. No WebGL probe here: a
 * throwaway context costs most of a second on some GPUs, and the scene itself
 * reports a failed start (data-scene-failed), which falls back to the drawn room.
 */
function isWeakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  if (nav.connection?.saveData) return true
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4) return true
  if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 2) return true
  return false
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return reduced
}

/**
 * The table status, read over HTTP (never a socket, so it never counts as a
 * person). Starts from the server's read when the page has one, then checks
 * again in the browser. A failed read says so at once; a hung one after a
 * few seconds.
 */
function useTableRead(initial: StatusRead): StatusRead {
  const [status, setStatus] = useState<StatusRead>(initial ?? undefined)

  useEffect(() => {
    const controller = new AbortController()
    const giveUp = window.setTimeout(() => {
      setStatus(current => (current === undefined ? null : current))
    }, STATUS_GIVE_UP_MS)
    void fetchTableStatus(controller.signal).then(next => {
      if (controller.signal.aborted) return
      window.clearTimeout(giveUp)
      // Keep a good server read if the browser's own read fails.
      setStatus(current => next ?? (current === undefined ? null : current))
    })
    return () => {
      controller.abort()
      window.clearTimeout(giveUp)
    }
  }, [])

  return status
}

/** The name saved on this device (same profile the room uses), read after mount. */
function useSavedName() {
  const [ready, setReady] = useState(false)
  const [savedName, setSavedName] = useState('')
  const [draft, setDraft] = useState('')
  useEffect(() => {
    const stored = loadStoredPlayerProfile()
    let tabName = ''
    try { tabName = sessionStorage.getItem('poker_nickname') ?? '' } catch { /* blocked storage */ }
    setSavedName(stored?.nickname ?? '')
    setDraft(stored?.nickname ?? tabName)
    setReady(true)
  }, [])
  return { ready, savedName, draft }
}

/** Checks and saves the name. Returns the error, or '' when it was saved. */
function saveName(nickname: string): string {
  const stored = loadStoredPlayerProfile()
  const result = validatePlayerProfile({ ...(stored ?? { email: '', venmoUsername: '' }), nickname })
  if (!result.ok) return result.error
  saveStoredPlayerProfile(result.profile)
  try { sessionStorage.setItem('poker_nickname', result.profile.nickname) } catch { /* blocked storage */ }
  return ''
}

/**
 * The landing page: only the live back room (its neon sign is the title).
 * Click an open chair to sit there. With a saved name you go straight in;
 * without one a small name prompt opens first. Keyboard and screen reader
 * users get the same chairs as buttons. When the 3D is off or fails, or no
 * chair can be picked (table full, server unknown), a small centered card
 * takes any seat, so nobody is stuck.
 */
export default function LandingD({ initialStatus }: { initialStatus?: TableStatus | null }) {
  // Into the server-rendered <head>: the poster paints at once, and the table's
  // model and shadow maps download alongside the 3D chunk instead of after it.
  preload('/landing/home-poster-sm.webp', {
    as: 'image',
    fetchPriority: 'high',
    imageSrcSet: '/landing/home-poster-sm.webp 1x, /landing/home-poster.webp 2x',
    media: '(min-aspect-ratio: 3.0001 / 4)',
  })
  preload('/landing/home-poster-tall.webp', { as: 'image', fetchPriority: 'high', media: '(max-aspect-ratio: 3 / 4)' })
  preloadRoomFirstFrameAssets()
  const router = useRouter()
  const tableRead = useTableRead(initialStatus)
  // The back-wall chalkboard's top five (hidden while the server sends none).
  const leaderboardRead = tableRead?.leaderboard
  useEffect(() => { publishRoomLeaderboard(boardFromPublicStatus(leaderboardRead)) }, [leaderboardRead])
  useEffect(() => () => publishRoomLeaderboard(null), [])
  const seats = seatStates(tableRead ?? null, MAX_SEATS)
  // Names over taken chairs. Spread in, so this compiles before and after the scene takes the prop.
  const sceneNames = { seatNames: tableRead?.seatNames }
  const openSeats = seats ? seats.flatMap((seat, index) => (seat === 'open' ? [index] : [])) : []
  const reducedMotion = usePrefersReducedMotion()
  const name = useSavedName()
  const sceneRef = useRef<HTMLDivElement>(null)

  const [sceneState, setSceneState] = useState<SceneState>('waiting')
  /** The chair waiting for a name; null when no prompt is open. */
  const [promptSeat, setPromptSeat] = useState<number | null>(null)
  const [hintShown, setHintShown] = useState(false)
  const [hintGone, setHintGone] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    router.prefetch(ROOM_PATH)
    const param = new URLSearchParams(window.location.search).get('scene')
    if (param === 'still' || (param !== '3d' && isWeakDevice())) {
      setSceneState('still')
      return
    }
    // Start the 3D right after first paint: this effect runs after hydration,
    // and one frame later the drawn room is on screen.
    const frame = window.requestAnimationFrame(() => {
      setSceneState(current => (current === 'waiting' ? 'loading' : current))
    })
    return () => window.cancelAnimationFrame(frame)
  }, [router])

  // The scene marks its host when three.js or WebGL fails: fall back to the drawn room.
  useEffect(() => {
    if (sceneState !== 'loading' && sceneState !== 'ready') return
    const host = sceneRef.current
    if (!host) return
    const failed = () => Boolean(host.querySelector('[data-scene-failed]'))
    const observer = new MutationObserver(() => {
      if (failed()) setSceneState('still')
    })
    observer.observe(host, { subtree: true, attributes: true, attributeFilter: ['data-scene-failed'] })
    if (failed()) setSceneState('still')
    return () => observer.disconnect()
  }, [sceneState])

  // Never wait forever: a slow scene that has drawn is shown; one with no canvas stays drawn.
  useEffect(() => {
    if (sceneState !== 'loading') return
    const timer = window.setTimeout(() => {
      const hasCanvas = Boolean(sceneRef.current?.querySelector('canvas'))
      setSceneState(s => (s === 'loading' ? (hasCanvas ? 'ready' : 'still') : s))
    }, READY_CHECK_MS)
    return () => window.clearTimeout(timer)
  }, [sceneState])

  // "Pick a chair" fades in once the room is up, and leaves for good at the first real hover or tap.
  useEffect(() => {
    if (sceneState !== 'ready' || hintGone) return
    const timer = window.setTimeout(() => setHintShown(true), HINT_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [hintGone, sceneState])

  useEffect(() => {
    if (!hintShown || hintGone) return
    let travelled = 0
    let last: { x: number; y: number } | null = null
    const onMove = (event: PointerEvent) => {
      // A real move over the room, not a cursor resting where the page opened.
      if (last) travelled += Math.abs(event.clientX - last.x) + Math.abs(event.clientY - last.y)
      last = { x: event.clientX, y: event.clientY }
      if (travelled > 160) setHintGone(true)
    }
    const onDown = () => setHintGone(true)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [hintGone, hintShown])

  const handleSceneReady = useCallback(() => {
    setSceneState(s => (s === 'loading' ? 'ready' : s))
  }, [])

  /** Save the name, remember the chair (if any) and go in. The room asks the server for that seat. */
  const sitDown = useCallback((seat: number | null, nickname: string): string => {
    if (busy) return ''
    const error = saveName(nickname)
    if (error) return error
    if (seat !== null) requestSeat(seat, TABLE_ROOM_CODE)
    setBusy(true)
    router.push(ROOM_PATH)
    return ''
  }, [busy, router])

  const pickSeat = useCallback((seat: number) => {
    setHintGone(true)
    // Always ask, prefilled with a saved name: one Enter for a returning
    // player, and the only place to change the name now that the page has no panel.
    setPromptSeat(seat)
  }, [])

  const closePrompt = useCallback(() => setPromptSeat(null), [])

  const showScene = sceneState === 'loading' || sceneState === 'ready'
  const live = sceneState === 'ready'
  const full = Boolean(seats && openSeats.length === 0)
  const canPickChairs = live && openSeats.length > 0
  // No chair can be picked in the room: offer one plain way in.
  const needsCard = name.ready && promptSeat === null && (
    sceneState === 'still' || (live && (tableRead === null || full))
  )

  return (
    <main className="ld" data-scene={sceneState}>
      <h1 className="ld-sr">Poker Night</h1>

      <div className="ld-stage" aria-hidden="true">
        {/* Drawn room (no photo): panelled wall, a pendant lamp and its light, the table edge. */}
        <div className="ld-poster" aria-hidden="true" />
        {showScene && (
          <div className="ld-scene" ref={sceneRef}>
            <LandingScene
              reducedMotion={reducedMotion}
              onReady={handleSceneReady}
              seats={seats ?? undefined}
              onSeatClick={seats && !busy && promptSeat === null ? pickSeat : undefined}
              {...sceneNames}
            />
          </div>
        )}
        <div className="ld-scrim" />
      </div>

      {/* Keyboard and screen readers: the open chairs as buttons, shown when one has focus. */}
      {canPickChairs && promptSeat === null && (
        <nav className="ld-chairs" aria-label="Open chairs" data-scene-ui>
          <p className="ld-chairs-title" aria-hidden="true">Pick a chair</p>
          <ul>
            {openSeats.map(seat => (
              <li key={seat}>
                <button type="button" onClick={() => pickSeat(seat)} disabled={busy}>
                  Seat {seat + 1}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {canPickChairs && promptSeat === null && !busy && (
        <p className="ld-hint" data-shown={hintShown && !hintGone ? 'true' : undefined} aria-hidden="true">
          Pick a chair
        </p>
      )}

      {promptSeat !== null && (
        <NamePrompt
          seat={promptSeat}
          initialName={name.draft}
          busy={busy}
          onSubmit={nickname => sitDown(promptSeat, nickname)}
          onCancel={closePrompt}
        />
      )}

      {needsCard && (
        <JoinCard
          savedName={name.savedName}
          initialName={name.draft}
          full={full}
          down={tableRead === null}
          busy={busy}
          onSubmit={nickname => sitDown(null, nickname)}
        />
      )}
    </main>
  )
}

/* ---- Name prompt after a chair click --------------------------------------- */

function NamePrompt({
  seat,
  initialName,
  busy,
  onSubmit,
  onCancel,
}: {
  seat: number
  initialName: string
  busy: boolean
  onSubmit: (nickname: string) => string
  onCancel: () => void
}) {
  const labelId = useId()
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initialName)
  const [error, setError] = useState('')

  useEffect(() => {
    // Keyboard users and touch users both land in the field; a saved name is selected, ready to keep or retype.
    inputRef.current?.focus()
    inputRef.current?.select()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="ld-prompt-layer" data-scene-ui onPointerDown={event => { if (event.target === event.currentTarget) onCancel() }}>
      <form
        className="ld-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        noValidate
        onSubmit={event => {
          event.preventDefault()
          const next = onSubmit(value)
          if (next) {
            setError(next)
            inputRef.current?.focus()
          }
        }}
      >
        <p className="ld-prompt-seat" aria-hidden="true">Seat {seat + 1}</p>
        <label className="ld-prompt-label" htmlFor={inputId} id={labelId}>
          {initialName ? 'Sit down as' : 'Your name'}
        </label>
        <NameRow
          inputRef={inputRef}
          id={inputId}
          value={value}
          error={error}
          errorId={errorId}
          busy={busy}
          goLabel={`Sit in seat ${seat + 1}`}
          onChange={next => {
            setValue(next)
            if (error) setError('')
          }}
        />
        <p className="ld-prompt-error" aria-live="polite">
          {error ? <span id={errorId} className="entry-error" role="alert">{error}</span> : null}
        </p>
        <button type="button" className="ld-prompt-close" aria-label="Cancel" onClick={onCancel}>
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
            <path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </form>
    </div>
  )
}

/* ---- Fallback card: no chair to pick ---------------------------------------- */

function JoinCard({
  savedName,
  initialName,
  full,
  down,
  busy,
  onSubmit,
}: {
  savedName: string
  initialName: string
  full: boolean
  down: boolean
  busy: boolean
  onSubmit: (nickname: string) => string
}) {
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState(!savedName)
  const [value, setValue] = useState(initialName)
  const [error, setError] = useState('')
  const action = full ? 'Watch the game' : 'Take a seat'
  const note = full
    ? 'The table is full. Watch until a seat opens.'
    : down ? 'Could not check the table. You can still try.' : null

  return (
    <div className="ld-card-layer" data-scene-ui>
      <form
        className="ld-card"
        aria-label="Join the table"
        noValidate
        onSubmit={event => {
          event.preventDefault()
          const next = onSubmit(editing ? value : savedName)
          if (next) {
            setError(next)
            inputRef.current?.focus()
          }
        }}
      >
        {note && <p className="ld-card-note" role="status">{note}</p>}
        {editing ? (
          <>
            <label className="ld-prompt-label" htmlFor={inputId}>Your name</label>
            <NameRow
              inputRef={inputRef}
              id={inputId}
              value={value}
              error={error}
              errorId={errorId}
              busy={busy}
              goLabel=""
              onChange={next => {
                setValue(next)
                if (error) setError('')
              }}
            />
            <p className="ld-prompt-error" aria-live="polite">
              {error ? <span id={errorId} className="entry-error" role="alert">{error}</span> : null}
            </p>
            <button type="submit" className="ld-card-go" disabled={busy} aria-busy={busy || undefined}>
              {action}
            </button>
          </>
        ) : (
          <>
            <button type="submit" className="ld-card-go" disabled={busy} aria-busy={busy || undefined}>
              {action} as {savedName}
            </button>
            <button
              type="button"
              className="ld-link"
              onClick={() => {
                setEditing(true)
                window.requestAnimationFrame(() => {
                  inputRef.current?.focus()
                  inputRef.current?.select()
                })
              }}
            >
              Not {savedName}?
            </button>
          </>
        )}
      </form>
    </div>
  )
}

function NameRow({
  inputRef,
  id,
  value,
  error,
  errorId,
  busy,
  goLabel,
  onChange,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  id: string
  value: string
  error: string
  errorId: string
  busy: boolean
  /** Empty: no arrow (the fallback card has its own big button). */
  goLabel: string
  onChange: (value: string) => void
}) {
  return (
    <div className="ld-name-row">
      <input
        ref={inputRef}
        id={id}
        type="text"
        className="ld-input"
        placeholder="e.g. PhilIvey"
        value={value}
        onChange={event => onChange(event.target.value)}
        maxLength={20}
        autoComplete="nickname"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint="go"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        data-has-go={goLabel ? 'true' : undefined}
      />
      {goLabel && <button type="submit" className="ld-go" disabled={busy} aria-busy={busy || undefined} aria-label={goLabel}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
          <path d="M4 10h11M11 5.5 15.5 10 11 14.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>}
    </div>
  )
}
