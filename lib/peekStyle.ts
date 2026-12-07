'use client'

import { useCallback, useSyncExternalStore } from 'react'

/**
 * How your own hole cards animate when you look at them. Purely a per-player
 * look preference (localStorage); timing and behaviour are shared.
 */
// Owner picked Light wipe as the default; hinge lift and fan squeeze were cut.
export const PEEK_STYLES = ['wipe', 'curl', 'spin', 'slide', 'peel'] as const
export type PeekStyle = typeof PEEK_STYLES[number]
export const DEFAULT_PEEK_STYLE: PeekStyle = 'wipe'

export const PEEK_STYLE_LABELS: Record<PeekStyle, { name: string; blurb: string }> = {
  curl: { name: 'Corner curl', blurb: 'The near corner curls, then the back lifts' },
  spin: { name: 'Quick spin', blurb: 'A fast flip over the long edge with a pop' },
  slide: { name: 'Slide reveal', blurb: 'The back slides up off the face' },
  wipe: { name: 'Light wipe', blurb: 'A bright sweep wipes the back away' },
  peel: { name: 'Peel up', blurb: 'Cards lie sideways; you peel up the near edge to peek' },
}

const STORAGE_KEY = 'poker-night:peek-style'
const CHANGE_EVENT = 'poker-night:peek-style-change'

export function normalizePeekStyle(value: unknown): PeekStyle {
  return typeof value === 'string' && (PEEK_STYLES as readonly string[]).includes(value)
    ? value as PeekStyle
    : DEFAULT_PEEK_STYLE
}

export function readPeekStyle(): PeekStyle {
  if (typeof window === 'undefined') return DEFAULT_PEEK_STYLE
  try {
    return normalizePeekStyle(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return DEFAULT_PEEK_STYLE
  }
}

let memoryStyle: PeekStyle | null = null

function getSnapshot(): PeekStyle {
  return memoryStyle ?? readPeekStyle()
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) {
      memoryStyle = null
      onChange()
    }
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener(CHANGE_EVENT, onChange)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.removeEventListener(CHANGE_EVENT, onChange)
  }
}

export function writePeekStyle(style: PeekStyle) {
  memoryStyle = style
  try {
    window.localStorage.setItem(STORAGE_KEY, style)
  } catch {
    // Blocked storage: the choice still applies for this page.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

/** The saved peek style, kept in sync across every hand on the page. */
export function usePeekStyle(): [PeekStyle, (style: PeekStyle) => void] {
  const style = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_PEEK_STYLE)
  const setStyle = useCallback((next: PeekStyle) => writePeekStyle(next), [])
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
  if (memoryFaceUp !== null) return memoryFaceUp
  if (typeof window === 'undefined') return true
  try {
    return window.localStorage.getItem(FACE_UP_KEY) !== '0'
  } catch {
    return true
  }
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
  const faceUp = useSyncExternalStore(subscribeFaceUp, readTwoDCardsFaceUp, () => true)
  const setFaceUp = useCallback((next: boolean) => writeTwoDCardsFaceUp(next), [])
  return [faceUp, setFaceUp]
}
