import { afterEach, describe, expect, it } from 'vitest'
import {
  boardFromPublicStatus,
  boardName,
  boardShowsMoney,
  buildBoardModel,
  getRoomLeaderboard,
  publishRoomLeaderboard,
  subscribeRoomLeaderboard,
  type BoardSourceRow,
} from '@/lib/poker/leaderboardBoard'

const row = (name: string, wins: number, netChips: number, netCents = netChips * 100): BoardSourceRow => ({ name, wins, netChips, netCents })

describe('leaderboard chalkboard data', () => {
  afterEach(() => publishRoomLeaderboard(null))

  it('shows the top five by P&L with wins and signed dollars', () => {
    const model = buildBoardModel([
      row('Cara', 2, -40, -1250),
      row('Ana', 9, 300, 4550),
      row('Ben', 4, 120, 1200),
      row('Dev', 1, 0, 0),
      row('Eli', 3, 50, 500),
      row('Fay', 7, -500, -5000),
    ], true)
    expect(model.lines).toEqual([
      { rank: 1, name: 'Ana', wins: '9', net: '+$45.50', sign: 'up' },
      { rank: 2, name: 'Ben', wins: '4', net: '+$12', sign: 'up' },
      { rank: 3, name: 'Eli', wins: '3', net: '+$5', sign: 'up' },
      { rank: 4, name: 'Dev', wins: '1', net: '$0', sign: 'even' },
      { rank: 5, name: 'Cara', wins: '2', net: '-$12.50', sign: 'down' },
    ])
    expect(model.money).toBe(true)
  })

  it('uses chips when the table does not price them, sorted and coloured by chips', () => {
    const model = buildBoardModel([row('Ana', 1, -1200, 0), row('Ben', 2, 1500, 0)], false)
    expect(model.lines.map(line => [line.name, line.net, line.sign])).toEqual([
      ['Ben', '+1,500', 'up'],
      ['Ana', '-1,200', 'down'],
    ])
  })

  it('shares ranks on ties and shortens long names without an em dash', () => {
    const model = buildBoardModel([row('Ana', 1, 10), row('A very long nickname here', 2, 10), row('Cy', 0, -5)], true)
    expect(model.lines.map(line => line.rank)).toEqual([1, 1, 3])
    expect(boardName('A very long nickname here')).toBe('A very long...')
    expect(boardName('   ')).toBe('Player')
    expect(model.lines.every(line => !line.name.includes('\u2014'))).toBe(true)
  })

  it('keys the board on its text, so unchanged data never repaints', () => {
    const a = buildBoardModel([row('Ana', 1, 10)], true)
    const b = buildBoardModel([row('Ana', 1, 10)], true)
    const c = buildBoardModel([row('Ana', 2, 10)], true)
    expect(a.key).toBe(b.key)
    expect(c.key).not.toBe(a.key)
    expect(buildBoardModel([], true).lines).toEqual([])
  })

  it('reads the public status defensively: absent hides the board, empty shows the empty state', () => {
    expect(boardFromPublicStatus(undefined)).toBeNull()
    expect(boardFromPublicStatus({ money: true })).toBeNull()
    expect(boardFromPublicStatus({ money: false, rows: [] })?.lines).toEqual([])
    const model = boardFromPublicStatus({ money: true, rows: [row('Ana', 3, 20), null, { wins: 2 }, row('Ben', 1, -2)] })
    expect(model?.lines.map(line => line.net)).toEqual(['+$20', '-$2'])
  })

  it('prices chips only when a chip is not worth exactly a dollar', () => {
    expect(boardShowsMoney(1)).toBe(false)
    expect(boardShowsMoney(0.25)).toBe(true)
    expect(boardShowsMoney(null)).toBe(false)
  })

  it('tells listeners only when the board text changes', () => {
    const seen: Array<string | null> = []
    const stop = subscribeRoomLeaderboard(model => seen.push(model ? model.key : null))
    publishRoomLeaderboard(buildBoardModel([row('Ana', 1, 10)], true))
    publishRoomLeaderboard(buildBoardModel([row('Ana', 1, 10)], true))
    publishRoomLeaderboard(buildBoardModel([row('Ana', 2, 10)], true))
    stop()
    publishRoomLeaderboard(null)
    expect(seen).toHaveLength(3)
    expect(seen[0]).toBeNull()
    expect(getRoomLeaderboard()).toBeNull()
  })
})
