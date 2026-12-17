'use client'

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

export interface TurnClockValue {
  percent: number
  secondsLeft: number
}

/**
 * The turn countdown as a tiny store. PokerTable owns one and hands it down;
 * only the parts that show the clock (the seat ring, the action area, the
 * "Your turn · 12s" strips, the 3D room's ring) subscribe to it. So a tick
 * re-renders those few bits, never the whole table.
 */
export interface TurnClock {
  get: () => TurnClockValue
  subscribe: (listener: () => void) => () => void
}

function createTurnClock(initial: TurnClockValue): TurnClock & { set: (next: TurnClockValue) => void } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set: next => {
      if (value.percent === next.percent && value.secondsLeft === next.secondsLeft) return
      value = next
      for (const listener of listeners) listener()
    },
  }
}

/**
 * Runs the turn countdown. It wakes once a second (when the seconds readout
 * changes), never 10x a second: every bar and ring that drains eases between
 * those ticks with a 1s linear CSS transition, so `percent` is the value the
 * clock will reach at the *next* tick (where the transition lands exactly on
 * time). Returns a store that stays the same object for the table's life.
 */
export function useTurnClock(timerStart: number | null, duration: number, serverNow: number): TurnClock {
  const [clock] = useState(() => createTurnClock({
    percent: 100,
    secondsLeft: Math.max(0, Math.ceil(duration / 1000)),
  }))

  useEffect(() => {
    if (!timerStart) {
      clock.set({
        percent: 100,
        secondsLeft: Math.max(0, Math.ceil(duration / 1000)),
      })
      return
    }

    const deadline = Date.now() + Math.max(0, timerStart + duration - serverNow)
    let timeout: number | null = null

    const tick = () => {
      const remainingMs = Math.max(0, deadline - Date.now())
      // Wake exactly when the whole-second readout changes.
      const untilNextTick = remainingMs % 1000 || 1000
      const remainingAtNextTick = Math.max(0, remainingMs - untilNextTick)
      clock.set({
        percent: duration > 0 ? Math.round((remainingAtNextTick / duration) * 1000) / 10 : 0,
        secondsLeft: Math.max(0, Math.ceil(remainingMs / 1000)),
      })
      timeout = remainingMs > 0 ? window.setTimeout(tick, untilNextTick + 5) : null
    }

    tick()

    return () => {
      if (timeout !== null) window.clearTimeout(timeout)
    }
  }, [clock, duration, serverNow, timerStart])

  return clock
}

const noSubscribe = () => () => {}

/**
 * Reads one value from the clock. The component re-renders only when what
 * `select` returns changes, so return a primitive (or the clock's own value
 * object, which stays the same between ticks). No clock: `select` is not called
 * and the result is undefined.
 */
export function useTurnClockSelect<T>(
  clock: TurnClock | null | undefined,
  select: (value: TurnClockValue) => T
): T | undefined {
  const read = () => (clock ? select(clock.get()) : undefined)
  return useSyncExternalStore(clock ? clock.subscribe : noSubscribe, read, read)
}

/** The clock's current value, or null with no clock. Re-renders on every tick. */
export function useTurnClockValue(clock: TurnClock | null | undefined): TurnClockValue | null {
  return useTurnClockSelect(clock, value => value) ?? null
}

/**
 * Renders `children` with a value from the clock, so a tick re-renders this
 * slot (and what it returns) instead of the component that placed it.
 */
export function TurnClockSlot<T>({
  clock,
  select,
  children,
}: {
  clock: TurnClock | null | undefined
  select: (value: TurnClockValue) => T
  children: (value: T | undefined) => ReactNode
}) {
  return <>{children(useTurnClockSelect(clock, select))}</>
}
