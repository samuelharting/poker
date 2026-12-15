'use client'

import { useEffect, useRef, useState } from 'react'
import type { LadyLuckCompanionState } from '@/lib/poker/types'
import { useBannerLane } from '@/lib/bannerLane'
import {
  describeLadyLuckChange,
  getLadyLuckMoodLine,
  pickLadyLuckLine,
  requestLadyLuckMute,
  type LadyLuckToast,
} from '@/lib/ladyLuckLines'

const BUBBLE_MS = 3600
const QUIP_MIN_MS = 9000
const QUIP_SPREAD_MS = 5000
const TOAST_MS = 3800

/** Tiny Vegas showgirl / swimsuit Lady Luck bust: honey-blonde waves, red sweetheart bikini top with gold trim, red lips, winged liner, gold hoops. */
function LadyLuckBust() {
  return (
    <svg className="lady-luck-bust" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      {/* Voluminous honey-blonde waves */}
      <path
        d="M6.4 26.8c-3.4-9.8 2-23 17.6-23s21 13.2 17.6 23c2 5.4.5 11.8-4 14.8l-4.2-9.6H14.6l-4.2 9.6c-4.5-3-6-9.4-4-14.8z"
        fill="#f4bf3d"
        stroke="#1a0d12"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* Warm golden wave depth on outer curls */}
      <path
        d="M7.6 26.4c-.9 5.2.3 9.8 3 13l2.6-7h21.6l2.6 7c2.7-3.2 3.9-7.8 3-13-1.4 3.4-3.8 4.4-6.4 4.2H14c-2.6.2-5-.8-6.4-4.2z"
        fill="#d5921f"
        opacity="0.65"
      />
      {/* Rich dark under-hair shadow tucked behind neck & ears so gold hoops gleam */}
      <path
        d="M11.6 20.8c-.4 5.4 1.3 10.6 4.4 14.2h16c3.1-3.6 4.8-8.8 4.4-14.2-2.2 1.2-4.6 1.6-12.4 1.6s-10.2-.4-12.4-1.6z"
        fill="#472109"
      />
      {/* Bare tanned shoulders & décolletage */}
      <path
        d="M8.4 50c.6-10.8 5.4-16.8 15.6-16.8S39 39.2 39.6 50z"
        fill="#f2b285"
        stroke="#1a0d12"
        strokeWidth="1.35"
      />
      {/* Subtle collarbone contour */}
      <path
        d="M15.8 35.4q3.2 1 5.6.3m5.2 0q2.4.7 5.6-.3"
        stroke="#c98055"
        strokeWidth="0.9"
        fill="none"
        strokeLinecap="round"
      />
      {/* Thin ruby-red bikini straps */}
      <path
        d="M16.2 33.4l1.2 5.2m14.4-5.2l-1.2 5.2"
        stroke="#d8122b"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      {/* Delicate gold chain + ruby pendant */}
      <path d="M19.8 32.3Q24 35.6 28.2 32.3" stroke="#f7c948" strokeWidth="0.95" fill="none" />
      <path d="M24 33.8l1.5 1.9-1.5 1.6-1.5-1.6z" fill="#d8122b" stroke="#f7c948" strokeWidth="0.7" />
      {/* Ruby-red sweetheart bikini top with bold gold trim & center O-ring */}
      <path
        d="M10.4 50v-7.6c1.8-4.5 5.6-5.9 9.3-4.7 1.7.6 3.1 1.7 4.3 3.1 1.2-1.4 2.6-2.5 4.3-3.1 3.7-1.2 7.5.2 9.3 4.7V50z"
        fill="#d8122b"
        stroke="#f7c948"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      {/* Satin sheen on sweetheart cups */}
      <path
        d="M14.2 40.9q2.2-1.8 4.8-.6m10 0q2.6-1.2 4.8.6"
        stroke="#ff6378"
        strokeWidth="1.15"
        fill="none"
        strokeLinecap="round"
        opacity="0.78"
      />
      <circle cx="24" cy="40.9" r="1.9" fill="#f2b285" stroke="#f7c948" strokeWidth="1.3" />
      {/* Neck & chin shadow */}
      <rect x="21.3" y="26.2" width="5.4" height="7.6" rx="2.3" fill="#f2b285" />
      <path d="M21.3 28.8q2.7 1.8 5.4 0" fill="#c98055" opacity="0.65" />
      {/* Gold hoop earrings (high contrast against dark under-hair shadow) */}
      <circle cx="15" cy="23.4" r="2.4" fill="none" stroke="#ffd859" strokeWidth="1.45" />
      <circle cx="33" cy="23.4" r="2.4" fill="none" stroke="#ffd859" strokeWidth="1.45" />
      {/* Sculpted heart-shaped face */}
      <path
        d="M16 18.6c0-5.4 3.5-8.4 8-8.4s8 3 8 8.4c0 5-3.4 9.2-8 9.2s-8-4.2-8-9.2z"
        fill="#f8c199"
        stroke="#1a0d12"
        strokeWidth="1.3"
      />
      {/* Warm bronze-gold lid shimmer */}
      <ellipse cx="20.4" cy="17.6" rx="2.6" ry="1.1" fill="#c78042" opacity="0.48" />
      <ellipse cx="27.6" cy="17.6" rx="2.6" ry="1.1" fill="#c78042" opacity="0.48" />
      {/* Delicate arched honey-brown brows */}
      <path d="M17.8 15.6q2.6-1.3 4.8-.4" stroke="#7d4a16" strokeWidth="0.95" fill="none" strokeLinecap="round" />
      <path d="M30.2 15.6q-2.6-1.3-4.8-.4" stroke="#7d4a16" strokeWidth="0.95" fill="none" strokeLinecap="round" />
      {/* Sparkling blue eyes + sultry winged cat-eye liner */}
      <g className="lady-luck-eye">
        <ellipse cx="20.5" cy="19" rx="2.2" ry="2.25" fill="#fff" />
        <circle cx="20.7" cy="19.1" r="1.48" fill="#1888ee" />
        <circle cx="20.7" cy="19.2" r="0.78" fill="#120d16" />
        <circle cx="20.1" cy="18.4" r="0.56" fill="#fff" />
        <path
          d="M16.2 16.9l1.8.8q2.3-1.4 4.7.2"
          stroke="#14090e"
          strokeWidth="1.4"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g className="lady-luck-eye lady-luck-eye-wink">
        <ellipse cx="27.5" cy="19" rx="2.2" ry="2.25" fill="#fff" />
        <circle cx="27.3" cy="19.1" r="1.48" fill="#1888ee" />
        <circle cx="27.3" cy="19.2" r="0.78" fill="#120d16" />
        <circle cx="26.7" cy="18.4" r="0.56" fill="#fff" />
        <path
          d="M31.8 16.9l-1.8.8q-2.3-1.4-4.7.2"
          stroke="#14090e"
          strokeWidth="1.4"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      {/* Sun-kissed rose-peach blush */}
      <ellipse cx="18" cy="22.1" rx="1.85" ry="1" fill="#f06278" opacity="0.48" />
      <ellipse cx="30" cy="22.1" rx="1.85" ry="1" fill="#f06278" opacity="0.48" />
      {/* Glossy ruby-red lips */}
      <path
        className="lady-luck-lips"
        d="M20.8 24.1q1.6-1.45 3.2-.35q1.6-1.1 3.2.35q-1.6 2.25-3.2 2.25t-3.2-2.25z"
        fill="#d8122b"
        stroke="#5e0512"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      <ellipse cx="24" cy="25" rx="1.3" ry="0.45" fill="#ffd6dc" opacity="0.88" />
      {/* Flowing side-swept honey-blonde bangs blending seamlessly into the waves */}
      <path
        d="M14.4 17.6c.4-6.8 4.4-11.2 10.6-11.2 5.4 0 8.8 3.6 8.6 10.8-2.6-3.8-5.4-5.4-8.4-5.4-4 0-7.2 2-10.8 5.8z"
        fill="#f7c948"
      />
      <path
        d="M14.6 17.6c3.6-3.8 6.8-5.8 10.6-5.8 3 0 5.8 1.6 8.4 5.4"
        stroke="#1a0d12"
        strokeWidth="1.25"
        fill="none"
        strokeLinecap="round"
      />
      {/* Champagne-blonde crown wave gloss */}
      <path
        d="M17.2 8.8c3.6-2.2 9.4-2.2 13.2-.2"
        stroke="#ffec9e"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
        opacity="0.92"
      />
      {/* Glamorous Vegas ruby & gold star hairpin */}
      <path
        d="M13.6 10.4l1.1 2.2 2.4.4-1.8 1.7.4 2.4-2.1-1.1-2.1 1.1.4-2.4-1.8-1.7 2.4-.4z"
        fill="#ffd859"
        stroke="#1a0d12"
        strokeWidth="0.75"
        strokeLinejoin="round"
      />
      <circle cx="13.6" cy="14.1" r="1.2" fill="#d8122b" />
    </svg>
  )
}

/**
 * Lady Luck sticker beside a seat puck on the 2D table. Renders nothing unless
 * the server-side companion belongs to `playerId`. `canMute` (the owner's own
 * badge) adds a tiny "shut up" button.
 */
export function CompanionBadge({
  companion,
  playerId,
  placement = 'seat',
  canMute = false,
}: {
  companion: LadyLuckCompanionState | null | undefined
  playerId: string | null | undefined
  placement?: 'seat' | 'hero'
  canMute?: boolean
}) {
  const mine = companion && playerId && companion.ownerId === playerId ? companion : null
  const moodKey = mine && mine.mood !== 'flirt' ? `${mine.id}:${mine.mood}:${mine.since}` : ''
  const muted = Boolean(mine?.muted)
  const [bubble, setBubble] = useState<{ key: string; text: string } | null>(null)
  const timerRef = useRef<number | null>(null)
  const counterRef = useRef(0)

  // Owner: Lady Luck never talks, so the badge never shows a speech bubble.
  const LADY_LUCK_SPEAKS = false
  const show = (key: string, text: string) => {
    if (!LADY_LUCK_SPEAKS) return
    setBubble({ key, text })
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setBubble(current => (current?.key === key ? null : current))
    }, BUBBLE_MS)
  }

  // Mood lines: arrival, cheer, sulky exit.
  useEffect(() => {
    if (!mine || !moodKey) return
    if (mine.muted && mine.mood !== 'sulk_leave') return
    show(moodKey, getLadyLuckMoodLine(mine))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moodKey])

  // One last pout when she is told to shut up.
  const mutedKey = mine && muted ? `${mine.id}:muted` : ''
  useEffect(() => {
    if (!mutedKey) return
    show(mutedKey, pickLadyLuckLine('muted', mutedKey))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mutedKey])

  // Chatty in between: a short quip every ~9-14 s until muted.
  const chattyKey = mine && !muted && mine.mood !== 'sulk_leave' ? mine.id : ''
  useEffect(() => {
    if (!chattyKey) return
    let timeout = 0
    const schedule = () => {
      timeout = window.setTimeout(() => {
        counterRef.current += 1
        const context = counterRef.current % 3 === 0 ? 'serve' : 'flirt'
        show(`${chattyKey}:quip:${counterRef.current}`, pickLadyLuckLine(context, `${chattyKey}:${counterRef.current}`))
        schedule()
      }, QUIP_MIN_MS + Math.random() * QUIP_SPREAD_MS)
    }
    schedule()
    return () => window.clearTimeout(timeout)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chattyKey])

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  if (!mine) return null
  const label = `Lady Luck is here: ${mine.streak} wins in a row`
  const showMute = canMute && !muted && mine.mood !== 'sulk_leave'

  return (
    <div
      className={`lady-luck-badge is-${placement}`}
      data-mood={mine.mood}
      data-muted={muted ? 'true' : 'false'}
      key={mine.id}
    >
      <span className="lady-luck-sticker" role="img" aria-label={label}>
        <LadyLuckBust />
      </span>
      <span className="lady-luck-hearts" aria-hidden="true">
        <span>{mine.mood === 'sulk_leave' ? '💔' : mine.mood === 'cheer' ? '💸' : '💖'}</span>
      </span>
      {bubble && (
        <span className="lady-luck-bubble" aria-live="polite" key={bubble.key}>
          {bubble.text}
        </span>
      )}
      {showMute && (
        <button
          type="button"
          className="lady-luck-mute is-mini"
          aria-label="Tell Lady Luck to shut up"
          title="Tell Lady Luck to shut up"
          onClick={requestLadyLuckMute}
        >
          🤫
        </button>
      )}
    </div>
  )
}

/**
 * Desktop "🤫 Shut up" button, shown only to Lady Luck's owner while she is
 * present and still talking. The server ignores anyone else.
 */
export function CompanionMuteButton({
  companion,
  yourId,
  hidden = false,
}: {
  companion: LadyLuckCompanionState | null | undefined
  yourId: string | null | undefined
  hidden?: boolean
}) {
  if (hidden || !companion || !yourId || companion.ownerId !== yourId) return null
  if (companion.muted || companion.mood === 'sulk_leave') return null
  return (
    <button
      type="button"
      className="lady-luck-mute is-desktop"
      aria-label="Tell Lady Luck to shut up"
      onClick={requestLadyLuckMute}
    >
      <span aria-hidden="true">🤫</span> Shut up
    </button>
  )
}

/**
 * Table-wide announcement when Lady Luck arrives, switches players or storms
 * off. Works on both the 2D and 3D tables.
 */
export function CompanionToast({
  companion,
  nameOf,
  yourId,
}: {
  companion: LadyLuckCompanionState | null | undefined
  nameOf: (playerId: string) => string
  yourId?: string | null
}) {
  const previousRef = useRef<LadyLuckCompanionState | null | undefined>(undefined)
  const nameOfRef = useRef(nameOf)
  nameOfRef.current = nameOf
  const timerRef = useRef<number | null>(null)
  const [toast, setToast] = useState<LadyLuckToast | null>(null)
  const current = companion ?? null
  const signature = current ? `${current.id}:${current.mood}:${current.ownerId}` : 'none'

  useEffect(() => {
    const previous = previousRef.current
    previousRef.current = current
    // Do not announce whatever was already true when we joined.
    if (previous === undefined) return
    const next = describeLadyLuckChange(previous, current, id => nameOfRef.current(id), yourId)
    if (!next) return
    setToast(next)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setToast(active => (active?.key === next.key ? null : active))
    }, TOAST_MS)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  const hasLane = useBannerLane(toast ? `luck:${toast.key}` : null)

  if (!toast || !hasLane) return null
  return (
    <div className="lady-luck-toast" data-kind={toast.kind} role="status" aria-live="polite" key={toast.key}>
      {toast.text}
    </div>
  )
}
