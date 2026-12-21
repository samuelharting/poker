'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * 2D table: how your own hole cards turn when you look at them. One look only
 * (owner, 2026-12-14: "just have the one normal one where it just flips"): tap
 * or hold and the cards flip face up, let go and they flip back. There is no
 * 2D setting any more. An old saved 2D choice ('wipe', 'curl', 'spin', 'slide',
 * 'peel' under 'poker-night:peek-style') is simply ignored; it never touches
 * the 3D choice, which has its own key below.
 */
export const PEEK_STYLES = ['flip'] as const
export type PeekStyle = typeof PEEK_STYLES[number]
export const DEFAULT_PEEK_STYLE: PeekStyle = 'flip'

/** Any value (an old saved style, junk, nothing) is the one 2D flip. */
export function normalizePeekStyle(_value?: unknown): PeekStyle {
  return DEFAULT_PEEK_STYLE
}

/*
 * 3D room: how your first-person hands look at your cards. Its own setting
 * (the 2D look above is a card animation; these are hand moves), per device.
 * Every style is the same peek to the table: the eye badge and the head duck
 * show for as long as you look.
 */
export const PEEK_STYLES_3D = ['lift', 'corner', 'pickup', 'glance', 'cupped'] as const
export type PeekStyle3D = typeof PEEK_STYLES_3D[number]
export const DEFAULT_PEEK_STYLE_3D: PeekStyle3D = 'lift'

export const PEEK_STYLE_3D_LABELS: Record<PeekStyle3D, { name: string; blurb: string }> = {
  lift: { name: 'Thumb lift', blurb: 'One hand bends the near ends up, the other guards' },
  corner: { name: 'Sideways', blurb: 'Turn the cards sideways under your hands and bend the corners up' },
  pickup: { name: 'Pick up', blurb: 'Pick both cards up, tilt them to your eyes, lay them back' },
  glance: { name: 'Quick glance', blurb: 'A quick thumb flick at the corners, the other hand still guards' },
  cupped: { name: 'Cupped hands', blurb: 'Both hands cup round the cards while a thumb lifts the corners' },
}

const STORAGE_KEY_3D = 'poker-night:peek-style-3d'
const CHANGE_EVENT_3D = 'poker-night:peek-style-3d-change'
let memoryStyle3D: PeekStyle3D | null = null

export function normalizePeekStyle3D(value: unknown): PeekStyle3D {
  return typeof value === 'string' && (PEEK_STYLES_3D as readonly string[]).includes(value)
    ? value as PeekStyle3D
    : DEFAULT_PEEK_STYLE_3D
}

/** The saved 3D peek style (cheap: read from memory after the first call or a change). */
export function readPeekStyle3D(): PeekStyle3D {
  if (memoryStyle3D) return memoryStyle3D
  if (typeof window === 'undefined') return DEFAULT_PEEK_STYLE_3D
  try {
    memoryStyle3D = normalizePeekStyle3D(window.localStorage.getItem(STORAGE_KEY_3D))
  } catch {
    memoryStyle3D = DEFAULT_PEEK_STYLE_3D
  }
  return memoryStyle3D
}

function subscribe3D(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY_3D) {
      memoryStyle3D = null
      onChange()
    }
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(CHANGE_EVENT_3D, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(CHANGE_EVENT_3D, onChange)
  }
}

export function writePeekStyle3D(style: PeekStyle3D) {
  memoryStyle3D = normalizePeekStyle3D(style)
  try {
    window.localStorage.setItem(STORAGE_KEY_3D, memoryStyle3D)
  } catch {
    // Blocked storage: the choice still applies for this page.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT_3D))
}

/** The saved 3D peek style, kept in sync across the page. */
export function usePeekStyle3D(): [PeekStyle3D, (style: PeekStyle3D) => void] {
  const style = useSyncExternalStore(subscribe3D, readPeekStyle3D, () => DEFAULT_PEEK_STYLE_3D)
  const setStyle = useCallback((next: PeekStyle3D) => writePeekStyle3D(next), [])
  return [style, setStyle]
}

/*
 * 2D table only: your own cards lie face-up (PokerNow style) unless you pick
 * "Hidden", which brings back the face-down cards you tap or hold to peek.
 * Per device, like the peek style. The 3D room always uses the peek.
 */
const FACE_UP_KEY = 'poker-night:2d-cards-face-up'
const FACE_UP_EVENT = 'poker-night:2d-cards-face-up-change'
let memoryFaceUp: boolean | null = null

export function readTwoDCardsFaceUp(): boolean {
  // Owner rule: own cards are always face-down until you peek, so the table
  // can see you look. The face-up option is off for good.
  return false
}

function subscribeFaceUp(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === FACE_UP_KEY) {
      memoryFaceUp = null
      onChange()
    }
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(FACE_UP_EVENT, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(FACE_UP_EVENT, onChange)
  }
}

export function writeTwoDCardsFaceUp(faceUp: boolean) {
  memoryFaceUp = faceUp
  try {
    window.localStorage.setItem(FACE_UP_KEY, faceUp ? '1' : '0')
  } catch {
    // Blocked storage: the choice still applies for this page.
  }
  window.dispatchEvent(new Event(FACE_UP_EVENT))
}

/** 2D table: show your own cards face-up (default) or keep them hidden until you peek. */
export function useTwoDCardsFaceUp(): [boolean, (faceUp: boolean) => void] {
  const faceUp = useSyncExternalStore(subscribeFaceUp, readTwoDCardsFaceUp, () => false)
  const setFaceUp = useCallback((next: boolean) => writeTwoDCardsFaceUp(next), [])
  return [faceUp, setFaceUp]
}
