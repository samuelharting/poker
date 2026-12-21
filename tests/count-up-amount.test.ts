import { describe, expect, it } from 'vitest'
import { countUpValue, tweenValue } from '@/components/table/CountUpAmount'

describe('countUpValue', () => {
  it('never goes below zero when the first frame is stamped before the start', () => {
    expect(countUpValue(360, -16, 700)).toBe(0)
    expect(countUpValue(360, -400, 700)).toBe(0)
  })

  it('climbs without stepping back and lands exactly on the amount', () => {
    let last = -1
    for (let ms = 0; ms <= 700; ms += 16) {
      const shown = countUpValue(360, ms, 700)
      expect(shown).toBeGreaterThanOrEqual(last)
      expect(shown).toBeLessThanOrEqual(360)
      last = shown
    }
    expect(countUpValue(360, 700, 700)).toBe(360)
    expect(countUpValue(360, 5000, 700)).toBe(360)
  })

  it('shows the amount at once with no duration', () => {
    expect(countUpValue(1250, 0, 0)).toBe(1250)
  })
})

describe('tweenValue', () => {
  it('ticks down as well as up and stays between the two ends', () => {
    let last = Infinity
    for (let ms = 0; ms <= 480; ms += 16) {
      const shown = tweenValue(1000, 960, ms, 480)
      expect(shown).toBeLessThanOrEqual(last)
      expect(shown).toBeGreaterThanOrEqual(960)
      expect(shown).toBeLessThanOrEqual(1000)
      last = shown
    }
    expect(tweenValue(1000, 960, 480, 480)).toBe(960)
  })

  it('starts from the earlier amount (a raise from 40 to 120)', () => {
    expect(tweenValue(40, 120, -10, 480)).toBe(40)
    expect(tweenValue(40, 120, 0, 480)).toBe(40)
    expect(tweenValue(40, 120, 9999, 480)).toBe(120)
  })
})

describe('tweenValue linear', () => {
  it('keeps an even pace (a payout stream landing chip by chip)', () => {
    expect(tweenValue(0, 4000, 500, 2000, 'linear')).toBe(1000)
    expect(tweenValue(0, 4000, 1000, 2000, 'linear')).toBe(2000)
    expect(tweenValue(0, 4000, 2000, 2000, 'linear')).toBe(4000)
    // The default eases out: well ahead of the even pace at the start.
    expect(tweenValue(0, 4000, 500, 2000)).toBeGreaterThan(1500)
  })
})
