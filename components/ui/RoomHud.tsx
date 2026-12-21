'use client'

import { memo, type ReactNode } from 'react'
import type { GamePhase } from '@/lib/poker/types'
import { openLeaderboard } from '@/components/ui/LeaderboardLayer'

/**
 * The 3D room's controls: a small cluster of round icon buttons in the top
 * right corner (sound, leaders, settings), each with a tooltip on hover and
 * keyboard focus. The neon sign in the room is the title, so there is none here.
 * The mobile bar below only shows if the 3D room ever renders on a narrow
 * screen (phones normally get TwoDToolbar instead).
 */
interface RoomHudProps {
  isConnected: boolean
  isHost: boolean
  playerCount: number
  smallBlind: number
  bigBlind: number
  phase: GamePhase | null
  settingsOpen: boolean
  onToggleSettings: () => void
  soundMuted?: boolean
  onToggleSound?: () => void
}

function SettingsGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true" focusable="false">
      <path
        d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  )
}

function SoundGlyph({ muted, className }: { muted: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true" focusable="false">
      <path
        d="M11 5 6 9H3.5a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1H6l5 4z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {muted ? (
        <path d="m15.8 9.3 5.4 5.4m0-5.4-5.4 5.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      ) : (
        <>
          <path d="M15.5 8.9a4.6 4.6 0 0 1 0 6.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M18.6 6a8.8 8.8 0 0 1 0 12" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </>
      )}
    </svg>
  )
}

function TrophyGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true" focusable="false">
      <path d="M7 4h10v5a5 5 0 0 1-10 0z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M7 6H4.5v1.5A3.5 3.5 0 0 0 7.6 11M17 6h2.5v1.5a3.5 3.5 0 0 1-3.1 3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 14v4M8 20.5h8M9.5 18h5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

function formatHudAmount(amount: number): string {
  return `$${amount.toLocaleString()}`
}

interface DockButtonProps {
  label: string
  tip: string
  className?: string
  pressed?: boolean
  expanded?: boolean
  onClick: () => void
  children: ReactNode
}

/** One round icon button. The tooltip is CSS (hover and keyboard focus); the aria-label names it. */
function DockButton({ label, tip, className = '', pressed, expanded, onClick, children }: DockButtonProps) {
  return (
    <button
      type="button"
      className={`hud-dock-btn ${className}`.trim()}
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      data-tip={tip}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export const RoomHud = memo(function RoomHud({
  isConnected,
  smallBlind,
  bigBlind,
  phase,
  settingsOpen,
  onToggleSettings,
  soundMuted = false,
  onToggleSound = () => {},
}: RoomHudProps) {
  return (
    <div className="room-hud" data-phase={phase ?? 'waiting'}>
      <div className="room-hud-mobile-bar">
        <div className="room-hud-mobile-topline">
          {/* The first slot holds the table chat button (rendered by PokerTable). */}
          <span className="room-hud-mobile-chat-slot" aria-hidden="true" />

          <div className="room-hud-mobile-identity">
            <div className="room-hud-mobile-game-pill">
              <span>NL Hold&apos;em</span>
            </div>
            <div className="room-hud-mobile-stakes">
              {formatHudAmount(smallBlind)} / {formatHudAmount(bigBlind)}
            </div>
          </div>

          <div className="room-hud-mobile-actions">
            <button
              type="button"
              className={`room-hud-mobile-sound ${soundMuted ? 'is-muted' : 'is-on'}`}
              aria-label={soundMuted ? 'Unmute table sounds' : 'Mute table sounds'}
              aria-pressed={soundMuted}
              onClick={onToggleSound}
            >
              <SoundGlyph muted={soundMuted} className="room-hud-mobile-sound-icon" />
            </button>
            <button
              type="button"
              className={`room-hud-mobile-settings ${settingsOpen ? 'is-open' : ''} ${isConnected ? 'is-live' : 'is-reconnecting'}`}
              aria-label={settingsOpen ? 'Close settings' : 'Open settings'}
              onClick={onToggleSettings}
            >
              <span className="room-hud-mobile-settings-icon-wrap" aria-hidden="true">
                <SettingsGlyph className="room-hud-mobile-settings-icon" />
              </span>
            </button>
          </div>
        </div>
      </div>

      <nav
        className="hud-dock"
        aria-label="Game menu"
        data-connected={isConnected ? 'true' : 'false'}
      >
        <DockButton
          label={soundMuted ? 'Unmute table sounds' : 'Mute table sounds'}
          tip={soundMuted ? 'Unmute sound' : 'Mute sound'}
          className={`is-sound ${soundMuted ? 'is-muted' : 'is-on'}`}
          pressed={soundMuted}
          onClick={onToggleSound}
        >
          <SoundGlyph muted={soundMuted} className="hud-dock-glyph" />
        </DockButton>
        <DockButton label="Open all-time leaders" tip="Leaders" className="is-leaders" onClick={openLeaderboard}>
          <TrophyGlyph className="hud-dock-glyph" />
        </DockButton>
        <DockButton
          label={settingsOpen ? 'Close settings' : 'Open settings'}
          tip={settingsOpen ? 'Close settings' : isConnected ? 'Settings' : 'Settings, reconnecting'}
          className={`is-settings ${settingsOpen ? 'is-open' : ''}`}
          expanded={settingsOpen}
          onClick={onToggleSettings}
        >
          <SettingsGlyph className="hud-dock-glyph" />
        </DockButton>
      </nav>
    </div>
  )
})
