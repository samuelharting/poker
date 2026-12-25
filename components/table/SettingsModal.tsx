'use client'

/** The table menu: one short page. Its own chunk: the table loads it once it is idle (see PokerTable). */

import React, { useEffect, useRef, useState } from 'react'
import type { SevenTwoBountyMode, TableState } from '@/lib/poker/types'
import type { PresenceState } from '@/hooks/usePresence'
import { normalizeSceneMode, type SceneMode } from '@/components/three/sceneMode'
import { clearThreeFallback, useThreeFallback } from '@/components/three/threeFallback'
import { useLadyLuckLook } from '@/lib/ladyLuckLook'
import { TWO_D_LAYOUT_QUERY, useMediaQuery } from '@/lib/layoutMode'
import { PEEK_STYLES_3D, PEEK_STYLE_3D_LABELS, usePeekStyle3D } from '@/lib/peekStyle'
import { BLIND_SCHEDULES, type BlindScheduleId } from '@/lib/poker/blindSchedule'
import { DEFAULT_LEDGER_SETTINGS } from '@/lib/poker/ledger'
import { formatRebuyCash, formatStackChips, getRebuyStatus, requestRebuy, type LedgerC2SMessage } from './LedgerPanel'
import { TurnStrip } from './PokerTable'
import { formatAmount } from './seatLabels'
import { SettingChoice, SettingNumber, SettingRow, SettingSelect, SettingSwitch } from './SettingsParts'
import { useShowGifs } from './TableGifs'
import type { TurnClock } from './turnClock'

export interface TableSettingsUpdate {
  smallBlind?: number
  bigBlind?: number
  startingStack?: number
  actionTimerDuration?: number
  autoStartDelay?: number
  rabbitHuntingEnabled?: boolean
  sevenTwoRuleEnabled?: boolean
  sevenTwoBountyPercent?: number
  sevenTwoBountyMode?: SevenTwoBountyMode
  funModeEnabled?: boolean
  blindSchedule?: BlindScheduleId
}

interface SettingsModalProps {
  /** 'closing' while the menu plays its exit (usePresence). */
  motionState?: PresenceState
  state: TableState
  yourId: string
  isHost: boolean
  isConnected: boolean
  suitColorMode: 'two' | 'four'
  sceneMode?: SceneMode
  /** The 3D table is on: how your hands look at your cards (2D has one plain flip). */
  showThreePeekStyle?: boolean
  soundMuted?: boolean
  soundVolume?: number
  /** Your turn only: the strip back to the table shows its countdown. */
  turnClock?: TurnClock
  /** To call on your turn: picks the timeout warning (auto-fold or auto-check). */
  turnToCall?: number
  onClose: () => void
  onSetSuitColorMode: (mode: 'two' | 'four') => void
  onSetSceneMode?: (mode: SceneMode) => void
  onSetSoundMuted?: (muted: boolean) => void
  onSetSoundVolume?: (volume: number) => void
  onUpdateSettings: (settings: TableSettingsUpdate) => void
  onAddBots: (count: number) => void
  onRemovePlayer: (targetId: string) => void
  onAdjustPlayerStack: (targetId: string, amount: number) => void
  onSendLedgerMessage?: (message: LedgerC2SMessage) => void
  onLeaveGame?: () => void
  /** New game: wipe the table back to a fresh one (the player confirms first). */
  onResetTable?: (options?: { confirmMidHand?: boolean }) => void
}

export function SettingsModal(props: SettingsModalProps) {
  const { motionState = 'open', state, yourId, isHost, isConnected, turnClock, turnToCall = 0, onClose, onLeaveGame, onResetTable } = props
  const [confirmingReset, setConfirmingReset] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogKeys(dialogRef, onClose)

  const inHand = state.phase === 'in_hand'
  // New game: anyone who joined (the host, players, the rail). The server checks the same.
  const canStartNewGame = isHost ||
    state.players.some(player => player.id === yourId) || state.lobbyPlayers.some(player => player.id === yourId)

  return (
    <div className="settings-modal-overlay" data-motion={motionState} onClick={onClose}>
      <div
        ref={dialogRef}
        className={`tm-dialog${isHost ? ' is-host' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-settings-dialog-title"
        tabIndex={-1}
        onClick={event => event.stopPropagation()}
      >
        <TurnStrip clock={turnClock} onClick={onClose} timeoutToCall={turnToCall} />
        <header className="tm-header">
          <h2 id="table-settings-dialog-title">Table menu</h2>
          <button type="button" className="tm-button" onClick={onClose}>Close</button>
        </header>
        <div className="tm-body">
          <YourSettings {...props} />
          {isHost && <GameSettings {...props} />}
        </div>
        {confirmingReset ? (
          <div className="tm-confirm" role="alertdialog" aria-labelledby="new-game-confirm-title">
            <strong id="new-game-confirm-title">Start a new game?</strong>
            <p>
              Chips and seats start over for everyone.
              {inHand ? ' The hand being played stops and nobody wins it.' : ''}
            </p>
            <div className="tm-footer">
              <button type="button" className="tm-button" onClick={() => setConfirmingReset(false)}>Cancel</button>
              <button
                type="button"
                className="tm-button is-danger"
                disabled={!isConnected}
                onClick={() => {
                  setConfirmingReset(false)
                  onResetTable?.({ confirmMidHand: inHand })
                }}
              >
                Start over
              </button>
            </div>
          </div>
        ) : (
          <footer className="tm-footer">
            {canStartNewGame && (
              <button type="button" className="tm-button" disabled={!isConnected} onClick={() => setConfirmingReset(true)}>New game</button>
            )}
            <button type="button" className="tm-button is-danger" onClick={onLeaveGame}>Leave game</button>
          </footer>
        )}
      </div>
    </div>
  )
}

/** For everyone, on this device only. */
function YourSettings({
  state,
  yourId,
  isConnected,
  suitColorMode,
  sceneMode = 'classic',
  showThreePeekStyle = false,
  soundMuted = false,
  soundVolume = 0.65,
  onSetSuitColorMode,
  onSetSceneMode,
  onSetSoundMuted,
  onSetSoundVolume,
}: SettingsModalProps) {
  const smallScreen = useMediaQuery(TWO_D_LAYOUT_QUERY)
  const fallback = useThreeFallback()
  const [peekStyle, setPeekStyle] = usePeekStyle3D()
  const [ladyLuckLook, setLadyLuckLook] = useLadyLuckLook()
  const [showGifs, setShowGifs] = useShowGifs()
  const rebuy = getRebuyStatus(state, yourId)
  const rebuyCash = formatRebuyCash(rebuy.amount, state.ledger?.settings.chipValue ?? 1)
  const volume = Math.round(Math.max(0, Math.min(1, soundVolume)) * 100)

  const chooseView = (view: '3d' | '2d') => {
    onSetSceneMode?.(normalizeSceneMode(view === '3d' ? 'classic' : 'chill'))
    if (view === '3d' && fallback) {
      // A fresh page gets a fresh GPU context (same as the on-table notice).
      clearThreeFallback()
      window.location.reload()
    }
  }

  return (
    <section className="tm-section tm-you" aria-labelledby="your-settings-title">
      <h3 id="your-settings-title">You</h3>
      {/* Below the buy-in but not broke: the cashier card only opens at zero. */}
      {rebuy.canRebuy && rebuy.row && (
        <SettingRow label="Buy more chips" help={`${formatStackChips(rebuy.amount)}${rebuyCash ? ` for ${rebuyCash}` : ''}`}>
          <button type="button" className="tm-button" disabled={!isConnected} onClick={requestRebuy}>Rebuy</button>
        </SettingRow>
      )}
      {/* Phones only have the 2D table. */}
      {!smallScreen && (
        <SettingRow label="Table" help={fallback ? '3D had a graphics problem. Pick it to try again.' : undefined}>
          <SettingChoice
            label="Table"
            value={fallback || sceneMode === 'chill' ? '2d' : '3d'}
            options={[{ value: '3d', label: '3D' }, { value: '2d', label: '2D' }]}
            onChange={chooseView}
          />
        </SettingRow>
      )}
      {/* The 3D table only. Anyone may pick; never saved (lib/ladyLuckLook.ts). */}
      {showThreePeekStyle && (
        <SettingRow label="Lady Luck's look" help="She stands by a player on a hot streak. Only your screen changes, until the next game.">
          <SettingChoice
            label="Lady Luck's look"
            value={ladyLuckLook}
            options={[{ value: 'new', label: 'New' }, { value: 'old', label: 'Old' }]}
            onChange={setLadyLuckLook}
          />
        </SettingRow>
      )}
      <SettingRow label="Suit colors">
        <SettingChoice
          label="Suit colors"
          value={suitColorMode}
          options={[{ value: 'two', label: '2 colors' }, { value: 'four', label: '4 colors' }]}
          onChange={onSetSuitColorMode}
        />
      </SettingRow>
      {showThreePeekStyle && (
        <SettingRow stacked label="How you look at your cards">
          <SettingChoice
            label="How you look at your cards"
            value={peekStyle}
            options={PEEK_STYLES_3D.map(style => ({ value: style, label: PEEK_STYLE_3D_LABELS[style].name, title: PEEK_STYLE_3D_LABELS[style].blurb }))}
            onChange={setPeekStyle}
          />
        </SettingRow>
      )}
      <SettingRow label="Sound">
        {!soundMuted && (
          <input
            type="range"
            className="tm-volume"
            min={0}
            max={100}
            value={volume}
            aria-label="Volume"
            onChange={event => onSetSoundVolume?.(Number(event.target.value) / 100)}
          />
        )}
        <SettingSwitch label="Sound" checked={!soundMuted} onChange={on => onSetSoundMuted?.(!on)} />
      </SettingRow>
      <SettingRow label="GIFs">
        <SettingSwitch label="GIFs" checked={showGifs} onChange={setShowGifs} />
      </SettingRow>
    </section>
  )
}

const REBUY_LIMITS = [1, 2, 3, 5, 10]
type BountyChoice = 'off' | SevenTwoBountyMode

/** Host only. Every change saves by itself; the server holds rule changes until the hand is over. */
function GameSettings({
  state,
  yourId,
  isConnected,
  onUpdateSettings,
  onAddBots,
  onRemovePlayer,
  onAdjustPlayerStack,
  onSendLedgerMessage,
}: SettingsModalProps) {
  const smallScreen = useMediaQuery(TWO_D_LAYOUT_QUERY)
  const [moreOpen, setMoreOpen] = useState(false)
  const queued = state.pendingTableSettings
  const smallBlind = queued?.smallBlind ?? state.smallBlind
  const bigBlind = queued?.bigBlind ?? state.bigBlind
  const startingStack = queued?.startingStack ?? state.startingStack
  const turnSeconds = Math.round((queued?.actionTimerDuration ?? state.actionTimerDuration) / 1000)
  const pauseSeconds = Math.round((queued?.autoStartDelay ?? state.autoStartDelay ?? 7000) / 1000)
  const bountyMode = queued?.sevenTwoBountyMode ?? state.sevenTwoBountyMode ?? 'small_blind'
  const bounty: BountyChoice = queued?.sevenTwoRuleEnabled ?? state.sevenTwoRuleEnabled ? bountyMode : 'off'
  const money = state.ledger?.settings ?? DEFAULT_LEDGER_SETTINGS
  const rebuys = !money.allowRebuys ? 'off' : String(money.maxRebuys)
  const rebuyLimits = [...new Set([...REBUY_LIMITS, ...(money.maxRebuys > 0 ? [money.maxRebuys] : [])])].sort((a, b) => a - b)
  const bots = state.players.filter(player => player.isBot)
  const lastBot = bots[bots.length - 1]

  const saveBlinds = (small: number, big: number) => {
    onUpdateSettings({
      smallBlind: small,
      bigBlind: big,
      // The server wants at least 10 big blinds in a starting stack.
      ...(startingStack < big * 10 ? { startingStack: big * 10 } : {}),
    })
  }

  return (
    <>
    <section className="tm-section tm-game" aria-labelledby="game-settings-title">
      <h3 id="game-settings-title">Game</h3>
      <SettingRow label="Blinds">
        <SettingNumber label="Small blind" value={smallBlind} min={1} max={1_000_000} disabled={!isConnected}
          onCommit={small => saveBlinds(small, small === smallBlind ? bigBlind : Math.max(bigBlind, small * 2))} />
        <span aria-hidden="true">/</span>
        <SettingNumber label="Big blind" value={bigBlind} min={smallBlind} max={1_000_000} disabled={!isConnected}
          onCommit={big => saveBlinds(smallBlind, big)} />
      </SettingRow>
      <SettingRow label="Blinds go up">
        <SettingSelect
          label="Blinds go up"
          value={state.blindSchedule ?? 'off'}
          options={BLIND_SCHEDULES.map(schedule => ({ value: schedule.id, label: BLIND_SPEED[schedule.id] }))}
          disabled={!isConnected}
          onChange={blindSchedule => onUpdateSettings({ blindSchedule })}
        />
      </SettingRow>
      <SettingRow label="Starting stack">
        <SettingNumber label="Starting stack" value={startingStack} min={bigBlind * 10} max={1_000_000_000} disabled={!isConnected}
          onCommit={next => onUpdateSettings({ startingStack: next })} />
      </SettingRow>
      <SettingRow label="Turn time (seconds)">
        <SettingNumber label="Turn time" value={turnSeconds} min={5} max={60} disabled={!isConnected}
          onCommit={next => onUpdateSettings({ actionTimerDuration: next * 1000 })} />
      </SettingRow>
      <SettingRow label="Rebuys">
        <SettingSelect
          label="Rebuys"
          value={rebuys}
          options={[
            { value: 'off', label: 'Off' },
            ...rebuyLimits.map(limit => ({ value: String(limit), label: `Up to ${limit} each` })),
            { value: '0', label: 'No limit' },
          ]}
          disabled={!isConnected}
          onChange={next => onSendLedgerMessage?.({
            type: 'update_table_settings',
            allowRebuys: next !== 'off',
            ...(next === 'off' ? {} : { maxRebuys: Number(next) }),
          })}
        />
      </SettingRow>
      <button type="button" className="tm-more" aria-expanded={moreOpen} onClick={() => setMoreOpen(open => !open)}>
        More
        <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      </button>
      {queued && <p className="tm-note" role="status">Changes start next hand.</p>}
    </section>
      {moreOpen && (
        <section className="tm-section tm-more-rows" aria-label="More game settings">
          <SettingRow label="7-2 bounty" help="Win with 7-2 and everyone pays you">
            {bounty === 'percent' && (
              <SettingNumber label="Bounty percent" value={queued?.sevenTwoBountyPercent ?? state.sevenTwoBountyPercent} min={0} max={100} step={0.5}
                disabled={!isConnected} onCommit={sevenTwoBountyPercent => onUpdateSettings({ sevenTwoBountyPercent })} />
            )}
            <SettingSelect<BountyChoice>
              label="7-2 bounty"
              value={bounty}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'small_blind', label: 'Small blind' },
                { value: 'percent', label: '% of buy-in' },
              ]}
              disabled={!isConnected}
              onChange={next => onUpdateSettings(next === 'off'
                ? { sevenTwoRuleEnabled: false }
                : { sevenTwoRuleEnabled: true, sevenTwoBountyMode: next })}
            />
          </SettingRow>
          <SettingRow label="Rabbit hunting" help="After a fold, show the cards that would have come">
            <SettingSwitch label="Rabbit hunting" checked={queued?.rabbitHuntingEnabled ?? state.rabbitHuntingEnabled} disabled={!isConnected}
              onChange={rabbitHuntingEnabled => onUpdateSettings({ rabbitHuntingEnabled })} />
          </SettingRow>
          <SettingRow label="Pause between hands (seconds)" help="Shorter when everyone folds">
            <SettingNumber label="Pause between hands" value={pauseSeconds} min={1} max={30} disabled={!isConnected}
              onCommit={next => onUpdateSettings({ autoStartDelay: next * 1000 })} />
          </SettingRow>
          {!smallScreen && (
            <SettingRow label="Drinking">
              <SettingSwitch label="Drinking" checked={state.funModeEnabled !== false} disabled={!isConnected}
                onChange={funModeEnabled => onUpdateSettings({ funModeEnabled })} />
            </SettingRow>
          )}
          <SettingRow label="End the night" help="Show everyone who pays who">
            <button type="button" className="tm-button" disabled={!isConnected || !state.ledger?.rows.length}
              onClick={() => onSendLedgerMessage?.({ type: 'settle_up' })}>
              Settle up
            </button>
          </SettingRow>
        </section>
      )}
    <section className="tm-section tm-people" aria-labelledby="game-people-title">
      <h3 id="game-people-title">Players</h3>
      <SettingRow label="Bots">
        <div className="tm-stepper">
          <button type="button" aria-label="Remove a bot" disabled={!isConnected || !lastBot} onClick={() => lastBot && onRemovePlayer(lastBot.id)}>−</button>
          <b aria-live="polite">{bots.length}</b>
          <button type="button" aria-label="Add a bot" disabled={!isConnected || state.players.length >= 8} onClick={() => onAddBots(1)}>+</button>
        </div>
      </SettingRow>
      <PlayerList state={state} yourId={yourId} isConnected={isConnected} onRemovePlayer={onRemovePlayer} onAdjustPlayerStack={onAdjustPlayerStack} />
    </section>
    </>
  )
}

const BLIND_SPEED: Record<BlindScheduleId, string> = {
  off: 'Never',
  steady: 'Every 30 min',
  turbo: 'Every 15 min',
  hyper: 'Every 5 min',
  two_hour: 'For a 2-hour game',
  one_hour: 'For a 1-hour game',
}

/** Everyone at the table: change their chips or send them away. */
function PlayerList({ state, yourId, isConnected, onRemovePlayer, onAdjustPlayerStack }: Pick<
  SettingsModalProps, 'state' | 'yourId' | 'isConnected' | 'onRemovePlayer' | 'onAdjustPlayerStack'
>) {
  const [open, setOpen] = useState<{ id: string; mode: 'chips' | 'remove' } | null>(null)
  const [amount, setAmount] = useState('')
  const toggle = (id: string, mode: 'chips' | 'remove') => {
    setOpen(current => (current?.id === id && current.mode === mode ? null : { id, mode }))
    setAmount(String(Math.max(state.bigBlind, 100)))
  }
  const chips = Math.floor(Number(amount))
  const validChips = isConnected && Number.isSafeInteger(chips) && chips > 0

  return (
    <ul className="tm-players" aria-label="Players">
      {state.lobbyPlayers.map(player => {
        const isYou = player.id === yourId
        const mode = open?.id === player.id ? open.mode : null
        return (
          <li key={player.id}>
            <span className="tm-player">
              <b>{isYou ? `${player.nickname} (you)` : player.nickname}</b>
              <small>{formatAmount(player.stack)}{player.isSpectator ? ', watching' : player.isConnected ? '' : ', away'}</small>
            </span>
            <button type="button" className="tm-button" aria-expanded={mode === 'chips'} aria-label={`Change ${player.nickname}'s chips`} onClick={() => toggle(player.id, 'chips')}>Chips</button>
            {!isYou && (
              <button type="button" className="tm-button" aria-expanded={mode === 'remove'} aria-label={`Remove ${player.nickname}`} onClick={() => toggle(player.id, 'remove')}>Remove</button>
            )}
            {mode === 'chips' && (
              <div className="tm-player-edit">
                <input className="tm-number" type="number" inputMode="numeric" min={1} value={amount} aria-label="Chip amount" onChange={event => setAmount(event.target.value)} />
                <button type="button" className="tm-button" disabled={!validChips} onClick={() => onAdjustPlayerStack(player.id, chips)}>Add</button>
                <button type="button" className="tm-button" disabled={!validChips || player.stack <= 0} onClick={() => onAdjustPlayerStack(player.id, -chips)}>Take</button>
              </div>
            )}
            {mode === 'remove' && (
              <div className="tm-player-edit">
                <span>{state.phase === 'in_hand' ? 'Their hand folds now.' : 'They lose their seat.'}</span>
                <button type="button" className="tm-button is-danger" disabled={!isConnected} onClick={() => { setOpen(null); onRemovePlayer(player.id) }}>Yes, remove</button>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Esc closes; Tab stays inside the dialog; focus goes back where it was on close. */
function useDialogKeys(dialogRef: React.RefObject<HTMLDivElement | null>, onClose: () => void) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    const node = dialogRef.current
    if (typeof document === 'undefined' || !node || typeof node.querySelectorAll !== 'function') return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    node.focus({ preventScroll: true })
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(node.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])'))
        .filter(element => element.getClientRects().length > 0)
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      const outside = !node.contains(active) || active === node
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKey, true)
    return () => {
      document.removeEventListener('keydown', handleKey, true)
      previous?.focus?.({ preventScroll: true })
    }
  }, [dialogRef])
}
