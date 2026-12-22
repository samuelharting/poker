import type { Card, LadyLuckCompanionState, SeatPlayer, TableState } from '@/lib/poker/types'
import { getShownRabbitCards } from '@/lib/poker/rabbitCards'
import type {
  PlayerAvatarCelebration,
  PlayerAvatarGlassesStyle,
  PlayerAvatarHatStyle,
  PlayerAvatarIdleTell,
  PlayerAvatarJacketColor,
  PlayerAvatarJacketStyle,
} from '@/lib/profile'
import type { SocialSnapshot } from '@/shared/protocol'
import { BUZZ, isSober, normalizeDrinkState } from '@/lib/drinks'
import { getHandOddsView, type SeatOddsView } from '@/lib/poker/handOddsView'

import { REALISTIC_AVATAR_MODEL_KEYS, assignRealisticPeople, rocketboxPersonForSeat, type RealisticAvatarModelKey, type RocketboxAvatarModelId } from './avatarModelCatalog'

export type ThreeActionCue = 'ready' | 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in'
export type ThreeBlindRole = 'small' | 'big' | null

export interface ThreeCardView {
  id: string
  rank: string
  suit: Card['suit']
  visible: boolean
  /** A rabbit card: dealt on the board after a fold, never played. */
  rabbit?: boolean
}

export type ThreeAvatarHairStyle = 'crop' | 'side_part' | 'waves' | 'cap'
export type ThreeAvatarBuild = 'lean' | 'standard' | 'broad'
export type ThreeAvatarFaceStyle = 'calm' | 'focused' | 'smirk'
export type ThreeAvatarAccessory = 'none' | 'glasses' | 'mustache'
export type ThreeAvatarFaceShape = 'oval' | 'round' | 'square'
export type ThreeAvatarBrowWeight = 'low' | 'medium' | 'high'

export interface ThreeAvatarProfile {
  modelKey: RealisticAvatarModelKey
  /** The realistic person this player sits as: one per table seat, so no two seated players are twins. */
  realisticPerson?: RocketboxAvatarModelId
  accentColor: string
  skinColor: string
  hairColor: string
  shirtColor: string
  sleeveColor: string
  lapelColor: string
  chairColor: string
  chairTrimColor: string
  hairStyle: ThreeAvatarHairStyle
  build: ThreeAvatarBuild
  faceStyle: ThreeAvatarFaceStyle
  accessory: ThreeAvatarAccessory
  faceShape: ThreeAvatarFaceShape
  browWeight: ThreeAvatarBrowWeight
  hat: PlayerAvatarHatStyle
  glasses: PlayerAvatarGlassesStyle
  jacket: PlayerAvatarJacketStyle
  jacketColor: PlayerAvatarJacketColor
  idleTell: PlayerAvatarIdleTell
  celebration: PlayerAvatarCelebration
  /** Suit number the server drew: the same on every screen (absent: the suit follows the visual seat). */
  outfit?: number
}

export interface ThreePlayerView {
  id: string
  nickname: string
  visualSeat: number
  isHero: boolean
  stack: number
  bet: number
  /** Total committed to the pot this hand (all streets); drives how nervous they look. */
  committed?: number
  status: SeatPlayer['status']
  isActing: boolean
  isWinner: boolean
  winnerHandDescription?: string
  isOutOfHand: boolean
  /** Seat tag for players who are not at the table right now. */
  awayLabel?: 'Away' | 'Sitting out'
  isDealer: boolean
  blindRole: ThreeBlindRole
  hasCards: boolean
  showCards: SeatPlayer['showCards']
  visibleCards: ThreeCardView[]
  accentColor: string
  avatarColor: string
  hairColor: string
  avatarProfile: ThreeAvatarProfile
  actionCue: ThreeActionCue
  actionKey: string
  actionAmount: number
  wagerIntensity: number
  lastAction?: string
  lastActionId?: string
  /** Nameplate chip: only this street's action (or All-in), so old streets don't linger. */
  statusAction?: string
  drinks: ThreePlayerDrinks
  /** Shots bought for them, waiting until they're out of the hand. */
  shotsWaiting: number
  /** Privately looking at their hole cards right now (drives the 3D peek animation). */
  isPeeking: boolean
  /** Sticky note on their forehead for the rest of the hand (public). */
  stickyNote?: { text: string; fromNickname: string }
  /** Broadcast win odds (tabled all-in, or any street for spectators). */
  odds?: SeatOddsView
}

/** Per-player drink state for avatar animations (drinking, swaying, passed out). */
export interface ThreePlayerDrinks {
  /** Current drunk level 0..10. */
  level: number
  /** Total beers this session (for display). */
  beers: number
  /** `id` changes on every new drink so the renderer can trigger the animation once. */
  lastDrink: { kind: 'beer' | 'water'; id: string; at: number } | null
  passedOut: boolean
  /** Came to from a blackout recently (holding their head, sunglasses). */
  hungover?: boolean
  /** On the pill trip (only once it has kicked in). */
  tripping?: boolean
  /** Sober tax they posted this hand (0 / absent = none). */
  soberTax?: number
  /** Sober (buzz <= 1) at a fun-mode table on a drink-capable client: the 🚗 DD tag. */
  designatedDriver?: boolean
}

export const DEFAULT_THREE_PLAYER_DRINKS: Readonly<ThreePlayerDrinks> = Object.freeze({
  level: 0,
  beers: 0,
  lastDrink: null,
  passedOut: false,
})

export function toThreePlayerDrinks(
  raw: SeatPlayer['drinks'] | undefined,
  trip?: SeatPlayer['trip'],
  economy: { drinkCapable?: boolean; funMode?: boolean } = {}
): ThreePlayerDrinks {
  if (!raw) {
    return trip ? { ...DEFAULT_THREE_PLAYER_DRINKS, tripping: true } : { ...DEFAULT_THREE_PLAYER_DRINKS }
  }

  const drinks = normalizeDrinkState(raw)
  const designatedDriver = Boolean(
    BUZZ.soberPenaltiesEnabled && economy.drinkCapable && economy.funMode !== false && isSober(drinks.level) && !drinks.passedOut && !drinks.hungover
  )
  return {
    level: drinks.level,
    beers: drinks.beers,
    lastDrink: drinks.lastDrink,
    passedOut: drinks.passedOut,
    ...(drinks.hungover ? { hungover: true } : {}),
    ...(trip ? { tripping: true } : {}),
    ...(drinks.soberTax > 0 ? { soberTax: drinks.soberTax } : {}),
    ...(designatedDriver ? { designatedDriver: true } : {}),
  }
}

export interface ThreeVisibleCardSlots {
  left: ThreeCardView | null
  right: ThreeCardView | null
}

export function getThreeVisibleCardSlots(
  showCards: SeatPlayer['showCards'],
  visibleCards: ThreeCardView[]
): ThreeVisibleCardSlots {
  if (showCards === 'both') {
    return {
      left: visibleCards[0] ?? null,
      right: visibleCards[1] ?? null,
    }
  }

  if (showCards === 'left') {
    return {
      left: visibleCards[0] ?? null,
      right: null,
    }
  }

  if (showCards === 'right') {
    return {
      left: null,
      right: visibleCards.length === 1
        ? visibleCards[0] ?? null
        : visibleCards[1] ?? null,
    }
  }

  return { left: null, right: null }
}

export interface ThreeAllInAnnouncement {
  actionKey: string
  playerId: string
  nickname: string
  visualSeat: number
  amountLabel: string | null
  isHero: boolean
}

export interface ThreeTableViewModel {
  roomCode: string
  phase: TableState['phase']
  /** Server hand counter: a change means a fresh deal. */
  handNumber?: number
  players: ThreePlayerView[]
  hero: ThreePlayerView | null
  actingPlayerId: string | null
  actingPlayerName: string | null
  actingVisualSeat: number | null
  isHeroTurn: boolean
  communityCards: ThreeCardView[]
  heroCards: ThreeCardView[]
  pot: number
  collectedPot: number
  currentBet: number
  smallBlind: number
  bigBlind: number
  /** Table buy-in; personal chip stacks are sized against it. */
  startingStack: number
  /** The pause between two hands (ms): the 3D table takes the cards in and shuffles just before it is up. */
  autoStartDelay?: number
  actionCue: ThreeActionCue
  actionKey: string
  lastAction: string
  allInAnnouncement: ThreeAllInAnnouncement | null
  /** "Lady Luck" win-streak companion (server-authoritative), or null. */
  companion: ThreeCompanionView | null
  /** An accepted run it twice: both boards on the felt, dealt on the shared showdown clock. */
  runItTwice: ThreeRunItTwiceView | null
  /** The winning hand is lit but the showdown has not reached the payout yet: the pot stays put. */
  payoutHeld?: boolean
  /** An agreed split: nobody won, but the pot still goes to these players. */
  payoutIds?: string[]
}

/** Both runs of an accepted run it twice, for the 3D felt (timing: lib/poker/showdown). */
export interface ThreeRunItTwiceView {
  /** Changes once per run-it-twice hand. */
  key: string
  sharedCardCount: number
  boards: Array<{
    cards: ThreeCardView[]
    winnerIds: string[]
    /** Board cards that make the winning hand(s) of this run. */
    winningCards: Array<{ rank: string; suit: Card['suit'] }>
  }>
  showdownAt: number | null
  serverNow: number
}

/**
 * id: changes each time she (re)appears. ownerId: player she is with.
 * mood: renderer hint; `cheer` when the owner just won again.
 * since: server ms timestamp of the last mood change.
 */
export type ThreeCompanionView = LadyLuckCompanionState

export interface ThreeEmoteReaction {
  id: string
  senderId: string
  targetId: string
  emote: string
  expiresAt: number
  targeted: boolean
  /** Sender's name when they are not at the table (a spectator on the rail). */
  senderName?: string
}

export interface ThreeChatMessage {
  id: string
  senderId: string
  targetId: string
  message: string
  expiresAt: number
  targeted: boolean
}

const AVATAR_ACCENT_COLORS = [
  '#7a1f34',
  '#1d3d5c',
  '#2f4f46',
  '#5a3f27',
  '#4a2e64',
  '#2e515f',
  '#6a3428',
  '#263756',
]

const AVATAR_SKIN_COLORS = [
  '#d7b088',
  '#c99678',
  '#b88469',
  '#9f6f55',
  '#e0b996',
  '#8f604b',
]

const AVATAR_HAIR_COLORS = [
  '#21150f',
  '#2b211c',
  '#3a2b22',
  '#5b3427',
  '#161412',
  '#4a3426',
]

const AVATAR_SHIRT_COLORS = [
  ['#172131', '#0f151f'],
  ['#432232', '#2b1520'],
  ['#1f3a34', '#132520'],
  ['#3e2f1f', '#241b12'],
  ['#2d2544', '#1c182c'],
  ['#173744', '#0e242d'],
] as const

const AVATAR_CHAIR_COLORS = [
  '#4b1830',
  '#1e2c46',
  '#14382f',
  '#3b261c',
  '#2a2141',
  '#4a1f25',
]

const AVATAR_CHAIR_TRIM_COLORS = [
  '#d9b56d',
  '#c79a4d',
  '#e2c77e',
  '#b98645',
]

const AVATAR_HAIR_STYLES: ThreeAvatarHairStyle[] = ['crop', 'side_part', 'waves', 'cap']
const AVATAR_BUILDS: ThreeAvatarBuild[] = ['lean', 'standard', 'broad']
const AVATAR_FACE_STYLES: ThreeAvatarFaceStyle[] = ['calm', 'focused', 'smirk']
const AVATAR_ACCESSORIES: ThreeAvatarAccessory[] = ['none', 'glasses', 'mustache']
const AVATAR_FACE_SHAPES: ThreeAvatarFaceShape[] = ['oval', 'round', 'square']
const AVATAR_BROW_WEIGHTS: ThreeAvatarBrowWeight[] = ['low', 'medium', 'high']
const AUTO_AVATAR_HATS: PlayerAvatarHatStyle[] = [
  'none',
  'none',
  'fedora',
  'cowboy',
  'beanie',
  'visor',
]
const AUTO_AVATAR_GLASSES: PlayerAvatarGlassesStyle[] = [
  'none',
  'none',
  'round',
  'aviator',
  'shades',
]
const AUTO_AVATAR_JACKETS: PlayerAvatarJacketStyle[] = [
  'none',
  'tuxedo',
  'leather',
  'varsity',
  'western',
  'smoking',
]
const AUTO_AVATAR_JACKET_COLORS: PlayerAvatarJacketColor[] = [
  'burgundy',
  'midnight',
  'emerald',
  'ivory',
  'gold',
  'violet',
]
const AUTO_AVATAR_IDLE_TELLS: PlayerAvatarIdleTell[] = [
  'calm',
  'chip_shuffle',
  'card_peek',
  'table_drum',
]
const AUTO_AVATAR_CELEBRATIONS: PlayerAvatarCelebration[] = [
  'wave',
  'fist_pump',
  'victory',
  'slow_clap',
]

export function createThreeTableViewModel(state: TableState, yourId: string): ThreeTableViewModel {
  const heroPlayer = state.players.find(player => player.id === yourId) ?? null
  // Spectators sit in an empty chair when there is one, so nobody's back fills the view.
  const occupiedSeats = new Set(state.players.map(player => player.seatIndex))
  const firstEmptySeat = [0, 1, 2, 3, 4, 5, 6, 7].find(seat => !occupiedSeats.has(seat))
  const heroSeatIndex = heroPlayer?.seatIndex ?? firstEmptySeat ?? 0
  const winnersByPlayerId = new Map(
    (state.winners ?? []).map(winner => [winner.playerId, winner])
  )
  const oddsView = getHandOddsView(state)
  const visualSeatByRelative = spreadVisualSeats(
    state.players.map(player => getVisualSeat(player.seatIndex, heroSeatIndex))
  )
  // Who sits as which realistic person: the server's draw, else a pure function of the
  // seats, so every client agrees.
  const people = assignRealisticPeople(state.players.map(player => ({
    id: player.id,
    seatIndex: player.seatIndex,
    person: getDrawnLook(player)?.person,
  })))
  const players = state.players
    .map((player): ThreePlayerView => {
      const avatarProfile = createAvatarProfile(player, people.get(player.id))
      const actionCue = player.lastAction ? getActionCue(player.lastAction) : 'ready'
      const actionAmount = getActionAmount(player)
      const winner = winnersByPlayerId.get(player.id)
      const isOutOfHand = state.phase === 'in_hand' && (
        player.status === 'folded' ||
        player.status === 'sitting_out' ||
        player.status === 'disconnected'
      )

      return {
        id: player.id,
        nickname: player.nickname,
        visualSeat: visualSeatByRelative.get(getVisualSeat(player.seatIndex, heroSeatIndex)) ?? 0,
        isHero: player.id === yourId,
        stack: player.stack,
        bet: player.bet,
        committed: player.totalInPot,
        status: player.status,
        isActing: state.actingPlayerId === player.id,
        isWinner: Boolean(winner),
        winnerHandDescription: winner?.handDescription,
        isOutOfHand,
        awayLabel: !player.isConnected || player.status === 'disconnected'
          ? 'Away'
          : player.isAway || (player.status === 'sitting_out' && player.stack > 0)
            ? 'Sitting out'
            : undefined,
        isDealer: player.isDealer,
        blindRole: getBlindRole(player),
        hasCards: player.hasCards,
        showCards: player.showCards,
        visibleCards: (player.holeCards ?? []).map((card, index) => (
          toThreeCard(card, `${player.id}-card-${index}`, true)
        )),
        accentColor: avatarProfile.accentColor,
        avatarColor: avatarProfile.skinColor,
        hairColor: avatarProfile.hairColor,
        avatarProfile,
        actionCue,
        actionKey: getPlayerAnimationKey(player, actionCue, state),
        actionAmount,
        wagerIntensity: getWagerIntensity(actionCue, actionAmount, state.bigBlind),
        lastAction: player.lastAction,
        lastActionId: player.lastActionId,
        statusAction: player.status === 'all_in'
          ? 'All-in'
          : state.phase === 'in_hand' && !player.hasActedThisRound
            ? undefined
            : player.lastAction,
        drinks: toThreePlayerDrinks(player.drinks, player.trip, {
          drinkCapable: player.drinkCapable,
          funMode: state.funModeEnabled,
        }),

        shotsWaiting: normalizeDrinkState(player.drinks).shotsWaiting,
        isPeeking: Boolean(player.isPeeking) && player.hasCards && !isOutOfHand,
        ...(player.stickyNote ? { stickyNote: { text: player.stickyNote.text, fromNickname: player.stickyNote.fromNickname } } : {}),
        ...(oddsView?.byPlayer.get(player.id) ? { odds: oddsView.byPlayer.get(player.id) } : {}),
      }
    })
    .sort((a, b) => a.visualSeat - b.visualSeat)

  const hero = players.find(player => player.id === yourId) ?? null
  const actingPlayer = players.find(player => player.id === state.actingPlayerId) ?? null
  const lastAction = heroPlayer?.lastAction ?? state.recentActions[0] ?? getPhaseActionLabel(state)
  const actionCue = hero?.actionCue ?? 'ready'
  const actionKey = hero?.actionKey ?? ''
  const allInAnnouncement = createAllInAnnouncement(players)

  return {
    roomCode: state.roomCode,
    phase: state.phase,
    handNumber: state.handNumber,
    players,
    hero,
    actingPlayerId: actingPlayer?.id ?? null,
    actingPlayerName: actingPlayer?.nickname ?? null,
    actingVisualSeat: actingPlayer?.visualSeat ?? null,
    isHeroTurn: state.actingPlayerId === yourId,
    // A hand run twice: only the shared cards here; the 3D room deals both runs itself
    // (runItTwice below), on the same clock as the 2D Run 1 / Run 2 panel.
    communityCards: getThreeBoardCards(state).map((card, index) => (
      state.runItTwice?.status !== 'accepted' && index >= state.communityCards.length
        ? { ...toThreeCard(card, `rabbit-${index}`, true), rabbit: true }
        : toThreeCard(card, `board-${index}`, true)
    )),
    heroCards: (heroPlayer?.holeCards ?? []).map((card, index) => toThreeCard(card, `hero-${index}`, true)),
    pot: state.totalPot,
    collectedPot: state.pots.reduce((sum, pot) => sum + pot.amount, 0),
    currentBet: state.currentBet,
    smallBlind: state.smallBlind,
    bigBlind: state.bigBlind,
    startingStack: state.startingStack,
    autoStartDelay: state.autoStartDelay,
    actionCue,
    actionKey,
    lastAction,
    allInAnnouncement,
    companion: state.companion ? { ...state.companion } : null,
    runItTwice: getThreeRunItTwice(state),
  }
}

function getThreeRunItTwice(state: TableState): ThreeRunItTwiceView | null {
  const rit = state.runItTwice
  if (rit?.status !== 'accepted' || rit.boards?.length !== 2) return null
  const shared = Math.max(0, Math.min(5, rit.sharedCardCount ?? 0))
  return {
    key: `${state.handNumber}:${rit.startedAt ?? state.showdownAt ?? 0}`,
    sharedCardCount: shared,
    boards: rit.boards.map((board, run) => {
      const cards = board.cards.slice(0, 5)
      const inBoard = (card: Card) => cards.some(item => item.rank === card.rank && item.suit === card.suit)
      return {
        cards: cards.map((card, index) => toThreeCard(card, `rit${run}-${index}`, true)),
        winnerIds: board.winners.map(winner => winner.playerId),
        winningCards: board.winners.flatMap(winner => (winner.winningCards ?? []).filter(inBoard).map(card => ({ rank: card.rank, suit: card.suit }))),
      }
    }),
    showdownAt: state.showdownAt ?? null,
    serverNow: state.serverNow,
  }
}

export function createThreeEmoteReactions(
  socialState: Pick<SocialSnapshot, 'active'>,
  playerIds: Iterable<string>,
  now = Date.now(),
  mapEmote: (emote: string) => string | undefined = emote => emote,
  nameOf: (playerId: string) => string | undefined = () => undefined
): ThreeEmoteReaction[] {
  const knownPlayerIds = new Set(playerIds)

  return socialState.active.reduce<ThreeEmoteReaction[]>((acc, entry) => {
    if (
      !entry.emote ||
      !entry.emoteExpiresAt ||
      entry.emoteExpiresAt <= now
    ) {
      return acc
    }

    // Lands on a seat; the sender may be seated or on the rail.
    const targetId = entry.targetPlayerId?.trim() || entry.playerId
    const senderSeated = knownPlayerIds.has(entry.playerId)
    if (!knownPlayerIds.has(targetId) || (!senderSeated && targetId === entry.playerId)) {
      return acc
    }

    const emote = mapEmote(entry.emote)
    if (!emote) {
      return acc
    }

    acc.push({
      id: `${entry.playerId}:${targetId}:${emote}:${entry.emoteExpiresAt}`,
      senderId: entry.playerId,
      targetId,
      emote,
      expiresAt: entry.emoteExpiresAt,
      targeted: targetId !== entry.playerId,
      ...(!senderSeated && nameOf(entry.playerId) ? { senderName: nameOf(entry.playerId) } : {}),
    })

    return acc
  }, [])
}

export function createThreeChatMessages(
  socialState: Pick<SocialSnapshot, 'active'>,
  playerIds: Iterable<string>,
  now = Date.now()
): ThreeChatMessage[] {
  const knownPlayerIds = new Set(playerIds)

  return socialState.active.reduce<ThreeChatMessage[]>((acc, entry) => {
    if (
      !entry.message ||
      !entry.messageExpiresAt ||
      entry.messageExpiresAt <= now
    ) {
      return acc
    }

    // A spectator's message shows only when aimed at someone in a seat.
    const targetId = entry.messageTargetPlayerId?.trim() || entry.playerId
    if (!knownPlayerIds.has(targetId) || (!knownPlayerIds.has(entry.playerId) && targetId === entry.playerId)) {
      return acc
    }

    acc.push({
      id: `${entry.playerId}:${targetId}:${entry.messageExpiresAt}`,
      senderId: entry.playerId,
      targetId,
      message: entry.message,
      expiresAt: entry.messageExpiresAt,
      targeted: targetId !== entry.playerId,
    })

    return acc
  }, [])
}

/** The look the server drew (lib/tableLook). A look without an outfit is an old saved pick: ignored. */
function getDrawnLook(player: Pick<SeatPlayer, 'avatar'>) {
  return player.avatar?.outfit === undefined ? undefined : player.avatar
}

function createAvatarProfile(player: SeatPlayer, person?: RocketboxAvatarModelId): ThreeAvatarProfile {
  const seed = hashPlayerIdentity(`${player.id}:${player.nickname}`)
  const shirt = pickSeeded(AVATAR_SHIRT_COLORS, seed + 11)
  const drawn = getDrawnLook(player)
  const legacyAccessory = pickSeeded(AVATAR_ACCESSORIES, seed + 31)

  return {
    modelKey: drawn?.modelKey ?? pickSeeded(REALISTIC_AVATAR_MODEL_KEYS, seed + 43),
    realisticPerson: person ?? rocketboxPersonForSeat(player.seatIndex),
    accentColor: pickSeeded(AVATAR_ACCENT_COLORS, seed),
    skinColor: pickSeeded(AVATAR_SKIN_COLORS, seed + 3),
    hairColor: pickSeeded(AVATAR_HAIR_COLORS, seed + 5),
    shirtColor: shirt[0],
    sleeveColor: shirt[1],
    lapelColor: pickSeeded(AVATAR_ACCENT_COLORS, seed + 19),
    chairColor: pickSeeded(AVATAR_CHAIR_COLORS, seed + 23),
    chairTrimColor: pickSeeded(AVATAR_CHAIR_TRIM_COLORS, seed + 29),
    hairStyle: pickSeeded(AVATAR_HAIR_STYLES, seed + 7),
    build: pickSeeded(AVATAR_BUILDS, seed + 13),
    faceStyle: pickSeeded(AVATAR_FACE_STYLES, seed + 17),
    accessory: legacyAccessory,
    faceShape: pickSeeded(AVATAR_FACE_SHAPES, seed + 37),
    browWeight: pickSeeded(AVATAR_BROW_WEIGHTS, seed + 41),
    hat: drawn?.hat ?? pickSeeded(AUTO_AVATAR_HATS, seed + 47),
    glasses: drawn?.glasses ?? (
      legacyAccessory === 'glasses'
        ? 'round'
        : pickSeeded(AUTO_AVATAR_GLASSES, seed + 53)
    ),
    jacket: drawn?.jacket ?? pickSeeded(AUTO_AVATAR_JACKETS, seed + 59),
    jacketColor: drawn?.jacketColor ?? pickSeeded(AUTO_AVATAR_JACKET_COLORS, seed + 61),
    idleTell: drawn?.idleTell ?? pickSeeded(AUTO_AVATAR_IDLE_TELLS, seed + 67),
    celebration: drawn?.celebration ?? pickSeeded(AUTO_AVATAR_CELEBRATIONS, seed + 71),
    outfit: drawn?.outfit,
  }
}

function getActionAmount(player: SeatPlayer): number {
  const amountMatch = player.lastAction?.match(/\$([0-9][0-9,]*)/)
  const parsedAmount = amountMatch?.[1]
    ? Number(amountMatch[1].replaceAll(',', ''))
    : Number.NaN

  if (Number.isFinite(parsedAmount) && parsedAmount >= 0) {
    return parsedAmount
  }

  return Math.max(0, player.bet)
}

function getWagerIntensity(
  cue: ThreeActionCue,
  amount: number,
  bigBlind: number
): number {
  if (cue === 'all_in') return 1
  if (cue !== 'call' && cue !== 'bet' && cue !== 'raise') return 0

  const blind = Math.max(1, bigBlind)
  const blindRatio = Math.max(0, amount) / blind
  return Math.max(0.12, Math.min(1, Math.log2(blindRatio + 1) / 3.5))
}

function pickSeeded<T>(values: readonly T[], seed: number): T {
  return values[Math.abs(seed) % values.length]!
}

function hashPlayerIdentity(value: string): number {
  let hash = 2166136261

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }

  return hash >>> 0
}

function getPlayerAnimationKey(
  player: SeatPlayer,
  actionCue: ThreeActionCue,
  state: TableState
) {
  if (!player.lastAction || actionCue === 'ready') {
    return ''
  }

  if (player.lastActionId) {
    return `${player.id}:${player.lastActionId}`
  }

  if (!player.hasActedThisRound && player.status !== 'folded' && player.status !== 'all_in') {
    return ''
  }

  return `${player.id}:legacy:${state.handNumber}:${state.round ?? 'none'}:${player.lastAction}:${player.bet}:${player.status}`
}

function createAllInAnnouncement(players: ThreePlayerView[]): ThreeAllInAnnouncement | null {
  const latestPlayer = players.reduce<ThreePlayerView | null>((latest, player) => {
    if (player.actionCue !== 'all_in' || !player.actionKey) {
      return latest
    }

    if (!latest) {
      return player
    }

    return getActionOrderScore(player) >= getActionOrderScore(latest) ? player : latest
  }, null)

  if (!latestPlayer) {
    return null
  }

  return {
    actionKey: latestPlayer.actionKey,
    playerId: latestPlayer.id,
    nickname: latestPlayer.nickname,
    visualSeat: latestPlayer.visualSeat,
    amountLabel: getAllInAmountLabel(latestPlayer),
    isHero: latestPlayer.isHero,
  }
}

function getActionOrderScore(player: ThreePlayerView): number {
  const source = player.lastActionId || player.actionKey
  const numericParts = source.match(/\d+/g)

  if (!numericParts?.length) {
    return 0
  }

  return numericParts
    .slice(-3)
    .reduce((score, part) => score * 1000 + Number(part), 0)
}

function getAllInAmountLabel(player: ThreePlayerView): string | null {
  const amountMatch = player.lastAction?.match(/\$([0-9][0-9,]*)/)

  if (amountMatch?.[1]) {
    return `$${amountMatch[1]}`
  }

  if (player.bet > 0) {
    return `$${player.bet.toLocaleString()}`
  }

  return null
}

function getBlindRole(player: SeatPlayer): ThreeBlindRole {
  if (player.isBB) {
    return 'big'
  }

  if (player.isSB) {
    return 'small'
  }

  return null
}

function getVisualSeat(playerSeatIndex: number, heroSeatIndex: number): number {
  return (playerSeatIndex - heroSeatIndex + 8) % 8
}

/**
 * Spreads however many opponents there are evenly around the horseshoe
 * (heads-up sits straight across), keeping clockwise table order.
 */
const SPREAD_SEATS: Record<number, number[]> = {
  1: [4],
  2: [3, 5],
  3: [2, 4, 6],
  4: [1, 3, 5, 7],
  5: [1, 2, 4, 6, 7],
  6: [1, 2, 3, 5, 6, 7],
  7: [1, 2, 3, 4, 5, 6, 7],
}

export function spreadVisualSeats(relativeSeats: number[]): Map<number, number> {
  const opponents = [...new Set(relativeSeats.filter(seat => seat !== 0))].sort((a, b) => a - b)
  const slots = SPREAD_SEATS[opponents.length] ?? opponents
  const mapping = new Map<number, number>([[0, 0]])
  opponents.forEach((seat, index) => mapping.set(seat, slots[index] ?? seat))
  return mapping
}

/**
 * The cards the physical 3D board shows: the played board, then (after a hand
 * that ended by a fold) the rabbit cards in the free spots. Rabbit cards are
 * never part of anyone's hand.
 */
export function getThreeBoardCards(
  state: Pick<TableState, 'communityCards' | 'runItTwice'> & Partial<Pick<TableState, 'phase' | 'round' | 'rabbitCards'>>
): Card[] {
  // A hand run twice keeps only the shared cards on the main board (the runs are dealt by the room).
  if (state.runItTwice?.status === 'accepted') return state.communityCards.slice(0, Math.max(0, Math.min(5, state.runItTwice.sharedCardCount ?? 0)))
  return [...state.communityCards, ...getShownRabbitCards(state)].slice(0, 5)
}

function toThreeCard(card: Card, prefix: string, visible: boolean): ThreeCardView {
  return {
    id: `${prefix}-${card.rank}-${card.suit}`,
    rank: card.rank,
    suit: card.suit,
    visible,
  }
}

function getActionCue(lastAction: string): ThreeActionCue {
  const normalized = lastAction.toLowerCase()

  if (normalized.includes('fold')) {
    return 'fold'
  }

  if (normalized.includes('check')) {
    return 'check'
  }

  if (normalized.includes('all-in') || normalized.includes('all in')) {
    return 'all_in'
  }

  if (normalized.includes('call')) {
    return 'call'
  }

  if (normalized.includes('raise')) {
    return 'raise'
  }

  if (normalized.includes('bet')) {
    return 'bet'
  }

  return 'ready'
}

function getPhaseActionLabel(state: TableState): string {
  if (state.phase === 'in_hand') {
    return 'Hand live'
  }

  if (state.phase === 'between_hands') {
    return 'Between hands'
  }

  return 'Waiting for players'
}
