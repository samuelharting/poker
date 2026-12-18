import type { TableState } from '@/lib/poker/types'

/**
 * Copy for the out-of-chips cashier. Plain words, no promises about winning:
 * the price line next to it always says what a rebuy costs.
 */
export const REBUY_HEADLINES = [
  'Back in the game?',
  'Run it back?',
  'One more stack?',
  'The table misses you.',
  'Deal me back in?',
] as const

/** A headline for this bust. Any number works as the seed (a random draw or the hand number). */
export function pickRebuyHeadline(seed: number): string {
  const count = REBUY_HEADLINES.length
  const index = ((Math.floor(Math.abs(seed)) % count) + count) % count
  return REBUY_HEADLINES[Number.isFinite(index) ? index : 0]!
}

export interface RebuyTemptation {
  name: string
  chips: number
}

const MAX_NAME = 14

/** The biggest stack at the table that is not yours, for the "X is sitting on N chips" line. */
export function getRebuyTemptation(state: TableState, yourId: string): RebuyTemptation | null {
  let best: RebuyTemptation | null = null
  for (const player of state.players) {
    if (player.id === yourId || player.stack <= 0) continue
    if (!best || player.stack > best.chips) {
      const name = player.nickname.trim() || 'Someone'
      best = { name: name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name, chips: player.stack }
    }
  }
  return best
}

/** "has 4,502 chips.": counted as chips, never with a "$", so it can't be mistaken for cash. */
export function formatTemptationChips(temptation: RebuyTemptation): string {
  return `has ${Math.round(temptation.chips).toLocaleString('en-US')} chips.`
}

/** "Mike has 4,502 chips." */
export function formatTemptation(temptation: RebuyTemptation): string {
  return `${temptation.name} ${formatTemptationChips(temptation)}`
}
