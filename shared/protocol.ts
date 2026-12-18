import type { TableState } from '../lib/poker/types'
import type { ShowCardsMode } from '../lib/poker/types'
import {
  normalizeEmail,
  normalizePlayerAvatarCustomization,
  normalizeVenmoUsername,
  validatePlayerProfile,
  type PlayerAvatarCustomization,
} from '../lib/profile'
import { isBlindScheduleId, type BlindScheduleId } from '../lib/poker/blindSchedule'
import { DRINK_EVENT_KINDS, EMPTY_DRINK_STATE, type DrinkEvent, type DrinkKind, type PlayerDrinkState } from '../lib/drinks'
import { isValidPrankEvent, type PrankEvent } from '../lib/pranks'
import {
  isValidMushroomEvent,
  isValidPrivateMushroomState,
  type MushroomEvent,
  type PrivateMushroomState,
} from '../lib/mushroom'

import {
  normalizeGifDimension,
  parseGifEvent,
  type GifEvent,
} from '../lib/tableGifs'

export type { GifEvent } from '../lib/tableGifs'
export type { DrinkEvent, DrinkKind } from '../lib/drinks'
export type { PrankEvent } from '../lib/pranks'
export type { MushroomEvent, PrivateMushroomState } from '../lib/mushroom'

/** Development-only table tricks for capturing effects (ignored by production servers). */
export type DevFunAction = 'mushroom' | 'trip' | 'blackout' | 'hangover' | 'sober'
export const DEV_FUN_ACTIONS: readonly DevFunAction[] = ['mushroom', 'trip', 'blackout', 'hangover', 'sober']

export interface TableChatEntry {
  id: string
  playerId: string
  nickname: string
  message: string
  createdAt: number
  targetPlayerId?: string
}

export interface PlayerSocialState {
  playerId: string
  message?: string
  messageExpiresAt?: number
  messageTargetPlayerId?: string
  emote?: string
  emoteExpiresAt?: number
  targetPlayerId?: string
}

export interface SocialSnapshot {
  active: PlayerSocialState[]
  chatLog: TableChatEntry[]
}

// Client -> Server messages
export type C2SMessage =
  | {
    type: 'join_room'
    nickname: string
    /** Legacy profile fields accepted for older clients, but no longer collected. */
    email?: string
    venmoUsername?: string
    avatar?: PlayerAvatarCustomization
    reconnectToken?: string
    /** What this client understands (see SNAPSHOT_KEPT_CAPABILITY). Older clients send none. */
    caps?: string[]
  }
  | { type: 'update_avatar'; avatar: PlayerAvatarCustomization }
  | { type: 'seat_me'; seatIndex?: number }
  | { type: 'start_game' }
  | { type: 'add_bots'; count: number }
  | { type: 'set_auto_start'; enabled: boolean }
  | { type: 'rabbit_hunt' }
  | { type: 'run_it_twice_vote'; vote: 'yes' | 'no' }
  /**
   * Heads-up split pot: agree true offers (or accepts the other player's
   * offer), false withdraws or turns it down. `key` is the state.splitPot.key
   * the player saw; the server ignores the tap if the hand has moved on.
   */
  | { type: 'split_pot'; agree: boolean; key: string }
  | { type: 'player_action'; action: 'fold' | 'check' | 'call' | 'raise' | 'all_in'; amount?: number }
  | {
    type: 'update_table_settings'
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
    /** Blind schedule id (lib/poker/blindSchedule); applies immediately. */
    blindSchedule?: BlindScheduleId
    /** Self-serve rebuys on/off (applies immediately). */
    allowRebuys?: boolean
    /** Rebuys each player may take tonight; 0 = unlimited. */
    maxRebuys?: number
    /** Dollars per chip for the settle-up. */
    chipValue?: number
  }
  /**
   * Leave for good. `startNewGame` also wipes the table for everyone first
   * ("Leave and start a new game"). The last person to leave always gets a
   * fresh table, so nobody rejoins an old game.
   */
  | { type: 'leave_room'; startNewGame?: boolean }
  /**
   * Start a new game: any seated player (or the host). Wipes the table back to
   * a fresh one. Mid-hand it needs `confirmMidHand` (the hand is abandoned).
   * `fromLobby`: the landing page "Start new game" choice, open to anyone who
   * joined (the client asks first when other people are here).
   */
  | { type: 'reset_table'; confirmMidHand?: boolean; fromLobby?: boolean }
  /** Buy back in for one full buy-in (the table's starting stack). `amount` is ignored. */
  | { type: 'rebuy'; amount?: number }
  /** Host: show everyone the end-of-night settle-up card. */
  | { type: 'settle_up' }
  /** Set (or clear, with '') the Venmo handle shown on the settle-up. */
  | { type: 'set_venmo'; venmoUsername: string }
  | { type: 'remove_player'; targetId: string }
  | { type: 'adjust_player_stack'; targetId: string; amount: number }
  | { type: 'set_player_spectator'; targetId: string; spectator: boolean }
  | { type: 'set_show_cards'; mode: ShowCardsMode }
  | { type: 'request_card_reveal'; targetId: string }
  | { type: 'respond_card_reveal'; requesterId: string; allow: boolean }
  | { type: 'table_chat'; message: string; targetId?: string }
  | { type: 'table_emote'; emote: string; targetId?: string }
  /** Pop a GIF above your own seat (GIPHY / Tenor media links only; see lib/tableGifs). */
  | { type: 'table_gif'; url: string; width?: number; height?: number }
  | { type: 'order_drink'; kind: DrinkKind }
  /** Buy another seated player a shot (+3 drunk levels). */
  | { type: 'buy_shot'; targetId: string }
  | { type: 'take_shot' }
  /** Flick a (cosmetic) chip at another seated player's head. */
  | { type: 'flick_chip'; targetId: string }
  /** Throw a (cosmetic) punch at another seated player. */
  | { type: 'punch_player'; targetId: string }
  /** This client can (desktop 3D) or cannot (phone / 2D layout) order drinks. */
  | { type: 'set_drink_capable'; capable: boolean }
  /** Secretly slip your mushroom into another seated player's next water. */
  | { type: 'spike_water'; targetId: string }
  /** Stick a short word (max 10 characters) on a seated player's forehead for the rest of the hand. */
  | { type: 'sticky_note'; targetId: string; text: string }
  /** Dev builds only (localhost server): force a fun effect on the sender or a target. */
  | { type: 'dev_fun'; action: DevFunAction; targetId?: string }
  | { type: 'companion_mute' }
  /** The sender is privately looking at (squeezing) their own hole cards. */
  | { type: 'peek_cards'; peeking: boolean }
  /** Sit out of upcoming hands (false = I'm back). */
  | { type: 'set_sitting_out'; sittingOut: boolean }
  /** Liveness check from a quiet socket; answered with 'pong'. Not player activity. */
  | { type: 'ping' }

/**
 * Snapshot fields that are the same for every viewer and change only a few
 * times a hand. A socket that announced SNAPSHOT_KEPT_CAPABILITY is not sent
 * them again while they are unchanged. Never add a per-viewer field here
 * (players, hole cards, odds, winners, reveal requests): those must always be
 * rebuilt for the viewer, so a stale copy can never show a card.
 */
export const KEPT_SNAPSHOT_KEYS = ['handHistory', 'ledger', 'leaderboard', 'lobbyPlayers'] as const
export type KeptSnapshotKey = typeof KEPT_SNAPSHOT_KEYS[number]
const KEPT_SNAPSHOT_KEY_SET: ReadonlySet<string> = new Set(KEPT_SNAPSHOT_KEYS)
/** join_room cap: "send me kept snapshots, I merge them" (mergeRoomSnapshot). */
export const SNAPSHOT_KEPT_CAPABILITY = 'snapshot-kept-v1'
const KNOWN_CLIENT_CAPS: ReadonlySet<string> = new Set([SNAPSHOT_KEPT_CAPABILITY])

/**
 * Rebuilds the full table from a kept snapshot: each kept field reuses the
 * previous value (same object, so memoized UI does not re-render). Only
 * allowlisted keys are ever filled in; a snapshot without a kept list is used
 * as is (a full snapshot, or an older server).
 */
export function mergeRoomSnapshot(
  previous: TableState | null,
  state: TableState,
  kept: readonly string[] | undefined
): TableState {
  const players = expandPlayerDrinks(state.players)
  if (!kept?.length) return players === state.players ? state : { ...state, players }
  const merged = { ...state, players } as TableState & Record<string, unknown>
  for (const key of kept) {
    if (!KEPT_SNAPSHOT_KEY_SET.has(key) || key in state) continue
    const value = previous ? (previous as unknown as Record<string, unknown>)[key] : undefined
    if (value !== undefined) merged[key] = value
  }
  // Should not happen (a socket's first snapshot is always full), but the
  // table must still render: lobbyPlayers is the one required field.
  if (!Array.isArray(merged.lobbyPlayers)) merged.lobbyPlayers = []
  return merged
}

/**
 * Kept-snapshot sockets get each player's drink state without the fields that
 * still hold their empty default (most of it, for most players, all night).
 * expandPlayerDrinks puts them back; on a full snapshot it changes nothing.
 */
export function compactPlayerDrinks<T extends { drinks?: PlayerDrinkState }>(players: T[]): T[] {
  return players.map(player => {
    if (!player.drinks) return player
    const drinks: Partial<PlayerDrinkState> = {}
    for (const [key, value] of Object.entries(player.drinks) as Array<[keyof PlayerDrinkState, unknown]>) {
      if (key in EMPTY_DRINK_STATE && EMPTY_DRINK_STATE[key] === value) continue
      ;(drinks as Record<string, unknown>)[key] = value
    }
    return { ...player, drinks: drinks as PlayerDrinkState }
  })
}

function expandPlayerDrinks<T extends { drinks?: PlayerDrinkState }>(players: T[]): T[] {
  if (!Array.isArray(players)) return players
  let changed = false
  const next = players.map(player => {
    if (!player?.drinks || typeof player.drinks !== 'object') return player
    const missing = Object.keys(EMPTY_DRINK_STATE).some(key => !(key in player.drinks!))
    if (!missing) return player
    changed = true
    return { ...player, drinks: { ...EMPTY_DRINK_STATE, ...player.drinks } }
  })
  return changed ? next : players
}

// Server -> Client messages
export type S2CMessage =
  | {
    type: 'room_snapshot'
    state: TableState
    /**
     * Table-wide fields left out because this socket already has them
     * unchanged: reuse the previous snapshot's value. Absent = a full snapshot.
     */
    kept?: KeptSnapshotKey[]
  }
  | { type: 'social_snapshot'; social: SocialSnapshot }
  | {
    type: 'private_session'
    yourId: string
    reconnectToken: string
    isHost: boolean
    /** Only ever present for the mushroom's holder or spiker. */
    mushroom?: PrivateMushroomState
  }
  | { type: 'action_result'; success: true; message?: string }
  | { type: 'pong' }
  | { type: 'action_failed'; message: string }
  | { type: 'error'; message: string }
  | { type: 'drink_event'; event: DrinkEvent }
  | { type: 'prank_event'; event: PrankEvent }
  /** A seated player popped a GIF above their seat (validated media URL only). */
  | { type: 'gif_event'; event: GifEvent }
  /** Mushroom news: private (found / spiked / lost) or table-wide (trip started / ended). */
  | { type: 'mushroom_event'; event: MushroomEvent }
  /** This connection no longer speaks for a player (kicked, opened elsewhere, name in use). */
  | { type: 'session_ended'; reason: SessionEndedReason; message: string }
  /** Table-wide heads-up, e.g. a new host. */
  | { type: 'notice'; kind: NoticeKind; message: string; playerId?: string }

export type SessionEndedReason = 'kicked' | 'replaced' | 'name_taken'
/** host_changed: a new host. ledger: someone rebought / the host moved chips. */
export type NoticeKind = 'host_changed' | 'ledger' | 'sticky_note'

export const MAX_CHAT_LENGTH = 140
const ALLOWED_CHAT_MESSAGE_RE = /\s+/g
const FORBIDDEN_CONTROL_RE = /[\u0000-\u001f\u007f\u0080-\u009f]/g
const EMOJI_ONLY_RE = /^(?:\p{Emoji}|\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Component}|\u200d|\ufe0f|\s)+$/u

export function sanitizeText(raw: string, maxLength = MAX_CHAT_LENGTH): string {
  return raw
    .replace(FORBIDDEN_CONTROL_RE, '')
    .replace(ALLOWED_CHAT_MESSAGE_RE, ' ')
    .trim()
    .slice(0, maxLength)
}

export function sanitizeEmote(raw: string, maxLength = 16): string {
  const value = raw
    .replace(FORBIDDEN_CONTROL_RE, '')
    .trim()
    .slice(0, maxLength)

  return value && EMOJI_ONLY_RE.test(value) ? value : ''
}

export function isAllowedEmote(value: unknown): value is string {
  return typeof value === 'string' && sanitizeEmote(value, 16).length > 0
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseShowCardsMode(raw: unknown): ShowCardsMode | null {
  if (typeof raw === 'string') {
    return raw === 'none' || raw === 'left' || raw === 'right' || raw === 'both'
      ? raw
      : null
  }

  if (typeof raw === 'boolean') {
    return raw ? 'both' : 'none'
  }

  return null
}

// Helper to parse incoming C2S messages safely
export function parseC2S(raw: string): C2SMessage | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!isObject(parsed) || typeof parsed.type !== 'string') {
      return null
    }

    const type = parsed.type

    switch (type) {
      case 'join_room': {
        const nickname = typeof parsed.nickname === 'string' ? parsed.nickname : ''
        const email = typeof parsed.email === 'string' ? normalizeEmail(parsed.email) : ''
        const venmoUsername =
          typeof parsed.venmoUsername === 'string' ? normalizeVenmoUsername(parsed.venmoUsername) : ''
        const reconnectToken =
          parsed.reconnectToken === undefined || typeof parsed.reconnectToken === 'string'
            ? parsed.reconnectToken
            : undefined
        const avatar = parsed.avatar === undefined
          ? undefined
          : normalizePlayerAvatarCustomization(parsed.avatar)
        const caps = Array.isArray(parsed.caps)
          ? parsed.caps.filter((cap): cap is string => KNOWN_CLIENT_CAPS.has(cap as string))
          : []
        const profile = validatePlayerProfile({ nickname, email, venmoUsername, avatar })
        return profile.ok
          ? {
            type,
            nickname,
            email: profile.profile.email,
            venmoUsername: profile.profile.venmoUsername,
            ...(profile.profile.avatar ? { avatar: profile.profile.avatar } : {}),
            reconnectToken,
            ...(caps.length ? { caps } : {}),
          }
          : null
      }

      case 'update_avatar':
        return isObject(parsed.avatar)
          ? { type, avatar: normalizePlayerAvatarCustomization(parsed.avatar) }
          : null

      case 'seat_me': {
        if (parsed.seatIndex === undefined) {
          return { type }
        }
        const seatIndex = Number(parsed.seatIndex)
        return Number.isInteger(seatIndex) ? { type, seatIndex } : null
      }

      case 'start_game':
        return { type }

      case 'add_bots': {
        const count = Number(parsed.count)
        return Number.isInteger(count) ? { type, count } : null
      }

      case 'set_auto_start': {
        return typeof parsed.enabled === 'boolean' ? { type, enabled: parsed.enabled } : null
      }

      case 'rabbit_hunt':
        return { type }

      case 'run_it_twice_vote': {
        const vote = parsed.vote
        return vote === 'yes' || vote === 'no' ? { type, vote } : null
      }

      case 'split_pot': {
        const { agree, key } = parsed
        return typeof agree === 'boolean' && typeof key === 'string' && key.length > 0 && key.length <= 400
          ? { type, agree, key }
          : null
      }

      case 'player_action': {
        const action = parsed.action
        if (
          action !== 'fold' &&
          action !== 'check' &&
          action !== 'call' &&
          action !== 'raise' &&
          action !== 'all_in'
        ) {
          return null
        }

        if (action === 'raise' && parsed.amount !== undefined) {
          const amount = Number(parsed.amount)
          return Number.isFinite(amount) ? { type, action, amount } : null
        }

        return { type, action }
      }

      case 'update_table_settings': {
        const next: Extract<C2SMessage, { type: 'update_table_settings' }> = { type }
        if (typeof parsed.smallBlind === 'number') {
          next.smallBlind = Math.max(0, Math.floor(parsed.smallBlind))
        }
        if (typeof parsed.bigBlind === 'number') {
          next.bigBlind = Math.max(0, Math.floor(parsed.bigBlind))
        }
        if (typeof parsed.startingStack === 'number') {
          next.startingStack = Math.max(0, Math.floor(parsed.startingStack))
        }
        if (typeof parsed.actionTimerDuration === 'number') {
          next.actionTimerDuration = Math.max(1000, Math.floor(parsed.actionTimerDuration))
        }
        if (typeof parsed.autoStartDelay === 'number') {
          next.autoStartDelay = Math.max(1000, Math.floor(parsed.autoStartDelay))
        }
        if (typeof parsed.rabbitHuntingEnabled === 'boolean') {
          next.rabbitHuntingEnabled = parsed.rabbitHuntingEnabled
        }
        if (typeof parsed.sevenTwoRuleEnabled === 'boolean') {
          next.sevenTwoRuleEnabled = parsed.sevenTwoRuleEnabled
        }
        if (typeof parsed.sevenTwoBountyPercent === 'number') {
          next.sevenTwoBountyPercent = Math.max(0, Number(parsed.sevenTwoBountyPercent))
        }
        if (parsed.sevenTwoBountyMode === 'small_blind' || parsed.sevenTwoBountyMode === 'percent') {
          next.sevenTwoBountyMode = parsed.sevenTwoBountyMode
        }
        if (typeof parsed.funModeEnabled === 'boolean') {
          next.funModeEnabled = parsed.funModeEnabled
        }
        if (isBlindScheduleId(parsed.blindSchedule)) {
          next.blindSchedule = parsed.blindSchedule
        }
        if (typeof parsed.allowRebuys === 'boolean') {
          next.allowRebuys = parsed.allowRebuys
        }
        if (typeof parsed.maxRebuys === 'number' && Number.isFinite(parsed.maxRebuys)) {
          next.maxRebuys = Math.max(0, Math.floor(parsed.maxRebuys))
        }
        if (typeof parsed.chipValue === 'number' && Number.isFinite(parsed.chipValue)) {
          next.chipValue = parsed.chipValue
        }
        return next
      }

      case 'leave_room':
        return parsed.startNewGame === true ? { type, startNewGame: true } : { type }

      case 'reset_table': {
        const reset: { type: 'reset_table'; confirmMidHand?: boolean; fromLobby?: boolean } = { type }
        if (parsed.confirmMidHand === true) reset.confirmMidHand = true
        if (parsed.fromLobby === true) reset.fromLobby = true
        return reset
      }

      case 'rebuy':
        return { type }

      case 'settle_up':
        return { type }

      case 'set_venmo': {
        if (typeof parsed.venmoUsername !== 'string') return null
        const venmoUsername = normalizeVenmoUsername(parsed.venmoUsername)
        return !venmoUsername || /^@[A-Za-z0-9_-]{2,30}$/.test(venmoUsername)
          ? { type, venmoUsername }
          : null
      }

      case 'remove_player': {
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId : ''
        return targetId ? { type, targetId } : null
      }

      case 'adjust_player_stack': {
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId : ''
        const amount = Number(parsed.amount)
        return targetId && Number.isFinite(amount) ? { type, targetId, amount } : null
      }

      case 'set_player_spectator': {
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId : ''
        return targetId && typeof parsed.spectator === 'boolean'
          ? { type, targetId, spectator: parsed.spectator }
          : null
      }

      case 'set_show_cards': {
        const mode = parseShowCardsMode(parsed.mode ?? parsed.show)
        return mode ? { type, mode } : null
      }

      case 'request_card_reveal': {
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId.trim() : ''
        return targetId ? { type, targetId } : null
      }

      case 'respond_card_reveal': {
        const requesterId = typeof parsed.requesterId === 'string' ? parsed.requesterId.trim() : ''
        return requesterId && typeof parsed.allow === 'boolean'
          ? { type, requesterId, allow: parsed.allow }
          : null
      }

      case 'table_chat': {
        const message = typeof parsed.message === 'string' ? sanitizeText(parsed.message) : ''
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId.trim() : undefined
        return message ? { type, message, targetId } : null
      }

      case 'table_emote': {
        const emote = typeof parsed.emote === 'string' ? sanitizeEmote(parsed.emote, 16) : ''
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId.trim() : undefined
        return emote ? { type, emote, targetId } : null
      }

      case 'table_gif': {
        // Shape-check only: the room validates the link and rejects with a friendly message.
        const url = typeof parsed.url === 'string' && parsed.url.length <= 2_048 ? parsed.url : null
        if (url === null) return null
        const width = normalizeGifDimension(parsed.width)
        const height = normalizeGifDimension(parsed.height)
        return { type, url, ...(width ? { width } : {}), ...(height ? { height } : {}) }
      }

      case 'order_drink': {
        const kind = parsed.kind
        return kind === 'beer' || kind === 'water' ? { type, kind } : null
      }

      case 'take_shot':
        return { type }

      case 'buy_shot':
      case 'flick_chip':
      case 'punch_player': {
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId.trim() : ''
        return targetId && targetId.length <= 64 ? { type, targetId } : null
      }

      case 'set_drink_capable':
        return typeof parsed.capable === 'boolean' ? { type, capable: parsed.capable } : null

      case 'spike_water': {
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId.trim() : ''
        return targetId && targetId.length <= 64 ? { type, targetId } : null
      }

      case 'sticky_note': {
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId.trim() : ''
        // Only shape-check here: the room sanitizes and rejects with a friendly message.
        const text = typeof parsed.text === 'string' && parsed.text.length <= 200 ? parsed.text : null
        return targetId && targetId.length <= 64 && text !== null ? { type, targetId, text } : null
      }

      case 'dev_fun': {
        const action = parsed.action
        const targetId = typeof parsed.targetId === 'string' ? parsed.targetId.trim().slice(0, 64) : undefined
        return typeof action === 'string' && (DEV_FUN_ACTIONS as readonly string[]).includes(action)
          ? { type, action: action as DevFunAction, ...(targetId ? { targetId } : {}) }
          : null
      }

      case 'companion_mute':
        return { type }

      case 'peek_cards':
        return typeof parsed.peeking === 'boolean' ? { type, peeking: parsed.peeking } : null

      case 'set_sitting_out':
        return typeof parsed.sittingOut === 'boolean' ? { type, sittingOut: parsed.sittingOut } : null

      case 'ping':
        return { type }

      default:
        return null
    }
  } catch {
    return null
  }
}

// Helper to parse outgoing S2C messages safely
export function parseS2C(raw: string): S2CMessage | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!isObject(parsed) || typeof parsed.type !== 'string') {
      return null
    }

    const type = parsed.type
    switch (type) {
      case 'room_snapshot': {
        if (!isObject(parsed.state)) return null
        const kept = Array.isArray(parsed.kept)
          ? parsed.kept.filter((key): key is KeptSnapshotKey => KEPT_SNAPSHOT_KEY_SET.has(key as string))
          : []
        return { type, state: parsed.state as unknown as TableState, ...(kept.length ? { kept } : {}) }
      }

      case 'social_snapshot':
        return isValidSocialSnapshot(parsed.social as unknown)
          ? { type, social: parsed.social as unknown as SocialSnapshot }
          : null

      case 'private_session': {
        const yourId = typeof parsed.yourId === 'string' ? parsed.yourId : ''
        const reconnectToken = typeof parsed.reconnectToken === 'string' ? parsed.reconnectToken : ''
        const isHost = typeof parsed.isHost === 'boolean' ? parsed.isHost : false
        const mushroom = isValidPrivateMushroomState(parsed.mushroom) ? parsed.mushroom : undefined
        return yourId && reconnectToken
          ? { type, yourId, reconnectToken, isHost, ...(mushroom ? { mushroom } : {}) }
          : null
      }

      case 'pong':
        return { type }

      case 'action_result': {
        if (typeof parsed.success !== 'boolean' || parsed.success !== true) {
          return null
        }
        const message = typeof parsed.message === 'string' ? parsed.message : undefined
        return { type, success: true, message }
      }

      case 'action_failed': {
        const message = typeof parsed.message === 'string' ? parsed.message : ''
        return message ? { type, message } : null
      }

      case 'error': {
        const message = typeof parsed.message === 'string' ? parsed.message : ''
        return message ? { type, message } : null
      }

      case 'drink_event':
        return isValidDrinkEvent(parsed.event)
          ? { type, event: { ...parsed.event, nickname: sanitizeText(parsed.event.nickname, 40) } }
          : null

      case 'prank_event':
        return isValidPrankEvent(parsed.event)
          ? {
            type,
            event: {
              ...parsed.event,
              fromNickname: sanitizeText(parsed.event.fromNickname, 40),
              targetNickname: sanitizeText(parsed.event.targetNickname, 40),
            },
          }
          : null

      case 'gif_event': {
        const event = parseGifEvent(parsed.event)
        return event ? { type, event } : null
      }

      case 'mushroom_event':
        return isValidMushroomEvent(parsed.event)
          ? {
            type,
            event: {
              ...parsed.event,
              ...(parsed.event.spikerNickname !== undefined ? { spikerNickname: sanitizeText(parsed.event.spikerNickname, 40) } : {}),
              ...(parsed.event.victimNickname !== undefined ? { victimNickname: sanitizeText(parsed.event.victimNickname, 40) } : {}),
            },
          }
          : null

      case 'session_ended': {
        const reason = parsed.reason
        const message = typeof parsed.message === 'string' ? sanitizeText(parsed.message, 240) : ''
        return (reason === 'kicked' || reason === 'replaced' || reason === 'name_taken')
          ? { type, reason, message }
          : null
      }

      case 'notice': {
        const message = typeof parsed.message === 'string' ? sanitizeText(parsed.message, 160) : ''
        const playerId = typeof parsed.playerId === 'string' ? parsed.playerId : undefined
        return (parsed.kind === 'host_changed' || parsed.kind === 'ledger' || parsed.kind === 'sticky_note') && message
          ? { type, kind: parsed.kind, message, ...(playerId ? { playerId } : {}) }
          : null
      }

      default:
        return null
    }
  } catch {
    return null
  }
}

export function isValidDrinkEvent(raw: unknown): raw is DrinkEvent {
  if (!isObject(raw)) {
    return false
  }

  const event = raw as Partial<DrinkEvent>
  return (
    typeof event.id === 'string' && event.id.length > 0 &&
    typeof event.playerId === 'string' && event.playerId.trim().length > 0 &&
    typeof event.nickname === 'string' &&
    typeof event.kind === 'string' && (DRINK_EVENT_KINDS as readonly string[]).includes(event.kind) &&
    typeof event.level === 'number' && Number.isInteger(event.level) && event.level >= 0 && event.level <= 10 &&
    typeof event.beers === 'number' && Number.isInteger(event.beers) && event.beers >= 0 &&
    typeof event.at === 'number' && Number.isFinite(event.at)
  )
}

function isValidSocialSnapshot(raw: unknown): raw is SocialSnapshot {
  if (!isObject(raw)) {
    return false
  }

  const snapshot = raw as unknown as SocialSnapshot
  if (!Array.isArray(snapshot.active) || !Array.isArray(snapshot.chatLog)) {
    return false
  }

  return snapshot.active.every((entry): entry is PlayerSocialState => {
    if (!entry || typeof entry !== 'object') {
      return false
    }

    if (typeof entry.playerId !== 'string' || !entry.playerId.trim()) {
      return false
    }

    if (entry.message !== undefined && typeof entry.message !== 'string') {
      return false
    }

    if (entry.messageExpiresAt !== undefined && typeof entry.messageExpiresAt !== 'number') {
      return false
    }

    if (entry.messageTargetPlayerId !== undefined && typeof entry.messageTargetPlayerId !== 'string') {
      return false
    }

    if (entry.emote !== undefined && typeof entry.emote !== 'string') {
      return false
    }

    if (entry.emoteExpiresAt !== undefined && typeof entry.emoteExpiresAt !== 'number') {
      return false
    }

    return true
  }) && snapshot.chatLog.every((entry): entry is TableChatEntry => {
    if (!entry || typeof entry !== 'object') {
      return false
    }

    if (typeof entry.id !== 'string' || !entry.id.trim()) {
      return false
    }

    if (typeof entry.playerId !== 'string' || !entry.playerId.trim()) {
      return false
    }

    if (typeof entry.nickname !== 'string') {
      return false
    }

    if (typeof entry.message !== 'string') {
      return false
    }

    if (entry.targetPlayerId !== undefined && typeof entry.targetPlayerId !== 'string') {
      return false
    }

    if (typeof entry.createdAt !== 'number' || Number.isNaN(entry.createdAt)) {
      return false
    }

    return true
  })
}

// Room state stored in PartyKit storage
export interface RoomStorageState {
  gameState: import('../lib/poker/types').InternalGameState | null
  hostId: string | null
  reconnectTokens: Record<string, string>
  playerNicknames: Record<string, string>
  tableSettings: {
    smallBlind: number
    bigBlind: number
    startingStack: number
    maxPlayers: number
    actionTimerDuration?: number
    autoStartDelay?: number
    rabbitHuntingEnabled?: boolean
    sevenTwoRuleEnabled?: boolean
    sevenTwoBountyPercent?: number
    funModeEnabled?: boolean
  }
}
