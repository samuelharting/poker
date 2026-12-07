import { describe, expect, it } from 'vitest'
import { shortLedgerText } from '@/components/ui/MembershipLayer'

describe('chip change toasts are short', () => {
  it('names the player and the change', () => {
    expect(shortLedgerText('Samuel Harting removed $600 from Bot Pocket')).toBe('Pocket -$600')
    expect(shortLedgerText('Sam added $2,600 to Bot Nova')).toBe('Nova +$2,600')
    expect(shortLedgerText('Ben added $1,000 to Kolton')).toBe('Kolton +$1,000')
  })

  it('handles the host changing their own stack', () => {
    expect(shortLedgerText('Sam added $500 to their own stack')).toBe('Sam +$500')
    expect(shortLedgerText('Sam removed $200 from their own stack')).toBe('Sam -$200')
  })

  it('leaves other notices as they are', () => {
    expect(shortLedgerText('Ben rebought $1,000')).toBe('Ben rebought $1,000')
  })
})
