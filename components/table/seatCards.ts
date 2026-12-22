import type { Card, SeatPlayer } from '@/lib/poker/types'


export function formatWinnerPaymentLabel(nickname: string, venmoUsername?: string): string {
  return venmoUsername ? `${nickname} ${venmoUsername}` : nickname
}

export function getVisibleSeatCards(
  showCards: SeatPlayer['showCards'],
  holeCards: Card[] | undefined
): { left: Card | null; right: Card | null } {
  const cards = holeCards ?? []

  if (cards.length === 0) {
    return { left: null, right: null }
  }

  if (showCards === 'both') {
    return {
      left: cards[0] ?? null,
      right: cards[1] ?? cards[0] ?? null,
    }
  }

  if (showCards === 'left') {
    return {
      left: cards[0] ?? null,
      right: null,
    }
  }

  if (showCards === 'right') {
    return {
      left: null,
      right: cards.length === 1 ? cards[0] ?? null : cards[1] ?? null,
    }
  }

  return { left: null, right: null }
}
