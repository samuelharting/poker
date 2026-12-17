'use client'

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { TABLE_ROOM_CODE } from '@/lib/roomCode'
import { JoinForm } from '@/components/landing/JoinForm'
import { useTableStatus } from '@/components/landing/TableStatusLine'
import {
  describeTableStatus,
  hasGameToJoin,
  requestStartNewGame,
  startNewGameNeedsConfirm,
  type TableStatus,
} from '@/lib/tableStatus'
import { loadPokerSoundPreferences, savePokerSoundPreferences } from '@/lib/poker/soundscape'
import './landing-d.css'

/** The live room. Its chunk is only fetched once the page has painted (see `armed`). */
const LandingScene = dynamic(() => import('./scene/LandingScene'), { ssr: false, loading: () => null })

const ROOM_PATH = `/room/${TABLE_ROOM_CODE}`
const MAX_SEATS = 8
const DRIFT_KEY = 'poker-night:landing-drift'
const VIEW_KEY = 'poker-night:landing-view'
/** If the scene never says it is ready, show it anyway after this long. */
const READY_FALLBACK_MS = 8000
/** The status read is one HTTP call; after this long with no answer, say so. */
const STATUS_GIVE_UP_MS = 6000

type ViewChoice = 'live' | 'still'
type SceneState = 'still' | 'waiting' | 'loading' | 'ready'

/** Small machines, data saver, or no WebGL: keep the still picture. */
function isWeakDevice(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  if (nav.connection?.saveData) return true
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4) return true
  if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 2) return true
  try {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')
    if (!gl) return true
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    return true
  }
  return false
}

function readStored(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}

function writeStored(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* blocked storage */ }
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

export default function LandingD() {
  const router = useRouter()
  const tableStatus = useTableStatus()
  const gameToJoin = hasGameToJoin(tableStatus)
  const prefersReduced = usePrefersReducedMotion()

  const [driftOn, setDriftOn] = useState(true)
  const [view, setView] = useState<ViewChoice>('live')
  const [sceneState, setSceneState] = useState<SceneState>('waiting')
  const [inviteStatus, setInviteStatus] = useState('')

  useEffect(() => {
    router.prefetch(ROOM_PATH)
    setDriftOn(readStored(DRIFT_KEY) !== 'off')
    const param = new URLSearchParams(window.location.search).get('scene')
    const stored = readStored(VIEW_KEY) === 'still' ? 'still' : 'live'
    const choice: ViewChoice = param === 'still' ? 'still' : param === '3d' ? 'live' : stored
    setView(choice)
    if (choice === 'still' || (param !== '3d' && isWeakDevice())) {
      setSceneState('still')
      return
    }
    // Start the 3D only after first paint, when the browser has a quiet moment.
    let idle = 0
    let timer = 0
    const arm = () => setSceneState(current => (current === 'waiting' ? 'loading' : current))
    timer = window.setTimeout(() => {
      if ('requestIdleCallback' in window) idle = window.requestIdleCallback(arm, { timeout: 1500 })
      else arm()
    }, 250)
    return () => {
      window.clearTimeout(timer)
      if (idle && 'cancelIdleCallback' in window) window.cancelIdleCallback(idle)
    }
  }, [router])

  // Never leave the poster up forever if the scene forgets to say it is ready.
  useEffect(() => {
    if (sceneState !== 'loading') return
    const timer = window.setTimeout(() => setSceneState(s => (s === 'loading' ? 'ready' : s)), READY_FALLBACK_MS)
    return () => window.clearTimeout(timer)
  }, [sceneState])

  const handleSceneReady = useCallback(() => {
    setSceneState(s => (s === 'loading' ? 'ready' : s))
  }, [])

  const chooseView = useCallback((next: ViewChoice) => {
    setView(next)
    writeStored(VIEW_KEY, next)
    setSceneState(next === 'still' ? 'still' : 'loading')
  }, [])

  const chooseDrift = useCallback((on: boolean) => {
    setDriftOn(on)
    writeStored(DRIFT_KEY, on ? 'on' : 'off')
  }, [])

  const handleJoin = useCallback(() => {
    router.push(ROOM_PATH)
  }, [router])

  const handleStartNew = useCallback(() => {
    requestStartNewGame(TABLE_ROOM_CODE)
    router.push(ROOM_PATH)
  }, [router])

  const handleInvite = useCallback(async () => {
    const url = window.location.origin + '/'
    const canShare = typeof navigator.share === 'function' && window.matchMedia?.('(pointer: coarse)').matches
    try {
      if (canShare) {
        await navigator.share({ title: 'Poker Night', text: 'Pull up a seat at Poker Night.', url })
        return
      }
      await navigator.clipboard.writeText(url)
      setInviteStatus('Link copied')
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setInviteStatus(url)
    }
    window.setTimeout(() => setInviteStatus(''), 4000)
  }, [])

  const showScene = sceneState === 'loading' || sceneState === 'ready'
  const reducedMotion = prefersReduced || !driftOn

  return (
    <main className="ld" data-scene={sceneState}>
      <div className="ld-stage" aria-hidden="true">
        {/* Drawn loading state (no photo): warm room, lamp pool, felt, a soft shimmer. */}
        <div className="ld-poster">
          <div className="ld-poster-lamp" />
          <div className="ld-poster-felt" />
          <div className="ld-poster-shimmer" />
        </div>
        {showScene && (
          <div className="ld-scene">
            <LandingScene reducedMotion={reducedMotion} onReady={handleSceneReady} />
          </div>
        )}
        <div className="ld-scrim" />
      </div>

      <header className="ld-brand">
        <h1 className="ld-title">Poker Night</h1>
        <div className="ld-bar" aria-hidden="true">
          <span className="ld-bar-green" />
          <span className="ld-bar-gold" />
        </div>
        <p className="ld-sub">
          <span className="ld-phrase">Texas Hold&apos;em for the crew</span>
          <span className="ld-dot" aria-hidden="true">·</span>
          <span className="ld-phrase">Up to 8 seats</span>
          <span className="ld-dot" aria-hidden="true">·</span>
          <span className="ld-phrase">Play money</span>
        </p>
      </header>

      <TopTools
        driftOn={driftOn}
        onDrift={chooseDrift}
        view={view}
        onView={chooseView}
        prefersReduced={prefersReduced}
      />

      <section className="ld-panel" aria-label="Join the table">
        <SeatMap status={tableStatus} />

        <div className="ld-rule" />

        <div className="ld-join">
          <JoinForm
            submitLabel={gameToJoin ? 'Join game' : 'Take a seat'}
            savedLabel={gameToJoin ? name => `Join game as ${name}` : undefined}
            onJoin={handleJoin}
            startNew={gameToJoin
              ? { needsConfirm: startNewGameNeedsConfirm(tableStatus), onStartNew: handleStartNew }
              : undefined}
          />
          <button type="button" className="ld-invite" onClick={handleInvite}>
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
              <circle cx="10" cy="10" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M10 6.5v7M6.5 10h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            Invite a friend
          </button>
          <p className="ld-invite-status" role="status" aria-live="polite">{inviteStatus}</p>
        </div>

      </section>

    </main>
  )
}

/* ---- Mini table with 8 seats ---------------------------------------------- */

/** Seat spots around the mini table, clockwise from the top left. */
const SEAT_SPOTS: ReadonlyArray<readonly [number, number]> = [
  [34, 30], [86, 12], [134, 12], [186, 30],
  [186, 100], [134, 118], [86, 118], [34, 100],
]

function SeatMap({ status }: { status: TableStatus | null }) {
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    if (status) return
    const timer = window.setTimeout(() => setGaveUp(true), STATUS_GIVE_UP_MS)
    return () => window.clearTimeout(timer)
  }, [status])

  const taken = status ? Math.max(0, Math.min(MAX_SEATS, status.seated)) : 0
  const open = MAX_SEATS - taken
  let line: string
  if (status) {
    line = taken >= MAX_SEATS
      ? 'Table is full · you watch until a seat opens'
      : `${describeTableStatus(status)} · ${open} of ${MAX_SEATS} seats open`
  } else {
    line = gaveUp ? 'Could not reach the table right now' : 'Checking the table'
  }

  return (
    <div className="ld-seats" data-known={status ? 'true' : 'false'}>
      <svg
        className="ld-seat-svg"
        viewBox="0 0 220 130"
        role="img"
        aria-label={status ? `${taken} of ${MAX_SEATS} seats taken` : 'Seats unknown'}
      >
        <defs>
          <radialGradient id="ld-felt" cx="50%" cy="45%" r="60%">
            <stop offset="0%" stopColor="#2f9a5c" />
            <stop offset="70%" stopColor="#1d6a3e" />
            <stop offset="100%" stopColor="#134a2b" />
          </radialGradient>
          <linearGradient id="ld-rail" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#5a5f63" />
            <stop offset="100%" stopColor="#2a2d30" />
          </linearGradient>
        </defs>
        <rect x="46" y="28" width="128" height="74" rx="37" fill="url(#ld-rail)" />
        <rect x="53" y="35" width="114" height="60" rx="30" fill="url(#ld-felt)" />
        <rect x="53.5" y="35.5" width="113" height="59" rx="29.5" fill="none" stroke="rgba(255,255,255,0.08)" />
        {SEAT_SPOTS.map(([x, y], index) => {
          const isTaken = index < taken
          return (
            <circle
              key={index}
              className={isTaken ? 'ld-seat is-taken' : 'ld-seat'}
              cx={x}
              cy={y}
              r="7"
            />
          )
        })}
      </svg>
      <p className="ld-status" role="status" data-table-status>{line}</p>
      {status && (
        <p className="ld-legend" aria-hidden="true">
          <span><i className="ld-key is-taken" />Taken</span>
          <span><i className="ld-key" />Open</span>
        </p>
      )}
    </div>
  )
}

/* ---- Top right tools ------------------------------------------------------- */

function TopTools({
  driftOn,
  onDrift,
  view,
  onView,
  prefersReduced,
}: {
  driftOn: boolean
  onDrift: (on: boolean) => void
  view: ViewChoice
  onView: (view: ViewChoice) => void
  prefersReduced: boolean
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [soundOn, setSoundOn] = useState(false)
  const [note, setNote] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setSoundOn(!loadPokerSoundPreferences().muted)
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!note) return
    const timer = window.setTimeout(() => setNote(''), 2600)
    return () => window.clearTimeout(timer)
  }, [note])

  const toggleSound = useCallback(() => {
    const prefs = loadPokerSoundPreferences()
    const next = { ...prefs, muted: soundOn }
    savePokerSoundPreferences(next)
    setSoundOn(!next.muted)
    setNote(next.muted ? 'Table sound off' : 'Table sound on when you sit down')
  }, [soundOn])

  return (
    <div className="ld-tools" ref={wrapRef}>
      <button
        type="button"
        className="ld-tool"
        aria-label="View settings"
        aria-expanded={menuOpen}
        aria-haspopup="true"
        title="View settings"
        onClick={() => setMenuOpen(open => !open)}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path
            d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <button
        type="button"
        className="ld-tool"
        aria-label="Table sound"
        aria-pressed={soundOn}
        title={soundOn ? 'Table sound is on' : 'Table sound is off'}
        onClick={toggleSound}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
          {soundOn ? (
            <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          ) : (
            <path d="M16 9.5l5 5M21 9.5l-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          )}
        </svg>
      </button>

      {menuOpen && (
        <div className="ld-menu" role="group" aria-label="View settings">
          <p className="ld-menu-title">3D view</p>
          <div className="ld-segment" role="radiogroup" aria-label="3D view">
            <button type="button" role="radio" aria-checked={view === 'live'} onClick={() => onView('live')}>Live 3D</button>
            <button type="button" role="radio" aria-checked={view === 'still'} onClick={() => onView('still')}>Off</button>
          </div>
          <label className="ld-switch">
            <span>
              Camera drift
              <small>{prefersReduced ? 'Off: your device asks for less motion' : 'A very slow, gentle move'}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={driftOn && !prefersReduced}
              disabled={prefersReduced || view === 'still'}
              onChange={event => onDrift(event.target.checked)}
            />
          </label>
        </div>
      )}
      <p className="ld-tool-note" role="status" aria-live="polite">{note}</p>
    </div>
  )
}

/* ---- "LIVE 3D VIEW" pill: says what is really on screen ------------------- */

