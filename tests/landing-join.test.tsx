import React from 'react'
import { readFileSync } from 'node:fs'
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
    // No 3D on the landing page.
    expect(markup).not.toMatch(/<canvas/)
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
