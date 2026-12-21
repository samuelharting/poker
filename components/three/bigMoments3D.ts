import { RUNOUT_DEAL_SCALE, getRunoutSweatMs } from '@/lib/poker/bigMoments'
import { emitTableSound } from '@/lib/audio/tableSoundBus'
import type { BigMomentView } from '@/components/table/useBigMoments'
import { BOARD_DEAL_SECONDS, type BoardRuntime } from './cardMeshes'
import { BOARD_TURN_FLIP_END, BOARD_TURN_SLIDE_END } from './dealerDeal'
import { BOARD_XS, BOARD_Z } from './tableArt'

/**
 * The 3D side of the big beats (the clock and the calls live in
 * lib/poker/bigMoments.ts and components/table/useBigMoments.ts). No camera
 * moves here: only card timing, the board's own rims and sounds.
 */

/** How much harder a river that turns the hand rocks as it lands (BoardSlot.weight). */
export const HEAVY_RIVER_WEIGHT = 1.9

export interface MomentRuntime {
  /** The moment the room was last given (DesktopPokerRoom3D `moment`). */
  view: BigMomentView | null
  /** The shimmer already started (so a re-sync never replays it). */
  shimmerKey: string
}

export function createMomentRuntime(): MomentRuntime {
  return { view: null, shimmerKey: '' }
}

/**
 * An all-in runout's turn and river, just dealt by syncBoardRuntime at scene
 * time `now` (the street's snapshot): dealt a touch slower, then left face
 * down on the felt for a beat (the sweat) so each is turned exactly on its
 * reveal beat (RUNOUT_REVEAL_MS: the odds and the hand names wait for the
 * same moment). Returns the slots it paced; their sound is played here (the
 * slide now, the turn-over when it happens) instead of the one-piece board sound.
 */
export function applyRunoutPacing(
  board: BoardRuntime,
  newSlots: readonly number[],
  now: number,
  options: { heavyRiver: boolean; reducedMotion: boolean }
): number[] {
  if (options.reducedMotion) return []
  const paced: number[] = []
  for (const index of newSlots) {
    if (index !== 3 && index !== 4) continue
    const slot = board.slots[index]
    if (!slot || slot.spreadIndex >= 0) continue
    const street = index === 3 ? 'turn' : 'river'
    slot.dealSeconds = BOARD_DEAL_SECONDS * RUNOUT_DEAL_SCALE[street]
    const naturalFaceUpMs = (slot.dealtAt - now + slot.dealSeconds * BOARD_TURN_FLIP_END) * 1000
    slot.sweatSeconds = getRunoutSweatMs(street, naturalFaceUpMs, false) / 1000
    slot.weight = street === 'river' && options.heavyRiver ? HEAVY_RIVER_WEIGHT : 1
    const x = BOARD_XS[index] ?? 0
    const slideEndsAt = slot.dealtAt + slot.dealSeconds * BOARD_TURN_SLIDE_END
    const turnedAt = slideEndsAt + slot.sweatSeconds
    emitTableSound('card_slide', slot.dealtAt - now, x, BOARD_Z)
    emitTableSound('card_flip', turnedAt - now, x, BOARD_Z)
    if (slot.weight > 1) {
      // It comes down with a soft thump on the cloth.
      emitTableSound('card_settle', turnedAt + slot.dealSeconds * (BOARD_TURN_FLIP_END - BOARD_TURN_SLIDE_END) - 0.1 - now, x, BOARD_Z)
    }
    paced.push(index)
  }
  return paced
}

function sameCard(left: { rank: string; suit: string }, right: { rank: string; suit: string }) {
  return left.rank === right.rank && left.suit === right.suit
}

/** True when `card` is one of the rare hand's five (its DOM card over the nameplate shimmers too). */
export function isShimmerCard(view: BigMomentView | null, card: { rank: string; suit: string } | null): boolean {
  if (!view?.shimmer || !card) return false
  return view.shimmer.cards.some(item => sameCard(item, card))
}

/** A rare hand: one slow pass of light along the rims of its board cards (cardMeshes getRimShimmer). */
export function syncBoardShimmer(moment: MomentRuntime, board: BoardRuntime, time: number, reducedMotion: boolean) {
  const shimmer = moment.view?.shimmer ?? null
  if (!shimmer || shimmer.key === moment.shimmerKey) return
  moment.shimmerKey = shimmer.key
  if (reducedMotion) return
  for (const slot of board.slots) {
    if (!slot.key || !slot.card.group.visible) continue
    if (shimmer.cards.some(card => `${card.rank}${card.suit}` === slot.key)) slot.shimmerAt = time
  }
}

/** Run it twice: a run's river waits this long face down before it turns (inside the 1.5 s river beat). */
export const RIT_RIVER_SWEAT_SECONDS = 0.42
/** ...and comes down a little heavier than a normal card. */
export const RIT_RIVER_WEIGHT = 1.4
/** Run it twice: the run not being dealt steps back this much (its cards stay readable). */
export const RIT_REST_DIM = 0.72

/**
 * Run it twice: a run's river (slot 4) was just launched at scene time
 * `now`: deal it a touch slower and hold it face down for a short sweat, with
 * its own slide and turn sounds. The run's result beat is a full
 * RUN_IT_TWICE_RIVER_HOLD_MS after the river beat, so it is face up well before.
 */
export function paceRunItTwiceRiver(board: BoardRuntime, now: number, row: { x: number; z: number; scale: number }) {
  const slot = board.slots[4]
  if (!slot?.key) return
  slot.dealSeconds = BOARD_DEAL_SECONDS * RUNOUT_DEAL_SCALE.turn
  slot.sweatSeconds = RIT_RIVER_SWEAT_SECONDS
  slot.weight = RIT_RIVER_WEIGHT
  const x = row.x + (BOARD_XS[4] ?? 0) * row.scale
  const turnedAt = slot.dealtAt + slot.dealSeconds * BOARD_TURN_SLIDE_END + slot.sweatSeconds
  emitTableSound('card_slide', slot.dealtAt - now, x, row.z)
  emitTableSound('card_flip', turnedAt - now, x, row.z)
}

/** Run it twice: dim the row that is waiting while the other run is dealt (both full again for the summary). */
export function setBoardRestDim(board: BoardRuntime, dim: number, time: number) {
  if (board.restDim === dim) return
  board.restDim = dim
  board.restDimAt = time
}
