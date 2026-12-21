'use client'

/** The table menu. Its own chunk: the table loads it once it is idle (see PokerTable). */

import React, { type CSSProperties, useEffect, useRef, useState } from 'react'
import type { TableState, SevenTwoBountyMode } from '@/lib/poker/types'
import { useShowGifs } from './TableGifs'
import { SettingRow, SettingSegmented, SettingSwitch, TableRulesSummary, TableViewSetting } from './SettingsParts'
import { PeekStylePicker } from './PeekStylePicker'
import { LedgerPanel, type LedgerC2SMessage } from './LedgerPanel'
import { AVATAR_CELEBRATION_OPTIONS, AVATAR_IDLE_TELL_OPTIONS, AVATAR_PERSON_OPTIONS, DEFAULT_PLAYER_AVATAR_CUSTOMIZATION, type PlayerAvatarCustomization, type PlayerAvatarPerson } from '@/lib/profile'
import { ROCKETBOX_AVATAR_MODELS, rocketboxPortraitPath } from '@/components/three/avatarModelCatalog'
import type { PresenceState } from '@/hooks/usePresence'
import type { TurnClock } from './turnClock'
import type { SceneMode } from '@/components/three/sceneMode'
import { BLIND_SCHEDULES, getBlindSchedule, getRaisedSmallBlind, type BlindScheduleId } from '@/lib/poker/blindSchedule'
import { TWO_D_LAYOUT_QUERY, useMediaQuery } from '@/lib/layoutMode'
import { formatAmount, getSeatInitials, getSeatTone } from './seatLabels'
import { STAT_HINTS, STAT_LABELS, TurnStrip, buildPlayerManagementTags, formatPlayerStatsSummary, getLobbyStatusLabel, type FeedbackTone } from './PokerTable'

export function canSaveTableSettings({
  isConnected,
  hasSettingsChanges,
}: {
  isConnected: boolean
  hasSettingsChanges: boolean
  phase?: TableState['phase']
}): boolean {
  return isConnected && hasSettingsChanges
}

/** Settings > My view: this browser's "Show GIFs" choice (default on). */
function ShowGifsSetting() {
  const [showGifs, setShowGifs] = useShowGifs()
  return (
    <SettingRow label="Show GIFs" help="GIFs players send pop up over their seat for a few seconds.">
      <SettingSwitch label="Show GIFs" checked={showGifs} onChange={setShowGifs} />
    </SettingRow>
  )
}

function formatAvatarChoice(value: string): string {
  return value
    .split('_')
    .map(word => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ')
}

function AvatarChoiceGroup<T extends string>({
  legend,
  value,
  options,
  onChange,
  disabledNote,
}: {
  legend: string
  value: T
  options: readonly T[]
  onChange: (value: T) => void
  /** Greys the group out with this note (options that do not fit the realistic players). */
  disabledNote?: string
}) {
  return (
    <fieldset className="avatar-choice-group" disabled={Boolean(disabledNote)} aria-disabled={disabledNote ? true : undefined} style={disabledNote ? { opacity: 0.45 } : undefined}>
      <legend>{legend}{disabledNote ? <span className="avatar-choice-note"> ({disabledNote})</span> : null}</legend>
      <div className="avatar-choice-options">
        {options.map(option => (
          <button
            key={option}
            type="button"
            className={`avatar-choice ${value === option ? 'is-active' : ''}`}
            data-option={option}
            aria-pressed={value === option}
            onClick={() => onChange(option)}
          >
            {formatAvatarChoice(option)}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/** The realistic people, in picker order (four men, four women). */
const PERSON_PICKER_ORDER = AVATAR_PERSON_OPTIONS

function personLabel(person: PlayerAvatarPerson | undefined): string {
  return person ? ROCKETBOX_AVATAR_MODELS[person].label : 'Surprise me'
}

function buildAvatarSummary(avatar: PlayerAvatarCustomization): string {
  return [
    personLabel(avatar.person),
    `${formatAvatarChoice(avatar.idleTell)} tell`,
    `${formatAvatarChoice(avatar.celebration)} win`,
  ].join(' · ')
}

/** A person's portrait, or their initials when the picture is missing. */
function AvatarPortrait({ person, style }: { person: PlayerAvatarPerson; style: CSSProperties }) {
  const [failedPerson, setFailedPerson] = useState<PlayerAvatarPerson | null>(null)
  if (failedPerson === person) {
    return <span className="avatar-portrait-fallback" aria-hidden="true">{getSeatInitials(personLabel(person))}</span>
  }
  return (
    <img
      src={rocketboxPortraitPath(person)}
      alt=""
      width={80}
      height={100}
      loading="lazy"
      style={style}
      onError={() => setFailedPerson(person)}
    />
  )
}

/**
 * Pick your person: the eight realistic players as portraits (seated in the
 * basement light, see scripts/capture-rocketbox-portraits.mjs), plus "Surprise
 * me" (no pick: the table chooses). Two players who pick the same person: the
 * one seated first keeps them (see assignRealisticPeople).
 */
function AvatarPersonPicker({
  value,
  onChange,
}: {
  value: PlayerAvatarPerson | undefined
  onChange: (value: PlayerAvatarPerson | undefined) => void
}) {
  return (
    <fieldset className="avatar-choice-group avatar-person-group">
      <legend>Pick your person</legend>
      <div
        className="avatar-person-grid"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 8 }}
      >
        {PERSON_PICKER_ORDER.map(person => (
          <button
            key={person}
            type="button"
            className={`avatar-choice avatar-person-choice ${value === person ? 'is-active' : ''}`}
            data-option={person}
            aria-pressed={value === person}
            onClick={() => onChange(person)}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 4, padding: 4, height: 'auto', borderRadius: 10 }}
          >
            <AvatarPortrait person={person} style={{ width: '100%', height: 'auto', aspectRatio: '4 / 5', objectFit: 'cover', borderRadius: 6, display: 'block' }} />
            <span style={{ fontSize: 11, lineHeight: 1.2, textAlign: 'center' }}>{ROCKETBOX_AVATAR_MODELS[person].label}</span>
          </button>
        ))}
        <button
          type="button"
          className={`avatar-choice avatar-person-choice ${value === undefined ? 'is-active' : ''}`}
          data-option="surprise"
          aria-pressed={value === undefined}
          onClick={() => onChange(undefined)}
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, padding: 4, height: 'auto', minHeight: 120, borderRadius: 10 }}
        >
          <span aria-hidden="true" style={{ fontSize: 28, lineHeight: 1 }}>?</span>
          <span style={{ fontSize: 11, lineHeight: 1.2, textAlign: 'center' }}>Surprise me</span>
        </button>
      </div>
    </fieldset>
  )
}

function AvatarLookPreview({ avatar }: { avatar: PlayerAvatarCustomization }) {
  const summary = buildAvatarSummary(avatar)

  return (
    <div className="avatar-look-card">
      <div
        className="avatar-preview-figure"
        role="img"
        aria-label={`Avatar preview: ${summary}`}
        data-person={avatar.person ?? 'surprise'}
        style={{ overflow: 'hidden' }}
      >
        {avatar.person ? (
          <AvatarPortrait person={avatar.person} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
        ) : (
          <div aria-hidden="true" style={{ display: 'grid', placeItems: 'center', width: '100%', height: '100%', fontSize: 40 }}>?</div>
        )}
      </div>
      <div className="avatar-look-copy">
        <span className="settings-section-title">Your seat</span>
        <strong>{personLabel(avatar.person)}</strong>
        <p aria-live="polite">{summary}</p>
      </div>
    </div>
  )
}

export function SettingsModal({
  state,
  yourId,
  isHost,
  isConnected,
  suitColorMode,
  sceneMode = 'classic',
  showThreePeekStyle = false,
  soundMuted = false,
  soundVolume = 0.65,
  avatarCustomization = DEFAULT_PLAYER_AVATAR_CUSTOMIZATION,
  onClose,
  onSetSuitColorMode,
  onSetSceneMode = () => {},
  onSetSoundMuted = () => {},
  onSetSoundVolume = () => {},
  onUpdateAvatar = () => {},
  onUpdateSettings,
  onRemovePlayer,
  onAdjustPlayerStack,
  onSetPlayerSpectator,
  onLeaveGame = () => {},
  onResetTable = () => {},
  onFeedback,
  onSendLedgerMessage,
  turnClock,
  turnToCall = 0,
  motionState = 'open',
}: {
  /** 'closing' while the menu plays its exit (usePresence). */
  motionState?: PresenceState
  state: TableState
  yourId: string
  isHost: boolean
  isConnected: boolean
  onSendLedgerMessage?: (message: LedgerC2SMessage) => void
  /** Set while it is your turn: the clock stays in sight and one tap gets back to the table. */
  /** Your turn only: the strip back to the table shows its countdown. */
  turnClock?: TurnClock
  /** Last seconds of your turn: what the clock will do (e.g. "Auto-fold in 4s"). */
  /** To call on your turn: picks the timeout warning (auto-fold or auto-check). */
  turnToCall?: number
  suitColorMode: 'two' | 'four'
  sceneMode?: SceneMode
  /** The 3D table is on: show the 3D card peek setting (2D has none, it always flips). */
  showThreePeekStyle?: boolean
  soundMuted?: boolean
  soundVolume?: number
  avatarCustomization?: PlayerAvatarCustomization
  onClose: () => void
  onSetSuitColorMode: (mode: 'two' | 'four') => void
  onSetSceneMode?: (mode: SceneMode) => void
  onSetSoundMuted?: (muted: boolean) => void
  onSetSoundVolume?: (volume: number) => void
  onUpdateAvatar?: (avatar: PlayerAvatarCustomization) => void
  onUpdateSettings: (settings: {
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
  }) => void
  onRemovePlayer: (targetId: string) => void
  onAdjustPlayerStack: (targetId: string, amount: number) => void
  onSetPlayerSpectator: (targetId: string, spectator: boolean) => void
  onLeaveGame?: () => void
  /** New game: wipe the table back to a fresh one (the player confirms first). */
  onResetTable?: (options?: { confirmMidHand?: boolean }) => void
  onFeedback: (message: string, tone?: FeedbackTone) => void
}) {
  type NumericDraftValue = number | ''
  type NumericSettingsDraftKey =
    | 'smallBlind'
    | 'bigBlind'
    | 'startingStack'
    | 'actionTimerSeconds'
    | 'autoStartDelaySeconds'
    | 'sevenTwoBountyPercent'

  const [activeTab, setActiveTab] = useState<SettingsTabId>('view')
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [chipDrafts, setChipDrafts] = useState<Record<string, NumericDraftValue>>({})
  const [avatarDraft, setAvatarDraft] = useState<PlayerAvatarCustomization>(() => ({
    ...avatarCustomization,
  }))
  const configuredSettings = {
    smallBlind: state.pendingTableSettings?.smallBlind ?? state.smallBlind,
    bigBlind: state.pendingTableSettings?.bigBlind ?? state.bigBlind,
    startingStack: state.pendingTableSettings?.startingStack ?? state.startingStack,
    actionTimerDuration: state.pendingTableSettings?.actionTimerDuration ?? state.actionTimerDuration,
    autoStartDelay: state.pendingTableSettings?.autoStartDelay ?? state.autoStartDelay ?? 7000,
    rabbitHuntingEnabled: state.pendingTableSettings?.rabbitHuntingEnabled ?? state.rabbitHuntingEnabled,
    sevenTwoRuleEnabled: state.pendingTableSettings?.sevenTwoRuleEnabled ?? state.sevenTwoRuleEnabled,
    sevenTwoBountyPercent: state.pendingTableSettings?.sevenTwoBountyPercent ?? state.sevenTwoBountyPercent,
    // Missing means the server default: one small blind from each player.
    sevenTwoBountyMode: (state.pendingTableSettings?.sevenTwoBountyMode ?? state.sevenTwoBountyMode ?? 'small_blind') as SevenTwoBountyMode,
  }
  const [draft, setDraft] = useState<{
    smallBlind: NumericDraftValue
    bigBlind: NumericDraftValue
    startingStack: NumericDraftValue
    actionTimerSeconds: NumericDraftValue
    autoStartDelaySeconds: NumericDraftValue
    rabbitHuntingEnabled: boolean
    sevenTwoRuleEnabled: boolean
    sevenTwoBountyPercent: NumericDraftValue
    sevenTwoBountyMode: SevenTwoBountyMode
  }>(() => ({
    sevenTwoBountyMode: configuredSettings.sevenTwoBountyMode,
    smallBlind: configuredSettings.smallBlind,
    bigBlind: configuredSettings.bigBlind,
    startingStack: configuredSettings.startingStack,
    actionTimerSeconds: Math.max(1, Math.floor(configuredSettings.actionTimerDuration / 1000)),
    autoStartDelaySeconds: Math.max(1, Math.floor(configuredSettings.autoStartDelay / 1000)),
    rabbitHuntingEnabled: configuredSettings.rabbitHuntingEnabled,
    sevenTwoRuleEnabled: configuredSettings.sevenTwoRuleEnabled,
    sevenTwoBountyPercent: configuredSettings.sevenTwoBountyPercent,
  }))

  useEffect(() => {
    setDraft({
      smallBlind: configuredSettings.smallBlind,
      bigBlind: configuredSettings.bigBlind,
      startingStack: configuredSettings.startingStack,
      actionTimerSeconds: Math.max(1, Math.floor(configuredSettings.actionTimerDuration / 1000)),
      autoStartDelaySeconds: Math.max(1, Math.floor(configuredSettings.autoStartDelay / 1000)),
      rabbitHuntingEnabled: configuredSettings.rabbitHuntingEnabled,
      sevenTwoRuleEnabled: configuredSettings.sevenTwoRuleEnabled,
      sevenTwoBountyPercent: configuredSettings.sevenTwoBountyPercent,
      sevenTwoBountyMode: configuredSettings.sevenTwoBountyMode,
    })
  }, [
    configuredSettings.actionTimerDuration,
    configuredSettings.autoStartDelay,
    configuredSettings.bigBlind,
    configuredSettings.rabbitHuntingEnabled,
    configuredSettings.sevenTwoBountyPercent,
    configuredSettings.sevenTwoBountyMode,
    configuredSettings.sevenTwoRuleEnabled,
    configuredSettings.smallBlind,
    configuredSettings.startingStack,
  ])

  useEffect(() => {
    setAvatarDraft({ ...avatarCustomization })
  }, [
    avatarCustomization.celebration,
    avatarCustomization.glasses,
    avatarCustomization.hat,
    avatarCustomization.idleTell,
    avatarCustomization.jacket,
    avatarCustomization.jacketColor,
    avatarCustomization.modelKey,
    avatarCustomization.person,
  ])

  const hasSettingsChanges =
    draft.smallBlind !== configuredSettings.smallBlind ||
    draft.bigBlind !== configuredSettings.bigBlind ||
    draft.startingStack !== configuredSettings.startingStack ||
    Number(draft.actionTimerSeconds) * 1000 !== configuredSettings.actionTimerDuration ||
    Number(draft.autoStartDelaySeconds) * 1000 !== configuredSettings.autoStartDelay ||
    draft.rabbitHuntingEnabled !== configuredSettings.rabbitHuntingEnabled ||
    draft.sevenTwoRuleEnabled !== configuredSettings.sevenTwoRuleEnabled ||
    draft.sevenTwoBountyPercent !== configuredSettings.sevenTwoBountyPercent ||
    draft.sevenTwoBountyMode !== configuredSettings.sevenTwoBountyMode
  const hasAvatarChanges =
    avatarDraft.modelKey !== avatarCustomization.modelKey ||
    avatarDraft.person !== avatarCustomization.person ||
    avatarDraft.hat !== avatarCustomization.hat ||
    avatarDraft.glasses !== avatarCustomization.glasses ||
    avatarDraft.jacket !== avatarCustomization.jacket ||
    avatarDraft.jacketColor !== avatarCustomization.jacketColor ||
    avatarDraft.idleTell !== avatarCustomization.idleTell ||
    avatarDraft.celebration !== avatarCustomization.celebration
  const canSaveSettings = canSaveTableSettings({
    isConnected,
    hasSettingsChanges,
    phase: state.phase,
  })
  const resetGeneralDraft = () => setDraft({
    smallBlind: configuredSettings.smallBlind,
    bigBlind: configuredSettings.bigBlind,
    startingStack: configuredSettings.startingStack,
    actionTimerSeconds: Math.max(1, Math.floor(configuredSettings.actionTimerDuration / 1000)),
    autoStartDelaySeconds: Math.max(1, Math.floor(configuredSettings.autoStartDelay / 1000)),
    rabbitHuntingEnabled: configuredSettings.rabbitHuntingEnabled,
    sevenTwoRuleEnabled: configuredSettings.sevenTwoRuleEnabled,
    sevenTwoBountyPercent: configuredSettings.sevenTwoBountyPercent,
    sevenTwoBountyMode: configuredSettings.sevenTwoBountyMode,
  })

  const updateNumericDraft = (field: NumericSettingsDraftKey, value: string) => {
    const parsedValue = value === '' ? '' : Number(value)
    setDraft(current => ({
      ...current,
      [field]: typeof parsedValue === 'number' && !Number.isFinite(parsedValue) ? '' : parsedValue,
    }))
  }

  const getPlayerChipDraft = (playerId: string): NumericDraftValue => {
    if (Object.prototype.hasOwnProperty.call(chipDrafts, playerId)) {
      return chipDrafts[playerId]
    }

    return Math.max(state.bigBlind, 100)
  }

  const applyRuleSetting = (next: {
    rabbitHuntingEnabled?: boolean
    sevenTwoRuleEnabled?: boolean
    sevenTwoBountyMode?: SevenTwoBountyMode
  }) => {
    setDraft(current => ({ ...current, ...next }))
  }

  const saveGeneralSettings = () => {
    if (!canSaveSettings) {
      return
    }

    const numericDrafts = [
      draft.smallBlind,
      draft.bigBlind,
      draft.startingStack,
      draft.actionTimerSeconds,
      draft.autoStartDelaySeconds,
      draft.sevenTwoBountyPercent,
    ]
    if (numericDrafts.some(value => value === '' || !Number.isFinite(value))) {
      onFeedback('Enter a number in every numeric setting before saving.', 'error')
      return
    }

    const smallBlind = Math.max(1, Math.floor(Number(draft.smallBlind)))
    const bigBlind = Math.max(smallBlind, Math.floor(Number(draft.bigBlind)))
    // Rising blinds outgrow the 10-big-blind minimum on their own: only hold the
    // host to it when they change the stack or the big blind themselves.
    const stackOrBlindChanged = Number(draft.startingStack) !== configuredSettings.startingStack ||
      bigBlind !== configuredSettings.bigBlind
    const startingStack = stackOrBlindChanged
      ? Math.max(bigBlind * 10, Math.floor(Number(draft.startingStack)))
      : configuredSettings.startingStack
    const actionTimerDuration = Math.min(60000, Math.max(5000, Math.floor(Number(draft.actionTimerSeconds)) * 1000))
    const autoStartDelay = Math.min(30000, Math.max(1000, Math.floor(Number(draft.autoStartDelaySeconds)) * 1000))
    const sevenTwoBountyPercent = Math.min(100, Math.max(0, Number(draft.sevenTwoBountyPercent)))

    onUpdateSettings({
      smallBlind,
      bigBlind,
      startingStack,
      actionTimerDuration,
      autoStartDelay,
      rabbitHuntingEnabled: draft.rabbitHuntingEnabled,
      sevenTwoRuleEnabled: draft.sevenTwoRuleEnabled,
      sevenTwoBountyPercent,
      sevenTwoBountyMode: draft.sevenTwoBountyMode,
    })
  }

  const saveAvatar = () => {
    if (!isConnected) {
      onFeedback('Reconnect to the table before saving your avatar.', 'error')
      return
    }
    if (!hasAvatarChanges) {
      return
    }

    onUpdateAvatar({ ...avatarDraft })
  }

  const smallScreen = useMediaQuery(TWO_D_LAYOUT_QUERY)
  const tabs: Array<{ id: SettingsTabId; label: string; host?: boolean; group: 'you' | 'table' }> = [
    { id: 'view', label: 'My view', group: 'you' },
    { id: 'sound', label: 'Sound', group: 'you' },
    { id: 'avatar', label: 'My avatar', group: 'you' },
    { id: 'rules', label: isHost ? 'Game rules' : 'Table rules', host: isHost, group: 'table' },
    { id: 'players', label: `Players (${state.lobbyPlayers.length})`, host: isHost, group: 'table' },
    ...(isHost && !smallScreen ? [{ id: 'table' as const, label: 'Table tools', host: true, group: 'table' as const }] : []),
    { id: 'ledger', label: 'Leaderboard', group: 'table' },
  ]
  const currentTab = tabs.some(tab => tab.id === activeTab) ? activeTab : 'view'

  // Esc closes; Tab stays inside the dialog; focus goes back where it was on close.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const node = dialogRef.current
    if (!node || typeof node.querySelector !== 'function') return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    node.querySelector<HTMLElement>('.sm-tab[aria-selected="true"]')?.focus({ preventScroll: true })
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(node.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      )).filter(element => element.getClientRects().length > 0)
      if (focusable.length === 0) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      const active = document.activeElement
      if (event.shiftKey && (active === first || !node.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !node.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKey, true)
    return () => {
      document.removeEventListener('keydown', handleKey, true)
      previous?.focus?.({ preventScroll: true })
    }
  }, [])

  const focusTab = (index: number) => {
    const next = tabs[(index + tabs.length) % tabs.length]!
    setActiveTab(next.id)
    if (typeof document !== 'undefined') document.getElementById(`settings-tab-${next.id}`)?.focus()
  }
  const handleTabKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault()
      focusTab(index + 1)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault()
      focusTab(index - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusTab(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusTab(tabs.length - 1)
    }
  }

  const numberField = (
    label: string,
    field: NumericSettingsDraftKey,
    limits: { min?: number; max?: number; step?: number }
  ) => (
    <label className="sm-field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={limits.min}
        max={limits.max}
        step={limits.step ?? 1}
        value={draft[field]}
        disabled={!isConnected}
        onChange={event => updateNumericDraft(field, event.target.value)}
      />
    </label>
  )

  const schedule = getBlindSchedule(state.blindSchedule)
  const nextBlindsCopy = state.nextBlindsUpAt
    ? (() => {
        const nextSmall = getRaisedSmallBlind(state.smallBlind, schedule.raiseSteps)
        const minutes = Math.max(0, Math.ceil((state.nextBlindsUpAt - Date.now()) / 60_000))
        return ` Next: ${nextSmall.toLocaleString()}/${(nextSmall * 2).toLocaleString()} in about ${minutes} min.`
      })()
    : ''

  const rulesSaveStatus = !isConnected
    ? 'Reconnect to save.'
    : state.phase === 'in_hand'
      ? state.pendingTableSettings && !hasSettingsChanges
        ? 'Settings saved. They’ll apply automatically next hand.'
        : state.pendingTableSettings
          ? 'Save to replace the settings queued for next hand.'
          : 'Save now and changes will apply automatically next hand.'
      : hasSettingsChanges
        ? 'You have changes that are not saved yet.'
        : 'Everything is saved.'

  const me = state.players.find(player => player.id === yourId) ??
    state.lobbyPlayers.find(player => player.id === yourId)
  // New game: anyone who joined (the host, players, the rail). The server checks the same.
  const canStartNewGame = isHost || Boolean(me && !me.isBot)

  const panelHead = (title: string, intro: string) => (
    <div className="sm-panel-head">
      <h2 className="sm-panel-title">{title}</h2>
      <p className="sm-panel-intro">{intro}</p>
    </div>
  )

  return (
    <div className="settings-modal-overlay" data-motion={motionState} onClick={onClose}>
      <div
        ref={dialogRef}
        className="settings-modal sm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-settings-dialog-title"
        onClick={event => event.stopPropagation()}
      >
        <TurnStrip clock={turnClock} onClick={onClose} timeoutToCall={turnToCall} />
        <div className="sm-header">
          <div className="sm-heading">
            <div id="table-settings-dialog-title" className="sm-title"><span className="sm-title-table">Table </span><span>menu</span></div>
            <div className="sm-subtitle">{isHost ? 'You are the host of this table' : 'Your settings for this table'}</div>
          </div>
          <div className="sm-header-actions">
            {canStartNewGame && (
              <button
                type="button"
                className="btn-subtle sm-new-game"
                aria-expanded={confirmingReset}
                onClick={() => setConfirmingReset(current => !current)}
                disabled={!isConnected}
              >
                New game
              </button>
            )}
            <button
              type="button"
              className="btn-subtle btn-subtle-danger sm-leave"
              onClick={onLeaveGame}
              disabled={!isConnected}
            >
              Leave game
            </button>
            <button type="button" className="btn-subtle settings-close" onClick={onClose}>
              Close
            </button>
          </div>
        </div>

        {canStartNewGame && confirmingReset && (
          <div className="sm-new-game-confirm" role="alertdialog" aria-labelledby="new-game-confirm-title">
            <p id="new-game-confirm-title" className="sm-new-game-title">Start a new game?</p>
            <p className="sm-new-game-help">
              This resets chips and seats for everyone.
              {state.phase === 'in_hand' ? ' The hand being played stops now and nobody wins it.' : ''}
              {' '}Hand count, bots, scores, drinks and the pill start over too. Everyone picks a seat again.
            </p>
            <div className="sm-inline">
              <button
                type="button"
                className="btn-subtle btn-subtle-danger"
                disabled={!isConnected}
                onClick={() => {
                  setConfirmingReset(false)
                  onResetTable({ confirmMidHand: state.phase === 'in_hand' })
                }}
              >
                {state.phase === 'in_hand' ? 'End this hand and start over' : 'Yes, start a new game'}
              </button>
              <button type="button" className="btn-subtle" onClick={() => setConfirmingReset(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="sm-body">
          <nav className="sm-rail" aria-label="Table menu sections">
            <div className="sm-tablist" role="tablist" aria-orientation="vertical" aria-label="Table menu sections">
              {tabs.map((tab, index) => (
                <React.Fragment key={tab.id}>
                  {(index === 0 || tabs[index - 1]!.group !== tab.group) && (
                    <div className="sm-rail-label" aria-hidden="true">{tab.group === 'you' ? 'You' : 'This table'}</div>
                  )}
                  <button
                    type="button"
                    role="tab"
                    id={`settings-tab-${tab.id}`}
                    aria-selected={currentTab === tab.id}
                    aria-controls="settings-tab-panel"
                    tabIndex={currentTab === tab.id ? 0 : -1}
                    className={`sm-tab ${currentTab === tab.id ? 'is-active' : ''}`}
                    data-tab={tab.id}
                    data-host={tab.host ? 'true' : undefined}
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={event => handleTabKey(event, index)}
                  >
                    {tab.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </nav>

          <div className="sm-main">
            <div
              className="sm-panel"
              role="tabpanel"
              id="settings-tab-panel"
              aria-labelledby={`settings-tab-${currentTab}`}
              data-panel={currentTab}
            >
              {currentTab === 'view' && (
                <>
                  {panelHead('My view', 'Only changes what you see on this device.')}
                  <section className="sm-group">
                    <h3 className="sm-group-title">Table view</h3>
                    <TableViewSetting sceneMode={sceneMode} onSetSceneMode={onSetSceneMode} />
                  </section>
                  <section className="sm-group">
                    <h3 className="sm-group-title">Cards</h3>
                    <div className="sm-card">
                      <SettingRow label="Card colors" help="Four colors make flushes easier to spot.">
                        <SettingSegmented
                          label="Card colors"
                          value={suitColorMode}
                          options={[
                            { value: 'two', label: '2-color suits' },
                            { value: 'four', label: '4-color suits' },
                          ]}
                          onChange={onSetSuitColorMode}
                        />
                      </SettingRow>
                      {showThreePeekStyle && <PeekStylePicker />}
                    </div>
                  </section>
                  <section className="sm-group">
                    <h3 className="sm-group-title">Extras</h3>
                    <div className="sm-card">
                      <ShowGifsSetting />
                    </div>
                  </section>
                </>
              )}

              {currentTab === 'sound' && (
                <>
                  {panelHead('Sound', 'Card, chip and action sounds. Only on this device.')}
                  <section className="sm-group">
                    <div className="sm-card">
                      <SettingRow label="Table sounds" help="You can also mute from the speaker button on the table.">
                        <SettingSwitch label="Table sounds" checked={!soundMuted} onChange={on => onSetSoundMuted(!on)} />
                      </SettingRow>
                      <label
                        className="sm-volume"
                        data-muted={soundMuted ? 'true' : 'false'}
                        style={{ ['--volume-fill' as string]: `${Math.round(Math.max(0, Math.min(1, soundVolume)) * 100)}%` } as CSSProperties}
                      >
                        <span>Volume {Math.round(Math.max(0, Math.min(1, soundVolume)) * 100)}%</span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={Math.round(Math.max(0, Math.min(1, soundVolume)) * 100)}
                          aria-label="Table sound volume"
                          onChange={event => onSetSoundVolume(Number(event.target.value) / 100)}
                        />
                      </label>
                    </div>
                  </section>
                </>
              )}

              {currentTab === 'avatar' && (
                <>
                  {panelHead('My avatar', 'Pick who you sit as, a habit while you wait, and how you celebrate. Nothing changes until you save.')}
                  <div className="avatar-settings-body sm-avatar">
                    <section className="settings-section avatar-settings-intro">
                      <AvatarLookPreview avatar={avatarDraft} />
                    </section>
                    <section className="settings-section avatar-customizer-section" aria-label="Avatar options">
                      <AvatarPersonPicker
                        value={avatarDraft.person}
                        onChange={person => setAvatarDraft(current => {
                          const { person: _previous, ...rest } = current
                          return person ? { ...rest, person } : rest
                        })}
                      />
                      <AvatarChoiceGroup
                        legend="Idle tell"
                        value={avatarDraft.idleTell}
                        options={AVATAR_IDLE_TELL_OPTIONS}
                        onChange={idleTell => setAvatarDraft(current => ({ ...current, idleTell }))}
                      />
                      <AvatarChoiceGroup
                        legend="Win celebration"
                        value={avatarDraft.celebration}
                        options={AVATAR_CELEBRATION_OPTIONS}
                        onChange={celebration => setAvatarDraft(current => ({ ...current, celebration }))}
                      />
                    </section>
                  </div>
                </>
              )}

              {currentTab === 'rules' && isHost && (
                <>
                  {panelHead('Game rules', state.phase === 'in_hand'
                    ? 'Press Save and the new rules start next hand.'
                    : 'Press Save at the bottom to use your changes.')}
                  <section className="sm-group">
                    <h3 className="sm-group-title">Blinds</h3>
                    <div className="sm-card">
                      <div className="sm-fields">
                        {numberField('Small blind', 'smallBlind', { min: 1 })}
                        {numberField('Big blind', 'bigBlind', { min: 1 })}
                      </div>
                      <SettingRow
                        stacked
                        label={<>Blinds go up <span className="sm-tag">Changes right away</span></>}
                        help={`${schedule.description}${nextBlindsCopy}`}
                      >
                        <SettingSegmented
                          label="Blinds go up"
                          value={(state.blindSchedule ?? 'off') as BlindScheduleId}
                          options={BLIND_SCHEDULES.map(option => ({ value: option.id, label: option.label, title: option.description }))}
                          disabled={!isConnected}
                          onChange={blindSchedule => onUpdateSettings({ blindSchedule })}
                        />
                      </SettingRow>
                    </div>
                  </section>
                  <section className="sm-group">
                    <h3 className="sm-group-title">Chips and timing</h3>
                    <div className="sm-card">
                      <div className="sm-fields sm-fields-3">
                        {numberField('Starting stack', 'startingStack', { min: 10, step: 10 })}
                        {numberField('Turn timer (seconds)', 'actionTimerSeconds', { min: 5, max: 60 })}
                        {numberField('Pause between hands (seconds)', 'autoStartDelaySeconds', { min: 1, max: 30 })}
                      </div>
                    </div>
                  </section>
                  <section className="sm-group">
                    <h3 className="sm-group-title">House rules</h3>
                    <div className="sm-card">
                      <SettingRow label="Rabbit hunting" help="On: when everyone folds, the cards that would have come are dealt on the board, marked Rabbit. They never change who won.">
                        <SettingSwitch
                          label="Rabbit hunting"
                          checked={draft.rabbitHuntingEnabled}
                          onChange={rabbitHuntingEnabled => applyRuleSetting({ rabbitHuntingEnabled })}
                        />
                      </SettingRow>
                      <SettingRow label="7-2 bounty" help="Win a hand holding 7-2 and the other players pay you a bounty.">
                        <SettingSwitch
                          label="7-2 bounty"
                          checked={draft.sevenTwoRuleEnabled}
                          onChange={sevenTwoRuleEnabled => applyRuleSetting({ sevenTwoRuleEnabled })}
                        />
                      </SettingRow>
                      {draft.sevenTwoRuleEnabled && (
                        <SettingRow stacked className="sm-subrow" label="Bounty size">
                          <SettingSegmented
                            label="Bounty size"
                            value={draft.sevenTwoBountyMode}
                            options={[
                              { value: 'small_blind', label: '1 small blind from each player' },
                              { value: 'percent', label: '% of the buy-in' },
                            ]}
                            onChange={sevenTwoBountyMode => applyRuleSetting({ sevenTwoBountyMode })}
                          />
                          {draft.sevenTwoBountyMode === 'percent' && (
                            <div className="sm-fields">
                              {numberField('Bounty % of buy-in', 'sevenTwoBountyPercent', { min: 0, max: 100, step: 0.5 })}
                            </div>
                          )}
                        </SettingRow>
                      )}
                    </div>
                  </section>
                </>
              )}

              {currentTab === 'rules' && !isHost && (
                <>
                  {panelHead('Table rules', 'Only the host can change these.')}
                  <section className="sm-group">
                    <div className="sm-card">
                      <TableRulesSummary state={state} showDrinking={!smallScreen} />
                    </div>
                  </section>
                </>
              )}

              {currentTab === 'players' && (
                <>
                  {panelHead(
                    `Players (${state.lobbyPlayers.length})`,
                    isHost
                      ? 'Add or remove chips, move someone to the rail, or kick them.'
                      : 'Everyone at the table. Only the host can manage players.'
                  )}
                  {me ? (
                    <div className="settings-section settings-stats-section">
                      <div className="settings-section-title">Your stats</div>
                      <div className="targeted-player-stats" aria-label="Your stats">
                        {formatPlayerStatsSummary(me.stats).map(stat => (
                          <div key={stat.label} className="targeted-player-stat" title={STAT_HINTS[stat.label]}>
                            <span>{STAT_LABELS[stat.label] ?? stat.label}</span>
                            <strong>{stat.label === 'Fold' && !(me.stats?.handsPlayed) ? '-' : stat.value}</strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div className="settings-roster-summary">
                    <span className="table-chip">{state.players.length} seated</span>
                    <span className="table-chip table-chip-soft">
                      {state.lobbyPlayers.filter(player => player.isSpectator).length} spectating
                    </span>
                    {isHost ? <span className="table-chip table-chip-soft">Players stay on the rail at 0 chips</span> : null}
                  </div>

                  <div className="settings-player-list">
                    {/* You first, then everyone else in seat order. */}
                    {[...state.lobbyPlayers].sort((a, b) => Number(b.id === yourId) - Number(a.id === yourId)).map(player => {
                      const chipDraft = getPlayerChipDraft(player.id)
                      const hasValidChipDraft = typeof chipDraft === 'number' && Number.isFinite(chipDraft) && chipDraft > 0
                      const manageAmount = hasValidChipDraft
                        ? Math.max(state.bigBlind, Math.floor(chipDraft))
                        : Math.max(state.bigBlind, 100)
                      const tags = buildPlayerManagementTags(player, {
                        yourId,
                      })
                      const canRemoveChips = isConnected && player.stack > 0 && hasValidChipDraft
                      const canToggleSpectator = isConnected && (
                        !player.isSpectator || player.stack > 0
                      )

                      return (
                        <div key={player.id} className={`settings-player-row ${player.isSpectator ? 'is-spectator' : ''}`}>
                          <span
                            className="settings-player-avatar"
                            data-tone={getSeatTone(player)}
                            data-connected={player.isConnected ? 'true' : 'false'}
                            aria-hidden="true"
                          >
                            {getSeatInitials(player.nickname)}
                          </span>
                          <div className="settings-player-main">
                            <div className="settings-player-title-row">
                              <div className="host-player-name">{player.nickname}</div>
                              <div className="settings-player-tags">
                                {tags.map(tag => (
                                  <span key={tag} className="settings-player-tag">{tag}</span>
                                ))}
                              </div>
                            </div>
                            <div className="host-player-meta">
                              <strong>{formatAmount(player.stack)}</strong> {'·'} {getLobbyStatusLabel(state, player)}
                            </div>
                          </div>
                          {!isHost && player.id === yourId && (
                            <div className="settings-player-actions">
                              <button
                                type="button"
                                className="btn-subtle"
                                disabled={!isConnected || (player.isSpectator && !player.isSeated && player.stack <= 0)}
                                aria-label={player.isSpectator ? 'Sit back down' : 'Stand up and watch'}
                                onClick={() => onSetPlayerSpectator(player.id, !player.isSpectator)}
                              >
                                {player.isSpectator
                                  ? player.isSeated ? 'Stay seated' : 'Sit down'
                                  : state.phase === 'in_hand' ? 'Watch after this hand' : 'Stand up and watch'}
                              </button>
                            </div>
                          )}
                          {isHost && <div className="settings-player-actions">
                            <label className="settings-field settings-player-chip-input">
                              <span>Chip amount</span>
                              <input
                                type="number"
                                min={state.bigBlind}
                                step={state.bigBlind}
                                value={chipDraft}
                                onChange={event => {
                                  const nextValue = event.target.value === '' ? '' : Number(event.target.value)
                                  setChipDrafts(current => ({
                                    ...current,
                                    [player.id]: typeof nextValue === 'number' && !Number.isFinite(nextValue)
                                      ? ''
                                      : nextValue,
                                  }))
                                }}
                              />
                            </label>
                            <button
                              type="button"
                              className="btn-subtle btn-chip-add"
                              aria-label={`Add ${formatAmount(manageAmount)} chips to ${player.nickname}`}
                              disabled={!isConnected || !hasValidChipDraft}
                              onClick={() => onAdjustPlayerStack(player.id, manageAmount)}
                            >
                              Add chips
                            </button>
                            <button
                              type="button"
                              className="btn-subtle"
                              aria-label={`Remove ${formatAmount(manageAmount)} chips from ${player.nickname}`}
                              disabled={!canRemoveChips}
                              onClick={() => onAdjustPlayerStack(player.id, -manageAmount)}
                            >
                              Remove chips
                            </button>
                            <button
                              type="button"
                              className="btn-subtle"
                              disabled={!canToggleSpectator}
                              title={player.isSpectator && player.stack <= 0 ? 'Add chips before seating this player back' : undefined}
                              aria-label={player.isSpectator ? `Seat ${player.nickname}` : `Move ${player.nickname} to spectator mode`}
                              onClick={() => onSetPlayerSpectator(player.id, !player.isSpectator)}
                            >
                              {player.isSpectator ? 'Seat player' : state.phase === 'in_hand' ? 'Spectate now' : 'Spectate player'}
                            </button>
                            {player.id !== yourId ? (
                              <button
                                type="button"
                                className="btn-subtle btn-subtle-danger"
                                disabled={!isConnected}
                                aria-label={`Kick ${player.nickname} from the table`}
                                onClick={() => onRemovePlayer(player.id)}
                              >
                                {state.phase === 'in_hand' ? 'Kick (folds now)' : 'Kick player'}
                              </button>
                            ) : null /* Your own row: nothing to kick, and no fake button saying so. */}
                          </div>}
                        </div>
                      )
                    })}
                  </div>
                </>
              )}

              {currentTab === 'table' && isHost && (
                <>
                  {panelHead('Table tools', 'These change right away for everyone.')}
                  {!smallScreen && (
                    <section className="sm-group">
                      <h3 className="sm-group-title">Fun</h3>
                      <div className="sm-card">
                        <SettingRow label="Drinking" help="Beer, water, shots and drunk effects. Off keeps Evelyn and pranks.">
                          <SettingSwitch
                            label="Drinking"
                            checked={state.funModeEnabled !== false}
                            disabled={!isConnected}
                            onChange={funModeEnabled => onUpdateSettings({ funModeEnabled })}
                          />
                        </SettingRow>
                      </div>
                    </section>
                  )}
                </>
              )}

              {currentTab === 'ledger' && (
                <LedgerPanel
                  state={state}
                  yourId={yourId}
                  isHost={isHost}
                  isConnected={isConnected}
                  onSendLedgerMessage={onSendLedgerMessage}
                />
              )}
            </div>

            {currentTab === 'rules' && isHost && (
              <div className="settings-footer sm-savebar">
                <span className="settings-save-status" role="status">{rulesSaveStatus}</span>
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={!hasSettingsChanges || !isConnected}
                  onClick={resetGeneralDraft}
                >
                  Undo changes
                </button>
                <button
                  type="button"
                  className="btn-subtle btn-subtle-gold"
                  disabled={!canSaveSettings}
                  onClick={saveGeneralSettings}
                >
                  {state.phase === 'in_hand'
                    ? state.pendingTableSettings && !hasSettingsChanges
                      ? 'Saved for next hand'
                      : 'Save for next hand'
                    : 'Save table settings'}
                </button>
              </div>
            )}

            {currentTab === 'avatar' && (
              <div className="settings-footer sm-savebar">
                <span className="settings-save-status" role="status">
                  {!isConnected
                    ? 'Reconnect to save this look to the table.'
                    : hasAvatarChanges
                      ? 'Previewing unsaved changes.'
                      : 'Your saved look is live at the table.'}
                </span>
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={!hasAvatarChanges}
                  onClick={() => setAvatarDraft({ ...avatarCustomization })}
                >
                  Reset avatar
                </button>
                <button
                  type="button"
                  className="btn-subtle btn-subtle-gold"
                  disabled={!hasAvatarChanges || !isConnected}
                  onClick={saveAvatar}
                >
                  {hasAvatarChanges ? 'Save avatar' : 'Avatar saved'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

type SettingsTabId = 'view' | 'sound' | 'avatar' | 'rules' | 'players' | 'table' | 'ledger'
