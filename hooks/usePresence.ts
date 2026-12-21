'use client'

import { useEffect, useState } from 'react'
import { prefersReducedMotion } from '@/lib/motion'

export type PresenceState = 'open' | 'closing'

/**
 * Keeps a closing overlay mounted for its exit motion. While `open` it is
 * mounted and 'open'; once `open` goes false it stays mounted as 'closing'
 * for `exitMs` (CSS plays the exit and turns off its pointer events at once),
 * then unmounts. Reduced motion unmounts straight away.
 */
export function usePresence(open: boolean, exitMs: number): { mounted: boolean; state: PresenceState } {
  const [closing, setClosing] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)

  // Render-time sync (no extra commit): an open -> closed flip starts the exit.
  if (open !== wasOpen) {
    setWasOpen(open)
    setClosing(!open && exitMs > 0 && !prefersReducedMotion())
  }

  useEffect(() => {
    if (!closing) return
    const timer = window.setTimeout(() => setClosing(false), exitMs)
    return () => window.clearTimeout(timer)
  }, [closing, exitMs])

  if (open) return { mounted: true, state: 'open' }
  return { mounted: closing, state: 'closing' }
}
