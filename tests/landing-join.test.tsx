import React from 'react'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, prefetch: () => {} }),
}))

import LandingPage from '@/app/page'
import { JoinForm } from '@/components/landing/JoinForm'
import { JoinGate } from '@/components/landing/JoinGate'

const root = process.cwd()
const COPY_FILES = [
  'app/page.tsx',
  'components/landing/JoinForm.tsx',
  'components/landing/JoinGate.tsx',
  'components/landing/TablePreview.tsx',
  'components/landing/TableStatusLine.tsx',
  'components/table/LeaveGameDialog.tsx',
  'lib/tableStatus.ts',
]

describe('landing page and join gate', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('has one heading, one primary button and the name field the e2e helpers use', () => {
    vi.stubGlobal('React', React)
    const markup = renderToStaticMarkup(<LandingPage />)
    expect(markup.match(/<h1/g)).toHaveLength(1)
    expect(markup).toContain('>Poker Night</h1>')
    expect(markup).toContain('>Your nickname</label>')
    expect(markup.match(/class="lp-primary"/g)).toHaveLength(1)
    expect(markup).toContain('>Take a seat</button>')
    // Secondary things stay quiet: one text link and a collapsed "How it works".
    expect(markup).toContain('>Invite a friend</button>')
    expect(markup).toMatch(/<details class="lp-about"><summary>How it works<\/summary>/)
    // No 3D on the landing page: stills of the room, sized up front so nothing shifts.
    expect(markup).not.toMatch(/<canvas/)
    const images = markup.match(/<img [^>]*>/g) ?? []
    expect(images).toHaveLength(2)
    for (const image of images) {
      expect(image).toContain('width="1600"')
      expect(image).toContain('height="1000"')
      expect(image).toMatch(/srcset="\/landing\/room-\w+-640\.webp 640w, [^"]+1440w"/i)
    }
  })

  it('keeps the hero stills light: every size exists and the largest pair is under 400 KB', () => {
    let largestPair = 0
    for (const width of [640, 960, 1440]) {
      let pair = 0
      for (const name of ['room-turn', 'room-flop']) {
        const file = join(root, 'public', 'landing', `${name}-${width}.webp`)
        const size = statSync(file).size
        expect(size, file).toBeGreaterThan(5_000)
        pair += size
      }
      largestPair = Math.max(largestPair, pair)
    }
    expect(largestPair).toBeLessThan(400 * 1024)
  })

  it('stops the hero motion for reduced motion', () => {
    const css = readFileSync(join(root, 'app', 'styles', 'landing.css'), 'utf8')
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toMatch(/\.lp-shot-img\.is-base,[\s\S]*animation: none !important/)
    // Only transform and opacity are animated.
    const keyframes = css.match(/@keyframes lp-[\w-]+ \{[\s\S]*?\n\}/g) ?? []
    expect(keyframes.length).toBeGreaterThanOrEqual(5)
    for (const block of keyframes) {
      const props = [...block.matchAll(/([a-z-]+):/g)].map(match => match[1])
      for (const prop of props) expect(['transform', 'opacity']).toContain(prop)
    }
  })

  it('keeps the form hidden until the saved name is read, so nothing jumps', () => {
    vi.stubGlobal('React', React)
    const markup = renderToStaticMarkup(<JoinForm submitLabel="Take a seat" onJoin={() => {}} />)
    expect(markup).toContain('data-ready="false"')
    expect(markup).toContain('class="lp-error-slot"')
  })

  it('gate keeps the heading and button names the e2e helpers look for', () => {
    vi.stubGlobal('React', React)
    const markup = renderToStaticMarkup(<JoinGate onJoin={() => {}} />)
    expect(markup).toContain('>Take your seat</h1>')
    // Playwright matches button names case-insensitively: "Enter Room" finds this.
    expect(markup).toContain('>Enter room</button>')
    expect(markup).toContain('>Your nickname</label>')
  })

  it('uses plain copy: no em dashes and no emoji', () => {
    for (const file of COPY_FILES) {
      const source = readFileSync(join(root, file), 'utf8')
      expect(source, file).not.toContain('—')
      expect(source, file).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })
})
