import { describe, expect, it } from 'vitest'
import { estimateBetLabelBox, getBetMarker, liftBetLabelsOffBadges, resolveBetLabelOverlaps, type BetLabelBox } from '@/components/three/tableBetMarkers'

const overlaps = (a: BetLabelBox, b: BetLabelBox) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.min(a.y, b.y) > Math.max(a.y - a.h, b.y - b.h)

describe('3D bet labels', () => {
  it('says what the bet was', () => {
    const base = { status: 'active' as const, blindRole: null, stack: 500 }
    expect(getBetMarker({ ...base, actionCue: 'raise' })).toEqual({ kind: 'raise', tag: 'RAISE' })
    expect(getBetMarker({ ...base, actionCue: 'call' }).kind).toBe('call')
    expect(getBetMarker({ ...base, actionCue: 'bet' }).kind).toBe('bet')
    expect(getBetMarker({ ...base, actionCue: 'all_in' }).tag).toBe('ALL IN')
    // A call for the whole stack is an all-in.
    expect(getBetMarker({ ...base, status: 'all_in', actionCue: 'call' }).kind).toBe('allin')
    expect(getBetMarker({ ...base, actionCue: 'ready', blindRole: 'big' })).toEqual({ kind: 'blind', tag: 'BB' })
    expect(getBetMarker({ ...base, actionCue: 'ready', blindRole: 'small' }).tag).toBe('SB')
  })

  it('sizes the box from the text', () => {
    const small = estimateBetLabelBox('BB', 20, 16)
    const big = estimateBetLabelBox('ALL IN', 12_400, 16)
    expect(big.w).toBeGreaterThan(small.w)
    expect(big.h).toBe(small.h)
  })

  it('seven crowded labels end with no two overlapping', () => {
    const labels: BetLabelBox[] = [0, 1, 2, 3, 4, 5, 6].map(index => ({ x: 400 + index * 60, y: 330 + (index % 2) * 8, ...estimateBetLabelBox('RAISE', 450 * (index + 1), 18) }))
    resolveBetLabelOverlaps(labels)
    for (let i = 0; i < labels.length; i += 1) {
      for (let j = i + 1; j < labels.length; j += 1) expect(overlaps(labels[i]!, labels[j]!)).toBe(false)
    }
  })

  it('a label over an eye badge rides above it', () => {
    const labels: BetLabelBox[] = [{ x: 500, y: 320, w: 90, h: 30 }]
    liftBetLabelsOffBadges(labels, [{ x: 505, y: 305 }], 14)
    expect(labels[0]!.y).toBe(291)
  })
})

describe('3D bet labels and heads', () => {
  it('a label pushed up off a neighbour steps aside rather than onto a head', () => {
    const below: BetLabelBox = { x: 500, y: 340, w: 100, h: 30 }
    const label: BetLabelBox = { x: 500, y: 330, w: 100, h: 30 }
    const head: BetLabelBox = { x: 500, y: 305, w: 60, h: 60 }
    resolveBetLabelOverlaps([below, label], 4, [head])
    expect(overlaps(label, below)).toBe(false)
    expect(overlaps(label, head)).toBe(false)
    // Still beside its chips: not more than one row up.
    expect(label.y).toBeGreaterThanOrEqual(330 - 34)
  })

  it('never climbs past one row just to dodge a head', () => {
    const label: BetLabelBox = { x: 500, y: 330, w: 100, h: 30 }
    const wideHead: BetLabelBox = { x: 500, y: 340, w: 800, h: 200 }
    resolveBetLabelOverlaps([label], 4, [wideHead])
    expect(label.y).toBeGreaterThanOrEqual(330 - 34)
  })
})
