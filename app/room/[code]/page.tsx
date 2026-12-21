'use client'

import dynamic from 'next/dynamic'
import { useParams } from 'next/navigation'
import { normalizeSceneMode, type SceneMode } from '@/components/three/sceneMode'
import { readStoredTableTheme } from '@/components/three/tableThemes'
import { setTableTheme } from '@/components/three/useTableTheme'
import { useThreeFallback } from '@/components/three/threeFallback'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { PokerTable } from '@/components/table/PokerTable'
import { TwoDToolbar } from '@/components/ui/TwoDToolbar'
import { RoomHud } from '@/components/ui/RoomHud'
import { JoinGate } from '@/components/landing/JoinGate'
import { clearStoredReconnectToken, loadStoredReconnectToken, useRoom } from '@/hooks/useRoom'
import { useIsTwoDLayout } from '@/lib/layoutMode'
import { preloadDesktopRoom3D } from '@/lib/preloadRoom3D'
import { isAllowedEmote, sanitizeText } from '@/shared/protocol'
import {
  DEFAULT_PLAYER_AVATAR_CUSTOMIZATION,
  applyTabNickname,
  loadStoredPlayerProfile,
  normalizePlayerAvatarCustomization,
  saveStoredPlayerProfile,
  type PlayerAvatarCustomization,
  type PlayerProfile,
} from '@/lib/profile'
import { TABLE_ROOM_CODE } from '@/lib/roomCode'
import type { ShowCardsMode, TableState } from '@/lib/poker/types'
import {
  DEFAULT_POKER_SOUND_PREFERENCES,
  loadPokerSoundPreferences,
  normalizePokerSoundPreferences,
  savePokerSoundPreferences,
  type PokerSoundPreferences,
} from '@/lib/poker/soundscape'
import { usePokerSoundscape } from '@/hooks/usePokerSoundscape'
import { DrinkProvider } from '@/components/table/DrinkContext'
import { MembershipLayer } from '@/components/ui/MembershipLayer'
import { LedgerLayer } from '@/components/ui/LedgerLayer'
import { LeaderboardLayer } from '@/components/ui/LeaderboardLayer'
import type { LedgerC2SMessage } from '@/components/table/LedgerPanel'
import { LeaveGameDialog } from '@/components/table/LeaveGameDialog'
import { takeStartNewGameRequest } from '@/lib/tableStatus'

const ignoreFeedback = () => {}

// Drinks, drunk vision and the mushroom layer exist on the desktop 3D table
// only, so they are their own chunk: phones and the 2D table never fetch it.
const DesktopFunLayers = dynamic(
  () => import('@/components/table/DesktopFunLayers').then(module => module.DesktopFunLayers),
  { ssr: false }
)

const NO_PLAYERS: TableState['players'] = []

export default function RoomPage() {
  // One table for the crew: any /room/<code> link opens it. (Development only: /room/dev-<name>
  // opens a separate scratch table, for test scripts that must not touch the shared table.)
  const params = useParams<{ code?: string }>()
  const devCode = process.env.NODE_ENV === 'development' && typeof params?.code === 'string' && /^dev-[a-z0-9-]{1,24}$/i.test(params.code) ? params.code : null
  const code = devCode ?? TABLE_ROOM_CODE

  const [profile, setProfile] = useState<PlayerProfile | null>(null)
  // Until the stored profile has been read, show a neutral "Rejoining" screen
  // instead of flashing the nickname gate on reload.
  const [profileChecked, setProfileChecked] = useState(false)

  // Desktop only: fetch the 3D room while the name gate is up or the socket is
  // still connecting, instead of after the first table snapshot. Phones and the
  // 2D table never ask for it (see preloadRoom3D.ts).
  useEffect(() => { preloadDesktopRoom3D() }, [])

  useEffect(() => {
    const storedProfile = loadStoredPlayerProfile()
    setProfileChecked(true)
    if (storedProfile) {
      // The profile is shared by every tab of this browser, but a tab keeps
      // the nickname it joined with: reloading it must not turn it into
      // whoever typed a name last in another tab.
      const tabProfile = applyTabNickname(storedProfile, sessionStorage.getItem('poker_nickname'))
      setProfile(tabProfile)
    }
  }, [])

  if (!profile && !profileChecked) {
    return (
      <main className="lp lp-is-gate" aria-busy="true">
        <div className="room-loading-state">
          <div className="room-loading-deal" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        </div>
      </main>
    )
  }

  if (!profile) {
    return <JoinGate onJoin={setProfile} roomCode={code} />
  }

  return <GameRoom roomCode={code} profile={profile} />
}

function GameRoom({ roomCode, profile }: { roomCode: string; profile: PlayerProfile }) {
  const [currentProfile, setCurrentProfile] = useState<PlayerProfile>(() => ({
    ...profile,
    avatar: normalizePlayerAvatarCustomization(profile.avatar),
  }))
  const [startingStackSetting, setStartingStackSetting] = useState(1000)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [suitColorMode, setSuitColorMode] = useState<'two' | 'four'>('two')
  const [sceneMode, setSceneMode] = useState<SceneMode>('classic')
  const [soundPreferences, setSoundPreferences] = useState<PokerSoundPreferences>({
    ...DEFAULT_POKER_SOUND_PREFERENCES,
  })
  const [soundPreferencesReady, setSoundPreferencesReady] = useState(false)
  // A stored seat token means this is a reload or return: say so while we reconnect.
  const [isRejoining, setIsRejoining] = useState(false)
  useEffect(() => {
    setIsRejoining(Boolean(loadStoredReconnectToken(roomCode)))
  }, [roomCode])

  const { tableState, socialState, yourId, isHost, sendAction, seatMe, sendMessage, isConnected, connectionIssue, drinkEvents, orderDrink, prankEvents, buyShot, flickChip, punchPlayer, stickyNote, mushroomEvents, privateMushroom, spikeWater, gifEvents, sendGif, sessionEnded, notices, dismissNotice } = useRoom(
    roomCode,
    currentProfile
  )
  // Drinks are a 3D-table feature: the 2D layout (phones, tablets) never shows them.
  // The Chill room is the same simple 2D table, even on a wide screen.
  // So is the fallback when this GPU cannot hold the 3D room (see threeFallback.ts).
  const threeFallback = useThreeFallback()
  const isNarrowOrTouch = useIsTwoDLayout()
  const isTwoDLayout = isNarrowOrTouch || sceneMode === 'chill' || threeFallback !== null
  // Chill on a wide mouse screen: the 2D table is zoomed in to fill the space.
  const isChillWide = sceneMode === 'chill' && !isNarrowOrTouch
  // Cards are always shown exactly as dealt. The old drunk "misread" effect
  // swapped card faces on screen and made players think hands were wrong.
  const displayTableState = tableState
  const { playCue: playSoundCue } = usePokerSoundscape(tableState ?? undefined, yourId, {
    enabled: soundPreferencesReady,
    connected: isConnected,
    muted: soundPreferences.muted,
    volume: soundPreferences.volume,
  })

  // Only the desktop 3D table has drink controls; phones get none of the drinking or prank features.
  useEffect(() => {
    if (!yourId || !isConnected) return
    sendMessage({ type: 'set_drink_capable', capable: !isTwoDLayout })
  }, [isConnected, isTwoDLayout, sendMessage, yourId])

  // Leave: a small dialog with "Leave" and "Leave and start a new game".
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false)
  const handleLeaveGame = useCallback(() => {
    setSettingsOpen(false)
    setLeaveDialogOpen(true)
  }, [])
  const leaveNow = useCallback((startNewGame: boolean) => {
    setLeaveDialogOpen(false)
    sendMessage(startNewGame ? { type: 'leave_room', startNewGame: true } : { type: 'leave_room' })
    clearStoredReconnectToken(roomCode)
    window.setTimeout(() => window.location.assign('/'), 100)
  }, [roomCode, sendMessage])
  const closeLeaveDialog = useCallback(() => setLeaveDialogOpen(false), [])
  // Nobody else connected: the server starts a fresh table when you go.
  const lastPersonHere = useMemo(() => {
    if (!tableState) return false
    const others = new Set<string>()
    for (const player of tableState.players) {
      if (player.id !== yourId && !player.isBot && player.isConnected) others.add(player.id)
    }
    for (const player of tableState.lobbyPlayers) {
      if (player.id !== yourId && !player.isBot && player.isConnected) others.add(player.id)
    }
    return others.size === 0
  }, [tableState, yourId])

  // Landing "Start new game": once this tab has joined, ask the server once.
  useEffect(() => {
    if (!yourId || !isConnected) return
    if (!takeStartNewGameRequest(roomCode)) return
    sendMessage({ type: 'reset_table', fromLobby: true, confirmMidHand: true })
  }, [isConnected, roomCode, sendMessage, yourId])

  const seatedMe = tableState?.players.find(player => player.id === yourId)
  const lobbyMe = tableState?.lobbyPlayers.find(player => player.id === yourId)
  // Leave seat (2D top bar): stand up to the rail, keeping your chips.
  const handleLeaveSeat = useCallback(() => {
    if (!yourId) return
    if (!window.confirm('Leave your seat and watch from the rail? Your chips stay with you.')) {
      return
    }
    sendMessage({ type: 'set_player_spectator', targetId: yourId, spectator: true })
  }, [sendMessage, yourId])

  const handleResetTable = useCallback((options?: { confirmMidHand?: boolean }) => {
    sendMessage(options?.confirmMidHand ? { type: 'reset_table', confirmMidHand: true } : { type: 'reset_table' })
  }, [sendMessage])

  useEffect(() => {
    const storedStack = sessionStorage.getItem(`poker_starting_stack_${roomCode}`)
    const parsed = storedStack ? Number(storedStack) : NaN
    if (Number.isFinite(parsed) && parsed > 0) {
      setStartingStackSetting(parsed)
    } else {
      setStartingStackSetting(1000)
    }
  }, [roomCode])

  useEffect(() => {
    const storedSuitMode = sessionStorage.getItem('poker_suit_color_mode')
    if (storedSuitMode === 'four' || storedSuitMode === 'two') {
      setSuitColorMode(storedSuitMode)
    }
  }, [])

  useEffect(() => {
    // Table view: 'classic' is the 3D room, 'chill' the 2D table (an old "Chill" choice stays 2D).
    let stored: string | null = null
    try { stored = sessionStorage.getItem('poker_scene_mode') } catch { /* blocked storage */ }
    setSceneMode(normalizeSceneMode(stored))
    // 3D is the basement room only now: move anyone saved on an older theme
    // (lounge, high roller, rooftop) to it. Runs before the lazy 3D room loads.
    if (readStoredTableTheme() !== 'basement') setTableTheme('basement')
  }, [])

  useEffect(() => {
    setSoundPreferences(loadPokerSoundPreferences())
    setSoundPreferencesReady(true)
  }, [])

  const rememberStartingStack = useCallback((value: number) => {
    setStartingStackSetting(value)
    sessionStorage.setItem(`poker_starting_stack_${roomCode}`, String(value))
  }, [roomCode])

  // Mirror the setting on <html> too, so cards rendered outside the table scene
  // (portals, modals, toasts) get the same four-color suits.
  useEffect(() => {
    document.documentElement.dataset.suitColors = suitColorMode
    return () => { delete document.documentElement.dataset.suitColors }
  }, [suitColorMode])

  const handleSuitColorMode = useCallback((mode: 'two' | 'four') => {
    setSuitColorMode(mode)
    sessionStorage.setItem('poker_suit_color_mode', mode)
  }, [])

  const handleSceneMode = useCallback((mode: SceneMode) => {
    setSceneMode(mode)
    try { sessionStorage.setItem('poker_scene_mode', mode) } catch { /* the choice still holds for this page */ }
  }, [])

  const updateSoundPreferences = useCallback((update: Partial<PokerSoundPreferences>) => {
    setSoundPreferences(current => {
      const next = normalizePokerSoundPreferences({ ...current, ...update })
      savePokerSoundPreferences(next)
      return next
    })
  }, [])

  const handleUpdateSettings = useCallback((settings: {
    smallBlind?: number
    bigBlind?: number
    startingStack?: number
    actionTimerDuration?: number
    autoStartDelay?: number
    rabbitHuntingEnabled?: boolean
    sevenTwoRuleEnabled?: boolean
    sevenTwoBountyPercent?: number
    sevenTwoBountyMode?: 'small_blind' | 'percent'
    funModeEnabled?: boolean
    blindSchedule?: import('@/lib/poker/blindSchedule').BlindScheduleId
  }) => {
    if (typeof settings.startingStack === 'number' && Number.isFinite(settings.startingStack)) {
      rememberStartingStack(settings.startingStack)
    }
    sendMessage({ type: 'update_table_settings', ...settings })
  }, [rememberStartingStack, sendMessage])

  const handleUpdateAvatar = useCallback((avatar: PlayerAvatarCustomization) => {
    const normalizedAvatar = normalizePlayerAvatarCustomization(avatar)
    const savedProfile = saveStoredPlayerProfile({
      ...currentProfile,
      avatar: normalizedAvatar,
    })

    if (!savedProfile) {
      return
    }

    setCurrentProfile(savedProfile)
    sendMessage({ type: 'update_avatar', avatar: normalizedAvatar })
  }, [currentProfile, sendMessage])

  const handleLedgerMessage = useCallback((message: LedgerC2SMessage) => {
    if (message.type === 'set_venmo') {
      // Remember the handle on this device so the next table knows it too.
      const savedProfile = saveStoredPlayerProfile({ ...currentProfile, venmoUsername: message.venmoUsername })
      if (savedProfile) {
        setCurrentProfile(savedProfile)
      }
    }
    sendMessage(message)
  }, [currentProfile, sendMessage])

  const handleSendChat = useCallback((message: string) => {
    const sanitized = sanitizeText(message)
    if (!sanitized) {
      return
    }
    sendMessage({ type: 'table_chat', message: sanitized })
  }, [sendMessage])

  // PokerTable (and the 3D room under it) is memoized: every callback handed to
  // it keeps its identity, so a re-render of this page alone does not redraw the table.
  const handleRequestCardReveal = useCallback((targetId: string) => {
    sendMessage({ type: 'request_card_reveal', targetId })
  }, [sendMessage])
  const handleRespondCardReveal = useCallback((requesterId: string, allow: boolean) => {
    sendMessage({ type: 'respond_card_reveal', requesterId, allow })
  }, [sendMessage])
  const handleStartGame = useCallback(() => sendMessage({ type: 'start_game' }), [sendMessage])
  const handleAddBots = useCallback((count: number) => sendMessage({ type: 'add_bots', count }), [sendMessage])
  const handleRunItTwiceVote = useCallback((vote: 'yes' | 'no') => sendMessage({ type: 'run_it_twice_vote', vote }), [sendMessage])
  const handleSplitPot = useCallback((agree: boolean, key: string) => sendMessage({ type: 'split_pot', agree, key }), [sendMessage])
  const handleSetAutoStart = useCallback((enabled: boolean) => sendMessage({ type: 'set_auto_start', enabled }), [sendMessage])
  const handleRemovePlayer = useCallback((targetId: string) => sendMessage({ type: 'remove_player', targetId }), [sendMessage])
  const handleAdjustPlayerStack = useCallback((targetId: string, amount: number) => {
    sendMessage({ type: 'adjust_player_stack', targetId, amount })
  }, [sendMessage])
  const handleSetPlayerSpectator = useCallback((targetId: string, spectator: boolean) => {
    sendMessage({ type: 'set_player_spectator', targetId, spectator })
  }, [sendMessage])
  const handleSetShowCards = useCallback((mode: ShowCardsMode) => sendMessage({ type: 'set_show_cards', mode }), [sendMessage])
  const handlePeekCards = useCallback((peeking: boolean) => sendMessage({ type: 'peek_cards', peeking }), [sendMessage])
  const handleSetSoundMuted = useCallback((muted: boolean) => updateSoundPreferences({ muted }), [updateSoundPreferences])
  const handleSetSoundVolume = useCallback((volume: number) => updateSoundPreferences({ volume }), [updateSoundPreferences])
  const handleCloseSettings = useCallback(() => setSettingsOpen(false), [])
  const handleSendTargetChat = useCallback((targetId: string, message: string) => {
    const sanitized = sanitizeText(message)
    if (!sanitized) {
      return
    }
    sendMessage({ type: 'table_chat', targetId, message: sanitized })
  }, [sendMessage])
  const handleSendTargetEmote = useCallback((targetId: string, emote: string) => {
    if (!isAllowedEmote(emote)) {
      return
    }
    sendMessage({ type: 'table_emote', targetId, emote })
  }, [sendMessage])

  const handleSendEmote = useCallback((emote: string) => {
    if (!isAllowedEmote(emote)) {
      return
    }
    sendMessage({ type: 'table_emote', emote })
  }, [sendMessage])

  const handleTakeShot = useCallback(() => sendMessage({ type: 'take_shot' }), [sendMessage])
  const isAway = Boolean(seatedMe?.isAway)
  const handleToggleAway = useCallback(() => sendMessage({ type: 'set_sitting_out', sittingOut: !isAway }), [isAway, sendMessage])
  const handleSetSittingOut = useCallback((sittingOut: boolean) => sendMessage({ type: 'set_sitting_out', sittingOut }), [sendMessage])
  const handleToggleSettings = useCallback(() => setSettingsOpen(current => !current), [])
  const handleToggleSound = useCallback(() => updateSoundPreferences({ muted: !soundPreferences.muted }), [soundPreferences.muted, updateSoundPreferences])

  return (
    <DrinkProvider
      yourId={yourId}
      players={tableState?.players ?? NO_PLAYERS}
      events={drinkEvents}
      serverNow={tableState?.serverNow}
      isConnected={isConnected}
      drinkingEnabled={tableState?.funModeEnabled !== false}
      onOrder={orderDrink}
      onTakeShot={handleTakeShot}
    >
    <div
      className="room-shell"
      data-chill-wide={isChillWide ? 'true' : undefined}
      data-skin={isTwoDLayout ? 'pn' : undefined}
    >
      {isTwoDLayout ? (
        <TwoDToolbar
          settingsOpen={settingsOpen}
          onToggleSettings={handleToggleSettings}
          isSeated={Boolean(seatedMe) && !lobbyMe?.isSpectator}
          isAway={Boolean(seatedMe?.isAway)}
          isConnected={isConnected}
          onLeaveSeat={handleLeaveSeat}
          onLeaveGame={handleLeaveGame}
          onToggleAway={handleToggleAway}
          soundMuted={soundPreferences.muted}
          onToggleSound={handleToggleSound}
        />
      ) : (
      <RoomHud
        isConnected={isConnected}
        isHost={isHost}
        playerCount={tableState?.players.length ?? 0}
        smallBlind={tableState?.smallBlind ?? 10}
        bigBlind={tableState?.bigBlind ?? 20}
        phase={tableState?.phase ?? null}
        settingsOpen={settingsOpen}
        onToggleSettings={handleToggleSettings}
        soundMuted={soundPreferences.muted}
        onToggleSound={handleToggleSound}
      />
      )}

      {tableState ? (
        <PokerTable
          state={displayTableState ?? tableState}
          socialState={socialState}
          yourId={yourId}
          isHost={isHost}
          isConnected={isConnected}
          startingStackSetting={startingStackSetting}
          settingsOpen={settingsOpen}
          suitColorMode={suitColorMode}
          sceneMode={sceneMode}
          soundMuted={soundPreferences.muted}
          soundVolume={soundPreferences.volume}
          avatarCustomization={currentProfile.avatar ?? DEFAULT_PLAYER_AVATAR_CUSTOMIZATION}
          onAction={sendAction}
          onStartGame={handleStartGame}
          onAddBots={handleAddBots}
          onRunItTwiceVote={handleRunItTwiceVote}
          onSplitPot={handleSplitPot}
          autoStartEnabled={tableState.autoStartEnabled ?? true}
          onSetAutoStart={handleSetAutoStart}
          onUpdateSettings={handleUpdateSettings}
          onRemovePlayer={handleRemovePlayer}
          onAdjustPlayerStack={handleAdjustPlayerStack}
          onSetPlayerSpectator={handleSetPlayerSpectator}
          onSeatMe={seatMe}
          onSetShowCards={handleSetShowCards}
          onRequestCardReveal={handleRequestCardReveal}
          onRespondCardReveal={handleRespondCardReveal}
          onSetSuitColorMode={handleSuitColorMode}
          onSetSceneMode={handleSceneMode}
          onSetSoundMuted={handleSetSoundMuted}
          onSetSoundVolume={handleSetSoundVolume}
          onUpdateAvatar={handleUpdateAvatar}
          onSoundCue={playSoundCue}
          onPeekCards={handlePeekCards}
          onCloseSettings={handleCloseSettings}
          onLeaveGame={handleLeaveGame}
          onResetTable={handleResetTable}
          onSendChat={handleSendChat}
          onSendTargetChat={handleSendTargetChat}
          onSendEmote={handleSendEmote}
          onSendTargetEmote={handleSendTargetEmote}
          prankEvents={prankEvents}
          gifEvents={gifEvents}
          onSendGif={sendGif}
          onBuyShot={buyShot}
          onFlickChip={flickChip}
          onPunchPlayer={punchPlayer}
          onStickyNote={stickyNote}
          onFeedback={ignoreFeedback}
          onSendLedgerMessage={handleLedgerMessage}
        />
      ) : (
        <div className="room-loading-state" data-issue={connectionIssue ? 'true' : 'false'}>
          <div className="room-loading-deal" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div className="room-loading-copy">
            {connectionIssue
              ? 'Live table unavailable'
              : isRejoining
                ? 'Rejoining…'
                : isConnected
                  ? 'Loading table...'
                  : 'Connecting...'}
          </div>
          <div className="room-loading-subcopy">
            {connectionIssue
              ? connectionIssue
              : isConnected
                ? 'Pulling the latest room snapshot.'
                : 'Opening a seat and restoring your last state.'}
          </div>
          {connectionIssue && (
            <button
              className="btn-gold room-loading-retry"
              onClick={() => window.location.reload()}
            >
              Retry Connection
            </button>
          )}
        </div>
      )}

      {tableState && !isTwoDLayout && (
        <DesktopFunLayers
          tableState={tableState}
          yourId={yourId}
          privateMushroom={privateMushroom}
          mushroomEvents={mushroomEvents}
          onSpike={spikeWater}
          soundMuted={soundPreferences.muted}
        />
      )}

      <LedgerLayer
        tableState={tableState}
        yourId={yourId}
        roomCode={roomCode}
        isConnected={isConnected}
        isTwoDLayout={isTwoDLayout}
        settingsOpen={settingsOpen}
        onSendLedgerMessage={handleLedgerMessage}
      />

      <LeaderboardLayer tableState={tableState} yourId={yourId} />

      <LeaveGameDialog
        open={leaveDialogOpen}
        lastPerson={lastPersonHere}
        onLeave={() => leaveNow(false)}
        onLeaveAndReset={() => leaveNow(true)}
        onCancel={closeLeaveDialog}
      />

      <MembershipLayer
        tableState={tableState}
        yourId={yourId}
        isConnected={isConnected}
        sessionEnded={sessionEnded}
        notices={notices}
        onDismissNotice={dismissNotice}
        onSetSittingOut={handleSetSittingOut}
      />
    </div>
    </DrinkProvider>
  )
}
