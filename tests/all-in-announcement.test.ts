import { describe, expect, it } from 'vitest'
import { getAllInAnnouncement } from '@/components/three/allInAnnouncement'
import { createThreeTableViewModel } from '@/components/three/tableViewModel'
import type { SeatPlayer, TableState } from '@/lib/poker/types'

const seat = (id: string, seatIndex: number, extra: Partial<SeatPlayer> = {}): SeatPlayer => ({
  id, nickname: id, stack: 500, bet: 0, totalInPot: 0, status: 'active', isDealer: false, isSB: false, isBB: false,
  hasCards: true, showCards: 'none', isConnected: true, seatIndex, hasActedThisRound: true, ...extra,
})
const state = (players: SeatPlayer[]) => ({
  roomCode: '1', phase: 'in_hand', serverNow: 1, round: 'preflop', players, communityCards: [], pots: [], totalPot: 0,
  currentBet: 0, minRaise: 20, actingPlayerId: null, dealerSeatIndex: 0, smallBlind: 10, bigBlind: 20, startingStack: 1000,
  actionTimerStart: null, actionTimerDuration: 30000, rabbitHuntingEnabled: true, sevenTwoRuleEnabled: false,
  sevenTwoBountyPercent: 0, handNumber: 3, recentActions: [], lobbyPlayers: [],
}) as unknown as TableState

describe('all-in banner', () => {
  it('says the same on the phone table as in the 3D room', () => {
    const shove = (extra: Partial<SeatPlayer>) => ({ status: 'all_in' as const, stack: 0, bet: 700, lastAction: 'All-in $700', ...extra })
    const tables = [
      [seat('hero', 2), seat('b', 5)],
      [seat('hero', 2), seat('b', 5, shove({ lastActionId: 'a-3-7' }))],
      [seat('hero', 2, shove({ lastActionId: 'a-3-9' })), seat('b', 5, shove({ lastActionId: 'a-3-7' })), seat('c', 1)],
      // No action ids (an old snapshot): both score alike, the later seat from the hero wins.
      [seat('c', 1, shove({})), seat('hero', 2), seat('b', 5, shove({ lastAction: 'All-in' }))],
    ]
    for (const players of tables) for (const viewer of ['hero', 'someone-watching']) {
      const table = state(players)
      const three = createThreeTableViewModel(table, viewer).allInAnnouncement
      const flat = getAllInAnnouncement(table, viewer)
      expect(flat && { ...flat, visualSeat: 0 }).toEqual(three && { ...three, visualSeat: 0 })
    }
    expect(getAllInAnnouncement(state(tables[2]!), 'hero')).toMatchObject({ playerId: 'hero', isHero: true, amountLabel: '$700' })
  })
})
