/**
 * UI motion timings for the few places JS has to know them (exit unmounts,
 * number tweens). They mirror the CSS motion tokens in app/styles/tokens.css
 * (--motion-*); keep both in step.
 */
export const MOTION_MS = {
  /** Overlays and modals: closing fade (--motion-exit). */
  exit: 160,
  /** A bet bubble fading and drifting off (--motion-bubble-out). */
  bubbleOut: 340,
  /** Amounts ticking to a new value (pot, stacks, bets). */
  tick: 480,
} as const

/** The user asked for less motion (no window: the server render, treat as no). */
export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
