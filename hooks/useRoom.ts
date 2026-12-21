'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { shareUnchanged } from '@/lib/shareUnchanged'
import type { TableState } from '@/lib/poker/types'
import type { DevRunoutOptions as DevRunoutOptionsLike } from '@/lib/poker/devMoments'
import { LADY_LUCK_MUTE_EVENT } from '@/lib/ladyLuckLines'
import type { PlayerProfile } from '@/lib/profile'
import {
  MAX_CHAT_LENGTH,
  SNAPSHOT_KEPT_CAPABILITY,
  mergeRoomSnapshot,
  parseS2C,
  sanitizeEmote,
  sanitizeText,
  type C2SMessage,
  type DrinkEvent,
  type DrinkKind,
  type DevFunAction,
  type MushroomEvent,
  type NoticeKind,
  type PrivateMushroomState,
  type PlayerSocialState,
  type PrankEvent,
  type SessionEndedReason,
  type SocialSnapshot,
  type S2CMessage,
  type TableChatEntry,
} from '@/shared/protocol'
import { takeSeatRequest } from '@/lib/tableStatus'
import { noteHeroActionIntent } from '@/lib/heroActionIntent'
import { GIF_STALE_MS, normalizeGifDimension, normalizeGifUrl, type GifEvent } from '@/lib/tableGifs'

/** A GIF event as this tab received it (display timing runs from receipt, not the server clock). */
export interface ReceivedGifEvent extends GifEvent {
  receivedAt: number
}

const MAX_GIF_EVENTS = 12

// The socket client is its own small chunk. Asking for it as soon as this file
// runs (rather than inside the connect effect) lets it download while React is
// still hydrating, so the table's first snapshot is not held up by one more
// request in a row. A failed load is forgotten so the next connect tries again.
let partySocketModule: Promise<typeof import('partysocket')> | null = null
function loadPartySocket(): Promise<typeof import('partysocket')> {
  partySocketModule ??= import('partysocket').catch(error => {
    partySocketModule = null
    throw error
  })
  return partySocketModule
}
if (typeof window !== 'undefined') {
  void loadPartySocket().catch(() => {})
}

// In production, set NEXT_PUBLIC_PARTYKIT_HOST to your deployed PartyKit domain.
// Local dev defaults to localhost:1999 so `npm run dev` continues working.
const PARTYKIT_HOST = process.env.NEXT_PUBLIC_PARTYKIT_HOST ?? 'localhost:1999'
const PARTY_NAME = process.env.NEXT_PUBLIC_PARTY_NAME ?? 'main'
const LOCAL_PARTYKIT_HOST_PATTERN = /^(localhost|127\.0\.0\.1)(:\d+)?$/i
const BACKGROUND_RECONNECT_THRESHOLD_MS = 10_000
const MAX_DRINK_EVENTS = 12
const MAX_ROOM_NOTICES = 4
/** How long a reconnecting tab keeps its last table while waiting for its own snapshot. */
const REJOIN_SNAPSHOT_GRACE_MS = 4_000
/**
 * A socket that has heard nothing this long gets a ping; no answer within
 * LIVENESS_PING_TIMEOUT_MS means it is dead (a phone on weak signal can sit on
 * a half-open socket for minutes without a close event), so reconnect.
 */
const LIVENESS_QUIET_MS = 20_000
const LIVENESS_PING_TIMEOUT_MS = 6_000
const LIVENESS_CHECK_EVERY_MS = 5_000
/** The same rejection twice in this window shows one toast. */
const ERROR_TOAST_DEDUPE_MS = 4_000

/**
 * Server rejections that are expected noise, not news: races the UI already
 * resolves (a double-clicked action, an auto-seat that was already done) or
 * messages sent while the socket was still rejoining.
 */
const QUIET_REJECTIONS: RegExp[] = [
  /^Join the room before/i,
  /^Already seated$/i,
  /not your turn/i,
  /^Hand already in progress$/i,
  /^Invalid message format$/i,
  /^Unknown message type$/i,
  /^Player profile not found$/i,
]

export function isQuietRejection(message: string): boolean {
  return QUIET_REJECTIONS.some(pattern => pattern.test(message.trim()))
}

function buildConnectionIssue(): string {
  if (LOCAL_PARTYKIT_HOST_PATTERN.test(PARTYKIT_HOST)) {
    return `Can't reach the local table server at ${PARTYKIT_HOST}. Start \`npm run dev\` or \`npm run dev:party\`, then retry.`
  }

  return `Can't reach the live table server at ${PARTYKIT_HOST}. Check that the PartyKit host is running and reachable, then retry.`
}

function reconnectTokenStorageKey(roomCode: string): string {
  return `poker_reconnect_${roomCode}`
}

function getBrowserStorage(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  if (typeof window === 'undefined') {
    return null
  }

  try {
    return window[kind]
  } catch {
    return null
  }
}

export function loadStoredReconnectToken(roomCode: string): string | null {
  const key = reconnectTokenStorageKey(roomCode)
  const persistentStorage = getBrowserStorage('localStorage')
  const sessionStorage = getBrowserStorage('sessionStorage')

  try {
    // This tab's own identity first: two tabs of one browser (different
    // nicknames) share localStorage, and a reload must not pick up the other
    // tab's token. A brand-new tab falls back to the browser-wide one.
    const tabToken = sessionStorage?.getItem(key) ?? null
    if (tabToken) {
      if (!persistentStorage?.getItem(key)) {
        persistentStorage?.setItem(key, tabToken)
      }
      return tabToken
    }

    return persistentStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function storeReconnectToken(roomCode: string, token: string): void {
  const key = reconnectTokenStorageKey(roomCode)
  for (const storage of [getBrowserStorage('localStorage'), getBrowserStorage('sessionStorage')]) {
    try {
      storage?.setItem(key, token)
    } catch {
      // Storage can be unavailable in private browsing; the in-memory ref still reconnects this tab.
    }
  }
}

export function clearStoredReconnectToken(roomCode: string): void {
  const key = reconnectTokenStorageKey(roomCode)
  for (const storage of [getBrowserStorage('localStorage'), getBrowserStorage('sessionStorage')]) {
    try {
      storage?.removeItem(key)
    } catch {
      // Leaving the room should still continue when browser storage is unavailable.
    }
  }
}

interface RoomSocket {
  readyState: number
  close: () => void
  reconnect: () => void
  /** PartySocket: re-reads its options; with no `id` it picks a fresh connection id. */
  updateProperties: (options: Record<string, unknown>) => void
  send: (message: string) => void
  addEventListener: (
    type: string,
    listener: EventListenerOrEventListenerObject
  ) => void
}

/** Why this tab stopped speaking for a player (kicked, opened elsewhere, name in use). */
export interface SessionEnded {
  reason: SessionEndedReason
  message: string
}

export interface RoomNotice {
  id: string
  /** Server notices, plus 'error' for an action the server turned down. */
  kind: NoticeKind | 'error'
  message: string
  playerId?: string
}

export interface RoomState {
  tableState: TableState | null
  socialState: SocialSnapshot
  yourId: string
  isHost: boolean
  isConnected: boolean
  connectionIssue: string | null
  sendAction: (
    action: 'fold' | 'check' | 'call' | 'raise' | 'all_in',
    amount?: number
  ) => void
  seatMe: () => void
  sendMessage: (msg: C2SMessage) => void
  /** Most recent drink events (beers, waters, pass-outs), oldest first. */
  drinkEvents: DrinkEvent[]
  orderDrink: (kind: DrinkKind) => void
  /** Most recent pranks (shots bought, chips flicked, punches), oldest first. */
  prankEvents: PrankEvent[]
  buyShot: (targetId: string) => void
  flickChip: (targetId: string) => void
  punchPlayer: (targetId: string) => void
  /** Stick a short word on a seated player's forehead for the rest of the hand. */
  stickyNote: (targetId: string, text: string) => void
  /** The pill (internally "mushroom"): public reveals and this player's private news, oldest first. */
  mushroomEvents: MushroomEvent[]
  /** What only this player knows about the pill (holding it / who they spiked). */
  privateMushroom: PrivateMushroomState | null
  spikeWater: (targetId: string) => void
  /** GIFs popped above seats, oldest first (each shown ~5 s from receipt). */
  gifEvents: ReceivedGifEvent[]
  /** Send a GIPHY / Tenor media link to pop above your own seat. False when the link was refused locally. */
  sendGif: (url: string, width?: number, height?: number) => boolean
  /** Set once the server ends this tab's session; the socket is closed and stays closed. */
  sessionEnded: SessionEnded | null
  /** Table-wide notices (e.g. a new host), newest last. */
  notices: RoomNotice[]
  dismissNotice: (id: string) => void
}

export function useRoom(
  roomCode: string,
  profile: PlayerProfile
): RoomState {
  const socketRef = useRef<RoomSocket | null>(null)
  const latestProfileRef = useRef(profile)
  latestProfileRef.current = profile
  const reconnectTokenRef = useRef<string | null>(null)
  const hasSeated = useRef(false)
  const hasEverConnectedRef = useRef(false)
  const connectionIssueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const playerIdsRef = useRef<Set<string>>(new Set())
  /** Last player id this tab spoke for: set means a reconnect is a rejoin. */
  const knownPlayerIdRef = useRef('')
  /** Rejoining: snapshots built for an anonymous socket are held back until ours arrives. */
  const rejoinUntilRef = useRef(0)
  const heldSnapshotRef = useRef<TableState | null>(null)
  /** Last snapshot as received and merged (kept fields filled in), shown or not. */
  const wireStateRef = useRef<TableState | null>(null)
  /** Dev only: a scripted big moment owns the table state (server snapshots wait, see `__pokerDev.moments`). */
  const devScriptRef = useRef(false)
  const lastSocialRawRef = useRef('')
  const lastSnapshotKeyRef = useRef('')
  const lastErrorRef = useRef<{ message: string; at: number } | null>(null)
  /** The player id this tab last auto-seated (a new id after a server restart seats again). */
  const autoSeatedIdRef = useRef<string | null>(null)
  const [tableState, setTableState] = useState<TableState | null>(null)
  /** Dev hook only: the latest table, so `__pokerDev.setStacks` can find player ids. */
  const devTableRef = useRef<TableState | null>(null)
  devTableRef.current = tableState
  const [socialState, setSocialState] = useState<SocialSnapshot>({ active: [], chatLog: [] })
  const [yourId, setYourId] = useState('')
  /** The latest table and id as refs: an action press notes what it was without re-creating sendAction. */
  const yourIdRef = useRef('')
  yourIdRef.current = yourId
  const [isHost, setIsHost] = useState(false)
  const [isConnected, setIsConnected] = useState(false)
  const [connectionIssue, setConnectionIssue] = useState<string | null>(null)
  const [drinkEvents, setDrinkEvents] = useState<DrinkEvent[]>([])
  const [prankEvents, setPrankEvents] = useState<PrankEvent[]>([])
  const [mushroomEvents, setMushroomEvents] = useState<MushroomEvent[]>([])
  const [gifEvents, setGifEvents] = useState<ReceivedGifEvent[]>([])
  const [privateMushroom, setPrivateMushroom] = useState<PrivateMushroomState | null>(null)
  const [sessionEnded, setSessionEnded] = useState<SessionEnded | null>(null)
  const [notices, setNotices] = useState<RoomNotice[]>([])
  const sessionEndedRef = useRef(false)
  const dismissNotice = useCallback((id: string) => {
    setNotices(previous => previous.filter(notice => notice.id !== id))
  }, [])
  const sendMessage = useCallback((msg: C2SMessage) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify(msg))
    }
  }, [])

  const sendAction = useCallback(
    (action: 'fold' | 'check' | 'call' | 'raise' | 'all_in', amount?: number) => {
      sendMessage({ type: 'player_action', action, amount })
      // The 3D hands start on the press, not on the server's answer (lib/heroActionIntent.ts).
      if (socketRef.current?.readyState === WebSocket.OPEN) noteHeroActionIntent(action, amount, devTableRef.current, yourIdRef.current)
    },
    [sendMessage]
  )

  const seatMe = useCallback(() => {
    sendMessage({ type: 'seat_me' })
  }, [sendMessage])

  const orderDrink = useCallback((kind: DrinkKind) => {
    sendMessage({ type: 'order_drink', kind })
  }, [sendMessage])

  const buyShot = useCallback((targetId: string) => {
    sendMessage({ type: 'buy_shot', targetId })
  }, [sendMessage])

  const flickChip = useCallback((targetId: string) => {
    sendMessage({ type: 'flick_chip', targetId })
  }, [sendMessage])

  const punchPlayer = useCallback((targetId: string) => {
    sendMessage({ type: 'punch_player', targetId })
  }, [sendMessage])

  const stickyNote = useCallback((targetId: string, text: string) => {
    sendMessage({ type: 'sticky_note', targetId, text })
  }, [sendMessage])

  const spikeWater = useCallback((targetId: string) => {
    sendMessage({ type: 'spike_water', targetId })
  }, [sendMessage])

  const sendGif = useCallback((url: string, width?: number, height?: number) => {
    const clean = normalizeGifUrl(url)
    if (!clean) return false
    const w = normalizeGifDimension(width)
    const h = normalizeGifDimension(height)
    sendMessage({ type: 'table_gif', url: clean, ...(w ? { width: w } : {}), ...(h ? { height: h } : {}) })
    return true
  }, [sendMessage])

  // Development builds only: `window.__pokerDev.fun('trip')` etc. for effect
  // captures (the server also ignores these unless it is a local dev server).
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return
    const dev = {
      fun: (action: DevFunAction, targetId?: string) => sendMessage({ type: 'dev_fun', action, targetId }),
      /** Fill seats with bots (host only, same as the lobby's add-bots action). */
      addBots: (count: number) => sendMessage({ type: 'add_bots', count }),
      /** Capture-script cleanup: remove a player (host only), then leave so no test player stays seated. */
      removePlayer: (targetId: string) => sendMessage({ type: 'remove_player', targetId }),
      leave: () => sendMessage({ type: 'leave_room' }),
      /**
       * Capture scripts: set seated players' stacks (host only), in seat order.
       * Same as the host's chip adjust in the table menu.
       */
      setStacks: (stacks: number[]) => {
        const players = [...(devTableRef.current?.players ?? [])].sort((a, b) => a.seatIndex - b.seatIndex)
        players.forEach((player, index) => {
          const target = stacks[index]
          if (typeof target !== 'number' || target === player.stack) return
          sendMessage({ type: 'adjust_player_stack', targetId: player.id, amount: target - player.stack })
        })
      },
      /** Client-side render override for Lady Luck: stand her by this player (null = back to the server's state). */
      companion: (playerId: string | null) => {
        ;(window as unknown as { __ladyLuckDevOwner?: string | null }).__ladyLuckDevOwner = playerId
      },
      /**
       * Big moments on this screen only (lib/poker/devMoments): a scripted
       * all-in on the live seats, paced like the server (play a preset name
       * or options; returns the script's length in ms). Server snapshots are
       * ignored until `release()` (or the script ends + 9 s).
       */
      moments: {
        play: (preset: string | DevRunoutOptionsLike = 'badbeat') => playDevMoment(preset),
        release: () => releaseDevMoment(),
      },
    }
    let frame = 0
    let releaseTimer = 0
    const releaseDevMoment = () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(releaseTimer)
      if (!devScriptRef.current) return
      devScriptRef.current = false
      if (wireStateRef.current) setTableState(wireStateRef.current)
    }
    const playDevMoment = async (preset: string | DevRunoutOptionsLike) => {
      const { buildDevRunoutScript, DEV_MOMENT_PRESETS } = await import('@/lib/poker/devMoments')
      const base = wireStateRef.current
      if (!base) return 0
      const options = typeof preset === 'string' ? DEV_MOMENT_PRESETS[preset] : preset
      if (!options) throw new Error(`Unknown moment ${String(preset)}: ${Object.keys(DEV_MOMENT_PRESETS).join(', ')}`)
      const steps = buildDevRunoutScript(base, knownPlayerIdRef.current, options)
      if (steps.length === 0) return 0
      releaseDevMoment()
      devScriptRef.current = true
      // performance.now + rAF (not timers), so a capture's stepped clock steps the script too.
      const startedAt = performance.now()
      let index = 0
      const run = () => {
        const elapsed = performance.now() - startedAt
        while (index < steps.length && steps[index]!.atMs <= elapsed) {
          const step = steps[index]!
          const now = Date.now()
          setTableState({
            ...step.state,
            serverNow: now,
            ...(step.showdown ? { showdownAt: now } : {}),
            ...(step.showdown && step.state.runItTwice ? { runItTwice: { ...step.state.runItTwice, startedAt: now } } : {}),
          })
          index += 1
        }
        if (index < steps.length) frame = window.requestAnimationFrame(run)
      }
      run()
      const length = steps[steps.length - 1]!.atMs
      // Run it twice plays its own longer show after the last step.
      const tail = steps[steps.length - 1]!.state.runItTwice ? 18_000 : 9_000
      releaseTimer = window.setTimeout(releaseDevMoment, length + tail)
      return length
    }
    ;(window as unknown as { __pokerDev?: typeof dev }).__pokerDev = dev
    const aliases = {
      __forceRunout: (preset = 'badbeat') => playDevMoment(preset),
      __forceRareHand: (preset = 'quads') => playDevMoment(preset),
      __forceBigPot: () => playDevMoment('bigpot'),
      __forceRunItTwice: () => playDevMoment('twice'),
      __releaseMoment: () => releaseDevMoment(),
    }
    Object.assign(window, aliases)
    return () => {
      releaseDevMoment()
      delete (window as unknown as { __pokerDev?: typeof dev }).__pokerDev
      for (const name of Object.keys(aliases)) delete (window as unknown as Record<string, unknown>)[name]
    }
  }, [sendMessage])

  // Lady Luck's "shut up" button dispatches a window event (see lib/ladyLuckLines).
  useEffect(() => {
    const onMute = () => sendMessage({ type: 'companion_mute' })
    window.addEventListener(LADY_LUCK_MUTE_EVENT, onMute)
    return () => window.removeEventListener(LADY_LUCK_MUTE_EVENT, onMute)
  }, [sendMessage])

  useEffect(() => {
    if (!roomCode || !profile.nickname) {
      return
    }

    hasSeated.current = false
    autoSeatedIdRef.current = null
    knownPlayerIdRef.current = ''
    rejoinUntilRef.current = 0
    heldSnapshotRef.current = null
    wireStateRef.current = null
    lastSocialRawRef.current = ''
    lastSnapshotKeyRef.current = ''
    hasEverConnectedRef.current = false
    sessionEndedRef.current = false
    setSessionEnded(null)
    setNotices([])
    setTableState(null)
    setSocialState({ active: [], chatLog: [] })
    setDrinkEvents([])
    setPrankEvents([])
    setMushroomEvents([])
    setGifEvents([])
    setPrivateMushroom(null)
    setYourId('')
    setIsHost(false)
    setIsConnected(false)
    setConnectionIssue(null)

    if (connectionIssueTimerRef.current) {
      clearTimeout(connectionIssueTimerRef.current)
      connectionIssueTimerRef.current = null
    }

    reconnectTokenRef.current = loadStoredReconnectToken(roomCode)
    let active = true
    let removeLifecycleListeners: (() => void) | null = null
    let livenessTimer: ReturnType<typeof setInterval> | null = null

    ;(async () => {
      try {
        const module = await loadPartySocket()
        if (!active) {
          return
        }

        const PartySocket = module.default
        const socket = new PartySocket({
          host: PARTYKIT_HOST,
          room: roomCode.toLowerCase(),
          party: PARTY_NAME,
          startClosed: true,
          // Back quickly after a server restart (a deploy): the default backoff
          // (1-5s growing to 10s) left players staring at "Reconnecting" long
          // after the table was back. Jittered so a full table does not stampede.
          minReconnectionDelay: 400 + Math.random() * 800,
          maxReconnectionDelay: 4_000,
        }) as unknown as RoomSocket

        socketRef.current = socket
        // PartySocket keeps one connection id (`_pk`) for every reconnect, and
        // the server tracks sockets by that id. When an old half-open socket
        // (a phone on weak signal) finally closes after the new one joined, its
        // close removed the NEW socket: the player stopped getting updates.
        // So every new socket gets its own id. A close event runs before
        // PartySocket builds the next URL (its retry waits first).
        const renewConnectionId = () => socket.updateProperties({})
        let inactiveAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null

        const markInactive = () => {
          inactiveAt ??= Date.now()
        }
        const refreshConnection = (force = false) => {
          if (!active || socketRef.current !== socket || sessionEndedRef.current) {
            return
          }

          if (force || socket.readyState !== WebSocket.OPEN) {
            renewConnectionId()
            socket.reconnect()
          }
        }
        const markActive = () => {
          const inactiveDuration = inactiveAt === null ? 0 : Date.now() - inactiveAt
          inactiveAt = null
          refreshConnection(inactiveDuration >= BACKGROUND_RECONNECT_THRESHOLD_MS)
        }
        const handleVisibilityChange = () => {
          if (document.visibilityState === 'hidden') {
            markInactive()
          } else {
            markActive()
          }
        }
        const handleOnline = () => refreshConnection(true)
        const handlePageShow = () => markActive()

        document.addEventListener('visibilitychange', handleVisibilityChange)
        window.addEventListener('blur', markInactive)
        window.addEventListener('focus', markActive)
        window.addEventListener('online', handleOnline)
        window.addEventListener('pageshow', handlePageShow)
        removeLifecycleListeners = () => {
          document.removeEventListener('visibilitychange', handleVisibilityChange)
          window.removeEventListener('blur', markInactive)
          window.removeEventListener('focus', markActive)
          window.removeEventListener('online', handleOnline)
          window.removeEventListener('pageshow', handlePageShow)
        }

        connectionIssueTimerRef.current = setTimeout(() => {
          if (active && !hasEverConnectedRef.current) {
            setConnectionIssue(buildConnectionIssue())
          }
        }, 2500)

        let lastHeardAt = Date.now()
        let pingSentAt = 0
        livenessTimer = setInterval(() => {
          // Hidden tabs are reconnected on return (see markActive); no pings in the background.
          if (!active || sessionEndedRef.current || document.visibilityState === 'hidden') return
          if (socket.readyState !== WebSocket.OPEN) {
            pingSentAt = 0
            return
          }
          const now = Date.now()
          if (pingSentAt) {
            if (lastHeardAt >= pingSentAt) pingSentAt = 0
            else if (now - pingSentAt > LIVENESS_PING_TIMEOUT_MS) {
              pingSentAt = 0
              lastHeardAt = now
              renewConnectionId()
              socket.reconnect()
            }
            return
          }
          if (now - lastHeardAt > LIVENESS_QUIET_MS) {
            pingSentAt = now
            socket.send(JSON.stringify({ type: 'ping' } satisfies C2SMessage))
          }
        }, LIVENESS_CHECK_EVERY_MS)

        socket.addEventListener('open', () => {
          lastHeardAt = Date.now()
          pingSentAt = 0
          hasEverConnectedRef.current = true
          if (connectionIssueTimerRef.current) {
            clearTimeout(connectionIssueTimerRef.current)
            connectionIssueTimerRef.current = null
          }
          setIsConnected(true)
          setConnectionIssue(null)
          // A fresh socket gets an anonymous snapshot before our join lands;
          // a returning player keeps showing their own table until theirs arrives.
          rejoinUntilRef.current = knownPlayerIdRef.current ? Date.now() + REJOIN_SNAPSHOT_GRACE_MS : 0
          heldSnapshotRef.current = null
          wireStateRef.current = null
          lastSnapshotKeyRef.current = ''
          lastSocialRawRef.current = ''
          const latestProfile = latestProfileRef.current
          const joinMsg: C2SMessage = {
            type: 'join_room',
            nickname: latestProfile.nickname,
            avatar: latestProfile.avatar,
            reconnectToken: reconnectTokenRef.current ?? undefined,
            caps: [SNAPSHOT_KEPT_CAPABILITY],
          }
          socket.send(JSON.stringify(joinMsg))
        })

        socket.addEventListener('message', event => {
          lastHeardAt = Date.now()
          const payload = event as MessageEvent
          const msg = parseS2C(payload.data as string)
          if (!msg) {
            return
          }

          switch (msg.type) {
            case 'room_snapshot': {
              // Merge before the hold and dedupe below: a held or skipped
              // snapshot is still the base the next kept one builds on.
              // Unchanged players, cards and lists keep their old objects, so
              // only the parts of the table that changed render again.
              const state = shareUnchanged(wireStateRef.current, mergeRoomSnapshot(wireStateRef.current, msg.state, msg.kept))
              wireStateRef.current = state
              if (state.viewerId === '' && rejoinUntilRef.current > Date.now()) {
                heldSnapshotRef.current = state
                break
              }
              rejoinUntilRef.current = 0
              heldSnapshotRef.current = null
              // A broadcast that changes nothing for this viewer (other than the
              // server clock) would still re-render the whole table.
              const snapshotKey = typeof payload.data === 'string'
                ? payload.data.replace(/"serverNow":\d+,?/, '')
                : ''
              if (snapshotKey && snapshotKey === lastSnapshotKeyRef.current) {
                break
              }
              lastSnapshotKeyRef.current = snapshotKey
              if (devScriptRef.current) break
              setTableState(state)
              playerIdsRef.current = new Set(
                (state.lobbyPlayers?.length
                  ? state.lobbyPlayers.map(player => player.id)
                  : state.players.map(player => player.id))
              )
              break
            }

            case 'social_snapshot': {
              // Sent with every table broadcast; most are unchanged.
              const socialRaw = typeof payload.data === 'string' ? payload.data : ''
              if (socialRaw && socialRaw === lastSocialRawRef.current) {
                break
              }
              lastSocialRawRef.current = socialRaw
              const playerIds = playerIdsRef.current
              setSocialState(previous => {
                const sanitized = sanitizeSocialSnapshot(msg.social, playerIds)
                return {
                  ...sanitized,
                  chatLog: combineChatLogs(sanitized.chatLog, previous.chatLog),
                }
              })
              break
            }

            case 'private_session': {
              knownPlayerIdRef.current = msg.yourId
              if (heldSnapshotRef.current) {
                // Joined, but our own snapshot has not come yet: the held one is
                // better than nothing (e.g. the server lost the table and made us new).
                setTableState(heldSnapshotRef.current)
                heldSnapshotRef.current = null
              }
              rejoinUntilRef.current = 0
              setYourId(msg.yourId)
              setIsHost(msg.isHost)
              reconnectTokenRef.current = msg.reconnectToken
              storeReconnectToken(roomCode, msg.reconnectToken)
              setPrivateMushroom(previous => {
                const next = msg.mushroom ?? null
                return JSON.stringify(previous) === JSON.stringify(next) ? previous : next
              })
              break
            }

            case 'mushroom_event': {
              const event = msg.event
              setMushroomEvents(previous => [
                ...previous.filter(entry => entry.id !== event.id),
                event,
              ].slice(-MAX_DRINK_EVENTS))
              break
            }

            case 'drink_event': {
              const event = msg.event
              setDrinkEvents(previous => [
                ...previous.filter(entry => entry.id !== event.id),
                event,
              ].slice(-MAX_DRINK_EVENTS))
              break
            }

            case 'prank_event': {
              const event = msg.event
              setPrankEvents(previous => [
                ...previous.filter(entry => entry.id !== event.id),
                event,
              ].slice(-MAX_DRINK_EVENTS))
              break
            }

            case 'gif_event': {
              // parseS2C already re-validated the URL against the GIF host allowlist.
              const receivedAt = Date.now()
              const event: ReceivedGifEvent = { ...msg.event, receivedAt }
              setGifEvents(previous => [
                ...previous.filter(entry => entry.id !== event.id && receivedAt - entry.receivedAt < GIF_STALE_MS),
                event,
              ].slice(-MAX_GIF_EVENTS))
              break
            }

            case 'session_ended': {
              // Stop following the table: no auto-reconnect, no stale seat.
              sessionEndedRef.current = true
              if (msg.reason === 'kicked') {
                clearStoredReconnectToken(roomCode)
                reconnectTokenRef.current = null
              }
              setSessionEnded({ reason: msg.reason, message: msg.message })
              setYourId('')
              setIsHost(false)
              socket.close()
              break
            }

            case 'notice': {
              const notice: RoomNotice = {
                id: `notice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                kind: msg.kind,
                message: msg.message,
                playerId: msg.playerId,
              }
              setNotices(previous => [...previous, notice].slice(-MAX_ROOM_NOTICES))
              break
            }

            case 'action_failed':
            case 'error': {
              // Every rejection used to vanish silently; show the ones that matter.
              const message = msg.message.trim()
              if (!message || isQuietRejection(message)) break
              const now = Date.now()
              const last = lastErrorRef.current
              if (last && last.message === message && now - last.at < ERROR_TOAST_DEDUPE_MS) break
              lastErrorRef.current = { message, at: now }
              const notice: RoomNotice = {
                id: `error_${now}_${Math.random().toString(36).slice(2, 7)}`,
                kind: 'error',
                message,
              }
              setNotices(previous => [...previous, notice].slice(-MAX_ROOM_NOTICES))
              break
            }

            case 'action_result':
            case 'pong':
              break
          }
        })

        socket.addEventListener('close', () => {
          renewConnectionId()
          setIsConnected(false)
          if (!hasEverConnectedRef.current) {
            setConnectionIssue(buildConnectionIssue())
          }
        })

        socket.addEventListener('error', () => {
          setIsConnected(false)
          if (!hasEverConnectedRef.current) {
            setConnectionIssue(buildConnectionIssue())
          }
        })

        socket.reconnect()
      } catch {
        if (active) {
          setIsConnected(false)
          setConnectionIssue('Unable to load the live table connection.')
        }
      }
    })()

    return () => {
      active = false
      if (livenessTimer) clearInterval(livenessTimer)
      livenessTimer = null
      removeLifecycleListeners?.()
      removeLifecycleListeners = null
      if (connectionIssueTimerRef.current) {
        clearTimeout(connectionIssueTimerRef.current)
        connectionIssueTimerRef.current = null
      }
      socketRef.current?.close()
      socketRef.current = null
    }
  }, [profile.nickname, roomCode])

  useEffect(() => {
    if (!yourId || !tableState || !isConnected) {
      return
    }

    const lobbySelf = tableState.lobbyPlayers?.find(player => player.id === yourId)
    if (lobbySelf?.isSpectator) {
      hasSeated.current = false
      autoSeatedIdRef.current = yourId
      return
    }

    if (tableState.players.some(player => player.id === yourId)) {
      hasSeated.current = true
      autoSeatedIdRef.current = yourId
      return
    }

    // Keyed by player id: if the table server restarted without our seat and
    // handed out a new identity, sit that new player down once as well.
    if (hasSeated.current && autoSeatedIdRef.current === yourId) {
      return
    }

    hasSeated.current = true
    autoSeatedIdRef.current = yourId
    // The chair picked on the landing page, once. The server falls back to any open seat.
    const seatIndex = takeSeatRequest(roomCode)
    sendMessage(seatIndex === undefined ? { type: 'seat_me' } : { type: 'seat_me', seatIndex })
  }, [isConnected, roomCode, sendMessage, tableState, yourId])

  return {
    tableState,
    socialState,
    yourId,
    isHost,
    isConnected,
    connectionIssue,
    sendAction,
    seatMe,
    sendMessage,
    drinkEvents,
    orderDrink,
    prankEvents,
    buyShot,
    flickChip,
    punchPlayer,
    stickyNote,
    mushroomEvents,
    privateMushroom,
    spikeWater,
    gifEvents,
    sendGif,
    sessionEnded,

    notices,
    dismissNotice,
  }
}

function sanitizeSocialSnapshot(
  snapshot: SocialSnapshot,
  playerIds: Set<string> | null
): SocialSnapshot {
  const playerIdSet = playerIds ?? new Set<string>()
  const hasKnownPlayers = playerIdSet.size > 0
  const active = Array.isArray(snapshot.active)
    ? snapshot.active.reduce((acc, entry) => {
      const social = sanitizeSocialEntry(entry)
      if (!social) {
        return acc
      }

      if (
        (hasKnownPlayers && !playerIdSet.has(social.playerId)) ||
        (!social.message && !social.emote)
      ) {
        return acc
      }

      acc.push(social)
      return acc
    }, [] as PlayerSocialState[])
    : []

  const chatLog = Array.isArray(snapshot.chatLog)
    ? snapshot.chatLog.reduce((acc, entry) => {
      const chat = sanitizeChatLog(entry)
      if (!chat) {
        return acc
      }

      if (hasKnownPlayers && !playerIdSet.has(chat.playerId)) {
        return acc
      }

      acc.push(chat)
      return acc
    }, [] as TableChatEntry[])
      .slice(-20)
    : []

  return { active, chatLog }
}

function combineChatLogs(next: TableChatEntry[], previous: TableChatEntry[]): TableChatEntry[] {
  const merged = [...previous, ...next]
    .reduce((acc: TableChatEntry[], entry) => {
      if (acc.some(item => item.id === entry.id)) {
        return acc
      }
      acc.push(entry)
      return acc
    }, [])

  merged.sort((a, b) => a.createdAt - b.createdAt)
  return merged.slice(-20)
}

function sanitizeSocialEntry(raw: unknown): PlayerSocialState | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }

  const candidate = raw as Partial<PlayerSocialState>
  const playerId = typeof candidate.playerId === 'string' ? candidate.playerId.trim() : ''
  if (!playerId) {
    return null
  }

  const entry: PlayerSocialState = { playerId }
  if (typeof candidate.message === 'string') {
    const message = sanitizeText(candidate.message, MAX_CHAT_LENGTH)
    if (message) {
      entry.message = message
    }
  }

  if (typeof candidate.emote === 'string') {
    const emote = sanitizeEmote(candidate.emote, 16)
    if (emote) {
      entry.emote = emote
    }
    entry.emoteExpiresAt = typeof candidate.emoteExpiresAt === 'number'
      ? candidate.emoteExpiresAt
      : undefined
  }

  if (typeof candidate.targetPlayerId === 'string') {
    const targetPlayerId = candidate.targetPlayerId.trim()
    if (targetPlayerId) {
      entry.targetPlayerId = targetPlayerId
    }
  }

  if (typeof candidate.messageTargetPlayerId === 'string') {
    const messageTargetPlayerId = candidate.messageTargetPlayerId.trim()
    if (messageTargetPlayerId) {
      entry.messageTargetPlayerId = messageTargetPlayerId
    }
  }

  const messageExpiresAt = typeof candidate.messageExpiresAt === 'number'
    ? candidate.messageExpiresAt
    : undefined
  const emoteExpiresAt = typeof candidate.emoteExpiresAt === 'number'
    ? candidate.emoteExpiresAt
    : undefined

  if (typeof messageExpiresAt === 'number' && messageExpiresAt > Date.now()) {
    entry.messageExpiresAt = messageExpiresAt
  }
  if (typeof emoteExpiresAt === 'number' && emoteExpiresAt > Date.now()) {
    entry.emoteExpiresAt = emoteExpiresAt
  }

  return entry.message || entry.emote ? entry : null
}

function sanitizeChatLog(raw: unknown): TableChatEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }

  const candidate = raw as Partial<TableChatEntry>
  const playerId = typeof candidate.playerId === 'string' ? candidate.playerId.trim() : ''
  const nickname = typeof candidate.nickname === 'string' ? candidate.nickname.trim() : 'Player'

  if (!playerId) {
    return null
  }

  const message = typeof candidate.message === 'string'
    ? sanitizeText(candidate.message, MAX_CHAT_LENGTH)
    : ''

  if (!message || nickname.toLowerCase() === 'system' || nickname.toLowerCase() === 'bot') {
    return null
  }

  const id = typeof candidate.id === 'string' && candidate.id ? candidate.id : `chat_${Date.now()}`
  const createdAt = typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
    ? candidate.createdAt
    : Date.now()

  const targetPlayerId = typeof candidate.targetPlayerId === 'string'
    ? candidate.targetPlayerId.trim() || undefined
    : undefined

  return { id, playerId, nickname, message, createdAt, targetPlayerId }
}
