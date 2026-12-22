import { ACTION_ANIMATION_DURATION_MS } from './pokerActionPose'
import type { PokerActionMotionProfile } from './pokerActionPose'
import type { ThreeActionCue } from './tableViewModel'
import { CHIP_FLICK_GESTURE_SECONDS, CHIP_LAUNCH_AT, PUNCH_IMPACT_AT, PUNCH_IMPACT_HOLD_END } from './prankTimeline'

/**
 * The hero's own hands, seen first-person: a pure, allocation-free timeline.
 *
 * Everything is in screen terms (NDC, -1..1, y up) plus a fixed camera-space
 * depth, because the hands ride on the camera like the first-person drink. The
 * rig (firstPersonHands.ts) turns a HandPose into a transform and finger
 * morphs; the room only feeds it the cue, the clock and a few projected points
 * (the hero's stack and betting spot). Nothing here touches three.js.
 */

export interface HandPose {
  /** Wrist position on screen (NDC). */
  x: number
  y: number
  /** Distance in front of the lens (metres). Never below MIN_HAND_DEPTH. */
  depth: number
  /** Fingers pitched up the screen (rad). */
  pitch: number
  /** Fingers turned toward the middle of the table (rad, mirrored for the left hand). */
  yaw: number
  roll: number
  /** Finger shape mix: relaxed + fist + open + pinch. */
  fist: number
  open: number
  pinch: number
  /** Idle finger drift (-1..1): index and middle lift while ring and little finger tuck. */
  flutter: number
  /**
   * 0 or 1: the hand is at the hole cards for a look. The right hand grips them (fingers on their
   * backs, thumb at their near edge), the left stands guard beyond them. Where each goes is measured
   * from the cards themselves by the rig (GRIP and GUARD in firstPersonHands.ts): the rest of this
   * pose stays where the hand rests, and is what the hand comes from and goes back to.
   */
  hold: number
  /** The whole hand turned in the plane of the screen (rad, mirrored for the left hand): a raised forearm comes in from the side. */
  tilt: number
  /** 0 = slid away below the frame, 1 = in view. */
  show: number
  /**
   * 0..1: the hand is raised in the flip-off (fingers up, the back of the hand to the target; the
   * rig turns it with this weight, see FlipOffPose). `bird`: 0..1 how far the middle finger is up
   * out of the fist (the other fingers stay closed).
   */
  flip: number
  bird: number
  /**
   * 0..1: the hand is thrown as a punch. At 1 the pose's x / y / depth are where the fist's knuckles
   * are (not the wrist) and the rig turns the forearm to run from the elbow to them (see PunchPose).
   */
  punch: number
  /** 0..1: the fingers' shapes for touching things (see REAL_TOUCH): round a column of chips, pinching the cards, cupped behind a heap. */
  chip: number
  card: number
  rake: number
  /** 0..1: held up off the rail (a hand that is not in the air is laid on the padding by the rig). */
  air: number
  /**
   * 0..1: how much the rig brings the fingers onto a point on the screen (`touchX`, `touchY`, NDC): at 1
   * the touching point of the hand (`touchAt`: the gap between thumb and fingers, or the fingertips) is
   * exactly there, whatever the hand's shape and however far its springs trail.
   */
  touch: number
  touchX: number
  touchY: number
  touchAt: HandTouch
  /**
   * 0..1: how much the drawn hand takes this pose straight instead of through its springs. A gesture is
   * drawn as it is written (a knock's snap, fingers that stay on chips that move); the springs carry
   * the hand into it, out of it, and over anything that cuts it short.
   */
  direct: number
}

/** What part of the hand does the touching: 0 between thumb and fingers, 1 the first three fingertips. */
export const HandTouch = { Pinch: 0, Tips: 1 } as const
export type HandTouch = (typeof HandTouch)[keyof typeof HandTouch]

/**
 * The hero's own punch this frame: which hand throws it (0: none), where its elbow is (metres in
 * the lens's space: x right, y up, z toward the viewer; the forearm runs from there to the knuckles),
 * how far the fist is turned over (rad: 0 = thumb up, a quarter turn = palm down), and how much of
 * the pose the drawn hand takes straight (0..1: the drive is faster than the pose spring can carry).
 */
export interface PunchPose {
  side: 1 | 0
  elbowX: number
  elbowY: number
  elbowZ: number
  roll: number
  direct: number
  /** 0..1: the other (left) hand is over on the cards, guarding them (see applyOwnPunch). */
  guard: number
}

/** The flip-off this frame: which hand gives it (0: none) and where on screen the target's face is (NDC). */
export interface FlipOffPose {
  side: 1 | -1 | 0
  aimX: number
  aimY: number
  /** The finger's lean toward the target in the plane of the screen (rad, + toward screen right). */
  lean: number
}

export interface CardTossPose {
  visible: boolean
  x: number
  y: number
  depth: number
  roll: number
  yaw: number
  /** 1 = full size. */
  scale: number
  /** How far the second card fans out from the first (0..1). */
  spread: number
  /** 0..1: the fold has the cards (0 = they are still where they lay or were held). */
  toss: number
  /** 0..1 along the flight to the muck (1 = gone). */
  flight: number
  /** The left hand has the hole cards up, faces to the player (target: 0 or 1). */
  held: number
  /**
   * Seconds since the fold let go of the cards (-1: it still has them). From here the rig flies
   * them to the muck itself; x / y / depth stay where the fingers released them.
   */
  released: number
}

export interface HeroHandsPose {
  right: HandPose
  left: HandPose
  cards: CardTossPose
  flipOff: FlipOffPose
  punch: PunchPose
  /**
   * Which hand is pitching the dealt cards right now (the room launches them from its fingertips):
   * 1 = right (the normal deal), -1 = left (the right hand is busy with a fold or a check while the
   * deal goes on), 0 = neither (both hands are busy: the cards leave the deck's spot).
   */
  dealHand: 1 | -1 | 0
}

export function createHandPose(): HandPose {
  return { x: 0, y: -0.8, depth: HAND_DEPTH, pitch: REST_PITCH, yaw: 0, roll: 0, fist: 0, open: 0, pinch: 0, flutter: 0, hold: 0, tilt: 0, show: 1, flip: 0, bird: 0, punch: 0, chip: 0, card: 0, rake: 0, air: 0, touch: 0, touchX: 0, touchY: 0, touchAt: HandTouch.Pinch, direct: 0 }
}

export function createHeroHandsPose(): HeroHandsPose {
  return {
    right: createHandPose(),
    left: createHandPose(),
    cards: { visible: false, x: 0, y: 0, depth: HAND_DEPTH, roll: 0, yaw: 0, scale: 1, spread: 0, toss: 0, flight: 0, held: 0, released: -1 },
    flipOff: { side: 0, aimX: 0, aimY: 0, lean: 0 },
    punch: { side: 0, elbowX: 0, elbowY: 0, elbowZ: 0, roll: 0, direct: 0, guard: 0 },
    dealHand: 0,
  }
}

/**
 * The drawn size of the hero's hands and forearms (1 = life size at HAND_DEPTH).
 * Close to life size: at the old 0.66 the hands read as a doll's next to the
 * chips and cards they handle.
 */
export const HAND_SIZE = 0.96
/** Screen-space measures below were tuned at 0.66; they grow with the drawn hand. */
const K = HAND_SIZE / 0.66
/** Hands sit this far in front of the lens: close enough to read as yours, never near the 0.1 clip plane. */
export const HAND_DEPTH = 0.72
export const MIN_HAND_DEPTH = 0.45
/** Fingers lean up the screen this much when the hand lies on the rail. */
export const REST_PITCH = 0.62
/**
 * Resting hands: wrists on the near edge of the rail either side of the hole
 * cards, high enough that the whole hand, the wrist and the cuff are in view
 * (not just fingertips over the bottom edge of the screen).
 */
export const REST_Y = -0.58
export const REST_X = 0.3
/** Resting hands turn in toward the cards, so the forearms run out to the elbows instead of straight down the screen. */
export const REST_YAW_RIGHT = 0.3
export const REST_YAW_LEFT = 0.78
/**
 * The two hands do not rest as mirror images. The right is the working hand:
 * it sits up by the hole cards, flat and ready. The left is parked: a little
 * further out and nearer the player, the forearm lying more across the rail,
 * the hand rolled onto its outer edge with the fingers loosely curled.
 */
export const REST_LEFT_OUT = 0.045
export const REST_LEFT_DROP = 0.022
export const REST_PITCH_LEFT = 0.5
export const REST_ROLL_RIGHT = 0.34
export const REST_ROLL_LEFT = 0.66
/** ...and half closed (the cupped shape), as if round something that is not there. */
export const REST_RAKE_LEFT = 0.55
/** The left hand lies beside the hole cards, fingers loosely curled (it never lies on them: see CARDS_ON_RAIL.restLeftPx). */
export const REST_FIST_LEFT = 0.04
/** The working hand lies loose by the chips: rolled a little onto its outer edge, fingers softly curled, never spread flat and stiff. */
export const REST_FIST_RIGHT = 0.05
/** It rests a touch nearer the player than the top of the rail (it lies on the padding, it does not hover over the felt). */
export const REST_RIGHT_DROP = 0.005
/**
 * On the hero's turn the right hand comes off its rest a little toward the
 * chips (up the rail, wrist lifted, index and middle finger raised): ready to
 * bet, where off-turn it just lies there. The left hand stays parked.
 */
export const TURN_REACH_Y = 0.012
export const TURN_PITCH = 0.03
/** How far the two tapping fingers lift (flutter units) and how often the hand drums them while it is the hero's turn (s). */
export const TURN_FLUTTER = 0.42
export const TURN_TAP_EVERY = 5.4
/** One lift of a tapping finger, up and down (s). */
export const TURN_TAP_SECONDS = 0.34
/**
 * Pushing chips: the wrist sits this far (NDC) below the pile, so the fingertips
 * stop at the pile's near edge and the hand pushes from behind instead of
 * covering the chips it is moving.
 */
const WRIST_BELOW = 0.17 * K
/**
 * Taking chips off the stack, the wrist sits nearer to it: the fingers are turned out to the
 * stack and lie on its near chips (at WRIST_BELOW they stopped a hand's width short of it).
 */
const STACK_WRIST_BELOW = 0.075 * K
/** Beyond the hole-card tray's half width (NDC), how far its influence on a passing hand reaches. */
const CARDS_CLEAR_FADE = 0.1
/** The hands never travel above this line: the board and the pot stay clear. */
export const MAX_REACH_Y = -0.27
/**
 * Where the dealing hands work (wrist, NDC): well above the hole-card tray and the
 * pot label (DOM overlays at the bottom of the view), so the deal is visible rather
 * than a ghost behind them. The gesture's own table point projects below the
 * screen for the hero (clamped to -1), so only its cock/snap shape is used; the
 * card leaves the drawn fingertips (see getHeroDealTipWorld).
 */
export const DEAL_RIGHT_X = 0.34
export const DEAL_RIGHT_Y = -0.5
export const DEAL_LEFT_X = -0.34
export const DEAL_LEFT_Y = -0.54
/** Wager chips leave the stack this long after the action starts (see syncWagers). */
export const WAGER_DEPART_SECONDS = 0.25
/** A win: the hands gather the pot as it slides in (WIN_GATHER_SECONDS), then pump until WIN_HOLD_SECONDS. */
export const WIN_GATHER_SECONDS = 1.72
/**
 * The rake (a won pot drawn in), shared with the room's payout so the chips only ever move with the
 * hands. The pot lies still until the hands are at both ends of it (`meetAt`, s); they close in and it
 * is swept together into a heap (`gatherFrom`, `gatherSeconds`); then the right hand hooks over it and
 * draws it to the foot of the stack (`pullFrom`, `pullSeconds`). The left lets go at `leftOff` of the way.
 */
export const HERO_RAKE = { meetAt: 0.38, gatherFrom: 0.36, gatherSeconds: 0.36, pullFrom: 0.56, pullSeconds: 0.68, leftOff: 0.16 }
/** How far together the pot has been swept (0 = as it lay, 1 = one heap) at `seconds` into the win. */
export function getHeroRakeGather(seconds: number): number {
  return smooth((seconds - HERO_RAKE.gatherFrom) / HERO_RAKE.gatherSeconds)
}
/** How far along the rake's draw (0..1) at `seconds` into the win: the same curve the hands follow. */
export function getHeroRakePull(seconds: number): number {
  return smooth((seconds - HERO_RAKE.pullFrom) / HERO_RAKE.pullSeconds)
}
const WIN_HOLD_SECONDS = 3.17

export interface HeroHandsAnchors {
  /** Resting x of each hand (NDC); the room nudges these to clear the action tray. */
  restRightX: number
  restLeftX: number
  /** The hero's chip stack, where a wager is grabbed (NDC). */
  stackX: number
  stackY: number
  /** The hero's betting spot (NDC). */
  betX: number
  betY: number
  /** The hole cards' spot at the bottom of the view (NDC). */
  cardsX: number
  cardsY: number
  /** The tray's half width and its top edge (NDC), measured from the DOM row (it is taller at 720p). */
  cardsHalfW: number
  cardsTopY: number
  /**
   * Where the dealing hands work (wrists, NDC). The room moves these out to the
   * sides of the pot readout and the hole-card tray, so the hands are seen
   * flanking the table's middle instead of sitting under those overlays.
   */
  dealRightX: number
  dealRightY: number
  dealLeftX: number
  dealLeftY: number
  /**
   * The pot readout (a DOM label over the felt, NDC): centre x, half width and
   * bottom edge. A reaching hand stays below it instead of disappearing under it
   * (potHalfW 0 = no label measured).
   */
  potX: number
  potHalfW: number
  potBottomY: number
  /** The pot readout's top edge (NDC); tossed cards stay above it once they are past the label. */
  potTopY: number
  /** The left edge of the action tray or the pre-action chips (NDC; 2 when neither is up): a hand under them is not seen. */
  trayLeftX: number
  /**
   * A won pot raked in (NDC): the middle of the pot where it lies (`rakeMeet*`) and the foot of the
   * hero's stack, where the hands draw it to (`rakeHome*`).
   */
  rakeMeetX: number
  rakeMeetY: number
  rakeHomeX: number
  rakeHomeY: number
  /** Half the width of the pot as it lay and of the heap it is swept into (NDC, at the pot), and how much further off than the stack it is. */
  rakeHalfW: number
  rakeHeapHalfW: number
  rakeScale: number
  /** From the heap's foot up the screen to its far top edge (NDC, at the pot): where the fingers draw it from. */
  rakeUp: number
  /** The top of the hero's stack, on the hand's side (NDC). */
  topX: number
  topY: number
  /**
   * The chips of the wager under way as they are this frame (NDC foot of their middle, and how much
   * further from the eye than where they started): the hand rides them. `pileOn` false: worked out
   * from the two ends.
   */
  pileOn: boolean
  pileX: number
  pileY: number
  pileFar: number
  /** The wager is lifted off the top of the stack and set down (a bet of one column), not pushed along the felt. */
  pileCarried: boolean
  /** The hero's hole cards as they lie on the rail (NDC y of their middle; `cardsX` across). */
  cardsRailY: number
  /**
   * The pile a wager moves, as seen where it starts (NDC): how far above its foot the fingers take hold,
   * how far below its middle its near edge is, and half its width. `betScale`: how much further from
   * the eye the betting spot is than the stack (the hand reaches out as far as the pile goes).
   */
  pileUp: number
  pileNear: number
  pileHalfW: number
  betScale: number
  /** Half the lens's vertical angle, as a tangent (the room widens or narrows the lens with the window's shape): turns NDC into metres at a depth. */
  tanHalf: number
  /** The view's width over its height: lets a sideways offset be the same size on screen whatever the window's shape. */
  aspect: number
}

export function createHeroHandsAnchors(): HeroHandsAnchors {
  return { cardsRailY: -0.53, pileUp: 0.05, pileNear: 0.045, pileHalfW: 0.04, betScale: 1.25, restRightX: REST_X, restLeftX: -REST_X, stackX: 0.2, stackY: -0.4, betX: 0.05, betY: -0.3, cardsX: 0, cardsY: -0.7, cardsHalfW: 0.15, cardsTopY: -0.5, dealRightX: DEAL_RIGHT_X, dealRightY: DEAL_RIGHT_Y, dealLeftX: DEAL_LEFT_X, dealLeftY: DEAL_LEFT_Y, potX: 0, potHalfW: 0, potBottomY: 1, potTopY: 1, trayLeftX: 2, aspect: 1.65, tanHalf: Math.tan((60 * Math.PI) / 360), rakeMeetX: 0.05, rakeMeetY: -0.35, rakeHomeX: 0.2, rakeHomeY: -0.42, rakeHalfW: 0.16, rakeHeapHalfW: 0.05, rakeScale: 1.35, rakeUp: 0.05, topX: 0.2, topY: -0.3, pileOn: false, pileX: 0, pileY: 0, pileFar: 1, pileCarried: false }
}

/** Half the width of the column a hand must keep out of to stay clear of the hole-card tray (NDC). */
function cardColumn(anchors: HeroHandsAnchors) {
  return anchors.cardsHalfW + HAND_SCREEN_HALF_W - 0.025
}

/** Wrist to fingertips as drawn on screen (NDC) for a hand reaching up the felt. */
const HAND_SCREEN_REACH = 0.23 * K
/** Half the drawn hand's width on screen (NDC). */
const HAND_SCREEN_HALF_W = 0.075 * K

/**
 * Keeps a wrist low enough that the fingers stop just short of the pot label
 * when the hand is under it (a soft edge either side, so a hand passing by is
 * never yanked down).
 */
export function clearPotLabel(y: number, x: number, anchors: HeroHandsAnchors): number {
  if (anchors.potHalfW <= 0) return y
  const reach = Math.abs(x - anchors.potX) - anchors.potHalfW - HAND_SCREEN_HALF_W
  // Full clearance while the hand overlaps the label and a little beyond (the fingers
  // lean in toward the middle of the table), easing off further out.
  const under = 1 - smooth((reach - 0.04) / 0.06)
  if (under <= 0) return y
  const ceiling = anchors.potBottomY - 0.02 - HAND_SCREEN_REACH
  return y > ceiling ? lerp(y, ceiling, under) : y
}

/** The dealer gesture (dealerDeal.getDealerPose) mapped onto the screen by the rig. */
export interface HeroDealInput {
  /** 0..1 how much of the gesture is in force. */
  weight: number
  rightX: number
  rightY: number
  leftX: number
  leftY: number
  pinch: number
  cock: number
  snap: number
  holdLeft: number
}

export interface HeroHandsInput {
  cue: ThreeActionCue
  /** Milliseconds since the action began (any value >= the gesture length means it is over). */
  elapsedMs: number
  /** Motion personality shared with the avatars and the chips. */
  /** `pace`: see getHeroPace (unset: 1). `finish`: how a wager's hand leaves the chips (0 plain, 1 a pat on top, 2 a drag of the fingertips home). */
  profile: Pick<PokerActionMotionProfile, 'foldStyle' | 'checkStyle' | 'wagerStyle' | 'wagerIntensity'> & { pace?: number; finish?: number }
  /** The server says the hero is looking at their hole cards. */
  peeking: boolean
  /** Seconds since the hero became a winner (-1 when not). */
  winnerSeconds: number
  /** Which of the win reactions plays this time (0..2: see poseWin; picked per pot). Unset: 0. */
  winStyle?: number
  /** Seconds since the hero lost a hand he played to the end (another seat took the pot; -1 or unset when not). */
  loseSeconds?: number
  /** Which loss reaction plays (0..1: see poseLose). Unset: 0. */
  loseStyle?: number
  /** Seconds since the hero flicked a chip at someone (-1 when not). */
  flickSeconds: number
  /** The hero is dealing by hand: wrist targets already projected to the screen (null when not). */
  deal: HeroDealInput | null
  /** Scene time (s) for idle motion. */
  time: number
  /** 0..~8: drunk hands wander. */
  drunkLevel: number
  reducedMotion: boolean
  /** It is the hero's turn to act (the right hand readies itself). */
  turn?: boolean
  /** The hero has hole cards in front of them (not folded, not between hands). Unset: yes. */
  hasCards?: boolean
  /** The hero's cards are face up for good (the hand is over): they lie shown on the rail, no hand holds them. */
  cardsUp?: boolean
  /** The left hand is not the rig's to use (it holds the drink): a look at the cards goes unshielded. */
  leftAway?: boolean
  /**
   * The hero is flipping someone off: seconds since it began (the avatars' FLIP_OFF_SECONDS long) and
   * where the target's face is on screen (NDC). Null or unset: not.
   */
  flipOff?: { seconds: number; x: number; y: number } | null
  /**
   * A hole card just landed from the deal: seconds since, and how many are down now (1 or 2). The
   * left hand comes over and squares them up. Null or unset: none lately.
   */
  received?: { seconds: number; count: number } | null
  /** The wager's chips never slid out (the room swept them straight in): the hand only nudges toward the pot. */
  pileless?: boolean
  /**
   * How much of the hero's stack the wager puts in (0..1; unset 0). A big one is pushed with both
   * hands (see getWagerBothHands); all in always is.
   */
  wagerShare?: number
  /** Seconds since a punch thrown at the hero landed (unset or below 0: none): the hands flinch. */
  hitSeconds?: number
  /**
   * The hero is punching someone: seconds since it began (the fist lands at PUNCH_IMPACT_AT) and
   * where the target's face is on screen (NDC). Null or unset: not.
   */
  punch?: { seconds: number; x: number; y: number } | null
  /** Which hand grips the cards in the look (the peek style decides; the right by default). */
  gripHand?: 1 | -1
  /**
   * The idle chip trick (see poseChipTrick): seconds into it, which kind (0 cascade, 1 clicks), how much
   * of the lifted column has been let go so far (`give`, 0..1), and
   * where the top chip of the column it works is on screen now (NDC, its lift included: the room
   * moves the chips and reports it). Null or unset: none.
   */
  chipTrick?: { seconds: number; kind: number; x: number; y: number; give?: number } | null
  anchors: HeroHandsAnchors
}

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)
const smooth = (value: number) => {
  const t = clamp01(value)
  return t * t * (3 - 2 * t)
}
const easeInOut = (value: number) => {
  const t = clamp01(value)
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** Seconds the chips take to reach the betting spot (matches animateWagers in the room). */
export function getWagerTravelSeconds(profile: Pick<PokerActionMotionProfile, 'wagerStyle' | 'wagerIntensity'> & { pace?: number }): number {
  const style = getHeroPushStyle(profile.wagerStyle)
  return (style === 'shove' ? 0.62 - profile.wagerIntensity * 0.06 : 0.72) * (profile.pace ?? 1)
}

/**
 * How long the hero takes over a gesture (1 = the usual, more is slower): a snap answer is quick, one
 * he sat over is deliberate, and a big bet goes in slower than a couple of chips. Picked at the press.
 */
export function getHeroPace(waitSeconds: number, intensity: number): number {
  const wait = 0.86 + 0.12 * smooth((waitSeconds - 1) / 3) + 0.12 * smooth((waitSeconds - 6) / 9)
  return wait * (0.94 + 0.16 * clamp01(intensity))
}

/** How high over the felt a wager's pile is, `push` (0..1) of the way out: set down from the top of the stack (`lift`, m), or slid just clear of the cloth. */
export function getHeroPileHeight(push: number, lift: number): number {
  const arc = Math.sin(Math.PI * clamp01(push))
  return lift > 0 ? lift * (1 - smooth((push - 0.22) / 0.78)) + 0.055 * arc : 0.012 * arc
}

/** How long each gesture needs, in seconds (the hands are back at rest afterwards). */
export function getHeroGestureSeconds(cue: ThreeActionCue, profile: Pick<PokerActionMotionProfile, 'wagerStyle' | 'wagerIntensity'> & { pace?: number }): number {
  switch (cue) {
    case 'call':
    case 'bet':
    case 'raise':
    case 'all_in':
      return WAGER_DEPART_SECONDS + getWagerTravelSeconds(profile) + 0.5
    case 'check':
      return ACTION_ANIMATION_DURATION_MS / 1000 + 0.1
    case 'fold':
      return (ACTION_ANIMATION_DURATION_MS / 1000 + 0.45) * Math.max(1, profile.pace ?? 1)
    default:
      return 0
  }
}

/** Where each hand rests (wrist, NDC) and how it lies there: see REST_LEFT_OUT. */
export function getRestX(side: 1 | -1, anchors: HeroHandsAnchors): number {
  return side === 1 ? anchors.restRightX : anchors.restLeftX - REST_LEFT_OUT
}
export function getRestY(side: 1 | -1): number {
  return side === 1 ? REST_Y - REST_RIGHT_DROP : REST_Y - REST_LEFT_DROP
}

function setRest(hand: HandPose, side: 1 | -1, anchors: HeroHandsAnchors) {
  hand.x = getRestX(side, anchors)
  hand.y = getRestY(side)
  hand.depth = HAND_DEPTH
  hand.pitch = side === 1 ? REST_PITCH : REST_PITCH_LEFT
  hand.yaw = side === 1 ? REST_YAW_RIGHT : REST_YAW_LEFT
  hand.roll = side === 1 ? REST_ROLL_RIGHT : REST_ROLL_LEFT
  hand.fist = side === 1 ? REST_FIST_RIGHT : REST_FIST_LEFT
  hand.open = 0
  hand.pinch = 0
  hand.flutter = 0
  hand.hold = 0
  hand.tilt = 0
  hand.show = 1
  hand.flip = 0
  hand.bird = 0
  hand.punch = 0
  hand.chip = 0
  hand.card = 0
  hand.rake = side === 1 ? 0 : REST_RAKE_LEFT
  hand.air = 0
  hand.touch = 0
  hand.direct = 0
}

function blendTo(hand: HandPose, x: number, y: number, t: number) {
  hand.x = lerp(hand.x, x, t)
  hand.y = lerp(hand.y, y, t)
}

/**
 * Writes the hands' target pose for this instant. Allocation-free.
 * Priority: a chip flick / the action in progress, then the win, then peeking,
 * then resting. Reduced motion keeps the hands resting (no gestures).
 */
export function evaluateHeroHands(input: HeroHandsInput, out: HeroHandsPose): HeroHandsPose {
  const { anchors } = input
  setRest(out.right, 1, anchors)
  setRest(out.left, -1, anchors)
  out.cards.visible = false
  out.cards.scale = 1
  out.cards.spread = 0
  out.cards.toss = 0
  out.cards.flight = 0
  out.cards.held = 0
  out.cards.released = -1
  out.dealHand = 0
  out.flipOff.side = 0
  out.punch.side = 0
  out.punch.direct = 0
  out.punch.guard = 0

  // Looking at the cards: the right hand grips them where they lie and bends their near edge up
  // (see GRIP_HAND), the left stands guard beside them. Cards that are simply face up need no hand.
  const looking = input.peeking && input.hasCards !== false
  const gripSide = input.gripHand ?? GRIP_HAND
  if (input.reducedMotion) {
    if (looking) {
      out.cards.held = 1
      gripOf(out, gripSide).hold = 1
      if (gripSide === 1 ? !input.leftAway : true) guardOf(out, gripSide).hold = 1
    }
    applyFlipOff(input, out, looking, gripSide)
    return out
  }

  const e = input.elapsedMs / 1000
  const length = getHeroGestureSeconds(input.cue, input.profile)
  const acting = e >= 0 && e < length && length > 0
  const flicking = input.flickSeconds >= 0 && input.flickSeconds < CHIP_FLICK_GESTURE_SECONDS

  // An action the hero takes while dealing (first to act, fold, bet) takes the hands over: the
  // gesture is never swallowed by the deal. The hands slide out of the deal stance into the gesture
  // (never dropping to the rail first), the free left hand keeps pitching the remaining cards, and
  // the deal picks up again with the right hand once the gesture is over.
  const actionGesture = acting && (input.cue === 'check' || input.cue === 'fold' || input.cue === 'call' || input.cue === 'bet' || input.cue === 'raise' || input.cue === 'all_in')
  const dealing = Boolean(input.deal && input.deal.weight > 0.001)
  if (dealing && !actionGesture) {
    // Just after an action the right hand is still near the rail: ease it back out to the stance.
    const since = length > 0 && e >= length ? e - length : Number.POSITIVE_INFINITY
    poseDeal(input.deal!, out, anchors, since < DEAL_RESUME_SECONDS ? smooth(since / DEAL_RESUME_SECONDS) : 1)
    out.dealHand = 1
  } else if (flicking) {
    poseFlick(input.flickSeconds, out.right, anchors)
  } else if (acting && input.cue === 'check') {
    poseCheck(e, input, out.right)
  } else if (acting && input.cue === 'fold') {
    poseFold(e, input, out)
  } else if (acting && (input.cue === 'call' || input.cue === 'bet' || input.cue === 'raise' || input.cue === 'all_in')) {
    poseWager(e, input, out)
  } else if (input.winnerSeconds >= 0 && input.winnerSeconds < WIN_HOLD_SECONDS + 0.6) {
    poseWin(input.winnerSeconds, out, anchors, input.winStyle ?? 0)
  } else if (input.loseSeconds !== undefined && input.loseSeconds >= 0 && input.loseSeconds < LOSE_SECONDS && !looking) {
    poseIdle(input, out)
    poseLose(input.loseSeconds, out, input.loseStyle ?? 0)
  } else {
    poseIdle(input, out)
    if (input.chipTrick && !looking && !input.turn) poseChipTrick(input.chipTrick, input, out.right)
    if (input.received && !looking && !input.leftAway) poseReceive(input.received, out.left, anchors)
    // Now and then, idle, the left hand squares the cards up again (they stay face down: a nudge, never a lift).
    else if (!looking && !input.leftAway && input.hasCards !== false) {
      const square = getIdleSquareSeconds(input.time)
      if (square >= 0) poseReceive({ seconds: square, count: 2 }, out.left, anchors)
    }
    // Looking: the free hand comes off the cards and stands beyond them, a wall against the table.
    if (looking && (gripSide === -1 || !input.leftAway)) guardOf(out, gripSide).hold = 1
  }
  if (dealing && actionGesture && !flicking) yieldToDeal(e, input, out)
  // Anything that needs the gripping hand (the deal, any action, a chip flick, the win) has the cards set down first.
  const punching = Boolean(input.punch && input.punch.seconds >= 0 && input.punch.seconds < HERO_PUNCH_SECONDS)
  const gripBusy = dealing
    || actionGesture
    || flicking
    || punching
    || (input.winnerSeconds >= 0 && input.winnerSeconds < WIN_HOLD_SECONDS + 0.6)
  if (looking && !gripBusy) {
    out.cards.held = 1
    gripOf(out, gripSide).hold = 1
    // The drumming fingers lie still on the cards.
    gripOf(out, gripSide).flutter = 0
  } else guardOf(out, gripSide).hold = 0
  applyFlipOff(input, out, looking && !gripBusy, gripSide)
  applyOwnPunch(input, out)
  applyFlinch(input.hitSeconds ?? -1, out)
  return out
}

/** How long the hero's own punch lasts, rail to rail (s). The fist lands at PUNCH_IMPACT_AT, as the avatars' does. */
export const HERO_PUNCH_SECONDS = 2.3

/**
 * The hero's own punch, tunable. Times in seconds from the start. Each stance is where the
 * knuckles are (`x`, `y`: NDC, `depth`: metres from the lens), where the elbow is (metres in the
 * lens's space) and how far the fist is turned over (`roll`, rad).
 *  - `guard`: the fist comes up off the rail, closed, thumb up;
 *  - `cock`: it is drawn back toward the shoulder, nearer the eye and so bigger, the elbow out;
 *  - `hit`: the arm is straight, the fist out on the target's jaw, turned palm down. `x` (NDC) is how
 *    far toward the middle of the view from the target's face it lands, `drop` (m, at the fist) how far
 *    the middle of the knuckles is under the target's eye line: the fist covers the jaw and the top of
 *    the head stays in sight over it, however small the target is on screen. The drawn arm is `reach` long (knuckles to the end of the
 *    sleeve) and that end must stay out of sight: it is held at `tail` (below the view, moved
 *    `tailLean` toward a target off to one side, the shoulder turning into the punch), so how far
 *    out the fist goes follows from where the target is (see getPunchDepth).
 */
export const HERO_PUNCH = {
  raiseEnd: 0.42,
  cockEnd: 1.04,
  driveStart: 1.12,
  // (The knuckles are on the jaw exactly at PUNCH_IMPACT_AT: the target's head goes a frame or two later.)
  driveEnd: PUNCH_IMPACT_AT,
  holdEnd: PUNCH_IMPACT_HOLD_END,
  recoilEnd: 1.62,
  guard: { x: 0.26, y: -0.22, depth: 0.66, elbow: [0.36, -0.44, -0.3] as [number, number, number], roll: 0.2 },
  cock: { x: 0.5, y: -0.24, depth: 0.48, elbow: [0.66, -0.4, -0.16] as [number, number, number], roll: 0 },
  hit: { x: 0.012, drop: 0.036, roll: 1.25 },
  reach: 0.56,
  tail: [0.2, -0.3, -0.34] as [number, number, number],
  tailLean: 0.25,
  /** The fist pushes on this much further (m) while it is on the jaw. */
  through: 0.03,
  /** The target's face is aimed at no further out than this (NDC): a neighbour at the edge of the view is still hit on screen. */
  edgeX: 0.8,
  lowY: -0.2,
  highY: 0.6,
}

const punchAim = { x: 0, y: 0 }
/** The draw-back starts at this share of the raise (1 would wait for the guard to settle first). */
const PUNCH_COCK_OVERLAP = 0.6
/** How long before the recoil ends the hand already heads home (s). */
const PUNCH_HOME_OVERLAP = 0.16

/**
 * Where the fist's knuckles land (NDC) for a target whose eye line is at (aimX, aimY): a touch
 * toward the middle of the view, and under the eye line by the fist's own half height at the depth
 * it lands at. Exported for the tests.
 */
export function getPunchContact(aimX: number, aimY: number, anchors: Pick<HeroHandsAnchors, 'aspect' | 'tanHalf'>, out: { x: number; y: number }) {
  const tune = HERO_PUNCH
  out.x = Math.max(-tune.edgeX, Math.min(tune.edgeX, aimX + (aimX > 0 ? -1 : 1) * tune.hit.x))
  const depth = getPunchDepth(out.x, aimY, anchors, tune.tail[0] + tune.tailLean * out.x)
  out.y = Math.max(tune.lowY, Math.min(tune.highY, aimY - tune.hit.drop / (depth * anchors.tanHalf)))
  return out
}

/**
 * The hero punches someone (the right hand; the view never moves): the hand closes into a fist as
 * it comes up off the rail, draws back toward the shoulder with the elbow out (the wind-up), drives
 * straight at the target's jaw turning palm down, stays on it for a beat, recoils and goes home.
 * The left hand settles onto the rail by the cards and braces. Written over whatever the right hand
 * was doing (the spring carries it in and out; the drive itself is taken straight, see PunchPose.direct).
 */
function applyOwnPunch(input: HeroHandsInput, out: HeroHandsPose) {
  const punch = input.punch
  if (!punch || !(punch.seconds >= 0) || punch.seconds >= HERO_PUNCH_SECONDS) return
  const e = punch.seconds
  const tune = HERO_PUNCH
  const hand = out.right
  getPunchContact(punch.x, punch.y, input.anchors, punchAim)
  // The four beats, each 0..1.
  const raise = smooth(e / tune.raiseEnd)
  // (Hands round: the draw-back starts while the fist is still coming up, so the two run into one
  // move. One after the other, the fist stopped dead in the guard for a frame or two at 0.42 s.)
  const cockFrom = tune.raiseEnd * PUNCH_COCK_OVERLAP
  const cock = smooth((e - cockFrom) / (tune.cockEnd - cockFrom))
  // (The last of the wind-up: a small extra pull, the coil before it goes.)
  const coil = smooth((e - tune.cockEnd) / (tune.driveStart - tune.cockEnd)) * (1 - clamp01((e - tune.driveStart) / 0.04))
  const d = clamp01((e - tune.driveStart) / (tune.driveEnd - tune.driveStart))
  // Accelerates all the way: fastest as it lands.
  const drive = d * d * (1.6 - 0.6 * d)
  const on = e >= tune.driveEnd ? smooth((e - tune.driveEnd) / 0.05) * (1 - smooth((e - tune.holdEnd) / 0.12)) : 0
  const recoil = smooth((e - tune.holdEnd) / (tune.recoilEnd - tune.holdEnd))
  // (Hands round: home starts while the recoil is still easing out, so the arm flows from the
  // rebound back down to the rail without the near stop it had at the end of the recoil.)
  const homeFrom = tune.recoilEnd - PUNCH_HOME_OVERLAP
  const home = smooth((e - homeFrom) / (HERO_PUNCH_SECONDS - homeFrom - 0.1))
  // Where the knuckles are.
  let x = lerp(tune.guard.x, tune.cock.x, cock) + 0.03 * coil
  let y = lerp(tune.guard.y, tune.cock.y, cock) - 0.02 * coil + 0.004 * Math.sin(e * 9) * cock * (1 - d)
  let depth = lerp(tune.guard.depth, tune.cock.depth, cock) - 0.02 * coil
  // (On the jaw it carries on a little along its own line: the follow-through.)
  const follow = 0.03 * on
  x = lerp(x, punchAim.x + (punchAim.x - tune.cock.x) * follow, drive)
  y = lerp(y, punchAim.y + (punchAim.y - tune.cock.y) * follow, drive)
  const tailX = tune.tail[0] + tune.tailLean * punchAim.x
  depth = lerp(depth, getPunchDepth(punchAim.x, punchAim.y, input.anchors, tailX), drive) + tune.through * on
  // Recoil: half way back to the guard, the arm bending again.
  const back = 0.55 * recoil
  x = lerp(x, tune.guard.x, back)
  y = lerp(y, tune.guard.y - 0.04, back)
  depth = lerp(depth, tune.guard.depth + 0.04, back)
  // The elbow: under the fist in the guard, out and back in the wind-up, on the line from the shoulder at full reach.
  const reach = drive * (1 - back)
  let ex = lerp(tune.guard.elbow[0], tune.cock.elbow[0], cock) + 0.02 * coil
  let ey = lerp(tune.guard.elbow[1], tune.cock.elbow[1], cock)
  let ez = lerp(tune.guard.elbow[2], tune.cock.elbow[2], cock) + 0.02 * coil
  ex = lerp(ex, tailX, reach)
  ey = lerp(ey, tune.tail[1], reach)
  ez = lerp(ez, tune.tail[2], reach)
  const roll = lerp(lerp(lerp(tune.guard.roll, tune.cock.roll, cock), tune.hit.roll, smooth(d * 1.15)), tune.guard.roll, recoil)
  // In and out: the spring carries the hand up off the rail and back down onto it.
  const w = raise * (1 - home)
  hand.x = lerp(hand.x, x, w)
  hand.y = lerp(hand.y, y, w)
  hand.depth = lerp(hand.depth, depth, w)
  hand.punch = smooth(e / (tune.raiseEnd * 0.8)) * (1 - smooth((e - tune.recoilEnd) / (HERO_PUNCH_SECONDS - tune.recoilEnd - 0.2)))
  // The fist is shut before the hand is up, clenches hard through the hit, and only opens once it is nearly home.
  hand.fist = lerp(hand.fist, 1, smooth(e / 0.26) * (1 - smooth((e - (HERO_PUNCH_SECONDS - 0.5)) / 0.4)))
  hand.open = hand.open * (1 - w)
  hand.pinch = hand.pinch * (1 - w)
  hand.flutter = hand.flutter * (1 - w)
  hand.hold = 0
  hand.flip = 0
  hand.bird = 0
  out.punch.side = 1
  out.punch.elbowX = ex
  out.punch.elbowY = ey
  out.punch.elbowZ = ez
  out.punch.roll = roll
  out.punch.direct = smooth((e - tune.raiseEnd - 0.2) / 0.3) * (1 - smooth((e - tune.holdEnd - 0.05) / 0.25))
  // The other hand looks after the cards: as the fist comes up it slides over onto them (the
  // dealt-card squaring's reach, the one move known to meet them without going through), fingers
  // spread a little over their edge, holds them down through the swing, presses at the hit, and
  // goes back to rest once the fist is on its way home.
  if (!input.leftAway && out.left.hold < 0.5 && out.left.show > 0.5 && input.hasCards !== false) {
    const guard = smooth((e - 0.05) / 0.35) * (1 - smooth((e - tune.recoilEnd - 0.05) / 0.5))
    const press = accent(e, tune.driveEnd + 0.03, 0.06, 0.35)
    const left = out.left
    const onCards = input.anchors.cardsX > left.x ? 1 : 0
    out.punch.guard = guard
    left.x += PUNCH_GUARD.reach * guard * onCards
    left.y += PUNCH_GUARD.up * guard - PUNCH_GUARD.press * press
    left.yaw += PUNCH_GUARD.yaw * guard
    left.pitch -= PUNCH_GUARD.pitch * press
    left.fist = lerp(left.fist, REST_FIST_LEFT * 0.5, guard)
    left.open = Math.max(left.open, PUNCH_GUARD.spread * guard)
    left.flutter *= 1 - guard
  }
}

/**
 * The other hand guarding the cards in the hero's own punch: how far its wrist slides over toward
 * them (NDC; at rest the fingertips lie just short of the cards' left edge, so this puts them on it:
 * the dealt-card squaring goes 0.024), how much it lifts to clear them (NDC), turns in (rad), how far
 * the fingers spread over them (`open`), and the press down at the hit (NDC drop, wrist pitch).
 */
export const PUNCH_GUARD = { reach: 0.03, up: 0.005, yaw: 0.04, spread: 0.12, press: 0.006, pitch: 0.07 }

/**
 * How far from the lens (m) the knuckles are at full reach for a contact point at (x, y) NDC: the
 * depth along that line of sight at which they are HERO_PUNCH.reach from the sleeve's end at
 * `tailX` (and HERO_PUNCH.tail's y and z). Never nearer than the hands may come. Exported for the tests.
 */
export function getPunchDepth(x: number, y: number, anchors: Pick<HeroHandsAnchors, 'aspect' | 'tanHalf'>, tailX: number): number {
  const tune = HERO_PUNCH
  const ax = x * anchors.tanHalf * anchors.aspect
  const ay = y * anchors.tanHalf
  const a = ax * ax + ay * ay + 1
  const b = ax * tailX + ay * tune.tail[1] - tune.tail[2]
  const c = tailX * tailX + tune.tail[1] * tune.tail[1] + tune.tail[2] * tune.tail[2] - tune.reach * tune.reach
  const root = b * b - a * c
  const depth = root > 0 ? (b + Math.sqrt(root)) / a : b / a
  return Math.max(MIN_HAND_DEPTH + 0.03, Math.min(0.95, depth))
}

/** How long the left hand's settling of a just-dealt hole card lasts (s). */
export const RECEIVE_SECONDS = 1.15

/**
 * A hole card lands: the left hand slides over to the cards' left edge, fingers flat, and gives
 * them a little push to square them (on the first card a lighter touch: half way, no push), then
 * eases back to rest. The fingers flatten a beat after the wrist moves and curl back as it leaves.
 */
function poseReceive(received: { seconds: number; count: number }, left: HandPose, anchors: HeroHandsAnchors) {
  const t = received.seconds
  const full = received.count >= 2 ? 1 : 0.5
  const come = smooth(t / 0.24) * (1 - smooth((t - 0.62) / 0.45))
  const tap = Math.sin(clamp01((t - 0.24) / 0.2) * Math.PI) * full
  const flat = smooth((t - 0.05) / 0.2) * (1 - smooth((t - 0.6) / 0.4))
  const w = come * full
  // At rest the left fingertips already lie just short of the cards' left edge: a short slide in from
  // wherever the hand is puts them against it (aimed at a point, the turned hand covered the near card).
  left.x += (0.024 * w + 0.005 * tap) * (anchors.cardsX > left.x ? 1 : 0)
  left.y += 0.004 * w - 0.004 * tap
  left.yaw += 0.03 * w
  left.pitch -= 0.06 * tap
  // Only a little flatter than at rest: straightened out, the fingers reached over the near card.
  left.fist = lerp(left.fist, REST_FIST_LEFT * 0.5, flat * full)
  left.open = Math.max(left.open, 0.08 * flat * full)
}

/** How long the hands' flinch at a punch to the face lasts (s). */
export const HERO_FLINCH_SECONDS = 1.1

/**
 * Punched: both hands jerk up off the rail and in toward the body, wrists cocked and fingers
 * flung open, then sink back and curl a little as they settle. The right leads, the left is a beat
 * behind, and the fingers trail the wrists. A hand holding the cards keeps them (it only starts).
 * The view itself never moves.
 */
function applyFlinch(seconds: number, out: HeroHandsPose) {
  if (seconds < 0 || seconds >= HERO_FLINCH_SECONDS) return
  for (const side of [1, -1] as const) {
    const hand = side === 1 ? out.right : out.left
    const t = seconds - (side === 1 ? 0 : 0.05)
    // A sharp start, a short hold, a slow ease back down.
    const jerk = smooth(t / 0.09) * (1 - smooth((t - 0.2) / 0.75))
    // The fingers fly open a hair after the wrist moves, then curl in as the hand settles.
    const fling = smooth((t - 0.03) / 0.1) * (1 - smooth((t - 0.22) / 0.4))
    const curl = Math.sin(clamp01((t - 0.35) / 0.6) * Math.PI)
    const holding = hand.hold > 0.5 ? 0.35 : 1
    hand.y += 0.07 * jerk * holding
    hand.x -= side * 0.025 * jerk * holding
    hand.depth -= 0.035 * jerk * holding
    hand.pitch += 0.3 * jerk * holding
    hand.roll -= side * 0.08 * jerk * holding
    if (hand.hold > 0.5) continue
    hand.fist = lerp(hand.fist, 0, fling) + 0.14 * curl
    hand.open = Math.max(hand.open, 0.6 * fling)
  }
}

const gripOf = (out: HeroHandsPose, side: 1 | -1) => (side === 1 ? out.right : out.left)
const guardOf = (out: HeroHandsPose, side: 1 | -1) => (side === 1 ? out.left : out.right)

/** How long the hero's flip-off lasts: the same as the avatars' (FLIP_OFF_SECONDS in avatarAnimator.ts). */
export const HERO_FLIP_OFF_SECONDS = 3.2
/**
 * The hero's raised hand in the flip-off. `depth`: how far from the lens (m); `reach`: wrist to
 * fingertip on screen (NDC, at that depth); `beside`: how far the fingertip stays to the side of the
 * target's face (NDC x, toward the middle of the view: the face is never covered); `below`: how far
 * under the face the fingertip stops (NDC y); `lean`: the most the finger tips toward the target (rad);
 * `aim`: the most it leans when the hand had to stand aside (the pot readout, the screen edge);
 * `low` / `high`: the wrist's range (NDC y); `turn`: the hand turned about the raised finger (rad, mirrored for the
 * left hand) so the fist is seen a little from the side.
 */
export const FLIP_POSE = { depth: 0.6, reach: 0.46, beside: 0.04, below: 0.1, lean: 0.3, aim: 0.5, low: -0.5, high: -0.12, edge: 0.78, turn: 0.2 }

/** A quick accent: rises over `attack` seconds to 1 at `at`, then decays over `decay`. */
function accent(e: number, at: number, attack: number, decay: number) {
  const d = e - at
  if (d < -attack || d > decay) return 0
  return d < 0 ? smooth((d + attack) / attack) : 1 - smooth(d / decay)
}

/**
 * Which hand gives the finger: the one on the target's side of the view, unless that hand is busy
 * (it holds the drink, it is pushing chips or tossing the cards) and the other is free. A hand in a
 * look puts the cards down first. Exported for the tests.
 */
export function getFlipOffHand(aimX: number, input: Pick<HeroHandsInput, 'cue' | 'elapsedMs' | 'profile' | 'leftAway' | 'anchors' | 'flickSeconds'>, lookingSide: 1 | -1 | 0): 1 | -1 {
  const toward: 1 | -1 = aimX < input.anchors.cardsX ? -1 : 1
  const e = input.elapsedMs / 1000
  const length = getHeroGestureSeconds(input.cue, input.profile)
  const acting = e >= 0 && e < length && length > 0
  const wagering = acting && (input.cue === 'call' || input.cue === 'bet' || input.cue === 'raise' || input.cue === 'all_in' || input.cue === 'check')
  // (A look does not make a hand busy: the cards go down and the hand on their side answers. A free
  // hand from the far side would have to sweep across the cards and the other hand to point at them.)
  void lookingSide
  const busy = (side: 1 | -1) =>
    (side === -1 && (Boolean(input.leftAway) || (acting && input.cue === 'fold'))) ||
    (side === 1 && (wagering || (input.flickSeconds >= 0 && input.flickSeconds < CHIP_FLICK_GESTURE_SECONDS)))
  if (busy(toward) && !busy(-toward as 1 | -1)) return -toward as 1 | -1
  return toward
}

/**
 * Where the raised hand's wrist goes (NDC) for a target face at (aimX, aimY): the fingertip stops
 * beside and a little under the face (toward the middle of the view, or toward the hand's own side
 * for a target straight across), the finger leaning a touch toward them; it keeps out of the pot
 * label and on screen. Exported for the tests.
 */
export function getFlipOffWrist(aimX: number, aimY: number, side: 1 | -1, anchors: HeroHandsAnchors, out: { x: number; y: number; lean: number }) {
  const tune = FLIP_POSE
  // Beside the face: toward the middle for a target off to one side, toward the hand's own side for one straight across.
  const dir = Math.abs(aimX) < 0.22 ? side : aimX > 0 ? -1 : 1
  const tipX = aimX + dir * tune.beside
  const tipY = Math.min(aimY - tune.below, tune.high + tune.reach)
  const across = Math.max(0.5, anchors.aspect / 1.65)
  let lean = Math.max(-tune.lean, Math.min(tune.lean, -dir * 0.2 + aimX * 0.12))
  let x = tipX - Math.sin(lean) * tune.reach / across
  const y = Math.max(tune.low, Math.min(tune.high, tipY - Math.cos(lean) * tune.reach))
  // Never behind the pot readout (a DOM pill drawn over the canvas): stand beside it.
  if (anchors.potHalfW > 0 && y + tune.reach > anchors.potBottomY - 0.02 && y < anchors.potTopY) {
    const clear = anchors.potHalfW + HAND_SCREEN_HALF_W + 0.02
    if (Math.abs(x - anchors.potX) < clear) x = anchors.potX + (x >= anchors.potX ? 1 : -1) * clear
  }
  x = Math.max(-tune.edge, Math.min(tune.edge, x))
  // The hand keeps to its own side of the cards (a free hand answering for a busy one never sweeps
  // across the cards and the other hand): it stands on its side and leans over toward them.
  x = side === 1 ? Math.max(x, anchors.cardsX + FLIP_OWN_SIDE) : Math.min(x, anchors.cardsX - FLIP_OWN_SIDE)
  // Moved aside (the pot readout, the screen edge): the finger leans over to still point at them.
  lean = Math.max(-tune.aim, Math.min(tune.aim, Math.asin(Math.max(-1, Math.min(1, (tipX - x) * across / tune.reach)))))
  out.x = x
  out.y = y
  out.lean = lean
  return out
}

/** How far (NDC) the raised hand's wrist keeps to its own side of the hole cards. */
const FLIP_OWN_SIDE = 0.14

const flipWrist = { x: 0, y: 0, lean: 0 }

/**
 * The flip-off: the hand on the target's side comes up off the rail into clear view, closing into a
 * fist and drawing back a touch (the wind-up), then thrusts toward the target as the middle finger
 * goes up, the back of the hand to them; a small jab, a hold with a second jab, the finger drops and
 * the hand goes home. Same length and beats as the avatars' gesture. Written over whatever the hand
 * was doing (the spring carries it in and out). Reduced motion: the pose without the jabs.
 */
function applyFlipOff(input: HeroHandsInput, out: HeroHandsPose, looking: boolean, gripSide: 1 | -1) {
  const flip = input.flipOff
  if (!flip || !(flip.seconds >= 0) || flip.seconds >= HERO_FLIP_OFF_SECONDS) return
  const e = flip.seconds
  const side = getFlipOffHand(flip.x, input, looking ? gripSide : 0)
  const hand = side === 1 ? out.right : out.left
  const motion = input.reducedMotion ? 0 : 1
  const rise = input.reducedMotion ? 1 : smooth(e / 0.42)
  const home = smooth((e - (HERO_FLIP_OFF_SECONDS - 0.62)) / 0.55)
  const w = rise * (1 - home)
  if (w <= 0) return
  // A free hand that was guarding or gripping the cards lets them be: the look goes on with one hand (or the cards go down).
  if (hand.hold > 0) {
    hand.hold = 0
    if (side === gripSide) {
      out.cards.held = 0
      guardOf(out, gripSide).hold = 0
    }
  }
  const cock = smooth((e - 0.12) / 0.16) * (1 - smooth((e - 0.36) / 0.12)) * motion
  const jab = (accent(e, 0.5, 0.08, 0.26) + 0.7 * accent(e, 1.45, 0.08, 0.26)) * motion
  const shake = Math.sin(e * 17) * 0.004 * smooth((e - 0.6) / 0.3) * (1 - home) * motion
  getFlipOffWrist(flip.x, flip.y, side, input.anchors, flipWrist)
  const x = flipWrist.x + shake
  const y = flipWrist.y - 0.035 * cock + 0.02 * jab
  hand.x = lerp(hand.x, x, w)
  hand.y = lerp(hand.y, y, w)
  hand.depth = lerp(hand.depth, FLIP_POSE.depth + 0.04 * cock - 0.035 * jab, w)
  hand.fist = lerp(hand.fist, 1, smooth(e / 0.3) * (1 - home))
  hand.open = hand.open * (1 - w)
  hand.pinch = hand.pinch * (1 - w)
  hand.flutter = hand.flutter * (1 - w)
  hand.flip = input.reducedMotion ? 1 - home : smooth((e - 0.04) / 0.36) * (1 - smooth((e - (HERO_FLIP_OFF_SECONDS - 0.68)) / 0.5))
  hand.bird = input.reducedMotion ? 1 - smooth((e - (HERO_FLIP_OFF_SECONDS - 0.75)) / 0.3) : smooth((e - 0.24) / 0.3) * (1 - smooth((e - (HERO_FLIP_OFF_SECONDS - 0.75)) / 0.3))
  out.flipOff.side = side
  out.flipOff.aimX = flip.x
  out.flipOff.aimY = flip.y
  out.flipOff.lean = flipWrist.lean
}

/** The hand that lifts the hole cards to look at them: the right (the index of a bent-up card shows at its left corner, so the lifting thumb works from the right). */
export const GRIP_HAND: 1 | -1 = 1
/**
 * Looking at the hole cards, the way it is done at a table: the cards stay face down on the rail,
 * the right hand comes over them, draws them a little toward the player, and its thumb bends their
 * near end up, so the corner indices turn to the player and to nobody else. The left hand comes off
 * them and stands on its edge beyond them, cupped: a wall between the cards and the table.
 * Both placements are measured from the cards (see GRIP and GUARD in firstPersonHands.ts).
 */

/** Seconds the hands take to slide from the deal stance into an action taken mid-deal, and back. */
const DEAL_YIELD_SECONDS = 0.25
const DEAL_RESUME_SECONDS = 0.35
const dealScratch = createHeroHandsPose()

/**
 * An action taken mid-deal (the gesture is already written to `out`, starting from the rail):
 * the right hand comes out of the deal stance instead of dropping to the rail first, and the left
 * hand stays on the deck and keeps pitching the remaining cards (no gesture needs both hands).
 */
function yieldToDeal(e: number, input: HeroHandsInput, out: HeroHandsPose) {
  const deal = input.deal!
  const { anchors } = input
  setRest(dealScratch.right, 1, anchors)
  setRest(dealScratch.left, -1, anchors)
  poseDeal(deal, dealScratch, anchors, 1)
  const into = smooth(e / DEAL_YIELD_SECONDS)
  mixHand(out.right, dealScratch.right, into)
  poseDealLeft(deal, out.left, anchors)
  mixHand(out.left, dealScratch.left, into)
  out.dealHand = -1
}

/** The left hand pitching cards off the deck (the same cock and snap the right hand shows, mirrored). */
function poseDealLeft(deal: HeroDealInput, left: HandPose, anchors: HeroHandsAnchors) {
  const w = clamp01(deal.weight)
  setRest(left, -1, anchors)
  left.x = lerp(left.x, anchors.dealLeftX + 0.03 * deal.cock - 0.02 * deal.snap, w)
  left.y = lerp(left.y, anchors.dealLeftY - 0.05 * deal.cock + 0.07 * deal.snap, w)
  left.pitch = lerp(REST_PITCH_LEFT, REST_PITCH, w) + w * (0.12 - 0.28 * deal.cock + 0.35 * deal.snap)
  left.yaw = lerp(REST_YAW_LEFT, REST_YAW_RIGHT + 0.04, w) + w * 0.06
  left.roll = lerp(REST_ROLL_LEFT, 0.08, w)
  left.pinch = deal.pinch * w
  left.fist = 0.4 * deal.cock * w
  left.open = 0.9 * deal.snap * w
}

/**
 * Idle: a slow breath that lifts and settles the wrists, a hair of sway, and
 * fingers that drift on their own slow clocks (right and left never in step).
 */
function poseIdle(input: HeroHandsInput, out: HeroHandsPose) {
  const t = input.time
  const breath = Math.sin(t * 1.15)
  const breathLeft = Math.sin(t * 1.15 + 0.9)
  out.right.y += breath * 0.0055
  out.left.y += breathLeft * 0.0055
  out.right.x += Math.sin(t * 0.37 + 1.1) * 0.003
  out.left.x += Math.sin(t * 0.31 + 2.4) * 0.003
  out.right.pitch += breath * 0.012
  out.left.pitch += breathLeft * 0.012
  out.right.roll += Math.sin(t * 0.43) * 0.012
  out.left.roll += Math.sin(t * 0.39 + 1.7) * 0.012
  out.right.fist += 0.02 + 0.03 * Math.sin(t * 0.7)
  out.left.fist += 0.03 + 0.035 * Math.sin(t * 0.6 + 2)
  // Every so often the fingers settle: they ease open a touch and close again over a couple of
  // seconds (each hand on its own clock), the way a resting hand re-seats itself.
  out.right.fist += 0.07 * settle(t, 11.3, 2.1)
  out.left.fist -= 0.06 * settle(t, 13.7, 7.9)
  out.right.roll -= 0.025 * settle(t, 11.3, 2.1)
  // Fingers never quite still, never lifted stiff: a slow, small drift around the resting curl.
  out.right.flutter = 0.22 * Math.sin(t * 0.52 + 0.4) * Math.sin(t * 0.21)
  out.left.flutter = 0.3 * Math.sin(t * 0.47 + 2.1) * Math.sin(t * 0.19 + 1)
  // Now and then the weight drifts onto one forearm: both hands slide a touch the same
  // way and the loaded wrist rolls in (slow, irregular, never a loop you can spot).
  const shift = Math.sin(t * 0.23 + 0.7) * Math.sin(t * 0.11)
  out.right.x += 0.009 * shift
  out.left.x += 0.007 * shift
  out.right.roll += 0.03 * Math.max(0, shift)
  out.left.roll += 0.03 * Math.max(0, -shift)
  // Off turn, once in a long while, the working hand lifts and lays down one finger (slower and smaller than the turn drum).
  if (!input.turn) {
    const lift = getIdleTap(t)
    out.right.flutter += 0.5 * TURN_FLUTTER * lift
    out.right.pitch += 0.006 * lift
  }
  if (input.turn) {
    // Your turn: the working hand shifts a hair toward the chips and, every few seconds,
    // drums two fingers on the rail (tap, tap), the way a player thinking does.
    out.right.y += TURN_REACH_Y
    out.right.pitch += TURN_PITCH
    const tap = getTurnTap(t)
    out.right.flutter += TURN_FLUTTER * tap
    out.right.pitch += 0.012 * tap
    out.left.fist += 0.04
  }
}

/**
 * The hero's idle chip trick, the opponents' one (avatarAnimator 4d) done by the first-person right
 * hand: off turn, now and then, it goes over to the stack, takes the top few chips of one column
 * between thumb and fingers, lifts them and lets them drop back (a quick cascade or slow clicks;
 * the room moves the chips on the shared timeline, getChipTrickCarry and getChipTrickLift), then
 * comes home. The chips never leave their column, so nothing passes through the stack or the hand.
 * Lengths per kind (s), and where the wrist sits from the top chip (NDC): left of the column and
 * `below` under its top, so the pinching fingertips are at its side and the chips going up and
 * dropping back show past them (with the hand over the column they were hidden behind it).
 */
export const HERO_CHIP_TRICK_SECONDS = [4.6, 5.4] as const
export const HERO_CHIP_TRICK_WRIST = { left: 0.08, below: 0.22, pitch: 0.12 }

function poseChipTrick(trick: { seconds: number; kind: number; x: number; y: number; give?: number }, input: HeroHandsInput, hand: HandPose) {
  const length = HERO_CHIP_TRICK_SECONDS[trick.kind] ?? HERO_CHIP_TRICK_SECONDS[0]
  const s = trick.seconds
  // Over to the stack (in by 0.8 s, the chips are taken from 1.0 s), and home once they are set down.
  const on = smooth(s / 0.8) * (1 - smooth((s - (length - 0.95)) / 0.85))
  if (on <= 0) return
  const { anchors } = input
  // The fingers open on the way, are round the column's top before it is lifted (1.0 s), and let go
  // once it is down again.
  const grip = smooth((s - 0.45) / 0.4) * (1 - smooth((s - (length - 1.0)) / 0.3))
  const wristX = Math.min(Math.max(getRestX(1, anchors), anchors.trayLeftX - HAND_SCREEN_HALF_W * 0.9), trick.x + PUSH_SIDE * 0.3)
  const wristY = Math.min(MAX_REACH_Y, trick.y - HERO_CHIP_TRICK_WRIST.below)
  // A small arc up and over on the way (never a straight slide along the rail).
  const arc = Math.sin(Math.PI * smooth(s / 0.8)) * (1 - smooth((s - 0.8) / 0.2))
  hand.x = lerp(hand.x, wristX, on)
  hand.y = lerp(hand.y, wristY, on) + 0.024 * arc * on
  hand.air = on
  hand.pitch = lerp(hand.pitch, REST_PITCH + HERO_CHIP_TRICK_WRIST.pitch, on) + 0.06 * arc
  const aim = Math.min(0.5, Math.max(-STACK_REACH_MAX_YAW, Math.atan2((wristX - trick.x) * anchors.aspect, HAND_SCREEN_REACH * 1.25)))
  hand.yaw = lerp(hand.yaw, aim + 0.1, on)
  hand.roll = lerp(hand.roll, 0.1, on)
  hand.fist = lerp(hand.fist, 0, on)
  // The rig keeps the pinch on the column's top chip as it goes up and comes down (the room moves the
  // chips): as the chips under it are let go one after another, the fingers give and close up again.
  hand.touch = smooth((s - 0.5) / 0.4) * (1 - smooth((s - (length - 0.95)) / 0.4))
  hand.touchAt = HandTouch.Pinch
  hand.touchX = trick.x
  hand.touchY = trick.y
  const give = clamp01(trick.give ?? 0)
  hand.chip = grip * (1 - 0.3 * give)
  hand.open = 0.4 * Math.sin(Math.PI * clamp01((s - 0.15) / 0.6)) + 0.3 * Math.sin(Math.PI * clamp01((s - (length - 1.05)) / 0.5))
  hand.pitch -= 0.05 * give * on
  hand.flutter = lerp(hand.flutter, 0.35 * give, on)
}

/** How long a loss reaction lasts (s): short, over well before the next deal. */
export const LOSE_SECONDS = 1.7

/**
 * A win, the quiet way (style 1): the pot raked in, the right hand alone gives one small, tight
 * pump just off the rail (no arm up in the air) and settles back.
 */
function poseWinPump(w: number, right: HandPose) {
  // (The turn to thumb-up takes a third of a second: quicker, the wrist snapped over.)
  const up = smooth((w - 0.08) / 0.25) * (1 - smooth((w - 0.42) / 0.4))
  const curl = smooth(w / 0.32) * (1 - smooth((w - 0.85) / 0.45))
  right.y += 0.04 * curl + 0.05 * up
  // Thumb up, pinky side to the felt (the turn that makes a closed hand read as a fist), a short pull in.
  right.pitch += 0.45 * curl + 0.15 * up
  right.roll = lerp(right.roll, -0.85, curl)
  right.yaw = lerp(right.yaw, 0.1, curl)
  right.fist = lerp(right.fist, 0.95, curl)
  right.open = right.open * (1 - curl)
  right.depth = HAND_DEPTH + 0.03 * curl - 0.02 * up
}

/**
 * A win, relaxed (style 2): the pot raked in, both hands come up a little off the rail, palms
 * down, fingers opening out ("that'll do") and lay back down, the left a beat behind.
 */
function poseWinPalms(w: number, out: HeroHandsPose) {
  for (const sign of [1, -1] as const) {
    const t = w - (sign === 1 ? 0 : 0.12)
    const lift = smooth(t / 0.35) * (1 - smooth((t - 0.75) / 0.5))
    const hand = sign === 1 ? out.right : out.left
    hand.y += 0.03 * lift
    hand.pitch -= 0.12 * lift
    hand.fist = lerp(hand.fist, 0, lift)
    hand.open = Math.max(hand.open, 0.55 * lift)
  }
}

/**
 * A lost hand (the pot went to someone else after the hero played it out). Short and small, never a
 * gesture at anyone:
 *  - style 0, deflated: both wrists sag onto the rail, the hands roll out and the fingers go slack,
 *    then they gather themselves again;
 *  - style 1, frustrated: the right hand lifts and drops flat on the rail once (a muted slap) and
 *    its fingers drum the rail for a beat.
 */
function poseLose(l: number, out: HeroHandsPose, style: number) {
  if (style === 1) {
    const right = out.right
    const lift = smooth(l / 0.25) * (1 - smooth((l - 0.25) / 0.09))
    const land = smooth((l - 0.25) / 0.09) * (1 - smooth((l - 0.9) / 0.5))
    right.y += 0.04 * lift - 0.004 * land
    right.pitch += 0.28 * lift - 0.06 * land
    right.fist = lerp(right.fist, 0, Math.max(lift, land))
    right.open = Math.max(right.open, 0.35 * Math.max(lift, land))
    const drum = (l > 0.55 && l < 1.15) ? Math.sin(((l - 0.55) / 0.6) * Math.PI * 3) ** 2 * (1 - smooth((l - 0.95) / 0.2)) : 0
    right.flutter += TURN_FLUTTER * 0.8 * drum
    return
  }
  const sag = smooth(l / 0.45) * (1 - smooth((l - 1.0) / 0.6))
  for (const sign of [1, -1] as const) {
    const hand = sign === 1 ? out.right : out.left
    hand.y -= 0.012 * sag
    hand.pitch -= 0.14 * sag
    hand.roll += 0.12 * sag
    hand.x += 0.008 * sign * sag
    hand.fist = lerp(hand.fist, 0, sag)
    hand.open = Math.max(hand.open, 0.2 * sag)
  }
}

/**
 * Idle card squaring: once every IDLE_SQUARE_EVERY seconds (offset, and on its own clock so it
 * never lines up with the breath, the finger re-seat or the turn tap) the left hand gives the
 * resting hole cards the same little push it gives a card just dealt. Seconds into it, or -1.
 */
export const IDLE_SQUARE_EVERY = 18.7
export function getIdleSquareSeconds(time: number): number {
  const phase = (((time + 9.4) % IDLE_SQUARE_EVERY) + IDLE_SQUARE_EVERY) % IDLE_SQUARE_EVERY
  return phase < RECEIVE_SECONDS ? phase : -1
}

/** A slow bump (0..1..0 over about 2.4 s) once every `every` seconds, offset by `at`: idle fingers re-seating. */
export function settle(time: number, every: number, at: number): number {
  const phase = (((time + at) % every) + every) % every
  const d = phase / 2.4
  return d >= 1 ? 0 : Math.sin(d * Math.PI) ** 2
}

/** The off-turn idle tap: one slow lift (0..1..0 over 0.5 s) every IDLE_TAP_EVERY seconds. */
export const IDLE_TAP_EVERY = 23.9
export function getIdleTap(time: number): number {
  const phase = (((time + 4.2) % IDLE_TAP_EVERY) + IDLE_TAP_EVERY) % IDLE_TAP_EVERY
  return phase < 0.5 ? Math.sin((phase / 0.5) * Math.PI) ** 2 : 0
}

/**
 * The idle finger drum on the hero's turn (0 = fingers down, 1 = lifted): two quick lifts in a
 * row, then nothing for a few seconds. A function of the scene clock only.
 */
export function getTurnTap(time: number): number {
  const phase = ((time % TURN_TAP_EVERY) + TURN_TAP_EVERY) % TURN_TAP_EVERY
  const lift = (at: number) => {
    const d = (phase - at) / 0.19
    return d <= 0 || d >= 1 ? 0 : Math.sin(d * Math.PI)
  }
  return Math.max(lift(0.5), lift(0.76) * 0.8)
}

/**
 * One rap of a check tap (0 = hovering, 1 = on the rail): an accelerating drop
 * that lands at `at`, then a quick rebound, like a knuckle hitting wood.
 */
export function checkRap(e: number, at: number): number {
  const d = e - at
  if (d < -0.075 || d > 0.13) return 0
  if (d < 0) {
    const p = (d + 0.075) / 0.075
    return p * p
  }
  return 1 - smooth(d / 0.13)
}

/** When the check's knuckles land (s): the first rap, and the second of the double styles. */
export const CHECK_RAPS = { first: 0.25, second: 0.42 } as const

/**
 * Check: the hand comes up off the rail where it rests (just right of the hole cards, clear of every
 * overlay), the wrist cocks back, and it raps the rail: a double knuckle rap, a two-finger double tap,
 * or one firm rap. The hand is in the air only between the raps (`air`): on each the rig lays its
 * lowest knuckle on the padding. The fingers close on the way up and fall open on the way home.
 */
function poseCheck(e: number, input: HeroHandsInput, hand: HandPose) {
  const { anchors } = input
  const style = input.profile.checkStyle
  const knuckle = style === 'knuckle'
  const fingers = style === 'double'
  const last = knuckle || fingers ? CHECK_RAPS.second : CHECK_RAPS.first
  const lift = smooth(e / 0.17)
  // Home soon after the last rap (a hand left hanging in the air read as a wave, not a knock).
  const back = smooth((e - last - 0.1) / 0.36)
  const hold = lift * (1 - back)
  const strike = Math.max(checkRap(e, CHECK_RAPS.first), knuckle || fingers ? checkRap(e, CHECK_RAPS.second) * 0.94 : 0)
  // (The second lift is a small one: a rap-rap from the wrist, not two swings of the arm.)
  const second = smooth((e - CHECK_RAPS.first) / 0.08) * (last > CHECK_RAPS.first ? 1 : 0)
  const height = (1 - strike) * (1 - 0.3 * second)
  hand.direct = smooth(e / 0.1)
  hand.x = lerp(hand.x, anchors.restRightX - 0.03, hold)
  hand.y = lerp(hand.y, REST_Y + 0.02 + 0.075 * height, hold)
  hand.air = hold * (1 - strike)
  // The wrist: cocked back at the top, flexed as the knuckles land.
  hand.pitch = lerp(hand.pitch, REST_PITCH + (fingers ? 0.24 : 0.34) * height - (fingers ? 0.02 : 0.14) * strike, hold)
  hand.yaw = lerp(hand.yaw, REST_YAW_RIGHT + 0.06, hold)
  hand.roll = lerp(hand.roll, 0.06, hold)
  // Fingers: closing as the hand comes up, opening a beat after it starts home.
  const close = smooth((e - 0.01) / 0.19) * (1 - smooth((e - last - 0.14) / 0.3))
  if (fingers) {
    // Index and middle out, the others tucked: a two-finger tap.
    hand.fist = lerp(hand.fist, 0.3, close)
    hand.flutter = lerp(hand.flutter, 1 - 0.4 * strike, close)
  } else {
    hand.fist = lerp(hand.fist, knuckle ? 0.9 + 0.08 * strike : 0.7 + 0.12 * strike, close)
    hand.flutter = lerp(hand.flutter, 0, close)
  }
}

/** Half the on-screen size of a tossed card plus its fan (NDC, widest case, at the carry depth). */
const TOSS_CARD_HALF_W = 0.09
const TOSS_CARD_HALF_H = 0.14
/** The toss lane sits this far beyond the label's reach; the keep-clear easing is narrower, so the lane itself is free. */
const TOSS_LANE_MARGIN = 0.07
const TOSS_EASE = 0.03

/**
 * The lane the fold toss rises in (NDC x): just outside the hole cards on the side of the
 * hand that has them (the left: `side` -1), and never nearer the pot label than a card's
 * half width plus a margin, so the flying cards pass beside the label instead of over it.
 */
export function getFoldLaneX(anchors: HeroHandsAnchors, side: 1 | -1 = -1): number {
  const beside = anchors.cardsX + side * cardColumn(anchors)
  if (anchors.potHalfW <= 0) return beside
  const clear = anchors.potX + side * (anchors.potHalfW + TOSS_CARD_HALF_W + TOSS_LANE_MARGIN)
  return side === 1 ? Math.min(0.62, Math.max(beside, clear)) : Math.max(-0.62, Math.min(beside, clear))
}

/**
 * Keeps a tossed card out of the pot label's rectangle (the label is a DOM pill over
 * the felt). Carried, a card stays under the label until it has slid out past the
 * label's right edge, then rises beside it; in flight it stays above it. Returns the
 * card's y (NDC). `scale` is the card's on-screen shrink relative to the carry size.
 */
export function keepCardOffLabel(x: number, y: number, shrink: number, flying: boolean, anchors: HeroHandsAnchors): number {
  if (anchors.potHalfW <= 0) return y
  const halfW = TOSS_CARD_HALF_W * shrink
  const halfH = TOSS_CARD_HALF_H * shrink
  const left = anchors.potX - anchors.potHalfW - halfW
  const right = anchors.potX + anchors.potHalfW + halfW
  // 1 while the card overlaps the label's columns, easing off either side. (A flying card comes in
  // from either side: it is at full clearance by the time it reaches the column, not after.)
  const column = smooth((x - left + (flying ? TOSS_EASE : 0)) / TOSS_EASE) * (1 - smooth((x - right) / TOSS_EASE))
  if (column <= 0) return y
  if (flying) {
    const floor = anchors.potTopY + halfH + 0.035
    return y < floor ? lerp(y, floor, column) : y
  }
  const ceiling = anchors.potBottomY - halfH - 0.05
  return y > ceiling ? lerp(y, ceiling, column) : y
}

/** When the folding fingers let go of the cards (the fold's own clock, s at tempo 1). */
export const FOLD_RELEASE_AT = 0.53
/** When they have hold of them (the same clock). */
export const FOLD_GRIP_AT = 0.19

/** How fast a fold runs (its clock's rate): its style's, and the hero's pace. */
export function getHeroFoldTempo(profile: Pick<PokerActionMotionProfile, 'foldStyle'> & { pace?: number }): number {
  return (profile.foldStyle === 'snap' ? 1.25 : profile.foldStyle === 'toss' ? 1.05 : 0.9) / (profile.pace ?? 1)
}

/** The hand that has the hole cards (they lie under its fingers, or it holds them up): the left. */
export const CARD_HAND: 1 | -1 = -1

function poseFold(e: number, input: HeroHandsInput, out: HeroHandsPose) {
  const style = input.profile.foldStyle
  const tempo = getHeroFoldTempo(input.profile)
  const t = e * tempo
  const { anchors } = input
  const side = CARD_HAND
  const hand = side === 1 ? out.right : out.left
  const other = side === 1 ? out.left : out.right
  const restX = hand.x
  const restY = hand.y
  // The hand comes over to the cards with the fingers opening, the thumb goes under their near edge and
  // the first two fingers close on top; a small draw back at the wrist, then the arm carries them out
  // beside the pot label and the wrist flicks: the fingers open and the cards go.
  const tossX = getFoldLaneX(anchors, side)
  const tossY = clearPotLabel(Math.min(MAX_REACH_Y - 0.06, anchors.cardsTopY + 0.08), tossX, anchors)
  // Where the pair is pinched: a little in from its corner on this hand's side.
  const gripX = anchors.cardsX + side * 0.045
  const gripY = anchors.cardsRailY - 0.012
  const reach = smooth(t / FOLD_GRIP_AT)
  const cock = smooth((t - FOLD_GRIP_AT) / 0.1) * (1 - smooth((t - 0.32) / 0.1))
  const sweep = smooth((t - 0.29) / 0.26)
  const sweepX = smooth((t - 0.26) / 0.24)
  const back = smooth((t - 0.72) / 0.46)
  const away = reach * (1 - back)
  hand.direct = smooth(t / 0.09)
  hand.air = away
  // Wrist: beside the pair, then out along the lane; an arc over, another home, a pat as it lands.
  hand.x = lerp(lerp(restX, gripX + side * 0.13, reach), tossX, sweepX)
  hand.y = lerp(lerp(restY, gripY - 0.07, reach), tossY, sweep)
  const arc = style === 'toss' ? 0.06 : style === 'snap' ? 0.02 : 0.035
  const landing = Math.sin(clamp01((t - 1.02) / 0.24) * Math.PI) * back
  hand.x = lerp(hand.x, restX, back)
  hand.y = lerp(hand.y, restY, back) + 0.03 * Math.sin(Math.PI * clamp01(t / FOLD_GRIP_AT)) ** 2 - 0.02 * cock
    + Math.sin(sweep * Math.PI) * arc * (1 - back) + 0.03 * Math.sin(Math.PI * back) - 0.008 * landing
  // The rig puts the pinch on the pair until it has them; from there they ride in the fingers.
  hand.touch = smooth((t - 0.04) / (FOLD_GRIP_AT - 0.04)) * (1 - smooth((t - FOLD_GRIP_AT - 0.02) / 0.2))
  hand.touchAt = HandTouch.Pinch
  hand.touchX = gripX
  hand.touchY = gripY
  const release = smooth((t - FOLD_RELEASE_AT + 0.03) / 0.07)
  // The snap: the wrist whips through the release past where it then hangs (follow through).
  const snap = Math.sin(clamp01((t - FOLD_RELEASE_AT + 0.07) / 0.24) * Math.PI)
  hand.card = smooth((t - 0.07) / (FOLD_GRIP_AT - 0.07)) * (1 - release)
  hand.open = 0.36 * Math.sin(Math.PI * clamp01(t / 0.19)) + 0.6 * Math.sin(Math.PI * clamp01((t - FOLD_RELEASE_AT + 0.03) / 0.4))
  hand.fist = lerp(hand.fist, 0.04, away)
  hand.rake *= 1 - away
  hand.flutter *= 1 - away
  hand.pitch = lerp(hand.pitch, REST_PITCH - 0.06, away) + (0.24 * cock + 0.34 * snap) * (1 - back) - 0.03 * landing
  // The fingers point across at the cards to take them, and turn out with the throw.
  hand.yaw = lerp(hand.yaw, lerp(0.72, 0.16, sweep), away)
  hand.roll = lerp(hand.roll, 0.12 - 0.3 * sweep * (style === 'toss' ? 1.3 : 1), away)
  // The other hand steadies the rail while this one works.
  other.y += 0.006 * away
  other.fist += 0.1 * away

  // The two cards: gathered under the fingers, they ride with the hand, then fly off toward the muck.
  const cards = out.cards
  // (From the moment the fingers have them: they do not come to the hand, the hand came to them.)
  const grab = clamp01((t - FOLD_GRIP_AT) / 0.02)
  const flightT = clamp01((t - FOLD_RELEASE_AT) / 0.5)
  cards.toss = grab
  cards.flight = flightT
  if (t >= FOLD_GRIP_AT && flightT < 1) {
    cards.visible = true
    const carryX = lerp(anchors.cardsX, hand.x + side * -0.02, sweepX)
    // Held under the fingertips (as deep as they reach, so the fingers draw over the cards).
    const carryY = lerp(anchors.cardsY, hand.y + 0.15 * K, sweep)
    // Off the fingertips, forward and in toward the muck in the middle, dropping as they go.
    // Let go: they stay where the fingertips released them (the rig flies them to the muck from there).
    cards.x = flightT > 0 ? tossX + side * -0.02 : carryX
    cards.y = flightT > 0 ? tossY + 0.15 * K : carryY
    cards.depth = HAND_DEPTH + 0.11
    cards.scale = 1
    cards.roll = side * -0.15
    cards.yaw = 0
    cards.spread = smooth(t / 0.4) * 0.5
    cards.y = keepCardOffLabel(cards.x, cards.y, 1, false, anchors)
  }
  if (t >= FOLD_RELEASE_AT) cards.released = (t - FOLD_RELEASE_AT) / tempo
}

/**
 * A push is the right hand's; the left stays by the hole cards and presses on them while the
 * chips go in. All in is the exception: both hands drive the stack in (see poseShoveLeft), the
 * left riding above the cards on its way over.
 *
 * How much of a shove a wager is: 0 = a lazy slide of a few chips, 1 = the whole stack driven in
 * with a flat hand.
 */
export function getWagerShove(cue: ThreeActionCue, wagerIntensity: number): number {
  return cue === 'all_in' ? 1 : smooth((wagerIntensity - 0.45) / 0.4) * 0.8
}

/**
 * How much the left hand helps push a wager in (0..1): all in always takes both hands; a bet that
 * puts a big share of the stack in (from WAGER_BOTH_HANDS.from of it, fully by `full`) has the left
 * come over and cup the pile's other side too. A small bet stays the right hand's alone.
 */
export const WAGER_BOTH_HANDS = { from: 0.38, full: 0.46 }
export function getWagerBothHands(cue: ThreeActionCue, share: number | undefined): number {
  if (cue === 'all_in') return 1
  if (cue !== 'call' && cue !== 'bet' && cue !== 'raise') return 0
  return smooth(((share ?? 0) - WAGER_BOTH_HANDS.from) / (WAGER_BOTH_HANDS.full - WAGER_BOTH_HANDS.from))
}

/**
 * Where the pushed pile is along its way from the stack to the betting spot (0..1): the same
 * curve animateWagers draws (a smoothstep over the flight, the leading chips 4% ahead), so the
 * hand follows what is actually on screen. `e` is the gesture clock (s).
 */
export function getPilePush(e: number, travel: number): number {
  return smooth(clamp01(((e - WAGER_DEPART_SECONDS) / travel) * 1.04))
}

/** The hero's own chips are pushed along the felt, never thrown: the room flattens a flicked bet to a slide. */
export function getHeroPushStyle(style: PokerActionMotionProfile['wagerStyle']): PokerActionMotionProfile['wagerStyle'] {
  return style === 'flick' ? 'slide' : style
}

/** A pushing hand sits this far (NDC) right of the pile's middle: the fingers lean in and the thumb side leads. */
const PUSH_SIDE = 0.11 * K
/** The most the fingers swing out (rad past straight up the screen) to reach a stack the wrist cannot get behind. */
export const STACK_REACH_MAX_YAW = 0.62

/**
 * How far the right hand's fingers must turn out to lie on the stack (rad, 0 = straight up the
 * screen): the action tray keeps the wrist left of the stack, so the hand reaches over to it
 * instead of pushing at thin air beside it.
 */
export function getStackReachYaw(wristX: number, anchors: HeroHandsAnchors): number {
  return getReachYaw(anchors.stackX, wristX, anchors.aspect)
}

/** How far the fingers turn out (rad) for their tips to lie on something `targetX` (NDC) right of the wrist. */
export function getReachYaw(targetX: number, wristX: number, aspect: number): number {
  const across = Math.max(0, targetX - wristX) * aspect
  return Math.min(STACK_REACH_MAX_YAW, Math.atan2(across, HAND_SCREEN_REACH * 1.25))
}

/** The fingers are round the chips by here (s): just before the pile leaves the stack (WAGER_DEPART_SECONDS). */
export const WAGER_GRIP_AT = 0.21
/** The fingers let go this long after the pile has come to rest (s). */
export const WAGER_LET_GO = 0.02

/**
 * How much of a wager is taken between thumb and fingers (1: a bet of a column or so) rather than
 * pushed from behind with cupped hands (0: a shove, a big raise).
 */
export function getWagerPinch(shove: number): number {
  return 1 - smooth((shove - 0.2) / 0.35)
}

/**
 * A wager: the wrist goes out to the stack in a low arc with the fingers opening on the way, they close
 * on the chips just before they move, and stay on them all the way to the spot (the rig keeps the
 * fingers on the pile: HandPose.touch; the chips are moved by the room on the very same curve,
 * getPilePush). Once the pile is down the fingers open, the wrist lifts away and the hand comes home.
 */
function poseWager(e: number, input: HeroHandsInput, out: HeroHandsPose) {
  const { anchors, profile, cue } = input
  const travel = getWagerTravelSeconds(profile)
  const arriveAt = WAGER_DEPART_SECONDS + travel
  const letGoAt = arriveAt + WAGER_LET_GO
  // No pile to push (see `pileless`): the fingers slide a short way out from the stack and come home.
  const push = getPilePush(e, travel) * (input.pileless ? 0.22 : 1)
  const both = input.leftAway ? 0 : getWagerBothHands(cue, input.wagerShare)
  // A two-handed push is a flat drive, as all in is.
  const shove = Math.max(getWagerShove(cue, profile.wagerIntensity), 0.8 * both)
  // (One column's worth is picked up off the stack, however big the bet is; more is pushed.)
  const pinch = anchors.pileOn ? (anchors.pileCarried ? 1 : 0) : getWagerPinch(shove)

  const hand = out.right
  const restX = hand.x
  const restY = hand.y
  // (A tall stack is further to reach: nearly the whole wait for the chips goes into it.)
  const reach = smooth(e / (anchors.pileOn && anchors.pileCarried ? 0.24 : 0.2))
  const back = smooth((e - letGoAt - (profile.finish === 1 ? 0.16 : 0.05)) / (profile.finish === 2 ? 0.47 : 0.42))
  const away = reach * (1 - back)
  // Fingers: open on the way out, closed round the chips by WAGER_GRIP_AT, open again to let go.
  const open = Math.sin(Math.PI * clamp01((e - 0.01) / 0.2))
  const grip = smooth((e - 0.07) / (WAGER_GRIP_AT - 0.07))
  const loose = smooth((e - letGoAt) / 0.11)
  const held = grip * (1 - loose)
  const touch = smooth((e - 0.02) / (0.24 - 0.02)) * (1 - smooth((e - letGoAt) / 0.16))

  const pileX = anchors.pileOn ? anchors.pileX : lerp(anchors.stackX, anchors.betX, push)
  const pileY = anchors.pileOn ? anchors.pileY : lerp(anchors.stackY, Math.max(anchors.betY, anchors.stackY + 0.05), push)
  // The pile looks smaller as it goes away; the hand goes out with it.
  const far = anchors.pileOn ? clampRange(anchors.pileFar, 0.9, 1.5) : lerp(1, clampRange(anchors.betScale, 1, 1.4), push)
  // Round the column's middle, or flat against the heap's near right side, half way up it.
  hand.touch = touch
  hand.touchAt = pinch > 0.5 ? HandTouch.Pinch : HandTouch.Tips
  hand.touchX = pileX + (((1 - pinch) * (0.5 + 0.2 * both) * anchors.pileHalfW) - pinch * 0.2 * anchors.pileHalfW) / far
  hand.touchY = pileY + (pinch > 0.5 ? anchors.pileUp : 0.45 * anchors.pileUp) / far
  hand.direct = smooth(e / 0.15)

  // The wrist by itself: behind the pile and a little to its right (the rig does the last centimetres).
  // (Never under the action tray, whose glass hides a hand: the wrist stays left of it and the fingers turn out to the stack.)
  const wristX = Math.min(Math.max(restX, anchors.trayLeftX - HAND_SCREEN_HALF_W * 0.9), pileX + (PUSH_SIDE * (0.55 + 0.25 * (1 - pinch))) / far)
  const wristY = Math.min(MAX_REACH_Y, pileY - STACK_WRIST_BELOW / far)
  hand.x = lerp(restX, wristX, away)
  hand.y = lerp(restY, wristY, away)
  // An arc out, a hair of lift while the pile slides, an arc home; a small pat as the hand lands.
  const outArc = Math.sin(Math.PI * clamp01(e / 0.2)) ** 2
  const homeArc = Math.sin(Math.PI * back)
  const land = Math.sin(clamp01((e - letGoAt - 0.36) / 0.26) * Math.PI) * back
  hand.y += (anchors.pileOn && anchors.pileCarried ? 0.012 : 0.03) * outArc * (1 - 0.4 * shove) + 0.03 * homeArc * (1 - back * 0.5) - 0.008 * land
  // Over the hole-card tray on the way home: above its top edge, not under it.
  const overCards = (1 - smooth((Math.abs(hand.x - anchors.cardsX) - cardColumn(anchors)) / CARDS_CLEAR_FADE)) * smooth(Math.abs(hand.x - restX) / 0.045)
  hand.y = lerp(hand.y, Math.max(hand.y, anchors.cardsTopY), overCards)
  hand.depth = HAND_DEPTH * lerp(1, far, 1 - back)
  hand.air = away
  // The wrist leads: it dips onto the chips, drives low, and flicks up as the fingers let go.
  const flick = Math.sin(clamp01((e - letGoAt + 0.03) / 0.26) * Math.PI)
  hand.pitch = lerp(hand.pitch, REST_PITCH + (pinch > 0.5 ? 0.02 : -0.08), away) + 0.14 * outArc - 0.05 * grip * (1 - push) + 0.2 * flick
  // The fingers aim at the pile from wherever the wrist is.
  const aim = Math.min(0.6, Math.max(-STACK_REACH_MAX_YAW, Math.atan2((hand.x - pileX) * anchors.aspect * far, HAND_SCREEN_REACH * 1.25)))
  hand.yaw = lerp(hand.yaw, aim + 0.1, away)
  hand.roll = lerp(hand.roll, pinch > 0.5 ? 0.1 : 0.2 - 0.3 * both, away)
  hand.fist = lerp(hand.fist, 0, away)
  hand.flutter *= 1 - away
  hand.chip = held * pinch
  hand.rake = held * (1 - pinch)
  hand.open = 0.44 * open + 0.42 * Math.sin(Math.PI * clamp01((e - letGoAt) / 0.4))
  // How it leaves the chips: straight home, one light pat on top of them first, or the fingertips
  // trailing back over the felt.
  if (profile.finish === 1) {
    const pat = Math.sin(Math.PI * clamp01((e - letGoAt - 0.1) / 0.17)) ** 2
    hand.y -= 0.018 * pat
    hand.pitch -= 0.1 * pat
    hand.flutter += 0.25 * pat
  } else if (profile.finish === 2) {
    const trail = Math.sin(Math.PI * clamp01((e - letGoAt - 0.06) / 0.4))
    hand.y -= 0.016 * trail
    hand.pitch -= 0.12 * trail
    hand.roll += 0.08 * trail
  }

  // The left hand stays by the hole cards and takes a little weight through the push. A big bet (and
  // all in) has it come over and push too, as much as the bet is big.
  const brace = Math.sin(clamp01(e / (arriveAt + 0.3)) * Math.PI) * (1 - both)
  out.left.y -= 0.008 * brace
  out.left.x += 0.012 * brace * (1 - shove)
  out.left.fist += (0.14 - 0.08 * shove) * brace
  out.left.pitch -= 0.05 * shove * brace
  if (both > 0.001) poseShoveLeft(e, out.left, { pileX, pileY, far, letGoAt, anchors }, both)
}

const clampRange = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * All in: the left hand comes over too, a beat behind the right (it starts later and goes home later),
 * cups the pile's other side and drives it in with it. It rides above the hole cards on the way (they
 * are set down, face down, for any action), never across their faces.
 */
function poseShoveLeft(
  e: number,
  left: HandPose,
  pile: { pileX: number; pileY: number; far: number; letGoAt: number; anchors: HeroHandsAnchors },
  amount = 1,
) {
  const { anchors, far, letGoAt } = pile
  const join = smooth((e - 0.06) / 0.33)
  const home = smooth((e - letGoAt - 0.1) / 0.46)
  const weight = join * (1 - home) * amount
  const restX = getRestX(-1, anchors)
  // (From where the hand lies now: the rest, with the idle breath on it.)
  const x = lerp(left.x, pile.pileX - (PUSH_SIDE * 1.15) / far, weight)
  const arc = Math.sin(Math.PI * clamp01((e - 0.05) / 0.3)) ** 2 + 0.8 * Math.sin(Math.PI * home)
  let y = lerp(left.y, Math.min(MAX_REACH_Y, pile.pileY - STACK_WRIST_BELOW / far), weight) + 0.03 * arc * amount
  const overCards = (1 - smooth((Math.abs(x - anchors.cardsX) - cardColumn(anchors)) / CARDS_CLEAR_FADE)) * smooth(Math.abs(x - restX) / 0.045)
  y = lerp(y, Math.max(y, anchors.cardsTopY), overCards)
  const land = Math.sin(clamp01((e - letGoAt - 0.4) / 0.3) * Math.PI) * home
  left.x = x
  left.y = y - 0.008 * land
  left.depth = lerp(left.depth, HAND_DEPTH * far, weight)
  left.air = weight
  left.direct = smooth((e - 0.05) / 0.12) * amount
  left.touch = smooth((e - 0.15) / 0.24) * (1 - smooth((e - letGoAt) / 0.18)) * smooth((amount - 0.4) / 0.5)
  left.touchAt = HandTouch.Tips
  left.touchX = pile.pileX - (0.65 * anchors.pileHalfW) / far
  left.touchY = pile.pileY + (0.35 * anchors.pileUp) / far
  left.pitch = lerp(left.pitch, REST_PITCH - 0.08, weight) + 0.12 * arc * amount
  left.yaw = lerp(left.yaw, 0.42, weight)
  left.roll = lerp(left.roll, 0.02, weight)
  left.fist = lerp(left.fist, 0, weight)
  left.rake = lerp(left.rake, smooth((e - 0.16) / 0.18) * (1 - smooth((e - letGoAt) / 0.16)), weight)
  left.open = 0.45 * Math.sin(Math.PI * clamp01((e - 0.06) / 0.26)) * amount
}

/** Pulls `hand` back toward `rest` (the pose before the gesture wrote it): weight 1 keeps the gesture. */
function mixHand(hand: HandPose, rest: HandPose, weight: number) {
  hand.x = lerp(rest.x, hand.x, weight)
  hand.y = lerp(rest.y, hand.y, weight)
  hand.depth = lerp(rest.depth, hand.depth, weight)
  hand.pitch = lerp(rest.pitch, hand.pitch, weight)
  hand.yaw = lerp(rest.yaw, hand.yaw, weight)
  hand.roll = lerp(rest.roll, hand.roll, weight)
  hand.fist = lerp(rest.fist, hand.fist, weight)
  hand.open = lerp(rest.open, hand.open, weight)
  hand.pinch = lerp(rest.pinch, hand.pinch, weight)
  hand.flutter = lerp(rest.flutter, hand.flutter, weight)
  hand.hold = lerp(rest.hold, hand.hold, weight)
  hand.tilt = lerp(rest.tilt, hand.tilt, weight)
  hand.flip = lerp(rest.flip, hand.flip, weight)
  hand.bird = lerp(rest.bird, hand.bird, weight)
  hand.chip = lerp(rest.chip, hand.chip, weight)
  hand.card = lerp(rest.card, hand.card, weight)
  hand.rake = lerp(rest.rake, hand.rake, weight)
  hand.air = lerp(rest.air, hand.air, weight)
  hand.touch *= weight
  hand.direct *= weight
}

/** How far out the raking hands go (times the resting depth): further, and the end of the sleeve came into view. */
const RAKE_REACH = 1.22

function poseWin(w: number, out: HeroHandsPose, anchors: HeroHandsAnchors, style = 0) {
  // First the pot, where it lies: both hands go out to its two ends, close in and sweep it together;
  // the right hooks over the heap and draws it to the foot of the stack, and sees the chips up onto
  // it. The left lets go early and goes home: it never lies across the hero's own cards. The room
  // moves the chips on the very same curves (getHeroRakeGather, getHeroRakePull).
  const pulled = HERO_RAKE.pullFrom + HERO_RAKE.pullSeconds
  const gather = smooth(w / HERO_RAKE.meetAt) * (1 - smooth((w - pulled - 0.4) / 0.4))
  if (gather > 0) {
    const swept = getHeroRakeGather(w)
    const pull = getHeroRakePull(w)
    const pileX = lerp(anchors.rakeMeetX, anchors.rakeHomeX, pull)
    const pileY = lerp(anchors.rakeMeetY, anchors.rakeHomeY, pull)
    const far = lerp(clampRange(anchors.rakeScale, 1, RAKE_REACH), 1, pull)
    const half = lerp(anchors.rakeHalfW, anchors.rakeHeapHalfW, swept) * lerp(1, clampRange(anchors.rakeScale, 1, RAKE_REACH), pull)
    const outArc = Math.sin(Math.PI * clamp01(w / HERO_RAKE.meetAt)) ** 2
    const open = 0.6 * Math.sin(Math.PI * clamp01((w - 0.03) / (HERO_RAKE.meetAt * 1.05)))
    const right = out.right
    // From the pot's right end, over the heap to its far side: the fingertips are behind what they draw in.
    const hook = smooth((w - HERO_RAKE.gatherFrom - 0.08) / 0.34)
    // The heap down, the hand goes on up the side of the stack with the chips and pats them square.
    const tuck = smooth((w - pulled) / 0.2)
    const pat = Math.sin(Math.PI * clamp01((w - pulled - 0.2) / 0.16)) ** 2
    const touchX = lerp(lerp(pileX + half, pileX - 0.1 * half, hook), anchors.topX - 0.02, tuck)
    const touchY = lerp(pileY + lerp(0.02, anchors.rakeUp * lerp(1, clampRange(anchors.rakeScale, 1, 1.6), pull), hook), anchors.topY + 0.01, tuck) - 0.016 * pat
    const rightX = Math.min(Math.max(getRestX(1, anchors), anchors.trayLeftX - HAND_SCREEN_HALF_W * 0.9), touchX + (PUSH_SIDE * 0.55) / far)
    const wristY = touchY - (HAND_SCREEN_REACH * 0.62) / far
    right.direct = smooth(w / 0.12) * gather
    right.air = gather
    right.x = lerp(right.x, rightX, gather)
    right.y = lerp(right.y, wristY, gather) + 0.03 * outArc
    right.depth = lerp(right.depth, HAND_DEPTH * far, gather)
    right.pitch = lerp(right.pitch, REST_PITCH - 0.04 - 0.14 * hook * (1 - tuck), gather) + 0.16 * outArc + 0.08 * tuck * gather
    const aimR = Math.min(0.75, Math.max(-STACK_REACH_MAX_YAW, Math.atan2((right.x - touchX) * anchors.aspect * far, HAND_SCREEN_REACH * 1.25)))
    right.yaw = lerp(right.yaw, aimR + 0.12, gather)
    right.roll = lerp(right.roll, 0.08, gather)
    right.fist = lerp(right.fist, 0, gather)
    right.flutter *= 1 - gather
    right.rake = smooth((w - HERO_RAKE.gatherFrom + 0.12) / 0.2) * (1 - 0.7 * tuck) * gather
    right.open = open
    right.touch = smooth((w - 0.1) / (HERO_RAKE.meetAt - 0.12)) * (1 - smooth((w - pulled - 0.4) / 0.18))
    right.touchAt = HandTouch.Tips
    right.touchX = touchX
    right.touchY = touchY
    // The left, a beat behind: at the pot's left end, in with it, and home.
    const off = smooth((pull - HERO_RAKE.leftOff * 0.4) / HERO_RAKE.leftOff)
    const offAt = smooth((pull - HERO_RAKE.leftOff * 0.4) / (HERO_RAKE.leftOff * 3.4))
    const reachL = smooth((w - 0.04) / HERO_RAKE.meetAt) * (1 - offAt)
    if (reachL > 0) {
      const left = out.left
      const touchLX = pileX - half * 0.95
      left.direct = smooth((w - 0.04) / 0.12) * reachL
      left.air = reachL
      left.x = lerp(left.x, Math.min(touchLX - (PUSH_SIDE * 0.55) / far, anchors.cardsX - 0.1), reachL)
      left.y = lerp(left.y, wristY, reachL) + 0.03 * Math.sin(Math.PI * clamp01((w - 0.04) / HERO_RAKE.meetAt)) ** 2 + 0.02 * Math.sin(Math.PI * offAt)
      left.depth = lerp(left.depth, HAND_DEPTH * far, reachL)
      left.pitch = lerp(left.pitch, REST_PITCH - 0.04, reachL) + 0.14 * outArc + 0.12 * Math.sin(Math.PI * offAt)
      left.yaw = lerp(left.yaw, 0.34, reachL)
      left.roll = lerp(left.roll, 0.08, reachL)
      left.fist = lerp(left.fist, 0, reachL)
      left.rake = lerp(left.rake, smooth((w - HERO_RAKE.gatherFrom + 0.1) / 0.2) * (1 - off), reachL)
      left.open = open + 0.3 * Math.sin(Math.PI * offAt)
      left.touch = smooth((w - 0.14) / (HERO_RAKE.meetAt - 0.12)) * (1 - off)
      left.touchAt = HandTouch.Tips
      left.touchX = touchLX
      left.touchY = pileY + 0.02
    }
  }
  w -= WIN_GATHER_SECONDS - 0.15
  if (w <= 0) return
  if (style === 1) {
    poseWinPump(w, out.right)
    return
  }
  if (style === 2) {
    poseWinPalms(w, out)
    return
  }
  // One controlled "yes": both fists come up a little off the rail, give one firm pull down and in
  // toward the body, hold it a beat and go back down (a row of pumps read as cartoonish, and the
  // owner wants the reactions subtle). The right leads; the left is a beat behind and a little looser.
  const lower = 1 - smooth((w - (WIN_HOLD_SECONDS - WIN_GATHER_SECONDS + 0.05)) / 0.55)
  const raise = smooth(w / 0.75) * lower
  for (let index = 0; index < 2; index += 1) {
    const sign: 1 | -1 = index === 0 ? 1 : -1
    const hand = sign === 1 ? out.right : out.left
    const lead = sign === 1
    const t = w - (lead ? 0 : 0.1)
    const up = smooth(t / 0.3)
    const pull = accent(t, 0.55, 0.14, 0.55)
    const sway = Math.sin(w * 2.2 + (lead ? 0 : 1.3))
    // (Life-size fists stay in the lower part of the view, off the board and the pot.)
    hand.x = lerp(hand.x, (lead ? 0.42 : 0.46) * sign + 0.012 * sway * sign, raise)
    hand.y = lerp(hand.y, (lead ? -0.36 : -0.42) + 0.03 * up - 0.06 * pull, raise)
    hand.pitch = lerp(hand.pitch, 0.78 + 0.22 * pull, raise)
    hand.yaw = lerp(hand.yaw, 0.1 + 0.03 * sway, raise)
    // Turned thumb-up (the pinky side toward the felt) so the curled fingers and the thumb read as a fist.
    hand.roll = lerp(hand.roll, -(lead ? 0.92 : 0.82) - 0.08 * pull, raise)
    // (The lead hand closes first.)
    hand.fist = lerp(hand.fist, (lead ? 0.95 : 0.8) * (0.92 + 0.08 * pull), lead ? smooth(w / 0.55) * lower : raise)
    hand.open = lerp(hand.open, lead ? 0 : 0.1 * (1 - pull), raise)
    hand.depth = HAND_DEPTH + (0.05 + 0.04 * pull) * raise
  }
}

/** Dealing: the right hand cocks and snaps cards off the deck, the left steadies it. */
function poseDeal(deal: HeroDealInput, out: HeroHandsPose, anchors: HeroHandsAnchors, scale = 1) {
  const w = clamp01(deal.weight) * scale
  const right = out.right
  const left = out.left
  right.x = lerp(right.x, anchors.dealRightX - 0.03 * deal.cock + 0.02 * deal.snap, w)
  right.y = lerp(right.y, anchors.dealRightY - 0.05 * deal.cock + 0.07 * deal.snap, w)
  right.pitch = REST_PITCH + w * (0.12 - 0.28 * deal.cock + 0.35 * deal.snap)
  right.yaw = REST_YAW_RIGHT + w * 0.06
  // (A quick deal is one card every 0.085 s: through the springs alone the snaps ran together.)
  right.direct = 0.4 * w
  right.pinch = deal.pinch * w
  right.fist = 0.4 * deal.cock * w
  right.open = 0.9 * deal.snap * w
  left.x = lerp(left.x, anchors.dealLeftX, w)
  left.y = lerp(left.y, anchors.dealLeftY, w)
  left.pitch = lerp(REST_PITCH_LEFT, REST_PITCH + 0.08, w)
  left.yaw = lerp(REST_YAW_LEFT, REST_YAW_RIGHT + 0.04, w)
  left.roll = lerp(REST_ROLL_LEFT, 0.08, w)
  left.fist = lerp(REST_FIST_LEFT, 0.5 * deal.holdLeft, w)
}

function poseFlick(f: number, hand: HandPose, anchors: HeroHandsAnchors) {
  // Thumb-and-finger flick at the launch point just right of centre.
  const reach = smooth(f / 0.2)
  const snap = smooth((f - CHIP_LAUNCH_AT) / 0.07)
  const back = smooth((f - 0.62) / 0.35)
  const hold = reach * (1 - back)
  blendTo(hand, anchors.cardsX + 0.24, -0.5, hold)
  hand.pitch = REST_PITCH + 0.1 * hold
  hand.yaw = REST_YAW_RIGHT + 0.1 * hold
  hand.pinch = hold * (1 - snap)
  hand.open = snap * (1 - back) * 0.9
  hand.fist = 0
}

/** Smoothing for pose channels (per second) when no spring state is given. */
export const HAND_FOLLOW_RATE = 16

const CHANNELS = ['x', 'y', 'depth', 'pitch', 'yaw', 'roll', 'fist', 'open', 'pinch', 'flutter', 'hold', 'tilt', 'show', 'flip', 'bird', 'punch', 'chip', 'card', 'rake', 'air'] as const

/**
 * Settling time (s) per channel of the critically damped spring that carries a
 * drawn pose to its target: position and angles ease in and out (no sudden
 * start), finger shapes close a little quicker, and the hand slides in and out
 * of frame slowest.
 */
const SMOOTH_TIME: Record<(typeof CHANNELS)[number], number> = {
  x: 0.075,
  y: 0.075,
  depth: 0.09,
  pitch: 0.09,
  yaw: 0.09,
  roll: 0.09,
  // Fingers settle a touch behind the hand (quicker read as a snap, a pop between shapes).
  fist: 0.085,
  open: 0.08,
  pinch: 0.085,
  flutter: 0.09,
  hold: 0.085,
  tilt: 0.1,
  show: 0.16,
  // The raised hand turns over a touch behind its rise; the finger comes up a beat behind that
  // (at 0.06 the finger shapes leapt 0.2 in a frame in the room: a visible snap).
  flip: 0.1,
  bird: 0.08,
  punch: 0.07,
  chip: 0.08,
  card: 0.07,
  rake: 0.09,
  air: 0.05,
}

/** Per-channel velocities for followHandPose's spring (one per hand). */
export type HandVelocity = Record<(typeof CHANNELS)[number], number>

export function createHandVelocity(): HandVelocity {
  return { x: 0, y: 0, depth: 0, pitch: 0, yaw: 0, roll: 0, fist: 0, open: 0, pinch: 0, flutter: 0, hold: 0, tilt: 0, show: 0, flip: 0, bird: 0, punch: 0, chip: 0, card: 0, rake: 0, air: 0 }
}

/**
 * Carries the drawn pose to the target. With velocities it is a critically
 * damped spring (smooth start and stop, never overshoots); without, a plain
 * exponential ease. `snap` jumps straight to the target.
 */
export function followHandPose(current: HandPose, target: HandPose, dt: number, snap: boolean, velocity?: HandVelocity) {
  // (Not springs: the rig eases onto what is touched itself, see applyTouch.)
  current.touch = target.touch
  current.touchX = target.touchX
  current.touchY = target.touchY
  current.touchAt = target.touchAt
  if (snap) {
    for (let index = 0; index < CHANNELS.length; index += 1) {
      const channel = CHANNELS[index]!
      current[channel] = target[channel]
      if (velocity) velocity[channel] = 0
    }
    return
  }
  const step = Math.max(0, dt)
  const direct = clamp01(target.direct)
  if (!velocity) {
    const k = 1 - Math.exp(-step * HAND_FOLLOW_RATE)
    for (let index = 0; index < CHANNELS.length; index += 1) {
      const channel = CHANNELS[index]!
      current[channel] += (target[channel] - current[channel]) * k
    }
    return
  }
  for (let index = 0; index < CHANNELS.length; index += 1) {
    const channel = CHANNELS[index]!
    const omega = 2 / SMOOTH_TIME[channel]
    const x = omega * step
    const damp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
    const change = current[channel] - target[channel]
    const temp = (velocity[channel] + omega * change) * step
    const from = current[channel]
    velocity[channel] = (velocity[channel] - omega * temp) * damp
    current[channel] = target[channel] + (change + temp) * damp
    if (direct > 0) {
      current[channel] += (target[channel] - current[channel]) * direct
      // (The spring keeps the speed the hand really has: a gesture cut short carries on, it does not stop dead.)
      if (step > 1e-4) velocity[channel] += ((current[channel] - from) / step - velocity[channel]) * direct
    }
  }
}
