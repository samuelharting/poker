'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import {
  MOMENT_CALLOUT_HOLD_MS,
  RARE_HAND_HOLD_MS,
  RUNOUT_CALLOUT_DELAY_MS,
  classifyRunoutSwing,
  detectCooler,
  detectRareHand,
  getNextRunoutChangeAt,
  getPresentedBoardCount,
  getPresentedOdds,
  getStreetRevealAt,
  observeRunout,
  type MomentCallout,
  type RareHand,
  type RunoutMemory,
} from '@/lib/poker/bigMoments'
import { getHandOddsView, type HandOddsView } from '@/lib/poker/handOddsView'
import { prefersReducedMotion } from '@/lib/motion'
import type { ShowdownPresentation } from '@/lib/poker/showdown'
import type { Card, TableState } from '@/lib/poker/types'

/** What the 3D room needs to know about the big beats (DesktopPokerRoom3D `moment`). */
export interface BigMomentView {
  /** The hand whose all-in runout is being presented (turn and river: slow deal, river sweat), or null. */
  runoutHand: number | null
  /** The river of this runout turns the favourite over: it lands with weight. */
  riverHeavy: boolean
  /** Room edges: dimmed through a runout, a touch more while the river lies face down. */
  dim: 'live' | 'sweat' | null
  /** A rare hand's five cards shimmer once (key changes per moment). */
  shimmer: { key: string; cards: Card[] } | null
  /** Payout length for this pot (big pots stream), or null for the everyday payout. */
  payout: { staggerSeconds: number; flightSeconds: number; countMs: number } | null
}

export interface BigMoments {
  /** Board cards labels and the 2D board may show (null: no runout, show them all). */
  presentedBoardCount: number | null
  /**
   * Odds to show in place of the snapshot's (they wait for each card to land,
   * and stay through the showdown's first beats). undefined: leave them alone.
   */
  oddsView: HandOddsView | null | undefined
  /** The small text callout to show now, if any. */
  callout: MomentCallout | null
  view: Omit<BigMomentView, 'payout'>
}

interface MomentsMemory {
  runout: RunoutMemory | null
  /** The swing call for this hand's river (decided once, when its odds arrive). */
  swingKey: string
  swing: MomentCallout | null
  /** performance.now() when this showdown's winning hand was first lit. */
  highlightKey: string
  highlightAt: number
  rare: RareHand | null
  cooler: MomentCallout | null
}

function nowMs() {
  return typeof performance === 'undefined' ? Date.now() : performance.now()
}

/**
 * The big beats of a hand on the client clock: holds the board labels and the
 * odds until each runout card is face up, decides the river's swing call, a
 * cooler and a rare hand, and says when each shows. Every timer here only
 * re-renders; nothing is sent to the server.
 */
export function useBigMoments({
  state,
  yourId,
  isTabledRunout,
  presentation,
}: {
  state: TableState
  yourId: string
  isTabledRunout: boolean
  presentation: ShowdownPresentation
}): BigMoments {
  const memoryRef = useRef<MomentsMemory>({
    runout: null,
    swingKey: '',
    swing: null,
    highlightKey: '',
    highlightAt: 0,
    rare: null,
    cooler: null,
  })
  const [, setTick] = useState(0)
  const reducedMotion = prefersReducedMotion()
  const now = nowMs()
  const memory = memoryRef.current
  const runItTwice = state.runItTwice?.status === 'voting' || state.runItTwice?.status === 'accepted'
  const runout = observeRunout(memory.runout, {
    handNumber: state.handNumber,
    boardCount: state.communityCards.length,
    tabledRunout: isTabledRunout,
    handOdds: state.handOdds,
    runItTwice,
  }, now)
  memory.runout = runout

  const nameOf = (playerId: string) => (
    playerId === yourId ? 'You' : state.players.find(player => player.id === playerId)?.nickname ?? 'Player'
  )

  // The river's swing is known the moment its odds come in (with the card itself).
  const swingKey = `${runout.handNumber}:${runout.odds[5] ? 'river' : ''}`
  if (memory.swingKey !== swingKey) {
    memory.swingKey = swingKey
    memory.swing = runout.seen && runout.odds[5] ? classifyRunoutSwing(runout, nameOf) : null
  }

  // A true showdown's winning hand is lit: a rare hand, or a cooler (when the river told no story).
  const highlightKey = presentation.isShowdown && presentation.winningHandHighlighted
    ? `${state.handNumber}:${state.showdownAt ?? ''}`
    : ''
  if (highlightKey && memory.highlightKey !== highlightKey) {
    memory.highlightKey = highlightKey
    // A reloaded client that joins long after the highlight does not replay it.
    const lateBy = Math.max(0, presentation.elapsedMs - presentation.timing.highlightAtMs)
    memory.highlightAt = now - lateBy
    const winners = state.winners ?? []
    const board = state.communityCards
    const runItTwiceHand = state.runItTwice?.status === 'accepted'
    memory.rare = runItTwiceHand ? null : detectRareHand(state.handNumber, winners, board, nameOf)
    memory.cooler = runItTwiceHand ? null : detectCooler(
      state.handNumber,
      winners,
      state.players
        .filter(player => (player.holeCards?.length ?? 0) === 2 && player.showCards === 'both')
        .map(player => ({ playerId: player.id, holeCards: player.holeCards! })),
      board
    )
  } else if (!highlightKey && memory.highlightKey && !presentation.isShowdown) {
    memory.highlightKey = ''
    memory.rare = null
    memory.cooler = null
  }

  const handOver = state.phase !== 'in_hand'
  const live = runout.seen && !runItTwice && (
    !handOver || (presentation.isShowdown && !presentation.winningHandHighlighted)
  )
  const riverAt = getStreetRevealAt(runout, 5, reducedMotion)
  const sweat = live && riverAt !== null && now < riverAt

  const presentedBoardCount = runout.seen && !runItTwice
    ? getPresentedBoardCount(runout, state.communityCards.length, now, reducedMotion)
    : null
  const gateOdds = live && presentedBoardCount !== null
  const oddsSnapshot = gateOdds ? getPresentedOdds(runout, presentedBoardCount) : null
  // Built as if the hand were still running, so the odds stay up through the showdown's first beat.
  const heldOddsView = useMemo(
    () => oddsSnapshot
      ? getHandOddsView({ phase: 'in_hand', handNumber: oddsSnapshot.handNumber, players: state.players, handOdds: oddsSnapshot })
      : null,
    [oddsSnapshot, state.players]
  )
  const oddsView: HandOddsView | null | undefined = gateOdds
    ? heldOddsView
    : runout.seen && !runItTwice && handOver ? null : undefined

  // One callout at a time: a rare hand, then the river's swing, then a cooler.
  const swingFrom = riverAt !== null ? riverAt + RUNOUT_CALLOUT_DELAY_MS : null
  const swingShowing = memory.swing && swingFrom !== null && now >= swingFrom && now < swingFrom + MOMENT_CALLOUT_HOLD_MS
  const highlightFor = memory.highlightKey ? now - memory.highlightAt : Number.POSITIVE_INFINITY
  const rareShowing = memory.rare && highlightFor >= 0 && highlightFor < RARE_HAND_HOLD_MS
  const coolerShowing = memory.cooler && !memory.swing && highlightFor >= 0 && highlightFor < MOMENT_CALLOUT_HOLD_MS
  const callout = rareShowing ? memory.rare : swingShowing ? memory.swing : coolerShowing ? memory.cooler : null

  // Wake up for the next change on the client clock. rAF, not a timer, so a
  // stepped capture clock (performance.now faked) moves it on too.
  const pending: number[] = []
  const nextRunout = runout.seen ? getNextRunoutChangeAt(runout, now, reducedMotion) : null
  if (nextRunout !== null) pending.push(nextRunout)
  if (swingFrom !== null && memory.swing) pending.push(swingFrom, swingFrom + MOMENT_CALLOUT_HOLD_MS)
  if (memory.highlightKey && (memory.rare || memory.cooler)) {
    pending.push(memory.highlightAt + MOMENT_CALLOUT_HOLD_MS, memory.highlightAt + RARE_HAND_HOLD_MS)
  }
  const wakeAt = pending.filter(at => at > now).reduce((min, at) => Math.min(min, at), Number.POSITIVE_INFINITY)
  useEffect(() => {
    if (!Number.isFinite(wakeAt) || typeof window === 'undefined') return
    let frame = 0
    const check = () => {
      if (nowMs() >= wakeAt) setTick(tick => tick + 1)
      else frame = window.requestAnimationFrame(check)
    }
    frame = window.requestAnimationFrame(check)
    return () => window.cancelAnimationFrame(frame)
  }, [wakeAt])

  const runoutHand = live ? runout.handNumber : null
  const riverHeavy = Boolean(memory.swing)
  const dim: BigMomentView['dim'] = live ? (sweat ? 'sweat' : 'live') : null
  const shimmerRare = rareShowing ? memory.rare : null
  // One object per change, so the memoised 3D room only re-syncs when a beat moves.
  const view = useMemo(() => ({
    runoutHand,
    riverHeavy,
    dim,
    shimmer: shimmerRare ? { key: shimmerRare.key, cards: shimmerRare.cards } : null,
  }), [dim, riverHeavy, runoutHand, shimmerRare])

  return { presentedBoardCount, oddsView, callout, view }
}
