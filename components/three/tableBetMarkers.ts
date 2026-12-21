import type { ThreePlayerView } from './tableViewModel'

/**
 * What an opponent's bet on the felt is, so the 3D label can say it at a
 * glance: a call reads calm, a bet or raise gold, an all-in red.
 */
export type BetMarkerKind = 'blind' | 'call' | 'bet' | 'raise' | 'allin'

export interface BetMarker {
  kind: BetMarkerKind
  /** Short tag printed before the amount (no emojis, no punctuation games). */
  tag: string
}

export function getBetMarker(player: Pick<ThreePlayerView, 'status' | 'actionCue' | 'blindRole' | 'stack'>): BetMarker {
  if (player.status === 'all_in' || player.actionCue === 'all_in') return { kind: 'allin', tag: 'ALL IN' }
  if (player.actionCue === 'raise') return { kind: 'raise', tag: 'RAISE' }
  if (player.actionCue === 'bet') return { kind: 'bet', tag: 'BET' }
  if (player.actionCue === 'call') return { kind: 'call', tag: 'CALL' }
  // A posted blind (or the big blind's option check) is not an action yet.
  if (player.blindRole === 'big') return { kind: 'blind', tag: 'BB' }
  if (player.blindRole === 'small') return { kind: 'blind', tag: 'SB' }
  return { kind: 'bet', tag: 'BET' }
}

/** Rough on-screen box of a bet label (px) for the overlap pass, from its text length. */
export function estimateBetLabelBox(tag: string, amount: number, fontPx: number): { w: number; h: number } {
  // The characters of "$1,234", counted: this runs for every bet on every frame, and formatting it was the cost.
  const whole = Math.abs(Math.round(amount))
  let figures = 1
  for (let limit = 10; limit <= whole; limit *= 10) figures += 1
  const digits = 1 + figures + Math.floor((figures - 1) / 3) + (Math.round(amount) < 0 ? 1 : 0)
  // Tag is small caps (~0.62 em a glyph), the amount bold tabular (~0.62 em a glyph), plus padding and gap.
  const w = Math.round(tag.length * fontPx * 0.5 + digits * fontPx * 0.62 + fontPx * 1.5)
  return { w, h: Math.round(fontPx * 1.7) }
}

/** Tag text for a seat's last action cue (the overlap pass only needs its length). */
export function getBetTagForCue(cue: string): string {
  if (cue === 'all_in') return 'ALL IN'
  if (cue === 'raise') return 'RAISE'
  if (cue === 'call') return 'CALL'
  if (cue === 'bet') return 'BET'
  return 'BB'
}

/** Bet label font size (px) for the viewport width: matches the CSS clamp in table-3d.css. */
export function getBetLabelFontPx(viewportWidth: number): number {
  return Math.min(21, Math.max(15, viewportWidth * 0.011))
}

/** A bet label on screen: centred on x, bottom edge (its nib) on y. */
export interface BetLabelBox {
  x: number
  y: number
  w: number
  h: number
}

/** A label that overlaps an eye badge moves up to sit just above the badge. */
export function liftBetLabelsOffBadges(labels: BetLabelBox[], badges: ReadonlyArray<{ x: number; y: number }>, radius: number) {
  for (const label of labels) {
    for (const badge of badges) {
      if (Math.abs(label.x - badge.x) >= label.w / 2 + radius) continue
      if (badge.y + radius <= label.y - label.h || badge.y - radius >= label.y) continue
      label.y = badge.y - radius
    }
  }
}

const compareLabelYDesc = (a: BetLabelBox, b: BetLabelBox) => b.y - a.y

function boxesOverlap(a: BetLabelBox, b: BetLabelBox, gap: number) {
  return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && Math.min(a.y, b.y) > Math.max(a.y - a.h, b.y - b.h) - gap
}

function overlapArea(a: BetLabelBox, b: BetLabelBox) {
  const w = (a.w + b.w) / 2 - Math.abs(a.x - b.x)
  const h = Math.min(a.y, b.y) - Math.max(a.y - a.h, b.y - b.h)
  return w > 0 && h > 0 ? w * h : 0
}

/** Candidate nudges, cheapest first: in place, a small side step, then one row up (labels never drop below their chips). */
function buildNudges(rows: readonly number[]) {
  const list: Array<readonly [number, number, number]> = []
  for (const row of rows) {
    // Small side steps are cheap; a big sideways move would part a label from its chips.
    for (const side of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1]) list.push([side, row, Math.abs(side) * 2.6 + row])
  }
  return list.sort((a, b) => a[2] - b[2]).map(([side, row]) => [side, row] as const)
}
const NEAR_NUDGES = buildNudges([0, 1])
const FAR_NUDGES = buildNudges([2, 3])

/**
 * Places every label on its chips if it can. One that would cover another label
 * or an obstacle (a player's head, an eye badge) takes the cheapest nearby spot
 * that is clear: a little to the side, else one row up. If no near spot misses
 * the obstacles it takes the near spot that covers the least of them, so it
 * still reads as that player's bet; only then does it climb further. Nearer
 * labels (lower on screen) are placed first and keep their spot. Labels never
 * overlap each other. Deterministic for a layout.
 */
export function resolveBetLabelOverlaps(labels: BetLabelBox[], gap = 4, obstacles: readonly BetLabelBox[] = []) {
  if (labels.length === 0) return
  labels.sort(compareLabelYDesc)
  const placed: BetLabelBox[] = []
  const probe: BetLabelBox = { x: 0, y: 0, w: 0, h: 0 }
  const tryNudges = (label: BetLabelBox, nudges: ReadonlyArray<readonly [number, number]>, strict: boolean) => {
    let bestX = 0
    let bestY = 0
    let bestCover = Infinity
    for (const [side, row] of nudges) {
      probe.x = label.x + side * label.w
      probe.y = label.y - row * (label.h + gap)
      if (placed.some(other => boxesOverlap(probe, other, gap))) continue
      let cover = 0
      for (const other of obstacles) cover += overlapArea(probe, other)
      if (cover === 0) {
        label.x = probe.x
        label.y = probe.y
        return true
      }
      if (!strict && cover < bestCover) {
        bestCover = cover
        bestX = probe.x
        bestY = probe.y
      }
    }
    if (strict || bestCover === Infinity) return false
    label.x = bestX
    label.y = bestY
    return true
  }
  for (const label of labels) {
    probe.w = label.w
    probe.h = label.h
    const found = tryNudges(label, NEAR_NUDGES, true) || tryNudges(label, NEAR_NUDGES, false) || tryNudges(label, FAR_NUDGES, false)
    if (!found) {
      // Crowded beyond every nudge: stack it above the highest label it touches.
      let top = label.y
      for (const other of placed) if (Math.abs(other.x - label.x) < (other.w + label.w) / 2 + gap) top = Math.min(top, other.y - other.h - gap)
      label.y = top
    }
    placed.push(label)
  }
}
