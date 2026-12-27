import * as THREE from 'three'
import { HOLE_PRINT_STRIP } from './sceneTextures'
import { buildCardGeometry, createCardMesh, disposeCardMesh, setCardFace, type CardFace, type CardMesh } from './cardMeshes'
import {
  createHeroHandsAnchors,
  createHeroHandsPose,
  DEAL_LEFT_X,
  DEAL_RIGHT_X,
  evaluateHeroHands,
  getHeroGestureSeconds,
  REST_X,
  REST_Y,
  followHandPose,
  HAND_DEPTH,
  REST_DEPTH,
  REST_PITCH,
  createHandVelocity,
  type HandVelocity,
  MIN_HAND_DEPTH,
  MAX_REACH_Y,
  type HandPose,
  HandTouch,
  type HeroHandsAnchors,
  type HeroDealInput,
  type HeroHandsInput,
  type HeroHandsPose,
  HERO_FLIP_OFF_SECONDS,
  HERO_FLINCH_SECONDS,
  HERO_PUNCH,
  PUNCH_GUARD,
  HERO_PUNCH_SECONDS,
  HERO_IDLE_SECONDS,
  HeroIdle,
  getIdleTapLift,
  getHeroPace,
  getHeroPileHeight,
  getPilePush,
  getWagerBothHands,
  getWagerTravelSeconds,
  WAGER_DEPART_SECONDS,
  RECEIVE_SECONDS,
  FLIP_POSE,
  getRestY,
  getRestX,
} from './firstPersonHandPose'
import {
  buildHandGeometry,
  createHandHullMaterial,
  createHandMaterial,
  getHullWidth,
  handSkinColor,
  HAND_MORPH,
  HAND_SCALE,
  type HandColors,
  type HandHullMaterial,
  getHandShapePoses,
  getHandMorphSlots,
  setHandMorphSlots,
} from './firstPersonHandMesh'
import { createShuffleDeck, createShuffleState, HERO_DECK_CARD, HERO_SHUFFLE, HERO_SHUFFLE_HOME, HERO_SHUFFLE_MIN_SECONDS, HERO_SHUFFLE_REACH, HERO_SHUFFLE_SECONDS, sampleHeroShuffle, squashShuffle, writeShuffleDeck, type ShuffleDeck, type ShuffleState } from './firstPersonShuffle'
import { type ThreeActionPlaybackState } from './actionPlayback'
import { createHeroActionClock, createHeroActionClockOut, HeroClockState, resetHeroActionClock, stepHeroActionClock, type HeroActionClock, type HeroActionClockOut } from './heroActionClock'
import { readHeroActionIntent } from '@/lib/heroActionIntent'
import { loadRocketboxSource } from './avatarAssetLoader'
import { ROCKETBOX_BODY_SKIN_TONE, type RocketboxAvatarModelId } from './avatarModelCatalog'
import { setAvatarSkinTone } from './avatarStyle'
import {
  buildRiggedHandGeometry,
  realisticTouchShapes,
  realisticHoldShapes,
  realisticShuffleShapes,
  bakeRestingHandOcclusion,
  createRealisticHandMaterial,
  sleeveDebug,
  setSleeveOutfit,
  createRealisticHandSource,
  HAND_HOLD_MORPH,
  REAL_FLIP,
  REAL_FIST,
  REAL_HOLD,
  REAL_SHUFFLE,
  REAL_REST,
  realisticFlipShapes,
  realisticPropShapes,
  type HandSite,
  realisticHandShapes,
  realisticHoldShape,
  realisticShapeReference,
  setActiveRealisticHand,
  type RealisticHandSource,
} from './firstPersonHandRealistic'
import { addStillSkin, aimForearm, ANGLE, createDirectSkeleton, createHandRig, createHandRigShape, getRigSite, HAND_JOINTS, mixHandAngles, poseHandRig, resetSkeleton, skinVertex, type HandRig, type HandRigShape } from './firstPersonHandRig'
import { getPokerActionMotionProfile } from './pokerActionPose'
import { getPunchImpactAt } from './prankTimeline'
import { WAGER_CHIPS_PER_COLUMN } from './tableWagerLayout'
import { DEFAULT_PEEK_STYLE_3D, readPeekStyle3D, type PeekStyle3D } from '@/lib/peekStyle'
import { FELT_TOP_Y } from './tableArt'
import type { ThreeActionCue } from './tableViewModel'

/**
 * The hero's own forearms and hands, first-person, riding on the camera like
 * the first-person drink. Two draw calls (one merged, morphing hand mesh per
 * hand) plus two toss cards that only exist during a fold. The pose comes from
 * firstPersonHandPose.ts; this file builds the meshes, places them and adapts
 * the room's seat/wager/prank state into the pose input.
 */

/** A tossed card is drawn this much larger than one lying on the rail (it is seen from further off, and has to read as it flies). */
const TOSS_CARD_SCALE = 1.15
/** The hero's own hole cards as drawn in the hands and on the rail (metres across: a touch over a real card, for the indices). */
const HOLE_CARD_WIDTH = 0.074
const CARD_ASPECT = 88 / 63
/** The hole cards' own stock: thick enough that its cut edge is seen (card widths). */
const HOLE_CARD_THICKNESS = 0.018
const HOLE_CARD_RADIUS = 0.06
/**
 * The hole cards while the hero looks at them. They stay face down on the rail, are drawn a little
 * toward the player (`depth` from the lens, along the rail's own plane: they never leave it), and
 * their near end is bent up by the thumb: a real curve in the cards' own geometry.
 * `curl`: the share of the card's length that bends (the corner index, rank over suit, stands in it);
 * `angle`: how far its near edge turns up (rad; the eye looks down on the cards from above and behind,
 * so the strip leans a little back past upright to face it square: the index is not foreshortened); `arc`: the share of the bent part that is
 * the curve itself (the rest stands straight); `twist`: how much more the thumb's corner lifts than
 * the other; `shift` and `skew`: the overlap of the two cards (card widths) and how far they are
 * askew (none while looked at: leaning back, two askew strips would cut through each other); `under`:
 * the lower card bends less, so the two never read as one sheet and its strip stays in front.
 */
export const PEEK_CARDS: PeekCardsSpec = { curl: HOLE_PRINT_STRIP, angle: 2.0, arc: 0.36, twist: 0.16, shift: 0.76, skew: 0, under: 0.85, depth: 0.62, corner: 0, top: 0, rise: 0, tilt: 0, fan: 0, pull: 0 }

/**
 * How one peek style lays the cards out while they are looked at (see PEEK_CARDS for the first eight).
 * `corner`: 0 bends the near end across the card; above 0 only the near-left corner is lifted, along a
 * diagonal fold this far in from the corner (card widths). `top`: which card lies on the other (0 the
 * left, 1 the right). `rise`, `tilt`, `fan`, `pull`: picked up (Pick up): metres off the rail, how far
 * the cards are turned up toward the eye about their far edge (rad), the fan between the two (rad), and
 * metres drawn in toward the player.
 */
export interface PeekCardsSpec {
  curl: number
  angle: number
  arc: number
  twist: number
  shift: number
  skew: number
  under: number
  depth: number
  corner: number
  top: number
  rise: number
  tilt: number
  fan: number
  pull: number
  /** A corner lift's fold: how far its line turns from straight across the card (rad; a quarter turn halved, the true diagonal, if unset). */
  slant?: number
  /** The cards turned on the rail as they are looked at (rad; a quarter turn lays them sideways, long edge to the player). */
  turn?: number
  /** The two cards' offset toward the far side (card widths, the right card's from the left's): a stagger so both near corners show. */
  stagger?: number
}
/**
 * Where the hand that looks goes, in the cards' own frame (metres: x to the right, y up, z toward the
 * player; from the middle of the fold line on the rail, or, picked up, from the middle of the pair with
 * y up the cards and z out of their faces). `at` is where its working fingers meet (the middle of its
 * thumb, index and middle fingertips), so every person's hand is seated by its fingertips whatever its
 * size; `turn` its pitch, yaw and roll there; `lift` how high it arcs on its way over; `swing` how far
 * it is still turned out when it takes the cards (rad: it turns them as it draws them in). Written for
 * the right hand (a left-handed look is its mirror image). See REAL_HOLD for its fingers.
 */
export interface GripSpec {
  at: readonly [number, number, number]
  turn: readonly [number, number, number]
  lift: number
  swing?: number
}
export const GRIP: GripSpec = { at: [0.0445, 0.0114, -0.0193], turn: [0.088, 0.6984, -0.2487], lift: 0.045 }
/**
 * The other hand while the hero looks: it stands on its little-finger edge on the rail beyond the
 * cards, fingers cupped round their far side, a clear gap between it and them. Wrist in the rail's
 * frame (`right`, `forward`, `up`, m, from the middle of the fold line); `turn`: the fingers point along the rail to the right, this much toward the far
 * side; `lean`: the top of the hand leans over toward the cards; `fist`: how far the fingers cup.
 */
export const GUARD = { right: -0.108, forward: 0.062, up: 0.022, turn: 0.72, lean: 0.45, dip: 0, fist: 0.9, lift: 0.05 }
/**
 * The look, staged on its own clock (0 = cards on the rail, 1 = looked at; `up` and `down` are
 * the seconds each way). Each part runs over its own window of that clock: the left hand comes off
 * the cards and the right comes over (`reach`), the cards are drawn in (`slide`), and only then
 * does the thumb bend the near end up (`bend`). The other hand stands guard last (`guard`), once
 * the cards have passed the place it stands on. Setting them down is the same in reverse.
 */
export const PEEK_TIMING = { up: 1, down: 0.7, reach: [0, 0.42], slide: [0.3, 0.7], bend: [0.62, 1], guard: [0.68, 1] }

/**
 * The 3D peek styles (the player picks one, see lib/peekStyle.ts). Each says which hand does the
 * looking (`side`: 1 the right, -1 the left; the other guards when `guard` is set), how the cards are
 * laid out (`cards`), where the hands go (`grip`, `guard`, in the frame of GRIP and GUARD, mirrored for
 * a left-handed look), and the look's clock (`timing`).
 *  - lift (Thumb lift): the right hand comes over the cards, draws them in a little and its thumb bends
 *    the near ends up; the left stands guard, cupped, its forearm coming in from the near left.
 *  - corner (shown as "Sideways"): the left hand draws the cards in and turns them a quarter turn,
 *    long edge to the player, side by side and a little staggered, cups behind them and its thumb
 *    bends up the near long edge, most at the left corner, where the sideways print (see
 *    paintSidewaysCardFace) stands upright; the right cups round the far side.
 *  - pickup (Pick up): the right hand picks both cards up by their near edge and turns them up to the
 *    eyes in a small fan, held low and close over the rail; the left stays where it rests.
 */
export interface PeekStyleSpec {
  side: 1 | -1
  cards: PeekCardsSpec
  grip: GripSpec
  guard: typeof GUARD | null
  timing: typeof PEEK_TIMING
}
export const PEEK_STYLE_SPECS: Record<PeekStyle3D, PeekStyleSpec> = {
  lift: { side: 1, cards: PEEK_CARDS, grip: GRIP, guard: GUARD, timing: PEEK_TIMING },
  corner: {
    side: -1,
    cards: { curl: 0.3, angle: 2.0, arc: 0.4, twist: 0, shift: 1.0, skew: 0.04, under: 0.92, depth: 0.66, corner: 0.62, top: 1, rise: 0, tilt: 0, fan: 0, pull: 0, slant: 1.75, turn: Math.PI / 2, stagger: 0.25 },
    grip: { at: [0.066, 0.005, 0.0035], turn: [0.1604, 0.7077, -0.181], lift: 0.04, swing: 0.45 },
    guard: { right: -0.09, forward: 0.09, up: 0.05, turn: 0.9, lean: 0.45, dip: 0, fist: 0.5, lift: 0.05 },
    timing: { up: 1.05, down: 0.7, reach: [0, 0.4], slide: [0.3, 0.68], bend: [0.62, 1], guard: [0.55, 1] },
  },
  pickup: {
    side: 1,
    cards: { curl: HOLE_PRINT_STRIP, angle: 0, arc: 0.36, twist: 0, shift: 0.75, skew: 0.02, under: 1, depth: 0.7, corner: 0, top: 0, rise: 0, tilt: 1.75, fan: 0.3, pull: 0.17 },
    grip: { at: [0.0321, -0.0132, 0.0013], turn: [0.1976, 0.6541, -1.6328], lift: 0.035 },
    guard: null,
    timing: { up: 1.05, down: 0.8, reach: [0, 0.4], slide: [0.3, 0.85], bend: [0.55, 1], guard: [0.6, 1] },
  },
  // Quick glance: the thumb lift done fast and small. The cards are hardly drawn in (they stay near
  // where they lie), the corners come up a little less, and the other hand still guards the far side,
  // a touch nearer and late in the look (early, at this pace, it was thrown across the cards).
  glance: {
    side: 1,
    cards: { ...PEEK_CARDS, angle: 1.85, depth: 0.71, arc: 0.4 },
    grip: { ...GRIP, lift: 0.03 },
    guard: { ...GUARD, lift: 0.03, forward: 0.07 },
    timing: { up: 0.5, down: 0.48, reach: [0, 0.5], slide: [0.2, 0.62], bend: [0.48, 1], guard: [0.4, 1] },
  },
  // Cupped hands: both hands come in at once and cup round the cards from either side, the left
  // close in at their near-left corner, leaning over them (not standing off beyond them); the right
  // thumb lifts the near ends inside the cup.
  cupped: {
    side: 1,
    cards: { ...PEEK_CARDS, angle: 1.9, depth: 0.66 },
    grip: GRIP,
    guard: { right: -0.1, forward: 0.03, up: 0.045, turn: 0.75, lean: 0.62, dip: 0, fist: 0.58, lift: 0.04 },
    timing: { up: 0.95, down: 0.7, reach: [0, 0.42], slide: [0.3, 0.7], bend: [0.62, 1], guard: [0.05, 0.6] },
  },
}
/**
 * The hole cards once they are face up for good (showdown, between hands): no hand holds them.
 * They lie nearer the player (`depth` from the lens) and propped toward the eye (`tilt`, rad),
 * big enough to read; `dy` is their middle against the DOM card row's (NDC).
 */
export const CARDS_SHOWN = { depth: 0.62, tilt: 0.62, dy: 0.05 }
/**
 * The cards lying on the rail in front of the hero: where (NDC y: the near part of the padded
 * rail, which the camera always frames at the same height; x is the DOM card row's), how far
 * from the lens, the overlap of the two, how far they are askew, and how far left of them the
 * left wrist rests (px at an 850 px tall view): beside them, thumb by their edge, never through them.
 */
export const CARDS_ON_RAIL = { y: -0.53, depth: 0.78, shift: 0.62, skew: 0.2, restLeftPx: 184 }
/**
 * The muck: where the hero's folded cards land (screen NDC of the spot on the felt, left of the
 * pot readout and in front of the pot), how big they are there (world units: the table's own
 * cards), the times of the flight and the skid (s), and how far they skid and slip apart (world
 * units). They lie there, face down like everyone's, until the hand's cards are taken in.
 */
export const MUCK = { x: -0.24, y: -0.29, width: 0.44, fly: 0.46, skid: 0.42, slide: 0.42, apart: 0.16, arc: 0.07 }
/** The folded cards have come to rest, and a moment more (s): the page's own row may show again. */
const MUCK_SETTLED = 3
/** A dealing wrist keeps this far (NDC) left of the action tray: half a drawn hand, the cocked swing and a margin. */
const HAND_CLEAR_OF_TRAY = 0.1 * (HAND_SCALE / 0.66)
/** Half a drawn hand's width on screen (NDC). */
const HAND_HALF_WIDTH = 0.075 * (HAND_SCALE / 0.66)
/** Everything the rig draws must stay clear of the lens plane. */
const MIN_FORWARD = MIN_HAND_DEPTH

export interface FirstPersonHands {
  root: THREE.Group
  right: THREE.SkinnedMesh
  left: THREE.SkinnedMesh
  /** The joints of each realistic hand (null while the drawn hands stand in): see firstPersonHandRig.ts. */
  rigs: { right: HandRig; left: HandRig } | null
  /** How far each hand is moved so its fingers are on what they touch (camera space, m; eased: see applyTouch). */
  touch: { right: THREE.Vector3; left: THREE.Vector3 }
  touchSpeed: { right: THREE.Vector3; left: THREE.Vector3 }
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
  /** Silhouette ink: a back-face hull of each hand (a child mesh, one extra draw per hand). */
  hull: HandHullMaterial
  hulls: THREE.Mesh[]
  colors: HandColors
  colorKey: string
  cards: CardMesh[]
  /** The hole cards' own geometry (not the table's shared one): it bows when the cards are held. */
  bendable: BendableCard[]
  /**
   * The hero's own two hole cards, drawn by the rig (the same two meshes the fold tosses): which
   * cards they show, the DOM card row they stand in for (measured for the spot, read for its
   * concealed / peeking / folded / dealt state) and where they are between rail and hand.
   */
  hole: {
    key: string
    /** How many of the hero's cards had landed from the deal last frame, and when the latest one landed (scene s). */
    landedCount: number
    landedAt: number
    /** The cards of this key have been folded away. */
    foldedKey: string
    foldSeenAt: number
    row: HTMLElement | null
    rowAt: number
    host: HTMLElement | null
    /** 0..1: face up on the rail (the hand is over: the cards are no longer concealed from the hero). */
    up: number
    /** The two faces of this key (painted on the meshes only while the hero may see them: see `facesOn`). */
    faces: CardFace[]
    /**
     * The meshes carry their printed faces. False (the back's art on both sides) whenever the hero is
     * not peeking and the hand is not over: no camera angle, animation or hook can then show a rank.
     */
    facesOn: boolean
    /** 0..1: how far the cards are bowed in the hand (their own geometry, re-bent as it changes). */
    bend: number
    /** The fold's fingers have the pair: where each card is from the pinch (camera space, m) and how it lies, as they closed on it. */
    carrying: boolean
    carry: Array<{ offset: THREE.Vector3; quaternion: THREE.Quaternion }>
    /** When the folded cards left the hand for the muck (-1: none there), and which hand of the table's that was. */
    muckAt: number
    muckHand: number | undefined
    muckKey: string
    muckSeed: number
    muckFrom: Array<{ position: THREE.Vector3; quaternion: THREE.Quaternion }>
    muckLand: THREE.Vector3
    /** The way they were thrown (world: along the felt away from the player). */
    muckForward: THREE.Vector3
  }
  /** A soft contact shadow under each hand (right, left), lying in the table's plane: the hands sit on the rail instead of floating over it. */
  shadows: THREE.Mesh[]
  shadowMaterial: THREE.MeshBasicMaterial
  /**
   * Each hand's cast shadow (right, left): the hand's own shape, laid flat on the rail away from the
   * lamp, so fingers throw finger-shaped shadows (the soft blob above is only the dark under the palm).
   */
  casts: THREE.SkinnedMesh[]
  castMaterial: THREE.MeshBasicMaterial
  /** The soft dark under the two hole cards while they lie on the rail. */
  cardsShadow: THREE.Mesh
  /** Shading laid on the looked-at cards (per card: its face side, its back): the crease of the bend and the shadow of the card lying on it. */
  shades: THREE.Mesh[][]
  /** The look's clock and its staged parts (see PEEK_TIMING), all 0..1. */
  peek: { t: number; guardT: number; reach: number; slide: number; bend: number; guard: number; guardSpeed: number; style: PeekStyle3D }
  /** Smoothed pose actually drawn. */
  shown: HeroHandsPose
  /** Spring velocities that carry each drawn hand to its target (no sudden starts). */
  velocity: { right: HandVelocity; left: HandVelocity }
  /** Target pose for this frame (scratch). */
  target: HeroHandsPose
  input: HeroHandsInput
  anchors: HeroHandsAnchors
  /** Scratch for the dealer gesture. */
  deal: HeroDealInput
  /** Where the resting and dealing wrists want to be (NDC x); the anchors ease toward it so a tray opening or closing slides the hands, never snaps them. */
  layoutTarget: { dealRightX: number; dealLeftX: number; restRightX: number; restLeftX: number; trayLeftX: number }
  /** The hands were hidden last frame (they ease back in). */
  wasHidden: boolean
  winnerSince: number
  /**
   * The hero's own action gesture's clock: it starts on the button press (lib/heroActionIntent.ts),
   * not on the server's answer, and carries on from there when the answer comes (heroActionClock.ts).
   */
  actionClock: HeroActionClock
  actionClockOut: HeroActionClockOut
  /** The small idle move under way (see HeroIdle): when it began (scene s; -Infinity: none), which, and when the next may start. */
  idle: { at: number; kind: HeroIdle; next: number; count: number }
  /**
   * The hero's own shuffle (firstPersonShuffle.ts), when the button comes to them: when it starts (scene
   * s; -Infinity: none), how fast it runs (1: its natural pace), and when it was cut short. The room
   * starts it (startHeroShuffle) and keeps `spot` on the deck where it lies on the felt; while `held`,
   * the deck is drawn here, in the hands, and not on the table.
   */
  shuffle: { at: number; rate: number; cutAt: number; held: boolean; weight: number; state: ShuffleState; deck: ShuffleDeck; spot: THREE.Vector3; size: number }
  /**
   * Another module's hold on a hand (the first-person smoke): each given pose field is eased toward
   * by `weight` on the drawn pose, and `shape` takes over the fingers by it. Null or weight 0: the
   * hand is this rig's alone. Set it every frame before updateHeroHands.
   */
  override: { right: HandOverride | null; left: HandOverride | null }
  /** Whether each hand is busy with something of the game's (see getHeroHandsBusy). */
  busy: { right: boolean; left: boolean }
  /** How the latest pressed action is done (pickHeroStyles), and when the hero's turn began (scene s; -1: not his). */
  style: { check: 'single' | 'double' | 'knuckle'; fold: 'slide' | 'snap' | 'toss'; finish: number; pace: number }
  turnSince: number
  /** Pots won and hands lost so far (the reaction styles take turns, so two in a row never match). */
  wins: number
  /** When the hero's latest played-out loss showed (scene s; -1 when none). */
  loserSince: number
  /** The hero's own punch: its elbow (x, y, z: metres in the lens's space) and the fist's turn (w), as last posed. */
  punchElbow: THREE.Vector4
  losses: number
  lastTime: number
  measureAt: number
  /** The glass is in the left hand: when no hand can pitch the cards they leave a deck spot set on the right instead. */
  deckAtRight?: boolean
  /** Dev/test: force a gesture on a fixed clock (scripts/snap-fp-hands.mjs). */
  /** Dev/test: hide the rig entirely (perf comparisons). */
  forceHide?: boolean
  /** The realistic person whose arms the hands are (null: the procedural hands). */
  realisticPerson: RocketboxAvatarModelId | null
  realisticGeneration: number
  /** The realistic arms are on (false while they load: the drawn hands are not shown meanwhile). */
  realisticReady: boolean
  /** The realistic arms failed to load: the drawn hands stand in. */
  realisticFailed: boolean
  /** When the realistic arms were asked for (frame time, s): after a while the drawn hands stand in. */
  realisticRequestedAt: number
  /**
   * Set by the room: starts the shader link for `probe` (a throwaway mesh with
   * the new look) and calls `swap` once it is done, so changing to the
   * realistic arms never stalls a frame on a link. Unset: swap at once.
   */
  linkBeforeSwap?: (probe: THREE.Object3D, swap: () => void) => void
  disposed: boolean
  /**
   * Development builds only (never read in production): a gesture forced on a fixed clock for
   * capture scripts. It cannot look at the cards: a peek is only ever the real one.
   */
  debugForce: { cue: ThreeActionCue; elapsedMs: number; wagerShare?: number; winnerSeconds?: number; flickSeconds?: number; offTurn?: boolean; turn?: boolean; flipOff?: { seconds: number; x: number; y: number }; hitSeconds?: number; punch?: { seconds: number; x: number; y: number }; received?: { seconds: number; count: number }; winStyle?: number; loseSeconds?: number; loseStyle?: number; style?: Partial<HeroHandsInput['profile']> } | null
  /** Development builds only (not created in production): live tuning tables and a rebuild of the hand shapes. */
  dev?: Record<string, unknown>
}

/** Dev hooks are compiled out of production builds. */
const DEV_HOOKS = process.env.NODE_ENV !== 'production'

export function createFirstPersonHands(camera: THREE.Camera): FirstPersonHands {
  const root = new THREE.Group()
  root.name = 'first-person-hands'
  root.renderOrder = 9
  const colors: HandColors = {
    skin: new THREE.Color('#d9a27c'),
    sleeve: new THREE.Color('#2b2f3a'),
    cuff: new THREE.Color('#d6d0c4'), // off-white: a near-white cuff bloomed into a glow under the lamps
  }
  const geometry = buildHandGeometry()
  addStillSkin(geometry)
  const material = createHandMaterial(colors)
  const hull = createHandHullMaterial()
  const hulls: THREE.Mesh[] = []
  const makeHand = (mirror: boolean) => {
    const mesh = new THREE.SkinnedMesh(geometry, material)
    // (The joints are the hand's own space: the rig writes their matrices, see firstPersonHandRig.ts.)
    mesh.bindMode = THREE.DetachedBindMode
    mesh.bind(createDirectSkeleton(), new THREE.Matrix4())
    mesh.name = mirror ? 'first-person-hand-left' : 'first-person-hand-right'
    mesh.frustumCulled = false
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.renderOrder = 9
    mesh.matrixAutoUpdate = true
    mesh.rotation.order = 'YXZ'
    // The ink hull rides on the hand (same geometry, same morphs, pushed out along the normals).
    const ink = new THREE.Mesh(geometry, hull.material)
    ink.name = 'first-person-hand-ink'
    ink.frustumCulled = false
    ink.castShadow = false
    ink.receiveShadow = false
    ink.renderOrder = 8
    // Physically lit hands have no cartoon ink: the hull stays (same morphs) but is not drawn.
    ink.visible = false
    mesh.add(ink)
    hulls.push(ink)
    root.add(mesh)
    return mesh
  }
  const right = makeHand(false)
  const left = makeHand(true)
  const cards = [createCardMesh(HOLE_CARD_WIDTH), createCardMesh(HOLE_CARD_WIDTH)]
  const bendable: BendableCard[] = []
  const shades: THREE.Mesh[][] = []
  cards.forEach((card, index) => {
    // Just the card: no contact shadow on the felt.
    card.shadowMesh.visible = false
    card.holePrint = true
    // The face keeps a little light of its own (it is turned away from the lamp when it is lifted),
    // low enough that the bend still shades it.
    card.faceMaterial.emissive.setScalar(0.16)
    // The cut edge reads as a line of board between the two printed sides.
    ;(card.edgeMesh.material as THREE.MeshStandardMaterial).color.set('#cfc5ae')
    bendable.push(makeBendable(card))
    card.group.visible = false
    card.group.renderOrder = 8
    const pair = [card.faceMesh, card.backMesh].map((side, which) => {
      const shade = new THREE.Mesh(side.geometry, createCardShadeMaterial(index, which === 0))
      shade.name = 'first-person-hole-card-shade'
      shade.renderOrder = 2
      shade.visible = false
      card.group.add(shade)
      return shade
    })
    shades.push(pair)
    card.group.traverse(object => {
      object.frustumCulled = false
      object.castShadow = false
      object.receiveShadow = false
    })
    root.add(card.group)
  })
  const shadowMaterial = createContactShadowMaterial()
  const shadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const shadows = [0, 1].map(index => {
    // One material each (the same program): each hand's shadow fades on its own.
    const shadow = new THREE.Mesh(shadowGeometry, index === 0 ? shadowMaterial : shadowMaterial.clone())
    shadow.name = index === 0 ? 'first-person-hand-shadow-right' : 'first-person-hand-shadow-left'
    shadow.frustumCulled = false
    shadow.castShadow = false
    shadow.receiveShadow = false
    shadow.renderOrder = 7
    shadow.visible = false
    root.add(shadow)
    return shadow
  })
  const castMaterial = createCastShadowMaterial()
  const casts = [right, left].map((hand, index) => {
    const cast = new THREE.SkinnedMesh(geometry, index === 0 ? castMaterial : createCastShadowMaterial())
    cast.bindMode = THREE.DetachedBindMode
    cast.bind(hand.skeleton, new THREE.Matrix4())
    cast.name = index === 0 ? 'first-person-hand-cast-right' : 'first-person-hand-cast-left'
    cast.frustumCulled = false
    cast.castShadow = false
    cast.receiveShadow = false
    cast.renderOrder = 7
    cast.matrixAutoUpdate = false
    cast.visible = false
    root.add(cast)
    return cast
  })
  const cardsShadow = new THREE.Mesh(shadowGeometry, shadowMaterial.clone())
  cardsShadow.name = 'first-person-hole-cards-shadow'
  cardsShadow.frustumCulled = false
  cardsShadow.visible = false
  // Its own draw group, ahead of the cards' (8): the shadow is under them, not on them.
  const cardsShadowGroup = new THREE.Group()
  cardsShadowGroup.renderOrder = 7
  cardsShadowGroup.add(cardsShadow)
  root.add(cardsShadowGroup)
  camera.add(root)
  const shuffleDeck = createShuffleDeck()
  root.add(shuffleDeck.mesh)
  const hands: FirstPersonHands = {
    shuffle: { at: Number.NEGATIVE_INFINITY, rate: 1, cutAt: Number.POSITIVE_INFINITY, held: false, weight: 0, state: createShuffleState(), deck: shuffleDeck, spot: new THREE.Vector3(), size: HERO_DECK_CARD },
    shadows,
    shadowMaterial,
    casts,
    castMaterial,
    cardsShadow,
    shades,
    peek: { t: 0, guardT: 0, reach: 0, slide: 0, bend: 0, guard: 0, guardSpeed: 0, style: DEFAULT_PEEK_STYLE_3D },
    root,
    right,
    left,
    rigs: null,
    touch: { right: new THREE.Vector3(), left: new THREE.Vector3() },
    touchSpeed: { right: new THREE.Vector3(), left: new THREE.Vector3() },
    geometry,
    material,
    hull,
    hulls,
    colors,
    colorKey: '',
    cards,
    bendable,
    hole: {
      key: '', landedCount: 0, landedAt: -1, foldedKey: '', foldSeenAt: -1, row: null, rowAt: -1, host: null, up: 0, faces: [], facesOn: false, bend: -1,
      carrying: false, carry: [0, 1].map(() => ({ offset: new THREE.Vector3(), quaternion: new THREE.Quaternion() })),
      muckAt: -1, muckHand: undefined, muckKey: '', muckSeed: 0,
      muckFrom: [0, 1].map(() => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() })),
      muckLand: new THREE.Vector3(),
      muckForward: new THREE.Vector3(0, 0, -1),
    },
    shown: createHeroHandsPose(),
    velocity: { right: createHandVelocity(), left: createHandVelocity() },
    target: createHeroHandsPose(),
    input: {
      cue: 'ready',
      elapsedMs: Number.POSITIVE_INFINITY,
      profile: { foldStyle: 'slide', checkStyle: 'single', wagerStyle: 'slide', wagerIntensity: 0 },
      peeking: false,
      winnerSeconds: -1,
      flickSeconds: -1,
      deal: null,
      time: 0,
      drunkLevel: 0,
      reducedMotion: false,
      anchors: createHeroHandsAnchors(),
    },
    anchors: createHeroHandsAnchors(),
    deal: { weight: 0, rightX: 0, rightY: 0, leftX: 0, leftY: 0, pinch: 0, cock: 0, snap: 0, holdLeft: 0 },
    layoutTarget: { dealRightX: DEAL_RIGHT_X, dealLeftX: DEAL_LEFT_X, restRightX: REST_X, restLeftX: -REST_X, trayLeftX: 1.2 },
    wasHidden: true,
    winnerSince: -1,
    style: { check: 'single', fold: 'slide', finish: 0, pace: 1 },
    turnSince: -1,
    actionClock: createHeroActionClock(),
    actionClockOut: createHeroActionClockOut(),
    idle: { at: Number.NEGATIVE_INFINITY, kind: HeroIdle.Square, next: 12, count: 0 },
    override: { right: null, left: null },
    busy: { right: true, left: true },
    wins: 0,
    loserSince: -1,
    punchElbow: new THREE.Vector4(0.3, -0.4, -0.3, 0),
    losses: 0,
    lastTime: 0,
    measureAt: 0,
    realisticPerson: null,
    realisticGeneration: 0,
    realisticReady: false,
    realisticFailed: false,
    realisticRequestedAt: 0,
    disposed: false,
    debugForce: null,
  }
  if (DEV_HOOKS) hands.dev = { punch: HERO_PUNCH, punchGuard: PUNCH_GUARD, punchKnuckles: PUNCH_KNUCKLES, flipPose: FLIP_POSE, flipShape: REAL_FLIP, peek: PEEK_CARDS, grip: GRIP, guard: GUARD, timing: PEEK_TIMING, styles: PEEK_STYLE_SPECS, shown: CARDS_SHOWN, rail: CARDS_ON_RAIL, shape: REAL_HOLD, rest: REAL_REST, fist: REAL_FIST, muck: MUCK, seat: SEAT, frame: { origin: peekSpot, rest: restSpot, right: railRight, forward: railForward, up: railUp } }
  if (DEV_HOOKS && hands.dev) hands.dev.sleeve = sleeveDebug
  // Dev: start the next idle move now, of a kind if given (it still waits for the hands to be free).
  if (DEV_HOOKS && hands.dev) hands.dev.idleNow = (kind?: number) => { hands.idle.next = 0; hands.dev!.idleKind = kind }
  // Dev: put the drawn (fallback) hands back, to look at them with every shape.
  if (DEV_HOOKS && hands.dev) hands.dev.useProcedural = () => {
    hands.realisticGeneration += 1
    hands.rigs = null
    for (const mesh of [hands.right, hands.left]) {
      resetSkeleton(mesh.skeleton)
      mesh.morphTargetInfluences = undefined
    }
    for (const mesh of [hands.right, hands.left, ...hands.hulls, ...hands.casts]) {
      mesh.geometry = geometry
      mesh.updateMorphTargets()
    }
    hands.right.material = material
    hands.left.material = material
    hands.geometry = geometry
    hands.material = material
    return 'procedural'
  }
  if (DEV_HOOKS && hands.dev) hands.dev.railGap = () => ({ seated: [hands.right, hands.left].map(mesh => (mesh.visible ? Math.round(getRailClearance(mesh, restSpot, railUp, railForward) * 10000) / 10 : null)), unseated: unseatedGap.map(gap => Math.round(gap * 10000) / 10) })
  hands.input.anchors = hands.anchors
  root.visible = false
  return hands
}

/** One person's jointed hand with every shape the gestures use (a real hand's resting fan, curl and thumb): its geometry and what its two rigs share. */
export function buildHeroHand(source: RealisticHandSource, person: RocketboxAvatarModelId, occlusion?: Float32Array): { geometry: THREE.BufferGeometry; shape: HandRigShape } {
  const drawn = getHandShapePoses()
  const relaxed = realisticShapeReference(drawn)
  const shapes = [...realisticHandShapes(drawn, person), realisticHoldShape(drawn), ...realisticFlipShapes(drawn, person), ...realisticPropShapes(drawn, person), ...realisticTouchShapes(drawn, person), ...realisticShuffleShapes(drawn, person), ...realisticHoldShapes(drawn)]
  const geometry = buildRiggedHandGeometry(source, shapes[0]!, relaxed, HAND_JOINTS, occlusion)
  setHandMorphSlots(geometry, REALISTIC_SLOTS)
  return { geometry, shape: createHandRigShape(source, shapes, relaxed) }
}

/** Puts a built hand on both meshes (and their shadows). */
export function installHeroHand(hands: FirstPersonHands, geometry: THREE.BufferGeometry, shape: HandRigShape) {
  hands.geometry = geometry
  hands.rigs = { right: createHandRig(shape), left: createHandRig(shape) }
  for (const mesh of [hands.right, hands.left, ...hands.casts, ...hands.hulls]) mesh.geometry = geometry
  // (The pose code writes shape weights where a morph's influences would be; the rig reads them.)
  hands.right.morphTargetInfluences = hands.rigs.right.weights
  hands.left.morphTargetInfluences = hands.rigs.left.weights
  for (const mesh of [...hands.casts, ...hands.hulls]) mesh.morphTargetInfluences = undefined
}

/**
 * Swaps the hands to the hero's own realistic arms (their person's body, cut and
 * posed in firstPersonHandRealistic) once that GLB is loaded; the procedural
 * hands stay until then, or for good if it fails.
 */
function requestRealisticHands(hands: FirstPersonHands, person: RocketboxAvatarModelId | null) {
  hands.realisticPerson = person
  hands.realisticReady = false
  hands.realisticFailed = false
  const generation = ++hands.realisticGeneration
  if (!person) return
  loadRocketboxSource(person)
    .then(async gltf => {
      if (hands.disposed || hands.realisticGeneration !== generation) return
      const source = createRealisticHandSource(gltf.scene)
      if (!source) {
        hands.realisticFailed = true
        return
      }
      // (The occlusion is the slow part: baked in the worker, or here when there is none.)
      const occlusion = await bakeRestingHandOcclusion(source, realisticHandShapes(getHandShapePoses(), person)[0]!, realisticShapeReference(getHandShapePoses()))
      if (hands.disposed || hands.realisticGeneration !== generation) return
      const { geometry, shape } = buildHeroHand(source, person, occlusion)
      setSleeveOutfit(source, person)
      const material = createRealisticHandMaterial(source)
      setAvatarSkinTone(material, ROCKETBOX_BODY_SKIN_TONE[person])
      const swap = () => {
        if (hands.disposed || hands.realisticGeneration !== generation) {
          geometry.dispose()
          material.dispose()
          return
        }
        hands.geometry.dispose()
        hands.material.dispose()
        installHeroHand(hands, geometry, shape)
        hands.material = material
        hands.right.material = material
        hands.left.material = material
        setActiveRealisticHand({ person, source, relaxed: getHandShapePoses()[0]!, occlusion: geometry.userData.occlusion as Float32Array | undefined })
        hands.realisticReady = true
        // Dev: re-pose the hand shapes in place (tune REAL_HOLD from the console, then call this).
        if (DEV_HOOKS && hands.dev) hands.dev.rebuild = () => {
          const next = buildHeroHand(source, person, geometry.userData.occlusion as Float32Array | undefined)
          hands.geometry.dispose()
          installHeroHand(hands, next.geometry, next.shape)
        }
      }
      if (!hands.linkBeforeSwap) {
        swap()
        return
      }
      // Same geometry, material, joints and shadow flags as the drawn hands: the same program.
      const probe = new THREE.SkinnedMesh(geometry, material)
      probe.bind(hands.right.skeleton, new THREE.Matrix4())
      probe.castShadow = hands.right.castShadow
      probe.receiveShadow = hands.right.receiveShadow
      // (And the cast shadow's program for this geometry: it has no morphs, the drawn hand has.)
      const castProbe = new THREE.SkinnedMesh(geometry, hands.castMaterial)
      castProbe.bind(hands.right.skeleton, new THREE.Matrix4())
      castProbe.castShadow = false
      castProbe.receiveShadow = false
      const probes = new THREE.Group()
      probes.add(probe, castProbe)
      hands.linkBeforeSwap(probes, swap)
    })
    .catch(error => {
      if (hands.realisticGeneration === generation) hands.realisticFailed = true
      console.warn('Realistic first-person hands unavailable; keeping the drawn hands.', error)
    })
}

/** The realistic hand's extra shapes: the card hold after the four of HAND_MORPH, then the raised middle finger (half, up), then the smoke's cigarette and lighter holds. */
const REALISTIC_SLOTS = { hold: HAND_HOLD_MORPH, flipHalf: HAND_HOLD_MORPH + 1, flip: HAND_HOLD_MORPH + 2, smoke: HAND_HOLD_MORPH + 3, lighter: HAND_HOLD_MORPH + 4, chip: HAND_HOLD_MORPH + 5, card: HAND_HOLD_MORPH + 6, rake: HAND_HOLD_MORPH + 7, deck: HAND_HOLD_MORPH + 8, riffle: HAND_HOLD_MORPH + 9, bridge: HAND_HOLD_MORPH + 10, holdSide: HAND_HOLD_MORPH + 11, holdUp: HAND_HOLD_MORPH + 12 }

export interface BendableCard {
  geometries: THREE.BufferGeometry[]
  base: Float32Array[]
}

/** Gives a card its own geometry (face, back, edge: see HOLE_CARD_THICKNESS), so it can be bent without bending every card on the table. */
function makeBendable(card: CardMesh): BendableCard {
  const own = buildCardGeometry({ radius: HOLE_CARD_RADIUS, thickness: HOLE_CARD_THICKNESS, interiorRows: 26, bow: 0 })
  card.faceMesh.geometry = own.face
  card.backMesh.geometry = own.back
  card.edgeMesh.geometry = own.edge
  const geometries = [own.edge, own.face, own.back]
  return { geometries, base: geometries.map(geometry => Float32Array.from(geometry.getAttribute('position').array as ArrayLike<number>)) }
}

/** Soft-edged shading textures are painted as grey on black (the blend reads the green channel), so no alpha is lost on upload. */
function paintAlphaTexture(width: number, height: number, paint: (context: CanvasRenderingContext2D) => void): THREE.Texture | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = '#000'
  context.fillRect(0, 0, width, height)
  context.globalCompositeOperation = 'lighter'
  paint(context)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.NoColorSpace
  return texture
}

/**
 * The shading laid on one side of a looked-at hole card (the same blend and program as the hands'
 * contact shadow, drawn on the card's own bent geometry): the dark in the crease of the bend, the
 * lifted strip falling into shadow toward the rail, and the shadow of the other card where the
 * two overlap. `index`: 0 the upper (left) card, 1 the lower; `face`: the printed side.
 */
function createCardShadeMaterial(index: number, face: boolean) {
  const width = 64
  const height = 96
  const curl = PEEK_CARDS.curl
  const texture = paintAlphaTexture(width, height, context => {
    // (Canvas y runs from the card's far end at the top to its lifted near end at the bottom.)
    const fold = height * (1 - curl)
    const grey = (value: number) => `rgb(${Math.round(value * 255)},${Math.round(value * 255)},${Math.round(value * 255)})`
    if (face) {
      // The strip stands in its own shadow near the rail and catches the light toward its free edge.
      const strip = context.createLinearGradient(0, fold, 0, height)
      strip.addColorStop(0, grey(0.62))
      strip.addColorStop(0.3, grey(0.3))
      strip.addColorStop(0.7, grey(0.06))
      strip.addColorStop(1, grey(0))
      context.fillStyle = strip
      context.fillRect(0, fold, width, height - fold)
    } else {
      // The valley of the bend, seen from above.
      const crease = context.createLinearGradient(0, fold - height * 0.16, 0, fold + height * 0.12)
      crease.addColorStop(0, grey(0))
      crease.addColorStop(0.6, grey(0.42))
      crease.addColorStop(1, grey(0.1))
      context.fillStyle = crease
      context.fillRect(0, fold - height * 0.16, width, height * 0.28)
    }
    // The other card's shadow along the edge where it lies on this one (the upper card's on the
    // lower one's back; the lower one's, standing in front, on the upper one's strip).
    const edge = (0.5 - (PEEK_CARDS.shift - 0.5)) * width
    if ((face && index === 0) || (!face && index === 1)) {
      const band = context.createLinearGradient(edge, 0, edge + width * 0.2, 0)
      band.addColorStop(0, grey(0.6))
      band.addColorStop(0.35, grey(0.24))
      band.addColorStop(1, grey(0))
      context.fillStyle = band
      context.fillRect(edge, 0, width * 0.2, height)
      context.fillStyle = grey(0.6)
      context.fillRect(0, 0, edge, height)
    }
  })
  return new THREE.MeshBasicMaterial({
    name: 'first-person-hole-card-shade',
    color: '#0a0604',
    alphaMap: texture,
    transparent: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquation: THREE.AddEquation,
    opacity: 0,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    side: THREE.DoubleSide,
    fog: false,
  })
}
/** How dark the shading on a looked-at card gets (its face side, its back). */
const CARD_SHADE_OPACITY = [0.5, 0.55]

/**
 * Bends a hole card's near end up (0 = flat on the rail, 1 = as it is looked at). Unit card space:
 * face on +Y, top edge at -Z. The card lies face down, so its near end is +Z and "up" is -Y; the
 * far part stays flat, then a true arc (constant radius), then a straight run to the edge.
 */
export function bendCard(card: BendableCard, amount: number, share: number, tune: PeekCardsSpec = PEEK_CARDS) {
  // The fold line: straight across the card `curl` of its length from the near end, or (a corner
  // lift) a diagonal `corner` widths in from the near-left corner. (+x in card space is the far side
  // from a right thumb, the left, once the card is face down; +z its near end.) `along` is measured
  // from the fold line toward the edge that lifts, along the fold's normal (nx, nz).
  const diagonal = tune.corner > 0
  const slant = diagonal ? tune.slant ?? Math.PI / 4 : 0
  const nx = Math.sin(slant)
  const nz = Math.cos(slant)
  const length = diagonal ? tune.corner : CARD_ASPECT * tune.curl
  // (From the corner that lifts most: the one furthest along the fold's normal.)
  const start = diagonal ? (0.5 * Math.abs(nx) + (CARD_ASPECT / 2) * Math.abs(nz)) - length : CARD_ASPECT / 2 - length
  const full = Math.max(0.05, tune.angle)
  const radius = (length * tune.arc) / full
  card.geometries.forEach((geometry, which) => {
    const position = geometry.getAttribute('position') as THREE.BufferAttribute
    const base = card.base[which]!
    const array = position.array as Float32Array
    for (let at = 0; at < base.length; at += 3) {
      const x = base[at]!
      const y = base[at + 1]!
      const z = base[at + 2]!
      const along = x * nx + z * nz - start
      if (along <= 0 || amount <= 0) {
        array[at] = x
        array[at + 1] = y
        array[at + 2] = z
        continue
      }
      const most = full * amount * share * (1 - tune.twist * (x + 0.5))
      const arc = radius * most
      const angle = along < arc ? along / radius : most
      const run = along < arc ? 0 : along - arc
      const sin = Math.sin(angle)
      const cos = Math.cos(angle)
      const moved = radius * sin + run * cos + y * sin - along
      array[at] = x + moved * nx
      array[at + 1] = -radius * (1 - cos) - run * sin + y * cos
      array[at + 2] = z + moved * nz
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
  })
}

/** Contact shadow under a hand: darkest under the palm, gone by the edge of the quad. */
function createContactShadowMaterial() {
  const size = 64
  const texture = paintAlphaTexture(size, size, context => {
    const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, '#ffffff')
    gradient.addColorStop(0.35, '#b4b4b4')
    gradient.addColorStop(0.7, '#3c3c3c')
    gradient.addColorStop(1, '#000000')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
  })
  return new THREE.MeshBasicMaterial({
    name: 'first-person-hand-contact-shadow',
    color: '#0a0604',
    alphaMap: texture,
    // Blended, but drawn in the opaque queue (render order 7, before the hands at 9): a
    // `transparent` material is drawn after every opaque mesh, so with the depth test off
    // it would darken the hands themselves instead of the rail under them.
    transparent: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquation: THREE.AddEquation,
    opacity: HAND_SHADOW_OPACITY,
    depthWrite: false,
    // Tested against the hole cards only (they are drawn first; the room is far behind the hands):
    // the shadow lies on the rail and on the card backs, and is hidden behind a lifted strip.
    depthTest: true,
    side: THREE.DoubleSide,
    fog: false,
  })
}

/**
 * A hand's cast shadow: the hand mesh itself, flattened onto the rail's plane (see applyHandCast). Flat
 * near black, blended like the contact blob and drawn before the hands. The forearm's share fades
 * out: its shadow would otherwise run down the front of the table.
 */
function createCastShadowMaterial() {
  const material = new THREE.MeshBasicMaterial({
    name: 'first-person-hand-cast-shadow',
    color: '#0a0604',
    transparent: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendEquation: THREE.AddEquation,
    opacity: HAND_CAST_OPACITY,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    fog: false,
  })
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n#ifdef USE_SKINNING\nattribute vec3 handRest;\n#endif\nvarying float vCastFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_SKINNING\nvCastFade = 1.0 - smoothstep(-0.02, 0.085, handRest.z);\n#else\nvCastFade = 1.0 - smoothstep(-0.02, 0.085, position.z);\n#endif')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCastFade;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vCastFade;')
  }
  material.customProgramCacheKey = () => 'first-person-hand-cast-shadow-v2'
  return material
}

/**
 * How dark one layer of the cast shadow is. The flattened hand covers most pixels twice (its top and
 * its underside), so the shadow comes out at about twice this, and a little darker where fingers overlap.
 */
export const HAND_CAST_OPACITY = 0.17
/** Where the lamp is, seen from a resting hand: overhead and ahead of the hero (so shadows fall toward the player), a touch toward the middle. */
const CAST_LIGHT = { back: 0.62, inward: 0.34 }
const castNormal = new THREE.Vector3()
const castBack = new THREE.Vector3()
const castSide = new THREE.Vector3()
const castLight = new THREE.Vector3()
const castProjection = new THREE.Matrix4()

/**
 * Where the leather is under a resting hand, as one plane: under its fingertips just past the crest
 * (`forward`, `up`: m from where the cards lie), falling away toward the player at `slope`, so that all
 * of the hand is above it and its shadow is never drawn across the hand itself.
 */
const UNDER_LYING = { forward: 0.085, up: 0.0158, slope: 0.43 }
/** A hand that lies there shuts more of the light out under it than one just over the rail: its shadows are this much darker. */
const LYING_SHADE = 0.5

/**
 * The plane a hand's shadows fall on: the rail's (the top of the hole cards lying on it, so a shadow
 * crosses them too; the leather itself under a hand that lies there), or just under the hand when it is
 * well above the rail (a hand out over the felt pushing chips is on the table there, further off).
 * Writes its normal, returns how far along it the plane is.
 */
function getShadowPlane(mesh: THREE.Mesh, look: number, normal: THREE.Vector3) {
  const rest = lying[mesh.scale.x < 0 ? 1 : 0]!
  normal.copy(railUp).addScaledVector(railForward, -UNDER_LYING.slope * rest).normalize()
  const cards = (2.06 * HOLE_CARD_THICKNESS) * HOLE_CARD_WIDTH + 0.0006
  shadowOn.copy(restSpot).addScaledVector(railForward, UNDER_LYING.forward).addScaledVector(railUp, (peekLevel - restLevel) * look + cards + (UNDER_LYING.up - cards) * rest)
  return Math.max(shadowOn.dot(normal), mesh.position.dot(normal) - 0.05 * HAND_SCALE)
}
const shadowOn = new THREE.Vector3()

/** 1 for a hand lying on the rail, falling to 0 as it rises off it (fists in the air on a win). */
function getGrounded(pose: HandPose) {
  const lifted = (pose.y - MAX_REACH_Y) / 0.08
  // (A hand gone down below the view, for the cigarette or a glass, leaves no shadow lying on the rail.)
  const below = smoothstep01((REST_Y - 0.12 - pose.y) / 0.2)
  return (1 - (lifted <= 0 ? 0 : lifted >= 1 ? 1 : lifted * lifted * (3 - 2 * lifted))) * (pose.show < 1 ? Math.max(0, pose.show) : 1) * (1 - clamp(pose.punch, 0, 1)) * (1 - below)
}

/**
 * Lays a hand's cast shadow: the hand's own (posed, morphed) mesh projected along the lamp's light
 * onto the rail's plane (see getShadowPlane). It fades when the hand is in the air.
 */
function applyHandCast(cast: THREE.Mesh, mesh: THREE.Mesh, pose: HandPose, look: number) {
  const strength = getGrounded(pose)
  cast.visible = mesh.visible && strength > 0.02
  if (!cast.visible) return
  // World up, and "toward the player along the table", in the camera's frame (the hands' parent).
  const plane = getShadowPlane(mesh, look, castNormal)
  castBack.copy(railForward).negate()
  castSide.copy(railRight).negate()
  const inward = mesh.position.x > 0 ? 1 : -1
  castLight.copy(railUp).multiplyScalar(-1).addScaledVector(castBack, CAST_LIGHT.back).addScaledVector(castSide, -inward * CAST_LIGHT.inward).normalize()
  const d = castLight.dot(castNormal)
  const k = plane / d
  const n = castNormal
  const l = castLight
  castProjection.set(
    1 - (l.x * n.x) / d, -(l.x * n.y) / d, -(l.x * n.z) / d, l.x * k,
    -(l.y * n.x) / d, 1 - (l.y * n.y) / d, -(l.y * n.z) / d, l.y * k,
    -(l.z * n.x) / d, -(l.z * n.y) / d, 1 - (l.z * n.z) / d, l.z * k,
    0, 0, 0, 1
  )
  mesh.updateMatrix()
  cast.matrix.multiplyMatrices(castProjection, mesh.matrix)
  cast.matrixWorldNeedsUpdate = true
  const influences = mesh.morphTargetInfluences
  const own = cast.morphTargetInfluences
  if (influences && own) for (let index = 0; index < influences.length; index += 1) own[index] = influences[index]!
  ;(cast.material as THREE.MeshBasicMaterial).opacity = HAND_CAST_OPACITY * strength * (1 + LYING_SHADE * lying[mesh.scale.x < 0 ? 1 : 0]!)
}

/** How dark the contact shadow gets under a resting hand (the cast shadow above carries the shape). */
export const HAND_SHADOW_OPACITY = 0.24
/** The shadow's footprint under a flat hand (metres at life size: across the knuckles, along the fingers). */
const HAND_SHADOW_WIDTH = 0.17
const HAND_SHADOW_LENGTH = 0.22
const shadowUp = new THREE.Vector3()
const shadowForward = new THREE.Vector3()
const shadowRight = new THREE.Vector3()
const shadowFingers = new THREE.Vector3()
const shadowSide = new THREE.Vector3()
const shadowBasis = new THREE.Matrix4()

/**
 * Lays a hand's contact shadow in the rail's plane (see getShadowPlane), under the palm and turned
 * with the fingers. It fades as the hand leaves the table (fists in the air on a win) and narrows
 * under a hand standing on its edge.
 */
function applyHandShadow(shadow: THREE.Mesh, mesh: THREE.Mesh, pose: HandPose, look: number) {
  const strength = getGrounded(pose)
  shadow.visible = mesh.visible && strength > 0.02
  if (!shadow.visible) return
  const plane = getShadowPlane(mesh, look, shadowUp)
  // The fingers' direction, flattened into the table plane.
  shadowFingers.set(0, 0, -1).applyQuaternion(mesh.quaternion)
  shadowForward.copy(shadowFingers).addScaledVector(shadowUp, -shadowFingers.dot(shadowUp))
  if (shadowForward.lengthSq() < 1e-6) shadowForward.copy(railForward)
  shadowForward.normalize()
  shadowRight.crossVectors(shadowForward, shadowUp).normalize()
  shadowBasis.makeBasis(shadowRight, shadowUp, shadowForward.clone().negate())
  shadow.quaternion.setFromRotationMatrix(shadowBasis)
  // Under the palm, dropped straight onto the plane, a touch toward the player: the bulb hangs ahead of the hero.
  shadow.position.copy(mesh.position).addScaledVector(shadowFingers, 0.05 * HAND_SCALE)
  shadow.position.addScaledVector(shadowUp, plane - shadow.position.dot(shadowUp)).addScaledVector(shadowForward, -0.012 * HAND_SCALE)
  // A hand on its edge (guarding the cards, a fist) covers a narrower strip.
  shadowSide.set(1, 0, 0).applyQuaternion(mesh.quaternion)
  const onEdge = Math.min(1, Math.abs(shadowSide.dot(shadowUp)) / 0.8)
  shadow.scale.set(HAND_SHADOW_WIDTH * HAND_SCALE * (1 - 0.45 * onEdge), 1, HAND_SHADOW_LENGTH * HAND_SCALE)
  ;(shadow.material as THREE.MeshBasicMaterial).opacity = HAND_SHADOW_OPACITY * strength * (1 + LYING_SHADE * lying[mesh.scale.x < 0 ? 1 : 0]!)
}

/** The hand's own vertices (not the forearm) that can touch the rail: every other one, by geometry. */
const contactVertices = new WeakMap<THREE.BufferGeometry, Uint32Array>()
function getContactVertices(geometry: THREE.BufferGeometry) {
  let list = contactVertices.get(geometry)
  if (list) return list
  const position = geometry.getAttribute('position')
  const picked: number[] = []
  const step = geometry.getAttribute('handRest') ? 4 : 2
  // (Not the sleeve's extra ones: they are nowhere near the padding, and this runs for every one of them every frame.)
  const count = Math.min(position.count, (geometry.userData.plainCount as number | undefined) ?? position.count)
  for (let index = 0; index < count; index += step) if (position.getZ(index) < 0.03) picked.push(index)
  list = Uint32Array.from(picked)
  contactVertices.set(geometry, list)
  return list
}
const seatPoint = new THREE.Vector3()
/**
 * The padded rail's top in the hands' frame (m; from where the hole cards lie, `f` along the rail's
 * forward, the height along its up), measured by casting rays from the lens onto the real rail and
 * scaling the hits as the cards are scaled: it rises from the cards' spot to a crest `crestF` ahead
 * (the cards lie on the near slope), is nearly flat beyond, and its near face drops away under
 * `edgeF` (nothing rests there: a wrist past the edge hangs in front of the rail). `lift`: the gap
 * a resting hand keeps (no shading seam). `on`: 0 turns the seating off (dev).
 */
export const SEAT = { crest: 0.017, crestF: 0.07, rise: 0.075, fall: 1.6, edgeF: 0.02, lift: -0.0008, on: 1 }
/** The rail's height (see SEAT) at `f` metres ahead of the cards' spot. */
export function getRailTop(f: number) {
  const t = SEAT
  if (f <= t.crestF) {
    const k = (f - t.crestF) / t.rise
    return t.crest * (1 - k * k)
  }
  return t.crest - t.fall * (f - t.crestF) * (f - t.crestF)
}
/** Dev probe: each resting hand's gap before it was seated (m). */
const unseatedGap = [0, 0]

/**
 * How far (m, along the rail's up) the lowest point of a posed, morphed hand is above the rail's
 * padded top (see SEAT; `origin`: where the hole cards lie). Exported for the tests and the dev probe.
 */
export function getRailClearance(mesh: THREE.Mesh, origin: THREE.Vector3, up: THREE.Vector3, forward: THREE.Vector3) {
  const geometry = mesh.geometry
  const rigged = (mesh as Partial<THREE.SkinnedMesh>).isSkinnedMesh === true && !geometry.morphAttributes.position
  const base = geometry.getAttribute('position').array as ArrayLike<number>
  const morphs = geometry.morphAttributes.position ?? []
  const influences = mesh.morphTargetInfluences ?? []
  const list = getContactVertices(geometry)
  mesh.updateMatrix()
  const e = mesh.matrix.elements
  const joints = rigged ? (mesh as THREE.SkinnedMesh).skeleton.boneMatrices : null
  let lowest = Infinity
  for (let n = 0; n < list.length; n += 1) {
    const i = list[n]! * 3
    let x = base[i]!
    let y = base[i + 1]!
    let z = base[i + 2]!
    for (let k = 0; k < morphs.length; k += 1) {
      const w = influences[k]
      if (!w) continue
      const d = morphs[k]!.array as ArrayLike<number>
      x += w * d[i]!
      y += w * d[i + 1]!
      z += w * d[i + 2]!
    }
    if (joints) {
      skinVertex(geometry, joints, list[n]!, seatPoint)
      x = seatPoint.x
      y = seatPoint.y
      z = seatPoint.z
    }
    seatPoint.set(e[0]! * x + e[4]! * y + e[8]! * z + e[12]!, e[1]! * x + e[5]! * y + e[9]! * z + e[13]!, e[2]! * x + e[6]! * y + e[10]! * z + e[14]!).sub(origin)
    const f = seatPoint.dot(forward)
    if (f < SEAT.edgeF) continue
    const c = seatPoint.dot(up) - getRailTop(f)
    if (c < lowest) lowest = c
  }
  return lowest
}

/**
 * A resting hand lies on the rail: its lowest point (fingertips, the heel of the hand, the edge of
 * the little finger) is brought onto the level its shadows fall on, not floating over it nor sunk
 * into it. Only at rest (it fades out as the hand leaves its resting place, lifts, grips or gives
 * the finger), so moves start and end on the rail without a jump.
 */
/** How much each hand (right, left) lies on the rail this frame, 0..1. */
const lying = [0, 0]
/** `away`: 0..1, the hand is really somewhere else (on the cards or the deck: its pose still says rest). */
function seatOnRail(mesh: THREE.Mesh, pose: HandPose, side: 1 | -1, away: number) {
  if (!mesh.visible) return
  const near = (value: number, soft: number, hard: number) => 1 - smoothstep01((Math.abs(value) - soft) / (hard - soft))
  const w = getGrounded(pose) * near(pose.y - getRestY(side), 0.03, 0.1) * near(pose.depth - REST_DEPTH, 0.03, 0.1) * (1 - clamp(pose.air, 0, 1)) * (1 - clamp(pose.flip, 0, 1)) * (1 - clamp(pose.hold, 0, 1))
  lying[side === 1 ? 0 : 1] = w * (1 - away)
  if (w <= 0.001 || !SEAT.on) return
  const gap = getRailClearance(mesh, restSpot, railUp, railForward) - SEAT.lift
  if (!Number.isFinite(gap)) return
  unseatedGap[side === 1 ? 0 : 1] = gap
  mesh.position.addScaledVector(railUp, -gap * w)
}

/** Resting hands sit this far from the lens; the ink width is sized for it. */
const HAND_DEPTH_FOR_INK = 0.72

const scratchPoint = new THREE.Vector3()
const VIEW_AXIS = new THREE.Vector3(0, 0, 1)
const tiltQuat = new THREE.Quaternion()
const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value)

function applyHand(mesh: THREE.Mesh, pose: HandPose, side: 1 | -1, tanHalf: number, aspect: number, visible: boolean, grip = 0, prop: HandOverride | null = null, look: PeekStyle3D = 'lift', turned = 0) {
  const shown = visible && pose.show > 0.02
  mesh.visible = shown
  if (!shown) return
  const depth = Math.max(MIN_FORWARD, pose.depth)
  // A hand that slides away goes straight down the screen.
  const ndcY = pose.y - (1 - pose.show) * 0.55
  mesh.position.set(pose.x * depth * tanHalf * aspect, ndcY * depth * tanHalf, -depth)
  mesh.rotation.set(pose.pitch, pose.yaw * side, pose.roll * side)
  if (pose.tilt !== 0) mesh.quaternion.premultiply(tiltQuat.setFromAxisAngle(VIEW_AXIS, pose.tilt * side))
  mesh.scale.set(side * HAND_SCALE, HAND_SCALE, HAND_SCALE)
  const influences = mesh.morphTargetInfluences
  if (influences) {
    const slots = getHandMorphSlots(mesh.geometry)
    const holds = slots.hold >= 0 && influences.length > slots.hold
    // The raised middle finger: fist, half up, up (see HAND_FLIP_MORPH), each an absolute shape, so
    // the others give way to it. The finger only goes up out of a closed fist (the pose sees to that).
    const flips = slots.flip >= 0 && influences.length > slots.flip
    const bird = flips ? clamp(pose.bird, 0, 1) : 0
    const half = bird < 0.5 ? 2 * bird : 2 - 2 * bird
    const up = bird < 0.5 ? 0 : 2 * bird - 1
    // The grip is a shape of its own on a real hand (it takes over from the resting shape as the
    // hand comes onto the cards); the drawn hand makes do with a loose pinch.
    // The shapes that touch things take over from the resting one by their weights.
    const touches = slots.chip !== undefined && influences.length > slots.rake!
    const chip = clamp(pose.chip, 0, 1)
    const cardPinch = clamp(pose.card, 0, 1) * (1 - chip)
    // (A closing fist takes over from the cupped fingers the left hand rests with.)
    const rake = clamp(pose.rake, 0, 1) * (1 - chip) * (1 - cardPinch) * (1 - smoothstep01((pose.fist - 0.15) / 0.4))
    const handled = touches ? 1 - chip - cardPinch - rake : 1
    const rest = (holds ? 1 - grip : 1) * (1 - half - up) * handled
    influences[HAND_MORPH.fist] = (holds ? pose.fist : pose.fist + 0.2 * grip) * rest
    influences[HAND_MORPH.open] = pose.open * rest
    influences[HAND_MORPH.pinch] = (holds ? pose.pinch : pose.pinch + 0.35 * grip) * rest
    influences[HAND_MORPH.flutter] = pose.flutter * rest
    if (touches) {
      const own = (1 - grip) * (1 - half - up)
      influences[slots.chip!] = chip * own
      influences[slots.card!] = cardPinch * own
      influences[slots.rake!] = rake * own
      // (Opening and closing still work on top: fingers open before they close on something.)
      influences[HAND_MORPH.open] = pose.open * (rest + 0.8 * (1 - handled) * own)
    } else {
      influences[HAND_MORPH.fist] = Math.max(influences[HAND_MORPH.fist]!, 0.4 * Math.max(chip, cardPinch, rake) * rest)
      influences[HAND_MORPH.pinch] = Math.max(influences[HAND_MORPH.pinch]!, 0.5 * Math.max(chip, cardPinch) * rest)
    }
    if (holds) {
      // (Its own fingers for the Sideways look; the Pick up takes the cards as the thumb lift does and closes on them as it brings them up.)
      // (All of it: the resting left hand's own cup counted against it, and the Sideways grip never closed.)
      const held = grip * (1 - half - up)
      const own = look === 'corner' ? slots.holdSide : look === 'pickup' ? slots.holdUp : undefined
      const share = own === undefined ? 0 : look === 'pickup' ? turned : 1
      influences[slots.hold] = held * (1 - share)
      if (slots.holdSide !== undefined) influences[slots.holdSide] = own === slots.holdSide ? held * share : 0
      if (slots.holdUp !== undefined) influences[slots.holdUp] = own === slots.holdUp ? held * share : 0
    }
    if (flips) {
      influences[slots.flipHalf] = half
      influences[slots.flip] = up
    }
    // A prop held for another module (the smoke): its shape takes over the fingers by its weight.
    const propSlot = prop?.shape === 'smoke' ? slots.smoke : prop?.shape === 'lighter' ? slots.lighter : -1
    if (slots.smoke >= 0 && influences.length > slots.lighter) {
      const held = propSlot >= 0 ? clamp(prop!.weight, 0, 1) : 0
      for (let index = 0; index < influences.length; index += 1) influences[index] = influences[index]! * (1 - held)
      if (propSlot >= 0) influences[propSlot] = held
    }
  }
  const ink = mesh.children[0] as THREE.Mesh | undefined
  const inkInfluences = ink?.morphTargetInfluences
  if (inkInfluences && influences) for (let index = 0; index < influences.length; index += 1) inkInfluences[index] = influences[index]!
}

const gripFingers = new THREE.Vector3()
const gripPalm = new THREE.Vector3()
const gripSide = new THREE.Vector3()
const gripPos = new THREE.Vector3()
const gripQuat = new THREE.Quaternion()
const gripBasis = new THREE.Matrix4()

/**
 * The rail's plane as the hands' parent (the camera) sees it, and the two spots on it where the
 * hole cards are: where they lie (`restSpot`) and where they are looked at (`peekSpot`: the middle
 * of the bend's fold line, nearer the player along the plane). Everything about the look is laid
 * out from these, in metres, so it is the same scene whatever the window's size.
 */
function setRailFrame(camera: THREE.Camera, anchors: HeroHandsAnchors, tanHalf: number, aspect: number, spec: PeekStyleSpec = PEEK_STYLE_SPECS.lift) {
  railQuat.copy(camera.quaternion).invert()
  railUp.set(0, 1, 0).applyQuaternion(railQuat)
  railForward.set(0, 0, -1).addScaledVector(railUp, railUp.z).normalize()
  railRight.crossVectors(railForward, railUp).normalize()
  const depth = CARDS_ON_RAIL.depth
  restSpot.set(anchors.cardsX * depth * tanHalf * aspect, CARDS_ON_RAIL.y * depth * tanHalf, -depth)
  // (Along the plane until the lens is the style's depth away.)
  peekSpot.copy(restSpot).addScaledVector(railForward, (depth - spec.cards.depth) / Math.min(-0.2, railForward.z))
  restLevel = restSpot.dot(railUp)
  peekLevel = peekSpot.dot(railUp)
}

/** The rail as the hands see it this frame (camera space): for the contact tests and the dev probe. */
export function getRailFrame(hands: FirstPersonHands, camera: THREE.PerspectiveCamera) {
  setRailFrame(camera, hands.anchors, Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), camera.aspect)
  return { origin: restSpot.clone(), up: railUp.clone(), forward: railForward.clone() }
}

const placeOnRailBasis = new THREE.Matrix4()
/**
 * A place on the padded rail in the hands' own space (camera space, m; as of the last updateHeroHands):
 * `right` and `forward` from where the hole cards lie, and which way up something lying there is.
 */
export function placeOnHeroRail(right: number, forward: number, up: number, position: THREE.Vector3, quaternion: THREE.Quaternion) {
  position.copy(restSpot).addScaledVector(railRight, right).addScaledVector(railForward, forward).addScaledVector(railUp, getRailTop(forward) + up)
  // (Leaning back with the near slope of the padding, as the hands' ground does.)
  gripFingers.copy(railUp).addScaledVector(railForward, -clamp((getRailTop(forward + 0.02) - getRailTop(forward - 0.02)) / 0.04, -0.5, 0.5)).normalize()
  gripSide.crossVectors(gripFingers, gripPalm.copy(railForward).negate()).normalize()
  gripPalm.crossVectors(gripSide, gripFingers)
  quaternion.setFromRotationMatrix(placeOnRailBasis.makeBasis(gripSide, gripFingers, gripPalm))
}

/** The fold line's distance from the middle of a hole card (metres; 0 for a look with no fold across the card). */
const FOLD_FROM_MIDDLE = (spec: PeekStyleSpec = PEEK_STYLE_SPECS.lift) => (spec.cards.corner > 0 || spec.cards.tilt > 0 ? 0 : (0.5 - spec.cards.curl) * CARD_ASPECT * HOLE_CARD_WIDTH)

/**
 * Seats the gripping hand on the hole cards (see GRIP): as the look begins the hand leaves its
 * resting pose for a place measured from the cards themselves, in the rail's own frame, arcing
 * over to them; it then rides with them as they are drawn in.
 */
function applyGrip(hands: FirstPersonHands, time: number) {
  const spec = PEEK_STYLE_SPECS[hands.peek.style]
  const side = spec.side
  const mesh = side === 1 ? hands.right : hands.left
  const reach = mesh.visible ? hands.peek.reach : 0
  if (reach <= 0.001) return
  const breath = Math.sin(time * 1.15 + 0.9) * hands.peek.bend
  const picked = spec.cards.tilt > 0
  // Where the cards lie: the pair's fold line under the hand, then at the peek spot. (Picked up, they are
  // first taken as in the thumb lift: thumb at the near edge, fingers on the backs.)
  const flat = picked ? GRIP : spec.grip
  gripOrigin.copy(restSpot).addScaledVector(railForward, -FOLD_FROM_MIDDLE(picked ? PEEK_STYLE_SPECS.lift : spec))
  if (!picked) gripOrigin.lerp(peekSpot, hands.peek.slide)
  // (A held hand is never dead still: it breathes a hair once it is seated.)
  gripOrigin.addScaledVector(railUp, spec.grip.lift * Math.sin(Math.PI * reach) + 0.0005 * breath)
  // (Until it bends them the thumb waits at their near edge, low on the rail; it follows the edge up and over as they bend.)
  const wait = 1 - (picked ? smoothstep01(hands.peek.slide * 1.6) : hands.peek.bend)
  gripOrigin.addScaledVector(railForward, -THUMB_WAITS * wait).addScaledVector(railUp, 0.002 * wait)
  gripBasis.makeBasis(railRight, railUp, basisZ.copy(railForward).negate())
  seatGrip(hands, mesh, side, flat, (flat.swing ?? 0) * (1 - hands.peek.slide), gripPos, gripQuat)
  if (picked) {
    // ...then carried up and round with the cards, into the hold.
    getPickupFrame(hands, spec)
    const up = smoothstep01(hands.peek.slide)
    gripOffset.copy(gripPos).sub(restSpot)
    flatQuat.copy(gripQuat)
    gripOrigin.copy(pairPos)
    gripBasis.makeBasis(pairX, basisY.copy(pairU).negate(), pairN)
    seatGrip(hands, mesh, side, spec.grip, 0, gripPos, gripQuat)
    // (Not slerpQuaternions into gripQuat: it overwrites its own end first, and the hand never turned with the cards.)
    gripQuat.copy(flatQuat.slerp(gripQuat, up))
    gripPos.sub(pairPos).lerpVectors(gripOffset, gripPos, up).add(pairPos)
  }
  mesh.position.lerp(gripPos, reach)
  mesh.quaternion.slerp(gripQuat, reach)
}

/** Settling time (s) of the guarding hand's spring (peek.guard). */
const GUARD_SMOOTH = 0.11

/** How far the near edge of the flat cards is from where the thumb holds it bent up (m). */
const THUMB_WAITS = 0.034
const gripEuler = new THREE.Euler()
const gripSite = new THREE.Vector3()

/** Where a hand's wrist goes, and how it turns, for its fingertips to be at `grip.at` in the frame (gripOrigin, gripBasis). */
function seatGrip(hands: FirstPersonHands, mesh: THREE.Mesh, side: 1 | -1, grip: GripSpec, swing: number, position: THREE.Vector3, quaternion: THREE.Quaternion) {
  const { at, turn } = grip
  quaternion.setFromRotationMatrix(gripBasis).multiply(gripTurn.setFromEuler(gripEuler.set(turn[0], (turn[1] - swing) * side, turn[2] * side, 'YXZ')))
  const rig = rigOf(hands, side)
  if (rig) getRigSite(rig, 'thumbTip', gripSite).add(getRigSite(rig, 'indexTip', touchOther)).add(getRigSite(rig, 'middleTip', touchOther)).multiplyScalar(1 / 3)
  else gripSite.set(-0.02, -0.03, -0.12)
  gripSite.x *= side
  gripSite.multiplyScalar(HAND_SCALE).applyQuaternion(quaternion)
  position.set(at[0] * side, at[1], at[2]).applyMatrix4(gripBasis).add(gripOrigin).sub(gripSite)
}
const gripTurn = new THREE.Quaternion()
const flatQuat = new THREE.Quaternion()

const gripOrigin = new THREE.Vector3()
const gripOffset = new THREE.Vector3()
const basisX = new THREE.Vector3()
const basisY = new THREE.Vector3()
const basisZ = new THREE.Vector3()
const mirrorScratch = new THREE.Vector3()

/** Reflects a vector across the plane the rail's right axis is normal to (camera space). */
function mirrorAcrossRail(v: THREE.Vector3) {
  return v.addScaledVector(railRight, -2 * v.dot(railRight))
}

/**
 * Moves a hand toward origin + gripOffset, turned to the basis (basisX, basisY, basisZ), by `weight`.
 * Mirrored: the same placement seen in a mirror across the rail (the offset and the basis reflected,
 * the basis's first column turned back so it stays a rotation for the mirrored mesh).
 */
function setHandFrame(mesh: THREE.Mesh, origin: THREE.Vector3, mirrored: boolean, weight: number) {
  if (mirrored) {
    mirrorAcrossRail(gripOffset)
    mirrorAcrossRail(basisX).negate()
    mirrorAcrossRail(basisY)
    mirrorAcrossRail(basisZ)
  }
  gripPos.copy(origin).add(gripOffset)
  gripBasis.makeBasis(basisX, basisY, basisZ)
  gripQuat.setFromRotationMatrix(gripBasis)
  mesh.position.lerp(gripPos, weight)
  mesh.quaternion.slerp(gripQuat, weight)
  void mirrorScratch
}

/**
 * Stands the other hand guard beyond the looked-at cards (see GUARD), in the same frame: on its
 * little-finger edge, palm to the player, fingers cupped. (The left hand is the right one mirrored
 * in its own x: with the back of the hand turned away from the player, its little finger is down.)
 */
function applyGuard(hands: FirstPersonHands, time: number) {
  const spec = PEEK_STYLE_SPECS[hands.peek.style]
  const tune = spec.guard
  if (!tune) return
  // The guard is the hand that does not look: built for the left, mirrored for the right.
  const mirrored = spec.side === -1
  const mesh = mirrored ? hands.right : hands.left
  const weight = mesh.visible ? hands.peek.guard : 0
  if (weight <= 0.001) return
  const breath = Math.sin(time * 1.15) * weight
  gripOrigin.copy(peekSpot)
  gripOffset.set(0, 0, 0)
    .addScaledVector(railRight, tune.right)
    .addScaledVector(railForward, tune.forward)
    .addScaledVector(railUp, tune.up + tune.lift * Math.sin(Math.PI * weight) + 0.0006 * breath)
  gripFingers.copy(railRight).multiplyScalar(Math.cos(tune.turn)).addScaledVector(railForward, Math.sin(tune.turn)).addScaledVector(railUp, -tune.dip).normalize()
  // The back of the hand: away from the cards, leaning up over them.
  gripPalm.crossVectors(railUp, gripFingers).normalize().multiplyScalar(Math.cos(tune.lean)).addScaledVector(railUp, Math.sin(tune.lean))
  gripSide.crossVectors(gripFingers, gripPalm).normalize()
  gripPalm.crossVectors(gripSide, gripFingers).normalize()
  basisX.copy(gripSide)
  basisY.copy(gripPalm)
  basisZ.copy(gripFingers).negate()
  setHandFrame(mesh, gripOrigin, mirrored, weight)
}

/** The guarding hand's fingers: cupped (see GUARD.fist). Written before the joints are worked out. */
function shapeGuard(hands: FirstPersonHands, time: number) {
  const spec = PEEK_STYLE_SPECS[hands.peek.style]
  const tune = spec.guard
  const mesh = spec.side === -1 ? hands.right : hands.left
  const influences = mesh.morphTargetInfluences
  const weight = mesh.visible ? hands.peek.guard : 0
  if (!tune || !influences || weight <= 0.001) return
  // (A real hand cups with its own shape, fingers together in one curve; the drawn one with a loose fist.)
  const cup = getHandMorphSlots(mesh.geometry).rake
  const breath = Math.sin(time * 1.15) * weight
  const amount = tune.fist + 0.015 * breath
  if (cup !== undefined) influences[cup] = influences[cup]! + (amount - influences[cup]!) * weight
  influences[HAND_MORPH.fist] = influences[HAND_MORPH.fist]! + ((cup === undefined ? amount : 0) - influences[HAND_MORPH.fist]!) * weight
  influences[HAND_MORPH.open] = influences[HAND_MORPH.open]! * (1 - weight)
  influences[HAND_MORPH.pinch] = influences[HAND_MORPH.pinch]! * (1 - weight)
  influences[HAND_MORPH.flutter] = influences[HAND_MORPH.flutter]! * (1 - weight)
}

/** Whether the hero's hands could shuffle now: drawn, jointed, and with nothing else to do or to hold. */
export function canHeroShuffle(hands: FirstPersonHands): boolean {
  const { input } = hands
  if (DEV_HOOKS && hands.dev?.noShuffle) return false
  return hands.root.visible && Boolean(hands.rigs) && !input.leftAway && !input.reducedMotion && !input.punch && !input.flipOff && !((input.hitSeconds ?? -1) >= 0)
    && !((hands.override.right?.weight ?? 0) > 0) && !((hands.override.left?.weight ?? 0) > 0)
}

/** The deck is all in at `at` (scene s) and has `seconds` until the next hand: the hero shuffles it. False: no time for it. */
export function startHeroShuffle(hands: FirstPersonHands, at: number, seconds: number): boolean {
  if (seconds < HERO_SHUFFLE_MIN_SECONDS) return false
  hands.shuffle.at = at
  hands.shuffle.rate = Math.max(1, HERO_SHUFFLE_SECONDS / seconds)
  hands.shuffle.cutAt = Number.POSITIVE_INFINITY
  return true
}

function stopHeroShuffle(hands: FirstPersonHands) {
  const { shuffle } = hands
  shuffle.at = Number.NEGATIVE_INFINITY
  shuffle.weight = 0
  shuffle.held = false
  shuffle.deck.mesh.visible = false
}

/** How long a shuffle cut short takes to put the deck back on the felt (s). */
const SHUFFLE_CUT_SECONDS = 0.24

/** The shuffle's clock this frame: its state, how much the hands are its own, and whether anything has cut it short. */
function stepHeroShuffle(hands: FirstPersonHands, input: HeroHandsInput, frame: HeroHandsFrame, gestureSeconds: number) {
  const { shuffle } = hands
  if (!Number.isFinite(shuffle.at)) return
  if (frame.reducedMotion) {
    stopHeroShuffle(hands)
    return
  }
  const since = Math.min(frame.time, shuffle.cutAt)
  const t = (since - shuffle.at) * shuffle.rate
  const acting = input.cue !== 'ready' && input.elapsedMs / 1000 < gestureSeconds
  const giving = t > HERO_SHUFFLE.give[1] - 0.1
  if (!Number.isFinite(shuffle.cutAt) && (input.leftAway || input.flickSeconds >= 0 || input.punch || input.flipOff || (input.hitSeconds ?? -1) >= 0 || (!giving && t > 0 && (acting || input.deal || input.hasCards)))) shuffle.cutAt = frame.time
  const cut = Number.isFinite(shuffle.cutAt) ? clamp((frame.time - shuffle.cutAt) / SHUFFLE_CUT_SECONDS, 0, 1) : 0
  const reach = smoothstep01((t + HERO_SHUFFLE_REACH) / HERO_SHUFFLE_REACH)
  const home = smoothstep01((t - HERO_SHUFFLE.give[1] + 0.03) / HERO_SHUFFLE_HOME)
  shuffle.weight = reach * (1 - home) * (1 - smoothstep01(cut))
  if (cut >= 1 || t > HERO_SHUFFLE.give[1] + HERO_SHUFFLE_HOME) {
    stopHeroShuffle(hands)
    return
  }
  sampleHeroShuffle(t, shuffle.state)
  if (cut > 0) squashShuffle(shuffle.state, cut)
  shuffle.held = t > 0 && t < HERO_SHUFFLE.give[1]
}

/** The shuffling hands' fingers (REAL_SHUFFLE): written over the pose's shapes before the joints are worked out. */
function shapeShuffle(hands: FirstPersonHands) {
  const { weight, state } = hands.shuffle
  if (weight <= 0) return
  // (The fingers open on the way over and close on the deck as they come to it.)
  const on = smoothstep01((weight - 0.25) / 0.75)
  for (const mesh of [hands.right, hands.left]) {
    const influences = mesh.morphTargetInfluences
    if (!influences || !mesh.visible) continue
    const { deck, riffle, bridge } = getHandMorphSlots(mesh.geometry)
    for (let index = 0; index < influences.length; index += 1) influences[index] = influences[index]! * (1 - on)
    if (deck === undefined || riffle === undefined || bridge === undefined) {
      influences[HAND_MORPH.pinch] = 0.6 * on
      continue
    }
    const over = state.hand.bridge
    const thumb = state.hand.thumb * (1 - over)
    influences[deck] = on * (1 - thumb - over)
    influences[riffle] = on * thumb
    influences[bridge] = on * over
    influences[HAND_MORPH.open] = influences[HAND_MORPH.open]! + 0.45 * Math.sin(Math.PI * weight)
  }
}

const shuffleInverse = new THREE.Matrix4()
const shuffleSpot = new THREE.Vector3()
const shuffleAnchor = new THREE.Vector3()
const shuffleTip = new THREE.Vector3()
const shuffleQuat = new THREE.Quaternion()
const shuffleEuler = new THREE.Euler()
/** Where the hero shuffles: over the rail where the hole cards lie, a little toward the table (m). */
const SHUFFLE_SPOT = { up: 0.013, forward: 0.02 }

/**
 * Puts the deck and both hands in their places for the shuffle. On the felt the deck is seen from the
 * lens exactly as the table draws it there (brought nearer along the line of sight until it is the size
 * of the cards in the hands), so taking it up and giving it back show no change; from there it is drawn
 * in along the felt to the rail. Each hand is seated by its fingertips, so every person's fit.
 */
function applyShuffle(hands: FirstPersonHands, camera: THREE.Camera, time: number) {
  const { shuffle } = hands
  const { state, weight, deck } = shuffle
  deck.mesh.visible = shuffle.held
  if (weight <= 0 && !shuffle.held) return
  shuffleSpot.copy(shuffle.spot).applyMatrix4(shuffleInverse.copy(camera.matrixWorld).invert()).multiplyScalar(HERO_DECK_CARD / Math.max(0.01, shuffle.size))
  gripOrigin.copy(restSpot).addScaledVector(railUp, SHUFFLE_SPOT.up).addScaledVector(railForward, SHUFFLE_SPOT.forward)
  gripOrigin.x = 0
  gripOrigin.lerpVectors(shuffleSpot, gripOrigin, state.draw)
  // (Up over the lip of the rail on the way, a touch of life in the hands while they hold it.)
  gripOrigin.addScaledVector(railUp, 0.018 * Math.sin(Math.PI * state.draw) + 0.0006 * Math.sin(time * 2.1) * state.draw)
  cardBasis.makeBasis(railRight, railUp, cardZ.copy(railForward).negate())
  deck.mesh.matrix.copy(cardBasis).setPosition(gripOrigin)
  deck.mesh.matrixWorldNeedsUpdate = true
  if (shuffle.held) writeShuffleDeck(deck, state)
  if (weight <= 0) return
  railQuat.setFromRotationMatrix(cardBasis)
  const { hand } = state
  const over = hand.bridge
  const thumb = hand.thumb * (1 - over)
  const plain = 1 - thumb - over
  const angle = (axis: number) => REAL_SHUFFLE.deck.turn[axis]! * plain + REAL_SHUFFLE.riffle.turn[axis]! * thumb + REAL_SHUFFLE.bridge.turn[axis]! * over
  for (const side of [1, -1] as const) {
    const mesh = side === 1 ? hands.right : hands.left
    if (!mesh.visible) continue
    shuffleQuat.setFromEuler(shuffleEuler.set(angle(0), (angle(1) + hand.turn) * side, angle(2) * side, 'YXZ')).premultiply(railQuat)
    // The right hand rides up with the upper half as it comes off the lower one.
    const lifted = side === 1 ? state.ride + 0.0098 * smoothstep01(-state.inner / 0.014) * (state.dropped > 0 ? 0 : clamp(state.ride / 0.004, 0, 1)) : 0
    shuffleAnchor.set((hand.x + state.tapX) * side, hand.y + lifted, hand.z).applyMatrix4(deck.mesh.matrix)
    const rig = rigOf(hands, side)
    if (rig) {
      getRigSite(rig, 'thumbTip', shuffleTip).add(getRigSite(rig, 'middleTip', touchOther)).add(getRigSite(rig, 'ringTip', touchOther)).multiplyScalar(HAND_SCALE / 3)
      shuffleTip.x *= side
    } else shuffleTip.set(0, -0.04, -0.12).multiplyScalar(HAND_SCALE)
    // (On the way over the hand arcs up off the rail and comes down onto the deck.)
    shuffleAnchor.sub(shuffleTip.applyQuaternion(shuffleQuat)).addScaledVector(railUp, 0.05 * Math.sin(Math.PI * weight))
    mesh.position.lerp(shuffleAnchor, weight)
    mesh.quaternion.slerp(shuffleQuat, weight)
  }
}

/** 0..1, fixed per (n, salt): the idle fingers' dice. */
const lifeDice = (n: number, salt: number) => {
  const x = Math.sin(n * 127.1 + salt * 311.7) * 43758.5453
  return x - Math.floor(x)
}
/** How often each hand may do a small thing with its fingers (s), and how long one takes. */
const LIFE_EVERY = 6.7
const LIFE_SECONDS = 1.5

/**
 * The small life of a hand that is doing nothing: every finger drifts on its own slow clock, and now
 * and then the hand does one small thing (a finger lifts and lays down, the thumb rubs along the index
 * finger, the fingers draw in and ease out), never the same one twice
 * running and never both hands at once. It fades out of the way of anything the hand is used for; a
 * hand on the cards keeps a little of the drift (a grip is never dead still). Angles added to the
 * joints: no shape is touched, and nothing moves the wrist.
 */
export function writeHandLife(extra: Float32Array, side: 1 | -1, time: number, idle: number, grip: number, bend: number) {
  extra.fill(0)
  const drift = 0.75 * idle + 0.35 * grip
  if (drift > 0.001) {
    const phase = side === 1 ? 0 : 2.6
    for (let finger = 0; finger < 4; finger += 1) {
      const wave = Math.sin(time * (0.41 + 0.09 * finger) + phase + finger * 1.9) * 0.7 + Math.sin(time * (0.97 + 0.13 * finger) + phase * 1.7 + finger) * 0.3
      extra[finger * 3] = 0.045 * drift * wave
      extra[finger * 3 + 1] = 0.06 * drift * Math.sin(time * (0.33 + 0.07 * finger) + phase + finger * 2.3)
      extra[ANGLE.spread + finger] = 0.012 * drift * Math.sin(time * 0.27 + phase + finger)
    }
    extra[ANGLE.thumbYaw] = 0.03 * drift * Math.sin(time * 0.37 + phase)
    extra[ANGLE.thumbCurl + 1] = 0.05 * drift * Math.sin(time * 0.53 + phase + 1)
  }
  if (idle > 0.001) {
    // (The hands take turns: the left's windows sit half way between the right's.)
    const clock = time / LIFE_EVERY + (side === 1 ? 0 : 0.5)
    const slot = Math.floor(clock)
    const salt = side === 1 ? 3 : 7
    const start = lifeDice(slot, salt) * (LIFE_EVERY * 0.5 - LIFE_SECONDS)
    const t = (clock - slot) * LIFE_EVERY - Math.max(0, start)
    if (t > 0 && t < LIFE_SECONDS && lifeDice(slot, salt + 1) < 0.4) {
      // (Never the last one's kind: step on from it.)
      let kind = Math.floor(lifeDice(slot, salt + 2) * 3)
      if (kind === Math.floor(lifeDice(slot - 1, salt + 2) * 3)) kind = (kind + 1) % 3
      const bump = (at: number, length: number) => {
        const p = (t - at) / length
        return p <= 0 || p >= 1 ? 0 : Math.sin(p * Math.PI) ** 2
      }
      if (kind === 0) {
        const finger = Math.floor(lifeDice(slot, salt + 3) * 3)
        extra[finger * 3]! -= 0.3 * idle * bump(0.1, 0.55)
        extra[finger * 3 + 1]! += 0.12 * idle * bump(0.1, 0.55)
      } else if (kind === 1) {
        const rub = bump(0, 1.4) * Math.sin(t * 7.5)
        extra[ANGLE.thumbYaw]! -= 0.16 * idle * bump(0, 1.4)
        extra[ANGLE.thumbCurl + 1]! += 0.16 * idle * rub
        extra[0]! += 0.06 * idle * bump(0, 1.4)
      } else {
        for (let finger = 0; finger < 4; finger += 1) {
          extra[finger * 3]! += 0.12 * idle * bump(0.05 * finger, 1.25)
          extra[finger * 3 + 1]! += 0.2 * idle * bump(0.05 * finger, 1.25)
        }
      }
    }
  }
  if (grip > 0.001) {
    // Looking: the thumb starts flat under the cards' edge and comes up with it as it bends.
    extra[ANGLE.thumbCurl]! += 0.3 * grip * (1 - bend)
    extra[ANGLE.thumbYaw]! += 0.12 * grip * (1 - bend)
  }
}

/** How idle a drawn hand is (1 = lying at rest, 0 = in use). */
function getIdleness(pose: HandPose) {
  const used = Math.max(pose.direct, pose.touch, pose.air, pose.chip, pose.card, pose.hold, pose.flip, pose.punch, pose.pinch, pose.open * 1.5, (pose.fist - 0.25) * 3)
  return (1 - clamp(used, 0, 1)) * clamp(pose.show, 0, 1)
}

/** Works out the joints from the shapes as mixed this frame. A fast drive (the punch) takes them straight. */
function mixJoints(hands: FirstPersonHands, side: 1 | -1, dt: number, snap: boolean) {
  const mesh = side === 1 ? hands.right : hands.left
  const rig = rigOf(hands, side)
  if (!rig || !mesh.visible) return
  const shown = side === 1 ? hands.shown.right : hands.shown.left
  const gripping = PEEK_STYLE_SPECS[hands.peek.style].side === side
  const held = Math.max(gripping ? hands.peek.reach : hands.peek.guard, hands.shuffle.weight)
  const override = side === 1 ? hands.override.right : hands.override.left
  if (snap) rig.extra.fill(0)
  else writeHandLife(rig.extra, side, hands.lastTime, getIdleness(shown) * (1 - held) * (1 - 0.7 * clamp(override?.weight ?? 0, 0, 1)), held, gripping ? hands.peek.bend : 1)
  const idle = side === 1 && !snap ? hands.input.idle : null
  if (idle?.kind === HeroIdle.Tap) {
    for (const finger of [0, 1]) {
      const lift = getIdleTapLift(idle.seconds, finger)
      rig.extra[ANGLE.curl + finger * 3]! -= 0.24 * lift
      rig.extra[ANGLE.curl + finger * 3 + 1]! += 0.09 * lift
    }
  }
  mixHandAngles(rig, dt, snap || (side === 1 && hands.target.punch.side === 1))
  poseHandRig(rig, mesh.skeleton)
}

/**
 * Where each forearm comes from (the lens's space, m): a point behind and outside the elbow, low by the
 * player's ribs. The hand is placed by its pose; the forearm runs from it toward here and the wrist
 * takes up the difference, so a hand that cocks, dips or turns does it at the wrist.
 */
export const ELBOW = { x: 0.36, y: -0.6, z: -0.24 }
/** ...and where a resting arm's elbow is instead, from there: out to the side and a little forward, so forearm and hand lie in one line. */
const ELBOW_AT_REST = { x: 0.12, y: -0.04, z: -0.015 }
const elbowAt = new THREE.Vector3()
const elbowHeld = new THREE.Vector3()
const elbowQuat = new THREE.Quaternion()
const armPull = new THREE.Vector3()
/** Settling time (s) of the spring each forearm's direction rides on: an arm has weight, the hand leads and the elbow follows. */
const ARM_SMOOTH = 0.11
/** Which way each forearm points (the lens's space, unit, wrist to elbow) and how fast that is turning. */
const armAim = [0, 1].map(() => ({ at: new THREE.Vector3(), speed: new THREE.Vector3(), on: false }))
function aimArm(hands: FirstPersonHands, side: 1 | -1, dt: number, snap: boolean) {
  const mesh = side === 1 ? hands.right : hands.left
  const rig = rigOf(hands, side)
  if (!rig || !mesh.visible) {
    armAim[side === 1 ? 0 : 1]!.on = false
    return
  }
  const shown = side === 1 ? hands.shown.right : hands.shown.left
  // (The punch and the raised finger turn hand and forearm as one: they are built that way.)
  const weight = (1 - smoothstep01(clamp(shown.punch, 0, 1))) * (1 - smoothstep01(clamp(shown.flip, 0, 1)))
  // (A hand out over the table lifts its elbow: the sleeve passes over the rail and the cards, not through them.)
  const rest = lying[side === 1 ? 0 : 1]!
  elbowAt.set((ELBOW.x + ELBOW_AT_REST.x * rest) * side, ELBOW.y + ELBOW_AT_REST.y * rest + 0.22 * clamp(shown.air, 0, 1), ELBOW.z + ELBOW_AT_REST.z * rest)
  const held = side === 1 ? hands.override.right : hands.override.left
  if (held?.elbow) elbowAt.lerp(elbowHeld.fromArray(held.elbow), clamp(held.weight, 0, 1))
  elbowAt.sub(mesh.position).normalize()
  const aim = armAim[side === 1 ? 0 : 1]!
  if (snap || !aim.on) {
    aim.at.copy(elbowAt)
    aim.speed.set(0, 0, 0)
    aim.on = true
  } else {
    const omega = 2 / ARM_SMOOTH
    const x = omega * dt
    const damp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
    aim.at.sub(elbowAt)
    armPull.copy(aim.speed).addScaledVector(aim.at, omega).multiplyScalar(dt)
    aim.speed.addScaledVector(armPull, -omega).multiplyScalar(damp)
    aim.at.add(armPull).multiplyScalar(damp).add(elbowAt).normalize()
  }
  elbowAt.copy(aim.at).applyQuaternion(elbowQuat.copy(mesh.quaternion).invert())
  elbowAt.x *= side
  aimForearm(rig, elbowAt, weight)
  poseHandRig(rig, mesh.skeleton)
}

/** How quickly a hand eases onto what it touches and off it again (s). */
const TOUCH_EASE = 0.028
const TOUCH_LET_GO = 0.13
const touchSite = new THREE.Vector3()
const touchOther = new THREE.Vector3()

/** The touching point of a hand in its own space (see HandTouch). */
function getTouchLocal(hands: FirstPersonHands, side: 1 | -1, what: HandTouch, out: THREE.Vector3): boolean {
  const rig = rigOf(hands, side)
  if (!rig) return false
  getRigSite(rig, 'indexTip', out).add(getRigSite(rig, 'middleTip', touchOther))
  if (what === HandTouch.Tips) {
    out.add(getRigSite(rig, 'ringTip', touchOther)).multiplyScalar(1 / 3)
    return true
  }
  out.multiplyScalar(0.5).add(getRigSite(rig, 'thumbTip', touchOther)).multiplyScalar(0.5)
  return true
}

/**
 * Brings the fingers onto what the pose says they touch (HandPose.touch): the hand is slid, across the
 * screen only, until its touching point is on the target. The slide is eased, so a touch cut short by
 * another action lets go without a jump.
 */
function applyTouch(hands: FirstPersonHands, side: 1 | -1, tanHalf: number, aspect: number, dt: number, snap: boolean) {
  const mesh = side === 1 ? hands.right : hands.left
  const shown = side === 1 ? hands.shown.right : hands.shown.left
  const offset = side === 1 ? hands.touch.right : hands.touch.left
  const weight = mesh.visible ? clamp(shown.touch, 0, 1) : 0
  let goalX = 0
  let goalY = 0
  if (weight > 0 && getTouchLocal(hands, side, shown.touchAt, touchSite)) {
    mesh.updateMatrix()
    touchSite.applyMatrix4(mesh.matrix)
    const depth = Math.max(0.2, -touchSite.z)
    goalX = weight * (shown.touchX * depth * tanHalf * aspect - touchSite.x)
    goalY = weight * (shown.touchY * depth * tanHalf - touchSite.y)
  }
  const speed = side === 1 ? hands.touchSpeed.right : hands.touchSpeed.left
  if (snap || dt <= 0) {
    if (snap) {
      offset.set(goalX, goalY, 0)
      speed.set(0, 0, 0)
    }
  } else if (weight > 0) {
    const k = 1 - Math.exp(-dt / TOUCH_EASE)
    speed.set(((goalX - offset.x) * k) / dt, ((goalY - offset.y) * k) / dt, 0)
    offset.addScaledVector(speed, dt)
  } else {
    // Nothing touched (any more): a slower spring back, carrying on at the speed it had.
    const omega = 2 / TOUCH_LET_GO
    const x = omega * dt
    const damp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
    touchOther.copy(speed).addScaledVector(offset, omega).multiplyScalar(dt)
    speed.addScaledVector(touchOther, -omega).multiplyScalar(damp)
    offset.add(touchOther).multiplyScalar(damp)
  }
  mesh.position.x += offset.x
  mesh.position.y += offset.y
}

const pairPos = new THREE.Vector3()
const pairX = new THREE.Vector3()
const pairN = new THREE.Vector3()
const pairU = new THREE.Vector3()
const pairQuat = new THREE.Quaternion()
const pairFar = new THREE.Vector3()

/**
 * Pick up: where the pair is (pairPos, its middle) and how it is turned (pairX to the right along the
 * cards, pairN out of their faces, pairU from the near end to the far end; pairQuat the face-down card
 * basis turned the same). Flat on the rail (slide 0) they are as they lie; picked up (slide 1) they
 * have turned up about their middle, near end up, faces to the eye, lifted `rise` off the rail (enough
 * for the lower edge to clear it) and drawn `pull` toward the player: held low and close, under the
 * pot and hand readouts the page draws over the middle of the view.
 */
function getPickupFrame(hands: FirstPersonHands, spec: PeekStyleSpec) {
  const tune = spec.cards
  const lift = hands.peek.slide
  const turn = tune.tilt * (0.7 * lift + 0.3 * hands.peek.bend * lift)
  const half = (CARD_ASPECT * HOLE_CARD_WIDTH) / 2
  // Face down: the face looks at the rail, the near end at the player.
  pairX.copy(railRight)
  pairN.copy(railUp).negate()
  pairU.copy(railForward)
  // Turned about their middle (axis: the cards' left), near end up and over toward the eye.
  pairN.applyAxisAngle(pairX, -turn)
  pairU.applyAxisAngle(pairX, -turn)
  const clear = Math.max(0, -pairU.dot(railUp)) * half
  pairPos.copy(restSpot)
    .addScaledVector(railUp, (tune.rise + clear) * smoothstep01(lift))
    .addScaledVector(railForward, -tune.pull * smoothstep01(lift))
  cardX.copy(pairX).negate()
  cardZ.copy(pairU).negate()
  cardBasis.makeBasis(cardX, cardY.copy(pairN), cardZ)
  pairQuat.setFromRotationMatrix(cardBasis)
}

const flipFingers = new THREE.Vector3()
const flipBack = new THREE.Vector3()
const flipSide = new THREE.Vector3()
const flipQuat = new THREE.Quaternion()

/**
 * Turns the hand giving the finger (see FlipOffPose): fingers up the screen, leaning a little toward
 * the target and away from the lens (the forearm comes up from below, toward the player), the back
 * of the hand to the target, the palm to the player. Its place is the pose's own (x, y, depth).
 */
function applyFlip(hands: FirstPersonHands, pose: HeroHandsPose) {
  const side = pose.flipOff.side
  for (const which of [1, -1] as const) {
    const mesh = which === 1 ? hands.right : hands.left
    const shown = which === 1 ? hands.shown.right : hands.shown.left
    const weight = mesh.visible ? clamp(shown.flip, 0, 1) : 0
    if (weight <= 0.001) continue
    // (The side that gives it this frame, or the one still easing back after it.)
    const lean = side === which ? pose.flipOff.lean : 0
    const away = FLIP_TILT
    flipFingers.set(Math.sin(lean) * Math.cos(away), Math.cos(lean) * Math.cos(away), -Math.sin(away)).normalize()
    // The back of the hand faces the target (away from the lens, turned a little toward their side).
    flipBack.set(lean * 0.6, 0, -1)
    flipBack.addScaledVector(flipFingers, -flipFingers.dot(flipBack)).normalize()
    // A quarter turn of the hand about the finger (`turn`): the fist is seen a little from its side, so
    // the curled fingers and the thumb across them show as a fist, not a flat palm.
    flipBack.applyAxisAngle(flipFingers, FLIP_POSE.turn * which)
    flipSide.crossVectors(flipBack, flipFingers.clone().negate()).normalize()
    gripBasis.makeBasis(flipSide, flipBack, flipFingers.clone().negate())
    flipQuat.setFromRotationMatrix(gripBasis)
    mesh.quaternion.slerp(flipQuat, smoothstep01(weight))
  }
}
/** How far the raised fingers lean away from the lens (rad): the forearm comes up toward the player from below. */
const FLIP_TILT = 0.32

/** The pose channels the drawn fist takes straight from the target while it drives (see PunchPose.direct). */
const PUNCH_DIRECT = ['x', 'y', 'depth', 'punch'] as const
/**
 * The middle of a closed fist's knuckle row, in the hand's own space (measured on the fist shape, the
 * knuckle face at z -0.102 since the 2026-12-15 fist): the point a punch is aimed with.
 */
export const PUNCH_KNUCKLES = new THREE.Vector3(0, -0.014, -0.095)
const punchKnuckles = new THREE.Vector3()
const punchDir = new THREE.Vector3()
const punchBack = new THREE.Vector3()
const punchSide = new THREE.Vector3()
const punchQuat = new THREE.Quaternion()
const punchOffset = new THREE.Vector3()

/**
 * The hero's own punch: turns the right arm so its forearm runs from the pose's elbow to the
 * knuckles, the fist turned over by `roll`, and sets the hand so the knuckles (not the wrist) are
 * at the pose's point. Weighted by the drawn `punch`, so the arm swings into it from the rail and
 * back out of it.
 */
function applyPunch(hands: FirstPersonHands, pose: HeroHandsPose, tanHalf: number, aspect: number) {
  const mesh = hands.right
  const shown = hands.shown.right
  const weight = mesh.visible ? smoothstep01(shown.punch) : 0
  if (weight <= 0.001) return
  const punch = pose.punch
  const depth = Math.max(MIN_FORWARD, shown.depth)
  punchKnuckles.set(shown.x * depth * tanHalf * aspect, shown.y * depth * tanHalf, -depth)
  // (Still easing home after the pose let go: keep the last elbow, the weight is nearly out.)
  if (punch.side === 1) hands.punchElbow.set(punch.elbowX, punch.elbowY, punch.elbowZ, punch.roll)
  const elbow = hands.punchElbow
  punchDir.set(punchKnuckles.x - elbow.x, punchKnuckles.y - elbow.y, punchKnuckles.z - elbow.z)
  if (punchDir.lengthSq() < 1e-8) return
  punchDir.normalize()
  // The back of the hand: out to the right with the thumb up, turning up as the fist turns palm down.
  punchBack.set(Math.cos(elbow.w), Math.sin(elbow.w), 0)
  punchBack.addScaledVector(punchDir, -punchDir.dot(punchBack)).normalize()
  punchSide.crossVectors(punchBack, punchOffset.copy(punchDir).negate()).normalize()
  gripBasis.makeBasis(punchSide, punchBack, punchOffset.copy(punchDir).negate())
  punchQuat.setFromRotationMatrix(gripBasis)
  mesh.quaternion.slerp(punchQuat, weight)
  // The knuckles go where the pose says: the wrist sits behind them along the forearm.
  punchOffset.copy(PUNCH_KNUCKLES).multiplyScalar(HAND_SCALE).applyQuaternion(mesh.quaternion)
  mesh.position.x += (punchKnuckles.x - punchOffset.x - mesh.position.x) * weight
  mesh.position.y += (punchKnuckles.y - punchOffset.y - mesh.position.y) * weight
  mesh.position.z += (punchKnuckles.z - punchOffset.z - mesh.position.z) * weight
}

const railUp = new THREE.Vector3()
const railForward = new THREE.Vector3()
const railRight = new THREE.Vector3()
const railQuat = new THREE.Quaternion()
const cardBasis = new THREE.Matrix4()
const cardX = new THREE.Vector3()
const cardY = new THREE.Vector3()
const cardZ = new THREE.Vector3()
const restSpot = new THREE.Vector3()
const peekSpot = new THREE.Vector3()
/** Height (along the rail's up) of the surface the cards lie on, and of the level they are looked at on. */
let restLevel = 0
let peekLevel = 0
const downPos = new THREE.Vector3()
const downQuat = new THREE.Quaternion()
const upQuat = new THREE.Quaternion()
const heldPos = new THREE.Vector3()
const heldQuat = new THREE.Quaternion()
const heldScale = new THREE.Vector3()
const tossPos = new THREE.Vector3()
const tossQuat = new THREE.Quaternion()
const easeInOut01 = (value: number) => {
  const t = clamp(value, 0, 1)
  return t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) * (2 - 2 * t) / 2
}
const smoothstep01 = (value: number) => {
  const t = clamp(value, 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * Places the hero's two hole cards. They are real cards in the hands' own space: lying on the
 * rail under the left hand's fingers (face down while they are concealed), drawn in along the rail
 * and bent up at their near end while the right hand grips them for a look (see PEEK_CARDS),
 * propped face up once the hand is over (CARDS_SHOWN), and riding the fold's toss.
 * `show` says which of the two are on the table at all (dealt, not folded away).
 */
function applyCards(hands: FirstPersonHands, camera: THREE.Camera, tanHalf: number, aspect: number, show: readonly [boolean, boolean], time: number) {
  const pose = hands.shown.cards
  const anchors = hands.anchors
  const hole = hands.hole
  const spec = PEEK_STYLE_SPECS[hands.peek.style]
  const gripMesh = spec.side === 1 ? hands.right : hands.left
  const held = gripMesh.visible ? hands.peek.slide : 0
  const mucking = hole.muckAt >= 0
  const toss = pose.visible && !mucking ? clamp(pose.toss, 0, 1) : 0
  const picked = spec.cards.tilt > 0
  // The cards' near end bends up as the thumb lifts it (their own geometry: re-bent only while the look changes).
  // (Picked up, the cards stay flat: they are turned whole.)
  const bend = gripMesh.visible && !picked ? Math.round(hands.peek.bend * 32) / 32 : 0
  const bendKey = bend + (spec.cards.corner > 0 ? 10 : 0)
  if (bendKey !== hole.bend) {
    hole.bend = bendKey
    hands.bendable.forEach((card, index) => bendCard(card, bend, index === spec.cards.top ? 1 : spec.cards.under, spec.cards))
  }
  // One card's thickness, and how far the upper card's middle is above the lower one's.
  const thick = HOLE_CARD_THICKNESS * HOLE_CARD_WIDTH
  const stack = thick * 1.06
  const up = hole.up
  const tune = spec.cards
  const width = HOLE_CARD_WIDTH
  const muckT = mucking ? time - hole.muckAt : -1
  if (mucking) {
    // Where the muck is, in the hands' own (camera) space, this frame.
    muckLocal.copy(hole.muckLand)
    camera.worldToLocal(muckLocal)
    muckAhead.copy(hole.muckForward).applyQuaternion(railQuat.copy(camera.quaternion).invert())
    muckAcross.crossVectors(muckAhead, railUp).normalize()
  }
  for (let index = 0; index < 2; index += 1) {
    const card = hands.cards[index]
    if (!card) continue
    const dir = index === 0 ? -1 : 1
    const visible = show[index]! || toss > 0 || mucking
    card.group.visible = visible
    if (!visible) continue
    const group = card.group
    // On the rail (lying there or looked at) the cards are drawn before the hands' shadows, which then
    // fall across them (the fingers rest on them); thrown, they are drawn after, clear of any shadow.
    group.renderOrder = !mucking && toss < 0.001 ? 8 : 10
    const shade = hands.shades[index]!
    // (The crease and overlap shading is painted for the thumb lift's layout only.)
    const shaded = mucking || toss > 0.001 || hands.peek.style !== 'lift' ? 0 : held * (1 - smoothstep01(up * 2))
    shade.forEach((mesh, which) => {
      mesh.visible = shaded > 0.02
      ;(mesh.material as THREE.MeshBasicMaterial).opacity = CARD_SHADE_OPACITY[which]! * shaded * (which === 0 ? smoothstep01(bend) : 1)
    })
    if (mucking) {
      // Thrown low and flat, spinning; they touch down, skid on toward the middle of the table
      // while slipping apart, and lie there (face down, like every mucked hand).
      const from = hole.muckFrom[index]!
      const fly = clamp(muckT / MUCK.fly, 0, 1)
      const k = clamp((muckT - MUCK.fly) / MUCK.skid, 0, 1)
      const slide = 1 - (1 - k) * (1 - k) * (1 - k)
      const turn = (hole.muckSeed < 0.5 ? -1 : 1) * (1.1 + 0.9 * ((hole.muckSeed * 5.17) % 1))
      const spin = turn * (fly * 0.7 + slide * 0.3) + dir * 0.4 * slide + dir * 0.12
      cardX.copy(muckAcross).multiplyScalar(Math.cos(spin)).addScaledVector(muckAhead, Math.sin(spin))
      cardZ.crossVectors(cardX, railUp)
      cardBasis.makeBasis(cardY.copy(cardX).negate(), heldScale.copy(railUp).negate(), cardZ)
      tossQuat.setFromRotationMatrix(cardBasis)
      tossPos.copy(muckLocal)
        .addScaledVector(muckAhead, MUCK.slide * slide)
        .addScaledVector(muckAcross, dir * 0.5 * MUCK.apart * (0.35 + 0.65 * slide) - 0.1 * slide)
        .addScaledVector(railUp, index * 0.012)
      // The flight covers the ground at a steady pace and drops in at the end.
      group.position.lerpVectors(from.position, tossPos, fly)
      group.position.addScaledVector(railUp, Math.sin(fly * Math.PI) * MUCK.arc * (1 + 0.6 * (1 - fly)))
      group.quaternion.slerpQuaternions(from.quaternion, tossQuat, smoothstep01(fly * 1.6))
      group.scale.setScalar(width + (MUCK.width - width) * fly)
      continue
    }
    // On the rail: side by side, overlapped, a little askew; the second card lies on the first.
    downPos.copy(restSpot)
      .addScaledVector(railRight, dir * 0.5 * CARDS_ON_RAIL.shift * width)
      .addScaledVector(railForward, dir * 0.006)
      // (The left card lies on the right one: bent up, the lower card is the nearer, and its index must not cover the other's.)
      .addScaledVector(railUp, thick * 0.5 + (1 - index) * stack)
    const skew = dir * 0.5 * CARDS_ON_RAIL.skew - 0.05
    cardX.copy(railRight).multiplyScalar(Math.cos(skew)).addScaledVector(railForward, Math.sin(skew))
    cardZ.crossVectors(cardX, railUp)
    // Face down: turned over about the card's long axis.
    cardBasis.makeBasis(cardY.copy(cardX).negate(), heldScale.copy(railUp).negate(), cardZ)
    downQuat.setFromRotationMatrix(cardBasis)
    if (up > 0.001) {
      cardBasis.makeBasis(cardX, cardY.copy(railUp), cardZ)
      upQuat.setFromRotationMatrix(cardBasis)
      // Face up for good, they are drawn in toward the player and propped to the eye (see CARDS_SHOWN).
      const shown = CARDS_SHOWN
      cardY.copy(railUp).multiplyScalar(Math.cos(shown.tilt * up)).addScaledVector(railForward, -Math.sin(shown.tilt * up))
      cardZ.crossVectors(cardX, cardY).normalize()
      cardBasis.makeBasis(heldScale.crossVectors(cardY, cardZ), cardY, cardZ)
      upQuat.setFromRotationMatrix(cardBasis)
      downQuat.slerp(upQuat, up)
      heldPos.set(anchors.cardsX * shown.depth * tanHalf * aspect, (anchors.cardsY + shown.dy) * shown.depth * tanHalf, -shown.depth)
        .addScaledVector(railRight, dir * 0.5 * CARDS_ON_RAIL.shift * width)
        // (Face up it is the right card that lies on top: both corner indices show.)
        .addScaledVector(cardY, thick * 0.5 + index * stack)
      downPos.lerp(heldPos, smoothstep01(up))
      // A card turning over lifts off the rail on its way round.
      downPos.addScaledVector(railUp, Math.sin(up * Math.PI) * 0.5 * width)
    }
    group.position.copy(downPos)
    group.quaternion.copy(downQuat)
    let scale = width
    if (held > 0.001 && picked) {
      // Picked up: turned up to the eye in the hand (see getPickupFrame), the right card in front of
      // the left and fanned off it, pivoting about their lower right corner (where the thumb holds them).
      getPickupFrame(hands, spec)
      const fan = (index === 0 ? -1 : 0) * spec.cards.fan * smoothstep01(hands.peek.bend)
      heldPos.copy(pairPos)
        .addScaledVector(pairX, dir * 0.5 * spec.cards.shift * width)
        .addScaledVector(pairN, (index === 1 ? 1 : 0) * stack + thick * 0.5)
      if (fan !== 0) {
        // About the pair's lower right corner, in the plane of the faces.
        pairFar.copy(pairPos).addScaledVector(pairX, 0.5 * (1 + spec.cards.shift) * width).addScaledVector(pairU, 0.5 * CARD_ASPECT * width)
        heldPos.sub(pairFar).applyAxisAngle(pairN, fan).add(pairFar)
      }
      heldQuat.copy(pairQuat)
      if (fan !== 0) heldQuat.premultiply(tiltQuat.setFromAxisAngle(pairN, fan))
      group.position.copy(heldPos)
      group.quaternion.copy(heldQuat)
    } else if (held > 0.001) {
      // Looked at: still face down on the rail, drawn in toward the player so the index reads; the
      // fold line of the bend sits on the peek spot, the lower card's strip nearer the eye.
      const turn = tune.turn ?? 0
      const skew = dir * 0.5 * tune.skew + turn
      cardX.copy(railRight).multiplyScalar(Math.cos(skew)).addScaledVector(railForward, Math.sin(skew))
      cardZ.crossVectors(cardX, railUp)
      cardBasis.makeBasis(cardY.copy(cardX).negate(), heldScale.copy(railUp).negate(), cardZ)
      heldQuat.setFromRotationMatrix(cardBasis)
      // (The upper card sits one thickness up and one back: two sheets bent together, never through each other.)
      const upper = index === spec.cards.top ? 1 : 0
      // (Side by side along the rail, the right one `stagger` further off; the fold's own offset along the cards.)
      pairU.copy(railRight).multiplyScalar(Math.cos(turn)).addScaledVector(railForward, Math.sin(turn)).cross(railUp)
      heldPos.copy(peekSpot)
        .addScaledVector(railRight, dir * 0.5 * tune.shift * width)
        .addScaledVector(railForward, dir * 0.5 * (tune.stagger ?? 0) * width)
        .addScaledVector(pairU, -(FOLD_FROM_MIDDLE(spec) + upper * stack * (spec.cards.corner > 0 ? 0 : 1)))
        .addScaledVector(railUp, thick * 0.5 + upper * stack)
      group.position.lerp(heldPos, held)
      group.quaternion.slerp(heldQuat, held)
      // A card that goes from under the other to over it rides up over it on the way.
      if (spec.cards.top === 1 && index === 1) group.position.addScaledVector(railUp, Math.sin(Math.PI * held) * 3 * thick)
    }
    if (toss > 0.001) {
      // Gathered under the fingers of the hand that throws them: face down, flat in the table's plane.
      const tossDepth = Math.max(MIN_FORWARD, pose.depth)
      const fan = pose.spread
      tossPos.set(
        (pose.x + dir * 0.03 * fan) * tossDepth * tanHalf * aspect,
        (pose.y + dir * 0.012 * fan) * tossDepth * tanHalf,
        -tossDepth
      )
      const spin = pose.roll + dir * 0.28 * fan
      cardX.copy(railRight).multiplyScalar(Math.cos(spin)).addScaledVector(railForward, Math.sin(spin))
      cardZ.crossVectors(cardX, railUp)
      cardBasis.makeBasis(cardY.copy(cardX).negate(), heldScale.copy(railUp).negate(), cardZ)
      tossQuat.setFromRotationMatrix(cardBasis)
      const carrier = hands.left
      if (carrier.visible && getTouchLocal(hands, -1, HandTouch.Pinch, touchSite)) {
        // In the fingers: from the frame they close on the pair, each card keeps its place in the hand
        // (it does not come to the hand: the hand came to it), turning with the wrist as it flicks.
        carrier.updateMatrix()
        touchSite.applyMatrix4(carrier.matrix)
        const held = hole.carry[index]!
        if (!hole.carrying) {
          held.offset.copy(group.position).sub(touchSite)
          held.quaternion.copy(group.quaternion)
          if (index === 0) carryQuat.copy(carrier.quaternion).invert()
        }
        carryTurn.copy(carrier.quaternion).multiply(carryQuat)
        carryTurn.slerp(CARRY_STILL, 0.45)
        group.position.copy(held.offset).applyQuaternion(carryTurn).add(touchSite)
        group.quaternion.copy(held.quaternion).premultiply(carryTurn)
        // (A thumb's push spreads the pair a little on the way out.)
        group.position.addScaledVector(railRight, dir * 0.012 * fan)
      } else {
        group.position.lerp(tossPos, toss)
        group.quaternion.slerp(tossQuat, toss)
        scale = width * (1 + (TOSS_CARD_SCALE * pose.scale - 1) * toss)
      }
    }
    group.scale.setScalar(scale)
  }
  hole.carrying = toss > 0.001
  if (hands.shuffle.held) {
    // The deck being shuffled lies where they did: it has their soft shadow.
    const { state, deck } = hands.shuffle
    hands.cardsShadow.visible = state.draw > 0.02
    hands.cardsShadow.quaternion.setFromRotationMatrix(deck.mesh.matrix)
    hands.cardsShadow.position.setFromMatrixPosition(deck.mesh.matrix).addScaledVector(railUp, restLevel + 0.0004 - hands.cardsShadow.position.dot(railUp)).addScaledVector(railForward, -0.01)
    hands.cardsShadow.scale.set(2 * (state.inner + CARD_ASPECT * width) * 1.35, 1, width * 1.7)
    ;(hands.cardsShadow.material as THREE.MeshBasicMaterial).opacity = 0.5 * state.draw
    return
  }
  // The pair's own soft shadow on the rail leather (it goes with them as they are drawn in; gone as they are thrown or turned over).
  const pairShadow = hands.cardsShadow
  const onRail = show[0] && show[1] && !mucking ? (1 - toss) * (1 - smoothstep01(up * 2)) * (picked ? 1 - smoothstep01(held * 2) : 1) : 0
  pairShadow.visible = onRail > 0.02
  if (pairShadow.visible) {
    pairShadow.position.copy(restSpot).lerp(downPos.copy(peekSpot).addScaledVector(railForward, FOLD_FROM_MIDDLE(spec)), picked ? 0 : held)
      .addScaledVector(railForward, -0.012)
      .addScaledVector(railUp, 0.0002)
    cardBasis.makeBasis(railRight, railUp, cardZ.copy(railForward).negate())
    pairShadow.quaternion.setFromRotationMatrix(cardBasis)
    const shift = CARDS_ON_RAIL.shift + (tune.shift - CARDS_ON_RAIL.shift) * (picked ? 0 : held)
    pairShadow.scale.set(width * (1.5 + shift), 1, width * CARD_ASPECT * 1.45)
    ;(pairShadow.material as THREE.MeshBasicMaterial).opacity = 0.5 * onRail
  }
}

/** The carrying hand's turn since it took the cards (fold). */
const carryQuat = new THREE.Quaternion()
const carryTurn = new THREE.Quaternion()
const CARRY_STILL = new THREE.Quaternion()

const muckLocal = new THREE.Vector3()
const muckRay = new THREE.Vector3()
const muckAhead = new THREE.Vector3()
const muckAcross = new THREE.Vector3()

/**
 * The folded cards have left the fingers: from here they fly to the muck on their own clock
 * (`since` seconds ago), from wherever the hand had them. The spot is on the felt, found through
 * the lens (left of the pot readout, in front of the pot), and kept in the world: the cards land
 * on the table, not on the screen.
 */
function startMuck(hands: FirstPersonHands, camera: THREE.PerspectiveCamera, time: number, since: number, key: string) {
  const hole = hands.hole
  const anchors = hands.anchors
  hole.muckAt = time - Math.max(0, since)
  hole.muckKey = key
  let seed = 0
  for (let index = 0; index < key.length; index += 1) seed = (seed * 31 + key.charCodeAt(index)) % 9973
  hole.muckSeed = (seed % 1000) / 1000
  hands.cards.forEach((card, index) => {
    hole.muckFrom[index]!.position.copy(card.group.position)
    hole.muckFrom[index]!.quaternion.copy(card.group.quaternion)
  })
  // Left of the pot readout (the label is drawn over the canvas: cards under it would be lost).
  const x = anchors.potHalfW > 0 ? Math.min(MUCK.x, anchors.potX - anchors.potHalfW - 0.1) : MUCK.x
  const y = anchors.potHalfW > 0 ? Math.min(MUCK.y, anchors.potBottomY - 0.01) : MUCK.y
  camera.updateMatrixWorld()
  muckRay.set(x, y, 0.5).unproject(camera).sub(camera.position)
  const reach = muckRay.y < -1e-4 ? (FELT_TOP_Y + 0.012 - camera.position.y) / muckRay.y : 3
  hole.muckForward.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0).normalize()
  hole.muckLand.copy(camera.position).addScaledVector(muckRay, clamp(reach, 0.5, 40))
}

/**
 * The hero's cards are drawn in the room: the flat cards of the DOM row are not painted while
 * they are (the row itself stays, for its size and for the click and key that look at the cards).
 * The rule that hides them lives in app/styles/card-peek.css (`.table-scene[data-hero-cards3d]`).
 */
/**
 * Picked up, the cards stand up into the hand-strength pill above the card row (it hid the back
 * card's corner): the pill rises out of their way while they are up, by `PILL_LIFT` of the view's
 * height at most (the cards stand taller in a taller view). (CSS `translate`, so the layout's own
 * transform is left alone.)
 */
export const PILL_LIFT = 0.115
let pillLifted = 0
function liftStrengthPill(host: HTMLElement | null, amount: number) {
  const view = host?.ownerDocument.defaultView?.innerHeight ?? 720
  const value = Math.round(clamp(amount, 0, 1) * PILL_LIFT * view)
  if (value === pillLifted) return
  const pill = host?.parentElement?.querySelector<HTMLElement>('.own-hand-strength')
  if (!pill) return
  pillLifted = value
  // (Important: the pill's own pop-in animation also sets `translate`.)
  if (value) pill.style.setProperty('translate', `0 ${-value}px`, 'important')
  else pill.style.removeProperty('translate')
}

function setDomCardsHidden(hands: FirstPersonHands, host: HTMLElement | null, hidden: boolean) {
  const hole = hands.hole
  if (hole.host && hole.host !== host) delete hole.host.dataset.heroCards3d
  hole.host = host
  if (!host) return
  if (!hidden) {
    if (host.dataset.heroCards3d) delete host.dataset.heroCards3d
    return
  }
  if (host.dataset.heroCards3d !== 'true') host.dataset.heroCards3d = 'true'
}

/** The seat fields the hands read (SeatRuntime satisfies this structurally). */
/** The dealer gesture's output (dealerDeal.DealerPose): wrists in the seat's own space. */
export interface HeroDealPoseLike {
  weight: number
  handR: readonly [number, number, number]
  handL: readonly [number, number, number]
  pinch: number
  cock: number
  snap: number
  holdL: number
}

export interface HeroHandsSeatLike {
  playerId: string
  root: THREE.Object3D
  dealPose?: HeroDealPoseLike
  isHero: boolean
  playback: ThreeActionPlaybackState
  actionKey: string
  actionCue: ThreeActionCue
  peeking: boolean
  winner: boolean
  passedOut: boolean
  drunkLevel: number
  wagerIntensity: number
  /** The seat is flipping someone off (room clock, s) at the target seat. */
  flipOff?: { startedAt: number; targetId: string } | null
  /** The seat's avatar: its head is where a flip-off aims. */
  avatar?: { bones: ReadonlyMap<string, THREE.Object3D> } | null
}

/** A wager's flight endpoints and the way its chips are laid out around them (WagerRuntime satisfies this structurally). */
export interface HeroWagerLike {
  start: THREE.Vector3
  target: THREE.Vector3
  /** The chip columns are turned this much about the vertical (they face along the betting line). */
  yaw?: number
  layoutCount?: number
  chipBasePositions?: ReadonlyArray<{ x: number; y?: number; z: number }>
  /** The first of its chips that is on the move (the ones before it are already out). */
  newFrom?: number
  /** The hero's: where the hand takes chips off the stack (the top of the pile nearest it, world); null with no stack. */
  take?: THREE.Vector3 | null
  /** The hero's bet under way: how high over the felt its chips started (m; 0: pushed along it), and its pace (getHeroPace). */
  lift?: number
  pace?: number
  /** The hero's hands push this pile (the room sets it when it slides the hero's chips out). */
  handPushed?: boolean
  /** When the pile's slide began (scene s; it leaves the stack WAGER_DEPART_SECONDS later). */
  startedAt?: number
}

export interface HeroHandsSceneLike {
  camera: THREE.PerspectiveCamera
  seats: ReadonlyMap<string, HeroHandsSeatLike>
  wagers: ReadonlyMap<string, HeroWagerLike>
  firstPersonDrink: { root: { visible: boolean } }
  pranks: {
    firstPerson: { root: { visible: boolean } }
    flicks: ReadonlyMap<string, { fromHero: boolean; startedAt: number }>
    /** Punches under way (one thrown at the hero makes the hands flinch as it lands). */
    punches?: ReadonlyMap<string, { fromHero: boolean; toHero: boolean; startedAt: number; targetId?: string; walk?: { seconds: number } | null }>
    /** Set by the hands each frame they are drawn: the hero's own punch is thrown by this rig's right arm (no stand-in fist). */
    heroHandsPunch?: boolean
  }
  /** The pot (a won pot's chips are raked in by the hero's hands: see HERO_RAKE). */
  pot?: {
    group: THREE.Object3D
    payoutTargets: ReadonlyArray<THREE.Vector3>
    payoutRaked: ReadonlyArray<boolean>
    /** When the payout's clock starts (scene s), and half the pot's width as it lies (world m). */
    payoutStartedAt?: number
    rakeHalfW?: number
    /** How high the heap it is swept into stands (world m). */
    rakeTop?: number
  }
  /** The dealer's deal in progress (its seat id says who is dealing). */
  dealer: { seatId: string } | null
  firstPersonHands: FirstPersonHands
}

export interface HeroHandsFrame {
  time: number
  delta: number
  width: number
  height: number
  reducedMotion: boolean
  /** The hero is seated at the table (not a spectator). */
  hero: { id: string; stack?: number; bet?: number; avatarProfile: { skinColor: string; sleeveColor: string; realisticPerson?: RocketboxAvatarModelId } } | null
  /** The camera is the hero's eyes (not the full-table spectator view). */
  firstPerson: boolean
  /** It is the hero's turn to act. */
  turn?: boolean
  /** The hero's hole cards (empty: none dealt). */
  cards?: ReadonlyArray<CardFace>
  /** The table's hand number: folded cards lie in the muck until the next one. */
  hand?: number
  host: HTMLElement | null
}

/**
 * Where the dealing right wrist wants to be (NDC x). `clearRight` is just outside the pot readout
 * and the hole cards; the hero's chip stack pushes it out beyond that (deal from past the pile,
 * not through it), unless the action tray or the pre-action chips are up (`trayLeft`, NDC): a
 * hand behind them is a ghost (the DOM draws over the canvas), so it stays left of them, over
 * the stack, and right of the pot readout when there is room for a hand between the two.
 */
export function getDealRightX(clearRight: number, anchors: Pick<HeroHandsAnchors, 'stackX' | 'potX' | 'potHalfW'>, trayLeft: number | null): number {
  let dealRight = clamp(clearRight, 0.22, 0.52)
  if (anchors.stackX > 0.1) dealRight = clamp(Math.max(dealRight, anchors.stackX + 0.26), 0.22, 0.58)
  if (trayLeft !== null) {
    const potClear = anchors.potHalfW > 0 ? anchors.potX + anchors.potHalfW + HAND_HALF_WIDTH + 0.012 : 0.12
    dealRight = clamp(dealRight, Math.max(0.12, potClear), 0.58)
    dealRight = Math.max(0.1, Math.min(dealRight, trayLeft - HAND_CLEAR_OF_TRAY))
  }
  return dealRight
}

/** The pot readout's box into the anchors the gestures steer around (see clearPotLabel). */
function readPotLabel(anchors: HeroHandsAnchors, box: DOMRect, hostRect: DOMRect, width: number, height: number) {
  if (!(box.width > 8 && box.bottom > hostRect.top && box.top < hostRect.bottom && box.right > hostRect.left && box.left < hostRect.right)) return
  anchors.potX = ((box.left + box.right) / 2 - hostRect.left) / width * 2 - 1
  anchors.potHalfW = box.width / width
  anchors.potBottomY = 1 - ((box.bottom - hostRect.top) / height) * 2
  anchors.potTopY = 1 - ((box.top - hostRect.top) / height) * 2
}

/**
 * The pot readout rides on the pot chips (positioned by the 3D loop every frame) and slides
 * several pixels a frame while bets are swept in, so the gestures that steer around it (the
 * fold toss, the wager push, the deal) read it every frame while they run instead of waiting
 * for the slow layout pass.
 */
function trackPotLabel(hands: FirstPersonHands, frame: HeroHandsFrame) {
  const host = frame.host
  if (!host) return
  const scene = host.closest('.table-scene') ?? host
  const box = (scene.querySelector('.pot-display') as HTMLElement | null)?.getBoundingClientRect()
  if (box) readPotLabel(hands.anchors, box, host.getBoundingClientRect(), frame.width, frame.height)
}

/** Re-measures the hole cards and the action tray (a few times a second) so the hands rest between them. */
function measureLayout(hands: FirstPersonHands, frame: HeroHandsFrame) {
  const host = frame.host
  const { anchors } = hands
  const { width, height } = frame
  // Defaults when the DOM is not there (spectators, tests): cards low and centred.
  let cardsLeft = width * 0.5 - 105
  let cardsRight = width * 0.5 + 105
  let cardsMidY = height - 130
  let cardsTopPx: number | null = null
  let cardsHeightPx = 140 * clamp(height / 850, 0.6, 1.6)
  let trayLeft = width
  // Overlays the dealing hands must stay clear of: the pot readout and the hero's own bet label.
  let avoidLeft = Number.POSITIVE_INFINITY
  let avoidRight = Number.NEGATIVE_INFINITY
  if (host) {
    const hostRect = host.getBoundingClientRect()
    const scene = host.closest('.table-scene') ?? host
    // (The card row is a sibling overlay of the 3D stage, inside the table scene.)
    const cardsEl = scene.querySelector('.own-card-row') as HTMLElement | null
    const cardsBox = cardsEl?.getBoundingClientRect()
    // Only a settled, on-screen row counts (mid-animation boxes can be wild).
    if (
      cardsBox && cardsBox.width > 20 && cardsBox.width < width * 0.5 && cardsBox.height > 20 &&
      cardsBox.left - hostRect.left > 0 && cardsBox.right - hostRect.left < width &&
      cardsBox.top - hostRect.top > height * 0.5 && cardsBox.bottom - hostRect.top < height + 40
    ) {
      cardsLeft = cardsBox.left - hostRect.left
      cardsRight = cardsBox.right - hostRect.left
      cardsMidY = (cardsBox.top + cardsBox.bottom) / 2 - hostRect.top
      cardsTopPx = cardsBox.top - hostRect.top
      cardsHeightPx = cardsBox.height
    }
    anchors.potHalfW = 0
    for (const selector of ['.pot-display', '.hero-table-bet']) {
      const box = (scene.querySelector(selector) as HTMLElement | null)?.getBoundingClientRect()
      if (box && box.width > 8 && box.right > hostRect.left && box.left < hostRect.right) {
        avoidLeft = Math.min(avoidLeft, box.left - hostRect.left)
        avoidRight = Math.max(avoidRight, box.right - hostRect.left)
        if (selector === '.pot-display') readPotLabel(anchors, box, hostRect, width, height)
      }
    }
    // The action tray (your turn) and the pre-action chips both dock at the bottom right:
    // whichever is showing is where the hands must not go.
    for (const selector of ['.betting-tray', '.pre-action-bar']) {
      const trayBox = (scene.querySelector(selector) as HTMLElement | null)?.getBoundingClientRect()
      if (trayBox && trayBox.width > 20 && trayBox.height > 20 && trayBox.left - hostRect.left < width) {
        trayLeft = Math.min(trayLeft, trayBox.left - hostRect.left)
      }
    }
  }
  const toNdcX = (px: number) => (px / width) * 2 - 1
  const toNdcY = (px: number) => 1 - (px / height) * 2
  anchors.cardsX = clamp(toNdcX((cardsLeft + cardsRight) / 2), -0.4, 0.4)
  anchors.cardsY = clamp(toNdcY(cardsMidY), -0.92, -0.45)
  anchors.cardsHalfW = clamp((cardsRight - cardsLeft) / width, 0.08, 0.3)
  anchors.cardsTopY = clamp(cardsTopPx === null ? anchors.cardsY + 0.2 : toNdcY(cardsTopPx), anchors.cardsY + 0.05, -0.2)
  // Dealing: wrists just outside the pot readout / bet label and the hole cards, a hand's width clear.
  // Pixel clearances were tuned for a ~850 px tall view: the drawn hand grows with the view's height.
  const handPx = clamp(height / 850, 0.6, 1.6)
  const dealClear = 58 * (HAND_SCALE / 0.66) * handPx
  const clearLeftPx = Math.min(cardsLeft, avoidLeft) - dealClear
  const clearRightPx = Math.max(cardsRight, avoidRight) + dealClear
  const dealRight = getDealRightX(toNdcX(clearRightPx), anchors, trayLeft < width ? toNdcX(trayLeft) : null)
  const dealLeft = clamp(toNdcX(clearLeftPx), -0.52, -0.22)
  hands.layoutTarget.dealRightX = dealRight
  hands.layoutTarget.dealLeftX = dealLeft
  const clearance = 130 * handPx
  // Left hand just left of the cards; right hand just right of them, tucked toward the tray when it
  // is close but never under the cards (a hand half under the card row is a ghost, one half under the
  // tray's glass is still seen).
  // Both hands lie beside the hole cards with a clear gap (every person's thumb is a different length): no finger is ever through a card.
  hands.layoutTarget.restLeftX = clamp(toNdcX((cardsLeft + cardsRight) / 2 - CARDS_ON_RAIL.restLeftPx * handPx), -0.6, -0.08)
  hands.layoutTarget.trayLeftX = trayLeft < width ? toNdcX(trayLeft) : 1.2
  anchors.aspect = width / Math.max(1, height)
  // The right hand rests just left of the chip stack, its fingertips by the stack's near corner
  // (straight under it, the chips stood on the back of the hand).
  hands.layoutTarget.restRightX = clamp(toNdcX(clamp(trayLeft - REST_RIGHT_FROM_TRAY_PX * handPx, cardsRight + 98 * handPx, cardsRight + clearance)), 0.12, 0.6)
}

/** How far left of the action tray the right hand rests (px at an 850 px tall view). */
export const REST_RIGHT_FROM_TRAY_PX = 100

function projectToNdc(point: THREE.Vector3, camera: THREE.Camera, out: { x: number; y: number }) {
  scratchPoint.copy(point).project(camera)
  // A point behind the lens projects to nonsense: keep it on screen.
  out.x = clamp(scratchPoint.x, -1, 1)
  out.y = clamp(scratchPoint.y, -1, 1)
}

const ndc = { x: 0, y: 0 }
const scratchPile = new THREE.Vector3()
const rakeFrom = new THREE.Vector3()
const pileStart = new THREE.Vector3()
const pileOffset = new THREE.Vector3()

/** Where the middle of a wager's chips sits relative to its origin (world, metres), the columns' yaw applied. */
export function getPileOffset(wager: HeroWagerLike, out: THREE.Vector3): THREE.Vector3 {
  const bases = wager.chipBasePositions
  const count = Math.min(wager.layoutCount ?? 0, bases?.length ?? 0)
  if (!bases || count <= 0) return out.set(0, 0, 0)
  const from = Math.min(count - 1, wager.newFrom ?? 0)
  let cx = 0
  let cz = 0
  let low = Number.POSITIVE_INFINITY
  for (let index = from; index < count; index += 1) {
    cx += bases[index]!.x
    cz += bases[index]!.z
    low = Math.min(low, bases[index]!.y ?? 0)
  }
  cx /= count - from
  cz /= count - from
  const yaw = wager.yaw ?? 0
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  return out.set(cx * cos + cz * sin, Math.max(0, low - PILE_CHIP.height / 2), -cx * sin + cz * cos)
}

/** The room's chips (see DesktopPokerRoom3D CHIP_HEIGHT and the wager's columns): radius, height of a level (world m), levels before the next column. */
const PILE_CHIP = { radius: 0.13, height: 0.028, perColumn: WAGER_CHIPS_PER_COLUMN }
const pileSize = { halfW: 0, halfD: 0, height: 0 }
/** Half the width and depth of a wager's pile and how tall its columns stand (world m; one column before it is laid out). */
export function getPileSize(wager: HeroWagerLike, out: { halfW: number; halfD: number; height: number }) {
  const bases = wager.chipBasePositions
  const count = Math.min(wager.layoutCount ?? 0, bases?.length ?? 0)
  const from = Math.min(Math.max(0, count - 1), wager.newFrom ?? 0)
  let minX = 0
  let maxX = 0
  let minZ = 0
  let maxZ = 0
  let low = 0
  let high = 0
  for (let index = from; index < count; index += 1) {
    const base = bases![index]!
    const y = base.y ?? 0
    const first = index === from
    minX = first ? base.x : Math.min(minX, base.x)
    maxX = first ? base.x : Math.max(maxX, base.x)
    minZ = first ? base.z : Math.min(minZ, base.z)
    maxZ = first ? base.z : Math.max(maxZ, base.z)
    low = first ? y : Math.min(low, y)
    high = first ? y : Math.max(high, y)
  }
  out.halfW = (maxX - minX) / 2 + PILE_CHIP.radius
  out.halfD = (maxZ - minZ) / 2 + PILE_CHIP.radius
  // (Without each chip's height: columns filled one after another.)
  out.height = high > low ? high - low + PILE_CHIP.height : PILE_CHIP.height * (high > 0 ? 1 : Math.min(PILE_CHIP.perColumn, count - from || 4))
  return out
}

const CHECK_STYLES = ['single', 'double', 'knuckle'] as const
const FOLD_STYLES_HERO = ['slide', 'snap', 'toss'] as const
/**
 * The press picks how this one is done: a style that is not the last one of its kind, and a pace from
 * how long the hero sat on it and how big it is. The room's sounds follow it (getHeroActionStyle).
 */
function pickHeroStyles(hands: FirstPersonHands, cue: ThreeActionCue, time: number, intensity: number) {
  const style = hands.style
  const roll = motionRandom(hands.actionClock.seq * 3.7 + time)
  const next = <T extends string>(all: readonly T[], last: T): T => all[(all.indexOf(last) + 1 + (roll < 0.5 ? 0 : 1)) % all.length]!
  if (cue === 'check') style.check = next(CHECK_STYLES, style.check)
  else if (cue === 'fold') style.fold = next(FOLD_STYLES_HERO, style.fold)
  else style.finish = (style.finish + 1 + (roll < 0.5 ? 0 : 1)) % 3
  style.pace = getHeroPace(hands.turnSince >= 0 ? time - hands.turnSince : 3, cue === 'check' || cue === 'fold' ? 0.3 : intensity)
}

/** How the hero's own hand is doing its latest pressed check or fold (null: not pressed here): for the sounds, which land with it. */
export function getHeroActionStyle(hands: FirstPersonHands, cue: ThreeActionCue): FirstPersonHands['style'] | null {
  const clock = hands.actionClock
  return clock.state !== HeroClockState.None && clock.cue === cue ? hands.style : null
}

/** Seconds a wager's chips wait for the hero's hand, which has the hole cards to lay down first. */
export function getHeroReachDelay(hands: FirstPersonHands): number {
  const spec = PEEK_STYLE_SPECS[hands.peek.style]
  return spec.side === 1 ? clamp(hands.peek.t * spec.timing.down * PEEK_DROP_RUSH - 0.22, 0, 0.45) : 0
}
/** A look cut short by an action is put down quicker than one that is simply over. */
const PEEK_DROP_RUSH = 0.72

/** Whether a wager is picked up off the stack (one column's worth, one hand) rather than pushed. */
export function isWagerCarried(cue: ThreeActionCue, share: number | undefined, chips: number): boolean {
  return cue !== 'all_in' && getWagerBothHands(cue, share) < 0.5 && chips <= WAGER_CHIPS_PER_COLUMN
}

/** The chips a wager moves, as the hero sees them this frame (see HeroHandsAnchors.pileOn, pileUp). */
function trackPile(hands: FirstPersonHands, wager: HeroWagerLike | undefined, camera: THREE.PerspectiveCamera, input: HeroHandsInput, profile: HeroHandsInput['profile'], pending: boolean) {
  const { anchors } = hands
  anchors.pileOn = false
  if (!wager) return
  const wagering = input.cue === 'call' || input.cue === 'bet' || input.cue === 'raise' || input.cue === 'all_in'
  const out = !pending && Boolean(wager.handPushed)
  // Before the table has answered, the hand already heads for the right place: the top of the near pile, or the stack's foot.
  // (Nine big blinds is the most one column shows: see getWagerChipCount.)
  const carried = out ? (wager.lift ?? 0) > 0 : Boolean(wager.take) && isWagerCarried(input.cue, input.wagerShare, profile.wagerIntensity < 0.93 ? 1 : 99)
  const lift = out ? wager.lift ?? 0 : carried ? Math.max(0, wager.take!.y - wager.start.y - 2 * PILE_CHIP.height) : 0
  getPileOffset(wager, pileOffset)
  pileStart.copy(carried && !out ? wager.take! : wager.start).setY(wager.start.y + lift).add(pileOffset)
  projectToNdc(pileStart, camera, ndc)
  anchors.stackX = ndc.x
  anchors.stackY = ndc.y
  projectToNdc(scratchPile.copy(wager.target).add(pileOffset), camera, ndc)
  anchors.betX = ndc.x
  anchors.betY = ndc.y
  // How big the pile looks where it starts, and how much further off the spot is (see HeroHandsAnchors.pileUp).
  getPileSize(wager, pileSize)
  if (carried && !out) pileSize.height = 2 * PILE_CHIP.height
  const away = Math.max(0.5, pileStart.distanceTo(camera.position))
  projectToNdc(scratchPile.copy(pileStart).setY(pileStart.y + pileSize.height * 0.8), camera, ndc)
  anchors.pileUp = clamp(ndc.y - anchors.stackY, 0.01, 0.2)
  const metre = 1 / (away * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
  anchors.pileHalfW = clamp((pileSize.halfW * metre) / camera.aspect, 0.02, 0.2)
  // (Seen from above at a slant: the near edge is about half as far down the screen as it is deep.)
  anchors.pileNear = clamp(pileSize.halfD * metre * 0.55, 0.01, 0.15)
  anchors.betScale = scratchPile.copy(wager.target).add(pileOffset).distanceTo(camera.position) / away
  if (!wagering) return
  const push = getPilePush(input.elapsedMs / 1000, getWagerTravelSeconds(profile)) * (input.pileless ? 0.22 : 1)
  scratchPile.copy(wager.target).add(pileOffset).sub(pileStart).multiplyScalar(push).add(pileStart)
  scratchPile.y = wager.start.y + pileOffset.y + getHeroPileHeight(push, lift)
  anchors.pileFar = scratchPile.distanceTo(camera.position) / away
  projectToNdc(scratchPile, camera, ndc)
  anchors.pileX = ndc.x
  anchors.pileY = ndc.y
  anchors.pileCarried = carried
  anchors.pileOn = true
}

/** A won pot: where it lies, how wide it is, and the foot of the stack the hands draw it to. */
function trackRake(anchors: HeroHandsAnchors, pot: HeroHandsSceneLike['pot'], wager: HeroWagerLike | undefined, camera: THREE.PerspectiveCamera) {
  if (!pot) return
  const raked = pot.payoutRaked.indexOf(true)
  const home = (raked >= 0 ? pot.payoutTargets[raked] : undefined) ?? wager?.start
  if (!home) return
  pot.group.getWorldPosition(rakeFrom)
  projectToNdc(rakeFrom, camera, ndc)
  anchors.rakeMeetX = ndc.x
  anchors.rakeMeetY = ndc.y
  const away = Math.max(0.5, rakeFrom.distanceTo(camera.position))
  const metre = 1 / (away * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect)
  anchors.rakeHalfW = clamp((pot.rakeHalfW ?? 0.5) * metre, 0.03, 0.3)
  anchors.rakeHeapHalfW = Math.min(anchors.rakeHalfW, (RAKE_HEAP_RADIUS + 0.1) * metre)
  anchors.rakeScale = away / Math.max(0.5, home.distanceTo(camera.position))
  projectToNdc(scratchPile.copy(rakeFrom).setY(rakeFrom.y + (pot.rakeTop ?? 0.08)).setZ(rakeFrom.z - RAKE_HEAP_RADIUS * 0.6), camera, ndc)
  anchors.rakeUp = clamp(ndc.y - anchors.rakeMeetY, 0.01, 0.12)
  projectToNdc(wager?.take ?? home, camera, ndc)
  anchors.topX = ndc.x
  anchors.topY = ndc.y
  projectToNdc(home, camera, ndc)
  anchors.rakeHomeX = ndc.x
  anchors.rakeHomeY = ndc.y
}
/** The heap a won pot is swept into: how far its chips' centres are from its middle (world m). */
export const RAKE_HEAP_RADIUS = 0.2

/** A wager the table made without a press here (another tab, a reconnect): the street's bet over what the hero had. */
export function getStreetShare(stack: number, bet: number): number {
  return stack + bet > 0 ? Math.max(0, Math.min(1, bet / (stack + bet))) : 0
}

const flickScan = { latest: -1, time: 0 }
/** Module-level so the per-frame scan allocates no closure. */
function scanFlick(flick: { fromHero: boolean; startedAt: number }) {
  if (flick.fromHero) flickScan.latest = flickScan.time - flick.startedAt
}

function wobbleHand(hand: HandPose, t: number, wobble: number) {
  hand.x += Math.sin(t * 2.3 + hand.x * 5) * 0.03 * wobble
  hand.y += Math.sin(t * 3.1 + 1.3) * 0.02 * wobble
  hand.roll += Math.sin(t * 1.9) * 0.1 * wobble
}

/**
 * Per-frame update, after the camera's final matrices (it projects the stack
 * and the betting spot through the camera). Cheap when there is no hero.
 */
export function updateHeroHands(scene: HeroHandsSceneLike, frame: HeroHandsFrame) {
  scene.pranks.heroHandsPunch = false
  const hands = scene.firstPersonHands
  const heroSeat = frame.hero ? scene.seats.get(frame.hero.id) : undefined
  const dt = Math.min(0.1, Math.max(0, frame.time - hands.lastTime))
  hands.lastTime = frame.time
  const active = Boolean(heroSeat && frame.hero && frame.firstPerson && !heroSeat.passedOut && !(DEV_HOOKS && hands.forceHide))
  if (!active || !heroSeat || !frame.hero) {
    hands.root.visible = false
    hands.wasHidden = true
    stopHeroShuffle(hands)
    hands.winnerSince = -1
    hands.hole.muckAt = -1
    setHoleFaces(hands, false)
    setDomCardsHidden(hands, hands.hole.host, false)
    return
  }
  hands.root.visible = true

  const { colors } = hands
  const key = `${frame.hero.avatarProfile.skinColor}|${frame.hero.avatarProfile.sleeveColor}`
  if (hands.colorKey !== key) {
    hands.colorKey = key
    // The same small lift the avatars' skin gets, so the hands match the body that is hidden (very dark tones are lifted to stay readable).
    handSkinColor(frame.hero.avatarProfile.skinColor, colors.skin)
    colors.sleeve.set(frame.hero.avatarProfile.sleeveColor)
  }

  const person = frame.hero.avatarProfile.realisticPerson ?? null
  if (person !== hands.realisticPerson) {
    requestRealisticHands(hands, person)
    hands.realisticRequestedAt = frame.time
  }
  // While the person's own arms load, show no hands rather than the drawn ones (they would pop).
  if (person && !hands.realisticReady && !hands.realisticFailed && frame.time - hands.realisticRequestedAt < 12) {
    hands.root.visible = false
    hands.wasHidden = true
    stopHeroShuffle(hands)
    hands.hole.muckAt = -1
    setHoleFaces(hands, false)
    setDomCardsHidden(hands, hands.hole.host, false)
    return
  }

  if (frame.time - hands.measureAt > 0.35 || hands.wasHidden) {
    hands.measureAt = frame.time
    measureLayout(hands, frame)
  }

  const { camera } = scene
  const anchors = hands.anchors
  // Ease the resting and dealing anchors toward the measured targets (a tray appearing moves them in one step).
  const dealEase = hands.wasHidden || frame.reducedMotion ? 1 : 1 - Math.exp(-dt * 7)
  const target = hands.layoutTarget
  anchors.dealRightX += (target.dealRightX - anchors.dealRightX) * dealEase
  anchors.dealLeftX += (target.dealLeftX - anchors.dealLeftX) * dealEase
  anchors.restRightX += (target.restRightX - anchors.restRightX) * dealEase
  anchors.restLeftX += (target.restLeftX - anchors.restLeftX) * dealEase
  anchors.trayLeftX += (target.trayLeftX - anchors.trayLeftX) * dealEase
  const wager = scene.wagers.get(frame.hero.id)
  const input = hands.input
  const forced = DEV_HOOKS ? hands.debugForce : null
  // The gesture's own clock: from the button press when there was one (see heroActionClock.ts).
  const clock = hands.actionClockOut
  if (forced) {
    resetHeroActionClock(hands.actionClock, readHeroActionIntent())
    clock.local = false
    clock.pending = false
    input.cue = forced.cue
    input.elapsedMs = forced.elapsedMs
    input.wagerShare = forced.wagerShare ?? (forced.cue === 'all_in' ? 1 : 0)
    input.peeking = false
    input.winnerSeconds = forced.winnerSeconds ?? -1
    input.winStyle = forced.winStyle ?? 0
    input.loseSeconds = forced.loseSeconds ?? -1
    input.loseStyle = forced.loseStyle ?? 0
    input.flickSeconds = forced.flickSeconds ?? -1
  } else {
    const intent = readHeroActionIntent()
    const playback = heroSeat.playback
    // (The press is stamped on performance.now(); the room's clock is the same one, offset.)
    const intentAt = frame.time - (performance.now() - intent.atMs) / 1000
    // A wager runs on its chips' own clock: they wait for a hand that still has the cards to put down.
    let startedAt = playback.startedAtMs / 1000
    if (wager?.handPushed && wager.startedAt !== undefined && Math.abs(wager.startedAt - WAGER_DEPART_SECONDS - startedAt) < 0.8) startedAt = Math.max(startedAt, wager.startedAt - WAGER_DEPART_SECONDS)
    const pressed = hands.actionClock.seq
    stepHeroActionClock(hands.actionClock, intent, intentAt, playback.key, playback.cue, startedAt, frame.time, clock)
    if (hands.actionClock.seq !== pressed) pickHeroStyles(hands, hands.actionClock.cue, frame.time, hands.actionClock.intensity)
    if (!frame.turn) hands.turnSince = -1
    else if (hands.turnSince < 0) hands.turnSince = frame.time
    input.cue = clock.cue
    input.elapsedMs = clock.elapsed * 1000
    // (Pressed but not answered: no chips are out yet, and none may be judged missing.)
    input.pileless = !clock.pending && isPileless(input.cue, clock.serverElapsed, frame.time, wager)
    // How much of the stack goes in (two hands for a big one): the press's own figure, else the table's.
    input.wagerShare = clock.local ? hands.actionClock.share : input.cue === 'all_in' ? 1 : getStreetShare(frame.hero.stack ?? 0, frame.hero.bet ?? 0)
    input.peeking = heroSeat.peeking
    if (heroSeat.winner) {
      if (hands.winnerSince < 0) {
        hands.winnerSince = frame.time
        hands.wins += 1
      }
      // (The hands move with the pot's chips: on the payout's own clock, and not before there is one.)
      const paidAt = scene.pot?.payoutStartedAt
      input.winnerSeconds = paidAt === undefined ? frame.time - hands.winnerSince
        : scene.pot!.payoutRaked.includes(true) && paidAt > hands.winnerSince - 0.25 ? frame.time - paidAt : -1
      input.winStyle = hands.wins % 3
    } else {
      hands.winnerSince = -1
      input.winnerSeconds = -1
    }
    input.flickSeconds = -1
    if (scene.pranks.flicks.size > 0) {
      flickScan.latest = -1
      flickScan.time = frame.time
      scene.pranks.flicks.forEach(scanFlick)
      input.flickSeconds = flickScan.latest
    }
  }
  // Dealing by hand: the timeline's wrist targets (hero seat space) projected onto the screen.
  input.deal = null
  const dealPose = heroSeat.dealPose
  // (An action taken mid-deal shares the hands: see evaluateHeroHands. The deal keeps its weight, so the cards
  // still leave drawn fingertips: the free left hand's, or the deck's spot when both hands are busy.)
  // A pressed gesture keeps the styles it started with (a fold's flick, a check's knock: the server's
  // key would pick others mid-gesture). A wager takes the table's once it is answered: its chips go out
  // on the table's style, and the hand rides them.
  const pressedWager = input.cue === 'call' || input.cue === 'bet' || input.cue === 'raise' || input.cue === 'all_in'
  const pressKey = clock.local && !(pressedWager && !clock.pending) ? `press:${hands.actionClock.seq}` : heroSeat.actionKey
  const profile: HeroHandsInput['profile'] = getPokerActionMotionProfile(input.cue, {
    actionKey: pressKey,
    playerId: heroSeat.playerId,
    wagerIntensity: clock.local && clock.pending ? hands.actionClock.intensity : heroSeat.wagerIntensity,
  })
  if (clock.local) {
    profile.checkStyle = hands.style.check
    profile.foldStyle = hands.style.fold
    profile.finish = hands.style.finish
    profile.pace = pressedWager && !clock.pending ? wager?.pace ?? 1 : hands.style.pace
  } else if (forced?.style) Object.assign(profile, forced.style)
  else if (pressedWager) profile.pace = wager?.pace ?? 1
  trackPile(hands, wager, camera, input, profile, clock.pending)
  trackRake(anchors, scene.pot, wager, camera)
  hands.deal.weight = 0
  if (!forced && !frame.reducedMotion && scene.dealer?.seatId === heroSeat.playerId && dealPose && dealPose.weight > 0) {
    const deal = hands.deal
    heroSeat.root.updateWorldMatrix(true, false)
    scratchPoint.set(dealPose.handR[0], dealPose.handR[1], dealPose.handR[2])
    heroSeat.root.localToWorld(scratchPoint).project(camera)
    deal.rightX = clamp(scratchPoint.x, -1, 1)
    deal.rightY = clamp(scratchPoint.y, -1, 1)
    scratchPoint.set(dealPose.handL[0], dealPose.handL[1], dealPose.handL[2])
    heroSeat.root.localToWorld(scratchPoint).project(camera)
    deal.leftX = clamp(scratchPoint.x, -1, 1)
    deal.leftY = clamp(scratchPoint.y, -1, 1)
    deal.weight = dealPose.weight
    deal.pinch = dealPose.pinch
    deal.cock = dealPose.cock
    deal.snap = dealPose.snap
    deal.holdLeft = dealPose.holdL
    input.deal = deal
    // (The room keeps the shuffle's spot on the deck: it is the one they are dealt from.)
    anchors.deckOn = hands.shuffle.spot.y > 0
    if (anchors.deckOn) {
      projectToNdc(scratchPile.copy(hands.shuffle.spot).setY(hands.shuffle.spot.y + 0.26 * hands.shuffle.size), camera, ndc)
      anchors.deckX = ndc.x
      anchors.deckY = ndc.y
    }
  }
  input.profile = profile
  input.time = frame.time
  input.drunkLevel = heroSeat.drunkLevel
  input.reducedMotion = frame.reducedMotion
  input.turn = (Boolean(frame.turn) || Boolean(forced?.turn)) && !forced?.offTurn

  // The hole cards: which they are, and what the DOM row that stands for them says (it knows
  // whether they are concealed, being looked at, folded, and how many have landed from the deal).
  const hole = hands.hole
  const host = frame.host ? (frame.host.closest('.table-scene') as HTMLElement | null) ?? frame.host : null
  if (host && (!hole.row || !hole.row.isConnected) && frame.time - hole.rowAt > 0.1) {
    hole.rowAt = frame.time
    hole.row = host.querySelector('.own-card-row') as HTMLElement | null
  }
  const row = host && hole.row && hole.row.isConnected ? hole.row : null
  // Dev: stand-in faces (`dev.cards`) to check hard cases (same-colour suits, a ten, a pair).
  const devCards = DEV_HOOKS ? (hands.dev?.cards as ReadonlyArray<CardFace> | undefined) : undefined
  const faces = (frame.cards && frame.cards.length >= 2 && devCards ? devCards : frame.cards) ?? NO_CARDS
  const holeKey = faces.length >= 2 ? `${faces[0]!.rank}${faces[0]!.suit}${faces[1]!.rank}${faces[1]!.suit}` : ''
  if (holeKey && holeKey !== hole.key) {
    hole.key = holeKey
    hole.foldedKey = ''
    hole.foldSeenAt = -1
    hole.muckAt = -1
    hole.muckKey = ''
    // New cards arrive face down: nothing is printed on them until the hero looks.
    setHoleFaces(hands, false)
    hole.faces = [faces[0]!, faces[1]!]
  }
  const gestureSeconds = getHeroGestureSeconds(input.cue, profile)
  const folding = input.cue === 'fold' && input.elapsedMs >= 0 && input.elapsedMs / 1000 < gestureSeconds
  if (forced && !folding) {
    hole.foldedKey = ''
    hole.muckAt = -1
    hole.muckKey = ''
  }
  const rowFolded = Boolean(row?.classList.contains('is-folded'))
  // Folded with the hand still running: the row's own cards slide away (they come back when it is over).
  const tucked = row?.parentElement?.dataset.tucked === 'true'
  if (!rowFolded) hole.foldSeenAt = -1
  else if (hole.foldSeenAt < 0) hole.foldSeenAt = frame.time
  // A fold shows first in the DOM: the cards stay a moment for the hand to take them.
  const foldedAway = hole.foldedKey === holeKey || (rowFolded && !folding && frame.time - hole.foldSeenAt > 0.3)
  const dealt = Boolean(holeKey) && (row !== null || !host)
  const hasCards = dealt && !foldedAway
  // THE PEEK RULE. The hero sees a rank or a suit only while they are really looking (the row's
  // own peek, the very state that tells the table "is looking"), or once the hand is over for
  // them (the row is no longer concealable: showdown, between hands, a tabled all-in). Anything
  // else (no row, a fold, a deal, a forced gesture) is face down, and the faces are not even
  // painted on the meshes then. Without a DOM row only the server's own word counts.
  const concealable = row ? row.classList.contains('is-concealed') : true
  const peekingNow = row ? concealable && row.classList.contains('is-peeking') : heroSeat.peeking
  // (Not while the hero is folding them: a fold that ends the hand, as every one does heads-up, un-conceals
  // the row at once, and the cards turned face up in front of him before they went into the muck.)
  const revealed = row !== null && !concealable && !rowFolded && !tucked && !folding
  const looking = hasCards && peekingNow
  input.peeking = looking
  // (While looking, the faces also wait for the thumb to have actually started lifting the strip: the
  // bend is last frame's. It only ever delays a face; with reduced motion the look snaps, so they are
  // there on the next frame.)
  setHoleFaces(hands, holeFacesShown(hasCards, looking, hands.peek.bend, revealed))
  let landed = 2
  const gate = row?.parentElement?.dataset.dealGate
  if (gate === 'pending') landed = row!.querySelectorAll('.own-card-slot.is-landed').length
  holeShow[0] = hasCards && landed > 0
  holeShow[1] = hasCards && landed > 1
  input.hasCards = hasCards && landed > 1
  // A played-out loss: someone else took the pot while the hero still held his cards (not after a fold).
  if (!forced) {
    let otherWon = false
    if (!heroSeat.winner) scene.seats.forEach(seat => { if (seat !== heroSeat && seat.winner) otherWon = true })
    if (otherWon && input.hasCards) {
      if (hands.loserSince < 0) {
        hands.loserSince = frame.time
        hands.losses += 1
      }
    } else if (!otherWon) hands.loserSince = -1
    input.loseSeconds = hands.loserSince >= 0 ? frame.time - hands.loserSince : -1
    input.loseStyle = hands.losses % 2
  }
  // A card landing in front of the hero: the left hand settles them (see `received`).
  const shownCount = hasCards ? (gate === 'pending' ? landed : 2) : 0
  if (shownCount > hands.hole.landedCount && gate === 'pending') hands.hole.landedAt = frame.time
  hands.hole.landedCount = shownCount
  input.received = forced?.received ?? (hands.hole.landedAt >= 0 && frame.time - hands.hole.landedAt < RECEIVE_SECONDS
    ? setReceived(frame.time - hands.hole.landedAt, shownCount)
    : null)
  input.cardsUp = revealed
  // (A cigarette in it, too: the cards are looked at with the right hand alone.)
  input.leftAway = scene.firstPersonDrink.root.visible || scene.pranks.firstPerson.root.visible || (hands.override.left?.weight ?? 0) > 0.05
  input.hitSeconds = forced?.hitSeconds ?? getHeroHitSeconds(scene, frame.time)
  input.flipOff = forced?.flipOff ? setFlipInput(forced.flipOff.seconds, forced.flipOff.x, forced.flipOff.y) : getHeroFlipOff(scene, heroSeat, frame.time, camera)
  // (Dev: `hands.dev.standInPunch = true` hands the punch back to the old stand-in fist, for before/after captures.)
  const ownPunch = !(DEV_HOOKS && hands.dev?.standInPunch)
  anchors.tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  input.punch = forced?.punch ? setPunchInput(forced.punch.seconds, forced.punch.x, forced.punch.y) : ownPunch ? getHeroPunch(scene, frame.time, camera) : null
  // (The hero's punch is this rig's own right arm; with reduced motion no punch is drawn at all.)
  scene.pranks.heroHandsPunch = !frame.reducedMotion && ownPunch
  if (!frame.reducedMotion && (input.deal || (input.cue !== 'ready' && input.elapsedMs < 3000))) trackPotLabel(hands, frame)
  // The peek style is the player's (lib/peekStyle.ts), read when no look is under way: it never
  // changes in the middle of one. A left-handed look waits for the left hand: with the drink in it, the
  // look is the right hand's thumb lift.
  if (hands.peek.t <= 0 && hands.peek.guardT <= 0 && hands.peek.guard <= 0) {
    const chosen = DEV_HOOKS && hands.dev?.peekStyle ? (hands.dev.peekStyle as PeekStyle3D) : readPeekStyle3D()
    hands.peek.style = PEEK_STYLE_SPECS[chosen]?.side === -1 && input.leftAway ? 'lift' : PEEK_STYLE_SPECS[chosen] ? chosen : 'lift'
  }
  const peekSpec = PEEK_STYLE_SPECS[hands.peek.style]
  input.gripHand = peekSpec.side
  input.idle = stepHeroIdle(hands, input, frame, Boolean(forced), gestureSeconds)
  evaluateHeroHands(input, hands.target)
  // (A style with no guard: the free hand stays where it rests.)
  if (!peekSpec.guard) (peekSpec.side === 1 ? hands.target.left : hands.target.right).hold = 0
  stepHeroShuffle(hands, input, frame, gestureSeconds)
  // (From the press on: a reach that has hardly left the rail is still a hand the game has. A quick answer
  // ends the turn right then, and a waiting cigarette used to take both hands off a bet in flight.)
  const acting = isHeroActing(input, gestureSeconds)
  hands.busy.right = acting || hands.shuffle.weight > 0 || isHandBusy(hands.target.right, 1, anchors) || hands.peek.t > 0 || hands.target.dealHand === 1
  hands.busy.left = acting || hands.shuffle.weight > 0 || isHandBusy(hands.target.left, -1, anchors) || hands.peek.guardT > 0 || hands.peek.guard > 0 || hands.target.dealHand === -1

  // Drunk hands wander a little.
  const wobble = frame.reducedMotion ? 0 : Math.min(1, heroSeat.drunkLevel / 8)
  if (wobble > 0) {
    wobbleHand(hands.target.right, frame.time, wobble)
    wobbleHand(hands.target.left, frame.time, wobble)
  }
  // The drink and the shot each bring their own hand: step the matching one aside.
  // (Both are held in the left hand, over the rail left of the hole cards; the right hand stays.)
  const drinking = scene.firstPersonDrink.root.visible || scene.pranks.firstPerson.root.visible
  hands.target.left.show = drinking ? 0 : 1
  hands.target.right.show = 1
  // The glass is in the left hand: cards it would have pitched leave the deck's spot instead, set on the
  // right (beside where the folding hand works), clear of the glass.
  if (drinking && hands.target.dealHand === -1) hands.target.dealHand = 0
  hands.deckAtRight = drinking

  // First frame after being hidden: start from the target so the hands do not swoop in from stale values.
  const snap = frame.reducedMotion || hands.wasHidden
  hands.wasHidden = false
  const shown = hands.shown
  followHandPose(shown.right, hands.target.right, dt, snap, hands.velocity.right)
  followHandPose(shown.left, hands.target.left, dt, snap, hands.velocity.left)
  // The punch's drive is faster than the spring carries: the drawn fist takes the pose straight.
  const direct = hands.target.punch.side === 1 ? clamp(hands.target.punch.direct, 0, 1) : 0
  if (direct > 0) {
    for (const channel of PUNCH_DIRECT) {
      shown.right[channel] += (hands.target.right[channel] - shown.right[channel]) * direct
      hands.velocity.right[channel] *= 1 - direct
    }
  }
  applyOverride(shown.right, hands.velocity.right, hands.override.right)
  applyOverride(shown.left, hands.velocity.left, hands.override.left)
  // The look runs on its own clock (see PEEK_TIMING): up while the hand is at the cards, down when it lets go.
  const peek = hands.peek
  const timing = peekSpec.timing
  const run = (value: number, on: boolean, quick = 1) => snap ? (on ? 1 : 0) : clamp(value + (on ? dt / timing.up : -dt / (timing.down * quick)), 0, 1)
  const gripTarget = peekSpec.side === 1 ? hands.target.right : hands.target.left
  const guardTarget = peekSpec.side === 1 ? hands.target.left : hands.target.right
  const drop = hands.actionClock.state !== HeroClockState.None && clock.elapsed < 1.5 ? PEEK_DROP_RUSH : 1
  peek.t = run(peek.t, gripTarget.hold > 0.5, drop)
  peek.guardT = run(peek.guardT, guardTarget.hold > 0.5 && !(drinking && peekSpec.side === 1))
  const part = (value: number, window: readonly number[]) => easeInOut01((value - window[0]!) / Math.max(1e-3, window[1]! - window[0]!))
  peek.reach = part(peek.t, timing.reach)
  peek.slide = part(peek.t, timing.slide)
  peek.bend = part(peek.t, timing.bend)
  // (The guard rides a spring on top of its clock: its share of the look is short, and the bare curve threw the hand home.)
  const stand = part(peek.guardT, timing.guard)
  if (snap) {
    peek.guard = stand
    peek.guardSpeed = 0
  } else {
    const omega = 2 / GUARD_SMOOTH
    const x = omega * dt
    const damp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
    const pull = (peek.guardSpeed + omega * (peek.guard - stand)) * dt
    peek.guardSpeed = (peek.guardSpeed - omega * pull) * damp
    peek.guard = clamp(stand + (peek.guard - stand + pull) * damp, 0, 1)
    if (stand === 0 && peek.guard < 0.002) peek.guard = 0
  }
  liftStrengthPill(hole.host, hands.peek.style === 'pickup' ? peek.bend : 0)
  const cardsTarget = hands.target.cards
  Object.assign(shown.cards, cardsTarget)
  const upTarget = revealed ? 1 : 0
  hole.up = snap ? upTarget : hole.up + (upTarget - hole.up) * (1 - Math.exp(-dt * 9))
  // (The next hand is on: the last one's cards are in the deck, whatever became of the gather.)
  if (hole.muckAt >= 0 && frame.hand !== hole.muckHand) hole.muckAt = -1
  // The row's cards stay unpainted while the room draws them, and while they are tucked away
  // after a fold (the row would slide them off face up).
  setDomCardsHidden(hands, host, holeShow[0] || holeShow[1] || cardsTarget.visible || (hole.muckAt >= 0 && frame.time - hole.muckAt < MUCK_SETTLED) || tucked || (folding && !forced))

  const lens = camera
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(lens.fov / 2))
  const aspect = lens.aspect
  // Keep the silhouette ink about a pixel and a half wide whatever the window size.
  const renderPx = frame.height * (typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 1.35))
  hands.hull.width.value = getHullWidth(1.5, renderPx, HAND_DEPTH_FOR_INK, tanHalf)
  setRailFrame(camera, anchors, tanHalf, aspect, peekSpec)
  applyHand(hands.right, shown.right, 1, tanHalf, aspect, true, peekSpec.side === 1 ? peek.reach : 0, hands.override.right, peek.style, smoothstep01(peek.slide))
  applyHand(hands.left, shown.left, -1, tanHalf, aspect, true, peekSpec.side === -1 ? peek.reach : 0, hands.override.left, peek.style, smoothstep01(peek.slide))
  shapeGuard(hands, frame.time)
  shapeShuffle(hands)
  mixJoints(hands, 1, dt, snap)
  mixJoints(hands, -1, dt, snap)
  seatOnRail(hands.right, shown.right, 1, Math.max(peekSpec.side === 1 ? peek.reach : peek.guard, hands.shuffle.weight))
  seatOnRail(hands.left, shown.left, -1, Math.max(peekSpec.side === 1 ? peek.guard : peek.reach, hands.shuffle.weight))
  applyTouch(hands, 1, tanHalf, aspect, dt, snap)
  applyTouch(hands, -1, tanHalf, aspect, dt, snap)
  applyGrip(hands, frame.time)
  applyGuard(hands, frame.time)
  applyShuffle(hands, camera, frame.time)
  applyFlip(hands, hands.target)
  applyPunch(hands, hands.target, tanHalf, aspect)
  aimArm(hands, 1, dt, snap)
  aimArm(hands, -1, dt, snap)
  // (Each hand's shadows fall on the level it is on: the rail, or the look's as it comes over to the cards.)
  const lookRight = peekSpec.side === 1 ? peek.slide : peek.guard
  const lookLeft = peekSpec.side === 1 ? peek.guard : peek.slide
  applyHandShadow(hands.shadows[0]!, hands.right, shown.right, lookRight)
  applyHandShadow(hands.shadows[1]!, hands.left, shown.left, lookLeft)
  applyHandCast(hands.casts[0]!, hands.right, shown.right, lookRight)
  applyHandCast(hands.casts[1]!, hands.left, shown.left, lookLeft)
  applyCards(hands, camera, tanHalf, aspect, holeShow, frame.time)
  // The fold has let go of them: from here they fly to the muck by themselves, and are gone
  // from the hand until the next deal.
  if (cardsTarget.released >= 0 && holeKey && hole.muckKey !== holeKey) {
    startMuck(hands, camera, frame.time, forced ? cardsTarget.released : Math.min(cardsTarget.released, 0.05), holeKey)
    hole.muckHand = frame.hand
    hole.foldedKey = holeKey
  } else if (tucked && holeKey && hole.muckKey !== holeKey && foldedAway && !folding && !frame.reducedMotion) {
    // Folded without a gesture to be seen (the page was loaded after it): they already lie there.
    startMuck(hands, camera, frame.time, MUCK_SETTLED, holeKey)
    hole.muckHand = frame.hand
    hole.foldedKey = holeKey
  } else if (forced && cardsTarget.released >= 0 && hole.muckAt >= 0) {
    // (Dev: a forced fold sits on a fixed clock, and so does its toss.)
    hole.muckAt = frame.time - cardsTarget.released
  }
}

/** Seconds between idle moves (from the end of one), and the calm there is first after anything else the hands did. */
export const HERO_IDLE_GAP = { min: 18, spread: 16, calm: 5 }
const idleInput: { kind: HeroIdle; seconds: number } = { kind: HeroIdle.Tap, seconds: 0 }

/**
 * Starts, runs and drops the hero's idle moves: only with the hands truly free (off turn, no action
 * under way, no look, no win or loss, no deal or shuffle, nothing held, no prank). A tap and
 * the cards squared up take turns. Returns the pose input (null: none this frame).
 */
function stepHeroIdle(hands: FirstPersonHands, input: HeroHandsInput, frame: HeroHandsFrame, forced: boolean, gestureSeconds: number) {
  const { idle } = hands
  const { time } = frame
  const acting = input.cue !== 'ready' && input.elapsedMs / 1000 < gestureSeconds + 0.6
  const free = !forced && !frame.reducedMotion && !input.turn && !input.peeking && hands.peek.t <= 0 && hands.peek.guardT <= 0 && hands.peek.guard <= 0
    && !acting && input.winnerSeconds < 0 && !((input.loseSeconds ?? -1) >= 0) && !input.deal && input.flickSeconds < 0
    && !input.punch && !input.flipOff && !((input.hitSeconds ?? -1) >= 0) && !input.received && !Number.isFinite(hands.shuffle.at)
    && !((hands.override.right?.weight ?? 0) > 0) && !((hands.override.left?.weight ?? 0) > 0) && !hands.actionClockOut.pending
  if (Number.isFinite(idle.at) && (!free || time - idle.at >= HERO_IDLE_SECONDS[idle.kind])) {
    idle.at = Number.NEGATIVE_INFINITY
    idle.next = time + HERO_IDLE_GAP.min + HERO_IDLE_GAP.spread * motionRandom(idle.count + 0.37)
  }
  // (Something is going on: a calm moment first.)
  if (!free) idle.next = Math.max(idle.next, time + HERO_IDLE_GAP.calm)
  else if (!Number.isFinite(idle.at) && time >= idle.next) {
    idle.count += 1
    let kind: HeroIdle = idle.kind === HeroIdle.Tap && input.hasCards !== false && !input.leftAway ? HeroIdle.Square : HeroIdle.Tap
    if (DEV_HOOKS && typeof hands.dev?.idleKind === 'number') kind = hands.dev.idleKind as HeroIdle
    idle.kind = kind
    idle.at = time
  }
  if (!Number.isFinite(idle.at)) return null
  idleInput.kind = idle.kind
  idleInput.seconds = time - idle.at
  return idleInput
}

/** 0..1, a fixed scramble of `n` (no Math.random: the trick's rhythm is the same on a replay). */
function motionRandom(n: number) {
  const x = Math.sin(n * 91.7 + 13.1) * 43758.5453
  return x - Math.floor(x)
}

/**
 * THE PEEK RULE, as one decision: the hole cards' faces are painted only while the hero really looks
 * and the near edge is actually lifted (`bend`, 0..1: a look whose hand has let go, for a punch or a
 * bet, puts the cards flat and face down again even with the look key still held), or once the hand
 * is over for the hero (`revealed`). No cards, no faces.
 */
export function holeFacesShown(hasCards: boolean, looking: boolean, bend: number, revealed: boolean): boolean {
  return hasCards && ((looking && bend > 0.001) || revealed)
}

/** Paints the hole cards' faces on their meshes, or takes them off (the back's art on both sides). */
function setHoleFaces(hands: FirstPersonHands, on: boolean) {
  const hole = hands.hole
  const show = on && hole.faces.length >= 2
  // Read sideways (the corner look, never once they are face up for good), the cards carry the sideways print.
  const print = show && hands.peek.style === 'corner' && hole.up < 0.001 ? 'side' : true
  if (hole.facesOn === show && hands.cards[0]?.holePrint === print) return
  hole.facesOn = show
  hands.cards.forEach((card, index) => {
    card.holePrint = print
    setCardFace(card, show ? hole.faces[index]! : null)
  })
}

const NO_CARDS: ReadonlyArray<CardFace> = []
const flipInput = { seconds: -1, x: 0, y: 0 }
const flipAim = new THREE.Vector3()

function setFlipInput(seconds: number, x: number, y: number) {
  flipInput.seconds = seconds
  flipInput.x = x
  flipInput.y = y
  return flipInput
}

const receivedScratch = { seconds: 0, count: 0 }
function setReceived(seconds: number, count: number) {
  receivedScratch.seconds = seconds
  receivedScratch.count = count
  return receivedScratch
}

/**
 * A wager whose chips never slide out from the hero's stack: a call that closes the street is swept
 * straight into the pot by the room, so there is no pile for the hand to push. Decided once the
 * reach is under way (a pile started with the gesture shows up within a frame or two of it).
 */
export function isPileless(cue: ThreeActionCue, seconds: number, time: number, wager: HeroWagerLike | undefined): boolean {
  if (cue !== 'call' && cue !== 'bet' && cue !== 'raise' && cue !== 'all_in') return false
  if (seconds < 0.12) return false
  const cueStart = time - seconds
  return !(wager?.handPushed && wager.startedAt !== undefined && Math.abs(wager.startedAt - cueStart) < 0.6)
}

/** Seconds since a punch thrown at the hero landed (the latest one), or -1: none lately. */
export function getHeroHitSeconds(scene: Pick<HeroHandsSceneLike, 'pranks'>, time: number): number {
  let best = -1
  scene.pranks.punches?.forEach(punch => {
    if (!punch.toHero || punch.fromHero) return
    const since = time - punch.startedAt - getPunchImpactAt(punch.walk?.seconds ?? 0)
    if (since >= 0 && since < HERO_FLINCH_SECONDS && (best < 0 || since < best)) best = since
  })
  return best
}

const punchInput = { seconds: 0, x: 0, y: 0 }
function setPunchInput(seconds: number, x: number, y: number) {
  punchInput.seconds = seconds
  punchInput.x = x
  punchInput.y = y
  return punchInput
}

/**
 * The hero's own punch under way (the latest one): how long ago it began and where the target's
 * face is on screen (their head bone, or a head's height over their seat while the body loads; a
 * target out of view is aimed at where they are, the pose keeps the fist on screen). Null: none.
 */
export function getHeroPunch(scene: HeroHandsSceneLike, time: number, camera: THREE.PerspectiveCamera) {
  let latest: { startedAt: number; targetId?: string } | null = null
  scene.pranks.punches?.forEach(punch => {
    if (!punch.fromHero || punch.toHero) return
    const seconds = time - punch.startedAt
    if (!(seconds >= 0) || seconds >= HERO_PUNCH_SECONDS) return
    if (!latest || punch.startedAt > latest.startedAt) latest = punch
  })
  const punch = latest as { startedAt: number; targetId?: string } | null
  if (!punch) return null
  const target = punch.targetId ? scene.seats.get(punch.targetId) : undefined
  const head = target?.avatar?.bones.get('Head')
  if (head) {
    // (About the eye line: the pose lands the fist just under it.)
    head.getWorldPosition(flipAim)
    flipAim.y += 0.09
  } else if (target) {
    target.root.getWorldPosition(flipAim)
    flipAim.y += 1.38
  } else return setPunchInput(time - punch.startedAt, 0, 0.14)
  flipAim.project(camera)
  if (!Number.isFinite(flipAim.x + flipAim.y) || flipAim.z > 1) return setPunchInput(time - punch.startedAt, 0, 0.14)
  return setPunchInput(time - punch.startedAt, clamp(flipAim.x, -1, 1), clamp(flipAim.y, -1, 1))
}

/**
 * The hero's own flip-off (the room sets `flipOff` on the hero's seat when the hero sends one, the
 * same as on anyone's): how long ago it began and where the target's face is on screen (their head
 * bone, or a head's height over their seat while the body loads). Null when there is none.
 */
function getHeroFlipOff(scene: HeroHandsSceneLike, heroSeat: HeroHandsSeatLike, time: number, camera: THREE.PerspectiveCamera) {
  const gesture = heroSeat.flipOff
  if (!gesture) return null
  const seconds = time - gesture.startedAt
  if (!(seconds >= 0) || seconds >= HERO_FLIP_OFF_SECONDS) return null
  const target = scene.seats.get(gesture.targetId)
  const head = target?.avatar?.bones.get('Head')
  if (head) {
    head.getWorldPosition(flipAim)
    flipAim.y += 0.1
  } else if (target) {
    target.root.getWorldPosition(flipAim)
    flipAim.y += 1.35
  } else return null
  flipAim.project(camera)
  if (!Number.isFinite(flipAim.x + flipAim.y) || flipAim.z > 1) return null
  return setFlipInput(seconds, clamp(flipAim.x, -1, 1), clamp(flipAim.y, -1, 1))
}
const holeShow: [boolean, boolean] = [false, false]

/** Another module's hold on one hand (see FirstPersonHands.override). Pose fields as in HandPose: x, y NDC, depth metres, angles rad. */
export interface HandOverride {
  /** 0..1 (the caller eases it). */
  weight: number
  pose: Partial<HandPose>
  /** A held prop's own finger shape (a realistic hand only). */
  shape?: 'smoke' | 'lighter'
  /** Where its elbow is held (the lens's space, m) instead of out by the ribs: an arm reaching across keeps it tucked in. */
  elbow?: readonly [number, number, number]
}

/** Eases the drawn pose toward an override's fields by its weight (and calms the spring, so letting go glides home). */
function applyOverride(shown: HandPose, velocity: HandVelocity, override: HandOverride | null) {
  const weight = override ? clamp(override.weight, 0, 1) : 0
  if (!override || weight <= 0) return
  // (It is not on the chips or the cards either, whatever the game's own gesture is reaching for.)
  shown.touch *= 1 - weight
  for (const key of Object.keys(override.pose) as Array<keyof HandPose>) {
    const value = override.pose[key]
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    shown[key] += (value - shown[key]) * weight
    if (key in velocity) (velocity as unknown as Record<string, number>)[key]! *= 1 - weight
  }
}

/** An action of the player's is being played by the hands, from its first frame to the end of the way home. */
export function isHeroActing(input: Pick<HeroHandsInput, 'cue' | 'elapsedMs'>, gestureSeconds: number) {
  return input.cue !== 'ready' && input.elapsedMs >= 0 && input.elapsedMs / 1000 < gestureSeconds
}

/** The game has this hand doing something (any move off its rest, a look, a gesture), so a prop should wait or be put down. */
function isHandBusy(pose: HandPose, side: 1 | -1, anchors: HeroHandsAnchors) {
  return pose.show < 0.9 || pose.hold > 0.05 || pose.punch > 0.01 || pose.flip > 0.01 || pose.bird > 0.01
    || Math.abs(pose.x - getRestX(side, anchors)) > 0.04 || Math.abs(pose.y - getRestY(side)) > 0.04
    || Math.abs(pose.depth - REST_DEPTH) > 0.05
}

/**
 * Whether each hand is busy with the game right now (from the pose this frame wants, before any
 * override): a look at the cards, dealing, a bet, call, fold, rake, punch, flip-off, flinch, the
 * win or loss reaction. Hidden hands are busy. Valid after updateHeroHands.
 */
export function getHeroHandsBusy(hands: FirstPersonHands): { right: boolean; left: boolean } {
  return hands.root.visible ? hands.busy : { right: true, left: true }
}

const siteLocal = new THREE.Vector3()
const siteOther = new THREE.Vector3()
const siteX = new THREE.Vector3()
const siteY = new THREE.Vector3()
const siteZ = new THREE.Vector3()

const rigOf = (hands: FirstPersonHands, side: 1 | -1) => (hands.rigs ? (side === 1 ? hands.rigs.right : hands.rigs.left) : null)

/** A site's place in the hand mesh's own space as drawn this frame (its morph blend), or false. */
function getSiteLocal(mesh: THREE.Mesh, site: HandSite, out: THREE.Vector3, rig: HandRig | null): boolean {
  if (rig) {
    getRigSite(rig, site, out)
    return true
  }
  const sites = mesh.geometry.userData.handSites as Record<HandSite, Float32Array> | null | undefined
  const packed = sites?.[site]
  if (!packed) return false
  out.set(packed[0]!, packed[1]!, packed[2]!)
  const influences = mesh.morphTargetInfluences ?? []
  for (let m = 0; m < influences.length && 5 + m * 3 < packed.length; m += 1) {
    const w = influences[m]!
    if (w) out.set(out.x + w * packed[3 + m * 3]!, out.y + w * packed[4 + m * 3]!, out.z + w * packed[5 + m * 3]!)
  }
  return true
}

/**
 * Where a point on a hero hand is in the world as drawn this frame (morphs included): the palm,
 * the index or middle finger's middle joint, the gap between those two, the index tip, the thumb
 * tip. False when that hand is hidden or is not a realistic hand. Call after updateHeroHands.
 */
export function getHeroHandSite(hands: FirstPersonHands, side: 1 | -1, site: HandSite, out: THREE.Vector3): boolean {
  const mesh = side === 1 ? hands.right : hands.left
  if (!hands.root.visible || !mesh.visible || !getSiteLocal(mesh, site, out, rigOf(hands, side))) return false
  mesh.updateWorldMatrix(true, false)
  out.applyMatrix4(mesh.matrixWorld)
  return Number.isFinite(out.x + out.y + out.z)
}

/**
 * The same, as a world matrix (unit scale, right-handed, never mirrored): at the site, its axes the
 * hand's own (Z back along the fingers toward the wrist, Y out of the back of the hand), except
 * 'between', whose Z runs across the fingers from the index to the middle finger (the way a
 * cigarette held there lies) and Y out of the back of the hand.
 */
export function getHeroHandSiteFrame(hands: FirstPersonHands, side: 1 | -1, site: HandSite, out: THREE.Matrix4): boolean {
  const mesh = side === 1 ? hands.right : hands.left
  if (!getHeroHandSite(hands, side, site, siteLocal)) return false
  const e = mesh.matrixWorld.elements
  siteY.set(e[4]!, e[5]!, e[6]!).normalize()
  if (site === 'between' && getSiteLocal(mesh, 'indexMid', siteZ, rigOf(hands, side)) && getSiteLocal(mesh, 'middleMid', siteOther, rigOf(hands, side))) {
    siteZ.applyMatrix4(mesh.matrixWorld)
    siteOther.applyMatrix4(mesh.matrixWorld)
    siteZ.subVectors(siteOther, siteZ).normalize()
  } else siteZ.set(e[8]!, e[9]!, e[10]!).normalize()
  siteY.addScaledVector(siteZ, -siteY.dot(siteZ)).normalize()
  siteX.crossVectors(siteY, siteZ)
  out.makeBasis(siteX, siteY, siteZ).setPosition(siteLocal)
  return true
}

/** Wrist to fingertip along the drawn hand (metres, at HAND_SCALE). */
const HAND_REACH = 0.12 * (HAND_SCALE / 0.66)

/**
 * Where the drawn right-hand fingertips are in the world while the hero deals by
 * hand, so a card leaves the fingers the player sees (the hands ride on the
 * camera, away from the table point the gesture works). False when the hero is
 * not dealing or the hands are hidden.
 */
export function getHeroDealTipWorld(hands: FirstPersonHands, camera: THREE.PerspectiveCamera, out: THREE.Vector3): boolean {
  if (!hands.root.visible || hands.deal.weight <= 0.001) return false
  // The right hand, or the left when the right is busy with a fold or a check; neither when both are busy
  // (a big raise): the cards then leave the deck's spot, where the left hand holds it while dealing.
  const side = hands.target.dealHand
  const anchors = hands.anchors
  const pose = side === -1 ? hands.shown.left : hands.shown.right
  const deck = side === 0
  const deckX = hands.deckAtRight ? anchors.dealRightX : anchors.dealLeftX
  const deckY = hands.deckAtRight ? anchors.dealRightY : anchors.dealLeftY
  const depth = Math.max(MIN_FORWARD, deck ? HAND_DEPTH : pose.depth)
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
  const pitch = deck ? REST_PITCH : pose.pitch
  out.set(
    (deck ? deckX : pose.x) * depth * tanHalf * camera.aspect,
    (deck ? deckY : pose.y) * depth * tanHalf + HAND_REACH * Math.sin(pitch),
    -depth - HAND_REACH * Math.cos(pitch)
  )
  camera.updateMatrixWorld()
  camera.localToWorld(out)
  return Number.isFinite(out.x + out.y + out.z)
}

export function disposeFirstPersonHands(hands: FirstPersonHands | null) {
  if (!hands) return
  hands.disposed = true
  hands.shuffle.deck.dispose()
  setDomCardsHidden(hands, hands.hole.host, false)
  setActiveRealisticHand(null)
  hands.cards.forEach(card => disposeCardMesh(card))
  hands.bendable.forEach(card => card.geometries.forEach(geometry => geometry.dispose()))
  hands.geometry.dispose()
  hands.material.dispose()
  hands.hull.material.dispose()
  hands.shadows[0]?.geometry.dispose()
  hands.shadowMaterial.alphaMap?.dispose()
  hands.shadowMaterial.dispose()
  ;(hands.shadows[1]?.material as THREE.Material | undefined)?.dispose()
  hands.castMaterial.dispose()
  ;(hands.casts[1]?.material as THREE.Material | undefined)?.dispose()
  ;(hands.cardsShadow.material as THREE.Material).dispose()
  hands.root.removeFromParent()
}
