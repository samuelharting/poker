import type { SeatPlayer, TableState } from '@/lib/poker/types'

/**
 * Who just went all in, for the banner. Apart from the 3D room's view model
 * (tableViewModel.ts, which uses it too) because phones show the banner and
 * must not download the rest of that file.
 */

export type ThreeActionCue = 'ready' | 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in'

export interface ThreeAllInAnnouncement {
  actionKey: string
  playerId: string
  nickname: string
  visualSeat: number
  amountLabel: string | null
  isHero: boolean
}

/** The parts of a seat the banner reads (ThreePlayerView has them all). */
interface AnnouncedPlayer {
  id: string
  nickname: string
  visualSeat: number
  isHero: boolean
  bet: number
  actionCue: ThreeActionCue
  actionKey: string
  lastAction?: string
  lastActionId?: string
}

export function createAllInAnnouncement(players: AnnouncedPlayer[]): ThreeAllInAnnouncement | null {
  const latestPlayer = players.reduce<AnnouncedPlayer | null>((latest, player) => {
    if (player.actionCue !== 'all_in' || !player.actionKey) {
      return latest
    }

    if (!latest) {
      return player
    }

    return getActionOrderScore(player) >= getActionOrderScore(latest) ? player : latest
  }, null)

  if (!latestPlayer) {
    return null
  }

  return {
    actionKey: latestPlayer.actionKey,
    playerId: latestPlayer.id,
    nickname: latestPlayer.nickname,
    visualSeat: latestPlayer.visualSeat,
    amountLabel: getAllInAmountLabel(latestPlayer),
    isHero: latestPlayer.isHero,
  }
}

function getActionOrderScore(player: AnnouncedPlayer): number {
  const source = player.lastActionId || player.actionKey
  const numericParts = source.match(/\d+/g)

  if (!numericParts?.length) {
    return 0
  }

  return numericParts
    .slice(-3)
    .reduce((score, part) => score * 1000 + Number(part), 0)
}

function getAllInAmountLabel(player: AnnouncedPlayer): string | null {
  const amountMatch = player.lastAction?.match(/\$([0-9][0-9,]*)/)

  if (amountMatch?.[1]) {
    return `$${amountMatch[1]}`
  }

  if (player.bet > 0) {
    return `$${player.bet.toLocaleString()}`
  }

  return null
}

/** The same banner straight from the table state (the 2D table has no 3D view model). */
export function getAllInAnnouncement(state: TableState, yourId: string): ThreeAllInAnnouncement | null {
  const heroSeat = state.players.find(player => player.id === yourId)?.seatIndex ?? 0
  return createAllInAnnouncement(state.players
    .map(player => {
      const actionCue = player.lastAction ? getActionCue(player.lastAction) : 'ready'
      return {
        id: player.id,
        nickname: player.nickname,
        visualSeat: getVisualSeat(player.seatIndex, heroSeat),
        isHero: player.id === yourId,
        bet: player.bet,
        actionCue,
        actionKey: getPlayerAnimationKey(player, actionCue, state),
        lastAction: player.lastAction,
        lastActionId: player.lastActionId,
      }
    })
    .sort((a, b) => a.visualSeat - b.visualSeat))
}

export function getPlayerAnimationKey(
  player: SeatPlayer,
  actionCue: ThreeActionCue,
  state: TableState
) {
  if (!player.lastAction || actionCue === 'ready') {
    return ''
  }

  if (player.lastActionId) {
    return `${player.id}:${player.lastActionId}`
  }

  if (!player.hasActedThisRound && player.status !== 'folded' && player.status !== 'all_in') {
    return ''
  }

  return `${player.id}:legacy:${state.handNumber}:${state.round ?? 'none'}:${player.lastAction}:${player.bet}:${player.status}`
}

export function getVisualSeat(playerSeatIndex: number, heroSeatIndex: number): number {
  return (playerSeatIndex - heroSeatIndex + 8) % 8
}

export function getActionCue(lastAction: string): ThreeActionCue {
  const normalized = lastAction.toLowerCase()

  if (normalized.includes('fold')) {
    return 'fold'
  }

  if (normalized.includes('check')) {
    return 'check'
  }

  if (normalized.includes('all-in') || normalized.includes('all in')) {
    return 'all_in'
  }

  if (normalized.includes('call')) {
    return 'call'
  }

  if (normalized.includes('raise')) {
    return 'raise'
  }

  if (normalized.includes('bet')) {
    return 'bet'
  }

  return 'ready'
}
