'use client'

import React, { useCallback, useEffect, useRef } from 'react'

/**
 * A ‹ › / − + bet stepper that repeats while held: one step on press, then
 * faster and faster, and five steps at a time once it has run for a while.
 * A keyboard press (Enter / Space) is still exactly one step.
 */
export function HoldStepButton({
  className,
  disabled,
  onStep,
  children,
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  onStep: (multiplier: number) => void
}) {
  const stepRef = useRef(onStep)
  stepRef.current = onStep
  const timerRef = useRef<number | null>(null)
  const pointerStepRef = useRef(false)

  const stop = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  useEffect(() => stop, [stop])
  useEffect(() => {
    if (!disabled) return
    // Hitting the limit mid-hold: no click follows on a disabled button.
    stop()
    pointerStepRef.current = false
  }, [disabled, stop])

  const start = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || event.button !== 0) return
    pointerStepRef.current = true
    stop()
    stepRef.current(1)
    let delay = 380
    let repeats = 0
    const tick = () => {
      repeats += 1
      stepRef.current(repeats > 14 ? 5 : 1)
      delay = Math.max(40, delay * (repeats === 1 ? 0.3 : 0.86))
      timerRef.current = window.setTimeout(tick, delay)
    }
    timerRef.current = window.setTimeout(tick, delay)
    window.addEventListener('pointerup', stop, { once: true })
    window.addEventListener('pointercancel', stop, { once: true })
  }

  return (
    <button
      type="button"
      {...rest}
      className={className}
      disabled={disabled}
      onPointerDown={start}
      onPointerLeave={stop}
      onContextMenu={event => event.preventDefault()}
      onClick={() => {
        // The press already stepped; a keyboard click steps once.
        if (pointerStepRef.current) {
          pointerStepRef.current = false
          return
        }
        stepRef.current(1)
      }}
    >
      {children}
    </button>
  )
}
