import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SplitPotButton, formatSplitAmount } from '@/components/table/SplitPotButton'
import type { SeatPlayer, SplitPotView } from '@/lib/poker/types'

const players = [
  { id: 'a', nickname: 'Mike' },
  { id: 'b', nickname: 'Sam' },
  { id: 'c', nickname: 'Folded Fred' },
] as SeatPlayer[]

const open: SplitPotView = { status: 'open', playerIds: ['a', 'b'], key: 'k', share: 125 }
const render = (splitPot: SplitPotView | undefined, yourId: string) => renderToStaticMarkup(
  <SplitPotButton splitPot={splitPot} players={players} yourId={yourId} isConnected variant="desktop" onRespond={() => {}} />
)

describe('SplitPotButton', () => {
  it('shows "Split $X" only to the two live players', () => {
    expect(render(open, 'a')).toContain('Split $125')
    expect(render(open, 'c')).toBe('')
    expect(render(open, '')).toBe('')
    expect(render(undefined, 'a')).toBe('')
    expect(render({ ...open, status: 'agreed' }, 'a')).toBe('')
    const botTable = [players[0]!, { ...players[1]!, isBot: true }] as SeatPlayer[]
    expect(renderToStaticMarkup(
      <SplitPotButton splitPot={open} players={botTable} yourId="a" isConnected variant="mobile" onRespond={() => {}} />
    )).toBe('')
  })

  it('highlights the other player\'s offer and lets the proposer cancel', () => {
    const offered: SplitPotView = { ...open, status: 'offered', proposerId: 'a' }
    const incoming = render(offered, 'b')
    expect(incoming).toContain('data-state="incoming"')
    expect(incoming).toContain('Mike wants to split.')
    expect(incoming).toContain('Split $125?')
    const waiting = render(offered, 'a')
    expect(waiting).toContain('data-state="waiting"')
    expect(waiting).toContain('Tap to cancel')
  })

  it('uses the pot display money rules, with no em dashes', () => {
    expect(formatSplitAmount(1250)).toBe('$1,250')
    expect(formatSplitAmount(12500)).toBe('$12.5K')
    expect(formatSplitAmount(2_500_000)).toBe('$2.50M')
    for (const html of [render(open, 'a'), render({ ...open, status: 'offered', proposerId: 'b' }, 'a')]) {
      expect(html).not.toMatch(/\u2014/)
    }
  })
})
