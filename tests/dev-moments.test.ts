import { describe, expect, it } from 'vitest'
import { buildDevRunoutScript, DEV_MOMENT_PRESETS, parseCard } from '@/lib/poker/devMoments'
import {
  classifyRunoutSwing,
  createRunoutMemory,
  detectCooler,
  detectRareHand,
  observeRunout,
} from '@/lib/poker/bigMoments'
import { ALL_IN_RUNOUT_FLOP_MS, ALL_IN_RUNOUT_RIVER_MS, ALL_IN_RUNOUT_TABLED_MS, ALL_IN_RUNOUT_TURN_MS } from '@/lib/poker/engine'
import type { SeatPlayer, TableState } from '@/lib/poker/types'

function seat(id: string, seatIndex: number): SeatPlayer {
  return {
    id,
    nickname: id,
    stack: 2000,
    bet: 0,
    totalInPot: 0,
    status: 'active',
    isDealer: false,
    isSB: false,
    isBB: false,
    hasCards: true,
    showCards: 'none',
    isConnected: true,
    seatIndex,
    hasActedThisRound: false,
  }
}

function table(): TableState {
  return {
    roomCode: 'DEV',
    phase: 'between_hands',
    serverNow: 1,
    round: 'preflop',
    players: [seat('bot-a', 0), seat('me', 2), seat('bot-b', 4)],
    communityCards: [],
    pots: [],
    totalPot: 0,
    currentBet: 0,
    minRaise: 20,
    actingPlayerId: null,
    dealerSeatIndex: 0,
    smallBlind: 10,
    bigBlind: 20,
    startingStack: 2000,
    actionTimerStart: null,
    actionTimerDuration: 30000,
    rabbitHuntingEnabled: false,
    sevenTwoRuleEnabled: false,
    sevenTwoBountyPercent: 0,
    handNumber: 7,
    recentActions: [],
    lobbyPlayers: [],
  }
}

/** Plays a script through the same memory the table keeps. */
function replay(steps: ReturnType<typeof buildDevRunoutScript>) {
  let memory = createRunoutMemory(steps[0]?.state.handNumber ?? 0)
  for (const step of steps) {
    const state = step.state
    memory = observeRunout(memory, {
      handNumber: state.handNumber,
      boardCount: state.communityCards.length,
      tabledRunout: state.phase === 'in_hand' && state.players.filter(player => player.status === 'all_in').length >= 2,
      handOdds: state.handOdds,
      runItTwice: state.runItTwice?.status === 'accepted',
    }, step.atMs)
  }
  return memory
}

describe('dev big-moment scripts', () => {
  it('parses card codes', () => {
    expect(parseCard('As')).toEqual({ rank: 'A', suit: 'spades' })
    expect(parseCard('10h')).toEqual({ rank: 'T', suit: 'hearts' })
    expect(parseCard('9d')).toEqual({ rank: '9', suit: 'diamonds' })
    expect(() => parseCard('Zx')).toThrow()
  })

  it('every preset uses 7 different cards per run', () => {
    for (const [name, preset] of Object.entries(DEV_MOMENT_PRESETS)) {
      for (const board of [preset.board!, preset.secondBoard].filter(Boolean) as string[][]) {
        const codes = [...preset.hands![0], ...preset.hands![1], ...board].map(code => code.toLowerCase())
        expect(new Set(codes).size, name).toBe(9)
      }
    }
  })

  it('replays the server pacing: tabled, flop, turn, river, then the showdown', () => {
    const steps = buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS.badbeat)
    expect(steps.map(step => step.state.communityCards.length)).toEqual([0, 3, 4, 5, 5])
    expect(steps.map(step => step.atMs)).toEqual([
      0,
      ALL_IN_RUNOUT_TABLED_MS,
      ALL_IN_RUNOUT_TABLED_MS + ALL_IN_RUNOUT_FLOP_MS,
      ALL_IN_RUNOUT_TABLED_MS + ALL_IN_RUNOUT_FLOP_MS + ALL_IN_RUNOUT_TURN_MS,
      ALL_IN_RUNOUT_TABLED_MS + ALL_IN_RUNOUT_FLOP_MS + ALL_IN_RUNOUT_TURN_MS + ALL_IN_RUNOUT_RIVER_MS,
    ])
    const last = steps[steps.length - 1]!
    expect(last.showdown).toBe(true)
    expect(last.state.phase).toBe('between_hands')
    expect(last.state.winners?.map(winner => winner.playerId)).toEqual(['bot-a'])
    // Odds ride every in-hand step, as the server sends them.
    expect(steps.slice(0, -1).every(step => step.state.handOdds?.mode === 'all_in')).toBe(true)
  })

  it('plays the hero and the next seat; the rest have folded with no cards', () => {
    const [first] = buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS.plain)
    const byId = new Map(first!.state.players.map(player => [player.id, player]))
    expect(byId.get('me')?.status).toBe('all_in')
    expect(byId.get('me')?.holeCards?.length).toBe(2)
    expect(byId.get('bot-a')?.status).toBe('all_in')
    expect(byId.get('bot-b')?.status).toBe('folded')
    expect(byId.get('bot-b')?.holeCards).toBeUndefined()
    expect(byId.get('bot-b')?.hasCards).toBe(false)
  })

  it('starts from the street the money went in', () => {
    const steps = buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS.runner)
    expect(steps.map(step => step.state.communityCards.length)).toEqual([3, 4, 5, 5])
  })

  it('the bad beat and runner presets read as their callouts', () => {
    const nameOf = (id: string) => id
    const badbeat = replay(buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS.badbeat))
    expect(classifyRunoutSwing(badbeat, nameOf)?.kind).toBe('bad_beat')
    const runner = replay(buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS.runner))
    expect(classifyRunoutSwing(runner, nameOf)?.kind).toBe('runner_runner')
    const plain = replay(buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS.plain))
    expect(classifyRunoutSwing(plain, nameOf)).toBeNull()
  })

  it('the cooler and rare-hand presets are found at the showdown', () => {
    const nameOf = (id: string) => id
    const showdown = (name: string) => buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS[name]).at(-1)!.state
    const cooler = showdown('cooler')
    expect(detectCooler(cooler.handNumber, cooler.winners!, cooler.players.map(player => ({ playerId: player.id, holeCards: player.holeCards ?? [] })), cooler.communityCards)?.kind).toBe('cooler')
    for (const [name, title] of [['quads', 'Four of a kind'], ['straightflush', 'Straight flush'], ['royal', 'Royal flush']] as const) {
      const state = showdown(name)
      expect(detectRareHand(state.handNumber, state.winners!, state.communityCards, nameOf)?.title, name).toBe(title)
    }
  })

  it('run it twice: two boards from the tabled flop, split between the runs', () => {
    const steps = buildDevRunoutScript(table(), 'me', DEV_MOMENT_PRESETS.twice)
    expect(steps).toHaveLength(2)
    const rit = steps[1]!.state.runItTwice!
    expect(rit.status).toBe('accepted')
    expect(rit.sharedCardCount).toBe(3)
    expect(rit.boards?.map(board => board.winners.map(winner => winner.playerId))).toEqual([['me'], ['bot-a']])
    const total = (steps[1]!.state.winners ?? []).reduce((sum, winner) => sum + winner.amount, 0)
    expect(total).toBe(steps[0]!.state.totalPot)
  })

  it('needs two seats', () => {
    const lonely = { ...table(), players: [seat('me', 0)] }
    expect(buildDevRunoutScript(lonely, 'me')).toEqual([])
  })
})
