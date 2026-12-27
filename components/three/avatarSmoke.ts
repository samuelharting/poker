import * as THREE from 'three'
import { markFarDetail } from './drawBudget'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { roundedBox } from './roundedBox'
import type { AvatarAnchors, AvatarPose } from './avatarAnimator'
import { blendHandShape, copyHandTarget, createHandTarget, type HandTarget } from './avatarHands'
import { getArmChain, solveArmIK, type ArmChain } from './avatarIK'

/**
 * Smoke breaks for the seated players.
 *
 * A winner lights a cigarette (or, already smoking, takes a long satisfied drag) and blows the
 * smoke out; now and then somebody takes a quiet smoke break on their own. At most two seats smoke
 * at once, each on its own seeded clock.
 *
 * How it fits the rest of the avatar code:
 *  - The animator (avatarAnimator.ts) is not touched. `applySmokePose` runs on the pose it returns:
 *    it owns the left arm (the cigarette hand) while a cigarette is in the fingers and the right
 *    arm (the lighter hand) while lighting, each blended in and out by its own eased weight.
 *  - Everything that moves is a goal followed by a critically damped spring. A sequence only
 *    switches goals, so a turn arriving in the middle of a drag bends the motion, it never cuts it.
 *  - The cigarette is never teleported: its place is an eased blend between four sockets (the pack,
 *    the fingers, the lips, the ashtray). The lighter lives beside the ashtray.
 *  - Contact is closed loop (`updateSeatSmoke`, after the arm solve and the finger pose): the
 *    cigarette is seated on the live finger bones, then the arm is re-reached so the filter lands
 *    on the lips (and the flame on the cigarette's tip), the way the drink's rim meets the mouth.
 *  - Smoke is one small shared pool of soft camera-facing puffs (one instanced draw). No lights are added (a new
 *    light relinks every lit shader); the flame's glow is an additive sprite.
 *  - Reduced motion: no arm motion and no particles. A winner's cigarette simply rests, lit, in
 *    the ashtray.
 */

type Vec3 = [number, number, number]

/**
 * Master switch for the room. With it off no seat gets a rig, an ashtray or any pose change.
 */
export const SMOKE_ENABLED = true

/** Live-tunable numbers (seat units, about 0.37 m each). Dev: window.__smokeTune = { key: value }. */
export const SMOKE_TUNE = {
  cigLength: 0.22,
  cigRadius: 0.0125,
  filterLength: 0.06,
  /** How far the filter goes between the lips. */
  lipInsert: 0.02,
  /** Filter tip to the pinch point (the part of the cigarette on the palm side of the fingers). */
  pinchFromFilter: 0.075,
  /** Where on the middle finger segment the cigarette sits (0 = second knuckle, 1 = first). */
  pinchAlong: 0.32,
  /** The lit end leans a little toward the fingertips (negative: toward the knuckles, which points it slightly down at the mouth). */
  pinchLean: -0.2,
  /** Ashtray centre, relative to the left rail rest. */
  trayX: -0.4,
  trayY: -0.075,
  trayZ: -0.2,
  /** Pack, relative to the ashtray. */
  packX: -0.27,
  packZ: 0.05,
  packYaw: 0.5,
  packY: 0,
  /** Lighter's place on the rail, relative to the right rail rest. */
  lighterX: 0.3,
  lighterY: -0.075,
  lighterZ: -0.18,
  /** The lips, relative to where the face rig says they are (seat space: up, and out of the face). */
  mouthUp: -0.03,
  mouthOut: 0,
  /** Left hand at rest with the cigarette (relative to the left rail rest). */
  restX: -0.12,
  restY: 0.04,
  restZ: -0.05,
  restFrame: [1, 0.2, 0.22, 0.8],
  // (Arms round: fitted on the real bodies, so the elbow hangs under the shoulder, the wrist bends
  // less and the cigarette points out of the face instead of up at the lamp.)
  mouthFrame: [1, 0.33, 0.06, 2.76],
  cupFrame: [1, 0.48, 0.35, 1.85],
  reachFrame: [1, 0.25, -0.15, 0.3],
  lighterFrame: [1, 0.55, 0.14, 1.55],
  lighterReachFrame: [1, 0.05, -0.12, 0.35],
  /** Wrist starting guesses (the closed loop makes the contact exact). */
  mouthWrist: [-0.1, -0.23, 0.06],
  cupWrist: [-0.26, -0.16, -0.28],
  lighterWrist: [0.22, -0.28, -0.16],
  /** How far below the cigarette's tip the top of the lighter is held. */
  flameGap: 0.05,
  /** Lighter in the fist: along the hand, out of the palm, up the fist. */
  lighterGrip: [0.82, 0.045, -0.07],
  /** The flame's glow on the face: opacity and size. */
  flameGlow: [0.13, 0.5],
  emberSize: 1,
  wispAlpha: 0.19,
  puffAlpha: 0.13,
}

export type SmokeMode =
  | 'idle'
  | 'light'
  | 'hold'
  | 'drag'
  | 'tap'
  | 'park'
  | 'parked'
  | 'resume'
  | 'stub'
  | 'lips'
  | 'unlip'
  | 'putback'

/** Seconds: one whole lighting, from reaching for the pack to the hand back at rest. */
export const SMOKE_LIGHT_SECONDS = 5.7
export const SMOKE_DRAG_SECONDS = 0.95
export const SMOKE_BIG_DRAG_SECONDS = 1.6
/** At most this many seats smoke at once (random breaks only start when nobody else is). */
export const SMOKE_MAX_ACTIVE = 2
const PARK_BURNOUT_SECONDS = 50
const DRAG_REACH_SECONDS = 0.8

const CHANNELS = [
  'own', 'ownR', 'mouth', 'cup', 'tray', 'pack', 'pinch',
  'rUp', 'rHome', 'grip', 'thumb', 'lid',
  'sLips', 'sTray', 'sPack', 'inHand',
  'flame', 'glow', 'dip', 'tilt', 'dab',
] as const
type Channel = (typeof CHANNELS)[number]
const OMEGA: Record<Channel, number> = {
  own: 10, ownR: 10, mouth: 7.2, cup: 7.2, tray: 7.6, pack: 7.6, pinch: 12,
  rUp: 7.2, rHome: 7.6, grip: 12, thumb: 26, lid: 18,
  sLips: 13, sTray: 13, sPack: 13, inHand: 13,
  flame: 30, glow: 4.5, dip: 5.5, tilt: 4.5, dab: 16,
}

type Values = Record<Channel, number>
function zeroValues(): Values {
  const out = {} as Values
  for (const name of CHANNELS) out[name] = 0
  return out
}

export interface SeatSmokeState {
  seed: number
  random: () => number
  mode: SmokeMode
  /** Room time the current sequence started. */
  since: number
  /** Sequence time on the last step (for one-shot events). */
  lastT: number
  lit: boolean
  /** 0 fresh .. 1 burnt down to the filter. */
  burn: number
  dragsLeft: number
  nextDragAt: number
  /** Room time the ash is next tapped off over the tray (after a drag or two), and when it last was. */
  nextTapAt: number
  tapAt: number
  big: boolean
  /** A long drag is owed (a win while already smoking). */
  wantBig: boolean
  /** Lighting again with the cigarette already between the lips. */
  fromLips: boolean
  /** Smoke taken in and not yet let out. */
  inhaled: number
  winnerSeen: boolean
  /** Room time a win's light-up (or long drag) is due, or +Infinity. */
  dueAt: number
  dueUntil: number
  nextBreakAt: number
  parkedAt: number
  freeSince: number
  goal: Values
  /** The goal after a short lag, so every move eases in as well as out. */
  lag: Values
  value: Values
  velocity: Values
  initialized: boolean
  /** Exhale in progress: started at, seconds, strength. */
  exhaleAt: number
  exhaleFor: number
  exhaleBig: boolean
  emitOwed: number
  wispOwed: number
  /** A stubbed butt to leave in the ashtray on the next placement. */
  dropButt: boolean
  shapeL: HandTarget
  shapeR: HandTarget
  /** Dev / test read-out, in seat units: filter tip to lips, flame to tip. */
  lipGap: number
  flameGap: number
  /**
   * What the closed loop has learnt about this body (seat units): how far each wrist goal was
   * off, fed back into the goal so the arm arrives right and the last correction is tiny.
   */
  fix: { mouth: Vec3; tray: Vec3; pack: Vec3; flame: Vec3 }
  /** Dev read-out (seat space): the cigarette's axis in the fingers, the fingers' direction, the lips. */
  debug: { axis: Vec3; fingers: Vec3; mouth: Vec3; head: Vec3 }
}

function hashSeed(text: string) {
  let h = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function createSeatSmokeState(seedSource: string): SeatSmokeState {
  const seed = hashSeed(`smoke:${seedSource}`)
  const random = mulberry(seed)
  const state: SeatSmokeState = {
    seed: seed / 4294967296,
    random,
    mode: 'idle',
    since: 0,
    lastT: 0,
    lit: false,
    burn: 0,
    dragsLeft: 0,
    nextDragAt: 0,
    nextTapAt: Number.POSITIVE_INFINITY,
    tapAt: Number.NEGATIVE_INFINITY,
    big: false,
    wantBig: false,
    fromLips: false,
    inhaled: 0,
    winnerSeen: false,
    dueAt: Number.POSITIVE_INFINITY,
    dueUntil: Number.POSITIVE_INFINITY,
    nextBreakAt: Number.NaN,
    parkedAt: 0,
    freeSince: 0,
    goal: zeroValues(),
    lag: zeroValues(),
    value: zeroValues(),
    velocity: zeroValues(),
    initialized: false,
    exhaleAt: Number.NEGATIVE_INFINITY,
    exhaleFor: 0,
    exhaleBig: false,
    emitOwed: 0,
    wispOwed: 0,
    dropButt: false,
    shapeL: createHandTarget(),
    shapeR: createHandTarget(),
    lipGap: Number.NaN,
    flameGap: Number.NaN,
    fix: { mouth: [0, 0, 0], tray: [0, 0, 0], pack: [0, 0, 0], flame: [0, 0, 0] },
    debug: { axis: [0, 0, 0], fingers: [0, 0, 0], mouth: [0, 0, 0], head: [0, 0, 0] },
  }
  state.goal.sPack = 1
  state.lag.sPack = 1
  state.value.sPack = 1
  return state
}

/** The table's shared count of who is smoking (ids), so the cap holds across seats. */
export interface SmokeRoster {
  active: Set<string>
}

export function createSmokeRoster(): SmokeRoster {
  return { active: new Set() }
}

export interface SeatSmokeInput {
  id: string
  time: number
  delta: number
  reducedMotion: boolean
  /** May this seat smoke at all (a loaded, visible opponent avatar, awake). */
  eligible: boolean
  winner: boolean
  /** Seconds from the win until both hands are free of the win gesture (getRealWinHandsFreeAt). */
  winHandsFree: number
  /** Their turn, a loss, a drink: the cigarette is parked in the ashtray first. */
  busy: boolean
  /** Their turn or an action of theirs: a cigarette already at the lips stays there and both hands are free. */
  toAct?: boolean
  /** A gesture owns the arms right now (an action cue, a peek, a prank): let go at once. */
  urgent: boolean
  /** Dev: 'win' | 'break' | 'big' | 'stub' | 'park', consumed once. */
  force?: string | null
  /** Dev: no random breaks. */
  quiet?: boolean
  /** Dev: hold the sequence in play at this many seconds in (for stills). */
  freeze?: number | null
}

export function isSmoking(state: SeatSmokeState) {
  return state.mode !== 'idle'
}

/** The cigarette is on its way to the mouth or at it: the face has to wait for it. */
export function isAtLips(state: SeatSmokeState) {
  return state.mode !== 'idle' && (state.goal.mouth > 0 || state.goal.cup > 0)
}

/** 0..1 how hard they are drawing on it, and how far into blowing the smoke out they are. */
export function getSmokeFace(state: SeatSmokeState, time: number, out: { pull: number; blow: number }) {
  out.pull = state.mode === 'drag' || state.mode === 'light' ? clamp01(state.value.glow) : 0
  const s = (time - state.exhaleAt) / Math.max(0.1, state.exhaleFor + 0.25)
  out.blow = s > 0 && s < 1 ? Math.min(1, s / 0.2, (1 - s) / 0.35) : 0
  return out
}

/** True while the cigarette is burning (in the hand, the lips or the ashtray). */
export function isLit(state: SeatSmokeState) {
  return state.lit
}

function enter(state: SeatSmokeState, mode: SmokeMode, time: number, offset = 0) {
  state.mode = mode
  state.since = time - offset
  state.lastT = offset - 1e-6
}

/** The butt stays in the tray; the next cigarette is a fresh one, already in the pack. */
function freshCigarette(state: SeatSmokeState) {
  for (const name of ['sPack', 'sTray', 'sLips'] as const) {
    const to = name === 'sPack' ? 1 : 0
    state.goal[name] = to
    state.lag[name] = to
    state.value[name] = to
    state.velocity[name] = 0
  }
}

function scheduleDrag(state: SeatSmokeState, time: number, first = false) {
  state.nextDragAt = time + (first ? 3.2 : 5.2) + state.random() * (first ? 2.2 : 4.2)
}

function startExhale(state: SeatSmokeState, time: number) {
  if (state.inhaled <= 0.05) return
  state.exhaleAt = time
  state.exhaleBig = state.inhaled > 1.2
  state.exhaleFor = state.exhaleBig ? 1.3 : 0.9
  state.inhaled = 0
}

function crossed(state: SeatSmokeState, t: number, at: number) {
  return state.lastT < at && t >= at
}

/**
 * Advances one seat's smoke break: the scheduling (win, random break, park, resume, stub out) and
 * the goal of every channel for the sequence in play. Pure (no three.js): the springs follow in
 * `stepSmokeSprings`.
 */
export function stepSeatSmoke(state: SeatSmokeState, roster: SmokeRoster, input: SeatSmokeInput) {
  const { time } = input
  if (!Number.isFinite(state.nextBreakAt)) state.nextBreakAt = time + 35 + state.random() * 110
  const free = !input.busy && !input.urgent
  if (!free) state.freeSince = time

  // A win: light up once the win gesture has let go of the hands, or take a long drag.
  const wonNow = input.winner && !state.winnerSeen
  state.winnerSeen = input.winner
  let force = input.force ?? null
  if (wonNow || force === 'win') {
    if (state.lit || state.mode !== 'idle') {
      state.wantBig = true
    } else if (input.eligible && roster.active.size < SMOKE_MAX_ACTIVE) {
      state.dueAt = time + (force === 'win' ? 0 : Math.max(0, input.winHandsFree - 0.3))
      state.dueUntil = state.dueAt + 9
      // Holds its place in the roster while the win gesture plays out.
      roster.active.add(input.id)
    }
    if (force === 'win') force = null
  }
  if (force === 'big') state.wantBig = true

  if (!input.eligible) {
    // Gone, asleep or hidden: everything lets go; a burning cigarette dies in the ashtray.
    if (state.mode !== 'idle') {
      if (state.value.sPack < 0.5) state.dropButt = state.lit
      state.lit = false
      enter(state, 'idle', time)
    }
    state.dueAt = Number.POSITIVE_INFINITY
    roster.active.delete(input.id)
  }

  if (input.reducedMotion) {
    // Minimal motion: the cigarette just rests, lit, in the ashtray for a while.
    if (state.mode === 'idle' && time >= state.dueAt) {
      state.dueAt = Number.POSITIVE_INFINITY
      state.lit = true
      state.burn = 0.1
      state.parkedAt = time
      enter(state, 'parked', time)
    } else if (state.mode !== 'idle' && state.mode !== 'parked') {
      state.parkedAt = time
      enter(state, 'parked', time)
    }
  }

  if (input.freeze !== null && input.freeze !== undefined && state.mode !== 'idle' && state.mode !== 'hold' && state.mode !== 'parked') {
    if (time - state.since > input.freeze) state.since = time - input.freeze
  }
  const t = time - state.since
  const goal = state.goal
  for (const name of CHANNELS) goal[name] = 0

  switch (state.mode) {
    case 'idle': {
      goal.sPack = 1
      const start = time >= state.dueAt || force === 'break' ||
        (!input.quiet && time >= state.nextBreakAt && roster.active.size === 0)
      if (time >= state.dueAt && !free && time < state.dueUntil) break
      if (time >= state.dueUntil) {
        state.dueAt = Number.POSITIVE_INFINITY
        state.dueUntil = Number.POSITIVE_INFINITY
        roster.active.delete(input.id)
        break
      }
      if (start && input.eligible && !input.reducedMotion && (free || force === 'break')) {
        if (time >= state.nextBreakAt) state.nextBreakAt = time + 70 + state.random() * 120
        state.dueAt = Number.POSITIVE_INFINITY
        state.dueUntil = Number.POSITIVE_INFINITY
        state.burn = 0
        state.lit = false
        state.fromLips = false
        state.dragsLeft = 3 + Math.floor(state.random() * 3)
        roster.active.add(input.id)
        enter(state, 'light', time)
      } else if (time >= state.nextBreakAt && !input.quiet) {
        // Somebody else is smoking, or this seat is busy: try again a little later.
        state.nextBreakAt = time + 6 + state.random() * 14
      }
      break
    }
    case 'light': {
      const lipsFirst = state.fromLips
      if (input.urgent) {
        // An action needs the arms now. The lighter goes down; the cigarette stays where it is
        // nearest: between the lips, or back in the pack / into the ashtray.
        if (lipsFirst || (t >= 1.65 && t < 3.85)) enter(state, 'lips', time)
        else if (t < 0.55) enter(state, 'idle', time)
        else enter(state, 'park', time, 0.55)
        break
      }
      goal.own = lipsFirst ? (t >= 1.7 ? 1 : 0) : 1
      goal.ownR = t >= 0.5 && t < 4.3 ? 1 : 0
      goal.pack = !lipsFirst && t < 0.85 ? 1 : 0
      goal.sPack = !lipsFirst && t < 0.55 ? 1 : 0
      goal.pinch = (!lipsFirst && t >= 0.42 && t < 1.95) || t >= 3.55 ? 1 : 0
      goal.mouth = (!lipsFirst && t >= 0.85 && t < 1.95) || (t >= 3.35 && t < 4.2) ? 1 : 0
      goal.sLips = (lipsFirst || t >= 1.65) && t < 3.9 ? 1 : 0
      goal.cup = t >= 2.5 && t < 3.35 ? 1 : 0
      goal.rHome = (t >= 0.5 && t < 1.3) || (t >= 3.4 && t < 4.3) ? 1 : 0
      goal.inHand = t >= 1.05 && t < 4.08 ? 1 : 0
      goal.grip = t >= 0.95 && t < 4.12 ? 1 : 0
      goal.rUp = t >= 1.3 && t < 3.4 ? 1 : 0
      goal.lid = t >= 1.75 && t < 3.22 ? 1 : 0
      goal.thumb = t >= 2.24 && t < 2.42 ? 1 : t >= 2.42 && t < 3.22 ? 0.35 : 0
      goal.flame = t >= 2.34 && t < 3.22 ? 1 : 0
      goal.glow = t >= 2.5 && t < 3.3 ? 1 : 0
      goal.dip = t >= 1.9 && t < 3.4 ? 1 : 0
      goal.tilt = t >= 4.25 && t < 5.2 ? 0.45 : 0
      if (crossed(state, t, 2.62)) state.lit = true
      if (t >= 2.5 && t < 3.3) state.inhaled += input.delta
      if (crossed(state, t, 4.45)) startExhale(state, time)
      if (t >= SMOKE_LIGHT_SECONDS) {
        state.fromLips = false
        scheduleDrag(state, time, true)
        enter(state, 'hold', time)
      }
      break
    }
    case 'hold': {
      goal.own = 1
      goal.pinch = 1
      if (input.urgent) enter(state, 'park', time, 0.5)
      else if (input.busy) enter(state, 'park', time)
      else if (force === 'stub' || (state.dragsLeft <= 0 && time >= state.nextDragAt) || state.burn >= 0.97) enter(state, 'stub', time)
      else if (force === 'park') enter(state, 'park', time)
      else if (state.wantBig || time >= state.nextDragAt || force === 'drag') {
        state.big = state.wantBig
        state.wantBig = false
        enter(state, 'drag', time)
      } else if ((time >= state.nextTapAt && state.nextDragAt - time > 2.6) || force === 'tap') {
        state.nextTapAt = Number.POSITIVE_INFINITY
        enter(state, 'tap', time)
      }
      break
    }
    case 'tap': {
      // Over to the ashtray, two light taps with the finger, and back to where the hand was.
      goal.own = 1
      goal.pinch = 1
      goal.tray = t < 1.3 ? 0.94 : 0
      goal.dab = (t >= 0.8 && t < 0.92) || (t >= 1.04 && t < 1.16) ? 0.95 : 0
      if (crossed(state, t, 0.9)) state.tapAt = time
      if (input.urgent) enter(state, 'park', time, 0.5)
      else if (input.busy) enter(state, 'park', time, 0.3)
      else if (force === 'stub') enter(state, 'stub', time)
      else if (t >= 2.2) enter(state, 'hold', time)
      break
    }
    case 'drag': {
      const pull = state.big ? SMOKE_BIG_DRAG_SECONDS : SMOKE_DRAG_SECONDS
      const down = DRAG_REACH_SECONDS + pull
      if ((input.busy || input.urgent) && t < down) {
        // Their turn in the middle of a drag: it stays between the lips, and both hands are free at once.
        if (input.toAct && state.value.mouth > 0.86) {
          enter(state, 'lips', time)
          break
        }
        // On its way up (or for anything else): the hand turns round for the ashtray; what was taken
        // in is let out on the way.
        if (state.inhaled > 0.05) startExhale(state, time + 0.35)
        enter(state, 'park', time, input.urgent ? 0.5 : 0)
        break
      }
      goal.own = 1
      goal.pinch = 1
      goal.mouth = t < down ? 1 : 0
      goal.glow = t >= DRAG_REACH_SECONDS && t < down ? 1 : 0
      goal.dip = t >= 0.3 && t < down ? 0.25 : 0
      goal.tilt = t >= down + 0.1 && t < down + 1.35 ? (state.big ? 1 : 0.4) : 0
      if (t >= DRAG_REACH_SECONDS && t < down) state.inhaled += input.delta
      if (crossed(state, t, down + 0.42)) startExhale(state, time)
      if (t >= down + 1.7) {
        state.dragsLeft -= 1
        state.big = false
        scheduleDrag(state, time)
        // The ash goes now and then, not after every drag.
        if (state.dragsLeft > 0 && state.random() < 0.6) state.nextTapAt = time + 0.8 + state.random() * 1.6
        enter(state, 'hold', time)
      }
      break
    }
    case 'park': {
      goal.own = t < 0.85 ? 1 : 0
      goal.tray = t < 0.85 ? 1 : 0
      goal.pinch = t < 0.6 ? 1 : 0
      goal.sTray = t >= 0.55 ? 1 : 0
      if (t >= 1.3) {
        state.parkedAt = time
        enter(state, 'parked', time)
      }
      break
    }
    case 'parked': {
      goal.sTray = 1
      if (!state.lit || time - state.parkedAt > PARK_BURNOUT_SECONDS || state.burn >= 0.97) {
        // Burnt out where it lay.
        state.lit = false
        state.dropButt = true
        roster.active.delete(input.id)
        enter(state, 'idle', time)
        freshCigarette(state)
      } else if (!input.reducedMotion && free && time - state.freeSince > 1.3 && (state.wantBig || t > 2.5)) {
        enter(state, 'resume', time)
      }
      break
    }
    case 'resume': {
      goal.own = 1
      goal.tray = t < 0.9 ? 1 : 0
      goal.sTray = t < 0.6 ? 1 : 0
      goal.pinch = t >= 0.42 ? 1 : 0
      if (input.urgent) enter(state, 'park', time, t < 0.6 ? 0.7 : 0.5)
      else if (t >= 1.5) {
        if (!state.wantBig) scheduleDrag(state, time, true)
        enter(state, 'hold', time)
      }
      break
    }
    case 'stub': {
      goal.own = t < 1.5 ? 1 : 0
      goal.tray = t < 1.5 ? 1 : 0
      goal.pinch = t < 1.35 ? 1 : 0
      goal.sTray = t >= 1.3 ? 1 : 0
      // Two dabs to put it out.
      goal.dab = (t >= 0.72 && t < 0.86) || (t >= 1.0 && t < 1.14) ? 1 : 0
      if (crossed(state, t, 0.86)) state.lit = false
      if (t >= 2.0) {
        state.dropButt = true
        roster.active.delete(input.id)
        enter(state, 'idle', time)
        freshCigarette(state)
      }
      break
    }
    case 'lips': {
      goal.sLips = 1
      // (A loss may bring the hands to the face: out of the mouth with it.)
      if (state.lit && input.busy && !input.urgent && !input.toAct) {
        enter(state, 'unlip', time)
        break
      }
      if (free && time - state.freeSince > 0.9 && t > 0.6) {
        if (state.lit) enter(state, 'unlip', time)
        else {
          state.fromLips = true
          enter(state, 'light', time, 0.5)
        }
      }
      break
    }
    case 'unlip': {
      goal.own = 1
      goal.pinch = t >= 0.5 ? 1 : 0
      goal.mouth = t < 0.95 ? 1 : 0
      goal.sLips = t < 0.7 ? 1 : 0
      if (input.urgent && t < 0.7) {
        enter(state, 'lips', time)
        break
      }
      state.inhaled = Math.max(state.inhaled, 0.5)
      if (crossed(state, t, 1.3)) startExhale(state, time)
      if (t >= 2.2) {
        scheduleDrag(state, time, true)
        enter(state, 'hold', time)
      }
      break
    }
    case 'putback': {
      goal.own = t < 0.9 ? 1 : 0
      goal.pack = t < 0.9 ? 1 : 0
      goal.pinch = t < 0.6 ? 1 : 0
      goal.sPack = t >= 0.55 ? 1 : 0
      if (t >= 1.3) {
        roster.active.delete(input.id)
        enter(state, 'idle', time)
      }
      break
    }
  }
  state.lastT = time - state.since
  // It burns down while lit: slowly on its own, faster on a drag.
  if (state.lit) state.burn = Math.min(1, state.burn + input.delta * (0.007 + 0.03 * state.value.glow))
}

const TRAY_ELBOW_IN = 0.7
/** How far along to the lips, the ashtray or the pack the hand is before the exact reach begins to take over. */
const REACH_FROM = 0.5

/** Springs every channel toward its goal (critically damped, closed form: stable at any frame time). */
export function stepSmokeSprings(state: SeatSmokeState, delta: number, snap = false) {
  const dt = Math.min(0.1, Math.max(0, delta))
  const { goal, lag, value, velocity } = state
  if (snap || !state.initialized) {
    for (const name of CHANNELS) {
      lag[name] = goal[name]
      value[name] = goal[name]
      velocity[name] = 0
    }
    state.initialized = true
    return
  }
  for (const name of CHANNELS) {
    const omega = OMEGA[name]
    // Goals switch in steps; the lag rounds the step off so the spring starts gently.
    lag[name] += (goal[name] - lag[name]) * (1 - Math.exp(-omega * 2.5 * dt))
    const target = lag[name]
    const y = value[name] - target
    const e = Math.exp(-omega * dt)
    const k = velocity[name] + omega * y
    value[name] = target + (y + k * dt) * e
    velocity[name] = (velocity[name] - omega * k * dt) * e
  }
}

function mix(a: number, b: number, t: number) {
  return a + (b - a) * t
}

function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function ease(value: number) {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

function tune() {
  if (process.env.NODE_ENV !== 'production') {
    const over = (globalThis as { __smokeTune?: Partial<typeof SMOKE_TUNE> }).__smokeTune
    if (over) Object.assign(SMOKE_TUNE, over)
  }
  return SMOKE_TUNE
}

const frameScratch = [0, 0, 0, 0]

function blendFrameToward(frame: number[], target: readonly number[], weight: number) {
  for (let index = 0; index < 4; index += 1) frame[index] = mix(frame[index]!, target[index]!, weight)
}

/** Seat-local spots of the props on the rail. */
export function getSmokeSpots(anchors: AvatarAnchors, out: { tray: Vec3; pack: Vec3; lighter: Vec3 }) {
  const T = tune()
  out.tray[0] = anchors.railL[0] + T.trayX
  out.tray[1] = anchors.railL[1] + T.trayY
  out.tray[2] = anchors.railL[2] + T.trayZ
  out.pack[0] = out.tray[0] + T.packX
  out.pack[1] = out.tray[1] + T.packY
  out.pack[2] = out.tray[2] + T.packZ
  out.lighter[0] = anchors.railR[0] + T.lighterX
  out.lighter[1] = anchors.railR[1] + T.lighterY
  out.lighter[2] = anchors.railR[2] + T.lighterZ
  return out
}

const spots = { tray: [0, 0, 0] as Vec3, pack: [0, 0, 0] as Vec3, lighter: [0, 0, 0] as Vec3 }

/**
 * Lays the smoker's arms over the animator's pose (in place). Call right after
 * updateAvatarAnimator and before the arm solve.
 */
export function applySmokePose(state: SeatSmokeState, pose: AvatarPose, anchors: AvatarAnchors) {
  const v = state.value
  const own = ease(v.own)
  const ownR = ease(v.ownR)
  if (own < 0.001 && ownR < 0.001 && v.dip < 0.002 && Math.abs(v.tilt) < 0.002) return
  const T = tune()
  getSmokeSpots(anchors, spots)

  if (own >= 0.001) {
    const m = clamp01(v.mouth)
    const c = clamp01(v.cup)
    const tr = clamp01(v.tray)
    const pk = clamp01(v.pack)
    const restX = anchors.railL[0] + T.restX
    const restY = anchors.railL[1] + T.restY
    const restZ = anchors.railL[2] + T.restZ
    const mouthX = anchors.chin[0] + T.mouthWrist[0]!
    const mouthY = anchors.chin[1] + T.mouthWrist[1]!
    const mouthZ = anchors.chin[2] + T.mouthWrist[2]!
    const cupX = anchors.chin[0] + T.cupWrist[0]!
    const cupY = anchors.chin[1] + T.cupWrist[1]!
    const cupZ = anchors.chin[2] + T.cupWrist[2]!
    // The hand travels to the mouth on an arc: out and forward round the elbow, not a straight line.
    const arc = 4 * m * (1 - m)
    const fix = state.fix
    let x = restX + m * (mouthX + fix.mouth[0] - restX) + c * (cupX - restX) + tr * (spots.tray[0] + 0.03 + fix.tray[0] - restX) + pk * (spots.pack[0] + 0.03 + fix.pack[0] - restX)
    let y = restY + m * (mouthY + fix.mouth[1] - restY) + c * (cupY - restY) + tr * (spots.tray[1] + 0.16 + fix.tray[1] - restY) + pk * (spots.pack[1] + 0.15 + fix.pack[1] - restY)
    let z = restZ + m * (mouthZ + fix.mouth[2] - restZ) + c * (cupZ - restZ) + tr * (spots.tray[2] + 0.2 + fix.tray[2] - restZ) + pk * (spots.pack[2] + 0.2 + fix.pack[2] - restZ)
    x -= 0.05 * arc
    // (People round: further out in front, or the lit end came up through the cheek.)
    z -= 0.14 * arc
    // A lift on the way over to the ashtray or the pack, and the dabs that put it out.
    y += 0.05 * 4 * (tr * (1 - tr) + pk * (1 - pk)) - 0.022 * v.dab
    pose.handL[0] = mix(pose.handL[0], x, own)
    pose.handL[1] = mix(pose.handL[1], y, own)
    pose.handL[2] = mix(pose.handL[2], z, own)
    const rest = Math.max(0, 1 - m - c - tr - pk)
    const total = rest + m + c + tr + pk
    for (let index = 0; index < 4; index += 1) {
      frameScratch[index] = (rest * T.restFrame[index]! + m * T.mouthFrame[index]! + c * T.cupFrame[index]! + (tr + pk) * T.reachFrame[index]!) / total
    }
    blendFrameToward(pose.frameL, frameScratch, own)
    // Never the animator's own hand target: it is rebuilt only every other frame on a calm seat.
    copyHandTarget(pose.handShapeL, state.shapeL)
    blendHandShape(state.shapeL, 'cupFlame', own * c * (1 - clamp01(v.pinch)))
    blendHandShape(state.shapeL, 'cig', own * clamp01(v.pinch))
    state.shapeL.drum *= 1 - own
    pose.handShapeL = state.shapeL
    pose.fingerCurlL *= 1 - own
    pose.stackGrip *= 1 - own
    pose.elbowOut *= 1 - own
    pose.elbowUp *= 1 - own
    pose.headFollow *= 1 - own
    // Over to the ashtray the elbow stays down by the chair's arm, not out like a wing.
    pose.hangL = Math.max(pose.hangL, TRAY_ELBOW_IN * own * (tr + pk))
  }

  if (ownR >= 0.001) {
    const up = clamp01(v.rUp)
    const home = clamp01(v.rHome)
    const upX = anchors.chin[0] + T.lighterWrist[0]! + state.fix.flame[0]
    const upY = anchors.chin[1] + T.lighterWrist[1]! + state.fix.flame[1]
    const upZ = anchors.chin[2] + T.lighterWrist[2]! + state.fix.flame[2]
    const baseX = pose.handR[0]
    const baseY = pose.handR[1]
    const baseZ = pose.handR[2]
    const arc = 4 * up * (1 - up)
    const x = baseX + home * (spots.lighter[0] - 0.02 - baseX) + up * (upX - baseX) + 0.04 * arc
    const y = baseY + home * (spots.lighter[1] + 0.13 - baseY) + up * (upY - baseY) + 0.04 * 4 * home * (1 - home)
    const z = baseZ + home * (spots.lighter[2] + 0.2 - baseZ) + up * (upZ - baseZ) - 0.08 * arc
    pose.handR[0] = mix(baseX, x, ownR)
    pose.handR[1] = mix(baseY, y, ownR)
    pose.handR[2] = mix(baseZ, z, ownR)
    const total = Math.min(1, up + home)
    if (total > 0.001) {
      for (let index = 0; index < 4; index += 1) {
        frameScratch[index] = (up * T.lighterFrame[index]! + home * T.lighterReachFrame[index]!) / (up + home)
      }
      blendFrameToward(pose.frameR, frameScratch, ownR * total)
    }
    copyHandTarget(pose.handShapeR, state.shapeR)
    const grip = ownR * clamp01(v.grip)
    const strike = clamp01(v.thumb)
    blendHandShape(state.shapeR, 'lighter', grip * (1 - strike))
    blendHandShape(state.shapeR, 'lighterStrike', grip * strike)
    state.shapeR.drum *= 1 - ownR
    // The strike is a snap of the thumb.
    state.shapeR.speed = Math.max(state.shapeR.speed, 1 + 1.2 * grip)
    pose.handShapeR = state.shapeR
    pose.fingerCurlR *= 1 - ownR
    pose.stackGrip *= 1 - ownR
    pose.elbowOut *= 1 - ownR
    pose.elbowUp *= 1 - ownR
  }

  // The hand comes to the mouth, so the mouth waits for it: no looking about mid-drag.
  const still = 1 - 0.8 * own * clamp01(v.mouth + v.cup)
  pose.bones.Head[1] *= still
  pose.bones.Neck[1] *= still
  // The head: down to the flame, back a little to blow the smoke up and away.
  const nod = 0.13 * v.dip - 0.17 * v.tilt
  pose.bones.Head[0] += nod
  pose.bones.Neck[0] += 0.4 * nod
  pose.bones.Chest[0] += -0.03 * v.tilt
}

// ---------------------------------------------------------------------------------------------
// Props and particles (three.js)
// ---------------------------------------------------------------------------------------------

const PAPER = new THREE.Color('#ece7dc')
const FILTER = new THREE.Color('#c58a45')
const FILTER_BAND = new THREE.Color('#b9a26a')
const ASH = new THREE.Color('#77726c')
const SCORCH = new THREE.Color('#5a4030')
const STEEL = new THREE.Color('#aab0b6')
const STEEL_DARK = new THREE.Color('#4a4e53')
const TRAY_GLASS = new THREE.Color('#5a3518')
const TRAY_DARK = new THREE.Color('#2b190c')
const PACK_RED = new THREE.Color('#8e1f1c')
const PACK_WHITE = new THREE.Color('#e6e0d2')
const PACK_GOLD = new THREE.Color('#b8933f')

function tint(geometry: THREE.BufferGeometry, color: THREE.Color) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  if (flat !== geometry) geometry.dispose()
  const count = flat.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = color.r
    colors[index * 3 + 1] = color.g
    colors[index * 3 + 2] = color.b
  }
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  flat.deleteAttribute('uv')
  return flat
}

function merged(parts: THREE.BufferGeometry[]) {
  const geometry = mergeGeometries(parts, false)!
  parts.forEach(part => part.dispose())
  geometry.computeVertexNormals()
  return geometry
}

function softTexture(size: number, paint: (u: number, v: number) => [number, number, number, number]) {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = paint((x + 0.5) / size, (y + 0.5) / size)
      const o = (y * size + x) * 4
      data[o] = Math.round(clamp01(r) * 255)
      data[o + 1] = Math.round(clamp01(g) * 255)
      data[o + 2] = Math.round(clamp01(b) * 255)
      data[o + 3] = Math.round(clamp01(a) * 255)
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

/** Three burning tips' threads (about two hundred specks each) and two exhales at once. All one draw. */
const PUFF_COUNT = 700

interface Puff {
  age: number
  life: number
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  from: number
  to: number
  alpha: number
  spin: number
  phase: number
  sway: number
  rise: number
  /** Billboard roll (radians), as SpriteMaterial.rotation was. */
  roll: number
  /** Longer than it is wide by this much: smoke is never a ball. */
  stretch: number
  /** How far it is eaten away by the time it is gone (0 not at all .. 1). */
  tear: number
  /**
   * A speck of the thin line off a burning tip (0: a loose puff): the size of its world, for how far up
   * it has come. All of a line's specks follow the same slow currents, so it curls as one thread and
   * comes apart higher up, where each one's own drift takes over.
   */
  thread: number
  from0: number
}

/**
 * The smoke pool as one draw: every live puff is an instance of a camera-facing
 * quad. The shader is three's sprite shader with the position, size, roll and
 * opacity read per instance instead of from a sprite and its own material, so a
 * puff looks exactly as it did as a THREE.Sprite. All puffs share one colour and
 * texture with normal blending, so the order they are drawn in does not change
 * the result (it was 56 sprites, up to ~25 draws, before).
 */
const PUFF_VERTEX = /* glsl */ `
  attribute vec4 puffAt;
  attribute vec4 puffLook;
  varying vec2 vPuffUv;
  varying float vPuffAlpha;
  varying float vPuffTear;
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  #include <clipping_planes_pars_vertex>
  void main() {
    vPuffUv = uv;
    vPuffAlpha = puffLook.y;
    vPuffTear = puffLook.z;
    vec4 mvPosition = modelViewMatrix * vec4(puffAt.xyz, 1.0);
    vec2 scale = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz)) * puffAt.w;
    vec2 alignedPosition = position.xy * scale * vec2(puffLook.w, 1.0);
    vec2 rotatedPosition;
    rotatedPosition.x = cos(puffLook.x) * alignedPosition.x - sin(puffLook.x) * alignedPosition.y;
    rotatedPosition.y = sin(puffLook.x) * alignedPosition.x + cos(puffLook.x) * alignedPosition.y;
    mvPosition.xy += rotatedPosition;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <clipping_planes_vertex>
    #include <fog_vertex>
  }
`

const PUFF_FRAGMENT = /* glsl */ `
  uniform vec3 diffuse;
  uniform sampler2D map;
  varying vec2 vPuffUv;
  varying float vPuffAlpha;
  varying float vPuffTear;
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  #include <clipping_planes_pars_fragment>
  void main() {
    vec4 diffuseColor = vec4(diffuse, vPuffAlpha);
    #include <clipping_planes_fragment>
    vec3 outgoingLight = vec3(0.0);
    #include <logdepthbuf_fragment>
    // (Red: the smoke's own grain. Alpha: how it thins to its edge. It wears through where the grain is thin.)
    vec4 puffTexel = texture2D(map, vPuffUv);
    diffuseColor.a *= puffTexel.a * smoothstep(vPuffTear - 0.3, vPuffTear + 0.28, puffTexel.r);
    outgoingLight = diffuseColor.rgb;
    #include <opaque_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

/** The pool's draw: instance data is filled each frame by updateSmokeTable. */
export interface PuffBatch {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>
  /** Per instance: x, y, z (group space) and size. */
  at: THREE.InstancedBufferAttribute
  /** Per instance: roll, opacity, how far it is worn through, how much longer than wide. */
  look: THREE.InstancedBufferAttribute
}

function createPuffBatch(map: THREE.Texture, color: THREE.ColorRepresentation, capacity: number): PuffBatch {
  const geometry = new THREE.InstancedBufferGeometry()
  // three's own sprite quad (same corners, uvs and winding).
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  const at = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage)
  const look = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage)
  geometry.setAttribute('puffAt', at)
  geometry.setAttribute('puffLook', look)
  geometry.instanceCount = 0
  // Sorting only: moved to the live puffs' middle each frame (see updateSmokeTable).
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1)
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      diffuse: { value: new THREE.Color(color) },
      map: { value: map },
    },
    vertexShader: PUFF_VERTEX,
    fragmentShader: PUFF_FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: true,
  })
  material.name = 'smoke-puffs'
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'smoke-puff-batch'
  mesh.renderOrder = 6
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.visible = false
  mesh.raycast = () => {}
  return { mesh, at, look }
}

/** Everything the table's smokers share: geometry, materials, textures and the smoke pool. */
export interface SmokeTable {
  roster: SmokeRoster
  /** World-space smoke (add to the scene). */
  group: THREE.Group
  /** Every live puff, one draw. */
  puffBatch: PuffBatch
  puffs: Puff[]
  cursor: number
  /** Seconds of smoke so far: the currents every thread curls in. */
  clock: number
  random: () => number
  paper: THREE.MeshStandardMaterial
  metal: THREE.MeshStandardMaterial
  geometry: {
    filter: THREE.BufferGeometry
    paper: THREE.BufferGeometry
    ash: THREE.BufferGeometry
    ember: THREE.BufferGeometry
    lighterBody: THREE.BufferGeometry
    lighterLid: THREE.BufferGeometry
    tray: THREE.BufferGeometry
    pack: THREE.BufferGeometry
    butt: THREE.BufferGeometry
  }
  textures: { puff: THREE.DataTexture; flame: THREE.DataTexture; glow: THREE.DataTexture }
  /** Every seat's ashtray, pack and lighter, drawn as four instanced meshes (see `syncSmokeProps`). */
  props: SmokeProps
  disposables: Array<{ dispose: () => void }>
}

/**
 * Draw-call budget: every seat keeps an ashtray, a pack and a lighter (body and lid) on the rail,
 * which was four draws a seat all night long. The per-seat meshes are now placeholders on a layer
 * no camera draws: they still carry the animation, and once a frame their world matrices are
 * copied into one instanced mesh per prop (four draws for the whole table).
 */
interface SmokeProps {
  rigs: Set<SeatSmokeRig>
  tray: THREE.InstancedMesh
  pack: THREE.InstancedMesh
  lighterBody: THREE.InstancedMesh
  lighterLid: THREE.InstancedMesh
}

/** Seats at a table, plus one to spare. */
const SMOKE_PROP_CAPACITY = 10
/** A layer no camera looks at (the chips' placeholders use 3). */
const SMOKE_PROP_PROXY_LAYER = 4

function createSmokeProps(table: Pick<SmokeTable, 'paper' | 'metal' | 'geometry' | 'group'>): SmokeProps {
  const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string, shadow: boolean) => {
    const mesh = new THREE.InstancedMesh(geometry, material, SMOKE_PROP_CAPACITY)
    mesh.name = name
    mesh.castShadow = shadow
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.count = 0
    table.group.add(mesh)
    return mesh
  }
  return {
    rigs: new Set(),
    tray: instanced(table.geometry.tray, table.paper, 'smoke-ashtrays', true),
    pack: instanced(table.geometry.pack, table.paper, 'smoke-packs', false),
    lighterBody: instanced(table.geometry.lighterBody, table.metal, 'smoke-lighter-bodies', true),
    lighterLid: instanced(table.geometry.lighterLid, table.metal, 'smoke-lighter-lids', false),
  }
}

/** Shown all the way up to `root`? null: not under `root` at all (a removed seat, a rebuilt scene). */
function shownUnder(object: THREE.Object3D, root: THREE.Object3D): boolean | null {
  let shown = true
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (node === root) return shown
    if (!node.visible) shown = false
  }
  return null
}

function sceneRootOf(object: THREE.Object3D): THREE.Object3D {
  let node = object
  while (node.parent) node = node.parent
  return node
}

/** Copies every shown seat prop into the instanced meshes. Once per frame, after the seats moved. */
function syncSmokeProps(table: SmokeTable) {
  const props = table.props
  const root = sceneRootOf(table.group)
  const meshes = [props.tray, props.pack, props.lighterBody, props.lighterLid] as const
  const counts = [0, 0, 0, 0]
  for (const rig of props.rigs) {
    const proxies = [rig.tray, rig.pack, rig.lighterBody, rig.lid] as const
    for (let kind = 0; kind < 4; kind += 1) {
      const proxy = proxies[kind]!
      const shown = shownUnder(proxy, root)
      if (shown === null) {
        // Not in this scene: a hand-held rig under another root keeps drawing its own meshes.
        continue
      }
      if (!shown || counts[kind]! >= SMOKE_PROP_CAPACITY) continue
      proxy.updateWorldMatrix(true, false)
      meshes[kind]!.setMatrixAt(counts[kind]!, proxy.matrixWorld)
      counts[kind]! += 1
    }
  }
  for (let kind = 0; kind < 4; kind += 1) {
    const mesh = meshes[kind]!
    if (mesh.count === 0 && counts[kind] === 0) continue
    mesh.count = counts[kind]!
    mesh.instanceMatrix.needsUpdate = true
  }
}

const LIGHTER_W = 0.105
const LIGHTER_H = 0.105
const LIGHTER_LID_H = 0.058
const LIGHTER_D = 0.036
const TRAY_RADIUS = 0.15
const TRAY_HEIGHT = 0.055
const PACK_W = 0.16
const PACK_L = 0.25
const PACK_T = 0.062

export function createSmokeTable(): SmokeTable {
  const T = SMOKE_TUNE
  const disposables: Array<{ dispose: () => void }> = []
  const keep = <K extends { dispose: () => void }>(item: K) => {
    disposables.push(item)
    return item
  }
  // One lit program for every prop: plain vertex-coloured standard materials.
  const paper = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }))
  const metal = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.85 }))
  paper.name = 'smoke-prop-matte'
  metal.name = 'smoke-prop-metal'

  const r = T.cigRadius
  const filterGeometry = keep(merged([
    tint(new THREE.CylinderGeometry(r, r, T.filterLength, 10, 1, false).translate(0, T.filterLength / 2, 0), FILTER),
    tint(new THREE.CylinderGeometry(r * 1.02, r * 1.02, 0.006, 10, 1, true).translate(0, T.filterLength - 0.003, 0), FILTER_BAND),
  ]))
  // The paper is one unit long from the filter's end: scaled in Y as it burns down.
  // (Its last bit is scorched brown where the coal is.)
  const paperGeometry = keep(merged([
    tint(new THREE.CylinderGeometry(r * 0.97, r * 0.97, 0.93, 12, 1, true).translate(0, 0.465, 0), PAPER),
    tint(new THREE.CylinderGeometry(r * 0.955, r * 0.97, 0.07, 12, 1, true).translate(0, 0.965, 0), SCORCH),
  ]))
  // The ash is one unit long too, and a little crooked: it grows on the tip until it is tapped off.
  const ashShape = new THREE.CylinderGeometry(r * 0.6, r * 0.93, 1, 9, 3, false).translate(0, 0.5, 0)
  {
    const at = ashShape.getAttribute('position')
    for (let vertex = 0; vertex < at.count; vertex += 1) {
      const y = at.getY(vertex)
      const lump = 1 + 0.12 * Math.sin(vertex * 12.9)
      at.setXYZ(vertex, at.getX(vertex) * lump + r * 0.35 * y * y, y, at.getZ(vertex) * lump)
    }
  }
  const ashGeometry = keep(merged([tint(ashShape, ASH)]))
  // The coal between paper and ash: a narrow uneven ring.
  const emberGeometry = keep(new THREE.CylinderGeometry(r * 0.96, r * 1.0, 0.012, 12, 1, false).translate(0, 0.006, 0))

  // Zippo-style lighter: origin at the middle of the bottom, +Y up, lid hinged on the -X edge.
  const lighterBody = keep(merged([
    tint(roundedBox(LIGHTER_W, LIGHTER_H, LIGHTER_D, 2, 0.008).translate(0, LIGHTER_H / 2, 0), STEEL),
    // The insert: chimney and striker wheel.
    tint(new THREE.BoxGeometry(LIGHTER_W * 0.5, 0.046, LIGHTER_D * 0.66).translate(-LIGHTER_W * 0.08, LIGHTER_H + 0.023, 0), STEEL_DARK),
    tint(new THREE.CylinderGeometry(0.013, 0.013, LIGHTER_D * 0.7, 10).rotateX(Math.PI / 2).translate(LIGHTER_W * 0.3, LIGHTER_H + 0.014, 0), STEEL_DARK),
  ]))
  const lighterLid = keep(tint(roundedBox(LIGHTER_W, LIGHTER_LID_H, LIGHTER_D, 2, 0.008).translate(LIGHTER_W / 2, LIGHTER_LID_H / 2, 0), STEEL))

  // Ashtray: a heavy amber glass dish with a bed of ash and three rests on the rim.
  const dish = new THREE.LatheGeometry([
    new THREE.Vector2(0, 0.004),
    new THREE.Vector2(TRAY_RADIUS * 0.92, 0.004),
    new THREE.Vector2(TRAY_RADIUS, 0.014),
    new THREE.Vector2(TRAY_RADIUS, TRAY_HEIGHT - 0.006),
    new THREE.Vector2(TRAY_RADIUS * 0.96, TRAY_HEIGHT),
    new THREE.Vector2(TRAY_RADIUS * 0.82, TRAY_HEIGHT),
    new THREE.Vector2(TRAY_RADIUS * 0.72, 0.02),
    new THREE.Vector2(0, 0.018),
  ], 28)
  const trayParts: THREE.BufferGeometry[] = [tint(dish, TRAY_GLASS)]
  trayParts.push(tint(new THREE.CylinderGeometry(TRAY_RADIUS * 0.68, TRAY_RADIUS * 0.68, 0.004, 20).translate(0, 0.021, 0), ASH))
  for (let index = 0; index < 3; index += 1) {
    const angle = (index / 3) * Math.PI * 2 + Math.PI / 2
    const rest = new THREE.BoxGeometry(0.036, 0.008, TRAY_RADIUS * 0.2).translate(0, TRAY_HEIGHT - 0.003, -TRAY_RADIUS * 0.9)
    rest.rotateY(angle)
    trayParts.push(tint(rest, TRAY_DARK))
  }
  const trayGeometry = keep(merged(trayParts))

  // Soft pack lying on its back: long axis along -Z (the open end toward the player at +Z).
  const packParts: THREE.BufferGeometry[] = [
    tint(new THREE.BoxGeometry(PACK_W, PACK_T, PACK_L * 0.46).translate(0, PACK_T / 2, -PACK_L * 0.27), PACK_WHITE),
    tint(new THREE.BoxGeometry(PACK_W * 1.004, PACK_T * 1.004, PACK_L * 0.5).translate(0, PACK_T / 2, PACK_L * 0.21), PACK_RED),
    tint(new THREE.BoxGeometry(PACK_W * 1.008, PACK_T * 1.008, 0.012).translate(0, PACK_T / 2, -PACK_L * 0.04), PACK_GOLD),
  ]
  // A few filters showing at the open end.
  for (let index = 0; index < 4; index += 1) {
    const end = new THREE.CylinderGeometry(r, r, 0.02, 8).rotateX(Math.PI / 2)
    end.translate(-PACK_W * 0.3 + index * PACK_W * 0.2, PACK_T * 0.62, PACK_L * 0.46 + 0.006)
    packParts.push(tint(end, FILTER))
  }
  const packGeometry = keep(merged(packParts))

  const buttGeometry = keep(merged([
    tint(new THREE.CylinderGeometry(r, r, T.filterLength, 8, 1, false).translate(0, T.filterLength / 2, 0), FILTER),
    tint(new THREE.CylinderGeometry(r * 0.8, r * 0.97, 0.03, 8, 1, false).translate(0, T.filterLength + 0.015, 0), ASH),
  ]))

  // A piece of smoke: drawn-out wisps of grain (red) inside a soft, uneven edge (alpha).
  const puff = keep(softTexture(96, (u, v) => {
    const warp = 0.09 * Math.sin(v * 9 + 1.7 * Math.sin(u * 5)) + 0.05 * Math.sin(u * 17 + v * 11)
    const dx = u - 0.5 + warp * 0.6
    const dy = v - 0.5 + 0.06 * Math.sin(u * 8 + 2)
    const d = Math.sqrt(dx * dx + dy * dy) * 2.15
    const fall = Math.max(0, 1 - d * d)
    // (Stretched one way, bent the other: strands, not dots.)
    let grain = 0
    let size = 1
    for (let octave = 0; octave < 4; octave += 1) {
      const f = 2 ** octave
      grain += size * Math.sin((u * 5 + warp * 9) * f + 2.1 * Math.sin(v * 3 * f + octave * 1.9)) * Math.cos((v * 2.6 + warp * 6) * f + octave * 2.3)
      size *= 0.58
    }
    return [0.5 + 0.34 * grain, 1, 1, fall * fall * (3 - 2 * fall)]
  }))
  // (Numbers, not a picture.)
  puff.colorSpace = THREE.NoColorSpace
  const flame = keep(softTexture(64, (u, v) => {
    // Teardrop: wide low down, a point at the top (v = 1). Blue at the wick, yellow-white body.
    const h = v
    const half = 0.3 * Math.sin(Math.min(1, h * 1.25) * Math.PI) ** 0.8 * (1 - 0.55 * h) + 0.012
    const side = Math.abs(u - 0.5) / half
    const body = Math.max(0, 1 - side * side) * (h > 0.02 ? 1 : 0) * (1 - h ** 3)
    const core = Math.max(0, 1 - side * 1.9) * (1 - h)
    const blue = Math.max(0, 1 - h / 0.22)
    return [mix(1, 0.3, blue) , mix(0.62 + 0.3 * core, 0.5, blue), mix(0.16 + 0.5 * core, 1, blue), body * (0.9 - 0.3 * blue)]
  }))
  const glow = keep(softTexture(32, (u, v) => {
    const dx = u - 0.5
    const dy = v - 0.5
    const fall = Math.max(0, 1 - 4 * (dx * dx + dy * dy))
    return [1, 0.62, 0.28, fall * fall]
  }))

  const group = new THREE.Group()
  group.name = 'smoke-puffs'
  const puffs: Puff[] = []
  for (let index = 0; index < PUFF_COUNT; index += 1) {
    puffs.push({ age: 1, life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, from: 0, to: 0, alpha: 0, spin: 0, phase: 0, sway: 0, rise: 0, roll: 0, stretch: 1, tear: 0, thread: 0, from0: 0 })
  }
  const puffBatch = createPuffBatch(puff, '#a9a49b', PUFF_COUNT)
  keep(puffBatch.mesh.geometry)
  keep(puffBatch.mesh.material)
  group.add(puffBatch.mesh)
  const geometry = {
    filter: filterGeometry,
    paper: paperGeometry,
    ash: ashGeometry,
    ember: emberGeometry,
    lighterBody,
    lighterLid,
    tray: trayGeometry,
    pack: packGeometry,
    butt: buttGeometry,
  }
  const props = createSmokeProps({ paper, metal, geometry, group })
  disposables.push(props.tray, props.pack, props.lighterBody, props.lighterLid)
  return {
    roster: createSmokeRoster(),
    group,
    puffBatch,
    puffs,
    cursor: 0,
    clock: 0,
    random: mulberry(90210),
    paper,
    metal,
    geometry,
    textures: { puff, flame, glow },
    props,
    disposables,
  }
}

export function disposeSmokeTable(table: SmokeTable) {
  table.group.removeFromParent()
  table.disposables.forEach(item => item.dispose())
  table.disposables.length = 0
}

function emitPuff(
  table: SmokeTable,
  x: number, y: number, z: number,
  vx: number, vy: number, vz: number,
  from: number, to: number, life: number, alpha: number, sway: number
) {
  const index = table.cursor
  table.cursor = (table.cursor + 1) % PUFF_COUNT
  const puff = table.puffs[index]!
  puff.age = 0
  puff.life = life
  puff.x = x
  puff.y = y
  puff.z = z
  puff.vx = vx
  puff.vy = vy
  puff.vz = vz
  puff.from = from
  puff.to = to
  puff.alpha = alpha
  puff.spin = (table.random() - 0.5) * 1.4
  puff.phase = table.random() * Math.PI * 2
  puff.sway = sway
  puff.rise = Math.max(vy, to * 0.9)
  puff.roll = table.random() * Math.PI * 2
  puff.stretch = 1.15 + 0.75 * table.random()
  puff.tear = 0.45 + 0.3 * table.random()
  puff.thread = 0
  puff.from0 = y
  return puff
}

/** Where a burning tip's thread has got to: what is owed since the last frame, and where the tip was then. */
export interface SmokeThread { owed: number; x: number; y: number; z: number; on: boolean }
export function createSmokeThread(): SmokeThread {
  return { owed: 0, x: 0, y: 0, z: 0, on: false }
}
/** One speck of the thread every so many seconds: close enough that they run together into a line. */
const THREAD_EVERY = 0.012

/**
 * The thin line of smoke off a burning tip at (x, y, z) (world; `scale`: world units per seat unit).
 * Specks are laid along the way the tip moved since the last frame, so the line trails unbroken
 * behind a moving hand. `strength` 0..1.
 */
export function emitSmokeThread(table: SmokeTable, thread: SmokeThread, x: number, y: number, z: number, scale: number, delta: number, strength: number) {
  const dt = Math.min(0.1, Math.max(0, delta))
  if (!thread.on || strength <= 0) {
    thread.on = strength > 0
    thread.owed = 0
  } else {
    thread.owed += dt
    const rnd = table.random
    // (A hand on the move leaves its line further apart: more specks then, each fainter.)
    const moved = Math.hypot(x - thread.x, y - thread.y, z - thread.z)
    const every = Math.max(0.004, Math.min(THREAD_EVERY, dt * 0.008 * scale / Math.max(1e-6, moved)))
    const share = 0.62 + 0.38 * (every / THREAD_EVERY)
    for (let k = 0; thread.owed >= every && k < 9; k += 1) {
      thread.owed -= every
      const back = dt > 0 ? Math.min(1, thread.owed / dt) : 0
      const puff = emitPuff(
        table, x + (thread.x - x) * back, y + (thread.y - y) * back + 0.3 * scale * thread.owed, z + (thread.z - z) * back,
        (rnd() - 0.5) * 0.05 * scale, (0.3 + 0.03 * rnd()) * scale, (rnd() - 0.5) * 0.05 * scale,
        0.016 * scale, (0.08 + 0.05 * rnd()) * scale, 1.9 + 0.5 * rnd(), SMOKE_TUNE.wispAlpha * strength * share, 0
      )
      puff.rise = (0.23 + 0.03 * rnd()) * scale
      puff.thread = scale
      puff.stretch = 1.3
      puff.tear = 0.35
      puff.age = Math.min(puff.life * 0.2, thread.owed)
    }
    thread.owed = Math.min(thread.owed, THREAD_EVERY)
  }
  thread.x = x
  thread.y = y
  thread.z = z
}

/**
 * One breath out, `u` (0..1) of the way through it, from the lips at (x, y, z) along the unit direction
 * (dx, dy, dz): a narrow stream that slows, opens out and lifts. `big`: a long, satisfied one.
 */
export function emitSmokeExhale(table: SmokeTable, x: number, y: number, z: number, dx: number, dy: number, dz: number, u: number, big: boolean, scale: number, alpha = SMOKE_TUNE.puffAlpha) {
  const rnd = table.random
  // Dense and fast at first, thinning to nothing: a breath, not a tap turned on and off.
  const push = Math.sin(Math.PI * Math.min(1, 0.18 + 0.82 * u)) ** 0.7
  const speed = (big ? 1.35 : 1.05) * (0.35 + 0.65 * push) * (0.75 + 0.5 * rnd()) * scale
  const wide = 0.13 + 0.12 * u
  const puff = emitPuff(
    table, x, y, z,
    (dx + (rnd() - 0.5) * wide * 2) * speed, (dy + (rnd() - 0.5) * wide * 1.5) * speed, (dz + (rnd() - 0.5) * wide * 2) * speed,
    0.045 * scale, (big ? 0.62 : 0.48) * scale * (0.65 + 0.7 * rnd()), 2 + 1.2 * rnd(),
    alpha * (0.35 + 0.65 * push), 0.035 * scale
  )
  puff.stretch = 1.25 + 0.9 * rnd()
  puff.tear = 0.55 + 0.35 * rnd()
}

/** One soft puff into the shared pool (world space; sizes and speeds in world units). */
export function emitSmokePuff(
  table: SmokeTable,
  position: THREE.Vector3, velocity: THREE.Vector3,
  from: number, to: number, life: number, alpha: number, sway: number
) {
  emitPuff(table, position.x, position.y, position.z, velocity.x, velocity.y, velocity.z, from, to, life, alpha, sway)
}

/** Where the lighter's wick is, in the lighter's own space (its base at the origin, +Y up). */
export const SMOKE_LIGHTER_WICK: readonly [number, number, number] = [-LIGHTER_W * 0.08, LIGHTER_H + 0.05, 0]

/** Moves and fades the shared smoke. Once per frame. */
export function updateSmokeTable(table: SmokeTable, delta: number, reducedMotion: boolean) {
  syncSmokeProps(table)
  const dt = Math.min(0.1, Math.max(0, delta))
  table.clock += dt
  const clock = table.clock
  const batch = table.puffBatch
  const at = batch.at.array as Float32Array
  const look = batch.look.array as Float32Array
  let live = 0
  let cx = 0
  let cy = 0
  let cz = 0
  for (let index = 0; index < PUFF_COUNT; index += 1) {
    const puff = table.puffs[index]!
    if (puff.age >= puff.life || reducedMotion) {
      puff.age = puff.life
      continue
    }
    puff.age += dt
    const u = puff.age / puff.life
    if (u >= 1) continue
    // Air drag, a slow rise and a lazy sideways curl.
    const drag = Math.exp(-2.4 * dt)
    puff.vx *= drag
    puff.vz *= drag
    // Settles to a slow rise.
    puff.vy = puff.vy * drag + puff.rise * (1 - drag)
    if (puff.thread > 0) {
      // Up a little way as a straight line, then wound about by the room's slow air, wider the higher
      // it gets; near the end every speck goes its own way and the line frays.
      const h = (puff.y - puff.from0) / puff.thread
      const wind = 0.2 * puff.thread * Math.min(1, h * h * 9)
      const fray = 0.09 * puff.thread * u * u
      puff.x += (puff.vx * 0.4 + wind * (Math.sin(h * 13 - clock * 2.3) + 0.5 * Math.sin(h * 27 + clock * 1.1)) + fray * Math.sin(puff.phase * 5)) * dt
      puff.y += puff.vy * dt
      puff.z += (puff.vz * 0.4 + 0.7 * wind * Math.cos(h * 11 - clock * 1.9) + fray * Math.cos(puff.phase * 3)) * dt
    } else {
      const curl = puff.sway * Math.sin(puff.phase + puff.age * 2.6)
      puff.x += (puff.vx + curl) * dt
      puff.y += puff.vy * dt
      puff.z += (puff.vz + puff.sway * Math.cos(puff.phase * 1.7 + puff.age * 2.1)) * dt
    }
    const size = mix(puff.from, puff.to, puff.thread > 0 ? u * u : 1 - (1 - u) * (1 - u))
    puff.roll += puff.spin * dt
    const fadeIn = Math.min(1, u / 0.1)
    at[live * 4] = puff.x
    at[live * 4 + 1] = puff.y
    at[live * 4 + 2] = puff.z
    at[live * 4 + 3] = size
    look[live * 4] = puff.roll
    look[live * 4 + 1] = puff.alpha * fadeIn * (1 - u) * (1 - u * 0.4)
    look[live * 4 + 2] = puff.tear * u
    look[live * 4 + 3] = puff.stretch
    cx += puff.x
    cy += puff.y
    cz += puff.z
    live += 1
  }
  const geometry = batch.mesh.geometry
  geometry.instanceCount = live
  batch.mesh.visible = live > 0
  if (live > 0) {
    // Transparent sorting only: the batch sorts at the middle of its puffs.
    geometry.boundingSphere!.center.set(cx / live, cy / live, cz / live)
    batch.at.clearUpdateRanges()
    batch.at.addUpdateRange(0, live * 4)
    batch.at.needsUpdate = true
    batch.look.clearUpdateRanges()
    batch.look.addUpdateRange(0, live * 4)
    batch.look.needsUpdate = true
  }
}

/** One seat's props. `group` goes under the seat root (seat-local space). */
export interface SeatSmokeRig {
  group: THREE.Group
  tray: THREE.Mesh
  pack: THREE.Mesh
  cig: THREE.Group
  paper: THREE.Mesh
  ash: THREE.Mesh
  ember: THREE.Mesh
  emberMaterial: THREE.MeshBasicMaterial
  emberGlow: THREE.Sprite
  lighter: THREE.Group
  lighterBody: THREE.Mesh
  lid: THREE.Mesh
  flame: THREE.Sprite
  flameGlow: THREE.Sprite
  butts: THREE.Mesh[]
  buttCursor: number
  materials: THREE.Material[]
  /** The smoke off this cigarette's tip, and how much ash is on it (seat units long). */
  thread: SmokeThread
  ashLength: number
  /** Set when the table's instanced meshes draw this rig's props. */
  table?: SmokeTable
}

/** The ash on a cigarette just lit or just tapped, and the most that holds on (seat units). */
const ASH_MIN = 0.006
const ASH_MAX = 0.042

/** How long a cigarette is, filter included, burnt this far down (0..1). */
export function getCigaretteLength(burn: number): number {
  return SMOKE_TUNE.filterLength + Math.max(0.02, (SMOKE_TUNE.cigLength - SMOKE_TUNE.filterLength) * (1 - 0.82 * clamp01(burn)))
}

/** The burning end of a cigarette as it is now: how short, how much ash, how hot. For every hand that holds one. */
export function dressCigarette(rig: SeatSmokeRig, burn: number, lit: boolean, glow: number, time: number, seed: number, delta: number, tapped: boolean, still = false) {
  const length = getCigaretteLength(burn)
  const paper = length - SMOKE_TUNE.filterLength
  if (burn < 0.004 && !lit) rig.ashLength = ASH_MIN
  if (tapped) rig.ashLength += (ASH_MIN - rig.ashLength) * (1 - Math.exp(-delta * 30))
  else if (lit) rig.ashLength = Math.min(ASH_MAX, rig.ashLength + delta * (0.0022 + 0.011 * clamp01(glow)))
  rig.paper.scale.y = paper
  rig.ember.position.y = length - 0.009
  rig.ash.position.y = length + 0.001
  rig.ash.scale.set(1, rig.ashLength, 1)
  rig.emberGlow.position.y = length
  // A dull red coal under its ash that opens up orange on a drag and dies back slowly after it.
  const flicker = still ? 0 : 0.05 * Math.sin(time * 9.1 + seed * 50) + 0.04 * Math.sin(time * 23.7 + seed * 9)
  const heat = lit ? 0.42 + 1.15 * clamp01(glow) + flicker * (0.4 + glow) : 0
  rig.emberMaterial.color.setRGB(heat, 0.2 * heat * heat + 0.035 * heat, 0.03 * heat * heat)
  rig.ember.visible = lit
  rig.ash.visible = lit || burn > 0.02
}

export function createSeatSmokeRig(table: SmokeTable, options: { instanced?: boolean } = {}): SeatSmokeRig {
  const T = SMOKE_TUNE
  const group = new THREE.Group()
  group.name = 'seat-smoke'
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, shadow = false) => {
    const item = new THREE.Mesh(geometry, material)
    item.castShadow = shadow
    item.receiveShadow = true
    parent.add(item)
    return item
  }
  const tray = mesh(table.geometry.tray, table.paper, group, true)
  tray.name = 'smoke-ashtray'
  const pack = mesh(table.geometry.pack, table.paper, group)
  pack.name = 'smoke-pack'

  const cig = new THREE.Group()
  cig.name = 'smoke-cigarette'
  group.add(cig)
  mesh(table.geometry.filter, table.paper, cig)
  const paper = mesh(table.geometry.paper, table.paper, cig)
  paper.position.y = T.filterLength
  const ash = mesh(table.geometry.ash, table.paper, cig)
  const emberMaterial = new THREE.MeshBasicMaterial({ color: '#000000' })
  const ember = mesh(table.geometry.ember, emberMaterial, cig)
  ember.receiveShadow = false
  const emberGlowMaterial = new THREE.SpriteMaterial({ map: table.textures.glow, color: '#ff7a2e', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })
  const emberGlow = new THREE.Sprite(emberGlowMaterial)
  emberGlow.visible = false
  cig.add(emberGlow)
  // Low tiers keep the ember and flame, not their soft halos (see drawBudget).
  markFarDetail(emberGlow)

  const lighter = new THREE.Group()
  lighter.name = 'smoke-lighter'
  group.add(lighter)
  const lighterBody = mesh(table.geometry.lighterBody, table.metal, lighter, true)
  const lid = mesh(table.geometry.lighterLid, table.metal, lighter)
  lid.position.set(-LIGHTER_W / 2, LIGHTER_H, 0)
  const flameMaterial = new THREE.SpriteMaterial({ map: table.textures.flame, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })
  const flame = new THREE.Sprite(flameMaterial)
  flame.center.set(0.5, 0.04)
  flame.visible = false
  flame.renderOrder = 7
  lighter.add(flame)
  flame.position.set(-LIGHTER_W * 0.08, LIGHTER_H + 0.046, 0)
  const flameGlowMaterial = new THREE.SpriteMaterial({ map: table.textures.glow, color: '#ffc27a', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending })
  const flameGlow = new THREE.Sprite(flameGlowMaterial)
  flameGlow.visible = false
  flameGlow.renderOrder = 5
  lighter.add(flameGlow)
  markFarDetail(flameGlow)
  flameGlow.position.set(-LIGHTER_W * 0.08, LIGHTER_H + 0.1, 0)

  const butts: THREE.Mesh[] = []
  for (let index = 0; index < 3; index += 1) {
    const butt = mesh(table.geometry.butt, table.paper, group)
    butt.visible = false
    butts.push(butt)
  }
  const rig: SeatSmokeRig = {
    group, tray, pack, cig, paper, ash, ember, emberMaterial, emberGlow, lighter, lighterBody, lid, flame, flameGlow, butts, buttCursor: 0,
    thread: createSmokeThread(), ashLength: ASH_MIN,
    materials: [emberMaterial, emberGlowMaterial, flameMaterial, flameGlowMaterial],
  }
  if (options.instanced !== false) {
    // Placeholders: the table's instanced meshes draw these four (see SmokeProps).
    for (const proxy of [tray, pack, lighterBody, lid]) proxy.layers.set(SMOKE_PROP_PROXY_LAYER)
    table.props.rigs.add(rig)
    rig.table = table
  }
  return rig
}

export function disposeSeatSmokeRig(rig: SeatSmokeRig | null | undefined) {
  if (!rig) return
  rig.group.removeFromParent()
  rig.table?.props.rigs.delete(rig)
  // Geometry, textures and the two prop materials belong to the table.
  rig.materials.forEach(material => material.dispose())
}

export interface SeatSmokeContext {
  /** The seat root (the rig's group is its child; anchors are in its space). */
  root: THREE.Object3D
  bones: ReadonlyMap<string, THREE.Bone> | null | undefined
  anchors: AvatarAnchors
  /** The lips in the Head bone's space. */
  mouthInHead?: THREE.Vector3 | null
  time: number
  delta: number
  reducedMotion: boolean
}

const UP = new THREE.Vector3(0, 1, 0)
const vA = new THREE.Vector3()
const vB = new THREE.Vector3()
const vC = new THREE.Vector3()
const vD = new THREE.Vector3()
const vE = new THREE.Vector3()
const vF = new THREE.Vector3()
const fingerPos = new THREE.Vector3()
const fingerAxis = new THREE.Vector3()
const fingerQuat = new THREE.Quaternion()
const socketPos = new THREE.Vector3()
const socketQuat = new THREE.Quaternion()
const lipsPos = new THREE.Vector3()
const lipsAxis = new THREE.Vector3()
const mouthLocal = new THREE.Vector3()
const headLocal = new THREE.Vector3()
const desired = new THREE.Vector3()
const ikTarget = new THREE.Vector3()
const ikPole = new THREE.Vector3()
const qA = new THREE.Quaternion()
const qB = new THREE.Quaternion()
const basis = new THREE.Matrix4()
const tipLocal = new THREE.Vector3()
const handPos = new THREE.Vector3()
const handQuat = new THREE.Quaternion()
const homeQuat = new THREE.Quaternion()
const rootInverse = new THREE.Matrix4()
const worldScratch = new THREE.Vector3()
const eulerScratch = new THREE.Euler()

function boneLocal(bone: THREE.Bone, out: THREE.Vector3) {
  return bone.getWorldPosition(out).applyMatrix4(rootInverse)
}

/**
 * Where the cigarette sits in the left hand, from the live finger bones (seat space): pinched
 * between the index and middle fingers on their middle segments, the filter on the palm side.
 */
function measureFingerSocket(bones: ReadonlyMap<string, THREE.Bone>, outPos: THREE.Vector3, outAxis: THREE.Vector3) {
  const T = SMOKE_TUNE
  const i3 = bones.get('Index3L')
  const i4 = bones.get('Index4L')
  const m3 = bones.get('Middle3L')
  const m4 = bones.get('Middle4L')
  if (!i3 || !i4 || !m3 || !m4) return false
  boneLocal(i3, vA)
  boneLocal(i4, vB)
  boneLocal(m3, vC)
  boneLocal(m4, vD)
  // Along the fingers, and across from the index to the middle finger.
  vE.copy(vB).sub(vA).add(vD).sub(vC).normalize()
  vA.lerp(vB, T.pinchAlong)
  vC.lerp(vD, T.pinchAlong)
  outPos.copy(vA).add(vC).multiplyScalar(0.5)
  vC.sub(vA).normalize()
  vF.copy(vE)
  // Out through the back of the (left) hand: the lit end.
  outAxis.crossVectors(vE, vC).normalize().addScaledVector(vE, T.pinchLean).normalize()
  // The cigarette's own origin is the filter tip.
  outPos.addScaledVector(outAxis, -T.pinchFromFilter)
  return true
}

function measureLighterSocket(bones: ReadonlyMap<string, THREE.Bone>, outPos: THREE.Vector3, outQuat: THREE.Quaternion) {
  const wrist = bones.get('WristR')
  const index = bones.get('Index2R')
  const pinky = bones.get('Pinky2R')
  const middle = bones.get('Middle2R')
  if (!wrist || !index || !pinky || !middle) return false
  boneLocal(wrist, vA)
  boneLocal(index, vB)
  boneLocal(pinky, vC)
  boneLocal(middle, vD)
  // Up the fist (little finger to index knuckle), and along the hand.
  vE.copy(vB).sub(vC).normalize()
  vD.sub(vA)
  const handLength = vD.length()
  vD.normalize()
  // Palm side (right hand): across the fingers' direction and the knuckle row.
  vC.crossVectors(vE, vD).normalize()
  // Lighter's axes: Y up the fist, Z out of the palm, X along the hand (hinge toward the wrist).
  vB.crossVectors(vE, vC).normalize()
  basis.makeBasis(vB, vE, vC)
  outQuat.setFromRotationMatrix(basis)
  const G = SMOKE_TUNE.lighterGrip
  outPos.copy(vA).addScaledVector(vD, handLength * G[0]!).addScaledVector(vC, G[1]!).addScaledVector(vE, G[2]!)
  return true
}

const wristBefore = new THREE.Vector3()
const savedArm = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()]
const solvedArm = new THREE.Quaternion()

function saveArm(chain: ArmChain) {
  savedArm[0]!.copy(chain.upper.quaternion)
  savedArm[1]!.copy(chain.lower.quaternion)
  savedArm[2]!.copy(chain.hand.quaternion)
}

/** Leaves the arm `weight` of the way from the saved pose to the pose it has now. */
function blendArm(chain: ArmChain, weight: number) {
  if (weight >= 0.9995) return
  const bones = [chain.upper, chain.lower, chain.hand]
  for (let index = 0; index < 3; index += 1) {
    const bone = bones[index]!
    solvedArm.copy(bone.quaternion)
    bone.quaternion.copy(savedArm[index]!).slerp(solvedArm, weight)
  }
  chain.upper.updateMatrixWorld(true)
}

/** Feeds a wrist miss (seat units) back into a goal's stored correction, gently and bounded. */
function learn(fix: Vec3, miss: THREE.Vector3) {
  for (let axis = 0; axis < 3; axis += 1) {
    const next = fix[axis]! + 0.25 * miss.getComponent(axis)
    fix[axis] = next < -0.45 ? -0.45 : next > 0.45 ? 0.45 : next
  }
}

/** The cigarette's filter tip and axis when it lies on the ashtray's rest, the lit end down in the dish. */
function trayCigOrigin(cigLength: number, out: THREE.Vector3, axis: THREE.Vector3) {
  axis.set(-0.62, -0.2, -0.76).normalize()
  out.set(spots.tray[0] + TRAY_RADIUS * 0.62, spots.tray[1] + TRAY_HEIGHT + 0.012, spots.tray[2] + TRAY_RADIUS * 0.68)
  return out.addScaledVector(axis, -cigLength * 0.3)
}

/** The cigarette's filter tip and axis inside the pack (filter toward the open end). */
function packCigOrigin(out: THREE.Vector3, axis: THREE.Vector3) {
  axis.set(0, 0, -1).applyEuler(eulerScratch.set(0, SMOKE_TUNE.packYaw, 0))
  return out.set(spots.pack[0], spots.pack[1] + PACK_T * 0.5, spots.pack[2]).addScaledVector(axis, -PACK_L * 0.44)
}

/**
 * Seats the props for this frame: the closed-loop reach (filter to the lips, flame to the tip),
 * the cigarette's blend between its sockets, ember, flame and the smoke it gives off. Call after
 * the arm solve and after the finger pose has been written (updateAvatarHands).
 */
export function updateSeatSmoke(state: SeatSmokeState, rig: SeatSmokeRig, table: SmokeTable, ctx: SeatSmokeContext) {
  const T = tune()
  const v = state.value
  const { root, bones, anchors } = ctx
  getSmokeSpots(anchors, spots)
  rig.tray.position.set(spots.tray[0], spots.tray[1], spots.tray[2])
  rig.pack.position.set(spots.pack[0], spots.pack[1], spots.pack[2])
  rig.pack.rotation.y = T.packYaw

  // A finished cigarette stays behind as a butt, exactly where the cigarette lay.
  if (state.dropButt) {
    state.dropButt = false
    const butt = rig.butts[rig.buttCursor]!
    rig.buttCursor = (rig.buttCursor + 1) % rig.butts.length
    butt.position.copy(rig.cig.position)
    butt.quaternion.copy(rig.cig.quaternion)
    butt.visible = true
  }

  root.updateWorldMatrix(true, false)
  rootInverse.copy(root.matrixWorld).invert()
  const scale = root.scale.x || 1
  const head = bones?.get('Head')
  const own = ease(v.own)
  const ownR = ease(v.ownR)
  const burn = clamp01(state.burn)
  const paperLength = Math.max(0.02, (T.cigLength - T.filterLength) * (1 - 0.82 * burn))
  const cigLength = T.filterLength + paperLength

  // Lips: the filter between them, the cigarette pointing out of the face and a little down.
  // (Bones are only read for the sockets in use: a seat that is not smoking costs next to nothing.)
  const exhaling = ctx.time - state.exhaleAt >= 0 && ctx.time - state.exhaleAt < state.exhaleFor
  const needFingers = own > 0.001 || v.sLips + v.sTray + v.sPack < 0.999
  const needLips = v.sLips > 0.0005 || exhaling || (own > 0.001 && v.mouth > 0.001)
  const needHand = ownR > 0.001 || v.inHand > 0.0005
  let haveLips = false
  if (needLips && head && ctx.mouthInHead) {
    head.updateWorldMatrix(true, false)
    mouthLocal.copy(ctx.mouthInHead).applyMatrix4(head.matrixWorld).applyMatrix4(rootInverse)
    boneLocal(head, headLocal)
    lipsAxis.copy(mouthLocal).sub(headLocal)
    lipsAxis.y = 0
    if (lipsAxis.lengthSq() > 1e-8) {
      lipsAxis.normalize()
      lipsAxis.y = -0.16
      lipsAxis.x += 0.06
      lipsAxis.normalize()
      mouthLocal.y += T.mouthUp
      mouthLocal.x += lipsAxis.x * T.mouthOut
      mouthLocal.z += lipsAxis.z * T.mouthOut
      lipsPos.copy(mouthLocal).addScaledVector(lipsAxis, -T.lipInsert)
      state.debug.mouth = [mouthLocal.x, mouthLocal.y, mouthLocal.z]
      state.debug.head = [headLocal.x, headLocal.y, headLocal.z]
      haveLips = true
    }
  }

  // Left arm: re-reach so the cigarette in the fingers lands where it is going.
  let haveFingers = bones && needFingers ? measureFingerSocket(bones, fingerPos, fingerAxis) : false
  const chainL = bones ? getArmChain(bones.get('UpperArmL'), bones.get('LowerArmL'), bones.get('WristL')) : null
  // (Only as it arrives. On the way the pose's own smooth path carries the hand: half way from the pack to
  // the lips each goal is only half on, and the exact reach whipped the elbow between the two.)
  const reach = own * ease((Math.max(v.mouth, v.tray, v.pack) - REACH_FROM) / (1 - REACH_FROM))
  if (bones && haveFingers && chainL && reach > 0.002 && !ctx.reducedMotion) {
    const m = clamp01(v.mouth)
    const tr = clamp01(v.tray)
    const pk = clamp01(v.pack)
    const sum = m + tr + pk
    // Outward, natural hanging elbow pole from the live shoulder (matches avatarBodyArms),
    // keeping the elbow outside the torso instead of collapsing inward across the chest.
    boneLocal(chainL.upper, vA)
    // (Arms round: one pole, always. There were two, picked by where the elbow had just landed, and
    // the elbow jumped between them every few frames in front of the chest.)
    ikPole.set(vA.x - 0.85, vA.y - 1.35, vA.z - 0.15).applyMatrix4(root.matrixWorld)
    // Solve all the way (the cigarette's offset from the wrist turns with the forearm, so a few
    // passes), then blend the arm from where the pose left it to the solved arm, once.
    saveArm(chainL)
    boneLocal(chainL.hand, wristBefore)
    for (let pass = 0; pass < 3; pass += 1) {
      desired.set(0, 0, 0)
      if (haveLips) desired.addScaledVector(vA.copy(mouthLocal).addScaledVector(fingerAxis, -T.lipInsert), m)
      else desired.addScaledVector(fingerPos, m)
      // Over the ashtray's rest / the mouth of the pack.
      desired.addScaledVector(trayCigOrigin(cigLength, vA, vB), tr)
      // Lifted just clear of the pack's mouth.
      desired.addScaledVector(packCigOrigin(vA, vB).setY(spots.pack[1] + PACK_T + 0.02), pk)
      desired.multiplyScalar(1 / sum)
      // Wrist goes where it is plus the cigarette's miss.
      chainL.hand.getWorldPosition(ikTarget)
      desired.sub(fingerPos)
      const miss = desired.length()
      if (miss < 1e-6) break
      desired.transformDirection(root.matrixWorld).multiplyScalar(miss * scale)
      ikTarget.add(desired)
      solveArmIK(chainL, ikTarget, ikPole, 1)
      haveFingers = measureFingerSocket(bones, fingerPos, fingerAxis)
    }
    // Remember the miss for next time (only once the hand has all but arrived).
    const lead = m >= tr && m >= pk ? state.fix.mouth : tr >= pk ? state.fix.tray : state.fix.pack
    if (Math.max(m, tr, pk) > 0.96 && own > 0.98) {
      boneLocal(chainL.hand, vA).sub(wristBefore)
      learn(lead, vA)
    }
    blendArm(chainL, reach)
    haveFingers = measureFingerSocket(bones, fingerPos, fingerAxis)
  }
  if (haveFingers) {
    state.debug.axis = [fingerAxis.x, fingerAxis.y, fingerAxis.z]
    state.debug.fingers = [vF.x, vF.y, vF.z]
  }
  if (haveFingers && haveLips) {
    state.lipGap = fingerPos.distanceTo(vA.copy(mouthLocal).addScaledVector(fingerAxis, -T.lipInsert))
  }

  // The cigarette: fingers, then eased toward the lips, the ashtray or the pack.
  if (haveFingers) {
    socketPos.copy(fingerPos)
    socketQuat.setFromUnitVectors(UP, fingerAxis)
    fingerQuat.copy(socketQuat)
  } else {
    packCigOrigin(socketPos, vA)
    socketQuat.setFromUnitVectors(UP, vA)
  }
  const sLips = haveLips ? ease(v.sLips) : 0
  if (sLips > 0.0005) {
    socketPos.lerp(lipsPos, sLips)
    socketQuat.slerp(qA.setFromUnitVectors(UP, lipsAxis), sLips)
  }
  const sTray = ease(v.sTray)
  if (sTray > 0.0005) {
    // Lying on the rim's rest, the lit end down in the dish.
    socketPos.lerp(trayCigOrigin(cigLength, vB, vA), sTray)
    socketQuat.slerp(qA.setFromUnitVectors(UP, vA), sTray)
  }
  const sPack = ease(v.sPack)
  if (sPack > 0.0005) {
    // Inside the pack, filter toward its open end.
    socketPos.lerp(packCigOrigin(vB, vA), sPack)
    socketQuat.slerp(qA.setFromUnitVectors(UP, vA), sPack)
  }
  rig.cig.position.copy(socketPos)
  rig.cig.quaternion.copy(socketQuat)
  // Hidden while it is all the way in the pack (the pack is drawn closed over it).
  rig.cig.visible = v.sPack < 0.985
  // Ash and coal (knocked off over the tray, or as it is laid down in it).
  const lit = state.lit ? 1 : 0
  dressCigarette(rig, burn, state.lit, v.glow, ctx.time, state.seed, ctx.delta, v.dab > 0.45 || v.sTray > 0.9, ctx.reducedMotion)
  const glowOpacity = lit * (0.06 + 0.5 * clamp01(v.glow)) * T.emberSize
  rig.emberGlow.visible = glowOpacity > 0.01
  rig.emberGlow.material.opacity = Math.min(1, glowOpacity)
  rig.emberGlow.scale.setScalar((0.035 + 0.045 * clamp01(v.glow)) * T.emberSize)

  // The cigarette's lit tip, in seat space.
  tipLocal.set(0, cigLength, 0).applyQuaternion(socketQuat).add(socketPos)

  // Lighter: in the right fist, or on the rail beside the right hand.
  homeQuat.setFromEuler(eulerScratch.set(Math.PI / 2, 0, 0.5, 'YXZ'))
  const haveHand = bones && needHand ? measureLighterSocket(bones, handPos, handQuat) : false
  const chainR = bones ? getArmChain(bones.get('UpperArmR'), bones.get('LowerArmR'), bones.get('WristR')) : null
  const lightReach = ownR * ease(v.rUp)
  if (bones && haveHand && chainR && lightReach > 0.002 && !ctx.reducedMotion) {
    // Outward, natural hanging elbow pole from the live right shoulder (matches avatarBodyArms).
    boneLocal(chainR.upper, vA)
    ikPole.set(vA.x + 0.85, vA.y - 1.35, vA.z - 0.15).applyMatrix4(root.matrixWorld)
    saveArm(chainR)
    boneLocal(chainR.hand, wristBefore)
    for (let pass = 0; pass < 3; pass += 1) {
      // The wick sits just under the cigarette's tip.
      vA.set(-LIGHTER_W * 0.08, LIGHTER_H + 0.05 + T.flameGap, 0).applyQuaternion(handQuat).add(handPos)
      chainR.hand.getWorldPosition(ikTarget)
      desired.copy(tipLocal).sub(vA)
      const miss = desired.length()
      if (miss < 1e-6) break
      desired.transformDirection(root.matrixWorld).multiplyScalar(miss * scale)
      ikTarget.add(desired)
      solveArmIK(chainR, ikTarget, ikPole, 1)
      measureLighterSocket(bones, handPos, handQuat)
    }
    if (v.rUp > 0.96 && ownR > 0.98) {
      boneLocal(chainR.hand, vA).sub(wristBefore)
      learn(state.fix.flame, vA)
    }
    blendArm(chainR, lightReach)
    measureLighterSocket(bones, handPos, handQuat)
    vA.set(-LIGHTER_W * 0.08, LIGHTER_H + 0.05 + T.flameGap, 0).applyQuaternion(handQuat).add(handPos)
    state.flameGap = vA.distanceTo(tipLocal)
  }
  const inHand = haveHand ? ease(v.inHand) : 0
  // Standing upright in the fist once raised; lying on its side at home.
  vA.set(spots.lighter[0], spots.lighter[1] + LIGHTER_D / 2, spots.lighter[2])
  rig.lighter.position.copy(vA)
  rig.lighter.quaternion.copy(homeQuat)
  if (inHand > 0.0005) {
    rig.lighter.position.lerp(handPos, inHand)
    rig.lighter.quaternion.slerp(handQuat, inHand)
  }
  // Lid: swings open on its hinge.
  rig.lid.rotation.z = 1.95 * ease(v.lid)

  // Flame: small, alive, and warm on the face (an additive glow, never a light).
  const flameOn = ctx.reducedMotion ? 0 : clamp01(v.flame)
  rig.flame.visible = flameOn > 0.01
  rig.flameGlow.visible = flameOn > 0.01
  if (flameOn > 0.01) {
    const t = ctx.time
    const lick = 1 + 0.12 * Math.sin(t * 31 + state.seed * 20) + 0.08 * Math.sin(t * 47.3) + 0.05 * Math.sin(t * 13.1)
    const lean = 0.06 * Math.sin(t * 17.7 + 1) + 0.04 * Math.sin(t * 7.3)
    // Pulled toward the cigarette while it is being drawn on.
    const draw = clamp01(v.glow)
    rig.flame.scale.set(0.062 * flameOn * (1 - 0.1 * (lick - 1)), (0.135 + 0.025 * draw) * flameOn * lick, 1)
    rig.flame.material.rotation = lean
    rig.flame.material.opacity = flameOn
    rig.flameGlow.material.opacity = T.flameGlow[0]! * flameOn * (0.85 + 0.3 * (lick - 1) * 2)
    rig.flameGlow.scale.setScalar(T.flameGlow[1]! * (1 + 0.3 * (lick - 1)))
  }

  if (ctx.reducedMotion) return
  // Smoke: a thin line off the tip while it burns (nothing is let go while it is drawn on)...
  worldScratch.copy(tipLocal).applyMatrix4(root.matrixWorld)
  emitSmokeThread(table, rig.thread, worldScratch.x, worldScratch.y, worldScratch.z, scale, ctx.delta, state.lit && rig.cig.visible ? 1 - 0.7 * clamp01(v.glow) : 0)
  // ...and the exhale: a soft stream from the lips that slows, spreads and lifts.
  const since = ctx.time - state.exhaleAt
  if (since >= 0 && since < state.exhaleFor && haveLips) {
    state.emitOwed += ctx.delta
    const every = 0.034
    while (state.emitOwed >= every) {
      state.emitOwed -= every
      // Out of the mouth, the way the face points, a touch upward (more on a long satisfied one).
      vA.copy(mouthLocal).sub(headLocal)
      vA.y = 0
      vA.normalize()
      vA.y = state.exhaleBig ? 0.36 : 0.12
      vA.normalize()
      worldScratch.copy(mouthLocal).addScaledVector(vA, 0.03).applyMatrix4(root.matrixWorld)
      vA.transformDirection(root.matrixWorld)
      emitSmokeExhale(table, worldScratch.x, worldScratch.y, worldScratch.z, vA.x, vA.y, vA.z, since / state.exhaleFor, state.exhaleBig, scale)
    }
  } else {
    state.emitOwed = 0
  }
}
