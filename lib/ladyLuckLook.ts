'use client'

import { useSyncExternalStore } from 'react'

/**
 * 3D room: which Lady Luck you see. New is how she looks now; Old is her first face and her light blonde bob.
 * Yours alone, and never saved (owner, 2026-12-21: New is the default every game, no matter what): a reload, another
 * room or a new game brings New back.
 */
export const LADY_LUCK_LOOKS = ['new', 'old'] as const
export type LadyLuckLook = typeof LADY_LUCK_LOOKS[number]
export const DEFAULT_LADY_LUCK_LOOK: LadyLuckLook = 'new'

let current: LadyLuckLook = DEFAULT_LADY_LUCK_LOOK
let game: { room: string; hand: number } | null = null
const listeners = new Set<() => void>()

export function readLadyLuckLook(): LadyLuckLook {
  return current
}

export function setLadyLuckLook(look: LadyLuckLook) {
  const next = LADY_LUCK_LOOKS.includes(look) ? look : DEFAULT_LADY_LUCK_LOOK
  if (next === current) return
  current = next
  for (const listener of [...listeners]) listener()
}

export function subscribeLadyLuckLook(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Follows the game at the table: another room, the first hand of a game, or a hand count that starts over is a new one. */
export function noteLadyLuckGame(room: string, hand: number) {
  const before = game
  game = { room, hand }
  if (!before) return
  if (before.room !== room || hand < before.hand || (before.hand === 0 && hand > 0)) setLadyLuckLook(DEFAULT_LADY_LUCK_LOOK)
}

/** The look picked for this game, kept in sync across the page. */
export function useLadyLuckLook(): [LadyLuckLook, (look: LadyLuckLook) => void] {
  return [useSyncExternalStore(subscribeLadyLuckLook, readLadyLuckLook, () => DEFAULT_LADY_LUCK_LOOK), setLadyLuckLook]
}
