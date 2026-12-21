import * as THREE from 'three'
import { markFarDetail } from './drawBudget'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { DOG_GROUND, DOG_MODEL_SCALE, DOG_STEP_CYCLE, loadRoomDogModel, poseRoomDogModel, type RoomDogModel } from './roomDogModel'

/**
 * The basement dog. Mostly it sleeps on its bed: slow breaths, now and then a
 * dream (an ear flicks, a front paw paddles), now and then a head lift to look
 * round. Every 40 to 90 seconds it gets up (half the time with a play-bow
 * stretch), walks one small circle (under a metre of steps) and lies back down
 * on the same spot, facing the room again.
 *
 * The table wakes it (cue, fed by roomMoments.ts): an all-in pricks its ears
 * and turns its head to the table for as long as the hush lasts; a big pot
 * gets it up and alert with its tail sweeping the blanket (one big pot in
 * three it gets up, stretches and turns its circle); a showdown gets a look
 * from a light sleeper. Which way it takes each moment comes from the hand
 * number, so every client's dog does the same. Awake, it dozes off again after
 * a while, with a sigh.
 *
 * Where it lies: from the hero seat the table hides the whole floor, so a dog
 * on the bare floor would never be seen. It lies on an old mattress on two
 * pallets by the right wall, the one place a low thing shows from the seat
 * (right of the last player).
 *
 * The dog is a realistic labrador model (roomDogModel.ts: "Labrador Dog" by
 * kenchoo, CC-BY 4.0), posed from its bones every frame by the brain below:
 * paws placed first, legs reach them by two-bone IK, so paws do not slide
 * while it stands up or lies down. Here: where it lies, when it gets up, the
 * bed and the soft shadows. No lights, no cast shadows, no camera motion.
 * The behaviour runs on the room clock only (seeded, no Math.random), so it
 * can be tested and captured frame by frame.
 */

// ---------------------------------------------------------------------------
// Placement (world units; one unit is about 0.37 m)

const FLOOR_Y = -2
/**
 * The bed: mattress on two pallets against the right wall. A thick old
 * mattress (about 25 cm): from the seat the table's far rail cuts across the
 * bed, and the extra height lifts the lying dog's back and head clear of it.
 */
export const DOG_BED = { x: 10.7, z: -5.85, width: 3.2, length: 5.1, palletLayer: 0.37, mattress: 0.68, blanket: 0.06 } as const
/** Height of the surface the dog stands on. */
export const DOG_GROUND_Y = FLOOR_Y + DOG_BED.palletLayer * 2 + DOG_BED.mattress + DOG_BED.blanket
/** Where the dog lies at first (facing +z, toward the hero's end of the room). */
export const DOG_START = { x: 10.81, z: -6.35, yaw: 0 } as const
/** The right wall: no part of the dog may reach it while it circles. */
export const DOG_WALL_X = 12.38

// ---------------------------------------------------------------------------
// Behaviour timing

/** Seconds between getting up (owner: "sometimes"). */
export const DOG_REST_MIN_SECONDS = 40
export const DOG_REST_MAX_SECONDS = 90
/** Straight steps before the circle, world units. 0: the circle itself is the few steps. */
export const DOG_WALK_DISTANCE = 0
/** Radius of the circle it turns before lying down, world units. */
export const DOG_CIRCLE_RADIUS = 0.34
/** One full circle (about 0.93 m of steps): it lies down again where it started, in view of the hero seat. */
export const DOG_CIRCLE_TURNS = 1
export const DOG_ROUTINE = { up: 1.4, pause: 0.4, move: 4.6, settle: 0.3, down: 1.5 } as const
export const DOG_ROUTINE_SECONDS = DOG_ROUTINE.up + DOG_ROUTINE.pause + DOG_ROUTINE.move + DOG_ROUTINE.settle + DOG_ROUTINE.down
/** The stretch some get-ups start with: a play bow (chest down, rump up), seconds. */
export const DOG_STRETCH_SECONDS = 2.2
/** Slow breathing while lying asleep, seconds per breath (quicker awake, quicker still alert or up). */
export const DOG_BREATH_SECONDS = 3.6
export const DOG_BREATH_AWAKE_SECONDS = 2.7
export const DOG_BREATH_ALERT_SECONDS = 2.1
/**
 * Where the table is, as a turn of the head from the way the dog lies (it lies
 * facing +z at DOG_START; the felt's centre is at the origin). Negative turns
 * toward the room. The neck turns a little short of it (a lying dog's head goes
 * most of the way, its eyes the rest).
 */
export const DOG_TABLE_YAW = Math.max(-0.85, Math.atan2(-DOG_START.x, -DOG_START.z) - DOG_START.yaw)
/** Dream twitches while asleep (an ear flick, a paw paddling): seconds between them. */
export const DOG_TWITCH_MIN_SECONDS = 11
export const DOG_TWITCH_MAX_SECONDS = 26
const MOVE_RAMP = 0.5

/** What the dog is doing, for dev hooks and captures. */
export type DogAct = 'asleep' | 'look' | 'awake' | 'alert' | 'routine' | 'stretch'

export interface DogPose {
  /** Offset from where the routine started, in that start's own frame (u right, v forward), world units. */
  u: number
  v: number
  /** Turn from the start heading, radians (unwrapped). */
  yaw: number
  /** 0 lying, 1 standing, for the front and the back end. */
  front: number
  rear: number
  /** Step cycle phase (radians) and how much of the gait is showing (0..1). */
  phase: number
  gait: number
  /** 0 head down asleep, 1 head up. */
  head: number
  /** Tail wag amount (0..1). */
  wag: number
  /** Play bow (0..1): chest down, front paws reaching, rump up. */
  bow: number
  /** Ears pricked (0..1). */
  ears: number
  /** Head turn from the body's heading, radians (negative toward the room). */
  gaze: number
  /** How much of the head turn is the idle scan (0..1) rather than `gaze`. */
  scan: number
  /** Tail sweeping on the bed while lying (0..1). */
  thump: number
  /** Dream twitches while asleep: an ear flick and a front paw paddling (0..1 pulses). */
  flick: number
  paddle: number
  /** One extra-deep breath (a sigh) on top of the breathing (0..1). */
  sigh: number
}

function clamp01(value: number) {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function smooth(value: number) {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t
}

/** A 0..1..0 bump over `length` seconds (sin^2), 0 outside. */
function pulse(seconds: number, length: number) {
  if (!(seconds > 0) || seconds >= length) return 0
  const s = Math.sin((seconds / length) * Math.PI)
  return s * s
}

/** Length of the walked path: the straight part plus the circle. */
export function getDogPathLength() {
  return DOG_WALK_DISTANCE + DOG_CIRCLE_TURNS * Math.PI * 2 * DOG_CIRCLE_RADIUS
}

/** Distance along the path after `t` seconds of the move: eased in and out, steady in the middle. */
function pathDistance(t: number) {
  const total = getDogPathLength()
  const T = DOG_ROUTINE.move
  const a = MOVE_RAMP
  const speed = total / (T - a)
  if (t <= 0) return 0
  if (t >= T) return total
  if (t < a) return (speed * t * t) / (2 * a)
  if (t > T - a) return total - (speed * (T - t) * (T - t)) / (2 * a)
  return speed * (t - a / 2)
}

function pathSpeedShare(t: number) {
  const T = DOG_ROUTINE.move
  if (t <= 0 || t >= T) return 0
  return Math.min(1, t / MOVE_RAMP, (T - t) / MOVE_RAMP)
}

/** How long a get-up takes, with or without the stretch. */
export function getDogRoutineSeconds(stretch = false) {
  return DOG_ROUTINE_SECONDS + (stretch ? DOG_STRETCH_SECONDS : 0)
}

/**
 * The whole get-up routine as a pure function of the seconds since it began.
 * `side` is 1 or -1: which way it circles. Before 0 and after the end it is
 * the lying pose (at the start and at the end spot). With `stretch` it play
 * bows once it is up (chest down, front paws reaching, rump high), before the
 * circle.
 */
export function getDogRoutinePose(seconds: number, side: number, out: DogPose, stretch = false): DogPose {
  const R = DOG_CIRCLE_RADIUS
  const extra = stretch ? DOG_STRETCH_SECONDS : 0
  const total = DOG_ROUTINE_SECONDS + extra
  const tau = Math.max(0, Math.min(total, seconds))
  const moveStart = DOG_ROUTINE.up + extra + DOG_ROUTINE.pause
  const downStart = moveStart + DOG_ROUTINE.move + DOG_ROUTINE.settle
  const s = pathDistance(tau - moveStart)
  if (s <= DOG_WALK_DISTANCE) {
    out.u = 0
    out.v = s
    out.yaw = 0
  } else {
    const theta = (s - DOG_WALK_DISTANCE) / R
    out.u = -side * R * (1 - Math.cos(theta))
    out.v = DOG_WALK_DISTANCE + R * Math.sin(theta)
    out.yaw = -side * theta
  }
  // Up: the front end rises first, then the back. Down: it sits, then the front folds.
  const down = tau - downStart
  // The bow: chest goes down and forward, held a beat, then back up.
  const into = tau - DOG_ROUTINE.up
  out.bow = stretch ? smooth(into / 0.6) * (1 - smooth((into - 1.45) / 0.65)) : 0
  out.front = smooth(tau / 0.95) * (1 - smooth((down - 0.45) / 1.05)) * (1 - 0.62 * out.bow)
  out.rear = smooth((tau - 0.45) / 0.95) * (1 - smooth(down / 0.95))
  out.phase = (s / DOG_STEP_CYCLE) * Math.PI * 2
  out.gait = pathSpeedShare(tau - moveStart)
  out.head = smooth(tau / 0.6) * (1 - smooth((down - 0.7) / 0.8))
  out.wag = smooth((tau - 0.9) / 0.6) * (1 - smooth((down + 0.2) / 0.6))
  return out
}

export function createDogPose(): DogPose {
  return { u: 0, v: 0, yaw: 0, front: 0, rear: 0, phase: 0, gait: 0, head: 0, wag: 0, bow: 0, ears: 0, gaze: 0, scan: 0, thump: 0, flick: 0, paddle: 0, sigh: 0 }
}

// ---------------------------------------------------------------------------
// The brain: when it gets up, where it is, what wakes it

export interface DogWorldPose extends DogPose {
  x: number
  z: number
  /** World heading: 0 faces +z. */
  heading: number
  /** -1..1, the breath. */
  breath: number
  /** What it is doing (dev and captures). */
  act: DogAct
}

/** What the room tells the dog each frame (roomMoments.ts). */
export interface DogRoomInput {
  /** 0..1: an all-in hush is on (it stays alert through it). */
  hush: number
}

export type DogCue = 'allin' | 'bigpot' | 'showdown'
/** What the dev hook and the tests can start by hand (DogBrain.play). */
export type DogPlay = 'getup' | 'stretch' | 'look' | 'awake' | 'alert' | 'thump' | 'flick' | 'paddle' | 'sigh' | 'sleep'

/** 0..1 from a hand number and a salt: the same on every client (no Math.random). */
export function dogHandHash(hand: number, salt: number) {
  let h = (Math.imul((hand | 0) ^ 0x2f6b1d3d, 0x9e3779b1) ^ Math.imul((salt | 0) + 0x51ed27, 0x85ebca6b)) >>> 0
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d)
  h ^= h >>> 12
  h = Math.imul(h, 0x297a2d39)
  h ^= h >>> 15
  return (h >>> 0) / 4294967296
}

/** How fast each lying channel follows its target (per second). */
const HEAD_UP_RATE = 5.6
const HEAD_DOWN_RATE = 1.9
const HEAD_ROUTINE_RATE = 9
const EARS_RATE = 6
const GAZE_RATE = 4

/** A value with weight: it gathers speed and settles (critically damped, exact for any step), so a head never jerks off the blanket. */
interface Eased { value: number; speed: number }
function ease(channel: Eased, target: number, rate: number, dt: number) {
  const away = channel.value - target
  const drive = (channel.speed + rate * away) * dt
  const decay = Math.exp(-rate * dt)
  channel.speed = (channel.speed - rate * drive) * decay
  channel.value = target + (away + drive) * decay
  return channel.value
}

/** One breath over a phase of 0..2 pi, -1..1: in quickly, out slowly, a rest before the next. */
export function dogBreath(phase: number) {
  const t = phase / (Math.PI * 2)
  if (t < 0.36) return -1 + 2 * smooth(t / 0.36)
  return 1 - 2 * smooth((t - 0.36) / 0.46)
}

export class DogBrain {
  /** Where it lies now (or where the running routine started). */
  x: number = DOG_START.x
  z: number = DOG_START.z
  heading: number = DOG_START.yaw
  /** Room time of the next get-up. */
  nextAt: number
  /** Room time the running routine began, or null while lying. */
  startedAt: number | null = null
  /** Whether the running (or next) get-up starts with a stretch. */
  stretch = false
  /** Lying awake (head up) until this room time; alert (ears up, eyes on the table) until `alertUntil`. */
  awakeUntil = Number.NEGATIVE_INFINITY
  alertUntil = Number.NEGATIVE_INFINITY
  /** Tail sweeping on the bed until this room time. */
  thumpUntil = Number.NEGATIVE_INFINITY
  /** Head lifts while lying: start time of the current one. */
  private lookAt = Number.NEGATIVE_INFINITY
  private nextLook: number
  private twitchAt = Number.NEGATIVE_INFINITY
  private twitchKind = 0
  private nextTwitch: number
  private sighAt = Number.NEGATIVE_INFINITY
  private seed: number
  private lastTime = Number.NaN
  private breathPhase = 0
  private headEase: Eased = { value: 0, speed: 0 }
  private gazeEase: Eased = { value: 0, speed: 0 }
  /** The hand of the last get-up a cue started (at most one per hand). */
  private cueGetUpHand = Number.NaN
  private wasAwake = false
  private local = createDogPose()
  readonly pose: DogWorldPose = { ...createDogPose(), x: DOG_START.x, z: DOG_START.z, heading: DOG_START.yaw, breath: 0, act: 'asleep' }

  constructor(seed = 0xd06) {
    this.seed = seed >>> 0
    this.nextAt = this.restSeconds() * 0.5
    this.nextLook = 9 + this.random() * 8
    this.nextTwitch = 6 + this.random() * 8
    this.stretch = this.random() < 0.5
  }

  private random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 0x100000000
  }

  private restSeconds() {
    return DOG_REST_MIN_SECONDS + this.random() * (DOG_REST_MAX_SECONDS - DOG_REST_MIN_SECONDS)
  }

  /** Dev and capture: get up now (`stretch` picks the play-bow start). */
  force(time: number, stretch?: boolean) {
    if (this.startedAt !== null) return
    this.nextAt = time
    if (stretch !== undefined) this.stretch = stretch
  }

  /**
   * Something happened at the table (roomMoments.ts). How the dog takes it is
   * picked from the hand number, so every client's dog does the same:
   * - all-in: head up, ears pricked, eyes on the table while the hush lasts;
   *   now and then it only half wakes.
   * - big pot: up and alert, tail sweeping the blanket; about one big pot in
   *   three it gets up, stretches, turns its circle and lies down again.
   * - showdown: a light sleeper looks over at the table for a few seconds;
   *   otherwise one ear flicks and it sleeps on.
   */
  cue(kind: DogCue, hand: number, time: number) {
    if (!Number.isFinite(time)) return
    const roll = dogHandHash(hand, kind === 'allin' ? 1 : kind === 'bigpot' ? 2 : 3)
    if (kind === 'allin') {
      const full = roll >= 0.25
      this.awakeUntil = Math.max(this.awakeUntil, time + (full ? 12 : 7))
      if (full) this.alertUntil = Math.max(this.alertUntil, time + 6)
      else this.twitch(time, 0)
      return
    }
    if (kind === 'bigpot') {
      this.awakeUntil = Math.max(this.awakeUntil, time + 11)
      this.alertUntil = Math.max(this.alertUntil, time + 3.5)
      this.thumpUntil = Math.max(this.thumpUntil, time + 3.2)
      if (roll < 0.34 && this.startedAt === null && this.cueGetUpHand !== hand) {
        // Too excited to stay down: up after the tail has had its go.
        this.cueGetUpHand = hand
        this.nextAt = time + 2.6
        this.stretch = true
      }
      return
    }
    if (time < this.awakeUntil || roll < 0.6) {
      this.awakeUntil = Math.max(this.awakeUntil, time + 7)
      this.alertUntil = Math.max(this.alertUntil, time + 4)
    } else {
      this.twitch(time, 0)
    }
  }

  /** Dev, tests and captures: start one behaviour now (lying; 'getup' and 'stretch' get up). */
  play(act: DogPlay, time: number) {
    if (!Number.isFinite(time)) return
    if (act === 'getup' || act === 'stretch') return this.force(time, act === 'stretch')
    if (this.startedAt !== null) return
    if (act === 'look') this.lookAt = time
    if (act === 'awake') this.awakeUntil = time + 10
    if (act === 'alert' || act === 'thump') {
      this.awakeUntil = Math.max(this.awakeUntil, time + 10)
      this.alertUntil = time + (act === 'thump' ? 3.5 : 6)
    }
    if (act === 'thump') this.thumpUntil = time + 3.2
    if (act === 'flick' || act === 'paddle') this.twitch(time, act === 'flick' ? 0 : 1)
    if (act === 'sigh') this.sighAt = time
    if (act === 'sleep') {
      this.awakeUntil = this.alertUntil = this.thumpUntil = Number.NEGATIVE_INFINITY
      this.lookAt = Number.NEGATIVE_INFINITY
    }
  }

  /** A dream twitch now: 0 an ear flick, 1 a paw paddling. */
  private twitch(time: number, kind: number) {
    this.twitchAt = time
    this.twitchKind = kind
  }

  /** Ends the trip: the lying spot becomes the end of the path. */
  finish(endTime: number) {
    // Step the lying spot to the end of the path (with one full circle that is the start again).
    const end = getDogRoutinePose(getDogRoutineSeconds(this.stretch), 1, this.local, this.stretch)
    const cos = Math.cos(this.heading)
    const sin = Math.sin(this.heading)
    this.x += end.u * cos + end.v * sin
    this.z += -end.u * sin + end.v * cos
    const heading = this.heading + end.yaw
    this.heading = Math.atan2(Math.sin(heading), Math.cos(heading))
    this.startedAt = null
    this.nextAt = endTime + this.restSeconds()
    this.nextLook = endTime + 8 + this.random() * 8
    this.nextTwitch = endTime + DOG_TWITCH_MIN_SECONDS + this.random() * (DOG_TWITCH_MAX_SECONDS - DOG_TWITCH_MIN_SECONDS)
    this.stretch = this.random() < 0.5
  }

  update(time: number, reducedMotion: boolean, room?: DogRoomInput): DogWorldPose {
    const pose = this.pose
    if (!Number.isFinite(time)) return pose
    // (Not capped: the breath is periodic and the easing below settles any gap.)
    const dt = Number.isFinite(this.lastTime) ? Math.max(0, time - this.lastTime) : 0
    this.lastTime = time
    const lookSeconds = 4.6
    if (reducedMotion) {
      // Just breathing: a routine in flight ends at once, lying where it began.
      if (this.startedAt !== null) {
        this.startedAt = null
        this.nextAt = time + this.restSeconds()
      }
      this.lookAt = Number.NEGATIVE_INFINITY
      this.awakeUntil = this.alertUntil = this.thumpUntil = Number.NEGATIVE_INFINITY
      this.twitchAt = this.sighAt = Number.NEGATIVE_INFINITY
    } else {
      const routineSeconds = getDogRoutineSeconds(this.stretch)
      if (this.startedAt !== null && time - this.startedAt >= routineSeconds) this.finish(this.startedAt + routineSeconds)
      // A long pause (hidden tab): do not replay a backlog, just rest again.
      if (this.startedAt === null && time - this.nextAt > 5) this.nextAt = time + this.restSeconds() * 0.5
      const looking = time - this.lookAt < lookSeconds
      if (this.startedAt === null && time >= this.nextAt && !looking) {
        this.startedAt = time
        this.awakeUntil = this.alertUntil = this.thumpUntil = Number.NEGATIVE_INFINITY
      }
      const awake = time < this.awakeUntil
      if (this.startedAt === null && !looking && !awake && time >= this.nextLook && this.nextAt - time > lookSeconds + 1) {
        this.lookAt = time
        this.nextLook = time + 14 + this.random() * 12
      }
      // The hush holds an alerted dog's attention.
      if ((room?.hush ?? 0) > 0.5 && time < this.alertUntil + 0.5) this.alertUntil = Math.max(this.alertUntil, time + 1)
      // Dreams: only deep asleep, never while a look or a get-up is near.
      if (this.startedAt === null && !awake && !looking && time >= this.nextTwitch) {
        if (this.nextAt - time > 3) this.twitch(time, this.random() < 0.55 ? 0 : 1)
        this.nextTwitch = time + DOG_TWITCH_MIN_SECONDS + this.random() * (DOG_TWITCH_MAX_SECONDS - DOG_TWITCH_MIN_SECONDS)
      }
    }
    const local = this.local
    const routine = this.startedAt !== null
    const awake = time < this.awakeUntil
    const alert = time < this.alertUntil
    // Dozing off again: a sigh as the head goes down.
    if (this.wasAwake && !awake && !routine && !reducedMotion) this.sighAt = time
    this.wasAwake = awake && !routine
    let headTarget: number
    let earsTarget: number
    let gazeTarget: number
    let scan: number
    if (routine) {
      const into = time - this.startedAt!
      getDogRoutinePose(into, 1, local, this.stretch)
      // Getting up with the head already up (it was alert): it stays up, no nod.
      headTarget = into < DOG_ROUTINE.up ? Math.max(local.head, this.pose.head) : local.head
      earsTarget = 0.35 * Math.min(local.front, local.rear) + 0.4 * local.bow
      gazeTarget = 0
      scan = 0
    } else {
      getDogRoutinePose(0, 1, local)
      const look = time - this.lookAt
      const lookHead = look < lookSeconds ? smooth(look / 0.9) * (1 - smooth((look - (lookSeconds - 1.1)) / 1.1)) * 0.8 : 0
      headTarget = Math.max(lookHead, alert ? 1 : awake ? 0.72 : 0)
      earsTarget = alert ? 1 : awake ? 0.3 : 0
      // Alert: eyes on the table. Awake: mostly the room, now and then the table. A look: the idle scan.
      gazeTarget = alert ? DOG_TABLE_YAW : awake ? DOG_TABLE_YAW * (0.45 + 0.25 * Math.sin(time * 0.31)) : 0
      scan = alert ? 0 : awake ? 0.35 : 1
    }
    // Channels ease toward their targets (frame-rate independent, no pops on a cue).
    const head = this.pose.head
    const headRate = routine ? HEAD_ROUTINE_RATE : headTarget > head ? HEAD_UP_RATE : HEAD_DOWN_RATE
    pose.head = clamp01(ease(this.headEase, headTarget, headRate, dt))
    pose.ears += (earsTarget - pose.ears) * (1 - Math.exp(-dt * EARS_RATE))
    pose.gaze = ease(this.gazeEase, gazeTarget, GAZE_RATE, dt)
    pose.scan = scan
    if (reducedMotion) {
      this.headEase.value = this.headEase.speed = this.gazeEase.value = this.gazeEase.speed = 0
      pose.head = 0
      pose.ears = 0
      pose.gaze = 0
      pose.thump = 0
    }
    const twitchFor = time - this.twitchAt
    pose.flick = this.twitchKind === 0 ? pulse(twitchFor, 0.5) : 0
    pose.paddle = this.twitchKind === 1 ? pulse(twitchFor, 1.3) : 0
    const thumpTarget = routine ? 0 : smooth((this.thumpUntil - time) / 0.8)
    pose.thump += (thumpTarget - pose.thump) * (1 - Math.exp(-dt * 5))
    pose.sigh = pulse(time - this.sighAt, 2.6)
    const cos = Math.cos(this.heading)
    const sin = Math.sin(this.heading)
    pose.u = local.u
    pose.v = local.v
    pose.yaw = local.yaw
    pose.front = local.front
    pose.rear = local.rear
    pose.phase = local.phase
    pose.gait = local.gait
    pose.wag = local.wag
    pose.bow = local.bow
    pose.x = this.x + local.u * cos + local.v * sin
    pose.z = this.z - local.u * sin + local.v * cos
    pose.heading = this.heading + local.yaw
    // Breath: one phase that only changes speed (asleep slow, awake quicker, up or alert quicker still).
    const period = routine || alert ? DOG_BREATH_ALERT_SECONDS : awake ? DOG_BREATH_AWAKE_SECONDS : DOG_BREATH_SECONDS
    this.breathPhase = (this.breathPhase + (dt / period) * Math.PI * 2) % (Math.PI * 2)
    pose.breath = dogBreath(this.breathPhase)
    pose.act = routine ? (local.bow > 0.05 ? 'stretch' : 'routine') : alert ? 'alert' : awake ? 'awake' : time - this.lookAt < lookSeconds ? 'look' : 'asleep'
    return pose
  }
}

// ---------------------------------------------------------------------------
// The bed

function tint(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, shade?: (x: number, y: number, z: number) => number) {
  const base = new THREE.Color(color)
  const position = geometry.getAttribute('position')
  const colors = new Float32Array(position.count * 3)
  for (let index = 0; index < position.count; index += 1) {
    const k = shade ? shade(position.getX(index), position.getY(index), position.getZ(index)) : 1
    colors[index * 3] = base.r * k
    colors[index * 3 + 1] = base.g * k
    colors[index * 3 + 2] = base.b * k
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

function merged(parts: THREE.BufferGeometry[]) {
  const flat = parts.map(part => {
    const next = part.index ? part.toNonIndexed() : part
    if (next !== part) part.dispose()
    for (const name of Object.keys(next.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'color' && name !== 'uv') next.deleteAttribute(name)
    }
    return next
  })
  const geometry = mergeGeometries(flat, false)
  flat.forEach(part => part.dispose())
  if (!geometry) throw new Error('room dog: geometry merge failed')
  return geometry
}

/** The bed: two pallets, a mattress, a plaid blanket, a tennis ball. One mesh. */
export function createDogBedGeometry() {
  const bed = DOG_BED
  const parts: THREE.BufferGeometry[] = []
  let seed = 0xbed
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 0x100000000
  }
  const wood = () => new THREE.Color('#a48558').multiplyScalar(0.8 + random() * 0.35)
  const board = 0.05
  const stringer = bed.palletLayer - board * 2
  for (let layer = 0; layer < 2; layer += 1) {
    const y0 = FLOOR_Y + layer * bed.palletLayer
    for (let index = 0; index < 5; index += 1) {
      const z = bed.z - bed.length / 2 + 0.25 + (index * (bed.length - 0.5)) / 4
      parts.push(tint(new THREE.BoxGeometry(bed.width, board, 0.4).translate(bed.x, y0 + board / 2, z), wood()))
    }
    for (const dx of [-bed.width / 2 + 0.1, 0, bed.width / 2 - 0.1]) {
      parts.push(tint(new THREE.BoxGeometry(0.14, stringer, bed.length).translate(bed.x + dx, y0 + board + stringer / 2, bed.z), wood()))
    }
    for (let index = 0; index < 10; index += 1) {
      const z = bed.z - bed.length / 2 + 0.22 + (index * (bed.length - 0.44)) / 9
      parts.push(tint(new THREE.BoxGeometry(bed.width, board, 0.4).translate(bed.x, y0 + board + stringer + board / 2, z), wood()))
    }
  }
  const mattressY = FLOOR_Y + bed.palletLayer * 2
  parts.push(tint(
    new RoundedBoxGeometry(bed.width - 0.1, bed.mattress, bed.length - 0.1, 3, 0.11).translate(bed.x, mattressY + bed.mattress / 2, bed.z),
    '#bdb6a4',
    (_x, y) => (y < mattressY + 0.1 ? 0.8 : 1)
  ))
  // Plaid blanket: a slab with a striped top (stripes live in the vertex colours).
  const bw = bed.width - 0.36
  const bl = bed.length - 0.7
  const topY = mattressY + bed.mattress + bed.blanket
  const stripe = (t: number, period: number) => {
    const local = Math.abs(((t / period) % 1 + 1) % 1 - 0.5) * 2
    return local < 0.22 ? 0.42 : local > 0.9 ? 1.5 : 1
  }
  const plaid = (x: number, _y: number, z: number) => stripe(x - bed.x, 0.9) * stripe(z - bed.z, 0.9)
  parts.push(tint(new THREE.BoxGeometry(bw, bed.blanket, bl).translate(bed.x, topY - bed.blanket / 2 - 0.03, bed.z), '#5e2320'))
  // The top lies in soft folds (only ever down from the flat: paws rest on it), so the lamp shades it.
  const top = new THREE.PlaneGeometry(bw, bl, 28, 44).rotateX(-Math.PI / 2)
  const folds = top.getAttribute('position')
  for (let index = 0; index < folds.count; index += 1) {
    const x = folds.getX(index)
    const z = folds.getZ(index)
    folds.setY(index, -0.0125 + 0.0075 * Math.sin(x * 5.1 + z * 2.3) + 0.005 * Math.sin(z * 7.7 - x * 3.4 + 1))
  }
  top.computeVertexNormals()
  parts.push(tint(top.translate(bed.x, topY, bed.z), '#ab3b32', plaid))
  // A corner of the blanket hangs over the room side.
  parts.push(tint(
    new THREE.PlaneGeometry(2.2, 0.42, 20, 3).rotateY(-Math.PI / 2).translate(bed.x - bed.width / 2 + 0.03, topY - 0.24, bed.z + 0.9),
    '#ab3b32',
    plaid
  ))
  parts.push(tint(new THREE.SphereGeometry(0.09, 10, 8).translate(bed.x - 1.2, topY + 0.09, bed.z + 2.1), '#b9c93a'))
  return merged(parts)
}

function createBlobTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(0,0,0,1)')
    gradient.addColorStop(0.55, 'rgba(0,0,0,0.55)')
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

/**
 * The lying dog's contact shadow: tight and dark under the trunk, the haunches,
 * the forelegs and the chin, soft at the edge (one ellipse read as a dark plate
 * the dog hovered over). Canvas down is the dog's front.
 */
function createDogShadowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const context = canvas.getContext('2d')
  if (context) {
    // Centre and reach as shares of the plane, then darkness.
    for (const [x, y, rx, ry, dark] of [
      [0.5, 0.45, 0.4, 0.42, 0.62], [0.5, 0.42, 0.3, 0.32, 0.75], [0.3, 0.3, 0.17, 0.13, 0.6], [0.7, 0.3, 0.17, 0.13, 0.6],
      [0.41, 0.8, 0.12, 0.17, 0.6], [0.59, 0.8, 0.12, 0.17, 0.6], [0.4, 0.07, 0.12, 0.09, 0.4],
    ] as const) {
      context.save()
      context.translate(x * 128, y * 128)
      context.scale(rx * 128, ry * 128)
      const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1)
      gradient.addColorStop(0, `rgba(0,0,0,${dark})`)
      gradient.addColorStop(0.5, `rgba(0,0,0,${dark * 0.62})`)
      gradient.addColorStop(0.8, `rgba(0,0,0,${dark * 0.16})`)
      gradient.addColorStop(1, 'rgba(0,0,0,0)')
      context.fillStyle = gradient
      context.fillRect(-1, -1, 2, 2)
      context.restore()
    }
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export interface RoomDog {
  group: THREE.Group
  brain: DogBrain
  /** The labrador (roomDogModel.ts), null until its GLB is in. */
  model: RoomDogModel | null
  shadow: THREE.Mesh
  shadowMaterial: THREE.MeshBasicMaterial
  disposables: Array<{ dispose: () => void }>
  /** Set once the model failed to load: the bed stays, with no dog on it. */
  failed: boolean
  /** When it was last posed, and how it held its head then (see updateRoomDog). */
  posedAt?: number
  posedStir?: number
  /** Fade-in after the reveal: room time it started (null = not started), done once past DOG_FADE_SECONDS. */
  fade: { start: number | null; done: boolean; base: DogMaterialBase[] } | null
}

/** A dog material's lit values, so the fade-in can scale them up from dark (uniforms only: no new shader). */
interface DogMaterialBase {
  material: THREE.MeshPhysicalMaterial
  color: THREE.Color
  sheenColor: THREE.Color
  specularIntensity: number
  envMapIntensity: number
}

/** How often a dog that is only breathing is posed. */
const DOG_QUIET_SECONDS = 1 / 12
/** The dog comes up out of the dark corner over this long once it is in. */
const DOG_FADE_SECONDS = 0.8

export interface RoomDogOptions {
  /**
   * Hands the loaded dog to the room's shader warm-up (DesktopPokerRoom3D's
   * `shaders`): `reveal` is called once its programs are linked. Without
   * one, the dog shows as soon as it is in.
   */
  link?: (root: THREE.Object3D, reveal: () => void) => void
  /** GLB to load (tests). */
  url?: string
  /** Dev and tests: skip the download (the dog never appears). */
  load?: boolean
}

/**
 * The bed and its shadows now, the dog once its GLB has loaded (about 0.6 MB).
 * Nothing stands in for the dog while it loads; if it fails, the bed stays
 * empty. The room's first frame does not wait for it (on a slow link that
 * megabyte would hold the whole room): it fades in from the dark once loaded
 * and linked.
 */
export function createRoomDog(options: RoomDogOptions = {}): RoomDog {
  const group = new THREE.Group()
  group.name = 'room-dog-set'
  const disposables: Array<{ dispose: () => void }> = []

  const bedGeometry = createDogBedGeometry()
  const bedMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 })
  bedMaterial.name = 'room-dog-bed'
  const bed = new THREE.Mesh(bedGeometry, bedMaterial)
  bed.name = 'room-dog-bed'
  bed.receiveShadow = true
  bed.matrixAutoUpdate = false
  group.add(bed)
  disposables.push(bedGeometry, bedMaterial)

  const blob = createBlobTexture()
  const floorShade = new THREE.MeshBasicMaterial({ map: blob, color: '#000000', transparent: true, opacity: 0.5, depthWrite: false })
  const dogBlob = createDogShadowTexture()
  const shadowMaterial = new THREE.MeshBasicMaterial({ map: dogBlob, color: '#000000', transparent: true, opacity: 0.45, depthWrite: false })
  const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  disposables.push(blob, dogBlob, floorShade, shadowMaterial, plane)
  const under = new THREE.Mesh(plane, floorShade)
  under.position.set(DOG_BED.x - 0.15, FLOOR_Y + 0.012, DOG_BED.z)
  under.scale.set(DOG_BED.width + 1.5, 1, DOG_BED.length + 1.5)
  under.updateMatrix()
  under.matrixAutoUpdate = false
  under.renderOrder = 1
  group.add(under)
  // Low tiers: the blob shades under the bed and the dog are far detail (see drawBudget).
  markFarDetail(under)
  // The dog's own soft shadow on the blanket: hidden until the dog is in.
  const shadow = new THREE.Mesh(plane, shadowMaterial)
  shadow.position.y = DOG_GROUND_Y + 0.008
  shadow.renderOrder = 1
  shadow.visible = false
  group.add(shadow)
  markFarDetail(shadow)

  const dog: RoomDog = { group, brain: new DogBrain(), model: null, shadow, shadowMaterial, disposables, failed: false, fade: null }
  updateRoomDog(dog, 0, true)
  if (options.load !== false) loadDog(dog, options)
  return dog
}

function loadDog(dog: RoomDog, options: RoomDogOptions) {
  let disposed = false
  dog.disposables.push({ dispose: () => { disposed = true } })
  loadRoomDogModel(options.url)
    .then(model => {
      if (disposed) {
        model.dispose()
        return
      }
      dog.model = model
      DOG_GROUND.value = DOG_GROUND_Y
      dog.disposables.push(model)
      model.root.visible = false
      model.root.position.y = DOG_GROUND_Y
      dog.group.add(model.root)
      placeModel(model, dog.brain.pose, 0, true)
      const reveal = () => {
        if (disposed) return
        dog.fade = {
          start: null,
          done: false,
          base: model.materials.map(material => ({
            material,
            color: material.color.clone(),
            sheenColor: material.sheenColor.clone(),
            specularIntensity: material.specularIntensity,
            envMapIntensity: material.envMapIntensity,
          })),
        }
        applyDogFade(dog, 0)
        model.root.visible = true
        dog.shadow.visible = true
      }
      if (options.link) {
        // Hidden objects still link (the warm-up shows them for its compile).
        options.link(model.root, reveal)
      } else {
        reveal()
      }
    })
    .catch(error => {
      if (disposed) return
      dog.failed = true
      console.warn('Room dog: model failed to load; the bed stays empty.', error)
    })
}

/** 0 = dark, 1 = as tuned. At 1 the exact tuned values are restored. */
function applyDogFade(dog: RoomDog, amount: number) {
  for (const base of dog.fade?.base ?? []) {
    base.material.color.copy(base.color).multiplyScalar(amount)
    base.material.sheenColor.copy(base.sheenColor).multiplyScalar(amount)
    base.material.specularIntensity = base.specularIntensity * amount
    base.material.envMapIntensity = base.envMapIntensity * amount
  }
}

/** Call once per frame with the room clock. Under reduced motion the dog only breathes. */
export function updateRoomDog(dog: RoomDog, time: number, reducedMotion: boolean, room?: DogRoomInput) {
  const pose = dog.brain.update(time, reducedMotion, room)
  const stand = Math.min(pose.front, pose.rear)
  dog.shadow.position.x = pose.x
  dog.shadow.position.z = pose.z
  dog.shadow.rotation.y = pose.heading
  dog.shadow.scale.set(lerp(1.7, 1.25, stand) * DOG_SHADOW_SCALE, 1, lerp(3.0, 2.5, stand) * DOG_SHADOW_SCALE)
  let fade = 1
  if (dog.fade && !dog.fade.done) {
    dog.fade.start ??= time
    fade = Math.min(1, Math.max(0, (time - dog.fade.start) / DOG_FADE_SECONDS))
    fade = fade * fade * (3 - 2 * fade)
    applyDogFade(dog, fade)
    if (fade >= 1) dog.fade.done = true
  }
  dog.shadowMaterial.opacity = lerp(0.92, 0.35, stand) * fade
  if (!dog.model) return
  // Lying quietly it only breathes: a dozen poses a second look the same as every frame's.
  const stir = Math.abs(pose.head) + Math.abs(pose.gaze ?? 0) + (pose.ears ?? 0)
  const quiet = pose.front < 0.01 && pose.rear < 0.01 && fade >= 1 && Math.abs(stir - (dog.posedStir ?? Infinity)) < 0.01
    && !(pose.gait > 0.01) && !((pose.thump ?? 0) > 0.01) && !((pose.flick ?? 0) > 0.01) && !((pose.paddle ?? 0) > 0.01) && !((pose.bow ?? 0) > 0.01)
  if (quiet && time >= (dog.posedAt ?? Infinity) && time - dog.posedAt! < DOG_QUIET_SECONDS) return
  dog.posedAt = time
  dog.posedStir = stir
  placeModel(dog.model, pose, time, reducedMotion)
}

function placeModel(model: RoomDogModel, pose: DogWorldPose, time: number, reducedMotion: boolean) {
  model.root.position.x = pose.x
  model.root.position.z = pose.z
  model.root.rotation.y = pose.heading
  poseRoomDogModel(model, pose, time, reducedMotion)
}

/** The blob shadow was sized for the old dog (scale 0.9 of its own units); match the labrador. */
const DOG_SHADOW_SCALE = DOG_MODEL_SCALE / 0.62

export function disposeRoomDog(dog: RoomDog) {
  dog.group.removeFromParent()
  dog.disposables.forEach(item => item.dispose())
  dog.disposables.length = 0
  dog.model = null
}

/**
 * Development handle for capture scripts: window.__roomDog.force() makes it get up now,
 * .act('stretch' | 'alert' | 'thump' | 'flick' | 'paddle' | 'look' | 'awake' | 'sigh' | 'sleep' | 'getup')
 * starts one behaviour, .cue('allin' | 'bigpot' | 'showdown', hand?) plays a table moment as the room
 * would (a fresh hand number each call unless given), .rest() lies still for ten minutes.
 */
export function exposeRoomDogDev(dog: RoomDog, clock: () => number) {
  if (typeof window === 'undefined' || process.env.NODE_ENV === 'production') return
  let hand = 1000
  ;(window as unknown as { __roomDog?: unknown }).__roomDog = {
    dog,
    force: () => dog.brain.force(clock()),
    act: (name: DogPlay) => {
      dog.brain.play(name, clock())
      return dog.brain.pose.act
    },
    cue: (kind: DogCue, handNumber?: number) => {
      hand = handNumber ?? hand + 1
      dog.brain.cue(kind, hand, clock())
      return hand
    },
    /** Lie still for ten minutes (stills). */
    rest: () => {
      dog.brain.startedAt = null
      dog.brain.nextAt = clock() + 600
    },
  }
}
