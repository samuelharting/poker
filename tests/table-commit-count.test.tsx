import React, { Profiler } from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActionArea, type ActionAreaProps, type ActionSlot } from '@/components/table/ActionArea'
import { CommunityCards } from '@/components/table/CommunityCards'
import type { Card } from '@/lib/poker/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const noop = () => {}
const slot = (key: ActionSlot['slot'], state: ActionSlot['state'], intent: string): ActionSlot => ({ slot: key, state, intent, label: intent, className: '', action: 'fold' }) as unknown as ActionSlot
const area = (slots: ActionSlot[], onSlot: ActionAreaProps['onSlot'] = noop): ActionAreaProps => ({
  variant: 'mobile', mode: 'live', slots, onSlot,
  header: { kicker: '', headline: '', timer: null },
  raise: { enabled: false, isBet: true, amount: 1, draft: null, min: 1, max: 2, step: 1, hint: null, blindCount: 1, presets: [], onSetAmount: noop, onStep: noop, onDraft: noop, onCommitDraft: noop, onCancelDraft: noop },
})
const cards = (count: number): Card[] => (['A', 'K', 'Q', 'J', '9'] as const).slice(0, count).map(rank => ({ rank, suit: 'spades' }))

describe('small table parts render once per change', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    vi.stubGlobal('window', globalThis)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('guards swapped action slots in the same update and lets them go together', () => {
    let commits = 0
    const onSlot = vi.fn()
    const view = (slots: ActionSlot[]) => <Profiler id="a" onRender={() => { commits += 1 }}><ActionArea {...area(slots, onSlot)} /></Profiler>
    let root!: TestRenderer.ReactTestRenderer
    act(() => { root = TestRenderer.create(view([slot('fold', 'pre', 'check-fold'), slot('call', 'pre', 'check')])) })
    const button = (key: string) => root.root.findByProps({ 'data-action-slot': key })
    expect(button('call').props.disabled).toBe(false)
    commits = 0
    act(() => { root.update(view([slot('fold', 'live', 'fold'), slot('call', 'live', 'call:200')])) })
    expect(commits).toBe(1)
    expect(button('call').props.disabled).toBe(true)
    act(() => { button('call').props.onClick() })
    expect(onSlot).not.toHaveBeenCalled()
    // Changed again inside the window: guarded for its own full time.
    act(() => { vi.advanceTimersByTime(200) })
    act(() => { root.update(view([slot('fold', 'live', 'fold'), slot('call', 'live', 'call:400')])) })
    act(() => { vi.advanceTimersByTime(250) })
    expect(button('fold').props.disabled).toBe(false)
    expect(button('call').props.disabled).toBe(true)
    act(() => { vi.advanceTimersByTime(400) })
    expect(button('call').props.disabled).toBe(false)
    act(() => { button('call').props.onClick() })
    expect(onSlot).toHaveBeenCalledTimes(1)
  })

  it('lands a flop face down, turns each card, and never leaves one down', () => {
    let commits = 0
    const view = (count: number) => <Profiler id="b" onRender={() => { commits += 1 }}><CommunityCards cards={cards(count)} /></Profiler>
    let root!: TestRenderer.ReactTestRenderer
    act(() => { root = TestRenderer.create(view(0)) })
    const slots = () => root.root.findAll(node => node.type === 'div' && String(node.props.className).startsWith('community-card-slot'))
      .map(node => (/is-dealt/.test(node.props.className) ? 'down' : /is-revealing/.test(node.props.className) ? 'turning' : /is-live/.test(node.props.className) ? 'up' : '-')).join(' ')
    commits = 0
    act(() => { root.update(view(3)) })
    expect(slots()).toBe('down down down - -')
    act(() => { vi.advanceTimersByTime(140) })
    expect(slots()).toBe('turning down down - -')
    act(() => { vi.advanceTimersByTime(150) })
    act(() => { vi.advanceTimersByTime(150) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(slots()).toBe('up up up - -')
    expect(commits).toBe(5)
    // The turn cut short by the river: the turn is face up, the river still flips.
    act(() => { root.update(view(4)) })
    act(() => { root.update(view(5)) })
    expect(slots()).toBe('up up up up down')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(slots()).toBe('up up up up up')
    act(() => { root.update(view(0)) })
    expect(slots()).toBe('- - - - -')
  })
})
