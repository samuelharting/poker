'use client'

import { useEffect, useRef } from 'react'

/**
 * Leave the game: just go, or go and start a new game for everyone. When you
 * are the last person here the server starts a fresh table anyway, so the
 * next visit never lands in the old game; the dialog says so.
 */
export function LeaveGameDialog({
  open,
  lastPerson,
  onLeave,
  onLeaveAndReset,
  onWatch,
  onCancel,
}: {
  open: boolean
  /** Nobody else is connected: leaving resets the table on its own. */
  lastPerson: boolean
  onLeave: () => void
  onLeaveAndReset: () => void
  /** Seated players: stand up and stay to watch, chips kept. */
  onWatch?: () => void
  onCancel: () => void
}) {
  const leaveRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    leaveRef.current?.focus()
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [onCancel, open])

  if (!open) return null
  return (
    <div className="leave-dialog-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onCancel() }}>
      <div
        className="leave-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-dialog-title"
        aria-describedby="leave-dialog-text"
        data-leave-dialog
      >
        <h2 id="leave-dialog-title" className="leave-dialog-title">Leave the game?</h2>
        <p id="leave-dialog-text" className="leave-dialog-text">
          {lastPerson
            ? 'You are the last one here, so the table starts a new game when you go.'
            : 'Leave keeps the game going for everyone else. Start a new game resets chips and seats for everyone.'}
        </p>
        <div className="leave-dialog-actions">
          <button ref={leaveRef} type="button" className="leave-dialog-btn is-primary" onClick={onLeave}>
            Leave
          </button>
          {onWatch && !lastPerson && (
            <button type="button" className="leave-dialog-btn" onClick={onWatch}>
              Stand up and watch
            </button>
          )}
          {!lastPerson && (
            <button type="button" className="leave-dialog-btn is-reset" onClick={onLeaveAndReset}>
              Leave and start a new game
            </button>
          )}
          <button type="button" className="leave-dialog-btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
