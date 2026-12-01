'use client'

import { useEffect, useSyncExternalStore } from 'react'

/**
 * One toast at a time in the top lane (7-2 bounty, Lady Luck lines, table
 * notices). Each toast joins the queue while it wants to show and is drawn
 * only when it is first in line, so toasts never stack on top of each other
 * or push one another around; a later one waits for the earlier to finish.
 */
const queue: string[] = []
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function head(): string | null {
  return queue[0] ?? null
}

/** Test hook: forget every queued toast. */
export function resetBannerLane() {
  queue.length = 0
  emit()
}

/**
 * True while the toast `id` holds the lane (null: it does not want to show).
 * `urgent` (the ALL IN banner) goes to the front; whatever it interrupts
 * comes back when it is done.
 */
export function useBannerLane(id: string | null, urgent = false): boolean {
  useEffect(() => {
    if (!id) return
    if (urgent) queue.unshift(id)
    else queue.push(id)
    emit()
    return () => {
      const index = queue.indexOf(id)
      if (index >= 0) queue.splice(index, 1)
      emit()
    }
  }, [id, urgent])
  const current = useSyncExternalStore(subscribe, head, () => null)
  if (!id) return false
  // Server / static markup: nothing is queued there, show it.
  if (typeof window === 'undefined') return true
  return current === id
}
