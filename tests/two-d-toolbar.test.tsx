import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TwoDToolbar } from '@/components/ui/TwoDToolbar'

function render(overrides: Partial<React.ComponentProps<typeof TwoDToolbar>> = {}) {
  return renderToStaticMarkup(
    <TwoDToolbar
      settingsOpen={false}
      onToggleSettings={() => {}}
      isSeated={true}
      isAway={false}
      isConnected={true}
      onLeaveSeat={() => {}}
      onToggleAway={() => {}}
      soundMuted={false}
      onToggleSound={() => {}}
      {...overrides}
    />
  )
}

describe('2D top bar (phone calm)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps Options and sound in the bar and folds Sit out / Leave seat into the Seat menu', () => {
    vi.stubGlobal('React', React)
    const markup = render()
    expect(markup).toContain('Open options')
    expect(markup).toContain('Mute table sounds')
    expect(markup).toContain('aria-haspopup="menu"')
    expect(markup).toContain('>Seat<')
    // The menu is closed: its items are not in the bar.
    expect(markup).not.toContain('Leave seat<')
    expect(markup).not.toContain('Sit out')
  })

  it('shows "I\'m back" in the bar itself while sitting out', () => {
    vi.stubGlobal('React', React)
    const markup = render({ isAway: true })
    expect(markup).toContain('I&#x27;m back')
    expect(markup).not.toContain('aria-haspopup="menu"')
  })

  it('shows no seat controls for a watcher', () => {
    vi.stubGlobal('React', React)
    const markup = render({ isSeated: false })
    expect(markup).not.toContain('>Seat<')
    expect(markup).not.toContain('back')
  })
})
