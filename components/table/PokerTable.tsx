'use client'

import type { SceneMode } from '@/components/three/sceneMode'
import dynamic from 'next/dynamic'
import React, { type CSSProperties, useState, useMemo, useCallback, useEffect, useRef } from 'react'
import type { Card, CardRevealRequest, HandHistoryEntry, TableState, SeatPlayer, LobbyPlayer, ShowCardsMode, PlayerStats, SevenTwoBountyMode } from '@/lib/poker/types'
import {
  isAllowedEmote,
  type PlayerSocialState,
  type SocialSnapshot,
  type TableChatEntry,
} from '@/shared/protocol'
import { PlayerSeat, formatWinnerPaymentLabel, getVisibleSeatCards } from './PlayerSeat'
import { CommunityCards } from './CommunityCards'
import {
  RunItTwiceBoards,
  RunItTwicePrompt,
  getRunItTwicePayingWinnerIds,
  getRunItTwicePendingWinnings,
} from './RunItTwice'
import { SplitPotButton } from './SplitPotButton'
import { OwnHand, isOwnHandTucked } from './OwnHand'
import { getHeroHoleCardLandings } from './ownHandDeal'
import { PotDisplay } from './PotDisplay'
import { ShowdownCinematic, useShowdownPresentation } from './ShowdownCinematic'
import { SeatDrinkBadge } from './SeatDrinkBadge'
import { useDrinks } from './DrinkContext'
import { PrankControls } from './PrankControls'
import { StickyNoteChip } from './StickyNoteChip'
import { StickyNoteControl } from './StickyNoteControl'
import { BLIND_SCHEDULES, getBlindSchedule, getRaisedSmallBlind, type BlindScheduleId } from '@/lib/poker/blindSchedule'
import { STICKY_NOTE_COOLDOWN_MS } from '@/lib/stickyNote'
import { getShotBlockReasonFromState, isLiveInHand, type DrinkEvent } from '@/lib/drinks'
import { CHIP_FLICK_COOLDOWN_MS, PUNCH_COOLDOWN_MS, type PrankEvent } from '@/lib/pranks'
import { CompanionBadge } from './CompanionBadge'
import { BountyToast } from './BountyToast'
import { TwoDChipFlights } from './TwoDChipFlights'
import { CountUpAmount, TickingAmount } from './CountUpAmount'
import { usePresence, type PresenceState } from '@/hooks/usePresence'
import { MOTION_MS } from '@/lib/motion'
import { ChipStack } from '@/components/ui/ChipStack'
import { PlayingCard } from '@/components/ui/PlayingCard'
import { SearchableEmojiPicker } from '@/components/ui/SearchableEmojiPicker'
import { EmojiGlyph } from '@/components/ui/EmojiGlyph'
import { GifPicker, GifPopLayer, useShowGifs, type TableGifEvent } from './TableGifs'
import { getVisibleOwnHandDescription } from '@/lib/poker/handLabel'
import { getShownRabbitCards } from '@/lib/poker/rabbitCards'
import { getShowdownRevealMode, isTrueShowdown } from '@/lib/poker/showdown'
import { describeHandOutcome } from '@/lib/poker/handHistory'
import { getHandOddsView, type SeatOddsView } from '@/lib/poker/handOddsView'
import { HandOddsPanel, OddsPill } from '@/components/table/HandOdds'
import { useBigMoments, type BigMomentView } from './useBigMoments'
import { BigMomentCallout } from './BigMomentCallout'
import { getPayoutStream } from '@/lib/poker/bigMoments'
import { SHOWDOWN_WINNING_HAND_HOLD_MS } from '@/lib/poker/showdown'

/**
 * A big pot's payout stream for the 3D room. The 3D chips leave as the winner is
 * lit; the plate's stack changes a beat later (the payout stage), so its count
 * is that much shorter and ends with the last chip.
 */
function getMomentPayout(potAmount: number, bigBlind: number) {
  const stream = getPayoutStream(potAmount, bigBlind, true)
  return { ...stream, countMs: Math.max(400, stream.countMs - SHOWDOWN_WINNING_HAND_HOLD_MS) }
}
import { TWO_D_LAYOUT_QUERY, useMediaQuery } from '@/lib/layoutMode'
import { loadDesktopRoom3DAfterPaint } from '@/lib/preloadRoom3D'
import { useThreeFallback } from '@/components/three/threeFallback'
import { ThreeErrorBoundary } from '@/components/three/ThreeErrorBoundary'
import { ThreeFallbackNotice } from './ThreeFallbackNotice'
import { TurnClockSlot, useTurnClock, useTurnClockSelect, useTurnClockValue, type TurnClock, type TurnClockValue } from './turnClock'
import type { PokerSoundCueKind } from '@/lib/poker/soundscape'
import {
  createPreAction,
  describeAutoAction,
  getBlindTip,
  getPreActionOptions,
  getTurnPrompt,
  isPreActionOptionActive,
  reconcilePreAction,
  resolvePreAction,
  getTurnTimeoutWarning,
  type PreActionKind,
  type QueuedPreAction,
  type TurnPromptInput,
} from '@/lib/poker/turnGuidance'
import { useBannerLane } from '@/lib/bannerLane'
import {
  ActionArea,
  buildActionSlots,
  type ActionAreaHeader,
  type ActionAreaMode,
  type ActionAreaPreset,
  type ActionSlot,
} from './ActionArea'
import { PeekStylePicker } from './PeekStylePicker'
import { SettingRow, SettingSegmented, SettingSwitch, TableRulesSummary, TableViewSetting } from './SettingsParts'
import { LedgerPanel, formatRebuyCash, formatStackChips, getRebuyStatus, requestRebuy, type LedgerC2SMessage } from './LedgerPanel'
import { formatTemptation, getRebuyTemptation, pickRebuyHeadline } from './rebuyCashier'
import {
  AVATAR_CELEBRATION_OPTIONS,
  AVATAR_IDLE_TELL_OPTIONS,
  AVATAR_PERSON_OPTIONS,
  DEFAULT_PLAYER_AVATAR_CUSTOMIZATION,
  type PlayerAvatarCustomization,
  type PlayerAvatarPerson,
} from '@/lib/profile'
import { ROCKETBOX_AVATAR_MODELS, rocketboxPortraitPath } from '@/components/three/avatarModelCatalog'
import {
  createThreeChatMessages,
  createThreeEmoteReactions,
  createThreeTableViewModel,
  type ThreeChatMessage,
  type ThreeEmoteReaction,
  type ThreeTableViewModel,
} from '@/components/three/tableViewModel'

type FeedbackTone = 'info' | 'success' | 'error'
type PokerAction = 'fold' | 'check' | 'call' | 'raise' | 'all_in'
type WinnerChipTrailStyle = CSSProperties & {
  '--winner-chip-x': string | number
  '--winner-chip-y': string | number
  '--winner-chip-delay': string
}
export interface PokerActionButtonDescriptor {
  key: PokerAction
  label: string
  amountLabel?: string
  className: string
}

interface PokerTableProps {
  state: TableState
  socialState: SocialSnapshot
  yourId: string
  isHost: boolean
  isConnected: boolean
  startingStackSetting: number
  settingsOpen: boolean
  suitColorMode: 'two' | 'four'
  sceneMode?: SceneMode
  soundMuted?: boolean
  soundVolume?: number
  avatarCustomization?: PlayerAvatarCustomization
  onAction: (
    action: 'fold' | 'check' | 'call' | 'raise' | 'all_in',
    amount?: number
  ) => void
  onStartGame: () => void
  onAddBots: (count: number) => void
  onRunItTwiceVote?: (vote: 'yes' | 'no') => void
  /** Heads-up split pot: offer/accept (true) or cancel/decline (false) the pot `key` on screen. */
  onSplitPot?: (agree: boolean, key: string) => void
  autoStartEnabled: boolean
  onSetAutoStart: (enabled: boolean) => void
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
  onSeatMe: () => void
  onSetShowCards: (mode: ShowCardsMode) => void
  onRequestCardReveal?: (targetId: string) => void
  onRespondCardReveal?: (requesterId: string, allow: boolean) => void
  onSetSuitColorMode: (mode: 'two' | 'four') => void
  onSetSceneMode?: (mode: SceneMode) => void
  onSetSoundMuted?: (muted: boolean) => void
  onSetSoundVolume?: (volume: number) => void
  onUpdateAvatar?: (avatar: PlayerAvatarCustomization) => void
  onSoundCue?: (cue: PokerSoundCueKind) => void
  /** You started/stopped privately peeking at your hole cards. */
  onPeekCards?: (peeking: boolean) => void
  onCloseSettings: () => void
  onLeaveGame?: () => void
  /** New game: wipe the table back to a fresh one (any seated player; mid-hand needs the confirm). */
  onResetTable?: (options?: { confirmMidHand?: boolean }) => void
  onSendChat?: (message: string) => void
  onSendTargetChat?: (targetId: string, message: string) => void
  onSendEmote: (emote: string) => void
  onSendTargetEmote: (targetId: string, emote: string) => void
  /** Shots bought and chips flicked at this table (newest last). */
  prankEvents?: readonly PrankEvent[]
  /** GIFs popped above seats (newest last); see lib/tableGifs. */
  gifEvents?: readonly TableGifEvent[]
  /** Send a GIPHY / Tenor link to pop above your seat. False when refused locally. */
  onSendGif?: (url: string, width?: number, height?: number) => boolean
  onBuyShot?: (targetId: string) => void
  onFlickChip?: (targetId: string) => void
  onPunchPlayer?: (targetId: string) => void
  onStickyNote?: (targetId: string, text: string) => void
  onFeedback: (message: string, tone?: FeedbackTone) => void
  /** Rebuys, settle-up, Venmo and the host's money rules (Settings > Ledger). */
  onSendLedgerMessage?: (message: LedgerC2SMessage) => void
}

interface SeatLayout {
  cssClass: string
  depthClass: 'seat-depth-near' | 'seat-depth-mid' | 'seat-depth-far' | 'seat-depth-top'
  opacity: number
}

interface OpponentSeat extends SeatPlayer {
  visualSeat: number
}

const SEAT_LAYOUTS: SeatLayout[] = [
  { cssClass: 'seat-0', depthClass: 'seat-depth-near', opacity: 1.0 },
  { cssClass: 'seat-1', depthClass: 'seat-depth-near', opacity: 0.97 },
  { cssClass: 'seat-2', depthClass: 'seat-depth-mid', opacity: 0.94 },
  { cssClass: 'seat-3', depthClass: 'seat-depth-far', opacity: 0.92 },
  { cssClass: 'seat-4', depthClass: 'seat-depth-top', opacity: 0.9 },
  { cssClass: 'seat-5', depthClass: 'seat-depth-far', opacity: 0.92 },
  { cssClass: 'seat-6', depthClass: 'seat-depth-mid', opacity: 0.94 },
  { cssClass: 'seat-7', depthClass: 'seat-depth-near', opacity: 0.97 },
]

const SEAT_TONES = ['burgundy', 'midnight', 'emerald', 'ivory', 'gold', 'violet'] as const

/**
 * Winner card heading: "Split pot" only when the winners tied (same hand, same
 * share); side pots that went to different players read "Winners".
 */
function getWinnerKicker(winners: ReadonlyArray<{ amount: number; handDescription?: string }>): string {
  if (winners.length <= 1) return 'Hand winner'
  const first = winners[0]!
  const tied = winners.every(winner => (
    // A split with one hand may name it only on the first winner.
    (!winner.handDescription || winner.handDescription === first.handDescription) &&
    Math.abs(winner.amount - first.amount) <= 1
  ))
  return tied ? 'Split pot' : 'Winners'
}

function getMobileSeatName(player: Pick<SeatPlayer, 'isBot' | 'nickname'>): string {
  return player.isBot ? player.nickname.replace(/^Bot\s+/i, '') : player.nickname
}

/** Avatar puck colour: the player's jacket colour, or a stable pick from their id. */
export function getSeatTone(player: Pick<SeatPlayer, 'id' | 'avatar'>): string {
  const jacketColor = player.avatar?.jacketColor
  if (jacketColor) {
    return jacketColor
  }

  let hash = 0
  for (const character of player.id) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  }
  return SEAT_TONES[hash % SEAT_TONES.length]!
}

export function getSeatInitials(name: string): string {
  const words = name.replace(/^Bot\s+/i, '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return '?'
  }

  if (words.length === 1) {
    return words[0]!.slice(0, 1).toUpperCase()
  }

  return `${words[0]!.slice(0, 1)}${words[1]!.slice(0, 1)}`.toUpperCase()
}

/** 2D seat disc colours for the named tones (a jacket colour is used as is). */
const SEAT_TONE_COLORS: Record<string, string> = {
  burgundy: '#8e2a3c',
  midnight: '#2d4777',
  emerald: '#1d7a55',
  ivory: '#d8ccb0',
  gold: '#c49a2c',
  violet: '#6b4ba6',
}

/** Disc fill and ink for a seat tone: dark ink on a light colour, white on a dark one. */
export function getSeatDiscColors(tone: string): { fill: string; ink: string } {
  const fill = SEAT_TONE_COLORS[tone] ?? (/^#[0-9a-f]{6}$/i.test(tone) ? tone : '#4a5160')
  const r = parseInt(fill.slice(1, 3), 16)
  const g = parseInt(fill.slice(3, 5), 16)
  const b = parseInt(fill.slice(5, 7), 16)
  const light = (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62
  return { fill, ink: light ? '#1a1c20' : '#ffffff' }
}

type SeatDiscStyle = CSSProperties & { '--seat-disc'?: string; '--seat-disc-ink'?: string }

/** The 2D seat's initials disc (pokernow skin): who sits here, at a glance. */
function SeatDisc({ player, children }: { player: Pick<SeatPlayer, 'id' | 'avatar' | 'nickname'>; children?: React.ReactNode }) {
  const { fill, ink } = getSeatDiscColors(getSeatTone(player))
  const style: SeatDiscStyle = { '--seat-disc': fill, '--seat-disc-ink': ink }
  return (
    <span className="pn-seat-disc" style={style} aria-hidden="true">
      <span className="pn-seat-disc-initials">{getSeatInitials(player.nickname)}</span>
      {children}
    </span>
  )
}

export type SeatActionTone = 'fold' | 'check' | 'call' | 'raise' | 'all-in'

/** Short seat chip for the player's latest action on the current street. */
export function getSeatActionChip(
  player: Pick<SeatPlayer, 'status' | 'lastAction' | 'hasActedThisRound'>
): { label: string; tone: SeatActionTone } | null {
  if (player.status === 'folded') {
    return { label: 'Fold', tone: 'fold' }
  }

  if (player.status === 'all_in') {
    return { label: 'All-in', tone: 'all-in' }
  }

  if (!player.lastAction || !player.hasActedThisRound) {
    return null
  }

  const normalized = player.lastAction.toLowerCase()
  const amount = player.lastAction.match(/\$[0-9][0-9,]*/)?.[0]

  if (normalized.startsWith('check')) {
    return { label: 'Check', tone: 'check' }
  }

  if (normalized.startsWith('call')) {
    return { label: amount ? `Call ${amount}` : 'Call', tone: 'call' }
  }

  if (normalized.startsWith('raise') || normalized.startsWith('bet')) {
    return { label: amount ? `Raise ${amount}` : 'Raise', tone: 'raise' }
  }

  if (normalized.startsWith('all')) {
    return { label: 'All-in', tone: 'all-in' }
  }

  return null
}

const EMOTE_OPTIONS = [
  { id: 'wave', glyph: '\uD83D\uDC4B', label: 'Wave' },
  { id: 'thumbs_up', glyph: '\uD83D\uDC4D', label: 'Thumbs up' },
  { id: 'laugh', glyph: '\uD83D\uDE02', label: 'Laugh' },
  { id: 'cool', glyph: '\uD83D\uDE0E', label: 'Cool' },
  { id: 'skull', glyph: '\uD83D\uDC80', label: 'Skull' },
  { id: 'cry', glyph: '\uD83D\uDE2D', label: 'Cry' },
  { id: 'angry', glyph: '\uD83D\uDE21', label: 'Angry' },
  { id: 'middle_finger', glyph: '\uD83D\uDD95', label: 'Middle finger' },
] as const

const DEFAULT_TARGETED_QUICK_EMOTES = [
  '\uD83D\uDD95',
  '\uD83C\uDDEE\uD83C\uDDF1',
  '\uD83D\uDC12',
] as const
const FLIP_OFF_EMOTE = '🖕'
const FLIP_OFF_FILLERS = ['😂', '💀', '🔥'] as const

/** The middle finger has its own prank button (it animates the avatar), so it leaves the quick row there. */
function withoutFlipOff(emotes: readonly string[]): string[] {
  const next = emotes.filter(emote => emote !== FLIP_OFF_EMOTE)
  for (const filler of FLIP_OFF_FILLERS) {
    if (next.length >= 3) break
    if (!next.includes(filler)) next.push(filler)
  }
  return next.slice(0, 3)
}

const TARGETED_QUICK_EMOTES_STORAGE_KEY = 'poker-night:targeted-quick-emotes'

export function updateTargetedQuickEmotes(current: readonly string[], emote: string): string[] {
  const next = isAllowedEmote(emote) ? [emote] : []

  for (const candidate of [...current, ...DEFAULT_TARGETED_QUICK_EMOTES]) {
    if (isAllowedEmote(candidate) && !next.includes(candidate)) {
      next.push(candidate)
    }
  }

  return next.slice(0, 3)
}

type WinnerDisplay = {
  playerId: string
  nickname: string
  /** Seat-chip name (bots without the "Bot" prefix) for the 2D layout. */
  displayName: string
  venmoUsername?: string
  amount: number
  handDescription?: string
  visualSeat: number
  targetX: string
  targetY: string
  delayMs: number
}

type AllInAnnouncementView = NonNullable<ThreeTableViewModel['allInAnnouncement']>

interface CardRevealSeatAction {
  playerId: string
  label: string
  ariaLabel: string
  status?: CardRevealRequest['status']
  disabled: boolean
}

const NO_PRANK_EVENTS: readonly PrankEvent[] = []
const NO_GIF_EVENTS: readonly TableGifEvent[] = []

interface DesktopPokerRoom3DProps {
  view: ThreeTableViewModel
  prankEvents?: readonly PrankEvent[]
  drinkEvents?: readonly DrinkEvent[]
  emoteReactions: ThreeEmoteReaction[]
  chatMessages: ThreeChatMessage[]
  selectedTargetId: string | null
  onSelectPlayer: (playerId: string) => void
  cardRevealActions: CardRevealSeatAction[]
  onRequestCardReveal: (playerId: string) => void
  highlightedCards?: ReadonlyArray<Pick<Card, 'rank' | 'suit'>>
  actingTimerPercent?: number
  suitColorMode?: 'two' | 'four'
  sceneMode?: SceneMode
  moment?: BigMomentView | null
}

// memo: PokerTable re-renders for many things the room does not show (typing a
// raise, a countdown, a panel opening). The room only renders again when one
// of its own props changed, so every prop passed to it below must stay the
// same object until its content changes.
const DesktopPokerRoom3D = React.memo(dynamic<DesktopPokerRoom3DProps>(
  // One shared import() site with the room page's early preload: one chunk, fetched once.
  // After a painted frame, so the table itself shows before the room starts to build.
  () => loadDesktopRoom3DAfterPaint().then(module => module.DesktopPokerRoom3D),
  { ssr: false }
))

const ALL_IN_ANNOUNCEMENT_MS = 2000
/** How long a sent action keeps the tray locked if the server never answers. */
const ACTION_PENDING_TIMEOUT_MS = 2500

/** Desktop tray keyboard shortcuts, shown as tiny key hints on the buttons. */
const BLIND_TIP_STORAGE_KEY = 'poker:blind-tip-seen'

const ACTION_SHORTCUT_KEYS: Partial<Record<PokerAction, string>> = {
  fold: 'F',
  check: 'C',
  call: 'C',
  raise: 'R',
  all_in: 'A',
}

const WINNER_SEAT_TARGETS: Record<number, { x: string; y: string }> = {
  0: { x: '50.5%', y: '88.2%' },
  1: { x: '19.5%', y: '78.5%' },
  2: { x: '11%', y: '53%' },
  3: { x: '18.8%', y: '23.5%' },
  4: { x: '50%', y: '11.5%' },
  5: { x: '81.2%', y: '23.5%' },
  6: { x: '89%', y: '53%' },
  7: { x: '80.5%', y: '78.5%' },
}

const SHOW_CARD_OPTIONS: Array<{
  mode: ShowCardsMode
  label: string
  shortLabel: string
}> = [
  { mode: 'left', label: 'left card', shortLabel: 'Left' },
  { mode: 'right', label: 'right card', shortLabel: 'Right' },
  { mode: 'both', label: 'both cards', shortLabel: 'Both' },
  { mode: 'none', label: 'both cards', shortLabel: 'Muck' },
]

/**
 * Mobile seats sit around the edges of the screen like a real table, clockwise
 * from the hero's left: up the left side, across the top, down the right.
 */
const MOBILE_SEAT_SLOTS: Record<number, string[]> = {
  1: ['t'],
  2: ['tl', 'tr'],
  3: ['l2', 't', 'r2'],
  4: ['l2', 'tl', 'tr', 'r2'],
  5: ['l1', 'l2', 't', 'r2', 'r1'],
  6: ['l1', 'l2', 'tl', 'tr', 'r2', 'r1'],
  7: ['l1', 'l2', 'tl', 't', 'tr', 'r2', 'r1'],
  8: ['l1', 'l2', 'tl', 't', 'tr', 'r2', 'r1', 'b'],
}

export function getMobileSeatSlot(index: number, count: number): string {
  return MOBILE_SEAT_SLOTS[Math.min(Math.max(count, 1), 8)]?.[index] ?? 't'
}

function getEmoteGlyph(emote?: string): string | undefined {
  return EMOTE_OPTIONS.find(option => option.id === emote)?.glyph ?? emote
}

function getEmoteLabel(emote: string): string {
  return EMOTE_OPTIONS.find(option => option.glyph === emote)?.label ?? 'Emoji'
}

interface ActiveSeatSocial {
  message?: string
  emote?: string
  messageExpiresAt?: number
  emoteExpiresAt?: number
  emoteTargeted?: boolean
  /** Who sent a targeted emote, so the seat can read "Sender → 🖕". */
  emoteSenderId?: string
}

export function buildActiveSocialByPlayer(
  activeSocial: PlayerSocialState[],
  now = Date.now()
): Map<string, ActiveSeatSocial> {
  const entries = new Map<string, ActiveSeatSocial>()

  for (const entry of activeSocial) {
    if (entry.message && entry.messageExpiresAt && entry.messageExpiresAt > now) {
      const messageSeatId = entry.messageTargetPlayerId?.trim() || entry.playerId
      const current = entries.get(messageSeatId) ?? {}
      entries.set(messageSeatId, {
        ...current,
        message: entry.message,
        messageExpiresAt: entry.messageExpiresAt,
      })
    }

    if (entry.emote && entry.emoteExpiresAt && entry.emoteExpiresAt > now) {
      const targetSeatId = entry.targetPlayerId?.trim() || entry.playerId
      const current = entries.get(targetSeatId) ?? {}
      entries.set(targetSeatId, {
        ...current,
        emote: getEmoteGlyph(entry.emote),
        emoteExpiresAt: entry.emoteExpiresAt,
        emoteTargeted: targetSeatId !== entry.playerId,
        ...(targetSeatId !== entry.playerId ? { emoteSenderId: entry.playerId } : {}),
      })
    }
  }

  return entries
}

function formatAmount(amount: number): string {
  return `$${amount.toLocaleString()}`
}

export function formatPlayerStatsSummary(stats?: PlayerStats): Array<{ label: string; value: string }> {
  const handsPlayed = Math.max(0, Math.floor(stats?.handsPlayed ?? 0))
  const wins = Math.max(0, Math.floor(stats?.wins ?? 0))
  const foldRate = typeof stats?.foldRate === 'number'
    ? stats.foldRate
    : handsPlayed > 0
      ? (stats?.folds ?? 0) / handsPlayed
      : 0
  const foldPercent = Math.round(Math.max(0, Math.min(1, foldRate)) * 100)

  return [
    { label: 'Fold', value: `${foldPercent}%` },
    { label: 'Games', value: handsPlayed.toLocaleString() },
    { label: 'Won', value: wins.toLocaleString() },
  ]
}

function HeroTableBet({ amount }: { amount: number }) {
  if (amount <= 0) {
    return null
  }

  const formattedAmount = formatAmount(amount)

  return (
    <div className="hero-table-bet" role="status" aria-label={`Your table bet ${formattedAmount}`}>
      <div className="hero-table-bet-chip-rail" aria-hidden="true">
        <ChipStack amount={amount} compact showAmount={false} />
      </div>
      <span className="hero-table-bet-label">
        <span className="hero-table-bet-kicker">Bet</span>
        <span className="hero-table-bet-value">{formattedAmount}</span>
      </span>
    </div>
  )
}

function MobileBetIndicator({
  amount,
  ownerLabel,
  className,
}: {
  amount: number
  ownerLabel: string
  className: string
}) {
  if (amount <= 0) {
    return null
  }

  const formattedAmount = formatAmount(amount)

  return (
    <div className={className}>
      <div
        className="mobile-bet-indicator"
        role="status"
        aria-label={`${ownerLabel} bet ${formattedAmount}`}
      >
        <span className="mobile-bet-token" aria-hidden="true" />
        <strong>{formattedAmount}</strong>
      </div>
    </div>
  )
}

/** Raise-size quick buttons read as fractions (¼ ½ ¾); the full name stays the button's label. */
const QUICK_BET_GLYPHS: Record<string, string> = {
  '1/4 Pot': '¼',
  '1/2 Pot': '½',
  '3/4 Pot': '¾',
}

/** "$1,236,837" -> "$1.24M", "$876,543" -> "$877K", "$12,345" -> "$12.3K": big sums fit an action button (the full sum stays in its label). */
export function compactAmountLabel(label: string | undefined): string | undefined {
  if (!label) return label
  const match = /^\$([\d,]+)$/.exec(label.trim())
  if (!match) return label
  const value = Number(match[1]!.replace(/,/g, ''))
  if (!Number.isFinite(value) || value < 10_000) return label
  if (value >= 1_000_000) return `$${Number((value / 1_000_000).toFixed(2))}M`
  if (value >= 100_000) return `$${Math.round(value / 1000)}K`
  return `$${Number((value / 1000).toFixed(1))}K`
}

type SeatTimerStyle = CSSProperties & { '--turn-pct'?: number }

function AllInAnnouncement({ announcement }: { announcement: AllInAnnouncementView }) {
  // Shares the top lane with the toasts and jumps the queue: one banner at a time.
  useBannerLane(`all-in:${announcement.actionKey}`, true)
  const amountLabel = announcement.amountLabel?.replace(/\d{4,}/g, digits => Number(digits).toLocaleString())
  const amountCopy = amountLabel
    ? `${amountLabel} in the middle`
    : announcement.isHero ? 'Your stack is in the middle' : 'Stack in the middle'
  // Your own shove reads "You", never your name in the third person.
  const playerName = announcement.isHero ? 'You' : announcement.nickname

  return (
    <div
      className="all-in-announcement"
      data-hero={announcement.isHero ? 'true' : 'false'}
      data-visual-seat={announcement.visualSeat}
      role="status"
      aria-live="assertive"
      aria-label={`${announcement.nickname} is all in`}
    >
      <span className="all-in-flare" aria-hidden="true" />
      <span className="all-in-shockwave" aria-hidden="true" />
      <div className="all-in-chip-burst" aria-hidden="true">
        {Array.from({ length: 10 }, (_, index) => (
          <span key={index} className="all-in-chip" />
        ))}
      </div>
      <span className="all-in-kicker">All in</span>
      <strong className="all-in-player">{playerName}</strong>
      <span className="all-in-amount">{amountCopy}</span>
    </div>
  )
}

const SEAT_ACTION_WORDS: Record<SeatActionTone, string> = {
  fold: 'Folded',
  check: 'Check',
  call: 'Call',
  raise: 'Raise',
  'all-in': 'All-in',
}

/** Seat-chip stack: whole dollars up to $9,999, then $12.3K so it never truncates. */
export function formatSeatStack(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(amount >= 10_000_000 ? 0 : 1)}M`
  if (amount >= 10_000) return `$${(amount / 1000).toFixed(amount >= 100_000 ? 0 : 1)}K`
  return formatAmount(amount)
}

/**
 * 2D seat chip: a small avatar, name, stack and one status line with the
 * player's current bet. The whole chip is the tap target for reactions.
 */
const NO_WINNER_IDS: readonly string[] = []

function MobileEdgeSeat({
  player,
  visualSeat,
  displayStack,
  isActing,
  turnClock,
  isWinner = false,
  isLoser = false,
  winnerAmount,
  winnerHandDescription,
  winningCards = [],
  cardRevealControl,
  onNameClick,
  odds,
  isHandLive = false,
  isSelf = false,
}: {
  player: OpponentSeat
  visualSeat: number
  displayStack: number
  isActing: boolean
  /** The acting seat only: its ring and low-time look follow the turn clock. */
  turnClock?: TurnClock
  isWinner?: boolean
  /** The hand is paid and this seat did not win: shown cards dim. */
  isLoser?: boolean
  winnerAmount?: number
  /** "Flush, Queen high": named under the winner's amount. */
  winnerHandDescription?: string
  winningCards?: Card[]
  cardRevealControl?: React.ReactNode
  onNameClick?: (playerId: string) => void
  odds?: SeatOddsView
  isHandLive?: boolean
  /** The viewer's own chair in the all-seats (rail) layout: not a reaction target. */
  isSelf?: boolean
}) {
  const turn = useTurnClockValue(turnClock)
  const secondsLeft = turn?.secondsLeft
  const timerPercent = turn?.percent
  const isFolded = player.status === 'folded'
  const isDisconnected = player.status === 'disconnected' || !player.isConnected
  // Benched after missed hands (or by choice): keeps the seat, not dealt in.
  const isSittingOut = !isDisconnected && (player.isAway || (player.status === 'sitting_out' && player.stack > 0))
  const isAllIn = player.status === 'all_in'
  // Sat down while a hand was running: dealt in from the next one.
  const isJoiningNextHand = player.status === 'waiting' && !player.hasCards && isHandLive
  // Out of chips (lost it all): "Busted" until they rebuy. Never while the
  // showdown is still revealing (that would give the result away): only once
  // the hand is paid (isLoser), or for a seat that was not in the hand.
  const isBusted = player.stack <= 0 && displayStack <= 0 && player.bet <= 0 && !isWinner &&
    player.status !== 'all_in' && (isLoser || !player.hasCards)
  const blindRole = player.isBB ? 'big' : player.isSB ? 'small' : null
  // Your own chair (lobby, rail layout) reads "You" and is marked, never like an opponent.
  const mobileSeatName = isSelf ? 'You' : getMobileSeatName(player)
  const targetTitle = `Target ${player.nickname} for emojis`
  const holeCards = player.holeCards ?? []
  const { left: visibleLeftCard, right: visibleRightCard } = getVisibleSeatCards(
    player.showCards,
    holeCards
  )
  const hasVisibleHoleCards = Boolean(visibleLeftCard || visibleRightCard)
  // Once the hand is over, last-street tags ("Call", "Raise") are stale.
  const actionChip = isHandLive ? getSeatActionChip(player) : null
  const statusTone = isWinner && typeof winnerAmount === 'number' && winnerAmount > 0
    ? 'win'
    : (isDisconnected || isSittingOut) && !isFolded
      ? 'away'
      : actionChip?.tone ?? (blindRole ? 'blind' : 'idle')
  const classes = [
    'mobile-edge-seat',
    `mobile-seat-${visualSeat}`,
    isActing ? 'is-acting' : '',
    isActing && typeof secondsLeft === 'number' && secondsLeft <= 5 ? 'is-low-time' : '',
    isFolded ? 'is-folded' : '',
    isAllIn ? 'is-all-in' : '',
    isWinner ? 'is-winner' : '',
    isLoser && !isWinner ? 'is-loser' : '',
    hasVisibleHoleCards ? 'has-visible-cards' : '',
    isDisconnected ? 'is-disconnected' : '',
    isBusted ? 'is-busted' : '',
    cardRevealControl ? 'has-reveal-control' : '',
    isSelf ? 'is-self' : '',
  ].filter(Boolean).join(' ')
  const seatStyle: SeatTimerStyle | undefined = isActing && typeof timerPercent === 'number'
    ? { '--turn-pct': Math.round(timerPercent * 10) / 10 }
    : undefined
  const renderSeatCard = (card: Card) => (
    <PlayingCard
      card={card}
      size="xs"
      highlighted={isWinner && (
        winningCards.length === 0 || winningCards.some(
          winningCard => winningCard.rank === card.rank && winningCard.suit === card.suit
        )
      )}
    />
  )

  return (
    <div
      className={classes}
      data-mobile-seat={visualSeat}
      data-player-status={player.status}
      data-tone={getSeatTone(player)}
      style={seatStyle}
    >
      <SeatDisc player={player}>
        {player.isDealer && <span className="pn-seat-disc-dealer" aria-hidden="true">D</span>}
      </SeatDisc>
      {onNameClick && !isSelf && (
        <button
          type="button"
          className="mobile-seat-hit"
          onClick={() => onNameClick(player.id)}
          title={targetTitle}
          aria-label={targetTitle}
          data-player-target-trigger="seat"
        />
      )}
      {odds && <OddsPill odds={odds} playerName={player.nickname} className="mobile-seat-odds" />}
      <div className="mobile-seat-puck">
        {isActing && <span className="mobile-seat-ring" aria-hidden="true" />}
        <div className="mobile-seat-avatar" aria-hidden="true">
          {getSeatInitials(player.nickname)}
        </div>
        {player.hasCards && !isFolded && !hasVisibleHoleCards && (
          <span
            className="mobile-edge-seat-cards"
            aria-label={player.isPeeking ? 'Looking at their cards' : 'Holding cards'}
            data-peeking={player.isPeeking ? 'true' : undefined}
          >
            <span className="mobile-edge-card-back" />
            <span className="mobile-edge-card-back" />
          </span>
        )}
        {player.hasCards && !isFolded && !hasVisibleHoleCards && !isSelf && (
          // Eye badge: the "looking at their cards" tell. Always mounted so CSS can
          // keep it up for a beat after a quick tap.
          <span className="mobile-peek-eye" data-on={player.isPeeking ? 'true' : 'false'} aria-hidden="true">
            <svg viewBox="0 0 24 24" width="11" height="11" focusable="false">
              <path d="M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12Z" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
              <circle cx="12" cy="12" r="3.4" fill="currentColor" />
            </svg>
          </span>
        )}
        {player.isDealer && (
          <span className="mobile-seat-dealer" title="Dealer" aria-label="Dealer">D</span>
        )}
      </div>

      {isActing && typeof secondsLeft === 'number' && (
        <div
          className={`mobile-edge-seat-timer ${secondsLeft <= 5 ? 'is-low' : ''}`}
          role="timer"
          aria-label={`${secondsLeft} seconds left`}
        >
          {secondsLeft}s
        </div>
      )}

      <div className="mobile-edge-seat-main">
        <div className="mobile-edge-seat-name" data-long={mobileSeatName.length > 11 ? 'true' : undefined} title={player.nickname}>
          <span className="mobile-edge-seat-name-text">{mobileSeatName}</span>
        </div>
        <StickyNoteChip note={player.stickyNote} />
        <div
          className="mobile-edge-seat-stack"
          aria-label={`${mobileSeatName} stack ${formatAmount(displayStack)}`}
        >
          <TickingAmount value={displayStack} format={formatSeatStack} />
        </div>
      </div>

      {player.hasCards && hasVisibleHoleCards && (
        <div className="mobile-edge-seat-cards is-revealed">
          {visibleLeftCard ? renderSeatCard(visibleLeftCard) : (
            <span className="mobile-edge-card-back" aria-label="Hidden card" />
          )}
          {visibleRightCard ? renderSeatCard(visibleRightCard) : (
            <span className="mobile-edge-card-back" aria-label="Hidden card" />
          )}
        </div>
      )}

      <div className={`mobile-seat-status is-${statusTone}`}>
        {statusTone === 'win' ? (
          <>
            <CountUpAmount className="mobile-seat-action" value={winnerAmount ?? 0} prefix="+" format={formatAmount} />
            {winnerHandDescription && <small className="mobile-seat-hand">{winnerHandDescription}</small>}
          </>
        ) : isBusted ? (
          <span className="mobile-seat-action pn-seat-busted">Busted</span>
        ) : isJoiningNextHand ? (
          <span className="mobile-seat-action">Next hand</span>
        ) : statusTone === 'away' ? (
          <span className="mobile-seat-action">{isSittingOut ? 'Sitting out' : 'Away'}</span>
        ) : actionChip ? (
          <span
            key={`${actionChip.tone}-${player.lastActionId ?? actionChip.label}`}
            className="mobile-seat-action"
          >
            {SEAT_ACTION_WORDS[actionChip.tone]}
          </span>
        ) : blindRole ? (
          <span className={`mobile-blind-role is-${blindRole}`}>
            <strong aria-hidden="true">{blindRole === 'big' ? 'BB' : 'SB'}</strong>
            <span className="sr-only">{blindRole === 'big' ? 'Big Blind' : 'Small Blind'}</span>
          </span>
        ) : null}
        {player.bet > 0 && statusTone !== 'win' && (
          <MobileBetIndicator
            key={`${player.id}-${player.bet}`}
            amount={player.bet}
            ownerLabel={mobileSeatName}
            className="mobile-edge-bet-anchor"
          />
        )}
      </div>

      {cardRevealControl && (
        <div className="mobile-card-reveal-control">{cardRevealControl}</div>
      )}
    </div>
  )
}

function MobileHeroSeat({
  player,
  displayStack,
  isActing,
  isWinner,
  status,
  odds,
  statusIsHand = false,
  statusQuiet = false,
  isHandLive = false,
  companion = null,
}: {
  player: SeatPlayer
  displayStack: number
  isActing: boolean
  isWinner: boolean
  status: string
  odds?: SeatOddsView
  /** The status line is your hand's name ("Two Pair, Aces and Tens"), not a game status. */
  statusIsHand?: boolean
  /**
   * The status repeats what the action band says ("Your turn", "Dan to act"):
   * screen readers only. The box is always two lines (You / stack) and keeps one
   * size; your turn shows as the green ring alone.
   */
  statusQuiet?: boolean
  /** A hand is running (the ALL IN tag only shows while it is). */
  isHandLive?: boolean
  /**
   * Your Lady Luck badge. It sits on your own box's corner, so it can never
   * stick out over the name of the player beside you.
   */
  companion?: React.ReactNode
}) {
  const blindRole = player.isBB ? 'big' : player.isSB ? 'small' : null
  // All in and the hand still running: the status line is the red ALL IN plate.
  const isAllInLive = isHandLive && player.status === 'all_in' && !statusIsHand

  return (
    <div
      className={`mobile-hero-seat ${isActing ? 'is-acting' : ''} ${isWinner ? 'is-winner' : ''}`}
      data-tone={getSeatTone(player)}
    >
      {odds && <OddsPill odds={odds} playerName="You" className="mobile-seat-odds mobile-hero-odds" />}
      {companion}
      <SeatDisc player={player} />
      <div className="mobile-hero-avatar" aria-hidden="true">
        {getSeatInitials(player.nickname)}
      </div>
      <div className="mobile-hero-meta">
        <div className="mobile-hero-seat-name">
          You
          {player.isDealer && (
            <span className="mobile-seat-dealer" title="Dealer" aria-label="Dealer">D</span>
          )}
          {blindRole && (
            <span className={`mobile-blind-role is-${blindRole}`}>
              <strong aria-hidden="true">{blindRole === 'big' ? 'BB' : 'SB'}</strong>
              <span className="sr-only">{blindRole === 'big' ? 'Big Blind' : 'Small Blind'}</span>
            </span>
          )}
        </div>
        <StickyNoteChip note={player.stickyNote} />
        <div className="mobile-hero-seat-stack">
          <TickingAmount value={displayStack} format={formatAmount} />
        </div>
        <div
          className={`mobile-hero-seat-status ${statusIsHand ? 'is-hand' : ''} ${isAllInLive ? 'is-all-in' : ''}`}
          data-quiet={statusQuiet && !isAllInLive ? 'true' : undefined}
        >
          {status}
        </div>
      </div>
      {player.bet > 0 && (
        <MobileBetIndicator
          key={`${player.id}-${player.bet}`}
          amount={player.bet}
          ownerLabel="Your"
          className="mobile-hero-bet-anchor"
        />
      )}
    </div>
  )
}

/**
 * True when at least one other player could still act after the viewer (has
 * chips behind and has not folded). When nobody can, raising or shoving more
 * than the call changes nothing, so only Fold / Call (or Check) make sense.
 */
export function canAnyOpponentRespond(
  players: ReadonlyArray<Pick<SeatPlayer, 'id' | 'status' | 'stack'>>,
  yourId: string
): boolean {
  return players.some(player => (
    player.id !== yourId &&
    player.status === 'active' &&
    player.stack > 0
  ))
}

/**
 * Actions for the player to act. When the server says betting is not reopened
 * (a short all-in, or everyone else all-in) only call or fold remain, and
 * all-in only when it is no more than a call.
 */
export function getTurnActions({
  stack,
  toCall,
  canCheck,
  canRaise = true,
}: {
  stack: number
  toCall: number
  canCheck: boolean
  canRaise?: boolean
}): PokerAction[] {
  const actions: PokerAction[] = ['fold']
  if (canCheck) actions.push('check')
  else if (toCall > 0) actions.push('call')
  if (canRaise && stack > toCall) actions.push('raise')
  if (canRaise || stack <= toCall) actions.push('all_in')
  return actions
}

export function buildActionButtonDescriptors({
  legalActions,
  toCall,
  raiseAmount,
  allInAmount,
  othersCanRespond = true,
  isOpeningBet = false,
}: {
  legalActions: PokerAction[]
  toCall: number
  raiseAmount: number
  allInAmount?: number
  /** False when everyone else is all-in: Raise and All-in are dropped. */
  othersCanRespond?: boolean
  /** Nobody has bet this street yet: the wager button reads "Bet". */
  isOpeningBet?: boolean
}): PokerActionButtonDescriptor[] {
  const buttons: PokerActionButtonDescriptor[] = []
  const canBetMore = othersCanRespond || !legalActions.some(action => action === 'call' || action === 'check')

  if (legalActions.includes('call')) {
    buttons.push({
      key: 'call',
      label: 'Call',
      amountLabel: formatAmount(toCall),
      className: 'btn-call',
    })
  }

  if (legalActions.includes('check')) {
    buttons.push({
      key: 'check',
      label: 'Check',
      className: 'btn-check',
    })
  }

  if (canBetMore && legalActions.includes('raise')) {
    buttons.push({
      key: 'raise',
      label: isOpeningBet ? 'Bet' : 'Raise to',
      amountLabel: formatAmount(raiseAmount),
      className: 'btn-raise',
    })
  }

  if (canBetMore && legalActions.includes('all_in') && typeof allInAmount === 'number') {
    buttons.push({
      key: 'all_in',
      label: 'All-in',
      amountLabel: formatAmount(allInAmount),
      className: 'btn-all-in',
    })
  }

  if (legalActions.includes('fold')) {
    buttons.push({
      key: 'fold',
      label: 'Fold',
      className: 'btn-fold',
    })
  }

  return buttons
}

/**
 * Raise-to amount for a pot-fraction preset: call first, then bet the
 * fraction of the pot as it stands after the call.
 */
export function getPotFractionRaiseTo({
  totalPot,
  currentBet,
  toCall,
  fraction,
}: {
  totalPot: number
  currentBet: number
  toCall: number
  fraction: number
}): number {
  const potAfterCall = Math.max(0, totalPot) + Math.max(0, toCall)
  return Math.round(Math.max(0, currentBet) + fraction * potAfterCall)
}

const RAISE_PRESET_FRACTIONS = [
  { label: '1/4 Pot', fraction: 0.25 },
  { label: '1/2 Pot', fraction: 0.5 },
  { label: '3/4 Pot', fraction: 0.75 },
  { label: 'Pot', fraction: 1 },
] as const

/**
 * Pot-fraction presets for the desktop tray. Min is its own button, so any
 * preset that would equal it (or be illegal, or be a shove) is dropped.
 */
export function buildRaisePresetBets({
  totalPot,
  currentBet,
  toCall,
  effectiveMin,
  maxRaise,
}: {
  totalPot: number
  currentBet: number
  toCall: number
  effectiveMin: number
  maxRaise: number
}): Array<{ label: string; amount: number }> {
  const bets: Array<{ label: string; amount: number }> = []
  if (effectiveMin <= 0 || maxRaise <= 0) {
    return bets
  }

  for (const preset of RAISE_PRESET_FRACTIONS) {
    const amount = getPotFractionRaiseTo({ totalPot, currentBet, toCall, fraction: preset.fraction })
    if (amount <= effectiveMin || amount >= maxRaise) continue
    if (bets.some(bet => bet.amount === amount)) continue
    bets.push({ label: preset.label, amount })
  }

  return bets
}

/**
 * Parses what the player typed in the raise box. Returns null while the text
 * is not a usable number yet (empty, "-", "1e") so typing is never fought.
 */
export function parseRaiseDraft(text: string): number | null {
  const cleaned = text.replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    return null
  }
  const value = Math.floor(Number(cleaned))
  return Number.isFinite(value) ? value : null
}

export function resolveCheckFoldPreAction(legalActions: PokerAction[]): 'check' | 'fold' | null {
  if (legalActions.includes('check')) {
    return 'check'
  }

  return legalActions.includes('fold') ? 'fold' : null
}

export function getMobileCheckCallLabel(action?: PokerAction): 'CHECK' | 'CALL' | 'CHECK / CALL' {
  if (action === 'call') {
    return 'CALL'
  }

  if (action === 'check') {
    return 'CHECK'
  }

  return 'CHECK / CALL'
}

function formatEquityPercent(value: number): string {
  return `${value.toFixed(1)}%`
}

export { getVisibleOwnHandDescription }

function getLobbyStatusLabel(state: TableState, player: LobbyPlayer): string {
  if (player.isSpectator) {
    return state.phase === 'in_hand' && state.players.some(seatedPlayer => seatedPlayer.id === player.id)
      ? 'spectating next hand'
      : 'spectating'
  }

  if (!player.isSeated && state.phase === 'in_hand') {
    return 'waiting for next hand'
  }

  return player.status.replace('_', ' ')
}

export function buildPlayerManagementTags(
  player: LobbyPlayer,
  options: { yourId: string }
): string[] {
  const tags: string[] = []
  if (player.id === options.yourId) {
    tags.push('You')
  }
  if (player.isBot) {
    tags.push('Bot')
  }
  if (player.isSpectator) {
    tags.push('Spectator')
  } else if (player.isSeated) {
    tags.push('Seated')
  }
  if (!player.isConnected) {
    tags.push('Away')
  } else if (player.isAway) {
    tags.push('Sitting out')
  }
  return tags
}

export function getSpectatorRailState(
  lobbyPlayer: LobbyPlayer | undefined,
  isConnected: boolean,
  table: { openSeats?: number } = {}
): { canTakeSeat: boolean; actionLabel?: string; message: string } | null {
  if (!lobbyPlayer?.isSpectator) {
    return null
  }

  if (lobbyPlayer.isSeated) {
    // Standing up (or benched) mid-hand: still in the chair until it ends.
    return {
      canTakeSeat: false,
      actionLabel: undefined,
      message: 'Moving to the rail after this hand.',
    }
  }

  if (lobbyPlayer.stack <= 0) {
    return {
      canTakeSeat: false,
      actionLabel: undefined,
      // A status, not a second prompt: the one rebuy prompt is the out-of-chips
      // card (desktop) / the between-hands dock (phones).
      message: 'Out of chips.',
    }
  }

  if (!isConnected) {
    return {
      canTakeSeat: false,
      actionLabel: undefined,
      message: 'Reconnect before taking a seat.',
    }
  }

  if (table.openSeats !== undefined && table.openSeats <= 0) {
    return {
      canTakeSeat: false,
      actionLabel: undefined,
      message: 'Table is full. You are watching until a seat opens.',
    }
  }

  return {
    canTakeSeat: true,
    actionLabel: 'Take seat',
    message: 'A seat is open: sit in from the next hand.',
  }
}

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

export function resolveRaiseDraftAmount({
  currentAmount,
  effectiveMin,
  maxRaise,
  resetToMinimum,
}: {
  currentAmount: number
  effectiveMin: number
  maxRaise: number
  resetToMinimum: boolean
}): number {
  if (maxRaise <= 0) {
    return 0
  }

  if (resetToMinimum) {
    return effectiveMin
  }

  const nextAmount = Number.isFinite(currentAmount) ? currentAmount : effectiveMin
  return Math.max(effectiveMin, Math.min(maxRaise, nextAmount))
}

function getWaitingStatusText(
  state: TableState,
  lobbyPlayer: LobbyPlayer | undefined,
  isConnected: boolean
): string {
  if (!isConnected) {
    return 'Rejoining your seat and waiting for the table snapshot.'
  }

  if (lobbyPlayer?.isSpectator) {
    return 'You are in spectator mode and watching the table.'
  }

  if (state.players.length < 2) {
    return 'Waiting for at least one more player to sit down.'
  }

  if (state.winners && state.winners.length > 0) {
    return 'Setting up the next hand after showdown.'
  }

  return 'Waiting for the next hand.'
}

/** Your own win counts up as your hands bring the pot in and its chips go onto your stack (HERO_RAKE). */
const WIN_COUNT_MS = 1800

/** The engine's "Won $X" action line, which must wait for the payout stage. */
function isPayoutLabel(label: string | undefined): boolean {
  return Boolean(label && label.trim().toLowerCase().startsWith('won '))
}

/** Returns `value`, frozen at its last un-held value while `hold` is true. */
/**
 * Keeps the previous array while the new one holds the same plain data, so a
 * list that is rebuilt on every render (but rarely changes) stays the same
 * object for memo and effect dependencies. For small lists of plain values only.
 */
function useStableList<T>(value: T[]): T[] {
  const ref = useRef({ value, key: '' })
  const key = JSON.stringify(value)
  if (ref.current.key !== key) {
    ref.current = { value, key }
  }
  return ref.current.value
}

function useHeldValue<T>(value: T, hold: boolean): T {
  const heldRef = useRef(value)
  if (!hold) {
    heldRef.current = value
  }
  return hold ? heldRef.current : value
}

// memo: the room page re-renders for things the table does not take (sound
// state, toasts, the socket's own bookkeeping). The page passes stable
// callbacks, so the table only renders again when one of its props changed.
export const PokerTable = React.memo(PokerTableView)

function PokerTableView({
  state,
  socialState,
  yourId,
  isHost,
  isConnected,
  startingStackSetting,
  settingsOpen,
  suitColorMode,
  sceneMode = 'classic',
  soundMuted = false,
  soundVolume = 0.65,
  avatarCustomization = DEFAULT_PLAYER_AVATAR_CUSTOMIZATION,
  onAction,
  onStartGame,
  onAddBots,
  onRunItTwiceVote = () => {},
  onSplitPot = () => {},
  autoStartEnabled,
  onSetAutoStart,
  onUpdateSettings,
  onRemovePlayer,
  onAdjustPlayerStack,
  onSetPlayerSpectator,
  onSeatMe,
  onSetShowCards,
  onRequestCardReveal = () => {},
  onRespondCardReveal = () => {},
  onSetSuitColorMode,
  onSetSceneMode = () => {},
  onSetSoundMuted = () => {},
  onSetSoundVolume = () => {},
  onUpdateAvatar = () => {},
  onSoundCue = () => {},
  onPeekCards,
  onCloseSettings,
  onLeaveGame = () => {},
  onResetTable = () => {},
  onSendChat = () => {},
  onSendTargetChat = () => {},
  onSendEmote,
  onSendTargetEmote,
  prankEvents = NO_PRANK_EVENTS,
  gifEvents = NO_GIF_EVENTS,
  onSendGif,
  onBuyShot,
  onFlickChip,
  onPunchPlayer,
  onStickyNote,
  onFeedback,
  onSendLedgerMessage,
}: PokerTableProps) {
  // Narrow screens and touch-first devices (phones, tablets, iPad landscape)
  // use the simple 2D table; wide mouse-driven screens get the 3D room.
  // The Chill room is that same simple 2D table, even on a wide screen.
  // A GPU that cannot hold the 3D room (lost contexts, render errors) falls
  // back to that same 2D table instead of a black screen (threeFallback.ts).
  const threeFallback = useThreeFallback()
  const isTouchOrNarrow = useMediaQuery(TWO_D_LAYOUT_QUERY)
  const isMobileViewport = isTouchOrNarrow || sceneMode === 'chill' || threeFallback !== null
  // 2D table: your own cards lie face-up by default (Settings > My view can hide them again).
  // Chill on a wide mouse screen: bigger table, bet sizes always showing.
  const isChillWide = sceneMode === 'chill' && !isTouchOrNarrow
  const drinkContext = useDrinks()
  const isDesktopWidth = useMediaQuery('(min-width: 1024px)')
  const showThreeFallbackNotice = Boolean(threeFallback && isDesktopWidth && !isTouchOrNarrow && sceneMode !== 'chill')
  const shouldRenderDesktopThree = isDesktopWidth && !isMobileViewport
  const showdownView = useShowdownPresentation(state)
  const showdownPresentation = showdownView.presentation
  const runItTwiceVote = state.runItTwice?.status === 'voting' ? state.runItTwice : null
  const acceptedRunItTwice = state.runItTwice?.status === 'accepted' ? state.runItTwice : null
  // Someone moved to the rail mid-hand who is still live (all-in) keeps
  // playing their hand until it ends; only then do they become a spectator.
  const viewerSeat = state.players.find(player => player.id === yourId)
  const viewerIsLive = Boolean(
    state.phase === 'in_hand' &&
    viewerSeat?.hasCards &&
    (viewerSeat.status === 'active' || viewerSeat.status === 'all_in')
  )
  const isSpectatorViewer = Boolean(
    state.lobbyPlayers.find(player => player.id === yourId)?.isSpectator
  ) && !viewerIsLive
  const liveCardRevealTargetIds = useMemo(() => new Set(
    (state.cardRevealRequests ?? [])
      .filter(request => request.requesterId === yourId && request.status === 'approved')
      .map(request => request.targetId)
  ), [state.cardRevealRequests, yourId])
  // Betting closed at an all-in: the server tables every live hand for the
  // whole table, so nothing is hidden client side.
  const isTabledRunout = state.phase === 'in_hand' && (
    state.handOdds?.mode === 'all_in' || Boolean(state.allInRunout)
  )
  // Big beats (useBigMoments): an all-in runout's odds and hand names wait for each card to land.
  const bigMoments = useBigMoments({ state, yourId, isTabledRunout, presentation: showdownPresentation })
  const momentOddsView = bigMoments.oddsView
  const stateOddsView = useMemo(() => getHandOddsView(state), [state])
  const handOddsView = momentOddsView === undefined ? stateOddsView : momentOddsView
  const playerNamesById = useMemo(
    () => new Map(state.players.map(player => [player.id, player.nickname])),
    [state.players]
  )
  // Hands that were tabled during this hand's runout stay face up through the
  // showdown instead of flipping back over for the reveal.
  const tabledHandsRef = useRef<{ handNumber: number; ids: Set<string> }>({ handNumber: -1, ids: new Set() })
  if (tabledHandsRef.current.handNumber !== state.handNumber) {
    tabledHandsRef.current = { handNumber: state.handNumber, ids: new Set() }
  }
  if (isTabledRunout) {
    for (const player of state.players) {
      if ((player.holeCards?.length ?? 0) === 2 && player.showCards === 'both') {
        tabledHandsRef.current.ids.add(player.id)
      }
    }
  }
  const tabledHandIds = tabledHandsRef.current.ids
  const privacyProtectedPlayers = useMemo(() => {
    if (state.phase !== 'in_hand' || isSpectatorViewer || isTabledRunout) {
      return state.players
    }

    return state.players.map(player => {
      if (player.id === yourId || liveCardRevealTargetIds.has(player.id)) {
        return player
      }

      return player.holeCards || player.showCards !== 'none'
        ? { ...player, holeCards: undefined, showCards: 'none' as const }
        : player
    })
  }, [isSpectatorViewer, isTabledRunout, liveCardRevealTargetIds, state.phase, state.players, yourId])
  const showWinnerHighlights = !showdownPresentation.isShowdown || showdownPresentation.winningHandHighlighted
  // An agreed split pays both players but nobody won: no winner badge, glow or win/lose tone.
  const isAgreedSplit = state.phase === 'between_hands' && state.splitPot?.status === 'agreed'
  const showWinnerBadges = showWinnerHighlights && !isAgreedSplit
  const showWinnerPayout = !showdownPresentation.isShowdown || showdownPresentation.payoutStarted
  const showWinnerResults = !showdownPresentation.isShowdown || showdownPresentation.resultsVisible
  // Lady Luck and the 7-2 bounty announce who won, so they wait for the
  // results stage instead of spoiling the reveal.
  const holdResultAnnouncements = showdownPresentation.isShowdown && !showdownPresentation.resultsVisible
  const presentedCompanion = useHeldValue(state.companion, holdResultAnnouncements)
  const presentedBounty = holdResultAnnouncements ? undefined : state.bounty
  const showdownPresentedPlayers = useMemo(() => {
    if (!showdownPresentation.isShowdown) {
      return privacyProtectedPlayers
    }

    return privacyProtectedPlayers.map(player => {
      // Keep the local player's already-known hand in place. Every other live
      // hand flips at its existing seat according to the shared timeline.
      if (player.id === yourId || tabledHandIds.has(player.id)) {
        return player
      }

      const revealMode = getShowdownRevealMode(showdownPresentation, player.id)
      return revealMode === null || revealMode === player.showCards
        ? player
        : { ...player, showCards: revealMode }
    })
  }, [privacyProtectedPlayers, showdownPresentation, tabledHandIds, yourId])
  const showdownPresentedState = useMemo(
    () => showdownPresentedPlayers === state.players && presentedCompanion === state.companion
      ? state
      : { ...state, players: showdownPresentedPlayers, companion: presentedCompanion },
    [presentedCompanion, showdownPresentedPlayers, state]
  )
  const allViewportTableView = useMemo(
    () => createThreeTableViewModel(showdownPresentedState, yourId),
    [showdownPresentedState, yourId]
  )
  const threeTableView = shouldRenderDesktopThree ? allViewportTableView : null
  const showdownThreeTableView = useMemo(() => {
    if (!threeTableView) {
      return threeTableView
    }

    const suppressWinnerEffects = !showWinnerBadges
    const clearCollectedPot = showdownPresentation.isShowdown && showdownPresentation.payoutStarted
    // Until the payout stage nothing may spoil the result: no "Won $X" plate
    // label and every stack still shows its pre-payout amount.
    const holdPayout = showdownPresentation.isShowdown && !showdownPresentation.payoutStarted
    const pendingWinnings = new Map<string, number>()
    if (holdPayout) {
      for (const winner of state.winners ?? []) {
        pendingWinnings.set(winner.playerId, (pendingWinnings.get(winner.playerId) ?? 0) + winner.amount)
      }
    }

    if (!suppressWinnerEffects && !clearCollectedPot && !holdPayout) {
      return threeTableView
    }

    const presentPlayer = <T extends ThreeTableViewModel['players'][number]>(player: T): T => {
      if (!suppressWinnerEffects && !holdPayout) return player
      const won = pendingWinnings.get(player.id) ?? 0
      return {
        ...player,
        isWinner: suppressWinnerEffects ? false : player.isWinner,
        stack: holdPayout ? Math.max(0, player.stack - won) : player.stack,
        lastAction: holdPayout && isPayoutLabel(player.lastAction) ? undefined : player.lastAction,
        statusAction: holdPayout && isPayoutLabel(player.statusAction) ? undefined : player.statusAction,
      }
    }

    return {
      ...threeTableView,
      payoutHeld: holdPayout,
      payoutIds: isAgreedSplit ? state.winners?.map(winner => winner.playerId) : undefined,
      collectedPot: clearCollectedPot ? 0 : threeTableView.collectedPot,
      players: threeTableView.players.map(presentPlayer),
      hero: threeTableView.hero ? presentPlayer(threeTableView.hero) : threeTableView.hero,
    }
  }, [
    isAgreedSplit,
    showWinnerBadges,
    showdownPresentation.isShowdown,
    showdownPresentation.payoutStarted,
    state.winners,
    threeTableView,
  ])
  // The nameplate odds follow the presented runout (they slide as each card lands, not as it is sent).
  const presentedThreeTableView = useMemo(() => {
    const base = showdownThreeTableView ?? threeTableView
    if (!base || momentOddsView === undefined) return base
    const withOdds = <T extends ThreeTableViewModel['players'][number]>(player: T): T => {
      const odds = momentOddsView?.byPlayer.get(player.id)
      return odds === player.odds ? player : { ...player, odds }
    }
    return {
      ...base,
      players: base.players.map(withOdds),
      hero: base.hero ? withOdds(base.hero) : base.hero,
    }
  }, [momentOddsView, showdownThreeTableView, threeTableView])
  const latestAllInAnnouncement = allViewportTableView.allInAnnouncement
  const latestAllInActionKey = latestAllInAnnouncement?.actionKey ?? ''
  const [activeAllInAnnouncement, setActiveAllInAnnouncement] = useState<AllInAnnouncementView | null>(null)
  // The table menu plays a short exit when it closes (clicks pass through at once).
  const settingsPresence = usePresence(settingsOpen, MOTION_MS.exit)
  const consumedAllInActionKeyRef = useRef<string | null>(latestAllInActionKey || null)
  const me = state.players.find(player => player.id === yourId)
  const lobbyMe = state.lobbyPlayers.find(player => player.id === yourId)
  const actingPlayer = state.players.find(player => player.id === state.actingPlayerId)
  const isMyTurn = state.actingPlayerId === yourId
  const isInHand = state.phase === 'in_hand'

  // One action per turn. A click (or shortcut) marks that button pressed at
  // once and swallows any repeat until the server moves the turn on, so a
  // double-click or click + key can never send two actions. If the server
  // rejects it, the lock lifts after a moment and the toast explains why.
  const turnKey = `${state.handNumber}:${state.round ?? ''}:${state.actingPlayerId ?? ''}:${state.currentBet}:${me?.bet ?? 0}:${me?.status ?? ''}`
  const turnKeyRef = useRef(turnKey)
  turnKeyRef.current = turnKey
  const [pendingAction, setPendingAction] = useState<{ key: PokerAction; turnKey: string } | null>(null)
  const pendingActionRef = useRef(pendingAction)
  const isActionPending = pendingAction !== null && pendingAction.turnKey === turnKey
  useEffect(() => {
    if (!pendingAction) return
    if (pendingAction.turnKey !== turnKey) {
      pendingActionRef.current = null
      setPendingAction(null)
      return
    }
    const timeout = window.setTimeout(() => {
      pendingActionRef.current = null
      setPendingAction(null)
    }, ACTION_PENDING_TIMEOUT_MS)
    return () => window.clearTimeout(timeout)
  }, [pendingAction, turnKey])
  const isMyTurnRef = useRef(isMyTurn)
  isMyTurnRef.current = isMyTurn
  const submitAction = useCallback((action: PokerAction, amount?: number) => {
    const pending = pendingActionRef.current
    if (pending && pending.turnKey === turnKeyRef.current) return
    // A local server can answer before the second click of a double-click
    // lands and hand the turn to someone else: never act off-turn.
    if (!isMyTurnRef.current) return
    const next = { key: action, turnKey: turnKeyRef.current }
    pendingActionRef.current = next
    setPendingAction(next)
    onAction(action, amount)
  }, [onAction])
  const betweenHands = !isInHand
  const hasCompletedHandWinner = betweenHands && Boolean(state.winners?.length)
  const isSpectator = isSpectatorViewer
  const isCompletedHandReveal = state.phase === 'between_hands' && Boolean(state.winners?.length)
  const isFoldedViewer = me?.status === 'folded' && (isInHand || isCompletedHandReveal)
  const canShowRevealedCards = isSpectator || hasCompletedHandWinner || isTabledRunout
  const canAdjustShownCards = Boolean(me?.holeCards?.length) && hasCompletedHandWinner
  const cardRevealRequests = state.cardRevealRequests ?? []
  const pendingIncomingCardRequest = cardRevealRequests.find(request => (
    request.targetId === yourId && request.status === 'pending'
  ))
  const incomingCardRequester = pendingIncomingCardRequest
    ? state.players.find(player => player.id === pendingIncomingCardRequest.requesterId)
    : undefined
  // Only offer "See / Ask" where it can still show something: not for hands
  // the table is already seeing (a showdown reveal, cards shown by choice),
  // unless this viewer has a request running for them.
  const showdownParticipantIds = new Set(
    showdownPresentation.isShowdown ? showdownView.participants.map(player => player.id) : []
  )
  const requestableCardPlayers = isFoldedViewer
      ? privacyProtectedPlayers.filter(player => {
        if (
          player.id === yourId ||
          !player.hasCards ||
          !(player.status === 'active' || player.status === 'all_in' || player.status === 'folded')
        ) {
          return false
        }
        const hasOwnRequest = cardRevealRequests.some(request => (
          request.requesterId === yourId && request.targetId === player.id
        ))
        if (hasOwnRequest) return true
        const alreadyVisible = Boolean(player.holeCards?.length) && player.showCards !== 'none'
        return !alreadyVisible && !showdownParticipantIds.has(player.id)
      })
    : []
  // requestableCardPlayers is a new list on every render, so this one is too:
  // useStableList hands back the same array until an action actually changes.
  const cardRevealActions = useStableList(useMemo<CardRevealSeatAction[]>(() => {
    if (settingsOpen) {
      return []
    }

    return requestableCardPlayers.map(player => createCardRevealSeatAction(
      player,
      cardRevealRequests.find(request => (
        request.requesterId === yourId && request.targetId === player.id
      )),
      isConnected
    ))
  }, [cardRevealRequests, isConnected, requestableCardPlayers, settingsOpen, yourId]))
  const cardRevealActionByPlayerId = useMemo(
    () => new Map(cardRevealActions.map(action => [action.playerId, action])),
    [cardRevealActions]
  )
  const visibleOwnPlayer = (
    !isSpectator &&
    me &&
    me.holeCards &&
    me.holeCards.length > 0
  ) ? me : null
  const shouldShowOwnHand = visibleOwnPlayer !== null
  const ownHandCards = visibleOwnPlayer?.holeCards ?? []
  // Desktop 3D: the hero's own seat is hidden in the room, so the bottom tray
  // stands in for it and holds its cards back until they would have landed in
  // the deal (see ownHandDeal.ts). Computed once per deal.
  const heroDealKey = threeTableView && visibleOwnPlayer
    ? `${state.handNumber}:${ownHandCards.map(card => `${card.rank}${card.suit}`).join('-')}`
    : ''
  const heroDealRef = useRef<{ key: string; landsAt: [number, number] | null }>({ key: '', landsAt: null })
  if (heroDealRef.current.key !== heroDealKey) {
    const landings = heroDealKey && threeTableView ? getHeroHoleCardLandings(threeTableView.players) : null
    const dealtAt = Date.now()
    heroDealRef.current = {
      key: heroDealKey,
      landsAt: landings ? [dealtAt + landings[0] * 1000, dealtAt + landings[1] * 1000] : null,
    }
  }
  const heroDealLandsAt = heroDealRef.current.landsAt ?? undefined
  const ownShowCardsMode: ShowCardsMode = canShowRevealedCards ? visibleOwnPlayer?.showCards ?? 'none' : 'none'
  const isOwnHandFolded = isInHand && visibleOwnPlayer?.status === 'folded'
  // Folded cards leave the hand area until the hand is over.
  const isOwnHandTuckedAway = isOwnHandTucked(state.phase, visibleOwnPlayer?.status)
  // A hand won by everyone folding ends with the street's bets still set on
  // the players; those chips already went to the winner, so drop the label.
  const heroTableBetAmount = !isSpectator && me && isInHand ? me.bet : 0
  const showHeroBottomSummary = Boolean(threeTableView && visibleOwnPlayer && !isSpectator)
  // After a hand ends by a fold, the streets nobody played (state.rabbitCards)
  // are dealt into the free board spots, dimmed and labelled "Rabbit". They
  // never feed a hand-strength label or a winner.
  const rabbitCards = useMemo(
    () => getShownRabbitCards(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.phase, state.round, state.rabbitCards, state.communityCards, state.runItTwice?.status]
  )
  const rabbitCardCount = rabbitCards.length
  // Hand names only ever use the cards that were played.
  // (In an all-in runout only the cards already face up: a card still on its way gives nothing away.)
  const momentBoardCount = bigMoments.presentedBoardCount
  const playedBoardCards = useMemo(
    () => momentBoardCount === null || momentBoardCount >= state.communityCards.length
      ? state.communityCards
      : state.communityCards.slice(0, momentBoardCount),
    [momentBoardCount, state.communityCards]
  )
  const heroWentToShowdown = showdownPresentation.isShowdown &&
    showdownView.participants.some(player => player.id === yourId)
  // A folded hand has no strength to report, including between hands.
  const ownHandHasFolded = visibleOwnPlayer?.status === 'folded'
  // Your cards are open on this screen right now (not only what the server last heard).
  const [ownCardsOpenHere, setOwnCardsOpenHere] = useState(false)
  const handleOwnPeekChange = useCallback((peeking: boolean) => {
    setOwnCardsOpenHere(peeking)
    onPeekCards?.(peeking)
  }, [onPeekCards])

  const ownHandDescription = useMemo(
    () => ownHandHasFolded || acceptedRunItTwice
      ? null
      : getVisibleOwnHandDescription(ownHandCards, playedBoardCards),
    [acceptedRunItTwice, ownHandHasFolded, ownHandCards, playedBoardCards]
  )

  useEffect(() => {
    if (!latestAllInAnnouncement || !latestAllInActionKey) {
      return
    }

    if (consumedAllInActionKeyRef.current === latestAllInActionKey) {
      return
    }

    consumedAllInActionKeyRef.current = latestAllInActionKey
    setActiveAllInAnnouncement(latestAllInAnnouncement)
  }, [latestAllInActionKey])

  // Clear the banner on its own timer: tying it to the latest action key let a
  // new snapshot cancel the timeout and leave a ghost banner on screen.
  const activeAllInActionKey = activeAllInAnnouncement?.actionKey ?? null
  useEffect(() => {
    if (!activeAllInActionKey) {
      return
    }

    const timeout = window.setTimeout(() => {
      setActiveAllInAnnouncement(current => (
        current?.actionKey === activeAllInActionKey ? null : current
      ))
    }, ALL_IN_ANNOUNCEMENT_MS)

    return () => window.clearTimeout(timeout)
  }, [activeAllInActionKey])
  const [socialTick, setSocialTick] = useState(() => Date.now())
  const [targetEmotePlayerId, setTargetEmotePlayerId] = useState<string | null>(null)
  const [targetEmotePickerOpen, setTargetEmotePickerOpen] = useState(false)
  const [flickReadyAt, setFlickReadyAt] = useState(0)
  const [punchReadyAt, setPunchReadyAt] = useState(0)
  /** My last sticky note (hand + time): one per hand, then a short cooldown. The server has the last word. */
  const [stickyUsed, setStickyUsed] = useState<{ hand: number; at: number } | null>(null)
  const [stickyNow, setStickyNow] = useState(() => Date.now())
  const [targetQuickEmotes, setTargetQuickEmotes] = useState<string[]>(() => (
    [...DEFAULT_TARGETED_QUICK_EMOTES]
  ))
  const targetEmoteTriggerRef = useRef<HTMLElement | null>(null)
  // Same seats, same list: a new snapshot must not look like new players.
  const playerIds = useStableList(useMemo(() => state.players.map(player => player.id), [state.players]))
  const playerIdSet = useMemo(() => new Set(playerIds), [playerIds])
  // Not content-stabilised on purpose: the room's emote effect re-runs on each
  // snapshot, which is how an emote that arrived before the scene was up still plays.
  const threeEmoteReactions = useMemo(
    () => createThreeEmoteReactions(
      socialState,
      playerIds,
      socialTick,
      getEmoteGlyph,
      id => state.lobbyPlayers.find(player => player.id === id)?.nickname
    ),
    [playerIds, socialState, socialTick, state.lobbyPlayers]
  )
  const threeChatMessages = useMemo(
    () => createThreeChatMessages(socialState, playerIds, socialTick),
    [playerIds, socialState, socialTick]
  )

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(TARGETED_QUICK_EMOTES_STORAGE_KEY)
      if (!stored) {
        return
      }

      const parsed = JSON.parse(stored)
      if (Array.isArray(parsed)) {
        setTargetQuickEmotes(updateTargetedQuickEmotes(
          parsed.filter((value): value is string => typeof value === 'string'),
          ''
        ))
      }
    } catch {
      // Local storage is optional; defaults remain available when it is blocked.
    }
  }, [])

  const orderedOpponents = useMemo<OpponentSeat[]>(() => {
    if (isSpectator || !me) {
      return showdownPresentedPlayers
        .map(player => ({
          ...player,
          showCards: canShowRevealedCards || (
            isFoldedViewer && liveCardRevealTargetIds.has(player.id)
          ) ? player.showCards : 'none',
          visualSeat: player.seatIndex,
        }))
        .sort((a, b) => a.visualSeat - b.visualSeat)
    }

    const mySeat = me.seatIndex
    return showdownPresentedPlayers
      .map(player => ({
        ...player,
        showCards: canShowRevealedCards || (
          isFoldedViewer && liveCardRevealTargetIds.has(player.id)
        ) ? player.showCards : 'none',
        visualSeat: (player.seatIndex - mySeat + 8) % 8,
      }))
      .sort((a, b) => a.visualSeat - b.visualSeat)
  }, [canShowRevealedCards, isFoldedViewer, isSpectator, liveCardRevealTargetIds, me, showdownPresentedPlayers])

  const occupiedVisualSeats = useMemo(() => {
    const occupied = new Set<number>()

    orderedOpponents.forEach(player => occupied.add(player.visualSeat))

    if (me && !isSpectator) {
      occupied.add(0)
    }

    return occupied
  }, [isSpectator, me, orderedOpponents])

  const emptyVisualSeats = useMemo(() => {
    return SEAT_LAYOUTS
      .map((layout, visualSeat) => ({
        ...layout,
        visualSeat,
      }))
      .filter(layout => !occupiedVisualSeats.has(layout.visualSeat))
  }, [occupiedVisualSeats])

  // 2D seat grid: everyone but the hero (once the hero has cards), in table order.
  const mobileEdgeOpponents = useMemo<OpponentSeat[]>(
    () => orderedOpponents.filter(player => !(shouldShowOwnHand && !isSpectator && player.id === yourId)),
    [isSpectator, orderedOpponents, shouldShowOwnHand, yourId]
  )

  const toCall = me ? Math.min(state.currentBet - me.bet, me.stack) : 0
  const canCheck = me ? me.bet >= state.currentBet : false
  const mayRaise = state.canRaise !== false

  const legalActions = useMemo(() => {
    if (!isMyTurn || !me || me.status !== 'active' || !isConnected) {
      return []
    }
    return getTurnActions({ stack: me.stack, toCall, canCheck, canRaise: mayRaise })
  }, [canCheck, isConnected, isMyTurn, mayRaise, me, toCall])
  // Desktop keeps the tray up (buttons disabled) through a brief reconnect so
  // the decision does not vanish; mobile has its own reconnect banner.
  const turnActions = useMemo<Array<'fold' | 'check' | 'call' | 'raise' | 'all_in'>>(() => {
    if (!isMyTurn || !me || me.status !== 'active') {
      return []
    }
    return getTurnActions({ stack: me.stack, toCall, canCheck, canRaise: mayRaise })
  }, [canCheck, isMyTurn, mayRaise, me, toCall])
  const isTrayReconnecting = !isConnected && !isMobileViewport && turnActions.length > 0
  const trayActions = legalActions.length > 0 ? legalActions : isTrayReconnecting ? turnActions : legalActions
  const hasActionTray = isInHand && isMyTurn && Boolean(me) && trayActions.length > 0
  // Pre-actions: queued while someone else decides, sent as a normal action
  // only from a snapshot where it really is your turn (the server still
  // validates it). A queue lives for one hand and one street.
  const [queuedPreAction, setQueuedPreAction] = useState<QueuedPreAction | null>(null)
  const [preActionNote, setPreActionNote] = useState<{ id: number; text: string; tone: 'done' | 'cancelled' } | null>(null)
  const preActionToCall = Math.max(0, toCall)
  const canQueuePreAction = Boolean(
    isInHand &&
    state.actingPlayerId &&
    !isMyTurn &&
    me?.status === 'active' &&
    visibleOwnPlayer &&
    isConnected &&
    !settingsOpen
  )
  // The chips keep their slot for the whole time you are live in the hand:
  // between streets (nobody to act yet) they stay put, just inactive, instead
  // of vanishing and reflowing the table under your thumb for a second.
  const preActionSlotLive = Boolean(
    isInHand &&
    !isMyTurn &&
    me?.status === 'active' &&
    visibleOwnPlayer &&
    isConnected &&
    !settingsOpen
  )
  // The pre-action versions of Fold / Check-Call live in the action area's
  // own slots (see ActionArea), on every layout.
  const showPreActionBar = preActionSlotLive
  const meStack = me?.stack ?? 0
  const preActionOptions = useMemo(
    () => showPreActionBar ? getPreActionOptions({ toCall: preActionToCall, stack: meStack }) : [],
    [meStack, preActionToCall, showPreActionBar]
  )

  const togglePreAction = useCallback((kind: PreActionKind) => {
    setQueuedPreAction(current => (
      isPreActionOptionActive(current, kind)
        ? null
        : createPreAction(kind, { handNumber: state.handNumber, round: state.round, toCall: preActionToCall })
    ))
  }, [preActionToCall, state.handNumber, state.round])

  useEffect(() => {
    if (!preActionNote) {
      return
    }
    const timeout = window.setTimeout(() => {
      setPreActionNote(current => (current?.id === preActionNote.id ? null : current))
    }, preActionNote.tone === 'cancelled' ? 3200 : 2400)
    return () => window.clearTimeout(timeout)
  }, [preActionNote])

  useEffect(() => {
    if (!queuedPreAction) {
      return
    }

    const check = reconcilePreAction(queuedPreAction, {
      handNumber: state.handNumber,
      round: state.round,
      toCall: preActionToCall,
      isLive: isInHand && me?.status === 'active' && isConnected && !settingsOpen,
    })
    if (!check.keep) {
      setQueuedPreAction(null)
      if (check.note) {
        setPreActionNote({ id: Date.now(), text: check.note, tone: 'cancelled' })
      }
      return
    }

    if (!isMyTurn || legalActions.length === 0) {
      return
    }

    const action = resolvePreAction(queuedPreAction, {
      handNumber: state.handNumber,
      round: state.round,
      toCall: preActionToCall,
      legalActions,
    })
    setQueuedPreAction(null)
    if (!action) {
      return
    }
    submitAction(action)
    setPreActionNote({ id: Date.now(), text: describeAutoAction(action, preActionToCall), tone: 'done' })
  }, [
    isConnected,
    isInHand,
    isMyTurn,
    legalActions,
    me?.status,
    submitAction,
    preActionToCall,
    queuedPreAction,
    settingsOpen,
    state.handNumber,
    state.round,
  ])

  // What you face when the action reaches you, spelled out.
  const turnPromptInput = useMemo<TurnPromptInput | null>(() => (
    me && isMyTurn
      ? {
        round: state.round,
        toCall: Math.max(0, toCall),
        stack: me.stack,
        myBet: me.bet,
        currentBet: state.currentBet,
        isSB: me.isSB,
        isBB: me.isBB,
        smallBlind: state.smallBlind,
        bigBlind: state.bigBlind,
        hasActedThisRound: me.hasActedThisRound,
      }
      : null
  ), [isMyTurn, me, state.bigBlind, state.currentBet, state.round, state.smallBlind, toCall])
  const turnPrompt = useMemo(
    () => turnPromptInput ? getTurnPrompt(turnPromptInput) : null,
    [turnPromptInput]
  )
  const heroTurnKey = isMyTurn && isInHand
    ? `${state.handNumber}:${state.round ?? 'none'}:${state.actionSequence ?? 0}`
    : null

  // One-time beginner tip for a blind's first decision.
  const [blindTipDismissed, setBlindTipDismissed] = useState(true)
  useEffect(() => {
    try {
      setBlindTipDismissed(window.localStorage.getItem(BLIND_TIP_STORAGE_KEY) === '1')
    } catch {
      setBlindTipDismissed(false)
    }
  }, [])
  const dismissBlindTip = useCallback(() => {
    setBlindTipDismissed(true)
    try {
      window.localStorage.setItem(BLIND_TIP_STORAGE_KEY, '1')
    } catch {
      // Storage is optional; the tip just stays hidden for this session.
    }
  }, [])
  const blindTip = !blindTipDismissed && turnPromptInput && !queuedPreAction
    ? getBlindTip(turnPromptInput)
    : null
  // Seen once is enough: when the decision it explained is over, retire it.
  const blindTipShownRef = useRef(false)
  useEffect(() => {
    if (blindTip) {
      blindTipShownRef.current = true
    } else if (blindTipShownRef.current && !isMyTurn) {
      blindTipShownRef.current = false
      dismissBlindTip()
    }
  }, [blindTip, dismissBlindTip, isMyTurn])

  // A short buzz on phones when the action reaches you (the chime is played
  // by the room soundscape and follows the mute setting).
  useEffect(() => {
    if (!heroTurnKey || !isMobileViewport || queuedPreAction) {
      return
    }
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') {
      return
    }
    try {
      navigator.vibrate([35, 60, 35])
    } catch {
      // Some browsers refuse without a recent user gesture.
    }
    // Only a new decision should buzz, not a queue change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heroTurnKey, isMobileViewport])

  const settingsOpenRef = useRef(settingsOpen)
  settingsOpenRef.current = settingsOpen
  const onCloseSettingsRef = useRef(onCloseSettings)
  onCloseSettingsRef.current = onCloseSettings
  // Phones: your turn starting folds the player card away, so the clock and
  // the action tray are never hidden behind it (chat closes itself the same way).
  useEffect(() => {
    if (!heroTurnKey || !isMobileViewport) return
    setTargetEmotePlayerId(null)
    setTargetEmotePickerOpen(false)
    // The table menu too: on a phone it covers the whole tray.
    if (settingsOpenRef.current) onCloseSettingsRef.current()
  }, [heroTurnKey, isMobileViewport])

  const maxRaise = me ? me.stack + me.bet : 0
  const effectiveMin = Math.min(state.minRaise, maxRaise)
  const [raiseAmount, setRaiseAmount] = useState(effectiveMin)
  const bettingDecisionKey = `${state.handNumber}:${state.round ?? 'none'}:${state.actingPlayerId ?? 'none'}`
  // The raise sizing row is always on screen (dimmed until it is your turn);
  // the 2D band it sits in has one fixed height (app/styles/action-area.css).

  useEffect(() => {
    setRaiseAmount(current => resolveRaiseDraftAmount({
      currentAmount: current,
      effectiveMin,
      maxRaise,
      resetToMinimum: isMyTurn,
    }))
  }, [bettingDecisionKey, effectiveMin, isMyTurn, maxRaise])

  // Raw text in the desktop raise box while the player types; clamped only
  // on blur / Enter / submit so "150" is never rewritten mid-keystroke.
  const [raiseDraft, setRaiseDraft] = useState<string | null>(null)
  const raiseInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setRaiseDraft(null)
  }, [bettingDecisionKey])

  const clampRaiseAmount = useCallback((amount: number) => {
    if (maxRaise <= 0) {
      return 0
    }

    return Math.max(effectiveMin, Math.min(maxRaise, amount))
  }, [effectiveMin, maxRaise])

  const parsedRaiseDraft = raiseDraft === null ? null : parseRaiseDraft(raiseDraft)
  const displayRaiseAmount = parsedRaiseDraft === null
    ? raiseAmount
    : clampRaiseAmount(parsedRaiseDraft)
  const raiseDraftHint = parsedRaiseDraft !== null && parsedRaiseDraft < effectiveMin
    ? 'below-min'
    : parsedRaiseDraft !== null && parsedRaiseDraft > maxRaise
      ? 'above-max'
      : null

  const setClampedRaiseAmount = useCallback((amount: number) => {
    setRaiseDraft(null)
    setRaiseAmount(clampRaiseAmount(amount))
  }, [clampRaiseAmount])

  const commitRaiseDraft = useCallback((): number => {
    const amount = clampRaiseAmount(parsedRaiseDraft ?? raiseAmount)
    setRaiseDraft(null)
    setRaiseAmount(amount)
    return amount
  }, [clampRaiseAmount, parsedRaiseDraft, raiseAmount])

  const adjustRaiseAmount = useCallback((delta: number) => {
    const base = clampRaiseAmount(parsedRaiseDraft ?? raiseAmount)
    setRaiseDraft(null)
    setRaiseAmount(clampRaiseAmount(base + delta))
  }, [clampRaiseAmount, parsedRaiseDraft, raiseAmount])

  const handleRaise = useCallback(() => {
    if (!isConnected) {
      onFeedback('You are reconnecting. Raise is disabled until the table is live again.', 'error')
      return
    }

    submitAction('raise', commitRaiseDraft())
  }, [commitRaiseDraft, isConnected, submitAction, onFeedback])

  // The turn countdown is a store: a tick re-renders only what shows the clock
  // (TurnClockSlot and the useTurnClock* readers), never this whole table.
  const turnClock = useTurnClock(
    state.actionTimerStart,
    state.actionTimerDuration,
    state.serverNow
  )
  // Last seconds of your own clock: the action area says what a timeout will do
  // (fold, or a free check), and TurnWarningCue knocks once as that appears.
  // Everyone sees the acting opponent's clock drain on their nameplate.
  const opponentTimerVisible = isInHand && Boolean(actingPlayer) && !isMyTurn && Boolean(state.actionTimerStart)
  const opponentTimerLow = useTurnClockSelect(turnClock, clock => opponentTimerVisible && clock.percent < 25) === true

  useEffect(() => {
    const activeExpiries = socialState.active.flatMap(entry =>
      [entry.messageExpiresAt, entry.emoteExpiresAt].filter(
        (value): value is number => typeof value === 'number' && value > Date.now()
      )
    )

    if (activeExpiries.length === 0) {
      return
    }

    const nextExpiry = Math.min(...activeExpiries)
    const timeout = window.setTimeout(() => {
      setSocialTick(Date.now())
    }, Math.max(50, nextExpiry - Date.now() + 50))

    return () => window.clearTimeout(timeout)
  }, [socialState])

  const activeSocialByPlayer = useMemo(
    () => buildActiveSocialByPlayer(socialState.active, socialTick),
    [socialState.active, socialTick]
  )
  const heroSocial = activeSocialByPlayer.get(yourId) ?? {}
  const gifSeatedIds = useMemo(() => new Set(state.players.map(player => player.id)), [state.players])

  const targetedPlayer = targetEmotePlayerId
    ? state.players.find(player => player.id === targetEmotePlayerId)
    : null
  const winnerAmounts = useMemo(
    () => new Map((state.winners ?? []).map(winner => [winner.playerId, winner.amount])),
    [state.winners]
  )
  const winnerVenmoUsernames = useMemo(
    () => new Map((state.winners ?? []).map(winner => [winner.playerId, winner.venmoUsername])),
    [state.winners]
  )
  const winnerCardsByPlayer = useMemo(
    () => new Map((state.winners ?? []).map(winner => [winner.playerId, winner.winningCards ?? []])),
    [state.winners]
  )
  const winnerDescriptions = useMemo(
    () => new Map((state.winners ?? []).map(winner => [winner.playerId, winner.handDescription])),
    [state.winners]
  )
  const highlightedWinningCards = useMemo(
    () => showWinnerHighlights
      ? (state.winners ?? []).flatMap(winner => winner.winningCards ?? [])
      : [],
    [showWinnerHighlights, state.winners]
  )
  const myWinnerAmount = winnerAmounts.get(yourId) ?? 0
  const winnerSeatMap = useMemo(() => new Map([
    [yourId, 0],
    ...orderedOpponents.map(player => [player.id, player.visualSeat] as const),
  ]), [orderedOpponents, yourId])
  const winnerSeatTargets = WINNER_SEAT_TARGETS
  const winnerDisplays = useMemo<WinnerDisplay[]>(() => {
    if (!betweenHands || !state.winners?.length) {
      return []
    }

    const playerById = new Map(state.players.map(player => [player.id, player]))

    return state.winners.reduce<WinnerDisplay[]>((acc, winner, index) => {
        const player = playerById.get(winner.playerId)
        if (!player) {
          return acc
        }

        const visualSeat = winnerSeatMap.get(winner.playerId) ?? player.seatIndex
        const safeVisualSeat = Math.min(7, Math.max(0, visualSeat))
        const target = winnerSeatTargets[safeVisualSeat]

        acc.push({
          playerId: winner.playerId,
          nickname: player.nickname,
          displayName: getMobileSeatName(player),
          venmoUsername: winner.venmoUsername ?? player.venmoUsername,
          amount: winner.amount,
          handDescription: winner.handDescription,
          visualSeat: safeVisualSeat,
          targetX: target?.x ?? winnerSeatTargets[0]!.x,
          targetY: target?.y ?? winnerSeatTargets[0]!.y,
          delayMs: index * 180,
        })

        return acc
      }, [])
  }, [betweenHands, state.winners, state.players, winnerSeatMap, winnerSeatTargets])
  const showDesktopWaitingBanner = betweenHands && !isMobileViewport && winnerDisplays.length === 0
  // Auto-deal needs two funded seats. When a hand leaves fewer (e.g. a heads-up
  // bust), keep the lobby controls reachable once the showdown has played out.
  const fundedSeatCount = state.players.filter(player => (
    player.stack > 0 && player.status !== 'disconnected' && player.status !== 'sitting_out'
  )).length
  const showLobbyControls = betweenHands && (
    winnerDisplays.length === 0 ||
    (fundedSeatCount < 2 && (!showdownPresentation.isShowdown || showdownPresentation.complete))
  )
  const hasVisibleRabbitRunout = rabbitCardCount > 0

  // Hold the payout until the showdown presentation reaches it: winners keep
  // their pre-payout stacks and the pot stays in the middle, then it empties.
  const winnerTotals = new Map<string, number>()
  for (const winner of state.winners ?? []) {
    winnerTotals.set(winner.playerId, (winnerTotals.get(winner.playerId) ?? 0) + winner.amount)
  }
  const hasHandResult = betweenHands && winnerTotals.size > 0
  const isPayoutPending = hasHandResult &&
    showdownPresentation.isShowdown &&
    !showdownPresentation.payoutStarted
  // Run it twice pays run by run on the same clock: only runs not yet called out stay pending.
  const pendingWinnings = (isPayoutPending
    ? getRunItTwicePendingWinnings(acceptedRunItTwice, showdownPresentation.runItTwice)
    : null) ?? winnerTotals
  const presentedPot = hasHandResult
    ? isPayoutPending ? [...pendingWinnings.values()].reduce((sum, amount) => sum + amount, 0) : 0
    : state.totalPot
  const getDisplayStack = (player: Pick<SeatPlayer, 'id' | 'stack'>) => (
    isPayoutPending ? Math.max(0, player.stack - (pendingWinnings.get(player.id) ?? 0)) : player.stack
  )
  // Both players agreed to split: not a fold win, no hands shown.
  const agreedSplit = hasHandResult && state.splitPot?.status === 'agreed'
  const everyoneFolded = hasHandResult && !isTrueShowdown(state) && !acceptedRunItTwice && !agreedSplit
  // 2D: a big pot (50 big blinds and up) or an all-in showdown gets a gold
  // glow and a slower fade on the winner (CSS, data-big-win on the scene).
  const wonTotal = [...winnerTotals.values()].reduce((sum, amount) => sum + amount, 0)
  const isBigWin = hasHandResult && !agreedSplit && (
    (state.bigBlind > 0 && wonTotal >= state.bigBlind * 50) ||
    (!everyoneFolded && (tabledHandIds.size > 0 || state.players.some(player => player.status === 'all_in')))
  )
  // A big pot (50 big blinds and up) streams onto the winner's stack in the 3D
  // room, and their plate counts up with it; a small all-in pays out as usual.
  const isStreamPayout = isBigWin && state.bigBlind > 0 && wonTotal >= state.bigBlind * 50
  const momentView = useMemo<BigMomentView>(() => ({
    ...bigMoments.view,
    payout: isStreamPayout ? getMomentPayout(wonTotal, state.bigBlind) : null,
  }), [bigMoments.view, isStreamPayout, state.bigBlind, wonTotal])
  // Busted: no chips left once the hand is over (still seated, or already on the rail).
  const isBustedViewer = !isSpectator && hasHandResult && Boolean(me) && me!.stack <= 0 &&
    (!showdownPresentation.isShowdown || showdownPresentation.complete)
  const isRailBusted = Boolean(lobbyMe?.isSpectator && lobbyMe.stack <= 0 && !me)
  const openSeatCount = Math.max(0, 8 - state.players.length)
  const spectatorRailState = getSpectatorRailState(lobbyMe, isConnected, { openSeats: openSeatCount })
  const canRetakeSeat = Boolean(spectatorRailState?.canTakeSeat)
  // 2D table: every open chair is drawn as a numbered dashed box at its real
  // place around the felt; a viewer on the rail taps one to sit in.
  // 2D felt: nothing dealt yet (no hand, no result, no board), so say what the table waits for.
  const showFeltWaiting = !isInHand && !hasHandResult && state.communityCards.length === 0 &&
    (state.handNumber === 0 || state.players.length < 2)
  const twoDEmptySeats = useMemo(() => {
    if (!isMobileViewport) return []
    const occupied = new Set(orderedOpponents.map(player => player.visualSeat))
    const anchorSeat = me && !isSpectator ? me.seatIndex : 0
    return Array.from({ length: 8 }, (_, visualSeat) => visualSeat)
      .filter(visualSeat => !occupied.has(visualSeat))
      .map(visualSeat => ({
        visualSeat,
        seatNumber: ((visualSeat + anchorSeat) % 8) + 1,
        canSit: canRetakeSeat && !me,
      }))
  }, [canRetakeSeat, isMobileViewport, isSpectator, me, orderedOpponents])
  // On the rail (not in a chair): the watching bar / dock is always up.
  const isOnRail = Boolean(lobbyMe?.isSpectator && !me)

  const tableCenterLabel = me
      ? me.nickname.toUpperCase()
      : 'TABLE VIEW'
  // One short line: the action bar already shows what a call costs.
  // Run it twice pays per board: what you took across both runs.
  const runItTwiceWon = acceptedRunItTwice?.boards
    ? acceptedRunItTwice.boards
      .flatMap(board => board.winners)
      .filter(winner => winner.playerId === yourId)
      .reduce((sum, winner) => sum + winner.amount, 0)
    : 0
  const mobileHeroStatus = !isConnected
    ? 'Reconnecting'
    : betweenHands && isPayoutPending
      ? 'Showdown'
      : betweenHands
      ? showWinnerResults && myWinnerAmount > 0
        ? agreedSplit ? `Split ${formatAmount(myWinnerAmount)}` : `Won ${formatAmount(myWinnerAmount)}`
        : runItTwiceWon > 0
          ? `Won ${formatAmount(runItTwiceWon)}`
          : isBustedViewer
            ? 'Out of chips'
            : hasHandResult
              ? 'Hand over'
              : 'Waiting'
      : isMyTurn
        ? 'Your turn'
        : me?.status === 'folded'
          ? 'Folded'
          : me?.status === 'all_in'
            ? 'All-in'
            : actingPlayer
              ? `${getMobileSeatName(actingPlayer)} to act`
              : 'In hand'

  // 2D phones: your box names your hand (PokerNow style) instead of a status the
  // action bar already shows. Reconnecting, folded and won keep their status.
  const heroSeatShowsHand = Boolean(
    ownHandDescription &&
    !hasVisibleRabbitRunout &&
    isConnected &&
    !isChillWide &&
    // Cards stay face-down: the name only shows while you look (the table sees you peek anyway).
    (!isInHand || (ownCardsOpenHere && visibleOwnPlayer?.isPeeking === true)) &&
    !(betweenHands && showWinnerResults && myWinnerAmount > 0) &&
    !(betweenHands && runItTwiceWon > 0)
  )
  // Statuses the action band already says ("Your turn", "Dan to act", "Waiting",
  // "Hand over", "Showdown"): kept for screen readers only, so your box stays two
  // lines (You / stack) and never changes size. The rest (your hand's name, won,
  // folded, all in, out of chips, reconnecting) shows as a tag above the box.
  const mobileHeroStatusQuiet = !heroSeatShowsHand && isConnected && (
    betweenHands
      ? isPayoutPending || !((showWinnerResults && myWinnerAmount > 0) || runItTwiceWon > 0 || isBustedViewer)
      : isMyTurn || (me?.status !== 'folded' && me?.status !== 'all_in')
  )
  const othersCanRespond = canAnyOpponentRespond(state.players, yourId)
  const actionButtonDescriptors = useMemo(
    () => buildActionButtonDescriptors({
      legalActions: trayActions,
      toCall,
      raiseAmount: displayRaiseAmount,
      allInAmount: me ? me.stack + me.bet : undefined,
      othersCanRespond,
      isOpeningBet: state.currentBet === 0,
    }),
    [displayRaiseAmount, me, othersCanRespond, state.currentBet, toCall, trayActions]
  )

  // Facing an all-in with only Fold / Call left there is nothing to size.
  const showDesktopRaiseSizing = effectiveMin > 0 &&
    actionButtonDescriptors.some(actionButton => actionButton.key === 'raise')
  const hasLiveAllIn = actionButtonDescriptors.some(actionButton => actionButton.key === 'all_in')
  const raiseStep = Math.max(state.bigBlind, 1)
  const mobileRaiseBlindCount = state.bigBlind > 0
    ? Math.max(1, Math.round(raiseAmount / state.bigBlind))
    : raiseAmount
  // Phones: sizing to the whole stack turns the Raise slot into the all-in.
  const mobileRaiseIsAllIn = showDesktopRaiseSizing && hasLiveAllIn && maxRaise > 0 && raiseAmount >= maxRaise
  const wagerVerb = state.currentBet > 0 ? 'Raise to' : 'Bet'
  const mobilePotRaiseTo = (fraction: number) => getPotFractionRaiseTo({
    totalPot: state.totalPot,
    currentBet: state.currentBet,
    toCall: Math.max(0, toCall),
    fraction,
  })
  const raisePresets: ActionAreaPreset[] = isMobileViewport
    ? [
      { key: 'min', label: 'Min', amount: effectiveMin },
      // Facing a bet, a pot-sized raise is the call plus the pot after the
      // call (the same sizes as the desktop tray); with no bet it is the pot.
      ...(isChillWide ? [{ key: 'quarter', label: '¼ Pot', amount: mobilePotRaiseTo(0.25) }] : []),
      { key: 'half', label: '½ Pot', amount: mobilePotRaiseTo(0.5) },
      { key: 'three-quarter', label: '¾ Pot', amount: mobilePotRaiseTo(0.75) },
      { key: 'pot', label: 'Pot', amount: mobilePotRaiseTo(1) },
      { key: 'all-in', label: 'All-in', amount: maxRaise },
    ].map((preset, index, all) => ({
      ...preset,
      // Small pots make several presets the same size: light only the first.
      active: all.findIndex(entry => clampRaiseAmount(entry.amount) === raiseAmount) === index,
    }))
    : ([
      { key: 'min', label: 'Min', amount: effectiveMin, title: `${wagerVerb} ${formatAmount(effectiveMin)}` },
      ...RAISE_PRESET_FRACTIONS.map((preset): ActionAreaPreset => {
        const amount = getPotFractionRaiseTo({
          totalPot: state.totalPot,
          currentBet: state.currentBet,
          toCall: Math.max(0, toCall),
          fraction: preset.fraction,
        })
        return {
          key: preset.label,
          label: preset.label,
          ariaLabel: preset.label,
          glyph: QUICK_BET_GLYPHS[preset.label],
          amount,
          // Kept in place (dimmed) when it would equal Min, be illegal or be a shove.
          disabled: amount <= effectiveMin || amount >= maxRaise,
          title: `${wagerVerb} ${formatAmount(amount)}`,
        }
      }),
    ] as ActionAreaPreset[]).map(preset => ({ ...preset, active: !preset.disabled && clampRaiseAmount(preset.amount) === displayRaiseAmount }))

  // One action area for the whole hand: the same slots, the same size, the
  // same place whether it is your turn, before it (pre-actions) or after.
  const mobileBetweenHandsDockVisible = isMobileViewport && (
    showLobbyControls || isBustedViewer || isRailBusted || canRetakeSeat || isOnRail
  )
  const showActionArea = Boolean(me) && !isSpectator && (
    isInHand ||
    (state.phase === 'between_hands' && !(isMobileViewport ? mobileBetweenHandsDockVisible : showLobbyControls))
  )
  const actionAreaMode: ActionAreaMode = hasActionTray ? 'live' : preActionSlotLive ? 'pre' : 'idle'
  const actionSlots = useMemo(() => buildActionSlots({
    mode: actionAreaMode,
    variant: isMobileViewport ? 'mobile' : 'desktop',
    live: actionButtonDescriptors,
    preOptions: preActionOptions,
    queued: queuedPreAction,
    toCall: preActionToCall,
    isOpeningBet: state.currentBet === 0,
    primary: turnPrompt?.primary ?? null,
    raiseIsAllIn: mobileRaiseIsAllIn,
    compact: compactAmountLabel,
  }), [
    actionAreaMode,
    actionButtonDescriptors,
    isMobileViewport,
    mobileRaiseIsAllIn,
    preActionOptions,
    preActionToCall,
    queuedPreAction,
    state.currentBet,
    turnPrompt?.primary,
  ])
  const handleActionSlot = useCallback((slot: ActionSlot) => {
    if (slot.state === 'live' && slot.action) {
      if (slot.action === 'raise') handleRaise()
      else submitAction(slot.action)
    } else if (slot.state === 'pre' && slot.preAction) {
      togglePreAction(slot.preAction)
    }
  }, [handleRaise, submitAction, togglePreAction])
  const callAnyOption = preActionOptions.find(option => option.kind === 'call_any') ?? null
  const queuedOption = queuedPreAction
    ? preActionOptions.find(option => option.kind === queuedPreAction.kind)
    : undefined
  const actingSeatName = actingPlayer ? getMobileSeatName(actingPlayer) : null
  // The header's clock parts (timer, timeout warning) are filled in per tick by
  // withTurnClock, in the TurnClockSlot around the ActionArea below.
  const areaTimerActive = isInHand && Boolean(state.actionTimerStart) && Boolean(actingPlayer)
  const noteTone = preActionNote?.tone
  let actionAreaHeader: ActionAreaHeader
  if (hasActionTray) {
    actionAreaHeader = {
      kicker: turnPrompt?.kicker ?? 'Your turn',
      headline: preActionNote?.text ?? turnPrompt?.headline ?? (toCall > 0 ? `To call ${formatAmount(toCall)}` : 'Action live'),
      tone: noteTone,
      timer: null,
      tip: blindTip ? { text: blindTip, onDismiss: dismissBlindTip } : null,
    }
  } else if (actionAreaMode === 'pre') {
    actionAreaHeader = {
      kicker: queuedOption ? `Queued · ${queuedOption.label} on your turn` : 'Pre-action',
      headline: preActionNote?.text ?? (queuedOption
        ? 'Tap it again to cancel'
        : actingSeatName
          ? `${actingSeatName} to act${preActionToCall > 0 ? ` · ${formatAmount(preActionToCall)} to call` : ''}`
          : 'Dealing the next card'),
      tone: noteTone ?? (queuedOption ? 'queued' : 'idle'),
      timer: null,
    }
  } else {
    // Still in this hand (all-in, or folded) says so first; sitting out
    // only matters for the hands you are not in.
    const inThisHand = isInHand && (me?.status === 'all_in' || me?.status === 'folded')
    // Not while the showdown (or a run it twice) still plays: it would call the result early.
    const outOfChips = !inThisHand && !isPayoutPending && (me?.stack ?? 0) <= 0
    const kicker = !isConnected
      ? 'Reconnecting'
      : inThisHand
        ? me?.status === 'all_in' ? 'All-in' : 'Folded'
        : outOfChips
          ? 'Out of chips'
          : me?.isAway
          ? 'Sitting out'
          : betweenHands
            ? 'Hand over'
            : 'Waiting'
    const headline = !isConnected
      ? 'Restoring your seat…'
      : inThisHand
        ? actingSeatName ? `${actingSeatName} to act` : 'Hand in progress'
        : outOfChips
          ? 'Rebuy to play the next hand'
          : me?.isAway
          ? 'You are not dealt in'
          : betweenHands
            ? (mobileHeroStatus === 'Hand over' || mobileHeroStatus === 'Waiting' ? 'Next hand soon' : mobileHeroStatus)
            : 'You are in next hand'
    actionAreaHeader = { kicker, headline: preActionNote?.text ?? headline, tone: noteTone ?? 'idle', timer: null }
  }

  const tableWaitingCopy = !isConnected
    ? 'Restoring the room snapshot and reconnecting your seat.'
    : state.players.length < 2
      ? 'Fill the open seats to kick off the next hand.'
      : isHost
        ? `The table is ready. Press ${state.phase === 'between_hands' ? 'Deal next hand' : 'Start game'} when everyone is set.`
        : 'The table is ready. Waiting for the game creator to deal.'
  const waitingStatusText = getWaitingStatusText(state, lobbyMe, isConnected)
  const desktopWaitingBannerTitle = !isConnected
    ? 'Reconnecting'
    : state.players.length < 2
      ? 'Waiting for players'
      : 'Ready for the next hand'
  const desktopWaitingBannerCopy = tableWaitingCopy
  const turnFocusDetail: React.ReactNode = isMyTurn
    ? turnPrompt?.headline ?? 'Your decision'
    : actingPlayer
      ? <TurnClockSlot clock={turnClock} select={selectSecondsLeft}>{secondsLeft => `${secondsLeft}s left`}</TurnClockSlot>
      : 'Hand live'
  const withTurnClock = (clock: TurnClockValue | undefined): ActionAreaHeader => {
    const warning = hasActionTray && clock ? getTurnTimeoutWarning(clock.secondsLeft, toCall) : null
    return {
      ...actionAreaHeader,
      ...(warning ? { kicker: warning, tone: 'warning' as const } : null),
      timer: areaTimerActive && clock ? { secondsLeft: clock.secondsLeft, percent: clock.percent } : null,
    }
  }

  const closeTargetedEmote = useCallback(() => {
    setTargetEmotePlayerId(null)
    setTargetEmotePickerOpen(false)

    const trigger = targetEmoteTriggerRef.current
    targetEmoteTriggerRef.current = null
    if (trigger?.isConnected) {
      trigger.focus({ preventScroll: true })
    }
  }, [])

  const handleTargetedEmote = useCallback((emote: string) => {
    if (!targetedPlayer) {
      onFeedback('Select a player before sending a targeted emote.', 'error')
      return
    }

    setTargetQuickEmotes(current => {
      const next = updateTargetedQuickEmotes(current, emote)
      try {
        window.localStorage.setItem(TARGETED_QUICK_EMOTES_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Sending a reaction should still work when storage is unavailable.
      }
      return next
    })
    onSendTargetEmote(targetedPlayer.id, emote)
    closeTargetedEmote()
  }, [closeTargetedEmote, onFeedback, onSendTargetEmote, targetedPlayer])

  const handleTargetedMessage = useCallback((message: string) => {
    if (!targetedPlayer) {
      onFeedback('Select a player before sending a message.', 'error')
      return
    }

    onSendTargetChat(targetedPlayer.id, message)
    closeTargetedEmote()
  }, [closeTargetedEmote, onFeedback, onSendTargetChat, targetedPlayer])

  const handleBuyShot = useCallback(() => {
    if (!targetedPlayer || !onBuyShot) return
    onBuyShot(targetedPlayer.id)
    closeTargetedEmote()
  }, [closeTargetedEmote, onBuyShot, targetedPlayer])

  const handleFlickChip = useCallback(() => {
    if (!targetedPlayer || !onFlickChip) return
    onFlickChip(targetedPlayer.id)
    setFlickReadyAt(Date.now() + CHIP_FLICK_COOLDOWN_MS)
    closeTargetedEmote()
  }, [closeTargetedEmote, onFlickChip, targetedPlayer])

  const handlePunchPlayer = useCallback(() => {
    if (!targetedPlayer || !onPunchPlayer) return
    onPunchPlayer(targetedPlayer.id)
    setPunchReadyAt(Date.now() + PUNCH_COOLDOWN_MS)
    closeTargetedEmote()
  }, [closeTargetedEmote, onPunchPlayer, targetedPlayer])

  const handleStickyNote = useCallback((text: string) => {
    if (!targetedPlayer || !onStickyNote) return
    onStickyNote(targetedPlayer.id, text)
    const sentAt = Date.now()
    setStickyUsed({ hand: state.handNumber, at: sentAt })
    setStickyNow(sentAt)
    closeTargetedEmote()
  }, [closeTargetedEmote, onStickyNote, state.handNumber, targetedPlayer])
  const stickyBlockedReason = (() => {
    if (!stickyUsed) return null
    if (stickyUsed.hand === state.handNumber) return 'One sticky note per hand'
    const seconds = Math.ceil((stickyUsed.at + STICKY_NOTE_COOLDOWN_MS - stickyNow) / 1000)
    return seconds > 0 ? `Next sticky note in ${seconds}s` : null
  })()
  useEffect(() => {
    // Tick only while a cooldown countdown is on screen.
    if (!stickyUsed || stickyUsed.hand === state.handNumber || !stickyBlockedReason) return
    const timer = window.setInterval(() => setStickyNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [stickyBlockedReason, stickyUsed, state.handNumber])
  // Sticky notes work from phones too; the target only has to be someone else at the table.
  const canStickyTarget = Boolean(
    onStickyNote &&
    targetedPlayer &&
    targetedPlayer.id !== yourId
  )

  // Pranks: desktop only (phones have none of it, either direction), you are seated, and the target is someone else at the table.
  const canPrankTarget = Boolean(
    !isMobileViewport &&
    targetedPlayer &&
    me &&
    targetedPlayer.id !== yourId &&
    targetedPlayer.drinkCapable === true &&
    (onBuyShot || onFlickChip || onPunchPlayer)
  )
  // Buying a shot is drinking: it follows the Drinking setting, chip flick does not.
  const canShootTarget = Boolean(canPrankTarget && onBuyShot && state.funModeEnabled !== false)
  const shotBlockReason = targetedPlayer && canShootTarget
    ? getShotBlockReasonFromState(me?.drinks, targetedPlayer.drinks, state.handNumber, targetedPlayer.nickname)
    : null
  const targetIsLive = Boolean(targetedPlayer && isLiveInHand({
    phase: state.phase,
    status: targetedPlayer.status,
    holdsCards: targetedPlayer.hasCards,
  }))
  const shotsAlreadyWaiting = targetedPlayer?.drinks?.shotsWaiting ?? 0
  const shotCooldownHands = Math.max(0, (me?.drinks?.shotReadyAtHand ?? 0) - state.handNumber)
  // Tooltip only: the table itself stays wordless.
  const shotNote = shotBlockReason ?? (
    shotsAlreadyWaiting > 0
      ? `${shotsAlreadyWaiting} already waiting; they land one at a time`
      : targetIsLive
        ? '+3, poured after this hand'
        : '+3, one every 5 hands'
  )

  const handleSelectEmoteTarget = useCallback((playerId: string) => {
    if (!playerIdSet.has(playerId)) {
      return
    }

    if (typeof document !== 'undefined' && typeof HTMLElement !== 'undefined') {
      const activeElement = document.activeElement
      if (activeElement instanceof HTMLElement && activeElement !== document.body) {
        targetEmoteTriggerRef.current = activeElement
      }
    }

    setTargetEmotePlayerId(playerId)
    setTargetEmotePickerOpen(false)
  }, [playerIdSet])

  const showdownCinematic = (
    <ShowdownCinematic
      state={state}
      presentation={showdownPresentation}
      onSoundCue={onSoundCue}
      keepHandOnPayout={isMobileViewport}
    />
  )
  const showMobileWinnerSummary = betweenHands &&
    showWinnerResults &&
    winnerDisplays.length > 0 &&
    !acceptedRunItTwice
  const nameForPlayerId = (playerId: string): string => {
    if (playerId === yourId) {
      return 'You'
    }
    const seated = state.players.find(player => player.id === playerId)
    if (seated) {
      return getMobileSeatName(seated)
    }
    return state.lobbyPlayers.find(player => player.id === playerId)?.nickname ?? 'Someone'
  }
  const showMobileShowCardsToggle = Boolean(
    isMobileViewport && canAdjustShownCards && me && !isSpectator && !settingsOpen && !heroWentToShowdown
  )
  const heroCardsShownToTable = Boolean(me && me.showCards !== 'none')
  const mobileAllInAnnouncement = activeAllInAnnouncement
    ? { ...activeAllInAnnouncement, nickname: activeAllInAnnouncement.nickname.replace(/^Bot\s+/i, '') }
    : null

  return (
    <div
      className="table-scene"
      data-phase={state.phase}
      data-hero-seat={shouldShowOwnHand ? 'true' : 'false'}
      data-crowded-reveal={state.players.filter(player => player.id !== yourId && (player.holeCards?.length ?? 0) > 0).length >= 3 ? 'true' : 'false'}
      data-player-count={state.players.length}
      data-show-cards={canAdjustShownCards && !settingsOpen ? 'true' : 'false'}
      data-suit-colors={suitColorMode}
      data-tray-open={showActionArea ? 'true' : 'false'}
      data-hero-turn={hasActionTray ? 'true' : 'false'}
      data-desktop-three={threeTableView ? 'true' : 'false'}
      data-showdown={showdownPresentation.isShowdown ? 'true' : 'false'}
      data-run-it-twice={state.runItTwice?.status ?? 'none'}
      data-showdown-stage={showdownPresentation.stage}
      data-big-win={isBigWin ? 'true' : undefined}
      data-allin-runout={isTabledRunout ? 'true' : undefined}
      data-moment-runout={bigMoments.view.dim ?? undefined}
      data-settings-open={settingsOpen ? 'true' : 'false'}
      data-layout={isMobileViewport ? '2d' : 'desktop'}
      data-chill-wide={isChillWide ? 'true' : undefined}
      data-acting-timer={opponentTimerVisible ? (opponentTimerLow ? 'low' : 'live') : 'none'}
    >
      <TurnWarningCue clock={turnClock} active={hasActionTray} toCall={toCall} onSoundCue={onSoundCue} />
      {threeTableView ? (
        // A render error inside the 3D room drops this tab to the 2D table, never a blank screen.
        <ThreeErrorBoundary>
        <TurnClockSlot clock={turnClock} select={clock => (opponentTimerVisible ? clock.percent : undefined)}>
        {actingTimerPercent => (
        <DesktopPokerRoom3D
          view={presentedThreeTableView ?? threeTableView}
          moment={momentView}
          prankEvents={prankEvents}
          drinkEvents={drinkContext?.events}
          emoteReactions={threeEmoteReactions}
          chatMessages={threeChatMessages}
          selectedTargetId={targetEmotePlayerId}
          onSelectPlayer={handleSelectEmoteTarget}
          cardRevealActions={cardRevealActions}
          onRequestCardReveal={onRequestCardReveal}
          highlightedCards={highlightedWinningCards}
          actingTimerPercent={actingTimerPercent}
          suitColorMode={suitColorMode}
          sceneMode={sceneMode}
        />
        )}
        </TurnClockSlot>
        </ThreeErrorBoundary>
      ) : null}
      {showThreeFallbackNotice && threeFallback ? <ThreeFallbackNotice fallback={threeFallback} /> : null}
      {!isMobileViewport && showdownCinematic}
      <BigMomentCallout callout={bigMoments.callout} />
      {/* Busted: the cashier card is the one status, so no Watching bar on top of it. */}
      {!isMobileViewport && lobbyMe?.isSpectator && spectatorRailState && !settingsOpen && !isRailBusted ? (
        <div className="spectator-watch-bar" role="status" aria-label="Watching">
          <span className="spectator-watch-live" aria-hidden="true" />
          <strong>Watching</strong>
          <span className="spectator-watch-detail">{spectatorRailState.message}</span>
          {spectatorRailState.canTakeSeat && (
            <button type="button" className="btn-subtle btn-subtle-gold" onClick={onSeatMe}>
              {spectatorRailState.actionLabel}
            </button>
          )}
        </div>
      ) : null}
      {!isMobileViewport && handOddsView && !settingsOpen ? (
        <div className="hand-odds-dock">
          <HandOddsPanel view={handOddsView} names={playerNamesById} yourId={yourId} />
        </div>
      ) : null}
      {!isMobileViewport && <BountyToast bounty={presentedBounty} players={state.players} />}
      {/* Both layouts: the desktop 3D room stays mounted through a socket drop. */}
      {!isConnected && (
        <div className="mobile-reconnect-banner" role="status" aria-live="polite">
          <span className="mobile-reconnect-dot" aria-hidden="true" />
          Reconnecting…
        </div>
      )}
      {/* Held back while it is your turn so it never covers the action. */}
      {pendingIncomingCardRequest && incomingCardRequester && !settingsOpen && !hasActionTray ? (
        <CardRevealConsentPrompt
          requesterName={incomingCardRequester.nickname}
          isConnected={isConnected}
          onRespond={allow => onRespondCardReveal(pendingIncomingCardRequest.requesterId, allow)}
        />
      ) : null}
      {/* Desktop: above the action box, in the show-cards picker's slot (the picker only shows after a hand). */}
      {!isMobileViewport && isInHand && !settingsOpen && !isSpectator ? (
        <SplitPotButton
          splitPot={state.splitPot}
          players={state.players}
          yourId={yourId}
          isConnected={isConnected}
          variant="desktop"
          onRespond={onSplitPot}
        />
      ) : null}
      {runItTwiceVote && !settingsOpen ? (
        <RunItTwicePrompt
          runItTwice={runItTwiceVote}
          players={state.players}
          yourId={yourId}
          isConnected={isConnected}
          onVote={onRunItTwiceVote}
        />
      ) : null}
      {isInHand && actingPlayer && !threeTableView && !isMobileViewport && (
        <div
          className={`turn-focus-banner ${isMyTurn ? 'is-hero-turn' : 'is-opponent-turn'}`}
          role="status"
          aria-live={isMyTurn ? 'assertive' : 'polite'}
        >
          <span className="turn-focus-kicker">
            {isMyTurn ? 'Action' : 'Turn'}
          </span>
          <span className="turn-focus-name">
            {isMyTurn ? 'You are up' : `${actingPlayer.nickname} is up`}
          </span>
          <span className="turn-focus-detail">{turnFocusDetail}</span>
        </div>
      )}
      <div className="table-stage">
        {isMobileViewport ? (
          <div
            className="mobile-poker-field"
            role="region"
            aria-label="Mobile poker field"
            data-seat-count={mobileEdgeOpponents.length}
            data-hero-lane={shouldShowOwnHand && visibleOwnPlayer ? 'true' : 'false'}
          >
            <div className="mobile-arena">
            {/* The flat felt: a tall rounded table on phones, a wide oval on a wide screen. */}
            <div className="pn-felt" aria-hidden="true" data-waiting={showFeltWaiting ? 'true' : undefined}>
              <span className="pn-felt-label">
                NLH ~ {formatAmount(state.smallBlind)} / {formatAmount(state.bigBlind)}
              </span>
              {isTabledRunout && (
                // All-in runout: the felt's edge darkens and beats once per street
                // (keyed on the board, so each new card replays it).
                <span key={`heat-${state.communityCards.length}`} className="pn-runout-heat" />
              )}
              {showFeltWaiting && (
                // Before the first deal: what the table is waiting for, on the felt itself.
                <span className="pn-felt-wait">
                  <span className="pn-felt-wait-kicker">
                    Hold&apos;em {formatAmount(state.smallBlind)} / {formatAmount(state.bigBlind)}
                  </span>
                  <span className="pn-felt-wait-title">
                    {state.players.length < 2 ? 'Waiting for players' : isHost ? 'Ready to deal' : 'Waiting for the deal'}
                  </span>
                  <span className="pn-felt-wait-pips">
                    {Array.from({ length: 8 }, (_, index) => (
                      <i key={index} className={index < state.players.length ? 'is-filled' : undefined} />
                    ))}
                  </span>
                  <span className="pn-felt-wait-meta">
                    {state.players.length} of 8 seats filled
                  </span>
                </span>
              )}
            </div>
            <div
              className="mobile-seat-grid mobile-edge-seats"
              aria-label="Players"
              data-seat-count={mobileEdgeOpponents.length}
            >
              {twoDEmptySeats.map(seat => (
                seat.canSit ? (
                  <button
                    key={`pn-empty-${seat.visualSeat}`}
                    type="button"
                    className="pn-empty-seat is-open"
                    data-vseat={seat.visualSeat}
                    onClick={onSeatMe}
                    aria-label={`Seat ${seat.seatNumber} is open: take a seat`}
                  >
                    <span className="pn-seat-number">{seat.seatNumber}</span>
                    <span className="pn-empty-seat-cta">Sit</span>
                  </button>
                ) : (
                  <div
                    key={`pn-empty-${seat.visualSeat}`}
                    className="pn-empty-seat"
                    data-vseat={seat.visualSeat}
                    aria-label={`Seat ${seat.seatNumber} is empty`}
                  >
                    <span className="pn-seat-number">{seat.seatNumber}</span>
                  </div>
                )
              ))}
              {mobileEdgeOpponents.map((player, seatIndex) => {
                const seatSocial = activeSocialByPlayer.get(player.id) ?? {}
                const isActingSeat = state.actingPlayerId === player.id

                return (
                  <div
                    key={player.id}
                    className={`mobile-edge-seat-position mobile-seat-position-${player.visualSeat}`}
                    data-slot={getMobileSeatSlot(seatIndex, mobileEdgeOpponents.length)}
                    data-vseat={player.visualSeat}
                    data-gif-anchor={player.id}
                  >
                    <MobileEdgeSeat
                      player={player}
                      visualSeat={player.visualSeat}
                      displayStack={getDisplayStack(player)}
                      isActing={isActingSeat}
                      turnClock={isActingSeat ? turnClock : undefined}
                      isWinner={betweenHands && showWinnerBadges && winnerAmounts.has(player.id)}
                      isLoser={hasHandResult && showWinnerBadges && !winnerAmounts.has(player.id)}
                      winnerAmount={winnerTotals.get(player.id)}
                      winnerHandDescription={winnerDescriptions.get(player.id)}
                      winningCards={winnerCardsByPlayer.get(player.id)}
                      cardRevealControl={cardRevealActionByPlayerId.has(player.id) ? (
                        <CardRevealSeatButton
                          action={cardRevealActionByPlayerId.get(player.id)!}
                          onRequest={onRequestCardReveal}
                          iconOnly
                        />
                      ) : null}
                      onNameClick={handleSelectEmoteTarget}
                      isSelf={player.id === yourId}
                      odds={handOddsView?.byPlayer.get(player.id)}
                      isHandLive={isInHand}
                    />
                    <CompanionBadge companion={presentedCompanion} playerId={player.id} />
                    {(seatSocial.message || seatSocial.emote) && (
                      <div className="mobile-edge-social" aria-live="polite">
                        {seatSocial.emote && seatSocial.emoteSenderId && (
                          <span className="mobile-social-from">
                            {nameForPlayerId(seatSocial.emoteSenderId)} →
                          </span>
                        )}
                        {seatSocial.emote && <EmojiGlyph emoji={seatSocial.emote} />}
                        {seatSocial.message && <span className="mobile-social-message">{seatSocial.message}</span>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            <div
              className="mobile-board-zone"
              data-board-count={acceptedRunItTwice ? 'twice' : Math.min(state.communityCards.length, 5)}
            >
              <div className="mobile-board-notices">
                {/* Wide table: under the board. Phones carry it on the action band instead
                    (over the felt it covered the side seats). */}
                {isChillWide && (
                  <BountyToast bounty={presentedBounty} players={state.players} hidden={isInHand} />
                )}
                {mobileAllInAnnouncement ? (
                  <AllInAnnouncement
                    key={mobileAllInAnnouncement.actionKey}
                    announcement={mobileAllInAnnouncement}
                  />
                ) : null}
              </div>
              <div className="mobile-board-header">
                {showMobileWinnerSummary ? (
                  <div className="mobile-edge-winners" role="status" aria-live="assertive" aria-atomic="true">
                    {winnerDisplays.map((winner, index) => {
                      const rawDetail = winner.handDescription ?? (agreedSplit ? 'Split pot' : everyoneFolded ? 'Everyone folded' : null)
                      // A split pot won with the same hand names it once, on the first line.
                      const previous = index > 0 ? winnerDisplays[index - 1] : null
                      const detail = previous && (previous.handDescription ?? null) === (winner.handDescription ?? null) && winner.handDescription
                        ? null
                        : rawDetail
                      return (
                        // "Nova wins $2,000 with Two Pair": who, how much, with what.
                        <div key={winner.playerId} className="mobile-edge-winner-line">
                          <span>
                            <b>
                              {formatWinnerPaymentLabel(winner.playerId === yourId ? 'You' : winner.displayName, winner.venmoUsername)}
                              <i className="pn-win-verb">{agreedSplit ? (winner.playerId === yourId ? ' get' : ' gets') : winner.playerId === yourId ? ' win' : ' wins'}</i>
                            </b>
                            {detail && <small>{winner.handDescription && detail === winner.handDescription ? `with ${detail}` : detail}</small>}
                          </span>
                          <strong><CountUpAmount value={winner.amount} format={formatAmount} durationMs={700} /></strong>
                        </div>
                      )
                    })}
                  </div>
                ) : acceptedRunItTwice && betweenHands && (!isPayoutPending || presentedPot <= 0) ? null : (
                  <div className="mobile-pot-wrap">
                    <PotDisplay
                      totalPot={presentedPot}
                      pots={presentedPot > 0 && !hasHandResult ? state.pots : []}
                      currentBet={hasHandResult ? 0 : state.currentBet}
                      toCall={isMyTurn ? Math.max(0, toCall) : 0}
                      bigBlind={state.bigBlind}
                    />
                    {/* Phones and the 2D table: the split button rides just above the pot. */}
                    {isInHand && !isSpectator ? (
                      <SplitPotButton
                        splitPot={state.splitPot}
                        players={state.players}
                        yourId={yourId}
                        isConnected={isConnected}
                        variant="mobile"
                        onRespond={onSplitPot}
                      />
                    ) : null}
                  </div>
                )}
              </div>
              {acceptedRunItTwice ? (
                <RunItTwiceBoards
                  runItTwice={acceptedRunItTwice}
                  players={state.players}
                  elapsedMs={showdownPresentation.isShowdown ? showdownPresentation.elapsedMs : null}
                  yourId={yourId}
                />
              ) : (
                <CommunityCards
                  cards={playedBoardCards}
                  highlightedCards={highlightedWinningCards}
                  rabbitCards={rabbitCards}
                />
              )}
              <div className="mobile-board-footer">{showdownCinematic}</div>
            </div>

            {shouldShowOwnHand && visibleOwnPlayer && (
              <div
                className={`mobile-hero-lane ${isMyTurn ? 'is-acting' : ''}`}
                data-gif-anchor={visibleOwnPlayer.id}
                data-show-cards={showMobileShowCardsToggle ? 'true' : 'false'}
                data-strength-slot="true"
                data-result={hasHandResult && showWinnerBadges ? (myWinnerAmount > 0 || runItTwiceWon > 0 ? 'won' : 'lost') : undefined}
              >
                <MobileHeroSeat
                  player={visibleOwnPlayer}
                  displayStack={getDisplayStack(visibleOwnPlayer)}
                  isActing={isMyTurn}
                  isWinner={betweenHands && showWinnerBadges && myWinnerAmount > 0}
                  status={heroSeatShowsHand && ownHandDescription ? ownHandDescription : mobileHeroStatus}
                  statusIsHand={heroSeatShowsHand}
                  statusQuiet={mobileHeroStatusQuiet}
                  odds={handOddsView?.byPlayer.get(visibleOwnPlayer.id)}
                  isHandLive={isInHand}
                  companion={<CompanionBadge companion={presentedCompanion} playerId={visibleOwnPlayer.id} placement="hero" canMute />}
                />

                <OwnHand
                  cards={ownHandCards}
                  isActing={isMyTurn}
                  isFolded={isOwnHandFolded}
                  tucked={isOwnHandTuckedAway}
                  isWinner={betweenHands && showWinnerBadges && myWinnerAmount > 0}
                  winningCards={winnerCardsByPlayer.get(yourId)}
                  handDescription={hasVisibleRabbitRunout ? null : ownHandDescription}
                  showCardsMode={ownShowCardsMode}
                  revealChoiceActive={canAdjustShownCards && !heroWentToShowdown}
                  concealed={isInHand && !isTabledRunout}
                  onPeekChange={handleOwnPeekChange}
                  onSoundCue={onSoundCue}
                  socialMessage={heroSocial.message}
                  socialMessageExpiresAt={heroSocial.messageExpiresAt}
                  socialEmote={heroSocial.emote}
                  socialEmoteExpiresAt={heroSocial.emoteExpiresAt}
                  socialEmoteTargeted={heroSocial.emoteTargeted}
                  socialEmoteFrom={heroSocial.emoteSenderId ? nameForPlayerId(heroSocial.emoteSenderId) : undefined}
                  showCardsControl={showMobileShowCardsToggle && me ? (
                    <button
                      type="button"
                      className={`mobile-show-cards-toggle ${heroCardsShownToTable ? 'is-shown' : ''}`}
                      aria-pressed={heroCardsShownToTable}
                      disabled={!isConnected}
                      onClick={() => onSetShowCards(heroCardsShownToTable ? 'none' : 'both')}
                    >
                      {heroCardsShownToTable ? 'Hide cards' : 'Show cards'}
                    </button>
                  ) : null}
                />
              </div>
            )}
            <TwoDChipFlights
              players={state.players}
              winnerIds={acceptedRunItTwice && betweenHands && showdownPresentation.runItTwice
                // Run it twice: chips fly to each run's winner as that run is called out.
                ? getRunItTwicePayingWinnerIds(acceptedRunItTwice, showdownPresentation.runItTwice)
                : betweenHands && showWinnerHighlights ? [...winnerAmounts.keys()] : NO_WINNER_IDS}
              big={isBigWin}
              dealKey={isInHand ? state.handNumber : null}
            />
            </div>
          </div>
        ) : (
        <div className="table-wrapper">
          <div className="table-seat-ring">
            {emptyVisualSeats.map(layout => (
              <div
                key={`open-seat-${layout.visualSeat}`}
                className={`seat-position table-seat-placeholder ${layout.cssClass}`}
              >
                <div className="table-seat-placeholder-card">
                  <span className="table-seat-placeholder-kicker">Open seat</span>
                  <span className="table-seat-placeholder-label">
                    {state.phase === 'in_hand' ? 'Wait' : 'Sit'}
                  </span>
                </div>
              </div>
            ))}

            {orderedOpponents.map(player => {
              if (showHeroBottomSummary && player.id === yourId) {
                return null
              }

              const layout = SEAT_LAYOUTS[player.visualSeat] ?? SEAT_LAYOUTS[1]
              const seatSocial = activeSocialByPlayer.get(player.id) ?? {}
              return (
                <div
                  key={player.id}
                  className={`seat-position ${layout.cssClass} ${shouldShowOwnHand && !isSpectator && player.id === yourId ? 'hero-seat-position' : ''}`}
                  data-gif-anchor={player.id}
                >
                  <PlayerSeat
                    player={player}
                    isActing={state.actingPlayerId === player.id}
                    isWinner={betweenHands && showWinnerBadges && winnerAmounts.has(player.id)}
                    winnerAmount={winnerAmounts.get(player.id)}
                    winnerVenmoUsername={winnerVenmoUsernames.get(player.id) ?? player.venmoUsername}
                    winnerHandDescription={winnerDescriptions.get(player.id)}
                    winningCards={winnerCardsByPlayer.get(player.id)}
                    depthClass={layout.depthClass}
                    opacityValue={layout.opacity}
                    socialMessage={seatSocial.message}
                    socialMessageExpiresAt={seatSocial.messageExpiresAt}
                    socialEmote={seatSocial.emote}
                    socialEmoteExpiresAt={seatSocial.emoteExpiresAt}
                    socialEmoteTargeted={seatSocial.emoteTargeted}
                    cardRevealControl={cardRevealActionByPlayerId.has(player.id) ? (
                      <CardRevealSeatButton
                        action={cardRevealActionByPlayerId.get(player.id)!}
                        onRequest={onRequestCardReveal}
                      />
                    ) : null}
                    onNameClick={handleSelectEmoteTarget}
                  />
                  <SeatDrinkBadge drinks={player.drinks} nickname={player.nickname} />
                </div>
              )
            })}
          </div>

          <div className="table-surface">
            {acceptedRunItTwice ? (
              <RunItTwiceBoards
                  runItTwice={acceptedRunItTwice}
                  players={state.players}
                  elapsedMs={showdownPresentation.isShowdown ? showdownPresentation.elapsedMs : null}
                  yourId={yourId}
                />
            ) : (
              <CommunityCards
                cards={playedBoardCards}
                highlightedCards={highlightedWinningCards}
                rabbitCards={rabbitCards}
              />
            )}

            <PotDisplay
              totalPot={presentedPot}
              pots={presentedPot > 0 && !hasHandResult ? state.pots : []}
              currentBet={hasHandResult ? 0 : state.currentBet}
              toCall={isMyTurn ? Math.max(0, toCall) : 0}
              bigBlind={state.bigBlind}
            />

            <HeroTableBet amount={heroTableBetAmount} />

            {hasVisibleRabbitRunout && threeTableView && !showDesktopWaitingBanner && (
              <span className="table-rabbit-label" role="note" data-rabbit-hunt="true">
                {rabbitCardCount >= 5
                  ? 'Rabbit cards, not played'
                  : rabbitCardCount === 1
                    ? 'Last card: rabbit, not played'
                    : `Last ${rabbitCardCount} cards: rabbit, not played`}
              </span>
            )}

            {showDesktopWaitingBanner && !isBustedViewer && !isRailBusted ? (
              <TableWaitingBanner
                title={desktopWaitingBannerTitle}
                playerCount={state.players.length}
                copy={desktopWaitingBannerCopy}
              />
            ) : (
              <div className="table-surface-center-copy" aria-hidden="true">
                <span className="table-surface-center-owner">{tableCenterLabel}</span>
                <span className="table-surface-center-stakes">
                  NLH - {state.smallBlind} / {state.bigBlind}
                </span>
              </div>
            )}

            {betweenHands && winnerDisplays.length > 0 && !acceptedRunItTwice && (showWinnerResults || showWinnerPayout) ? (
              <div className="table-seat-winner-announcements" role="status" aria-live="assertive" aria-atomic="true">
                {showWinnerResults && !hasVisibleRabbitRunout && (
                  <div className="table-hand-result-summary">
                    <span className="table-hand-result-kicker">
                      {agreedSplit ? 'Split pot' : getWinnerKicker(winnerDisplays)}
                    </span>
                    <div className="table-hand-result-list">
                      {winnerDisplays.map(winner => (
                        <div key={`${winner.playerId}-result`} className="table-hand-result-row">
                          <span className="table-hand-result-player">
                            <strong>{formatWinnerPaymentLabel(winner.displayName, winner.venmoUsername)}</strong>
                            {winner.handDescription && <small>{winner.handDescription}</small>}
                          </span>
                          <b className="table-hand-result-amount"><CountUpAmount value={winner.amount} prefix="+" format={formatAmount} durationMs={700} /></b>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {showWinnerPayout && (
                  <div className="table-center-winner-chip-trails" aria-hidden="true">
                    {winnerDisplays.map(winner => {
                      const trailStyle: WinnerChipTrailStyle = {
                        ['--winner-chip-x']: winner.targetX,
                        ['--winner-chip-y']: winner.targetY,
                        ['--winner-chip-delay']: `${winner.delayMs}ms`,
                      }

                      return (
                        <div
                          key={`${winner.playerId}-trail`}
                          className="table-center-winner-chip-trail"
                          style={trailStyle}
                        >
                          <ChipStack amount={winner.amount} compact showAmount={false} />
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {showHeroBottomSummary && visibleOwnPlayer && (
            <div
              className={`hero-bottom-summary ${isMyTurn ? 'is-acting' : ''} ${betweenHands && showWinnerBadges && myWinnerAmount > 0 ? 'is-winner' : ''}`}
              role="status"
              aria-label={`${visibleOwnPlayer.nickname}, chips ${formatAmount(getDisplayStack(visibleOwnPlayer))}`}
            >
              <span className="hero-bottom-summary-name">{visibleOwnPlayer.nickname}</span>
              <span className="hero-bottom-summary-stack"><TickingAmount value={getDisplayStack(visibleOwnPlayer)} format={formatAmount} durationMs={winnerTotals.has(visibleOwnPlayer.id) ? momentView.payout?.countMs ?? WIN_COUNT_MS : undefined} easing={winnerTotals.has(visibleOwnPlayer.id) ? 'linear' : undefined} /></span>
            </div>
          )}

          {shouldShowOwnHand && visibleOwnPlayer && (
            <>
              <OwnHand
                cards={ownHandCards}
                isActing={isMyTurn}
                isFolded={isOwnHandFolded}
                tucked={isOwnHandTuckedAway}
                isWinner={betweenHands && showWinnerBadges && myWinnerAmount > 0}
                winningCards={winnerCardsByPlayer.get(yourId)}
                handDescription={ownHandDescription}
                showCardsMode={ownShowCardsMode}
                revealChoiceActive={canAdjustShownCards}
                concealed={isInHand && !isTabledRunout}
                dealLandsAt={heroDealLandsAt}
                onPeekChange={handleOwnPeekChange}
                onSoundCue={onSoundCue}
                socialMessage={heroSocial.message}
                socialMessageExpiresAt={heroSocial.messageExpiresAt}
                socialEmote={heroSocial.emote}
                socialEmoteExpiresAt={heroSocial.emoteExpiresAt}
                socialEmoteTargeted={heroSocial.emoteTargeted}
                socialEmoteFrom={heroSocial.emoteSenderId ? nameForPlayerId(heroSocial.emoteSenderId) : undefined}
                showCardsControl={
                  // Desktop 3D: the picker docks above the action area instead (see below).
                  !threeTableView && canAdjustShownCards && me && !isSpectator && !settingsOpen ? (
                    <ShowCardsControl
                      mode={me.showCards}
                      isConnected={isConnected}
                      onChangeMode={onSetShowCards}
                    />
                  ) : null
                }
              />
            </>
          )}
        </div>
        )}

        {!isMobileViewport && me && !isSpectator && (
          <div className="hero-inline-status">
            <span className="table-chip table-chip-soft">{formatAmount(getDisplayStack(me))}</span>
            {typeof me.equityPercent === 'number' && !handOddsView && (
              <span className="table-chip table-chip-soft">
                Eq {formatEquityPercent(me.equityPercent)}
              </span>
            )}
            {betweenHands && showWinnerResults && myWinnerAmount > 0 && (
              <span className="table-chip winner-chip">
                Won {formatAmount(myWinnerAmount)}
                {me?.venmoUsername ? ` ${me.venmoUsername}` : ''}
              </span>
            )}
            {me.isDealer && <span className="table-chip">Dealer</span>}
            {me.isSB && <span className="table-chip hero-blind-role is-small">Small Blind</span>}
            {me.isBB && <span className="table-chip hero-blind-role is-big">Big Blind</span>}
            {isMyTurn && <span className="table-chip table-chip-soft">Your action</span>}
            {!isConnected && <span className="table-chip chip-warning">Reconnecting</span>}
          </div>
        )}
      </div>

      {activeAllInAnnouncement && !isMobileViewport ? (
        <AllInAnnouncement
          key={activeAllInAnnouncement.actionKey}
          announcement={activeAllInAnnouncement}
        />
      ) : null}

      {settingsPresence.mounted && (
        <SettingsModal
          motionState={settingsPresence.state}
          state={state}
          yourId={yourId}
          isHost={isHost}
          isConnected={isConnected}
          suitColorMode={suitColorMode}
          sceneMode={sceneMode}
          showThreePeekStyle={shouldRenderDesktopThree}
          soundMuted={soundMuted}
          soundVolume={soundVolume}
          avatarCustomization={avatarCustomization}
          onClose={onCloseSettings}
          onSetSuitColorMode={onSetSuitColorMode}
          onSetSceneMode={onSetSceneMode}
          onSetSoundMuted={onSetSoundMuted}
          onSetSoundVolume={onSetSoundVolume}
          onUpdateAvatar={onUpdateAvatar}
          onUpdateSettings={onUpdateSettings}
          onRemovePlayer={onRemovePlayer}
          onAdjustPlayerStack={onAdjustPlayerStack}
          onSetPlayerSpectator={onSetPlayerSpectator}
          onLeaveGame={onLeaveGame}
          onResetTable={onResetTable}
          onFeedback={onFeedback}
          onSendLedgerMessage={onSendLedgerMessage}
          turnClock={hasActionTray ? turnClock : undefined}
          turnToCall={toCall}
        />
      )}

      {!settingsOpen && (
        <TableSocialDock
          chatLog={socialState.chatLog}
          yourId={yourId}
          isConnected={isConnected}
          onSendChat={onSendChat}
          onSendEmote={onSendEmote}
          onSendGif={me && !isSpectator ? onSendGif : undefined}
          closeOnTurnKey={isMobileViewport ? heroTurnKey : null}
          turnClock={hasActionTray ? turnClock : undefined}
        />
      )}

      {!settingsOpen && (
        <GifPopLayer
          events={gifEvents}
          seatedIds={gifSeatedIds}
          yourId={yourId}
          is3d={Boolean(threeTableView)}
          compact={isMobileViewport && !isChillWide}
        />
      )}

      {isMobileViewport && !settingsOpen && (
        <TwoDLogDock
          recentActions={acceptedRunItTwice && showdownPresentation.isShowdown && !showdownPresentation.resultsVisible
            // Run it twice: the log names both runs' winners at once; keep them until the summary.
            ? state.recentActions.filter(entry => !/^Run [12]: /.test(entry))
            : state.recentActions}
          history={state.handHistory ?? []}
          players={state.players}
          yourId={yourId}
          closeOnTurnKey={heroTurnKey}
        />
      )}

      {mobileBetweenHandsDockVisible && !settingsOpen && !showActionArea && (
        <MobileBetweenHandsDock
          state={state}
          me={me}
          lobbyMe={lobbyMe}
          isHost={isHost}
          isConnected={isConnected}
          isBusted={isBustedViewer || isRailBusted}
          rebuyBlockedReason={getRebuyStatus(state, yourId).reason}
          onRebuy={requestRebuy}
          onStartGame={onStartGame}
          onAddBots={onAddBots}
          onSeatMe={onSeatMe}
          onFeedback={onFeedback}
        />
      )}

      {isMobileViewport && !isChillWide && (
        // Phones: the 7-2 bounty rides the top of the action band (between hands
        // nothing there is live), so it never covers a seat, a name or a card.
        <div className="pn-band-notices">
          <BountyToast bounty={presentedBounty} players={state.players} hidden={isInHand} />
        </div>
      )}

      {hasActionTray && me && (
        <TurnClockSlot key={heroTurnKey ?? 'turn'} clock={turnClock} select={selectTimeLow}>
          {timeLow => (
            <div
              className={`turn-edge-glow ${timeLow ? 'is-low' : ''}`}
              aria-hidden="true"
            />
          )}
        </TurnClockSlot>
      )}

      {/* Desktop 3D: the show-cards picker sits above the action area on the right
          (or in its place when that is not shown), never over your cards and hands. */}
      {threeTableView && shouldShowOwnHand && visibleOwnPlayer && canAdjustShownCards && me && !isSpectator && !settingsOpen && (
        <div className="own-hand-show-cards show-cards-dock">
          <ShowCardsControl
            mode={me.showCards}
            isConnected={isConnected}
            onChangeMode={onSetShowCards}
          />
        </div>
      )}

      {showActionArea && me && (
        <TurnClockSlot clock={turnClock} select={clock => (areaTimerActive || hasActionTray ? clock : undefined)}>
        {clock => (
        <ActionArea
          variant={isMobileViewport ? 'mobile' : 'desktop'}
          mode={actionAreaMode}
          slots={actionSlots}
          header={withTurnClock(clock)}
          raise={{
            enabled: showDesktopRaiseSizing,
            isBet: state.currentBet === 0,
            amount: displayRaiseAmount,
            draft: raiseDraft,
            min: effectiveMin,
            max: maxRaise,
            step: raiseStep,
            hint: raiseDraftHint,
            blindCount: mobileRaiseBlindCount,
            presets: raisePresets,
            inputRef: isMobileViewport ? undefined : raiseInputRef,
            onSetAmount: setClampedRaiseAmount,
            onStep: adjustRaiseAmount,
            onDraft: text => {
              setRaiseDraft(text)
              const typed = parseRaiseDraft(text)
              if (typed !== null && typed >= effectiveMin && typed <= maxRaise) {
                setRaiseAmount(typed)
              }
            },
            onCommitDraft: () => { commitRaiseDraft() },
            onCancelDraft: () => setRaiseDraft(null),
          }}
          callAny={{
            option: callAnyOption,
            armed: queuedPreAction?.kind === 'call_any',
            onToggle: () => togglePreAction('call_any'),
          }}
          reconnecting={isTrayReconnecting}
          preDisabled={!canQueuePreAction}
          pendingAction={isActionPending ? pendingAction?.key ?? null : null}
          shortcuts={!isMobileViewport && !settingsOpen}
          onSlot={handleActionSlot}
          style={isMobileViewport
            ? { ['--turn-pct' as string]: areaTimerActive && clock ? Math.round(clock.percent * 10) / 10 : 0 } as CSSProperties
            : undefined}
        />
        )}
        </TurnClockSlot>
      )}

          {!isMobileViewport && showLobbyControls && (
            <div className="table-side-panels">
              <WaitingPanel
                state={state}
                me={me}
                lobbyMe={lobbyMe}
                isHost={isHost}
                isConnected={isConnected}
                isBusted={isBustedViewer || isRailBusted}
                onStartGame={onStartGame}
                onAddBots={onAddBots}
                onSeatMe={onSeatMe}
                onFeedback={onFeedback}
              />

            </div>
          )}

          {targetedPlayer && (
            <TargetedEmotePanel
              target={targetedPlayer}
              isConnected={isConnected}
              prankControls={canPrankTarget ? (
                <PrankControls
                  targetName={targetedPlayer.nickname}
                  showShot={canShootTarget}
                  shotBlocked={Boolean(shotBlockReason)}
                  shotNote={shotNote}
                  shotBadge={shotCooldownHands > 0 ? shotCooldownHands : null}
                  shotPrice={state.smallBlind}
                  flickReadyAt={flickReadyAt}
                  punchReadyAt={punchReadyAt}
                  isConnected={isConnected}
                  onBuyShot={handleBuyShot}
                  onFlickChip={handleFlickChip}
                  onFlipOff={() => handleTargetedEmote(FLIP_OFF_EMOTE)}
                  onPunch={onPunchPlayer ? handlePunchPlayer : undefined}
                />
              ) : null}
              stickyControls={canStickyTarget ? (
                <StickyNoteControl
                  targetName={targetedPlayer.nickname}
                  isConnected={isConnected}
                  blockedReason={stickyBlockedReason}
                  onSend={handleStickyNote}
                />
              ) : null}
              onSendEmote={handleTargetedEmote}
              onSendMessage={handleTargetedMessage}
              onClose={closeTargetedEmote}
              fullPickerOpen={targetEmotePickerOpen}
              onToggleFullPicker={() => setTargetEmotePickerOpen(current => !current)}
              quickEmotes={canPrankTarget ? withoutFlipOff(targetQuickEmotes) : targetQuickEmotes}
              turnClock={hasActionTray ? turnClock : undefined}
            />
          )}
    </div>
  )
}

function PanelCloseIcon() {
  return (
    <svg className="panel-close-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

function ChatBubbleIcon() {
  return (
    <svg className="social-dock-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M4.5 5.5h15a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H10l-4.2 3.2a.5.5 0 0 1-.8-.4V17H4.5A1.5 1.5 0 0 1 3 15.5V7a1.5 1.5 0 0 1 1.5-1.5Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  )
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

/** Messages from other players that arrived after `lastSeenAt`. */
export function countUnreadChat(
  chatLog: ReadonlyArray<Pick<TableChatEntry, 'playerId' | 'createdAt'>>,
  yourId: string,
  lastSeenAt: number
): number {
  return chatLog.filter(entry => entry.playerId !== yourId && entry.createdAt > lastSeenAt).length
}

function latestChatAt(chatLog: ReadonlyArray<Pick<TableChatEntry, 'createdAt'>>): number {
  return chatLog.reduce((latest, entry) => Math.max(latest, entry.createdAt), 0)
}

function TableSocialDock({
  chatLog,
  yourId,
  isConnected,
  onSendChat,
  onSendEmote,
  onSendGif,
  closeOnTurnKey = null,
  turnClock,
}: {
  chatLog: TableChatEntry[]
  yourId: string
  isConnected: boolean
  onSendChat: (message: string) => void
  onSendEmote: (emote: string) => void
  /** Set for seated players only: GIFs pop above your own seat. */
  onSendGif?: (url: string, width?: number, height?: number) => boolean
  /** A new value (your turn starting, phones) folds the panel away so the clock is never hidden. */
  closeOnTurnKey?: string | null
  /** Set while it is your turn: shown on top of the open panel. */
  /** Your turn only: the strip back to the table shows its countdown. */
  turnClock?: TurnClock
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [gifPickerOpen, setGifPickerOpen] = useState(false)

  useEffect(() => {
    if (closeOnTurnKey) setIsOpen(false)
  }, [closeOnTurnKey])

  useEffect(() => {
    if (!isOpen || !onSendGif) setGifPickerOpen(false)
  }, [isOpen, onSendGif])
  const [message, setMessage] = useState('')
  // Only messages that arrive after the table loads count as unread.
  const [lastSeenAt, setLastSeenAt] = useState(() => latestChatAt(chatLog))
  const dockRef = useRef<HTMLElement>(null)
  const recentMessages = chatLog.slice(-6)
  const unreadCount = isOpen ? 0 : countUnreadChat(chatLog, yourId, lastSeenAt)

  useEffect(() => {
    if (isOpen) {
      setLastSeenAt(current => Math.max(current, latestChatAt(chatLog)))
    }
  }, [chatLog, isOpen])

  // Keep the panel inside the visible area when the on-screen keyboard opens.
  useEffect(() => {
    const dock = dockRef.current
    const viewport = typeof window === 'undefined' ? undefined : window.visualViewport
    if (!isOpen || !dock || !viewport) {
      return
    }

    const sync = () => {
      dock.style.setProperty('--vv-top', `${Math.round(viewport.offsetTop)}px`)
      dock.style.setProperty('--vv-h', `${Math.round(viewport.height)}px`)
    }

    sync()
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      dock.style.removeProperty('--vv-top')
      dock.style.removeProperty('--vv-h')
    }
  }, [isOpen])

  const submitMessage = useCallback(() => {
    const trimmed = message.trim()
    if (!trimmed || !isConnected) {
      return
    }

    onSendChat(trimmed)
    setMessage('')
  }, [isConnected, message, onSendChat])

  return (
    <aside
      ref={dockRef}
      className={`social-dock ${isOpen ? 'is-open' : ''}`}
      aria-label="Table chat and reactions"
    >
      {isOpen && (
        <div className="social-dock-panel">
          <TurnStrip clock={turnClock} onClick={() => setIsOpen(false)} />
          <div className="social-dock-header">
            <div>
              <span className="social-dock-kicker">Table talk</span>
              <strong>Chat &amp; reactions</strong>
            </div>
            <button
              type="button"
              className="social-dock-close"
              onClick={() => setIsOpen(false)}
              aria-label="Close table chat"
            >
              <PanelCloseIcon />
            </button>
          </div>

          <div className="social-dock-messages" aria-live="polite">
            {recentMessages.length > 0 ? recentMessages.map(entry => (
              <div key={entry.id} className="social-dock-message">
                <span>{entry.playerId === yourId ? 'You' : entry.nickname}</span>
                <p>{entry.message}</p>
              </div>
            )) : (
              <div className="social-dock-empty">No table talk yet. Break the ice.</div>
            )}
          </div>

          <div className="social-dock-reactions" aria-label="Quick reactions">
            {EMOTE_OPTIONS.map(item => (
              <button
                key={item.id}
                type="button"
                disabled={!isConnected}
                onClick={() => onSendEmote(item.glyph)}
                aria-label={`Send ${item.label.toLowerCase()} reaction`}
              >
                <EmojiGlyph emoji={item.glyph} />
              </button>
            ))}
            <button
              type="button"
              className="social-dock-gif-toggle"
              disabled={!isConnected || !onSendGif}
              aria-pressed={gifPickerOpen}
              aria-label={!onSendGif
                ? 'Send a GIF (take a seat first)'
                : gifPickerOpen ? 'Close the GIF picker' : 'Send a GIF'}
              title={!onSendGif ? 'Take a seat to send GIFs' : undefined}
              onClick={() => setGifPickerOpen(current => !current)}
            >
              GIF
            </button>
          </div>

          {gifPickerOpen && onSendGif && (
            <GifPicker
              isConnected={isConnected}
              onSend={onSendGif}
              onClose={() => setGifPickerOpen(false)}
            />
          )}

          <div className="social-dock-compose">
            <input
              type="text"
              value={message}
              maxLength={160}
              placeholder="Message the table"
              disabled={!isConnected}
              onChange={event => setMessage(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submitMessage()
                }
              }}
              aria-label="Table message"
            />
            <button
              type="button"
              disabled={!isConnected || !message.trim()}
              onClick={submitMessage}
            >
              Send
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        className="social-dock-toggle"
        onClick={() => setIsOpen(current => !current)}
        aria-expanded={isOpen}
        aria-label={isOpen
          ? 'Close table chat'
          : unreadCount > 0
            ? `Open table chat and reactions, ${unreadCount} unread`
            : 'Open table chat and reactions'}
      >
        <span aria-hidden="true"><ChatBubbleIcon /></span>
        <strong>Table talk</strong>
        {unreadCount > 0 && <em aria-hidden="true">{Math.min(unreadCount, 99)}</em>}
      </button>
    </aside>
  )
}

/**
 * 2D table LOG button and sheet: this hand's actions (newest first) and the
 * last finished hands. Read-only; it never covers your turn.
 */
function TwoDLogDock({
  recentActions,
  history,
  players,
  yourId,
  closeOnTurnKey = null,
}: {
  recentActions: readonly string[]
  history: HandHistoryEntry[]
  players: ReadonlyArray<Pick<SeatPlayer, 'id' | 'isBot' | 'nickname'>>
  yourId: string
  closeOnTurnKey?: string | null
}) {
  const [isOpen, setIsOpen] = useState(false)
  const dockRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (closeOnTurnKey) setIsOpen(false)
  }, [closeOnTurnKey])

  // CHAT / LOG ride just above whatever bar is docked at the bottom (action
  // bar, waiting dock, sit-out bar), so they never cover a button.
  useEffect(() => {
    const shell = dockRef.current?.closest<HTMLElement>('.room-shell')
    if (!shell || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') {
      return
    }
    const selector = [
      '.mobile-betting-panel',
      '.mobile-raise-sizing',
      '.mobile-between-hands-dock',
      '.membership-sitout',
    ].join(',')
    const resize = new ResizeObserver(() => schedule())
    let observed: Element[] = []
    const sync = () => {
      const docks = Array.from(shell.querySelectorAll(selector))
      if (docks.length !== observed.length || docks.some((dock, index) => dock !== observed[index])) {
        observed.forEach(dock => resize.unobserve(dock))
        docks.forEach(dock => resize.observe(dock))
        observed = docks
      }
      const viewportBottom = window.innerHeight
      const lift = docks.reduce((top, dock) => {
        const rect = dock.getBoundingClientRect()
        // Only bars docked at the bottom count (the wide table shows the
        // rabbit-hunt offer up top, which must not lift CHAT / LOG onto
        // the toolbar).
        const isBottomBar = rect.height > 0 && rect.bottom > viewportBottom * 0.6
        return isBottomBar ? Math.max(top, viewportBottom - rect.top) : top
      }, 0)
      shell.style.setProperty('--pn-dock-lift', `${Math.max(0, Math.round(lift))}px`)
    }
    let frame = 0
    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        sync()
      })
    }
    const mutations = new MutationObserver(schedule)
    mutations.observe(shell, { childList: true, subtree: true })
    window.addEventListener('resize', sync)
    sync()
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      mutations.disconnect()
      resize.disconnect()
      window.removeEventListener('resize', sync)
      shell.style.removeProperty('--pn-dock-lift')
    }
  }, [])

  return (
    <aside ref={dockRef} className={`pn-log-dock ${isOpen ? 'is-open' : ''}`} aria-label="Hand log">
      {isOpen && (
        <div className="pn-log-panel" role="dialog" aria-label="Hand log">
          <div className="pn-log-header">
            <strong>Log</strong>
            <button
              type="button"
              className="pn-log-close"
              onClick={() => setIsOpen(false)}
              aria-label="Close hand log"
            >
              <PanelCloseIcon />
            </button>
          </div>
          <div className="pn-log-body">
            <section className="pn-log-section" aria-label="Recent actions">
              <h3>This hand</h3>
              {recentActions.length > 0 ? (
                <ol className="pn-log-actions">
                  {recentActions.map((entry, index) => (
                    <li key={`${index}-${entry}`}>{entry}</li>
                  ))}
                </ol>
              ) : (
                <p className="pn-log-empty">No actions yet.</p>
              )}
            </section>
            <section className="pn-log-section" aria-label="Last hands">
              <h3>Last hands</h3>
              <HandHistoryList history={history} players={players} yourId={yourId} />
            </section>
          </div>
        </div>
      )}
      <button
        type="button"
        className="pn-corner-button pn-log-toggle"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(current => !current)}
      >
        Log
      </button>
    </aside>
  )
}

function CardRevealConsentPrompt({
  requesterName,
  isConnected,
  onRespond,
}: {
  requesterName: string
  isConnected: boolean
  onRespond: (allow: boolean) => void
}) {
  return (
    <aside
      className="card-reveal-consent"
      role="alertdialog"
      aria-labelledby="card-reveal-consent-title"
      aria-describedby="card-reveal-consent-description"
    >
      <span className="card-reveal-consent-kicker">Card request</span>
      <strong id="card-reveal-consent-title">{requesterName} wants to see your cards</strong>
      <p id="card-reveal-consent-description">
        Only {requesterName} will see them, and permission expires after this hand.
      </p>
      <div className="card-reveal-consent-actions">
        <button
          type="button"
          className="card-reveal-deny"
          disabled={!isConnected}
          onClick={() => onRespond(false)}
        >
          Keep hidden
        </button>
        <button
          type="button"
          className="card-reveal-allow"
          disabled={!isConnected}
          onClick={() => onRespond(true)}
        >
          Allow this hand
        </button>
      </div>
    </aside>
  )
}

function createCardRevealSeatAction(
  player: SeatPlayer,
  request: CardRevealRequest | undefined,
  isConnected: boolean
): CardRevealSeatAction {
  const label = request?.status === 'pending'
    ? 'Waiting'
    : request?.status === 'approved'
      ? 'Shown'
      : request?.status === 'denied'
        ? 'Hidden'
        : player.isBot ? 'See' : 'Ask'

  return {
    playerId: player.id,
    label,
    ariaLabel: request
      ? `${player.nickname}: ${label}`
      : player.isBot
        ? `See ${player.nickname}'s cards`
        : `Ask ${player.nickname} for permission to see their cards`,
    status: request?.status,
    disabled: !isConnected || Boolean(request),
  }
}

function CardRevealSeatButton({
  action,
  onRequest,
  iconOnly = false,
}: {
  action: CardRevealSeatAction
  onRequest: (targetId: string) => void
  /** Phones: a small eye per seat instead of a row of "SEE" pills. */
  iconOnly?: boolean
}) {
  const showIcon = iconOnly && !action.status
  return (
    <button
      type="button"
      className={`card-reveal-seat-button${action.status ? ` is-${action.status}` : ''}${showIcon ? ' is-icon' : ''}`}
      disabled={action.disabled}
      onClick={() => onRequest(action.playerId)}
      aria-label={action.ariaLabel}
      title={action.ariaLabel}
    >
      {showIcon ? (
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
          <path
            d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="3" fill="currentColor" />
        </svg>
      ) : action.label}
    </button>
  )
}

function ShowCardsControl({
  mode,
  isConnected,
  onChangeMode,
}: {
  mode: ShowCardsMode
  isConnected: boolean
  onChangeMode: (mode: ShowCardsMode) => void
}) {
  return (
    <div
      className="show-cards-toggle"
      role="group"
      aria-label="Choose which cards to reveal after this hand"
    >
      <span className="show-cards-toggle-label">
        {mode === 'none' ? 'Your cards are private' : 'Visible to the table'}
      </span>
      {SHOW_CARD_OPTIONS.map(option => {
        const isActive = mode === option.mode
        const buttonLabel = option.mode === 'none'
          ? 'Muck both cards'
          : isActive
            ? `Stop showing ${option.label}`
            : `Show ${option.label}`

        return (
          <button
            key={option.mode}
            type="button"
            className={`show-cards-toggle-button${isActive ? ' is-active' : ''}`}
            onClick={() => onChangeMode(isActive ? 'none' : option.mode)}
            disabled={!isConnected}
            aria-pressed={isActive}
            aria-label={buttonLabel}
            title={buttonLabel}
          >
            {option.shortLabel}
          </button>
        )
      })}
    </div>
  )
}

/** Player-card stat names spelled out ("FOLD 0%" read like an instruction). */
const STAT_LABELS: Record<string, string> = { Fold: 'Fold rate', Games: 'Hands', Won: 'Won' }
const STAT_HINTS: Record<string, string> = {
  Fold: 'How often they fold',
  Games: 'Hands played tonight',
  Won: 'Hands won tonight',
}

function TargetedEmotePanel({
  target,
  isConnected,
  onSendEmote,
  onSendMessage,
  onClose,
  fullPickerOpen,
  onToggleFullPicker,
  quickEmotes,
  prankControls = null,
  stickyControls = null,
  turnClock,
}: {
  target: SeatPlayer
  isConnected: boolean
  prankControls?: React.ReactNode
  stickyControls?: React.ReactNode
  onSendEmote: (emote: string) => void
  onSendMessage: (message: string) => void
  onClose: () => void
  fullPickerOpen: boolean
  onToggleFullPicker: () => void
  quickEmotes: readonly string[]
  /** Set while it is your turn: the clock stays in sight and one tap gets back to the table. */
  /** Your turn only: the strip back to the table shows its countdown. */
  turnClock?: TurnClock
}) {
  const statSummary = formatPlayerStatsSummary(target.stats)
  const hasHands = (target.stats?.handsPlayed ?? 0) > 0
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const [message, setMessage] = useState('')

  const submitMessage = useCallback(() => {
    const trimmed = message.trim()
    if (!trimmed || !isConnected) {
      return
    }

    onSendMessage(trimmed)
    setMessage('')
  }, [isConnected, message, onSendMessage])

  useEffect(() => {
    closeButtonRef.current?.focus({ preventScroll: true })
  }, [target.id])

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }

      event.preventDefault()
      onClose()
    }

    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [onClose])

  return (
    <aside
      className={`table-panel targeted-emote-panel ${fullPickerOpen ? 'is-picker-open' : ''}`}
      data-picker-open={fullPickerOpen ? 'true' : 'false'}
      role="dialog"
      aria-label={`Message or react to ${target.nickname}`}
    >
      <TurnStrip clock={turnClock} onClick={onClose} />
      <div className="table-panel-header">
        <div>
          <div className="table-panel-kicker">Send to</div>
          <div className="table-panel-title" title={target.nickname}>{getMobileSeatName(target)}</div>
        </div>
        <button
          ref={closeButtonRef}
          type="button"
          className="targeted-emote-close"
          onClick={onClose}
          aria-label="Close target emote panel"
        >
          <PanelCloseIcon />
        </button>
      </div>

      {!fullPickerOpen && (
        <>
          <div className="targeted-player-stats" aria-label={`${target.nickname} stats`}>
            {statSummary.map(stat => (
              <div key={stat.label} className="targeted-player-stat" title={STAT_HINTS[stat.label]}>
                <span>{STAT_LABELS[stat.label] ?? stat.label}</span>
                <strong>{stat.label === 'Fold' && !hasHands ? '-' : stat.value}</strong>
              </div>
            ))}
          </div>

          {prankControls}
          {stickyControls}

          <div className="targeted-message-compose">
            <input
              type="text"
              value={message}
              maxLength={140}
              placeholder="Say something…"
              disabled={!isConnected}
              onChange={event => setMessage(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submitMessage()
                }
              }}
              aria-label={`Message ${target.nickname}`}
            />
            <button
              type="button"
              disabled={!isConnected || !message.trim()}
              onClick={submitMessage}
            >
              Send
            </button>
          </div>
        </>
      )}

      <div className="chat-emotes">
        {!fullPickerOpen && quickEmotes.map(emote => (
          <button
            key={emote}
            type="button"
            className="emote-button"
            onClick={() => onSendEmote(emote)}
            disabled={!isConnected}
            aria-label={`Send ${getEmoteLabel(emote).toLowerCase()} to ${target.nickname}`}
            title={`Send ${getEmoteLabel(emote).toLowerCase()} to ${target.nickname}`}
          >
            <EmojiGlyph emoji={emote} />
          </button>
        ))}
        <button
          type="button"
          className={`emote-picker-toggle ${fullPickerOpen ? 'is-open' : ''}`}
          disabled={!isConnected}
          onClick={onToggleFullPicker}
        >
          {fullPickerOpen ? 'Back' : 'More emojis'}
        </button>
      </div>

      {fullPickerOpen && (
        <SearchableEmojiPicker
          className="targeted-emote-picker"
          isConnected={isConnected}
          height="clamp(240px, calc(100dvh - 260px), 360px)"
          searchPlaceholder="Search emojis"
          onSelect={emoji => onSendEmote(emoji)}
        />
      )}
    </aside>
  )
}

const selectSecondsLeft = (clock: TurnClockValue) => clock.secondsLeft
const selectTimeLow = (clock: TurnClockValue) => clock.secondsLeft <= 5

/** One soft knock as your own timeout warning appears (only you hear your own clock). */
function TurnWarningCue({
  clock,
  active,
  toCall,
  onSoundCue,
}: {
  clock: TurnClock
  active: boolean
  toCall: number
  onSoundCue: (cue: PokerSoundCueKind) => void
}) {
  const warned = useTurnClockSelect(
    clock,
    value => active && getTurnTimeoutWarning(value.secondsLeft, toCall) !== null
  ) === true
  const soundCueRef = useRef(onSoundCue)
  soundCueRef.current = onSoundCue
  useEffect(() => {
    if (warned) soundCueRef.current('timer_warning')
  }, [warned])
  return null
}

/**
 * "Your turn · 12s / Back to the table" at the top of a panel open on your
 * turn. Its own component, so the countdown re-renders the strip only.
 * `timeoutToCall` (the settings menu) swaps in the auto-fold/check warning.
 */
function TurnStrip({
  clock,
  onClick,
  timeoutToCall,
}: {
  clock?: TurnClock
  onClick: () => void
  timeoutToCall?: number
}) {
  const turnSecondsLeft = useTurnClockSelect(clock, selectSecondsLeft)
  if (typeof turnSecondsLeft !== 'number') return null
  if (timeoutToCall === undefined) {
    return (
      <button
        type="button"
        className={`panel-turn-strip ${turnSecondsLeft <= 5 ? 'is-low' : ''}`}
        onClick={onClick}
      >
        <span>Your turn · {turnSecondsLeft}s</span>
        <b>Back to the table</b>
      </button>
    )
  }
  const turnTimeoutWarning = getTurnTimeoutWarning(turnSecondsLeft, timeoutToCall)
  return (
    <button
      type="button"
      className={`panel-turn-strip settings-turn-strip ${turnSecondsLeft <= 5 ? 'is-low' : ''}`}
      onClick={onClick}
    >
      <span role={turnTimeoutWarning ? 'alert' : undefined}>
        {turnTimeoutWarning ? `Your turn · ${turnTimeoutWarning}` : `Your turn · ${turnSecondsLeft}s`}
      </span>
      <b>Back to the table</b>
    </button>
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
            <img
              src={rocketboxPortraitPath(person)}
              alt=""
              width={80}
              height={100}
              loading="lazy"
              style={{ width: '100%', height: 'auto', aspectRatio: '4 / 5', objectFit: 'cover', borderRadius: 6, display: 'block' }}
            />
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
          <img
            src={rocketboxPortraitPath(avatar.person)}
            alt=""
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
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
            <div id="table-settings-dialog-title" className="sm-title">Table menu</div>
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

const HISTORY_SUIT_GLYPHS: Record<Card['suit'], string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

function HistoryCards({ cards, label }: { cards: Card[]; label: string }) {
  if (cards.length === 0) {
    return <span className="hand-history-muted">No flop</span>
  }

  return (
    <span className="hand-history-cards" aria-label={`${label}: ${cards.map(card => `${card.rank === 'T' ? '10' : card.rank} of ${card.suit}`).join(', ')}`}>
      {cards.map((card, index) => (
        <span
          key={`${card.rank}${card.suit}${index}`}
          className={`hand-history-card is-${card.suit}`}
          aria-hidden="true"
        >
          {card.rank === 'T' ? '10' : card.rank}{HISTORY_SUIT_GLYPHS[card.suit]}
        </span>
      ))}
    </span>
  )
}

/** "Last hands": winners, amount, board and shown hands, newest first. */
export function HandHistoryList({
  history,
  players,
  yourId,
}: {
  history: HandHistoryEntry[]
  players: ReadonlyArray<Pick<SeatPlayer, 'id' | 'isBot' | 'nickname'>>
  yourId: string
}) {
  if (history.length === 0) {
    return <div className="settings-section-copy hand-history-empty">Finished hands show up here.</div>
  }

  const nameOf = (playerId: string, nickname: string) => {
    if (playerId === yourId) {
      return 'You'
    }
    const player = players.find(candidate => candidate.id === playerId)
    return player ? getMobileSeatName(player) : nickname
  }

  return (
    <ol className="hand-history-list" aria-label="Last hands">
      {history.map(entry => (
        <li key={entry.handNumber} className="hand-history-entry">
          <div className="hand-history-head">
            <span>Hand #{entry.handNumber}</span>
            <span>{entry.endedBy === 'fold' ? 'Everyone folded' : entry.endedBy === 'split' ? 'Split pot' : 'Showdown'} · Pot {formatAmount(entry.pot)}</span>
          </div>
          {entry.winners.map(winner => (
            <div key={winner.playerId} className="hand-history-winner">
              <b>{nameOf(winner.playerId, winner.nickname)}</b>
              <strong>+{formatAmount(winner.amount)}</strong>
              {winner.handDescription && <small>{winner.handDescription}</small>}
            </div>
          ))}
          {entry.boards?.length ? entry.boards.map((board, index) => (
            <div key={index} className="hand-history-row">
              <span className="hand-history-label">Run {index + 1}</span>
              <HistoryCards cards={board} label={`Run ${index + 1}`} />
            </div>
          )) : (
            <div className="hand-history-row">
              <span className="hand-history-label">Board</span>
              <HistoryCards cards={entry.board} label="Board" />
            </div>
          )}
          {entry.shown.map(hand => (
            <div key={hand.playerId} className="hand-history-row">
              <span className="hand-history-label">{nameOf(hand.playerId, hand.nickname)}</span>
              <HistoryCards cards={hand.cards} label={`${hand.nickname} showed`} />
            </div>
          ))}
          {entry.outcomes?.length ? (
            <ul className="hand-history-outcomes" aria-label={`How hand ${entry.handNumber} ended for each player`}>
              {entry.outcomes.map(outcome => (
                <li key={outcome.playerId} className={`hand-history-outcome is-${outcome.result}${outcome.reason ? ` is-${outcome.reason}` : ''}`}>
                  <span className="hand-history-label">{nameOf(outcome.playerId, outcome.nickname)}</span>
                  <span>{describeHandOutcome(outcome)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  )
}

function WaitingPanel({
  state,
  me,
  lobbyMe,
  isHost,
  isConnected,
  onStartGame,
  onAddBots,
  onSeatMe,
  onFeedback,
  isBusted = false,
}: {
  state: TableState
  me?: SeatPlayer
  lobbyMe?: LobbyPlayer
  isHost: boolean
  isConnected: boolean
  onStartGame: () => void
  onAddBots: (count: number) => void
  onSeatMe: () => void
  onFeedback: (message: string, tone?: FeedbackTone) => void
  /** Out of chips: the cashier card is the one status, this panel only runs the table. */
  isBusted?: boolean
}) {
  const statusText = isBusted
    ? 'You’re out of chips.'
    : getWaitingStatusText(state, lobbyMe, isConnected)
  const seatedCount = state.players.length
  const canStart = isHost && seatedCount >= 2 && isConnected
  const canAddBots = isHost && isConnected && seatedCount < 8
  const openSeats = Math.max(0, 8 - seatedCount)
  const spectatorRail = isBusted
    ? null
    : getSpectatorRailState(lobbyMe, isConnected, { openSeats: Math.max(0, 8 - state.players.length) })
  const dealLabel = state.phase === 'between_hands' ? 'Deal next hand' : 'Start game'

  return (
    <div className="table-panel status-panel" data-busted={isBusted ? 'true' : 'false'}>
      <div className="table-panel-header">
        <div className="table-panel-kicker">Table controls</div>
        {isBusted
          ? <span className="table-chip chip-warning">Out of chips</span>
          : lobbyMe?.isSpectator && <span className="table-chip chip-warning">Spectating</span>}
      </div>
      <div className="table-panel-title">{statusText}</div>
      <div className="status-panel-seats">
        <div className="status-panel-pips" aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => (
            <i key={index} className={index < seatedCount ? 'is-filled' : ''} />
          ))}
        </div>
        <span>{seatedCount} seated · {openSeats} open</span>
      </div>
      <dl className="status-panel-stats">
        <div>
          <dt>Blinds</dt>
          <dd>{formatAmount(state.smallBlind)}/{formatAmount(state.bigBlind)}</dd>
        </div>
        <div>
          <dt>Buy-in</dt>
          <dd>{formatAmount(state.startingStack)}</dd>
        </div>
      </dl>
      <div className="table-panel-note">
        {isBusted
          ? isHost
            ? `Rebuy at the cashier to play, or press ${dealLabel} to deal the others in.`
            : 'Rebuy at the cashier to be dealt into the next hand.'
          : spectatorRail
          ? spectatorRail.message
          : !isHost
            ? 'The game creator manages players and starts the table.'
            : me
              ? seatedCount < 2
                ? 'Add a bot or wait for a friend to fill a seat.'
                : `Everyone set? Press ${dealLabel}.`
              : 'Seat assignment is being restored.'}
      </div>
      {spectatorRail && (
        // Take seat lives on the always-visible Watching bar.
        <div className="spectator-rail-actions">
          <span className="table-chip table-chip-soft">Rail stack {formatAmount(lobbyMe?.stack ?? 0)}</span>
        </div>
      )}
      <div className="table-panel-actions status-panel-actions">
        {canAddBots && (
          <>
            <button
              type="button"
              className="btn-subtle"
              onClick={() => onAddBots(1)}
            >
              Add bot
            </button>
            {openSeats > 1 && (
              <button
                type="button"
                className="btn-subtle"
                onClick={() => onAddBots(openSeats)}
              >
                Fill seats
              </button>
            )}
          </>
        )}
        {isHost && (
          <button
            type="button"
            className="btn-gold"
            disabled={!canStart}
            onClick={() => {
              if (!canStart) {
                onFeedback('You need at least two connected players with chips to deal.', 'error')
                return
              }

              onStartGame()
            }}
          >
            {dealLabel}
          </button>
        )}
      </div>
    </div>
  )
}

function MobileBetweenHandsDock({
  state,
  me,
  lobbyMe,
  isHost,
  isConnected,
  isBusted,
  rebuyBlockedReason = null,
  onRebuy,
  onStartGame,
  onAddBots,
  onSeatMe,
  onFeedback,
}: {
  state: TableState
  me?: SeatPlayer
  lobbyMe?: LobbyPlayer
  isHost: boolean
  isConnected: boolean
  isBusted: boolean
  /** Why a self-serve rebuy is not available (rebuys off, cap reached), if so. */
  rebuyBlockedReason?: string | null
  onRebuy: () => void
  onStartGame: () => void
  onAddBots: (count: number) => void
  onSeatMe: () => void
  onFeedback: (message: string, tone?: FeedbackTone) => void
}) {
  const seatedCount = state.players.length
  const canStart = isHost && seatedCount >= 2 && isConnected
  const canAddBots = isHost && isConnected && seatedCount < 8
  const openSeats = Math.max(0, 8 - seatedCount)
  const spectatorRail = getSpectatorRailState(lobbyMe, isConnected, { openSeats: Math.max(0, 8 - state.players.length) })
  // Rebuys are self-serve: any busted player can buy back in (host rules permitting).
  const canRebuy = isBusted && isConnected && !rebuyBlockedReason
  // Real money (a buy-in price) is always labelled "cash", never a bare $ next to chip amounts.
  const rebuyAmount = state.ledger?.buyInAmount || state.startingStack
  const cashPrice = formatRebuyCash(rebuyAmount, state.ledger?.settings.chipValue ?? 1)
  const rebuyChips = formatStackChips(rebuyAmount)
  const showDeal = isHost && state.phase !== 'in_hand'
  // Busted hosts still run the table; Fill seats steps aside for the rebuy.
  const showFillSeats = canAddBots && openSeats > 1 && !canRebuy
  const actionCount = (canAddBots ? (showFillSeats ? 2 : 1) : 0) + (showDeal ? 1 : 0) + (canRebuy ? 1 : 0)
  // Out of chips with the cashier open: a rotating headline, the price in plain words, the big stack to chase.
  const rebuyTemptation = canRebuy ? getRebuyTemptation(state, me?.id ?? lobbyMe?.id ?? '') : null
  const title = isBusted
    ? canRebuy
      ? `Out of chips. ${pickRebuyHeadline(state.handNumber)}`
      : 'You’re out of chips'
    : spectatorRail
      ? spectatorRail.message
      : !isConnected
        ? 'Reconnecting…'
        : seatedCount < 2
          ? 'Waiting for players'
          : isHost
            ? 'Ready to deal'
            : 'Waiting for the host to deal'
  const detail = isBusted
    ? rebuyBlockedReason
      ? `${rebuyBlockedReason} Ask the host for chips to keep playing.`
      : [
          cashPrice
            ? `A fresh stack of ${rebuyChips} costs ${cashPrice} cash on the settle-up.`
            : `Rebuy a fresh stack of ${rebuyChips} to keep playing.`,
          rebuyTemptation ? formatTemptation(rebuyTemptation) : null,
        ].filter(Boolean).join(' ')
    : [
        `${seatedCount} seated`,
        lobbyMe?.isSpectator ? 'Watching' : me ? `Stack ${formatAmount(me.stack)}` : null,
      ].filter(Boolean).join(' · ')

  return (
    <div className="mobile-between-hands-dock" data-busted={isBusted ? 'true' : 'false'}>
      <div className="mobile-between-hands-card">
        <div className="mobile-between-hands-copy">
          <div className="mobile-between-hands-title">{title}</div>
          <div className="mobile-between-hands-meta">{detail}</div>
        </div>
        {spectatorRail?.canTakeSeat && !isBusted && (
          <button
            type="button"
            className="mobile-between-hands-btn mobile-between-hands-btn-primary"
            onClick={onSeatMe}
          >
            {spectatorRail.actionLabel}
          </button>
        )}
        {actionCount > 0 && (
          <div className="mobile-between-hands-actions" data-count={actionCount}>
            {canRebuy && (
              <button
                type="button"
                className="mobile-between-hands-btn mobile-between-hands-btn-primary mobile-rebuy-cta"
                onClick={onRebuy}
              >
                {cashPrice ? `Rebuy · ${cashPrice} cash` : `Rebuy ${rebuyChips}`}
              </button>
            )}
            {canAddBots && (
              <>
                <button
                  type="button"
                  className="mobile-between-hands-btn mobile-between-hands-btn-secondary"
                  onClick={() => onAddBots(1)}
                >
                  Add bot
                </button>
                {showFillSeats && (
                  <button
                    type="button"
                    className="mobile-between-hands-btn mobile-between-hands-btn-secondary"
                    onClick={() => onAddBots(openSeats)}
                  >
                    Fill seats
                  </button>
                )}
              </>
            )}
            {showDeal && (
              <button
                type="button"
                className="mobile-between-hands-btn mobile-between-hands-btn-primary"
                disabled={!canStart}
                onClick={() => {
                  if (!canStart) {
                    onFeedback('You need at least two connected players with chips to deal.', 'error')
                    return
                  }

                  onStartGame()
                }}
              >
                {state.phase === 'between_hands' ? 'Deal next hand' : 'Start game'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function TableWaitingBanner({
  title,
  playerCount,
  copy,
}: {
  title: string
  playerCount: number
  copy: string
}) {
  return (
    <div className="table-waiting-banner">
      <div className="table-waiting-title">{title}</div>
      <div className="table-waiting-copy">{copy}</div>
      <div className="table-waiting-meta">
        <span>{playerCount} seated</span>
        <span>8 max</span>
      </div>
    </div>
  )
}
