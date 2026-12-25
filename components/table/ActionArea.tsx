'use client'

import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import {
  isPreActionOptionActive,
  type PreActionKind,
  type PreActionOption,
  type QueuedPreAction,
} from '@/lib/poker/turnGuidance'
import { HoldStepButton } from './HoldStepButton'

/**
 * One action area for the whole hand. Fold, Check/Call, Raise (and All-in on
 * desktop) sit in fixed slots that never move or resize: before your turn the
 * same slots queue a pre-action, on your turn they act, and otherwise they
 * wait, dimmed. The header line and the raise-sizing row keep their space in
 * every state, so nothing under the pointer shifts when the turn arrives.
 */

type ActionKey = 'fold' | 'check' | 'call' | 'raise' | 'all_in'
export type ActionSlotKey = 'fold' | 'call' | 'raise' | 'all_in'
export type ActionAreaMode = 'live' | 'pre' | 'idle'

/** Desktop keys, the same before and during your turn. */
export const ACTION_SLOT_SHORTCUTS: Record<ActionSlotKey, string> = {
  fold: 'F',
  call: 'C',
  raise: 'R',
  all_in: 'A',
}
/** Pre-action number keys (in slot order: Fold, Check/Call, Call any). */
export const PRE_ACTION_NUMBER_KEYS = ['1', '2', '3'] as const

/** How long a keyboard shortcut shows its button pressed. */
const KEY_PRESS_MS = 180

/** After a slot changes what it would do, clicks on it are ignored this long. */
export const SLOT_SWAP_GUARD_MS = 350

export interface ActionSlot {
  slot: ActionSlotKey
  /** live: acts now; pre: queues / cancels a pre-action; off: a dimmed placeholder. */
  state: 'live' | 'pre' | 'off'
  action?: ActionKey
  preAction?: PreActionKind
  label: string
  /** Second line: an amount or a short note. */
  sub?: string
  ariaLabel: string
  armed?: boolean
  primary?: boolean
  checkFree?: boolean
  className: string
  /** What a click would do right now; the mis-click guard watches it. */
  intent: string
}

export interface LiveActionButton {
  key: ActionKey
  label: string
  amountLabel?: string
  className: string
}

const SLOT_CLASS: Record<ActionSlotKey, string> = {
  fold: 'btn-fold',
  call: 'btn-call',
  raise: 'btn-raise',
  all_in: 'btn-all-in',
}

/**
 * The slots for the current state. Pure: same inputs, same slots.
 * `compact` shortens big sums for the button's second line.
 */
export function buildActionSlots({
  mode,
  variant,
  live,
  preOptions,
  queued,
  toCall,
  isOpeningBet,
  primary,
  raiseIsAllIn = false,
  compact = label => label,
}: {
  mode: ActionAreaMode
  variant: 'desktop' | 'mobile'
  live: readonly LiveActionButton[]
  preOptions: readonly PreActionOption[]
  queued: QueuedPreAction | null
  toCall: number
  isOpeningBet: boolean
  primary?: string | null
  /** Mobile: the raise slot sends the all-in (sized to the whole stack). */
  raiseIsAllIn?: boolean
  compact?: (label: string | undefined) => string | undefined
}): ActionSlot[] {
  const owed = Math.max(0, toCall)
  const find = (key: ActionKey) => (mode === 'live' ? live.find(button => button.key === key) : undefined)
  const option = (kind: PreActionKind) => (mode === 'pre' ? preOptions.find(entry => entry.kind === kind) : undefined)
  const canCheck = Boolean(find('check'))
  const off = (slot: ActionSlotKey, label: string, sub?: string): ActionSlot => ({
    slot,
    state: 'off',
    label,
    sub,
    ariaLabel: `${label}${sub ? ` ${sub}` : ''} (not your turn)`,
    className: SLOT_CLASS[slot],
    intent: 'off',
  })
  const preSlot = (slot: ActionSlotKey, entry: PreActionOption, label: string, sub: string | undefined, intent: string): ActionSlot => {
    const armed = isPreActionOptionActive(queued, entry.kind)
    return {
      slot,
      state: 'pre',
      preAction: entry.kind,
      label,
      sub: armed ? 'Queued' : sub,
      ariaLabel: armed ? `Cancel pre-action: ${entry.description}` : `Pre-action: ${entry.description}`,
      armed,
      className: SLOT_CLASS[slot],
      intent,
    }
  }
  const liveSlot = (slot: ActionSlotKey, button: LiveActionButton, sub?: string): ActionSlot => ({
    slot,
    state: 'live',
    action: button.key,
    label: button.label,
    sub: sub ?? compact(button.amountLabel),
    ariaLabel: button.amountLabel ? `${button.label} ${button.amountLabel}` : button.label,
    primary: primary === button.key,
    className: button.className,
    intent: button.key === 'call' ? `call:${owed}` : button.key,
  })

  const slots: ActionSlot[] = []

  // Fold
  const fold = find('fold')
  const foldOption = option('fold') ?? option('check_fold')
  if (fold) {
    const slot = liveSlot('fold', fold, canCheck ? 'Check is free' : undefined)
    slots.push({ ...slot, checkFree: canCheck })
  } else if (foldOption) {
    // Check/Fold while checking is free would check: that is what a click means.
    slots.push(preSlot('fold', foldOption, foldOption.label, 'on my turn', foldOption.kind === 'check_fold' && owed === 0 ? 'check' : 'fold'))
  } else {
    slots.push(off('fold', 'Fold'))
  }

  // Check / Call
  const check = find('check')
  const call = find('call')
  const callOption = option('call') ?? option('check')
  if (check) {
    slots.push(liveSlot('call', check))
  } else if (call) {
    slots.push(liveSlot('call', call))
  } else if (callOption) {
    const isCall = callOption.kind === 'call'
    slots.push(preSlot(
      'call',
      callOption,
      isCall ? 'Call' : 'Check',
      isCall ? `$${owed.toLocaleString('en-US')}` : 'on my turn',
      isCall ? `call:${owed}` : 'check'
    ))
  } else {
    slots.push(off('call', owed > 0 && mode !== 'idle' ? 'Call' : 'Check'))
  }

  // Raise (mobile: the raise slot also carries the all-in)
  const raise = find('raise')
  const allIn = find('all_in')
  const wager = isOpeningBet ? 'Bet' : 'Raise'
  if (variant === 'mobile' && raiseIsAllIn && allIn) {
    slots.push(liveSlot('raise', allIn))
  } else if (raise) {
    slots.push(liveSlot('raise', raise))
  } else {
    slots.push(off('raise', wager))
  }

  if (variant === 'desktop') {
    slots.push(allIn ? liveSlot('all_in', allIn) : off('all_in', 'All-in'))
  }

  return slots
}

/**
 * Mis-click guard: when a slot starts doing something else (a queued Check
 * becomes a live Call $200, a placeholder becomes a live Raise), it ignores
 * clicks for a moment and flashes its new label.
 */
function useSlotSwapGuard(slots: readonly ActionSlot[], guardMs = SLOT_SWAP_GUARD_MS) {
  const signature = slots.map(slot => `${slot.slot}=${slot.state}:${slot.intent}`).join('|')
  // Compared while rendering, so the new label and its guard arrive in one update.
  const [seen, setSeen] = useState<{
    signature: string
    slots: readonly ActionSlot[]
    changed: readonly ActionSlotKey[]
    swapped: ReadonlySet<ActionSlotKey>
  }>(() => ({ signature, slots, changed: [], swapped: new Set() }))
  let current = seen
  if (seen.signature !== signature) {
    const changed = slots.filter(slot => {
      const before = seen.slots.find(other => other.slot === slot.slot)
      if (!before || before.intent === slot.intent || slot.state === 'off') return false
      // A placeholder turning into a queue toggle is harmless (nothing is sent);
      // anything that can now act, or a toggle that changed meaning, is guarded.
      return slot.state === 'live' || before.state !== 'off'
    }).map(slot => slot.slot)
    current = { signature, slots, changed, swapped: changed.length > 0 ? new Set([...seen.swapped, ...changed]) : seen.swapped }
    setSeen(current)
  }
  const { changed, swapped } = current

  const until = useRef(new Map<ActionSlotKey, number>())
  // Every change starts its own timer and none is cleared before unmount: a
  // second change inside the window can never leave a slot stuck.
  const timers = useRef(new Set<number>())
  useLayoutEffect(() => {
    if (changed.length === 0) return
    const now = performance.now()
    for (const key of changed) until.current.set(key, now + guardMs)
    const timer = window.setTimeout(() => {
      timers.current.delete(timer)
      setSeen(state => {
        // Guarded again since: that change's own timer lets it go.
        const next = new Set([...state.swapped].filter(key => !changed.includes(key) || until.current.get(key)! > now + guardMs))
        return next.size === state.swapped.size ? state : { ...state, swapped: next }
      })
    }, guardMs)
    timers.current.add(timer)
  }, [changed, guardMs])

  useEffect(() => () => {
    timers.current.forEach(timer => window.clearTimeout(timer))
    timers.current.clear()
  }, [])

  const isGuarded = useCallback((key: ActionSlotKey) => (until.current.get(key) ?? 0) > performance.now(), [])
  return { swapped, isGuarded }
}

export interface ActionAreaPreset {
  key: string
  label: string
  /** Accessible name (desktop keeps "1/2 Pot" etc.). */
  ariaLabel?: string
  glyph?: string
  amount: number
  disabled?: boolean
  active?: boolean
  title?: string
}

export interface ActionAreaRaise {
  enabled: boolean
  isBet: boolean
  amount: number
  draft: string | null
  min: number
  max: number
  step: number
  hint: 'below-min' | 'above-max' | null
  blindCount: number
  presets: readonly ActionAreaPreset[]
  inputRef?: RefObject<HTMLInputElement | null>
  onSetAmount: (amount: number) => void
  onStep: (delta: number) => void
  onDraft: (text: string) => void
  onCommitDraft: () => void
  onCancelDraft: () => void
}

export interface ActionAreaHeader {
  kicker: string
  headline: string
  tone?: 'warning' | 'queued' | 'done' | 'cancelled' | 'idle'
  /** The running clock (yours on your turn, the actor's otherwise). */
  timer: { secondsLeft: number; percent: number } | null
  tip?: { text: string; onDismiss: () => void } | null
}

export interface ActionAreaProps {
  variant: 'desktop' | 'mobile'
  mode: ActionAreaMode
  slots: readonly ActionSlot[]
  header: ActionAreaHeader
  raise: ActionAreaRaise
  callAny?: { option: PreActionOption | null; armed: boolean; onToggle: () => void }
  reconnecting?: boolean
  /** Pre slots are shown but cannot be queued yet (between streets). */
  preDisabled?: boolean
  pendingAction?: string | null
  shortcuts?: boolean
  onSlot: (slot: ActionSlot) => void
}

function timerUrgency(timer: ActionAreaHeader['timer']) {
  if (!timer) return 'calm'
  return timer.percent <= 28 || timer.secondsLeft <= 3 ? 'low' : timer.percent <= 55 ? 'warn' : 'calm'
}

/** Everything ActionArea draws, as text. Callbacks and the input ref never change what is drawn. */
function describeActionArea(props: ActionAreaProps): string {
  return JSON.stringify(props, (key, value: unknown) => (key === 'inputRef' ? undefined : value))
}

/** The table re-renders on every snapshot; this only when something in it changed. */
function sameActionArea(before: Readonly<ActionAreaProps>, after: Readonly<ActionAreaProps>): boolean {
  return before.onSlot === after.onSlot && before.raise.onStep === after.raise.onStep && before.raise.onSetAmount === after.raise.onSetAmount &&
    describeActionArea(before) === describeActionArea(after)
}

export const ActionArea = memo(function ActionArea({
  variant,
  mode,
  slots,
  header,
  raise,
  callAny,
  reconnecting = false,
  preDisabled = false,
  pendingAction = null,
  shortcuts = false,
  onSlot,
}: ActionAreaProps) {
  const { swapped, isGuarded } = useSlotSwapGuard(slots)
  const isDesktop = variant === 'desktop'

  const slotDisabled = useCallback((slot: ActionSlot) => (
    slot.state === 'off' ||
    reconnecting ||
    (slot.state === 'pre' && preDisabled)
  ), [preDisabled, reconnecting])

  const activate = useCallback((slot: ActionSlot | undefined) => {
    if (!slot || slotDisabled(slot) || isGuarded(slot.slot)) return false
    onSlot(slot)
    return true
  }, [isGuarded, onSlot, slotDisabled])

  // A slot fired from the keyboard shows the same press as a click, briefly.
  const [keyPress, setKeyPress] = useState<ActionSlotKey | null>(null)
  useEffect(() => {
    if (!keyPress) return
    const timer = window.setTimeout(() => setKeyPress(null), KEY_PRESS_MS)
    return () => window.clearTimeout(timer)
  }, [keyPress])
  const activateKey = useCallback((slot: ActionSlot | undefined) => {
    const fired = activate(slot)
    if (fired && slot) setKeyPress(slot.slot)
    return fired
  }, [activate])

  const raiseEnabled = raise.enabled && mode === 'live' && !reconnecting
  const callAnyEnabled = Boolean(callAny?.option) && mode === 'pre' && !preDisabled && !reconnecting

  // Keyboard: F / C / R / A act on your turn and queue before it; 1 / 2 / 3
  // toggle the pre-actions; Enter confirms the raise; Up / Down nudge it.
  const keyState = useRef({ slots, activate: activateKey, raiseEnabled, raise, callAny, callAnyEnabled, mode })
  keyState.current = { slots, activate: activateKey, raiseEnabled, raise, callAny, callAnyEnabled, mode }
  useEffect(() => {
    if (!shortcuts) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
      const current = keyState.current
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target && current.raise.inputRef?.current && target === current.raise.inputRef.current) return
      const isRange = target instanceof HTMLInputElement && target.type === 'range'
      if (target && (
        target.isContentEditable ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        (target.tagName === 'INPUT' && !isRange)
      )) return
      const bySlot = (key: ActionSlotKey) => current.slots.find(slot => slot.slot === key)
      let handled = false
      switch (event.key.toLowerCase()) {
        case 'f': {
          const fold = bySlot('fold')
          // A stray F must never throw away a hand that checking keeps for free.
          if (fold?.state === 'live' && fold.checkFree) break
          handled = current.activate(fold)
          break
        }
        case 'c':
          handled = current.activate(bySlot('call'))
          break
        case 'a': {
          const allIn = bySlot('all_in')
          if (allIn?.state === 'live') handled = current.activate(allIn)
          break
        }
        case 'r':
          if (current.raiseEnabled && current.raise.inputRef?.current) {
            current.raise.inputRef.current.focus()
            current.raise.inputRef.current.select()
            handled = true
          }
          break
        case 'enter': {
          const raiseSlot = bySlot('raise')
          if (target?.tagName !== 'BUTTON' && raiseSlot?.state === 'live') handled = current.activate(raiseSlot)
          break
        }
        case 'arrowup':
        case 'arrowdown':
          if (!isRange && current.raiseEnabled) {
            current.raise.onStep((event.key === 'ArrowUp' ? 1 : -1) * current.raise.step)
            handled = true
          }
          break
        case '1':
        case '2':
          if (current.mode === 'pre') handled = current.activate(bySlot(event.key === '1' ? 'fold' : 'call'))
          break
        case '3':
          if (current.mode === 'pre' && current.callAnyEnabled && current.callAny) {
            current.callAny.onToggle()
            handled = true
          }
          break
      }
      if (handled) event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [shortcuts])

  const renderSlot = (slot: ActionSlot) => {
    const guarded = swapped.has(slot.slot)
    const pending = slot.state === 'live' && pendingAction !== null && pendingAction === slot.action
    const shortcut = isDesktop ? ACTION_SLOT_SHORTCUTS[slot.slot] : undefined
    const stateClass = [
      'action-slot',
      `is-${slot.state}`,
      slot.armed ? 'is-armed' : '',
      slot.checkFree ? 'is-check-free' : '',
      slot.primary ? 'is-primary' : '',
      guarded ? 'is-swapped' : '',
    ].filter(Boolean).join(' ')
    const baseClass = isDesktop
      ? `btn-action ${slot.className}`
      : `mobile-main-action mobile-action-${slot.slot === 'all_in' ? 'raise' : slot.slot} ${slot.action === 'all_in' ? 'is-all-in' : ''}`
    return (
      <button
        key={slot.slot}
        type="button"
        className={`${baseClass} ${stateClass}`}
        data-action-slot={slot.slot}
        data-pre-action={slot.state === 'pre' ? slot.preAction : undefined}
        aria-pressed={slot.state === 'pre' ? Boolean(slot.armed) : undefined}
        data-pending={pending ? 'true' : undefined}
        aria-busy={pending ? true : undefined}
        data-action={slot.state === 'live' ? slot.action : undefined}
        data-key-press={keyPress === slot.slot ? 'true' : undefined}
        disabled={slotDisabled(slot) || guarded}
        aria-keyshortcuts={shortcut}
        title={shortcut ? `Shortcut: ${shortcut}${slot.slot === 'raise' ? ' to size, Enter to confirm' : ''}` : undefined}
        aria-label={slot.ariaLabel}
        onClick={() => { activate(slot) }}
      >
        {slot.state === 'pre' && <span className="action-slot-box" aria-hidden="true" />}
        {isDesktop ? (
          <>
            <span className="btn-action-main">{slot.label}</span>
            <span className="btn-action-sub">{slot.sub ?? ' '}</span>
            {shortcut && <kbd className="btn-action-key" aria-hidden="true">{shortcut}</kbd>}
          </>
        ) : (
          <>
            <span>{slot.label}</span>
            {slot.checkFree ? <small>{slot.sub}</small> : <strong data-empty={slot.sub ? undefined : ''} data-when={slot.sub === 'on my turn' ? '' : undefined}>{slot.sub ?? ' '}</strong>}
          </>
        )}
      </button>
    )
  }

  const tone = header.tone ?? (mode === 'live' ? undefined : 'idle')
  const timer = header.timer
  const callAnyToggle = (
    <button
      type="button"
      className={`action-call-any ${callAny?.armed ? 'is-armed' : ''}`}
      data-pre-action={callAnyEnabled ? 'call_any' : undefined}
      aria-pressed={callAnyEnabled ? Boolean(callAny?.armed) : undefined}
      aria-label={callAny?.option
        ? `${callAny.armed ? 'Cancel pre-action' : 'Pre-action'}: ${callAny.option.description}`
        : 'Call any (before your turn)'}
      aria-keyshortcuts={isDesktop ? '3' : undefined}
      title={callAny?.option?.description}
      disabled={!callAnyEnabled}
      data-visible={callAnyEnabled ? 'true' : 'false'}
      onClick={() => { if (callAnyEnabled) callAny?.onToggle() }}
    >
      <span className="action-slot-box" aria-hidden="true" />
      Call any
    </button>
  )
  const copy = (
    <div className="turn-prompt-copy" role="status" aria-live={mode === 'live' ? 'assertive' : 'polite'}>
      <span className={`turn-prompt-kicker ${tone === 'warning' ? 'is-timeout-warning' : ''}`}>{header.kicker}</span>
      <strong className={isDesktop ? 'betting-tray-kicker turn-prompt-headline' : 'turn-prompt-headline'}>{header.headline}</strong>
    </div>
  )

  const raiseDigits = raiseEnabled ? Math.min(9, (raise.draft ?? String(raise.amount)).replace(/\D/g, '').length) : undefined

  if (isDesktop) {
    return (
      <div
        className={`betting-tray${reconnecting ? ' is-reconnecting' : ''} action-area`}
        data-mode={mode}
        data-tone={tone}
        data-can-raise={raiseEnabled ? 'true' : 'false'}
        aria-busy={reconnecting}
        role="group"
        aria-label="Your actions"
      >
        <div className="action-area-head turn-prompt" data-tone={tone}>
          {header.tip ? (
            <div className="blind-tip action-area-tip" role="note">
              <p>{header.tip.text}</p>
              <button type="button" className="blind-tip-dismiss" onClick={header.tip.onDismiss}>Got it</button>
            </div>
          ) : copy}
          {callAnyToggle}
          {reconnecting ? (
            <span className="betting-tray-reconnecting" role="status" aria-live="polite">
              <span className="betting-tray-reconnecting-dot" aria-hidden="true" />
              Reconnecting…
            </span>
          ) : (
            <div
              className="action-area-timer timer-bar-shell"
              data-urgency={timerUrgency(timer)}
              data-mine={mode === 'live' ? 'true' : 'false'}
              data-empty={timer ? 'false' : 'true'}
              role="timer"
              aria-label={timer ? `${timer.secondsLeft} seconds to act` : 'No clock running'}
            >
              <span className={`timer-bar-seconds ${timer && timer.secondsLeft <= 5 ? 'is-low' : ''}`}>
                {timer ? <><b>{timer.secondsLeft}</b>s</> : ' '}
              </span>
              <div className="timer-bar">
                <div className="timer-bar-fill" style={{ transform: `scaleX(${timer ? timer.percent / 100 : 0})` }} />
              </div>
            </div>
          )}
        </div>

        <div className="raise-slider-row action-area-raise" data-enabled={raiseEnabled ? 'true' : 'false'} aria-disabled={!raiseEnabled}>
          <div className="raise-quick-btns">
            {raise.presets.map(preset => (
              <button
                key={preset.key}
                type="button"
                className={`btn-quick ${preset.active ? 'is-active' : ''}`}
                disabled={!raiseEnabled || preset.disabled}
                aria-label={preset.ariaLabel ?? preset.label}
                title={preset.title}
                onClick={() => raise.onSetAmount(preset.amount)}
              >
                {preset.glyph ? (
                  <>
                    <span className="btn-quick-frac" aria-hidden="true">{preset.glyph}</span>
                    <span className="btn-quick-unit" aria-hidden="true"> Pot</span>
                  </>
                ) : preset.label}
              </button>
            ))}
          </div>
          <div className="raise-slider-track">
            <HoldStepButton
              className="raise-step-btn"
              disabled={!raiseEnabled || raise.amount <= raise.min}
              aria-label={`Lower by $${raise.step.toLocaleString('en-US')}`}
              onStep={multiplier => raise.onStep(-raise.step * multiplier)}
            >
              <span aria-hidden="true">‹</span>
            </HoldStepButton>
            <input
              type="range"
              className="raise-slider"
              min={raise.min}
              max={Math.max(raise.min, raise.max)}
              step={raise.step}
              value={raise.amount}
              disabled={!raiseEnabled}
              aria-label={raise.isBet ? 'Bet amount' : 'Raise amount'}
              onChange={event => raise.onSetAmount(Number(event.target.value))}
            />
            <HoldStepButton
              className="raise-step-btn"
              disabled={!raiseEnabled || raise.amount >= raise.max}
              aria-label={`Raise by $${raise.step.toLocaleString('en-US')}`}
              onStep={multiplier => raise.onStep(raise.step * multiplier)}
            >
              <span aria-hidden="true">›</span>
            </HoldStepButton>
          </div>
          {/* data-digits: long amounts step the type down so the whole number shows. */}
          <label
            className={`raise-input-wrap ${raise.hint ? `is-${raise.hint}` : ''}`}
            data-digits={raiseDigits}
          >
            <input
              ref={raise.inputRef}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className="raise-input"
              value={raiseEnabled ? (raise.draft ?? raise.amount.toLocaleString('en-US')) : ''}
              placeholder={raiseEnabled ? undefined : '-'}
              disabled={!raiseEnabled}
              aria-label={`${raise.isBet ? 'Bet' : 'Raise to'} amount, minimum $${raise.min.toLocaleString('en-US')}`}
              aria-invalid={raise.hint ? true : undefined}
              onChange={event => raise.onDraft(event.target.value)}
              onBlur={() => { if (raise.draft !== null) raise.onCommitDraft() }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  activate(slots.find(slot => slot.slot === 'raise'))
                } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault()
                  raise.onStep((event.key === 'ArrowUp' ? 1 : -1) * raise.step)
                } else if (event.key === 'Escape') {
                  raise.onCancelDraft()
                  event.currentTarget.blur()
                }
              }}
            />
            <span className="raise-input-hint" aria-live="polite">
              {raise.hint === 'above-max'
                ? `max $${raise.max.toLocaleString('en-US')}`
                : `min $${raise.min.toLocaleString('en-US')}`}
            </span>
          </label>
        </div>

        <div className="bet-action-row action-area-slots" data-count={slots.length}>
          {slots.map(renderSlot)}
        </div>
      </div>
    )
  }

  const raiseFill = raise.max > raise.min
    ? Math.round(((raise.amount - raise.min) / (raise.max - raise.min)) * 1000) / 10
    : 100
  return (
    <div
      className="mobile-betting-panel action-area"
      data-mode={mode}
      data-tone={tone}
      data-raise-enabled={raiseEnabled ? 'true' : 'false'}
      role="group"
      aria-label="Your actions"
    >
      <div className="turn-prompt mobile-turn-prompt action-area-head" data-tone={tone}>
        {header.tip ? (
          <div className="blind-tip action-area-tip" role="note">
            <p>{header.tip.text}</p>
            <button type="button" className="blind-tip-dismiss" onClick={header.tip.onDismiss}>Got it</button>
          </div>
        ) : copy}
        {callAnyToggle}
        <div
          className={`mobile-tray-timer ${timer && timer.secondsLeft <= 5 ? 'is-low' : ''}`}
          data-mine={mode === 'live' ? 'true' : 'false'}
          data-empty={timer ? 'false' : 'true'}
          role="timer"
          aria-label={reconnecting ? 'Reconnecting' : timer ? `${timer.secondsLeft} seconds to act` : 'No clock running'}
        >
          {/* The clock's variable sits on the bar alone: on the whole panel it restyled every button each second. */}
          <span
            className="mobile-tray-timer-fill"
            aria-hidden="true"
            style={{ ['--turn-pct' as string]: timer ? Math.round(timer.percent * 10) / 10 : 0 } as CSSProperties}
          />
          <span className="mobile-tray-timer-label">{reconnecting ? '…' : timer ? `${timer.secondsLeft}s` : ' '}</span>
        </div>
      </div>

      <div className="mobile-raise-sizing action-area-raise" role="group" aria-label="Raise size" data-enabled={raiseEnabled ? 'true' : 'false'}>
        <div className="mobile-raise-control">
          <HoldStepButton
            className="mobile-raise-step"
            disabled={!raiseEnabled || raise.amount <= raise.min}
            onStep={multiplier => raise.onStep(-raise.step * multiplier)}
            aria-label="Decrease bet"
          >
            −
          </HoldStepButton>
          <label className={`mobile-bet-amount ${raise.hint ? `is-${raise.hint}` : ''}`} data-digits={raiseDigits}>
            <span className="mobile-bet-amount-currency" aria-hidden="true">$</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className="mobile-bet-input"
              value={raiseEnabled ? (raise.draft ?? raise.amount.toLocaleString('en-US')) : ''}
              disabled={!raiseEnabled}
              aria-label={`${raise.isBet ? 'Bet' : 'Raise to'} amount, minimum $${raise.min.toLocaleString('en-US')}`}
              aria-invalid={raise.hint ? true : undefined}
              onFocus={event => event.currentTarget.select()}
              onChange={event => raise.onDraft(event.target.value)}
              onBlur={() => { if (raise.draft !== null) raise.onCommitDraft() }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  raise.onCommitDraft()
                  event.currentTarget.blur()
                } else if (event.key === 'Escape') {
                  raise.onCancelDraft()
                  event.currentTarget.blur()
                }
              }}
            />
            <span className="mobile-raise-bb" aria-live="polite">
              {!raiseEnabled
                ? ' '
                : raise.hint === 'above-max'
                  ? `max $${raise.max.toLocaleString('en-US')}`
                  : raise.hint === 'below-min'
                    ? `min $${raise.min.toLocaleString('en-US')}`
                    : `${raise.blindCount} BB`}
            </span>
          </label>
          <HoldStepButton
            className="mobile-raise-step"
            disabled={!raiseEnabled || raise.amount >= raise.max}
            onStep={multiplier => raise.onStep(raise.step * multiplier)}
            aria-label="Increase bet"
          >
            +
          </HoldStepButton>
          <input
            type="range"
            className="raise-slider mobile-raise-slider"
            min={raise.min}
            max={Math.max(raise.min, raise.max)}
            step={raise.step}
            value={raise.amount}
            disabled={!raiseEnabled}
            aria-label="Bet amount"
            style={{ ['--raise-fill' as string]: `${raiseEnabled ? raiseFill : 0}%` } as CSSProperties}
            onChange={event => raise.onSetAmount(Number(event.target.value))}
          />
        </div>
        <div className="mobile-bet-row" role="group" aria-label="Quick bet sizes">
          {raise.presets.map(preset => (
            <button
              key={preset.key}
              type="button"
              className={`mobile-bet-quick ${preset.active && raiseEnabled ? 'is-active' : ''} ${preset.key === 'all-in' ? 'is-all-in' : ''}`}
              aria-pressed={raiseEnabled ? Boolean(preset.active) : undefined}
              disabled={!raiseEnabled || preset.disabled}
              onClick={() => raise.onSetAmount(preset.amount)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mobile-main-actions action-area-slots" data-count={slots.length}>
        {slots.map(renderSlot)}
      </div>
    </div>
  )
}, sameActionArea)
