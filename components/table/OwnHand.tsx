'use client'

import type { Card } from '@/lib/poker/types'
import type { ShowCardsMode } from '@/lib/poker/types'
import type { PokerSoundCueKind } from '@/lib/poker/soundscape'
import clsx from 'clsx'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PlayingCard } from '@/components/ui/PlayingCard'
import { EmojiGlyph } from '@/components/ui/EmojiGlyph'
import { usePeekStyle, type PeekStyle } from '@/lib/peekStyle'

interface OwnHandProps {
  cards: Card[]
  isActing: boolean
  isFolded?: boolean
  /**
   * You folded and the hand is still running: the cards slide away, cannot be
   * peeked at, and come back once the hand is over (see isOwnHandTucked).
   */
  tucked?: boolean
  isWinner?: boolean
  winningCards?: Card[]
  handDescription?: string | null
  showCardsMode?: ShowCardsMode
  revealChoiceActive?: boolean
  /**
   * Live hand: your cards are dealt face-down and stay that way; a quick
   * click/tap/Space peeks briefly, holding keeps them up. Every peek is shown
   * to the table (the eye), and there is no other way to see them.
   */
  concealed?: boolean
  /** Fired when your peek starts/stops so the table can see you looking. */
  onPeekChange?: (peeking: boolean) => void
  onSoundCue?: (cue: PokerSoundCueKind) => void
  socialMessage?: string
  socialMessageExpiresAt?: number
  socialEmote?: string
  socialEmoteExpiresAt?: number
  socialEmoteTargeted?: boolean
  /** Sender of a targeted emote, shown as "Name →". */
  socialEmoteFrom?: string
  showCardsControl?: React.ReactNode
  /**
   * Which reveal animation the cards use (card-peek.css). Defaults to the
   * player's saved preference from Settings.
   */
  peekStyle?: PeekStyle
  /**
   * Desktop 3D table: epoch ms at which each hole card lands in the 3D deal
   * (the room hides the hero's own seat, so this tray stands in for it). The
   * cards stay hidden, and fade up in place, until then. Layout is unaffected.
   */
  dealLandsAt?: readonly [number, number]
}

/**
 * The hero's hole cards leave the bottom hand area while a hand they folded is
 * still being played, and return (to look at or show) once it is over.
 */
export function isOwnHandTucked(phase: string | undefined, status: string | undefined): boolean {
  return phase === 'in_hand' && status === 'folded'
}

/** Holding longer than this turns a quick squeeze into a full look that lasts while held. */
export const PEEK_HOLD_THRESHOLD_MS = 240
/** A quick click/tap/Space tap squeezes the cards up this long, then they settle on their own. */
export const QUICK_PEEK_MS = 1800
/** Freshly dealt cards stay face-up this long before flipping down on their own. */
export const DEAL_REVEAL_MS = 3000
const PEEKED_ONCE_STORAGE_KEY = 'poker-night:peeked-once'
let peekedThisSession = false

/** The "Hold Space or click to look" hint shows on this many hands per device, then never again. */
export const PEEK_HINT_MAX_HANDS = 3
const PEEK_HINT_HANDS_STORAGE_KEY = 'poker-night:peek-hint-hands'

function hasPeekedBefore(): boolean {
  if (peekedThisSession) return true
  if (typeof window === 'undefined') return false
  try {
    peekedThisSession = window.localStorage.getItem(PEEKED_ONCE_STORAGE_KEY) === '1' ||
      window.sessionStorage.getItem(PEEKED_ONCE_STORAGE_KEY) === '1'
  } catch {
    // Storage can be blocked; the hint simply shows again.
  }
  return peekedThisSession
}

/**
 * Counts the hands the peek hint has been shown on (per device) and says
 * whether it may still show on this one. A hint that has run out stays gone.
 */
function readPeekHintHands(): string[] {
  try {
    const raw = window.localStorage.getItem(PEEK_HINT_HANDS_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

function usePeekHintBudget(handKey: string, wanted: boolean): boolean {
  const [allowed, setAllowed] = useState(() => {
    if (typeof window === 'undefined') return true
    const seen = readPeekHintHands()
    return seen.includes(handKey) || seen.length < PEEK_HINT_MAX_HANDS
  })
  useEffect(() => {
    if (!wanted) return
    const seen = readPeekHintHands()
    if (seen.includes(handKey)) {
      setAllowed(true)
      return
    }
    if (seen.length >= PEEK_HINT_MAX_HANDS) {
      setAllowed(false)
      return
    }
    try {
      window.localStorage.setItem(PEEK_HINT_HANDS_STORAGE_KEY, JSON.stringify([...seen, handKey]))
    } catch {
      // Blocked storage: show it for this hand anyway.
    }
    setAllowed(true)
  }, [handKey, wanted])
  return wanted && allowed
}

function rememberPeeked() {
  peekedThisSession = true
  try {
    window.sessionStorage.setItem(PEEKED_ONCE_STORAGE_KEY, '1')
    window.localStorage.setItem(PEEKED_ONCE_STORAGE_KEY, '1')
  } catch {
    // Ignore blocked storage.
  }
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  // Inside a dialog (settings, emoji picker) Space keeps its normal meaning.
  if (target.closest('[role="dialog"], dialog, [aria-modal="true"]')) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function isPeekKey(event: KeyboardEvent): boolean {
  return (event.key === ' ' || event.code === 'Space' || event.key === 'p' || event.key === 'P') &&
    !event.altKey && !event.ctrlKey && !event.metaKey
}

function buzz(touch: boolean, ms: number) {
  if (!touch || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  try {
    navigator.vibrate(ms)
  } catch {
    // Some browsers throw without a user activation.
  }
}

export type PeekMode = 'idle' | 'deal' | 'quick' | 'held'

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

interface PeekPress {
  at: number
  touch: boolean
}

/**
 * Dealt: the cards lie face-down until you look.
 * Quick click / tap / Space tap: the cards squeeze up briefly, then settle by
 * themselves. Press and hold (mouse, touch or Space): they lift all the way and
 * stay up for as long as you hold, settling when you let go.
 */
function useCardPeek(
  enabled: boolean,
  handKey: string,
  onPeekChange?: (peeking: boolean) => void,
  onSoundCue?: (cue: PokerSoundCueKind) => void,
  revealDelayMs = 0
) {
  const [mode, setModeState] = useState<PeekMode>('idle')
  const [peekedOnce, setPeekedOnce] = useState(hasPeekedBefore)
  const modeRef = useRef<PeekMode>('idle')
  const pressRef = useRef<PeekPress | null>(null)
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const callbacksRef = useRef({ onPeekChange, onSoundCue })
  callbacksRef.current = { onPeekChange, onSoundCue }
  const revealDelayRef = useRef(revealDelayMs)
  revealDelayRef.current = revealDelayMs

  const clearTimers = useCallback(() => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current)
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
    holdTimerRef.current = null
    settleTimerRef.current = null
  }, [])

  const setMode = useCallback((next: PeekMode, touch = false) => {
    const previous = modeRef.current
    if (previous === next) return
    modeRef.current = next
    setModeState(next)
    if (previous === 'idle') {
      callbacksRef.current.onPeekChange?.(true)
      callbacksRef.current.onSoundCue?.('card_peek')
      buzz(touch, 10)
    } else if (next === 'idle') {
      callbacksRef.current.onPeekChange?.(false)
      callbacksRef.current.onSoundCue?.('card_settle')
      buzz(touch, 6)
    } else if (next === 'held') {
      buzz(touch, 8)
    }
  }, [])

  // A new hand deals the cards face-up for a moment (the table sees you look),
  // then they flip down. The hand ending puts them down (the server clears the
  // peek itself). Layout effect: no face-down frame before the reveal.
  const revealedHandRef = useRef<string | null>(null)
  const revealStartedAtRef = useRef(0)
  useIsomorphicLayoutEffect(() => {
    clearTimers()
    pressRef.current = null
    if (!enabled || !handKey) {
      revealedHandRef.current = null
      if (modeRef.current !== 'idle') {
        modeRef.current = 'idle'
        setModeState('idle')
        // Folding mid-peek: the table must stop seeing you look.
        callbacksRef.current.onPeekChange?.(false)
      }
      return
    }
    if (revealedHandRef.current !== handKey) {
      revealedHandRef.current = handKey
      // The face-up look counts from when the cards land, not from the deal.
      revealStartedAtRef.current = Date.now() + revealDelayRef.current
      // Cards are dealt face-down: you must peek, and the table sees it.
    }
    // Re-run for the same hand (e.g. React re-mounting effects): keep the
    // reveal going for whatever is left of it.
    if (modeRef.current === 'deal') {
      const left = Math.max(0, DEAL_REVEAL_MS - (Date.now() - revealStartedAtRef.current))
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null
        if (!pressRef.current && modeRef.current === 'deal') setMode('idle')
      }, left)
    }
  }, [clearTimers, enabled, handKey, setMode])

  // Leaving mid-peek: tell the table you stopped looking.
  // Deferred a tick: React re-mounting effects (StrictMode) must not cancel
  // the deal-time look it immediately resumes.
  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimers()
      setTimeout(() => {
        if (!mountedRef.current && modeRef.current !== 'idle') callbacksRef.current.onPeekChange?.(false)
      }, 0)
    }
  }, [clearTimers])

  const press = useCallback((touch: boolean) => {
    if (!enabled || pressRef.current) return
    clearTimers()
    pressRef.current = { at: Date.now(), touch }
    rememberPeeked()
    setPeekedOnce(true)
    if (modeRef.current === 'idle') setMode('quick', touch)
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null
      if (pressRef.current) setMode('held', touch)
    }, PEEK_HOLD_THRESHOLD_MS)
  }, [clearTimers, enabled, setMode])

  const release = useCallback((cancelled = false) => {
    const current = pressRef.current
    pressRef.current = null
    if (!current) return
    clearTimers()
    const held = Date.now() - current.at
    if (cancelled || modeRef.current === 'held' || held >= PEEK_HOLD_THRESHOLD_MS) {
      setMode('idle', current.touch)
      return
    }
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null
      if (!pressRef.current) setMode('idle', current.touch)
    }, Math.max(0, QUICK_PEEK_MS - held))
  }, [clearTimers, setMode])

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isPeekKey(event) || isTypingTarget(event.target)) return
      // Space must never scroll the page or press a focused action button,
      // and its auto-repeat must not re-trigger the peek.
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) press(false)
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (!isPeekKey(event) || isTypingTarget(event.target)) return
      event.preventDefault()
      event.stopPropagation()
      release()
    }
    const handleBlur = () => {
      if (pressRef.current) release(true)
    }

    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('keyup', handleKeyUp, true)
    window.addEventListener('blur', handleBlur)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      window.removeEventListener('keyup', handleKeyUp, true)
      window.removeEventListener('blur', handleBlur)
    }
  }, [enabled, press, release])

  const pointerHandlers = enabled
    ? {
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
          if (event.button !== 0) return
          event.preventDefault()
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch {
            // Synthetic events have no capturable pointer.
          }
          press(event.pointerType === 'touch')
        },
        onPointerUp: () => release(),
        onPointerCancel: () => release(true),
        onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
      }
    : {}

  return { mode: enabled ? mode : ('idle' as PeekMode), peekedOnce, pointerHandlers }
}

export function OwnHand({
  cards,
  isActing,
  isFolded = false,
  tucked = false,
  isWinner = false,
  winningCards = [],
  handDescription = null,
  showCardsMode = 'none',
  revealChoiceActive = false,
  concealed = false,
  onPeekChange,
  onSoundCue,
  socialMessage,
  socialMessageExpiresAt,
  socialEmote,
  socialEmoteExpiresAt,
  socialEmoteTargeted = false,
  socialEmoteFrom,
  showCardsControl = null,
  peekStyle: peekStyleProp,
  dealLandsAt,
}: OwnHandProps) {
  const [savedPeekStyle] = usePeekStyle()
  const peekStyle = peekStyleProp ?? savedPeekStyle
  const canPeek = concealed && cards.length > 0 && !tucked
  const handKey = cards.map(card => `${card.rank}${card.suit}`).join('-')
  // How long each card still has to land. Frozen per deal so a re-render after
  // landing can never put the gate back up.
  const dealGateRef = useRef<{ key: string; delays: [number, number] | null }>({ key: '', delays: null })
  const dealGateKey = dealLandsAt ? `${handKey}@${dealLandsAt[0]}:${dealLandsAt[1]}` : ''
  if (dealGateRef.current.key !== dealGateKey) {
    const now = Date.now()
    // Reduced motion: the room shows dealt cards at once, so the tray does too.
    const reduceMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const delays: [number, number] | null = dealLandsAt && !reduceMotion
      ? [Math.max(0, dealLandsAt[0] - now), Math.max(0, dealLandsAt[1] - now)]
      : null
    dealGateRef.current = { key: dealGateKey, delays: delays && delays[1] > 0 ? delays : null }
  }
  const dealDelays = dealGateRef.current.delays
  // Not tied to canPeek: folding mid-deal must not cancel the timers.
  const gated = Boolean(dealDelays)
  // Timers (not CSS delays): a CSS delay only starts at the next painted frame,
  // so a busy frame right after the deal would push the reveal later still.
  const [landedState, setLandedState] = useState<{ key: string; count: number }>({ key: '', count: 0 })
  useEffect(() => {
    if (!dealLandsAt || !gated) return
    const timers = dealLandsAt.map((landsAt, index) => setTimeout(() => {
      setLandedState(previous => ({
        key: dealGateKey,
        count: Math.max(previous.key === dealGateKey ? previous.count : 0, index + 1),
      }))
    }, Math.max(0, landsAt - Date.now())))
    return () => timers.forEach(clearTimeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealGateKey, gated])
  const landedCount = !gated ? 2 : landedState.key === dealGateKey ? landedState.count : 0
  const { mode: peekMode, peekedOnce, pointerHandlers } = useCardPeek(
    canPeek,
    handKey,
    onPeekChange,
    onSoundCue,
    dealDelays ? Math.max(dealDelays[0], dealDelays[1]) : 0
  )
  const peeking = peekMode !== 'idle'
  const showPeekHint = usePeekHintBudget(handKey, canPeek && !peekedOnce && cards.length > 0)

  if (cards.length === 0) {
    return null
  }

  const isFaceHidden = canPeek && !peeking
  const visibleHandDescription = isFaceHidden ? null : handDescription

  // Your own cards are always face up to you. After a hand, the ones the table
  // cannot see are marked instead of flipped over.
  const isShownToTable = (index: number) => (
    showCardsMode === 'both' ||
    (showCardsMode === 'left' && index === 0) ||
    (showCardsMode === 'right' && index === 1)
  )
  const isHiddenFromTable = revealChoiceActive && showCardsMode === 'none'

  const socialBubbleTtl = Math.max(0, socialMessageExpiresAt ? socialMessageExpiresAt - Date.now() : 0)
  const socialEmoteTtl = Math.max(0, socialEmoteExpiresAt ? socialEmoteExpiresAt - Date.now() : 0)

  return (
    <div
      className={clsx(
        'own-hand-area',
        visibleHandDescription && 'has-strength',
        isActing && 'is-acting',
        isFolded && 'is-folded',
        tucked && 'is-tucked',
        isWinner && 'is-winner',
        canPeek && 'is-concealable'
      )}
      data-tucked={tucked ? 'true' : undefined}
      data-deal-gate={gated ? (landedCount >= 2 ? 'landed' : 'pending') : undefined}
      aria-label={visibleHandDescription ? `Your hand: ${visibleHandDescription}` : 'Your hand'}
    >
      {(socialMessage || socialEmote) && (
        <div className="own-hand-social" aria-live="polite">
          {socialMessage && (
            <div
              key={`${socialMessage}-${socialMessageExpiresAt}`}
              className="player-chat-bubble"
              style={{ ['--chat-ttl' as any]: `${socialBubbleTtl}ms` }}
            >
              {socialMessage}
            </div>
          )}
          {socialEmote && (
            <div
              key={`${socialEmote}-${socialEmoteExpiresAt}`}
              className={clsx(
                'player-emote-badge',
                socialEmoteTargeted && 'player-emote-badge-targeted'
              )}
              style={{ ['--chat-ttl' as any]: `${socialEmoteTtl}ms` }}
            >
              {socialEmoteFrom && <span className="player-emote-from">{socialEmoteFrom} →</span>}
              <EmojiGlyph emoji={socialEmote} />
            </div>
          )}
        </div>
      )}
      {isActing && <div className="own-hand-turn-chip">Act now</div>}
      {visibleHandDescription && (
        <div
          className={clsx('own-hand-strength', canPeek && 'is-peek-strength')}
          role="status"
          aria-live="polite"
        >
          <span className="own-hand-strength-value">{visibleHandDescription}</span>
        </div>
      )}
      <div
        className={clsx(
          'own-card-row',
          isWinner && 'is-winner',
          isFolded && 'is-folded',
          canPeek && 'is-concealed',
          peeking && 'is-peeking',
          peekMode === 'held' && 'is-peek-held',
          peekMode === 'deal' && 'is-peek-open'
        )}
        {...(canPeek
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-pressed': peeking,
              'aria-label': 'Look at your cards (hold to keep looking)',
              'data-peek': peekMode,
              'data-peek-style': peekStyle,
            }
          : {})}
        {...pointerHandlers}
      >
        {cards.map((card, index) => (
          <div
            key={`${card.rank}-${card.suit}-${index}`}
            className={clsx(
              'own-card-slot',
              index === 0 ? 'own-card-slot-left' : 'own-card-slot-right',
              gated && index < landedCount && 'is-landed',
              revealChoiceActive && (isShownToTable(index) ? 'is-shown' : 'is-private')
            )}
          >
            <div className={clsx('own-card-peek', canPeek && 'card-deal-anim')}>
              <div className="own-card-peek-body">
                {/* Turns the card on its side for the 'peel' style; plain wrapper otherwise. */}
                <div className="own-card-peek-turn">
                  <div className="own-card-peek-face" aria-hidden={isFaceHidden || undefined}>
                    <PlayingCard
                      card={card}
                      size="xl"
                      animateIn={!canPeek}
                      highlighted={isWinner && (
                        winningCards.length === 0 || winningCards.some(
                          winningCard => winningCard.rank === card.rank && winningCard.suit === card.suit
                        )
                      )}
                    />
                  </div>
                  {canPeek && (
                    <>
                      <span className="own-card-peek-shade" aria-hidden="true" />
                      <div className="own-card-cover" aria-hidden="true">
                        <div className="own-card-cover-curl">
                          <div className="own-card-cover-back" />
                          <span className="own-card-cover-sheen" />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        ))}
        {isHiddenFromTable && (
          <span className="own-hand-private-mark">Hidden from table</span>
        )}
        {showPeekHint && (
          <span className="own-hand-peek-hint" aria-hidden="true">
            <span className="own-hand-peek-hint-touch">Hold or tap to look</span>
            <span className="own-hand-peek-hint-mouse">Hold Space or click to look</span>
          </span>
        )}
      </div>
      {showCardsControl && <div className="own-hand-show-cards">{showCardsControl}</div>}
    </div>
  )
}
