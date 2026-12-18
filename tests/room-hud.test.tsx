import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoomHud } from '@/components/ui/RoomHud'

describe('RoomHud mobile strip', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders mobile HUD like a poker app header with game type, stakes, one settings button and a chat slot', () => {
    vi.stubGlobal('React', React)

    const markup = renderToStaticMarkup(
      <RoomHud
        isConnected={true}
        isHost={true}
        playerCount={6}
        smallBlind={10}
        bigBlind={20}
        phase="in_hand"
        settingsOpen={false}
        onToggleSettings={() => {}}
        soundMuted={false}
        onToggleSound={() => {}}
      />
    )

    const dockStart = markup.indexOf('hud-dock')
    expect(dockStart).toBeGreaterThan(markup.indexOf('room-hud-mobile-bar'))
    const mobileMarkup = markup.slice(markup.indexOf('room-hud-mobile-bar'), dockStart)

    // One menu button only: the gear. The first slot is kept for the chat button.
    expect(mobileMarkup).not.toContain('room-hud-mobile-menu')
    expect(mobileMarkup).toContain('room-hud-mobile-chat-slot')
    expect(mobileMarkup).not.toContain('room-hud-mobile-game-chevron')
    expect(mobileMarkup).toContain('room-hud-mobile-game-pill')
    expect(mobileMarkup).toContain('NL Hold')
    expect(mobileMarkup).toContain('$10 / $20')
    expect(mobileMarkup).toContain('room-hud-mobile-settings')
    expect(mobileMarkup).toContain('room-hud-mobile-sound')
    expect(mobileMarkup).toContain('Mute table sounds')
    expect(mobileMarkup).not.toContain('Poker Night')
    expect(mobileMarkup).not.toContain('ABCD')
    expect(mobileMarkup).not.toContain('seated')
    expect(mobileMarkup).not.toContain('Host')
    expect(mobileMarkup).not.toContain('Hand live')
    expect(mobileMarkup).not.toContain('Options')
  })
})

describe('RoomHud desktop dock', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function renderDock(props: { soundMuted: boolean; settingsOpen: boolean; isConnected?: boolean }) {
    vi.stubGlobal('React', React)
    const markup = renderToStaticMarkup(
      <RoomHud
        isConnected={props.isConnected ?? true}
        isHost={true}
        playerCount={6}
        smallBlind={10}
        bigBlind={20}
        phase="in_hand"
        settingsOpen={props.settingsOpen}
        onToggleSettings={() => {}}
        soundMuted={props.soundMuted}
        onToggleSound={() => {}}
      />
    )
    return markup.slice(markup.indexOf('hud-dock'))
  }

  it('is three round icon buttons with tooltips and no title text', () => {
    const dock = renderDock({ soundMuted: false, settingsOpen: false })
    expect(dock).not.toContain('Poker Night')
    expect(dock).not.toContain('Table controls')
    expect(dock).toContain('aria-label="Game menu"')
    expect(dock.match(/class="hud-dock-btn/g)).toHaveLength(3)
    expect(dock).toContain('aria-label="Mute table sounds"')
    expect(dock).toContain('aria-pressed="false"')
    expect(dock).toContain('aria-label="Open all-time leaders"')
    expect(dock).toContain('aria-label="Open settings"')
    expect(dock).toContain('aria-expanded="false"')
    expect(dock).toContain('data-tip="Mute sound"')
    expect(dock).toContain('data-tip="Leaders"')
    expect(dock).toContain('data-tip="Settings"')
    // The tooltip is CSS only: no native title popups on top of it.
    expect(dock).not.toContain('title=')
    // No emojis or em dashes in the UI text.
    expect(dock).not.toMatch(/[\u2014\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u)
  })

  it('shows a clear muted state and an open settings state', () => {
    const dock = renderDock({ soundMuted: true, settingsOpen: true })
    expect(dock).toContain('aria-label="Unmute table sounds"')
    expect(dock).toContain('aria-pressed="true"')
    expect(dock).toMatch(/class="hud-dock-btn is-sound is-muted"/)
    expect(dock).toContain('data-tip="Unmute sound"')
    expect(dock).toContain('aria-label="Close settings"')
    expect(dock).toContain('aria-expanded="true"')
    expect(dock).toMatch(/class="hud-dock-btn is-settings is-open"/)
  })

  it('flags a lost connection on the dock', () => {
    expect(renderDock({ soundMuted: false, settingsOpen: false, isConnected: false })).toContain('data-connected="false"')
  })
})
