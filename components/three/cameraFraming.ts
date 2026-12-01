export type CameraPoint = readonly [number, number, number]

/**
 * First-person seated view: the camera sits in the hero's chair at the same
 * eye height as the seated avatars, pitched down just enough to read the board.
 */
export const DESKTOP_CAMERA_FRAMING = {
  fov: 60,
  // Eye level just above the seated opponents' eyes, right behind the hero's cards.
  position: [0, 1.95, 6.05] as CameraPoint,
  lookAt: [0, 0.5, -1.4] as CameraPoint,
} as const

/**
 * Handheld lens feel for the seated view: a slow breathing tilt plus a faint
 * drift of the hands holding the "camera". Radians; about 0.05 degrees at most,
 * i.e. under a pixel at the frame centre (motion sickness was a real problem
 * with anything larger). Applied after lookAt; never with reduced motion,
 * chill or the debug camera.
 */
export const HANDHELD_SWAY = {
  pitch: 0.00085,
  yaw: 0.001,
  roll: 0.0005,
  /** Breaths per second (a calm seated player). */
  breathHz: 0.21,
} as const

export interface HandheldOffset { pitch: number; yaw: number; roll: number }

/** Writes the handheld rotation for `time` (seconds) into `out` (no allocation). */
export function getHandheldSway(time: number, out: HandheldOffset): HandheldOffset {
  if (!Number.isFinite(time)) {
    out.pitch = 0
    out.yaw = 0
    out.roll = 0
    return out
  }
  const breath = Math.sin(time * Math.PI * 2 * HANDHELD_SWAY.breathHz)
  // Incommensurate slow sines read as noise, never as a loop.
  out.pitch = HANDHELD_SWAY.pitch * (0.55 * breath + 0.3 * Math.sin(time * 0.71 + 1.3) + 0.15 * Math.sin(time * 1.93 + 0.4))
  out.yaw = HANDHELD_SWAY.yaw * (0.5 * Math.sin(time * 0.37 + 2.1) + 0.32 * Math.sin(time * 0.83 + 0.7) + 0.18 * Math.sin(time * 2.27 + 4.2))
  out.roll = HANDHELD_SWAY.roll * (0.6 * Math.sin(time * 0.29 + 0.9) + 0.4 * Math.sin(time * 1.17 + 3.3))
  return out
}

/**
 * The seated camera's "director": how far the view leans toward the action.
 * Look weights are fractions of the way the look target moves toward a seat;
 * pushes are world units the camera moves along its view. All small: the
 * board and the hero's own cards stay in frame, and big moves caused motion
 * sickness before.
 */
export const CAMERA_DIRECTION = {
  /** Head turn toward whoever is acting. */
  glance: 0.09,
  /** Look-target x clamp: keeps the felt centre (and the board) in view. */
  lookClampX: 0.95,
  /** Glance down (look-target y drop) when it is the hero's turn / while peeking at the hole cards. */
  turnLookDown: 0.11,
  peekLookDown: 0.34,
  /** All-in by an opponent: a slow push-in toward the shover (~1.5 s with the ease). */
  allInLook: 0.16,
  allInPush: 0.34,
  /** Showdown: a gentle rack toward the revealed hands. */
  showdownLook: 0.08,
  showdownPush: 0.14,
  /** Big win (pot >= bigWinBlinds big blinds): a small drift toward the winner, pot still in frame. */
  winLook: 0.07,
  winPush: 0.1,
  bigWinBlinds: 15,
  /** Weight ease rates (per second): in, and the slower return. */
  easeIn: 1.5,
  easeOut: 0.75,
  /** Look-down ease rate (per second). */
  lookDownRate: 1.4,
} as const

export interface CameraDirectionInput {
  delta: number
  /** False under reduced motion, chill or the debug camera: every weight eases to 0. */
  enabled: boolean
  heroTurn: boolean
  heroPeeking: boolean
  /** An opponent's all-in is playing out (getAllInCameraImpact strength > 0). */
  allIn: boolean
  /** Opponents' cards are face up at showdown. */
  showdown: boolean
  bigWin: boolean
}

function easeToward(value: number, goal: number, delta: number, rateIn: number, rateOut: number) {
  const step = Math.max(0, Number.isFinite(delta) ? delta : 0)
  return goal > value ? Math.min(goal, value + step * rateIn) : Math.max(goal, value - step * rateOut)
}

/** Smoothstep of a linear weight: moves start and settle softly. */
export function easeWeight(weight: number) {
  const w = Math.min(1, Math.max(0, weight))
  return w * w * (3 - 2 * w)
}

/**
 * Eased weights for the cinematic beats. Nothing cinematic runs while the
 * hero has to decide; the look-down is the one move that belongs to the
 * hero's own turn.
 */
export class CameraDirector {
  allIn = 0
  showdown = 0
  win = 0
  lookDown = 0

  update(input: CameraDirectionInput) {
    const cinematic = input.enabled && !input.heroTurn
    const d = CAMERA_DIRECTION
    this.allIn = easeToward(this.allIn, cinematic && input.allIn ? 1 : 0, input.delta, d.easeIn, d.easeOut)
    this.showdown = easeToward(this.showdown, cinematic && input.showdown ? 1 : 0, input.delta, d.easeIn, d.easeOut)
    this.win = easeToward(this.win, cinematic && input.bigWin ? 1 : 0, input.delta, d.easeIn, d.easeOut)
    const lookDownGoal = !input.enabled ? 0 : input.heroPeeking ? d.peekLookDown : input.heroTurn ? d.turnLookDown : 0
    this.lookDown = easeToward(this.lookDown, lookDownGoal, input.delta, d.lookDownRate * d.peekLookDown, d.lookDownRate * d.peekLookDown * 0.6)
    return this
  }

  reset() {
    this.allIn = 0
    this.showdown = 0
    this.win = 0
    this.lookDown = 0
  }
}
