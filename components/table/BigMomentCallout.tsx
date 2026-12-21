'use client'

import type { CSSProperties } from 'react'

import { MOMENT_CALLOUT_HOLD_MS, RARE_HAND_HOLD_MS, type MomentCallout } from '@/lib/poker/bigMoments'

const RARE_KINDS = new Set(['royal_flush', 'straight_flush', 'four_of_a_kind'])

/**
 * A small text line for a big beat: "Bad beat", "Runner runner", "Cooler", or
 * the name of a rare hand. Fades in, holds, fades out (CSS, big-moments.css);
 * keyed per moment so it plays once.
 */
export function BigMomentCallout({ callout }: { callout: MomentCallout | null }) {
  if (!callout) return null
  const rare = RARE_KINDS.has(callout.kind)
  const style = { '--moment-hold': `${rare ? RARE_HAND_HOLD_MS : MOMENT_CALLOUT_HOLD_MS}ms` } as CSSProperties
  return (
    <div
      key={callout.key}
      className={`moment-callout${rare ? ' is-rare' : ''}`}
      data-kind={callout.kind}
      style={style}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="moment-callout-title">{callout.title}</span>
      {callout.detail ? <span className="moment-callout-detail">{callout.detail}</span> : null}
    </div>
  )
}
