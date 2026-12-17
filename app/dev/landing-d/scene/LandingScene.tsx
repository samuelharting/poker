'use client'

import { useEffect, useRef } from 'react'
import type { LandingRuntime } from './landingRuntime'

export interface LandingSceneProps {
  /** Freezes all motion (camera parallax and drift, dust, TV, card hover). Can change live. */
  reducedMotion?: boolean
  /** Called once, right after the first full frame (all props and textures) is on screen. */
  onReady?: () => void
}

/**
 * Landing hero: a live 3D view of the game's basement back room (see
 * landingRuntime.ts). Fills its parent; the canvas is created inside the
 * effect so a StrictMode remount never reuses a disposed WebGL context.
 */
export default function LandingScene({ reducedMotion = false, onReady }: LandingSceneProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const runtimeRef = useRef<LandingRuntime | null>(null)
  const reducedRef = useRef(reducedMotion)
  const onReadyRef = useRef(onReady)
  reducedRef.current = reducedMotion
  onReadyRef.current = onReady

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    let runtime: LandingRuntime | null = null
    // three.js and the room modules load in their own chunk, after the page.
    import('./landingRuntime')
      .then(({ createLandingRuntime }) => {
        if (cancelled) return
        try {
          runtime = createLandingRuntime(host, {
            reducedMotion: reducedRef.current,
            onReady: () => onReadyRef.current?.(),
          })
          runtimeRef.current = runtime
        } catch (error) {
          console.warn('Landing 3D scene unavailable.', error)
          host.dataset.sceneFailed = 'true'
        }
      })
      .catch(error => {
        console.warn('Landing 3D scene failed to load.', error)
        host.dataset.sceneFailed = 'true'
      })
    return () => {
      cancelled = true
      runtime?.dispose()
      runtimeRef.current = null
    }
  }, [])

  useEffect(() => {
    runtimeRef.current?.setReducedMotion(reducedMotion)
  }, [reducedMotion])

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: '#0b0705' }}
    />
  )
}
