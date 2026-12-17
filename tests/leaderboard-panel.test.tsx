import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeaderboardTable, formatRowNet } from '@/components/ui/LeaderboardLayer'
import type { LeaderboardRow } from '@/lib/poker/leaderboard'

const row = (over: Partial<LeaderboardRow> & { key: string }): LeaderboardRow => ({
  name: over.key,
  wins: 0,
  handsPlayed: 10,
  netChips: 0,
  netCents: 0,
  biggestPot: 0,
  sessionsPlayed: 1,
  live: false,
  ...over,
})

const rows = [
  row({ key: 'bob', name: 'Bob', wins: 9, netChips: -500, netCents: -250, biggestPot: 800 }),
  row({ key: 'alice', name: 'Alice', wins: 3, netChips: 1200, netCents: 600, biggestPot: 1500, live: true }),
]

describe('all-time leaderboard table', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('ranks by P&L, colours the sign and shows dollars when chips are priced', () => {
    vi.stubGlobal('React', React)
    const html = renderToStaticMarkup(<LeaderboardTable rows={rows} sortBy="net" showMoney youKey="alice" />)
    expect(html.indexOf('Alice')).toBeLessThan(html.indexOf('Bob'))
    expect(html).toContain('Alice (you)')
    expect(html).toContain('+$6')
    expect(html).toContain('-$2.50')
    expect(html).toContain('data-sign="up"')
    expect(html).toContain('data-sign="down"')
    expect(html).toContain('playing')
    expect(html).toContain('1,500')
    // Plain wording: no emojis, no em dashes.
    expect(html).not.toMatch(/[\u2014\u{1F300}-\u{1FAFF}]/u)
  })

  it('sorts by wins and falls back to chips without a chip value', () => {
    vi.stubGlobal('React', React)
    const html = renderToStaticMarkup(<LeaderboardTable rows={rows} sortBy="wins" showMoney={false} youKey={null} />)
    expect(html.indexOf('Bob')).toBeLessThan(html.indexOf('Alice'))
    expect(html).toContain('+1,200')
    expect(html).not.toContain('$')
    expect(formatRowNet(rows[0]!, false)).toBe('-500')
  })

  it('colours the sign from the number shown, not the other unit', () => {
    vi.stubGlobal('React', React)
    // Up in chips over all nights, but down in dollars (nights at different chip values).
    const mixed = [row({ key: 'carl', name: 'Carl', netChips: 400, netCents: -400 })]
    const money = renderToStaticMarkup(<LeaderboardTable rows={mixed} sortBy="net" showMoney youKey={null} />)
    expect(money).toContain('-$4')
    expect(money).toContain('data-sign="down"')
    const chips = renderToStaticMarkup(<LeaderboardTable rows={mixed} sortBy="net" showMoney={false} youKey={null} />)
    expect(chips).toContain('+400')
    expect(chips).toContain('data-sign="up"')
  })

  it('says so when nobody has played yet', () => {
    vi.stubGlobal('React', React)
    const html = renderToStaticMarkup(<LeaderboardTable rows={[]} sortBy="net" showMoney youKey={null} />)
    expect(html).toContain('No hands played yet')
  })
})
