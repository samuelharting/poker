'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  loadStoredPlayerProfile,
  saveStoredPlayerProfile,
  validatePlayerProfile,
  type PlayerProfile,
} from '@/lib/profile'
import '@/app/styles/landing.css'

const EMPTY_PROFILE: PlayerProfile = { nickname: '', email: '', venmoUsername: '' }

/**
 * Name entry for the landing page and the room gate. The name is remembered on
 * this device (localStorage profile), so a returning player sits down in one
 * tap. Both states reserve the same height, and the block stays invisible
 * until the stored profile has been read, so nothing jumps after first paint.
 */
export function JoinForm({
  submitLabel,
  savedLabel = name => `Sit down as ${name}`,
  rememberSaved = true,
  onJoin,
}: {
  /** Button text for a new name. */
  submitLabel: string
  /** Button text when a remembered name is used. */
  savedLabel?: (name: string) => string
  /** Offer the remembered name as a one-tap join (the gate only shows when there is none). */
  rememberSaved?: boolean
  onJoin: (profile: PlayerProfile) => void
}) {
  const inputId = useId()
  const hintId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const submitRef = useRef<HTMLButtonElement>(null)
  const [ready, setReady] = useState(false)
  const [profile, setProfile] = useState<PlayerProfile>(EMPTY_PROFILE)
  const [savedName, setSavedName] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const stored = loadStoredPlayerProfile()
    let tabName = ''
    try { tabName = sessionStorage.getItem('poker_nickname') ?? '' } catch { /* blocked storage */ }
    if (stored) {
      setProfile(stored)
      if (rememberSaved) setSavedName(stored.nickname)
    } else if (tabName) {
      setProfile(current => ({ ...current, nickname: tabName }))
    }
    setReady(true)
    // Keyboard and mouse users can type or press Enter straight away. Touch
    // devices are left alone: an autofocused field would open the keyboard
    // over the page before the player has seen it.
    const finePointer = window.matchMedia?.('(pointer: fine)').matches
    if (finePointer) {
      window.requestAnimationFrame(() => {
        if (stored && rememberSaved) submitRef.current?.focus()
        else inputRef.current?.focus()
      })
    }
  }, [rememberSaved])

  const useSaved = Boolean(savedName) && !editing

  const handleSubmit = useCallback(() => {
    if (busy) return
    const result = validatePlayerProfile(profile)
    if (!result.ok) {
      setError(result.error)
      inputRef.current?.focus()
      return
    }
    setError('')
    setBusy(true)
    saveStoredPlayerProfile(result.profile)
    try { sessionStorage.setItem('poker_nickname', result.profile.nickname) } catch { /* blocked storage */ }
    onJoin(result.profile)
  }, [busy, onJoin, profile])

  const startEditing = useCallback(() => {
    setEditing(true)
    window.requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }, [])

  return (
    <form
      className="lp-form"
      data-ready={ready ? 'true' : 'false'}
      noValidate
      onSubmit={event => {
        event.preventDefault()
        handleSubmit()
      }}
    >
      <div className="lp-field">
        {useSaved ? (
          <>
            <span className="lp-label" id={inputId}>Playing as</span>
            <div className="lp-saved" role="group" aria-labelledby={inputId}>
              <span className="lp-saved-initial" aria-hidden="true">
                {savedName.trim().slice(0, 1).toUpperCase()}
              </span>
              <strong className="lp-saved-name">{savedName}</strong>
              <button type="button" className="lp-change" onClick={startEditing}>
                Change name
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="lp-label" htmlFor={inputId}>Your nickname</label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              className="lp-input"
              placeholder="e.g. PhilIvey"
              value={profile.nickname}
              onChange={event => {
                const nickname = event.target.value
                setProfile(current => ({ ...current, nickname }))
                if (error) setError('')
              }}
              maxLength={20}
              autoComplete="nickname"
              autoCapitalize="words"
              spellCheck={false}
              enterKeyHint="go"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${errorId} ${hintId}` : hintId}
              suppressHydrationWarning
            />
          </>
        )}
      </div>

      <p className="lp-error-slot" aria-live="polite">
        {error ? <span id={errorId} className="lp-error entry-error" role="alert">{error}</span> : null}
      </p>

      <button ref={submitRef} type="submit" className="lp-primary" disabled={busy} aria-busy={busy || undefined}>
        {useSaved ? savedLabel(savedName) : submitLabel}
      </button>

      <p id={hintId} className="lp-hint">
        Use the same name each time. Your stats follow your name.
      </p>
    </form>
  )
}
