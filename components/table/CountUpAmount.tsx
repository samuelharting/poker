'use client'

import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react'
import { MOTION_MS, prefersReducedMotion } from '@/lib/motion'

const useIsoLayoutEffect = typeof window === 'undefined' ? () => {} : useLayoutEffect

/**
 * The amount shown `elapsedMs` into a count-up: eased out (fast at first),
 * never below 0 and exactly `value` at the end. A frame's timestamp can be a
 * little before the start (it is when the frame began), which used to show
 * "+$-54" for one frame, so elapsed time is clamped at 0.
 */
export function countUpValue(value: number, elapsedMs: number, durationMs: number): number {
  return tweenValue(0, value, elapsedMs, durationMs)
}

/**
 * The amount shown `elapsedMs` into a tween from `from` to `to` (up or
 * down): eased out, always between the two, exactly `to` at the end.
 * `linear` keeps an even pace (a stack counting up as a stream of chips lands on it).
 */
export function tweenValue(from: number, to: number, elapsedMs: number, durationMs: number, easing: CountEasing = 'out'): number {
  if (durationMs <= 0) return to
  const t = Math.min(1, Math.max(0, elapsedMs / durationMs))
  if (t >= 1) return to
  const eased = easing === 'linear' ? t : 1 - Math.pow(1 - t, 3)
  return Math.round(from + (to - from) * eased)
}

export type CountEasing = 'out' | 'linear'

/**
 * Runs the tween's clock on the element's own animation timeline (an
 * animation with no keyframes, id `motion-count`), so the count keeps step
 * with CSS motion: DevTools slow-motion and frame-by-frame captures pause and
 * seek it too. Falls back to performance.now() where there is no WAAPI.
 */
function startClock(host: HTMLElement | null, durationMs: number) {
  if (host && typeof host.animate === 'function') {
    const animation = host.animate(null, { duration: durationMs, id: 'motion-count' })
    return {
      elapsed: () => Number(animation.currentTime ?? 0),
      done: () => animation.playState === 'finished',
      stop: () => animation.cancel(),
    }
  }
  const start = performance.now()
  return {
    elapsed: () => performance.now() - start,
    done: () => performance.now() - start >= durationMs,
    stop: () => {},
  }
}

/**
 * An amount that counts to its value instead of jumping.
 *
 * - `countFrom` left out: counts up from zero when it first shows and again
 *   from zero whenever the value changes (won amounts, so the payoff lands).
 * - `countFrom` a number: the first count starts there; later changes count
 *   on from what is on screen (a raise from $40 ticks 40 to 120).
 * - `countFrom="shown"`: shows the value at once, then counts each change
 *   from what is on screen (pot, stacks).
 *
 * The final amount is in the DOM from the first render (`data-amount` and the
 * accessible label); the server render and reduced motion show it at once.
 */
export function CountUpAmount({
  value,
  format,
  prefix = '',
  durationMs = 650,
  className,
  countFrom,
  align = 'center',
  easing = 'out',
}: {
  value: number
  format: (amount: number) => string
  prefix?: string
  durationMs?: number
  className?: string
  /** 'out' (default): fast, then settles. 'linear': an even pace. */
  easing?: CountEasing
  countFrom?: number | 'shown'
  /** Where the figure sits in its reserved width ('start' keeps a left edge still). */
  align?: 'center' | 'start'
}) {
  const [shown, setShown] = useState(value)
  const shownRef = useRef(value)
  shownRef.current = shown
  const mountedRef = useRef(false)
  const hostRef = useRef<HTMLSpanElement>(null)
  // The figure the current count started from (it can be wider than the result).
  const [start, setStart] = useState(value)

  useIsoLayoutEffect(() => {
    const firstRun = !mountedRef.current
    mountedRef.current = true
    let from: number
    if (countFrom === undefined) from = 0
    else if (countFrom === 'shown') from = firstRun ? value : shownRef.current
    else from = firstRun ? countFrom : shownRef.current
    if (prefersReducedMotion() || durationMs <= 0 || from === value || (countFrom === undefined && value <= 0)) {
      setShown(value)
      setStart(value)
      return
    }
    setStart(from)
    setShown(from)
    const clock = startClock(hostRef.current, durationMs)
    let frame = 0
    const tick = () => {
      setShown(tweenValue(from, value, clock.elapsed(), durationMs, easing))
      if (clock.done()) {
        setShown(value)
        return
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      clock.stop()
    }
  }, [value, durationMs, easing])

  const finalLabel = `${prefix}${format(value)}`
  // Reserve the widest figure of the count (digits are tabular) so nothing
  // beside the amount shifts while it counts.
  const startLabel = `${prefix}${format(start)}`
  const widest = startLabel.length > finalLabel.length ? startLabel : finalLabel
  const digits = widest.replace(/[^0-9]/g, '').length
  const others = widest.length - digits
  const sizer: CSSProperties = {
    display: 'inline-block',
    minWidth: `calc(${digits}ch + ${others * 0.42}em)`,
    textAlign: align,
    fontVariantNumeric: 'tabular-nums',
  }
  return (
    <span ref={hostRef} className={className} data-amount={value} aria-label={finalLabel}>
      <span aria-hidden="true" style={sizer}>{prefix}{format(shown)}</span>
    </span>
  )
}

/**
 * A stack (or any running total) that ticks to its new value, with a soft
 * green wash when it grows and a faint red one when it shrinks. Nothing
 * happens on the first render, so a seat that appears never flashes.
 */
export function TickingAmount({
  value,
  format,
  className,
  flash = true,
  durationMs = MOTION_MS.tick,
  easing,
}: {
  value: number
  format: (amount: number) => string
  className?: string
  flash?: boolean
  durationMs?: number
  easing?: CountEasing
}) {
  const [previous, setPrevious] = useState(value)
  const [change, setChange] = useState<{ n: number; trend: 'up' | 'down' } | null>(null)
  if (previous !== value) {
    setPrevious(value)
    setChange({ n: (change?.n ?? 0) + 1, trend: value > previous ? 'up' : 'down' })
  }
  return (
    <span className={`motion-amount${className ? ` ${className}` : ''}`}>
      <CountUpAmount value={value} format={format} countFrom="shown" durationMs={durationMs} align="start" easing={easing} />
      {flash && change && (
        <span key={change.n} className="motion-amount-flash" data-trend={change.trend} aria-hidden="true" />
      )}
    </span>
  )
}
