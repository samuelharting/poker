import * as THREE from 'three'
import {
  getRunItTwiceProgress,
  getRunItTwiceTimeline,
  getSynchronizedShowdownElapsedMs,
  type RunItTwiceProgress,
  type RunItTwiceTimeline,
} from '@/lib/poker/showdown'
import { animateBoardRuntime, BOARD_DEAL_SECONDS, createBoardRuntime, cullHiddenCardSide, disposeCardMesh, syncBoardRuntime, type BoardRuntime } from './cardMeshes'
import { BOARD_CARD_DEPTH, BOARD_CARD_TILT, BOARD_CARD_WIDTH, BOARD_XS, BOARD_Z, FELT_TOP_Y } from './tableArt'
import { paceRunItTwiceRiver, RIT_REST_DIM, setBoardRestDim } from './bigMoments3D'
import type { ThreePlayerView, ThreeRunItTwiceView } from './tableViewModel'

/**
 * Run it twice on the 3D felt. Run 1 is dealt on the main board (its shared
 * cards are already there); Run 2 is a second, slightly smaller row laid
 * nearer the seated player, so from the low first-person camera it sits below
 * Run 1 on screen instead of hiding it. Every card lands on the one showdown
 * clock (getRunItTwiceTimeline / getRunItTwiceProgress), the same beats the 2D
 * Run 1 / Run 2 panel uses; nothing here adds its own delays.
 */

/** Run 2's row: how much smaller than the main board, how far toward the player, and a nudge left (clear of the player's own stack, which stands in front of it). */
export const RIT_ROW2 = { scale: 0.64, z: 1.6, x: -0.12 }
/**
 * A 3D board card takes BOARD_DEAL_SECONDS to slide in and turn over; it is
 * launched this share of that early so it is face up right on its beat.
 */
const DEAL_LEAD_SHARE = 0.7

export interface RunItTwice3D {
  row2: BoardRuntime
  view: ThreeRunItTwiceView | null
  timeline: RunItTwiceTimeline | null
  /** performance.now() when the current snapshot arrived (the clock runs on from there). */
  receivedAt: number
  snapshotKey: string
  shown: [number, number]
  decidedKey: string
  labels: HTMLElement[] | null
  labelKey: string
  progress: RunItTwiceProgress | null
}

export function createRunItTwice3D(scene: THREE.Scene): RunItTwice3D {
  const row2 = createBoardRuntime(scene)
  row2.group.name = 'run-it-twice-row-2'
  placeRow2(row2)
  row2.hop = 0.55
  return {
    row2,
    view: null,
    timeline: null,
    receivedAt: 0,
    snapshotKey: '',
    shown: [0, 0],
    decidedKey: '',
    labels: null,
    labelKey: '',
    progress: null,
  }
}

function placeRow2(row2: BoardRuntime) {
  const s = RIT_ROW2.scale
  // Scaled about the felt (not the floor), so the cards still lie on it.
  row2.group.scale.setScalar(s)
  row2.group.position.set(RIT_ROW2.x, FELT_TOP_Y * (1 - s), RIT_ROW2.z - BOARD_Z * s)
}

/** A new snapshot: keep the run-it-twice view and restart the local clock from the server's. */
export function syncRunItTwice3D(rit: RunItTwice3D, view: ThreeRunItTwiceView | null, nowMs: number) {
  if (!view) {
    rit.view = null
    rit.timeline = null
    return
  }
  if (!rit.view || rit.view.key !== view.key) {
    rit.timeline = getRunItTwiceTimeline(view.sharedCardCount)
    rit.shown = [view.sharedCardCount, 0]
    rit.decidedKey = ''
  }
  const snapshotKey = `${view.key}:${view.serverNow}`
  if (snapshotKey !== rit.snapshotKey) {
    rit.snapshotKey = snapshotKey
    rit.receivedAt = nowMs
  }
  rit.view = view
}

function getElapsedMs(rit: RunItTwice3D, nowMs: number) {
  const view = rit.view!
  // Before the server stamps the showdown the show has not started.
  if (view.showdownAt === null) return 0
  return getSynchronizedShowdownElapsedMs(view.showdownAt, view.serverNow, nowMs - rit.receivedAt)
}

/** Cards of `run` that have been launched by `elapsedMs` (shared cards always). */
function launchedCount(timeline: RunItTwiceTimeline, run: 0 | 1, elapsedMs: number, reducedMotion: boolean) {
  const lead = reducedMotion ? 0 : BOARD_DEAL_SECONDS * 1000 * DEAL_LEAD_SHARE
  let count = 0
  for (let index = 0; index < 5; index += 1) {
    if (index < timeline.sharedCardCount && run === 0) { count += 1; continue }
    // Run 2's shared cards are dealt onto its row with the intro.
    const at = index < timeline.sharedCardCount ? 0 : timeline.cardAtMs[run][index]!
    if (at - lead <= elapsedMs) count += 1
    else break
  }
  return count
}

/** The cards the main board should show right now (Run 1 so far), or null when there is no run it twice. */
export function getRunItTwiceMainBoardCards(rit: RunItTwice3D) {
  if (!rit.view) return null
  return rit.view.boards[0]!.cards.slice(0, Math.max(rit.view.sharedCardCount, rit.shown[0]))
}

/**
 * Every frame: deal the cards whose beat has come, light each run's winning
 * cards once it is decided, and place the Run 1 / Run 2 markers.
 */
export function updateRunItTwice3D(
  rit: RunItTwice3D,
  mainBoard: BoardRuntime,
  time: number,
  nowMs: number,
  reducedMotion: boolean,
  camera: THREE.Camera,
  host: HTMLElement,
  width: number,
  height: number,
  players: readonly ThreePlayerView[],
) {
  const view = rit.view
  const timeline = rit.timeline
  if (rit.row2.slots.some(slot => slot.card.group.visible)) {
    // The same deck the first row comes from and goes back to, in this smaller row's own space.
    const { position: at, scale } = rit.row2.group
    rit.row2.deckTop.copy(mainBoard.deckTop).sub(at).divideScalar(scale.x)
    rit.row2.sweepTo.position.copy(mainBoard.sweepTo.position).sub(at).divideScalar(scale.x)
    rit.row2.sweepTo.yaw = mainBoard.sweepTo.yaw
    rit.row2.sweepTo.size = mainBoard.sweepTo.size / scale.x
    animateBoardRuntime(rit.row2, time, reducedMotion)
    for (const slot of rit.row2.slots) cullHiddenCardSide(slot.card, camera.position)
  }
  if (!view || !timeline) {
    if (rit.row2.visibleCount > 0 || rit.row2.slots.some(slot => slot.key)) syncBoardRuntime(rit.row2, [], [], time)
    setBoardRestDim(mainBoard, 1, time)
    setBoardRestDim(rit.row2, 1, time)
    hideLabels(rit)
    rit.progress = null
    return
  }
  const elapsed = getElapsedMs(rit, nowMs)
  const progress = getRunItTwiceProgress(timeline, elapsed)
  rit.progress = progress
  const count0 = launchedCount(timeline, 0, elapsed, reducedMotion)
  const count1 = launchedCount(timeline, 1, elapsed, reducedMotion)
  const decidedKey = `${progress.runDecided[0]}:${progress.runDecided[1]}`
  const lit = (run: 0 | 1) => (progress.runDecided[run] ? view.boards[run]!.winningCards : [])
  if (count0 !== rit.shown[0] || decidedKey !== rit.decidedKey) {
    syncBoardRuntime(mainBoard, view.boards[0]!.cards.slice(0, count0), lit(0), time)
    if (count0 === 5 && rit.shown[0] < 5 && !reducedMotion) paceRunItTwiceRiver(mainBoard, time, { x: 0, z: BOARD_Z, scale: 1 })
  }
  if (count1 !== rit.shown[1] || decidedKey !== rit.decidedKey) {
    syncBoardRuntime(rit.row2, view.boards[1]!.cards.slice(0, count1), lit(1), time)
    if (count1 === 5 && rit.shown[1] < 5 && !reducedMotion) paceRunItTwiceRiver(rit.row2, time, { x: RIT_ROW2.x, z: RIT_ROW2.z, scale: RIT_ROW2.scale })
  }
  // The run being dealt has the light: the other row steps back until the summary.
  const resting = progress.summary ? -1 : progress.activeRun === 0 ? 1 : progress.activeRun === 1 ? 0 : -1
  setBoardRestDim(mainBoard, resting === 0 ? RIT_REST_DIM : 1, time)
  setBoardRestDim(rit.row2, resting === 1 ? RIT_REST_DIM : 1, time)
  rit.shown = [count0, count1]
  rit.decidedKey = decidedKey
  // The main board's highlight is also set from the 2D winning cards on each snapshot: Run 1's own wins here.
  const lit0 = lit(0)
  mainBoard.slots.forEach(slot => {
    if (!slot.key) return
    slot.highlighted = lit0.some(card => `${card.rank}${card.suit}` === slot.key)
  })
  placeLabels(rit, progress, camera, host, width, height, players)
}

const RIT_LABEL_SCRATCH = new THREE.Vector3()

function ensureLabels(rit: RunItTwice3D, host: HTMLElement) {
  if (rit.labels && rit.labels.every(label => label.isConnected)) return rit.labels
  rit.labels?.forEach(label => label.remove())
  rit.labels = [0, 1].map(run => {
    const label = document.createElement('div')
    label.className = 'rit3d-marker'
    label.dataset.run = String(run + 1)
    label.setAttribute('aria-hidden', 'true')
    label.innerHTML = `<b>Run ${run + 1}</b><span></span>`
    host.appendChild(label)
    return label
  })
  rit.labelKey = ''
  return rit.labels
}

function hideLabels(rit: RunItTwice3D) {
  if (!rit.labels) return
  for (const label of rit.labels) {
    if (label.dataset.visible !== 'false') label.dataset.visible = 'false'
  }
}

function placeLabels(
  rit: RunItTwice3D,
  progress: RunItTwiceProgress,
  camera: THREE.Camera,
  host: HTMLElement,
  width: number,
  height: number,
  players: readonly ThreePlayerView[],
) {
  const view = rit.view!
  const labels = ensureLabels(rit, host)
  const nameOf = (id: string) => {
    const player = players.find(candidate => candidate.id === id)
    return player?.isHero ? 'You' : player?.nickname ?? 'Player'
  }
  const key = `${view.key}|${progress.runDecided.join()}|${progress.activeRun}|${progress.summary}`
  const halfDepth = (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT)
  const leftEdge = BOARD_XS[0]! - BOARD_CARD_WIDTH / 2
  for (const run of [0, 1] as const) {
    const label = labels[run]!
    // Left of each row's first card, level with the middle of the row.
    if (run === 0) RIT_LABEL_SCRATCH.set(leftEdge - 0.06, FELT_TOP_Y + Math.sin(BOARD_CARD_TILT) * BOARD_CARD_DEPTH * 0.45, BOARD_Z)
    else {
      const s = RIT_ROW2.scale
      RIT_LABEL_SCRATCH.set(RIT_ROW2.x + leftEdge * s - 0.06, FELT_TOP_Y + Math.sin(BOARD_CARD_TILT) * BOARD_CARD_DEPTH * 0.45 * s, RIT_ROW2.z + 0 * halfDepth)
    }
    RIT_LABEL_SCRATCH.project(camera)
    const x = Math.round((RIT_LABEL_SCRATCH.x * 0.5 + 0.5) * width)
    const y = Math.round((-RIT_LABEL_SCRATCH.y * 0.5 + 0.5) * height)
    const transform = `translate3d(${x}px, ${y}px, 0) translate(-100%, -50%)`
    if (label.style.transform !== transform) label.style.transform = transform
    if (label.dataset.visible !== 'true') label.dataset.visible = 'true'
  }
  if (key === rit.labelKey) return
  rit.labelKey = key
  for (const run of [0, 1] as const) {
    const label = labels[run]!
    const decided = progress.runDecided[run]
    const winners = view.boards[run]!.winnerIds
    label.dataset.state = decided ? 'won' : progress.activeRun === run ? 'live' : 'wait'
    const detail = label.querySelector('span')
    if (detail) {
      detail.textContent = decided
        ? winners.length > 1 ? 'Split' : `${nameOf(winners[0] ?? '')} ${winners[0] && nameOf(winners[0]) === 'You' ? 'win' : 'wins'}`
        : ''
    }
  }
}

export function disposeRunItTwice3D(rit: RunItTwice3D) {
  rit.labels?.forEach(label => label.remove())
  rit.labels = null
  rit.row2.group.removeFromParent()
  rit.row2.slots.forEach(slot => disposeCardMesh(slot.card))
  rit.row2.disposables.forEach(item => item.dispose())
}

/** While a hand is run twice the pot readout steps down to just in front of Run 2 (world z), else null. */
export function getRunItTwicePotLabelZ(rit: RunItTwice3D): number | null {
  if (!rit.view) return null
  return RIT_ROW2.z + (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT) * RIT_ROW2.scale + 0.12
}
