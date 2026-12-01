'use client'

import clsx from 'clsx'
import React, { type ReactNode } from 'react'
import type { SceneMode } from '@/components/three/sceneMode'
import { clearThreeFallback, useThreeFallback } from '@/components/three/threeFallback'
import { setTableTheme } from '@/components/three/useTableTheme'
import { TWO_D_LAYOUT_QUERY, useMediaQuery } from '@/lib/layoutMode'
import { getBlindSchedule } from '@/lib/poker/blindSchedule'
import type { TableState } from '@/lib/poker/types'

/**
 * Building blocks for the table menu (SettingsModal in PokerTable.tsx): one
 * row layout, one on/off switch and one segmented control, so every setting
 * reads and works the same way.
 */

export function SettingRow({
  label,
  help,
  children,
  stacked = false,
  className,
}: {
  label: ReactNode
  help?: ReactNode
  children?: ReactNode
  /** The control sits under the label (wide segmented controls). */
  stacked?: boolean
  className?: string
}) {
  return (
    <div className={clsx('sm-row', stacked && 'sm-row-stack', className)}>
      <div className="sm-row-text">
        <div className="sm-row-label">{label}</div>
        {help ? <div className="sm-row-help">{help}</div> : null}
      </div>
      {children ? <div className="sm-row-control">{children}</div> : null}
    </div>
  )
}

/** On/off switch. The visible On/Off word keeps it readable at a glance. */
export function SettingSwitch({
  label,
  checked,
  disabled = false,
  onChange,
}: {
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
      className="sm-switch"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="sm-switch-track" aria-hidden="true"><span className="sm-switch-knob" /></span>
      <span className="sm-switch-text" aria-hidden="true">{checked ? 'On' : 'Off'}</span>
    </button>
  )
}

export interface SegmentOption<T extends string> {
  value: T
  label: string
  title?: string
  /** Extra attributes some callers (and scripts) key on. */
  dataAttr?: Record<string, string>
}

/** 2-5 choices; the chosen one is aria-pressed. */
export function SettingSegmented<T extends string>({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string
  value: T
  options: ReadonlyArray<SegmentOption<T>>
  disabled?: boolean
  onChange: (next: T) => void
}) {
  return (
    <div className="sm-seg" role="group" aria-label={label}>
      {options.map(option => (
        <button
          key={option.value}
          type="button"
          className={clsx('sm-seg-option', value === option.value && 'is-active')}
          aria-pressed={value === option.value}
          disabled={disabled}
          title={option.title}
          onClick={() => onChange(option.value)}
          {...option.dataAttr}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/**
 * "Table view: 3D | 2D". Internally this is still the scene mode ('classic'
 * is the 3D room, 'chill' the flat 2D table), so old saved choices carry over.
 * 3D is always the basement room now.
 */
export function TableViewSetting({
  sceneMode,
  onSetSceneMode,
}: {
  sceneMode: SceneMode
  onSetSceneMode: (mode: SceneMode) => void
}) {
  const fallback = useThreeFallback()
  const smallScreen = useMediaQuery(TWO_D_LAYOUT_QUERY)
  const current: '3d' | '2d' = smallScreen || fallback || sceneMode === 'chill' ? '2d' : '3d'

  const retry3d = () => {
    setTableTheme('basement')
    onSetSceneMode('classic')
    // A fresh page gets a fresh GPU context (same as the on-table notice).
    clearThreeFallback()
    if (typeof window !== 'undefined') window.location.reload()
  }

  const choose = (view: '3d' | '2d') => {
    if (view === '3d') {
      if (fallback) {
        retry3d()
        return
      }
      setTableTheme('basement')
      onSetSceneMode('classic')
      return
    }
    onSetSceneMode('chill')
  }

  const options = [
    { value: '3d' as const, title: '3D', copy: 'Sit at the table in the basement' },
    { value: '2d' as const, title: '2D', copy: 'Simple top-down table, fastest' },
  ]

  return (
    <div className="sm-view">
      <div className="sm-view-choice" role="group" aria-label="Table view">
        {options.map(option => (
          <button
            key={option.value}
            type="button"
            className={clsx('sm-view-option', current === option.value && 'is-active')}
            aria-pressed={current === option.value}
            data-table-view={option.value}
            disabled={smallScreen}
            onClick={() => choose(option.value)}
          >
            <span className="sm-view-title">{option.title}</span>
            <span className="sm-view-copy">{option.copy}</span>
          </button>
        ))}
      </div>
      {smallScreen ? (
        <p className="sm-note">3D needs a bigger screen.</p>
      ) : fallback ? (
        <div className="sm-note sm-note-warn" role="status">
          <span>3D had a graphics problem this session, so you are on 2D.</span>
          <button type="button" className="btn-subtle" onClick={retry3d}>Try 3D again</button>
        </div>
      ) : null}
    </div>
  )
}

function formatChips(amount: number): string {
  return `$${Math.round(amount).toLocaleString()}`
}

/** How the 7-2 bounty pays, in plain words. */
export function describeSevenTwoBounty(state: Pick<TableState, 'sevenTwoRuleEnabled' | 'sevenTwoBountyMode' | 'sevenTwoBountyPercent' | 'smallBlind'>): string {
  if (!state.sevenTwoRuleEnabled) return 'Off'
  if ((state.sevenTwoBountyMode ?? 'small_blind') === 'small_blind') {
    return `Each player pays ${formatChips(state.smallBlind)}`
  }
  return `${state.sevenTwoBountyPercent}% of the buy-in from each player`
}

/** Read-only rules for players who are not the host. */
export function TableRulesSummary({ state, showDrinking }: { state: TableState; showDrinking: boolean }) {
  const schedule = getBlindSchedule(state.blindSchedule)
  const minutes = state.nextBlindsUpAt
    ? Math.max(0, Math.ceil((state.nextBlindsUpAt - Date.now()) / 60_000))
    : null
  const rows: Array<[string, string]> = [
    ['Blinds', `${formatChips(state.smallBlind)} / ${formatChips(state.bigBlind)}`],
    ['Blinds go up', minutes !== null ? `${schedule.label} (next in about ${minutes} min)` : schedule.label],
    ['Starting stack', formatChips(state.startingStack)],
    ['Turn timer', `${Math.round(state.actionTimerDuration / 1000)} seconds`],
    ['Pause between hands', `${Math.round((state.autoStartDelay ?? 7000) / 1000)} seconds`],
    ['Rabbit hunting', state.rabbitHuntingEnabled ? 'On' : 'Off'],
    ['7-2 bounty', describeSevenTwoBounty(state)],
  ]
  if (showDrinking) rows.push(['Drinking', state.funModeEnabled !== false ? 'On' : 'Off'])

  return (
    <>
      <dl className="sm-summary" aria-label="Table rules">
        {rows.map(([name, value]) => (
          <div key={name} className="sm-summary-row">
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {state.pendingTableSettings ? <p className="sm-note">The host saved new rules. They start next hand.</p> : null}
    </>
  )
}
