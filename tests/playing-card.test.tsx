import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { PlayingCard } from '@/components/ui/PlayingCard'

describe('PlayingCard suit icons', () => {
  it('renders club icons as unified path artwork instead of separated circle blobs', () => {
    const markup = renderToStaticMarkup(
      <PlayingCard card={{ rank: 'K', suit: 'clubs' }} />
    )

    expect(markup.match(/<svg class="card-suit-icon /g)?.length).toBe(3)
    expect(markup).toContain('viewBox="0 0 64 64"')
    expect(markup.match(/card-suit-main/g)?.length).toBe(3)
    // The suit icons themselves are single paths (the court figure may use circles).
    const icons = markup.match(/<svg class="card-suit-icon [\s\S]*?<\/svg>/g) ?? []
    expect(icons).toHaveLength(3)
    for (const icon of icons) expect(icon).not.toContain('<circle')
    expect(markup).not.toContain('card-suit-lobe')
    expect(markup).not.toContain('\u2663')
  })

  it('prints the standard pip count, with the lower pips upside down', () => {
    const counts: Record<string, number> = { A: 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, T: 10 }
    for (const [rank, count] of Object.entries(counts)) {
      const markup = renderToStaticMarkup(<PlayingCard card={{ rank, suit: 'hearts' } as never} />)
      expect(markup.match(/class="card-pip(?: is-down)?"/g)?.length).toBe(count)
    }
    const nine = renderToStaticMarkup(<PlayingCard card={{ rank: '9', suit: 'spades' }} />)
    expect(nine.match(/card-pip is-down/g)?.length).toBe(4)
  })

  it('draws a framed two-way figure for court cards and no pips', () => {
    for (const rank of ['J', 'Q', 'K'] as const) {
      const markup = renderToStaticMarkup(<PlayingCard card={{ rank, suit: 'diamonds' }} />)
      expect(markup).toContain('class="card-court"')
      expect(markup).toContain('rotate(180 30 48)')
      expect(markup).not.toContain('card-pips')
    }
  })

  it('keeps center suit pips smaller than the card corners and ranks', () => {
    const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8') + readFileSync(join(process.cwd(), 'app', 'styles', 'table-base.css'), 'utf8')

    expect(css).toMatch(/\.card-suit-top\s*{[^}]*width:\s*0\.44em;/s)
    expect(css).toMatch(/\.card-center-suit\s*{[^}]*width:\s*1\.68em;/s)
    expect(css).toMatch(/\.card-center-suit\.card-suit-spades,[\s\S]*?width:\s*1\.56em;/)
    expect(css).toMatch(/\.card\.card-xs \.card-center-suit\s*{[^}]*width:\s*0\.84em;/s)
  })

  it('animates the card container so a face-down card keeps its flip transform', () => {
    const markup = renderToStaticMarkup(
      <PlayingCard card={{ rank: 'A', suit: 'spades' }} faceDown animateIn />
    )

    expect(markup).toMatch(/class="card-container card-deal-anim"/)
    expect(markup).toMatch(/class="card[^\"]*face-down[^\"]*"/)
    expect(markup).not.toMatch(/class="card[^\"]*face-down[^\"]*card-deal-anim/)
  })
})
