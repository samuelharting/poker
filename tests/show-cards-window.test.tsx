import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getShowCardsWindowMs, SHOW_CARDS_LAST_HAND_MS, useShowCardsWindow } from '@/components/table/useShowCardsWindow'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Probe({ over, results = true, ms }: { over: boolean; results?: boolean; ms: number }) {
  return <>{useShowCardsWindow(over, results, ms) ? 'up' : 'gone'}</>
}

describe('Left / Right / Both / Muck buttons', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('go away by themselves when no next hand comes, and are back after the next one', () => {
    const ms = getShowCardsWindowMs(false)
    let view!: TestRenderer.ReactTestRenderer
    act(() => { view = TestRenderer.create(<Probe over={false} ms={ms} />) })
    expect(view.toJSON()).toBe('gone')
    // The showdown is still playing: the time does not run yet.
    act(() => { view.update(<Probe over results={false} ms={ms} />) })
    act(() => { vi.advanceTimersByTime(60_000) })
    expect(view.toJSON()).toBe('up')
    act(() => { view.update(<Probe over ms={ms} />) })
    act(() => { vi.advanceTimersByTime(SHOW_CARDS_LAST_HAND_MS - 1) })
    expect(view.toJSON()).toBe('up')
    act(() => { vi.advanceTimersByTime(1) })
    expect(view.toJSON()).toBe('gone')
    // Somebody buys back in: the closed buttons stay closed for this hand.
    act(() => { view.update(<Probe over ms={getShowCardsWindowMs(true, 30_000)} />) })
    expect(view.toJSON()).toBe('gone')
    act(() => { view.update(<Probe over={false} ms={ms} />) })
    act(() => { view.update(<Probe over ms={ms} />) })
    expect(view.toJSON()).toBe('up')
  })

  it('never go before a deal that is on its way', () => {
    for (const pause of [1_000, 7_000, 30_000]) expect(getShowCardsWindowMs(true, pause)).toBeGreaterThan(pause)
  })
})
