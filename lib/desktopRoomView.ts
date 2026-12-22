import { useEffect, useSyncExternalStore } from 'react'
import { activateThreeFallback } from '@/components/three/threeFallback'

/**
 * Loads components/table/desktopRoomView.ts (the 3D room's view model) on the
 * computers that show the 3D table. The room page holds the table back until it
 * is here; it is small and asked for with the page, so it beats the first
 * snapshot. Keep this the one import() of it.
 */
type DesktopRoomView = typeof import('@/components/table/desktopRoomView')

const RETRY_MS = 1000

let loaded: DesktopRoomView | null = null
let pending: Promise<DesktopRoomView> | null = null
const listeners = new Set<() => void>()

export function getDesktopRoomView(): DesktopRoomView | null {
  return loaded
}

export function loadDesktopRoomView(): Promise<DesktopRoomView> {
  pending ??= import('@/components/table/desktopRoomView').then(module => {
    loaded = module
    listeners.forEach(listener => listener())
    return module
  }, error => {
    // Offline or a failed chunk: forget it, so the next ask tries again.
    pending = null
    throw error
  })
  return pending
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** True once the table may render as `wanted` (the 2D table never waits). Cannot load: the 2D table. */
export function useDesktopRoomViewReady(wanted: boolean): boolean {
  const ready = useSyncExternalStore(subscribe, getDesktopRoomView, getDesktopRoomView) !== null
  useEffect(() => {
    if (!wanted || ready) return
    let timer: number | undefined
    let live = true
    loadDesktopRoomView().catch(() => {
      if (!live) return
      timer = window.setTimeout(() => {
        loadDesktopRoomView().catch(error => { if (live) activateThreeFallback('start-failed', error) })
      }, RETRY_MS)
    })
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [ready, wanted])
  return ready || !wanted
}
