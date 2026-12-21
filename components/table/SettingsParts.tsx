'use client'

import clsx from 'clsx'
import React, { useEffect, useState, type ReactNode } from 'react'

/** Building blocks of the table menu (SettingsModal): one row, one switch, one set of choices. */

export function SettingRow({ label, help, stacked = false, children }: {
  label: string
  help?: string
  /** The control sits under the label (long choices). */
  stacked?: boolean
  children: ReactNode
}) {
  return (
    <div className={clsx('tm-row', stacked && 'is-stacked')}>
      <div className="tm-label">
        {label}
        {help ? <small>{help}</small> : null}
      </div>
      <div className="tm-control">{children}</div>
    </div>
  )
}

export function SettingSwitch({ label, checked, disabled = false, onChange }: {
  label: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="tm-switch"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span aria-hidden="true" />
    </button>
  )
}

/** A few choices side by side; the chosen one is aria-pressed. */
export function SettingChoice<T extends string>({ label, value, options, onChange }: {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string; title?: string }>
  onChange: (next: T) => void
}) {
  return (
    <div className="tm-choice" role="group" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          title={option.title}
          data-value={option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function SettingSelect<T extends string>({ label, value, options, disabled = false, onChange }: {
  label: string
  value: T
  options: ReadonlyArray<{ value: T; label: string }>
  disabled?: boolean
  onChange: (next: T) => void
}) {
  return (
    <select className="tm-select" aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value as T)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  )
}

/**
 * A number that saves when you are done with it (Enter, or leaving the box).
 * Out of range snaps to the limit; empty goes back to the saved value.
 */
export function SettingNumber({ label, value, min, max, step = 1, disabled = false, onCommit }: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  onCommit: (next: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  useEffect(() => setDraft(null), [value])

  const commit = () => {
    if (draft === null) return
    const typed = Number(draft)
    const next = draft.trim() === '' || !Number.isFinite(typed)
      ? value
      : Math.min(max, Math.max(min, step < 1 ? typed : Math.floor(typed)))
    setDraft(null)
    if (next !== value) onCommit(next)
  }

  return (
    <input
      className="tm-number"
      type="number"
      inputMode={step < 1 ? 'decimal' : 'numeric'}
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={draft ?? value}
      disabled={disabled}
      onChange={event => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') commit() }}
    />
  )
}
