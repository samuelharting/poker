import { describe, expect, it } from 'vitest'
import { countUpValue } from '@/components/table/CountUpAmount'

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
