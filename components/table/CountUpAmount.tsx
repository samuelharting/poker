'use client'

import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react'

const useIsoLayoutEffect = typeof window === 'undefined' ? () => {} : useLayoutEffect

/**
 * A won amount that counts up from zero when it first shows (or changes), so
 * the payoff lands as a moment. The final amount is in the DOM from the first
 * render (`data-amount` and the accessible label), and the server render and
 * reduced motion show it straight away.
 */
export function CountUpAmount({
  value,
  format,
  prefix = '',
  durationMs = 650,
  className,
}: {
  value: number
  format: (amount: number) => string
  prefix?: string
  durationMs?: number
  className?: string
}) {
  const [shown, setShown] = useState(value)
  const frameRef = useRef(0)

  useIsoLayoutEffect(() => {
    cancelAnimationFrame(frameRef.current)
    const reduce = typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce || value <= 0 || durationMs <= 0) {
      setShown(value)
      return
    }
    const start = performance.now()
    setShown(0)
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs)
      // Ease out: fast at first, settling on the exact amount.
      const eased = 1 - Math.pow(1 - t, 3)
      setShown(t >= 1 ? value : Math.round(value * eased))
      if (t < 1) frameRef.current = requestAnimationFrame(tick)
    }
    frameRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frameRef.current)
  }, [value, durationMs])

  const finalLabel = `${prefix}${format(value)}`
  // Reserve the final width (digits are tabular) so nothing beside the
  // amount shifts while it counts up.
  const digits = finalLabel.replace(/[^0-9]/g, '').length
  const others = finalLabel.length - digits
  const sizer: CSSProperties = {
    display: 'inline-block',
    minWidth: `calc(${digits}ch + ${others * 0.42}em)`,
    textAlign: 'center',
    fontVariantNumeric: 'tabular-nums',
  }
  return (
    <span className={className} data-amount={value} aria-label={finalLabel}>
      <span aria-hidden="true" style={sizer}>{prefix}{format(shown)}</span>
    </span>
  )
}
