import type { BettingRound, GamePhase, ShowCardsMode } from './types'

// Let a final community-card runout finish before the hole-card reveal begins.
export const SHOWDOWN_INTRO_DURATION_MS = 900
export const SHOWDOWN_MAX_CARD_REVEAL_STEP_MS = 160
export const SHOWDOWN_MIN_CARD_REVEAL_STEP_MS = 64
export const SHOWDOWN_MAX_CARD_REVEAL_SPAN_MS = 960
// The winner lights up (and the 3D pot starts shipping) as the last hole
// card finishes flipping, not a long beat later.
export const SHOWDOWN_POST_REVEAL_PAUSE_MS = 200
export const SHOWDOWN_WINNING_HAND_HOLD_MS = 420
export const SHOWDOWN_PAYOUT_TRAVEL_MS = 850
// Hold the result long enough to enjoy it: with the buffer the next deal comes
// at least ~2.5s after the pot starts moving to the winner.
export const SHOWDOWN_RESULT_HOLD_MS = 1_000
export const SHOWDOWN_AUTO_START_BUFFER_MS = 400
// Run it twice is a paced show that every screen (2D, 3D) and the server's
// next-hand hold read from one timeline (getRunItTwiceTimeline), measured
// from showdownAt (the moment both players said yes):
//   intro (the hands flip face up: the vote was blind) -> run 1 street by street -> run 1 winner -> run 2 the same -> summary.
export const RUN_IT_TWICE_INTRO_MS = 800
/** "Run 2" lights up this long before its first card lands. */
export const RUN_IT_TWICE_RUN_LEAD_MS = 400
/** The three flop cards of one run land this far apart. */
export const RUN_IT_TWICE_FLOP_CARD_STEP_MS = 150
/** How long each street sits before the next one lands: brisk flop, slower turn, the river is the sweat. */
export const RUN_IT_TWICE_FLOP_HOLD_MS = 800
export const RUN_IT_TWICE_TURN_HOLD_MS = 1_000
export const RUN_IT_TWICE_RIVER_HOLD_MS = 1_500
/** Each run's winner is called out and held this long. */
export const RUN_IT_TWICE_RUN_RESULT_HOLD_MS = 1_500
/** The final "who got what" summary, before the next deal. */
export const RUN_IT_TWICE_SUMMARY_HOLD_MS = 2_000
/** One card's flip once it lands (2D CSS reads this; 3D should match it). */
export const RUN_IT_TWICE_CARD_FLIP_MS = 520

export type ShowdownStage =
  | 'idle'
  | 'intro'
  | 'reveal'
  | 'highlight'
  | 'payout'
  | 'result'
  | 'complete'

export interface ShowdownStateLike {
  phase: GamePhase
  round: BettingRound | null
  winners?: readonly unknown[]
}

export interface ShowdownRevealOffset {
  playerId: string
  cardIndex: 0 | 1
  order: number
  offsetMs: number
}

export interface ShowdownTiming {
  participantCount: number
  cardCount: number
  revealStartMs: number
  revealStepMs: number
  lastRevealMs: number
  highlightAtMs: number
  payoutAtMs: number
  resultAtMs: number
  completeAtMs: number
  totalDurationMs: number
}

export interface ShowdownPresentationInput extends ShowdownStateLike {
  showdownAt?: number | null
  serverNow?: number | null
  timeSinceSnapshotMs?: number
  participantIds: readonly string[]
  runItTwiceSharedCardCount?: number | null
}

export interface ShowdownPresentation {
  isShowdown: boolean
  stage: ShowdownStage
  elapsedMs: number
  timing: ShowdownTiming
  revealOffsets: ShowdownRevealOffset[]
  revealedCardCounts: Readonly<Record<string, 0 | 1 | 2>>
  winningHandHighlighted: boolean
  payoutStarted: boolean
  resultsVisible: boolean
  complete: boolean
  nextTransitionAtMs: number | null
  /** An accepted run it twice: where its paced show is (same clock as above). */
  runItTwice?: RunItTwiceProgress | null
}

/** Card visibility to use at an existing table seat during the reveal. */
export function getShowdownRevealMode(
  presentation: ShowdownPresentation,
  playerId: string
): ShowCardsMode | null {
  if (!presentation.isShowdown) {
    return null
  }

  const revealedCount = presentation.revealedCardCounts[playerId]
  if (revealedCount === undefined) {
    return null
  }

  if (revealedCount === 0) return 'none'
  if (revealedCount === 1) return 'left'
  return 'both'
}

/**
 * A resolved showdown keeps `round` set to `showdown`. Fold-ended hands clear
 * the round, so this predicate deliberately excludes uncontested wins.
 */
export function isTrueShowdown(state: ShowdownStateLike): boolean {
  return (
    state.phase === 'between_hands' &&
    state.round === 'showdown' &&
    Boolean(state.winners?.length)
  )
}

/**
 * Converts an authoritative snapshot clock into elapsed showdown time. The
 * optional third argument lets a client advance the clock after receiving the
 * snapshot without comparing its wall clock to the server's wall clock.
 */
export function getSynchronizedShowdownElapsedMs(
  showdownAt: number | null | undefined,
  serverNow: number | null | undefined,
  timeSinceSnapshotMs = 0
): number {
  if (!Number.isFinite(showdownAt) || !Number.isFinite(serverNow)) {
    return 0
  }

  const safeTimeSinceSnapshot = Number.isFinite(timeSinceSnapshotMs)
    ? Math.max(0, timeSinceSnapshotMs)
    : 0

  return Math.max(0, (serverNow as number) - (showdownAt as number) + safeTimeSinceSnapshot)
}

export type RunItTwiceStreet = 'flop' | 'turn' | 'river'

export type RunItTwiceBeatKind = 'intro' | 'lead' | 'street' | 'result' | 'summary' | 'done'

export interface RunItTwiceBeat {
  kind: RunItTwiceBeatKind
  /** 0 = run 1, 1 = run 2; null for the intro, summary and done. */
  run: 0 | 1 | null
  street: RunItTwiceStreet | null
  atMs: number
}

export interface RunItTwiceTimeline {
  sharedCardCount: number
  /** Per run, per board card index (0-4): when that card lands face up. Shared cards: 0. */
  cardAtMs: [number[], number[]]
  /** Per run: when the run is decided and its winner is called out. */
  runResultAtMs: [number, number]
  summaryAtMs: number
  completeAtMs: number
  /** Every beat in order (the last is 'done' at completeAtMs). */
  beats: RunItTwiceBeat[]
}

export interface RunItTwiceProgress {
  beat: RunItTwiceBeat
  /** Cards of each run's board that have landed (shared cards included). */
  visibleCardCounts: [number, number]
  /** Which runs have been decided (winner called out). */
  runDecided: [boolean, boolean]
  /** The run being dealt or called out right now, or null (intro, summary). */
  activeRun: 0 | 1 | null
  summary: boolean
  complete: boolean
  /** Next moment anything on screen changes (ms since showdownAt), or null. */
  nextChangeAtMs: number | null
}

function safeSharedCardCount(sharedCardCount: number | null | undefined): number {
  return Number.isFinite(sharedCardCount)
    ? Math.max(0, Math.min(5, Math.floor(sharedCardCount as number)))
    : 0
}

/**
 * The one run-it-twice clock (ms since showdownAt). Pure and deterministic, so
 * every client, a reloaded client and the server agree on every beat.
 */
export function getRunItTwiceTimeline(sharedCardCount: number | null | undefined): RunItTwiceTimeline {
  const shared = safeSharedCardCount(sharedCardCount)
  const beats: RunItTwiceBeat[] = [{ kind: 'intro', run: null, street: null, atMs: 0 }]
  const cardAtMs: [number[], number[]] = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]
  const runResultAtMs: [number, number] = [0, 0]
  let clock = RUN_IT_TWICE_INTRO_MS

  for (const run of [0, 1] as const) {
    if (run === 1) {
      beats.push({ kind: 'lead', run, street: null, atMs: clock })
      clock += RUN_IT_TWICE_RUN_LEAD_MS
    }
    if (shared < 3) {
      beats.push({ kind: 'street', run, street: 'flop', atMs: clock })
      for (let index = 0; index < 3; index += 1) {
        cardAtMs[run][index] = clock + index * RUN_IT_TWICE_FLOP_CARD_STEP_MS
      }
      clock += RUN_IT_TWICE_FLOP_HOLD_MS
    }
    if (shared < 4) {
      beats.push({ kind: 'street', run, street: 'turn', atMs: clock })
      cardAtMs[run][3] = clock
      clock += RUN_IT_TWICE_TURN_HOLD_MS
    }
    if (shared < 5) {
      beats.push({ kind: 'street', run, street: 'river', atMs: clock })
      cardAtMs[run][4] = clock
      clock += RUN_IT_TWICE_RIVER_HOLD_MS
    }
    runResultAtMs[run] = clock
    beats.push({ kind: 'result', run, street: null, atMs: clock })
    clock += RUN_IT_TWICE_RUN_RESULT_HOLD_MS
  }

  const summaryAtMs = clock
  beats.push({ kind: 'summary', run: null, street: null, atMs: summaryAtMs })
  const completeAtMs = summaryAtMs + RUN_IT_TWICE_SUMMARY_HOLD_MS
  beats.push({ kind: 'done', run: null, street: null, atMs: completeAtMs })

  return { sharedCardCount: shared, cardAtMs, runResultAtMs, summaryAtMs, completeAtMs, beats }
}

/** Where the run-it-twice show is at `elapsedMs` (ms since showdownAt). */
export function getRunItTwiceProgress(
  timeline: RunItTwiceTimeline,
  elapsedMs: number
): RunItTwiceProgress {
  const at = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : timeline.completeAtMs
  let beat = timeline.beats[0]!
  for (const candidate of timeline.beats) {
    if (candidate.atMs <= at) beat = candidate
  }
  const visible = (run: 0 | 1) => timeline.cardAtMs[run].filter(cardAt => cardAt <= at).length
  const changes = [
    ...timeline.beats.map(candidate => candidate.atMs),
    ...timeline.cardAtMs[0],
    ...timeline.cardAtMs[1],
  ].filter(changeAt => changeAt > at)

  return {
    beat,
    visibleCardCounts: [visible(0), visible(1)],
    runDecided: [at >= timeline.runResultAtMs[0], at >= timeline.runResultAtMs[1]],
    activeRun: beat.run,
    summary: at >= timeline.summaryAtMs,
    complete: at >= timeline.completeAtMs,
    nextChangeAtMs: changes.length > 0 ? Math.min(...changes) : null,
  }
}

/** When one card of a run-it-twice board lands (shared cards are already down). */
export function getRunItTwiceCardDelayMs(
  boardIndex: number,
  cardIndex: number,
  sharedCardCount: number
): number {
  const timeline = getRunItTwiceTimeline(sharedCardCount)
  const run = boardIndex > 0 ? 1 : 0
  const index = Math.max(0, Math.min(4, Math.floor(cardIndex)))
  return timeline.cardAtMs[run][index] ?? 0
}

/** When a run-it-twice board is decided and its winner is called out. */
export function getRunItTwiceBoardResultMs(boardIndex: number, sharedCardCount: number): number {
  return getRunItTwiceTimeline(sharedCardCount).runResultAtMs[boardIndex > 0 ? 1 : 0]
}

export interface ShowdownTimingOptions {
  /** Set for an accepted run it twice: the payout waits for run 2 to land. */
  runItTwiceSharedCardCount?: number | null
}

export function getShowdownTiming(
  participantCount: number,
  options: ShowdownTimingOptions = {}
): ShowdownTiming {
  const safeParticipantCount = Number.isFinite(participantCount)
    ? Math.max(0, Math.floor(participantCount))
    : 0
  const cardCount = safeParticipantCount * 2
  const intervalCount = Math.max(0, cardCount - 1)
  const revealStepMs = intervalCount === 0
    ? SHOWDOWN_MAX_CARD_REVEAL_STEP_MS
    : Math.max(
      SHOWDOWN_MIN_CARD_REVEAL_STEP_MS,
      Math.min(
        SHOWDOWN_MAX_CARD_REVEAL_STEP_MS,
        Math.floor(SHOWDOWN_MAX_CARD_REVEAL_SPAN_MS / intervalCount)
      )
    )
  const lastRevealMs = cardCount === 0
    ? SHOWDOWN_INTRO_DURATION_MS
    : SHOWDOWN_INTRO_DURATION_MS + intervalCount * revealStepMs
  const runItTwiceShared = options.runItTwiceSharedCardCount
  const runItTwice = typeof runItTwiceShared === 'number' && Number.isFinite(runItTwiceShared)
    ? getRunItTwiceTimeline(runItTwiceShared)
    : null
  const highlightAtMs = Math.max(
    lastRevealMs + SHOWDOWN_POST_REVEAL_PAUSE_MS,
    runItTwice ? runItTwice.runResultAtMs[1] : 0
  )
  // Run it twice pays each run as it is decided; the table-wide payout and
  // result stages are the summary, and the show ends after it.
  const payoutAtMs = runItTwice
    ? Math.max(highlightAtMs, runItTwice.summaryAtMs)
    : highlightAtMs + SHOWDOWN_WINNING_HAND_HOLD_MS
  const resultAtMs = runItTwice ? payoutAtMs : payoutAtMs + SHOWDOWN_PAYOUT_TRAVEL_MS
  const completeAtMs = runItTwice
    ? Math.max(resultAtMs, runItTwice.completeAtMs)
    : resultAtMs + SHOWDOWN_RESULT_HOLD_MS

  return {
    participantCount: safeParticipantCount,
    cardCount,
    revealStartMs: SHOWDOWN_INTRO_DURATION_MS,
    revealStepMs,
    lastRevealMs,
    highlightAtMs,
    payoutAtMs,
    resultAtMs,
    completeAtMs,
    totalDurationMs: completeAtMs,
  }
}

/** The minimum between-hands hold PartyKit should use for this showdown. */
export function getShowdownMinimumDurationMs(
  participantCount: number,
  options: ShowdownTimingOptions = {}
): number {
  return getShowdownTiming(participantCount, options).totalDurationMs + SHOWDOWN_AUTO_START_BUFFER_MS
}

/**
 * Run it twice: the vote is blind, so the hands flip here, right after the
 * accept, all inside the intro beat, before Run 1's first card lands.
 */
export const RUN_IT_TWICE_REVEAL_START_MS = 120
export const RUN_IT_TWICE_REVEAL_STEP_MS = 120

export function getShowdownRevealOffsets(
  participantIds: readonly string[],
  options: { runItTwice?: boolean } = {}
): ShowdownRevealOffset[] {
  const uniqueParticipantIds = normalizeParticipantIds(participantIds)
  const showTiming = getShowdownTiming(uniqueParticipantIds.length)
  const timing = options.runItTwice
    ? { revealStartMs: RUN_IT_TWICE_REVEAL_START_MS, revealStepMs: RUN_IT_TWICE_REVEAL_STEP_MS }
    : showTiming
  const offsets: ShowdownRevealOffset[] = []

  for (const playerId of uniqueParticipantIds) {
    for (const cardIndex of [0, 1] as const) {
      const order = offsets.length
      offsets.push({
        playerId,
        cardIndex,
        order,
        offsetMs: timing.revealStartMs + order * timing.revealStepMs,
      })
    }
  }

  return offsets
}

export function getShowdownStage(
  elapsedMs: number,
  timing: ShowdownTiming
): Exclude<ShowdownStage, 'idle'> {
  const safeElapsedMs = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : 0

  if (safeElapsedMs < timing.revealStartMs) return 'intro'
  if (safeElapsedMs < timing.highlightAtMs) return 'reveal'
  if (safeElapsedMs < timing.payoutAtMs) return 'highlight'
  if (safeElapsedMs < timing.resultAtMs) return 'payout'
  if (safeElapsedMs < timing.completeAtMs) return 'result'
  return 'complete'
}

export function getShowdownPresentation(
  input: ShowdownPresentationInput
): ShowdownPresentation {
  const participantIds = normalizeParticipantIds(input.participantIds)
  const timing = getShowdownTiming(participantIds.length, {
    runItTwiceSharedCardCount: input.runItTwiceSharedCardCount,
  })
  const isShowdown = isTrueShowdown(input)
  const hasSynchronizedAnchor = (
    Number.isFinite(input.showdownAt) &&
    Number.isFinite(input.serverNow)
  )
  const elapsedMs = isShowdown
    ? hasSynchronizedAnchor
      ? getSynchronizedShowdownElapsedMs(
        input.showdownAt,
        input.serverNow,
        input.timeSinceSnapshotMs
      )
      : timing.completeAtMs
    : 0
  const stage = isShowdown ? getShowdownStage(elapsedMs, timing) : 'idle'
  const runItTwice = isShowdown &&
    typeof input.runItTwiceSharedCardCount === 'number' &&
    Number.isFinite(input.runItTwiceSharedCardCount)
    ? getRunItTwiceProgress(getRunItTwiceTimeline(input.runItTwiceSharedCardCount), elapsedMs)
    : null
  const revealOffsets = isShowdown ? getShowdownRevealOffsets(participantIds, { runItTwice: runItTwice !== null }) : []
  const revealedCardCounts: Record<string, 0 | 1 | 2> = {}

  for (const playerId of participantIds) {
    revealedCardCounts[playerId] = 0
  }

  for (const reveal of revealOffsets) {
    if (reveal.offsetMs > elapsedMs) break
    revealedCardCounts[reveal.playerId] = (reveal.cardIndex + 1) as 1 | 2
  }

  return {
    isShowdown,
    stage,
    elapsedMs,
    timing,
    revealOffsets,
    revealedCardCounts,
    winningHandHighlighted: isShowdown && elapsedMs >= timing.highlightAtMs,
    payoutStarted: isShowdown && elapsedMs >= timing.payoutAtMs,
    resultsVisible: isShowdown && elapsedMs >= timing.resultAtMs,
    complete: isShowdown && elapsedMs >= timing.completeAtMs,
    nextTransitionAtMs: isShowdown
      ? earliest(getNextTransitionAtMs(elapsedMs, revealOffsets, timing), runItTwice?.nextChangeAtMs ?? null)
      : null,
    runItTwice,
  }
}

function earliest(left: number | null, right: number | null): number | null {
  if (left === null) return right
  if (right === null) return left
  return Math.min(left, right)
}

function normalizeParticipantIds(participantIds: readonly string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []

  for (const playerId of participantIds) {
    if (!playerId || !playerId.trim() || seen.has(playerId)) continue
    seen.add(playerId)
    normalized.push(playerId)
  }

  return normalized
}

function getNextTransitionAtMs(
  elapsedMs: number,
  revealOffsets: readonly ShowdownRevealOffset[],
  timing: ShowdownTiming
): number | null {
  const transitions = [
    ...revealOffsets.map(reveal => reveal.offsetMs),
    timing.highlightAtMs,
    timing.payoutAtMs,
    timing.resultAtMs,
    timing.completeAtMs,
  ]

  return transitions.find(transition => transition > elapsedMs) ?? null
}
