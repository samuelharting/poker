'use client'

import { useEffect, useRef } from 'react'
import { prebakeBasementPbr, prebakeScenePixels } from '@/components/three/themeTextureWorkerClient'
import { preloadRoomFirstFrameAssets } from '@/lib/roomAssets'
import { whenSceneMayRun } from '../quiet'
import type { LandingRuntime, SeatState } from './landingRuntime'

export type { SeatState } from './landingRuntime'

// three.js and the room modules load in their own chunk. Start fetching it the
// moment this component's chunk evaluates, not after React mounts it.
let runtimeModule: Promise<typeof import('./landingRuntime')> | null = null
const loadRuntime = () => (runtimeModule ??= import('./landingRuntime'))
if (typeof window !== 'undefined') {
  void loadRuntime().catch(() => { runtimeModule = null })
  // The table's model and shadow maps download alongside it.
  preloadRoomFirstFrameAssets()
  // The room's wall and floor maps bake in workers (or come back from last
  // visit's cache): start them now, in parallel with the runtime chunk, so the
  // pixels are ready when the scene asks.
  try {
    // Table maps first (short), so a one-worker pool does not queue them behind the basement.
    prebakeScenePixels()
    prebakeBasementPbr()
  } catch {
    // The scene bakes on the main thread instead.
  }
}

export interface LandingSceneProps {
  /** Freezes all motion (camera parallax and drift, dust, glows easing, card hover). Can change live. */
  reducedMotion?: boolean
  /** Called once, right after the first full frame (all props and textures) is on screen. */
  onReady?: () => void
  /**
   * Seat states in the game's seat order: 0 is the near seat (the camera's own,
   * picked by hovering the hole cards), 1..7 run round the table from the far
   * left (1) through the far centre (4) to the right (7). Open chairs sit pushed
   * back and empty; taken and bot seats are tucked in with chips in front.
   * Omitted: a decorative mix.
   */
  seats?: readonly SeatState[]
  /** Called with the seat index when an open seat is clicked. Without it nothing is clickable. */
  onSeatClick?: (seat: number) => void
  /** Player names indexed like `seats` (null for open seats); a small tag floats over each taken chair. */
  seatNames?: readonly (string | null)[]
}

/**
 * Landing hero: a live 3D view of the game's basement back room (see
 * landingRuntime.ts). Fills its parent; the canvas is created inside the
 * effect so a StrictMode remount never reuses a disposed WebGL context.
 */
export default function LandingScene({ reducedMotion = false, onReady, seats, onSeatClick, seatNames }: LandingSceneProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const runtimeRef = useRef<LandingRuntime | null>(null)
  const reducedRef = useRef(reducedMotion)
  const onReadyRef = useRef(onReady)
  const seatsRef = useRef(seats)
  const onSeatClickRef = useRef(onSeatClick)
  const seatNamesRef = useRef(seatNames)
  seatNamesRef.current = seatNames
  reducedRef.current = reducedMotion
  onReadyRef.current = onReady
  seatsRef.current = seats
  onSeatClickRef.current = onSeatClick

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const gone = new AbortController()
    let runtime: LandingRuntime | null = null
    const failed = (what: string, error: unknown) => {
      if (gone.signal.aborted) return
      console.warn(what, error)
      host.dataset.sceneFailed = 'true'
    }
    loadRuntime()
      .then(async ({ createLandingRuntime }) => {
        const pause = () => whenSceneMayRun(gone.signal)
        await pause()
        if (gone.signal.aborted) return
        try {
          const built = await createLandingRuntime(host, {
            pause,
            evenIfSlow: new URLSearchParams(window.location.search).get('scene') === '3d',
            signal: gone.signal,
            reducedMotion: reducedRef.current,
            onReady: () => onReadyRef.current?.(),
            seats: seatsRef.current,
            seatNames: seatNamesRef.current,
            onSeatClick: onSeatClickRef.current ? seat => onSeatClickRef.current?.(seat) : undefined,
          })
          if (!built) return
          if (gone.signal.aborted) {
            built.dispose()
            return
          }
          runtime = built
          runtimeRef.current = built
          // Whatever changed while it was being built.
          built.setReducedMotion(reducedRef.current)
          built.setSeats(seatsRef.current)
          built.setSeatNames(seatNamesRef.current)
          built.setOnSeatClick(onSeatClickRef.current ? seat => onSeatClickRef.current?.(seat) : undefined)
        } catch (error) {
          failed('Landing 3D scene unavailable.', error)
        }
      })
      .catch(error => failed('Landing 3D scene failed to load.', error))
    return () => {
      gone.abort()
      runtime?.dispose()
      runtimeRef.current = null
    }
  }, [])

  useEffect(() => {
    runtimeRef.current?.setReducedMotion(reducedMotion)
  }, [reducedMotion])

  // Seats compare by value, so a fresh array with the same states does nothing.
  const seatsKey = seats ? seats.join(',') : ''
  useEffect(() => {
    runtimeRef.current?.setSeats(seatsRef.current)
  }, [seatsKey])

  const namesKey = seatNames ? seatNames.map(name => name ?? '').join('\u0000') : ''
  useEffect(() => {
    runtimeRef.current?.setSeatNames(seatNamesRef.current)
  }, [namesKey])

  const clickable = Boolean(onSeatClick)
  useEffect(() => {
    runtimeRef.current?.setOnSeatClick(clickable ? seat => onSeatClickRef.current?.(seat) : undefined)
  }, [clickable])

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: '#0b0705' }}
    />
  )
}
