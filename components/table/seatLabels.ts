/** How a player's name, initials, disc colour and chips are written at the table. */
import type { SeatPlayer } from '@/lib/poker/types'

const SEAT_TONES = ['burgundy', 'midnight', 'emerald', 'ivory', 'gold', 'violet'] as const

export function getMobileSeatName(player: Pick<SeatPlayer, 'isBot' | 'nickname'>): string {
  return player.isBot ? player.nickname.replace(/^Bot\s+/i, '') : player.nickname
}

/** Avatar puck colour: the player's jacket colour, or a stable pick from their id. */
export function getSeatTone(player: Pick<SeatPlayer, 'id' | 'avatar'>): string {
  const jacketColor = player.avatar?.jacketColor
  if (jacketColor) {
    return jacketColor
  }

  let hash = 0
  for (const character of player.id) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  }
  return SEAT_TONES[hash % SEAT_TONES.length]!
}

export function getSeatInitials(name: string): string {
  const words = name.replace(/^Bot\s+/i, '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return '?'
  }

  if (words.length === 1) {
    return words[0]!.slice(0, 1).toUpperCase()
  }

  return `${words[0]!.slice(0, 1)}${words[1]!.slice(0, 1)}`.toUpperCase()
}

export function formatAmount(amount: number): string {
  return `$${amount.toLocaleString()}`
}
