/**
 * 2D table: how big a seat's chip pile looks next to its stack number.
 *
 * Compared with the table's starting stack, so a short stack and a big one
 * read differently at a glance:
 *   short   under 25% of the buy-in (a sad little pile, warm red number)
 *   low     under 75%
 *   mid     around the buy-in (a few stacks)
 *   big     2x the buy-in and up (tall towers)
 *   leader  the one clear chip leader at 1.25x or more (the biggest pile, gold number)
 *   none    no chips
 */
export type StackTier = 'none' | 'short' | 'low' | 'mid' | 'big' | 'leader'

/** The leader look needs a real lead: at least this much of the buy-in. */
export const LEADER_MIN_RATIO = 1.25

export function getStackTier(stack: number, startingStack: number, isLeader = false): StackTier {
  if (!(stack > 0)) return 'none'
  const base = startingStack > 0 ? startingStack : stack
  const ratio = stack / base
  if (isLeader && ratio >= LEADER_MIN_RATIO) return 'leader'
  if (ratio < 0.25) return 'short'
  if (ratio < 0.75) return 'low'
  if (ratio < 2) return 'mid'
  return 'big'
}

/**
 * The chip leader's id: the single biggest stack at the table. A tie at the
 * top (everyone on the buy-in at the start, two equal leaders) has no leader.
 */
export function getChipLeaderId(stacks: ReadonlyArray<{ id: string; stack: number }>): string | null {
  let best: { id: string; stack: number } | null = null
  let tied = false
  for (const entry of stacks) {
    if (!(entry.stack > 0)) continue
    if (!best || entry.stack > best.stack) {
      best = entry
      tied = false
    } else if (entry.stack === best.stack) {
      tied = true
    }
  }
  return best && !tied && stacks.length > 1 ? best.id : null
}
