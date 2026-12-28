import { useEffect, useState } from 'react'

/** No next hand can come (one player has the chips): the buttons go away this long after the result. */
export const SHOW_CARDS_LAST_HAND_MS = 10_000
/** The next deal normally clears the buttons. Should it not come, they wait this much past it, then go. */
export const SHOW_CARDS_LATE_DEAL_MS = 3_000

export function getShowCardsWindowMs(nextHandComing: boolean, autoStartDelay = 7_000): number {
  return nextHandComing ? Math.max(autoStartDelay, 7_000) + SHOW_CARDS_LATE_DEAL_MS : SHOW_CARDS_LAST_HAND_MS
}

/**
 * Whether the Left / Right / Both / Muck buttons are up. They open when a hand
 * ends and close by themselves after `windowMs`, counted from the result being
 * on screen. What you chose to show stays as it is. The next hand opens them again.
 */
export function useShowCardsWindow(handOver: boolean, resultsVisible: boolean, windowMs: number): boolean {
  const [timeUp, setTimeUp] = useState(false)
  useEffect(() => {
    if (!handOver) setTimeUp(false)
  }, [handOver])
  useEffect(() => {
    if (!handOver || !resultsVisible) return
    const timer = setTimeout(() => setTimeUp(true), windowMs)
    return () => clearTimeout(timer)
  }, [handOver, resultsVisible, windowMs])
  return handOver && !timeUp
}
