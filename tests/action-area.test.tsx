import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ActionArea, buildActionSlots, type ActionAreaRaise, type LiveActionButton } from '@/components/table/ActionArea'
import { createPreAction, getPreActionOptions } from '@/lib/poker/turnGuidance'

const noop = () => {}
const raise: ActionAreaRaise = {
  enabled: false,
  isBet: false,
  amount: 40,
  draft: null,
  min: 40,
  max: 1000,
  step: 20,
  hint: null,
  blindCount: 2,
  presets: [],
  onSetAmount: noop,
  onStep: noop,
  onDraft: noop,
  onCommitDraft: noop,
  onCancelDraft: noop,
}

const facingBet: LiveActionButton[] = [
  { key: 'call', label: 'Call', amountLabel: '$200', className: 'btn-call' },
  { key: 'raise', label: 'Raise to', amountLabel: '$400', className: 'btn-raise' },
  { key: 'all_in', label: 'All-in', amountLabel: '$1,000', className: 'btn-all-in' },
  { key: 'fold', label: 'Fold', className: 'btn-fold' },
]

describe('stable action slots', () => {
  it('keeps the same slots in the same order in every mode', () => {
    for (const mode of ['live', 'pre', 'idle'] as const) {
      const slots = buildActionSlots({
        mode,
        variant: 'desktop',
        live: facingBet,
        preOptions: getPreActionOptions({ toCall: 200, stack: 1000 }),
        queued: null,
        toCall: 200,
        isOpeningBet: false,
      })
      expect(slots.map(slot => slot.slot)).toEqual(['fold', 'call', 'raise', 'all_in'])
    }
    const mobile = buildActionSlots({ mode: 'live', variant: 'mobile', live: facingBet, preOptions: [], queued: null, toCall: 200, isOpeningBet: false })
    expect(mobile.map(slot => slot.slot)).toEqual(['fold', 'call', 'raise'])
  })

  it('turns the pre-action slots into the live ones in place', () => {
    const preOptions = getPreActionOptions({ toCall: 0, stack: 1000 })
    const queued = createPreAction('check', { handNumber: 3, round: 'flop', toCall: 0 })
    const pre = buildActionSlots({ mode: 'pre', variant: 'desktop', live: [], preOptions, queued, toCall: 0, isOpeningBet: true })
    expect(pre[0]).toMatchObject({ state: 'pre', preAction: 'check_fold', label: 'Check/Fold', intent: 'check' })
    expect(pre[1]).toMatchObject({ state: 'pre', preAction: 'check', armed: true, sub: 'Queued', intent: 'check' })
    expect(pre[2]).toMatchObject({ state: 'off', label: 'Bet' })

    // Someone bet: the same Check/Call slot now calls (a different intent, so it is guarded).
    const live = buildActionSlots({ mode: 'live', variant: 'desktop', live: facingBet, preOptions: [], queued: null, toCall: 200, isOpeningBet: false })
    expect(live[1]).toMatchObject({ state: 'live', action: 'call', ariaLabel: 'Call $200', intent: 'call:200' })
    expect(live[1].intent).not.toBe(pre[1].intent)
    // Check/Fold (which would check) becoming a live Fold is a different intent too.
    expect(live[0].intent).toBe('fold')
    expect(live[0].intent).not.toBe(pre[0].intent)
  })

  it('a queued call keeps its meaning when the turn arrives at the same price', () => {
    const preOptions = getPreActionOptions({ toCall: 200, stack: 1000 })
    const pre = buildActionSlots({ mode: 'pre', variant: 'desktop', live: [], preOptions, queued: null, toCall: 200, isOpeningBet: false })
    const live = buildActionSlots({ mode: 'live', variant: 'desktop', live: facingBet, preOptions: [], queued: null, toCall: 200, isOpeningBet: false })
    expect(pre[1].intent).toBe('call:200')
    expect(live[1].intent).toBe('call:200')
  })

  it('marks only live slots with data-action and keeps placeholders disabled', () => {
    const slots = buildActionSlots({
      mode: 'pre',
      variant: 'desktop',
      live: [],
      preOptions: getPreActionOptions({ toCall: 200, stack: 1000 }),
      queued: null,
      toCall: 200,
      isOpeningBet: false,
    })
    const markup = renderToStaticMarkup(
      <ActionArea
        variant="desktop"
        mode="pre"
        slots={slots}
        header={{ kicker: 'Pre-action', headline: 'Villain to act', timer: { secondsLeft: 8, percent: 80 } }}
        raise={raise}
        onSlot={noop}
      />
    )
    expect(markup).not.toContain('data-action=')
    expect(markup).toContain('data-pre-action="fold"')
    expect(markup).toContain('data-pre-action="call"')
    expect(markup).toMatch(/data-action-slot="raise" disabled=""/)
    expect(markup).toContain('raise-slider-row action-area-raise" data-enabled="false"')
  })
})
