'use client'

import { useCallback, useSyncExternalStore } from 'react'
import {
  INITIAL_TABLE_THEME,
  TABLE_THEME_STORAGE_KEY,
  normalizeTableTheme,
  readStoredTableTheme,
  writeStoredTableTheme,
  type TableThemeId,
} from './tableThemes'

/**
 * The table theme as a tiny external store the 3D room reads. The basement is
 * the only room now, so this always settles on 'basement'; a value saved by an
 * older build (lounge, highroller, rooftop) reads back as the basement. It
 * lives in this browser's localStorage only, never sent to the server.
 */

let current: TableThemeId | null = null
const listeners = new Set<() => void>()
let storageHooked = false

function emit() {
  listeners.forEach(listener => listener())
}

function handleStorage(event: StorageEvent) {
  if (event.key !== TABLE_THEME_STORAGE_KEY && event.key !== null) return
  const next = readStoredTableTheme()
  if (next === current) return
  current = next
  emit()
}

function getSnapshot(): TableThemeId {
  if (current === null) current = readStoredTableTheme()
  return current
}

function getServerSnapshot(): TableThemeId {
  return INITIAL_TABLE_THEME
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!storageHooked && typeof window !== 'undefined') {
    storageHooked = true
    // Another tab of the same player changed the choice.
    window.addEventListener('storage', handleStorage)
  }
  return () => { listeners.delete(listener) }
}

/** Sets and saves the theme. Any id other than the basement is treated as the basement. */
export function setTableTheme(id: unknown) {
  const next = normalizeTableTheme(id)
  writeStoredTableTheme(next)
  if (next === current) return
  current = next
  emit()
}

/** Development handle for capture scripts: window.__pokerSetTableTheme('basement'). */
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  ;(window as unknown as { __pokerSetTableTheme?: (id: unknown) => void }).__pokerSetTableTheme = setTableTheme
}

export function useTableThemeId(): TableThemeId {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

export function useTableTheme(): readonly [TableThemeId, (id: TableThemeId) => void] {
  const id = useTableThemeId()
  const set = useCallback((next: TableThemeId) => setTableTheme(next), [])
  return [id, set] as const
}
