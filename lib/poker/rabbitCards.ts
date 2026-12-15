import type { Card, TableState } from './types'

type RabbitSource = Pick<TableState, 'communityCards'> & Partial<Pick<TableState, 'phase' | 'round' | 'rabbitCards' | 'runItTwice'>>

/**
 * The rabbit cards to deal onto the board right now: the streets nobody played,
 * shown after a hand that ended by a fold, until the next deal. They sit in the
 * free board spots after the played cards and never count for any hand.
 */
export function getShownRabbitCards(state: RabbitSource): Card[] {
  if (state.phase !== 'between_hands' || state.round === 'showdown') return []
  if (state.runItTwice?.status === 'accepted') return []
  const free = Math.max(0, 5 - state.communityCards.length)
  return (state.rabbitCards ?? []).slice(0, free)
}
