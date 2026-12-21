import { describe, expect, it } from 'vitest'
import {
  buildActiveSocialByPlayer,
  buildActionButtonDescriptors,
  canAnyOpponentRespond,
  countUnreadChat,
  formatSeatStack,
  buildPlayerManagementTags,
  formatPlayerStatsSummary,
  getSpectatorRailState,
  getMobileCheckCallLabel,
  getTurnActions,
  getVisibleOwnHandDescription,
  resolveRaiseDraftAmount,
  resolveCheckFoldPreAction,
  updateTargetedQuickEmotes,
} from '@/components/table/PokerTable'
import { canSaveTableSettings } from '@/components/table/SettingsModal'
import type { Card, LobbyPlayer } from '@/lib/poker/types'

function cards(...specs: string[]): Card[] {
  return specs.map(s => {
    const rank = s.slice(0, -1) as Card['rank']
    const suitChar = s.slice(-1)
    const suit = ({ s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' } as const)[suitChar]!
    return { rank, suit }
  })
}

describe('targeted quick emojis', () => {
  it('starts with the requested defaults and promotes the newest picker choice', () => {
    const defaults = updateTargetedQuickEmotes([], '')
    expect(defaults).toEqual(['\uD83D\uDD95', '\uD83C\uDDEE\uD83C\uDDF1', '\uD83D\uDC12'])

    expect(updateTargetedQuickEmotes(defaults, '\uD83D\uDE02')).toEqual([
      '\uD83D\uDE02',
      '\uD83D\uDD95',
      '\uD83C\uDDEE\uD83C\uDDF1',
    ])
  })
})

describe('2D targeted table social overlays', () => {
  it('places a targeted emoji only on the clicked player', () => {
    const now = 10_000
    const social = buildActiveSocialByPlayer([
      {
        playerId: 'sender',
        emote: '\uD83D\uDE02',
        emoteExpiresAt: now + 2_000,
        targetPlayerId: 'target',
      },
    ], now)

    expect(social.has('sender')).toBe(false)
    expect(social.get('target')).toMatchObject({
      emote: '\uD83D\uDE02',
      emoteTargeted: true,
    })
  })

  it('keeps untargeted reactions on the sender', () => {
    const now = 10_000
    const social = buildActiveSocialByPlayer([
      {
        playerId: 'sender',
        emote: '\uD83D\uDC4B',
        emoteExpiresAt: now + 2_000,
      },
    ], now)

    expect(social.get('sender')).toMatchObject({
      emote: '\uD83D\uDC4B',
      emoteTargeted: false,
    })
  })
})

describe('PokerTable action button descriptors', () => {
  it('keeps wager actions easy to scan without changing legal action order', () => {
    expect(buildActionButtonDescriptors({
      legalActions: ['fold', 'call', 'raise', 'all_in'],
      toCall: 40,
      raiseAmount: 120,
      allInAmount: 940,
    })).toEqual([
      { key: 'call', label: 'Call', amountLabel: '$40', className: 'btn-call' },
      { key: 'raise', label: 'Raise to', amountLabel: '$120', className: 'btn-raise' },
      { key: 'all_in', label: 'All-in', amountLabel: '$940', className: 'btn-all-in' },
      { key: 'fold', label: 'Fold', className: 'btn-fold' },
    ])
  })

  it('shows check as the primary no-cost action when call is not legal', () => {
    expect(buildActionButtonDescriptors({
      legalActions: ['fold', 'check', 'raise', 'all_in'],
      toCall: 0,
      raiseAmount: 80,
      allInAmount: 1000,
    })).toEqual([
      { key: 'check', label: 'Check', className: 'btn-check' },
      { key: 'raise', label: 'Raise to', amountLabel: '$80', className: 'btn-raise' },
      { key: 'all_in', label: 'All-in', amountLabel: '$1,000', className: 'btn-all-in' },
      { key: 'fold', label: 'Fold', className: 'btn-fold' },
    ])
  })
})

describe('facing an all-in with nobody left to act', () => {
  it('offers only Fold and Call: raising or shoving again would change nothing', () => {
    const players = [
      { id: 'hero', status: 'active' as const, stack: 1000 },
      { id: 'villain', status: 'all_in' as const, stack: 0 },
      { id: 'folder', status: 'folded' as const, stack: 800 },
    ]
    expect(canAnyOpponentRespond(players, 'hero')).toBe(false)
    expect(buildActionButtonDescriptors({
      legalActions: ['fold', 'call', 'raise', 'all_in'],
      toCall: 980,
      raiseAmount: 1000,
      allInAmount: 1000,
      othersCanRespond: canAnyOpponentRespond(players, 'hero'),
    }).map(button => button.key)).toEqual(['call', 'fold'])
  })

  it('keeps Raise and All-in while another player can still act', () => {
    const players = [
      { id: 'hero', status: 'active' as const, stack: 1000 },
      { id: 'villain', status: 'all_in' as const, stack: 0 },
      { id: 'third', status: 'active' as const, stack: 500 },
    ]
    expect(canAnyOpponentRespond(players, 'hero')).toBe(true)
    expect(buildActionButtonDescriptors({
      legalActions: ['fold', 'call', 'raise', 'all_in'],
      toCall: 200,
      raiseAmount: 400,
      allInAmount: 1000,
      othersCanRespond: true,
    }).map(button => button.key)).toEqual(['call', 'raise', 'all_in', 'fold'])
  })
})

describe('betting not reopened (short all-in)', () => {
  it('offers only Fold and Call when the server says the player may not raise', () => {
    expect(getTurnActions({ stack: 900, toCall: 50, canCheck: false, canRaise: false })).toEqual(['fold', 'call'])
  })

  it('still offers All-in when it is only a call for less', () => {
    expect(getTurnActions({ stack: 30, toCall: 30, canCheck: false, canRaise: false })).toEqual(['fold', 'call', 'all_in'])
  })

  it('keeps Raise and All-in when betting is open', () => {
    expect(getTurnActions({ stack: 900, toCall: 50, canCheck: false })).toEqual(['fold', 'call', 'raise', 'all_in'])
  })
})

describe('table chat unread count', () => {
  it('counts only messages from other players newer than the last time chat was opened', () => {
    const log = [
      { playerId: 'a', createdAt: 100 },
      { playerId: 'me', createdAt: 200 },
      { playerId: 'b', createdAt: 300 },
    ]
    expect(countUnreadChat(log, 'me', 0)).toBe(2)
    expect(countUnreadChat(log, 'me', 150)).toBe(1)
    expect(countUnreadChat(log, 'me', 300)).toBe(0)
  })
})

describe('2D seat stack format', () => {
  it('never needs truncation: large stacks are shortened', () => {
    expect(formatSeatStack(9_990)).toBe('$9,990')
    expect(formatSeatStack(12_340)).toBe('$12.3K')
    expect(formatSeatStack(250_000)).toBe('$250K')
    expect(formatSeatStack(1_500_000)).toBe('$1.5M')
  })
})

describe('raise amount draft', () => {
  it('resets a new betting decision to the legal minimum', () => {
    expect(resolveRaiseDraftAmount({
      currentAmount: 240,
      effectiveMin: 80,
      maxRaise: 960,
      resetToMinimum: true,
    })).toBe(80)
  })

  it('preserves a chosen size during the same decision while keeping it legal', () => {
    expect(resolveRaiseDraftAmount({
      currentAmount: 240,
      effectiveMin: 80,
      maxRaise: 960,
      resetToMinimum: false,
    })).toBe(240)

    expect(resolveRaiseDraftAmount({
      currentAmount: 240,
      effectiveMin: 60,
      maxRaise: 150,
      resetToMinimum: false,
    })).toBe(150)
  })

  it('uses the all-in maximum when it is below the normal minimum', () => {
    expect(resolveRaiseDraftAmount({
      currentAmount: 200,
      effectiveMin: 35,
      maxRaise: 35,
      resetToMinimum: true,
    })).toBe(35)
  })
})

describe('check/fold pre-action', () => {
  it('checks for free and folds when facing a bet', () => {
    expect(resolveCheckFoldPreAction(['fold', 'check', 'raise'])).toBe('check')
    expect(resolveCheckFoldPreAction(['fold', 'call', 'raise'])).toBe('fold')
    expect(resolveCheckFoldPreAction([])).toBeNull()
  })
})

describe('mobile check/call label', () => {
  it('shows only the action that is currently legal', () => {
    expect(getMobileCheckCallLabel('call')).toBe('CALL')
    expect(getMobileCheckCallLabel('check')).toBe('CHECK')
    expect(getMobileCheckCallLabel()).toBe('CHECK / CALL')
  })
})

describe('getVisibleOwnHandDescription', () => {
  it('describes a pocket pair before the board is dealt', () => {
    expect(getVisibleOwnHandDescription(
      cards('As', 'Ah'),
      []
    )).toBe('Pair of Aces')
  })

  it('describes the best live hand from hole cards and the board', () => {
    expect(getVisibleOwnHandDescription(
      cards('As', 'Kh'),
      cards('Qd', 'Jc', 'Th')
    )).toBe('Straight, Ace-high')
  })

  it('describes a straight that is entirely on the board', () => {
    expect(getVisibleOwnHandDescription(
      cards('As', 'Kh'),
      cards('9d', '8c', '7h', '6s', '5d')
    )).toBe('Straight, Nine-high')
  })

  it('describes two pair that is entirely on the board', () => {
    expect(getVisibleOwnHandDescription(
      cards('As', 'Qh'),
      cards('Kd', 'Kc', '8h', '8s', '3d')
    )).toBe('Two Pair, Kings and Eights')
  })
})

function makeLobbyPlayer(overrides: Partial<LobbyPlayer> = {}): LobbyPlayer {
  return {
    id: 'p1',
    nickname: 'Alice',
    stack: 1000,
    status: 'waiting',
    isConnected: true,
    isSeated: true,
    isSpectator: false,
    ...overrides,
  }
}

describe('settings and player management helpers', () => {
  it('labels roster rows with operational tags', () => {
    expect(buildPlayerManagementTags(makeLobbyPlayer({ id: 'host' }), {
      yourId: 'host',
    })).toEqual(['You', 'Seated'])

    expect(buildPlayerManagementTags(makeLobbyPlayer({
      id: 'bot_1',
      isBot: true,
      isConnected: false,
      status: 'disconnected',
    }), {
      yourId: 'host',
    })).toEqual(['Bot', 'Seated', 'Away'])

    expect(buildPlayerManagementTags(makeLobbyPlayer({
      isSeated: false,
      isSpectator: true,
      status: 'spectating',
    }), {
      yourId: 'host',
    })).toEqual(['Spectator'])
  })

  it('requires chips before a spectator can take a seat', () => {
    expect(getSpectatorRailState(makeLobbyPlayer({
      stack: 0,
      isSeated: false,
      isSpectator: true,
      status: 'spectating',
    }), true)).toEqual({
      canTakeSeat: false,
      actionLabel: undefined,
      message: 'Out of chips.',
    })

    expect(getSpectatorRailState(makeLobbyPlayer({
      stack: 500,
      isSeated: false,
      isSpectator: true,
      status: 'spectating',
    }), true)).toEqual({
      canTakeSeat: true,
      actionLabel: 'Take seat',
      message: 'A seat is open: sit in from the next hand.',
    })
  })

  it('only offers a seat from the rail when one is free', () => {
    const rail = makeLobbyPlayer({ stack: 500, isSeated: false, isSpectator: true, status: 'spectating' })
    expect(getSpectatorRailState(rail, true, { openSeats: 0 })).toEqual({
      canTakeSeat: false,
      actionLabel: undefined,
      message: 'Table is full. You are watching until a seat opens.',
    })
    expect(getSpectatorRailState(rail, true, { openSeats: 2 })?.canTakeSeat).toBe(true)
    // Still in the chair (moving to the rail after this hand): no Take seat.
    expect(getSpectatorRailState({ ...rail, isSeated: true }, true, { openSeats: 3 })).toEqual({
      canTakeSeat: false,
      actionLabel: undefined,
      message: 'Moving to the rail after this hand.',
    })
  })

  it('allows any connected player to save table settings between hands', () => {
    expect(canSaveTableSettings({
      isConnected: true,
      hasSettingsChanges: true,
      phase: 'between_hands',
    })).toBe(true)
  })

  it('allows table-setting saves during a hand so the server can queue them', () => {
    expect(canSaveTableSettings({
      isConnected: true,
      hasSettingsChanges: true,
      phase: 'in_hand',
    })).toBe(true)

    expect(canSaveTableSettings({
      isConnected: true,
      hasSettingsChanges: true,
      phase: 'between_hands',
    })).toBe(true)
  })
})

describe('player stats summary', () => {
  it('formats fold percentage, games played, and games won for the opponent panel', () => {
    expect(formatPlayerStatsSummary({
      handsPlayed: 12,
      folds: 3,
      wins: 5,
      totalWon: 1400,
      foldRate: 0.25,
    })).toEqual([
      { label: 'Fold', value: '25%' },
      { label: 'Games', value: '12' },
      { label: 'Won', value: '5' },
    ])
  })

  it('uses zeroed public stats when a player has not played yet', () => {
    expect(formatPlayerStatsSummary(undefined)).toEqual([
      { label: 'Fold', value: '0%' },
      { label: 'Games', value: '0' },
      { label: 'Won', value: '0' },
    ])
  })
})
