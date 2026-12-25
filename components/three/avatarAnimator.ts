import { getBetLetGoAt, getBetTempo, sampleBetCarry, SHOVE_DEPART_SECONDS, SHOVE_TRAVEL_SECONDS, type BetCarryPlan } from './avatarBetCarry'
import type { PlayerAvatarCelebration, PlayerAvatarIdleTell } from '@/lib/profile'
import { FOLD_RELUCTANT, FOLD_SLAP, FOLD_SLIDE, FOLD_SPIN, getFoldPushHand, getFoldStyleTiming, pickFoldStyle } from './avatarFoldStyles'
import {
  getOpponentTableActionPose,
  getPokerActionMotionProfile,
  getSeatedAvatarActionPose,
  type Vec3,
} from './pokerActionPose'
import type { ThreeActionCue } from './tableViewModel'
import type { DealerPose } from './dealerDeal'
import {
  blendHandShape,
  createAvatarHandsState,
  createHandTarget,
  getHandLab,
  resetHandTarget,
  type AvatarHandsState,
  type HandShapeId,
  type HandTarget,
} from './avatarHands'
import { getLiftedPoint, getHeldPoint, PEEK_PITCH, HOLE_PAIR_HALF_WIDTH, HOLE_CARD_LENGTH, CORNER_PITCH, CORNER_ROLL, TAP_PITCH, PEEK_GRIP_X, CORNER_GRIP_X, TAP_GRIP_X, NEAR_GRIP_Z, HOLD_GRIP_X, HOLD_GRIP_Z, type CardPoint } from './avatarCardHold'
import {
  CHIP_BONK_REACT_SECONDS,
  CHIP_FLICK_GESTURE_SECONDS,
  CHIP_LAUNCH_AT,
  PUNCH_FOLLOW_END,
  PUNCH_GESTURE_SECONDS,
  PUNCH_IMPACT_AT,
  PUNCH_IMPACT_HOLD_END,
  PUNCH_ARM_REACH,
  PUNCH_CHEEK_DROP,
  PUNCH_CHEEK_IN,
  PUNCH_FIST_LENGTH,
  PUNCH_LAND_REACH,
  PUNCH_SHAKE_END,
  PUNCH_SHAKE_START,
  PUNCH_SIT_END,
  PUNCH_SIT_START,
  PUNCH_STAND_END,
  PUNCH_STAND_START,
  PUNCH_TARGET_DAZED_END,
  PUNCH_TARGET_GLARE_START,
  PUNCH_TARGET_IMPACT_SECONDS,
  PUNCH_TARGET_REACT_SECONDS,
  PUNCH_WINDUP_END,
  PUNCH_WINDUP_START,
  getPunchBeatTime,
  getPunchGestureSeconds,
  getPunchWalkProgress,
  PUNCH_WALK_BACK_AT,
  type PunchWalk,
  SHOT_ARRIVE_AT,
  SHOT_DOWN_AT,
  SHOT_MOUTH_AT,
  SHOT_SHUDDER_END,
  SHOT_SLAM_AT,
} from './prankTimeline'
import {
  computeSocialReactions,
  createReactionState,
  nervousDrumRate,
  pickWinnerReaction,
  type AvatarSocialInput,
  type ReactionState,
} from './avatarReactions'
import { chatLaughAmount, chatTalkAmount, chatWeight, listenerNod, speechBeat, yawnAmount, type TableChat } from './tableTalk'
import {
  ALLIN_NERVOUS,
  BIG_BET_FACING,
  BIG_POT_BLINDS,
  CHECK_KNUCKLE,
  FACING_STARE,
  FACING_TANK,
  LOSS_EXHALE,
  BIG_LOSS_STYLES,
  LOSS_STARE,
  WIN_FIST,
  WIN_LEAN,
  WIN_RAKE,
  WIN_SMUG,
  pickEveryday,
  pickReaction,
  potHeat,
  type ReactionFamily,
} from './avatarEventReactions'

/**
 * Procedural performance layer for seated rigged avatars.
 *
 * The GLB idle clip gives subtle full-body life. This layer turns it into a
 * seated poker player: the spine and head are driven by additive rotations,
 * while each hand gets a *target position* in seat space (resting on the
 * rail, peeking at cards, pushing chips, cheering). The renderer reaches
 * those targets with two-bone IK, so gestures land in the right place on
 * any of the rigs. Every channel runs through a critically damped spring so
 * state changes blend instead of popping.
 */

export const ANIMATED_BONES = [
  'Torso',
  'Chest',
  'Neck',
  'Head',
  'ShoulderR',
  'ShoulderL',
  'WristR',
  'WristL',
] as const

export type AnimatedBone = (typeof ANIMATED_BONES)[number]

/** Seat-local reference points (seat root space, -Z faces the table). */
export interface AvatarAnchors {
  railR: Vec3
  railL: Vec3
  /** Where the body turns about, along the seat's z (the chair is pulled in to the table). */
  bodyZ?: number
  cards: Vec3
  chest: Vec3
  chin: Vec3
  shoulderR: Vec3
  shoulderL: Vec3
  /** The player's own chip stack on the felt. */
  stack: Vec3
  /** Where their bets land (the wager anchor). */
  betSpot: Vec3
  /** Felt spot for check taps. */
  tap: Vec3
  /** Centre of the community cards. */
  board: Vec3
  /** Where the player's drink sits on the felt between sips. */
  drinkRest: Vec3
}

export interface AvatarPose {
  bones: Record<AnimatedBone, Vec3>
  /** Seat-local wrist targets for arm IK. */
  handR: Vec3
  handL: Vec3
  fingerCurlR: number
  fingerCurlL: number
  /**
   * Unsmoothed hand-shape targets (owned by the animator state; avatarHands
   * springs every finger toward them, so they are not smoothed twice).
   */
  handShapeR: HandTarget
  handShapeL: HandTarget
  bodyPosition: Vec3
  bodyRotation: Vec3
  /** 0..1 how far the player has lifted their hole cards to peek. */
  cardLift: number
  /** -1..1 a one-hand corner lift of the hole cards (the sign is the side: + the right hand). */
  cardCorner: number
  /** 0..1 the near edge of the hole cards tapped up off the felt. */
  cardTap: number
  /** 0..1 both hands squaring the two hole cards into one neat pile. */
  cardSquare: number
  /** 0..1 both hands holding the pair up off the felt (a pick-up, avatarCardHold.ts HOLD_*). */
  cardHold: number
  /** 0..1 a card protector (a chip) lying on the hole cards. */
  cardGuard: number
  /** 0..1 a hand laid on the hole cards on purpose (a cupped rest, a protecting palm): its fingers may touch the backs. */
  cardTouch: number
  /** 0..1 how far a drink is raised to the mouth (for the prop's tilt). */
  drinkLift: number
  /** 0..1 middle finger extended (the flick-off gesture). */
  middleFinger: number
  /** 0..1 elbows splayed out level with the hands (arms folded on the rail). */
  elbowOut: number
  /** 0..1 elbows raised up and out (hands laced behind the head). */
  elbowUp: number
  /**
   * Hand frames: [weight, yaw, pitch, roll] relative to palm-down with the
   * fingers toward the table. Yaw turns the fingers in toward the body's
   * midline, pitch raises them, roll turns the palm toward the midline. Weight
   * 0 leaves the hand in its natural relaxed frame (see avatarBodyArms).
   */
  frameR: number[]
  frameL: number[]
  /** 0..1 the hand is deliberately taking chips from the personal stack (no stack clearance). */
  stackGrip: number
  /**
   * 0..1 the wrist targets are laid out around the resting head and must be
   * carried along with the live one (head in hands), without raising the elbows.
   */
  headFollow: number
  /** 0..1 the arm hangs from the shoulder: the elbow stays back and in (walking; not smoothed). */
  hangR: number
  hangL: number
  /** 0..1 how far the avatar has stood up from their chair (e.g. throwing a punch). */
  stand: number
  /** Walking (the far-seat punch): the leg cycle phase in radians (not smoothed). */
  strideAngle: number
  /** Walking: how far each thigh swings (radians, 0 when not walking; not smoothed). */
  strideSwing: number
  /** Walking: 0..1 how tightly the body and hands follow the target (a fast walk must not lag). */
  walkLock: number
  /** 0..1 a standing punch: the body may slide after the fist when the arm alone cannot reach. */
  lunge: number
  /** True when the pose was not smoothed (reduced motion, first frame): the arm solve must not smooth either. */
  instant: boolean
}

export interface AvatarAnimatorInput {
  time: number
  delta: number
  reducedMotion: boolean
  acting: boolean
  folded: boolean
  winner: boolean
  loser: boolean
  hasCards: boolean
  cue: ThreeActionCue
  cueElapsedMs: number
  cueActive: boolean
  actionKey: string
  playerId: string
  wagerIntensity: number
  /** Direction toward the acting player, from getAvatarHeadTurn. */
  lookYaw: number
  lookPitch: number
  /** Someone else's recent raise/all-in, 0..1. */
  tableHeat: number
  idleTell: PlayerAvatarIdleTell
  celebration: PlayerAvatarCelebration
  /**
   * A realistic (Rocketbox) body: restrained, weighted reactions and fidgets (the big arm
   * gestures were authored for the cartoon rigs and read as puppetry on real people).
   */
  realistic?: boolean
  anchors: AvatarAnchors
  /** An in-progress drink: seconds since it started. */
  drinkElapsed?: number | null
  /** 0..10 beers deep. */
  drunkLevel?: number
  passedOut?: boolean
  /** A flick-off aimed at another seat: seconds elapsed and the target in seat space. */
  flipOff?: { elapsed: number; target: Vec3 } | null
  /** Seconds since new community cards landed (everyone looks at the board). */
  boardRevealAge?: number
  /** Someone else just won the pot (table reacts). */
  otherWinner?: boolean
  /** The player is really looking at their hole cards right now (server-driven peek). */
  peeking?: boolean
  /** Someone bought them a shot: seconds on the shot timeline (see prankTimeline). */
  shotElapsed?: number | null
  /** 0..1 glass raised to the middle for a group cheers. */
  cheersRaise?: number
  /** A flicked chip bonked them: seconds since impact. */
  bonkElapsed?: number | null
  /** They are flicking a chip at another seat: seconds elapsed and the target (seat space). */
  chipFlick?: { elapsed: number; target: Vec3 } | null
  /** They are standing up and punching another seat: seconds elapsed and the target head (seat space). */
  punch?: { elapsed: number; target: Vec3; walk?: PunchWalk | null; toHero?: boolean } | null
  /** The viewer threw the punch that hit this player. */
  punchedByHero?: boolean
  /** They were punched in the face: seconds since impact. */
  punchedElapsed?: number | null
  /** Direction the punched head snaps (+1 right when hit from left, -1 left when hit from right). */
  punchedSide?: number
  /** Where the puncher's head is (seat space), for the glare back. */
  punchedFrom?: Vec3 | null
  /**
   * The dealer's deal in progress (see dealerDeal.getDealerPose): hand targets,
   * wrist / head offsets and a finger mix for pitching cards. Null / absent
   * when this seat is not physically dealing.
   */
  dealing?: DealerPose | null
  /** Seconds since they blacked out (the head-bonk beat); null when not blacked out. */
  blackoutElapsed?: number | null
  /** Seconds since they came to from a blackout (dazed wobble); null when not dazed. */
  dazedElapsed?: number | null
  /** Hungover: rubs their temples now and then, winces, moves carefully. */
  hungover?: boolean
  /** On the pill trip: stares at their hands in wonder, swaying. */
  tripping?: boolean
  /**
   * Height of the personal chip stack's top above the felt (seat units): the
   * hand takes chips from the top of the stack instead of reaching into it.
   */
  stackHeight?: number
  /** What they wear on the head, for the fix-your-hat / push-up-your-glasses idle. */
  headwear?: 'hat' | 'glasses' | 'none'
  /** What this seat can see of the table's social moment (the hero's action, an all-in, the winner ...); see avatarReactions. */
  social?: AvatarSocialInput
  /**
   * This seat's part in an idle table-talk conversation (see tableTalk.ts), or null. The animator
   * decides whether the seat is free to take part (never while acting, peeking, drinking, flipping
   * someone off, winning, losing, passed out...) and reports it in state.chatOn.
   */
  chat?: TableChat | null
  /** The room can show a glass for an idle sip of water at this seat right now (see state.sipRequest). */
  canSip?: boolean
  /** Hands are busy with something the animator does not own (a smoke break): no random idles start. */
  idleBlocked?: boolean
  /** The room can show chips in this seat's hand for an idle chip trick (see state.chipTrickAt). */
  chipTricks?: boolean
  /**
   * (Players alive round) The hand this seat is in, as the server numbers it (the same string on
   * every client): wins and losses pick their style from it (avatarEventReactions.ts).
   */
  handKey?: string
  /** This turn's key from server values (hand, street, the bet faced): the facing-a-bet style. */
  turnKey?: string
  /** The biggest the pot got this hand, in big blinds (a big pot gets the big win / loss reactions). */
  potBlinds?: number
  /** Seat-space bearing to the room's TV [yaw, pitch (+ down)], or null where it is not on show or behind them. */
  tvBearing?: readonly [number, number] | null
  /** Big idles under way at the other seats right now: how many, and a bit mask of their kinds (avatarIdleCrowd.ts). */
  idleCrowd?: { count: number; kinds: number } | null
  /**
   * Dev review: play this reaction now (avatarReactionFeed.ts, window.__react); `elapsed` pins its
   * clock for stills. Family 'idle' plays big idle kind `style`.
   */
  reaction?: { family: ReactionFamily | 'idle'; style: number; elapsed?: number } | null
}

interface Spring {
  value: number
  velocity: number
}

export interface AvatarAnimatorState {
  seed: number
  random: () => number
  springs: Spring[]
  nextGlanceAt: number
  glanceYaw: number
  glancePitch: number
  nextPeekAt: number
  peekStartedAt: number
  /** Server-driven peek: when it started / ended, and how far in it was when released. */
  livePeekSince: number
  livePeekEndedAt: number
  livePeekReleaseReach: number
  livePeekReleaseLift: number
  winnerSince: number
  loserSince: number
  foldedSince: number
  actingSince: number
  heatSince: number
  lastHeat: number
  /**
   * How they think on their turn: 0 chin rest, 1 chip riffle, 2 lean-in fists; facing a big bet
   * (avatarEventReactions.ts FACING_*): 3 tank, 4 rub the neck, 5 stare the bettor down (chin rest is 0).
   */
  thinkingStyle: number
  /** When the thinking pose stopped (the turn ended or the action began): it eases out from there instead of snapping off. */
  actingEndedAt: number
  /** The thinking pose's weight when it stopped (0: nothing to ease out). */
  thinkingOut: number
  /** (Players alive round) The facing / big-win / big-loss / all-in style picked last (-1: none), never repeated. */
  lastFacing: number
  lastBigWin: number
  lastBigLoss: number
  lastAllIn: number
  /** The big style of the win / loss under way (-1: an everyday one), for the face director. */
  bigWinStyle: number
  bigLossStyle: number
  /** All-in: the style (ALL_IN_*, -1 none), the action it was picked for, and the hold after the shove (eased 0..1). */
  allInStyle: number
  allInKey: string
  allInHold: number
  /** The win / loss under way was released at this time (it eases out instead of snapping off). */
  winnerEndedAt: number
  loserEndedAt: number
  winFade: number
  loseFade: number
  /** Fallback event counter (no server hand key): still a different pick per event. */
  eventCount: number
  /** 1 at rest, 0.35 while acting or in a cue: the stance and posture settle, eased (no step when the turn ends). */
  settleActing: number
  /** How this loss is taken (picked when it lands; a bad beat after a big bet leans to head-in-hands). */
  loserStyle: number
  /** The beat after the winner's celebration: 0 lounge, 1 laugh back, 2 point at the pot, 3 pull-down fist pump. */
  winFlair: number
  /** Realistic winners: which beat follows the rake (see pickRealWinBeat), and the last one, never repeated. */
  realWinBeat: number
  lastRealWinBeat: number
  /** Punch: the target jaw, latched when the drive starts so the fist does not chase the snapping head. */
  punchAim: Vec3
  punchAimLatched: boolean
  nextBigIdleAt: number
  bigIdleStartedAt: number
  /** 0 stretch, 1 hands behind head, 2 knuckle crack, 3 chip spin, 4 chip riffle, 5 hand on the cards, 6 look round the room, 7 fix hat / glasses / scratch head. */
  bigIdleKind: number
  /** Which take on the current big idle (0..3), so the same idle never plays the same way twice running. */
  idleVariant: number
  /** Set when the sip idle starts; the room takes it (and clears it) to play the glass and the drink. */
  sipRequest: boolean
  reactionSince: number
  reactionKind: number
  initialized: boolean
  /**
   * Calm-seat detail throttle: the target pose is rebuilt every other frame
   * (the springs still run every frame) and the skipped frame's time is owed.
   */
  skipTarget: boolean
  owedDelta: number
  handTargetR: HandTarget
  handTargetL: HandTarget
  /** Finger springs (see avatarHands.ts). */
  hands: AvatarHandsState
  /** Breath cycle (0..1), and the slow stance / posture drifts that come and go. */
  breathPhase: number
  /** -1 sat back (folded) .. +1 leaning in (in a hot pot), eased. */
  involve: number
  /** Round 12: the actor direction this player has noticed (they react a beat late, each at their own speed). */
  lookSeenYaw: number
  lookSeenPitch: number
  lookPendingYaw: number
  lookNoticeAt: number
  /** When this seat last got its hole cards (for the small look-and-square on the deal). */
  dealtAt: number
  hadCardsBefore: boolean
  stance: number
  stanceTarget: number
  nextShiftAt: number
  posture: number
  postureTarget: number
  nextPostureAt: number
  /** Small body reactions (laugh, shrug, head shake, sigh, nod) between the big idles. */
  nextMicroAt: number
  microStartedAt: number
  microKind: 0 | 1 | 2 | 3 | 4
  /** Small things done with the hole cards (see 4c): when the next starts, the one under way, which. */
  nextCardFidgetAt: number
  cardFidgetStartedAt: number
  /** (Hands round 3) An idle chip trick: when it started (-inf: none), which (CHIP_TRICK_*), and when the next may start. */
  chipTrickAt: number
  chipTrickKind: number
  nextChipTrickAt: number
  /** Dev / room request to start a chip trick now (its kind), or -1. */
  chipTrickRequest: number
  /** Set by the room once it has picked the trick's column: its top chip (seat space), and how many chips are held. */
  chipTrickGrip: Vec3 | null
  /** 0..1 the left hand is on its way to the ashtray with a cigarette (set by the room): an all-in starts with the right, the left and the weight join in. */
  leftBusy: number
  /** The path of the bet going in, and the action it belongs to (from the room, avatarBetCarry.ts). */
  betCarry: BetCarryPlan | null
  betCarryKey: string
  /** Not looking at whoever is to act this time. */
  lookBusy: boolean
  /** 0..1 how much of this player's own way of sitting shows (0 under an action). */
  ownSeat: number
  chipTrickCount: number
  /** (Hands round 4) The fold style (avatarFoldStyles.ts) of the fold under way or last played, the one before it, the fold it was picked for, and a dev override (-1: none). */
  foldStyle: number
  lastFoldStyle: number
  foldKey: string
  foldStyleForce: number
  cardFidgetKind: number
  /** Which hand this player lifts a corner with (+1 right, -1 left). */
  cardHand: 1 | -1
  /** 0..1 how neatly the hole cards were squared up this hand (they stay put once pushed). */
  cardsSquared: number
  /** How this player keeps their cards between actions (CARD_REST_*), by seed. */
  cardRest: number
  /** Social reaction memory (odds history, when a bad beat began, ...) and this frame's weights. */
  reactions: ReactionState
  /** Output: the seat is taking part in its table-talk conversation right now (the face talks, smiles or laughs with it). */
  chatOn: boolean
  /** 0..1: the player is really looking at their cards (the live peek envelope, minimum hold included). */
  peekTell: number
  /** Output: 0..1 how wide the yawn in the middle of the stretch big idle is (the face yawns with it). */
  yawn: number
  /** Spring stiffness, eased toward its per-situation goal so a gesture never starts with a jolt. */
  omega: number
  /** Reused every frame (no per-frame allocation). */
  smoothed: number[]
  outPose: AvatarPose | null
  targetPose: AvatarPose | null
}

/** Legacy finger curl that already corresponds to the relaxed hand shape. */
const HAND_REST_CURL = 0.15
const BONE_CHANNELS = ANIMATED_BONES.length * 3
/** Channel index of bodyPosition in writeChannels (after bones, hands and fingers). */
const BODY_CHANNEL_START = BONE_CHANNELS + 3 + 3 + 2
const HAND_R_CHANNEL = BONE_CHANNELS
const HAND_L_CHANNEL = BONE_CHANNELS + 3
const CHANNEL_COUNT = BONE_CHANNELS + 3 + 3 + 2 + 3 + 3 + 1 + 1 + 1 + 1 + 1 + 8 + 1 + 1 + 1 + 3 + 3
/** Wind-up, thrust + jab, a readable ~1.4s hold, and a relaxed return. */
export const FLIP_OFF_SECONDS = 3.2
const DRINK_SECONDS = 2.6
/** How long the dazed head-circling lasts after coming to from a blackout. */
export const DAZED_SECONDS = 2.6
/** Winners rake the pot toward themselves before celebrating. */
const WINNER_RAKE_SECONDS = 1.0
/** Seconds into the celebration clock (after the rake) where the point-at-the-pot beat starts (the other flairs start at 2.5). */
const POINT_START_SECONDS = 2.15
/** Seconds into the point beat where the smug lounge takes over again. */
const POINT_LOUNGE_SECONDS = 2.8
const PEEK_DURATION = 2.1
/** Off: avatars only play the card peek when the player (or bot) is really looking. */
const IDLE_FAKE_PEEKS: boolean = false
/** How far the opponent's hole cards tip up on a peek (radians, hinged on the far edge), and how far the hands rise with them. */
// (Round 10: 0.8 stood the cards up like an open book. A real peek lifts the near edge a little,
// about 25 degrees, the hands cupped round it; the eye badge and the head duck carry the tell.)
// (Hands round: the pitch is now about a real hinge on the far edge, so the far edge stays on the
// felt; the old pivot sat mid-card and sank the far edge 0.065 into the table at full lift.)
export const PEEK_CARD_TILT = PEEK_PITCH
/**
 * Where the wrists sit on a two-hand peek, from the point of the near edge each hand lifts (seat
 * units): out to the side, up, and back toward the player, so the fingertips lie over the edge and
 * the thumb under it. Each hand lifts at ±PEEK_GRIP_X (avatarCardHold.ts).
 */
const PEEK_WRIST_OUT = 0.05
const PEEK_WRIST_UP = 0.14
const PEEK_WRIST_BACK = 0.28
/** The near edge point a hand holds (a little in from the very edge, seat units from the centre). */
const CARD_NEAR_GRIP = NEAR_GRIP_Z
/** The peeking hands' pitch (fingers down over the edge), eased up a little as the edge rises. */
const PEEK_FRAME_PITCH = -0.67
/** Card fidgets (section 4c): which, and how long each lasts (s). */
export const CARD_FIDGET_CORNER = 0
export const CARD_FIDGET_TAP = 1
export const CARD_FIDGET_SQUARE = 2
export const CARD_FIDGET_PROTECT = 3
/** (Hands round 2) Both hands pick the pair up off the felt, hold it a moment, and set it down. */
export const CARD_FIDGET_HOLD = 4
export const CARD_FIDGET_SECONDS = [2.4, 1.7, 2.0, 2.8, 3.6] as const
/**
 * How a player keeps their hole cards between actions (hands round 2), fixed per player:
 * both hands on the rail, one hand cupped over the cards, a chip laid on them as a card
 * protector, or the fingertips of one hand resting on the near corner.
 * Dev review: window.__cardRest = kind overrides it for every seat.
 */
export const CARD_REST_RAIL = 0
export const CARD_REST_CUP = 1
export const CARD_REST_PROTECTOR = 2
export const CARD_REST_TOUCH = 3
function pickCardRest(hash: number) {
  const r = ((hash >>> 24) & 0xff) / 255
  return r < 0.18 ? CARD_REST_RAIL : r < 0.52 ? CARD_REST_CUP : r < 0.76 ? CARD_REST_PROTECTOR : CARD_REST_TOUCH
}
/**
 * Hand targets near the cards were tuned on 0.48 wide cards (0.67 long). They are written from
 * the near edge now: `nearZ(dz)` is the old offset `HALF_LEN_048 + dz` measured from the near edge,
 * so a hand that held the near edge still does, whatever the card size. (The room places the pair
 * from its near edge too, avatarCardHold.ts HOLE_CARD_NEAR_EDGE_INSET.)
 */
const HALF_LEN_048 = 0.48 * 88 / 63 / 2
function nearZ(oldZ: number) {
  return oldZ - HALF_LEN_048 + HOLE_CARD_LENGTH / 2
}
const CARDS_048: Vec3 = [0, 0, 0]
function writeCards048(anchors: AvatarAnchors): Vec3 {
  CARDS_048[0] = anchors.cards[0]
  CARDS_048[1] = anchors.cards[1]
  CARDS_048[2] = anchors.cards[2] + nearZ(0)
  return CARDS_048
}
/** The pick-up's wrists, from the point of the pair each hand holds (seat units), and the hands' frame. */
const HOLD_WRIST_OUT = 0.05
const HOLD_WRIST_UP = 0.12
const HOLD_WRIST_BACK = 0.2
const HOLD_FRAME_YAW = 0.22
const HOLD_FRAME_PITCH = -0.85
const HOLD_FRAME_ROLL = 0.45
/** A server-driven peek reads on screen for at least this long, however short the tap. */
export const LIVE_PEEK_MIN_HOLD_SECONDS = 1.8
/**
 * (Hands round 3) Idle chip tricks, done right on one column of the stack (the chips are far
 * bigger than real ones, so nothing that needs them inside the hand reads true): the hand takes
 * the top few chips, lifts them a few centimetres and lets them drop back, bottom chip first,
 * the top one set down with the fingers. A quick cascade, or slow one-at-a-time clicks.
 * Their lengths, and how far the chips are in the hand at `elapsed`: taken from 1.0 s, let go
 * from duration - 1.6 s (getChipTrickCarry, 0 on the stack, 1 in hand).
 */
export const CHIP_TRICK_CASCADE = 0
export const CHIP_TRICK_CLICKS = 1
export const CHIP_TRICK_SECONDS = [6.4, 7.2] as const
/** When the lifting starts, seconds into the trick (the chips are in hand by then). */
export const CHIP_TRICK_HOLD_AT = 1.55
/** How high the hand lifts the held chips (seat units, about 3 to 4 cm). */
export const CHIP_TRICK_LIFT = [0.065, 0.085] as const
// Per kind: cycle length, rise time, first release, gap between releases, fall time (s).
const CHIP_TRICK_RHYTHM = [[1.35, 0.32, 0.58, 0.06, 0.09], [2.1, 0.4, 0.72, 0.19, 0.09]] as const
/**
 * How far one held chip is lifted (0 on its column, 1 at the full lift) `t` seconds after
 * CHIP_TRICK_HOLD_AT. `index` 0 is the top chip, the one under the fingers: it rides with the
 * hand and is set down after the others. The rest fall one by one from the bottom up, under
 * gravity (a quick fall, no float). Continuous through each cycle and back to 0 at its end.
 */
export function getChipTrickLift(kind: number, t: number, index: number, count: number) {
  if (t <= 0) return 0
  const [cycle, rise, release, gap, fall] = CHIP_TRICK_RHYTHM[kind] ?? CHIP_TRICK_RHYTHM[0]
  const p = t % cycle
  const up = smoothStep(p / rise)
  const last = release + Math.max(0, count - 2) * gap + fall
  if (index === 0 || count < 2) return up * (1 - smoothStep((p - last) / Math.max(0.2, cycle - last - 0.08)))
  const drop = clamp01((p - release - (count - 1 - index) * gap) / fall)
  return up * (1 - drop * drop)
}
export function getChipTrickCarry(elapsed: number, duration: number) {
  return smoothStep((elapsed - 1.0) / 0.55) * (1 - smoothStep((elapsed - (duration - 1.6)) / 0.55))
}
/** Big idles (see 7c): how many kinds, and how long each lasts. */
const BIG_IDLE_KINDS = 8
const BIG_IDLE_SECONDS = [2.8, 4.2, 2.8, 2.8, 3.2, 4.5, 3.4, 2.6, 4.6, 2.6, 2.9, 4.6, 4.2, 3.8, 3.2, 6.4, 3.6, 4.4, 4.6, 4.4] as const
/**
 * Life idles (arms round), realistic bodies only: small things real players do between hands.
 * Each player has their own favourites (weights by seed) and never does the same one twice running.
 * All of them stay between the rail and the chin: never over the hole cards, never up at the
 * name plate over the head.
 */
export const IDLE_WATCH = 13
export const IDLE_SIP = 14
export const IDLE_LEAN_BACK = 15
export const IDLE_DRUM = 16
/** (Players alive round) A look up at the TV on the wall (only where it is on and in front of them), and a seated neck-and-shoulder stretch. */
export const IDLE_TV = 18
export const IDLE_STRETCH = 19
// (Arms round: the chin rub, the knuckle press and squaring the stack with both hands are gone.)
export const LIFE_IDLES = [IDLE_WATCH, IDLE_SIP, IDLE_LEAN_BACK, IDLE_DRUM, IDLE_TV, IDLE_STRETCH] as const
/** How often a realistic body's big idle is one of the life idles instead of a chip or card habit. */
const LIFE_IDLE_SHARE = 0.55

/** 0..1, different for every (seed, salt) pair. */
function seedHash(seed: number, salt: number) {
  const x = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453
  return x - Math.floor(x)
}

/** How much this player likes each life idle (0.12 to 1.4): a few favourites, a few they almost never do. */
export function lifeIdleWeight(seed: number, kind: number) {
  const h = seedHash(seed, kind)
  return 0.12 + 1.28 * h * h
}

function pickLifeIdle(state: AvatarAnimatorState, input: AvatarAnimatorInput): number {
  let total = 0
  for (const kind of LIFE_IDLES) total += lifeIdleAllowed(state, input, kind) ? lifeIdleWeight(state.seed, kind) : 0
  if (total <= 0) return -1
  let roll = state.random() * total
  for (const kind of LIFE_IDLES) {
    if (!lifeIdleAllowed(state, input, kind)) continue
    roll -= lifeIdleWeight(state.seed, kind)
    if (roll <= 0) return kind
  }
  return -1
}

function lifeIdleAllowed(state: AvatarAnimatorState, input: AvatarAnimatorInput, kind: number) {
  if (kind === state.bigIdleKind) return false
  // The glass is the room's to show: only where it says a sip can play.
  if (kind === IDLE_SIP) return Boolean(input.canSip)
  if (kind === IDLE_TV) return Boolean(input.tvBearing)
  // (Two seats never play the same life idle at once: avatarIdleCrowd.ts.)
  if (input.idleCrowd && (input.idleCrowd.kinds & (1 << kind)) !== 0) return false
  return true
}
/**
 * The big idles realistic bodies use (Round 10: the chip spin is out, too small to read): chip riffle, hand on the cards, a look round, a
 * jaw scratch (7), restacking chips (8), shifting in the seat (9), a glance at the own cards (10).
 * Kinds 8 to 10 are realistic-only (the cartoon pick stops at BIG_IDLE_KINDS).
 */
const REALISTIC_BIG_IDLES = [4, 5, 6, 6, 9, 9, 10] as const
/** Most the face may pitch down, summed over the spine (radians). */
const MAX_FACE_PITCH = 0.42
/** (Players alive round) At most this many seats play a big idle at the same time (avatarIdleCrowd.ts). */
export const IDLE_CROWD_MAX = 2
/** (Players alive round) A win or loss pose eases out over this long when the hand moves on (s). */
const WIN_LOSS_RELEASE = 0.7
/** The thinking pose eases out under the action over this long when the turn ends (s). */
const THINK_RELEASE = 0.4

export function createAvatarAnimatorState(seedSource: string): AvatarAnimatorState {
  let hash = 2166136261
  for (let index = 0; index < seedSource.length; index += 1) {
    hash ^= seedSource.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  let state = hash >>> 0
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }

  return {
    seed: (hash >>> 0) / 0x100000000,
    random,
    springs: Array.from({ length: CHANNEL_COUNT }, () => ({ value: 0, velocity: 0 })),
    nextGlanceAt: 0,
    glanceYaw: 0,
    glancePitch: 0,
    nextPeekAt: 2 + random() * 6,
    peekStartedAt: Number.NEGATIVE_INFINITY,
    livePeekSince: Number.NEGATIVE_INFINITY,
    livePeekEndedAt: Number.NEGATIVE_INFINITY,
    livePeekReleaseReach: 0,
    livePeekReleaseLift: 0,
    winnerSince: Number.NEGATIVE_INFINITY,
    loserSince: Number.NEGATIVE_INFINITY,
    foldedSince: Number.NEGATIVE_INFINITY,
    actingSince: Number.NEGATIVE_INFINITY,
    heatSince: Number.NEGATIVE_INFINITY,
    lastHeat: 0,
    thinkingStyle: Math.floor(random() * 3) as 0 | 1 | 2,
    actingEndedAt: Number.NEGATIVE_INFINITY,
    thinkingOut: 0,
    lastFacing: -1,
    lastBigWin: -1,
    lastBigLoss: -1,
    lastAllIn: -1,
    bigWinStyle: -1,
    bigLossStyle: -1,
    allInStyle: -1,
    allInKey: '',
    allInHold: 0,
    winnerEndedAt: Number.NEGATIVE_INFINITY,
    loserEndedAt: Number.NEGATIVE_INFINITY,
    winFade: 0,
    loseFade: 0,
    eventCount: 0,
    settleActing: 1,
    loserStyle: 0,
    winFlair: 0,
    realWinBeat: 0,
    lastRealWinBeat: -1,
    punchAim: [0, 0, 0],
    punchAimLatched: false,
    nextBigIdleAt: 8 + random() * 18,
    bigIdleStartedAt: Number.NEGATIVE_INFINITY,
    bigIdleKind: 0,
    idleVariant: 0,
    sipRequest: false,
    reactionSince: Number.NEGATIVE_INFINITY,
    reactionKind: 0,
    initialized: false,
    skipTarget: (hash & 1) === 1,
    owedDelta: 0,
    handTargetR: createHandTarget(),
    handTargetL: createHandTarget(),
    hands: createAvatarHandsState((hash >>> 0) / 0x100000000),
    breathPhase: random(),
    involve: 0,
    lookSeenYaw: 0,
    lookSeenPitch: -0.035,
    lookPendingYaw: 0,
    lookNoticeAt: 0,
    dealtAt: Number.NEGATIVE_INFINITY,
    // True at start: a player who sits down (or a page that loads) mid-hand does not play the deal.
    hadCardsBefore: true,
    stance: 0,
    stanceTarget: 0,
    nextShiftAt: 2 + random() * 5,
    posture: 0,
    postureTarget: 0,
    nextPostureAt: 4 + random() * 8,
    nextMicroAt: 9 + random() * 22,
    microStartedAt: Number.NEGATIVE_INFINITY,
    microKind: 0,
    // (From the hash, not random(): the shared random sequence stays as it was.)
    nextCardFidgetAt: 3 + 7 * (((hash >>> 8) & 0xff) / 255),
    cardFidgetStartedAt: Number.NEGATIVE_INFINITY,
    chipTrickAt: Number.NEGATIVE_INFINITY,
    chipTrickKind: 0,
    chipTrickRequest: -1,
    leftBusy: 0,
    chipTrickGrip: null,
    betCarry: null,
    betCarryKey: '',
    lookBusy: false,
    ownSeat: 1,
    chipTrickCount: 0,
    foldStyle: -1,
    lastFoldStyle: -1,
    foldKey: '',
    foldStyleForce: -1,
    // Each player on their own clock: the first one 14 to 40 s in.
    nextChipTrickAt: 14 + 26 * (((hash >>> 4) & 0xff) / 255),
    cardFidgetKind: -1,
    cardHand: ((hash >>> 16) & 0xff) / 255 < 0.72 ? 1 : -1,
    cardsSquared: 0,
    cardRest: pickCardRest(hash),
    reactions: createReactionState(),
    chatOn: false,
    peekTell: 0,
    yawn: 0,
    omega: 9,
    smoothed: new Array(CHANNEL_COUNT).fill(0),
    outPose: null,
    targetPose: null,
  }
}

/** This player's card rest (the dev override wins). */
export function getCardRest(state: Pick<AvatarAnimatorState, 'cardRest'>) {
  const force = process.env.NODE_ENV !== 'production' ? (globalThis as { __cardRest?: number }).__cardRest : undefined
  return typeof force === 'number' && force >= 0 && force <= 3 ? force : state.cardRest
}

/** The next card fidget: never the same one twice running; corners and taps are the common ones. */
function pickCardFidget(state: AvatarAnimatorState) {
  const r = state.random()
  // A protector player keeps the chip on: no pick-up (that would carry the chip off with the cards).
  const holds = getCardRest(state) !== CARD_REST_PROTECTOR
  let kind = r < 0.28 ? CARD_FIDGET_CORNER : r < 0.5 ? CARD_FIDGET_TAP : r < 0.66 ? CARD_FIDGET_SQUARE : r < 0.78 ? CARD_FIDGET_PROTECT : holds ? CARD_FIDGET_HOLD : CARD_FIDGET_CORNER
  if (kind === state.cardFidgetKind) kind = (kind + 1 + Math.floor(state.random() * 3)) % (holds ? 5 : 4)
  return kind
}

const NEUTRAL_HAND_TARGET = createHandTarget()

function emptyPose(handShapeR: HandTarget = NEUTRAL_HAND_TARGET, handShapeL: HandTarget = NEUTRAL_HAND_TARGET): AvatarPose {
  const bones = {} as Record<AnimatedBone, Vec3>
  for (const bone of ANIMATED_BONES) bones[bone] = [0, 0, 0]
  return {
    bones,
    handR: [0, 0, 0],
    handL: [0, 0, 0],
    fingerCurlR: 0,
    fingerCurlL: 0,
    handShapeR,
    handShapeL,
    bodyPosition: [0, 0, 0],
    bodyRotation: [0, 0, 0],
    cardLift: 0,
    cardCorner: 0,
    cardTap: 0,
    cardSquare: 0,
    cardHold: 0,
    cardGuard: 0,
    cardTouch: 0,
    drinkLift: 0,
    middleFinger: 0,
    elbowOut: 0,
    elbowUp: 0,
    frameR: [0, 0, 0, 0],
    frameL: [0, 0, 0, 0],
    stackGrip: 0,
    headFollow: 0,
    stand: 0,
    hangR: 0,
    hangL: 0,
    strideAngle: 0,
    strideSwing: 0,
    walkLock: 0,
    lunge: 0,
    instant: false,
  }
}

/**
 * Blends a hand frame toward a gesture (`weight` 0 keeps it, 1 replaces it).
 * Angles are weighted by how much of the frame each contributor owns, so a
 * gesture never blends from the meaningless zeros of an unused frame.
 */
export function blendFrame(frame: number[], weight: number, yawIn: number, pitch: number, rollIn: number) {
  const w = weight < 0 ? 0 : weight > 1 ? 1 : weight
  if (w <= 0) return
  const owned = frame[0]! * (1 - w)
  const total = owned + w
  frame[1] = (frame[1]! * owned + yawIn * w) / total
  frame[2] = (frame[2]! * owned + pitch * w) / total
  frame[3] = (frame[3]! * owned + rollIn * w) / total
  frame[0] = total
}

/**
 * Which hand throws the flick-off: the one on the target's side, so the arm
 * extends toward them instead of crossing the body. `target` is seat-local.
 */
export function getFlipOffHand(target: Vec3): 'R' | 'L' {
  return target[0] < -0.2 * Math.abs(target[2]) ? 'L' : 'R'
}

/** Blends one rotation axis of a bone toward `value` (so a gesture can own it). */
function blendAxis(target: Vec3, axis: 0 | 1 | 2, value: number, weight: number) {
  const w = Math.max(0, Math.min(1, weight))
  target[axis] += (value - target[axis]!) * w
}

/** A quick accent: rises over `attack`, then decays over `decay` seconds. */
function pulse(elapsed: number, at: number, attack: number, decay = attack * 2.2) {
  const local = elapsed - at
  if (local < 0) return 0
  if (local < attack) return smoothStep(local / attack)
  return Math.max(0, 1 - smoothStep((local - attack) / decay))
}

function add(target: Vec3, x: number, y: number, z: number, weight = 1) {
  target[0] += x * weight
  target[1] += y * weight
  target[2] += z * weight
}

/** Moves a hand target toward `goal` by `weight` (0 keeps it, 1 replaces it). */
function blendTo(target: Vec3, goal: Vec3, weight: number) {
  const w = Math.max(0, Math.min(1, weight))
  target[0] += (goal[0] - target[0]) * w
  target[1] += (goal[1] - target[1]) * w
  target[2] += (goal[2] - target[2]) * w
}

type Side = 'R' | 'L'

/** Lets the hole cards back down onto the felt (at most `keep` of each lift stays). */
function dropCards(pose: AvatarPose, keep: number) {
  const k = Math.max(0, keep)
  pose.cardLift = Math.min(pose.cardLift, k)
  pose.cardTap = Math.max(-k, Math.min(k, pose.cardTap))
  pose.cardCorner = Math.max(-k, Math.min(k, pose.cardCorner))
  pose.cardSquare = Math.min(pose.cardSquare, k)
  pose.cardHold = Math.min(pose.cardHold, k)
}

/**
 * A point of the hole cards (x, z relative to the pair's centre, on the felt) after a lift, as a
 * seat-space target: anchors.cards sits `CARDS_ANCHOR_UP` over the felt the cards lie on.
 */
const CARDS_ANCHOR_UP = 0.02
const liftedPoint: CardPoint = { x: 0, y: 0, z: 0 }
function cardPoint(anchors: AvatarAnchors, pitch: number, roll: number, x: number, z: number, dx: number, dy: number, dz: number): Vec3 {
  const p = getLiftedPoint({ pitch, roll }, x, z, liftedPoint)
  return offset(anchors.cards, p.x + dx, p.y - CARDS_ANCHOR_UP + dy, p.z + dz)
}

/** Crossfades a hand toward a named shape (see avatarHands). */
function handShape(pose: AvatarPose, side: Side, id: HandShapeId, weight: number) {
  blendHandShape(side === 'R' ? pose.handShapeR : pose.handShapeL, id, weight)
}

/** Blends a hand frame (yaw toward the midline, pitch up, roll palm-in) over the natural one. */
function handFrame(pose: AvatarPose, side: Side, weight: number, yawIn: number, pitch: number, rollIn: number) {
  blendFrame(side === 'R' ? pose.frameR : pose.frameL, weight, yawIn, pitch, rollIn)
}

/**
 * Scratch targets for offset(): a small ring, so building a frame's targets
 * allocates nothing. An offset() result is only ever used within a few lines
 * (never stored on the pose), far fewer than the ring holds.
 */
const OFFSET_RING = Array.from({ length: 64 }, (): Vec3 => [0, 0, 0])
let offsetCursor = 0

function offset(base: Vec3, x: number, y: number, z: number): Vec3 {
  const out = OFFSET_RING[offsetCursor]!
  offsetCursor = (offsetCursor + 1) & 63
  out[0] = base[0] + x
  out[1] = base[1] + y
  out[2] = base[2] + z
  return out
}

/**
 * Folded-arms wrist targets (seat space): arms crossed low and snug against
 * the stomach, right forearm on top of (higher and a touch in front of) the
 * left so they never pass through each other, each hand tucked in by the
 * opposite elbow. The chest anchor is measured in the upright rest pose; the
 * fold also sits back (bodyPosition) so the targets are pulled in to match.
 */
const FOLD_HAND_R = (anchors: AvatarAnchors): Vec3 => offset(anchors.chest, -0.21, -0.2, 0.05)
const FOLD_HAND_L = (anchors: AvatarAnchors): Vec3 => offset(anchors.chest, 0.21, -0.29, 0.1)

/**
 * Wrist target for hands laced behind the head. The chin anchor sits in front
 * of the face, so the target goes up and well back past the skull; the arm IK
 * raises the elbows (pose.elbowUp) so the forearms frame the head instead of
 * crossing the face.
 */
function behindHead(anchors: AvatarAnchors, side: 1 | -1, hat = false): Vec3 {
  // Wrists on the back of the skull, close to the midline so the fingers meet there (below any
  // hat brim: a hat lowers them), not on top of the head and not floating behind it; the
  // renderer carries the target along with the live head as the player leans back.
  return offset(anchors.chin, 0.1 * side, hat ? 0.1 : 0.19, 0.52)
}

/**
 * Hands travelling between the rail and behind the head swing out wide around
 * the shoulders (peaking mid-way) so they never sweep through the face.
 */
function aroundHead(target: Vec3, weight: number, side: 1 | -1) {
  const bulge = 4 * weight * (1 - weight)
  target[0] += 0.3 * side * bulge
  target[2] -= 0.06 * bulge
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value))
}

function smoothStep(value: number) {
  const clamped = clamp01(value)
  return clamped * clamped * (3 - 2 * clamped)
}

/**
 * How far apart clapping hands are (0 = together, 1 = wide) over a beat: they
 * touch, swing open slowly, then come together fast (accelerating into the
 * clap), so each clap lands with a hit instead of a sine-wave wobble.
 */
export function slapClap(phase: number) {
  const p = positiveModulo(phase, 1)
  if (p < 0.12) return 0
  if (p < 0.72) return smoothStep((p - 0.12) / 0.6)
  const q = (p - 0.72) / 0.28
  return 1 - q * q
}

/** Rises over `attack`, holds, then falls over `release` within `duration`. */
function envelope(elapsed: number, duration: number, attack: number, release: number) {
  if (elapsed < 0 || elapsed > duration) return 0
  return Math.min(smoothStep(elapsed / attack), smoothStep((duration - elapsed) / release))
}

/** How far in front of the shoulder a relaxed forearm puts the wrist (seat units). */
const REST_REACH = 0.47
/**
 * Where the resting wrist may sit, measured in from the rail anchor (the
 * outer shoulder of the cushion; its crown is ~0.21 further in). The wrist
 * stays on the player's side of the crown so the hand lies flat over the top
 * of the padding instead of hanging down the inner slope toward the felt.
 */
const REST_WRIST_IN_MIN = 0.08
const REST_WRIST_IN_MAX = 0.17

/**
 * The resting hands everyone spends most of the game in: forearms on the
 * padded rail, wrists just behind its crown, elbows out a little to the
 * sides, palms down and fingers relaxed. Where the wrist lands comes from the
 * measured shoulder (every model's proportions), clamped onto the cushion.
 * Four relaxed styles plus per-player jitter (all by seed, so deterministic)
 * so the table never looks cloned; the hands never overlap.
 */
export function restingHands(anchors: AvatarAnchors, seed: number) {
  const right: Vec3 = [0, 0, 0]
  const left: Vec3 = [0, 0, 0]
  const style = writeRestingHands(anchors, seed, right, left)
  return { right, left, curlR: restCurl.R, curlL: restCurl.L, style }
}

/** The resting curls of the last writeRestingHands call. */
const restCurl = { R: 0.16, L: 0.15 }

function restJitter(seed: number, salt: number) {
  // (Arms round: the old formula added a whole number per salt before taking the fraction, so
  // every salt gave the same value and both hands always shifted the same way.)
  return seedHash(seed, salt + 40) - 0.5
}

/** Per-style/per-player shifts apply after the clamp so they always show. */
function restWristZ(railZ: number, shoulder: Vec3, shift: number) {
  return Math.min(railZ - REST_WRIST_IN_MIN, Math.max(railZ - REST_WRIST_IN_MAX, shoulder[2] - REST_REACH)) - shift
}

/** restingHands without allocating: writes the wrists into `right` / `left`, the curls into restCurl, returns the style. */
/**
 * The wrist of a hand that keeps the cards (hands round 2), seat space. Cup: the forearm on the
 * rail's inner slope, the wrist just behind the near edge, the fingers draped over the backs.
 * Touch: the wrist further back on the rail, only the fingertips on the near corner. Both breathe
 * a few millimetres.
 */
const CARD_REST_GOAL: Vec3 = [0, 0, 0]
/** The wrist over the card backs with the hand lying there: its fingertips just come down onto them. */
const CARD_REST_UP = 0.155
// (Hands round 3, probed: the fingertip bones sat 0 to 2 mm over the card backs, so the finger
// pads sank about a centimetre into the cards. Both rests sit a centimetre higher.)
function getCardRestTarget(anchors: AvatarAnchors, rest: number, side: 1 | -1, time: number, seed: number, motion: number): Vec3 {
  const drift = 0.004 * Math.sin(time * 0.7 + seed * 11) * motion
  if (rest === CARD_REST_CUP) {
    CARD_REST_GOAL[0] = anchors.cards[0] + side * (HOLE_PAIR_HALF_WIDTH * 0.45)
    CARD_REST_GOAL[1] = anchors.cards[1] + CARD_REST_UP + drift
    CARD_REST_GOAL[2] = anchors.cards[2] + HOLE_CARD_LENGTH / 2 + 0.13
  } else {
    CARD_REST_GOAL[0] = anchors.cards[0] + side * (HOLE_PAIR_HALF_WIDTH * 0.95)
    CARD_REST_GOAL[1] = anchors.cards[1] + CARD_REST_UP + drift
    CARD_REST_GOAL[2] = anchors.cards[2] + HOLE_CARD_LENGTH / 2 + 0.17
  }
  return CARD_REST_GOAL
}

function writeRestingHands(anchors: AvatarAnchors, seed: number, right: Vec3, left: Vec3) {
  const style = Math.floor(seed * 4) % 4
  const railZ = (anchors.railR[2] + anchors.railL[2]) / 2
  const railY = (anchors.railR[1] + anchors.railL[1]) / 2 - 0.02
  let rightX: number
  let leftX: number
  let rightFwd = 0
  let leftFwd = 0
  let curlR = 0.16
  let curlL = 0.15
  if (style === 0) {
    // Hands together: fingertips nearly meeting in front of the chest.
    rightX = 0.2
    leftX = -0.205
    curlR = 0.2
    curlL = 0.18
  } else if (style === 1) {
    // Asymmetric: the right hand a little further out on the cushion.
    rightX = 0.34
    leftX = -0.17
    rightFwd = 0.05
    leftFwd = -0.02
    curlR = 0.13
    curlL = 0.2
  } else if (style === 2) {
    // Relaxed apart, each forearm on the cushion.
    rightX = 0.36
    leftX = -0.35
    curlR = 0.12
    curlL = 0.14
  } else {
    // Leaning on the left forearm, right hand out wide.
    rightX = 0.38
    leftX = -0.16
    rightFwd = -0.02
    leftFwd = 0.04
    curlR = 0.17
    curlL = 0.12
  }
  right[0] = rightX + 0.02 * restJitter(seed, 1)
  right[1] = railY
  right[2] = restWristZ(railZ, anchors.shoulderR, rightFwd + 0.04 * restJitter(seed, 2))
  left[0] = leftX + 0.02 * restJitter(seed, 3)
  left[1] = railY
  left[2] = restWristZ(railZ, anchors.shoulderL, leftFwd + 0.04 * restJitter(seed, 4))
  restCurl.R = curlR
  restCurl.L = curlL
  return style
}

function sway(time: number, seed: number) {
  return (
    Math.sin(time * 0.61 + seed * 11) * 0.6 +
    Math.sin(time * 0.37 + seed * 7) * 0.4
  )
}

function positiveModulo(value: number, divisor: number) {
  return ((value % divisor) + divisor) % divisor
}

/** Builds the unsmoothed target pose for this frame. */
/**
 * Server-driven peek envelope. Reaching comes first, then the cards lift;
 * on release the cards go down first, then the hands return to the rail.
 */
function getLivePeekWeights(state: AvatarAnimatorState, input: AvatarAnimatorInput): { reach: number; lift: number } {
  const { time } = input
  // (People round: some look quickly, some take their time over it.)
  const pace = input.realistic ? 1 + 0.6 * seedHash(state.seed, 31) : 1
  // A quick tap on the owner's phone is over in under a second, which an
  // observer barely registers: keep the look on show for a minimum hold.
  const holdingMinimum = Number.isFinite(state.livePeekSince) && time - state.livePeekSince < LIVE_PEEK_MIN_HOLD_SECONDS
  // An action takes the hands: the cards go down for the bet, check or fold (and come back up after if the look goes on).
  const able = (Boolean(input.peeking) || holdingMinimum) && input.hasCards && !input.folded && !input.passedOut && !input.winner && !input.loser && !input.cueActive
  if (able && !Number.isFinite(state.livePeekSince)) {
    state.livePeekSince = time
    state.livePeekEndedAt = Number.NEGATIVE_INFINITY
  }
  if (able) {
    const since = time - state.livePeekSince
    return {
      reach: smoothStep(since / (0.38 * pace)),
      lift: smoothStep((since - 0.3 * pace) / (0.32 * pace)),
    }
  }
  if (Number.isFinite(state.livePeekSince)) {
    const since = time - state.livePeekSince
    state.livePeekReleaseReach = smoothStep(since / (0.38 * pace))
    state.livePeekReleaseLift = smoothStep((since - 0.3 * pace) / (0.32 * pace))
    state.livePeekSince = Number.NEGATIVE_INFINITY
    state.livePeekEndedAt = time
  }
  if (!Number.isFinite(state.livePeekEndedAt) || !input.hasCards) return { reach: 0, lift: 0 }
  const after = time - state.livePeekEndedAt
  const lift = state.livePeekReleaseLift * (1 - smoothStep(after / (0.24 * pace)))
  const reach = state.livePeekReleaseReach * (1 - smoothStep((after - 0.14 * pace) / (0.5 * pace)))
  if (reach <= 0.001) state.livePeekEndedAt = Number.NEGATIVE_INFINITY
  return { reach, lift }
}

/**
 * The rail-slap timeline (0 = hand up, 1 = on the rail): two strikes, each a
 * ~0.2s wind-up and a ~0.12s drop, then the hand stays down.
 */
function railSlap(elapsed: number) {
  const strike = (at: number) => {
    const local = elapsed - at
    if (local < 0 || local > 0.5) return 0
    if (local < 0.14) return smoothStep(local / 0.14)
    if (local < 0.26) return 1
    return 1 - smoothStep((local - 0.26) / 0.24)
  }
  const last = smoothStep((elapsed - 1.1) / 0.14)
  return Math.max(strike(0.5), strike(1.0) * (1 - last), last)
}

/**
 * How a loss is taken, picked when it lands: a bad beat (they had a lot in)
 * leans toward head-in-hands or a slap of the rail; otherwise the player's
 * habit (by seed) with some randomness so the same player varies hand to hand.
 */
function pickLoserStyle(state: AvatarAnimatorState, input: AvatarAnimatorInput): number {
  // (Players alive round) Picked from server values (the player, the hand), so every client sees
  // the same loss. The old random draw is still taken so the seat's random sequence is unchanged.
  void state.random()
  state.eventCount += 1
  const key = reactionEventKey(state, input, 'loss')
  const forced = input.reaction?.family === 'bigloss' ? input.reaction.style : -1
  const big = forced >= 0 || isBigPot(input)
  if (input.realistic && big) {
    let style = forced >= 0 ? forced : pickReaction('bigloss', reactionWho(state, input), key, Math.max(potHeat(input.potBlinds ?? 0), input.wagerIntensity), state.lastBigLoss)
    if (forced < 0 && bigLossToStyle(style) === state.loserStyle) style = (style + 1) % BIG_LOSS_STYLES.length
    state.lastBigLoss = style
    state.bigLossStyle = style
    return bigLossToStyle(style)
  }
  state.bigLossStyle = -1
  if (input.realistic) {
    // Everyday losses: a lean back and a breath out, "ugh", or a toss of the hand.
    const previous = EVERYDAY_LOSSES.indexOf(state.loserStyle as 1 | 2 | 4)
    return EVERYDAY_LOSSES[pickEveryday('loss', reactionWho(state, input), key, EVERYDAY_LOSSES.length, previous)]!
  }
  const roll = reactionHash01(`loss-roll:${input.playerId}:${key}`)
  const badBeat = input.wagerIntensity >= 0.55
  if (badBeat) return roll < 0.55 ? 3 : roll < 0.8 ? 4 : Math.floor(state.seed * 3) % 3
  if (roll < 0.55) return Math.floor(state.seed * 3) % 3
  return roll < 0.7 ? 4 : roll < 0.8 ? 3 : Math.floor(roll * 30) % 3
}

/** Realistic loss styles: 1 lean back and exhale, 2 ugh, 4 toss, 6 stare at the board. */
const EVERYDAY_LOSSES = [1, 2, 4] as const
function bigLossToStyle(style: number) {
  return style === LOSS_STARE ? 6 : 1
}
/** Realistic win beats: 0 nod, 1 small fist, 2 square the chips, 3 lean back, 4 big fist pump, 5 smug nod, 6 the big rake. */
const EVERYDAY_WINS = [0, 1, 2, 3] as const
function bigWinToBeat(style: number) {
  return style === WIN_LEAN ? 3 : style === WIN_FIST ? 4 : style === WIN_SMUG ? 5 : style === WIN_RAKE ? 6 : 4
}

/** All in and waiting for the cards (the hold after the shove plays): not acting, not mid-gesture, the hand not over. */
function allInHoldGoal(state: AvatarAnimatorState, input: AvatarAnimatorInput, reaction: AvatarAnimatorInput['reaction']) {
  if (state.allInStyle < 0) return false
  if (reaction?.family === 'allin') return !input.cueActive
  return Boolean(input.social?.allIn) && input.hasCards && !input.folded && !input.acting && !input.cueActive && !input.winner &&
    !input.loser && !input.passedOut && !input.peeking && input.drinkElapsed == null && !input.punch && input.punchedElapsed == null &&
    input.shotElapsed == null && !input.flipOff && !input.chipFlick && input.blackoutElapsed == null && input.bonkElapsed == null
}

function isBigPot(input: AvatarAnimatorInput) {
  return (input.potBlinds ?? 0) >= BIG_POT_BLINDS
}

/** A key every client shares (the server's hand number), or this seat's own event count where there is none. */
function reactionEventKey(state: AvatarAnimatorState, input: AvatarAnimatorInput, salt: string) {
  return input.handKey ? `${input.handKey}:${salt}` : `local${state.eventCount}:${salt}`
}

/** Who is reacting, for the pickers: the player id and the seat seed (both from the player id, so the same on every client). */
function reactionWho(state: AvatarAnimatorState, input: AvatarAnimatorInput) {
  return `${input.playerId}#${Math.round(state.seed * 1e6)}`
}

function reactionHash01(text: string) {
  let h = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index)
    h = Math.imul(h, 16777619)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

/**
 * Realistic winners (Round 10): the beat after the rake. A huge pot usually gets the one
 * weighted fist pump; otherwise a beat from the player's habit (by seed) or a random one,
 * never the same one this player did last time.
 * (Players alive round: a big pot plays one of the big-win styles, avatarEventReactions.ts; all of
 * it picked from server values, the same on every client.)
 */
/** How long each realistic win beat lasts (nod, small fist, square the chips, lean back, big pump, smug nod, big rake). */
const REAL_WIN_BEAT_SECONDS = [2.0, 1.55, 2.4, 3.0, 1.5, 2.6, 2.8] as const

function pickRealWinBeat(state: AvatarAnimatorState, input: AvatarAnimatorInput): number {
  // (The old random draws are still taken: the seat's random sequence stays where it was.)
  void state.random()
  void state.random()
  state.eventCount += 1
  const key = reactionEventKey(state, input, 'win')
  const forced = input.reaction?.family === 'bigwin' ? input.reaction.style : -1
  let beat: number
  if (forced >= 0 || isBigPot(input)) {
    let style = forced >= 0 ? forced : pickReaction('bigwin', reactionWho(state, input), key, Math.max(potHeat(input.potBlinds ?? 0), input.tableHeat), state.lastBigWin)
    if (forced < 0 && bigWinToBeat(style) === state.lastRealWinBeat) style = (style + 1) % 4
    state.lastBigWin = style
    state.bigWinStyle = style
    beat = bigWinToBeat(style)
  } else {
    state.bigWinStyle = -1
    const previous = EVERYDAY_WINS.indexOf(state.lastRealWinBeat as 0 | 1 | 2 | 3)
    beat = EVERYDAY_WINS[pickEveryday('win', reactionWho(state, input), key, EVERYDAY_WINS.length, previous)]!
    if (input.celebration === 'fist_pump' && beat === 0 && state.lastRealWinBeat !== 1) beat = 1
  }
  state.lastRealWinBeat = beat
  return beat
}

/** Their thinking style for this turn (see AvatarAnimatorState.thinkingStyle): facing a big bet, one of the facing styles. */
function pickThinkingStyle(state: AvatarAnimatorState, input: AvatarAnimatorInput): number {
  void state.random()
  state.eventCount += 1
  const forced = input.reaction?.family === 'facing' ? input.reaction.style : -1
  const facing = input.social?.facingBet ?? 0
  const key = input.turnKey ? `${input.turnKey}:think` : `local${state.eventCount}:think`
  if (forced >= 0 || (input.realistic && facing >= BIG_BET_FACING)) {
    const style = forced >= 0 ? forced : pickReaction('facing', reactionWho(state, input), key, (facing - BIG_BET_FACING) / (1 - BIG_BET_FACING), state.lastFacing)
    state.lastFacing = style
    return facingToThinking(style)
  }
  // Realistic: hands together on the rail. (No chin on the fist, and no chip riffled out of thin air.)
  // (People round, filmed: every turn of every player was the same two fists. Now mostly the hands
  // stay where they were and the player leans in and looks; sometimes a hand goes to the chips or
  // covers the cards, now and then they clasp.)
  if (input.realistic) {
    const roll = reactionHash01(`think:${reactionWho(state, input)}:${key}`)
    return roll < 0.38 ? THINK_STILL : roll < 0.68 ? ((input.stackHeight ?? 0) > 0.02 ? THINK_CHIPS : THINK_STILL) : roll < 0.86 ? THINK_CARDS : 2
  }
  return pickEveryday('think', reactionWho(state, input), key, 3, state.thinkingStyle < 3 ? state.thinkingStyle : -1)
}
/** Everyday thinking poses of the realistic players (2 is the clasped hands). */
const THINK_STILL = 6
const THINK_CHIPS = 7
const THINK_CARDS = 8
function facingToThinking(style: number) {
  return style === FACING_STARE ? 5 : 3
}
/** The facing style (avatarEventReactions FACING_*) of a thinking style, or -1 for the everyday ones (riffle, fists). */
export function thinkingToFacing(thinking: number) {
  return thinking === 3 ? FACING_TANK : thinking === 5 ? FACING_STARE : -1
}

/** The beat after the celebration, leaning on the player's celebration style. */
function pickWinFlair(state: AvatarAnimatorState, input: AvatarAnimatorInput): number {
  const roll = state.random()
  const habit = input.celebration === 'fist_pump' ? 3 : input.celebration === 'slow_clap' ? 2 : input.celebration === 'victory' ? 0 : 1
  // A big pot (they bet big, or the table was heated) favours the big beats:
  // the laugh or the pull-down.
  const bigPot = Math.max(input.wagerIntensity, input.tableHeat) >= 0.55
  if (bigPot && roll < 0.6) return roll < 0.3 ? 1 : 3
  return roll < 0.45 ? habit : Math.floor(roll * 97) % 4
}

/**
 * How far above the usual grab height the top of the personal stack is
 * (the grab height already clears about two chips; a tower is taken from
 * its plinth, not its crown).
 */
function stackLift(input: AvatarAnimatorInput) {
  const height = input.stackHeight ?? 0
  return Math.max(0, Math.min(0.42, height) - 0.07)
}

/** Zeroes a pooled pose in place (its arrays may have been swapped for fresh ones by a pose branch). */
const betChips: Vec3 = [0, 0, 0]
/** How far ahead along the chips' path the hand aims (s): the spring's own delay. */
const BET_HAND_LEAD = 0.1
/** After the chips are let go, how long the bet's gesture still owns the hand. */
const BET_SETTLE_SECONDS = 0.62
const SHOVE_SETTLE_SECONDS = 1

/** Where the wrists are to the pile's back corners in an all-in: out to the side, up off the felt, and behind. */
const SHOVE_HAND_OUT = 0.04
const SHOVE_HAND_UP = 0.12
const SHOVE_HAND_BACK = 0.12
const DEFAULT_PILE = { left: 0.27, right: 0.27, back: 0.13 }

/** The chips' path when the room has not given one (the offline rigs, a bet without chips). */
function defaultBetCarry(state: AvatarAnimatorState, input: AvatarAnimatorInput): BetCarryPlan {
  const { anchors } = input
  const { depart, pace } = getBetTempo(input.playerId)
  const floor = anchors.stack[1] - 0.06
  if (input.cue === 'all_in') {
    state.betCarryKey = input.actionKey
    return state.betCarry = {
      from: [anchors.stack[0], floor, anchors.stack[2]], to: [anchors.betSpot[0], floor, anchors.betSpot[2]],
      floor, height: 0.2, spread: 0.2, size: 1, depart: SHOVE_DEPART_SECONDS, travel: SHOVE_TRAVEL_SECONDS, shove: DEFAULT_PILE,
    }
  }
  state.betCarry = {
    from: [anchors.stack[0] - 0.066, floor + (input.stackHeight ?? 0.1), anchors.stack[2] - 0.034],
    to: [anchors.betSpot[0], floor, anchors.betSpot[2]],
    floor, height: 0.084, spread: 0, size: input.wagerIntensity, depart, travel: 1 * pace,
  }
  state.betCarryKey = input.actionKey
  return state.betCarry
}

const BET_CUES: ReadonlySet<string> = new Set(['call', 'bet', 'raise', 'all_in'])
/** A bet's gesture runs on past the shared action clock until the hand is on its way home. */
function betStillGoing(state: AvatarAnimatorState, input: AvatarAnimatorInput) {
  if (!BET_CUES.has(input.cue) || input.folded || input.winner || input.loser || input.passedOut) return false
  const plan = state.betCarry && state.betCarryKey === input.actionKey ? state.betCarry : null
  return plan !== null && input.cueElapsedMs / 1000 < plan.depart + getBetLetGoAt(plan) + (plan.shove ? SHOVE_SETTLE_SECONDS : BET_SETTLE_SECONDS)
}

function resetPose(pose: AvatarPose, shapeR: HandTarget, shapeL: HandTarget): AvatarPose {
  for (const bone of ANIMATED_BONES) pose.bones[bone].fill(0)
  pose.handR.fill(0)
  pose.handL.fill(0)
  pose.fingerCurlR = 0
  pose.fingerCurlL = 0
  pose.handShapeR = shapeR
  pose.handShapeL = shapeL
  pose.bodyPosition.fill(0)
  pose.bodyRotation.fill(0)
  pose.cardLift = 0
  pose.cardCorner = 0
  pose.cardTap = 0
  pose.cardSquare = 0
  pose.cardHold = 0
  pose.cardGuard = 0
  pose.cardTouch = 0
  pose.drinkLift = 0
  pose.middleFinger = 0
  pose.elbowOut = 0
  pose.elbowUp = 0
  pose.frameR.fill(0)
  pose.frameL.fill(0)
  pose.stackGrip = 0
  pose.headFollow = 0
  pose.stand = 0
  pose.strideAngle = 0
  pose.strideSwing = 0
  pose.walkLock = 0
  pose.lunge = 0
  pose.instant = false
  return pose
}

/**
 * Is this seat free to chat right now? Never while acting, peeking, drinking, flipping someone
 * off, winning, losing or passed out, mid-prank, while the table is hot or reacting to a pot or
 * new board cards, or during one of its own idles (those finish first).
 */
function isFreeToChat(state: AvatarAnimatorState, input: AvatarAnimatorInput) {
  return !input.acting && !input.cueActive && !input.winner && !input.loser && !input.passedOut && !input.peeking &&
    !input.flipOff && !input.chipFlick && !input.punch && input.punchedElapsed == null && !input.dealing && !input.otherWinner && !input.tripping &&
    input.drinkElapsed == null && input.shotElapsed == null && input.bonkElapsed == null &&
    input.blackoutElapsed == null && input.dazedElapsed == null &&
    input.tableHeat < 0.3 && (input.boardRevealAge ?? Number.POSITIVE_INFINITY) > 2.2 &&
    !Number.isFinite(state.peekStartedAt) && !Number.isFinite(state.bigIdleStartedAt) && !Number.isFinite(state.microStartedAt) &&
    !Number.isFinite(state.livePeekSince) && !(input.time - state.livePeekEndedAt < 1) && !(state.allInHold > 0.01)
}

/**
 * Which hand points at the pot in the winner's point beat: the one on the pot's
 * side of the body, so the arm never crosses the chest. A pot dead ahead (the
 * far seat) falls back to a per-player habit, deterministic by seed.
 */
export function winnerPointsLeft(anchors: AvatarAnchors, seed: number): boolean {
  const sideways = anchors.board[0] - (anchors.shoulderR[0] + anchors.shoulderL[0]) * 0.5
  return Math.abs(sideways) < 0.08 ? seed >= 0.5 : sideways < 0
}

/**
 * 0..1 how much the winner is deliberately pointing at the pot right now (the
 * face director uses it to put the eyes on the pot). Zero outside the point
 * beat and in reduced motion (the beat does not play).
 */
/**
 * Realistic bodies: seconds after `winnerSince` when the win rake and the one win beat are
 * both done, so both hands are free again (for the smoke break hook in avatarSmoke.ts).
 */
export function getRealWinHandsFreeAt(state: Pick<AvatarAnimatorState, 'seed' | 'realWinBeat'>): number {
  return 0.3 * state.seed + WINNER_RAKE_SECONDS + (REAL_WIN_BEAT_SECONDS[state.realWinBeat] ?? 2)
}

export function winnerPointFocus(winnerSince: number, winFlair: number, time: number, reducedMotion: boolean): number {
  if (winFlair !== 2 || reducedMotion || !Number.isFinite(winnerSince)) return 0
  const fe = time - winnerSince - WINNER_RAKE_SECONDS - POINT_START_SECONDS
  // Locks on as the arm cocks back, lets go as the lounge takes over.
  return smoothStep((fe + 0.1) / 0.3) * (1 - smoothStep((fe - (POINT_LOUNGE_SECONDS - 0.3)) / 0.4))
}

/**
 * Builds the unsmoothed target pose. Pass `out` to reuse a pooled pose object
 * (the render loop does); without it a fresh pose is returned.
 */
export function computeAvatarTargetPose(
  state: AvatarAnimatorState,
  input: AvatarAnimatorInput,
  out?: AvatarPose
): AvatarPose {
  resetHandTarget(state.handTargetR)
  resetHandTarget(state.handTargetL)
  const pose = out ? resetPose(out, state.handTargetR, state.handTargetL) : emptyPose(state.handTargetR, state.handTargetL)
  const { bones } = pose
  const { time, anchors } = input
  const motion = input.reducedMotion ? 0 : 1
  const seed = state.seed
  // Where the old (0.48) cards' centre was for the same near edge: the hand targets tuned on
  // those cards stay where they were in the seat (see nearZ).
  const cards048 = writeCards048(anchors)

  // Transition bookkeeping.
  // (Players alive round) A win or a loss that ends eases out over WIN_LOSS_RELEASE seconds (the
  // section keeps drawing at a falling weight) instead of dropping its pose in one frame.
  const reaction = input.reaction ?? null
  const winLive = input.winner && Number.isFinite(state.winnerSince) && !(state.winnerEndedAt >= state.winnerSince)
  if (input.winner && !winLive) {
    state.winnerSince = time
    state.winnerEndedAt = Number.NEGATIVE_INFINITY
    state.winFlair = pickWinFlair(state, input)
    state.realWinBeat = pickRealWinBeat(state, input)
  }
  if (!input.winner && Number.isFinite(state.winnerSince) && !(state.winnerEndedAt >= state.winnerSince)) state.winnerEndedAt = time
  state.winFade = input.winner ? 1 : Number.isFinite(state.winnerSince) ? 1 - smoothStep((time - state.winnerEndedAt) / WIN_LOSS_RELEASE) : 0
  if (!input.winner && state.winFade <= 0) state.winnerSince = Number.NEGATIVE_INFINITY
  const loseLive = input.loser && Number.isFinite(state.loserSince) && !(state.loserEndedAt >= state.loserSince)
  if (input.loser && !loseLive) {
    state.loserSince = time
    state.loserEndedAt = Number.NEGATIVE_INFINITY
    state.loserStyle = pickLoserStyle(state, input)
  }
  if (!input.loser && Number.isFinite(state.loserSince) && !(state.loserEndedAt >= state.loserSince)) state.loserEndedAt = time
  state.loseFade = input.loser ? 1 : Number.isFinite(state.loserSince) ? 1 - smoothStep((time - state.loserEndedAt) / WIN_LOSS_RELEASE) : 0
  if (!input.loser && state.loseFade <= 0) state.loserSince = Number.NEGATIVE_INFINITY
  if (input.folded && !Number.isFinite(state.foldedSince)) state.foldedSince = time
  if (!input.folded) state.foldedSince = Number.NEGATIVE_INFINITY
  if (input.acting && !Number.isFinite(state.actingSince)) {
    state.actingSince = time
    state.thinkingStyle = pickThinkingStyle(state, input)
  }
  if (!input.acting) state.actingSince = Number.NEGATIVE_INFINITY
  // Dev review (avatarReactionDebug.ts): a forced reaction holds its style, and `elapsed` pins its clock.
  if (reaction) {
    const pinned = typeof reaction.elapsed === 'number' ? time - reaction.elapsed : Number.NaN
    if (reaction.family === 'bigwin' && input.winner) {
      state.bigWinStyle = reaction.style
      state.realWinBeat = bigWinToBeat(reaction.style)
      if (pinned === pinned) state.winnerSince = pinned - 0.3 * seed
    } else if (reaction.family === 'bigloss' && input.loser) {
      state.bigLossStyle = reaction.style
      state.loserStyle = bigLossToStyle(reaction.style)
      if (pinned === pinned) state.loserSince = pinned - 0.5 * seed
    } else if (reaction.family === 'facing' && input.acting) {
      state.thinkingStyle = facingToThinking(reaction.style)
      if (pinned === pinned) state.actingSince = pinned
    }
  }
  // (Players alive round) All-in: how this player goes all in (avatarEventReactions ALL_IN_*),
  // picked once per hand from the server's hand number (the action key as a fallback), so every
  // client agrees and the style holds through every street of the hand.
  const allInForced = reaction?.family === 'allin' ? reaction.style : -1
  const allInKey = input.handKey || input.actionKey
  if (allInForced >= 0) {
    state.allInStyle = allInForced
    state.allInKey = allInKey
  } else if (((input.cue === 'all_in' && input.cueActive) || input.social?.allIn) && state.allInKey !== allInKey) {
    state.allInKey = allInKey
    state.allInStyle = pickReaction('allin', reactionWho(state, input), allInKey || `local${state.eventCount}`, input.wagerIntensity, state.lastAllIn)
    state.lastAllIn = state.allInStyle
  }
  if (input.tableHeat > state.lastHeat + 0.2) state.heatSince = time
  state.lastHeat = input.tableHeat

  // 1. Seated base: lean into the table, forearms resting on the rail. Each
  // player sits a little differently (deterministic by seed): how far they
  // lean, a slight slouch to one side, a habitual head tilt.
  // (Arms round: the old formula gave the same value for every salt, so lean, slouch and head
  // tilt were all one number. Each habit is now its own.)
  const habit = (salt: number) => seedHash(seed, salt) - 0.5
  // (From across the table the first amounts, two or three degrees, read as seven men in one pose.
  // The head takes back most of a slouch, so nobody stares at the felt or the ceiling.)
  // (People round, filmed: they still sat bolt upright, seven straight backs. Realistic bodies now
  // each have their own seat: well over the rail with a round back, sunk in the chair, or leaning
  // on one elbow with that shoulder low.)
  // It gives way to anything done with purpose (a bet, a punch, the deal): those carry their own body.
  const purpose = input.cueActive || input.punch || input.punchedElapsed != null || input.flipOff || input.dealing || input.passedOut
  state.ownSeat += ((purpose ? 0 : 1) - state.ownSeat) * (state.initialized ? 1 - Math.exp(-Math.min(0.1, Math.max(0, input.delta)) / (purpose ? 0.12 : 0.6)) : 1)
  const own = input.realistic ? state.ownSeat : 0
  const lean = (0.21 + 0.09 * own) * habit(1)
  const slouch = 0.13 * habit(3)
  add(bones.Chest, 0.08 + 0.05 * own + lean, 0.17 * habit(2), 0)
  add(bones.Torso, own * (0.04 - 0.22 * Math.max(0, -habit(1))), 0, slouch)
  if (own > 0) {
    const low = 0.09 * habit(7) + 0.5 * slouch
    add(bones.ShoulderR, 0, 0, (-0.03 - low) * own)
    add(bones.ShoulderL, 0, 0, (0.03 - low) * own)
    pose.bodyPosition[1] -= (0.03 + 0.05 * Math.max(0, -habit(1))) * own
    pose.bodyPosition[2] -= 0.12 * habit(1) * own
  }
  add(bones.Head, 0.04 * habit(4) - 0.6 * lean, -0.1 * habit(2), 0.13 * habit(5) - 0.5 * slouch)
  // Written into the pose's own arrays (no per-frame allocation).
  writeRestingHands(anchors, seed, pose.handR, pose.handL)
  const rest = { curlR: restCurl.R, curlL: restCurl.L }
  // (Hands round 2) Between actions the cards are kept the player's way (CARD_REST_*): a hand
  // cupped over them, fingertips on a corner, a chip on them, or just hands on the rail. Written
  // into the resting spot itself, so every gesture that goes home comes back to the cards.
  const cardRest = getCardRest(state)
  // (Not on the frame the cards arrive: the deal's clock, state.dealtAt, is set further down.)
  const cardRestW = input.hasCards && state.hadCardsBefore && !input.folded && !input.winner && !input.loser && !input.passedOut && !input.dealing
    ? smoothStep((time - state.dealtAt - 1.3) / 0.7)
    : 0
  const cardRestSide = state.cardHand
  const cardRestHand = cardRestSide > 0 ? pose.handR : pose.handL
  if (cardRestW > 0.001 && (cardRest === CARD_REST_CUP || cardRest === CARD_REST_TOUCH)) {
    blendTo(cardRestHand, getCardRestTarget(anchors, cardRest, cardRestSide, time, seed, motion), cardRestW)
  }
  pose.cardGuard = cardRest === CARD_REST_PROTECTOR && input.hasCards && state.hadCardsBefore && !input.folded ? smoothStep((time - state.dealtAt - 1.1) / 0.35) : 0
  // (pose.handL is mutated in place below: keep the resting spot for gestures that return to it.)
  const restLx = pose.handL[0]
  const restLy = pose.handL[1]
  const restLz = pose.handL[2]
  const restRx = pose.handR[0]
  const restRy = pose.handR[1]
  const restRz = pose.handR[2]
  // Relaxed hands: fingers loosely curled, never flat mittens.
  pose.fingerCurlR = rest.curlR
  pose.fingerCurlL = rest.curlL

  // 2. Breathing, weight shifts and posture changes keep every player alive.
  // The breath is a slow inhale and a longer exhale (not a sine), quicker and
  // deeper the more the player is worked up.
  const dt = Math.min(0.1, Math.max(0.0001, input.delta + state.owedDelta))
  state.owedDelta = 0
  const arousal = clamp01(0.1 + 0.6 * input.tableHeat + (input.acting ? 0.25 : 0) + (input.winner ? 0.3 : 0) + (input.loser ? 0.15 : 0))
  state.breathPhase = (state.breathPhase + dt * (0.21 + 0.05 * seed) * (1 + 0.8 * arousal)) % 1
  const inhale = state.breathPhase < 0.4
    ? smoothStep(state.breathPhase / 0.4)
    : 1 - smoothStep((state.breathPhase - 0.4) / 0.6)
  // (The chill room keeps idle life quieter.)
  const idleMotion = motion * (calmMode ? 0.55 : 1)
  const breath = (inhale * 2 - 1) * idleMotion
  const depth = 1 + 0.9 * arousal
  // (Sized for the realistic bodies: on real proportions the cartoon-era amounts read as frozen.)
  add(bones.Chest, 0.03 * breath * depth, 0, 0)
  add(bones.Torso, 0.01 * breath * depth, 0, 0)
  add(bones.ShoulderR, 0, 0, 0.042 * breath * depth)
  add(bones.ShoulderL, 0, 0, -0.042 * breath * depth)
  add(bones.Head, -0.016 * breath * depth, 0, 0)
  add(bones.Neck, -0.006 * breath * depth, 0, 0)
  const shift = sway(time, seed) * idleMotion * 0.5
  add(bones.Torso, 0, 0.02 * shift, 0.015 * shift)
  add(bones.Head, 0, -0.012 * shift, -0.01 * shift)
  pose.handR[1] += 0.008 * breath * depth
  pose.handL[1] += 0.008 * breath * depth
  // Every few seconds the weight goes onto the other hip (a slow lateral roll,
  // the head levelling back against it), and now and then they settle back or
  // lean onto their forearms. Eased over a second or so, never a pop.
  if (time >= state.nextShiftAt) {
    state.stanceTarget = (state.random() * 2 - 1) * 0.9
    state.nextShiftAt = time + 6 + state.random() * 9
  }
  if (time >= state.nextPostureAt) {
    const roll = state.random()
    state.postureTarget = roll < 0.3 ? -0.9 : roll < 0.65 ? 0 : 0.75
    state.nextPostureAt = time + 10 + state.random() * 15
  }
  state.stance += (state.stanceTarget - state.stance) * (1 - Math.exp(-dt / 0.6))
  state.posture += (state.postureTarget - state.posture) * (1 - Math.exp(-dt / 0.9))
  state.settleActing += ((input.acting || input.cueActive ? 0.35 : 1) - state.settleActing) * (1 - Math.exp(-dt / 0.25))
  const settleBody = idleMotion * state.settleActing
  const stance = state.stance * settleBody
  const posture = state.posture * settleBody
  add(bones.Torso, 0, 0.042 * stance, 0.06 * stance)
  add(bones.Chest, 0, 0, -0.028 * stance)
  add(bones.Head, 0, -0.02 * stance, -0.05 * stance)
  add(bones.ShoulderR, 0, 0, -0.03 * stance)
  add(bones.ShoulderL, 0, 0, -0.03 * stance)
  pose.bodyPosition[0] += 0.02 * stance
  const sit = 1 + 0.6 * own
  add(bones.Chest, 0.08 * posture * sit, 0, 0)
  add(bones.Torso, 0.035 * posture * sit, 0, 0)
  add(bones.Head, -0.045 * posture * sit, 0, 0)
  pose.bodyPosition[2] -= 0.025 * posture * sit
  // (Round 11) In a pot they drift in over the rail as the betting heats up; folded, they
  // sit back in the chair. Slow (a couple of seconds) and seat-paced, so the table never
  // moves as one; actions and cues add their own lean on top.
  const involveGoal = input.folded ? -0.7 : input.hasCards ? clamp01(0.25 + 0.9 * input.tableHeat) : 0
  state.involve += (involveGoal - state.involve) * (1 - Math.exp(-dt / (1.6 + 1.2 * seed)))
  const involve = state.involve * idleMotion
  add(bones.Chest, 0.05 * involve, 0, 0)
  add(bones.Torso, 0.025 * involve, 0, 0)
  add(bones.Head, -0.03 * involve, 0, 0)
  pose.bodyPosition[2] -= 0.03 * involve
  // Resting hands are never frozen: a slow, small drift of each wrist on the
  // padding (out of step with each other), like thumbs idly moving.
  const drift = idleMotion * 0.012
  pose.handR[0] += drift * Math.sin(time * 0.43 + seed * 17)
  pose.handR[2] += drift * Math.sin(time * 0.31 + seed * 5)
  pose.handL[0] += drift * Math.sin(time * 0.37 + seed * 13 + 1.7)
  pose.handL[2] += drift * Math.sin(time * 0.29 + seed * 3 + 0.8)

  // Fingers never hold one shape: a slow loosening and tightening, out of
  // step per hand, plus a barely-there head float from incommensurate sines so
  // the idle never reads as a loop. Later poses blend over these values.
  pose.fingerCurlR += motion * (0.045 * Math.sin(time * 0.61 + seed * 11) + 0.02 * Math.sin(time * 1.7 + seed * 3))
  pose.fingerCurlL += motion * (0.045 * Math.sin(time * 0.53 + seed * 7 + 2.1) + 0.02 * Math.sin(time * 1.9 + seed * 5))
  add(bones.Head, 0.01 * Math.sin(time * 0.71 + seed * 9) * motion, 0.013 * Math.sin(time * 0.47 + seed * 4) * motion, 0.011 * Math.sin(time * 0.37 + seed * 2) * motion)

  // 3. Attention: follow the acting player, otherwise glance around the table.
  const someoneElseActing = Math.abs(input.lookYaw) > 0.001 || input.lookPitch > -0.03
  if (time >= state.nextGlanceAt) {
    const roll = state.random()
    if (roll < 0.34) {
      state.glanceYaw = (state.random() - 0.5) * 0.3
      state.glancePitch = 0.22
    } else if (roll < 0.58 && input.hasCards && !input.folded) {
      state.glanceYaw = 0.04
      state.glancePitch = 0.36
    } else {
      state.glanceYaw = (state.random() - 0.5) * 1.2
      state.glancePitch = -0.02 + state.random() * 0.08
    }
    state.nextGlanceAt = time + 1.4 + state.random() * 3
  }
  const followActor = someoneElseActing && !input.acting && !state.lookBusy
  // (Round 12, measured over 30 s of real play: when the action moved, every head turned on the
  // same frame. Now each player notices a beat late, 0.08 to 0.5 s, at their own pace, and some
  // only half turn.)
  if (Math.abs(input.lookYaw - state.lookPendingYaw) > 0.04) {
    state.lookPendingYaw = input.lookYaw
    // (People round: and four times in ten a player is busy with something else and does not look.)
    state.lookBusy = Boolean(input.realistic) && seedHash(seed, Math.floor(time * 3) + 71) < 0.4
    state.lookNoticeAt = time + (input.reducedMotion ? 0 : 0.08 + 0.22 * seed + 0.2 * state.random())
  }
  if (time >= state.lookNoticeAt) {
    state.lookSeenYaw = state.lookPendingYaw
    state.lookSeenPitch = input.lookPitch
  }
  const attention = 0.85 + 0.35 * seed
  const yaw = followActor ? state.lookSeenYaw * 1.2 * attention : state.glanceYaw
  const pitch = followActor ? state.lookSeenPitch : state.glancePitch
  add(bones.Neck, pitch * 0.35 * motion, yaw * 0.35 * motion, 0)
  add(bones.Head, pitch * 0.65 * motion, yaw * 0.65 * motion, yaw * -0.08 * motion)
  add(bones.Chest, 0, yaw * 0.12 * motion, 0)

  const actionPoseOptions = {
    actionKey: input.actionKey,
    playerId: input.playerId,
    wagerIntensity: input.wagerIntensity,
  }

  // 4. Idle card peeks: reach to the cards, lift the corners, look down.
  // Dev review switch: window.__animQuiet = true stops the random idles (peeks,
  // big idles, fidgets, reactions) so a pose can be reviewed on its own.
  const quiet = process.env.NODE_ENV !== 'production' && Boolean((globalThis as { __animQuiet?: boolean }).__animQuiet)
  // Table talk (section 8b): decided up front because a seat in conversation sits out the random
  // idles (and an idle already under way delays the chat).
  state.yawn = 0
  const chat = input.chat ?? null
  const chatOn = chat !== null && motion > 0 && !quiet && isFreeToChat(state, input)
  state.chatOn = chatOn
  // (Players alive round: not while all in and holding the waiting pose, either.)
  const canIdle = !quiet && !chatOn && !input.idleBlocked && !input.acting && !input.cueActive && !input.folded && !input.winner && !input.loser && !input.passedOut && !input.punch && input.punchedElapsed == null &&
    !(state.allInHold > 0.01)
  // (Round 5: the random idle peek is off. A peek pose now always means a real look at the
  // cards, human or bot, so the tell can be trusted. The server gives bots real peeks.)
  if (IDLE_FAKE_PEEKS && canIdle && input.hasCards && time >= state.nextPeekAt && !Number.isFinite(state.peekStartedAt)) {
    state.peekStartedAt = time
  }
  if (Number.isFinite(state.peekStartedAt)) {
    const elapsed = time - state.peekStartedAt
    const peek = canIdle && input.hasCards ? envelope(elapsed, PEEK_DURATION, 0.5, 0.55) * motion : 0
    if (elapsed > PEEK_DURATION || !canIdle) {
      state.peekStartedAt = Number.NEGATIVE_INFINITY
      state.nextPeekAt = time + 6 + state.random() * 8
    }
    const lifted = smoothStep((elapsed - 0.45) / 0.35) * peek
    add(bones.Chest, 0.09, 0.02, 0, peek)
    add(bones.Head, 0.26, 0.03, 0, peek)
    blendTo(pose.handR, offset(cards048, 0.17, 0.09 + 0.08 * lifted, 0.14), peek)
    blendTo(pose.handL, offset(cards048, -0.22, 0.1 + 0.04 * lifted, 0.2), peek * 0.85)
    pose.fingerCurlR += 0.2 * peek
    // Both hands cup the near corners, fingertips tucked under the edge.
    handShape(pose, 'R', 'peek', peek)
    handShape(pose, 'L', 'peek', peek * 0.85)
    handFrame(pose, 'R', peek, 0, -0.14, 0.08)
    handFrame(pose, 'L', peek * 0.85, 0, -0.14, 0.08)
    pose.cardLift = lifted
  }

  // 4b. Receiving the hole cards (Round 12): a beat after they land, the eyes drop to them and the
  // right hand slides over to square them on the felt, then goes back to the rail. Each seat waits
  // its own beat, so the table does not move as one.
  if (input.hasCards && !state.hadCardsBefore) {
    state.dealtAt = time + 0.15 + 0.45 * seed
    state.cardsSquared = 0
  }
  if (!input.hasCards) state.cardsSquared = 0
  state.hadCardsBefore = input.hasCards
  if (canIdle && input.hasCards && time >= state.dealtAt && time - state.dealtAt < 1.6) {
    const k = time - state.dealtAt
    const look = envelope(k, 1.6, 0.3, 0.55) * motion
    const square = envelope(k - 0.15, 1.2, 0.3, 0.4) * motion
    add(bones.Head, 0.2 * look, 0, 0)
    add(bones.Neck, 0.06 * look, 0, 0)
    add(bones.Chest, 0.04 * look, 0, 0)
    blendTo(pose.handR, offset(cards048, 0.1, 0.07, 0.2), square * 0.85)
    handShape(pose, 'R', 'card', square * 0.85)
    handFrame(pose, 'R', square * 0.85, 0, -0.05, 0.1)
  }

  // 4c. (Hands round) Small things done with the hole cards every several seconds, so they are
  // handled like real cards: lift a corner to glance at them, tap the near edge on the felt, square
  // the pair with both hands, rest a hand on them. Never the eye badge (that is only the real peek),
  // and never during a big idle, a reaction, a peek or the deal. The room lifts the cards only as
  // far as the fingertips really are (avatarCardHold.ts), so the cards never float.
  // Dev review: window.__cardFidget = kind (0 corner, 1 tap, 2 square, 3 protect) plays it now.
  const fidgetForce = process.env.NODE_ENV !== 'production' ? (globalThis as { __cardFidget?: number }).__cardFidget : undefined
  const peekBusy = Boolean(input.peeking) || Number.isFinite(state.livePeekSince) || time - state.livePeekEndedAt < 0.8
  const cardsFree = input.hasCards && !input.folded && !peekBusy && time - state.dealtAt > 1.7 &&
    !Number.isFinite(state.bigIdleStartedAt) && !Number.isFinite(state.peekStartedAt) && !Number.isFinite(state.microStartedAt) &&
    !Number.isFinite(state.chipTrickAt)
  if (!Number.isFinite(state.cardFidgetStartedAt) && cardsFree && motion > 0 &&
      ((canIdle && time >= state.nextCardFidgetAt) || (typeof fidgetForce === 'number' && !input.acting && !input.cueActive))) {
    state.cardFidgetStartedAt = time
    state.cardFidgetKind = typeof fidgetForce === 'number' ? fidgetForce : pickCardFidget(state)
  }
  if (Number.isFinite(state.cardFidgetStartedAt)) {
    const e = time - state.cardFidgetStartedAt
    const kind = state.cardFidgetKind
    const duration = CARD_FIDGET_SECONDS[kind] ?? 2
    const on = (canIdle || typeof fidgetForce === 'number') && cardsFree
    const w = on ? envelope(e, duration, 0.42, 0.48) * motion : 0
    if (e > duration || !on) {
      state.cardFidgetStartedAt = Number.NEGATIVE_INFINITY
      state.nextCardFidgetAt = time + ((input.realistic ? 9 : 7) + state.random() * 11) * (calmMode ? 1.6 : 1)
    }
    const side = state.cardHand
    const S: Side = side > 0 ? 'R' : 'L'
    const hand = side > 0 ? pose.handR : pose.handL
    if (w > 0.001) {
      if (kind === CARD_FIDGET_CORNER) {
        // One hand to the near corner, the thumb under it: it comes up a few centimetres, a look
        // down at it, and it goes back down before the hand leaves.
        const lift = smoothStep((e - 0.55) / 0.35) * (1 - smoothStep((e - (duration - 0.8)) / 0.35)) * w
        const look = smoothStep((e - 0.35) / 0.4) * (1 - smoothStep((e - (duration - 0.6)) / 0.4))
        blendTo(hand, cardPoint(anchors, CORNER_PITCH * lift, CORNER_ROLL * side * lift, side * CORNER_GRIP_X, CARD_NEAR_GRIP, side * PEEK_WRIST_OUT, PEEK_WRIST_UP, PEEK_WRIST_BACK), w)
        handShape(pose, S, 'peek', w)
        handShape(pose, S, 'card', lift * 0.6)
        handFrame(pose, S, w, 0.2, PEEK_FRAME_PITCH + 0.06 * lift, 0.1)
        pose.cardCorner = side * lift
        add(bones.Head, 0.24 * look, 0, 0.05 * side * look, w)
        add(bones.Neck, 0.07 * look, 0, 0, w)
        add(bones.Chest, 0.04 * look, 0, 0, w)
      } else if (kind === CARD_FIDGET_TAP) {
        // Fingers on the near edge: lift it a touch and let it fall, twice (squaring by feel).
        const tap = Math.max(pulse(e, 0.5, 0.13, 0.17), pulse(e, 0.95, 0.13, 0.17)) * w
        blendTo(hand, cardPoint(anchors, TAP_PITCH * tap, 0, side * TAP_GRIP_X, CARD_NEAR_GRIP, side * PEEK_WRIST_OUT, PEEK_WRIST_UP, PEEK_WRIST_BACK), w)
        handShape(pose, S, 'peek', w)
        handFrame(pose, S, w, 0.12, PEEK_FRAME_PITCH, 0.05)
        pose.cardTap = side * tap
        add(bones.Head, 0.14, 0, 0, w)
      } else if (kind === CARD_FIDGET_SQUARE) {
        // Both hands come to the long sides of the pair, fingers along the edges, and press the
        // two cards into one neat pile; then they let go and go back to the rail.
        const press = smoothStep((e - 0.55) / 0.3) * (1 - smoothStep((e - (duration - 0.75)) / 0.3)) * w
        // Hands on edge, fingers forward along the long sides, palms in toward the cards.
        // (Hands round 2: the wrists just behind the near corners, so the fingers run along the sides of the real pair.)
        blendTo(pose.handR, cardPoint(anchors, 0, 0, HOLE_PAIR_HALF_WIDTH, 0, 0.08 - 0.045 * press, 0.09, 0.2), w)
        blendTo(pose.handL, cardPoint(anchors, 0, 0, -HOLE_PAIR_HALF_WIDTH, 0, -0.08 + 0.045 * press, 0.09, 0.2), w)
        handShape(pose, 'R', 'flat', w * 0.8)
        handShape(pose, 'L', 'flat', w * 0.8)
        handFrame(pose, 'R', w, 0.12, -0.3, 1.05)
        handFrame(pose, 'L', w, 0.12, -0.3, 1.05)
        // Once pushed together they stay together (until the next deal): the hands let go of a neat pile.
        state.cardsSquared = Math.max(state.cardsSquared, press)
        add(bones.Head, 0.18, 0, 0, w)
        add(bones.Chest, 0.05, 0, 0, w)
      } else if (kind === CARD_FIDGET_HOLD) {
        // (Hands round 2) The pick-up: both hands to the long sides of the pair, thumbs under the
        // near half, fingers over the backs; the pair comes up off the felt toward the chest, near
        // edge up, is held and looked at for a beat with a small rock, and is set back down before
        // the hands let go. The room carries the cards only as far as both hands really are
        // (avatarCardHold.ts followHoldFingers).
        const up = smoothStep((e - 0.5) / 0.55) * (1 - smoothStep((e - (duration - 1.2)) / 0.55))
        const rock = 0.06 * Math.sin((e - 1.05) * 3.1) * smoothStep((e - 1.05) / 0.3) * up * motion
        const h = clamp01(up * w * (1 + rock))
        for (const s of [1, -1] as const) {
          const grip = getHeldPoint(h, s * HOLD_GRIP_X, HOLD_GRIP_Z, liftedPoint)
          // The wrist sits out to the side, a little up and behind the grip; it rises and tips with the pair.
          blendTo(s > 0 ? pose.handR : pose.handL, offset(anchors.cards, grip.x + s * HOLD_WRIST_OUT, grip.y - CARDS_ANCHOR_UP + HOLD_WRIST_UP, grip.z + HOLD_WRIST_BACK), w)
          const S: Side = s > 0 ? 'R' : 'L'
          handShape(pose, S, 'card', w)
          // Fingers steeply down onto the backs while the pair is on the felt (the forearm rides the
          // rail), levelling out as it comes up into the hands.
          handFrame(pose, S, w, HOLD_FRAME_YAW, HOLD_FRAME_PITCH + 0.62 * h, HOLD_FRAME_ROLL)
        }
        pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.35 * w
        pose.fingerCurlL = pose.fingerCurlL * (1 - w) + 0.35 * w
        pose.cardHold = h
        // Elbows in, a look down at the held cards, a small lean over them.
        add(bones.Head, 0.2 + 0.06 * h, 0, 0, w)
        add(bones.Neck, 0.06 * h, 0, 0, w)
        add(bones.Chest, 0.05 + 0.03 * h, 0, 0, w)
      } else {
        // Protecting them: a flat hand laid over the cards, fingers over the far half.
        // (Hands round 2: the wrist just behind the near edge; the hand now covers the whole pair.)
        blendTo(hand, offset(anchors.cards, side * 0.03, CARD_REST_UP, HOLE_CARD_LENGTH / 2 + 0.1), w)
        pose.cardTouch = Math.max(pose.cardTouch, w)
        handShape(pose, S, 'drape', w)
        handFrame(pose, S, w, 0.25, -0.12, 0)
        add(bones.Head, 0.08, 0, 0, w)
      }
    }
  }
  pose.cardSquare = state.cardsSquared

  // 5. Personality tells while idle.
  if (canIdle) {
    const cycle = positiveModulo(time + seed * 8.3, 7.2)
    const window = smoothStep((cycle - 4) / 0.4) * smoothStep((6.9 - cycle) / 0.4) * motion * (Number.isFinite(state.cardFidgetStartedAt) ? 0 : 1)
    // (People round: a realistic player no longer stirs invisible chips on the rail, and drums one time in four.)
    const quietTell = input.realistic && (input.idleTell === 'chip_shuffle' || (input.idleTell === 'table_drum' && Math.floor((time + seed * 8.3) / 7.2) % 4 !== 0))
    if (window > 0.001 && !quietTell) {
      switch (input.idleTell) {
        case 'chip_shuffle': {
          const circle = time * 7 + seed
          blendTo(pose.handR, offset(anchors.railR, -0.08 + Math.cos(circle) * 0.05, 0.03, -0.12 + Math.sin(circle) * 0.04), window)
          add(bones.WristR, 0, 0.3 * Math.sin(circle), 0, window)
          add(bones.Head, 0.12, -0.08, 0, window)
          pose.fingerCurlR += 0.4 * window
          handShape(pose, 'R', 'pinch', window)
          handFrame(pose, 'R', window, 0.1, -0.3, 0.15)
          break
        }
        case 'table_drum': {
          const tap = Math.max(0, Math.sin(time * 16 + seed * 3))
          pose.handR[1] += 0.03 * tap * window
          add(bones.WristR, 0.2 * tap, 0, 0, window)
          pose.handShapeR.drum = Math.max(pose.handShapeR.drum, window)
          add(bones.Head, 0, 0.06 * Math.sin(time * 2), 0, window)
          break
        }
        case 'card_peek':
          state.nextPeekAt = Math.min(state.nextPeekAt, time + 1)
          break
        default:
          break
      }
    }
  }

  // 4d. (Hands round 3) An idle chip trick now and then: the stack hand takes the top few chips
  // of one column and, right there, lifts them and lets them drop back (see CHIP_TRICK_*).
  // Only while the cards rest (no peek, no card fidget, no big idle), never while acting, each
  // player on their own clock. The room moves the chips (DesktopPokerRoom3D.tsx animateChipTricks)
  // and tells the animator where the column's top chip is (state.chipTrickGrip, seat space).
  {
    const request = state.chipTrickRequest
    state.chipTrickRequest = -1
    const trickFree = input.hasCards && !input.folded && !peekBusy && time - state.dealtAt > 2.5 && motion > 0 &&
      Boolean(input.realistic) && Boolean(input.chipTricks) && (input.stackHeight ?? 0) > 0.02 &&
      !Number.isFinite(state.bigIdleStartedAt) && !Number.isFinite(state.peekStartedAt) &&
      !Number.isFinite(state.microStartedAt) && !Number.isFinite(state.cardFidgetStartedAt)
    const forced = request >= 0 && !input.acting && !input.cueActive
    if (!Number.isFinite(state.chipTrickAt) && trickFree && (forced || (canIdle && time >= state.nextChipTrickAt))) {
      state.chipTrickAt = time
      state.chipTrickKind = forced ? request % CHIP_TRICK_SECONDS.length : state.random() < 0.55 ? CHIP_TRICK_CASCADE : CHIP_TRICK_CLICKS
      state.chipTrickGrip = null
      state.chipTrickCount = 0
    }
    if (Number.isFinite(state.chipTrickAt)) {
      const e = time - state.chipTrickAt
      const duration = CHIP_TRICK_SECONDS[state.chipTrickKind] ?? 6
      const on = trickFree && !input.acting && !input.cueActive && !chatOn && !input.idleBlocked && !input.winner && !input.loser && !(state.allInHold > 0.01)
      if (e > duration || !on) {
        state.chipTrickAt = Number.NEGATIVE_INFINITY
        state.nextChipTrickAt = time + (28 + state.random() * 40) * (calmMode ? 1.6 : 1)
      } else {
        const w = envelope(e, duration, 0.6, 0.7) * motion
        const held = getChipTrickCarry(e, duration)
        const s = anchors.stack[0] < anchors.cards[0] ? -1 : 1
        const S: Side = s > 0 ? 'R' : 'L'
        const hand = s > 0 ? pose.handR : pose.handL
        // The wrist sits up and back from the fingertips (probed: a pinch's tip bones are about
        // 0.2 below, 0.17 ahead of and 0.08 inward of the wrist). Probed in the room: tip bones
        // right on the top face put the finger pads a segment into the chip, so they stop 3.5 cm
        // over it, on its near half (the side the hand comes from).
        // Until the room has picked the column: the old guess at the stack's middle.
        const top = state.chipTrickGrip
        const lift = (CHIP_TRICK_LIFT[state.chipTrickKind] ?? 0.07) * held *
          getChipTrickLift(state.chipTrickKind, e - CHIP_TRICK_HOLD_AT, 0, Math.max(2, state.chipTrickCount))
        const goal = top
          // (Arms round: the forearm lies on the rail and the hand works from the wrist, the fingers
          // reaching forward over the column. It used to hang over the chips like a crane.)
          ? offset(top, s * 0.07, 0.125 + 0.35 * lift, 0.29)
          : offset(anchors.stack, -s * 0.03, 0.07 + stackLift(input), -0.03)
        blendTo(hand, goal, w)
        pose.stackGrip = Math.max(pose.stackGrip, w)
        handShape(pose, S, 'pinch', w)
        handFrame(pose, S, w, 0.15, (top ? -0.2 : -0.38) + 2.2 * lift, 0.15)
        if (S === 'R') pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.45 * w
        else pose.fingerCurlL = pose.fingerCurlL * (1 - w) + 0.45 * w
        // A look down at the chips to take them, then the eyes go back up: it is done by feel.
        const look = 1 - smoothStep((e - 1.7) / 0.8) * 0.75
        add(bones.Head, 0.16 * look, s * 0.1 * look, 0, w)
        add(bones.Chest, 0.04, s * 0.02, 0, w)
      }
    }
  }

  // 5b. Small fidgets every few seconds so nobody sits frozen: fingers
  // drumming, a hand shifting on the rail, leaning onto one forearm, a
  // shoulder roll. Which one and when is by seed and time (no state, cheap).
  if (canIdle && !Number.isFinite(state.peekStartedAt) && !Number.isFinite(state.bigIdleStartedAt) && !Number.isFinite(state.cardFidgetStartedAt) && !Number.isFinite(state.chipTrickAt)) {
    const period = (4.2 + seed * 3.4) * (input.realistic ? 1.8 : 1)
    const clock = time + seed * 31
    const phase = positiveModulo(clock, period)
    const kind = Math.floor(positiveModulo(Math.floor(clock / period) * 7 + seed * 13, 4))
    const w = envelope(phase, 1.7, 0.35, 0.55) * idleMotion
    if (w > 0.001) {
      if (kind === 0) {
        // Fingers drumming on the cushion, a ripple from index to pinky.
        pose.handShapeR.drum = Math.max(pose.handShapeR.drum, w)
        pose.handR[1] += 0.004 * Math.sin(time * 12.5 + seed) * w
      } else if (kind === 1) {
        // One hand lifts a touch and resettles a little further out on the
        // cushion (outward, so it never lands on the other hand).
        add(pose.handL, -0.03, 0.025, -0.03, w)
        pose.fingerCurlL += 0.15 * w
      } else if (kind === 2) {
        // Weight onto one forearm: the torso rolls and shifts over it.
        const lean = habit(6) > 0 ? 1 : -1
        add(bones.Torso, 0, 0.04 * lean, 0.06 * lean, w)
        add(bones.Head, 0, -0.04 * lean, -0.05 * lean, w)
        pose.bodyPosition[0] += 0.02 * lean * w
      } else {
        // Shoulder roll and a small neck stretch.
        const roll = Math.sin(phase * 3.4)
        const rollAmp = input.realistic ? 0.035 : 0.07
        add(bones.ShoulderR, 0, 0, rollAmp * roll, w)
        add(bones.ShoulderL, 0, 0, -rollAmp * roll, w)
        add(bones.Head, -0.04, 0, 0.1 * Math.sin(phase * 1.8), w)
      }
    }
  }

  // 5c. Small body reactions between the big idles: a laugh, a shrug, a head
  // shake, a sigh, a nod. Body language only (faces are the face rig's job).
  if (canIdle && !Number.isFinite(state.peekStartedAt) && !Number.isFinite(state.bigIdleStartedAt) &&
      !Number.isFinite(state.microStartedAt) && !Number.isFinite(state.cardFidgetStartedAt) && time >= state.nextMicroAt) {
    state.microStartedAt = time
    state.microKind = Math.floor(state.random() * 5) as 0 | 1 | 2 | 3 | 4
    // Realistic bodies: no belly laugh or big shrug out of nowhere; a sigh, a nod or a small head shake.
    if (input.realistic && state.microKind < 2) state.microKind = state.microKind === 0 ? 4 : 3
  }
  if (Number.isFinite(state.microStartedAt)) {
    const elapsed = time - state.microStartedAt
    const durations = [2.0, 1.7, 1.5, 2.4, 1.3] as const
    const duration = durations[state.microKind]
    const w = canIdle ? envelope(elapsed, duration, 0.28, 0.5) * motion : 0
    if (elapsed > duration || !canIdle) {
      state.microStartedAt = Number.NEGATIVE_INFINITY
      state.nextMicroAt = time + (input.realistic ? 22 + state.random() * 34 : 14 + state.random() * 26) * (calmMode ? 1.6 : 1)
    }
    if (w > 0.001) {
      switch (state.microKind) {
        case 0: { // laugh: lean back, head thrown back, chest heaving, shoulders bouncing, a hand to the belly
          // The laugh fades as it goes (a burst, then chuckles), so the bounce decays too.
          const bounce = (Math.sin(elapsed * 15) * 0.5 + 0.5) * (1 - 0.45 * smoothStep((elapsed - 0.6) / 1.1))
          add(bones.Head, -0.4, 0.06 * Math.sin(elapsed * 6), 0.12 * Math.sin(elapsed * 4.2), w)
          add(bones.Chest, -0.2 + 0.09 * bounce, 0, 0, w)
          add(bones.Torso, -0.05, 0, 0, w)
          add(bones.Neck, 0.05 * bounce, 0, 0, w)
          add(bones.ShoulderR, 0, 0, 0.24 * bounce, w)
          add(bones.ShoulderL, 0, 0, -0.24 * bounce, w)
          // One hand comes off the rail to the belly; the other bounces on the cushion.
          const belly = seed > 0.5
          blendTo(belly ? pose.handL : pose.handR, offset(anchors.chest, belly ? -0.08 : 0.08, -0.3, 0.05), w * 0.9)
          handShape(pose, belly ? 'L' : 'R', 'loose', w * 0.8)
          handFrame(pose, belly ? 'L' : 'R', w * 0.9, 0.9, 0.2, 0.4)
          ;(belly ? pose.handR : pose.handL)[1] += 0.04 * bounce * w
          pose.bodyPosition[1] += 0.025 * bounce * w
          pose.bodyPosition[2] += 0.07 * w
          break
        }
        case 1: { // shrug: shoulders up round the ears, forearms and open palm-up hands lifted off the rail
          const rise = smoothStep(elapsed / 0.3) * (1 - smoothStep((elapsed - 1.1) / 0.4))
          add(bones.ShoulderR, 0, 0, 0.38, w * rise)
          add(bones.ShoulderL, 0, 0, -0.38, w * rise)
          add(bones.Head, 0.03, 0.06, 0.18, w)
          add(bones.Neck, 0, 0, 0.05, w * rise)
          add(bones.Chest, -0.06, 0, 0, w * rise)
          add(pose.handR, 0.12, 0.23, 0.08, w * rise)
          add(pose.handL, -0.12, 0.23, 0.08, w * rise)
          pose.bodyPosition[2] += 0.04 * w * rise
          handShape(pose, 'R', 'open', w * 0.9)
          handShape(pose, 'L', 'open', w * 0.9)
          pose.handShapeR.spread = Math.max(pose.handShapeR.spread, 0.25 * w)
          pose.handShapeL.spread = Math.max(pose.handShapeL.spread, 0.25 * w)
          handFrame(pose, 'R', w, -0.1, 0.5, 2.3)
          handFrame(pose, 'L', w, -0.1, 0.5, 2.3)
          break
        }
        case 2: { // head shake: a small no, decaying
          const decay = Math.exp(-elapsed * 1.5)
          const shakeAmp = input.realistic ? 0.12 : 0.3
          add(bones.Head, 0.02, shakeAmp * Math.sin(elapsed * 9) * decay, 0.03 * Math.sin(elapsed * 9 + 1), w)
          add(bones.Neck, 0, 0.06 * Math.sin(elapsed * 11 - 0.4) * decay, 0, w)
          add(bones.Chest, 0, 0.03 * Math.sin(elapsed * 11 - 0.9) * decay, 0, w)
          break
        }
        case 3: { // sigh: a long breath in, shoulders up, then out and slump
          const inn = envelope(elapsed, 1.0, 0.5, 0.4)
          const out = smoothStep((elapsed - 1.0) / 0.7)
          add(bones.Chest, -0.07 * inn + 0.05 * out, 0, 0, w)
          add(bones.ShoulderR, 0, 0, 0.1 * inn - 0.07 * out, w)
          add(bones.ShoulderL, 0, 0, -0.1 * inn + 0.07 * out, w)
          add(bones.Head, -0.04 * inn + 0.05 * out, 0, 0, w)
          pose.bodyPosition[1] -= 0.012 * out * w
          break
        }
        default: { // nod, twice
          const nod = Math.max(0, Math.sin(clamp01(elapsed / 1.0) * Math.PI * 2))
          add(bones.Head, (input.realistic ? 0.08 : 0.15) * nod, 0, 0, w)
          add(bones.Neck, 0.05 * nod, 0, 0, w)
          add(bones.Chest, 0.02 * nod, 0, 0, w)
          break
        }
      }
    }
  }

  // 6. Thinking while it's their turn: chin rest, chip riffle, or a lean-in stare.
  // (Players alive round) Facing a big bet, one of the facing styles (avatarEventReactions.ts):
  // tank, chin rest, a rub of the neck, or a stare at the bettor. When the turn ends the pose eases
  // out under the action (THINK_RELEASE) instead of snapping off.
  let think = 0
  if (input.acting && !input.cueActive) {
    // (Realistic: a beat before anything moves, then without hurry.)
    think = smoothStep(input.realistic ? (time - state.actingSince - 0.12 - 0.2 * seed) / 0.75 : (time - state.actingSince) / 0.55)
    state.thinkingOut = think
    state.actingEndedAt = Number.NaN
  } else if (state.thinkingOut > 0) {
    // The turn ended, or the action (call, fold, bet) began: the pose eases out under it.
    if (!(state.actingEndedAt <= time)) state.actingEndedAt = time
    think = state.thinkingOut * (1 - smoothStep((time - state.actingEndedAt) / THINK_RELEASE))
    if (think <= 0.001) {
      think = 0
      state.thinkingOut = 0
    }
  }
  if (think > 0) {
    const tap = input.realistic ? 0 : Math.max(0, Math.sin(time * 9 + seed * 5)) * motion
    switch (state.thinkingStyle) {
      case 0:
        add(bones.Chest, 0.12, -0.05, 0, think)
        add(bones.Head, 0.05, -0.06, 0.12, think)
        // Chin resting on a loose fist.
        // (Realistic heads: the fist sits under the chin, in front of it, not inside the jaw.)
        blendTo(pose.handR, offset(anchors.chin, 0.02, -0.06 - 0.015 * tap, input.realistic ? -0.14 : -0.04), think)
        pose.fingerCurlR = pose.fingerCurlR * (1 - think) + 0.85 * think
        handShape(pose, 'R', 'loose', think)
        // Fingers curl toward the face, the knuckles under the chin.
        handFrame(pose, 'R', think, 0.55, 1.0, 1.25)
        break
      case 1: {
        const riffle = Math.sin(time * 11 + seed * 3) * motion
        add(bones.Chest, 0.1, 0.05, 0, think)
        add(bones.Head, 0.16, 0.04, 0, think)
        blendTo(pose.handR, offset(anchors.railR, -0.06, 0.04 + 0.02 * Math.abs(riffle), -0.16), think)
        add(bones.WristR, 0.1, 0.35 * riffle, 0.2 * riffle, think)
        pose.fingerCurlR += (0.3 + 0.3 * tap) * think
        // Thumb and fingers walking a chip.
        handShape(pose, 'R', 'pinch', think)
        handFrame(pose, 'R', think, 0.1, -0.3, 0.2)
        break
      }
      default: {
        add(bones.Chest, 0.2, 0, 0, think)
        add(bones.Head, 0.06, 0.03 * Math.sin(time * 1.7) * motion, 0, think)
        // Fists together on top of the cushion (the rail anchor already sits
        // a forearm above the padding), side by side rather than one inside
        // the other.
        const mid: Vec3 = [
          (anchors.railR[0] + anchors.railL[0]) / 2,
          (anchors.railR[1] + anchors.railL[1]) / 2 + 0.03,
          (anchors.railR[2] + anchors.railL[2]) / 2 - 0.12,
        ]
        blendTo(pose.handR, offset(mid, 0.125, 0.02 * tap, 0), think)
        blendTo(pose.handL, offset(mid, -0.125, 0, 0), think)
        pose.fingerCurlR += 0.5 * think
        pose.fingerCurlL += 0.5 * think
        handShape(pose, 'R', 'fist', think * 0.85)
        handShape(pose, 'L', 'fist', think * 0.85)
        // Fists side by side, knuckles up, thumbs on top.
        handFrame(pose, 'R', think, 0.1, 0.1, 0.9)
        handFrame(pose, 'L', think, 0.1, 0.1, 0.9)
        break
      }
      case THINK_STILL:
        // The hands stay put: a lean in and a look down at the cards and the board.
        add(bones.Chest, 0.1, 0, 0, think)
        add(bones.Torso, 0.03, 0, 0, think)
        add(bones.Head, 0.06, 0, 0.05 * (seed < 0.5 ? 1 : -1), think)
        break
      case THINK_CHIPS: {
        // The bet hand goes over and rests its fingertips on the near column.
        add(bones.Chest, 0.09, -0.05, 0.02, think)
        add(bones.Torso, 0.02, 0, -0.02, think)
        add(bones.Head, 0.05, 0, 0, think)
        const top = anchors.stack[1] - 0.06 + (input.stackHeight ?? 0)
        blendTo(pose.handR, [anchors.stack[0] - 0.083, top + 0.16, anchors.stack[2] + 0.1], think)
        pose.stackGrip = Math.max(pose.stackGrip, think)
        handShape(pose, 'R', 'chipHold', think * 0.8)
        handFrame(pose, 'R', think, 0.05, -0.2, 0)
        break
      }
      case THINK_CARDS:
        // The card hand covers the cards.
        add(bones.Chest, 0.1, 0, 0, think)
        add(bones.Head, 0.08, 0, 0.03 * (seed < 0.5 ? 1 : -1), think)
        blendTo(state.cardHand > 0 ? pose.handR : pose.handL, getCardRestTarget(anchors, CARD_REST_CUP, state.cardHand, time, seed, motion), think)
        pose.cardTouch = Math.max(pose.cardTouch, think)
        handShape(pose, state.cardHand > 0 ? 'R' : 'L', 'chipRest', think * 0.6)
        handFrame(pose, state.cardHand > 0 ? 'R' : 'L', think, 0.2, -0.25, 0)
        break
      case 3: {
        // Tank: leaning on the forearms, the hands clasped on the rail, very still; the eyes on the
        // board and the bettor (face director). Every several seconds a slow breath out, the
        // shoulders dropping with it. (The hands used to be clasped in front of the mouth.)
        const exhale = envelope(positiveModulo(time - 2.2 + seed * 3, 6.5), 1.6, 0.5, 0.8) * motion
        add(bones.Chest, 0.15, 0, 0, think)
        add(bones.Torso, 0.04, 0, 0, think)
        add(bones.Head, 0.04 - 0.03 * exhale, 0, 0.03 * (seed < 0.5 ? 1 : -1), think)
        add(bones.ShoulderR, 0, 0, 0.04 - 0.05 * exhale, think)
        add(bones.ShoulderL, 0, 0, -0.04 + 0.05 * exhale, think)
        const clasp: Vec3 = [
          (anchors.railR[0] + anchors.railL[0]) / 2,
          (anchors.railR[1] + anchors.railL[1]) / 2 + 0.03,
          (anchors.railR[2] + anchors.railL[2]) / 2 - 0.1,
        ]
        blendTo(pose.handR, offset(clasp, 0.115, 0.015, 0), think)
        blendTo(pose.handL, offset(clasp, -0.115, 0, 0.01), think)
        pose.fingerCurlR = pose.fingerCurlR * (1 - think) + 0.45 * think
        pose.fingerCurlL = pose.fingerCurlL * (1 - think) + 0.45 * think
        handShape(pose, 'R', 'grab', think * 0.6)
        handShape(pose, 'L', 'grab', think * 0.6)
        handFrame(pose, 'R', think, 0.75, 0, 0.8)
        handFrame(pose, 'L', think, 0.75, 0, 0.8)
        pose.bodyPosition[2] -= 0.04 * think
        break
      }
      case 5: {
        // Stares the bettor down: forearms on the rail, one fist cupped in the other hand, the chin
        // a touch down, nothing moving (the head and eyes turn to the bettor through the face
        // director and avatarLook). Now and then a slow tilt of the head, sizing them up.
        const tilt = envelope(positiveModulo(time - 1.6 + seed * 2, 5.5), 2.2, 0.7, 0.8) * motion
        add(bones.Chest, 0.17, 0, 0, think)
        add(bones.Head, 0.07, 0, 0.09 * tilt * (seed < 0.5 ? 1 : -1), think)
        const mid: Vec3 = [
          (anchors.railR[0] + anchors.railL[0]) / 2,
          (anchors.railR[1] + anchors.railL[1]) / 2 + 0.04,
          (anchors.railR[2] + anchors.railL[2]) / 2 - 0.13,
        ]
        blendTo(pose.handR, offset(mid, 0.06, 0.02, 0), think)
        blendTo(pose.handL, offset(mid, -0.07, 0, 0.01), think)
        pose.fingerCurlR = pose.fingerCurlR * (1 - think) + 0.85 * think
        pose.fingerCurlL = pose.fingerCurlL * (1 - think) + 0.35 * think
        handShape(pose, 'R', 'fist', think * 0.9)
        handShape(pose, 'L', 'cup', think * 0.7)
        handFrame(pose, 'R', think, 0.4, 0.05, 0.9)
        handFrame(pose, 'L', think, 0.5, 0.0, 0.9)
        pose.bodyPosition[2] -= 0.05 * think
        break
      }
    }
    // Every few seconds, a sidelong glance down at their own chips (not in a tank or a stare-down).
    const glance = input.acting && !input.realistic
      ? envelope(positiveModulo(time - state.actingSince - 1.2 + seed * 2, 3.4), 0.9, 0.18, 0.25) * think * motion
      : 0
    if (glance > 0) {
      const stackYaw = Math.atan2(-anchors.stack[0], -anchors.stack[2])
      blendAxis(bones.Head, 1, stackYaw * 0.8, glance)
      add(bones.Head, 0.22 * glance, 0, 0)
    }
    pose.bodyPosition[2] -= 0.05 * think
  }

  // 6a. Facing a big bet: check the hole cards again before deciding (once, about a second in).
  if (IDLE_FAKE_PEEKS && input.acting && !input.cueActive && input.hasCards && !input.folded && input.tableHeat > 0.5) {
    const since = time - state.actingSince
    const recheck = envelope(since - 0.9, 1.6, 0.4, 0.45) * motion
    if (recheck > 0.001) {
      const lifted = smoothStep((since - 1.25) / 0.3) * recheck
      add(bones.Chest, 0.08, 0.02, 0, recheck)
      add(bones.Head, 0.24, 0.03, 0, recheck)
      blendTo(pose.handR, offset(cards048, 0.17, 0.09 + 0.07 * lifted, 0.14), recheck)
      blendTo(pose.handL, offset(cards048, -0.22, 0.1 + 0.03 * lifted, 0.2), recheck * 0.85)
      handShape(pose, 'R', 'peek', recheck)
      handShape(pose, 'L', 'peek', recheck * 0.85)
      handFrame(pose, 'R', recheck, 0, -0.14, 0.08)
      handFrame(pose, 'L', recheck * 0.85, 0, -0.14, 0.08)
      pose.cardLift = Math.max(pose.cardLift, lifted)
    }
  }

  // 6b. Really peeking (the player clicked their cards, or a bot glancing):
  // lean in, cup both hands round the near edge of the two cards, lift it,
  // and duck the head to look — then set the cards down and sit back.
  const livePeek = getLivePeekWeights(state, input)
  state.peekTell = livePeek.reach
  if (livePeek.reach > 0.001) {
    const reach = livePeek.reach * Math.max(motion, 0.6)
    const lift = livePeek.lift * Math.max(motion, 0.6)
    const wiggle = Math.sin(time * (input.realistic ? 1.7 : 5.3) + seed * 9) * 0.008 * lift * motion
    state.nextPeekAt = Math.max(state.nextPeekAt, time + 4)
    // A small lean and a look down: enough to read as "checking my cards"
    // from across the table without the face disappearing under the hat.
    // Pitch is capped further down (the hat brim hides the face past it), so
    // the tell is carried by the whole body instead: shoulders lean in over the
    // cards, the head cocks to one side, and the elbows come up and out.
    add(bones.Torso, 0.04, 0, 0, reach)
    add(bones.Chest, 0.1, 0, 0, reach)
    pose.bodyPosition[2] -= 0.1 * reach
    pose.elbowOut = Math.max(pose.elbowOut, 0.4 * reach)
    // Face the cards: yaw back to centre, pitch down to look.
    bones.Neck[1] -= bones.Neck[1] * reach
    bones.Head[1] -= bones.Head[1] * reach
    // Realistic heads (no hat brim) really duck to look: the top of the head shows from across the table.
    bones.Neck[0] += ((input.realistic ? 0.2 : 0.1) - bones.Neck[0]) * reach
    bones.Head[0] += ((input.realistic ? 0.36 + 0.18 * lift : 0.26 + 0.05 * lift) - bones.Head[0]) * reach
    // A clear sideways head cock (a fixed side per seat, blended in absolutely so
    // the idle sway can't cancel it) over a slow drift.
    const cock = (seed < 0.5 ? 1 : -1) * 0.18 + 0.04 * Math.sin(time * 0.9 + seed)
    bones.Head[2] += (cock - bones.Head[2]) * lift
    // (Round 10: the hands stay on the player's side of the lifted edge, palms behind it and the
    // fingertips over the top, instead of lying on the card backs where the table sees them.)
    // (Hands round: the wrists ride behind the near edge with the fingertips over it, and rise
    // with it; the room lifts the edge only as far as the fingertips really are.)
    const edgePitch = PEEK_PITCH * lift
    blendTo(pose.handR, cardPoint(anchors, edgePitch, 0, PEEK_GRIP_X, CARD_NEAR_GRIP, PEEK_WRIST_OUT, PEEK_WRIST_UP + wiggle, PEEK_WRIST_BACK), reach)
    blendTo(pose.handL, cardPoint(anchors, edgePitch, 0, -PEEK_GRIP_X, CARD_NEAR_GRIP, -PEEK_WRIST_OUT, PEEK_WRIST_UP - wiggle, PEEK_WRIST_BACK), reach)
    // (Hands round: only a touch of wrist extension now; the old 0.45 cocked the fingers up off
    // the edge, so they hovered 8 cm over the card backs. The frame's pitch puts them on it.)
    add(bones.WristR, -0.08 * lift, 0, 0.12, reach)
    add(bones.WristL, -0.08 * lift, 0, -0.12, reach)
    pose.fingerCurlR = pose.fingerCurlR + (0.62 - pose.fingerCurlR) * reach
    pose.fingerCurlL = pose.fingerCurlL + (0.62 - pose.fingerCurlL) * reach
    // Cupped round the near edge; lifting the corner tips the wrists back.
    handShape(pose, 'R', 'peek', reach)
    handShape(pose, 'L', 'peek', reach)
    handShape(pose, 'R', 'card', lift * 0.7)
    handShape(pose, 'L', 'card', lift * 0.7)
    handFrame(pose, 'R', reach, 0.05, PEEK_FRAME_PITCH + 0.12 * lift, 0.08)
    handFrame(pose, 'L', reach, 0.05, PEEK_FRAME_PITCH + 0.12 * lift, 0.08)
    pose.cardLift = Math.max(pose.cardLift, lift)
  }

  // How far the fold cue has handed over to the folded-arms rest (section 8 draws it).
  let foldHandoff = 0
  // 7. The action itself, choreographed against real table spots: reach to
  // the chip stack, push chips to the bet line, knuckle-tap the felt, flick the
  // cards to the muck, or shove the whole stack in with both hands.
  if (input.cueActive) {
    const avatarPose = getSeatedAvatarActionPose(input.cue, input.cueElapsedMs, actionPoseOptions)
    // (Arms round: the shove, the raise and the fold carry their own lean below; the shared
    // action pose on top of it doubled the dive.)
    const shared = input.cue === 'all_in' ? 0.3 : input.cue === 'fold' ? 0.5 : input.cue === 'raise' ? 0.6 : 1
    add(bones.Chest, avatarPose.bodyRotation[0] * 1.6 * shared, avatarPose.bodyRotation[1] * 1.2, avatarPose.bodyRotation[2])
    add(bones.Head, avatarPose.headRotation[0] * 0.6 * shared, avatarPose.headRotation[1], avatarPose.headRotation[2])
    add(pose.bodyPosition, avatarPose.bodyPosition[0], avatarPose.bodyPosition[1], avatarPose.bodyPosition[2], 1.4 * shared)
    const t = clamp01(input.cueElapsedMs / 980)
    const rail = anchors.railR
    switch (input.cue) {
      case 'check': {
        // Wind up, two crisp knuckle taps on the felt (head nods with them), lift away.
        const reach = envelope(t, 1, 0.16, 0.22)
        // (Hands round 2: the first knock is the heavy one, the second an echo; each drops fast and
        // lifts slow, as a hand with weight behind it does.)
        const knock = (k: number) => k <= 0 || k >= 1 ? 0 : k < 0.4 ? Math.sin((k / 0.4) * Math.PI / 2) : Math.cos(((k - 0.4) / 0.6) * Math.PI / 2)
        const tap = Math.max(0, knock((t - 0.2) / 0.15), 0.72 * knock((t - 0.43) / 0.13))
        const cock = smoothStep(t / 0.18) * (1 - smoothStep((t - 0.2) / 0.08))
        const lift = smoothStep((t - 0.58) / 0.2) * (1 - smoothStep((t - 0.8) / 0.2))
        // (Round 11, probed on every seat: the fingers tap the near half of the card backs. The old
        // spot was the cards' front edge with the wrist over the rail cushion, so by a few cm of
        // seat layout it either hovered 10 cm up or sank into the cards' edge.)
        // (Hands round 3: the knock lands on bare felt just outside the pair's right side, so it
        // reads as a check on the table, not a tap on the cards, and a hand resting on the
        // cards visibly lifts off them first. Same heights: felt and card backs are level.)
        blendTo(pose.handR, offset(cards048, HOLE_PAIR_HALF_WIDTH + 0.13, 0.215 + 0.05 * cock - 0.105 * tap + 0.06 * lift, 0.24 + 0.02 * lift), reach)
        add(bones.WristR, 0.5 * tap - 0.35 * cock - 0.2 * lift, 0, 0, reach)
        pose.fingerCurlR *= 1 - reach
        // A pat with the whole hand or a two-finger tap, by the player's style; the
        // hand dips toward the felt on each tap and cocks back between them.
        // (People round 2: the pat was a knuckle rap. From across the table a fist on the felt is a stump.)
        const pat = input.reaction?.family === 'check'
          ? input.reaction.style === CHECK_KNUCKLE
          : getPokerActionMotionProfile('check', actionPoseOptions).checkStyle === 'knuckle'
        handShape(pose, 'R', pat ? 'drape' : 'tap', reach)
        // (Round 11, measured: rolled a touch so both tapping fingertips meet the felt together;
        // the middle used to dip 3 cm into it while the index hovered.)
        handFrame(pose, 'R', reach, 0.05, -0.12 - 0.22 * tap + 0.16 * cock, pat ? 0 : -0.22 * reach)
        add(bones.Head, 0.1 * reach + 0.07 * tap, 0, 0)
        add(bones.Chest, 0.05 * tap, 0, 0)
        break
      }
      case 'call':
      case 'bet':
      case 'raise': {
        // (People round) The hand goes to the top of the near column, takes the chips off it, carries
        // them round the stack and down to the felt, lets go while they are still moving, hangs there
        // a moment and comes home. The chips ride the same curve (avatarBetCarry.ts), so the fingers
        // are on them the whole way whatever the stack's height. The shoulder and chest start first,
        // the hand arrives after them and the fingers close last. Everyone has their own tempo.
        const isRaise = input.cue === 'raise'
        const big = clamp01(input.wagerIntensity + (isRaise ? 0.3 : 0))
        const plan = state.betCarry && state.betCarryKey === input.actionKey ? state.betCarry : defaultBetCarry(state, input)
        const e = input.cueElapsedMs / 1000
        const letGoAt = plan.depart + getBetLetGoAt(plan)
        const reach = smoothStep(e / (plan.depart * 0.62))
        const grip = smoothStep((e - plan.depart + 0.13) / 0.12)
        const release = smoothStep((e - letGoAt + 0.05) / 0.1)
        const back = smoothStep((e - letGoAt - 0.16) / 0.5)
        const hold = reach * (1 - back)
        pose.stackGrip = Math.max(pose.stackGrip, hold)
        // (The springs trail their target; the hand aims that much ahead along the curve.)
        const chips = sampleBetCarry(plan, Math.min(e + BET_HAND_LEAD, letGoAt + 0.02) - plan.depart, betChips)
        const hover = 0.07 * (1 - smoothStep((e - plan.depart + 0.22) / 0.16))
        const after = smoothStep((e - letGoAt) / 0.18)
        blendTo(pose.handR, offset(chips, -0.017 - 0.03 * after, plan.height + 0.15 + hover + 0.08 * after, 0.128 - 0.07 * after), hold)
        pose.fingerCurlR = pose.fingerCurlR * (1 - hold) + 0.2 * hold
        handShape(pose, 'R', 'open', hold * (1 - grip) * 0.35)
        handShape(pose, 'R', 'chipHold', hold * grip * (1 - release))
        handShape(pose, 'R', 'open', hold * release * 0.3)
        handFrame(pose, 'R', hold, 0.05, -0.2 + 0.12 * hover + 0.2 * after, 0)
        // More than one column (or a big raise): the other hand comes in to steady the far side.
        const second = plan.spread > 0.02 ? 1 : isRaise ? smoothStep((big - 0.75) / 0.2) : 0
        const helpL = second * smoothStep((e - plan.depart - 0.02) / 0.2) * (1 - back)
        if (helpL > 0) {
          blendTo(pose.handL, offset(chips, -0.25 - plan.spread - 0.05 * after, 0.5 * plan.height + 0.1 + 0.07 * after, 0.15 - 0.04 * after), helpL)
          pose.fingerCurlL = pose.fingerCurlL * (1 - helpL) + 0.15 * helpL
          handShape(pose, 'L', 'flat', helpL * 0.7)
          handFrame(pose, 'L', helpL, 0.35, -0.2, 0.75)
        }
        // The body: over to the chips first, then out with them, then it settles back after the hand.
        const over = smoothStep(e / (plan.depart * 0.8)) * (1 - smoothStep((e - plan.depart) / 0.3))
        const drive = smoothStep((e - plan.depart + 0.1) / (letGoAt - plan.depart)) * (1 - smoothStep((e - letGoAt - 0.1) / 0.6))
        const lean = 0.09 + 0.12 * big
        add(bones.Chest, 0.05 * over + lean * drive, -0.07 * over + 0.1 * drive * (1 - 0.7 * second), 0.03 * over)
        add(bones.Torso, 0.02 * over + (0.03 + 0.05 * big) * drive, 0, -0.025 * over)
        pose.bodyPosition[2] -= (0.03 + 0.05 * big) * drive
        add(bones.ShoulderR, 0, 0, -0.05 * drive)
        // The eyes go to the chips to take them, and are up again before they are let go.
        const stackYaw = Math.atan2(-anchors.stack[0], -anchors.stack[2])
        add(bones.Head, 0.13 * over - 0.02 * drive, 0.4 * stackYaw * over, 0)
        if (isRaise) add(bones.Head, -0.07 * after * (1 - back), 0, 0.05 * after * (1 - back))
        break
      }
      case 'all_in': {
        // (People round 2, filmed close: the hands swept the air a hand's width off the chips, which had
        // already left on their own.) Both hands go out round the whole stack and close on its back
        // corners; the back straightens for a breath; then the weight of the body goes in behind the
        // hands and the pile is driven out at arm's length, let go still sliding. They stay out there
        // a moment, and the hands come home before the body sits back. Chips and hands share one
        // curve (avatarBetCarry.ts, sampleShove).
        const plan = state.betCarry && state.betCarryKey === input.actionKey ? state.betCarry : defaultBetCarry(state, input)
        const pile = plan.shove ?? DEFAULT_PILE
        const e = input.cueElapsedMs / 1000
        const letGoAt = plan.depart + getBetLetGoAt(plan)
        const nervousShove = state.allInStyle === ALLIN_NERVOUS
        const reach = smoothStep(e / (plan.depart * 0.7))
        const wide = 1 - smoothStep((e - plan.depart * 0.45) / (plan.depart * 0.5))
        const after = smoothStep((e - letGoAt) / 0.2)
        const back = smoothStep((e - letGoAt - (nervousShove ? 0.16 : 0.3)) / 0.55)
        const hold = reach * (1 - back)
        const grip = smoothStep((e - plan.depart + 0.16) / 0.14) * (1 - after)
        const freeL = 1 - smoothStep(state.leftBusy)
        pose.stackGrip = Math.max(pose.stackGrip, hold)
        const at = sampleBetCarry(plan, Math.min(e + BET_HAND_LEAD, letGoAt + 0.02) - plan.depart, betChips)
        for (const side of ['R', 'L'] as const) {
          const out = side === 'R' ? 1 : -1
          const edge = side === 'R' ? pile.right : pile.left
          const x = at[0] + out * (edge + SHOVE_HAND_OUT + 0.16 * wide + 0.05 * after * out)
          blendTo(side === 'R' ? pose.handR : pose.handL,
            offset(at, x - at[0], SHOVE_HAND_UP + 0.1 * wide + 0.06 * after, pile.back + SHOVE_HAND_BACK + 0.04 * wide), side === 'R' ? hold : hold * freeL)
          if (side === 'R') pose.fingerCurlR = pose.fingerCurlR * (1 - hold) + 0.25 * hold
          else pose.fingerCurlL = pose.fingerCurlL * (1 - hold) + 0.25 * hold
          handShape(pose, side, 'open', hold * (1 - grip) * 0.4)
          handShape(pose, side, 'flat', hold * grip * 0.8)
          handFrame(pose, side, hold, 0.3 + 0.25 * grip, -0.12 + 0.2 * after, 0.8 * (1 - 0.25 * after))
        }
        // The body: up for a breath, over the chips, and in behind the push; it sits back last.
        const breath = envelope(e, plan.depart, 0.14, 0.18) * motion
        const drive = (0.45 + 0.55 * freeL) * smoothStep((e - plan.depart + 0.12) / (letGoAt - plan.depart)) * (1 - smoothStep((e - letGoAt - (nervousShove ? 0.24 : 0.4)) / 0.7))
        const weight = nervousShove ? 0.75 : 1
        // The chips stand to their right: the trunk turns to them, which is what brings the far hand round behind the pile.
        const turn = freeL * smoothStep((e - 0.05) / (plan.depart * 0.8)) * (1 - smoothStep((e - letGoAt - 0.15) / 0.6))
        add(bones.Chest, -0.05 * breath + 0.06 * turn + 0.13 * weight * drive, -0.17 * turn, 0)
        add(bones.Torso, -0.02 * breath + 0.05 * turn + 0.09 * weight * drive, -0.12 * turn, 0)
        pose.bodyPosition[0] += 0.1 * turn
        pose.bodyPosition[2] += 0.03 * breath - 0.05 * turn - 0.1 * weight * drive
        add(bones.ShoulderR, 0, 0, 0.05 * breath - 0.06 * drive)
        add(bones.ShoulderL, 0, 0, -0.05 * breath + 0.06 * drive)
        // Down at the chips to take them, then up across the table as they go (nervous: the eyes stay on them).
        const look = smoothStep(e / 0.25) * (1 - smoothStep((e - plan.depart) / 0.35))
        const stackYaw = Math.atan2(-anchors.stack[0], -anchors.stack[2])
        add(bones.Head, 0.13 * look, 0.35 * stackYaw * look + 0.24 * turn * (1 - look), 0)
        add(bones.Head, nervousShove ? 0.12 * drive : -0.1 * drive, 0, 0)
        if (nervousShove) {
          add(bones.ShoulderR, 0, 0, 0.05 * after, 1 - back)
          add(bones.ShoulderL, 0, 0, -0.05 * after, 1 - back)
        }
        break
      }
      case 'fold': {
        // (Hands round 4) Five fold styles (avatarFoldStyles.ts), picked per fold: the room moves
        // the cards on the same timeline (getFoldTossPose). Every style ends in the lean back into
        // the folded-arms rest (section 8), handed over by foldHandoff, so none ends in a pop.
        if (state.foldKey !== input.actionKey) {
          state.foldKey = input.actionKey
          state.lastFoldStyle = state.foldStyle
          state.foldStyle = pickFoldStyle(input.playerId, input.actionKey, input.tableHeat, state.lastFoldStyle)
        }
        if (state.foldStyleForce >= 0) state.foldStyle = state.foldStyleForce
        const style = state.foldStyle
        const timing = getFoldStyleTiming(style)
        const boardX = anchors.board[0] - cards048[0]
        const boardZ = anchors.board[2] - cards048[2]
        const boardLen = Math.hypot(boardX, boardZ) || 1
        // Toward the middle (seat space), per unit of push.
        const ux = boardX / boardLen
        const uz = boardZ / boardLen
        if (style === FOLD_SLAP) {
          // Up and cocked, a hard slap flat down on the backs, a shove along the felt, let go.
          const up = smoothStep(t / 0.13) * (1 - smoothStep((t - 0.15) / 0.06))
          const on = smoothStep((t - 0.12) / 0.09)
          const lift = smoothStep((t - 0.46) / 0.1)
          const back = smoothStep((t - 0.6) / 0.32)
          const reach = smoothStep(t / 0.12)
          // (The room pushes the cards on the same curve: getFoldPushDistance.)
          const shove = getFoldPushHand(style, t)
          // (Wrist a palm's length behind the pair's centre and low: the palm lands flat on both backs.)
          blendTo(pose.handR, offset(cards048, 0.02 + ux * shove, 0.075 + 0.19 * up + 0.06 * lift, 0.13 + uz * shove), reach * (1 - back))
          // The wrist cocks back on the wind-up and lands flat; the impact is a jolt, not a bounce.
          const impact = pulse(t, 0.21, 0.02, 0.08) * motion
          add(bones.WristR, -0.45 * up + 0.12 * impact, 0, 0, 1 - back)
          handShape(pose, 'R', 'flat', reach * (1 - back))
          handFrame(pose, 'R', on * (1 - back), 0.12, -0.5, 0.08)
          pose.fingerCurlR = pose.fingerCurlR * (1 - reach) + 0.1 * reach
          add(bones.Chest, 0.12 * on * (1 - back) + 0.05 * impact, 0, 0)
          add(bones.Head, 0.08 * impact - 0.04 * lift, 0, 0)
          foldHandoff = back
          if (!input.folded) handShape(pose, 'R', 'loose', back * 0.5)
          break
        }
        if (style === FOLD_SLIDE) {
          // Two fingertips on the backs, the cards pushed slowly off; the head turns away from them.
          const reach = smoothStep(t / 0.24)
          const lift = smoothStep((t - 0.64) / 0.1)
          const back = smoothStep((t - 0.7) / 0.28)
          const shove = getFoldPushHand(style, t)
          blendTo(pose.handR, offset(cards048, 0.03 + ux * shove, 0.142 + 0.05 * lift, HOLE_CARD_LENGTH / 2 + 0.05 + uz * shove), reach * (1 - back))
          handShape(pose, 'R', 'chipRest', reach * (1 - lift) * (1 - back))
          handShape(pose, 'R', 'loose', lift * (1 - back))
          handFrame(pose, 'R', reach * (1 - back), 0.2, -0.75, 0.06)
          const away = smoothStep((t - 0.2) / 0.3) * (1 - back) * motion
          add(bones.Head, -0.06 * away, -0.32 * away, 0.05 * away)
          add(bones.Chest, -0.04 * away, -0.06 * away, 0)
          foldHandoff = back
          if (!input.folded) handShape(pose, 'R', 'loose', back * 0.5)
          break
        }
        if (style === FOLD_SPIN || style === FOLD_RELUCTANT) {
          const spin = style === FOLD_SPIN
          const [g0, g1] = timing.grab
          // Reluctant: a slow reach that hovers over the cards (the fingers not quite closing).
          const reach = spin ? smoothStep(t / 0.15) : smoothStep(t / 0.34)
          const hover = spin ? 0 : (1 - smoothStep((t - g0) / (g1 - g0))) * reach
          const grip = smoothStep((t - g0) / (g1 - g0))
          const cock = spin ? envelope(t - g0, timing.release - g0 + 0.02, 0.1, 0.04) * motion : envelope(t - g1, timing.release - g1 + 0.02, 0.05, 0.04) * motion
          const flick = smoothStep((t - (timing.release - 0.04)) / 0.08)
          const follow = pulse(t, timing.release, 0.06, 0.25) * motion
          const back = smoothStep((t - (timing.release + 0.12)) / (0.9 - timing.release - 0.1))
          // Spin: lifted to chest height, the wrist turned in, flung across the body toward the middle.
          const liftY = spin ? 0.2 * grip : 0.03 * grip
          const bob = spin ? 0 : 0.012 * Math.sin(t * 26) * hover * motion
          const hold = offset(cards048, 0.06 - (spin ? 0.06 * cock : 0), 0.09 + liftY + 0.05 * hover + bob + 0.06 * cock, 0.3 + (spin ? 0.04 : 0.02) * cock)
          blendTo(pose.handR, hold, reach * (1 - back))
          const reachOut = spin ? 0.26 : 0.12
          const toward: Vec3 = [cards048[0] + ux * reachOut - (spin ? 0.08 : 0), cards048[1] + 0.09 + (spin ? 0.12 : 0.02) + 0.04 * follow, cards048[2] + 0.22 + uz * reachOut]
          blendTo(pose.handR, toward, flick * (1 - back))
          // Spin: the forearm rolls the hand flat and the snap is sideways (about the vertical).
          add(bones.WristR, (spin ? 0.15 : 0.3) * cock - (spin ? 0.15 : 0.35) * flick, (spin ? -0.7 * cock + 0.9 * flick : 0), (spin ? 0.25 : 0.2) * flick, 1 - back)
          pose.fingerCurlR = pose.fingerCurlR * (1 - reach) + (0.75 - 0.65 * flick) * reach * (spin ? 1 : 0.5 + 0.5 * grip)
          handShape(pose, 'R', 'loose', hover * (1 - back) * 0.8)
          handShape(pose, 'R', 'foldPinch', grip * (1 - flick) * (1 - back))
          handShape(pose, 'R', 'open', flick * (1 - back) * 0.6)
          handShape(pose, 'R', 'chipRest', flick * (1 - back) * 0.3)
          handFrame(pose, 'R', reach * (1 - back), 0.1, 0.06 + 0.25 * cock - 0.6 * flick, 0.15 + (spin ? 0.35 * cock : 0))
          if (spin) {
            add(bones.Chest, 0.06 * grip * (1 - back), 0.1 * cock - 0.12 * follow, 0)
          } else {
            // A slow head shake while hovering, then a sigh as the cards go.
            const shake = Math.sin(t * 11) * hover * motion
            add(bones.Head, 0.1 * reach * (1 - back), 0.08 * shake, 0)
            add(bones.Chest, 0.05 * reach * (1 - back) - 0.06 * follow, 0, 0)
            pose.bodyPosition[1] -= 0.015 * follow
          }
          foldHandoff = back
          if (!input.folded) handShape(pose, 'R', 'loose', back * 0.5)
          break
        }
        // FOLD_FLICK.
        // Pick up both cards, draw back, a wrist-snap toss toward the middle
        // with follow-through, then lean back and fold the arms. Facing a big
        // bet, a small disgusted head shake.
        const reach = smoothStep(t / 0.2)
        const cock = envelope(t, 0.4, 0.2, 0.06) * motion
        const flick = smoothStep((t - 0.34) / 0.1)
        const follow = pulse(t, 0.42, 0.06, 0.25) * motion
        const back = smoothStep((t - 0.55) / 0.35)
        // (Arms round, measured: the toss reached a fifth of the way to the board, half a metre
        // past the cards and out of arm's reach, so the whole trunk dived after it and the head
        // dropped 35 cm. The hand now lets go a hand's length past the cards; the cards fly on.)
        const tossReach = Math.min(0.2, Math.hypot(boardX, boardZ) * 0.2) / (Math.hypot(boardX, boardZ) || 1)
        const toward: Vec3 = [
          cards048[0] + boardX * tossReach,
          // (Round 11: a low muck skimming the felt, not a lob.)
          cards048[1] + 0.09 + 0.04 * follow,
          cards048[2] + 0.22 + boardZ * tossReach,
        ]
        // (Round 12: wrist behind the near edge, fingers hooked down onto it, so from across the
        // table it reads as a pinch of the two cards, not a palm laid on top of them.)
        blendTo(pose.handR, offset(cards048, 0.06, 0.09 + 0.1 * cock, 0.3 + 0.06 * cock), reach * (1 - back))
        blendTo(pose.handR, toward, flick * (1 - back))
        add(bones.WristR, 0.42 * cock - 0.55 * flick - 0.22 * follow, 0, 0.3 * flick, 1 - back)
        pose.fingerCurlR = pose.fingerCurlR * (1 - reach) + (0.75 - 0.65 * flick) * reach
        // Fingers pinch the cards' edge, then spring open on the toss.
        // (Round 11: thumb on top, fingers under the near edge: a real pinch of the two cards.)
        // (Round 12: a dedicated shape, index and middle on top, thumb under the near edge.)
        handShape(pose, 'R', 'foldPinch', reach * (1 - flick) * (1 - back))
        // (Round 10: the release opens the whole hand. The old flick shape left the index out
        // straight with the rest curled, which read as pointing at the pot.)
        handShape(pose, 'R', 'open', flick * (1 - back) * 0.6)
        handShape(pose, 'R', 'chipRest', flick * (1 - back) * 0.3)
        handFrame(pose, 'R', reach * (1 - back), 0.1, 0.06 + 0.25 * cock - 0.6 * flick, 0.15)
        // Lean back into the folded-arms rest: section 8 draws it (the same pose the
        // fold state holds afterwards), so the end of the cue hands over without a pop.
        foldHandoff = back
        if (!input.folded) {
          // (Not marked folded yet: settle back toward the rail instead.)
          handShape(pose, 'R', 'loose', back * 0.5)
        }
        add(bones.Chest, 0.08 * reach * (1 - back) + 0.04 * cock, 0, 0)
        add(bones.Head, 0.05 * (1 - back), 0, 0)
        break
      }
      default:
        break
    }
  }

  // 7b. New board cards: everyone glances at the board and leans in.
  const boardAge = input.boardRevealAge ?? Number.POSITIVE_INFINITY
  const boardLook = envelope(boardAge, 1.8, 0.2, 0.6) * motion
  if (boardLook > 0 && !input.passedOut) {
    const bx = anchors.board[0]
    const bz = anchors.board[2]
    const boardYaw = Math.atan2(-bx, -bz)
    add(bones.Neck, 0.1 * boardLook, 0.35 * boardYaw * boardLook, 0)
    add(bones.Head, 0.14 * boardLook, 0.55 * boardYaw * boardLook, 0)
    add(bones.Chest, 0.08 * boardLook, 0, 0)
    pose.bodyPosition[2] -= 0.05 * boardLook
  }

  // 7c. Big idles now and then: stretch, hands behind the head, knuckle crack,
  // chip spin, riffling a chip, a hand resting on the cards, a look round the
  // room, fixing the hat or glasses. Picked at random per player (never the
  // same one twice running), each on its own clock so the table never syncs.
  // Dev review: window.__idleForce = kind plays that big idle now (and again when it ends), even under __animQuiet.
  // (__react(seat, 'idle-tv') forces one seat; `elapsed` pins the idle's clock.)
  const seatIdle = input.reaction?.family === 'idle' ? input.reaction : null
  const idleForce = seatIdle ? seatIdle.style : process.env.NODE_ENV !== 'production' ? (globalThis as { __idleForce?: number }).__idleForce : undefined
  if (seatIdle && typeof seatIdle.elapsed === 'number' && state.bigIdleKind !== seatIdle.style) state.bigIdleStartedAt = Number.NEGATIVE_INFINITY
  if (typeof idleForce === 'number' && !Number.isFinite(state.bigIdleStartedAt) && !input.acting && !input.cueActive && !input.winner && !input.loser) {
    state.bigIdleStartedAt = time
    state.bigIdleKind = idleForce
    state.idleVariant = Math.floor(state.random() * 4)
    if (idleForce === IDLE_SIP && input.canSip && !input.reducedMotion) state.sipRequest = true
  }
  if (seatIdle && typeof seatIdle.elapsed === 'number' && Number.isFinite(state.bigIdleStartedAt)) state.bigIdleStartedAt = time - seatIdle.elapsed
  // (Players alive round) Never a table of people all doing their idles at once: with IDLE_CROWD_MAX
  // other seats already in one, this seat waits a few seconds (its own beat) and looks again.
  const crowded = Boolean(input.idleCrowd && input.idleCrowd.count >= IDLE_CROWD_MAX)
  if (crowded && canIdle && time >= state.nextBigIdleAt && !Number.isFinite(state.bigIdleStartedAt)) {
    state.nextBigIdleAt = time + 2 + 5 * seedHash(seed, Math.floor(time * 3))
  }
  if (canIdle && time >= state.nextBigIdleAt && !Number.isFinite(state.bigIdleStartedAt) &&
      !Number.isFinite(state.peekStartedAt) && !Number.isFinite(state.microStartedAt) && !Number.isFinite(state.cardFidgetStartedAt) &&
      !Number.isFinite(state.chipTrickAt)) {
    state.bigIdleStartedAt = time
    let kind = Math.floor(state.random() * BIG_IDLE_KINDS)
    if (kind === state.bigIdleKind || (kind === 5 && (!input.hasCards || input.folded))) kind = Math.floor(state.random() * BIG_IDLE_KINDS)
    if (kind === 5 && (!input.hasCards || input.folded)) kind = 6
    // Realistic bodies keep only what real players do (chips, cards, a look round, a jaw
    // scratch); stretches, hands behind the head and knuckle cracks read as puppetry.
    if (input.realistic) {
      kind = REALISTIC_BIG_IDLES[Math.floor(state.random() * REALISTIC_BIG_IDLES.length)]!
      // Never the same idle twice running.
      if (kind === state.bigIdleKind) kind = REALISTIC_BIG_IDLES[Math.floor(state.random() * REALISTIC_BIG_IDLES.length)]!
    }
    if (input.realistic && kind === 5 && (!input.hasCards || input.folded)) kind = 4
    if (input.realistic && kind === 10 && (!input.hasCards || input.folded)) kind = 8
    // (Arms round) More life: about half the time, one of the small things people do at a table.
    if (input.realistic && !input.reducedMotion && state.random() < LIFE_IDLE_SHARE) {
      const life = pickLifeIdle(state, input)
      if (life >= 0) kind = life
    }
    // Not the same idle another seat is playing right now (a second look round, then the life idles, then any).
    if (input.realistic && input.idleCrowd && (input.idleCrowd.kinds & (1 << kind)) !== 0) {
      for (let k = 0; k < REALISTIC_BIG_IDLES.length; k += 1) {
        const other = REALISTIC_BIG_IDLES[(k + Math.floor(seed * 13)) % REALISTIC_BIG_IDLES.length]!
        if ((input.idleCrowd.kinds & (1 << other)) === 0 && other !== state.bigIdleKind && !((other === 5 || other === 10) && (!input.hasCards || input.folded))) {
          kind = other
          break
        }
      }
    }
    if (kind === IDLE_SIP) state.sipRequest = true
    state.bigIdleKind = kind
    state.idleVariant = Math.floor(state.random() * 4)
  }
  if (Number.isFinite(state.bigIdleStartedAt)) {
    const elapsed = time - state.bigIdleStartedAt
    const duration = BIG_IDLE_SECONDS[state.bigIdleKind] ?? 2.8
    const idleOn = canIdle || typeof idleForce === 'number'
    const w = idleOn ? envelope(elapsed, duration, 0.5, 0.6) * motion : 0
    if (elapsed > duration || !idleOn) {
      state.bigIdleStartedAt = Number.NEGATIVE_INFINITY
      state.nextBigIdleAt = time + (input.realistic ? 24 + state.random() * 30 : 12 + state.random() * 18) * (calmMode ? 1.6 : 1)
    }
    switch (state.bigIdleKind) {
      case 0: { // stretch: arms right up over the head, fingers reaching
        // ...with a wide yawn through the middle of it (the face rig reads state.yawn).
        state.yawn = yawnAmount(elapsed) * Math.min(1, w * 2)
        const reachUp = smoothStep((elapsed - 0.35) / 0.6) * w
        // (Reaching a little higher and wider in a hat, so the hands clear its crown and brim.)
        const hatLift = input.headwear === 'hat' ? 0.15 : 0
        const hatSpread = input.headwear === 'hat' ? 0.1 : 0
        blendTo(pose.handR, offset(anchors.shoulderR, 0.06 + hatSpread, 0.66 + hatLift + 0.06 * reachUp, 0.08), w)
        blendTo(pose.handL, offset(anchors.shoulderL, -0.06 - hatSpread, 0.66 + hatLift + 0.06 * reachUp, 0.08), w)
        aroundHead(pose.handR, w, 1)
        aroundHead(pose.handL, w, -1)
        pose.elbowUp = Math.max(pose.elbowUp, w)
        add(bones.Chest, -0.2, 0, 0, w)
        add(bones.Head, -0.2, 0, 0, w)
        pose.fingerCurlR *= 1 - w
        pose.fingerCurlL *= 1 - w
        // Fingers reaching for the ceiling, palms turned up and back: fingers
        // together and gently extended (a wide splay reads as an OK sign).
        handShape(pose, 'R', 'flat', w * 0.7)
        handShape(pose, 'L', 'flat', w * 0.7)
        handFrame(pose, 'R', w, -0.1, 1.3, 1.9)
        handFrame(pose, 'L', w, -0.1, 1.3, 1.9)
        break
      }
      case 1: { // lean back, hands laced behind the head, elbows up and out
        const hat = input.headwear === 'hat'
        blendTo(pose.handR, behindHead(anchors, 1, hat), w)
        blendTo(pose.handL, behindHead(anchors, -1, hat), w)
        aroundHead(pose.handR, w, 1)
        aroundHead(pose.handL, w, -1)
        pose.elbowUp = Math.max(pose.elbowUp, w)
        // Fingers loosely laced, not splayed, on the way up and back.
        pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.5 * w
        pose.fingerCurlL = pose.fingerCurlL * (1 - w) + 0.5 * w
        handShape(pose, 'R', 'grab', w * 0.85)
        handShape(pose, 'L', 'grab', w * 0.85)
        // Palms on the back of the head, fingers pointing up and in toward the other hand (tipped
        // inward under a hat's brim instead of up into it).
        handFrame(pose, 'R', w, 0.5, hat ? 0.85 : 1.3, 0.1)
        handFrame(pose, 'L', w, 0.5, hat ? 0.85 : 1.3, 0.1)
        add(bones.Chest, -0.22, 0, 0, w)
        add(bones.Head, -0.08, 0.05, 0, w)
        pose.bodyPosition[2] += 0.1 * w
        break
      }
      case 2: { // interlace and crack the knuckles
        const pushOut = Math.sin(clamp01((elapsed - 0.8) / 1.2) * Math.PI)
        // Fists pressed together knuckle to knuckle (never one hand through
        // the other), pushed out as the wrists roll.
        const mid = offset(anchors.chest, 0, -0.05, -0.28 - 0.14 * pushOut)
        blendTo(pose.handR, offset(mid, 0.085, 0, 0), w)
        blendTo(pose.handL, offset(mid, -0.085, 0, 0), w)
        add(bones.WristR, 0, 0, -0.45 * pushOut, w)
        add(bones.WristL, 0, 0, 0.45 * pushOut, w)
        pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.8 * w
        pose.fingerCurlL = pose.fingerCurlL * (1 - w) + 0.8 * w
        // Fingers laced (claws pressed together), palms turning out as they push.
        handShape(pose, 'R', 'grab', w)
        handShape(pose, 'L', 'grab', w)
        handFrame(pose, 'R', w, 0.05, 0.15, 1.35 - 1.1 * pushOut)
        handFrame(pose, 'L', w, 0.05, 0.15, 1.35 - 1.1 * pushOut)
        add(bones.Chest, 0.06, 0, 0, w)
        break
      }
      case 3: { // spin a chip on the felt by the stack
        const spin = Math.sin(elapsed * 14) * motion
        blendTo(pose.handR, offset(anchors.stack, -0.12, 0.06, 0.06), w)
        add(bones.WristR, 0.2, 0.5 * spin, 0, w)
        pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.5 * w
        handShape(pose, 'R', 'pinch', w)
        handFrame(pose, 'R', w, 0.1, -0.35, 0.2)
        add(bones.Head, 0.25, 0, 0, w)
        break
      }
      case 4: { // riffle a few chips beside the stack: quick wrist rolls, eyes on the table now and then
        // (Round 11: riffles come in short runs of two or three with a pause to square the
        // chips; the roll is in the fingers, the wrist only rocks with it. The old constant
        // wrist waggle read as a twitch.)
        const cycle = (elapsed + seed * 0.7) % 1.5
        const run = envelope(cycle, 0.85, 0.12, 0.18) * motion
        const riffle = Math.sin(elapsed * 15 + seed * 5) * run
        const bob = Math.abs(Math.sin(elapsed * 7.5 + seed)) * run * 0.5
        // Along the front (player's side) of the block, on the felt, the hand
        // turned to lie parallel to the chips: a hand deliberately at the stack.
        // (Arms round, measured: the wrist sat 6 cm over the felt with the fingertips 2 cm in it,
        // hooked sharply down over the rail edge. Higher, and the fingers angle down less.)
        blendTo(pose.handR, offset(anchors.stack, -0.04, (input.realistic ? 0.085 : 0.03) + 0.04 * bob, input.realistic ? 0.02 : 0.24), w)
        pose.stackGrip = Math.max(pose.stackGrip, w)
        add(bones.WristR, 0.15 + 0.05 * run, 0.14 * riffle, 0.08 * riffle, w)
        pose.handShapeR.drum = Math.max(pose.handShapeR.drum, 0.85 * run * w)
        add(bones.Chest, 0.08, 0.04, 0, w)
        pose.fingerCurlR = pose.fingerCurlR * (1 - w) + (0.45 + 0.1 * bob) * w
        handShape(pose, 'R', 'pinch', w)
        handFrame(pose, 'R', w, 0.9, input.realistic ? -0.16 : -0.3, 0.2)
        // Riffling by feel: a glance down at the start, then back up to the table.
        add(bones.Head, 0.18 * (1 - smoothStep((elapsed - 1.2) / 0.6)), 0.05 * Math.sin(elapsed * 0.9), 0, w)
        break
      }
      case 5: { // card protection: a flat hand resting on the hole cards, the other on the rail
        const settle = smoothStep((elapsed - 0.2) / 0.8)
        // Palm on the cards, fingers over their far edge; a lean to reach.
        // (Hands round 2: from the real card's near edge; the wrist just behind it, the palm over the backs.)
        blendTo(pose.handR, offset(anchors.cards, 0.04, CARD_REST_UP, HOLE_CARD_LENGTH / 2 + 0.1), w)
        pose.cardTouch = Math.max(pose.cardTouch, w)
        pose.handR[1] += 0.004 * Math.sin(elapsed * 2.1) * motion
        pose.fingerCurlR *= 1 - w
        handShape(pose, 'R', 'drape', w)
        // A slow tap of the index on the card back mid-way.
        pose.handShapeR.drum = Math.max(pose.handShapeR.drum, 0.5 * envelope(elapsed - 1.8, 1.2, 0.3, 0.3) * w * motion)
        handFrame(pose, 'R', w, 0.25, -0.12, 0)
        add(bones.Chest, 0.1, -0.05, 0, w * settle)
        add(bones.Head, 0.12, 0.05, 0, w * settle)
        break
      }
      case 6: { // a look round the room: the head leads, the chest follows a little
        const sweep = Math.sin(clamp01(elapsed / (BIG_IDLE_SECONDS[6] ?? 3.4)) * Math.PI * 2 + (seed > 0.5 ? Math.PI : 0)) * motion
        const look = input.realistic ? 0.6 : 1
        add(bones.Neck, -0.03, 0.22 * sweep * look, 0, w)
        add(bones.Head, -0.06, 0.42 * sweep * look, -0.04 * sweep, w)
        // (Round 11: the shoulders follow the head a beat later, so the turn is not one rigid block.)
        const lag = Math.sin(clamp01((elapsed - 0.25) / (BIG_IDLE_SECONDS[6] ?? 3.4)) * Math.PI * 2 + (seed > 0.5 ? Math.PI : 0)) * motion
        add(bones.Chest, 0, 0.12 * lag, 0, w)
        add(bones.Torso, 0, 0.05 * lag, 0, w)
        break
      }
      case 8: { // restack: pinch the top chip or two off the stack and set them on a short pile beside it, back and forth
        const lift = stackLift(input)
        const k = Math.max(0, elapsed - 0.45)
        const period = 1.15 + 0.12 * state.idleVariant
        const c = Math.floor(k / period)
        const p = (k - c * period) / period
        const go = smoothStep((p - 0.18) / 0.55)
        const at = c % 2 === 0 ? go : 1 - go
        const arc = Math.sin(go * Math.PI) * 0.04
        // A small dip as the chip is picked up and again as it is set down.
        const dip = (pulse(p, 0.1, 0.06, 0.1) + pulse(p, 0.82, 0.06, 0.12)) * 0.018 * motion
        // On the table side of the stack and over its top, where the table can see the hand.
        blendTo(pose.handR, offset(anchors.stack, -0.03 - 0.085 * at, 0.07 + lift + arc - dip, -0.03), w)
        pose.stackGrip = Math.max(pose.stackGrip, w)
        pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.45 * w
        handShape(pose, 'R', 'pinch', w * (0.55 + 0.45 * Math.sin(go * Math.PI)))
        handShape(pose, 'R', 'chipRest', w * 0.45 * (1 - Math.sin(go * Math.PI)))
        handFrame(pose, 'R', w, 0.15, -0.38, 0.15)
        add(bones.WristR, 0.08 * Math.sin(go * Math.PI), 0, 0, w)
        // Eyes on the chips; the other hand stays on the rail.
        const stackYaw = Math.atan2(-anchors.stack[0], -anchors.stack[2])
        blendAxis(bones.Head, 1, stackYaw * 0.55, w)
        add(bones.Head, 0.22, 0, 0, w)
        add(bones.Chest, 0.07, 0.03, 0, w)
        break
      }
      case 9: { // shifting in the seat: hands press on the rail, the body lifts a touch and settles a little differently
        const press = envelope(elapsed - 0.15, 1.9, 0.35, 0.55)
        const rise = Math.sin(clamp01((elapsed - 0.4) / 1.1) * Math.PI) * motion
        const dir = state.idleVariant % 2 === 0 ? 1 : -1
        const back = smoothStep((elapsed - 0.7) / 0.9)
        pose.fingerCurlR += (0.08 - pose.fingerCurlR) * press * w
        pose.fingerCurlL += (0.08 - pose.fingerCurlL) * press * w
        handShape(pose, 'R', 'flat', press * w * 0.6)
        handShape(pose, 'L', 'flat', press * w * 0.6)
        add(bones.WristR, -0.22 * press, 0, 0, w)
        add(bones.WristL, -0.22 * press, 0, 0, w)
        add(bones.ShoulderR, 0, 0, 0.06 * rise, w)
        add(bones.ShoulderL, 0, 0, -0.06 * rise, w)
        add(bones.Chest, 0.09 * rise - 0.06 * back * dir, 0, 0, w)
        add(bones.Torso, 0, 0.05 * dir * rise, 0.08 * dir * rise, w)
        add(bones.Head, -0.03 * rise, 0, -0.03 * dir * rise, w)
        pose.bodyPosition[1] += 0.05 * rise * w
        pose.bodyPosition[2] += 0.04 * dir * back * w
        // The new way of sitting stays after the idle (eased by the posture spring).
        if (elapsed > duration - 0.7) state.postureTarget = dir > 0 ? -0.6 : 0.6
        break
      }
      case 10: { // a glance down at the own hole cards, fingertips resting on them (no lift: the eye badge is the real peek tell)
        const look = smoothStep((elapsed - 0.1) / 0.45) * (1 - smoothStep((elapsed - 1.9) / 0.5))
        const cardsYaw = Math.atan2(-anchors.cards[0], -anchors.cards[2])
        blendAxis(bones.Head, 1, cardsYaw * 0.7, look * w)
        add(bones.Head, 0.28 * look, 0, 0.04 * (seed < 0.5 ? 1 : -1) * look, w)
        add(bones.Neck, 0.08 * look, 0, 0, w)
        add(bones.Chest, 0.05 * look, 0, 0, w)
        const touch = envelope(elapsed - 0.25, 2.0, 0.45, 0.55)
        const left = state.idleVariant % 2 === 1
        blendTo(left ? pose.handL : pose.handR, offset(anchors.cards, left ? -0.06 : 0.06, 0.05, HOLE_CARD_LENGTH / 2 + 0.1), touch * w)
        handShape(pose, left ? 'L' : 'R', 'chipRest', touch * w)
        handFrame(pose, left ? 'L' : 'R', touch * w, 0.15, -0.22, 0)
        // A light double tap of the fingertips on the card backs mid-way.
        const drum = 0.45 * envelope(elapsed - 1.0, 0.8, 0.2, 0.25) * touch * w * motion
        if (left) pose.handShapeL.drum = Math.max(pose.handShapeL.drum, drum)
        else pose.handShapeR.drum = Math.max(pose.handShapeR.drum, drum)
        break
      }
      case IDLE_WATCH: { // the left forearm comes up across the body, the wrist turns, a look down at the watch
        const look = smoothStep((elapsed - 0.35) / 0.4) * (1 - smoothStep((elapsed - 2.7) / 0.5))
        const turn = envelope(elapsed - 0.45, 2.4, 0.4, 0.45)
        const spot = offset(anchors.chest, -0.1, -0.06, -0.27)
        blendTo(pose.handL, spot, w)
        pose.fingerCurlL = pose.fingerCurlL * (1 - w) + 0.55 * w
        handShape(pose, 'L', 'loose', w)
        // Forearm level across the chest, the back of the wrist turned up to the eyes.
        handFrame(pose, 'L', w, 1.05, 0.12, 0.3 + 0.4 * turn)
        add(bones.WristL, 0.1 * turn, 0, 0, w)
        const watchYaw = Math.atan2(-spot[0], -spot[2])
        blendAxis(bones.Head, 1, watchYaw * 0.6, look * w)
        add(bones.Head, 0.36 * look, 0, 0, w)
        add(bones.Neck, 0.12 * look, 0, 0, w)
        add(bones.Chest, 0.04 * look, 0.04, 0, w)
        break
      }
      case IDLE_SIP: // a sip of water: the room shows the glass and plays the drink (section 13); nothing to pose here
        break
      case IDLE_LEAN_BACK: { // sits back off the rail, a long breath out, then comes back in
        const back = smoothStep((elapsed - 0.2) / 1.1) * (1 - smoothStep((elapsed - (duration - 1.6)) / 1.2)) * w
        const right = state.idleVariant % 2 === 0
        const s = right ? 1 : -1
        add(bones.Chest, -0.2, 0, 0, back)
        add(bones.Torso, -0.09, 0, 0, back)
        add(bones.Neck, 0.03, 0, 0, back)
        add(bones.Head, 0.1, 0, s * 0.04, back)
        pose.bodyPosition[2] += 0.12 * back
        pose.bodyPosition[1] -= 0.015 * back
        // Both hands slide back to the rail's near edge as the weight comes off them.
        pose.handR[2] += 0.08 * back
        pose.handL[2] += 0.08 * back
        const sigh = envelope(elapsed - 1.5, 1.7, 0.6, 0.8) * motion
        add(bones.Chest, -0.05 * sigh, 0, 0, back)
        add(bones.ShoulderR, 0, 0, 0.06 * sigh, back)
        add(bones.ShoulderL, 0, 0, -0.06 * sigh, back)
        // Stays sat back for a while afterwards (eased by the posture spring).
        if (elapsed > duration - 0.7 && w > 0) state.postureTarget = -0.9
        break
      }
      case IDLE_DRUM: { // bored: two runs of the fingers drumming on the rail, the eyes wandering off
        const left = state.idleVariant % 2 === 1
        const run = Math.max(envelope(elapsed - 0.5, 1.1, 0.15, 0.25), envelope(elapsed - 2.0, 1.05, 0.15, 0.25)) * motion
        const shapes = left ? pose.handShapeL : pose.handShapeR
        shapes.drum = Math.max(shapes.drum, run * w)
        handShape(pose, left ? 'L' : 'R', 'flat', 0.35 * w)
        // Heel of the hand down on the cushion, the fingers free to lift.
        ;(left ? pose.handL : pose.handR)[1] += 0.012 * w
        add(left ? bones.WristL : bones.WristR, -0.1, 0, 0, w)
        const drift = Math.sin(clamp01(elapsed / duration) * Math.PI)
        const away = seed > 0.5 ? 1 : -1
        add(bones.Head, -0.03, away * 0.22 * drift, 0, w)
        add(bones.Neck, 0, away * 0.08 * drift, 0, w)
        break
      }
      case IDLE_TV: { // looks up at the TV on the wall for a few seconds, then back to the table
        const bearing = input.tvBearing
        const yawTo = bearing ? Math.max(-1.1, Math.min(1.1, bearing[0])) : 0
        const pitchTo = bearing ? Math.max(-0.35, Math.min(0.1, bearing[1])) : -0.15
        // The head leads, the chest follows a little; a small nod at something on the screen midway.
        const look = smoothStep((elapsed - 0.15) / 0.7) * (1 - smoothStep((elapsed - (duration - 1.0)) / 0.8))
        const nod = pulse(elapsed, 2.4, 0.2, 0.45) * motion
        blendAxis(bones.Head, 1, yawTo * 0.55, look * w)
        blendAxis(bones.Neck, 1, yawTo * 0.25, look * w)
        add(bones.Chest, 0, yawTo * 0.12, 0, look * w)
        add(bones.Head, pitchTo * 0.6 + 0.06 * nod, 0, 0, look * w)
        add(bones.Neck, pitchTo * 0.3, 0, 0, look * w)
        // Sat back a touch, the hand on the TV side drawn back off the rail to rest on the edge.
        add(bones.Chest, -0.05, 0, 0, w)
        pose.bodyPosition[2] += 0.05 * w
        const tvHand = yawTo >= 0 ? pose.handL : pose.handR
        tvHand[2] += 0.09 * w
        tvHand[1] -= 0.015 * w
        handShape(pose, yawTo >= 0 ? 'L' : 'R', 'relaxed', w)
        break
      }
      case IDLE_STRETCH: { // a seated stretch: shoulders roll back, chest opens, the head tips to one side and then the other
        const roll = Math.sin(clamp01((elapsed - 0.2) / 1.3) * Math.PI)
        const tipA = Math.sin(clamp01((elapsed - 1.3) / 1.3) * Math.PI)
        const tipB = Math.sin(clamp01((elapsed - 2.5) / 1.3) * Math.PI)
        const first = state.idleVariant % 2 === 0 ? 1 : -1
        add(bones.ShoulderR, 0, 0, 0.09 * roll, w)
        add(bones.ShoulderL, 0, 0, -0.09 * roll, w)
        add(bones.Chest, -0.12 * roll, 0, 0, w)
        add(bones.Torso, -0.04 * roll, 0, 0, w)
        add(bones.Head, -0.1 * roll, 0, 0.2 * first * (tipA - tipB), w)
        add(bones.Neck, 0, 0, 0.08 * first * (tipA - tipB), w)
        // The hands stay on the rail, sliding back a little as the chest opens and the back presses into the chair.
        pose.handR[2] += 0.05 * roll * w
        pose.handL[2] += 0.05 * roll * w
        pose.bodyPosition[2] += 0.03 * roll * w
        break
      }
      default: { // fix the hat brim, push the glasses up, or scratch the head
        const wear = input.headwear ?? 'none'
        const tug = Math.sin(clamp01((elapsed - 0.7) / 0.9) * Math.PI) * motion
        const circle = elapsed * 9
        // Out at the side of the head (never across the eyes): the hat's brim
        // edge, the glasses' hinge at the temple, or the side of the crown.
        // Carried with the live head; the elbow hangs, the arm swings wide on the way.
        const spot: Vec3 = input.realistic
          // Realistic: a slow scratch of the jaw, hand low and in front, elbow down. (Round 11:
          // the wrist sits well below the chin so the fingertips land on the jawline; it used
          // to sit at chin height and the fingers covered the cheek and eye.)
          ? offset(anchors.chin, 0.1 + Math.cos(circle * 0.6) * 0.008 * motion, -0.2 + Math.sin(circle * 0.6) * 0.008 * motion, -0.15)
          : wear === 'hat'
          ? offset(anchors.chin, 0.24, 0.3 - 0.03 * tug, 0.1)
          : wear === 'glasses'
            ? offset(anchors.chin, 0.21, 0.1 + 0.02 * tug, 0.12)
            : offset(anchors.chin, 0.2 + Math.cos(circle) * 0.015 * motion, 0.27 + Math.sin(circle) * 0.015 * motion, 0.2)
        blendTo(pose.handR, spot, w)
        if (!input.realistic) aroundHead(pose.handR, w, 1)
        pose.headFollow = Math.max(pose.headFollow, w)
        pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.35 * w
        handShape(pose, 'R', wear === 'none' ? 'rub' : 'pinch', w)
        // Fingers up and in toward the head, palm to the temple.
        handFrame(pose, 'R', w, 0.7, input.realistic ? 0.85 : 1.1, 1.3)
        add(bones.Head, wear === 'hat' ? 0.06 : 0.1, -0.06, -0.06, w)
        break
      }
    }
  }

  // 7d. Somebody else scooped the pot: some clap, some nod, some grumble.
  if (input.otherWinner && !input.winner && !input.loser && !input.passedOut) {
    if (!Number.isFinite(state.reactionSince)) {
      state.reactionSince = time + state.random() * 0.5
      let kind = Math.floor(state.random() * 5)
      // A big pot (the table was heated) gets more grumbling than applause.
      if (input.tableHeat > 0.5 && kind === 0) kind = 3
      // The hero scooping it: a friendly table claps or nods more (avatarReactions).
      kind = pickWinnerReaction(kind, input.social, seed)
      // Realistic bodies: a nod (or a polite clap only toward the hero), no palms-up shrug.
      if (input.realistic && kind === 4) kind = 2
      // (Arms round: no clapping either, two hands meeting in the air over the rail; the nod says it.)
      if (input.realistic && kind === 0) kind = 1
      state.reactionKind = kind
    }
    const since = time - state.reactionSince
    // (A half-second onset: the hands turn palm to palm without a wrist snap.)
    const w = envelope(since, state.reactionKind >= 3 ? 2.8 : 2.4, 0.5, 0.6) * motion
    if (state.reactionKind === 0) {
      // Each player claps at their own tempo (a polite patter to a slow, sarcastic clap).
      const clap = 0.5 + 0.5 * Math.sin(since * (7 + 9 * seed))
      // (Realistic: a short, low, polite clap close to the rail.)
      const clapLow = input.realistic ? -0.14 : -0.05
      const clapWide = input.realistic ? 0.05 : 0.09
      blendTo(pose.handR, offset(anchors.chest, 0.05 + clapWide * clap, clapLow, -0.3), w)
      blendTo(pose.handL, offset(anchors.chest, -0.05 - clapWide * clap, clapLow, -0.3), w)
      // Open for the clap, but never splayed stiff.
      pose.fingerCurlR += (0.15 - pose.fingerCurlR) * w
      pose.fingerCurlL += (0.15 - pose.fingerCurlL) * w
      // Palms facing each other, fingers angled up.
      handShape(pose, 'R', 'clap', w)
      handShape(pose, 'L', 'clap', w)
      // (Fingers nearly parallel and the wrists a palm's width apart at the
      // meeting point: the palms touch instead of the fingers passing through each other.)
      handFrame(pose, 'R', w, -0.05, 0.65, 1.4)
      handFrame(pose, 'L', w, -0.05, 0.65, 1.4)
    } else if (state.reactionKind === 1) {
      // An approving nod, the chin tipping toward the winner's side.
      add(bones.Head, 0.14 * Math.max(0, Math.sin(since * 7)), 0, 0.05, w)
      add(bones.Chest, 0.03, 0, 0, w)
    } else if (state.reactionKind === 2) {
      add(bones.Head, 0.1, (input.realistic ? 0.1 : 0.25) * Math.sin(since * 9) * Math.exp(-since * 0.8), 0, w)
      add(bones.Chest, -0.08, 0, 0, w)
    } else if (state.reactionKind === 3) {
      // Sour grapes: sit back, a slow head shake (the cartoon rig folds its arms).
      if (!input.realistic) {
        const fold = smoothStep(since / 0.6) * w
        blendTo(pose.handR, FOLD_HAND_R(anchors), fold)
        blendTo(pose.handL, FOLD_HAND_L(anchors), fold)
        pose.fingerCurlR += (0.38 - pose.fingerCurlR) * fold
        pose.fingerCurlL += (0.38 - pose.fingerCurlL) * fold
        handShape(pose, 'R', 'loose', fold * 0.55)
        handShape(pose, 'L', 'loose', fold * 0.55)
        handFrame(pose, 'R', fold, 0.7, 0.1, 0.35)
        handFrame(pose, 'L', fold, 0.7, 0.1, 0.35)
        pose.elbowOut = Math.max(pose.elbowOut, 0.55 * fold)
      }
      add(bones.Chest, -0.14, 0, 0, w)
      add(bones.Head, 0.04, 0.16 * Math.sin(since * 4.2) * Math.exp(-since * 0.6), 0.05, w)
      pose.bodyPosition[2] += 0.07 * w
    } else {
      // "What can you do": a palms-up shrug with the head tipped.
      const rise = smoothStep(since / 0.35) * (1 - smoothStep((since - 1.5) / 0.5))
      add(bones.ShoulderR, 0, 0, 0.3, w * rise)
      add(bones.ShoulderL, 0, 0, -0.3, w * rise)
      add(bones.Head, 0.02, 0, -0.15, w)
      add(pose.handR, 0.1, 0.2, 0.06, w * rise)
      add(pose.handL, -0.1, 0.2, 0.06, w * rise)
      handShape(pose, 'R', 'open', w * rise * 0.9)
      handShape(pose, 'L', 'open', w * rise * 0.9)
      handFrame(pose, 'R', w * rise, -0.1, 0.5, 2.3)
      handFrame(pose, 'L', w * rise, -0.1, 0.5, 2.3)
    }
  } else {
    state.reactionSince = Number.NEGATIVE_INFINITY
  }

  // 8. Folded: sit back, eyes drifting off the action.
  if (input.folded && (!input.cueActive || input.cue === 'fold') && !input.winner) {
    const settle = smoothStep((time - state.foldedSince) / 0.9) * (input.cueActive ? foldHandoff : 1)
    add(bones.Chest, -0.16, 0, 0, settle)
    add(bones.Torso, -0.06, 0.08, 0, settle)
    add(bones.Head, 0.1, -0.12, 0.04, settle)
    if (input.realistic) {
      // Out of the hand: the forearms stay down, drawn back to the near side of the rail, hands
      // loose. (They used to cross their arms: the forearms went half through the chest, and it
      // was what most of the table did for most of every hand.)
      pose.handR[2] += 0.05 * settle
      pose.handL[2] += 0.05 * settle
      handShape(pose, 'R', 'relaxed', settle * 0.6)
      handShape(pose, 'L', 'relaxed', settle * 0.6)
    } else {
      // Arms crossed snug: each hand tucks in at the opposite elbow, the right
      // forearm resting on top of the left, elbows out a little at the sides.
      blendTo(pose.handR, FOLD_HAND_R(anchors), settle)
      blendTo(pose.handL, FOLD_HAND_L(anchors), settle)
      pose.fingerCurlR += (0.38 - pose.fingerCurlR) * settle
      pose.fingerCurlL += (0.38 - pose.fingerCurlL) * settle
      // Hands tucked over the opposite arm: loosely curled, wrists turned in.
      handShape(pose, 'R', 'loose', settle * 0.55)
      handShape(pose, 'L', 'loose', settle * 0.55)
      handFrame(pose, 'R', settle, 0.7, 0.1, 0.35)
      handFrame(pose, 'L', settle, 0.7, 0.1, 0.35)
      pose.elbowOut = Math.max(pose.elbowOut, 0.55 * settle)
    }
    pose.bodyPosition[2] += 0.08 * settle
  }

  // 8b. Table talk (see tableTalk.ts): a neighbour chats with another player. Both turn to face
  // each other (head leads, the spine follows; this replaces the random glance). The speaker nods
  // on the beats of speech and talks with one hand, palm up and lifted off the rail (the jaw flaps
  // in the face rig, which reads state.chatOn); the listener nods along, hands staying down, and
  // when the exchange ends in a joke gives a small laugh with a shoulder shake. Folded players
  // keep their hands down but still turn and talk. isFreeToChat gated it above.
  if (chatOn && chat) {
    const w = chatWeight(chat) * motion
    if (w > 0.001) {
      const yaw = Math.max(-1.3, Math.min(1.3, chat.yaw))
      blendAxis(bones.Torso, 1, yaw * 0.12, w)
      blendAxis(bones.Chest, 1, yaw * 0.2, w)
      blendAxis(bones.Neck, 1, yaw * 0.24, w)
      blendAxis(bones.Head, 1, yaw * 0.32, w)
      blendAxis(bones.Head, 0, -0.02, w * 0.7)
      if (chat.role === 'speak') {
        const talk = chatTalkAmount(chat) * w
        const beat = speechBeat(time, seed)
        add(bones.Head, 0.1 * beat, 0, 0.04 * Math.sin(time * 2.7 + seed * 5), talk)
        add(bones.Neck, 0.03 * beat, 0, 0, talk)
        add(bones.Chest, 0.02 * beat, 0, 0, talk)
        add(bones.ShoulderR, 0, 0, 0.03 * beat, talk)
        add(bones.ShoulderL, 0, 0, -0.03 * beat, talk)
        if (!input.folded && talk > 0.001) {
          // The hand on the listener's side (or the far one, by habit): palm up, forearm raised,
          // punching the beats. A fixed hand per player, so it never swaps mid-sentence.
          const toward = yaw >= 0 ? -1 : 1
          const side: 1 | -1 = seed > 0.5 ? toward : toward === 1 ? -1 : 1
          const letter: Side = side === 1 ? 'R' : 'L'
          const hand = side === 1 ? pose.handR : pose.handL
          // (Realistic: the hand just turns up off the rail as they talk, the forearm still leaning on it.)
          if (input.realistic) add(hand, 0.03 * side, 0.05 + 0.035 * beat, -0.03 * beat, talk)
          else add(hand, 0.05 * side + 0.02 * Math.sin(time * 2.1 + seed * 5), 0.17 + 0.07 * beat, -0.07 - 0.06 * beat, talk)
          add(side === 1 ? bones.WristR : bones.WristL, -0.1 - 0.2 * beat, 0, 0.18 * side * Math.sin(time * 3.1 + seed), talk)
          handShape(pose, letter, 'open', talk * 0.7)
          handFrame(pose, letter, talk, input.realistic ? 0.2 : -0.1, input.realistic ? 0.25 : 0.45, input.realistic ? 1.1 : 2.2)
        }
      } else {
        const nod = listenerNod(time, seed)
        add(bones.Head, 0.1 * nod, 0, 0.03 * Math.sin(time * 0.8 + seed), w)
        add(bones.Neck, 0.03 * nod, 0, 0, w)
        add(bones.Chest, 0.03, 0, 0, w)
      }
      // The punchline: a small laugh (the listener most of all), head back, shoulders bouncing.
      const laugh = chatLaughAmount(chat) * (chat.role === 'listen' ? 1 : 0.55) * w
      if (laugh > 0.001) {
        const bounce = Math.sin(chat.elapsed * 15 + seed * 6) * 0.5 + 0.5
        add(bones.Head, -0.2, 0.03 * Math.sin(chat.elapsed * 6), 0.06 * Math.sin(chat.elapsed * 4.2), laugh)
        add(bones.Chest, -0.07 + 0.05 * bounce, 0, 0, laugh)
        add(bones.ShoulderR, 0, 0, 0.14 * bounce, laugh)
        add(bones.ShoulderL, 0, 0, -0.14 * bounce, laugh)
        pose.bodyPosition[1] += 0.012 * bounce * laugh
      }
    }
  }

  // 8c. (Players alive round) All in, waiting for the cards: conviction sits back with the
  // chin up, looking across the table; nervous leans in over the rail, the fingers
  // drumming, with a glance down at the cards now and then (and the social sweat, avatarReactions,
  // still brings a hand to the mouth in bursts). Eased in and out, never stepped.
  {
    const hold = allInHoldGoal(state, input, reaction) ? 1 : 0
    state.allInHold = hold > state.allInHold
      ? Math.min(hold, state.allInHold + dt / 1.1)
      : Math.max(hold, state.allInHold - dt / 0.55)
    const w = smoothStep(state.allInHold) * motion
    if (w > 0.001 && state.allInStyle >= 0) {
      if (state.allInStyle === ALLIN_NERVOUS) {
        add(bones.Chest, 0.09, 0, 0, w)
        add(bones.ShoulderR, 0, 0, 0.04, w)
        add(bones.ShoulderL, 0, 0, -0.04, w)
        pose.bodyPosition[2] -= 0.035 * w
        // Both hands on the rail, the fingers drumming in runs (the right leads, the left echoes).
        const run = envelope(positiveModulo(time + seed * 5, 3.1), 2.0, 0.3, 0.4) * motion
        pose.handShapeR.drum = Math.max(pose.handShapeR.drum, run * w)
        pose.handShapeL.drum = Math.max(pose.handShapeL.drum, 0.6 * run * w)
        handShape(pose, 'R', 'flat', 0.3 * w)
        handShape(pose, 'L', 'flat', 0.3 * w)
        pose.handR[1] += 0.01 * w
        pose.handL[1] += 0.01 * w
        add(bones.WristR, -0.08, 0, 0, w)
        add(bones.WristL, -0.06, 0, 0, w)
        // A glance down at the cards every few seconds.
        const glance = envelope(positiveModulo(time + seed * 7, 4.3), 1.0, 0.2, 0.3) * motion
        add(bones.Head, 0.2 * glance, 0, 0, w)
        add(bones.Neck, 0.05 * glance, 0, 0, w)
      } else {
        // Conviction: sat back, hands quiet on the rail, chin up, a slow small nod now and then ("I'm good").
        const nod = Math.max(0, Math.sin(clamp01(positiveModulo(time + seed * 4, 7.5) / 1.1) * Math.PI)) * motion
        add(bones.Chest, -0.13, 0, 0, w)
        add(bones.Torso, -0.04, 0, 0, w)
        add(bones.Head, -0.06 + 0.07 * nod, 0, 0.03 * (seed < 0.5 ? 1 : -1), w)
        pose.bodyPosition[2] += 0.07 * w
      }
    }
  }

  // 9. Big bet elsewhere: hands off the rail, lean back — "whoa".
  const heatElapsed = time - state.heatSince
  // (Round 12: each seat notices the bet in its own beat, so the table does not flinch as one.)
  const startle = envelope(heatElapsed - (input.reducedMotion ? 0 : 0.06 + 0.3 * seed), 1.4, 0.14, 0.8) * input.tableHeat * motion
  if (startle > 0 && !input.acting && !input.cueActive && !quiet && input.realistic) {
    // Realistic bodies (Round 10): a real player barely moves at a big bet. The chin comes up,
    // a small sit-back and a breath in, a glance at the bettor (gaze), the hands stay put
    // and only tighten a little. The cartoon "hands fly off the rail" read as comical.
    const stake = startle * (0.7 + 0.3 * seed)
    add(bones.Chest, -0.07, 0, 0, stake)
    add(bones.Head, -0.06, 0, 0.03 * (seed < 0.5 ? 1 : -1), stake)
    add(bones.ShoulderR, 0, 0, 0.04, stake)
    add(bones.ShoulderL, 0, 0, -0.04, stake)
    pose.bodyPosition[2] += 0.03 * stake
    pose.fingerCurlR += 0.12 * stake
    pose.fingerCurlL += 0.12 * stake
  } else if (startle > 0 && !input.acting && !input.cueActive && !quiet) {
    add(bones.Chest, -0.16, 0, 0, startle)
    add(bones.Head, -0.14, 0, 0, startle)
    add(pose.handR, 0.06, 0.16, 0.12, startle)
    add(pose.handL, -0.06, 0.16, 0.12, startle)
    pose.bodyPosition[2] += 0.06 * startle
    pose.fingerCurlR = Math.max(Math.min(pose.fingerCurlR, 0.15), pose.fingerCurlR * (1 - 0.6 * startle))
    pose.fingerCurlL = Math.max(Math.min(pose.fingerCurlL, 0.15), pose.fingerCurlL * (1 - 0.6 * startle))
    // Hands fly off the rail, fingers spread, palms out.
    handShape(pose, 'R', 'open', startle * 0.7)
    handShape(pose, 'L', 'open', startle * 0.7)
    handFrame(pose, 'R', startle, -0.1, 0.35, 0.7)
    handFrame(pose, 'L', startle, -0.1, 0.35, 0.7)
  }

  // 10r / 11r. Realistic bodies (Rocketbox): real players are restrained. One small,
  // weighted reaction, eased in and out, the torso, shoulders and head moving with the
  // arm, then the hands settle back on the rail. (The cartoon rig's big arm gestures
  // below read as puppetry on real proportions.)
  // (Players alive round) The loss keeps drawing at a falling weight for a moment after the hand moves on.
  const loseMotion = motion * state.loseFade
  if ((input.loser || state.loseFade > 0) && input.realistic && Number.isFinite(state.loserSince)) {
    const motion = loseMotion
    // Round 10: each loser takes it in their own time (seats out of step), one clear beat with
    // the arm and the torso moving together, eased in and out, then the slump that stays.
    const e = time - state.loserSince - seed * 0.5
    // Every loss: a breath in, a long exhale, the shoulders dropping into a slump that stays.
    const sigh = envelope(e - 0.15, 1.6, 0.5, 0.9) * motion
    const slump = smoothStep((e - 1.0) / 1.4) * motion
    // (Round 11: a slump that reads from across the table: the chest caves, the shoulders
    // round and drop, the head hangs, and they sink back into the chair.)
    add(bones.Torso, 0.04 * slump, 0, 0)
    add(bones.Chest, -0.05 * sigh + 0.16 * slump, 0, 0)
    add(bones.ShoulderR, 0, 0, 0.06 * sigh - 0.09 * slump)
    add(bones.ShoulderL, 0, 0, -0.06 * sigh + 0.09 * slump)
    add(bones.Neck, 0.06 * slump, 0, 0)
    add(bones.Head, 0.14 * slump, 0, 0)
    pose.bodyPosition[1] -= 0.04 * slump
    pose.bodyPosition[2] += 0.04 * slump
    const side: 1 | -1 = seed < 0.5 ? 1 : -1
    const letter: Side = side === 1 ? 'R' : 'L'
    const hand = side === 1 ? pose.handR : pose.handL
    switch (state.loserStyle) {
      case 1: {
        // Leans right back with a long exhale (head back, then forward), hands sliding back
        // off the rail toward the lap.
        const g = envelope(e - 0.2, 3.6, 0.7, 0.9) * motion
        const exhale = pulse(e, 1.1, 0.4, 0.9) * motion
        add(bones.Chest, -0.2, 0, 0, g)
        add(bones.Torso, -0.07, 0, 0, g)
        add(bones.Head, -0.16 * exhale + 0.05, 0, 0.05 * side, g)
        // (Only back over the crown: any further or lower and the knuckles went into the padding.)
        add(pose.handR, 0.04, 0.035, 0.1, g)
        add(pose.handL, -0.04, 0.035, 0.1, g)
        pose.fingerCurlR += 0.1 * g
        pose.fingerCurlL += 0.1 * g
        pose.bodyPosition[2] += 0.12 * g
        break
      }
      case 2: {
        // "Ugh": one hand lifts off the rail and drops back, a slow head shake, then a look away
        // from the table.
        const g = envelope(e - 0.2, 3.2, 0.5, 0.8) * motion
        const lift = pulse(e, 0.75, 0.22, 0.4) * motion
        const shake = Math.sin((e - 0.4) * 6.2) * Math.exp(-Math.max(0, e - 0.4) * 0.9) * 0.13 * motion
        const away = smoothStep((e - 1.4) / 0.8) * -side
        add(hand, 0.07 * side * lift, 0.19 * lift, 0.05 * lift, g)
        handShape(pose, letter, 'open', 0.6 * lift * g)
        add(side === 1 ? bones.WristR : bones.WristL, -0.35 * lift, 0, 0, g)
        add(bones.Head, 0.05, shake + 0.3 * away, -0.04 * away, g)
        add(bones.Neck, 0, 0.1 * away, 0, g)
        add(bones.Chest, -0.03, 0.05 * away, 0, g)
        break
      }
      case 6: {
        // (Players alive round) Stares at the board: it lands and they freeze, the head turned to
        // the cards that beat them and tipped down to them, the hands gone still and slack on the
        // rail. A slow head shake, then they look away and let out a breath.
        const g = envelope(e - 0.1, 4.6, 0.45, 1.0) * motion
        const boardYaw = Math.atan2(-anchors.board[0], -anchors.board[2])
        const away = smoothStep((e - 3.3) / 0.9)
        const shake = Math.sin((e - 2.2) * 4.4) * envelope(e - 2.2, 1.4, 0.3, 0.5) * motion
        blendAxis(bones.Head, 1, boardYaw * 0.55 * (1 - away) + 0.09 * shake, g)
        blendAxis(bones.Neck, 1, boardYaw * 0.25 * (1 - away), g)
        add(bones.Head, 0.2 * (1 - away) - 0.04 * away, 0, 0, g)
        add(bones.Chest, 0.07 * (1 - away), boardYaw * 0.08 * (1 - away), 0, g)
        // Frozen: the fingers go slack, the hands drift a little toward the player.
        pose.fingerCurlR = pose.fingerCurlR * (1 - g) + 0.08 * g
        pose.fingerCurlL = pose.fingerCurlL * (1 - g) + 0.08 * g
        handShape(pose, 'R', 'relaxed', g)
        handShape(pose, 'L', 'relaxed', g)
        add(pose.handR, 0.01, -0.005, 0.05, g)
        add(pose.handL, -0.01, -0.005, 0.05, g)
        break
      }
      default: {
        // Tosses the hand away: the near hand goes to the cards, cocks, and flicks the back of the
        // fingers toward the middle (a dismissive brush), then comes back; the head turns off.
        const g = envelope(e - 0.25, 2.5, 0.45, 0.6) * motion
        const cock = smoothStep((e - 0.55) / 0.3) * (1 - smoothStep((e - 0.95) / 0.12))
        const flick = smoothStep((e - 0.95) / 0.16)
        blendTo(hand, offset(cards048, 0.1 * side, 0.05 + 0.04 * cock, 0.08 + 0.06 * cock - 0.16 * flick), g)
        add(side === 1 ? bones.WristR : bones.WristL, 0.4 * cock - 0.55 * flick, 0, 0, g)
        handShape(pose, letter, 'chipRest', g * (1 - flick))
        handShape(pose, letter, 'open', g * flick * 0.6)
        handFrame(pose, letter, g, 0.15, -0.15, 0.1)
        const away = smoothStep((e - 1.0) / 0.6) * -side
        add(bones.Head, 0.06, 0.22 * away, 0, g)
        add(bones.Chest, 0.05 + 0.05 * cock, 0.04 * away, 0, g)
        break
      }
    }
  }

  const winMotion = motion * state.winFade
  if ((input.winner || state.winFade > 0) && input.realistic && Number.isFinite(state.winnerSince)) {
    const motion = winMotion
    // Round 10: each winner starts in their own time, so a split pot never moves in sync.
    const sinceWin = time - state.winnerSince - 0.3 * seed
    // Rake: both hands reach out past the cards, cupped, and draw the pot in toward the
    // body (the payout chips fly over). The left hand trails the right a little.
    const rakeW = envelope(sinceWin, WINNER_RAKE_SECONDS + 0.4, 0.35, 0.55) * motion
    if (rakeW > 0) {
      const pullR = smoothStep((sinceWin - 0.3) / 0.75)
      const pullL = smoothStep((sinceWin - 0.38) / 0.75)
      // (Natural round: only as far as the arms go. Aimed further out, the hands stood still at full
      // stretch over the felt until the pull was half over, then jerked back.)
      const far: Vec3 = [
        cards048[0] + (anchors.board[0] - cards048[0]) * 0.07,
        cards048[1] + 0.055,
        cards048[2] + (anchors.board[2] - cards048[2]) * 0.07,
      ]
      const near = offset(cards048, 0, 0.045, 0.2)
      const sweep = (pull: number, x: number): Vec3 => [
        far[0] + (near[0] - far[0]) * pull + x,
        far[1] + 0.025 * Math.sin(pull * Math.PI),
        far[2] + (near[2] - far[2]) * pull,
      ]
      blendTo(pose.handR, sweep(pullR, 0.23 - 0.08 * pullR), rakeW)
      blendTo(pose.handL, sweep(pullL, -0.23 + 0.08 * pullL), rakeW)
      pose.fingerCurlR = pose.fingerCurlR * (1 - rakeW) + 0.4 * rakeW
      pose.fingerCurlL = pose.fingerCurlL * (1 - rakeW) + 0.4 * rakeW
      // Cupped hands, little fingers down on the felt like a rake.
      handShape(pose, 'R', 'grab', rakeW * 0.55)
      handShape(pose, 'R', 'chipRest', rakeW * 0.45)
      handShape(pose, 'L', 'grab', rakeW * 0.55)
      handShape(pose, 'L', 'chipRest', rakeW * 0.45)
      handFrame(pose, 'R', rakeW, -0.2, -0.12 - 0.12 * pullR, -0.25)
      handFrame(pose, 'L', rakeW, -0.2, -0.12 - 0.12 * pullL, -0.25)
      add(bones.Chest, 0.15 * (1 - pullR * 0.6), 0, 0, rakeW)
      add(bones.Head, 0.1 * (1 - pullR * 0.5), 0, 0, rakeW)
      pose.bodyPosition[2] -= 0.07 * (1 - pullR) * rakeW
    }
    const e = sinceWin - WINNER_RAKE_SECONDS
    // A satisfied lean back with an exhale under every beat (kept until the hand ends).
    const settle = smoothStep((e - 0.2) / 1.4) * motion
    add(bones.Chest, -0.06 * settle, 0, 0)
    add(bones.Torso, -0.03 * settle, 0, 0)
    add(bones.Head, -0.03 * settle, 0, 0)
    pose.bodyPosition[2] += 0.04 * settle
    // One beat, varied by seat and hand (see pickRealWinBeat): a nod and a grin, a small low
    // fist, squaring up the new chips, a lean back with a disbelieving head shake, or for a
    // huge pot one weighted fist pump.
    // Short beats: a gesture that hangs in the air reads as a statue.
    const g = envelope(e, REAL_WIN_BEAT_SECONDS[state.realWinBeat] ?? 2, 0.35, 0.6) * motion
    if (g > 0.001) {
      switch (state.realWinBeat) {
        case 0: {
          // Nod, nod: chin dips twice, a little head tilt; hands rest on the chips in front.
          const nod = (pulse(e, 0.4, 0.14, 0.3) + 0.75 * pulse(e, 0.95, 0.14, 0.35)) * motion
          add(bones.Head, 0.1 * nod, 0.06 * Math.sin(e * 1.1 + seed * 4), 0.07, g)
          add(bones.Neck, 0.04 * nod, 0, 0, g)
          blendTo(pose.handR, offset(cards048, 0.13, 0.045, 0.21), g * 0.8)
          blendTo(pose.handL, offset(cards048, -0.13, 0.045, 0.21), g * 0.8)
          handShape(pose, 'R', 'chipRest', g * 0.8)
          handShape(pose, 'L', 'chipRest', g * 0.8)
          break
        }
        case 1: {
          // A small fist, low and close (above the rail, not up in the air): it closes, gives
          // one short pull back toward the hip, then opens and drops back to the rail.
          const close = smoothStep((e - 0.05) / 0.3)
          const pull = pulse(e, 0.55, 0.12, 0.45) * motion
          const side: 1 | -1 = seed < 0.5 ? 1 : -1
          const fistHand = side === 1 ? pose.handR : pose.handL
          const fist = offset(side === 1 ? anchors.shoulderR : anchors.shoulderL, -0.08 * side, -0.33 - 0.05 * pull, -0.4 + 0.08 * pull)
          blendTo(fistHand, fist, g)
          handShape(pose, side === 1 ? 'R' : 'L', 'fist', g * close)
          handFrame(pose, side === 1 ? 'R' : 'L', g, 0.2, 0.25, 0.75)
          if (side === 1) pose.fingerCurlR = pose.fingerCurlR * (1 - g) + 0.9 * g * close
          else pose.fingerCurlL = pose.fingerCurlL * (1 - g) + 0.9 * g * close
          add(bones.Chest, 0.05 * pull, 0.05 * side, 0, g)
          add(bones.Head, 0.06 * pull, 0, -0.04 * side, g)
          add(side === 1 ? bones.ShoulderR : bones.ShoulderL, 0, 0, -0.04 * pull * side, g)
          break
        }
        case 2: {
          // Squaring up the winnings: both hands cup the new pile and tap it tidy twice,
          // eyes down on the chips.
          const tap = (pulse(e, 0.55, 0.1, 0.2) + pulse(e, 1.15, 0.1, 0.2) + 0.6 * pulse(e, 1.7, 0.1, 0.2)) * motion
          blendTo(pose.handR, offset(cards048, 0.11 - 0.025 * tap, 0.05, 0.2), g)
          blendTo(pose.handL, offset(cards048, -0.11 + 0.025 * tap, 0.05, 0.2), g)
          handShape(pose, 'R', 'grab', g * 0.7)
          handShape(pose, 'L', 'grab', g * 0.7)
          handFrame(pose, 'R', g, 0.5, -0.1, 0.6)
          handFrame(pose, 'L', g, 0.5, -0.1, 0.6)
          add(bones.Head, 0.2, 0, 0, g)
          add(bones.Chest, 0.1, 0, 0, g)
          pose.bodyPosition[2] -= 0.04 * g
          break
        }
        case 3: {
          // Sits right back with a long exhale and a slow, smiling head shake ("can't believe it").
          const shake = Math.sin(e * 5.2) * Math.exp(-e * 0.9) * 0.1 * motion
          add(bones.Chest, -0.1, 0, 0, g)
          add(bones.Torso, -0.04, 0, 0, g)
          add(bones.Head, -0.07, shake, 0.05 * (seed < 0.5 ? 1 : -1), g)
          add(pose.handR, 0.02, 0, 0.09, g)
          add(pose.handL, -0.02, 0, 0.09, g)
          pose.bodyPosition[2] += 0.06 * g
          break
        }
        case 5: {
          // (Players alive round) The smug nod: chin up, one slow deep nod at the table ("yeah"),
          // the head cocked, sat back a touch; one hand rests on the new chips, the other on the rail.
          const lift = smoothStep(e / 0.4)
          const nod = pulse(e, 0.85, 0.3, 0.7) * motion
          const side: 1 | -1 = seed < 0.5 ? 1 : -1
          add(bones.Head, -0.08 * lift + 0.17 * nod, 0.05 * side, 0.09 * side * lift, g)
          add(bones.Neck, -0.03 * lift + 0.05 * nod, 0, 0, g)
          add(bones.Chest, -0.07 * lift, 0.04 * side, 0, g)
          add(bones.Torso, -0.03 * lift, 0, 0, g)
          pose.bodyPosition[2] += 0.05 * lift * g
          const chipHand = side === 1 ? pose.handR : pose.handL
          blendTo(chipHand, offset(cards048, 0.14 * side, 0.045, 0.2), g * 0.85)
          handShape(pose, side === 1 ? 'R' : 'L', 'chipRest', g * 0.85)
          break
        }
        case 6: {
          // (Players alive round) The big rake: both arms go out wide round the whole pile and draw
          // it in, the chest over it, then a pat on top and a look up with a grin.
          const out = smoothStep(e / 0.45)
          const pull = smoothStep((e - 0.45) / 1.1)
          const pat = (pulse(e, 1.85, 0.08, 0.18) + 0.7 * pulse(e, 2.15, 0.08, 0.18)) * motion
          const reachX = 0.36 - 0.22 * pull
          const towardBoard = 0.08 * (1 - pull)
          const base: Vec3 = [
            cards048[0] + (anchors.board[0] - cards048[0]) * towardBoard,
            cards048[1] + 0.05 + 0.02 * Math.sin(pull * Math.PI) - 0.01 * pat,
            cards048[2] + (anchors.board[2] - cards048[2]) * towardBoard + 0.2 * pull,
          ]
          blendTo(pose.handR, offset(base, reachX * out, 0, 0), g)
          blendTo(pose.handL, offset(base, -reachX * out, 0, 0), g)
          for (const letter of ['R', 'L'] as const) {
            handShape(pose, letter, 'cup', g * 0.7)
            handShape(pose, letter, 'flat', g * 0.3)
            handFrame(pose, letter, g, 0.55 - 0.3 * pull, -0.15, 0.85 - 0.5 * pull)
          }
          pose.fingerCurlR = pose.fingerCurlR * (1 - g) + 0.3 * g
          pose.fingerCurlL = pose.fingerCurlL * (1 - g) + 0.3 * g
          pose.elbowOut = Math.max(pose.elbowOut, 0.45 * g * (1 - pull))
          const up = smoothStep((e - 2.2) / 0.4)
          add(bones.Chest, 0.15 * (1 - pull * 0.5) - 0.06 * up, 0, 0, g)
          add(bones.Head, 0.16 * (1 - up) - 0.06 * up, 0, 0, g)
          pose.bodyPosition[2] -= 0.06 * (1 - pull) * g
          break
        }
        default: {
          // Huge pot: one weighted fist pump. The fist comes up low in front of the ribs, the forearm
          // rising off the rail, one hard pull back with the whole torso, then the arm relaxes.
          // (Natural round, filmed: it was held up beside the shoulder with the arm folded in half, and
          // hung there for over a second with hardly a pull in it.)
          const up = smoothStep(e / 0.32)
          const pump = pulse(e, 0.66, 0.2, 0.55) * motion
          const side: 1 | -1 = seed < 0.5 ? 1 : -1
          const fistHand = side === 1 ? pose.handR : pose.handL
          blendTo(fistHand, offset(side === 1 ? anchors.shoulderR : anchors.shoulderL, -0.12 * side, -0.3 + 0.03 * up - 0.13 * pump, -0.62 + 0.2 * pump), g)
          handShape(pose, side === 1 ? 'R' : 'L', 'fist', g)
          handFrame(pose, side === 1 ? 'R' : 'L', g, 0.15, 0.45, 0.85)
          if (side === 1) pose.fingerCurlR = pose.fingerCurlR * (1 - g) + g
          else pose.fingerCurlL = pose.fingerCurlL * (1 - g) + g
          add(bones.Chest, 0.12 * pump - 0.04 * up, 0.06 * side, 0, g)
          add(bones.Head, 0.08 * pump - 0.05 * up, 0, 0, g)
          add(side === 1 ? bones.ShoulderR : bones.ShoulderL, 0, 0, (0.04 * up - 0.07 * pump) * side, g)
          pose.bodyPosition[2] -= 0.03 * pump * g
          break
        }
      }
    }
  }

  // 10. Lost the showdown: each loser reacts in their own time and way —
  // a facepalm, a slump into the chair, or a head-shaking shrug.
  if (input.loser && !input.realistic) {
    const elapsed = time - state.loserSince - seed * 0.7
    const shake = envelope(elapsed, 1.3, 0.1, 0.5) * Math.sin(elapsed * 16) * motion
    const settle = smoothStep((elapsed - 0.5) / 0.7)
    // (The realistic-only big losses map onto the cartoon ones: head in hands, and the slump.)
    const style = state.loserStyle === 5 ? 3 : state.loserStyle === 6 ? 1 : state.loserStyle
    if (style === 3) {
      // A bad beat: head sinks into both hands, elbows on the rail, a slow
      // disbelieving shake inside them.
      const sink = smoothStep((elapsed - 0.15) / 0.6)
      const slowShake = Math.sin(elapsed * 3.4) * envelope(elapsed - 0.8, 2.2, 0.4, 0.6) * motion
      add(bones.Chest, 0.2 * sink, 0, 0)
      add(bones.Head, 0.2 * sink, 0.12 * slowShake, 0.03 * slowShake)
      add(bones.Neck, 0.06 * sink, 0.05 * slowShake, 0)
      // Heels of the hands at the sides of the jaw, fingers up the temples:
      // laid out round the resting head, the arm solve carries them with the
      // live (sinking) head (headFollow). Out wide of the cheeks so the hands
      // never cover the face or the glasses; under a hat brim the fingers stay
      // lower and curled so they never reach it. Swung out on the way up.
      const brim = input.headwear === 'hat' ? 1 : 0
      const up = -0.07 - 0.03 * brim
      blendTo(pose.handR, offset(anchors.chin, 0.19, up, 0.14), sink)
      blendTo(pose.handL, offset(anchors.chin, -0.19, up, 0.14), sink)
      aroundHead(pose.handR, sink, 1)
      aroundHead(pose.handL, sink, -1)
      pose.headFollow = Math.max(pose.headFollow, sink)
      pose.fingerCurlR = pose.fingerCurlR * (1 - sink) + (0.3 + 0.15 * brim) * sink
      pose.fingerCurlL = pose.fingerCurlL * (1 - sink) + (0.3 + 0.15 * brim) * sink
      handShape(pose, 'R', 'rub', sink)
      handShape(pose, 'L', 'rub', sink)
      handFrame(pose, 'R', sink, -0.15, 1.45, 1.5)
      handFrame(pose, 'L', sink, -0.15, 1.45, 1.5)
      pose.bodyPosition[2] -= 0.05 * sink
    } else if (style === 4) {
      // Frustration: the flat hand winds up high and slaps the rail twice
      // (a ~0.2s wind-up, a ~0.12s strike that lands on the cushion), the
      // chest and shoulder driving each strike, the head shaking.
      const slap = railSlap(elapsed) * motion
      const raise = envelope(elapsed, 1.9, 0.2, 0.4)
      const rail = anchors.railR
      blendTo(pose.handR, offset(rail, 0.02, 0.44 - 0.54 * slap, -0.06), raise)
      handShape(pose, 'R', 'flat', raise)
      handFrame(pose, 'R', raise, 0.1, 0.25 - 0.35 * slap, 0)
      add(bones.Chest, 0.04 + 0.16 * slap, 0.05 * slap, 0)
      add(bones.Head, 0.08 + 0.1 * slap, 0.3 * shake, 0)
      add(bones.ShoulderR, 0, 0, (0.14 - 0.2 * slap) * raise)
    } else if (style === 0) {
      add(bones.Head, 0.08 + 0.22 * settle, 0.1 * shake, 0)
      add(bones.Chest, 0.16 * settle, 0, 0)
      blendTo(pose.handR, offset(anchors.chin, 0.02, 0.2, -0.1), settle)
      pose.fingerCurlR = pose.fingerCurlR * (1 - settle) + 0.15 * settle
      // Facepalm: the flat hand over the eyes, fingers up.
      handShape(pose, 'R', 'flat', settle)
      handFrame(pose, 'R', settle, 0.55, 1.35, 1.35)
    } else if (style === 1) {
      add(bones.Head, 0.08, 0.24 * shake, 0)
      add(bones.Chest, -0.12 * settle, 0, 0)
      add(bones.Head, -0.16 * settle, 0, 0)
      add(pose.handR, 0.04, -0.14, 0.24, settle)
      add(pose.handL, -0.04, -0.14, 0.24, settle)
      pose.bodyPosition[2] += 0.08 * settle
    } else {
      const shrug = envelope(elapsed, 2.2, 0.3, 0.6)
      add(bones.Head, 0, 0.3 * shake, 0.12 * shrug)
      add(bones.ShoulderR, 0, 0, 0.18 * shrug)
      add(bones.ShoulderL, 0, 0, -0.18 * shrug)
      blendTo(pose.handR, offset(anchors.shoulderR, 0.28, -0.12, -0.3), shrug)
      blendTo(pose.handL, offset(anchors.shoulderL, -0.28, -0.12, -0.3), shrug)
      add(bones.WristR, 0, 0, -0.7 * shrug)
      add(bones.WristL, 0, 0, 0.7 * shrug)
      pose.fingerCurlR *= 1 - shrug
      pose.fingerCurlL *= 1 - shrug
      // Palms up and open: what can you do.
      handShape(pose, 'R', 'open', shrug * 0.6)
      handShape(pose, 'L', 'open', shrug * 0.6)
      handFrame(pose, 'R', shrug, -0.1, 0.25, 2.7)
      handFrame(pose, 'L', shrug, -0.1, 0.25, 2.7)
    }
    // Then a long exhale and a slump: shoulders rise on the sigh, drop, and
    // the whole body sinks into the chair.
    const sigh = envelope(elapsed - 1.1, 1.3, 0.45, 0.7) * motion
    const slump = smoothStep((elapsed - 1.6) / 1.1)
    add(bones.Chest, -0.06 * sigh + 0.12 * slump, 0, 0)
    add(bones.ShoulderR, 0, 0, 0.1 * sigh - 0.08 * slump)
    add(bones.ShoulderL, 0, 0, -0.1 * sigh + 0.08 * slump)
    add(bones.Head, 0.1 * slump, 0, 0.04 * slump)
    pose.handR[1] -= 0.03 * slump
    pose.handL[1] -= 0.03 * slump
    pose.bodyPosition[1] -= 0.04 * settle + 0.03 * slump
    pose.bodyPosition[2] += 0.05 * slump
  }

  // 11. Winner: a quick crouch of anticipation, pop up out of the seat into
  // their celebration, then settle back into a smug lean in the chair.
  if (input.winner && !input.realistic) {
    // First rake the pot in with both arms (as the payout chips fly over),
    // then celebrate.
    const sinceWin = time - state.winnerSince
    const rakeW = envelope(sinceWin, WINNER_RAKE_SECONDS + 0.25, 0.22, 0.3) * motion
    if (rakeW > 0) {
      const pull = smoothStep((sinceWin - 0.3) / 0.65)
      const far: Vec3 = [
        cards048[0] + (anchors.board[0] - cards048[0]) * 0.3,
        cards048[1] + 0.06,
        cards048[2] + (anchors.board[2] - cards048[2]) * 0.3,
      ]
      const near = offset(cards048, 0, 0.06, 0.25)
      const sweep: Vec3 = [far[0] + (near[0] - far[0]) * pull, far[1], far[2] + (near[2] - far[2]) * pull]
      blendTo(pose.handR, offset(sweep, 0.2, 0, 0), rakeW)
      blendTo(pose.handL, offset(sweep, -0.2, 0, 0), rakeW)
      add(bones.WristR, 0.3, 0, 0, rakeW)
      add(bones.WristL, 0.3, 0, 0, rakeW)
      pose.fingerCurlR = pose.fingerCurlR * (1 - rakeW) + 0.5 * rakeW
      pose.fingerCurlL = pose.fingerCurlL * (1 - rakeW) + 0.5 * rakeW
      // Raking arms: fingers hooked, palms drawing toward the body.
      handShape(pose, 'R', 'chipRest', rakeW)
      handShape(pose, 'L', 'chipRest', rakeW)
      handFrame(pose, 'R', rakeW, -0.1, -0.12 - 0.2 * pull, 0)
      handFrame(pose, 'L', rakeW, -0.1, -0.12 - 0.2 * pull, 0)
      add(bones.Chest, 0.24 * (1 - pull * 0.6), 0, 0, rakeW)
      // Eyes up and grinning at the table while the arms pull the pot in.
      add(bones.Head, -0.1, 0, 0, rakeW)
      pose.bodyPosition[2] -= 0.12 * (1 - pull) * rakeW
    }
    const elapsed = sinceWin - WINNER_RAKE_SECONDS
    const antic = envelope(elapsed, 0.3, 0.08, 0.18) * motion
    const rise = smoothStep((elapsed - 0.1) / 0.3)
    const hop = Math.max(0, Math.sin(clamp01((elapsed - 0.12) / 0.45) * Math.PI)) * motion
    // A second beat after the celebration (see pickWinFlair) before the smug lounge.
    const flairKind = state.winFlair
    const loungeAt = flairKind === 0 ? 3.2 : flairKind === 2 ? POINT_START_SECONDS + POINT_LOUNGE_SECONDS : 4.5
    const lounge = smoothStep((elapsed - loungeAt) / 1.2) * motion
    const beat = time * 6 + seed * 10
    add(bones.Chest, 0.14 * antic, 0, 0)
    add(bones.Head, 0.08 * antic, 0, 0)
    pose.bodyPosition[1] -= 0.05 * antic
    add(bones.Chest, -0.18, 0, 0, rise)
    add(bones.Head, -0.16, 0, 0, rise)
    switch (input.celebration) {
      case 'victory': {
        // Both arms up, a triumphant bounce, then hands laced behind the head.
        const up = rise * (1 - lounge)
        blendTo(pose.handR, offset(anchors.shoulderR, 0.22, 0.7 + 0.05 * Math.sin(beat) * motion, -0.08), up)
        blendTo(pose.handL, offset(anchors.shoulderL, -0.22, 0.7 + 0.05 * Math.sin(beat + 1) * motion, -0.08), up)
        blendTo(pose.handR, behindHead(anchors, 1), lounge)
        blendTo(pose.handL, behindHead(anchors, -1), lounge)
        aroundHead(pose.handR, lounge, 1)
        aroundHead(pose.handL, lounge, -1)
        pose.elbowUp = Math.max(pose.elbowUp, lounge)
        add(bones.Head, 0.06 * Math.sin(beat * 0.5) * up * motion, 0, 0)
        pose.fingerCurlR = 0.12 + 0.3 * lounge
        pose.fingerCurlL = 0.12 + 0.3 * lounge
        // Open hands thrown up (palms toward the ceiling's far side), then laced behind the head.
        handShape(pose, 'R', 'open', up * 0.9)
        handShape(pose, 'L', 'open', up * 0.9)
        handShape(pose, 'R', 'loose', lounge * 0.8)
        handShape(pose, 'L', 'loose', lounge * 0.8)
        handFrame(pose, 'R', up, -0.15, 1.25, 0.5)
        handFrame(pose, 'L', up, -0.15, 1.25, 0.5)
        break
      }
      case 'fist_pump': {
        // Snappy pumps: a quick punch up, a slower pull down, chest and head
        // driving with each one.
        const phase = positiveModulo(elapsed * 2.1 + seed, 1)
        const punch = (phase < 0.22 ? smoothStep(phase / 0.22) : 1 - smoothStep((phase - 0.22) / 0.78)) * motion
        const pumping = rise * (1 - lounge)
        blendTo(pose.handR, offset(anchors.shoulderR, 0.2, 0.3 + 0.42 * punch, -0.24), pumping)
        blendTo(pose.handR, behindHead(anchors, 1), lounge)
        blendTo(pose.handL, behindHead(anchors, -1), lounge)
        aroundHead(pose.handR, lounge, 1)
        aroundHead(pose.handL, lounge, -1)
        pose.elbowUp = Math.max(pose.elbowUp, lounge)
        blendTo(pose.handL, offset(anchors.chest, 0.08, -0.08, -0.26), pumping * 0.6)
        add(bones.Chest, 0.1 * punch * pumping, 0.06 * punch * pumping, 0)
        add(bones.Head, -0.08 * punch * pumping, 0, 0)
        add(bones.WristR, -0.3 * punch * pumping, 0, 0)
        pose.fingerCurlR = 1 - 0.6 * lounge
        pose.fingerCurlL = 0.6
        handShape(pose, 'R', 'fist', pumping)
        handShape(pose, 'R', 'loose', lounge * 0.8)
        handShape(pose, 'L', 'fist', pumping * 0.6)
        handShape(pose, 'L', 'loose', lounge * 0.8)
        handFrame(pose, 'R', pumping, -0.1, 0.5, 0.9)
        handFrame(pose, 'L', pumping * 0.6, 0.2, 0.2, 0.9)
        break
      }
      case 'slow_clap': {
        // A deliberate, sarcastic clap: the hands swing open slowly and come together
        // fast, a beat each (slapClap), out in front of the chest and below the chin so
        // the face stays clear. Wide enough apart between beats that the clap reads.
        const clap = slapClap(time * 0.68 + seed) * motion
        const meet = 1 - clap
        blendTo(pose.handR, offset(anchors.chest, 0.05 + 0.15 * clap, -0.04 + 0.03 * clap, -0.4), rise)
        blendTo(pose.handL, offset(anchors.chest, -0.05 - 0.15 * clap, -0.04 + 0.03 * clap, -0.4), rise)
        // The head dips on each clap.
        add(bones.Head, 0.06 * meet * meet * meet, 0, 0, rise)
        add(bones.Chest, 0.02 * meet, 0, 0, rise)
        pose.fingerCurlR = 0.12
        pose.fingerCurlL = 0.12
        handShape(pose, 'R', 'clap', rise)
        handShape(pose, 'L', 'clap', rise)
        handFrame(pose, 'R', rise, -0.05, 0.7, 1.4)
        handFrame(pose, 'L', rise, -0.05, 0.7, 1.4)
        break
      }
      case 'wave':
      default: {
        const wave = Math.sin(time * 8) * motion
        // Arm up and out beside the head (not a salute), hand swinging.
        blendTo(pose.handR, offset(anchors.shoulderR, 0.44 + 0.12 * wave, 0.74, -0.16), rise * (1 - lounge * 0.5))
        add(bones.WristR, 0, 0, 0.4 * wave, rise)
        add(bones.Head, 0, 0, -0.06 * wave, rise)
        pose.fingerCurlR = 0.06
        handShape(pose, 'R', 'open', rise)
        handFrame(pose, 'R', rise, -0.25, 1.2, 0.15)
        break
      }
    }
    // The flair holds until the lounge takes over (it never hands back to the
    // celebration underneath, which would re-raise the arms).
    const flairStart = flairKind === 2 ? POINT_START_SECONDS : 2.5
    const flair = flairKind === 0 ? 0 : smoothStep((elapsed - flairStart) / (flairKind === 2 ? 0.3 : 0.45)) * motion
    if (flair > 0.001) {
      const fe = elapsed - flairStart
      // The pointing beat uses whichever hand is on the pot's side (see winnerPointsLeft).
      const pointLeft = flairKind === 2 && winnerPointsLeft(anchors, seed)
      if (flairKind !== 1) {
        // One-handed beats: the other hand drops back to the rail from the celebration.
        if (pointLeft) {
          pose.handR[0] += (restRx - pose.handR[0]) * flair
          pose.handR[1] += (restRy - pose.handR[1]) * flair
          pose.handR[2] += (restRz - pose.handR[2]) * flair
          handShape(pose, 'R', 'relaxed', flair)
          pose.frameR[0] *= 1 - flair
          pose.fingerCurlR = pose.fingerCurlR * (1 - flair) + rest.curlR * flair
        } else {
          pose.handL[0] += (restLx - pose.handL[0]) * flair
          pose.handL[1] += (restLy - pose.handL[1]) * flair
          pose.handL[2] += (restLz - pose.handL[2]) * flair
          handShape(pose, 'L', 'relaxed', flair)
          pose.frameL[0] *= 1 - flair
          pose.fingerCurlL = pose.fingerCurlL * (1 - flair) + rest.curlL * flair
        }
      }
      if (flairKind === 1) {
        // Lean back and laugh: head thrown back, shoulders bouncing, a hand slapping the rail.
        const bounce = (Math.sin(fe * 14) * 0.5 + 0.5) * (1 - 0.4 * smoothStep((fe - 0.8) / 1.2))
        const slap = Math.max(0, Math.sin(fe * 7)) * motion
        add(bones.Chest, -0.26 + 0.09 * bounce, 0, 0, flair)
        add(bones.Torso, -0.05, 0, 0, flair)
        add(bones.Head, -0.34, 0.05 * Math.sin(fe * 5), 0.12 * Math.sin(fe * 3.7), flair)
        add(bones.ShoulderR, 0, 0, 0.24 * bounce, flair)
        add(bones.ShoulderL, 0, 0, -0.24 * bounce, flair)
        // The right hand slaps the rail out at its own side; the left holds the belly.
        // (Slap out past the shoulder, belly hand on its own side and in
        // against the body: the two never meet, whatever the rest style.)
        blendTo(pose.handR, offset(anchors.shoulderR, 0.15, anchors.railR[1] - anchors.shoulderR[1] + 0.12 - 0.12 * slap, anchors.railR[2] - anchors.shoulderR[2] - 0.06), flair)
        blendTo(pose.handL, offset(anchors.chest, -0.08, -0.3, 0.05), flair)
        pose.bodyPosition[2] += 0.08 * flair
        handShape(pose, 'R', 'flat', flair)
        handShape(pose, 'L', 'loose', flair * 0.8)
        handFrame(pose, 'R', flair, 0.1, 0.05 - 0.15 * slap, 0)
        handFrame(pose, 'L', flair, 0.9, 0.2, 0.4)
        pose.bodyPosition[1] += 0.02 * bounce * flair
      } else if (flairKind === 2) {
        // Point at the pot coming their way ("that's mine"). The pot is metres past
        // the end of the arm, so the read comes from the shape of the gesture: the
        // arm on the pot's side (never across the chest) winds up (fist cocked back
        // beside the shoulder, elbow raised, shoulder turned away), snaps out dead
        // straight at about shoulder height along the line to the pot (a little
        // above it, over the chips rather than down at the player's own cards,
        // the shoulder and chest driving through), stabs twice, taps the air toward
        // the chips twice more and holds, the eyes locked on the pot (the face
        // director, see winnerPointFocus) and the head level on it.
        const side: Side = pointLeft ? 'L' : 'R'
        const outward = pointLeft ? -1 : 1
        const hand = pointLeft ? pose.handL : pose.handR
        const sh = pointLeft ? anchors.shoulderL : anchors.shoulderR
        const stab = (pulse(fe, 0.96, 0.07, 0.2) + pulse(fe, 1.3, 0.07, 0.2)) * motion
        const tap = (pulse(fe, 1.72, 0.06, 0.15) + pulse(fe, 1.96, 0.06, 0.15)) * 0.5 * motion
        const jab = stab + tap
        // Wind-up (fist drawn back and up), then the thrust.
        const thrust = smoothStep((fe - 0.62) / 0.2)
        const wind = 1 - thrust
        const bx = anchors.board[0] - sh[0]
        const by = anchors.board[1] - sh[1]
        const bz = anchors.board[2] - sh[2]
        const toPot = Math.hypot(bx, by, bz) || 1
        // The aim: the line to the pot, flattened and tipped up several degrees
        // (a hand pointing straight at a viewer across the table reads at chest height otherwise).
        const ux = bx / toPot
        const uy = (by / toPot) * 0.25 + 0.15
        const uz = bz / toPot
        const reach = 0.72 + 0.07 * stab + 0.03 * tap
        const gx = (outward * 0.13) * wind + ux * reach * thrust
        const gy = 0.15 * wind + uy * reach * thrust + 0.02 * stab - 0.05 * tap
        const gz = -0.04 * wind + uz * reach * thrust
        blendTo(hand, offset(sh, gx, gy, gz), flair)
        if (pointLeft) pose.fingerCurlL = pose.fingerCurlL * (1 - flair) + 0.8 * flair
        else pose.fingerCurlR = pose.fingerCurlR * (1 - flair) + 0.8 * flair
        handShape(pose, side, 'point', flair)
        // Yaw toward the midline is -x for the right hand, +x for the left.
        const lineX = ux * reach
        handFrame(pose, side, flair, Math.atan2(-outward * lineX, -uz * reach), Math.atan2(uy, Math.hypot(ux, uz)) + 0.45 * wind, 1.15)
        // The raised elbow of the wind-up (the arm IK lifts it only while the hand is high).
        pose.elbowUp = Math.max(pose.elbowUp, 0.9 * wind * flair)
        // Shoulder and chest wind away, then drive through toward the pot and lean in.
        const turn = (thrust - 0.8 * wind + 0.15 * stab) * outward
        add(bones.Torso, 0, 0.13 * turn, 0, flair)
        add(bones.Chest, 0.05 * thrust + 0.05 * stab - 0.04 * wind, 0.07 * turn, 0, flair)
        pose.bodyPosition[2] -= 0.05 * thrust * flair
        // The head comes down off the celebration's chin-up and stays level on the pot,
        // turned back against the shoulder drive.
        add(bones.Head, 0.07 - 0.02 * stab, -0.1 * turn, 0, flair)
      } else {
        // The pull-down: a fist raised high, then yanked down to the chest, "yes!",
        // held there with a couple of little shakes.
        const pull = smoothStep(fe / 0.4) * (1 - smoothStep((fe - 0.55) / 0.22))
        const pulled = smoothStep((fe - 0.55) / 0.22)
        const shakeFist = Math.sin(fe * 22) * 0.015 * pulled * (1 - smoothStep((fe - 1.3) / 0.4)) * motion
        blendTo(pose.handR, offset(anchors.shoulderR, 0.1, 0.38 * pull - 0.24 * pulled + shakeFist, -0.28 + 0.06 * pulled), flair)
        pose.fingerCurlR = pose.fingerCurlR * (1 - flair) + flair
        handShape(pose, 'R', 'fist', flair)
        handFrame(pose, 'R', flair, -0.1, 0.5, 0.9)
        add(bones.Chest, 0.16 * pulled * (1 - smoothStep((fe - 1.2) / 0.6)), 0, 0, flair)
        add(bones.Head, -0.12 * pull + 0.06 * pulled, 0, 0, flair)
        add(bones.WristR, -0.2 * pull, 0, 0, flair)
      }
    }
    if (flair > 0.001 && lounge > 0.001) {
      // Every flair ends in the smug lounge, hands laced behind the head.
      blendTo(pose.handR, behindHead(anchors, 1), lounge)
      blendTo(pose.handL, behindHead(anchors, -1), lounge)
      aroundHead(pose.handR, lounge, 1)
      aroundHead(pose.handL, lounge, -1)
      pose.elbowUp = Math.max(pose.elbowUp, lounge)
      handShape(pose, 'R', 'loose', lounge * 0.8)
      handShape(pose, 'L', 'loose', lounge * 0.8)
      pose.frameR[0] *= 1 - lounge
      pose.frameL[0] *= 1 - lounge
    }
    pose.bodyPosition[1] += 0.14 * rise * (1 - lounge) + 0.16 * hop
    pose.bodyPosition[2] += 0.08 * rise + 0.08 * lounge
    add(bones.Chest, -0.14 * lounge, 0, 0)
    add(bones.Torso, -0.06 * lounge, 0.05 * lounge, 0)
  }

  // 12. Drunkenness: a loose, circling sway that grows with every drink, a
  // head that lags behind the body, and hiccups once they are a few deep.
  const drunkLevel = input.drunkLevel ?? 0
  const drunk = clamp01(drunkLevel / 10)
  if (drunk > 0 && !input.passedOut) {
    const amp = Math.pow(drunk, 0.8) * motion
    const phase = time * (0.8 + drunk * 0.5) + seed * 9
    const swayX = Math.sin(phase)
    const swayZ = Math.cos(phase * 0.83 + 1.3)
    const lag = Math.sin(phase - 0.9)
    const loll = Math.sin(time * 1.35 + seed * 4)
    add(bones.Torso, 0.05 * swayZ * amp, 0.05 * swayX * amp, 0.17 * swayX * amp)
    add(bones.Chest, 0.06 * drunk, 0, 0.07 * lag * amp)
    add(bones.Neck, 0, 0, 0.08 * lag * amp)
    add(bones.Head, 0.07 * drunk + 0.06 * loll * amp, 0.1 * swayX * amp, 0.2 * lag * amp)
    pose.bodyPosition[0] += 0.03 * swayX * amp
    pose.handR[0] += 0.04 * swayX * amp
    pose.handL[0] += 0.04 * swayX * amp
    if (drunkLevel >= 3) {
      // A sharp hiccup: shoulders jump, head snaps back, then it all settles.
      const period = 4.6 - drunk * 1.6 + seed * 1.5
      const since = positiveModulo(time + seed * 13, period)
      const hiccup = (since < 0.07 ? since / 0.07 : Math.exp(-(since - 0.07) * 8)) * motion * (0.6 + 0.4 * drunk)
      add(bones.Chest, -0.12 * hiccup, 0, 0)
      add(bones.Head, -0.16 * hiccup, 0, 0)
      add(bones.ShoulderR, 0, 0, 0.14 * hiccup)
      add(bones.ShoulderL, 0, 0, -0.14 * hiccup)
      pose.bodyPosition[1] += 0.05 * hiccup
    }
  }

  // 13. Drinking: grab the glass, lift it to the mouth, tip the head back, set it down.
  if (input.drinkElapsed !== null && input.drinkElapsed !== undefined && !input.passedOut) {
    const elapsed = input.drinkElapsed
    // One continuous motion: the ramps overlap (the hand is already rising
    // toward the mouth while it closes on the glass, and starts back to the rail
    // while the glass is still coming down), not grab, then lift, then tip.
    const holding = smoothStep(elapsed / 0.55) * (1 - smoothStep((elapsed - (DRINK_SECONDS - 0.6)) / 0.55))
    const lift = smoothStep((elapsed - 0.3) / 1.0) * (1 - smoothStep((elapsed - (DRINK_SECONDS - 1.25)) / 0.95))
    // The glass sits on the felt to the player's left, so the left hand takes
    // it (no arm across the body). Raised, the fist stays on its own side
    // just below and in front of the mouth; the renderer (placeDrinkProp)
    // then puts the hand exactly on the glass whose rim is at the lips.
    blendTo(pose.handL, offset(anchors.drinkRest, 0.04, 0.1, 0.04), holding)
    blendTo(pose.handL, offset(anchors.chin, -0.1, -0.22, -0.02), lift)
    add(bones.Head, -0.3 * lift, 0, 0)
    add(bones.Chest, -0.08 * lift, 0, 0)
    // The swallow (a small throat bob as the glass comes down) and a satisfied exhale.
    const swallow = pulse(elapsed, DRINK_SECONDS - 0.95, 0.09, 0.28) * motion
    const sigh = envelope(elapsed - (DRINK_SECONDS - 0.7), 0.9, 0.25, 0.4) * motion
    add(bones.Neck, 0.06 * swallow, 0, 0)
    add(bones.Head, 0.04 * swallow, 0, 0)
    add(bones.Chest, -0.04 * sigh, 0, 0)
    add(bones.ShoulderR, 0, 0, 0.05 * sigh)
    add(bones.ShoulderL, 0, 0, -0.05 * sigh)
    pose.fingerCurlL = pose.fingerCurlL * (1 - holding) + 0.85 * holding
    // Fingers wrap the glass, thumb up its side, the fist vertical.
    handShape(pose, 'L', 'cup', holding)
    handFrame(pose, 'L', holding, 0.05, 0.05 + 0.25 * lift, 1.35)
    pose.drinkLift = lift
  }

  // 14. Passed out: forearms folded on the rail, head resting sideways on
  // them (cheek down), breathing slow and deep. Owns the whole body.
  if (input.passedOut) {
    for (const bone of ANIMATED_BONES) bones[bone] = [0, 0, 0]
    const breathe = Math.sin(time * 1.2 + seed * 7) * motion
    const midX = (anchors.railR[0] + anchors.railL[0]) / 2
    const railY = (anchors.railR[1] + anchors.railL[1]) / 2
    const railZ = (anchors.railR[2] + anchors.railL[2]) / 2
    const span = Math.abs(anchors.railR[0] - anchors.railL[0])
    bones.Torso = [0.45, 0, 0.03]
    bones.Chest = [0.7 + 0.035 * breathe, 0.04, 0.05]
    bones.Neck = [0.08, 0.12, 0.28]
    bones.Head = [0.02, 0.28, 0.85]
    bones.ShoulderR = [0, 0, 0.03 * breathe]
    bones.ShoulderL = [0, 0, -0.03 * breathe]
    // Wrists cross in front of the chest so the forearms stack on the rail.
    pose.handR = [midX - span * 0.2, railY + 0.05, railZ - 0.46]
    pose.handL = [midX + span * 0.62, railY + 0.08, railZ - 0.4]
    pose.fingerCurlR = 0.4
    pose.fingerCurlL = 0.4
    pose.elbowOut = 1
    // Slid down in the chair, folded over the rail.
    pose.bodyPosition = [0.02, -0.22 + 0.012 * breathe, -0.15]
    pose.bodyRotation = [0, 0, 0]
    dropCards(pose, 0)
    pose.drinkLift = 0
    pose.middleFinger = 0
  }

  // 15. The flick-off: a wind-up, then the arm on the target's side shoots
  // out toward their face, back of the hand to them, middle finger up; head
  // and chest turn square to them, a jab accent, a readable hold, and a
  // relaxed return.
  if (input.flipOff && !input.passedOut) {
    const { elapsed, target } = input.flipOff
    const left = getFlipOffHand(target) === 'L'
    const mirror = left ? -1 : 1
    const w = envelope(elapsed, FLIP_OFF_SECONDS, 0.16, 0.6)
    const windup = envelope(elapsed, 0.42, 0.14, 0.26) * motion
    const extend = smoothStep((elapsed - 0.24) / 0.26) * smoothStep((FLIP_OFF_SECONDS - 0.3 - elapsed) / 0.5)
    const jab = (pulse(elapsed, 0.5, 0.08, 0.26) + 0.7 * pulse(elapsed, 1.45, 0.08, 0.26)) * motion
    const shake = Math.sin(elapsed * 17) * 0.012 * extend * motion
    const shoulder = left ? anchors.shoulderL : anchors.shoulderR
    const dx = target[0] - shoulder[0]
    const dy = target[1] - shoulder[1]
    const dz = target[2] - shoulder[2]
    const flat = Math.hypot(dx, dz) || 1
    const turn = Math.max(-1.35, Math.min(1.35, Math.atan2(-dx, -dz)))
    const aimPitch = Math.max(-0.25, Math.min(0.3, Math.atan2(dy, flat)))
    // Not a locked-straight arm: the elbow stays low and the forearm angles
    // up, so the hand (fingers up, a modest wrist bend) sits high and clear.
    const reach = 0.62 + 0.07 * jab
    const goal: Vec3 = [
      shoulder[0] + (dx / flat) * reach * Math.cos(aimPitch),
      shoulder[1] + 0.22 + reach * Math.sin(aimPitch) + 0.03 * jab + shake,
      shoulder[2] + (dz / flat) * reach * Math.cos(aimPitch),
    ]
    const gestureHand = left ? pose.handL : pose.handR
    const braceHand = left ? pose.handR : pose.handL
    // Wind-up: the fist draws back beside the chest before it's thrown.
    const cocked = offset(anchors.chest, 0.14 * mirror, 0.02, -0.12)
    blendTo(gestureHand, cocked, windup * (1 - extend))
    blendTo(gestureHand, goal, extend * w)
    // On the way back the hand drops down and out to its own side first, so
    // it never sweeps across the chest or face to reach the rail.
    if (elapsed > 1.8) {
      const releaseBulge = 4 * extend * (1 - extend) * w
      gestureHand[0] += 0.14 * mirror * releaseBulge
      gestureHand[1] -= 0.1 * releaseBulge
    }
    // The off hand braces on the rail.
    blendTo(braceHand, left ? anchors.railR : anchors.railL, w)
    blendAxis(bones.Torso, 1, turn * 0.22, w)
    blendAxis(bones.Chest, 1, turn * 0.38, w)
    blendAxis(bones.Neck, 1, turn * 0.2, w)
    blendAxis(bones.Head, 1, turn * 0.3, w)
    blendAxis(bones.Head, 0, -0.06 + 0.05 * jab, w)
    blendAxis(bones.Neck, 0, 0, w)
    add(bones.Chest, -0.06 * windup + 0.1 * jab, 0, 0, w)
    add(bones.Head, 0, 0, (0.1 * windup - 0.06 * extend) * mirror, w)
    add(left ? bones.ShoulderL : bones.ShoulderR, 0, 0, 0.1 * extend * mirror, w)
    if (left) pose.fingerCurlL = pose.fingerCurlL * (1 - w) + w
    else pose.fingerCurlR = pose.fingerCurlR * (1 - w) + w
    // The finger goes up as the arm is thrown and drops as it comes back.
    pose.middleFinger = w * smoothStep((elapsed - 0.18) / 0.22) * smoothStep((FLIP_OFF_SECONDS - 0.45 - elapsed) / 0.35)
    // A fist while the arm winds up, the middle finger rising out of it.
    handShape(pose, left ? 'L' : 'R', 'fist', w)
    handShape(pose, left ? 'L' : 'R', 'middle', pose.middleFinger)
    pose.bodyPosition[2] -= (0.05 * extend + 0.05 * jab) * w
  }

  // 16. Buy-a-shot: watch the glass slide in, grab it, throw it back with the
  // head snapping up, slam it upside down, then a full-body shudder.
  if (input.shotElapsed !== null && input.shotElapsed !== undefined && !input.passedOut && input.shotElapsed >= 0) {
    const e = input.shotElapsed
    const watch = smoothStep(e / 0.35) * (1 - smoothStep((e - SHOT_ARRIVE_AT) / 0.25))
    const reach = smoothStep((e - (SHOT_ARRIVE_AT - 0.15)) / 0.28) * (1 - smoothStep((e - SHOT_SLAM_AT - 0.2) / 0.4))
    const lift = smoothStep((e - (SHOT_MOUTH_AT - 0.24)) / 0.22) * (1 - smoothStep((e - SHOT_DOWN_AT) / 0.16))
    const tip = smoothStep((e - (SHOT_MOUTH_AT - 0.08)) / 0.14) * (1 - smoothStep((e - SHOT_DOWN_AT - 0.02) / 0.16))
    const slam = pulse(e, SHOT_SLAM_AT - 0.04, 0.06, 0.3) * motion
    const shudder = envelope(e - SHOT_SLAM_AT, SHOT_SHUDDER_END - SHOT_SLAM_AT, 0.08, 0.45)
    // Eyes down on the glass skidding toward them.
    add(bones.Head, 0.16 * watch, 0, 0)
    add(bones.Chest, 0.06 * watch, 0, 0)
    const glassSpot = offset(anchors.drinkRest, 0.02, 0.08, 0.02)
    blendTo(pose.handR, glassSpot, reach)
    // Glass to the lips (the chin anchor sits out in front of the face).
    // (The fist stays on its own side of the mouth, the glass in its top.)
    blendTo(pose.handR, offset(anchors.chin, 0.08, -0.13, 0.06), lift)
    // Throw it back: head and chest tip well back while the glass is up.
    add(bones.Head, -0.62 * tip, 0, 0)
    add(bones.Neck, -0.22 * tip, 0, 0)
    add(bones.Chest, -0.16 * tip + 0.16 * slam, 0, 0)
    pose.bodyPosition[2] += 0.05 * tip - 0.05 * slam
    pose.handR[1] -= 0.04 * slam
    pose.fingerCurlR = pose.fingerCurlR * (1 - reach) + 0.9 * reach
    // Fingers round the little glass.
    handShape(pose, 'R', 'cup', reach)
    handFrame(pose, 'R', reach, 0.05, 0.05 + 0.3 * lift, 1.3)
    // Brrr: a fast head shake, shoulders up around the ears, chin tucked.
    const buzz = Math.sin(e * 44) * motion
    add(bones.Head, 0.12 * shudder, 0.14 * buzz * shudder, 0.07 * Math.sin(e * 31) * shudder * motion)
    add(bones.Neck, 0.06 * shudder, 0, 0)
    add(bones.ShoulderR, 0, 0, 0.18 * shudder)
    add(bones.ShoulderL, 0, 0, -0.18 * shudder)
    add(bones.Torso, 0, 0.05 * buzz * shudder, 0)
    // The burn: a flat hand thumps the chest a couple of times.
    const thump = Math.max(0, Math.sin((e - SHOT_SLAM_AT) * 14)) * motion
    blendTo(pose.handL, offset(anchors.chest, 0.06, -0.16, 0.06 - 0.03 * thump), shudder * 0.85)
    pose.fingerCurlL = pose.fingerCurlL * (1 - shudder) + 0.2 * shudder
    // A flat hand thumping the chest.
    handShape(pose, 'L', 'flat', shudder * 0.9)
    handFrame(pose, 'L', shudder, 1.0, 0.2, 0.5)
    pose.drinkLift = Math.max(pose.drinkLift, tip)
    // Cheers: glass held high out over the table, a little clink bump, chin up.
    const raise = input.cheersRaise ?? 0
    if (raise > 0) {
      const clink = Math.sin(Math.min(1, raise) * Math.PI) * 0.04 * motion
      blendTo(pose.handR, offset(anchors.chest, 0.04, 0.46 + clink, -0.62 - clink), raise)
      add(bones.Head, -0.12 * raise, 0, 0)
      add(bones.Chest, 0.08 * raise, 0, 0)
      pose.bodyPosition[2] -= 0.06 * raise
    }
  }

  // 17. Chip flick (sender): hand cocks at the rail edge, fingers curled,
  // then the fingertip snaps at the chip while the head turns toward the mark.
  if (input.chipFlick && !input.passedOut) {
    const { elapsed: f, target } = input.chipFlick
    const w = envelope(f, CHIP_FLICK_GESTURE_SECONDS, 0.16, 0.4)
    const cock = smoothStep(f / 0.26) * (1 - smoothStep((f - CHIP_LAUNCH_AT + 0.02) / 0.05))
    const snap = pulse(f, CHIP_LAUNCH_AT - 0.03, 0.05, 0.3) * motion
    const shoulder = anchors.shoulderR
    const dx = target[0] - shoulder[0]
    const dz = target[2] - shoulder[2]
    const flat = Math.hypot(dx, dz) || 1
    const turn = Math.max(-1.2, Math.min(1.2, Math.atan2(-dx, -dz)))
    const flickSpot = offset(anchors.tap, 0.02, 0.1, 0.04)
    blendTo(pose.handR, flickSpot, w)
    add(pose.handR, (dx / flat) * 0.12 * snap, 0.04 * snap, (dz / flat) * 0.12 * snap, w)
    // A modest cock and snap at the wrist (a sharp bend on top of the reach
    // down to the felt folds the hand into a wedge).
    add(bones.WristR, -0.3 * cock + 0.55 * snap, 0, 0, w)
    pose.fingerCurlR = pose.fingerCurlR * (1 - w) + (0.8 * (1 - snap) + 0.15 * snap) * w
    // Index cocked behind the thumb, then it springs free with the snap.
    handShape(pose, 'R', 'flickCock', w * (1 - snap))
    handShape(pose, 'R', 'flickSnap', w * snap)
    pose.handShapeR.speed = 1 + 1.6 * snap
    handFrame(pose, 'R', w, 0.05, -0.22 + 0.15 * cock - 0.1 * snap, 0.1)
    blendAxis(bones.Head, 1, turn * 0.34, w)
    blendAxis(bones.Neck, 1, turn * 0.16, w)
    blendAxis(bones.Chest, 1, turn * 0.2, w)
    add(bones.Head, 0.08 * cock - 0.05 * snap, 0, 0, w)
    add(bones.Chest, 0.08 * w, 0, 0)
    pose.bodyPosition[2] -= 0.05 * w
  }

  // 17b. Dealing (the dealer's chair): the left hand steadies the deck, the
  // right pinches a card, draws back and snaps it out at the recipient while
  // the head swings from the deck to them. All the timing lives in dealerDeal
  // (the card launches on the snap); this only lays it onto the pose. Anything
  // louder in progress (a prank, a flick-off, the dealer's own action) wins.
  const dealing = input.dealing
  if (
    dealing && dealing.weight > 0 && !input.passedOut && !input.folded && !input.cueActive && !input.flipOff &&
    !input.chipFlick && !input.punch && input.punchedElapsed == null && input.shotElapsed == null && input.bonkElapsed == null
  ) {
    const w = dealing.weight
    // A beer in the left hand (and the head tipped back for it) wins over the deck hold; the right hand keeps pitching.
    const wl = input.drinkElapsed == null ? w : 0
    const snap = dealing.snap * motion
    blendTo(pose.handR, dealing.handR, w)
    blendTo(pose.handL, dealing.handL, wl)
    add(bones.WristR, dealing.wristR[0], dealing.wristR[1], dealing.wristR[2], w * motion)
    pose.fingerCurlR = pose.fingerCurlR * (1 - w) + dealing.curlR * w
    pose.fingerCurlL = pose.fingerCurlL * (1 - wl) + dealing.curlL * wl
    // A relaxed pinch on the card, cocked behind the thumb, then it springs free.
    handShape(pose, 'R', 'pinch', w * dealing.pinch)
    handShape(pose, 'R', 'flickCock', w * dealing.cock * (1 - snap))
    handShape(pose, 'R', 'flickSnap', w * snap)
    pose.handShapeR.speed = 1 + 1.6 * snap
    handFrame(pose, 'R', w, dealing.frameYaw, dealing.framePitch, dealing.frameRoll)
    // The off hand cups the deck.
    handShape(pose, 'L', 'card', wl * dealing.holdL)
    blendAxis(bones.Head, 1, dealing.headYaw * 0.5, wl)
    blendAxis(bones.Neck, 1, dealing.headYaw * 0.25, wl)
    blendAxis(bones.Chest, 1, dealing.headYaw * 0.15, w)
    blendAxis(bones.Torso, 1, dealing.headYaw * 0.1, w)
    blendAxis(bones.Head, 0, dealing.headPitch * 0.65, wl)
    blendAxis(bones.Neck, 0, dealing.headPitch * 0.35, wl)
    add(bones.Chest, 0.06 * w, 0, 0)
    pose.bodyPosition[2] -= 0.03 * w
  }

  // 18. Bonked by a chip: the head snaps back and away, shoulders jump, then
  // a hand comes up to rub the sore spot on top of the head.
  if (input.bonkElapsed !== null && input.bonkElapsed !== undefined && input.bonkElapsed >= 0 && !input.passedOut) {
    const b = input.bonkElapsed
    const flinch = pulse(b, 0, 0.05, 0.45) * motion
    // (Realistic bodies: the flinch and a wince, no hand to the head.)
    const rub = input.realistic ? 0 : envelope(b - 0.28, CHIP_BONK_REACT_SECONDS - 0.28, 0.3, 0.45)
    const circle = b * 10
    add(bones.Head, -0.38 * flinch, 0, 0.26 * flinch)
    add(bones.Neck, -0.12 * flinch, 0, 0.08 * flinch)
    add(bones.Chest, -0.1 * flinch, 0, 0)
    add(bones.ShoulderR, 0, 0, 0.12 * flinch)
    add(bones.ShoulderL, 0, 0, -0.12 * flinch)
    pose.bodyPosition[2] += 0.07 * flinch
    // On the crown, a little to the side: the chin anchor is at the lips, so
    // this is up past the forehead and back over the top of the skull.
    // (Realistic bodies: the side of the head above the ear, elbow low, not reaching over the crown.)
    const sore: Vec3 = input.realistic
      ? offset(anchors.chin, 0.16 + Math.cos(circle) * 0.012 * motion, 0.15 + Math.sin(circle) * 0.012 * motion, 0.02)
      : offset(
        anchors.chin,
        0.14 + Math.cos(circle) * 0.03 * motion,
        0.3 + Math.sin(circle) * 0.02 * motion,
        0.27
      )
    blendTo(pose.handR, sore, rub)
    if (!input.realistic) {
      aroundHead(pose.handR, rub, 1)
      pose.elbowUp = Math.max(pose.elbowUp, rub)
    }
    pose.fingerCurlR = pose.fingerCurlR * (1 - rub) + 0.35 * rub
    // Fingertips rubbing the sore spot, palm on the skull.
    handShape(pose, 'R', 'rub', rub)
    handFrame(pose, 'R', rub, 0.55, 1.0, 1.25)
    // Head bows into the rub, wincing side to side.
    add(bones.Head, 0.14 * rub, 0.06 * Math.sin(b * 5) * rub * motion, -0.08 * rub)
  }

  // 18b. Punch (sender), Round 11: a readable beat instead of a blur. Both hands push
  // on the rail as the chair scrapes back and the puncher rises; they square up to the
  // target and coil (shoulders turned away, a tight fist by the cheek, the other hand up
  // as a loose guard). Then the drive: hips first, then the shoulder, the fist straight
  // to the jaw in about 0.13 s; it rests there for a moment, follows through, comes
  // back, and the hand gets a satisfied shake before they sit down. A neighbour is
  // reached with a side step and a lean, and the fist lands on the near jaw (aim latched
  // when the drive starts, so it does not chase the snapping head). A far seat cannot be
  // reached from behind the rail: the puncher leans over the table, the left hand
  // planted on the rail, and throws the full-length punch at them.
  if (!input.punch) state.punchAimLatched = false
  if (input.punch && !input.passedOut) {
    const raw = input.punch.elapsed
    const walk = input.punch.walk ?? null
    const walkSeconds = walk?.seconds ?? 0
    // Watching one player hit another is watchedPunch; the rest here is a punch at the viewer (and
    // the reach over the table when nobody may walk).
    // The beat clock (PUNCH_* times) stops while they walk to a far target and back.
    const e = getPunchBeatTime(raw, walkSeconds)
    // Where they are standing: home (the seat), on the walk, or at the spot beside the
    // target. The beat below is built as if their seat were there (frame O, yaw psi),
    // then turned and moved into seat space at the end.
    // (Reduced motion: no travel; the puncher stays up at the seat while the beat clock waits.)
    const frame = walk && !input.reducedMotion ? getPunchWalkFrame(walk, raw) : null
    const target = frame ? toWalkFrame(input.punch.target, frame) : input.punch.target
    if (frame && frame.away > 0) {
      // Away from the seat the resting hands (on the own rail) mean nothing: start from
      // hands hanging at the sides.
      blendTo(pose.handR, [anchors.shoulderR[0], anchors.shoulderR[1] - 0.5, -0.3], frame.away)
      blendTo(pose.handL, [anchors.shoulderL[0], anchors.shoulderL[1] - 0.5, -0.3], frame.away)
      dropCards(pose, 1 - frame.away)
    }
    if (raw >= 0 && raw <= getPunchGestureSeconds(walkSeconds) && !input.punch.toHero && (frame || (!walk && Math.hypot(target[0] - anchors.shoulderR[0], target[2] - anchors.shoulderR[2]) <= WATCHED_STEP_REACH))) {
      watchedPunch(pose, state, anchors, target, e, Boolean(walk))
      dropCards(pose, 1 - smoothStep((e - PUNCH_STAND_START) / (PUNCH_STAND_END - PUNCH_STAND_START)))
      if (frame) applyPunchWalk(pose, bones, anchors, frame, motion)
    } else if (raw >= 0 && raw <= getPunchGestureSeconds(walkSeconds)) {
      const up = smoothStep((e - PUNCH_STAND_START) / (PUNCH_STAND_END - PUNCH_STAND_START))
      const down = smoothStep((e - PUNCH_SIT_START) / (PUNCH_SIT_END - PUNCH_SIT_START))
      const stand = up * (1 - down)
      if (e < PUNCH_WINDUP_END || !state.punchAimLatched) {
        state.punchAim[0] = target[0]
        state.punchAim[1] = target[1]
        state.punchAim[2] = target[2]
        state.punchAimLatched = e >= PUNCH_WINDUP_END
      }
      const aim = state.punchAim
      const sh = anchors.shoulderR
      const dx = aim[0] - sh[0]
      const dz = aim[2] - sh[2]
      const hDist = Math.hypot(dx, dz) || 1
      const hx = dx / hDist
      const hz = dz / hDist
      const near = hDist <= PUNCH_LAND_REACH
      const turn = Math.max(-1.35, Math.min(1.35, Math.atan2(-dx, -dz)))
      // The target point is the head anchor (eye height); the jaw is lower, on the near cheek.
      // (Round 13: the near cheek, level with the cheekbone.)
      const jaw: Vec3 = [aim[0] - hx * PUNCH_CHEEK_IN, aim[1] - PUNCH_CHEEK_DROP, aim[2] - hz * PUNCH_CHEEK_IN]

      // Timing curves.
      const coil = smoothStep((e - PUNCH_WINDUP_START) / (PUNCH_WINDUP_END - PUNCH_WINDUP_START)) *
        (1 - smoothStep((e - PUNCH_WINDUP_END) / 0.08))
      // (Round 13, measured: the rendered fist trails this target by about 0.07 s even on the
      // stiff strike spring, so the target arrives that much before the impact time and the
      // drive starts a touch before the wind-up ends.)
      const driveEnd = PUNCH_IMPACT_AT - 0.075
      const driveStart = PUNCH_WINDUP_END - 0.045
      const driveT = clamp01((e - driveStart) / (driveEnd - driveStart))
      // Accelerates all the way in (fastest at contact), like a real punch.
      const thrust = driveT * driveT * (2 - driveT * 0.6) / 1.4
      // (Round 13) The shoulders keep turning through the target after contact, then come back.
      const through = envelope(e - driveEnd, PUNCH_FOLLOW_END - driveEnd, 0.1, 0.22)
      const hipDrive = smoothStep((e - (PUNCH_WINDUP_END - 0.1)) / 0.12)
      const chestDrive = smoothStep((e - (PUNCH_WINDUP_END - 0.05)) / 0.12)
      const hold = e >= driveEnd && e < PUNCH_IMPACT_HOLD_END ? 1 : 0
      const follow = smoothStep((e - PUNCH_IMPACT_HOLD_END) / (PUNCH_FOLLOW_END - PUNCH_IMPACT_HOLD_END))
      const shakeW = envelope(e - PUNCH_SHAKE_START, PUNCH_SHAKE_END - PUNCH_SHAKE_START, 0.14, 0.22) * motion
      // In toward the target while standing and punching; back over the seat before sitting.
      const engage = smoothStep((e - 0.4) / (PUNCH_WINDUP_END - 0.4)) *
        (1 - smoothStep((e - PUNCH_SHAKE_START) / (PUNCH_SIT_START + 0.25 - PUNCH_SHAKE_START)))
      const drive = Math.max(hipDrive * (1 - follow * 0.7), 0)

      // Facing and twist: the body squares up, the coil turns the shoulders away
      // (right shoulder back), the drive turns them through (right shoulder forward).
      // (Round 13: a neighbour is punched standing tall, turning through the hips; the deep
      // forward lean stays for the reach over the table only. Bent double at a neighbour, the
      // body hid the arm and the punch read as a shoulder barge.)
      const lean = near ? 0.5 : 1.45
      // (Round 13: it is a right-hand punch, so at contact the chest faces a little to the
      // left of the target with the right shoulder through. A target on the right needs more
      // turn to get there; before, the body ended up facing the table and the arm went out
      // sideways, well short.)
      const rightness = clamp01(-turn / 0.6)
      const face = turn * (0.8 + 0.35 * rightness)
      blendAxis(pose.bodyRotation, 1, face * 0.44, stand)
      blendAxis(bones.Torso, 1, face * 0.31, stand)
      blendAxis(bones.Chest, 1, face * 0.25, stand)
      blendAxis(bones.Neck, 1, (turn - face) * 0.5, stand)
      blendAxis(bones.Head, 1, (turn - face) * 0.5, stand)
      const coilTwist = coil * (1 - 0.45 * rightness)
      const twistT = -0.26 * coilTwist + (0.26 + 0.08 * through) * hipDrive * (1 - follow * 0.6)
      const twistC = -0.4 * coilTwist + (0.42 + 0.12 * through) * chestDrive * (1 - follow * 0.6)
      add(bones.Torso, (0.16 + 0.04 * drive) * lean * engage, twistT, 0)
      add(bones.Chest, (0.2 + 0.07 * drive) * lean * engage, twistC, 0)
      // The head stays on the target while the shoulders turn under it.
      add(bones.Neck, -0.08 * lean * engage, -0.45 * (twistT + twistC), 0)
      add(bones.Head, -0.1 * lean * engage, -0.4 * (twistT + twistC), 0)
      add(bones.ShoulderR, 0, 0, 0.1 * coil - 0.06 * chestDrive * (1 - follow))
      pose.stand = stand

      // Where the right shoulder will be at impact (seat space): the anchor turned
      // with the body, pushed forward by the lean. The side step puts it about one
      // forearm-and-a-bit short of the jaw, so the arm lands bent, never stretched.
      // (The body turn plus the hip and chest drive at contact.)
      // (Round 13: measured on the rig at the contact pose, for every pair of neighbours. The
      // old turn-and-lean sum put the shoulder up to 0.45 nearer the target than it really
      // was, so half the seats punched short.)
      const [shImpX, shImpZ] = punchShoulderAtContact(turn)
      // (Round 13) Stand a long arm away: the fist lands with the arm nearly straight.
      const standOff = PUNCH_ARM_REACH + PUNCH_FIST_LENGTH
      let stepX: number
      let stepZ: number
      if (near) {
        stepX = jaw[0] - hx * standOff - shImpX
        stepZ = jaw[2] - hz * standOff - shImpZ
        // Never crowd them: the hips stay a good step away from the target's head.
        const gapX = aim[0] - stepX
        const gapZ = aim[2] - stepZ
        const gap = Math.hypot(gapX, gapZ)
        if (gap < 0.85) {
          stepX -= (gapX / (gap || 1)) * (0.85 - gap)
          stepZ -= (gapZ / (gap || 1)) * (0.85 - gap)
        }
      } else {
        stepX = hx * 0.3
        stepZ = -0.3
      }
      // A walker already stands beside the target, in the gap between two chairs: no side
      // step (it would put them on the target's chair).
      // (Round 13: only a small shuffle to set the distance, and never toward the target.)
      // (Round 13: but they do set the distance, with a step straight back from the table,
      // where there is room behind the chairs: far enough for the arm to extend.)
      let stepBack = 0
      if (walk) {
        stepX = 0
        stepZ = 0
        const vx = jaw[0] - shImpX
        const vz = jaw[2] - shImpZ
        const across = standOff * standOff - vx * vx
        if (across > 0) stepBack = Math.min(1.05, Math.max(0, vz + Math.sqrt(across)))
      }
      // The hips stay behind the rail; a side step of up to a chair's width.
      stepX = Math.max(-1.7, Math.min(1.7, stepX))
      stepZ = Math.max(-0.32, Math.min(0.25, stepZ)) + stepBack
      pose.bodyPosition[0] += stepX * engage + 0.05 * hx * drive * engage
      pose.bodyPosition[1] += 0.42 * stand - 0.03 * drive * engage
      pose.bodyPosition[2] += stepZ * engage + 0.05 * hz * drive * engage

      // The live right shoulder this frame (same turn and lean model).
      const yawNow = pose.bodyRotation[1] + bones.Torso[1] + bones.Chest[1]
      const pitchNow = Math.max(0, bones.Torso[0] + bones.Chest[0])
      const cn = Math.cos(yawNow)
      const sn = Math.sin(yawNow)
      const fwdNow = 0.55 * Math.sin(pitchNow)
      const fx0 = -Math.sin(pose.bodyRotation[1] + bones.Torso[1])
      const fz0 = -Math.cos(pose.bodyRotation[1] + bones.Torso[1])
      const shX = pose.bodyPosition[0] + sh[0] * cn + sh[2] * sn + fx0 * fwdNow
      const shY = sh[1] + pose.bodyPosition[1] - 0.55 * (1 - Math.cos(pitchNow))
      const shZ = pose.bodyPosition[2] - sh[0] * sn + sh[2] * cn + fz0 * fwdNow
      const tx = jaw[0] - shX
      const ty = jaw[1] - shY
      const tz = jaw[2] - shZ
      const dist = Math.hypot(tx, ty, tz) || 1
      const ux = tx / dist
      const uy = ty / dist
      const uz = tz / dist
      const horiz = Math.hypot(ux, uz) || 1
      const rx = -uz / horiz
      const rz = ux / horiz
      const aimPitch = Math.atan2(ty, Math.hypot(tx, tz))

      // Fist: cocked by the right cheek, then straight down the line to the jaw (the
      // wrist stops a fist's length short, so the knuckles touch the face), a short
      // follow-through, back to a guard, then low in front for the shake.
      // (Round 13: sized to the rig. Cocked beside the own jaw with the elbow tucked; the old
      // spot was on the shoulder joint itself, which folded the arm flat.)
      const cock: Vec3 = [shX + ux * 0.2 + rx * 0.14, shY + 0.16, shZ + uz * 0.2 + rz * 0.14]
      const reachLen = near || walk ? Math.max(0.5, dist - PUNCH_FIST_LENGTH) : Math.min(PUNCH_ARM_REACH, dist - PUNCH_FIST_LENGTH)
      const hit: Vec3 = [shX + ux * reachLen, shY + uy * reachLen, shZ + uz * reachLen]
      const guard: Vec3 = [shX + ux * 0.34 + rx * 0.12, shY - 0.12, shZ + uz * 0.34 + rz * 0.12]
      const fwdX = -Math.sin(pose.bodyRotation[1])
      const fwdZ = -Math.cos(pose.bodyRotation[1])
      // In front of the own belly, a little to the right (never out on the target).
      const low: Vec3 = [shX + fwdX * 0.34 - 0.06 * fwdZ, shY - 0.62, shZ + fwdZ * 0.34 + 0.06 * fwdX]
      const fist: Vec3 = [
        cock[0] + (hit[0] - cock[0]) * thrust,
        cock[1] + (hit[1] - cock[1]) * thrust,
        cock[2] + (hit[2] - cock[2]) * thrust,
      ]
      if (e >= driveEnd) {
        // Through the jaw a few centimetres, then back to the guard.
        // (Round 13: the fist drives on through where the cheek was as the head goes, a hand's
        // length, straight after contact; then it comes back to the guard.)
        const drivenOn = smoothStep((e - (PUNCH_IMPACT_AT - 0.01)) / 0.08) * 0.16
        const back = smoothStep((e - PUNCH_IMPACT_HOLD_END) / (PUNCH_FOLLOW_END - PUNCH_IMPACT_HOLD_END))
        for (let k = 0; k < 3; k += 1) fist[k] = hit[k]! + [ux, uy, uz][k]! * drivenOn * (1 - back) + (guard[k]! - hit[k]!) * back
      }
      const toLow = smoothStep((e - PUNCH_FOLLOW_END + 0.05) / 0.3)
      for (let k = 0; k < 3; k += 1) fist[k] = fist[k]! + (low[k]! - fist[k]!) * toLow
      if (shakeW > 0) {
        // A loose, satisfied shake: the forearm bobs, the wrist flaps.
        fist[1] += 0.025 * Math.sin(e * 24) * shakeW
        fist[0] += 0.015 * Math.sin(e * 24 + 1.1) * shakeW
      }

      // Rising: both hands press on the rail to push up from the chair.
      const pushUp = envelope(e - 0.02, 0.62, 0.14, 0.2)
      const rightArm = smoothStep((e - 0.5) / 0.16) * (1 - smoothStep((e - (PUNCH_SHAKE_END - 0.1)) / 0.4))
      // The fist is closed from the cock (well before the drive) to the end of the follow-through.
      const fistOn = smoothStep((e - 0.52) / 0.12) * (1 - smoothStep((e - (PUNCH_FOLLOW_END + 0.05)) / 0.18))
      if (pushUp > 0) {
        const press = pushUp * (1 - rightArm)
        blendTo(pose.handR, offset(anchors.railR, 0.02, 0.02, -0.06), press)
        blendTo(pose.handL, offset(anchors.railL, -0.02, 0.02, -0.06), pushUp)
        handShape(pose, 'R', 'flat', press)
        handShape(pose, 'L', 'flat', pushUp)
        handFrame(pose, 'R', press, 0.1, -0.15, 0)
        handFrame(pose, 'L', pushUp, -0.1, -0.15, 0)
      }
      blendTo(pose.handR, fist, rightArm)
      // The body goes with the fist for the last of the reach and the follow-through.
      pose.lunge = smoothStep((e - driveStart) / 0.05) * (1 - smoothStep((e - PUNCH_FOLLOW_END) / 0.2))
      pose.elbowOut = Math.max(pose.elbowOut, 0.6 * coil + 0.15 * fistOn)
      pose.fingerCurlR = pose.fingerCurlR * (1 - fistOn) + fistOn
      handShape(pose, 'R', 'fist', fistOn)
      // After the follow-through the fingers open and shake loose.
      // (Relaxed and soft, not a claw: the loose shape's curled tips read as a claw when shaken.)
      handShape(pose, 'R', 'loose', rightArm * (1 - fistOn) * (1 - shakeW) * 0.6)
      handShape(pose, 'R', 'relaxed', rightArm * (1 - fistOn) * (0.4 + 0.6 * shakeW))
      if (shakeW > 0) pose.fingerCurlR = pose.fingerCurlR * (1 - shakeW) + 0.1 * shakeW
      pose.handShapeR.speed = 1 + 1.6 * thrust * (1 - follow)
      // Knuckles lead: a vertical fist at the cheek turns over flat (palm down) by the hit;
      // the wrist stays straight in line with the forearm.
      const rollIn = 1.35 * (1 - 0.9 * thrust * (1 - follow))
      // (Round 13: the fist points down the arm's own line to the jaw. It used to point along
      // the line from the chair, which is a different way once they have stepped aside or back.)
      const fistYaw = turn + (Math.atan2(-ux, -uz) - turn) * thrust * (1 - follow)
      handFrame(pose, 'R', rightArm * (1 - shakeW), fistYaw, aimPitch * 0.6, rollIn)
      if (shakeW > 0) add(bones.WristR, 0.45 * Math.sin(e * 24) * shakeW, 0, 0.2 * Math.sin(e * 24 + 0.8) * shakeW)

      // Left hand: near, a loose guard by the chin that tucks back as the right goes out;
      // far, planted on the rail toward the target for the lean over the table.
      const leftOn = smoothStep((e - 0.5) / 0.2) * (1 - smoothStep((e - PUNCH_SHAKE_START) / 0.45))
      if (near) {
        const lyaw = pose.bodyRotation[1] + bones.Torso[1]
        const lfx = -Math.sin(lyaw)
        const lfz = -Math.cos(lyaw)
        const lrx = Math.cos(lyaw)
        const lrz = -Math.sin(lyaw)
        const tuck = chestDrive * (1 - follow)
        const guardL: Vec3 = [
          pose.bodyPosition[0] + lfx * (0.36 - 0.1 * tuck) - lrx * 0.2,
          anchors.chin[1] + pose.bodyPosition[1] - 0.1 - 0.08 * tuck,
          pose.bodyPosition[2] + lfz * (0.36 - 0.1 * tuck) - lrz * 0.2,
        ]
        blendTo(pose.handL, guardL, leftOn)
        pose.fingerCurlL = pose.fingerCurlL * (1 - leftOn) + 0.6 * leftOn
        handShape(pose, 'L', 'loose', leftOn)
        handFrame(pose, 'L', leftOn, -0.2, 0.9, 1.2)
        pose.elbowOut = Math.max(pose.elbowOut, 0.2 * leftOn)
      } else {
        const plant: Vec3 = offset(anchors.railL, Math.max(-0.1, Math.min(0.35, 0.3 * hx)), 0.02, -0.1)
        blendTo(pose.handL, plant, leftOn)
        pose.fingerCurlL = pose.fingerCurlL * (1 - leftOn) + 0.08 * leftOn
        handShape(pose, 'L', 'flat', leftOn * 0.8)
        handFrame(pose, 'L', leftOn, 0.15, -0.2, 0)
      }
      // A satisfied look while shaking the hand out: chin up a touch, a small nod.
      add(bones.Head, -0.06 * shakeW + 0.05 * Math.max(0, Math.sin((e - PUNCH_SHAKE_START) * 9)) * shakeW, 0, 0)
      add(bones.Chest, -0.05 * shakeW, 0, 0)
      // Cards stay flat on the felt while they are up.
      dropCards(pose, 1 - up)
      if (frame) applyPunchWalk(pose, bones, anchors, frame, motion)
    }
  }

  // 18c. Punched in the face (target), Round 11: the head snaps away from the fist and
  // the torso follows a beat later; the chair rocks back and settles with a small
  // bounce; the hands fly up open. Then a dazed wobble with a hand rubbing the hit
  // jaw, and a glare back at the puncher before settling. Held cards drop flat at once.
  if (input.punchedElapsed !== null && input.punchedElapsed !== undefined && input.punchedElapsed >= 0 && !input.passedOut) {
    const t = input.punchedElapsed
    if (t <= PUNCH_TARGET_REACT_SECONDS) {
      const side = input.punchedSide !== undefined ? (input.punchedSide < 0 ? -1 : 1) : (seed < 0.5 ? 1 : -1)
      // (Round 12, modelled on the chip bonk, which reads well because it is one clean move
      // straight away from the hit: a 0.05 s snap, a long ease back, the shoulders jumping with it.
      // The old punch mostly TURNED the head, so it read as a look away rather than a knock.)
      // Knock direction: straight away from the fist, in seat space. 'away' is how much of it goes
      // back (+z), 'lateral' how much sideways; a punch from beside the chair is mostly sideways.
      const from = input.punchedFrom
      const flat = from ? Math.hypot(from[0], from[2]) : 0
      const lateral = from && flat > 0.05 ? Math.min(1, Math.abs(from[0]) / flat) : 0.7
      // (Round 13) How much of the hit drives the head back: full from in front, less from
      // beside, least from a puncher standing behind the shoulder (that head goes sideways and
      // a little forward, not up at the ceiling). There is always some: the chin lifts.
      const frontness = from && flat > 0.05 ? -from[2] / flat : 0.3
      const away = clamp01(0.5 + 0.5 * frontness)
      // No two players take it alike: how hard, and how they come back from it.
      const power = 0.9 + 0.2 * seed
      const recover = Math.floor(seed * 2.999)
      // Snap in 0.045 s, HOLD the extreme for a beat, then a slow ease back (the chip's curve, longer).
      // (Kept with reduced motion, as before: it is the story of the prank; only the rebound,
      // the stagger and the chair bounce are dropped.)
      const snap = envelope(t, 0.66, 0.045, 0.46)
      // Neck whips a beat behind the head, chest and hips a beat behind that.
      const whip = envelope(t - 0.03, 0.74, 0.06, 0.48)
      const body = envelope(t - 0.05, 1.05, 0.09, 0.68)
      // A small rebound forward as the neck catches the head.
      const rebound = pulse(t, 0.66, 0.12, 0.38) * motion
      // (Round 13: the old throw laid the whole spine back, face to the ceiling, for a hit from
      // the side. Less pitch, more of the knock sideways and into the body's travel.)
      // (Players round 2: the owner wants it clearly harder than the chip bonk from every side.)
      const back = (0.6 + 0.38 * away) * power
      const tip = (0.3 + 0.7 * lateral) * power
      add(bones.Head, -0.62 * back * snap + 0.14 * rebound, -side * 0.36 * tip * snap, side * (0.14 + 0.44 * tip) * snap)
      add(bones.Neck, -0.24 * back * whip + 0.05 * rebound, -side * 0.12 * tip * whip, side * (0.06 + 0.18 * tip) * whip)
      add(bones.Chest, -0.26 * back * body, -side * 0.16 * tip * body, side * (0.05 + 0.2 * tip) * body)
      add(bones.Torso, -0.12 * back * body, -side * 0.06 * tip * body, side * 0.14 * tip * body)
      add(bones.ShoulderR, 0, 0, 0.2 * snap)
      add(bones.ShoulderL, 0, 0, -0.2 * snap)
      // The chair rocks back (and away) with the body and comes down with a little bounce.
      const rock = 0.24 * body + 0.04 * Math.sin(clamp01((t - 0.45) / 1.1) * Math.PI * 3) * Math.exp(-1.6 * t) * motion
      pose.bodyPosition[2] += rock * (0.45 + 0.55 * away)
      pose.bodyPosition[0] += side * 0.2 * lateral * power * body
      pose.bodyRotation[2] += -side * 0.07 * body
      // The stagger: the trunk sways back toward the fist side and settles (two shrinking swings).
      if (t > 0.3 && motion > 0) {
        const st = t - 0.3
        const sway = Math.sin(st * 5.4) * Math.exp(-2.1 * st) * smoothStep(st / 0.15) * motion
        add(bones.Chest, 0.05 * sway, 0, -side * 0.13 * sway)
        add(bones.Torso, 0, 0, -side * 0.09 * sway)
        add(bones.Head, 0, 0, side * 0.07 * sway)
        pose.bodyPosition[0] += -side * 0.07 * sway
      }
      const flinch = pulse(t, 0.02, 0.06, 0.5) * (input.punchedByHero === false ? 0.45 : 1)
      add(pose.handR, 0.2 * flinch, 0.34 * flinch, 0.16 * flinch)
      add(pose.handL, -0.2 * flinch, 0.34 * flinch, 0.16 * flinch)
      handShape(pose, 'R', 'open', flinch * 0.8)
      handShape(pose, 'L', 'open', flinch * 0.8)
      dropCards(pose, 1 - smoothStep(t / 0.06))

      // Coming back from it, one of three ways (per player).
      if (recover === 1) {
        // Hangs the head, hurting, turned away from the puncher; a slow look up at the end.
        const hang = smoothStep((t - 0.75) / 0.4) * (1 - smoothStep((t - 2.2) / 0.5))
        add(bones.Head, 0.3 * hang, -side * 0.16 * hang, 0)
        add(bones.Neck, 0.12 * hang, 0, 0)
        add(bones.Chest, 0.1 * hang, 0, 0)
      } else if (recover === 2) {
        // Shakes it off: two quick shakes of the head, a blown-out breath, chin back up.
        const shake = envelope(t - 0.95, 0.62, 0.1, 0.2) * motion
        add(bones.Head, 0.06 * shake, 0.26 * Math.sin((t - 0.95) * 21) * shake, 0)
        add(bones.Neck, 0, 0.08 * Math.sin((t - 0.95) * 21 - 0.5) * shake, 0)
        add(bones.Chest, -0.06 * envelope(t - 1.5, 0.7, 0.2, 0.4), 0, 0)
      }

      // Dazed: a slow, shrinking wobble.
      const daze = smoothStep((t - 0.5) / 0.35) *
        (1 - smoothStep((t - PUNCH_TARGET_DAZED_END) / 0.5)) * (recover === 2 ? 0.55 : 1)
      if (daze > 0.001) {
        const circle = t * 4.2
        const fade = 1 - 0.4 * clamp01((t - 0.6) / 1.6)
        add(bones.Head, (0.14 + Math.sin(circle) * 0.11 * fade) * daze, Math.cos(circle * 0.8) * 0.18 * fade * daze, Math.sin(circle * 0.9) * 0.2 * fade * daze)
        add(bones.Neck, 0.05 * daze, Math.cos(circle * 0.8 - 0.4) * 0.07 * daze, Math.sin(circle * 0.9 - 0.4) * 0.08 * daze)
        add(bones.Torso, 0.04 * daze, 0, Math.sin(circle * 0.45) * 0.08 * daze)
        pose.bodyPosition[1] -= 0.04 * daze
      }
      // The hand on the side that was hit comes up and rubs the jaw.
      // (Held longest by the one who hangs the head; a quick touch by the one who shakes it off.)
      const rubEnd = recover === 1 ? 2.5 : recover === 2 ? 1.75 : 2.15
      // (Watched: no hand to the face; he sags, blinks it off and glares.)
      const rub = input.punchedByHero === false ? 0 : smoothStep((t - (recover === 2 ? 1.2 : 0.6)) / 0.3) * (1 - smoothStep((t - rubEnd) / 0.45))
      if (rub > 0.001) {
        const hitRight = side < 0
        const s = hitRight ? 1 : -1
        const jawSpot: Vec3 = offset(anchors.chin, s * (0.2 + Math.cos(t * 7) * 0.012), -0.13 + Math.sin(t * 7) * 0.012, -0.09)
        blendTo(hitRight ? pose.handR : pose.handL, jawSpot, rub)
        pose.headFollow = Math.max(pose.headFollow, rub)
        if (hitRight) pose.fingerCurlR = pose.fingerCurlR * (1 - rub) + 0.32 * rub
        else pose.fingerCurlL = pose.fingerCurlL * (1 - rub) + 0.32 * rub
        handShape(pose, hitRight ? 'R' : 'L', 'rub', rub)
        handFrame(pose, hitRight ? 'R' : 'L', rub, s * 0.45, 0.72, s * 1.15)
      }
      // The glare: chin down, eyes and head turned to the puncher, held, then let go.
      const glare = envelope(t - PUNCH_TARGET_GLARE_START, PUNCH_TARGET_REACT_SECONDS - PUNCH_TARGET_GLARE_START, 0.3, 0.45) * motion
      if (glare > 0 && input.punchedFrom) {
        const from = input.punchedFrom
        const gyaw = Math.max(-1.2, Math.min(1.2, Math.atan2(-from[0], -from[2])))
        blendAxis(bones.Head, 1, gyaw * 0.55, glare)
        blendAxis(bones.Neck, 1, gyaw * 0.25, glare)
        add(bones.Chest, 0, gyaw * 0.15, 0, glare)
        add(bones.Head, 0.1, 0, 0, glare)
      }
    }
  }

  // 19. Blackout bonk: the passed-out slump above lands fast, the head bounces
  // off the rail once like a cartoon, then rests. (Owns nothing new: it only
  // adds the bounce to the slump.)
  if (input.passedOut && input.blackoutElapsed !== null && input.blackoutElapsed !== undefined) {
    const b = input.blackoutElapsed
    const bounce = pulse(b, 0.34, 0.07, 0.32) * motion
    const settle = pulse(b, 0.72, 0.06, 0.2) * motion
    bones.Chest[0] -= 0.34 * bounce + 0.08 * settle
    bones.Head[0] -= 0.3 * bounce + 0.06 * settle
    pose.bodyPosition[1] += 0.06 * bounce + 0.015 * settle
  }

  // 20. Coming to: sits back up dazed, the head circling slowly before it steadies.
  if (!input.passedOut && input.dazedElapsed !== null && input.dazedElapsed !== undefined && input.dazedElapsed >= 0) {
    const d = input.dazedElapsed
    const w = envelope(d, DAZED_SECONDS, 0.25, 0.9) * motion
    const circle = d * 5.2
    add(bones.Head, 0.1 * w + 0.12 * Math.sin(circle) * w, 0.16 * Math.cos(circle) * w, 0.18 * Math.sin(circle) * w)
    add(bones.Neck, 0.04 * w, 0, 0.06 * Math.sin(circle - 0.6) * w)
    add(bones.Torso, 0, 0, 0.08 * Math.sin(circle * 0.5) * w)
    pose.bodyPosition[1] -= 0.04 * w
  }

  // 21. Hungover: moves carefully, and every few seconds a hand comes up to
  // rub a temple with a wince.
  if (input.hungover && !input.passedOut) {
    const period = (7.5 + seed * 2) * (input.realistic ? 2 : 1)
    const since = positiveModulo(time + seed * 17, period)
    const wince = envelope(since, 3.2, 0.5, 0.7) * motion
    // (Realistic bodies: a wince and a bowed head, the hands stay down.)
    const rub = input.realistic ? 0 : wince
    const circle = since * 7
    // The temple is beside the head (the chin anchor is out in front of the
    // lips), and the elbow comes up and out so the forearm never crosses the face.
    // (Realistic bodies: fingertips at the temple from in front, elbow low.)
    const temple: Vec3 = input.realistic
      ? offset(anchors.chin, 0.16 + Math.cos(circle) * 0.01 * motion, 0.1 + Math.sin(circle) * 0.01 * motion, -0.12)
      : offset(anchors.chin, 0.17 + Math.cos(circle) * 0.015 * motion, 0.13 + Math.sin(circle) * 0.015 * motion, 0.17)
    blendTo(pose.handR, temple, rub)
    if (!input.realistic) {
      aroundHead(pose.handR, rub, 1)
      pose.elbowUp = Math.max(pose.elbowUp, rub)
    }
    pose.fingerCurlR = pose.fingerCurlR * (1 - rub) + 0.25 * rub
    handShape(pose, 'R', 'rub', rub)
    handFrame(pose, 'R', rub, 0.5, 1.15, 1.2)
    add(bones.Head, 0.12 * wince, -0.08 * wince, -0.1 * wince)
    add(bones.Chest, 0.05, 0, 0)
    add(bones.ShoulderR, 0, 0, 0.06 * rub)
  }

  // 22. Tripping: hands up in front of the face, turning slowly, head tilting
  // in wonder, the whole body swaying in slow circles.
  if (input.tripping && !input.passedOut) {
    const t = time * 0.9 + seed * 5
    const wonder = motion > 0 ? 0.75 + 0.25 * Math.sin(time * 0.37 + seed) : 0.8
    const turn = Math.sin(t) * motion
    blendTo(pose.handR, offset(anchors.chin, 0.12 + 0.04 * turn, 0.02 + 0.03 * Math.cos(t * 1.3) * motion, -0.24), wonder)
    blendTo(pose.handL, offset(anchors.chin, -0.12 + 0.04 * turn, -0.02 + 0.03 * Math.sin(t * 1.1) * motion, -0.22), wonder)
    add(bones.WristR, 0, 0.6 * turn, 0.4 * Math.cos(t) * motion, wonder)
    add(bones.WristL, 0, -0.6 * turn, -0.4 * Math.cos(t) * motion, wonder)
    pose.fingerCurlR = pose.fingerCurlR * (1 - wonder) + 0.05 * wonder
    pose.fingerCurlL = pose.fingerCurlL * (1 - wonder) + 0.05 * wonder
    // Fingers spread wide, palms turning toward the face in wonder.
    handShape(pose, 'R', 'open', wonder * 0.9)
    handShape(pose, 'L', 'open', wonder * 0.9)
    pose.handShapeR.spread = wonder * 0.4
    pose.handShapeL.spread = wonder * 0.4
    handFrame(pose, 'R', wonder, -0.3, 0.9, 1.5 + 0.5 * turn)
    handFrame(pose, 'L', wonder, -0.3, 0.9, 1.5 - 0.5 * turn)
    const swayX = Math.sin(time * 0.7 + seed * 3) * motion
    const swayZ = Math.cos(time * 0.55 + seed * 2) * motion
    add(bones.Head, 0.06 + 0.08 * Math.sin(time * 0.5) * motion, 0.14 * turn, 0.22 * swayX)
    add(bones.Torso, 0.04 * swayZ, 0.05 * swayX, 0.12 * swayX)
    add(bones.Chest, -0.04, 0, 0.06 * swayZ)
    pose.bodyPosition[0] += 0.03 * swayX
  }

  // 23. Social reactions (avatarReactions.ts): eye contact and nods toward the
  // hero or the pot winner, a gasp and head shake at an all-in or big raise,
  // sweating a run-out, a bad beat or a hit out when the broadcast odds swing,
  // stack-at-risk nervous tells, a shrug on folding to a big bet. Every weight is
  // zero under reduced motion and while the seat is acting, mid-gesture or
  // owned by a showdown / prank / drink pose; they enter and leave smoothly.
  const social = input.social
  if (social && motion > 0 && !quiet) {
    const rx = state.reactions
    const rc = rx.ctx
    const staged = input.shotElapsed != null || input.bonkElapsed != null || input.blackoutElapsed != null ||
      input.dazedElapsed != null || input.drinkElapsed != null || Boolean(input.flipOff) || Boolean(input.chipFlick) ||
      Boolean(input.punch) || input.punchedElapsed != null
    rc.time = time
    rc.seed = seed
    rc.motion = motion
    rc.acting = input.acting
    rc.folded = input.folded
    rc.beatFree = !input.acting && !input.passedOut && !input.winner && !staged && !input.tripping
    rc.headFree = rc.beatFree && !input.loser && !input.cueActive
    rc.handsFree = rc.headFree && !input.peeking && livePeek.reach < 0.05 && !Number.isFinite(state.bigIdleStartedAt) &&
      !Number.isFinite(state.peekStartedAt) && !input.hungover && !(input.cheersRaise && input.cheersRaise > 0.01)
    rc.loserAge = input.loser ? time - state.loserSince : Number.POSITIVE_INFINITY
    rc.boardAge = input.boardRevealAge ?? Number.POSITIVE_INFINITY
    const rw = computeSocialReactions(rx, social, rc)
    // (Players alive round) A conviction all-in sits it out calmly: no sweating, drumming or jitters.
    if (state.allInStyle >= 0 && state.allInStyle !== ALLIN_NERVOUS && state.allInHold > 0) {
      const calm = 1 - smoothStep(state.allInHold)
      rw.sweat *= calm
      rw.drum *= calm
      rw.nervous *= calm
      rw.chipGlance *= calm
    }

    // Face the person (the camera for the hero) and meet their eyes: the head
    // and neck swing to the real bearing; the eyes lock on through the gaze rig.
    if (rw.look > 0.001) {
      const yawTo = Math.max(-0.9, Math.min(0.9, rw.lookYaw))
      const pitchTo = Math.max(-0.3, Math.min(0.3, rw.lookPitch))
      blendAxis(bones.Neck, 1, 0.35 * yawTo, rw.look)
      blendAxis(bones.Head, 1, 0.65 * yawTo, rw.look)
      blendAxis(bones.Chest, 1, 0.12 * yawTo, rw.look)
      blendAxis(bones.Neck, 0, 0.35 * pitchTo, rw.look)
      blendAxis(bones.Head, 0, 0.65 * pitchTo, rw.look)
    }
    // A nod (chin dips twice) or a small no.
    if (rw.nod > 0.001) {
      add(bones.Head, 0.17 * rw.nod, 0, 0)
      add(bones.Neck, 0.05 * rw.nod, 0, 0)
      add(bones.Chest, 0.025 * rw.nod, 0, 0)
    }
    if (rw.shake > 0.001 || rw.shake < -0.001) {
      add(bones.Head, 0.01, 0.26 * rw.shake, 0.03 * rw.shake)
      add(bones.Neck, 0, 0.06 * rw.shake, 0)
      add(bones.Chest, 0, 0.03 * rw.shake, 0)
    }
    // Gasp: flinch back, shoulders up, a hand flies over the mouth.
    if (rw.gasp > 0.001) {
      const g = rw.gasp
      add(bones.Chest, -0.1, 0, 0, g)
      add(bones.Head, -0.08, 0, 0, g)
      add(bones.ShoulderR, 0, 0, 0.1, g)
      add(bones.ShoulderL, 0, 0, -0.1, g)
      pose.bodyPosition[2] += 0.04 * g
      if (!input.folded && !input.realistic) {
        const side: Side = rw.gaspSide > 0 ? 'R' : 'L'
        const hand = side === 'R' ? pose.handR : pose.handL
        blendTo(hand, offset(anchors.chin, 0.02 * rw.gaspSide, -0.01, -0.07), g * 0.95)
        pose.headFollow = Math.max(pose.headFollow, g)
        if (side === 'R') pose.fingerCurlR = pose.fingerCurlR * (1 - g) + 0.2 * g
        else pose.fingerCurlL = pose.fingerCurlL * (1 - g) + 0.2 * g
        // Fingers together over the lips, palm in.
        handShape(pose, side, 'flat', g * 0.85)
        handFrame(pose, side, g, 0.55, 1.3, 1.3)
        // The other hand lifts off the rail, fingers spread.
        const other = side === 'R' ? pose.handL : pose.handR
        add(other, 0.05 * rw.gaspSide, 0.1, 0.05, g)
        handShape(pose, side === 'R' ? 'L' : 'R', 'open', g * 0.6)
      }
    }
    // Sweating a run-out: leaning in, a knuckle at the lips in bursts, jittery.
    if (rw.sweat > 0.001) {
      const s = rw.sweat
      const side: Side = seed > 0.5 ? 'L' : 'R'
      const sign = side === 'R' ? 1 : -1
      const hand = side === 'R' ? pose.handR : pose.handL
      add(bones.Chest, 0.07, 0, 0, s)
      add(bones.Head, 0.03, 0, 0, s)
      pose.bodyPosition[2] -= 0.03 * s
      if (!input.realistic) {
        blendTo(hand, offset(anchors.chin, 0.03 * sign, -0.015, -0.06), s * 0.9)
        pose.headFollow = Math.max(pose.headFollow, s * 0.9)
        if (side === 'R') pose.fingerCurlR = pose.fingerCurlR * (1 - s) + 0.75 * s
        else pose.fingerCurlL = pose.fingerCurlL * (1 - s) + 0.75 * s
        handShape(pose, side, 'loose', s * 0.9)
        handFrame(pose, side, s * 0.9, 0.55, 1.1, 1.25)
      }
      hand[1] += 0.004 * Math.sin(time * 23 + seed * 5) * s
    }
    // Bad beat: the odds collapsed. Hands fly to the head, sat back in disbelief.
    if (rw.badBeat > 0.001) {
      const b = rw.badBeat
      const stunned = Math.sin(time * 3.1 + seed * 4) * 0.5 * b
      add(bones.Chest, -0.1, 0, 0, b)
      add(bones.Head, -0.1, 0.05 * stunned, 0.02 * stunned, b)
      add(bones.Neck, 0.02, 0.03 * stunned, 0, b)
      pose.bodyPosition[2] += 0.05 * b
      // (Hands to the head on the cartoon rig only.)
      if (!input.realistic) {
        blendTo(pose.handR, offset(anchors.chin, 0.2, 0.17, 0.1), b)
        blendTo(pose.handL, offset(anchors.chin, -0.2, 0.17, 0.1), b)
        aroundHead(pose.handR, b, 1)
        aroundHead(pose.handL, b, -1)
        pose.headFollow = Math.max(pose.headFollow, b)
        pose.elbowUp = Math.max(pose.elbowUp, 0.6 * b)
        pose.fingerCurlR = pose.fingerCurlR * (1 - b) + 0.3 * b
        pose.fingerCurlL = pose.fingerCurlL * (1 - b) + 0.3 * b
        handShape(pose, 'R', 'rub', b)
        handShape(pose, 'L', 'rub', b)
        handFrame(pose, 'R', b, 0.3, 1.4, 1.4)
        handFrame(pose, 'L', b, 0.3, 1.4, 1.4)
      }
    }
    // Hit the out: a long breath out, the whole body sagging into the chair.
    if (rw.relief > 0.001) {
      const r = rw.relief
      const out = smoothStep((time - rx.reliefAt - 0.4) / 0.9)
      add(bones.Chest, -0.07, 0, 0, r)
      add(bones.Head, -0.12 + 0.05 * out, 0, 0.05, r)
      add(bones.ShoulderR, 0, 0, 0.11 * (1 - out) - 0.04 * out, r)
      add(bones.ShoulderL, 0, 0, -0.11 * (1 - out) + 0.04 * out, r)
      pose.bodyPosition[1] -= 0.015 * out * r
      pose.bodyPosition[2] += 0.04 * r
    }
    // Folded to a big bet: a shrug, head tipped to one side.
    if (rw.shrug > 0.001) {
      const s = rw.shrug
      const tilt = seed < 0.5 ? 1 : -1
      add(bones.ShoulderR, 0, 0, 0.3, s)
      add(bones.ShoulderL, 0, 0, -0.3, s)
      add(bones.Head, 0.02, 0.05 * tilt, 0.16 * tilt, s)
      add(bones.Chest, -0.04, 0, 0, s)
      add(pose.handR, 0.05, 0.1, 0.03, s)
      add(pose.handL, -0.05, 0.1, 0.03, s)
      handShape(pose, 'R', 'open', s * 0.5)
      handShape(pose, 'L', 'open', s * 0.5)
    }
    // Nerves grow with the stack at risk: tight shoulders, shallow quick breaths,
    // a bouncing knee through the torso, trembling hands, drumming in bursts,
    // a glance down at the chips.
    if (rw.nervous > 0.001) {
      const n = rw.nervous
      add(bones.ShoulderR, 0, 0, 0.05, n)
      add(bones.ShoulderL, 0, 0, -0.05, n)
      add(bones.Chest, 0.008 * Math.sin(time * 6.2 + seed * 5), 0, 0, n)
      pose.bodyPosition[1] += 0.004 * Math.sin(time * 21 + seed * 3) * n
      const tremble = 0.004 * n * n
      pose.handR[0] += tremble * Math.sin(time * 37 + seed * 3)
      pose.handR[2] += tremble * Math.sin(time * 41 + seed)
      pose.handL[0] += tremble * Math.sin(time * 39 + seed * 7)
      pose.handL[2] += tremble * Math.sin(time * 35 + seed * 2)
    }
    if (rw.drum > 0.001) {
      pose.handShapeR.drum = Math.max(pose.handShapeR.drum, rw.drum)
      pose.handShapeL.drum = Math.max(pose.handShapeL.drum, rw.drum * 0.7)
      const beat = time * nervousDrumRate(rw.nervous) * 6.2832
      pose.handR[1] += 0.004 * Math.max(0, Math.sin(beat + seed)) * rw.drum
      pose.handL[1] += 0.003 * Math.max(0, Math.sin(beat * 0.9 + seed * 3)) * rw.drum
    }
    if (rw.chipGlance > 0.001) {
      const stackYaw = Math.atan2(-anchors.stack[0], -anchors.stack[2])
      blendAxis(bones.Head, 1, stackYaw * 0.8, rw.chipGlance)
      add(bones.Head, 0.2 * rw.chipGlance, 0, 0)
    }
  }

  // Dev-only close-up rig (see getHandLab): hands held out in front of the chest.
  const lab = getHandLab()
  if (lab && !input.passedOut) {
    const sep = lab.sep ?? 0.16
    const forward = lab.forward ?? 0.5
    const up = (lab.up ?? 0) - 0.05
    pose.handR = [anchors.chest[0] + sep, anchors.chest[1] + up, anchors.chest[2] - forward]
    pose.handL = [anchors.chest[0] - sep, anchors.chest[1] + up, anchors.chest[2] - forward]
    const frame = lab.frame ?? [0, 0, 0]
    pose.frameR = [1, frame[0], frame[1], frame[2]]
    pose.frameL = [1, frame[0], frame[1], frame[2]]
    const wrist = lab.wrist ?? [0, 0, 0]
    bones.WristR = [wrist[0], wrist[1], wrist[2]]
    bones.WristL = [wrist[0], wrist[1], wrist[2]]
  }

  // (Hands round 2) The card rest's hand frame and shape, only as far as the hand is still at its
  // resting spot on the cards (a gesture that took it away owns the frame).
  if (cardRestW > 0.001 && (cardRest === CARD_REST_CUP || cardRest === CARD_REST_TOUCH)) {
    const goal = getCardRestTarget(anchors, cardRest, cardRestSide, time, seed, motion)
    const d = Math.hypot(cardRestHand[0] - goal[0], cardRestHand[1] - goal[1], cardRestHand[2] - goal[2])
    const on = cardRestW * (1 - smoothStep((d - 0.02) / 0.1))
    if (on > 0.001) {
      const S: Side = cardRestSide > 0 ? 'R' : 'L'
      if (cardRest === CARD_REST_CUP) {
        // Fingers draped forward over the backs, slightly cupped, angled in toward the middle.
        // (People round 2: tipped down and curled the fingers went through the felt, and all that showed
        // was the back of a hand: a stump. It lies along the table now, every finger to be seen.)
        handShape(pose, S, 'drape', on)
        handFrame(pose, S, on, 0.3, -0.1, 0.06)
      } else {
        // The fingertips on the near corner, the hand lying easy behind them.
        handShape(pose, S, 'drape', on)
        handFrame(pose, S, on, 0.2, -0.1, 0.04)
      }
      if (S === 'R') pose.fingerCurlR *= 1 - on
      else pose.fingerCurlL *= 1 - on
      pose.cardTouch = Math.max(pose.cardTouch, on)
    }
  }

  // Keep faces visible: clamp the stacked downward pitch of neck + head, and
  // keep the body close to the chair no matter what stacks up.
  // Leaning in, people keep their eyes up: counter a deep chest lean at the head.
  if (!input.passedOut) bones.Head[0] -= Math.max(0, bones.Chest[0] - 0.15) * 0.8
  const totalPitch = bones.Neck[0] + bones.Head[0]
  const maxPitch = input.passedOut ? 0.9 : 0.34
  if (totalPitch > maxPitch) {
    const scale = maxPitch / totalPitch
    bones.Neck[0] *= scale
    bones.Head[0] *= scale
  }
  bones.Torso[0] = Math.max(-0.4, Math.min(input.passedOut ? 0.6 : input.punch ? 0.42 : 0.38, bones.Torso[0]))
  bones.Chest[0] = Math.max(-0.45, Math.min(input.passedOut ? 1 : input.punch ? 0.55 : 0.4, bones.Chest[0]))
  if (!input.passedOut) {
    // The face's real downward pitch is the whole spine's: torso, chest, neck
    // and head stack (peeks, drunk lolling, leaning in). Past ~0.42 rad a hat
    // brim hides the face, so the head lifts to cancel the excess.
    const spinePitch = bones.Torso[0] + bones.Chest[0] + bones.Neck[0] + bones.Head[0]
    const excess = spinePitch - (MAX_FACE_PITCH + (input.realistic ? 0.56 * livePeek.reach : 0))
    if (excess > 0) {
      const fromHead = Math.min(excess, bones.Head[0] + 0.3)
      bones.Head[0] -= Math.max(0, fromHead)
      bones.Neck[0] -= Math.max(0, Math.min(excess - Math.max(0, fromHead), bones.Neck[0] + 0.15))
    }
  }
  if (input.punch && !input.passedOut) {
    pose.bodyPosition[1] = Math.max(-0.3, Math.min(0.65, pose.bodyPosition[1]!))
    // (A far-seat punch walks round the table: its path is planned clear of the chairs.)
    if (!input.punch.walk) {
      pose.bodyPosition[0] = Math.max(-1.05, Math.min(1.05, pose.bodyPosition[0]!))
      pose.bodyPosition[2] = Math.max(-0.85, Math.min(0.35, pose.bodyPosition[2]!))
    }
  } else {
    for (let axis = 0; axis < 3; axis += 1) {
      pose.bodyPosition[axis] = Math.max(-0.3, Math.min(0.3, pose.bodyPosition[axis]!))
    }
  }

  if (isHeadThrown(input)) limitHeadThrow(pose)

  pose.fingerCurlR = clamp01(pose.fingerCurlR)
  pose.fingerCurlL = clamp01(pose.fingerCurlL)
  // The relaxed hand already carries the resting curl; only curl beyond it
  // (a grip, a fist) is layered on top by the finger springs.
  state.handTargetR.curl = clamp01((pose.fingerCurlR - HAND_REST_CURL) / (1 - HAND_REST_CURL))
  state.handTargetL.curl = clamp01((pose.fingerCurlL - HAND_REST_CURL) / (1 - HAND_REST_CURL))
  return pose
}

/**
 * The most a knocked head may tip sideways (summed roll of the spine, neck and head), and the
 * most it may go back (summed pitch). Past these a punched face pointed at the ceiling for a
 * few frames: the sideways throw (about 1.3 rad over the four bones) stacked on the back pitch.
 */
export const HEAD_THROW_MAX_ROLL = 0.5
export const HEAD_THROW_MAX_BACK = 0.9

function isHeadThrown(input: AvatarAnimatorInput) {
  if (input.passedOut) return false
  const punched = input.punchedElapsed !== null && input.punchedElapsed !== undefined && input.punchedElapsed >= 0
  const bonked = input.bonkElapsed !== null && input.bonkElapsed !== undefined && input.bonkElapsed >= 0
  return punched || bonked
}

/**
 * Keeps a knocked head readable: caps the summed sideways roll of torso, chest, neck and head
 * (scaled together, so the knock keeps its shape) and the summed back pitch (taken from the neck
 * and head; the more the head is tipped sideways, the less it may also go back). Runs on the
 * target pose and again on the sprung pose, so spring overshoot cannot push past it either.
 */
export function limitHeadThrow(pose: AvatarPose) {
  const { bones } = pose
  const roll = bones.Torso[2] + bones.Chest[2] + bones.Neck[2] + bones.Head[2] + pose.bodyRotation[2]
  const rollSize = Math.abs(roll)
  let kept = rollSize
  if (rollSize > HEAD_THROW_MAX_ROLL) {
    const own = rollSize - Math.abs(pose.bodyRotation[2])
    const scale = own > 1e-4 ? Math.max(0, (HEAD_THROW_MAX_ROLL - Math.abs(pose.bodyRotation[2])) / own) : 1
    if (scale < 1) {
      bones.Torso[2] *= scale
      bones.Chest[2] *= scale
      bones.Neck[2] *= scale
      bones.Head[2] *= scale
      kept = HEAD_THROW_MAX_ROLL
    }
  }
  const back = -(bones.Torso[0] + bones.Chest[0] + bones.Neck[0] + bones.Head[0] + pose.bodyRotation[0])
  const maxBack = HEAD_THROW_MAX_BACK - 0.5 * Math.min(kept, HEAD_THROW_MAX_ROLL)
  if (back > maxBack) {
    // Give the excess back at the head first, then the neck (never past level with the chest).
    let excess = back - maxBack
    const fromHead = Math.min(excess, Math.max(0, -bones.Head[0]))
    bones.Head[0] += fromHead
    excess -= fromHead
    const fromNeck = Math.min(excess, Math.max(0, -bones.Neck[0]))
    bones.Neck[0] += fromNeck
  }
}

interface PunchWalkFrame {
  /** Frame origin (seat space floor x, z) and yaw. */
  ox: number
  oz: number
  yaw: number
  /** 0..1 how much the walking body (stride, swinging arms) shows. */
  walking: number
  /** 0..1 away from the own seat. */
  away: number
  /** Leg cycle phase (radians) and thigh swing amplitude. */
  phase: number
  swing: number
}

/** Shoulder to wrist of the watched punch at contact: a long arm with the elbow still a little bent. */
const WATCHED_REACH = 1.29
/** As far as a step from the own chair gets there; further off they walk round. */
const WATCHED_STEP_REACH = 3.4
const punchAt: Vec3 = [0, 0, 0]
const guardAt: Vec3 = [0, 0, 0]

/** A shoulder of someone standing turned: body place, hip yaw, spine twist and forward lean (seat space). */
function standingShoulder(anchors: AvatarAnchors, side: 1 | -1, x: number, y: number, z: number, hip: number, twist: number, lean: number, out: Vec3) {
  const sh = side > 0 ? anchors.shoulderR : anchors.shoulderL
  const bz = anchors.bodyZ ?? 0
  const wide = side * 0.5 * (Math.abs(anchors.shoulderR[0]) + Math.abs(anchors.shoulderL[0]))
  const back = (anchors.shoulderR[2] + anchors.shoulderL[2]) / 2 - bz
  const yaw = hip + twist
  const fwd = 0.6 * Math.sin(lean)
  out[0] = x + back * Math.sin(hip) + wide * Math.cos(yaw) - Math.sin(hip) * fwd
  out[1] = sh[1] + y - 0.6 * (1 - Math.cos(lean))
  out[2] = z + bz + back * Math.cos(hip) - wide * Math.sin(yaw) - Math.cos(hip) * fwd
}

/**
 * (People round, the owner: "really weird with his arm", "bent weird also".) One player punching
 * another, rebuilt from the feet up. The old one twisted the spine a turn and a half off the hips to
 * face the target and swung the elbow up level: the back humped, the shoulder sank and the arm came
 * out of the chest in a V. Now:
 *  - the whole body steps and turns to the target; the spine only ever twists about 25 degrees;
 *  - guard: both fists up in front of the jaw, elbows down; the weight sits back and the right
 *    shoulder turns away (the wind-up);
 *  - hips, chest, shoulder, then the fist, straight from the guard to the jaw in 0.15 s, the elbow
 *    under the line the whole way, and they stand where that lands it on a nearly long arm;
 *  - recoil to the guard, a breath, then the hands drop and they turn back to their chair.
 */
function watchedPunch(pose: AvatarPose, state: AvatarAnimatorState, anchors: AvatarAnchors, target: Vec3, e: number, walked: boolean) {
  const { bones } = pose
  const stand = smoothStep((e - PUNCH_STAND_START) / (PUNCH_STAND_END - PUNCH_STAND_START)) * (1 - smoothStep((e - PUNCH_SIT_START) / (PUNCH_SIT_END - PUNCH_SIT_START)))
  if (e < PUNCH_WINDUP_END || !state.punchAimLatched) {
    for (let k = 0; k < 3; k += 1) state.punchAim[k] = target[k]!
    state.punchAimLatched = e >= PUNCH_WINDUP_END
  }
  const aim = state.punchAim
  const bz = anchors.bodyZ ?? 0
  // At contact: hips square to the target, the right shoulder through.
  const HIP_HIT = 0.04
  const TWIST_HIT = 0.24
  const LEAN_HIT = 0.42
  const rise = 0.385
  // Step back first (a walker stops close beside the target), then along the line, until the arm fits.
  let backZ = 0
  let dx = aim[0]
  let dz = aim[2] - bz
  let far = Math.hypot(dx, dz) || 1
  const reach = walked ? WATCHED_REACH - 0.09 : WATCHED_REACH
  const hipRange = reach + PUNCH_FIST_LENGTH + PUNCH_CHEEK_IN + 0.2
  // (A walker also keeps as far to the side as the gap between the chairs allows: from right behind the
  // target nobody at the table saw the punch.)
  const aside = walked ? -Math.sign(dx) * 0.3 : 0
  if (walked) {
    dx -= aside
    const need = hipRange * hipRange - dx * dx
    if (need > 0) backZ = Math.max(0, Math.min(1.25, dz + Math.sqrt(need)))
    dz -= backZ
    far = Math.hypot(dx, dz) || 1
  }
  const hx = dx / far
  const hz = dz / far
  const turn = Math.atan2(-hx, -hz)
  const jaw: Vec3 = [aim[0] - hx * PUNCH_CHEEK_IN, aim[1] - PUNCH_CHEEK_DROP - 0.05, aim[2] - hz * PUNCH_CHEEK_IN]
  standingShoulder(anchors, 1, 0, rise, 0, turn + HIP_HIT, TWIST_HIT, LEAN_HIT, punchAt)
  const level = Math.sqrt(Math.max(0.2, (reach + PUNCH_FIST_LENGTH) ** 2 - (jaw[1] - punchAt[1]) ** 2))
  // The hips never go over the rail; what that takes off the distance is made up sideways.
  const stepZ = Math.max(walked ? -0.3 : 0.03, Math.min(walked ? 1.6 : 0.35, jaw[2] - hz * level - punchAt[2]))
  const across = jaw[2] - punchAt[2] - stepZ
  const side = Math.sqrt(Math.max(0, level * level - across * across))
  const stepX = Math.max(-1.05, Math.min(1.05, jaw[0] - punchAt[0] - Math.sign(hx) * (Math.abs(across) < level ? side : 0)))
  // The line the fist really takes, from where the shoulder ends up.
  const lineX = jaw[0] - punchAt[0] - stepX
  const lineZ = jaw[2] - punchAt[2] - stepZ
  const lineLength = Math.hypot(lineX, lineZ) || 1

  // Clocks: hips, chest, then the arm.
  const engage = smoothStep((e - 0.3) / 0.6) * (1 - smoothStep((e - 1.95) / 0.75))
  const coil = smoothStep((e - PUNCH_WINDUP_START) / 0.36) * (1 - smoothStep((e - 1.0) / 0.14))
  const hips = smoothStep((e - 1.0) / 0.15) * (1 - smoothStep((e - 1.36) / 0.4))
  const chest = smoothStep((e - 1.045) / 0.15) * (1 - smoothStep((e - 1.34) / 0.34))
  // (The drawn fist trails its target by a few frames, so the target gets there that much early.)
  const drive = clamp01((e - 1.05) / (PUNCH_IMPACT_AT - 0.045 - 1.05))
  const thrust = drive * drive * (1.6 - 0.6 * drive)
  const recoil = smoothStep((e - PUNCH_IMPACT_AT - 0.075) / 0.26)
  const out = thrust * (1 - recoil)
  const armsUp = smoothStep((e - 0.42) / 0.3)
  const drop = smoothStep((e - 1.74) / 0.34)
  const home = 1 - smoothStep((e - 2.3) / 0.45)

  const hipYaw = turn * engage + (-0.16 * coil + HIP_HIT * hips) * engage
  const twist = (-0.36 * coil + TWIST_HIT * chest) * engage
  const lean = (0.07 - 0.05 * coil) * engage + (LEAN_HIT - 0.07) * chest
  pose.stand = stand
  blendAxis(pose.bodyRotation, 1, hipYaw, stand)
  blendAxis(bones.Torso, 1, twist * 0.42, stand)
  blendAxis(bones.Chest, 1, twist * 0.58, stand)
  blendAxis(bones.Torso, 0, lean * 0.5, stand)
  blendAxis(bones.Chest, 0, lean * 0.5, stand)
  blendAxis(bones.Torso, 2, 0, stand)
  blendAxis(bones.Chest, 2, 0, stand)
  // The eyes never leave the target; the chin is tucked behind the shoulder.
  const headYaw = (turn * engage - hipYaw - twist)
  blendAxis(bones.Neck, 1, headYaw * 0.45, stand)
  blendAxis(bones.Head, 1, headYaw * 0.55, stand)
  blendAxis(bones.Neck, 0, 0.02, stand)
  blendAxis(bones.Head, 0, 0.1 * engage * (1 - drop) - lean * 0.6, stand)
  blendAxis(bones.Head, 2, 0, stand)
  for (const name of ['ShoulderR', 'ShoulderL'] as const) for (let axis = 0; axis < 3; axis += 1) blendAxis(bones[name], axis as 0 | 1 | 2, 0, stand)
  // The weight goes onto the back foot, then into the punch.
  const weight = -0.22 * coil + 0.03 * hips * (1 - recoil)
  const x = (stepX + hx * weight) * engage
  const z = (stepZ + hz * weight + 0) * engage
  const y = rise * stand - 0.04 * coil - 0.02 * hips
  pose.bodyPosition[0] += (x - pose.bodyPosition[0]) * stand
  pose.bodyPosition[1] += (y - pose.bodyPosition[1]) * stand
  pose.bodyPosition[2] += (z - pose.bodyPosition[2]) * stand
  pose.strideAngle = -Math.PI / 2
  pose.strideSwing = 0.24 * engage * stand

  // Hands: off the rail to stand up, into the guard, and down at the sides after.
  const push = envelope(e - 0.02, 0.62, 0.14, 0.24) * (1 - armsUp)
  if (push > 0) {
    blendTo(pose.handR, offset(anchors.railR, 0.02, 0.02, -0.06), push)
    blendTo(pose.handL, offset(anchors.railL, -0.02, 0.02, -0.06), push)
    handShape(pose, 'R', 'flat', push)
    handShape(pose, 'L', 'flat', push)
  }
  const on = armsUp * home
  const yaw = hipYaw + twist
  // The forearms point at the target from the guard, whatever the shoulders do.
  const gx = -Math.sin(turn * engage)
  const gz = -Math.cos(turn * engage)
  const fist = (side: 1 | -1, forward: number, up: number, inward: number, hang: number) => {
    standingShoulder(anchors, side, pose.bodyPosition[0], pose.bodyPosition[1], pose.bodyPosition[2], hipYaw, twist, lean, guardAt)
    const px = Math.cos(yaw) * -side
    const pz = -Math.sin(yaw) * -side
    const hung = 1 - drop
    guardAt[0] += (gx * forward + px * inward) * hung + (-Math.sin(yaw) * 0.16 - px * 0.1) * drop
    guardAt[1] += up * hung - hang * drop
    guardAt[2] += (gz * forward + pz * inward) * hung + (-Math.cos(yaw) * 0.16 - pz * 0.1) * drop
    return guardAt
  }
  const right = fist(1, 0.48 - 0.06 * coil, 0.1 - 0.04 * coil, 0.16 - 0.1 * coil, 1.05)
  const hit = PUNCH_FIST_LENGTH - 0.1 * smoothStep((e - PUNCH_IMPACT_AT) / 0.08)
  for (let k = 0; k < 3; k += 1) {
    // Straight down the line; the knuckles carry on a hand's breadth through the jaw as the head goes.
    const line = k === 0 ? lineX / lineLength : k === 2 ? lineZ / lineLength : 0
    right[k] = right[k]! + (jaw[k]! - line * hit - right[k]!) * out
  }
  blendTo(pose.handR, right, on)
  // The other fist stays up by the jaw and pulls in to the chest as the right goes out.
  blendTo(pose.handL, fist(-1, 0.56 - 0.1 * out, 0.12 - 0.04 * out, 0.16, 1.05), on)
  // Sitting down, the hands come up over the rail onto it, not through it.
  const over = e > 2 ? 1.1 * on * (1 - on) : 0
  pose.handR[1] += over
  pose.handL[1] += over
  pose.lunge = smoothStep((e - 1.1) / 0.05) * (1 - smoothStep((e - 1.34) / 0.2))
  pose.elbowOut = 0
  pose.elbowUp = 0
  const closed = smoothStep((e - 0.48) / 0.16) * (1 - smoothStep((e - 1.72) / 0.25))
  for (const side of ['R', 'L'] as const) {
    handShape(pose, side, 'relaxed', on)
    handShape(pose, side, 'fist', on * closed)
    const curl = side === 'R' ? pose.fingerCurlR : pose.fingerCurlL
    const goal = curl * (1 - on) + (0.15 + 0.85 * closed) * on
    if (side === 'R') pose.fingerCurlR = goal
    else pose.fingerCurlL = goal
  }
  // (No hand frame: the solver lays the fist along the forearm, so the wrist is straight.)
  pose.frameR[0] = pose.frameR[0]! * (1 - on)
  pose.frameL[0] = pose.frameL[0]! * (1 - on)
  pose.handShapeR.speed = 1 + 1.5 * Math.min(1, thrust * 4) * (1 - recoil)
}

const walkFrameScratch: PunchWalkFrame = { ox: 0, oz: 0, yaw: 0, walking: 0, away: 0, phase: 0, swing: 0 }

function wrapAngle(a: number) {
  let v = a
  while (v > Math.PI) v -= 2 * Math.PI
  while (v < -Math.PI) v += 2 * Math.PI
  return v
}

/**
 * Round 11 far-seat punch: where the walking puncher is this moment (seat space). The
 * path goes out beside the own chair, round behind the other chairs, and in between two
 * chairs beside the target; back the same way. Eased start and stop; they turn to face
 * the way they walk and square up to the table at each end.
 */
interface WalkHeadings { at: number[]; yaw: number[] }
const walkHeadings = new WeakMap<PunchWalk, [WalkHeadings, WalkHeadings]>()

/**
 * The way a walker faces at `s` along the path, turning evenly from one stretch to the next: one
 * unbroken angle for the whole walk (never a jump of a turn), on whichever turn of the circle is
 * nearest to how they set off and how they arrive.
 */
function getWalkHeading(walk: PunchWalk, back: boolean, s: number): number {
  let both = walkHeadings.get(walk)
  if (!both) {
    const build = (dir: 1 | -1): WalkHeadings => {
      const at: number[] = []
      const yaw: number[] = []
      for (let i = 1; i < walk.path.length; i += 1) {
        const a = walk.path[i - 1]!
        const b = walk.path[i]!
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4) continue
        const raw = Math.atan2(-(b[0] - a[0]) * dir, -(b[1] - a[1]) * dir)
        at.push((walk.lengths[i - 1]! + walk.lengths[i]!) / 2)
        yaw.push(yaw.length === 0 ? raw : yaw[yaw.length - 1]! + wrapAngle(raw - yaw[yaw.length - 1]!))
      }
      // `yaw` runs from the own seat (faces 0) to the spot (faces spotYaw), whichever way they go.
      const cost = (shift: number) => Math.abs(yaw[0]! + shift) + Math.abs(yaw[yaw.length - 1]! + shift - walk.spotYaw)
      const turn = [-2, -1, 0, 1, 2].map(k => k * 2 * Math.PI).sort((p, q) => cost(p) - cost(q))[0]!
      return { at, yaw: yaw.map(value => value + turn) }
    }
    both = [build(1), build(-1)]
    walkHeadings.set(walk, both)
  }
  const { at, yaw } = both[back ? 1 : 0]
  if (s <= at[0]!) return yaw[0]!
  for (let i = 1; i < at.length; i += 1) if (s <= at[i]!) return yaw[i - 1]! + (yaw[i]! - yaw[i - 1]!) * ((s - at[i - 1]!) / (at[i]! - at[i - 1]!))
  return yaw[yaw.length - 1]!
}

export function getPunchWalkFrame(walk: PunchWalk, raw: number): PunchWalkFrame {
  const out = walkFrameScratch
  const p = getPunchWalkProgress(raw, walk.seconds)
  const back = raw >= PUNCH_WALK_BACK_AT + walk.seconds
  // Position along the path: a quick start and a quick stop (the hustle), not a crawl.
  const eased = p * p * (3 - 2 * p) * 0.6 + p * 0.4
  const s = eased * walk.total
  const { path, lengths } = walk
  let i = 1
  while (i < path.length - 1 && lengths[i]! < s) i += 1
  const a = path[i - 1]!
  const b = path[i]!
  const seg = lengths[i]! - lengths[i - 1]! || 1
  const t = Math.min(1, Math.max(0, (s - lengths[i - 1]!) / seg))
  const x = a[0] + (b[0] - a[0]) * t
  const z = a[1] + (b[1] - a[1]) * t
  // Facing: the way they are going (path order out, reversed back).
  // Square up at the ends: the own seat faces yaw 0, the spot faces spotYaw.
  const atHome = 0
  const startYaw = back ? walk.spotYaw : atHome
  const endYaw = back ? atHome : walk.spotYaw
  const leave = smoothStep((back ? 1 - p : p) / 0.26)
  const arrive = smoothStep(((back ? p : 1 - p)) / 0.18)
  // (Arms round: each step used to be wrapped on its own, and where the path turned a corner the
  // whole body spun half round in one frame, the arms flung out after it.)
  const travelYaw = getWalkHeading(walk, back, s)
  let yaw = startYaw + (travelYaw - startYaw) * leave
  yaw = endYaw + (yaw - endYaw) * arrive
  out.ox = x
  out.oz = z
  out.yaw = yaw
  const moving = p > 0 && p < 1 ? 1 : 0
  out.walking = moving * smoothStep(Math.min(p, 1 - p) / 0.16)
  out.away = smoothStep(p / 0.06)
  // Steps: a whole number of them along the path, at least 5.5 a second (a quick hustle)
  // and never longer than the legs can stride (a long way round is a comic scurry).
  const steps = Math.max(2, Math.round(walk.seconds * 5.5), Math.ceil(walk.total / 0.95))
  const stepLen = walk.total / steps
  out.phase = Math.PI * (s / (stepLen || 1))
  out.swing = Math.asin(Math.min(0.6, stepLen / 1.75))
  return out
}

/**
 * Where the right shoulder is at the contact frame of a standing punch, from the body
 * position (x, z in the beat frame), by how far the target is round to the side
 * (turn: + left, - right). Measured on the seated rig, standing and driven through.
 */
const PUNCH_SHOULDER_KNOTS: ReadonlyArray<readonly [number, number, number]> = [
  [-1.35, 0.33, -0.05],
  [-0.8, 0.47, -0.2],
  [0, 0.26, -0.49],
  [1.05, 0, -0.85],
  [1.35, -0.07, -0.88],
]
export function punchShoulderAtContact(turn: number): [number, number] {
  const knots = PUNCH_SHOULDER_KNOTS
  if (turn <= knots[0]![0]) return [knots[0]![1], knots[0]![2]]
  for (let i = 1; i < knots.length; i += 1) {
    const b = knots[i]!
    if (turn <= b[0]) {
      const a = knots[i - 1]!
      const t = (turn - a[0]) / (b[0] - a[0])
      return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
    }
  }
  const last = knots[knots.length - 1]!
  return [last[1], last[2]]
}

/** A seat-space point seen from the walk frame (so the beat can aim as if seated there). */
function toWalkFrame(v: Vec3, f: PunchWalkFrame): Vec3 {
  const dx = v[0] - f.ox
  const dz = v[2] - f.oz
  const c = Math.cos(f.yaw)
  const sn = Math.sin(f.yaw)
  const out = offset(v, 0, 0, 0)
  out[0] = dx * c - dz * sn
  out[1] = v[1]
  out[2] = dx * sn + dz * c
  return out
}

function fromWalkFrame(v: Vec3, f: PunchWalkFrame) {
  const c = Math.cos(f.yaw)
  const sn = Math.sin(f.yaw)
  const x = v[0]
  const z = v[2]
  v[0] = f.ox + x * c + z * sn
  v[2] = f.oz - x * sn + z * c
}

/**
 * The walking body over the beat pose (both in the walk frame), then the whole pose moved
 * into seat space: an upright hustle, a little forward lean, arms pumping against the legs,
 * a small bob on each step. The legs themselves are swung by the renderer from
 * strideAngle / strideSwing, matched to the distance covered so the feet do not slide.
 */
function applyPunchWalk(pose: AvatarPose, bones: Record<AnimatedBone, Vec3>, anchors: AvatarAnchors, f: PunchWalkFrame, motion: number) {
  const w = f.walking
  if (w > 0) {
    const s = Math.sin(f.phase)
    // The hips ride lowest when the legs are spread, so the feet stay on the floor.
    const spread = 0.9 * (1 - Math.cos(f.swing * s * motion))
    pose.stand = Math.max(pose.stand, w)
    blendAxis(pose.bodyRotation, 1, 0.1 * s * motion, w)
    blendAxis(pose.bodyRotation, 0, 0, w)
    pose.bodyPosition[0] += (0 - pose.bodyPosition[0]) * w
    pose.bodyPosition[1] += (0.42 - 0.02 - 0.85 * spread - pose.bodyPosition[1]) * w
    pose.bodyPosition[2] += (0 - pose.bodyPosition[2]) * w
    blendTo(bones.Torso, [0.1, -0.08 * s * motion, 0], w)
    blendTo(bones.Chest, [0.06, -0.06 * s * motion, 0], w)
    blendTo(bones.Neck, [-0.06, 0.04 * s * motion, 0], w)
    blendTo(bones.Head, [-0.06, 0.04 * s * motion, 0], w)
    // Arms pump opposite the legs (right arm forward with the left leg; the right leg is
    // forward while sin(phase) > 0).
    const shY = anchors.shoulderR[1] + 0.42
    // (At the shoulders' own width: they used to pump inside the ribs.)
    const wide = Math.abs(anchors.shoulderR[0]) * 0.96
    blendTo(pose.handR, [wide, shY - 0.72 + 0.16 * Math.max(0, s), -0.24 + 0.26 * s * motion], w)
    blendTo(pose.handL, [-wide, shY - 0.72 + 0.16 * Math.max(0, -s), -0.24 - 0.26 * s * motion], w)
    handShape(pose, 'R', 'loose', w)
    handShape(pose, 'L', 'loose', w)
    pose.fingerCurlR = pose.fingerCurlR * (1 - w) + 0.55 * w
    pose.fingerCurlL = pose.fingerCurlL * (1 - w) + 0.55 * w
    handFrame(pose, 'R', w, 0.25, 0.5, 1.3)
    handFrame(pose, 'L', w, 0.25, 0.5, 1.3)
    pose.elbowOut = pose.elbowOut * (1 - w) + 0.1 * w
    dropCards(pose, 1 - w)
  }
  pose.strideAngle = f.phase
  pose.strideSwing = f.swing * w * motion
  pose.walkLock = w
  if (f.away <= 0 && Math.abs(f.yaw) < 1e-4 && Math.abs(f.ox) + Math.abs(f.oz) < 1e-4) return
  fromWalkFrame(pose.bodyPosition, f)
  // The body hangs off its own pivot, a little in toward the table from the seat's origin: carry
  // that round with the turn too, or the arms trail behind the trunk (up to 0.4 when facing back).
  const pivot = anchors.bodyZ ?? 0
  pose.bodyPosition[0] += Math.sin(f.yaw) * pivot
  pose.bodyPosition[2] += (Math.cos(f.yaw) - 1) * pivot
  fromWalkFrame(pose.handR, f)
  fromWalkFrame(pose.handL, f)
  pose.bodyRotation[1] += f.yaw
  // Hand frames are yawed in seat space (mirrored for the left hand).
  pose.frameR[1] = pose.frameR[1]! + f.yaw
  pose.frameL[1] = pose.frameL[1]! - f.yaw
}

function writeChannels(pose: AvatarPose, out: number[]) {
  let index = 0
  for (const bone of ANIMATED_BONES) {
    const value = pose.bones[bone]
    out[index++] = value[0]
    out[index++] = value[1]
    out[index++] = value[2]
  }
  for (let axis = 0; axis < 3; axis += 1) out[index++] = pose.handR[axis]!
  for (let axis = 0; axis < 3; axis += 1) out[index++] = pose.handL[axis]!
  out[index++] = pose.fingerCurlR
  out[index++] = pose.fingerCurlL
  for (let axis = 0; axis < 3; axis += 1) out[index++] = pose.bodyPosition[axis]!
  for (let axis = 0; axis < 3; axis += 1) out[index++] = pose.bodyRotation[axis]!
  out[index++] = pose.cardLift
  out[index++] = pose.drinkLift
  out[index++] = pose.middleFinger
  out[index++] = pose.elbowOut
  out[index++] = pose.elbowUp
  out[index++] = pose.stackGrip
  for (let axis = 0; axis < 4; axis += 1) out[index++] = pose.frameR[axis]!
  for (let axis = 0; axis < 4; axis += 1) out[index++] = pose.frameL[axis]!
  out[index++] = pose.headFollow
  out[index++] = pose.stand
  out[index++] = pose.cardCorner
  out[index++] = pose.cardTap
  out[index++] = pose.cardSquare
  out[index++] = pose.cardHold
  out[index++] = pose.cardGuard
  out[index++] = pose.cardTouch
}

function readChannels(values: readonly number[], state: AvatarAnimatorState): AvatarPose {
  // Filled in place: the pose object (and its small arrays) belongs to the
  // animator state and is reused every frame.
  const pose = state.outPose ?? (state.outPose = emptyPose(state.handTargetR, state.handTargetL))
  pose.handShapeR = state.handTargetR
  pose.handShapeL = state.handTargetL
  pose.instant = false
  pose.hangR = 0
  pose.hangL = 0
  let index = 0
  for (const bone of ANIMATED_BONES) {
    const rotation = pose.bones[bone]
    rotation[0] = values[index++]!
    rotation[1] = values[index++]!
    rotation[2] = values[index++]!
  }
  for (let axis = 0; axis < 3; axis += 1) pose.handR[axis] = values[index++]!
  for (let axis = 0; axis < 3; axis += 1) pose.handL[axis] = values[index++]!
  pose.fingerCurlR = values[index++]!
  pose.fingerCurlL = values[index++]!
  for (let axis = 0; axis < 3; axis += 1) pose.bodyPosition[axis] = values[index++]!
  for (let axis = 0; axis < 3; axis += 1) pose.bodyRotation[axis] = values[index++]!
  pose.cardLift = values[index++]!
  pose.drinkLift = values[index++]!
  pose.middleFinger = values[index++]!
  pose.elbowOut = values[index++]!
  pose.elbowUp = values[index++]!
  pose.stackGrip = values[index++]!
  for (let axis = 0; axis < 4; axis += 1) pose.frameR[axis] = values[index++]!
  for (let axis = 0; axis < 4; axis += 1) pose.frameL[axis] = values[index++]!
  pose.headFollow = values[index++]!
  pose.stand = values[index++]!
  pose.cardCorner = values[index++]!
  pose.cardTap = values[index++]!
  pose.cardSquare = values[index++]!
  pose.cardHold = values[index++]!
  pose.cardGuard = values[index++]!
  pose.cardTouch = values[index++]!
  return pose
}

const scratchTarget: number[] = new Array(CHANNEL_COUNT).fill(0)

/** Hand speeds (right then left) before this frame's spring step, and the hardest a hand sets off (seat units per second squared). */
const handTakeoff = [0, 0, 0, 0, 0, 0]
const HAND_TAKEOFF_MAX = 42

/**
 * An arm has weight: a spring whose goal jumps is at its hardest in the very first frame, which reads as
 * a twitch at the start of every move. A hand gathers speed no faster than this; slowing down is left alone,
 * so it still stops where it should.
 */
function easeHandTakeoff(springs: Spring[], values: number[], start: number, from: number, dt: number) {
  const a = springs[start]!
  const b = springs[start + 1]!
  const c = springs[start + 2]!
  const x = handTakeoff[from]!
  const y = handTakeoff[from + 1]!
  const z = handTakeoff[from + 2]!
  if (Math.hypot(a.velocity, b.velocity, c.velocity) <= Math.hypot(x, y, z)) return
  const gain = Math.hypot(a.velocity - x, b.velocity - y, c.velocity - z)
  const most = HAND_TAKEOFF_MAX * dt
  if (gain <= most) return
  const keep = most / gain
  for (const [spring, was, channel] of [[a, x, start], [b, y, start + 1], [c, z, start + 2]] as const) {
    const lost = (spring.velocity - was) * (1 - keep)
    spring.velocity -= lost
    spring.value -= lost * dt
    values[channel] = spring.value
  }
}

/** Caps the speed of the 3 spring channels starting at `start` (seat units per second). */
function limitHandSpeed(springs: Spring[], values: number[], start: number, max: number, dt: number) {
  const a = springs[start]!
  const b = springs[start + 1]!
  const c = springs[start + 2]!
  const speed = Math.hypot(a.velocity, b.velocity, c.velocity)
  if (speed <= max) return
  const scale = max / speed
  // Roll the position back by the clipped part of this step's travel so the
  // hand really slows instead of only carrying less momentum next frame.
  const excess = 1 - scale
  a.value -= a.velocity * excess * dt
  b.value -= b.velocity * excess * dt
  c.value -= c.velocity * excess * dt
  a.velocity *= scale
  b.velocity *= scale
  c.velocity *= scale
  values[start] = a.value
  values[start + 1] = b.value
  values[start + 2] = c.value
}

/**
 * Advances the animator and returns the smoothed pose. Action cues use a stiff
 * spring so chip pushes stay crisp; everything else settles more softly.
 */
export function updateAvatarAnimator(
  state: AvatarAnimatorState,
  input: AvatarAnimatorInput
): AvatarPose {
  if (process.env.NODE_ENV !== 'production') {
    // Dev review: window.__animForce = { [playerId or '*']: { winner: true, celebration: 'wave', ... } }
    // forces input fields on a seat, to film a gesture on demand.
    const force = (globalThis as { __animForce?: Record<string, Partial<AvatarAnimatorInput>> }).__animForce
    const over = force ? force[input.playerId] ?? force['*'] : undefined
    if (over) input = Object.assign(devForcedInput, input, over)
    // Dev review: window.__animTimeScale slows (or freezes, 0) the animator's own clock, so a
    // gesture can be filmed frame by frame even when the renderer is slow.
    const scale = (globalThis as { __animTimeScale?: number }).__animTimeScale
    let clock = devClocks.get(state)
    if (typeof scale === 'number') {
      if (!clock) devClocks.set(state, (clock = { time: input.time }))
      clock.time += input.delta * scale
      input = Object.assign(input === devForcedInput ? devForcedInput : Object.assign(devForcedInput, input), { time: clock.time, delta: input.delta * scale })
    } else if (clock) {
      devClocks.delete(state)
    }
    // Dev review: over.$timed = ['shotElapsed', 'flipOff.elapsed', ...] runs those fields as a
    // clock from the first forced frame, so timed gestures (pranks, shots) can be filmed.
    const timed = over && (over as { $timed?: string[] }).$timed
    if (timed) {
      let start = devTimedStarts.get(over!)
      if (start === undefined) devTimedStarts.set(over!, (start = input.time))
      const elapsed = input.time - start
      const target = input as unknown as Record<string, unknown>
      for (const path of timed) {
        const [head, tail] = path.split('.') as [string, string | undefined]
        if (tail) {
          const nested = target[head] as Record<string, unknown> | null | undefined
          if (nested) nested[tail] = elapsed
        } else {
          target[head] = elapsed
        }
      }
    }
  }
  const profile = process.env.NODE_ENV !== 'production' ? (globalThis as { __animProf?: Record<string, number> }).__animProf : undefined
  const started = profile ? performance.now() : 0
  if (!input.cueActive && betStillGoing(state, input)) input.cueActive = true
  const pose = updateAvatarAnimatorInner(state, input)
  if (profile) {
    profile.anim = (profile.anim ?? 0) + performance.now() - started
    profile.calls = (profile.calls ?? 0) + 1
  }
  return pose
}

const devForcedInput = {} as AvatarAnimatorInput

/** Chill room: idle life is quieter (smaller breathing and shifts, rarer fidgets). Set once per frame by the room. */
let calmMode = false
export function setAvatarCalmMode(on: boolean) {
  calmMode = on
}
const devClocks = new WeakMap<AvatarAnimatorState, { time: number }>()
const devTimedStarts = new WeakMap<object, number>()

function updateAvatarAnimatorInner(
  state: AvatarAnimatorState,
  input: AvatarAnimatorInput
): AvatarPose {
  // A calm seat (nothing quick going on) rebuilds its target every other
  // frame; the springs below still advance every frame, so the motion stays
  // smooth and the only cost is up to a frame of latency on slow idle cues.
  const calm = state.initialized && !input.reducedMotion && !input.cueActive && !input.flipOff && !input.chipFlick && !input.punch && input.punchedElapsed == null && !input.dealing &&
    input.shotElapsed == null && input.bonkElapsed == null && input.drinkElapsed == null && input.blackoutElapsed == null &&
    !input.winner && !input.loser && !input.passedOut && !input.otherWinner && (input.boardRevealAge ?? Infinity) > 2 &&
    !(process.env.NODE_ENV !== 'production' && (globalThis as { __animFullRate?: boolean }).__animFullRate)
  let target = state.targetPose
  if (calm && state.skipTarget && target) {
    state.skipTarget = false
    state.owedDelta += input.delta
  } else {
    state.skipTarget = calm
    target = computeAvatarTargetPose(state, input, target ?? (state.targetPose = emptyPose(state.handTargetR, state.handTargetL)))
  }
  writeChannels(target, scratchTarget)

  if (input.reducedMotion || !state.initialized) {
    state.springs.forEach((spring, index) => {
      spring.value = scratchTarget[index]!
      spring.velocity = 0
    })
    state.initialized = true
    target.instant = true
    return target
  }

  // Semi-implicit spring integration with fixed substeps: unconditionally
  // stable at any frame rate (a slow frame can never launch an avatar).
  // Flick-offs and hiccups need snap; passing out sinks slowly.
  const prankActive = Boolean(input.chipFlick) || Boolean(input.dealing) || Boolean(input.punch) ||
    (input.punchedElapsed !== null && input.punchedElapsed !== undefined) ||
    (input.shotElapsed !== null && input.shotElapsed !== undefined) ||
    (input.bonkElapsed !== null && input.bonkElapsed !== undefined)
  // The blackout lands fast (a bonk, not a slow sink).
  const bonking = input.passedOut && input.blackoutElapsed !== null && input.blackoutElapsed !== undefined && input.blackoutElapsed < 1.1
  // Punch strike and impact snap need fast response.
  // (On the beat clock: a far-seat walker strikes after the walk, not at the raw time.)
  const punchBeat = input.punch ? getPunchBeatTime(input.punch.elapsed, input.punch.walk?.seconds ?? 0) : 0
  const punchSnap = Boolean(
    input.punch && punchBeat >= PUNCH_WINDUP_END - 0.08 && punchBeat <= PUNCH_IMPACT_HOLD_END + 0.1
  ) || (input.punchedElapsed !== null && input.punchedElapsed !== undefined && input.punchedElapsed >= 0 && input.punchedElapsed < 0.55)
  // The rail slap needs snap too (its strikes are ~0.12s).
  const slapping = Boolean(input.loser) && state.loserStyle === 4
  const omegaGoal = punchSnap ? 20 : input.cueActive || bonking || slapping ? 16 : input.flipOff || prankActive ? 14 : input.winner ? 12 : input.passedOut ? 5 : 9
  // Ease the stiffness itself toward its goal (about 0.14s): the cue's target
  // and the spring never both jump in the same frame. A bonk / blackout / punch snap needs
  // its snap immediately.
  const dt = Math.min(0.1, Math.max(0.0001, input.delta))
  if (bonking || punchSnap) state.omega = omegaGoal
  else state.omega += (omegaGoal - state.omega) * (1 - Math.exp(-dt / 0.14))
  const omega = state.omega
  const struck = input.punchedElapsed !== null && input.punchedElapsed !== undefined && input.punchedElapsed >= 0 && input.punchedElapsed < 0.2
  const strikeOmega = struck ? 42 : input.punch && punchBeat >= PUNCH_WINDUP_END && punchBeat <= PUNCH_IMPACT_HOLD_END ? 46 : 0
  const steps = Math.max(1, Math.ceil(dt / (strikeOmega > 0 ? 1 / 240 : 1 / 120)))
  const h = dt / steps
  const values = state.smoothed
  const springs = state.springs
  for (let axis = 0; axis < 6; axis += 1) handTakeoff[axis] = springs[HAND_R_CHANNEL + axis]!.velocity
  for (let index = 0; index < springs.length; index += 1) {
    const spring = springs[index]!
    const goal = scratchTarget[index]!
    // Spine and body settle with a little overshoot for weight; hands track tightly.
    const zeta = index < 6 || (index >= BODY_CHANNEL_START && index < BODY_CHANNEL_START + 3) ? 0.62 : 0.95
    // (Round 13, measured: at the shared stiffness the fist reached the cheek 0.1 s after the
    // impact time and the punched head left 0.1 s after that. The punching hand and the
    // punched head and spine track tightly through the strike so contact is on the beat.)
    const w = strikeOmega > 0 && ((index >= HAND_R_CHANNEL && index < HAND_R_CHANNEL + 3) || (struck && (index < BONE_CHANNELS || (index >= BODY_CHANNEL_START && index < BODY_CHANNEL_START + 6)))) ? strikeOmega : omega
    for (let step = 0; step < steps; step += 1) {
      const acceleration = -2 * zeta * w * spring.velocity - w * w * (spring.value - goal)
      spring.velocity += acceleration * h
      spring.value += spring.velocity * h
    }
    if (!Number.isFinite(spring.value)) {
      spring.value = goal
      spring.velocity = 0
    }
    values[index] = spring.value
  }
  // A hand is a limb, not a projectile: cap how fast a wrist target may travel
  // (a chin rest to the chips is a big move; the arm should swing there, not
  // whip). Gestures that really are quick (flick-off, chip flick, shot) get more.
  const handSpeedMax = input.punch ? 34 : input.flipOff || prankActive ? 9 : input.cueActive || slapping ? 5.5 : 4.2
  if (!input.punch && !input.flipOff && !prankActive && !bonking) {
    easeHandTakeoff(springs, values, HAND_R_CHANNEL, 0, dt)
    easeHandTakeoff(springs, values, HAND_L_CHANNEL, 3, dt)
  }
  limitHandSpeed(springs, values, HAND_R_CHANNEL, handSpeedMax, dt)
  limitHandSpeed(springs, values, HAND_L_CHANNEL, handSpeedMax, dt)
  // Walking (far-seat punch): the body and hands follow the path tightly, so the legs'
  // step cycle (matched to the path) keeps the feet planted instead of sliding.
  const lock = target.walkLock
  if (lock > 0) {
    const lockChannel = (index: number) => {
      const spring = springs[index]!
      spring.value += (scratchTarget[index]! - spring.value) * lock
      values[index] = spring.value
    }
    for (let k = 0; k < 3; k += 1) {
      lockChannel(HAND_R_CHANNEL + k)
      lockChannel(HAND_L_CHANNEL + k)
      lockChannel(BODY_CHANNEL_START + k)
    }
    lockChannel(BODY_CHANNEL_START + 4)
  }
  const pose = readChannels(values, state)
  // (The springs overshoot a little on the spine: hold the knocked head inside its limits here too.)
  if (isHeadThrown(input)) limitHeadThrow(pose)
  pose.strideAngle = target.strideAngle
  pose.strideSwing = target.strideSwing
  pose.walkLock = target.walkLock
  pose.lunge = target.lunge
  return pose
}
