'use client'

import { getActionPace, getBetLetGoAt, getBetTempo, sampleBetCarry, SHOVE_DEPART_SECONDS, SHOVE_TRAVEL_SECONDS, type BetCarryPlan } from './avatarBetCarry'
import { memo, useEffect, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import * as THREE from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {
  advanceActionPlaybackState,
  createActionPlaybackState,
  getActionPlaybackSnapshot,
  type ThreeActionPlaybackState,
} from './actionPlayback'
import {
  createAvatarAssetInstanceForSeat,
  disposeAvatarAssetInstance,
  type AvatarAssetInstance,
} from './avatarAssetLoader'
import {
  ACTION_ANIMATION_DURATION_MS,
  getOpponentTableActionPose,
  getPokerActionMotionProfile,
  getSeatedAvatarActionPose,
  type PokerActionMotionProfile,
} from './pokerActionPose'
import {
  createFallbackAvatarAccessories,
  shapeStandIn,
  createRiggedAvatarAccessories,
  disposeAvatarAccessorySet,
  getAvatarAppearanceKey,
  type AvatarAccessorySet,
} from './avatarCustomization'
import {
  ANIMATED_BONES,
  createAvatarAnimatorState,
  getRealWinHandsFreeAt,
  FLIP_OFF_SECONDS,
  CHIP_TRICK_HOLD_AT,
  CHIP_TRICK_LIFT,
  CHIP_TRICK_SECONDS,
  getChipTrickCarry,
  getChipTrickLift,
  getFlipOffHand,
  setAvatarCalmMode,
  updateAvatarAnimator,
  type AvatarAnchors,
  type AvatarAnimatorState,
  type AvatarPose,
} from './avatarAnimator'
import { getArmChain, solveArmIK } from './avatarIK'
import { updateAvatarHands } from './avatarHands'
import { solveAvatarArms, type ArmSolveContext } from './avatarBodyArms'
import { blendHeldPose, followFingers, followHoldFingers, getHeldCentre, getHoleCardsPose, HOLD_FAN, HOLE_CARD_LENGTH, HOLE_CARD_NEAR_EDGE_INSET, HOLE_CARD_SPREAD, HOLE_CARD_STACK_GAP, HOLE_CARD_WIDTH, type CardHoldRequest, type HoleCardsLift, type HoleCardsPose } from './avatarCardHold'
import { measureCardFingers } from './avatarCardFingers'
import { updateHatSecondary } from './avatarBodySecondary'
import { clearBakedJewelryEnv, createAvatarBlingInSteps, disposeAvatarBling, getJewelryEnvMap, setBakedJewelryEnv, updateAvatarBling, type AvatarBling } from './avatarBling'
import { applyAvatarAccessoryFabrics, applyBlink, getBlinkAmount, stylizeAvatar, updateRealisticSuitSeat, type StylizedAvatar } from './avatarStyle'
import { disposeStickyNoteFx, syncStickyNoteFx, type StickyNoteFx } from './stickyNote'
import { isRealisticAvatarRig } from './avatarRigAdapter'
import { ROCKETBOX_AVATAR_MODELS } from './avatarModelCatalog'
import { createAvatarFace, disposeAvatarFace, updateAvatarFace, type AvatarFaceRig } from './avatarFace'
import { buildFaceInput, setFaceViewer, triggerFaceEmote } from './avatarFaceDirector'
import { createAvatarLookOffsets, createAvatarLookState, setAvatarLookCalm, stepAvatarLook, type AvatarLookOffsets, type AvatarLookState } from './avatarLook'
import {
  createDealerPose,
  DEAL_POSE_LEAD_FIRST_PERSON_SECONDS,
  DEAL_POSE_LEAD_SECONDS,
  createDealtCardSample,
  getDealFlightSeconds,
  getDealerPose,
  getHoleCardDelay,
  getHoleDealTiming,
  sampleDealtCard,
  BURN_DEAL_SECONDS,
  FLOP_SPREAD_BEATS,
  SHOWDOWN_FLIP_SECONDS,
  SHOWDOWN_FLIP_SLAP_AT,
  SHOWDOWN_FLIP_STAGGER_SECONDS,
  createShowdownFlipSample,
  sampleShowdownFlip,
  type DealerPose,
  type DealTiming,
} from './dealerDeal'
import {
  createBoardDeal,
  createHoleDeal,
  createShuffle,
  getDealerTipWorld,
  findBoardCardIndex,
  findBurnCardIndex,
  findDealingSeat,
  findHoleCardIndex,
  getDealerReleaseWorld,
  setHeroDealTipProvider,
  planDealerBoard,
  type DealerRuntime,
} from './dealerDealRuntime'
import type { TableChat } from './tableTalk'
import { getSeatTableChat } from './tableTalkSeats'
import { animateSconceFlames } from './roomLifeMotion'
import { createDrinkProp, disposeDrinkProp, DRINK_DURATION, type DrinkProp } from './drinkProps'
import {
  applySmokePose,
  createSeatSmokeRig,
  createSeatSmokeState,
  createSmokeTable,
  disposeSeatSmokeRig,
  disposeSmokeTable,
  isAtLips,
  isSmoking,
  SMOKE_ENABLED,
  stepSeatSmoke,
  stepSmokeSprings,
  updateSeatSmoke,
  updateSmokeTable,
  type SeatSmokeRig,
  type SeatSmokeState,
  type SmokeTable,
} from './avatarSmoke'
import {
  createFirstPersonSmoke,
  disposeFirstPersonSmoke,
  stepFirstPersonSmoke,
  updateFirstPersonSmoke,
  type FirstPersonSmoke,
} from './firstPersonSmoke'
import {
  createFirstPersonDrink,
  disposeFirstPersonDrink,
  updateFirstPersonDrink,
  type FirstPersonDrink,
} from './firstPersonDrink'
import {
  canHeroShuffle,
  createFirstPersonHands,
  disposeFirstPersonHands,
  getHeroDealTipWorld,
  updateHeroHands,
  startHeroShuffle,
  type FirstPersonHands,
  getHeroActionStyle,
  getHeroReachDelay,
  isWagerCarried,
  RAKE_HEAP_RADIUS,
} from './firstPersonHands'
import { HERO_SHUFFLE, HERO_SHUFFLE_MIN_SECONDS, HERO_SHUFFLE_SECONDS } from './firstPersonShuffle'
import { FOLD_RELEASE_AT as HERO_FOLD_RELEASE_AT, getHeroFoldTempo, getHeroPileHeight, getHeroPushStyle, getHeroRakeGather, getHeroRakePull, getPilePush, HERO_CHIP_TRICK_SECONDS, HERO_RAKE, WAGER_DEPART_SECONDS } from './firstPersonHandPose'
import { CHILL_BLOOM_SCALE, applySceneMode, type SceneMode } from './sceneMode'
import { createRoomTv } from './roomTv'
import { createRoomLeaderboardBoard } from './roomLeaderboardBoard'
import { applyTableTheme, disposeTableTheme, getThemeBloomScale, setThemeQuality, type ThemeState } from './themeApply'
import { applyFarDetail } from './drawBudget'
import { readStoredTableTheme } from './tableThemes'
import { useTableThemeId } from './useTableTheme'
import { ensureSafeCamera, getSafeViewportSize } from './cameraSafety'
import { getDeviceTier, getStartRung, gpuName, lowEndWorkOff } from './deviceTier'
import { BAKED_ROOM_MIN_TIER, createBakedRoom, loadBakedRoom, wantsBakedRoom, type BakedRoom } from './bakedRoom'
import { GpuFrameTimer } from './gpuFrameTimer'
import { QUALITY_LADDER, findRung, rungPixelRatio, type QualityView } from './qualityLadder'
import { applyLowTierPolish } from './lowTierPolish'
import { createFoldStyleTossSample, foldStyleIndex, getFoldPushDistance, FOLD_SPIN, FOLD_STYLES, getFoldStyleTiming, sampleFoldStyleToss } from './avatarFoldStyles'
import { AdaptiveFrameBudget } from './adaptiveFrameBudget'
import { isAvatarFileOf } from './avatarLod'
import {
  activateThreeFallback,
  createRenderFailureTracker,
  isWebGLUnavailableError,
  clearFlatTableOffer,
  clearLoadingOffer,
  offerFlatTable,
  type ThreeFallbackReason,
} from './threeFallback'
import {
  animateConfetti,
  animateLightCone,
  animateShockwave,
  burstConfetti,
  createConfetti,
  createLightCone,
  createShockwave,
  disposeConfetti,
  fadeOutConfetti,
  disposeLightCone,
  disposeShockwave,
  triggerShockwave,
  applyBulbSway,
  createBasementAir,
  disposeBasementAir,
  findBulbRig,
  setBasementAirAnchor,
  setThemeAirReplaced,
  updateBasementAir,
  type BulbRig,
  type Confetti,
  type LightCone,
  type Shockwave,
} from './sceneEffects'
import { BulbSway } from './roomLifeMotion'
import { createRoomDog, disposeRoomDog, exposeRoomDogDev, updateRoomDog } from './roomDog'
import { RoomLife, exposeRoomLifeDev } from './roomLife'
import {
  createCompanion,
  requestCompanionBody,
  followCompanionLook,
  setCompanionBodyLinker,
  disposeCompanion,
  getCompanionBubbleAnchor,
  getCompanionLine,
  getCompanionSlap,
  resolveCompanionDevState,
  updateCompanion,
  type CompanionRuntime,
} from './companion3D'
import { CAMERA_DIRECTION, CameraDirector, DESKTOP_CAMERA_FRAMING, easeWeight, getHandheldSway } from './cameraFraming'
import { PERSONAL_STACK_MAX_CHIPS, PersonalChipStack, StackSparkles, isClearLeaderStack } from './personalChipStack'
import {
  createPrankRuntime,
  disposePrankRuntime,
  getSeatPrankInput,
  queuePrank,
  queueSeatPop,
  updatePranks,
  type PrankRuntime,
  type SeatPrankInput,
} from './prankEffects'
import { popIconSvg } from './popIcons'
import type { PrankEvent } from '@/lib/pranks'
import { PUNCH_FOLLOW_END, PUNCH_STAND_END, PUNCH_TARGET_DAZED_END, PUNCH_TARGET_IMPACT_SECONDS, SHOT_DOWN_AT, SHOT_SHUDDER_END } from './prankTimeline'
import type { DrinkEvent } from '@/lib/drinks'
import { isConstrainedDevice } from '@/lib/roomAssets'
import { applySlapPose } from './avatarSlap'
import { readLadyLuckLook, setLadyLuckLook, subscribeLadyLuckLook } from '@/lib/ladyLuckLook'
import { applyHeroSlap } from './firstPersonSlap'
import { isSlapFree, type SlapCue } from './companionSlap'
import { applySeatMove, createSeatMoveFrame, getSeatMoveSeconds, sampleSeatMove, type SeatMove } from './seatArrival'
import {
  createTableDeck,
  feltSlide,
  GATHER_EARLIEST_SECONDS,
  GATHER_LEAD_SECONDS,
  GATHER_SECONDS,
  getNextDealer,
  holdNextCard,
  isDeckBusy,
  isGathered,
  leaveStrays,
  SHUFFLE_SECONDS,
  startGather,
  updateTableDeck,
  type TableDeck,
} from './tableDeck'
import { getShowdownMinimumDurationMs } from '@/lib/poker/showdown'
import { groupDigits } from '@/lib/formatChips'
import { claimTableSoundRoom, emitDrinkSound, emitFoldSound, emitHoleDealSound, emitSeatActionSound, emitShowdownFlipSound, emitSweepSound, emitTableSound, emitWagerSound, noteSeatBody } from '@/lib/audio/tableSoundBus'
import {
  animateBoardRuntime,
  BOARD_CLEAR_SECONDS,
  createBoardRuntime,
  isBoardMoving,
  createCardMesh,
  getTurnedCardLift,
  setCardBend,
  cullHiddenCardSide,
  createCardBatch,
  updateCardBatch,
  type CardBatch,
  DEAL_DECK_POINT,
  disposeCardMesh,
  applySuitColorMode,
  setCardFace,
  syncBoardRuntime,
  type BoardRuntime,
  type CardMesh,
  disposeCardTextures,
  getCardPlacementJitter,
} from './cardMeshes'
import {
  applyEnvironmentLighting,
  applyKeySway,
  applyRenderProfile,
  getRenderProfile,
  createPostFx,
  createStageLights,
  FOCUS_FAR_MARGIN,
  FOCUS_SEAT_POINTS,
  QualityChangeGate,
  KEY_SWAY_FOLLOW,
  setKeyShadowQuality,
  type PostFx,
  type RenderQuality,
  type StageLights,
} from './sceneLighting'
import { DeferredPmrem } from './deferredPmrem'
import { installMatrixWalk, updateVisibleMatrixWorld } from './matrixWalk'
import { markBackdrop, nearFirst } from './drawOrder'
import { collectTextures, CompileQueue, gpuCaughtUp, LinkGuard, primeSkinnedBounds, ProgramGate, startCompile, uploadTextures } from './shaderWarmup'
import { setPbrWorkerBaker, setReliefWorker } from './themeTextures'
import { bakePbrInWorker, bakeScenePixelsInWorker, prebakeBasementPbr, prebakeScenePixels, reliefToNormalInWorker } from './themeTextureWorkerClient'
import { beginDeferredTexturePaint, endDeferredTexturePaint, flushTexturePaints, pendingTexturePaints } from './texturePaintQueue'
import {
  disposeSceneTextures,
  drawSuit,
  setScenePixelBaker,
  CHIP_DENOMINATIONS,
  type SuitColorMode,
} from './sceneTextures'
import {
  createDecoCarpetTexture,
  createLoungeBackBar,
  createSconceShadeMaterial,
  createRoomDressing,
  createLoungeDecor,
  createLoungeWallTexture,
  createWainscotTexture,
} from './roomArt'
import {
  createStylizedChair,
  createStylizedTable,
  FELT_TOP_Y,
  getFeltEdgeToward,
  RAIL_PEAK_Y,
  RAIL_WIDTH,
  BOARD_CARD_DEPTH,
  BOARD_CARD_TILT,
  BOARD_CARD_WIDTH,
  BOARD_XS,
  BOARD_Z,
} from './tableArt'
import type {
  ThreeActionCue,
  ThreeCardView,
  ThreeChatMessage,
  ThreeEmoteReaction,
  ThreePlayerView,
  ThreeTableViewModel,
} from './tableViewModel'
import { getThreeVisibleCardSlots } from './tableViewModel'
import {
  createBeveledChipGeometry,
  createContactShadowMaterial,
  createDealerPuckGeometry,
  disposeChipTextures,
  getChipEdgeNormalTexture,
  getChipEdgeTexture,
  getChipFaceNormalTexture,
  getChipFaceRoughnessTexture,
  getChipFaceTexture,
  getContactShadowStrength,
  getDealerPuckBumpTexture,
  getDealerPuckFaceTexture,
} from './tableChipGeometry'
import {
  CHIP_STYLES,
  CHIP_SETTLE_SECONDS,
  createChipPose,
  getFeltHopLift,
  getPotPileLayout,
  getSegmentRectSpan,
  getSplitCut,
  getSplitPile,
  getTableWagerAnchor,
  getTableWagerStartPoint,
  getWagerChipCount,
  getWagerLabelLift,
  getWagerSplashLayout,
  hashMotionSeed,
  getClosingChips,
  interpolateWagerArc,
  MAX_WAGER_CHIPS,
  motionUnit,
  sampleChipNudge,
  sampleChipSlump,
  sampleChipToss,
  SPLIT_DIVIDE_SECONDS,
  getSplitPileOffsets,
  type ChipPose,
  type FeltRect,
  type PotPileChip,
  getPotShare,
  TABLE_POT_MAX_CHIPS,
  TABLE_POT_POSITION,
  TABLE_POT_RADIUS_X,
  TABLE_POT_RADIUS_Z,
  TABLE_SEAT_POSITIONS,
  TABLE_SEAT_SCALES,
  TABLE_WAGER_Y,
  type TableVisualSeat,
  TABLE_FELT_SEMI_AXIS_X,
  TABLE_FELT_SEMI_AXIS_Z,
} from './tableWagerLayout'
import { getAvatarHeadTurn } from './turnFocus'
import { createAvatarSocialInput, type AvatarSocialInput } from './avatarReactions'
import { createTableSocialFrame, fillSeatSocial, setSeatSocialStats, updateTableSocialFrame, type TableSocialFrame } from './avatarSocialFeed'
import { getSeatReactionInput, seatHasDevReaction, updateReactionFrame } from './avatarReactionFeed'
import { FunFx, type FunPoseInput } from './funFx'
import { EmojiGlyph } from '@/components/ui/EmojiGlyph'
import { StickyNoteChip } from '@/components/table/StickyNoteChip'
import { OddsPill } from '@/components/table/HandOdds'
import { estimateBetLabelBox, getBetLabelFontPx, getBetTagForCue, resolveBetLabelOverlaps, type BetLabelBox } from './tableBetMarkers'
import { SeatBetLabel } from './SeatBetLabel'
import { TickingAmount } from '@/components/table/CountUpAmount'
import { getSeatedLegStyle, hasSeatedLegRig, solveSeatedLegs, type SeatedLegContext } from './avatarLegs'
import { StaticBackdrop, staticBackdropWanted } from './staticBackdrop'
import { createRunItTwice3D, disposeRunItTwice3D, getRunItTwiceMainBoardCards, syncRunItTwice3D, updateRunItTwice3D, type RunItTwice3D } from './runItTwice3D'
import { applyRunoutPacing, createMomentRuntime, isShimmerCard, syncBoardShimmer, type MomentRuntime } from './bigMoments3D'
import type { BigMomentView } from '@/components/table/useBigMoments'
import { secondaryStats, setSecondaryMotionTier } from './secondarySpring'

type Vec3 = [number, number, number]
type WebGLStatus = 'loading' | 'ready' | 'error'

interface CardRevealSeatAction {
  playerId: string
  label: string
  ariaLabel: string
  status?: 'pending' | 'approved' | 'denied'
  disabled: boolean
}

interface DesktopPokerRoom3DProps {
  view: ThreeTableViewModel
  emoteReactions: ThreeEmoteReaction[]
  chatMessages: ThreeChatMessage[]
  selectedTargetId: string | null
  onSelectPlayer: (playerId: string) => void
  cardRevealActions: CardRevealSeatAction[]
  onRequestCardReveal: (playerId: string) => void
  /** Shots poured and chips flicked (server events, newest last). */
  prankEvents?: readonly PrankEvent[]
  /** Drink events: house-rule beers and free waters pop an icon over the seat. */
  drinkEvents?: readonly DrinkEvent[]
  /** Winning board cards to glow during the showdown highlight. */
  highlightedCards?: ReadonlyArray<{ rank: string; suit: ThreeCardView['suit'] }>
  /** The acting opponent's clock (0-100), drained on their nameplate. */
  actingTimerPercent?: number
  /** Settings: classic two-color deck or four-color suits (applies to every 3D card). */
  suitColorMode?: SuitColorMode
  /** 'chill' hides decoration and ambient effects; the table and play are unchanged. */
  sceneMode?: SceneMode
  /** The big beats of the hand (useBigMoments): runout pacing, room dim, rare-hand shimmer, payout stream. */
  moment?: BigMomentView | null
}

interface SeatRuntime {
  /** The hero won: `winner` follows as the pot sets off, so their hands meet the chips. */
  heroWon?: boolean
  playerId: string
  /** Potato tier: animation time owed to a seat that rested last frame (see isSeatIdle). */
  lazyDelta?: number
  root: THREE.Group
  /** A seat added mid-session stays hidden until the shaders it needs are linked (see ShaderLinks). */
  linkHold?: boolean
  body: THREE.Group
  fallbackAvatar: THREE.Group
  avatarMount: THREE.Group
  avatar: AvatarAssetInstance | null
  avatarMixer: THREE.AnimationMixer | null
  avatarIdleAction: THREE.AnimationAction | null
  avatarActiveAction: THREE.AnimationAction | null
  head: THREE.Group
  leftArm: THREE.Mesh
  rightArm: THREE.Mesh
  cards: THREE.Group
  cardMeshes: THREE.Object3D[]
  holeCards: CardMesh[]
  cardLocalZ: number
  animator: AvatarAnimatorState
  /** Server says this player is looking at their hole cards right now. */
  peeking: boolean
  chair: THREE.Group
  /** The player's own chip stack in front of them. */
  stack: ReturnType<typeof createChipSet>
  /** Lays out and animates the personal stack (short stack to chip tower). */
  stackFx: PersonalChipStack
  stackCount: number
  lastStackAmount: number
  /** How far the chair and body slide in toward the rail (seat-local Z). */
  seatShiftZ: number
  anchors: AvatarAnchors
  anchorsFromRig: boolean
  avatarStyle: StylizedAvatar | null
  face: AvatarFaceRig | null
  /** Sticky note text the server says is on this player's forehead ('' = none), and its 3D note. */
  stickyText: string
  sticky: StickyNoteFx | null
  drinkProp: DrinkProp | null
  /** Smoke break (avatarSmoke.ts): the seat's own clock, and its ashtray, pack, lighter and cigarette. */
  smoke: SeatSmokeState
  smokeRig: SeatSmokeRig | null
  drinkId: string
  isHero: boolean
  drinkStartedAt: number
  drunkLevel: number
  passedOut: boolean
  flipOff: { startedAt: number; targetId: string } | null
  skinBaseColor: THREE.Color | null
  loser: boolean
  lastPose: AvatarPose | null
  dealerButton: THREE.Mesh
  /** Where the button lies while this player has it (world). */
  dealerSpot: THREE.Vector3
  ring: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>
  /** The eye badge shown over the hole cards while this player really looks at them. */
  peekMarker: THREE.Sprite
  materials: THREE.MeshStandardMaterial[]
  foldMaterials: THREE.MeshStandardMaterial[]
  visualSeat: number
  baseY: number
  phase: number
  acting: boolean
  winner: boolean
  folded: boolean
  keepFoldedCardsVisible: boolean
  actionCue: ThreeActionCue
  actionKey: string
  playback: ThreeActionPlaybackState
  /** An opponent putting a blind in: when the hand sets off for the chips (scene s). It is a small call to the animator. */
  blind: { at: number; key: string } | null
  /** Walking in and sitting down, or getting up and leaving (seatArrival.ts). */
  move?: SeatMove
  /** On the way round to another place at the table. */
  shift?: { from: THREE.Vector3; to: THREE.Vector3; yawFrom: number; yawTo: number; stackFrom: THREE.Vector3; stackTo: THREE.Vector3; startedAt: number }
  hadCards: boolean
  /** Folded this hand: the cards lie in the muck, as thrown (muckPose, seat space). */
  mucked?: boolean
  muckPose?: { position: Vec3; rotation: Vec3; spread: number }
  dealStartedAt: number
  /** Hand number the current hole cards were dealt in (a new hand re-deals). */
  dealtHand?: number
  /** Per-card launch delays for the current deal (clockwise, one card a round). */
  dealDelays?: [number, number]
  /** Seconds each hole card spends in the air (longer for a card pitched across the table). */
  dealFlight?: number
  /** This seat's place in the dealing order, and how many seats are dealt in. */
  dealOrder?: number
  dealCount?: number
  /** Where each hole card left the dealer's hand (seat-local), once it has launched. */
  dealOrigins?: [Vec3 | null, Vec3 | null]
  /** The dealer's own pose scratch while they deal (allocated on first use). */
  dealPose?: DealerPose
  /** Showdown flip per card: when it started and which way it is heading. */
  flipAnim?: Array<{ from: number; to: number; startedAt: number }>
  avatarGeneration: number
  requestedAvatarKey: ThreePlayerView['avatarProfile']['modelKey']
  avatarLoadStatus: 'idle' | 'loading' | 'loaded' | 'failed'
  avatarRetryAt: number
  avatarFailureCount: number
  avatarBoneOffsets: Map<THREE.Bone, THREE.Euler>
  /** (Players round 3) Head follows the eyes (avatarLook.ts), allocated on first use. */
  look?: { state: AvatarLookState; offsets: AvatarLookOffsets }
  fallbackAccessories: AvatarAccessorySet
  riggedAccessories: AvatarAccessorySet | null
  bling: AvatarBling | null
  blingJawMesh?: THREE.Mesh | null
  blingJawIdx?: number
  blingUpperLipL?: number
  blingUpperLipR?: number
  blingLowerLipL?: number
  blingLowerLipR?: number
  appearanceKey: string
  avatarProfile: ThreePlayerView['avatarProfile']
  wagerIntensity: number
  /** Blackout bonk / dazed / hangover / trip pose inputs (set each frame by FunFx). */
  funPose?: FunPoseInput
  /** The lips, in the Head bone's local space (measured from the rig). */
  mouthInHead?: THREE.Vector3
  /** What this seat sees of the table's social moment (hero action, all-in, winner, own stack at risk): see avatarSocialFeed. */
  social: AvatarSocialInput
  /** Idle table talk: this seat's part in a conversation right now (null when not talking), plus its own storage. */
  chat?: TableChat | null
  chatSlot?: TableChat
  /** 0..1 yawn through the middle of the stretch idle. */
  yawn?: number
}

interface WagerRuntime {
  playerId: string
  group: THREE.Group
  chipMeshes: THREE.Mesh[]
  chipBasePositions: THREE.Vector3[]
  materials: THREE.MeshStandardMaterial[]
  visualSeat: number
  amount: number
  /** What the player had put into the whole hand at the last sync (a call that closes the street only shows here). */
  committed: number
  actionKey: string
  start: THREE.Vector3
  target: THREE.Vector3
  startedAt: number
  animating: boolean
  /** End-of-street sweep into the pot. */
  collectStartedAt: number
  /** The sweep has taken over from wherever the chips were (they set off from there, never from a snap to rest). */
  collectCaptured: boolean
  collectCount: number
  /**
   * Where each raked chip is going: its own place in the pot (a slot of the pile), or one of the two
   * below. It arrives lying exactly as the pile's chip there lies, so the pile simply has it from then on.
   */
  potSlots: Int16Array
  /** The raked chips are not part of the pot yet (they are on their way, or no frame has been drawn since). */
  undelivered: boolean
  motionProfile: PokerActionMotionProfile
  /** Faces the columns along the betting line (same yaw as the owner's seat). */
  yaw: number
  /** Chip count the columns are currently laid out for. */
  layoutCount: number
  /** The hero's own hands push this flight (first person): a low glide the hand follows, never a throw. */
  handPushed?: boolean
  /** An opponent's bet: the path it rides in their hand (avatarBetCarry.ts, seat space), or null for a slide. */
  carry?: BetCarryPlan | null
  /** An opponent's all-in is the very chips that stood in their stack: this many, counting any already out (0: a bet's usual pile). */
  shoveCount: number
  /** The hero's bet (see HeroWagerLike in firstPersonHands.ts). */
  take?: THREE.Vector3 | null
  lift?: number
  pace?: number
  newFrom?: number
  /** Flight plan of the bet in progress, WAGER_MOTION_STRIDE floats per chip: the pose it starts from, its delay, its kind. */
  motion: Float32Array
  /** Each chip's place (x, y, z) in the tidy stack that is pushed out, before it slumps to rest. */
  neat: Float32Array
  /** Scene time the bet in progress has completely settled. */
  motionEndsAt: number
  /** The rest layout is seeded per player, hand and street (it holds while a bet grows); each flight per action. */
  restKey: string
  flightSeed: number
  /** Shoved all-in: the pile rests slumped the way it was pushed. */
  slump: boolean
  /** Chips on the felt after the last sync (0 once they have been swept). */
  shownCount: number
  /** The sweep's straight line crosses the board between these fractions of its way (when collectHops). */
  collectHop: [number, number]
  collectHops: boolean
  collectSeed: number
}

/** Seconds after the last thing that set the table moving (an action, a street, a payout) that it counts as still. */
const TABLE_STILL_SECONDS = 2.4
/** A room that has not drawn after this long offers the 2D table (ms). */
const SLOW_LOAD_OFFER_MS = 20_000
/** 30 fps cap: draw when this long has passed since the last drawn frame (ms; under 33.3 so a 60Hz vsync is never missed). */
const FPS_CAP_INTERVAL_MS = 1000 / 30 - 4

/**
 * Something is visibly animating: the room does not change render quality under it.
 * (Cheap: a few numbers per frame, and only asked while a change is waiting.)
 */
function isTableBusy(runtime: SceneRuntime, time: number) {
  if (time - runtime.lastActivityAt < TABLE_STILL_SECONDS) return true
  if (runtime.dealer) return true
  if (time - runtime.pot.payoutStartedAt < getPotPayoutSeconds(runtime.pot) + 1) return true
  if (time - runtime.board.clearedAt < BOARD_CLEAR_SECONDS + 0.4) return true
  if (isBoardMoving(runtime.board, time)) return true
  if (isDeckBusy(runtime.deck, time)) return true
  for (const wager of runtime.wagers.values()) {
    if (time < wager.motionEndsAt + 0.2) return true
  }
  // (The hero's look at the hole cards, from the hand coming over to the cards lying flat again.)
  if (runtime.firstPersonHands.peek.t > 0) return true
  if (runtime.pranks.punches.size > 0) return true
  return false
}

interface PotRuntime {
  group: THREE.Group
  chipMeshes: THREE.Mesh[]
  chipBasePositions: THREE.Vector3[]
  materials: THREE.MeshStandardMaterial[]
  /** 1 for every chip of the pile that is lying there. */
  present: Uint8Array
  /** Places of the pile given out so far this hand (chips there, or on their way from a bet). */
  claimed: number
  /** Scene time chips last joined: the pile is jostled as they land (+inf: still). */
  jostledAt: number
  /** Winner ids the pot was last paid out to ('' when no payout is showing). */
  payoutKey: string
  payoutStartedAt: number
  payoutCount: number
  payoutTargets: THREE.Vector3[]
  /** Winner ids already paid, so a lingering winner flag never replays the payout. */
  paidKey: string
  /** Pot total being shipped (drives the counting-down pot readout). */
  payoutAmount: number
  /** Last pot total seen before the payout began. */
  lastPotAmount: number
  /** Per chip: where it lands on its winner's stack (world), and when after the payout set off. */
  payoutLand: Float32Array
  payoutLandAt: Float32Array
  /** Per payout target: where its straight line crosses the board (in, out); in > out when it does not. */
  payoutHops: number[]
  payoutSeed: number
  /** Per payout target: the hero's own hands rake these chips in (they move with the hands, see HERO_RAKE). */
  payoutRaked: boolean[]
  /** The heap his hands sweep the pot into (bottom first), and half the pot's width before that (m). */
  rakeHeap?: PotPileChip[]
  rakeHalfW?: number
  rakeTop?: number
  /** A split pot is cut into one pile per winner first: when the cut started (-inf: not divided). */
  divideStartedAt: number
  /** Per payout target: its pile's offset from the mound's middle (pot space x, z). */
  dividePiles: number[]
  /** The cut piles' own heap (one pile's chips, bottom first; each pile is this heap, moved). */
  divideLayout: PotPileChip[]
  /** This payout's launch window and each chip's slide (a big pot streams over longer: bigMoments). */
  payoutStagger: number
  payoutFlight: number
}

interface SceneRuntime {
  /** The phase of the last view the room was given (a hand that ends on this very sync is a fold win). */
  syncedPhase: ThreeTableViewModel['phase'] | null
  /** The call that ended the hand, when its caller won it (see withClosingCall). */
  closingCall: { playerId: string; key: string } | null
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  cameraLookAt: THREE.Vector3
  seats: Map<string, SeatRuntime>
  wagers: Map<string, WagerRuntime>
  pot: PotRuntime
  board: BoardRuntime
  /** Run it twice: the second row and the Run 1 / Run 2 markers (runItTwice3D.ts). */
  rit: RunItTwice3D
  /** The big beats the table is presenting (bigMoments3D). */
  moment: MomentRuntime
  lights: StageLights
  postFx: PostFx | null
  /** Cached static room (staticBackdrop.ts): drawn once, laid under the live scene. */
  staticBackdrop: StaticBackdrop
  /** Background shader links (shaderWarmup.ts): nothing here ever waits on the GPU. */
  shaders: ShaderLinks
  frameBudget: AdaptiveFrameBudget
  /** The baked static room on weak tiers (bakedRoom.ts), null on the realtime room. */
  bakedRoom: BakedRoom | null
  neonMaterials: THREE.MeshStandardMaterial[]
  overlayElements: Map<string, HTMLElement>
  /** Lady Luck, the win-streak companion. */
  companion: CompanionRuntime | null
  /** The local player's own drink, seen first-person (their avatar is hidden). */
  firstPersonDrink: FirstPersonDrink
  /** The local player's own forearms and hands, first-person (see firstPersonHands.ts). */
  firstPersonHands: FirstPersonHands
  /** Shots, chip flicks and house-rule icon pops. */
  pranks: PrankRuntime
  /** Chill room: no confetti or shockwaves, softer bloom. */
  chill: boolean
  /** Table theme layer (themeApply.ts): null while the original lounge is untouched. */
  theme: ThemeState | null
  /** The room's first theme is about to be applied (its own task): nothing is drawn before it. */
  themePending: boolean
  /** Parks the pill-trip effect around a theme switch so its saved baselines stay current. */
  retheme?: (apply: () => void) => void
  effects: { cone: LightCone; confetti: Confetti; shockwave: Shockwave; winnerKey: string; allInKey: string }
  /** Scene time when community cards last landed. */
  boardRevealAt: number
  /** The deck on the felt, and the cards on their way back into it (tableDeck.ts). */
  deck: TableDeck
  /** Players on their way out: still drawn, no longer at the table. */
  leaving: SeatRuntime[]
  /** The dealer button: whose it is, and where it is being slid from. */
  puck: { owner: string; from: THREE.Vector3 | null; at: THREE.Vector3; startedAt: number }
  /** The hand whose cards are on the table. */
  deckHand?: number
  deckPhase?: ThreeTableViewModel['phase']
  /** Scene time the game last moved on (an action, a new street, a payout): see isTableBusy. */
  lastActivityAt: number
  activityKey: string
  /** The dealer avatar's deal in progress (hole cards or a street), if one is physically dealing. */
  dealer: DealerRuntime | null
  anyWinner: boolean
  chipInstancer: ChipInstancer
  chairInstancer: ChairInstancer
  /** The opponents' face-down hole cards, instanced (cardMeshes.ts). */
  cardBatch: CardBatch
  /** Glints on personal stacks as chips land (one draw for the whole table). */
  stackSparkles: StackSparkles
  /** The smokers' shared props and smoke pool (avatarSmoke.ts). */
  smoke: SmokeTable
  /** The hero's own win smoke (firstPersonSmoke.ts); null while smoking is switched off. */
  firstPersonSmoke: FirstPersonSmoke | null
  /** Development-only camera override used by scripts/snap-3d.mjs close-ups. */
  debugCamera: { position: Vec3; lookAt: Vec3; fov?: number } | null
  /** Development-only per-seat avatar profile overrides (scripts/snap-avatar-sheet.mjs). */
  avatarOverrides?: Map<string, Partial<ThreePlayerView['avatarProfile']>>
  feltMaterial: THREE.MeshStandardMaterial
  startTime: number
  animationFrame: number
  /** performance.now() of the last frame the loop finished (black-screen watchdog heartbeat). */
  lastFrameAt: number
  resizeObserver: ResizeObserver
  disposed: boolean
  suspended: boolean
  reducedMotion: boolean
  pause: () => void
  resume: () => void
  dispose: () => void
  /** Set by the component: the scene is unusable (black output) and must be rebuilt. */
  onBroken?: () => void
}

const SUIT_SYMBOLS: Record<ThreeCardView['suit'], string> = {
  clubs: '♣',
  diamonds: '♦',
  hearts: '♥',
  spades: '♠',
}

const AVATAR_RETRY_BASE_MS = 3_000
const AVATAR_RETRY_MAX_MS = 30_000

export function getAvatarRetryDelayMs(failureCount: number): number {
  const safeFailureCount = Math.max(1, Math.floor(failureCount))
  return Math.min(
    AVATAR_RETRY_MAX_MS,
    AVATAR_RETRY_BASE_MS * Math.pow(2, safeFailureCount - 1)
  )
}

function createSeededRandom(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

const formatPlateStack = (amount: number) => `$${groupDigits(amount)}`

function getStatusLabel(player: ThreePlayerView): string {
  if (player.awayLabel) return player.awayLabel
  if (player.isOutOfHand) return 'Folded'
  // No "Acting" pill on the plate's turn: it grew the plate. The ring shows the turn.
  return player.statusAction ?? ''
}

function CinematicCardSlot({
  card,
  side,
  shimmer = false,
}: {
  card: ThreeCardView | null
  side: 'left' | 'right'
  /** One of a rare hand's five cards: a slow glint runs over it once (big-moments.css). */
  shimmer?: boolean
}) {
  if (!card) {
    return <i className={`is-back is-${side}`} aria-hidden="true" />
  }

  return (
    <i
      className={`is-face is-${card.suit} is-${side}${shimmer ? ' is-moment-shimmer' : ''}`}
      aria-label={`${card.rank} of ${card.suit}`}
    >
      <b>{card.rank}</b>
      <small>{SUIT_SYMBOLS[card.suit]}</small>
    </i>
  )
}

function CinematicHoleCards({ player, moment }: { player: ThreePlayerView; moment: BigMomentView | null }) {
  const slots = getThreeVisibleCardSlots(player.showCards, player.visibleCards)
  const hasRevealedCards = Boolean(slots.left || slots.right)

  return (
    <span className={`cinematic-hole-cards ${hasRevealedCards ? 'has-revealed-cards' : ''}`}>
      <CinematicCardSlot card={slots.left} side="left" shimmer={isShimmerCard(moment, slots.left)} />
      <CinematicCardSlot card={slots.right} side="right" shimmer={isShimmerCard(moment, slots.right)} />
    </span>
  )
}

function createStandardMaterial(
  color: THREE.ColorRepresentation,
  options: Partial<THREE.MeshStandardMaterialParameters> = {}
) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.72,
    metalness: 0.08,
    ...options,
  })
}

const FOLD_MATERIAL_BASELINE = 'pokerFoldMaterialBaseline'

/**
 * Folded players stay solid (transparent skinned meshes sort badly against the
 * table) and instead sink into shadow: their materials dim toward the room.
 */
function applyFoldTint(material: THREE.Material, folded: boolean) {
  const tinted = material as THREE.MeshStandardMaterial
  if (!tinted.color) return
  const stored = material.userData[FOLD_MATERIAL_BASELINE] as { color: THREE.Color } | undefined
  const baseline = stored ?? { color: tinted.color.clone() }
  if (!stored) material.userData[FOLD_MATERIAL_BASELINE] = baseline
  tinted.color.copy(baseline.color)
  if (folded) tinted.color.multiplyScalar(0.5)
}

function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material | THREE.Material[],
  position: Vec3 = [0, 0, 0]
) {
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(...position)
  const materials = Array.isArray(material) ? material : [material]
  const usesLitMaterial = materials.some(item => (
    item instanceof THREE.MeshStandardMaterial || item instanceof THREE.MeshPhysicalMaterial
  ))
  mesh.castShadow = usesLitMaterial
  mesh.receiveShadow = usesLitMaterial
  parent.add(mesh)
  return mesh
}

function createCanvasTexture(
  width: number,
  height: number,
  draw: (context: CanvasRenderingContext2D) => void,
  repeat?: [number, number]
) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) draw(context)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping
    texture.wrapT = THREE.RepeatWrapping
    texture.repeat.set(...repeat)
  }
  return texture
}

function createCarpetTexture() {
  return createDecoCarpetTexture()
}

function createWallPanelTexture() {
  return createLoungeWallTexture()
}

function createNeonSignTexture(text: string) {
  return createCanvasTexture(1024, 256, context => {
    const font = getComputedStyle(document.documentElement).getPropertyValue('--font-unbounded').trim()
    context.clearRect(0, 0, 1024, 256)
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.font = `800 104px ${font ? `${font}, ` : ''}'Arial Black', sans-serif`
    // Neon tube: a saturated glow and stroke around a warm (not white) core,
    // so bloom reads as neon rather than a blown-out white blob.
    context.shadowColor = '#ff5a3a'
    context.shadowBlur = 22
    context.strokeStyle = '#ff7f57'
    context.lineWidth = 7
    context.strokeText(text, 512, 132)
    context.shadowBlur = 0
    // Coral core (not white) so bloom keeps the letterforms legible.
    context.fillStyle = '#ffb58f'
    context.fillText(text, 512, 132)
  })
}

function createPosterTexture(title: string, subtitle: string, suit: 'spades' | 'hearts') {
  return createCanvasTexture(512, 720, context => {
    const font = getComputedStyle(document.documentElement).getPropertyValue('--font-unbounded').trim()
    const family = `${font ? `${font}, ` : ''}'Arial Black', sans-serif`
    const background = context.createLinearGradient(0, 0, 0, 720)
    background.addColorStop(0, suit === 'hearts' ? '#3a0f1a' : '#0f2a2a')
    background.addColorStop(1, '#0a0c0e')
    context.fillStyle = background
    context.fillRect(0, 0, 512, 720)
    context.strokeStyle = 'rgba(242, 199, 102, 0.8)'
    context.lineWidth = 6
    context.strokeRect(22, 22, 468, 676)
    context.strokeStyle = 'rgba(242, 199, 102, 0.35)'
    context.lineWidth = 2
    context.strokeRect(36, 36, 440, 648)
    for (let ray = 0; ray < 18; ray += 1) {
      const angle = (ray / 18) * Math.PI * 2
      context.strokeStyle = 'rgba(242, 199, 102, 0.08)'
      context.lineWidth = 18
      context.beginPath()
      context.moveTo(256, 300)
      context.lineTo(256 + Math.cos(angle) * 420, 300 + Math.sin(angle) * 420)
      context.stroke()
    }
    drawSuit(context, suit, 256, 290, 250, suit === 'hearts' ? '#e2505c' : '#f2c766')
    context.textAlign = 'center'
    context.fillStyle = '#fff4de'
    context.font = `800 62px ${family}`
    context.fillText(title, 256, 560)
    context.fillStyle = 'rgba(242, 199, 102, 0.9)'
    context.font = `600 24px ${family}`
    context.fillText(subtitle, 256, 610)
  })
}

function createPoster(
  scene: THREE.Scene,
  x: number,
  title: string,
  subtitle: string,
  suit: 'spades' | 'hearts',
  brassMaterial: THREE.MeshStandardMaterial
) {
  const poster = new THREE.Group()
  poster.name = 'framed-poster'
  poster.position.set(x, 2.1, -9.3)
  scene.add(poster)
  addMesh(poster, new THREE.BoxGeometry(1.9, 2.6, 0.08), brassMaterial).castShadow = false
  const art = addMesh(
    poster,
    new THREE.PlaneGeometry(1.72, 2.42),
    new THREE.MeshStandardMaterial({ map: createPosterTexture(title, subtitle, suit), roughness: 0.6 }),
    [0, 0, 0.045]
  )
  art.castShadow = false
}

function createBackBar(scene: THREE.Scene, brassMaterial: THREE.MeshStandardMaterial) {
  createLoungeBackBar(scene, brassMaterial)
}

function createWallSconce(scene: THREE.Scene, x: number, brassMaterial: THREE.MeshStandardMaterial) {
  const sconce = new THREE.Group()
  sconce.name = 'art-deco-wall-sconce'
  sconce.position.set(x, 2.1, -9.05)
  scene.add(sconce)

  addMesh(sconce, new THREE.CylinderGeometry(0.2, 0.2, 0.05, 24), brassMaterial, [0, 0, 0]).rotation.x = Math.PI / 2
  addMesh(sconce, new THREE.CylinderGeometry(0.03, 0.03, 0.34, 8), brassMaterial, [0, 0, 0.18]).rotation.x = Math.PI / 2
  const shade = addMesh(
    sconce,
    new THREE.CylinderGeometry(0.16, 0.3, 0.38, 24, 1, true),
    createSconceShadeMaterial(),
    [0, 0.14, 0.36]
  )
  shade.castShadow = false

  // No real light here: the emissive shade reads as lit, and every extra
  // dynamic light costs every pixel in the room.
}

function createPendantLamp(scene: THREE.Scene, x: number, z: number, brassMaterial: THREE.MeshStandardMaterial) {
  const lamp = new THREE.Group()
  lamp.name = 'pendant-lamp'
  lamp.position.set(x, 7.1, z)
  scene.add(lamp)

  addMesh(lamp, new THREE.CylinderGeometry(0.012, 0.012, 3, 6), brassMaterial, [0, 1.5, 0])
  const shade = addMesh(
    lamp,
    new THREE.LatheGeometry([
      new THREE.Vector2(0.08, 0.34),
      new THREE.Vector2(0.18, 0.3),
      new THREE.Vector2(0.52, 0.02),
      new THREE.Vector2(0.62, -0.08),
      new THREE.Vector2(0.6, -0.1),
    ], 40),
    new THREE.MeshStandardMaterial({
      color: '#0f7a57',
      roughness: 0.25,
      metalness: 0.35,
      side: THREE.DoubleSide,
    })
  )
  shade.castShadow = false
  const bulb = addMesh(
    lamp,
    new THREE.SphereGeometry(0.14, 20, 12),
    new THREE.MeshStandardMaterial({
      color: '#fff3d6',
      emissive: '#ffd9a0',
      emissiveIntensity: 2.2,
    }),
    [0, 0.02, 0]
  )
  bulb.castShadow = false
  const rimGlow = addMesh(
    lamp,
    new THREE.TorusGeometry(0.61, 0.018, 8, 48),
    brassMaterial,
    [0, -0.09, 0]
  )
  rimGlow.rotation.x = Math.PI / 2
}

function createRoom(scene: THREE.Scene) {
  const floorMaterial = new THREE.MeshStandardMaterial({
    map: createCarpetTexture(),
    // Lifted a little and slightly glossier so the carpet catches the warm pool.
    color: new THREE.Color(1.35, 1.3, 1.25),
    roughness: 0.8,
    metalness: 0,
    envMapIntensity: 0.32,
  })
  const floor = addMesh(scene, new THREE.CircleGeometry(20, 96), floorMaterial, [0, -2, 0])
  floor.rotation.x = -Math.PI / 2
  floor.castShadow = false

  const panelMaterial = new THREE.MeshStandardMaterial({
    map: createWallPanelTexture(),
    roughness: 0.82,
    metalness: 0.05,
    envMapIntensity: 0.3,
  })
  const backWall = addMesh(scene, new THREE.BoxGeometry(32, 14, 0.2), panelMaterial, [0, 5, -9.55])
  backWall.name = 'visible-back-wall'
  backWall.castShadow = false

  const sideMaterial = panelMaterial.clone()
  for (const x of [-12.5, 12.5]) {
    const sideWall = addMesh(scene, new THREE.BoxGeometry(0.24, 14, 22), sideMaterial, [x, 5, 0])
    sideWall.castShadow = false
  }

  // Raised-panel walnut wainscot up to a brass chair rail (painted panels, one box).
  const wainscotMaterial = new THREE.MeshStandardMaterial({
    map: createWainscotTexture(14),
    roughness: 0.46,
    metalness: 0.05,
    envMapIntensity: 0.5,
  })
  addMesh(scene, new THREE.BoxGeometry(32, 2.9, 0.3), wainscotMaterial, [0, -0.55, -9.4]).castShadow = false

  const brassMaterial = new THREE.MeshStandardMaterial({
    color: '#e0b25a',
    roughness: 0.28,
    metalness: 1,
    envMapIntensity: 1.2,
  })
  addMesh(scene, new THREE.BoxGeometry(32, 0.08, 0.34), brassMaterial, [0, 0.92, -9.3])

  createBackBar(scene, brassMaterial)
  for (const x of [-4.6, 4.6]) createWallSconce(scene, x, brassMaterial)
  for (const x of [-9.4, 9.4]) createWallSconce(scene, x, brassMaterial)
  createPoster(scene, -7, 'ALL IN', 'NO GUTS · NO GLORY', 'hearts', brassMaterial)
  createPoster(scene, 7, 'ROYAL', 'FLUSH OR BUST', 'spades', brassMaterial)
  createPendantLamp(scene, -2.6, -0.4, brassMaterial)
  createPendantLamp(scene, 2.6, -0.4, brassMaterial)
  createLoungeDecor(scene, brassMaterial)
  createRoomDressing(scene, brassMaterial)

  const neonMaterial = new THREE.MeshStandardMaterial({
    map: createNeonSignTexture('POKER NIGHT'),
    emissive: '#ffffff',
    emissiveMap: createNeonSignTexture('POKER NIGHT'),
    emissiveIntensity: 0.95,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })
  neonMaterial.userData.baseEmissive = 0.95
  const neon = addMesh(scene, new THREE.PlaneGeometry(4.4, 1.1), neonMaterial, [0, 5.35, -9.3])
  neon.name = 'neon-sign'
  neon.castShadow = false
  neon.receiveShadow = false

  return { neonMaterials: [neonMaterial] }
}


const AVATAR_SEAT_LIFT = 0.28
const HAND_SPREAD = 0.24

function createDefaultAnchors(): AvatarAnchors {
  return {
    railR: [0.3, 0.9, -0.9],
    railL: [-0.3, 0.9, -0.9],
    cards: [0, 0.5, -1.6],
    chest: [0, 1.0, -0.2],
    chin: [0, 1.4, -0.3],
    shoulderR: [0.24, 1.2, -0.1],
    shoulderL: [-0.24, 1.2, -0.1],
    stack: [0.5, 0.5, -1.5],
    betSpot: [0, 0.5, -2.4],
    tap: [0.15, 0.5, -1.3],
    board: [0, 0.5, -4],
    drinkRest: [-0.5, 0.5, -1.5],
  }
}

function toSeatLocal(seat: SeatRuntime, x: number, y: number, z: number): Vec3 {
  const point = seat.root.worldToLocal(new THREE.Vector3(x, y, z))
  return [point.x, point.y, point.z]
}

function setSeatPosition(seat: SeatRuntime, visualSeat: number) {
  const safeSeat = (visualSeat >= 0 && visualSeat <= 7 ? visualSeat : 0) as TableVisualSeat
  const position = TABLE_SEAT_POSITIONS[safeSeat]
  const scale = TABLE_SEAT_SCALES[safeSeat]
  seat.visualSeat = visualSeat
  seat.baseY = position[1]
  seat.root.position.set(position[0], position[1], position[2])
  seat.root.scale.setScalar(scale)
  // Player faces, cards, and hands point down local -Z. This yaw makes that
  // direction point toward table center at every seat.
  seat.root.rotation.y = Math.atan2(position[0], position[2])
  seat.root.updateMatrixWorld(true)

  const { edge, normal } = getFeltEdgeToward(position[0], position[2])
  const at = (inset: number, y: number) => toSeatLocal(
    seat,
    edge.x + normal.x * inset,
    y,
    edge.y + normal.y * inset
  )

  // Slide chair and body in so the player's chest sits just behind the rail.
  const railOuter = at(RAIL_WIDTH, RAIL_PEAK_Y)
  seat.seatShiftZ = THREE.MathUtils.clamp(railOuter[2] + 0.18 - 0.12, -1.1, 0)
  seat.chair.position.z = seat.seatShiftZ
  seat.anchors.bodyZ = 0.03 + seat.seatShiftZ

  // Forearms rest on the padded rail; hole cards sit on the felt just inside it.
  // The wrist target sits a forearm's thickness above the padding so arms lie
  // on the rail instead of sinking into it.
  // Wrists on the crown, fingers draping down its felt side, so the hands lie on top of the
  // cushion where the other players can see them, not behind the hump on the player's side.
  const railRest = at(RAIL_WIDTH * 0.6, RAIL_PEAK_Y + 0.06)
  seat.anchors.railR = [HAND_SPREAD / scale, railRest[1], railRest[2]]
  seat.anchors.railL = [-HAND_SPREAD / scale, railRest[1], railRest[2]]
  // (Hands round 2) Placed from the near edge: it sits where the hands reach, whatever the card size.
  const cardSpot = at(-(HOLE_CARD_NEAR_EDGE_INSET + HOLE_CARD_LENGTH / 2), FELT_TOP_Y + 0.012)
  seat.cardLocalZ = cardSpot[2]
  seat.anchors.cards = [0, cardSpot[1] + 0.02, cardSpot[2]]
  seat.cards.userData.restY = cardSpot[1]
  // The player's own chips sit to the right of their cards, just inside the rail.
  // Close enough to the chest that the bet/call/all-in hands actually land on it
  // (the hands aim between the front columns of the stack's block, see
  // personalChipStack.ts). The hero has no body to reach with, so their stack
  // sits further right, clear of the pot and board in the first-person view.
  // Opponents' block clears their own (slightly splayed) right hole card and
  // the neighbour's cards; the gap differs per seat around the curve.
  const STACK_SIDE = seat.isHero ? HERO_STACK_SIDE : OPPONENT_STACK_SIDES[safeSeat]
  const stackSpot = at(-0.1, FELT_TOP_Y)
  seat.anchors.stack = [(STACK_SIDE + 0.07) / scale, stackSpot[1] + 0.06, stackSpot[2]]
  // The stack is a world object (not a child of the seat) so the hero, whose
  // seat is hidden, still sees their own chips in front of them.
  const stackWorld = seat.root.localToWorld(new THREE.Vector3(STACK_SIDE / scale, stackSpot[1], stackSpot[2]))
  seat.stack.group.position.copy(stackWorld)
  seat.stack.group.rotation.set(0, seat.root.rotation.y, 0)
  seat.stack.group.scale.setScalar(1)
  // Check taps land just inside the felt edge, within a leaning reach.
  const tapSpot = at(-0.06, FELT_TOP_Y + 0.02)
  seat.anchors.tap = [0.16 / scale, tapSpot[1], tapSpot[2]]
  const betWorld = getTableWagerAnchor(safeSeat)
  const betLocal = toSeatLocal(seat, betWorld[0], betWorld[1] + 0.05, betWorld[2])
  seat.anchors.betSpot = betLocal
  seat.anchors.board = toSeatLocal(seat, 0, FELT_TOP_Y + 0.1, BOARD_Z)
  // Cards are dealt from the dealer's deck (in the cards group's space).
  const dealFrom = toSeatLocal(seat, DEAL_DECK_POINT.x, DEAL_DECK_POINT.y, DEAL_DECK_POINT.z)
  seat.cards.userData.dealFrom = [dealFrom[0], dealFrom[1] - cardSpot[1], dealFrom[2] - cardSpot[2]]
  seat.anchors.drinkRest = [-0.66 / scale, stackSpot[1] + 0.02, stackSpot[2] + 0.08]
  // Dealer puck lies on open felt just in front (and a touch right) of the
  // dealer's hole cards: clear of the rail, the drink spot, every stack (side
  // seats sit only ~1.35 apart, so beside the cards is taken) and the betting
  // line. Folded cards land front-left, away from it.
  // (The hero's own lies between the cards and the stack: their bets go out through the middle.)
  seat.root.localToWorld(seat.dealerSpot.set(seat.isHero ? 0.62 : 0.34, cardSpot[1] + DEALER_PUCK_HEIGHT / 2 - 0.008, cardSpot[2] - (seat.isHero ? 0.3 : 0.6)))
  // Selection ring sits on the carpet under the chair.
  seat.ring.position.set(0, (-2 - position[1]) / scale + 0.03, 0.25)
  seat.cards.position.set(0, cardSpot[1], cardSpot[2])
  seat.anchorsFromRig = false
}

/**
 * Reads chest, chin, and shoulder anchors from the loaded rig (in seat-local
 * space) so gestures like chin rests and folded arms fit each model.
 */
function measureRigAnchors(seat: SeatRuntime) {
  const bones = seat.avatar?.bones
  if (!bones) return
  seat.root.updateMatrixWorld(true)
  const local = (name: string, forward = 0, up = 0): Vec3 | null => {
    const bone = bones.get(name)
    if (!bone) return null
    const point = seat.root.worldToLocal(bone.getWorldPosition(new THREE.Vector3()))
    return [point.x, point.y + up, point.z - forward]
  }
  const chest = local('Chest', 0.2, 0.05)
  const chin = local('Head', 0.26, 0.02)
  const shoulderR = local('UpperArmR')
  const shoulderL = local('UpperArmL')
  if (chest) seat.anchors.chest = chest
  if (chin) seat.anchors.chin = chin
  if (shoulderR) seat.anchors.shoulderR = shoulderR
  if (shoulderL) seat.anchors.shoulderL = shoulderL
  const head = bones.get('Head')
  if (head) {
    // Lips sit ~0.05 up and ~0.24 forward of the head bone (top of the neck)
    // on every model; kept in head space so drinks follow the head's tilt.
    const headLocal = seat.root.worldToLocal(head.getWorldPosition(new THREE.Vector3()))
    const mouthWorld = seat.root.localToWorld(headLocal.add(new THREE.Vector3(0, 0.05, -0.24)))
    // Realistic heads know where their lips are (see avatarFace createMorphFace).
    seat.mouthInHead = seat.face?.mouthInHead?.clone() ?? head.worldToLocal(mouthWorld)
  }
  seat.anchorsFromRig = true
}

/** World size of the "looking at their cards" eye badge, and how far above the hole cards it floats. */
const PEEK_MARKER_SIZE = 0.3
const PEEK_MARKER_LIFT = 0.74
let peekMarkerTexture: THREE.CanvasTexture | null = null

/** A dark round badge with a gold ring and a cream eye: the same language as the bet pills. */
function getPeekMarkerTexture() {
  if (peekMarkerTexture) return peekMarkerTexture
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const c = size / 2
    ctx.beginPath()
    ctx.arc(c, c, 58, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(14, 12, 10, 0.94)'
    ctx.fill()
    ctx.lineWidth = 6
    ctx.strokeStyle = '#d9b45a'
    ctx.stroke()
    // The eye: an almond outline, iris and pupil highlight.
    ctx.beginPath()
    ctx.moveTo(22, c)
    ctx.quadraticCurveTo(c, c - 44, size - 22, c)
    ctx.quadraticCurveTo(c, c + 44, 22, c)
    ctx.closePath()
    ctx.fillStyle = '#f4ead2'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(c, c, 15, 0, Math.PI * 2)
    ctx.fillStyle = '#17130e'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(c + 5, c - 5, 4.5, 0, Math.PI * 2)
    ctx.fillStyle = '#f4ead2'
    ctx.fill()
  }
  peekMarkerTexture = new THREE.CanvasTexture(canvas)
  peekMarkerTexture.colorSpace = THREE.SRGBColorSpace
  peekMarkerTexture.userData.shared = true
  return peekMarkerTexture
}

function createSeatRuntime(player: ThreePlayerView, now: number): SeatRuntime {
  const root = new THREE.Group()
  root.name = `player-${player.id}`

  const profile = player.avatarProfile
  const materials = [
    createStandardMaterial(profile.chairColor, { roughness: 0.5, metalness: 0.24 }),
    createStandardMaterial(profile.chairTrimColor, { roughness: 0.34, metalness: 0.6 }),
    createStandardMaterial(profile.shirtColor, { roughness: 0.76 }),
    createStandardMaterial(profile.sleeveColor, { roughness: 0.78 }),
    createStandardMaterial(profile.skinColor, { roughness: 0.88 }),
    createStandardMaterial(profile.hairColor, { roughness: 0.9 }),
  ]
  const [chairMaterial, trimMaterial, shirtMaterial, sleeveMaterial, skinMaterial, hairMaterial] = materials
  const foldMaterials = [shirtMaterial, sleeveMaterial, skinMaterial, hairMaterial]

  const chair = createStylizedChair(chairMaterial.color, trimMaterial.color)
  root.add(chair.group)
  registerChairProxy(chair.group, trimMaterial.color)
  const chairGroup = chair.group
  // Headroom over the visible cap so chips can leave while others drop in.
  const personalStack = createChipSet(PERSONAL_STACK_MAX_CHIPS + 12)
  personalStack.group.name = `personal-stack-${player.id}`
  const personalStackFx = new PersonalChipStack(
    personalStack.chipMeshes,
    CHIP_HEIGHT + 0.002,
    CHIP_HEIGHT,
    Array.from(player.id).reduce((sum, char) => sum + char.charCodeAt(0), 1)
  )
  materials.push(...chair.materials)

  const body = new THREE.Group()
  body.position.set(0, 0.12, 0.03)
  root.add(body)

  const fallbackAvatar = new THREE.Group()
  fallbackAvatar.name = `fallback-avatar-${player.id}`
  body.add(fallbackAvatar)

  const avatarMount = new THREE.Group()
  avatarMount.name = `rigged-avatar-${player.id}`
  body.add(avatarMount)

  const torso = addMesh(fallbackAvatar, new THREE.SphereGeometry(0.62, 28, 20), shirtMaterial, [0, 0.66, 0.08])
  torso.scale.set(profile.build === 'broad' ? 1.12 : profile.build === 'lean' ? 0.9 : 1, 1.08, 0.72)

  const neck = addMesh(
    fallbackAvatar,
    new THREE.CylinderGeometry(0.16, 0.2, 0.3, 20),
    skinMaterial,
    [0, 1.27, -0.01]
  )
  neck.rotation.x = -0.06

  const head = new THREE.Group()
  head.position.set(0, 1.52, -0.03)
  fallbackAvatar.add(head)
  const headMesh = addMesh(head, new THREE.SphereGeometry(0.39, 28, 22), skinMaterial)
  headMesh.scale.set(
    profile.faceShape === 'round' ? 1.05 : profile.faceShape === 'square' ? 1.02 : 0.96,
    profile.faceShape === 'oval' ? 1.12 : 1,
    0.96
  )
  const hair = addMesh(head, new THREE.SphereGeometry(0.405, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), hairMaterial, [0, 0.1, 0])
  hair.scale.set(1.02, profile.hairStyle === 'waves' ? 0.62 : 0.52, 1.02)

  const fallbackAccessories = createFallbackAvatarAccessories(head, fallbackAvatar, profile, Boolean(profile.realisticPerson))

  const leftArm = addMesh(fallbackAvatar, new THREE.CylinderGeometry(0.105, 0.12, 0.92, 18), sleeveMaterial, [-0.52, 0.5, -0.28])
  const rightArm = addMesh(fallbackAvatar, new THREE.CylinderGeometry(0.105, 0.12, 0.92, 18), sleeveMaterial, [0.52, 0.5, -0.28])
  leftArm.rotation.set(1.08, 0, -0.22)
  rightArm.rotation.set(1.08, 0, 0.22)
  addMesh(fallbackAvatar, new THREE.SphereGeometry(0.13, 18, 14), skinMaterial, [-0.57, 0.29, -0.68])
  addMesh(fallbackAvatar, new THREE.SphereGeometry(0.13, 18, 14), skinMaterial, [0.57, 0.29, -0.68])
  if (profile.realisticPerson) materials.push(shapeStandIn({ figure: fallbackAvatar, head, headMesh, hair, neck, torso }))

  const cards = new THREE.Group()
  cards.position.set(0, 0.55, -1.02)
  root.add(cards)
  const cardMeshes: THREE.Object3D[] = []
  const holeCards: CardMesh[] = []
  for (const [index, x] of [-HOLE_CARD_SPREAD, HOLE_CARD_SPREAD].entries()) {
    const card = createCardMesh(HOLE_CARD_WIDTH)
    // Face down by default; showdown flips each card over its long edge.
    // Each player squares their cards a little differently (fixed per player and card).
    const slop = getCardPlacementJitter(`${player.id}:${index}`)
    card.group.rotation.set(0, (index === 0 ? -0.16 : 0.12) + slop.yaw * 2, Math.PI)
    card.group.position.set(x, index * HOLE_CARD_STACK_GAP, slop.z)
    card.group.userData.baseX = x
    card.group.userData.baseZ = slop.z
    card.group.userData.baseYaw = card.group.rotation.y
    card.group.userData.baseRoll = 0
    cards.add(card.group)
    cardMeshes.push(card.group)
    holeCards.push(card)
  }
  cards.userData.protector = createCardProtector(player.id)
  cards.add(cards.userData.protector as THREE.Object3D)

  // A thick white acrylic puck: polished (clearcoat) with a faint milky glow
  // standing in for light scattering inside it, so it also reads in the rail's
  // shadow. Off-white and soft-clipped like the chips, never a blown-out blob.
  const dealerMaterial = softClipChipLighting(new THREE.MeshPhysicalMaterial({
    color: '#e6e1d3',
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    ior: 1.49,
    emissive: '#fff3dc',
    emissiveIntensity: 0.07,
    envMapIntensity: 0.9,
  }))
  const dealerFace = softClipChipLighting(new THREE.MeshPhysicalMaterial({
    map: getDealerPuckFaceTexture(),
    // DEALER is cut into the face and ink-filled.
    bumpMap: getDealerPuckBumpTexture(),
    bumpScale: 1.6,
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    ior: 1.49,
    emissive: '#fff3dc',
    emissiveIntensity: 0.05,
    emissiveMap: getDealerPuckFaceTexture(),
    envMapIntensity: 0.9,
  }))
  materials.push(dealerMaterial, dealerFace)
  const dealerButton = addMesh(
    root,
    createDealerPuckGeometry(DEALER_PUCK_RADIUS, DEALER_PUCK_HEIGHT, 48),
    [dealerMaterial, dealerFace, dealerMaterial],
    [-0.7, 0.5, -1.4]
  )
  dealerButton.name = 'dealer-puck'
  // (Shown and moved by animateDealerPuck, in the room's own space: it slides from seat to seat.)
  dealerButton.visible = false

  const ringMaterial = createStandardMaterial('#d3b65f', {
    emissive: '#b58f35',
    emissiveIntensity: 1.3,
    transparent: true,
    opacity: 0,
    roughness: 0.3,
    metalness: 0.42,
  })
  const ring = addMesh(root, new THREE.TorusGeometry(1.05, 0.05, 8, 72), ringMaterial, [0, 0.03, 0.2]) as THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>
  ring.rotation.x = Math.PI / 2


  // "Looking at their cards" badge: a small eye that pops up over the hole cards for as long
  // as the peek pose plays. Left visible (at zero opacity) until its program has drawn once,
  // so the link happens with the seat's warm-up, not on the first peek.
  const peekMarker = new THREE.Sprite(new THREE.SpriteMaterial({
    map: getPeekMarkerTexture(),
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  }))
  peekMarker.name = `peek-marker-${player.id}`
  peekMarker.renderOrder = 40
  peekMarker.scale.setScalar(PEEK_MARKER_SIZE)
  peekMarker.onAfterRender = () => { peekMarker.userData.drawn = true }
  root.add(peekMarker)

  const seatRuntime: SeatRuntime = {
    playerId: player.id,
    root,
    body,
    fallbackAvatar,
    avatarMount,
    avatar: null,
    avatarMixer: null,
    avatarIdleAction: null,
    avatarActiveAction: null,
    head,
    leftArm,
    rightArm,
    cards,
    cardMeshes,
    holeCards,
    cardLocalZ: -1.02,
    peeking: false,
    animator: createAvatarAnimatorState(player.id),
    social: createAvatarSocialInput(),
    chair: chairGroup,
    stack: personalStack,
    stackFx: personalStackFx,
    stackCount: 0,
    lastStackAmount: 0,
    seatShiftZ: 0,
    anchors: createDefaultAnchors(),
    anchorsFromRig: false,
    avatarStyle: null,
    face: null,
    stickyText: '',
    sticky: null,
    drinkProp: null,
    smoke: createSeatSmokeState(player.id),
    smokeRig: null,
    drinkId: player.drinks?.lastDrink?.id ?? '',
    isHero: player.isHero,
    drinkStartedAt: Number.NEGATIVE_INFINITY,
    drunkLevel: player.drinks?.level ?? 0,
    passedOut: player.drinks?.passedOut ?? false,
    flipOff: null,
    skinBaseColor: null,
    loser: false,
    lastPose: null,
    dealerButton,
    dealerSpot: new THREE.Vector3(),
    ring,
    peekMarker,
    materials,
    foldMaterials,
    visualSeat: player.visualSeat,
    baseY: 0,
    phase: player.visualSeat * 0.9,
    acting: player.isActing,
    winner: player.isWinner,
    folded: player.isOutOfHand,
    keepFoldedCardsVisible: player.visibleCards.length > 0,
    actionCue: player.actionCue,
    actionKey: player.actionKey,
    playback: createActionPlaybackState(player.actionKey, player.actionCue),
    blind: null,
    hadCards: player.hasCards,
    dealStartedAt: now,
    avatarGeneration: 0,
    requestedAvatarKey: player.avatarProfile.modelKey,
    avatarLoadStatus: 'idle',
    avatarRetryAt: 0,
    avatarFailureCount: 0,
    avatarBoneOffsets: new Map(),
    fallbackAccessories,
    riggedAccessories: null,
    bling: null,
    appearanceKey: getAvatarAppearanceKey(profile),
    avatarProfile: profile,
    wagerIntensity: player.wagerIntensity,
  }
  setSeatPosition(seatRuntime, player.visualSeat)
  return seatRuntime
}

function updateAvatarDiagnostics(runtime: SceneRuntime) {
  const host = runtime.renderer.domElement.parentElement
  if (!host) return

  const loaded = [...runtime.seats.values()].filter(seat => seat.avatar !== null).length
  host.dataset.avatarModelsLoaded = String(loaded)
  host.dataset.avatarRenderer = loaded > 0 ? 'rigged-glb' : 'procedural-fallback'
}

function restoreAvatarBoneOffsets(seat: SeatRuntime) {
  for (const [bone, offset] of seat.avatarBoneOffsets) {
    bone.rotation.x -= offset.x
    bone.rotation.y -= offset.y
    bone.rotation.z -= offset.z
  }
  seat.avatarBoneOffsets.clear()
}

/** Height of the tallest standing chip column above the felt (stack group space, world units). */
function getVisibleStackTop(seat: SeatRuntime): number {
  let top = 0
  for (const mesh of seat.stack.chipMeshes) {
    if (mesh.visible) top = Math.max(top, mesh.position.y + CHIP_HEIGHT / 2)
  }
  return top
}

const seatedLegContexts = new WeakMap<SeatRuntime, SeatedLegContext>()
function getSeatedLegContext(seat: SeatRuntime): SeatedLegContext {
  let context = seatedLegContexts.get(seat)
  if (!context) {
    context = { root: seat.root, chair: seat.chair, bones: seat.avatar!.bones, applyOffset: (bone, x, y, z) => applyAvatarBoneOffset(seat, bone, x, y, z) }
    seatedLegContexts.set(seat, context)
  }
  context.bones = seat.avatar!.bones
  return context
}

function applyAvatarBoneOffset(
  seat: SeatRuntime,
  bone: THREE.Bone | undefined,
  x: number,
  y: number,
  z: number
) {
  if (!bone) return

  bone.rotation.x += x
  bone.rotation.y += y
  bone.rotation.z += z
  const existing = seat.avatarBoneOffsets.get(bone)
  if (existing) {
    existing.x += x
    existing.y += y
    existing.z += z
  } else {
    seat.avatarBoneOffsets.set(bone, new THREE.Euler(x, y, z, bone.rotation.order))
  }
}

function detachRiggedAvatar(seat: SeatRuntime) {
  restoreAvatarBoneOffsets(seat)
  disposeAvatarAccessorySet(seat.riggedAccessories)
  seat.riggedAccessories = null
  disposeAvatarBling(seat.bling)
  seat.bling = null
  seat.blingJawMesh = null
  seat.blingJawIdx = undefined
  seat.blingUpperLipL = undefined
  seat.blingUpperLipR = undefined
  seat.blingLowerLipL = undefined
  seat.blingLowerLipR = undefined
  if (seat.avatar) {
    disposeAvatarAssetInstance(seat.avatar, {
      mixer: seat.avatarMixer ?? undefined,
      mixerRoot: seat.avatar.model,
    })
  } else {
    seat.avatarMixer?.stopAllAction()
  }

  if (seat.sticky) disposeStickyNoteFx(seat.sticky)
  seat.sticky = null
  disposeAvatarFace(seat.face)
  seat.face = null
  disposeDrinkProp(seat.drinkProp)
  seat.drinkProp = null
  disposeSeatSmokeRig(seat.smokeRig)
  seat.smokeRig = null
  seat.avatar = null
  seat.avatarStyle = null
  seat.avatarMixer = null
  seat.avatarIdleAction = null
  seat.avatarActiveAction = null
  seat.avatarFailureCount = 0
  seat.fallbackAvatar.visible = true
}

function startAvatarIdle(seat: SeatRuntime, fadeSeconds = 0) {
  const avatar = seat.avatar
  const mixer = seat.avatarMixer
  const clip = avatar?.clips.idleNeutral
  if (!avatar || !mixer || !clip) return

  const idle = mixer.clipAction(clip, avatar.model)
  idle.stopFading()
  if (!idle.isRunning()) idle.reset()
  idle.setLoop(THREE.LoopRepeat, Number.POSITIVE_INFINITY)
  idle.enabled = true
  idle.setEffectiveWeight(1)
  if (fadeSeconds > 0) idle.fadeIn(fadeSeconds)
  idle.play()
  if (idle.time === 0) idle.time = (seat.phase % 1) * clip.duration
  seat.avatarIdleAction = idle
}

function returnAvatarToIdle(seat: SeatRuntime, fadeSeconds = 0.18) {
  const active = seat.avatarActiveAction
  if (!active) return

  active.fadeOut(fadeSeconds)
  seat.avatarActiveAction = null
  startAvatarIdle(seat, fadeSeconds)
}

// Rigged avatars are performed procedurally (see avatarAnimator.ts). Only the
// idle clip runs on the mixer so authored clips never fight the seated poses.

function applySeatFoldVisualState(seat: SeatRuntime) {
  seat.foldMaterials.forEach(material => {
    applyFoldTint(material, seat.folded)
  })
  seat.avatar?.materials.forEach(material => {
    applyFoldTint(material, seat.folded)
  })
  seat.fallbackAccessories.materials.forEach(material => {
    applyFoldTint(material, seat.folded)
  })
  seat.riggedAccessories?.materials.forEach(material => {
    applyFoldTint(material, seat.folded)
  })
  seat.bling?.materials.forEach(material => {
    applyFoldTint(material, seat.folded)
  })
}

/** Resolves in a fresh task after the next frame (or shortly, in a hidden tab, where no frame comes). */
function afterNextFrame() {
  return new Promise<void>(resolve => {
    let done = false
    const go = () => {
      if (done) return
      done = true
      setTimeout(resolve, 0)
    }
    window.requestAnimationFrame(go)
    setTimeout(go, 120)
  })
}

let avatarDressing: Promise<void> = Promise.resolve()

/** Waits for the player being dressed before this one; call the result when done. */
async function avatarDressingTurn() {
  const before = avatarDressing
  let release = () => {}
  avatarDressing = new Promise<void>(resolve => { release = resolve })
  await before
  return release
}

/** Everything that turns a loaded body into this player, in short tasks. Null once `wanted` says no (all of it freed). */
async function dressAvatar(
  avatar: AvatarAssetInstance,
  seat: SeatRuntime,
  profile: ThreePlayerView['avatarProfile'],
  playerId: string,
  wanted: () => boolean
) {
  const pause = async () => {
    await afterNextFrame()
    return wanted()
  }
  if (!await pause()) return null
  const style = stylizeAvatar(avatar.model, avatar.materials, { skinColor: profile.skinColor, seed: playerId, seat: profile.outfit ?? seat.visualSeat })
  let face: SeatRuntime['face'] = null
  let accessories: SeatRuntime['riggedAccessories'] = null
  let bling: AvatarBling | null = null
  let finished = false
  try {
    if (!await pause()) return null
    face = createAvatarFace(avatar.model, avatar.bones.get('Head'), style.materials, style.skinColor, profile.glasses, seat.animator.seed, profile)
    accessories = createRiggedAvatarAccessories(avatar.root, avatar.bones, { ...profile, seed: playerId })
    applyAvatarAccessoryFabrics(accessories)
    if (!await pause()) return null
    bling = await createAvatarBlingInSteps(avatar.root, avatar.bones, profile.realisticPerson, playerId, pause)
    if (!wanted()) return null
    finished = true
    return { style, face, accessories, bling }
  } finally {
    if (!finished) {
      disposeAvatarFace(face)
      disposeAvatarAccessorySet(accessories)
      disposeAvatarBling(bling)
    }
  }
}

async function requestRiggedAvatar(
  runtime: SceneRuntime,
  playerId: string,
  seat: SeatRuntime,
  modelKey: ThreePlayerView['avatarProfile']['modelKey']
) {
  const generation = seat.avatarGeneration + 1
  const modelChanged = seat.requestedAvatarKey !== modelKey
  seat.avatarGeneration = generation
  seat.requestedAvatarKey = modelKey
  seat.avatarLoadStatus = 'loading'
  if (modelChanged) seat.avatarFailureCount = 0

  try {
    const avatar = await createAvatarAssetInstanceForSeat(modelKey, playerId, seat.avatarProfile.realisticPerson)
    const stillWanted = () => !runtime.disposed &&
      seat.avatarGeneration === generation &&
      seat.requestedAvatarKey === modelKey &&
      runtime.seats.get(playerId) === seat

    if (!stillWanted()) {
      disposeAvatarAssetInstance(avatar)
      return
    }

    // Dressed off stage, a piece per frame, one player at a time: the seat keeps what it has
    // (its stand-in, or the previous body) until the new one is complete.
    const profile = seat.avatarProfile
    const release = await avatarDressingTurn()
    let dressed: Awaited<ReturnType<typeof dressAvatar>> = null
    try {
      dressed = await dressAvatar(avatar, seat, profile, playerId, stillWanted)
    } finally {
      release()
    }
    if (!dressed) {
      disposeAvatarAssetInstance(avatar)
      return
    }

    detachRiggedAvatar(seat)
    const { style } = dressed
    seat.avatar = { ...avatar, materials: style.materials }
    seat.avatarStyle = style
    seat.face = dressed.face
    seat.skinBaseColor = style.skinColor ? style.skinColor.clone() : null
    seat.avatarMount.add(avatar.root)
    seat.avatarMount.position.set(0, AVATAR_SEAT_LIFT, 0)
    seat.anchorsFromRig = false
    seat.riggedAccessories = dressed.accessories
    seat.bling = dressed.bling
    if (getAvatarAppearanceKey(profile) !== getAvatarAppearanceKey(seat.avatarProfile)) {
      // The look changed while it was being dressed: the accessories follow (see syncSeatAppearance).
      disposeAvatarAccessorySet(seat.riggedAccessories)
      seat.riggedAccessories = createRiggedAvatarAccessories(avatar.root, avatar.bones, { ...seat.avatarProfile, seed: playerId })
      applyAvatarAccessoryFabrics(seat.riggedAccessories)
    }
    if (seat.bling) {
      avatar.model.traverse(object => {
        if (seat.blingJawMesh) return
        const mesh = object as THREE.Mesh
        const dict = mesh.morphTargetDictionary
        if (mesh.isMesh && dict && typeof dict['AK_25_JawOpen'] === 'number') {
          seat.blingJawMesh = mesh
          seat.blingJawIdx = dict['AK_25_JawOpen']
          seat.blingUpperLipL = dict['AK_48_MouthUpperUpLeft']
          seat.blingUpperLipR = dict['AK_49_MouthUpperUpRight']
          seat.blingLowerLipL = dict['AK_34_MouthLowerDownLeft']
          seat.blingLowerLipR = dict['AK_35_MouthLowerDownRight']
        }
      })
    }
    avatar.model.traverse(object => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.renderOrder = 2
      // Lenses and hair fringes: both sides in one draw. In two, three looks their program up
      // again for each side of each player on every frame.
      const material = mesh.material as THREE.Material
      if (material.transparent && material.side === THREE.DoubleSide) material.forceSinglePass = true
    })
    seat.avatarMixer = new THREE.AnimationMixer(avatar.model)
    seat.avatarLoadStatus = 'loaded'
    seat.avatarRetryAt = 0
    seat.avatarFailureCount = 0
    seat.fallbackAvatar.visible = false
    applySeatFoldVisualState(seat)
    startAvatarIdle(seat)
    if (runtime.shaders.deferred) {
      // The avatar shaders take seconds to link (2-4 s each on Windows). Start
      // the links, keep the stand-in mannequin up, and show the person on the
      // first frame after they are done: nobody's table freezes when a player
      // sits down.
      const avatarRoot = avatar.root
      avatarRoot.visible = false
      seat.fallbackAvatar.visible = true
      runtime.shaders.start(seat.root)
      runtime.shaders.whenLinked(() => {
        if (runtime.disposed || seat.avatar?.root !== avatarRoot) return
        primeSkinnedBounds(avatarRoot)
        avatarRoot.visible = true
        seat.fallbackAvatar.visible = false
        // First draw uploads the model's textures: keep that out of the frame budget.
        runtime.frameBudget.settle((performance.now() - runtime.startTime) / 1000)
      })
    } else {
      // Only the new avatar's programs: recompiling the whole room (every
      // hidden prop flipped on) on each join was a long synchronous GPU stall,
      // enough on weak integrated GPUs to trip a driver reset (a black canvas).
      precompileObject(runtime.renderer, seat.root, runtime.scene, runtime.camera, runtime.postFx)
      // The load + compile is a one-off stall; keep it out of the frame budget.
      runtime.frameBudget.settle((performance.now() - runtime.startTime) / 1000)
    }
    updateAvatarDiagnostics(runtime)
  } catch (error) {
    if (runtime.disposed || seat.avatarGeneration !== generation) return
    console.warn(`Unable to load rigged avatar ${modelKey}; keeping the current safe fallback.`, error)
    seat.avatarLoadStatus = 'failed'
    seat.avatarFailureCount += 1
    seat.avatarRetryAt = performance.now() + getAvatarRetryDelayMs(seat.avatarFailureCount)
    // When a profile changes while an older model is already live, retain the
    // healthy instance until the requested replacement succeeds.
    seat.fallbackAvatar.visible = seat.avatar === null
    updateAvatarDiagnostics(runtime)
  }
}

function syncSeatAppearance(
  seat: SeatRuntime,
  profile: ThreePlayerView['avatarProfile']
) {
  const nextAppearanceKey = getAvatarAppearanceKey(profile)
  const appearanceChanged = seat.appearanceKey !== nextAppearanceKey
  seat.avatarProfile = profile

  if (!appearanceChanged) return

  disposeAvatarAccessorySet(seat.fallbackAccessories)
  seat.fallbackAccessories = createFallbackAvatarAccessories(
    seat.head,
    seat.fallbackAvatar,
    profile,
    Boolean(profile.realisticPerson)
  )

  // A model swap loads asynchronously. Keep accessories calibrated to the
  // mounted model until its replacement is ready instead of briefly attaching
  // the new model's offsets to the old skeleton.
  if (!seat.avatar || seat.avatar.modelKey === profile.modelKey) {
    disposeAvatarAccessorySet(seat.riggedAccessories)
    seat.riggedAccessories = seat.avatar
      ? createRiggedAvatarAccessories(seat.avatar.root, seat.avatar.bones, { ...profile, seed: seat.playerId })
      : null
    applyAvatarAccessoryFabrics(seat.riggedAccessories)
  }
  seat.appearanceKey = nextAppearanceKey
}

/** Hole cards: each card's flight, the stagger between seats and the flip. */
const DEAL_STEP_SECONDS = 0.05
const DEAL_FLIGHT_SECONDS = 0.36
/** The hero's own table cards turn on the old quick ease (the showdown flip is for opponents' reveals). */
const HERO_CARD_FLIP_SECONDS = 0.35

/** Seats in dealing order: clockwise, starting left of the button. */
function getDealOrder(players: readonly ThreePlayerView[]) {
  const dealer = players.find(player => player.isDealer)?.visualSeat ?? -1
  const dealt = players
    .filter(player => player.hasCards)
    .map(player => ({ id: player.id, rank: (player.visualSeat - dealer - 1 + 16) % 8 }))
    .sort((left, right) => left.rank - right.rank)
  return new Map(dealt.map((entry, index) => [entry.id, index]))
}

interface SeatDealInfo {
  handNumber?: number
  /** This seat's place in the dealing order and how many seats are dealt in. */
  order: number
  count: number
  /** The dealer is physically dealing: when each card leaves their hand, and where from (world XZ). */
  dealer?: { timing: DealTiming; x: number; z: number }
  /** The top of the deck where it lies (world). */
  deckTop?: THREE.Vector3
  /** A changed place at the table is slid to (not under reduced motion, nor on the first look). */
  glide?: boolean
  /** Seconds until they do: someone getting up is stepping clear of the place first. */
  glideWait?: number
}

function syncSeat(seat: SeatRuntime, player: ThreePlayerView, now: number, deal: SeatDealInfo = { order: 0, count: 1 }, heroHands: FirstPersonHands | null = null) {
  if (seat.visualSeat !== player.visualSeat) {
    const from = seat.root.position.clone()
    const yawFrom = seat.root.rotation.y
    const stackFrom = seat.stack.group.position.clone()
    seat.shift = undefined
    setSeatPosition(seat, player.visualSeat)
    if (deal.glide && !player.isHero && seat.root.visible) {
      seat.shift = { from, to: seat.root.position.clone(), yawFrom, yawTo: seat.root.rotation.y, stackFrom, stackTo: seat.stack.group.position.clone(), startedAt: now + (deal.glideWait ?? 0) }
      stepSeatShift(seat, now)
    }
  }
  updateRealisticSuitSeat(seat.avatarStyle, player.avatarProfile.outfit ?? seat.visualSeat)
  // Desktop is framed from the local player's chair. Their physical avatar would
  // sit between the camera and their DOM-rendered hole cards, so keep that seat
  // out of the 3D scene while retaining its readable fixed hand and stack HUD.
  seat.root.visible = !player.isHero && !seat.linkHold && !isSeatWaiting(seat)
  seat.isHero = player.isHero

  seat.acting = player.isActing
  // (The hero's own win waits for the pot to set off: their hands rake it in, see renderFrame.)
  seat.heroWon = player.isHero && player.isWinner
  if (!player.isHero) seat.winner = player.isWinner
  else if (!player.isWinner) seat.winner = false
  seat.folded = player.isOutOfHand
  seat.keepFoldedCardsVisible = player.visibleCards.length > 0
  seat.actionCue = player.actionCue
  seat.wagerIntensity = player.wagerIntensity
  syncSeatAppearance(seat, player.avatarProfile)

  const drinks = player.drinks
  seat.drunkLevel = drinks?.level ?? 0
  seat.passedOut = drinks?.passedOut ?? false
  const lastDrink = drinks?.lastDrink ?? null
  if (lastDrink && lastDrink.id !== seat.drinkId) {
    seat.drinkId = lastDrink.id
    seat.drinkStartedAt = now
    emitDrinkSound(lastDrink.kind, seat.root.position.x, seat.root.position.z)
    if (!seat.drinkProp || seat.drinkProp.kind !== lastDrink.kind) {
      disposeDrinkProp(seat.drinkProp)
      seat.drinkProp = createDrinkProp(lastDrink.kind)
      seat.root.parent?.add(seat.drinkProp.group)
    }
  }

  seat.playback = advanceActionPlaybackState(
    seat.playback,
    player.actionKey,
    player.actionCue,
    now * 1000
  )
  // Heard as it is seen: a fold's cards hit the felt, a check's knuckles knock (lib/audio/tableSoundBus.ts).
  if (player.actionKey && seat.actionKey !== player.actionKey) {
    const profile = getPokerActionMotionProfile(player.actionCue, { actionKey: player.actionKey, playerId: player.id, wagerIntensity: player.wagerIntensity })
    if (player.actionCue === 'fold' && player.isHero) {
      // The hero's fingers let go on their own gesture's clock (firstPersonHandPose poseFold's tempo).
      const own = heroHands ? getHeroActionStyle(heroHands, 'fold') : null
      const tempo = getHeroFoldTempo(own ? { foldStyle: own.fold, pace: own.pace } : profile)
      emitFoldSound(seat.root.position.x, seat.root.position.z, HERO_FOLD_RELEASE_AT / tempo, 0.5 / tempo)
    } else if (player.actionCue !== 'fold' || !seat.avatar) {
      // (A rigged seat's fold is heard from animateSeat, once it has picked how it folds.)
      emitSeatActionSound(player.actionCue, seat.root.position.x, seat.root.position.z, ((player.isHero && heroHands ? getHeroActionStyle(heroHands, 'check')?.check : null) ?? profile.checkStyle) !== 'single' && (player.isHero || profile.checkStyle === 'double'))
    }
  }
  seat.actionKey = player.actionKey

  // A fresh deal: first cards, or a new hand while last hand's cards are still
  // on the felt (they used to just flip face-down in place).
  const newHand = deal.handNumber !== undefined && seat.dealtHand !== undefined && seat.dealtHand !== deal.handNumber
  if (player.hasCards && (!seat.hadCards || newHand)) {
    seat.dealStartedAt = now
    seat.mucked = false
    seat.muckPose = undefined
    seat.cards.userData.taken = false
    // One card per seat per round, clockwise from the button. A dealer avatar
    // reaches for the deck first and pitches at its own pace (dealerDeal.ts).
    const timing = deal.dealer?.timing ?? { lead: 0, step: DEAL_STEP_SECONDS }
    seat.dealDelays = [
      getHoleCardDelay(deal.order, 0, deal.count, timing),
      getHoleCardDelay(deal.order, 1, deal.count, timing),
    ]
    seat.dealOrder = deal.order
    seat.dealCount = deal.count
    seat.dealOrigins = [null, null]
    // Which way (and how much) each card spins as it is pitched: the same on every client.
    seat.cards.userData.dealSeed = hashMotionSeed(`${seat.playerId}:${deal.handNumber ?? 0}`)
    seat.dealFlight = deal.dealer
      ? getDealFlightSeconds(Math.hypot(seat.root.position.x - deal.dealer.x, seat.root.position.z - deal.dealer.z), DEAL_FLIGHT_SECONDS)
      : DEAL_FLIGHT_SECONDS
    // Nobody's hand to leave: they come off the top of the deck where it lies.
    if (!deal.dealer && deal.deckTop) {
      const off = toSeatLocal(seat, deal.deckTop.x, deal.deckTop.y, deal.deckTop.z)
      const spot = seat.anchors.cards
      seat.cards.userData.dealFrom = [off[0], off[1] - spot[1] + 0.02, off[2] - spot[2]]
    }
    emitHoleDealSound(seat.dealDelays[0], seat.dealDelays[1], seat.root.position.x, seat.root.position.z, seat.dealFlight)
    // The new cards arrive face down; never flip the old faces in place.
    seat.flipAnim = undefined
    seat.cardMeshes.forEach(card => { card.userData.flip = Math.PI })
  }
  if (player.hasCards && deal.handNumber !== undefined) seat.dealtHand = deal.handNumber
  seat.hadCards = player.hasCards
  seat.peeking = Boolean(player.isPeeking)
  seat.stickyText = player.stickyNote?.text ?? ''
  seat.cards.visible = player.hasCards && (
    !player.isOutOfHand || seat.keepFoldedCardsVisible
  )

  applySeatFoldVisualState(seat)

  const slots = getThreeVisibleCardSlots(player.showCards, player.visibleCards)
  ;[slots.left, slots.right].forEach((card, index) => {
    const holeCard = seat.holeCards[index]
    if (holeCard) setCardFace(holeCard, card ? { rank: card.rank, suit: card.suit } : null)
  })

  const ringColor = player.isWinner ? '#ffd46b' : player.isActing ? '#7fd0ff' : '#39c795'
  seat.ring.material.color.set(ringColor)
  seat.ring.material.emissive.set(ringColor)
}

const OUTFIT_HATS = ['none', 'fedora', 'cowboy', 'beanie', 'visor', 'crown'] as const
const OUTFIT_JACKETS = ['none', 'tuxedo', 'leather', 'varsity', 'western', 'smoking'] as const
const OUTFIT_MODELS = ['business_man', 'casual', 'hoodie', 'worker', 'punk', 'adventurer'] as const

/**
 * Bots often share a look. For display only, nudge any repeated model+outfit
 * combination to a different model/hat/jacket so the table never has clones.
 */
function withDistinctOutfits(players: ThreePlayerView[]): ThreePlayerView[] {
  const used = new Set<string>()
  const usedModels = new Map<string, number>()
  return players.map((player, index) => {
    // The server already keeps the looks it draws apart.
    if (player.avatarProfile.outfit !== undefined) return player
    let profile = player.avatarProfile
    const keyOf = (candidate: typeof profile) => `${candidate.modelKey}|${candidate.hat}|${candidate.jacket}|${candidate.glasses}`
    let attempt = 0
    while ((used.has(keyOf(profile)) || (usedModels.get(profile.modelKey) ?? 0) >= 2) && attempt < 12) {
      attempt += 1
      const model = OUTFIT_MODELS[(OUTFIT_MODELS.indexOf(profile.modelKey as typeof OUTFIT_MODELS[number]) + attempt) % OUTFIT_MODELS.length]!
      profile = {
        ...profile,
        modelKey: model as typeof profile.modelKey,
        hat: OUTFIT_HATS[(index + attempt) % OUTFIT_HATS.length] as typeof profile.hat,
        jacket: OUTFIT_JACKETS[(index * 2 + attempt) % OUTFIT_JACKETS.length] as typeof profile.jacket,
      }
    }
    used.add(keyOf(profile))
    usedModels.set(profile.modelKey, (usedModels.get(profile.modelKey) ?? 0) + 1)
    return profile === player.avatarProfile ? player : { ...player, avatarProfile: profile }
  })
}

/** Takes a seat out of the scene for good. */
function retireSeat(runtime: SceneRuntime, seat: SeatRuntime) {
  seat.avatarGeneration += 1
  detachRiggedAvatar(seat)
  runtime.scene.remove(seat.root)
  seat.stack.group.removeFromParent()
  // The stack's chip proxies live in a module-wide set the instancer walks
  // every frame: drop them, or every leave adds ~50 dead chips forever.
  releaseChipProxies(seat.stack.chipMeshes)
  seat.holeCards.forEach(disposeCardMesh)
  seat.root.add(seat.dealerButton)
  disposeObject(seat.root)
}

/** A new player is not shown until their body is in (no stand-in in the chair), then they walk in and sit down. */
function isSeatWaiting(seat: SeatRuntime) {
  return seat.move !== undefined && !seat.move.leaving && Number.isNaN(seat.move.startedAt)
}

/** They come in from (and leave to) the dark past the edge of the view, on their own side of the room. */
function getWalkStart(seat: SeatRuntime) {
  const [x, , z] = TABLE_SEAT_POSITIONS[(seat.visualSeat >= 0 && seat.visualSeat <= 7 ? seat.visualSeat : 0) as TableVisualSeat]
  const far = z < -2
  const out = toSeatLocal(seat, (x < 0 ? -1 : 1) * (far ? 11 : 10.5), 0, far ? -6.2 : z - 1.5)
  return { x: out[0], z: out[2] }
}

/** Longest wait for a new player's body before they simply appear as they are. */
const ARRIVE_WAIT_SECONDS = 8
/** Starts a waiting arrival once the body is there. False while there is nothing to show or animate yet. */
function stepSeatMove(seat: SeatRuntime, time: number): boolean {
  const move = seat.move
  if (!move || !Number.isNaN(move.startedAt)) return true
  if (seat.avatarLoadStatus === 'loaded' && seat.avatar && !seat.linkHold && !seat.fallbackAvatar.visible) {
    // (Measured in the chair first, unseen: the arms and the walk are laid out from the seated body.)
    if (!seat.anchorsFromRig) return true
    move.startedAt = time
  } else if (time - move.askedAt > ARRIVE_WAIT_SECONDS || seat.avatarLoadStatus === 'failed') {
    seat.move = undefined
  } else {
    seat.root.visible = false
    return false
  }
  seat.root.visible = !seat.isHero && !seat.linkHold
  return true
}

/** When the table makes room (someone joined or left) everybody shuffles round in their chair instead of jumping. */
const SHIFT_SECONDS = 1.1
/** One who leaves is out from between the chairs after this long. */
const LEAVER_CLEAR_SECONDS = 1.7
function stepSeatShift(seat: SeatRuntime, time: number) {
  const shift = seat.shift
  if (!shift) return
  const t = THREE.MathUtils.clamp((time - shift.startedAt) / SHIFT_SECONDS, 0, 1)
  const k = THREE.MathUtils.smootherstep(t, 0, 1)
  const place = (object: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) => {
    // Round the table, not across it.
    const a = Math.atan2(from.z, from.x)
    const sweep = Math.atan2(Math.sin(Math.atan2(to.z, to.x) - a), Math.cos(Math.atan2(to.z, to.x) - a))
    const radius = THREE.MathUtils.lerp(Math.hypot(from.x, from.z), Math.hypot(to.x, to.z), k)
    object.position.set(Math.cos(a + sweep * k) * radius, THREE.MathUtils.lerp(from.y, to.y, k), Math.sin(a + sweep * k) * radius)
  }
  place(seat.root, shift.from, shift.to)
  place(seat.stack.group, shift.stackFrom, shift.stackTo)
  const turn = Math.atan2(Math.sin(shift.yawTo - shift.yawFrom), Math.cos(shift.yawTo - shift.yawFrom))
  seat.root.rotation.y = shift.yawFrom + turn * k
  seat.stack.group.rotation.y = seat.root.rotation.y
  if (t >= 1) {
    seat.root.position.copy(shift.to)
    seat.stack.group.position.copy(shift.stackTo)
    seat.root.rotation.y = seat.stack.group.rotation.y = shift.yawTo
    seat.shift = undefined
  }
}

function syncPlayers(runtime: SceneRuntime, view: ThreeTableViewModel) {
  const now = (performance.now() - runtime.startTime) / 1000
  const activeIds = new Set(view.players.map(player => player.id))

  for (const [playerId, seat] of runtime.seats) {
    if (activeIds.has(playerId)) continue
    runtime.seats.delete(playerId)
    const overlay = runtime.overlayElements.get(playerId)
    if (overlay) unobservePlateBox(overlay)
    runtime.overlayElements.delete(playerId)
    // They get up and walk off (their chips and cards are gone with them); then the seat is taken apart.
    if (!seat.isHero && !runtime.reducedMotion && seat.root.visible && seat.avatar && !seat.passedOut && runtime.leaving.length < 3) {
      seat.move = { startedAt: now, askedAt: now, leaving: true, start: getWalkStart(seat) }
      seat.hadCards = false
      seat.acting = false
      seat.winner = false
      seat.peeking = false
      seat.dealerButton.visible = false
      seat.stack.group.removeFromParent()
      releaseChipProxies(seat.stack.chipMeshes)
      runtime.leaving.push(seat)
    } else retireSeat(runtime, seat)
  }

  // The last hand's cards are still out (a hand over too fast to take them in): they slide home now.
  const dealtHand = runtime.deckHand
  if (view.handNumber !== undefined && dealtHand !== undefined && dealtHand !== view.handNumber && dealtHand !== runtime.deck.hand && !runtime.reducedMotion) {
    for (const seat of runtime.seats.values()) {
      if (!seat.isHero && seat.root.visible && seat.cards.visible) leaveStrays(runtime.deck, seat.holeCards, now)
    }
    if (runtime.firstPersonHands.root.visible) leaveStrays(runtime.deck, runtime.firstPersonHands.cards, now)
  }
  runtime.deckHand = view.handNumber
  const hasWinner = view.players.some(player => player.isWinner)
  const dealOrder = getDealOrder(view.players)
  // The dealer deals by hand when they can (a loaded rig, awake, in the hand);
  // otherwise the cards launch from the deck point as before.
  const dealerSeat = findDealingSeat(view.players, runtime.seats, runtime.reducedMotion, isDealerRigLoaded)
  const dealerInfo = dealerSeat
    ? { timing: getHoleDealTiming(dealOrder.size, true), x: dealerSeat.root.position.x, z: dealerSeat.root.position.z }
    : undefined
  const distinctPlayers = withDistinctOutfits(view.players)
  const overrides = runtime.avatarOverrides
  const displayPlayers = overrides && overrides.size > 0
    ? distinctPlayers.map(player => {
        const override = overrides.get(player.id)
        return override ? { ...player, avatarProfile: { ...player.avatarProfile, ...override } } : player
      })
    : distinctPlayers
  for (const player of displayPlayers) {
    let seat = runtime.seats.get(player.id)
    if (!seat) {
      seat = createSeatRuntime(player, now)
      runtime.seats.set(player.id, seat)
      runtime.scene.add(seat.root)
      // Someone new at a table we are already sitting at (and no cards on the way to them): they walk in.
      if (runtime.syncedPhase !== null && !player.isHero && !player.hasCards && !runtime.reducedMotion) {
        seat.move = { startedAt: Number.NaN, askedAt: now, leaving: false, start: getWalkStart(seat) }
      }
      runtime.scene.add(seat.stack.group)
      if (runtime.shaders.deferred) {
        // The first seat brings shaders the room may not have linked yet (the
        // stand-in mannequin's): start them now. While the room is still
        // warming up that is all it takes (nothing is drawn until every link
        // is done). Once it is drawing, keep the new seat undrawn for the
        // moment its links take; later seats appear on the next frame.
        const heldSeat = seat
        runtime.shaders.start(heldSeat.root)
        if (runtime.shaders.warm) {
          heldSeat.linkHold = true
          runtime.shaders.whenLinked(() => {
            heldSeat.linkHold = false
            if (runtime.seats.get(heldSeat.playerId) === heldSeat) heldSeat.root.visible = !heldSeat.isHero
          })
        }
      }
    }
    syncSeat(seat, player, now, {
      handNumber: view.handNumber,
      order: dealOrder.get(player.id) ?? 0,
      count: Math.max(1, dealOrder.size),
      dealer: dealerInfo,
      deckTop: runtime.board.deckTop,
      glide: runtime.syncedPhase !== null && !runtime.reducedMotion,
      glideWait: runtime.leaving.some(seat => seat.move?.startedAt === now) ? LEAVER_CLEAR_SECONDS : 0,
    }, runtime.firstPersonHands)
    setSeatSocialStats(seat.social, player, view)
    // Personal chip stack: sized against the starting stack, from one short
    // column up to a chip tower. Winnings drop in once the payout has landed.
    const startingStack = view.startingStack > 0 ? view.startingStack : Math.max(1, view.bigBlind) * 100
    const grew = player.stack > seat.lastStackAmount
    // Winnings start stacking as the first payout chips land (the stack update
    // can arrive a beat after the payout started).
    // (A payout that starts in this same sync books each chip itself: planPayoutLandings.)
    const landing = runtime.pot.payoutStagger * 0.4 + runtime.pot.payoutFlight
    const paying = runtime.pot.payoutKey.split(',').includes(player.id)
    // Raked in by the hero's hands, the chips reach the stack at the end of the draw.
    const raked = paying && runtime.pot.payoutRaked[runtime.pot.payoutKey.split(',').indexOf(player.id)] === true
    const foldWin = isFoldWinSync(runtime, view)
    // A bet's chips stay on the stack until the hand has hold of them.
    const leaveDelay = grew || runtime.reducedMotion ? 0
      : isWagerAction(player.actionCue) && runtime.wagers.get(player.id)?.actionKey !== player.actionKey ? getWagerDepartSeconds(player) + (player.isHero ? getHeroReachDelay(runtime.firstPersonHands) : 0)
        : getBlindWait(runtime, view, player) ?? 0
    const delay = !grew ? leaveDelay : paying
      ? Math.max(0, runtime.pot.payoutStartedAt + (raked ? HERO_RAKE.pullFrom + HERO_RAKE.pullSeconds : landing) - now)
      : player.isWinner ? landing + (foldWin ? FOLD_WIN_LEAD_SECONDS : 0) : 0
    seat.stackFx.sync(player.stack, startingStack, now, {
      delay,
      leaveDelay,
      // The hero's own stack sits just below the camera: keep it low.
      maxLevels: player.isHero ? HERO_STACK_MAX_LEVELS : OPPONENT_STACK_MAX_LEVELS,
      standShort: player.isHero,
      reducedMotion: runtime.reducedMotion,
    })
    seat.lastStackAmount = player.stack
    seat.stackCount = seat.stackFx.count
    seat.stack.group.visible = true
    // Anyone who reached the showdown and didn't win reacts to the loss.
    seat.loser = hasWinner && !player.isWinner && !player.isOutOfHand && player.hasCards

    // A realistic body also reloads when the player's person changes (a new pick, or a twin resolved).
    const wantPerson = player.avatarProfile.realisticPerson
    const personChanged = Boolean(wantPerson) && seat.avatarLoadStatus === 'loaded' && Boolean(seat.avatar) &&
      isRealisticAvatarRig(seat.avatar!.root) && !isAvatarFileOf(seat.avatar!.path, ROCKETBOX_AVATAR_MODELS[wantPerson!].path)
    const avatarKeyChanged = seat.requestedAvatarKey !== player.avatarProfile.modelKey || personChanged
    const retryReady = seat.avatarLoadStatus === 'failed' && performance.now() >= seat.avatarRetryAt
    if (
      !player.isHero &&
      (avatarKeyChanged || seat.avatarLoadStatus === 'idle' || retryReady)
    ) {
      void requestRiggedAvatar(runtime, player.id, seat, player.avatarProfile.modelKey)
    }
  }

  // A fresh hole-card deal this sync: the dealer's hands follow the same clock.
  if (dealerSeat) {
    const recipients = [...runtime.seats.values()]
      .filter(seat => seat.hadCards && seat.dealStartedAt === now && seat.dealOrder !== undefined)
      .sort((left, right) => (left.dealOrder ?? 0) - (right.dealOrder ?? 0))
    if (recipients.length > 0) runtime.dealer = createHoleDeal(dealerSeat, recipients, now)
  }

  updateAvatarDiagnostics(runtime)
}

/**
 * The deck each frame: when the next hand is due, everything on the table is taken in and the next
 * dealer shuffles; then the deck is laid out for the card batch (tableDeck.ts).
 */
function animateTableDeck(
  runtime: SceneRuntime, view: ThreeTableViewModel,
  highlighted: ReadonlyArray<{ rank: string; suit: ThreeCardView['suit'] }>,
  time: number, delta: number, reducedMotion: boolean
) {
  const deck = runtime.deck
  const dealerId = view.players.find(player => player.isDealer)?.id
  const dealer = (dealerId && runtime.seats.get(dealerId)) || null
  const over = view.phase === 'between_hands'
  if (!over) deck.dueHand = null
  else if (deck.dueHand !== view.handNumber) {
    deck.dueHand = view.handNumber ?? null
    // Same rule as the server's (partykit/room.ts getAutoStartDelayMs). Not when we only just walked in: who knows how long it has been.
    const shown = view.players.filter(player => player.hasCards && player.status !== 'folded').length
    const pause = Math.max(view.autoStartDelay ?? 7000, shown > 1 ? getShowdownMinimumDurationMs(shown) : 0) / 1000
    deck.dueAt = runtime.deckPhase === 'in_hand' ? time + pause : Number.POSITIVE_INFINITY
    deck.earliestAt = time + GATHER_EARLIEST_SECONDS
  }
  runtime.deckPhase = view.phase
  // The next dealer takes the cards in; when that is the hero and their hands are not free to shuffle, the
  // last dealer does it, and the deck comes over with the button.
  const coming = over ? runtime.seats.get(getNextDealer(view.players) ?? '') ?? dealer : dealer
  const hands = runtime.firstPersonHands
  const taking = over && deck.hand === view.handNumber
  const heroShuffles = Boolean(coming?.isHero) && !reducedMotion && (taking ? deck.heroShuffles : canHeroShuffle(hands) && deck.dueAt - Math.max(time, deck.earliestAt) > GATHER_SECONDS + HERO_SHUFFLE_MIN_SECONDS + 0.1)
  const next = coming?.isHero && dealer && !dealer.isHero && !heroShuffles ? dealer : coming
  const lead = heroShuffles ? GATHER_SECONDS + HERO_SHUFFLE_SECONDS + 0.15 : GATHER_LEAD_SECONDS
  if (over && !view.runItTwice && deck.hand !== view.handNumber && view.handNumber !== undefined && !reducedMotion &&
    time >= deck.dueAt - lead && time >= deck.earliestAt && time < deck.dueAt &&
    !view.communityCards.some(card => card.rabbit)) {
    startGather(deck, view.handNumber, time, runtime.seats.values(), next, runtime.firstPersonHands.root.visible ? runtime.firstPersonHands.cards : [])
    syncBoardFromView(runtime, view, highlighted)
    if (next && !next.isHero && next.avatar && !next.passedOut && !view.players.find(player => player.id === next.playerId)?.awayLabel) {
      runtime.dealer = createShuffle(next, time, GATHER_SECONDS, SHUFFLE_SECONDS)
    }
    if (heroShuffles && startHeroShuffle(hands, deck.shuffleAt, deck.dueAt - deck.shuffleAt - 0.1)) {
      deck.heroShuffles = true
      deck.shuffleSeconds = HERO_SHUFFLE_SECONDS / hands.shuffle.rate
    }
    emitTableSound('card_slide', 0.05, 0.6, BOARD_Z)
    emitTableSound('card_flip', 0.62, BOARD_XS[0] ?? 0, BOARD_Z)
    for (const at of deck.heroShuffles ? [HERO_SHUFFLE.riffle[0], HERO_SHUFFLE.riffle[0] + 0.3, HERO_SHUFFLE.fall[0]] : [0.31]) emitTableSound('card_slide', GATHER_SECONDS + 0.04 + at / (deck.heroShuffles ? hands.shuffle.rate : 1), deck.position.x, deck.position.z)
  }
  const live = runtime.dealer
  const dealing = live !== null && live.kind !== 'shuffle' && live.seatId === dealerId
  let out = 0
  for (const seat of runtime.seats.values()) {
    if (seat.isHero) out += seat.hadCards ? 2 : 0
    else if (seat.cards.visible) for (const card of seat.cardMeshes) if (card.visible) out += 1
  }
  for (const slot of runtime.board.slots) if (slot.card.group.visible && time >= slot.dealtAt) out += 1
  for (const burn of runtime.board.burns) if (burn.card.group.visible && time >= burn.launchAt) out += 1
  updateTableDeck(deck, { time, delta, reducedMotion, handNumber: view.handNumber, dealer, nextDealer: next, dealing, out, camera: runtime.camera, inHands: hands.shuffle.held })
  hands.shuffle.spot.copy(deck.position)
  hands.shuffle.size = deck.size
  // The board and the burns come from the deck and go back to it.
  const board = runtime.board
  board.sweepTo.position.copy(deck.position)
  board.sweepTo.yaw = deck.yaw
  board.sweepTo.size = deck.size
  board.deckTop.copy(deck.position)
  board.deckTop.y += 0.015 + 0.3 * deck.size
  if (dealer && board.burnCount === 0 && !deckBurnsOut(board)) {
    // Beside the deck, toward the middle.
    dealer.root.updateWorldMatrix(true, false)
    if (dealer.isHero) board.burnPile.position.set(-1.25, 0, dealer.anchors.tap[2] - 0.45)
    else board.burnPile.position.set(-0.4, 0, dealer.cardLocalZ - 0.52)
    dealer.root.localToWorld(board.burnPile.position)
    board.burnPile.yaw = dealer.root.rotation.y + 0.2
  }
  // The card about to go is in the dealer's fingertips.
  if (dealing && dealer && !dealer.isHero && !reducedMotion) {
    const pose = dealer.dealPose
    if (pose && pose.weight > 0.6 && pose.index < live.schedule.cards.length && Math.max(pose.pinch, pose.cock) > 0.25 && getDealerTipWorld(dealer, dealReleaseWorld)) {
      holdNextCard(deck, dealReleaseWorld, dealer.root.rotation.y, HOLE_CARD_WIDTH, pose.cock)
    }
  }
}

/**
 * The dealer button is pushed round the table to its next owner: along the felt inside everyone's
 * cards, off with a shove and braked by the cloth, turning a little and ending the right way up.
 */
function animateDealerPuck(runtime: SceneRuntime, view: ThreeTableViewModel, time: number, reducedMotion: boolean) {
  const owner = view.players.find(player => player.isDealer)
  const seat = owner ? runtime.seats.get(owner.id) : undefined
  const puck = runtime.puck
  if (!seat) {
    for (const other of runtime.seats.values()) other.dealerButton.visible = false
    puck.owner = ''
    return
  }
  if (puck.owner !== seat.playerId) {
    puck.from = puck.owner && !reducedMotion ? puck.at.clone() : null
    puck.owner = seat.playerId
    puck.startedAt = time
    for (const other of runtime.seats.values()) other.dealerButton.visible = other === seat
    if (puck.from) emitTableSound('card_slide', 0, seat.root.position.x * 0.7, seat.root.position.z * 0.7)
  }
  const button = seat.dealerButton
  if (button.parent !== runtime.scene) runtime.scene.add(button)
  const to = seat.dealerSpot
  puck.at.copy(to)
  let turn = 0
  if (puck.from) {
    // Round the table's own oval, the short way.
    const angle = (point: THREE.Vector3) => Math.atan2(point.z / TABLE_FELT_SEMI_AXIS_Z, point.x / TABLE_FELT_SEMI_AXIS_X)
    const reach = (point: THREE.Vector3) => Math.hypot(point.z / TABLE_FELT_SEMI_AXIS_Z, point.x / TABLE_FELT_SEMI_AXIS_X)
    const start = angle(puck.from)
    const sweep = Math.atan2(Math.sin(angle(to) - start), Math.cos(angle(to) - start))
    const t = (time - puck.startedAt) / Math.min(1.25, 0.6 + Math.abs(sweep) * 0.32)
    if (t >= 1) puck.from = null
    else {
      const slide = feltSlide(t)
      const at = start + sweep * slide
      const radius = THREE.MathUtils.lerp(reach(puck.from), reach(to), slide)
      puck.at.set(Math.cos(at) * radius * TABLE_FELT_SEMI_AXIS_X, to.y, Math.sin(at) * radius * TABLE_FELT_SEMI_AXIS_Z)
      turn = (1 - slide) * -1.4 * Math.sign(sweep)
    }
  }
  button.position.copy(puck.at)
  // Upright for the hero at the near edge whichever seat holds it.
  button.rotation.y = DEALER_PUCK_YAW + turn
}

function deckBurnsOut(board: SceneRuntime['board']) {
  return board.burns.some(burn => burn.card.group.visible)
}

/** The dealer's rig is loaded (so its fingertips can be read); the hero has none and is driven by the timeline. */
function isDealerRigLoaded(seat: SeatRuntime) {
  return seat.avatarLoadStatus === 'loaded' && seat.avatar !== null
}

const CHIP_RADIUS = 0.13
/** A real clay chip is about a tenth as thick as it is wide. */
const CHIP_HEIGHT = 0.026
const CHIPS_PER_COLUMN = 5
const WAGER_CHIPS_PER_COLUMN = 9
/**
 * Tallest column the hero's own stack may build. It sits right under the camera, where a
 * chip is drawn several times the size of one across the table: a rich hero's stack shows
 * its size in its rows of towers, and stays below the board and the pot in the view.
 */
const HERO_STACK_MAX_LEVELS = 14
/**
 * Tallest column an opponent's stack may build: a chip leader's tower stands in front of
 * their chest from the hero's seat and must stop under the chin, never over the face.
 */
const OPPONENT_STACK_MAX_LEVELS = 22
/** How far right of the hero's chair their own stack sits. */
const HERO_STACK_SIDE = 1.1
/**
 * Opponents' stack offset (right of the chair) per visual seat. Each seat's
 * stack sits between its own right hole card and the next seat's cards; seat 2
 * (right toward seat 1, where the table curves hardest) has the least room.
 */
const OPPONENT_STACK_SIDES: Record<TableVisualSeat, number> = {
  0: HERO_STACK_SIDE,
  1: 0.66,
  2: 0.55,
  3: 0.58,
  4: 0.6,
  5: 0.64,
  6: 0.66,
  7: 0.66,
}
// Opponents' hole cards: HOLE_CARD_WIDTH (avatarCardHold.ts), sized to the avatars' hands.

/**
 * (Hands round 2) A card protector: one of the player's chips laid on their hole cards (players
 * whose card rest is CARD_REST_PROTECTOR, avatarAnimator.ts). A chip proxy like the stacks', so the
 * chip instancer draws it (no draw of its own). Rides on the pair, toward its far end.
 */
const PROTECTOR_SCALE = 0.55
function createCardProtector(playerId: string) {
  const materials = getSharedChipMaterials()
  const denomination = CHIP_STYLES[hashMotionSeed(`protector:${playerId}`) % 2]!
  const chip = new THREE.Mesh(getChipGeometry(), [materials[denomination * 2]!, materials[denomination * 2 + 1]!, materials[denomination * 2 + 1]!])
  chip.name = 'card-protector'
  chip.userData.denomination = denomination
  // Not a column's bottom chip: no felt contact blob (it lies on the cards).
  chip.userData.level = 1
  chip.userData.size = 0
  chip.layers.set(CHIP_PROXY_LAYER)
  chip.castShadow = false
  chip.visible = false
  chip.position.set(HOLE_CARD_SPREAD * 0.25, HOLE_CARD_STACK_GAP + 0.004 + CHIP_HEIGHT * PROTECTOR_SCALE / 2, -HOLE_CARD_LENGTH * 0.14)
  chip.rotation.y = (hashMotionSeed(`protector-yaw:${playerId}`) % 360) * Math.PI / 180
  chipProxies.add(chip)
  return chip
}

/**
 * Shows the protector while the player keeps one on their cards (pose.cardGuard), shrinking it
 * away under the hand that takes the cards to fold and before any card is turned face up.
 */
function updateCardProtector(seat: SeatRuntime, guard: number, foldT: number | null, time: number) {
  const chip = seat.cards.userData.protector as THREE.Mesh | undefined
  if (!chip) return
  let shown = !seat.isHero && !seat.folded
  for (const card of seat.holeCards) if (card.face) shown = false
  // Not before there are cards to lay it on, nor once they are being taken in.
  if (seat.cards.userData.taken || time < seat.dealStartedAt + (seat.dealDelays?.[1] ?? 0) + (seat.dealFlight ?? 0) + 0.25) shown = false
  let target = shown ? THREE.MathUtils.clamp(guard, 0, 1) : 0
  if (foldT !== null) target *= 1 - THREE.MathUtils.smoothstep(foldT, 0.12, 0.22)
  const last = Number(chip.userData.at ?? time)
  const dt = THREE.MathUtils.clamp(time - last, 0, 0.1)
  chip.userData.at = time
  const size = Number(chip.userData.size ?? 0)
  // Eased both ways (set down over about a third of a second, taken off faster): never a pop.
  const next = target < size ? Math.max(target, size - dt * 6) : Math.min(target, size + dt * 3)
  chip.userData.size = next
  chip.visible = next > 0.02
  // It settles down onto the cards as it grows in, rather than swelling in place.
  const baseY = Number(chip.userData.baseY ?? (chip.userData.baseY = chip.position.y))
  const settle = 1 - next
  chip.position.y = baseY + 0.03 * settle * settle
  chip.scale.setScalar(PROTECTOR_SCALE * Math.max(0.001, next))
}
/**
 * (Hands round 3) Idle chip tricks (avatarAnimator.ts 4d): the stack hand takes the top few chips
 * of the column nearest it, lifts them and lets them drop back, bottom chip first (a quick
 * cascade or slow clicks). The chips never leave their column, so they cannot cut through the
 * stack, the cards or the fingers. The trick chips are proxies like the stack's (the chip
 * instancer draws them, no draws of their own), laid exactly over the real top chips, which hide
 * while they are held. The room tells the animator where that column's top chip is
 * (state.chipTrickGrip), so the finger pads land on it.
 */
const CHIP_TRICK_CHIPS = 6
/** Chip tricks are skipped on the lowest render tier (set by the room's quality steps). */
let chipTricksEnabled = true
interface ChipTrickRig {
  chips: THREE.Mesh[]
  /** The stack chips the trick took (hidden while held), and where they were (stack-group space). */
  sources: THREE.Mesh[]
  from: THREE.Vector3[]
  fromQ: THREE.Quaternion[]
  startedAt: number
  kind: number
  carry: number
  count: number
  /** Dev: why the last trick was dropped. */
  abort?: string
}
const chipTrickRigs = new WeakMap<SeatRuntime, ChipTrickRig>()
const trickA = new THREE.Vector3()
const trickAxis = new THREE.Vector3()
const trickQ = new THREE.Quaternion()
/** Dev review: window.__chipTrick(visualSeat, kind?) plays a chip trick at that seat now (0 cascade, 1 clicks). */
const pendingChipTricks = new Map<number, number>()
if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
  ;(window as unknown as { __chipTrick?: (seat: number, kind?: number) => void }).__chipTrick = (seat: number, kind?: number) => {
    pendingChipTricks.set(seat, typeof kind === 'number' ? kind : Math.floor(Math.random() * CHIP_TRICK_SECONDS.length))
  }
  ;(window as unknown as { __chipTrickRigs?: unknown }).__chipTrickRigs = chipTrickRigs
}

/**
 * Dev review: window.__foldStyle(visualSeat, name, play = true) makes that seat fold in that style
 * ('flick', 'slap', 'slide', 'spin', 'reluctant'), and with play, folds now (via __seatForce; scrub
 * with __seatForce[seat].elapsedMs). __foldStyle(seat, null) clears both.
 */
const foldStyleForces = new Map<number, number>()
if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
  ;(window as unknown as { __foldStyle?: (seat: number, name: string | null, play?: boolean) => string[] }).__foldStyle = (seat, name, play = true) => {
    const forces = ((globalThis as { __seatForce?: Record<number, SeatForce> }).__seatForce ??= {})
    if (name === null) {
      foldStyleForces.delete(seat)
      delete forces[seat]
      return [...FOLD_STYLES]
    }
    const index = foldStyleIndex(name)
    if (index < 0) return [...FOLD_STYLES]
    foldStyleForces.set(seat, index)
    if (play) forces[seat] = { cue: 'fold' }
    return [...FOLD_STYLES]
  }
}

function createChipTrickRig(seat: SeatRuntime): ChipTrickRig {
  const materials = getSharedChipMaterials()
  const chips: THREE.Mesh[] = []
  for (let index = 0; index < CHIP_TRICK_CHIPS; index += 1) {
    const chip = new THREE.Mesh(getChipGeometry(), [materials[0]!, materials[1]!, materials[1]!])
    chip.name = 'chip-trick'
    chip.userData.denomination = 0
    // Never a column's bottom chip on the felt: no contact blob.
    chip.userData.level = 1
    chip.layers.set(CHIP_PROXY_LAYER)
    chip.castShadow = false
    chip.visible = false
    chip.matrixAutoUpdate = true
    seat.stack.group.add(chip)
    chipProxies.add(chip)
    chips.push(chip)
  }
  return { chips, sources: [], from: [], fromQ: [], startedAt: Number.NEGATIVE_INFINITY, kind: 0, carry: 0, count: 0 }
}

function releaseChipTrickSources(rig: ChipTrickRig, show: boolean) {
  if (show) for (const source of rig.sources) source.visible = true
  rig.sources.length = 0
}

/** The column (of at least two chips) nearest `near` (stack-group space): up to `want` of its top chips, top first, never its bottom one. */
function takeChipTrickSources(seat: SeatRuntime, rig: ChipTrickRig, near: THREE.Vector3, want: number) {
  rig.sources.length = 0
  rig.from.length = 0
  rig.fromQ.length = 0
  // Columns: chips standing over the same spot (a stack leans a little, so a loose match).
  const columns: THREE.Mesh[][] = []
  for (const chip of seat.stack.chipMeshes) {
    if (!chip.visible) continue
    const column = columns.find(entry => Math.hypot(entry[0]!.position.x - chip.position.x, entry[0]!.position.z - chip.position.z) < CHIP_RADIUS * 0.8)
    if (column) column.push(chip)
    else columns.push([chip])
  }
  let best: THREE.Mesh[] | null = null
  let bestDistance = Infinity
  for (const column of columns) {
    if (column.length < 2) continue
    const distance = Math.hypot(column[0]!.position.x - near.x, column[0]!.position.z - near.z)
    if (distance < bestDistance) {
      bestDistance = distance
      best = column
    }
  }
  if (!best) return
  best.sort((x, y) => y.position.y - x.position.y)
  const take = Math.min(want, best.length - 1)
  for (let index = 0; index < take; index += 1) {
    const chip = best[index]!
    rig.sources.push(chip)
    rig.from.push(chip.position.clone())
    rig.fromQ.push(chip.quaternion.clone())
  }
}

/** The hero's trick column: the one nearest a point a little left of the lens (stack-group space). */
function getHeroTrickNear(seat: SeatRuntime, camera: THREE.Camera, out: THREE.Vector3) {
  camera.updateMatrixWorld()
  camera.getWorldPosition(out)
  trickAxis.setFromMatrixColumn(camera.matrixWorld, 0)
  out.addScaledVector(trickAxis, -0.6)
  return seat.stack.group.worldToLocal(out)
}

/** Tells the first-person hand where the trick column's top chip is on screen (NDC), lifted by `lift`. */
function reportHeroTrickGrip(runtime: SceneRuntime, seat: SeatRuntime, rig: ChipTrickRig, lift: number) {
  const trick = runtime.firstPersonHands.chipTrick
  const from = rig.from[0]
  if (!from) return
  trickA.copy(from)
  trickA.y += CHIP_HEIGHT / 2 + lift
  seat.stack.group.localToWorld(trickA)
  trickA.project(runtime.camera)
  trick.gripX = THREE.MathUtils.clamp(trickA.x, -1, 1)
  trick.gripY = THREE.MathUtils.clamp(trickA.y, -1, 1)
  trick.gripOk = true
}

function boneLocal(seat: SeatRuntime, name: string, out: THREE.Vector3) {
  const bone = seat.avatar?.bones.get(name)
  if (!bone) return null
  bone.getWorldPosition(out)
  return seat.stack.group.worldToLocal(out)
}

function animateChipTricks(runtime: SceneRuntime, time: number, delta: number) {
  // The hero's own trick runs on the first-person hands' clock (firstPersonHands chipTrick).
  const heroTrick = runtime.firstPersonHands.chipTrick
  heroTrick.enabled = chipTricksEnabled
  for (const seat of runtime.seats.values()) {
    const state = seat.animator
    const hero = seat.isHero ? heroTrick : null
    const trickAt = hero ? hero.at : state.chipTrickAt
    const active = Number.isFinite(trickAt) && (hero ? seat.stack.group.visible : seat.root.visible && !seat.isHero && Boolean(seat.avatar))
    let rig = chipTrickRigs.get(seat)
    if (!active && (!rig || rig.carry <= 0.001)) continue
    if (!rig) {
      rig = createChipTrickRig(seat)
      chipTrickRigs.set(seat, rig)
    }
    // (An interrupted trick has chipTrickAt at -inf while its chips settle: time it from the rig's own start.)
    const elapsed = time - (active ? trickAt : rig.startedAt)
    if (active && rig.startedAt !== trickAt) {
      // A new trick: the column nearest the hand.
      releaseChipTrickSources(rig, true)
      rig.startedAt = trickAt
      rig.kind = hero ? hero.kind : state.chipTrickKind
      rig.count = seat.stackFx.count
      rig.abort = undefined
      const side = seat.anchors.stack[0] < seat.anchors.cards[0] ? 'L' : 'R'
      // (The hero's right hand comes in from the left of the stack: the front-left column.)
      const hand = hero ? getHeroTrickNear(seat, runtime.camera, trickA) : boneLocal(seat, `Wrist${side}`, trickA) ?? trickA.set(0, 0, 0)
      takeChipTrickSources(seat, rig, hand, CHIP_TRICK_CHIPS)
      rig.chips.forEach((chip, index) => {
        const source = rig!.sources[index]
        chip.userData.denomination = source ? Number(source.userData.denomination ?? 0) : 0
      })
      if (rig.sources.length > 0 && !hero) {
        // The animator puts the finger pads on the column's top chip (seat space).
        trickA.copy(rig.from[0]!)
        trickA.y += CHIP_HEIGHT / 2
        seat.stack.group.localToWorld(trickA)
        seat.root.worldToLocal(trickA)
        state.chipTrickGrip = [trickA.x, trickA.y, trickA.z]
        state.chipTrickCount = rig.sources.length
      }
    }
    // The stack changed under the trick (chips won or bet): the stack owns its chips again at once.
    if (seat.stackFx.count !== rig.count || rig.sources.length === 0) {
      if (active) rig.abort = `count ${seat.stackFx.count}/${rig.count} sources ${rig.sources.length}`
      releaseChipTrickSources(rig, false)
      rig.carry = 0
      for (const chip of rig.chips) chip.visible = false
      if (active && hero) {
        hero.at = Number.NEGATIVE_INFINITY
        hero.gripOk = false
        hero.next = time + 20
      } else if (active) {
        // (No column to take from, or the stack moved: not again for a while, not every frame.)
        state.chipTrickAt = Number.NEGATIVE_INFINITY
        state.nextChipTrickAt = time + 20
      }
      continue
    }
    const duration = hero ? HERO_CHIP_TRICK_SECONDS[rig.kind] ?? 4.6 : CHIP_TRICK_SECONDS[rig.kind] ?? 6
    const target = active ? getChipTrickCarry(elapsed, duration) : 0
    // Eased toward the timeline; an interrupted trick sets its chips down in a few tenths.
    rig.carry += (target - rig.carry) * (1 - Math.exp(-delta * 16))
    if (!active && rig.carry < 0.004) rig.carry = 0
    const carry = rig.carry
    // The proxies lie exactly over the real chips until they lift: the swap shows nothing.
    const held = carry > 0.01
    for (const source of rig.sources) source.visible = !held
    if (hero && active) reportHeroTrickGrip(runtime, seat, rig, held ? (CHIP_TRICK_LIFT[rig.kind] ?? 0.07) * carry * getChipTrickLift(rig.kind, elapsed - CHIP_TRICK_HOLD_AT, 0, rig.sources.length) : 0)
    if (!held) {
      for (const chip of rig.chips) chip.visible = false
      // (Not while the trick runs: its first second, the reach, has the chips still on the stack.)
      if (!active && carry <= 0) releaseChipTrickSources(rig, true)
      continue
    }
    const count = rig.sources.length
    const height = (CHIP_TRICK_LIFT[rig.kind] ?? 0.07) * carry
    const t = elapsed - CHIP_TRICK_HOLD_AT
    rig.chips.forEach((chip, index) => {
      const source = rig!.sources[index]
      if (!source) {
        chip.visible = false
        return
      }
      const up = getChipTrickLift(rig!.kind, t, index, count)
      chip.position.copy(rig!.from[index]!)
      chip.position.y += height * up
      chip.quaternion.copy(rig!.fromQ[index]!)
      // A chip falling loose sits a hair off the column and tips a little; it lands square.
      // (The top one stays square under the fingers.)
      const loose = index === 0 ? 0 : up * carry
      if (loose > 0.001) {
        const angle = index * 2.4 + rig!.startedAt
        chip.position.x += 0.006 * Math.cos(angle) * loose
        chip.position.z += 0.006 * Math.sin(angle) * loose
        trickAxis.set(Math.cos(angle + 1.3), 0, Math.sin(angle + 1.3))
        chip.quaternion.premultiply(trickQ.setFromAxisAngle(trickAxis, 0.06 * loose))
      }
      chip.visible = true
    })
  }
}

const DEALER_PUCK_RADIUS = 0.2
const DEALER_PUCK_HEIGHT = 0.07
/** Yaw that puts the cap's D upright as seen from the hero's seat. */
const DEALER_PUCK_YAW = Math.PI / 2
let sharedChipGeometry: THREE.BufferGeometry | null = null

function getChipGeometry() {
  // One shared cylinder: the side group takes the edge-spot band and both caps
  // take the printed face, so each chip is a single draw with no detail mesh.
  sharedChipGeometry ??= createBeveledChipGeometry(CHIP_RADIUS, CHIP_HEIGHT, 48)
  // Every chip (proxies and instancers) shares it: seat and wager disposal must leave it alone.
  sharedChipGeometry.userData.shared = true
  return sharedChipGeometry
}

/**
 * Chips are animated as lightweight proxy meshes on a hidden layer, and drawn
 * each frame by one InstancedMesh per denomination (≈10 draw calls for every
 * chip on the table instead of one draw per chip).
 */
const CHIP_PROXY_LAYER = 3
const chipProxies = new Set<THREE.Mesh>()
let sharedChipMaterials: THREE.MeshStandardMaterial[] | null = null

/**
 * Specular antialiasing on the chips (1 = on, 0 for an A/B): where the edge spots'
 * and inlay's normal map turns faster than a pixel (far stacks, the moulded rim),
 * the roughness is widened by the normal's screen-space variance (Kaplanyan/Tokuyoshi),
 * so the sheen holds still instead of crawling as stacks slide and hands pass.
 */
const CHIP_SPECULAR_AA = { value: 1 }

/**
 * Chips sit right under the key spot: their light is soft-clipped above a knee
 * (like the cards' clamp, but gentler so the clay keeps its sheen) so ivory
 * inlays and edge spots never blow out to white or feed the bloom. The gold
 * "just won" flash rides on the instance tint and raises the ceiling with it.
 */
function softClipChipLighting(material: THREE.MeshStandardMaterial) {
  material.userData.chipSpecularAa = CHIP_SPECULAR_AA
  material.onBeforeCompile = shader => {
    shader.uniforms.uChipSpecularAa = CHIP_SPECULAR_AA
    shader.fragmentShader = `uniform float uChipSpecularAa;
${shader.fragmentShader}`.replace(
      '#include <lights_physical_fragment>',
      /* glsl */ `{
        vec3 chipNdx = dFdx(normal);
        vec3 chipNdy = dFdy(normal);
        float chipVariance = 0.25 * (dot(chipNdx, chipNdx) + dot(chipNdy, chipNdy));
        float chipKernel = min(2.0 * chipVariance, 0.2) * uChipSpecularAa;
        roughnessFactor = sqrt(clamp(roughnessFactor * roughnessFactor + chipKernel, 0.0, 1.0));
      }
      #include <lights_physical_fragment>`
    ).replace(
      '#include <opaque_fragment>',
      /* glsl */ `{
        float chipKnee = 0.62;
        // Fragment shaders see instance colour as USE_COLOR / vColor (USE_INSTANCING_COLOR is vertex-only).
        #if defined( USE_COLOR )
          chipKnee += max(vColor.r - 1.0, 0.0) * 1.6;
        #endif
        float chipLuma = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
        if (chipLuma > chipKnee) {
          float over = chipLuma - chipKnee;
          float compressed = chipKnee + over / (1.0 + over * 3.0);
          outgoingLight *= compressed / chipLuma;
        }
      }
      #include <opaque_fragment>`
    )
  }
  material.customProgramCacheKey = () => 'poker-chip-soft-clip-v2'
  return material
}

function getSharedChipMaterials() {
  sharedChipMaterials ??= CHIP_DENOMINATIONS.flatMap((_, index) => [
    // Pressed clay: matte, no metal, with the insert seams, parting line and
    // moulded rim in shared normal maps (one upload for all denominations).
    softClipChipLighting(new THREE.MeshStandardMaterial({
      map: getChipEdgeTexture(index),
      normalMap: getChipEdgeNormalTexture(),
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.78,
      metalness: 0,
      envMapIntensity: 0.4,
    })),
    softClipChipLighting(new THREE.MeshStandardMaterial({
      map: getChipFaceTexture(index),
      normalMap: getChipFaceNormalTexture(),
      normalScale: new THREE.Vector2(0.85, 0.85),
      // The roughness map carries the values (matte clay, smoother printed inlay).
      roughnessMap: getChipFaceRoughnessTexture(),
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.4,
    })),
  ])
  sharedChipMaterials.forEach(material => { material.userData.shared = true })
  return sharedChipMaterials
}

interface ChipInstancer {
  meshes: THREE.InstancedMesh[]
  /** Soft contact shadows under every chip column resting on the felt (one draw). */
  contact: THREE.InstancedMesh
}

let contactShadowTexture: THREE.CanvasTexture | null = null

function getContactShadowTexture() {
  if (contactShadowTexture) return contactShadowTexture
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.62)')
    gradient.addColorStop(0.45, 'rgba(0, 0, 0, 0.42)')
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  contactShadowTexture = new THREE.CanvasTexture(canvas)
  return contactShadowTexture
}

/** Room for every chip the table can show in one colour: a chip past the end of the batch would simply not be drawn. */
const CHIP_INSTANCE_CAPACITY = 8 * PERSONAL_STACK_MAX_CHIPS + 8 * MAX_WAGER_CHIPS + TABLE_POT_MAX_CHIPS
/** Only the chips in use are sent to the GPU, however large the batch. */
function uploadInstances(mesh: THREE.InstancedMesh) {
  mesh.instanceMatrix.clearUpdateRanges()
  mesh.instanceMatrix.addUpdateRange(0, mesh.count * 16)
  mesh.instanceMatrix.needsUpdate = true
  if (!mesh.instanceColor) return
  mesh.instanceColor.clearUpdateRanges()
  mesh.instanceColor.addUpdateRange(0, mesh.count * 3)
  mesh.instanceColor.needsUpdate = true
}

function createChipInstancer(scene: THREE.Scene): ChipInstancer {
  const materials = getSharedChipMaterials()
  const meshes = CHIP_DENOMINATIONS.map((_, index) => {
    const edge = materials[index * 2]!
    const face = materials[index * 2 + 1]!
    const mesh = new THREE.InstancedMesh(getChipGeometry(), [edge, face, face], CHIP_INSTANCE_CAPACITY)
    mesh.name = `chip-instances-${index}`
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    // Per-chip tint (white = as printed): lets freshly won chips flash gold.
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CHIP_INSTANCE_CAPACITY * 3).fill(1), 3)
    mesh.count = 0
    scene.add(mesh)
    return mesh
  })
  const contactGeometry = new THREE.PlaneGeometry(CHIP_RADIUS * 3.1, CHIP_RADIUS * 3.1)
  contactGeometry.rotateX(-Math.PI / 2)
  const contact = new THREE.InstancedMesh(
    contactGeometry,
    createContactShadowMaterial(getContactShadowTexture()),
    CHIP_INSTANCE_CAPACITY
  )
  // Red channel = shadow strength, faded out as a column lifts off the felt.
  contact.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CHIP_INSTANCE_CAPACITY * 3).fill(1), 3)
  contact.name = 'chip-contact-shadows'
  contact.frustumCulled = false
  contact.renderOrder = 1
  contact.count = 0
  scene.add(contact)
  return { meshes, contact }
}

const contactMatrix = new THREE.Matrix4()
const contactPosition = new THREE.Vector3()

/** 1 = drawn, 0 = hidden in this scene, -1 = no longer in this scene at all (a removed group or an old, rebuilt scene). */
export function getChipVisibility(chip: THREE.Object3D, scene: THREE.Scene): 1 | 0 | -1 {
  let node: THREE.Object3D | null = chip
  let shown = true
  while (node) {
    if (node === scene) return shown ? 1 : 0
    if (!node.visible) shown = false
    node = node.parent
  }
  return -1
}

/** Chips the instancer draws: the scene's matrix walk and render lists skip the lot (hundreds of objects, twice a frame). */
const NO_MATRIX_WALK = () => {}
const hiddenChipGroups: THREE.Object3D[] = []

/** Hides the groups that hold nothing but chip proxies while the scene is drawn (the walk through them finds nothing to draw). */
function hideChipGroups() {
  for (const parent of chipParents.keys()) {
    if (parent.userData.chipGroup !== true || !parent.visible) continue
    parent.visible = false
    hiddenChipGroups.push(parent)
  }
}

function showChipGroups() {
  for (const parent of hiddenChipGroups) parent.visible = true
  hiddenChipGroups.length = 0
}

/** Copies every visible chip proxy into its denomination's instanced mesh. */
const chipInstanceCounts: number[] = []
/** The groups holding the chips drawn this frame, and whether each has moved since the last one. */
const chipParents = new Map<THREE.Object3D, boolean>()
const chipParentMatrices = new WeakMap<THREE.Object3D, THREE.Matrix4>()
const chipMeshMoved: boolean[] = []

function updateChipInstances(instancer: ChipInstancer, scene: THREE.Scene) {
  const counts = chipInstanceCounts
  counts.length = instancer.meshes.length
  counts.fill(0)
  chipParents.clear()
  let contactCount = 0
  // Most frames no chip moves at all: nothing is worked out again and nothing goes to the GPU.
  chipMeshMoved.length = counts.length
  chipMeshMoved.fill(false)
  let contactMoved = false
  for (const chip of chipProxies) {
    const visibility = getChipVisibility(chip, scene)
    if (visibility < 0) {
      // Detached for good (a seat or wager removed, or a scene rebuilt): the
      // module-wide set must not keep walking (and holding) dead chips.
      chipProxies.delete(chip)
      continue
    }
    if (visibility === 0) continue
    const denomination = Number(chip.userData.denomination ?? 0)
    const mesh = instancer.meshes[denomination]
    if (!mesh || counts[denomination]! >= CHIP_INSTANCE_CAPACITY) continue
    // (Chips are out of the scene's own matrix walk, and share their few groups' matrices:
    // each group's chain is brought up to date once.)
    const parent = chip.parent!
    let parentMoved = chipParents.get(parent)
    if (parentMoved === undefined) {
      parent.updateWorldMatrix(true, false)
      const last = chipParentMatrices.get(parent)
      parentMoved = !last || !last.equals(parent.matrixWorld)
      if (parentMoved) chipParentMatrices.set(parent, (last ?? new THREE.Matrix4()).copy(parent.matrixWorld))
      chipParents.set(parent, parentMoved)
    }
    const slot = counts[denomination]!
    counts[denomination] = slot + 1
    const grounded = chip.userData.level === 0 && contactCount < CHIP_INSTANCE_CAPACITY
    // Glow (0..1) pushes the chip toward a bright gold that the bloom picks up.
    const glow = Number(chip.userData.glow ?? 0)
    if (!placeChanged(chip, denomination * CHIP_INSTANCE_CAPACITY + slot, grounded ? contactCount : -1, glow, instancer) && !parentMoved) {
      if (grounded && (chip.userData.placed as Float64Array)[14] === 1) contactCount += 1
      continue
    }
    chipMeshMoved[denomination] = true
    chip.updateMatrix()
    chip.matrixWorld.multiplyMatrices(parent.matrixWorld, chip.matrix)
    mesh.setMatrixAt(slot, chip.matrixWorld)
    const tint = mesh.instanceColor?.array as Float32Array | undefined
    if (tint) {
      tint[slot * 3] = 1 + glow * 0.8
      tint[slot * 3 + 1] = 1 + glow * 0.58
      tint[slot * 3 + 2] = 1 + glow * 0.08
    }
    // The bottom chip of each column grounds it with a soft blob on the felt
    // (fades out as the chip lifts off during a toss).
    if (grounded) {
      contactMoved = true
      contactPosition.setFromMatrixPosition(chip.matrixWorld)
      const lift = contactPosition.y - FELT_TOP_Y - CHIP_HEIGHT / 2
      const shown = lift < 0.35
      ;(chip.userData.placed as Float64Array)[14] = shown ? 1 : 0
      if (shown) {
        const scale = 1 + Math.max(0, lift) * 3
        contactMatrix.makeScale(scale, 1, scale)
        contactMatrix.setPosition(contactPosition.x, FELT_TOP_Y + 0.0025, contactPosition.z)
        instancer.contact.setMatrixAt(contactCount, contactMatrix)
        if (instancer.contact.instanceColor) (instancer.contact.instanceColor.array as Float32Array)[contactCount * 3] = getContactShadowStrength(lift)
        contactCount += 1
      }
    }
  }
  instancer.contact.count = contactCount
  // three still issues a draw (and a shadow and AO draw) for an instanced mesh with no
  // instances: a denomination with nothing on the table is simply not drawn.
  instancer.contact.visible = contactCount > 0
  if (contactMoved) uploadInstances(instancer.contact)
  instancer.meshes.forEach((mesh, index) => {
    mesh.count = counts[index]!
    mesh.visible = mesh.count > 0
    if (!chipMeshMoved[index]) return
    uploadInstances(mesh)
  })
}

/**
 * Has this chip moved (or changed its instance slot, its contact slot, its glow, or the instancer it
 * belongs to) since it was last written? Remembers the new place.
 */
function placeChanged(chip: THREE.Object3D, slot: number, contactSlot: number, glow: number, instancer: ChipInstancer) {
  let placed = chip.userData.placed as Float64Array | undefined
  if (!placed) placed = chip.userData.placed = new Float64Array(15).fill(Number.NaN)
  const { position: p, quaternion: q, scale: s } = chip
  const room = instancer.contact.id
  if (placed[0] === p.x && placed[1] === p.y && placed[2] === p.z && placed[3] === q.x && placed[4] === q.y && placed[5] === q.z && placed[6] === q.w &&
    placed[7] === s.x && placed[8] === s.y && placed[9] === s.z && placed[10] === slot && placed[11] === contactSlot && placed[12] === glow && placed[13] === room) return false
  placed[0] = p.x
  placed[1] = p.y
  placed[2] = p.z
  placed[3] = q.x
  placed[4] = q.y
  placed[5] = q.z
  placed[6] = q.w
  placed[7] = s.x
  placed[8] = s.y
  placed[9] = s.z
  placed[10] = slot
  placed[11] = contactSlot
  placed[12] = glow
  placed[13] = room
  return true
}

/**
 * Club chairs, instanced: every seat's chair is the same shape (tableArt builds one geometry
 * per trim colour, identical but for the brass vertex colours), so all the table's chairs are
 * one instanced mesh: two draws (leather, frame) in the scene pass and one in the AO pass,
 * instead of two and one per seat. Each seat keeps its chair mesh as a proxy on a hidden
 * layer (it still moves with the seat and the chair-back prank); the instancer copies its
 * world matrix every frame. The leather colour rides on the instance colour over a white
 * material (map x colour, the same product); the frame ignores the instance colour and takes
 * the seat's brass from a per-instance attribute on the vertices that were painted brass.
 */
const chairProxies = new Set<THREE.Mesh>()
/** Scratch list for updateCardBatch (no per-frame allocation). */
const batchedHoleCards: CardMesh[] = []
const CHAIR_INSTANCE_CAPACITY = 16

interface ChairBatch {
  mesh: THREE.InstancedMesh
  trim: THREE.InstancedBufferAttribute
  /** The source geometry's positions (another trim's geometry joins this batch if they match). */
  positions: ArrayLike<number>
}

interface ChairInstancer {
  scene: THREE.Scene
  upholstery: THREE.MeshPhysicalMaterial
  frame: THREE.Material
  batches: ChairBatch[]
  /** Source geometry -> its batch (null: no batch fits, the proxy draws itself). */
  batchOf: Map<THREE.BufferGeometry, ChairBatch | null>
}

const CHAIR_TRIM_VERTEX = /* glsl */ `
#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
  vColor = vec4( 1.0 );
#endif
#ifdef USE_COLOR
  vColor.rgb *= chairTrimMask > 0.5 ? chairTrim : color.rgb;
#endif
`

function createChairInstancer(scene: THREE.Scene): ChairInstancer {
  // A throwaway chair for the shared materials (and a first batch, so the load-time
  // warm-up links the instanced chair programs before any seat sits down).
  const sampleTrim = new THREE.Color('#c9a45c')
  const sample = createStylizedChair('#7a2f2a', sampleTrim)
  const [leather, frame] = sample.materials as [THREE.MeshPhysicalMaterial, THREE.Material]
  const upholstery = leather.clone()
  upholstery.color.set('#ffffff')
  upholstery.name = 'club-chair-leather-instanced'
  const frameShared = frame.clone()
  frameShared.name = 'club-chair-frame-instanced'
  frameShared.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 chairTrim;\nattribute float chairTrimMask;')
      .replace('#include <color_vertex>', CHAIR_TRIM_VERTEX)
  }
  frameShared.customProgramCacheKey = () => 'club-chair-frame-trim'
  for (const material of [upholstery, frameShared]) material.userData.shared = true
  const instancer: ChairInstancer = { scene, upholstery, frame: frameShared, batches: [], batchOf: new Map() }
  const sampleMesh = sample.group.children[0] as THREE.Mesh | undefined
  if (sampleMesh) chairBatchFor(instancer, sampleMesh.geometry, sampleTrim)
  leather.dispose()
  frame.dispose()
  return instancer
}

function chairBatchFor(instancer: ChairInstancer, geometry: THREE.BufferGeometry, trim: THREE.Color): ChairBatch | null {
  const known = instancer.batchOf.get(geometry)
  if (known !== undefined) return known
  const positions = geometry.getAttribute('position')?.array
  const colors = geometry.getAttribute('color')
  let batch: ChairBatch | null = null
  if (positions && colors && !geometry.index) {
    batch = instancer.batches.find(candidate => {
      const other = candidate.positions
      if (other.length !== positions.length) return false
      for (let index = 0; index < other.length; index += 1) if (other[index] !== positions[index]) return false
      return true
    }) ?? null
    if (!batch) {
      // The shape once, with a mask on the vertices painted in this chair's brass.
      const shared = geometry.clone()
      const color = colors.array
      const mask = new Float32Array(colors.count)
      for (let index = 0; index < colors.count; index += 1) {
        if (color[index * 3] === Math.fround(trim.r) && color[index * 3 + 1] === Math.fround(trim.g) && color[index * 3 + 2] === Math.fround(trim.b)) mask[index] = 1
      }
      shared.setAttribute('chairTrimMask', new THREE.BufferAttribute(mask, 1))
      const trimAttribute = new THREE.InstancedBufferAttribute(new Float32Array(CHAIR_INSTANCE_CAPACITY * 3), 3)
      shared.setAttribute('chairTrim', trimAttribute)
      const mesh = new THREE.InstancedMesh(shared, [instancer.upholstery, instancer.frame], CHAIR_INSTANCE_CAPACITY)
      mesh.name = 'club-chair-instances'
      mesh.castShadow = false
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CHAIR_INSTANCE_CAPACITY * 3).fill(1), 3)
      mesh.count = 0
      mesh.visible = false
      instancer.scene.add(mesh)
      batch = { mesh, trim: trimAttribute, positions }
      instancer.batches.push(batch)
    }
  }
  instancer.batchOf.set(geometry, batch)
  return batch
}

/** Hands a seat's chair mesh to the instancer (see ChairInstancer). */
function registerChairProxy(chairGroup: THREE.Object3D, trim: THREE.Color) {
  chairGroup.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !Array.isArray(mesh.material)) return
    const leather = mesh.material[0] as THREE.MeshStandardMaterial | undefined
    if (!leather?.color) return
    mesh.userData.chairLeather = leather
    mesh.userData.chairTrim = new THREE.Color(trim)
    chairProxies.add(mesh)
  })
}

function updateChairInstances(instancer: ChairInstancer) {
  for (const batch of instancer.batches) batch.mesh.count = 0
  for (const chair of chairProxies) {
    const visibility = getChipVisibility(chair, instancer.scene)
    if (visibility < 0) {
      chairProxies.delete(chair)
      continue
    }
    const trim = chair.userData.chairTrim as THREE.Color
    const batch = chairBatchFor(instancer, chair.geometry, trim)
    const slot = batch ? batch.mesh.count : CHAIR_INSTANCE_CAPACITY
    // No batch (or a full one): the proxy simply draws itself, as before.
    const drawsItself = slot >= CHAIR_INSTANCE_CAPACITY
    chair.layers.set(drawsItself ? 0 : CHIP_PROXY_LAYER)
    if (visibility === 0 || drawsItself || !batch) continue
    chair.updateWorldMatrix(true, false)
    batch.mesh.setMatrixAt(slot, chair.matrixWorld)
    batch.mesh.setColorAt(slot, (chair.userData.chairLeather as THREE.MeshStandardMaterial).color)
    batch.trim.setXYZ(slot, trim.r, trim.g, trim.b)
    batch.mesh.count = slot + 1
  }
  for (const batch of instancer.batches) {
    const mesh = batch.mesh
    mesh.visible = mesh.count > 0
    if (!mesh.visible) continue
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    batch.trim.needsUpdate = true
  }
}

/**
 * mound: loose clustered columns (pot, personal stacks).
 * stack: a bet as one or two neat, squared columns side by side.
 */
function createChipSet(maxChips: number, layout: 'mound' | 'stack' = 'mound') {
  const group = new THREE.Group()
  const materials = getSharedChipMaterials()
  const chipMeshes: THREE.Mesh[] = []
  const chipBasePositions: THREE.Vector3[] = []
  const chipBodyGeometry = getChipGeometry()
  const random = createSeededRandom(maxChips * 7919)

  for (let index = 0; index < maxChips; index += 1) {
    const neat = layout === 'stack'
    const perColumn = neat ? WAGER_CHIPS_PER_COLUMN : CHIPS_PER_COLUMN
    const column = Math.floor(index / perColumn)
    const level = index % perColumn
    const styleIndex: number = CHIP_STYLES[0]
    const edgeMaterial = materials[styleIndex * 2]!
    const faceMaterial = materials[styleIndex * 2 + 1]!
    // Columns sit in a tight cluster; each chip is nudged so stacks look hand-placed.
    const angle = column * 2.4
    const radius = neat ? 0 : column === 0 ? 0 : 0.24 + Math.floor((column - 1) / 6) * 0.2
    const neatX = neat ? column * (CHIP_RADIUS * 2 + 0.012) : 0
    const jitter = neat ? 0.012 : 0.02
    const chip = addMesh(
      group,
      chipBodyGeometry,
      [edgeMaterial, faceMaterial, faceMaterial],
      [
        neatX + Math.cos(angle) * radius + (random() - 0.5) * jitter,
        CHIP_HEIGHT / 2 + level * (CHIP_HEIGHT + 0.002),
        Math.sin(angle) * radius * 0.8 + (random() - 0.5) * jitter,
      ]
    )
    chip.rotation.y = random() * Math.PI * 2
    chip.userData.baseYaw = chip.rotation.y
    chip.userData.denomination = styleIndex
    chip.userData.level = level
    chip.name = `casino-chip-${index}`
    chip.visible = false
    // Proxy only: the instancer draws it, so hide it from the camera and shadows.
    chip.layers.set(CHIP_PROXY_LAYER)
    chip.castShadow = false
    chip.updateMatrixWorld = NO_MATRIX_WALK
    chipProxies.add(chip)
    chipMeshes.push(chip)
    chipBasePositions.push(chip.position.clone())
  }

  group.userData.chipGroup = true
  return { group, chipMeshes, chipBasePositions, materials }
}

const leaderStacks: SeatRuntime[] = []

/**
 * Personal stacks: drop-in growth, shrinking bets, and a gold glint loop on
 * the chip leader's stack (only when they are clearly ahead of the table).
 */
function animatePersonalStacks(runtime: SceneRuntime, time: number, delta: number, reducedMotion: boolean) {
  leaderStacks.length = 0
  let best = 0
  let runnerUp = 0
  for (const seat of runtime.seats.values()) {
    const amount = seat.lastStackAmount
    if (amount > best) {
      runnerUp = best
      best = amount
      leaderStacks.length = 0
      leaderStacks.push(seat)
    } else if (amount > runnerUp) {
      runnerUp = amount
    }
  }
  const leader = leaderStacks[0]
  const wasLeader = Boolean(leader?.stackFx.isLeader)
  const clearLeader = leader && runtime.seats.size > 1 && isClearLeaderStack(best, runnerUp, wasLeader) &&
    leader.stackFx.layout.ratio >= (wasLeader ? 1.1 : 1.25)
  for (const seat of runtime.seats.values()) {
    seat.stackFx.setLeader(Boolean(clearLeader && seat === leader), time)
    seat.stackFx.update(time, delta, reducedMotion, seat.stack.group, runtime.stackSparkles)
  }
  runtime.stackSparkles.update(time)
}

function toVisualSeat(value: number): TableVisualSeat {
  return (value >= 0 && value <= 7 ? value : 0) as TableVisualSeat
}

function toVector3(value: readonly [number, number, number]) {
  return new THREE.Vector3(value[0], value[1], value[2])
}

function isWagerAction(cue: ThreeActionCue) {
  return cue === 'call' || cue === 'bet' || cue === 'raise' || cue === 'all_in'
}

function createWagerRuntime(
  scene: THREE.Scene,
  player: ThreePlayerView,
  now: number
): WagerRuntime {
  const chips = createChipSet(MAX_WAGER_CHIPS, 'stack')
  const visualSeat = toVisualSeat(player.visualSeat)
  const start = toVector3(getTableWagerStartPoint(visualSeat))
  const target = toVector3(getTableWagerAnchor(visualSeat))
  chips.group.name = `committed-wager-${player.id}`
  chips.group.position.copy(target)
  const yaw = Math.atan2(target.x, target.z)
  chips.group.rotation.set(0, yaw, 0)
  // Spin about the chip's own axis first, then the lean (see ChipPose).
  chips.chipMeshes.forEach(chip => { chip.rotation.order = 'XZY' })
  scene.add(chips.group)

  return {
    yaw,
    layoutCount: -1,
    playerId: player.id,
    ...chips,
    visualSeat,
    amount: player.bet,
    committed: player.committed ?? 0,
    actionKey: player.actionKey,
    start,
    target,
    startedAt: now,
    animating: false,
    collectStartedAt: Number.NEGATIVE_INFINITY,
    collectCaptured: true,
    collectCount: 0,
    potSlots: new Int16Array(chips.chipMeshes.length).fill(POT_SLOT_FULL),
    undelivered: false,
    motion: new Float32Array(chips.chipMeshes.length * WAGER_MOTION_STRIDE),
    neat: new Float32Array(chips.chipMeshes.length * 3),
    motionEndsAt: Number.NEGATIVE_INFINITY,
    restKey: '',
    flightSeed: 0,
    slump: false,
    shoveCount: 0,
    shownCount: 0,
    collectHop: [0, 0],
    collectHops: false,
    collectSeed: 0,
    motionProfile: getPokerActionMotionProfile(player.actionCue, {
      actionKey: player.actionKey,
      playerId: player.id,
      wagerIntensity: player.wagerIntensity,
    }),
  }
}

function syncWagers(runtime: SceneRuntime, view: ThreeTableViewModel) {
  const now = (performance.now() - runtime.startTime) / 1000
  const activeIds = new Set(view.players.map(player => player.id))

  for (const [playerId, wager] of runtime.wagers) {
    if (activeIds.has(playerId)) continue
    deliverToPot(runtime.pot, wager, now)
    wager.group.removeFromParent()
    releaseChipProxies(wager.chipMeshes)
    disposeObject(wager.group)
    runtime.wagers.delete(playerId)
  }

  // The call (or shove) that ends a street arrives with every bet already back at zero: the snapshot
  // never shows it out. Its chips still go in first, and the rake waits for them.
  let closing = false
  if (!runtime.reducedMotion) {
    for (const player of view.players) {
      const wager = runtime.wagers.get(player.id)
      if (wager && getClosingChips(wager, player, isWagerAction(player.actionCue)) > 0) closing = true
    }
  }
  const foldWin = isFoldWinSync(runtime, view)
  const lastSwept: WagerRuntime[] = []
  const firstStreet = runtime.pot.claimed === 0

  for (const player of view.players) {
    let wager = runtime.wagers.get(player.id)
    if (!wager) {
      wager = createWagerRuntime(runtime.scene, player, now)
      // Starts empty so the first bet (usually a blind) slides in too.
      wager.amount = 0
      runtime.wagers.set(player.id, wager)
    }

    const visualSeat = toVisualSeat(player.visualSeat)
    const seatChanged = wager.visualSeat !== visualSeat
    const actionChanged = Boolean(player.actionKey) && wager.actionKey !== player.actionKey
    // A hand won by everyone folding ends with the last street's bets still on
    // the players (the engine only zeroes them when the next hand is prepared).
    // Those chips are off the table the moment the hand is over: sweep them to
    // the winner now, instead of hiding them and then replaying a stale sweep
    // into the pot when the next hand zeroes the bets.
    const bet = view.phase === 'in_hand' ? player.bet : 0
    const committedBefore = wager.committed
    const closingChips = runtime.reducedMotion || !runtime.seats.get(player.id) ? 0 : getClosingChips(wager, player, isWagerAction(player.actionCue))
    wager.committed = player.committed ?? 0
    const amountIncreased = bet > wager.amount || closingChips > 0
    const previousAmount = wager.amount
    // What lies in front of them once this sync's chips are down (a closing call: just before the rake).
    const outAmount = closingChips > 0 ? wager.amount + closingChips : bet
    let blindPost = false
    // New chips go out this sync (the rest layout and the flight are planned below).
    let launch = false
    wager.visualSeat = visualSeat
    const ownerSeat = runtime.seats.get(player.id)
    if (ownerSeat) {
      // Chips leave the player's own stack (where the hand grabs them).
      // (Not under a pile the hero's hand is moving: it goes on from where it was picked up.)
      if (!(wager.animating && wager.handPushed)) {
        ownerSeat.stack.group.getWorldPosition(wager.start)
        wager.start.y = TABLE_WAGER_Y
        wager.take = ownerSeat.isHero && ownerSeat.stackFx.getTakePoint(heroTake) ? ownerSeat.stack.group.localToWorld(heroTake) : null
      }
    } else {
      wager.start.copy(toVector3(getTableWagerStartPoint(visualSeat)))
    }
    wager.target.copy(toVector3(getTableWagerAnchor(visualSeat)))
    wager.yaw = Math.atan2(wager.target.x, wager.target.z)
    // The group never leaves the betting spot: every chip flies, slides and settles on its own inside it.
    wager.group.position.copy(wager.target)
    wager.group.rotation.set(0, wager.yaw, 0)

    if (seatChanged) {
      wager.collectCaptured = true
      wager.animating = false
      resetChipTransforms(wager.chipMeshes, wager.chipBasePositions)
    } else if (amountIncreased && (wager.amount === 0 || (actionChanged && isWagerAction(player.actionCue)))) {
      // The street's first chips (blinds included) always slide out; later
      // raises animate on their action. Give the hand ~0.25s to reach the
      // stack first (a posted blind has no reach, so it goes almost at once).
      blindPost = !isWagerAction(player.actionCue)
      wager.handPushed = !blindPost && Boolean(ownerSeat?.isHero) && runtime.firstPersonHands.root.visible && !runtime.reducedMotion
      wager.pace = wager.handPushed ? getHeroActionStyle(runtime.firstPersonHands, player.actionCue)?.pace ?? 1 : 1
      const blindWait = blindPost ? getBlindWait(runtime, view, player) : null
      if (blindWait !== null && ownerSeat) ownerSeat.blind = { at: now + blindWait - getBetTempo(player.id).depart, key: `blind:${view.handNumber ?? 0}:${player.id}` }
      wager.startedAt = now + (blindPost ? blindWait ?? 0.05 : getWagerDepartSeconds(player) + (wager.handPushed ? getHeroReachDelay(runtime.firstPersonHands) : 0))
      wager.carry = null
      wager.animating = true
      launch = true
      readShovedStack(player.actionCue === 'all_in' && !runtime.reducedMotion ? ownerSeat : undefined)
      wager.shoveCount = shoved.length > 0 ? Math.min(wager.chipMeshes.length, (wager.amount > 0 ? wager.shownCount : 0) + shoved.length) : 0
      // (A bet that somehow lands mid-sweep ends the sweep: those chips are in the pot.)
      deliverToPot(runtime.pot, wager, now)
      wager.collectStartedAt = Number.NEGATIVE_INFINITY
    }

    if ((wager.amount > 0 || closingChips > 0) && bet === 0) {
      // The street closed (or everyone else folded): rake this stack into the pot, chip by chip.
      deliverToPot(runtime.pot, wager, now)
      // Raked in once the closing call is on its way; the caller's own pile is taken as it arrives.
      wager.collectStartedAt = now + (closingChips > 0
        ? (launch ? wager.startedAt - now : getWagerDepartSeconds(player)) + (wager.handPushed ? getWagerTravelSeconds(wager, player) + HERO_LET_GO_SECONDS : getWagerTravelSeconds(wager, player) * CLOSING_SWEEP_AT)
        : closing ? CLOSING_SWEEP_WAIT_SECONDS : foldWin ? FOLD_WIN_SWEEP_WAIT_SECONDS : 0)
      wager.collectCaptured = false
      wager.collectCount = Math.max(wager.shoveCount, getWagerChipCount(outAmount || wager.amount, view.bigBlind, wager.chipMeshes.length))
      emitSweepSound(wager.target.x, wager.target.z, wager.collectCount, WAGER_COLLECT_SECONDS, wager.collectStartedAt - now)
      // Raked along the felt; only a line that crosses the propped board has to hop it.
      const sweepTo = runtime.pot.group.position
      wager.collectHops = getSegmentRectSpan(wager.target.x, wager.target.z, sweepTo.x, sweepTo.z, BOARD_KEEP_OUT, wager.collectHop)
      // An uncalled bet goes back to its owner: that share of the pile returns to their stack.
      const committedNow = player.committed ?? 0
      const uncalled = committedNow > 0 ? Math.max(0, committedBefore - committedNow) : 0
      const total = outAmount || wager.amount
      const back = total > 0 ? Math.min(wager.collectCount, Math.round(wager.collectCount * uncalled / total)) : 0
      for (let index = 0; index < wager.potSlots.length; index += 1) {
        wager.potSlots[index] = index >= wager.collectCount - back ? POT_SLOT_RETURNED : POT_SLOT_FULL
      }
      wager.undelivered = true
      // (The caller's own pile arrives last, so it takes its places last: nothing rests on a chip still to come.)
      if (closingChips > 0) lastSwept.push(wager)
      else claimPotSlots(runtime.pot, wager, firstStreet)
      wager.collectSeed = hashMotionSeed(`sweep:${player.id}:${view.handNumber ?? 0}:${view.communityCards.length}`)
    }
    wager.amount = bet
    wager.actionKey = player.actionKey
    if (actionChanged) {
      wager.motionProfile = getPokerActionMotionProfile(player.actionCue, {
        actionKey: player.actionKey,
        playerId: player.id,
        wagerIntensity: player.wagerIntensity,
      })
    }
    // A posted blind is a calm push, never a flick.
    if (blindPost) wager.motionProfile = { ...wager.motionProfile, wagerStyle: 'slide', wagerIntensity: 0 }
    const collecting = now - wager.collectStartedAt < WAGER_COLLECT_SECONDS
    const chipCount = collecting
      ? wager.collectCount
      : Math.max(bet > 0 ? wager.shoveCount : 0, getWagerChipCount(bet, view.bigBlind, wager.chipMeshes.length))
    // How the pile rests is fixed for the street (a growing bet keeps the chips already out where
    // they are) and only re-seeded as new chips go out; a shove rests slumped the way it was pushed.
    const fresh = launch || previousAmount === 0
    const restKey = fresh ? `${player.id}:${view.handNumber ?? 0}:${view.communityCards.length}` : wager.restKey
    const slump = launch ? player.actionCue === 'all_in' : wager.slump
    const relay = chipCount > 0 && (chipCount !== wager.layoutCount || (!collecting && (restKey !== wager.restKey || slump !== wager.slump)))
    // Chips already resting on the felt, which the new ones join.
    const resting = launch && previousAmount > 0 ? Math.min(wager.shownCount, chipCount) : 0
    if (launch) captureWagerPoses(wager, resting)
    if (relay) {
      const calm = runtime.chill ? WAGER_CHILL_CALM : 1
      const mess = THREE.MathUtils.clamp(
        WAGER_MESS_BASE + (chipCount / MAX_WAGER_CHIPS) * WAGER_MESS_PER_SIZE + player.wagerIntensity * WAGER_MESS_PER_INTENSITY + (slump ? WAGER_MESS_SHOVE : 0),
        0,
        1
      ) * calm
      wager.restKey = restKey
      wager.slump = slump
      layoutWagerChips(wager, chipCount, hashMotionSeed(restKey), mess, slump)
      if (!launch && !wager.animating && !collecting) resetChipTransforms(wager.chipMeshes, wager.chipBasePositions)
    }
    if (launch && chipCount > 0) {
      wager.flightSeed = hashMotionSeed(`${player.id}:${player.actionKey}:${bet}`)
      // The hero picks one column's worth up off the top of the near pile; more is pushed along the felt.
      wager.newFrom = chipCount > resting ? resting : 0
      wager.lift = 0
      const put = player.bet - previousAmount || closingChips
      if (wager.handPushed && wager.take && isWagerCarried(player.actionCue, put / Math.max(1, put + player.stack), chipCount - wager.newFrom)) {
        wager.lift = Math.max(0.02, wager.take.y - TABLE_WAGER_Y - (wager.neat[wager.newFrom * 3 + 1]! - CHIP_HEIGHT / 2))
        wager.start.x = wager.take.x
        wager.start.z = wager.take.z
      }
      planWagerMotion(wager, resting, chipCount)
      if ((!blindPost || ownerSeat?.blind) && !wager.handPushed && ownerSeat && !ownerSeat.isHero && !runtime.reducedMotion) planBetCarry(wager, ownerSeat, player, chipCount)
      emitWagerSound(getWagerStyle(wager), wager.startedAt - now, wager.target.x, wager.target.z, chipCount - resting, wager.motionProfile.wagerIntensity, getWagerTravelSeconds(wager), slump, runtime.reducedMotion)
    }
    wager.shownCount = collecting && now >= wager.collectStartedAt ? 0 : chipCount
    wager.group.visible = chipCount > 0
    // (New chips are still part of the player's stack until the hand sets off: animateWagers shows them.)
    wager.chipMeshes.forEach((chip, index) => {
      chip.visible = index < chipCount && !(launch && !runtime.reducedMotion && wager!.motion[index * WAGER_MOTION_STRIDE + 7] === CHIP_MOTION_PUSH)
    })
  }

  for (const wager of lastSwept) claimPotSlots(runtime.pot, wager, firstStreet)

  const host = runtime.renderer.domElement.parentElement
  if (host) {
    const visibleWagers = view.phase === 'in_hand'
      ? view.players.filter(player => player.bet > 0)
      : []
    host.dataset.tableWagerCount = String(visibleWagers.length)
    host.dataset.tableWagerTotal = String(visibleWagers.reduce((sum, player) => sum + player.bet, 0))
  }
}

/**
 * A room that opens on a hand already under way (a refresh, a late joiner, a rebuilt scene) shows it
 * as it stands: nothing that happened before is dealt, bet or paid out again.
 */
function settleFirstView(runtime: SceneRuntime, view: ThreeTableViewModel) {
  const underWay = view.phase !== 'in_hand' || view.communityCards.length > 0 || view.players.some(player => player.actionKey)
  if (!underWay) return
  const past = -1e3
  runtime.dealer = null
  for (const seat of runtime.seats.values()) {
    seat.dealStartedAt = past
    seat.stackFx.settle()
  }
  for (const seat of runtime.seats.values()) seat.blind = null
  for (const wager of runtime.wagers.values()) settleWager(wager)
  for (const slot of runtime.board.slots) if (slot.key) slot.dealtAt = past
  runtime.pot.jostledAt = Number.POSITIVE_INFINITY
  const winnerKey = view.players.filter(player => player.isWinner).map(player => player.id).join(',')
  if (winnerKey && !view.payoutHeld) {
    runtime.pot.payoutKey = ''
    runtime.pot.payoutTargets = []
    runtime.pot.paidKey = winnerKey
  }
}

/** Puts every chip back in its resting pose (position, yaw and the lean it came to rest with). */
function resetChipTransforms(chips: THREE.Mesh[], basePositions: THREE.Vector3[]) {
  chips.forEach((chip, index) => {
    const base = basePositions[index]
    if (base) chip.position.copy(base)
    chip.rotation.set(Number(chip.userData.restTiltX ?? 0), Number(chip.userData.baseYaw ?? 0), Number(chip.userData.restTiltZ ?? 0))
  })
}

const WAGER_COLLECT_SECONDS = 0.46
/** A call that closes the street: the bets already out are raked this long after it, and its own pile this far into its way. */
const CLOSING_SWEEP_WAIT_SECONDS = 0.55
const CLOSING_SWEEP_AT = 0.9
/** The hero's fingers stay on their pile to the end of its way (firstPersonHandPose WAGER_LET_GO): the rake only takes it after that. */
const HERO_LET_GO_SECONDS = 0.03
/** Everyone folded: a beat to see the last fold, the bets are raked in, and the whole pile goes to the winner. */
const FOLD_WIN_SWEEP_WAIT_SECONDS = 0.12
const FOLD_WIN_LEAD_SECONDS = FOLD_WIN_SWEEP_WAIT_SECONDS + WAGER_COLLECT_SECONDS + 0.04
/** WagerRuntime.potSlots: the pile is as big as it gets (the chip slides in under it), or the chip goes back to its owner. */
const POT_SLOT_FULL = -1
const POT_SLOT_RETURNED = -2

/** Gives a pile about to be raked in its places in the pot. Its last chips leave first, so they get the lowest places. */
function claimPotSlots(pot: PotRuntime, wager: WagerRuntime, firstStreet: boolean) {
  let share = firstStreet ? pot.chipMeshes.length : getPotShare(wager.collectCount, pot.claimed, pot.chipMeshes.length)
  for (let index = wager.collectCount - 1; index >= 0; index -= 1) {
    if (wager.potSlots[index] === POT_SLOT_RETURNED) continue
    const taken = share > 0 && pot.claimed < pot.chipMeshes.length
    wager.potSlots[index] = taken ? pot.claimed++ : POT_SLOT_FULL
    if (taken) share -= 1
  }
}

/** A raked bet has arrived: the pile's own chips take over from it, in the same places, and stay until the hand is paid. */
function deliverToPot(pot: PotRuntime, wager: WagerRuntime, time: number) {
  if (!wager.undelivered) return
  wager.undelivered = false
  for (let index = 0; index < wager.collectCount; index += 1) {
    const slot = wager.potSlots[index]!
    if (slot < 0) continue
    const chip = pot.chipMeshes[slot]!
    chip.userData.denomination = wager.chipMeshes[index]!.userData.denomination
    pot.present[slot] = 1
    chip.visible = true
  }
  pot.group.visible = pot.present.includes(1)
  pot.jostledAt = time
}

/** This sync is the hand ending on a fold: the winner is named on the very snapshot that ends it (a showdown names them later). */
function isFoldWinSync(runtime: SceneRuntime, view: ThreeTableViewModel) {
  return !runtime.reducedMotion && runtime.syncedPhase === 'in_hand' && view.phase !== 'in_hand' && view.players.some(player => player.isWinner)
}

/**
 * A river call that also wins comes back labelled as the win, not the call: name it a call again for the
 * room (for as long as that hand stands), so the caller's hand and chips still go in.
 */
function withClosingCall(runtime: SceneRuntime, view: ThreeTableViewModel): ThreeTableViewModel {
  if (view.phase === 'in_hand') {
    runtime.closingCall = null
    return view
  }
  if (runtime.syncedPhase === 'in_hand') {
    const caller = view.players.find(player => {
      const wager = runtime.wagers.get(player.id)
      return player.actionCue === 'ready' && wager !== undefined &&
        getClosingChips(wager, { actionKey: 'closing', bet: player.bet, committed: player.committed }, true) > 0
    })
    if (caller) runtime.closingCall = { playerId: caller.id, key: [caller.id, 'closing', view.handNumber ?? 0].join(':') }
  }
  const call = runtime.closingCall
  if (!call) return view
  return {
    ...view,
    players: view.players.map(player => player.id === call.playerId && player.actionCue === 'ready'
      ? { ...player, actionCue: 'call' as const, actionKey: call.key, wagerIntensity: 0.3 }
      : player),
  }
}

/** Seconds a wager takes from the stack to its spot (hand and glide). `player`: ask for the action being synced. */
function getWagerTravelSeconds(wager: WagerRuntime, player?: ThreePlayerView) {
  const profile = player
    ? getPokerActionMotionProfile(player.actionCue, { actionKey: player.actionKey, playerId: player.id, wagerIntensity: player.wagerIntensity })
    : wager.motionProfile
  const style = !wager.handPushed && (player ? player.actionCue === 'all_in' : wager.slump) ? 'shove' : getHeroPushStyle(profile.wagerStyle)
  if (style === 'shove') return SHOVE_TRAVEL_SECONDS
  return getWagerPushSeconds(style, profile.wagerIntensity) * (wager.handPushed ? wager.pace ?? 1 : OPPONENT_PUSH_STRETCH * getBetTempo(wager.playerId).pace)
}
/** Seconds from an action to its chips leaving the stack: the hero's hand is quick, everyone else has their own pace. */
function getWagerDepartSeconds(player: ThreePlayerView) {
  return player.isHero ? WAGER_DEPART_SECONDS : player.actionCue === 'all_in' ? SHOVE_DEPART_SECONDS : getBetTempo(player.id).depart
}

/** A dealer who also has the small blind (heads-up) deals first. */
const BLIND_AFTER_DEAL_SECONDS = 1.7
/** The two blinds go in one after the other, not as one machine. */
const BLIND_START_SECONDS = 0.12
const BIG_BLIND_LATER_SECONDS = 0.22
/** Longest a blind keeps the hand: the reach, the carry and the way home. */
const BLIND_SECONDS = 1.9

/** Seconds until an opponent's blind leaves their stack in their hand, or null when this sync posts none (or nobody is there to do it). */
function getBlindWait(runtime: SceneRuntime, view: ThreeTableViewModel, player: ThreePlayerView): number | null {
  if (runtime.reducedMotion || player.isHero || view.phase !== 'in_hand' || player.bet <= 0 || isWagerAction(player.actionCue)) return null
  if ((runtime.wagers.get(player.id)?.amount ?? 0) > 0) return null
  const seat = runtime.seats.get(player.id)
  if (!seat?.avatar || seat.passedOut || seat.move) return null
  return (player.isDealer ? BLIND_AFTER_DEAL_SECONDS : BLIND_START_SECONDS) + (player.blindRole === 'big' ? BIG_BLIND_LATER_SECONDS : 0) + getBetTempo(player.id).depart
}

/** The chips standing in the stack an opponent is about to shove, lowest first (none: not a shove). */
const shoved: THREE.Mesh[] = []
function readShovedStack(seat: SeatRuntime | undefined) {
  shoved.length = 0
  if (!seat || seat.isHero || !seat.avatar) return
  for (const chip of seat.stack.chipMeshes) if (chip.visible) shoved.push(chip)
  shoved.sort((a, b) => a.position.y - b.position.y)
}

const carryPoint = new THREE.Vector3()
/**
 * The path an opponent's new chips ride in their hand: off the top of the column nearest the cards, down
 * to the felt and on to the betting spot. The animator gets the same plan, so the fingers stay on them.
 */
function planBetCarry(wager: WagerRuntime, seat: SeatRuntime, player: ThreePlayerView, count: number) {
  let low = Infinity
  let high = 0
  let minX = Infinity
  let maxX = -Infinity
  let x = 0
  let z = 0
  let moving = 0
  for (let index = 0; index < count; index += 1) {
    if (wager.motion[index * WAGER_MOTION_STRIDE + 7] !== CHIP_MOTION_PUSH) continue
    const nx = wager.neat[index * 3]!
    const ny = wager.neat[index * 3 + 1]!
    low = Math.min(low, ny - CHIP_HEIGHT / 2)
    high = Math.max(high, ny + CHIP_HEIGHT / 2)
    minX = Math.min(minX, nx)
    maxX = Math.max(maxX, nx)
    x += nx
    z += wager.neat[index * 3 + 2]!
    moving += 1
  }
  if (moving === 0) return
  const cos = Math.cos(wager.yaw)
  const sin = Math.sin(wager.yaw)
  x /= moving
  z /= moving
  const local = (point: THREE.Vector3): Vec3 => {
    seat.root.worldToLocal(point)
    return [point.x, point.y, point.z]
  }
  const to = local(carryPoint.set(wager.target.x + x * cos + z * sin, wager.target.y + low, wager.target.z - x * sin + z * cos))
  const floor = local(carryPoint.copy(wager.target))[1]
  if (wager.slump) {
    // All in: the stack itself, pushed from where it stands by both hands on its back corners. Every chip
    // starts in its place in the stack; once the hands have let go the towers spill into the resting pile.
    const from = local(seat.stack.group.getWorldPosition(carryPoint))
    from[1] = floor
    to[1] = floor
    const pile = { left: 0, right: 0, back: 0 }
    const moved: number[] = []
    for (let index = 0; index < count; index += 1) if (wager.motion[index * WAGER_MOTION_STRIDE + 7] === CHIP_MOTION_PUSH) moved.push(index)
    // Low chips stay low: both piles in order of height.
    moved.sort((a, b) => wager.neat[a * 3 + 1]! - wager.neat[b * 3 + 1]!)
    const base = seat.stack.group.getWorldPosition(new THREE.Vector3())
    moved.forEach((index, rank) => {
      const offset = index * WAGER_MOTION_STRIDE
      const chip = shoved[rank]
      wager.motion.fill(0, offset, offset + 6)
      if (!chip) return
      chip.getWorldPosition(carryPoint)
      // Off the line the pile rides (which runs from the stack's foot to the pile's middle), in the group's own turn.
      const dx = carryPoint.x - base.x
      const dz = carryPoint.z - base.z
      wager.motion[offset] = dx * cos - dz * sin + x - wager.neat[index * 3]!
      wager.motion[offset + 1] = carryPoint.y - wager.target.y - wager.neat[index * 3 + 1]!
      wager.motion[offset + 2] = dx * sin + dz * cos + z - wager.neat[index * 3 + 2]!
      wager.chipMeshes[index]!.userData.denomination = chip.userData.denomination
      wager.motion[offset + 4] = seat.root.rotation.y + chip.rotation.y - wager.yaw - Number(wager.chipMeshes[index]!.userData.baseYaw ?? 0)
      const spot = local(carryPoint)
      pile.left = Math.max(pile.left, from[0] - spot[0] + CHIP_RADIUS)
      pile.right = Math.max(pile.right, spot[0] - from[0] + CHIP_RADIUS)
      pile.back = Math.max(pile.back, spot[2] - from[2] + CHIP_RADIUS)
    })
    const plan: BetCarryPlan = {
      from, to, floor, height: high - low, spread: (maxX - minX) / 2, size: 1, depart: SHOVE_DEPART_SECONDS, travel: SHOVE_TRAVEL_SECONDS, shove: pile,
    }
    wager.carry = plan
    seat.animator.betCarry = plan
    seat.animator.betCarryKey = player.actionKey
    return
  }
  seat.stackFx.getNearColumnTop(carryPoint)
  const from = local(seat.stack.group.localToWorld(carryPoint))
  const plan: BetCarryPlan = {
    from, to, floor, height: high - low, spread: (maxX - minX) / 2, size: player.wagerIntensity,
    depart: getBetTempo(player.id).depart, travel: getWagerTravelSeconds(wager),
  }
  wager.carry = plan
  seat.animator.betCarry = plan
  seat.animator.betCarryKey = isWagerAction(player.actionCue) ? player.actionKey : seat.blind?.key ?? player.actionKey
}

/** Share of the sweep over which the chips set off one after another (the rest is each chip's own slide). */
const WAGER_SWEEP_TRAIL = 0.32
/** How high swept and paid-out chips hop where their line crosses the propped board. */
const WAGER_SWEEP_HOP = 0.55
/** Clearance kept around the board cards by chips sliding past. */
const BOARD_KEEP_OUT_MARGIN = 0.16
/** At the cards' near edge (which lies on the felt) and beside them a passing chip needs far less room. */
const BOARD_KEEP_OUT_FOOT = 0.02
const BOARD_KEEP_OUT_SIDE = 0.08

/**
 * How messy a bet rests (0 = hand-squared, 1 = chips everywhere): its size, how
 * hard it was put in, and a shove. A bet in front of a player is a neat stack
 * (or a few, by its size) that reads at a glance; only a shoved all-in still
 * leans over. The chill room keeps WAGER_CHILL_CALM of the mess and of the bounce.
 */
const WAGER_MESS_BASE = 0
const WAGER_MESS_PER_SIZE = 0.06
const WAGER_MESS_PER_INTENSITY = 0.05
const WAGER_MESS_SHOVE = 0.22
const WAGER_CHILL_CALM = 0.45

/** Floats per chip in WagerRuntime.motion: start pose (x, y, z, rx, ry, rz), delay (s), kind. */
const WAGER_MOTION_STRIDE = 8
const CHIP_MOTION_REST = 0
/** Thrown: an arc from the stack, a bounce, a short skid and a rattle. */
const CHIP_MOTION_TOSS = 1
/** Pushed out in a tidy stack that slumps into its resting mess as it stops. */
const CHIP_MOTION_PUSH = 2
/** Already on the felt: bumped into its new place as the new chips arrive. */
const CHIP_MOTION_NUDGE = 3
/** A tossed chip's time in the air, the window a toss's chips leave the hand over, and how high they are let go. */
const WAGER_TOSS_FLIGHT_SECONDS = 0.4
const WAGER_TOSS_STAGGER_SECONDS = 0.3
const WAGER_TOSS_RELEASE_HEIGHT = 0.09
/** A pushed stack starts to slump this far through the push; each chip then takes this long to come to rest. */
const WAGER_SLUMP_AT = 0.74
const WAGER_SLUMP_SECONDS = 0.34
const WAGER_NUDGE_SECONDS = 0.3

/**
 * The propped board (from the cards' feet back to under their leaning tops)
 * plus room for a chip: nothing slides through here, it hops over.
 */
const BOARD_KEEP_OUT: FeltRect = {
  minX: BOARD_XS[0]! - BOARD_CARD_WIDTH / 2 - BOARD_KEEP_OUT_SIDE,
  maxX: BOARD_XS[4]! + BOARD_CARD_WIDTH / 2 + BOARD_KEEP_OUT_SIDE,
  minZ: BOARD_Z - (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT) - BOARD_KEEP_OUT_MARGIN,
  maxZ: BOARD_Z + (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT) + BOARD_KEEP_OUT_FOOT,
}

/** When the chips currently being raked into the pot land (-inf if none). */
function getWagerCollectEndsAt(runtime: SceneRuntime, now: number) {
  let endsAt = Number.NEGATIVE_INFINITY
  for (const wager of runtime.wagers.values()) {
    const end = wager.collectStartedAt + WAGER_COLLECT_SECONDS
    if (end > now) endsAt = Math.max(endsAt, end)
  }
  return endsAt
}

/** Seconds the hand takes to carry a bet from the stack to the betting spot (the hands' gestures are timed to it). */
function getWagerPushSeconds(style: PokerActionMotionProfile['wagerStyle'], intensity: number) {
  return style === 'flick' ? 0.78 - intensity * 0.08 : style === 'shove' ? 0.62 - intensity * 0.06 : 0.72
}

function getWagerStyle(wager: WagerRuntime) {
  // The hero's own chips are pushed by the hands on screen (see poseWager): a flick becomes a slide.
  if (wager.handPushed) return getHeroPushStyle(wager.motionProfile.wagerStyle)
  // An all-in is always shoved in as a stack (and slumps), whatever the player's usual way of betting.
  // (Round 5: opponents push their chips too. A flicked bet flew through the air on its own while
  // the hand was still on the stack; now the pile rides the felt with the pushing hand.)
  return wager.slump ? 'shove' : getHeroPushStyle(wager.motionProfile.wagerStyle)
}

/** Remembers where the first `count` chips are right now: they are nudged from there to their new resting places. */
function captureWagerPoses(wager: WagerRuntime, count: number) {
  for (let index = 0; index < count; index += 1) {
    const chip = wager.chipMeshes[index]
    if (!chip) break
    const offset = index * WAGER_MOTION_STRIDE
    wager.motion[offset] = chip.position.x
    wager.motion[offset + 1] = chip.position.y
    wager.motion[offset + 2] = chip.position.z
    wager.motion[offset + 3] = chip.rotation.x
    wager.motion[offset + 4] = chip.rotation.y
    wager.motion[offset + 5] = chip.rotation.z
  }
}

/**
 * Plans the bet that has just gone in: the `resting` chips already out are
 * nudged into their new places (a bigger bet rests a little messier, and its
 * columns close up), the new ones leave the player's stack and are
 * thrown (flick) or pushed out as a stack that slumps (slide, shove). A raise
 * that cannot add chips (the count is log-scaled and capped) puts the top of
 * the pile in again. Everything is laid down here; animateWagers only samples it.
 */
function planWagerMotion(wager: WagerRuntime, resting: number, count: number) {
  const style = getWagerStyle(wager)
  const duration = getWagerTravelSeconds(wager)
  // Only the new chips go in; a pile that cannot grow has its top third or so put in again.
  // (The hero's re-raise used to jump the bet already out back to their stack and push it again.)
  const firstNew = count > resting
      ? resting
      : Math.max(0, count - Math.min(count, 3 + Math.floor(count * 0.3)))
  const thrown = count - firstNew
  const stagger = thrown > 1 ? Math.min(0.05, WAGER_TOSS_STAGGER_SECONDS / (thrown - 1)) : 0
  // Where the stack is, in the wager group's own space (the group sits on the betting spot, turned by yaw).
  const cos = Math.cos(wager.yaw)
  const sin = Math.sin(wager.yaw)
  const dx = wager.start.x - wager.target.x
  const dz = wager.start.z - wager.target.z
  const startX = dx * cos - dz * sin
  const startZ = dx * sin + dz * cos
  let ends = duration
  for (let index = 0; index < wager.chipMeshes.length; index += 1) {
    const offset = index * WAGER_MOTION_STRIDE
    if (index >= count) {
      wager.motion[offset + 7] = CHIP_MOTION_REST
      continue
    }
    if (index < firstNew) {
      wager.motion[offset + 6] = duration * 0.6
      wager.motion[offset + 7] = CHIP_MOTION_NUDGE
      ends = Math.max(ends, duration * 0.6 + WAGER_NUDGE_SECONDS)
      continue
    }
    const seed = (wager.flightSeed + Math.imul(index + 1, 977)) >>> 0
    if (style === 'flick') {
      wager.motion[offset] = startX + (motionUnit(seed, 11) - 0.5) * 0.1
      wager.motion[offset + 1] = CHIP_HEIGHT / 2 + WAGER_TOSS_RELEASE_HEIGHT
      wager.motion[offset + 2] = startZ + (motionUnit(seed, 12) - 0.5) * 0.1
      // Bottom chips first, so each lands on the ones it rests on.
      wager.motion[offset + 6] = (index - firstNew) * stagger
      wager.motion[offset + 7] = CHIP_MOTION_TOSS
      ends = Math.max(ends, wager.motion[offset + 6]! + WAGER_TOSS_FLIGHT_SECONDS + CHIP_SETTLE_SECONDS)
    } else {
      wager.motion[offset + 6] = motionUnit(seed, 13) * 0.06
      wager.motion[offset + 7] = CHIP_MOTION_PUSH
      ends = Math.max(ends, duration * WAGER_SLUMP_AT + wager.motion[offset + 6]! + WAGER_SLUMP_SECONDS)
    }
  }
  wager.motionEndsAt = wager.startedAt + ends
}

/** The bet is down: every chip in its resting pose. */
function settleWager(wager: WagerRuntime) {
  wager.animating = false
  resetChipTransforms(wager.chipMeshes, wager.chipBasePositions)
  for (let index = 0; index < wager.chipMeshes.length; index += 1) {
    wager.chipMeshes[index]!.visible = index < wager.shownCount
  }
}

const wagerPose = createChipPose()
const heroTake = new THREE.Vector3()
const wagerArcStart: [number, number, number] = [0, 0, 0]
const wagerArcEnd: [number, number, number] = [0, 0, 0]
const wagerArcPoint: [number, number, number] = [0, 0, 0]

function applyChipPose(chip: THREE.Object3D, pose: ChipPose) {
  chip.position.set(pose.x, pose.y, pose.z)
  chip.rotation.set(pose.rx, pose.ry, pose.rz)
}

/**
 * End of a street: the bet is raked off the line into the pot, the chips setting off one after another,
 * sliding on the felt, each to its own place in the pile (getPotPileLayout), where it lies as the pile's
 * own chip will. An uncalled bet's chips go back to the stack they came from.
 */
function animateWagerSweep(wager: WagerRuntime, pot: PotRuntime, elapsed: number) {
  const cos = Math.cos(wager.yaw)
  const sin = Math.sin(wager.yaw)
  const count = Math.min(wager.collectCount, wager.chipMeshes.length)
  const slide = WAGER_COLLECT_SECONDS * (1 - WAGER_SWEEP_TRAIL)
  for (let index = 0; index < count; index += 1) {
    const chip = wager.chipMeshes[index]!
    // From wherever it was when the rake reached it (at rest, or still settling).
    const from = index * WAGER_MOTION_STRIDE
    const fromX = wager.motion[from]!
    const fromY = wager.motion[from + 1]!
    const fromZ = wager.motion[from + 2]!
    const seed = (wager.collectSeed + Math.imul(index + 1, 977)) >>> 0
    // Off the top first, with a little disorder.
    const order = count > 1 ? (count - 1 - index) / (count - 1) : 0
    const delay = WAGER_COLLECT_SECONDS * WAGER_SWEEP_TRAIL * (order * 0.65 + motionUnit(seed, 1) * 0.35)
    const progress = THREE.MathUtils.clamp((elapsed - delay) / slide, 0, 1)
    const eased = progress * progress * (3 - 2 * progress)
    const slot = wager.potSlots[index]!
    const place = slot >= 0 ? pot.chipBasePositions[slot]! : null
    let worldX = wager.start.x
    let worldZ = wager.start.z
    let toY = CHIP_HEIGHT / 2
    if (place) {
      worldX = pot.group.position.x + place.x
      worldZ = pot.group.position.z + place.z
      toY = pot.group.position.y + place.y - wager.target.y
    } else if (slot === POT_SLOT_FULL) {
      // Under the middle of a full pile: it is covered before it gets there.
      worldX = pot.group.position.x + (motionUnit(seed, 2) - 0.5) * POT_PILE_RADIUS_X
      worldZ = pot.group.position.z
    }
    const dx = worldX - wager.target.x
    const dz = worldZ - wager.target.z
    const toX = dx * cos - dz * sin
    const toZ = dx * sin + dz * cos
    const rest = place ? pot.chipMeshes[slot]! : null
    const toRx = rest ? Number(rest.userData.restTiltX ?? 0) : 0
    const toRz = rest ? Number(rest.userData.restTiltZ ?? 0) : 0
    const turn = rest ? Number(rest.userData.baseYaw ?? 0) - wager.yaw - wager.motion[from + 4]! : (motionUnit(seed, 4) - 0.5) * 5
    const hop = wager.collectHops && slot !== POT_SLOT_RETURNED ? getFeltHopLift(eased, wager.collectHop[0], wager.collectHop[1], WAGER_SWEEP_HOP) : 0
    // Flat along the felt, and up onto the chips already there only as it reaches them.
    const climb = THREE.MathUtils.smoothstep(eased, 0.72, 0.97)
    const low = Math.min(fromY, CHIP_HEIGHT / 2 + (fromY - CHIP_HEIGHT / 2) * (1 - eased))
    chip.position.set(
      fromX + (toX - fromX) * eased,
      low + (toY - low) * climb + hop + Math.sin(progress * Math.PI) * 0.018,
      fromZ + (toZ - fromZ) * eased
    )
    chip.rotation.set(
      wager.motion[from + 3]! * (1 - eased) + toRx * climb,
      wager.motion[from + 4]! + Math.atan2(Math.sin(turn), Math.cos(turn)) * eased,
      wager.motion[from + 5]! * (1 - eased) + toRz * climb
    )
  }
  wager.group.visible = true
}

/** How far along the betting line an opponent's pushed pile is: carried by the hand for its reach (to 0.6 of the push), then let go to slide on and slow down. */
// (Round 12, measured in real play: the pile is carried for the hand's whole push (about 0.52 s)
// and then slides on for as long again, instead of shooting a metre in a tenth of a second.)
// (Game feel: the carry is as long as it was, the glide after it is shorter.)
const OPPONENT_PUSH_STRETCH = 1.4
const OPPONENT_CARRY_SHARE = 0.57

function getOpponentPushAlong(progress: number, length: number) {
  const share = THREE.MathUtils.clamp(0.5 / Math.max(length, 0.01), 0.2, 0.6)
  if (progress < OPPONENT_CARRY_SHARE) {
    const x = progress / OPPONENT_CARRY_SHARE
    // (Eases in and leaves the hand still moving, so the let-go reads as a shove, not a stop and a jump.)
    return share * x * x * (2 - x)
  }
  const x = Math.min(1, (progress - OPPONENT_CARRY_SHARE) / (1 - OPPONENT_CARRY_SHARE))
  return share + (1 - share) * (1 - (1 - x) * (1 - x))
}

function animateWagers(runtime: SceneRuntime, time: number, reducedMotion: boolean) {
  const calm = runtime.chill ? WAGER_CHILL_CALM : 1
  for (const wager of runtime.wagers.values()) {
    const collectElapsed = time - wager.collectStartedAt
    if (collectElapsed >= 0 && collectElapsed < WAGER_COLLECT_SECONDS && !reducedMotion) {
      if (!wager.collectCaptured) {
        wager.collectCaptured = true
        wager.animating = false
        wager.shownCount = 0
        captureWagerPoses(wager, wager.collectCount)
        for (let index = 0; index < wager.chipMeshes.length; index += 1) wager.chipMeshes[index]!.visible = index < wager.collectCount
      }
      animateWagerSweep(wager, runtime.pot, collectElapsed)
      continue
    }
    if (collectElapsed >= WAGER_COLLECT_SECONDS) deliverToPot(runtime.pot, wager, time)
    if (collectElapsed >= WAGER_COLLECT_SECONDS && wager.amount === 0 && wager.group.visible) {
      wager.group.visible = false
      wager.animating = false
      resetChipTransforms(wager.chipMeshes, wager.chipBasePositions)
    }
    if (!wager.animating) continue

    if (reducedMotion || time >= wager.motionEndsAt) {
      settleWager(wager)
      continue
    }

    const { wagerIntensity } = wager.motionProfile
    const wagerStyle = getWagerStyle(wager)
    const elapsed = time - wager.startedAt
    const duration = getWagerTravelSeconds(wager)
    const progress = THREE.MathUtils.clamp(elapsed / duration, 0, 1)
    // A pushed stack rides this path from the player's stack to the betting spot: a shove never
    // leaves the felt, a slide is carried just clear of it, and the hero's pile stays low so the
    // fingers on its trailing edge never lose it.
    const carryLift = wager.handPushed
      ? (0.035 + wagerIntensity * 0.025) * 0.72
      : wagerStyle === 'shove'
        ? 0
        : 0.05
    wagerArcStart[0] = wager.start.x
    wagerArcStart[1] = wager.start.y
    wagerArcStart[2] = wager.start.z
    wagerArcEnd[0] = wager.target.x
    wagerArcEnd[1] = wager.target.y
    wagerArcEnd[2] = wager.target.z
    // (Round 11, measured in real play: an opponent's arm only reaches about half a metre, but the
    // pile used to race the whole way to the betting line while the hand was still at the stack.
    // Now the pile rides under the pushing hand for its reach, then slides on alone and slows.)
    const along = wager.handPushed ? progress : getOpponentPushAlong(progress, Math.hypot(wager.target.x - wager.start.x, wager.target.z - wager.start.z))
    interpolateWagerArc(wagerArcStart, wagerArcEnd, THREE.MathUtils.clamp(along * 1.04, 0, 1), carryLift, wagerArcPoint)
    // (The hero's pile is where his fingers have it: set down from the top of the stack, or slid over the cloth.)
    if (wager.handPushed) wagerArcPoint[1] = wager.target.y + getHeroPileHeight(getPilePush(elapsed + WAGER_DEPART_SECONDS, duration), wager.lift ?? 0)
    // Offsets are worked out in world space; the group is turned to face along the betting line.
    const yawCos = Math.cos(wager.yaw)
    const yawSin = Math.sin(wager.yaw)
    let offsetX = wagerArcPoint[0] - wager.target.x
    let offsetY = wagerArcPoint[1] - wager.target.y
    let offsetZ = wagerArcPoint[2] - wager.target.z
    const owner = wager.carry ? runtime.seats.get(wager.playerId) : undefined
    if (wager.carry && owner) {
      // In the opponent's hand (seat space, turned to the room's).
      sampleBetCarry(wager.carry, elapsed, wagerArcPoint)
      const yaw = owner.root.rotation.y
      const scale = owner.root.scale.x
      const dx = (wagerArcPoint[0] - wager.carry.to[0]) * scale
      const dz = (wagerArcPoint[2] - wager.carry.to[2]) * scale
      offsetX = dx * Math.cos(yaw) + dz * Math.sin(yaw)
      offsetY = (wagerArcPoint[1] - wager.carry.to[1]) * scale
      offsetZ = dz * Math.cos(yaw) - dx * Math.sin(yaw)
    }
    const carryX = offsetX * yawCos - offsetZ * yawSin
    const carryY = offsetY
    const carryZ = offsetX * yawSin + offsetZ * yawCos
    // Harder bets land harder; the chill room takes the edge off.
    const energy = (0.7 + wagerIntensity * 0.5) * calm
    const tossArc = 0.42 + wagerIntensity * 0.2
    const slumpAt = duration * WAGER_SLUMP_AT
    // A shoved stack holds together under the hands, then its towers run out into the resting pile.
    const letGo = wager.carry?.shove ? getBetLetGoAt(wager.carry) : 0
    const spill = letGo > 0 ? 1 - THREE.MathUtils.smoothstep(elapsed, letGo - 0.05, duration * 0.92) : 0
    const spillDrop = letGo > 0 ? 1 - THREE.MathUtils.smoothstep(elapsed, letGo + 0.05, duration * 0.82) : 0
    const count = Math.min(wager.chipMeshes.length, wager.layoutCount)
    for (let index = 0; index < count; index += 1) {
      const offset = index * WAGER_MOTION_STRIDE
      const kind = wager.motion[offset + 7]!
      if (kind === CHIP_MOTION_REST) continue
      const chip = wager.chipMeshes[index]!
      const base = wager.chipBasePositions[index]!
      const restRx = Number(chip.userData.restTiltX ?? 0)
      const restRy = Number(chip.userData.baseYaw ?? 0)
      const restRz = Number(chip.userData.restTiltZ ?? 0)
      const seed = (wager.flightSeed + Math.imul(index + 1, 977)) >>> 0
      const since = elapsed - wager.motion[offset + 6]!
      if (kind === CHIP_MOTION_TOSS) {
        // Still in the hand until it is let go.
        chip.visible = since >= 0
        sampleChipToss(
          wagerPose, since, WAGER_TOSS_FLIGHT_SECONDS,
          wager.motion[offset]!, wager.motion[offset + 1]!, wager.motion[offset + 2]!,
          base.x, base.y, base.z, restRx, restRy, restRz,
          tossArc + (index % 3) * 0.025, 1, energy, seed
        )
      } else if (kind === CHIP_MOTION_PUSH) {
        // Part of the player's own stack until the hand sets off with it.
        chip.visible = elapsed >= 0
        sampleChipSlump(
          wagerPose, (since - slumpAt) / WAGER_SLUMP_SECONDS,
          wager.neat[index * 3]!, wager.neat[index * 3 + 1]!, wager.neat[index * 3 + 2]!,
          base.x, base.y, base.z, restRx, restRy, restRz,
          Boolean(chip.userData.loose), seed
        )
        if (spill > 0) {
          wagerPose.x += wager.motion[offset]! * spill
          wagerPose.y += wager.motion[offset + 1]! * spillDrop
          wagerPose.z += wager.motion[offset + 2]! * spill
          wagerPose.ry += wager.motion[offset + 4]! * spill
        }
        wagerPose.x += carryX
        wagerPose.y += carryY
        wagerPose.z += carryZ
      } else {
        sampleChipNudge(
          wagerPose, since / WAGER_NUDGE_SECONDS,
          wager.motion[offset]!, wager.motion[offset + 1]!, wager.motion[offset + 2]!,
          wager.motion[offset + 3]!, wager.motion[offset + 4]!, wager.motion[offset + 5]!,
          base.x, base.y, base.z, restRx, restRy, restRz
        )
      }
      applyChipPose(chip, wagerPose)
    }
  }
}

/**
 * Lays a wager's chips out the way they come to rest (see getWagerSplashLayout):
 * columns along the betting line with the odd chip slid off or leaning, never
 * outside the betting spot and never back toward the player's cards.
 */
function layoutWagerChips(wager: WagerRuntime, count: number, seed: number, mess: number, slump: boolean) {
  wager.layoutCount = count
  // The way the stack is pushed, in the group's own space: a shove slumps along it.
  const cos = Math.cos(wager.yaw)
  const sin = Math.sin(wager.yaw)
  const dx = wager.target.x - wager.start.x
  const dz = wager.target.z - wager.start.z
  const slots = getWagerSplashLayout(count, {
    pitch: CHIP_RADIUS * 2 + 0.014,
    chipRadius: CHIP_RADIUS,
    chipHeight: CHIP_HEIGHT,
    levelHeight: CHIP_HEIGHT + 0.002,
    seed,
    mess,
    slump,
    pushX: dx * cos - dz * sin,
    pushZ: dx * sin + dz * cos,
  })
  slots.forEach((slot, index) => {
    const chip = wager.chipMeshes[index]
    const base = wager.chipBasePositions[index]
    if (!chip || !base) return
    base.set(slot.x, slot.y, slot.z)
    chip.userData.baseYaw = slot.ry
    chip.userData.restTiltX = slot.rx
    chip.userData.restTiltZ = slot.rz
    chip.userData.loose = slot.loose
    chip.userData.denomination = slot.denomination
    // Level 0 is on the felt and grounded by a contact shadow (loose chips included).
    chip.userData.level = slot.level
    wager.neat[index * 3] = slot.neatX
    wager.neat[index * 3 + 1] = slot.neatY
    wager.neat[index * 3 + 2] = slot.neatZ
  })
}

/**
 * The pot is a loose pile in the middle of the table, just clear of the board's foot: chips lie where
 * they were raked, flat on the felt, on each other, or leaning off one another's edges
 * (getPotPileLayout). Chip centres stay inside this ellipse, wide and shallow so the pile fits between
 * the board and the hero's bets; it is filled in order, so it only ever grows.
 */
const POT_PILE_RADIUS_X = TABLE_POT_RADIUS_X
const POT_PILE_RADIUS_Z = TABLE_POT_RADIUS_Z
/** Every client piles the pot the same way. */
const POT_PILE_SEED = 0x706f7421
/** The pile takes this long to go still again after chips join it. */
const POT_SETTLE_SECONDS = 0.4

function createPotRuntime(scene: THREE.Scene): PotRuntime {
  const pot = createChipSet(TABLE_POT_MAX_CHIPS)
  pot.group.name = 'table-pot-chip-mound'
  pot.group.position.set(...TABLE_POT_POSITION)
  pot.group.position.y = FELT_TOP_Y
  const pile = getPotPileLayout(pot.chipMeshes.length, {
    chipRadius: CHIP_RADIUS,
    chipHeight: CHIP_HEIGHT,
    radiusX: POT_PILE_RADIUS_X,
    radiusZ: POT_PILE_RADIUS_Z,
    seed: POT_PILE_SEED,
  })
  pile.forEach((slot, index) => {
    const chip = pot.chipMeshes[index]!
    // Spin about the chip's own axis first, then the lean (see ChipPose).
    chip.rotation.order = 'XZY'
    pot.chipBasePositions[index]!.set(slot.x, slot.y, slot.z)
    chip.userData.baseYaw = slot.ry
    chip.userData.restTiltX = slot.rx
    chip.userData.restTiltZ = slot.rz
    chip.userData.denomination = slot.denomination % CHIP_DENOMINATIONS.length
    // Level 0 lies on the felt and is grounded by a contact shadow.
    chip.userData.level = slot.level
  })
  resetChipTransforms(pot.chipMeshes, pot.chipBasePositions)
  scene.add(pot.group)
  return {
    ...pot,
    present: new Uint8Array(pot.chipMeshes.length),
    claimed: 0,
    jostledAt: Number.POSITIVE_INFINITY,
    payoutKey: '',
    payoutStartedAt: Number.NEGATIVE_INFINITY,
    payoutCount: 0,
    payoutTargets: [],
    paidKey: '',
    payoutAmount: 0,
    lastPotAmount: 0,
    payoutLand: new Float32Array(pot.chipMeshes.length * 3),
    payoutLandAt: new Float32Array(pot.chipMeshes.length),
    payoutHops: [],
    payoutSeed: 0,
    payoutRaked: [],
    divideStartedAt: Number.NEGATIVE_INFINITY,
    dividePiles: [],
    divideLayout: [],
    payoutStagger: 0.42,
    payoutFlight: CHIP_FLIGHT_SECONDS,
  }
}

/** An everyday win counts up on the plate as its chips slide over. */
const PAYOUT_COUNT_MS = 1500
const CHIP_FLIGHT_SECONDS = 0.6
/** The pot's chips leave one after another: quick for a small pot, longer the more there is to push (a big one streams: bigMoments). */
const getPayoutStagger = (chips: number) => THREE.MathUtils.clamp(0.08 + chips * 0.014, 0.12, 0.66)
/** Raked in by the hero's own hands: once the heap is home its chips hop onto the stack one after another over this long. */
const getRakeHopWindow = (chips: number) => THREE.MathUtils.clamp(chips * 0.014, 0.1, 0.46)
const RAKE_HOP_SECONDS = 0.17
const RAKE_HOME_AT = HERO_RAKE.pullFrom + HERO_RAKE.pullSeconds
/** Payout chips slide along the felt; where their line crosses the board they hop this high to clear the cards. */
const PAYOUT_ARC_PEAK = 0.6
/** They stop this far short of the winner's stack (on the pot's side of it), spread over this radius. */
const PAYOUT_STOP_SHORT = 0.24
/** The hero's raked heap stops this far short of the top of his stack (its own reach and a column's). */
const RAKE_STOP_SHORT = 0.46
/** How hard the felt brakes them, and from where on their way they climb onto the stack. */
const PAYOUT_FRICTION = 1.9
const PAYOUT_CLIMB_FROM = 0.62

/** Seconds from this payout's first chip leaving to the last one landing. */
function getPotPayoutSeconds(pot: Pick<PotRuntime, 'payoutStagger' | 'payoutFlight' | 'payoutCount' | 'payoutLandAt'>) {
  let last = pot.payoutStagger + pot.payoutFlight
  for (let index = 0; index < pot.payoutCount; index += 1) last = Math.max(last, pot.payoutLandAt[index]!)
  return last + 0.05
}

const payoutLanding = new THREE.Vector3()

/**
 * Gives every chip of the pot its place on a winner's stack and the moment it gets there, and tells the
 * stack: each of its new chips appears as the pot's chip lands on that very spot, so the stack grows
 * chip by chip. (The two counts differ: chips share a spot, or a spot fills just after its neighbour.)
 */
function planPayoutLandings(runtime: SceneRuntime, winners: readonly ThreePlayerView[], now: number) {
  const pot = runtime.pot
  const piles = winners.length
  winners.forEach((winner, pile) => {
    const seat = runtime.seats.get(winner.id)
    const chips: number[] = []
    // The top of the pile leaves first.
    for (let index = pot.payoutCount - 1; index >= 0; index -= 1) if (index % piles === pile) chips.push(index)
    const count = chips.length
    const raked = pot.payoutRaked[pile] === true
    const landAt = (order: number) => raked
      ? RAKE_HOME_AT + (count > 1 ? order / (count - 1) : 0) * getRakeHopWindow(count) + RAKE_HOP_SECONDS
      : (count > 1 ? order / (count - 1) : 0) * pot.payoutStagger + pot.payoutFlight
    const spots = seat?.stackFx.arrivalCount ?? 0
    chips.forEach((index, order) => {
      if (seat) {
        if (spots > 0) seat.stackFx.getArrivalPoint(Math.floor(order * spots / count), payoutLanding)
        else seat.stackFx.getLandingPoint(payoutLanding)
        seat.stack.group.updateWorldMatrix(true, false)
        seat.stack.group.localToWorld(payoutLanding)
      } else {
        payoutLanding.copy(pot.payoutTargets[pile]!)
      }
      payoutLanding.toArray(pot.payoutLand, index * 3)
      pot.payoutLandAt[index] = landAt(order)
    })
    if (seat && spots > 0 && count > 0 && !runtime.reducedMotion) {
      const start = pot.payoutStartedAt
      const step = Math.min(0.03, 0.4 / spots)
      seat.stackFx.bookArrivals(rank => {
        const order = Math.ceil(rank * count / spots)
        const shared = rank - Math.ceil(order * spots / count)
        return start + landAt(Math.min(count - 1, order)) + Math.max(0, shared) * step
      }, now)
    }
  })
}

/** The pile is gone from the felt (paid out, or a new hand). */
function clearPotPile(pot: PotRuntime) {
  pot.present.fill(0)
  pot.claimed = 0
  pot.jostledAt = Number.POSITIVE_INFINITY
  pot.group.visible = false
  for (const chip of pot.chipMeshes) chip.visible = false
}

function syncPot(runtime: SceneRuntime, view: ThreeTableViewModel) {
  const now = (performance.now() - runtime.startTime) / 1000
  const pot = runtime.pot
  const winners = view.players.filter(player => player.isWinner || view.payoutIds?.includes(player.id))
  const winnerKey = winners.map(player => player.id).join(',')
  // (A hand won by a fold keeps its pot in the snapshot until the next one starts: once it has been
  // paid out it is gone from the felt, and must not come back.)
  const paid = winners.length > 0 && winnerKey === pot.paidKey
  const count = paid ? 0 : getWagerChipCount(view.collectedPot, view.bigBlind, pot.chipMeshes.length)
  const payoutRunning = pot.payoutKey !== '' && now - pot.payoutStartedAt < getPotPayoutSeconds(pot)
  const foldWin = isFoldWinSync(runtime, view)
  if (winners.length > 0 && !view.payoutHeld && winnerKey !== pot.payoutKey && winnerKey !== pot.paidKey) {
    // Payout: the pot is pushed across the felt to each winner, its chips
    // trailing out behind and stopping at the foot of the winner's own stack
    // (which takes them in), while the pot readout counts down.
    pot.payoutKey = winnerKey
    const lead = foldWin ? FOLD_WIN_LEAD_SECONDS : 0
    pot.payoutStartedAt = now + lead
    // Everything raked in this hand, the last street's bets included (they arrive before the pile sets off).
    if (!foldWin) for (const wager of runtime.wagers.values()) deliverToPot(pot, wager, now)
    fillPotFromAmount(pot, count)
    pot.payoutCount = pot.claimed
    pot.payoutAmount = Math.max(view.pot, pot.lastPotAmount)
    pot.payoutSeed = hashMotionSeed(`payout:${winnerKey}:${view.handNumber ?? 0}`)
    // A big pot streams across the felt (bigMoments getPayoutStream), the stack counting up with it.
    const stream = runtime.moment.view?.payout
    pot.payoutStagger = stream && !runtime.reducedMotion ? stream.staggerSeconds : getPayoutStagger(pot.payoutCount)
    pot.payoutFlight = stream && !runtime.reducedMotion ? stream.flightSeconds : CHIP_FLIGHT_SECONDS
    pot.payoutTargets = winners.map(winner => {
      const winnerSeat = runtime.seats.get(winner.id)
      let target: THREE.Vector3
      if (winnerSeat) {
        winnerSeat.stack.group.updateWorldMatrix(true, false)
        target = winnerSeat.stack.group.localToWorld(winnerSeat.stackFx.getLandingPoint(new THREE.Vector3()))
        // Short of the stack, on the side the pot comes from.
        const towardX = pot.group.position.x - target.x
        const towardZ = pot.group.position.z - target.z
        const distance = Math.hypot(towardX, towardZ)
        // (The hero's own rake brings a whole heap: it stops with its edge at the stack's foot.)
        const short = winner.isHero ? RAKE_STOP_SHORT : PAYOUT_STOP_SHORT
        if (distance > short * 2) {
          target.x += (towardX / distance) * short
          target.z += (towardZ / distance) * short
        }
      } else {
        target = toVector3(getTableWagerStartPoint(toVisualSeat(winner.visualSeat)))
      }
      target.y = FELT_TOP_Y + CHIP_HEIGHT / 2
      return target
    })
    pot.payoutHops = []
    pot.payoutRaked = winners.map(winner => winner.isHero && runtime.firstPersonHands.root.visible && !runtime.reducedMotion)
    if (pot.payoutRaked.some(Boolean)) {
      // The heap the hero's hands sweep his share into, and how wide the pot lies before they do.
      pot.rakeHeap = getPotPileLayout(Math.ceil(pot.payoutCount / pot.payoutTargets.length), {
        chipRadius: CHIP_RADIUS,
        chipHeight: CHIP_HEIGHT,
        radiusX: RAKE_HEAP_RADIUS,
        radiusZ: RAKE_HEAP_RADIUS * 0.8,
        seed: pot.payoutSeed,
      })
      pot.rakeTop = pot.rakeHeap.reduce((top, slot) => Math.max(top, slot.y), 0) + CHIP_HEIGHT / 2
      pot.rakeHalfW = CHIP_RADIUS
      for (let index = 0; index < pot.payoutCount; index += 1) pot.rakeHalfW = Math.max(pot.rakeHalfW, Math.abs(pot.chipBasePositions[index]!.x) + CHIP_RADIUS * 0.6)
    }
    for (const target of pot.payoutTargets) {
      const span: [number, number] = [1, 0]
      getSegmentRectSpan(pot.group.position.x, pot.group.position.z, target.x, target.z, BOARD_KEEP_OUT, span)
      pot.payoutHops.push(span[0], span[1])
    }
    // A chopped pot is cut into one pile per winner, and the piles sit a beat before
    // they go (not when the hero's own hands rake theirs in: that gesture keeps its clock).
    pot.divideStartedAt = Number.NEGATIVE_INFINITY
    pot.dividePiles = []
    if (pot.payoutTargets.length > 1 && !runtime.reducedMotion && !pot.payoutRaked.some(Boolean)) {
      pot.divideStartedAt = now + lead
      pot.payoutStartedAt = now + lead + SPLIT_DIVIDE_SECONDS
      pot.group.updateWorldMatrix(true, false)
      const directions: number[] = []
      for (const target of pot.payoutTargets) {
        const local = pot.group.worldToLocal(target.clone())
        directions.push(local.x, local.z)
      }
      getSplitPileOffsets(directions, pot.dividePiles)
      // Each pile is a smaller heap of its own (chips find the low ground, as in the pot).
      pot.divideLayout = getPotPileLayout(Math.ceil(pot.payoutCount / pot.payoutTargets.length), {
        chipRadius: CHIP_RADIUS,
        chipHeight: CHIP_HEIGHT,
        radiusX: SPLIT_PILE_RADIUS,
        radiusZ: SPLIT_PILE_RADIUS * 0.85,
        seed: pot.payoutSeed,
      })
      emitTableSound('chips_sweep', lead, pot.group.position.x, pot.group.position.z, pot.payoutCount, 0.55, SPLIT_DIVIDE_SECONDS * 0.6)
    }
    planPayoutLandings(runtime, winners, now)
    if (pot.payoutCount > 0) emitTableSound('chips_payout', pot.payoutStartedAt - now, pot.payoutTargets[0]?.x ?? pot.group.position.x, pot.payoutTargets[0]?.z ?? pot.group.position.z, pot.payoutCount, 0, getPotPayoutSeconds(pot))
  } else if (winners.length === 0) {
    pot.paidKey = ''
    if (!payoutRunning) {
      pot.payoutKey = ''
      pot.payoutTargets = []
    }
  }
  if (!pot.payoutKey && winners.length === 0) {
    pot.lastPotAmount = Math.max(view.pot, view.collectedPot)
  }
  if (!pot.payoutKey) {
    const raking = [...runtime.wagers.values()].some(wager => wager.undelivered)
    // Paid, or a new hand: the felt is clear. Otherwise what has been raked in stays there; only a room
    // that never saw it come in (a refresh, a late joiner) lays the pile out from the amount.
    if (paid || (view.collectedPot <= 0 && !raking)) {
      if (pot.claimed > 0) clearPotPile(pot)
    } else if (!raking) {
      fillPotFromAmount(pot, count)
    }
  }

  const host = runtime.renderer.domElement.parentElement
  if (host) {
    host.dataset.potChipCount = String(count)
    host.dataset.potAmount = String(view.pot)
    host.dataset.collectedPotAmount = String(view.collectedPot)
  }
}

/** An empty pile for a pot that has money in it: lay out what that amount looks like, at rest. */
function fillPotFromAmount(pot: PotRuntime, count: number) {
  if (pot.claimed > 0 || count <= 0) return
  pot.claimed = Math.min(count, pot.chipMeshes.length)
  resetChipTransforms(pot.chipMeshes, pot.chipBasePositions)
  for (let index = 0; index < pot.claimed; index += 1) {
    pot.present[index] = 1
    pot.chipMeshes[index]!.visible = true
  }
  pot.group.visible = true
}

const payoutStart = new THREE.Vector3()
const payoutEnd = new THREE.Vector3()
const payoutPoint = new THREE.Vector3()
const potPose = createChipPose()
const splitPile = { pile: 0, rank: 0 }
const splitHome = new THREE.Vector3()
/** Footprint radius of each cut pile (the whole pot's is POT_PILE_RADIUS_X x _Z). */
const SPLIT_PILE_RADIUS = 0.3

/**
 * Where chip `index` of a chopped pot sits once the pot is cut (pot space, into `out`):
 * its place in a mound of its own pile's size, drawn out toward its winner. False when
 * the pot is not being divided.
 */
function getSplitHome(pot: PotRuntime, index: number, out: THREE.Vector3): PotPileChip | null {
  const piles = pot.dividePiles.length / 2
  if (pot.divideStartedAt === Number.NEGATIVE_INFINITY || piles < 2) return null
  getSplitPile(index, piles, splitPile)
  const home = pot.divideLayout[splitPile.rank]
  if (!home) return null
  out.set(home.x + pot.dividePiles[splitPile.pile * 2]!, home.y, home.z + pot.dividePiles[splitPile.pile * 2 + 1]!)
  return home
}

/** Formats a chip amount like the DOM pot label ($1,600 / $12.5K). */
function formatPotAmount(amount: number) {
  if (amount >= 1000000) return `$${(amount / 1000000).toFixed(2)}M`
  if (amount >= 10000) return `$${(amount / 1000).toFixed(1)}K`
  return `$${Math.round(amount).toLocaleString()}`
}

/**
 * The DOM pot label disappears the moment the payout starts; this readout
 * takes its place and counts down as each chip lands on the winner's stack.
 */
function updatePayoutReadout(host: HTMLElement, amount: number | null) {
  const readout = cachedQuery(host, '.payout-pot-readout')
  if (!readout) return
  const visible = amount !== null
  if (readout.dataset.visible !== String(visible)) readout.dataset.visible = String(visible)
  if (amount === null) return
  const value = readout.querySelector('b')
  const text = formatPotAmount(amount)
  if (value && value.textContent !== text) value.textContent = text
}

function animatePot(runtime: SceneRuntime, time: number, reducedMotion: boolean, host: HTMLElement) {
  const pot = runtime.pot
  if (pot.payoutKey && pot.payoutTargets.length > 0) {
    const payoutSeconds = getPotPayoutSeconds(pot)
    const elapsed = reducedMotion ? payoutSeconds : time - pot.payoutStartedAt
    const count = pot.payoutCount
    let landed = 0
    pot.group.updateWorldMatrix(true, false)
    // A chopped pot: the cut (chips slide apart into a pile per winner, then sit a beat).
    const cut = reducedMotion ? 1 : getSplitCut(time - pot.divideStartedAt)
    pot.chipMeshes.forEach((chip, index) => {
      const base0 = pot.chipBasePositions[index]
      const target = pot.payoutTargets[index % pot.payoutTargets.length]
      if (!base0 || !target || index >= count) {
        chip.visible = false
        return
      }
      // (Before it sets off: only what has been raked in so far.)
      if (elapsed < 0 && !pot.present[index]) {
        chip.visible = false
        return
      }
      const home = getSplitHome(pot, index, splitHome)
      const divided = home !== null
      const base = divided ? splitHome : base0
      // (A cut chip is turned a little as it is slid into its pile, and comes to rest as its heap has it.)
      const cutYaw = divided ? (motionUnit((pot.payoutSeed + index * 131) >>> 0, 4) - 0.5) * 0.8 : 0
      if (home && elapsed < 0) {
        // Cutting: from its place in the whole pot to its place in its pile, along the felt
        // (a chip from high in the mound drops as it goes; every chip lifts a hair as it's slid).
        chip.visible = true
        chip.position.lerpVectors(base0, splitHome, cut)
        chip.position.y += Math.sin(cut * Math.PI) * 0.006
        const fromRx = Number(chip.userData.restTiltX ?? 0)
        const fromRz = Number(chip.userData.restTiltZ ?? 0)
        chip.rotation.set(
          fromRx + (home.rx - fromRx) * cut,
          Number(chip.userData.baseYaw ?? 0) + cut * cutYaw,
          fromRz + (home.rz - fromRz) * cut
        )
        return
      }
      // Top of the mound leaves first so the pile visibly shrinks.
      const order = count - 1 - index
      const raked = pot.payoutRaked[index % pot.payoutTargets.length] === true
      const landAt = pot.payoutLandAt[index]!
      if (elapsed >= landAt) {
        // It has landed: the winner's own stack shows it from here.
        landed += 1
        chip.visible = false
        return
      }
      const progress = raked
        ? (elapsed > 0 ? THREE.MathUtils.clamp(elapsed / landAt, 0.001, 0.999) : 0)
        : THREE.MathUtils.clamp((elapsed - (landAt - pot.payoutFlight)) / pot.payoutFlight, 0, 1)
      chip.visible = true
      const restRx = home ? home.rx : Number(chip.userData.restTiltX ?? 0)
      const restRy = Number(chip.userData.baseYaw ?? 0) + cutYaw
      const restRz = home ? home.rz : Number(chip.userData.restTiltZ ?? 0)
      if (progress <= 0) {
        chip.position.copy(base)
        chip.rotation.set(restRx, restRy, restRz)
        return
      }
      const targetIndex = index % pot.payoutTargets.length
      const seed = (pot.payoutSeed + Math.imul(index + 1, 977)) >>> 0
      payoutStart.copy(base)
      pot.group.localToWorld(payoutStart)
      payoutLanding.fromArray(pot.payoutLand, index * 3)
      let eased: number
      if (raked) {
        // It lies still until the hands are at its ends, is swept together between them, and goes with
        // the hand to the foot of the stack; then its chips go up onto the stack one by one.
        const slot = pot.rakeHeap?.[Math.floor(index / pot.payoutTargets.length)]
        const swept = getHeroRakeGather(elapsed - (1 - Math.min(1, Math.abs(base.x) / Math.max(0.2, pot.rakeHalfW ?? 1))) * 0.07)
        eased = getHeroRakePull(elapsed - motionUnit(seed, 1) * 0.045)
        pot.group.getWorldPosition(payoutEnd)
        payoutPoint.lerpVectors(payoutEnd, target, eased)
        payoutPoint.x += base.x + ((slot?.x ?? 0) - base.x) * swept
        payoutPoint.z += base.z + ((slot?.z ?? 0) - base.z) * swept
        payoutPoint.y = pot.group.position.y + base.y + ((slot?.y ?? base.y) - base.y) * swept
        // (Turned over and jostled as it is swept, flat again on the stack.)
        eased = Math.max(swept * 0.4, eased)
        const hop = THREE.MathUtils.clamp(1 - (landAt - elapsed) / RAKE_HOP_SECONDS, 0, 1)
        if (hop > 0) {
          payoutPoint.lerp(payoutLanding, THREE.MathUtils.smoothstep(hop, 0, 1))
          payoutPoint.y += Math.sin(hop * Math.PI) * 0.09
        }
      } else {
        // Shoved off along the felt, braking, then up onto its own place on the winner's stack.
        eased = 1 - Math.pow(1 - progress, PAYOUT_FRICTION)
        payoutPoint.lerpVectors(payoutStart, payoutLanding, eased)
        const climb = THREE.MathUtils.clamp((progress - PAYOUT_CLIMB_FROM) / (1 - PAYOUT_CLIMB_FROM), 0, 1)
        const low = payoutStart.y + (target.y - payoutStart.y) * Math.min(1, eased * 1.6)
        payoutPoint.y = low + (payoutLanding.y - low) * THREE.MathUtils.smoothstep(climb, 0, 0.85) + Math.sin(climb * Math.PI) * 0.07
      }
      // Flat on the felt all the way, except over the propped board cards.
      const hopIn = pot.payoutHops[targetIndex * 2] ?? 1
      const hopOut = pot.payoutHops[targetIndex * 2 + 1] ?? 0
      if (hopOut > hopIn) payoutPoint.y += getFeltHopLift(eased, hopIn, hopOut, PAYOUT_ARC_PEAK + (order % 4) * 0.03)
      if (!raked) payoutPoint.y += Math.sin(progress * Math.PI) * 0.016
      pot.group.worldToLocal(payoutPoint)
      chip.position.copy(payoutPoint)
      // Lies down flat and turns a little as it skids.
      chip.rotation.set(restRx * (1 - eased), restRy + eased * (motionUnit(seed, 3) - 0.5) * 6, restRz * (1 - eased))
    })
    const remaining = elapsed >= payoutSeconds ? 0 : pot.payoutAmount * (1 - (count > 0 ? landed / count : THREE.MathUtils.clamp(elapsed / payoutSeconds, 0, 1)))
    // Fades out on the last chip's landing (never parks on "$0").
    updatePayoutReadout(host, pot.payoutAmount > 0 && remaining > 0 && elapsed < payoutSeconds + 0.35 ? remaining : null)
    if (elapsed >= payoutSeconds + 0.35) {
      // Done: remember who was paid so the lingering winner flag never replays it.
      pot.paidKey = pot.payoutKey
      pot.payoutKey = ''
      pot.payoutTargets = []
      pot.divideStartedAt = Number.NEGATIVE_INFINITY
      pot.dividePiles = []
      pot.divideLayout = []
      resetChipTransforms(pot.chipMeshes, pot.chipBasePositions)
      clearPotPile(pot)
    } else {
      pot.group.visible = true
    }
    return
  }
  updatePayoutReadout(host, null)
  if (pot.jostledAt === Number.POSITIVE_INFINITY) return

  // The chips that have just been raked in lie exactly where they arrived; the whole pile gives a
  // little as they land, and goes still.
  const progress = reducedMotion ? 1 : THREE.MathUtils.clamp((time - pot.jostledAt) / POT_SETTLE_SECONDS, 0, 1)
  if (progress >= 1) {
    resetChipTransforms(pot.chipMeshes, pot.chipBasePositions)
    pot.jostledAt = Number.POSITIVE_INFINITY
    return
  }
  const energy = runtime.chill ? WAGER_CHILL_CALM : 1
  const jostle = Math.sin(progress * Math.PI) * (1 - progress) * energy
  for (let index = 0; index < pot.claimed; index += 1) {
    if (!pot.present[index]) continue
    const chip = pot.chipMeshes[index]!
    const base = pot.chipBasePositions[index]!
    const phase = motionUnit((POT_PILE_SEED + Math.imul(index + 1, 977)) >>> 0, 13) * Math.PI * 2
    chip.position.set(base.x, base.y + jostle * 0.008, base.z)
    chip.rotation.set(
      Number(chip.userData.restTiltX ?? 0) + jostle * 0.06 * Math.cos(phase),
      Number(chip.userData.baseYaw ?? 0),
      Number(chip.userData.restTiltZ ?? 0) + jostle * 0.06 * Math.sin(phase)
    )
  }
}

const armContexts = new WeakMap<SeatRuntime, ArmSolveContext>()

/**
 * Reaches each hand to its animator target and orients it (arm IK with elbow
 * clearance, shoulder assist, hand frames and forearm twist: avatarBodyArms.ts).
 */
function solveSeatArms(seat: SeatRuntime, pose: AvatarPose, flipTarget: Vec3 | null = null, delta = 1 / 60) {
  const avatar = seat.avatar
  if (!avatar) return
  let context = armContexts.get(seat)
  if (!context) {
    context = {
      root: seat.root,
      bones: avatar.bones,
      anchors: seat.anchors,
      model: avatar.model,
      body: seat.body,
      applyOffset: (bone, x, y, z) => applyAvatarBoneOffset(seat, bone, x, y, z),
    }
    armContexts.set(seat, context)
  }
  context.bones = avatar.bones
  context.model = avatar.model
  context.anchors = seat.anchors
  context.cardsVisible = seat.cards.visible
  solveAvatarArms(context, pose, { flipTarget, delta })
}

const flipTargetWorld = new THREE.Vector3()

/** Converts an active flick-off into animator input (target in seat space). */
function getFlipOffInput(seat: SeatRuntime, time: number, seats: ReadonlyMap<string, SeatRuntime>) {
  const gesture = seat.flipOff
  if (!gesture) return null
  const elapsed = time - gesture.startedAt
  if (elapsed > FLIP_OFF_SECONDS) {
    seat.flipOff = null
    return null
  }
  const target = seats.get(gesture.targetId)
  // Aim at the target's face (their head bone when it is loaded).
  const targetHead = target?.avatar?.bones.get('Head')
  if (targetHead) {
    targetHead.getWorldPosition(flipTargetWorld)
    flipTargetWorld.y += 0.12
  } else {
    if (target) target.root.getWorldPosition(flipTargetWorld)
    else flipTargetWorld.set(0, 0, 4.4)
    flipTargetWorld.y += 1.4
  }
  const local = seat.root.worldToLocal(flipTargetWorld.clone())
  return { elapsed, target: [local.x, local.y, local.z] as Vec3 }
}

const IDENTITY_QUATERNION = new THREE.Quaternion()
const drinkWristWorld = new THREE.Vector3()
const drinkKnuckleWorld = new THREE.Vector3()
const drinkForward = new THREE.Vector3()

const drinkMouthWorld = new THREE.Vector3()
const drinkRestWorld = new THREE.Vector3()
const drinkAxis = new THREE.Vector3()
const drinkUp = new THREE.Vector3(0, 1, 0)
const drinkTilt = new THREE.Quaternion()
const drinkYaw = new THREE.Quaternion()
/** Glass height (rim above base) at prop scale 1. */
const DRINK_RIM_HEIGHT = 0.23

/**
 * The drink's whole life on the table: it lands on the felt beside the
 * drinker with a little bounce, the hand takes it, the rim goes to the
 * actual mouth (tipped along the hand-to-mouth line), it is set back down on
 * the same spot, and shrinks away once the hand has left it.
 */
function placeDrinkProp(seat: SeatRuntime, pose: AvatarPose, time: number) {
  const prop = seat.drinkProp
  if (!prop) return
  prop.group.visible = seat.root.visible
  if (!seat.root.visible) return
  const elapsed = time - seat.drinkStartedAt
  const END = DRINK_DURATION + 0.3
  if (elapsed < 0 || elapsed > END || seat.passedOut) {
    prop.group.visible = false
    return
  }
  const scale = seat.root.scale.x
  // Arrives with a small overshoot, leaves with a quick shrink.
  const arrive = THREE.MathUtils.clamp(elapsed / 0.22, 0, 1)
  const arriveScale = arrive >= 1 ? 1 : 1 + 2.4 * Math.pow(arrive - 1, 3) + 1.4 * Math.pow(arrive - 1, 2)
  const leave = THREE.MathUtils.smoothstep(elapsed, DRINK_DURATION - 0.05, END)
  const size = scale * 0.95 * Math.max(0.001, arriveScale * (1 - leave))

  const rest = seat.anchors.drinkRest
  seat.root.localToWorld(drinkRestWorld.set(rest[0], rest[1] - 0.02, rest[2]))
  const inHand = THREE.MathUtils.smoothstep(elapsed, 0.26, 0.4) * (1 - THREE.MathUtils.smoothstep(elapsed, 2.14, 2.3))
  // Held in the left hand: the glass sits on the felt to the player's left.
  const wrist = seat.avatar?.bones.get('WristL')
  // Grip centre: halfway from the wrist to the knuckle row (the palm), where a fist closes on a glass.
  const knuckle = seat.avatar?.bones.get('Middle2L')
  drinkYaw.setFromAxisAngle(drinkUp, seat.root.rotation.y)
  if (!wrist || inHand <= 0.001) {
    prop.group.position.copy(drinkRestWorld)
    prop.group.quaternion.copy(drinkYaw)
    prop.group.scale.setScalar(size)
    return
  }
  wrist.getWorldPosition(drinkWristWorld)
  if (knuckle) {
    knuckle.getWorldPosition(drinkKnuckleWorld)
    drinkWristWorld.lerp(drinkKnuckleWorld, 0.5)
  }
  // Base of the glass in the fist, just in front of the palm.
  drinkForward.set(0, 0, -1).applyQuaternion(seat.root.quaternion)
  drinkWristWorld.addScaledVector(drinkForward, 0.06 * scale)
  drinkWristWorld.y -= 0.12 * scale
  prop.group.position.lerpVectors(drinkRestWorld, drinkWristWorld, inHand)
  prop.group.quaternion.copy(drinkYaw)

  const lift = THREE.MathUtils.clamp(pose.drinkLift, 0, 1)
  const head = seat.avatar?.bones.get('Head')
  const mouth = seat.mouthInHead
  if (lift > 0.001 && head && mouth) {
    // Tip the glass so its rim meets the lips: the glass axis swings from
    // upright to the line from the fist to the mouth.
    head.localToWorld(drinkMouthWorld.copy(mouth))
    const rim = DRINK_RIM_HEIGHT * size
    drinkAxis.subVectors(drinkMouthWorld, prop.group.position)
    const reach = drinkAxis.length()
    if (reach > 1e-4) {
      drinkAxis.divideScalar(reach)
      // Past vertical: the glass tips over the lips as the head goes back.
      drinkAxis.addScaledVector(drinkForward, 0.35 * lift).normalize()
      drinkTilt.setFromUnitVectors(drinkUp, drinkAxis)
      prop.group.quaternion.premultiply(drinkTilt.slerp(IDENTITY_QUATERNION, 1 - lift))
      const at = THREE.MathUtils.smoothstep(lift, 0.25, 1)
      // Base where it has to be for the rim to touch the mouth.
      drinkAxis.copy(drinkUp).applyQuaternion(prop.group.quaternion)
      drinkRestWorld.copy(drinkMouthWorld).addScaledVector(drinkAxis, -rim)
      prop.group.position.lerp(drinkRestWorld, at)
      // The fist goes with the glass: re-reach the arm so the grip (the same
      // point the glass hangs from above) lands on the glass at the lips,
      // instead of the glass floating up to the mouth out of a lower hand.
      const chain = getArmChain(seat.avatar?.bones.get('UpperArmL'), seat.avatar?.bones.get('LowerArmL'), wrist)
      if (chain && at > 0.001) {
        // Elbow down and a little out/forward: the forearm comes up from
        // below to the mouth instead of lying across the face.
        const shoulderL = seat.anchors.shoulderL
        drinkElbowPole.set(shoulderL[0] + 0.1, shoulderL[1] - 1.7, shoulderL[2] - 0.05)
        seat.root.localToWorld(drinkElbowPole)
        // Two passes: the grip-to-wrist offset depends on the solved forearm.
        for (let pass = 0; pass < 2; pass += 1) {
          wrist.getWorldPosition(drinkGripOffset)
          drinkGripTarget.copy(drinkGripOffset)
          if (knuckle) drinkGripTarget.lerp(knuckle.getWorldPosition(drinkKnuckleWorld), 0.5)
          // Grip offset from the wrist bone, as measured on the live hand.
          drinkGripOffset.subVectors(drinkGripTarget, drinkGripOffset)
          // Where the grip should be on the (tipped) glass: low on its body.
          // (The fist wraps the glass from its own, left, side.)
          drinkGripTarget.copy(prop.group.position).addScaledVector(drinkAxis, 0.08 * size / 0.95).sub(drinkGripOffset)
          drinkGripTarget.addScaledVector(drinkSide.set(-1, 0, 0).applyQuaternion(seat.root.quaternion), 0.045 * scale)
          solveArmIK(chain, drinkGripTarget, drinkElbowPole, at)
        }
      }
    }
  }
  prop.group.scale.setScalar(size)
}

const drinkGripOffset = new THREE.Vector3()
const drinkGripTarget = new THREE.Vector3()
const drinkElbowPole = new THREE.Vector3()
const drinkSide = new THREE.Vector3()

/** The skin warms a little as the beers go down (the rosy cheeks themselves are face decals). */
function flushCheeks(seat: SeatRuntime) {
  const skin = seat.avatar?.materials.find(material => /^skin$/i.test(material.name)) as THREE.MeshToonMaterial | undefined
  if (!skin?.color || !seat.skinBaseColor) return
  const flush = Math.min(1, seat.drunkLevel / 10) * 0.12
  skin.color.copy(seat.skinBaseColor).lerp(DRUNK_FLUSH, flush)
  if (seat.folded) skin.color.multiplyScalar(0.5)
}

const DRUNK_FLUSH = new THREE.Color('#ff6b6b')
/** Per-frame scratch for the social reactions (latest action, winner, hero bearing); see avatarSocialFeed. */
const tableSocialFrame = createTableSocialFrame()


/**
 * One seat's smoke break for this frame: who may smoke, what interrupts it, and the pose overlay.
 * Returns true when the seat has its props (so they can be seated after the arm solve).
 */
function stepSeatSmokeBreak(
  seat: SeatRuntime,
  table: SmokeTable,
  pose: AvatarPose,
  time: number,
  delta: number,
  reducedMotion: boolean,
  winner: boolean,
  cueActive: boolean,
  prank: SeatPrankInput | null,
  flipping: boolean,
  dealing: boolean
) {
  const bones = seat.avatar?.bones
  if (!bones || !seat.avatarMixer) return false
  if (!seat.smokeRig) {
    seat.smokeRig = createSeatSmokeRig(table)
    seat.root.add(seat.smokeRig.group)
  }
  const fun = seat.funPose
  const pranked = Boolean(prank && (prank.shotElapsed !== null || prank.bonkElapsed !== null || prank.chipFlick || prank.punch || prank.punchedElapsed !== null || prank.cheersRaise > 0.01))
  const drinking = time - seat.drinkStartedAt < DRINK_DURATION + 0.3
  let urgent = cueActive || seat.peeking || pranked || flipping || dealing || drinking || seat.passedOut
  let busy = seat.acting || seat.loser
  let force: string | null = null
  let quiet = false
  let freeze: number | null = null
  if (process.env.NODE_ENV !== 'production') {
    // Dev review: window.__smokeForce = { [visualSeat]: 'win' | 'break' | 'big' | 'drag' | 'stub' | 'park' } (used once);
    // window.__smokeQuiet = true stops the random breaks.
    const forces = (globalThis as { __smokeForce?: Record<number, string | undefined> }).__smokeForce
    force = forces?.[seat.visualSeat] ?? null
    if (force && forces) delete forces[seat.visualSeat]
    quiet = Boolean((globalThis as { __smokeQuiet?: boolean }).__smokeQuiet)
    // window.__smokeFree = true: nothing interrupts (for filming one clean sequence).
    freeze = (globalThis as { __smokeFreeze?: number | null }).__smokeFreeze ?? null
    if ((globalThis as { __smokeFree?: boolean }).__smokeFree) {
      urgent = false
      busy = false
    }
  }
  stepSeatSmoke(seat.smoke, table.roster, {
    id: seat.playerId,
    time,
    delta,
    reducedMotion,
    eligible: seat.root.visible && !seat.passedOut && !fun?.tripping && fun?.blackoutElapsed == null && fun?.dazedElapsed == null,
    winner,
    winHandsFree: getRealWinHandsFreeAt(seat.animator),
    busy,
    toAct: seat.acting || cueActive,
    urgent,
    force,
    quiet,
    freeze,
  })
  stepSmokeSprings(seat.smoke, delta, reducedMotion)
  seat.animator.leftBusy = seat.smoke.value.own
  if (!reducedMotion) applySmokePose(seat.smoke, pose, seat.anchors)
  return true
}

/**
 * Potato tier (see the seat loop in renderFrame): a seat that may pose at half
 * rate. Anything that moves with purpose (its turn, a cue, a deal, a drink, a
 * prank, a peek, a win or loss, the hero) keeps the full rate.
 */
function isSeatIdle(seat: SeatRuntime, prank: SeatPrankInput | null, dealer: DealerRuntime | null, time: number) {
  if (seat.blind || seat.move || seat.shift || seat.isHero || seat.acting || seat.winner || seat.loser || seat.peeking || prank || seatHasDevReaction(seat.visualSeat)) return false
  if (dealer && dealer.seatId === seat.playerId) return false
  if (time - seat.drinkStartedAt < DRINK_DURATION + 0.3) return false
  return !getSeatPlayback(seat, time * 1000).isActive
}

/** Skeletons held still for this frame (no bone matrices, no bone texture upload); woken after the draw. */
const restingSkeletons: THREE.Skeleton[] = []
const REST_SKELETON = () => {}
const seatSkeletons = new WeakMap<SeatRuntime, { avatar: SeatRuntime['avatar']; children: number; list: THREE.Skeleton[] }>()
function restSeatSkeletons(seat: SeatRuntime) {
  let cached = seatSkeletons.get(seat)
  if (!cached || cached.avatar !== seat.avatar || cached.children !== seat.root.children.length) {
    const list: THREE.Skeleton[] = []
    seat.root.traverse(object => {
      const skeleton = (object as THREE.SkinnedMesh).isSkinnedMesh ? (object as THREE.SkinnedMesh).skeleton : null
      if (skeleton && !list.includes(skeleton)) list.push(skeleton)
    })
    cached = { avatar: seat.avatar, children: seat.root.children.length, list }
    seatSkeletons.set(seat, cached)
  }
  for (const skeleton of cached.list) {
    if (Object.prototype.hasOwnProperty.call(skeleton, 'update')) continue
    skeleton.update = REST_SKELETON
    restingSkeletons.push(skeleton)
  }
}
function wakeRestingSkeletons() {
  for (const skeleton of restingSkeletons) delete (skeleton as { update?: unknown }).update
  restingSkeletons.length = 0
}

interface SeatForce {
  peeking?: boolean
  cue?: ThreeActionCue
  elapsedMs?: number
  startedAt?: number
  winner?: boolean
  loser?: boolean
  /** Review: the bet size 0..1 (bigger raises push harder). */
  wager?: number
}

/** Lady Luck's slap this frame (companionSlap.ts), for the arm of the player she visits. */
let slapCue: SlapCue | null = null

/** Where a seat's action is, at this player's own pace (folds and checks: getActionPace). */
function getSeatPlayback(seat: SeatRuntime, nowMs: number) {
  const playback = getActionPlaybackSnapshot(seat.playback, nowMs)
  const pace = seat.isHero ? 1 : getActionPace(seat.playerId, playback.cue)
  if (pace === 1) return playback
  const raw = nowMs - seat.playback.startedAtMs
  const elapsedMs = Number.isFinite(raw) ? Math.max(0, raw) / pace : playback.elapsedMs
  return { cue: playback.cue, elapsedMs, isActive: elapsedMs < ACTION_ANIMATION_DURATION_MS }
}

function animateSeat(
  seat: SeatRuntime,
  time: number,
  delta: number,
  actingVisualSeat: number | null,
  reducedMotion: boolean,
  tableHeat = 0,
  runtimeSeats: ReadonlyMap<string, SeatRuntime> = new Map(),
  boardRevealAge = Number.POSITIVE_INFINITY,
  anyWinner = false,
  prank: SeatPrankInput | null = null,
  dealer: DealerRuntime | null = null,
  socialFrame: TableSocialFrame | null = null,
  smokeTable: SmokeTable | null = null
) {
  // Furniture and table props stay grounded. Only the player breathes, shifts,
  // and reacts to action playback.
  seat.root.position.y = seat.baseY

  let playback = getSeatPlayback(seat, reducedMotion ? Number.POSITIVE_INFINITY : time * 1000)
  // Development-only review switch: window.__seatForce = { [visualSeat]: { peeking, cue, elapsedMs, winner, loser } }.
  // A cue without elapsedMs plays from the moment it is first seen.
  let forced: SeatForce | null = null
  if (process.env.NODE_ENV !== 'production') {
    forced = (globalThis as { __seatForce?: Record<number, SeatForce> }).__seatForce?.[seat.visualSeat] ?? null
    if (forced?.cue) {
      if (forced.elapsedMs === undefined && forced.startedAt === undefined) forced.startedAt = time
      const elapsedMs = forced.elapsedMs ?? (time - (forced.startedAt ?? time)) * 1000 / getActionPace(seat.playerId, forced.cue)
      playback = { cue: forced.cue, elapsedMs, isActive: elapsedMs < ACTION_ANIMATION_DURATION_MS }
    }
  }
  // A blind going in is a small call, unless they are already doing something that counts.
  let actionKey = seat.actionKey
  if (seat.blind) {
    const elapsed = time - seat.blind.at
    if (playback.isActive || seat.folded || reducedMotion || elapsed > BLIND_SECONDS) seat.blind = null
    else if (elapsed >= 0) {
      playback = { cue: 'call', elapsedMs: elapsed * 1000, isActive: elapsed * 1000 < ACTION_ANIMATION_DURATION_MS }
      actionKey = seat.blind.key
    }
  }
  const forcedWinner = forced?.winner ?? seat.winner
  const forcedLoser = forced?.loser ?? seat.loser
  const actionPoseOptions = {
    actionKey: seat.actionKey,
    playerId: seat.playerId,
    wagerIntensity: forced?.wager ?? seat.wagerIntensity,
  }
  const tablePose = getOpponentTableActionPose(
    seat.folded && seat.keepFoldedCardsVisible ? 'ready' : playback.cue,
    seat.folded && seat.keepFoldedCardsVisible
      ? Number.POSITIVE_INFINITY
      : playback.elapsedMs,
    actionPoseOptions
  )
  const headTurn = getAvatarHeadTurn(seat.visualSeat, actingVisualSeat)
  // Idle table talk: the schedule (tableTalk.ts) says who chats with whom; the animator decides
  // whether this seat is free to (see state.chatOn). None of it under reduced motion.
  const tableChat = reducedMotion ? null : getSeatTableChat(seat, runtimeSeats, time)
  // A passed-out player can't flick anyone off (the emote itself still sends).
  const flipOff = seat.passedOut ? null : getFlipOffInput(seat, time, runtimeSeats)
  // The dealer's hands, head and fingers follow the deal's timeline (dealerDeal.ts).
  let dealing: DealerPose | null = null
  if (dealer && dealer.seatId === seat.playerId && !reducedMotion) {
    const dealPose = seat.dealPose ?? (seat.dealPose = createDealerPose())
    getDealerPose(time - dealer.schedule.startedAt, dealer.schedule, seat.anchors, dealPose, seat.isHero ? DEAL_POSE_LEAD_FIRST_PERSON_SECONDS : DEAL_POSE_LEAD_SECONDS)
    if (dealPose.weight > 0) dealing = dealPose
  }
  // (Arms round) While a cigarette is in the hand or the lips the hands belong to it: no random
  // idles, no idle sip. Parked in the ashtray, the hands are free again.
  const onSmokeBreak = smokeTable !== null && !seat.isHero && isSmoking(seat.smoke) && seat.smoke.mode !== 'parked'
  if (process.env.NODE_ENV !== 'production') seat.animator.foldStyleForce = foldStyleForces.get(seat.visualSeat) ?? -1
  if (pendingChipTricks.size > 0 && pendingChipTricks.has(seat.visualSeat)) {
    seat.animator.chipTrickRequest = pendingChipTricks.get(seat.visualSeat)!
    pendingChipTricks.delete(seat.visualSeat)
  }
  const pose = updateAvatarAnimator(seat.animator, {
    time,
    delta,
    reducedMotion,
    acting: seat.acting,
    folded: seat.folded,
    winner: forcedWinner,
    loser: forcedLoser,
    hasCards: seat.hadCards && seat.cards.visible,
    peeking: forced?.peeking ?? seat.peeking,
    cue: playback.cue,
    cueElapsedMs: playback.elapsedMs,
    cueActive: playback.isActive,
    actionKey,
    playerId: seat.playerId,
    wagerIntensity: seat.blind ? 0 : forced?.wager ?? seat.wagerIntensity,
    lookYaw: headTurn.yaw,
    lookPitch: headTurn.pitch,
    tableHeat,
    idleTell: seat.avatarProfile.idleTell,
    celebration: seat.avatarProfile.celebration,
    // Realistic (Rocketbox) bodies get the restrained reactions and fidgets.
    realistic: isRealisticAvatarRig(seat.avatar?.root),
    headwear: seat.avatarProfile.hat !== 'none' || seat.requestedAvatarKey === 'worker' ? 'hat' : seat.avatarProfile.glasses !== 'none' ? 'glasses' : 'none',
    // Only needed while a cue is reaching for the chips.
    // (Round 11: measured from the chips actually standing, at all times, so the hands land on
    // top of the stack instead of inside it, in a bet or an idle alike.)
    stackHeight: Math.max(seat.stackFx.tallestLevels * (CHIP_HEIGHT + 0.002), getVisibleStackTop(seat)) / seat.root.scale.x,
    anchors: seat.anchors,
    drinkElapsed: time - seat.drinkStartedAt < DRINK_DURATION ? time - seat.drinkStartedAt : null,
    drunkLevel: seat.drunkLevel,
    passedOut: seat.passedOut,
    flipOff,
    boardRevealAge,
    otherWinner: anyWinner && !seat.winner,
    shotElapsed: prank?.shotElapsed ?? null,
    cheersRaise: prank?.cheersRaise ?? 0,
    bonkElapsed: prank?.bonkElapsed ?? null,
    chipFlick: prank?.chipFlick ?? null,
    punch: prank?.punch ?? null,
    punchedElapsed: prank?.punchedElapsed ?? null,
    punchedSide: prank?.punchedSide,
    punchedByHero: prank?.punchedByHero,
    punchedFrom: prank?.punchedFrom ?? null,
    dealing,
    chat: tableChat,
    social: socialFrame && !reducedMotion ? fillSeatSocial(seat, socialFrame, time) : undefined,
    // (Arms round) Idle life: an opponent may take a sip of water on their own when no real drink is
    // playing; nobody starts a random idle with a cigarette in hand.
    canSip: !seat.isHero && !seat.passedOut && time - seat.drinkStartedAt > DRINK_DURATION + 1 && !onSmokeBreak,
    idleBlocked: onSmokeBreak,
    // (Not with a cigarette going, even parked: its puffs and taps take the same hand.)
    chipTricks: chipTricksEnabled && !seat.isHero && !reducedMotion && !(smokeTable !== null && isSmoking(seat.smoke)),
    ...seat.funPose,
    // (Players alive round) Server keys, pot size, TV bearing, idle crowd (avatarReactionFeed.ts).
    ...getSeatReactionInput(seat, time),
  })
  if (seat.animator.sipRequest) {
    // The idle sip: the same glass and drink motion as a real water, played locally and silently
    // (no game state, no sound, no toast).
    seat.animator.sipRequest = false
    if (!seat.isHero && !seat.passedOut && time - seat.drinkStartedAt > DRINK_DURATION + 1) {
      seat.drinkStartedAt = time
      // Whatever glass this player already has (a beer they bought stays a beer); water otherwise.
      if (!seat.drinkProp) {
        seat.drinkProp = createDrinkProp('water')
        seat.root.parent?.add(seat.drinkProp.group)
      }
    }
  }
  // Smoke break: lays the cigarette and lighter arms over the animator's pose (avatarSmoke.ts).
  const smoking = smokeTable && !seat.isHero ? stepSeatSmokeBreak(seat, smokeTable, pose, time, delta, reducedMotion, forcedWinner, playback.isActive, prank, flipOff !== null, dealing !== null) : false
  applySlapPose(pose, seat, slapCue)
  const move = seat.move && !Number.isNaN(seat.move.startedAt) ? sampleSeatMove(time - seat.move.startedAt, seat.move.leaving, seat.move.start, seatMoveFrame) : null
  if (move) applySeatMove(pose, move, seat.anchors.shoulderR, seat.anchors.bodyZ ?? 0)
  if (move?.done && !seat.move!.leaving) seat.move = undefined
  seat.lastPose = pose
  seat.chat = tableChat && seat.animator.chatOn ? tableChat : null
  seat.yawn = seat.animator.yawn
  noteSeatBody(seat.playerId, seat.animator.postureTarget, seat.animator.bigIdleStartedAt, seat.animator.bigIdleKind, seat.root.position.x, seat.root.position.z, !seat.isHero)

  seat.body.position.set(
    pose.bodyPosition[0],
    0.12 + pose.bodyPosition[1],
    0.03 + seat.seatShiftZ + pose.bodyPosition[2]
  )
  seat.body.rotation.set(-0.035 + pose.bodyRotation[0], pose.bodyRotation[1], pose.bodyRotation[2])
  const chairBack = seat.passedOut ? 0 : (prank?.chairBack ?? 0)
  seat.chair.position.x = move?.chairX ?? 0
  seat.chair.position.z = seat.seatShiftZ + chairBack * 0.58 + (move?.chairZ ?? 0)
  seat.chair.rotation.y = chairBack * 0.14 + (move?.chairYaw ?? 0)

  // The primitive fallback avatar mirrors the same performance at a coarser level.
  const { bones: poseBones } = pose
  seat.head.rotation.set(
    poseBones.Head[0] + poseBones.Neck[0],
    poseBones.Head[1] + poseBones.Neck[1],
    poseBones.Head[2]
  )
  const leftLift = pose.handL[1] - seat.anchors.railL[1]
  const rightLift = pose.handR[1] - seat.anchors.railR[1]
  seat.leftArm.rotation.set(1.08 - leftLift * 1.6, 0, -0.22)
  seat.rightArm.rotation.set(1.08 - rightLift * 1.6, 0, 0.22)

  if (seat.avatar && seat.avatarMixer) {
    // AnimationMixer only rewrites bones that have tracks in the active clip.
    // Remove our previous additive pose before advancing so untracked bones do
    // not slowly drift into broken rotations over a long session.
    restoreAvatarBoneOffsets(seat)
    if (reducedMotion && seat.avatarActiveAction) {
      seat.avatarActiveAction.stop()
      seat.avatarActiveAction = null
      startAvatarIdle(seat)
    }
    seat.avatarMixer.update(reducedMotion ? 0 : delta)

    if (seat.avatarActiveAction && !seat.avatarActiveAction.isRunning()) {
      returnAvatarToIdle(seat)
    }

    const bones = seat.avatar.bones
    // Seat the standing rig: thighs forward onto the cushion, shins down (transitioning
    // into a natural planted athletic stance with slight knee bend when standing to punch).
    const stand = Math.min(1, Math.max(0, pose.stand))
    const sit = 1 - stand
    if (hasSeatedLegRig(bones)) {
      // (Players round 2) Realistic rigs: the legs are aimed (avatarLegs.ts), feet on the stool's
      // front bar. The fixed offsets below twisted the Biped shins out sideways.
      solveSeatedLegs(getSeatedLegContext(seat), getSeatedLegStyle(seat.animator.seed), sit)
    } else {
      for (const side of ['R', 'L'] as const) {
        applyAvatarBoneOffset(seat, bones.get(`UpperLeg${side}`), -1.45 * sit - 0.06 * stand, 0, (side === 'R' ? 0.06 : -0.06) * sit + (side === 'R' ? 0.04 : -0.04) * stand)
        applyAvatarBoneOffset(seat, bones.get(`LowerLeg${side}`), 1.5 * sit + 0.12 * stand, 0, 0)
      }
    }
    // Round 11 far-seat punch: a simple step cycle while walking round the table (the animator
    // matches the phase to the distance covered). Thighs swing opposite; the knee bends as the
    // leg swings through and stays soft on the planted leg.
    if (pose.strideSwing > 0.001) {
      const phase = pose.strideAngle
      for (const side of ['R', 'L'] as const) {
        const sign = side === 'R' ? 1 : -1
        const swing = -pose.strideSwing * Math.sin(phase) * sign
        const through = Math.max(0, Math.cos(phase) * sign)
        applyAvatarBoneOffset(seat, bones.get(`UpperLeg${side}`), swing - 0.35 * pose.strideSwing * through, 0, 0)
        applyAvatarBoneOffset(seat, bones.get(`LowerLeg${side}`), pose.strideSwing * (0.15 + 1.5 * through), 0, 0)
      }
    }
    for (const name of ANIMATED_BONES) {
      const offset = poseBones[name]
      applyAvatarBoneOffset(seat, bones.get(name), offset[0], offset[1], offset[2])
    }
    // (Players round 3) Head, neck and spine turn toward what the eyes are on (avatarLook.ts),
    // before the arm solve so the hands stay planted. Not the hero, not under reduced motion.
    if (seat.face && !seat.isHero) {
      const look = seat.look ??= { state: createAvatarLookState(seat.animator.seed), offsets: createAvatarLookOffsets() }
      const gaze = seat.face.gazeState
      const lookTargets = seat.face.targets
      const lookOffsets = stepAvatarLook(look.state, {
        time,
        delta,
        enabled: !reducedMotion && !seat.passedOut && !seat.peeking && !isAtLips(seat.smoke) && !dealing && !flipOff && !prank?.punch && prank?.punchedElapsed == null &&
          time - seat.drinkStartedAt > DRINK_DURATION,
        seatInverse: lookInverse.copy(seat.root.matrixWorld).invert(),
        chin: seat.anchors.chin,
        gazeKind: gaze.kind,
        target: lookTargets.available[gaze.kind] ? lookTargets.positions[gaze.kind]! : null,
        awayYaw: gaze.awayYaw,
        awayPitch: gaze.awayPitch,
        animYaw: poseBones.Head[1] + poseBones.Neck[1] + poseBones.Chest[1] + poseBones.Torso[1],
        animPitch: poseBones.Head[0] + poseBones.Neck[0],
      }, look.offsets)
      applyAvatarBoneOffset(seat, bones.get('Torso'), ...lookOffsets.torso)
      applyAvatarBoneOffset(seat, bones.get('Chest'), ...lookOffsets.chest)
      applyAvatarBoneOffset(seat, bones.get('Neck'), ...lookOffsets.neck)
      applyAvatarBoneOffset(seat, bones.get('Head'), ...lookOffsets.head)
    }
    // (Not the hidden stand-in's parts; a body still waiting for its shaders is posed all the same.)
    if (seat.avatar.root.visible) updateVisibleMatrixWorld(seat.body, true)
    else seat.body.updateMatrixWorld(true)
    // (Only in the chair: a place at the table that changes while they walk is measured once they sit.)
    if (!seat.anchorsFromRig && !move) measureRigAnchors(seat)
    solveSeatArms(seat, pose, flipOff?.target ?? null, delta)
    const blink = seat.passedOut ? 1 : reducedMotion ? 0 : getBlinkAmount(time, seat.animator.seed)
    placeDrinkProp(seat, pose, time)
    flushCheeks(seat)
    if (seat.face) {
      // A bonk or punch impact startles; the shot's burn scrunches the face; punching scowls.
      const bonked = prank?.bonkElapsed !== null && prank?.bonkElapsed !== undefined && prank.bonkElapsed < 1.2
      const punching = Boolean(prank?.punch && prank.punch.beat >= PUNCH_STAND_END - 0.2 && prank.punch.beat <= PUNCH_FOLLOW_END)
      const punchedImpact = prank?.punchedElapsed !== null && prank?.punchedElapsed !== undefined && prank.punchedElapsed < PUNCH_TARGET_IMPACT_SECONDS
      const punchedDazed = prank?.punchedElapsed !== null && prank?.punchedElapsed !== undefined &&
        prank.punchedElapsed >= PUNCH_TARGET_IMPACT_SECONDS * 0.7 && prank.punchedElapsed < PUNCH_TARGET_DAZED_END
      const burning = prank?.shotElapsed !== null && prank?.shotElapsed !== undefined && prank.shotElapsed > SHOT_DOWN_AT && prank.shotElapsed < SHOT_SHUDDER_END
      // The face director turns the seat's game state into emotion weights and gaze targets.
      updateAvatarFace(seat.face, buildFaceInput(seat.face, seat, {
        delta,
        time,
        reducedMotion,
        actingVisualSeat,
        tableHeat,
        anyWinner,
        runtimeSeats,
        cue: playback.cue,
        bonked: bonked || punchedImpact,
        dazed: punchedDazed,
        punching,
        punchTargetId: punching ? (prank?.punch?.targetId ?? null) : null,
        burning,
        cheers: prank?.cheersRaise ?? 0,
        fallbackYaw: -(poseBones.Head[1] + poseBones.Neck[1]) * 1.6,
        fallbackPitch: (poseBones.Head[0] + poseBones.Neck[0]) * 1.4,
        boardRevealAge,
      }))
      seat.sticky = syncStickyNoteFx(seat.sticky, seat.face, seat.stickyText, delta, reducedMotion, seat.avatar?.root ?? null)
    } else if (seat.avatarStyle) {
      applyBlink(seat.avatarStyle, blink)
    }
    updateAvatarHands(seat.animator.hands, bones, pose.handShapeR, pose.handShapeL, {
      time,
      delta,
      reducedMotion,
      seed: seat.animator.seed,
    })
    // After the fingers are posed: the cigarette sits on the live finger bones, the filter on the lips.
    if (smoking && smokeTable && seat.smokeRig) {
      updateSeatSmoke(seat.smoke, seat.smokeRig, smokeTable, {
        root: seat.root, bones, anchors: seat.anchors, mouthInHead: seat.mouthInHead, time, delta, reducedMotion,
      })
    }
    updateHatSecondary(seat.riggedAccessories, bones.get('Head'), delta, reducedMotion)
    if (seat.bling) {
      let jawOpen = 0
      const inf = seat.blingJawMesh?.morphTargetInfluences
      if (inf && seat.blingJawIdx !== undefined) {
        // (Only the few who wear a grill.)
        if (!seat.passedOut && seat.bling.lowerGrill) {
          // Subtle confident lip-part bias so the iced-out diamond/gold grillz flash cleanly at the table.
          // (Round 12: it comes and goes on each player's own slow rhythm; a mouth held open all the
          // time read as a slack stare.)
          const lipPhase = time * 0.21 + seat.animator.seed * 17
          const part = reducedMotion ? 0.6 : THREE.MathUtils.smoothstep(Math.sin(lipPhase) + 0.35 * Math.sin(lipPhase * 2.3 + 1), -0.2, 0.7)
          inf[seat.blingJawIdx] = Math.max(inf[seat.blingJawIdx] ?? 0, 0.13 * part)
          if (seat.blingUpperLipL !== undefined) inf[seat.blingUpperLipL] = Math.max(inf[seat.blingUpperLipL] ?? 0, 0.18 * part)
          if (seat.blingUpperLipR !== undefined) inf[seat.blingUpperLipR] = Math.max(inf[seat.blingUpperLipR] ?? 0, 0.18 * part)
          if (seat.blingLowerLipL !== undefined) inf[seat.blingLowerLipL] = Math.max(inf[seat.blingLowerLipL] ?? 0, 0.11 * part)
          if (seat.blingLowerLipR !== undefined) inf[seat.blingLowerLipR] = Math.max(inf[seat.blingLowerLipR] ?? 0, 0.11 * part)
        }
        jawOpen = inf[seat.blingJawIdx] ?? 0
      }
      updateAvatarBling(seat.bling, jawOpen, time, reducedMotion)
      updateHatSecondary(seat.bling.hatSet, bones.get('Head'), delta, reducedMotion)
    }

    if (process.env.NODE_ENV !== 'production') {
      // Development-only live pose tuning: window.__avatarTweak = { Bone: [x, y, z] }.
      const tweak = (globalThis as { __avatarTweak?: Record<string, Vec3> }).__avatarTweak
      if (tweak) {
        for (const [name, offset] of Object.entries(tweak)) {
          if (name === 'mount') seat.avatarMount.position.set(...offset)
          else applyAvatarBoneOffset(seat, bones.get(name), offset[0], offset[1], offset[2])
        }
      }
    }
  }

  const ringPulse = reducedMotion
    ? 1
    : 1 + Math.sin(time * (seat.winner ? 4.4 : 3.2) + seat.phase) * 0.07
  seat.ring.scale.setScalar(ringPulse)
  // It passes from seat to seat with a quick fade, never a blink.
  const ringGoal = seat.winner
    ? 0.8 + (reducedMotion ? 0 : Math.sin(time * 4.4) * 0.15)
    : seat.acting
      ? 0.62 + (reducedMotion ? 0 : Math.sin(time * 3.2) * 0.18)
      : 0
  const ringNow = seat.ring.material.opacity + (ringGoal - seat.ring.material.opacity) * (reducedMotion ? 1 : 1 - Math.exp(-delta * 16))
  seat.ring.material.opacity = ringGoal === 0 && ringNow < 0.02 ? 0 : ringNow
  // Kept under the bloom threshold: at 2.4 the acting ring clipped to a white band with a blue halo.
  seat.ring.material.emissiveIntensity = seat.winner ? 1.05 : seat.acting ? 0.95 : 0.8
  // A fully faded ring adds nothing to the picture (same pixels, measured): skip its draw and shadow draw.
  seat.ring.visible = seat.ring.material.opacity > 0

  // The peek badge follows the live peek envelope (never the hero's own seat: their view is first person).
  const peekTell = seat.isHero || reducedMotion && !seat.peeking ? 0 : Math.max(seat.animator.peekTell, reducedMotion && seat.peeking ? 1 : 0)
  const markerMaterial = seat.peekMarker.material
  markerMaterial.opacity = THREE.MathUtils.clamp(peekTell * 1.6, 0, 1)
  seat.peekMarker.visible = markerMaterial.opacity > 0.01 || !seat.peekMarker.userData.drawn
  if (seat.peekMarker.visible) {
    const pop = 0.7 + 0.3 * THREE.MathUtils.smoothstep(peekTell, 0, 0.7)
    seat.peekMarker.scale.setScalar(PEEK_MARKER_SIZE * pop / seat.root.scale.x)
    seat.peekMarker.position.set(0, Number(seat.cards.userData.restY ?? 0) + PEEK_MARKER_LIFT, seat.cardLocalZ - 0.1)
  }

  if (seat.hadCards) {
    const actionCardsVisible = playback.cue === 'fold'
      ? (seat.avatar && !reducedMotion ? playback.isActive : tablePose.cards.visible)
      : true
    // Folded cards stay where they stopped in the muck, face down, until the hand is taken in.
    if (seat.folded) seat.mucked = true
    const mucked = seat.mucked === true && !seat.keepFoldedCardsVisible && Boolean(seat.avatar) && !reducedMotion
    seat.cards.visible = seat.keepFoldedCardsVisible || mucked || (
      actionCardsVisible && (!seat.folded || playback.isActive)
    )
    const restY = Number(seat.cards.userData.restY ?? 0)
    const peekLift = pose.cardLift
    // Cards fly in from the dealer (table centre) and slide into place. A peek
    // tilts the near edge up (hinged on the far edge) so only the owner sees the faces;
    // it goes only as high as the fingertips holding it (avatarCardHold.ts).
    const cardHold = getSeatCardHold(seat, pose, restY)
    const cardHeld = Number(seat.cards.userData.held ?? 0)
    const folding = Boolean(seat.avatar) && playback.cue === 'fold' && playback.isActive && !seat.keepFoldedCardsVisible && !reducedMotion
    const foldToss = folding
      ? getFoldTossPose(seat, playback.elapsedMs / ACTION_ANIMATION_DURATION_MS, restY)
      : mucked ? seat.muckPose ?? getFoldTossPose(seat, 1, restY) : null
    if (foldToss) seat.muckPose = keepMuckPose(foldToss, folding ? undefined : seat.muckPose)
    if (folding && seat.cards.userData.foldHeardKey !== seat.actionKey) {
      // Heard as this fold is seen: when its own style lets go, for as long as its cards slide.
      seat.cards.userData.foldHeardKey = seat.actionKey
      const timing = getFoldStyleTiming(Math.max(0, seat.animator.foldStyle))
      const pace = seat.isHero ? 1 : getActionPace(seat.playerId, 'fold')
      const cue = (ACTION_ANIMATION_DURATION_MS / 1000) * pace
      emitFoldSound(seat.root.position.x, seat.root.position.z, timing.release * cue - (playback.elapsedMs / 1000) * pace, (timing.stop - timing.release) * cue)
    }
    if (foldToss) {
      seat.cards.position.set(...foldToss.position)
      seat.cards.rotation.set(...foldToss.rotation)
    } else {
      seat.cards.position.set(
        tablePose.cards.position[0] + cardHold.offset[0],
        restY + tablePose.cards.position[1] + cardHold.offset[1],
        seat.cardLocalZ + tablePose.cards.position[2] * 0.6 + cardHold.offset[2]
      )
      seat.cards.rotation.set(
        tablePose.cards.rotation[0] + cardHold.rotation[0],
        tablePose.cards.rotation[1] + cardHold.rotation[1],
        tablePose.cards.rotation[2] + cardHold.rotation[2]
      )
    }
    if (!foldToss) seat.cards.userData.foldRelease = undefined
    updateCardProtector(seat, pose.cardGuard, playback.cue === 'fold' && playback.isActive ? playback.elapsedMs / ACTION_ANIMATION_DURATION_MS : null, time)
    // Mucked cards slip apart as they skid.
    const foldSpread = foldToss?.spread ?? 0
    const dealSeed = Number(seat.cards.userData.dealSeed ?? 0)
    const dealFrom = (seat.cards.userData.dealFrom as Vec3 | undefined) ?? DEFAULT_DEAL_FROM
    seat.cards.scale.setScalar(1)
    seat.cardMeshes.forEach((card, index) => {
      // Dealt clockwise from the button, one card per player per round.
      const dealDelay = seat.dealDelays?.[index] ?? (seat.visualSeat + index * 8) * DEAL_STEP_SECONDS
      const cardProgress = reducedMotion
        ? 1
        : THREE.MathUtils.clamp((time - seat.dealStartedAt - dealDelay) / (seat.dealFlight ?? DEAL_FLIGHT_SECONDS), 0, 1)
      // Pitched low and flat with spin; it touches down short, slides against the felt and stops square (dealerDeal.ts).
      const dealt = sampleDealtCard(cardProgress, motionUnit(dealSeed, index + 1), 1, dealtCardSample)
      const cardEase = dealt.travel
      card.visible = cardProgress > 0
      // Squared up by both hands (pose.cardSquare) the pair closes into one neat pile; held up in a peek it fans a touch.
      const square = THREE.MathUtils.clamp(pose.cardSquare, 0, 1)
      const baseX = Number(card.userData.baseX ?? (index === 0 ? -HOLE_CARD_SPREAD : HOLE_CARD_SPREAD)) * (1 - CARD_SQUARE_CLOSE * square)
      // Held up in both hands (a pick-up) the pair fans a little more, as fingers spread it.
      const baseYaw = Number(card.userData.baseYaw ?? 0) * (1 - 0.85 * square) + (index === 0 ? -1 : 1) * (CARD_PEEK_FAN * peekLift + HOLD_FAN * cardHeld)
      // Showdown flips a card over its long edge once its face is known (and only
      // then: the face is what the server revealed): picked up by the near edge,
      // turned over, and dropped face up with one small bounce, the second card a
      // beat after the first (dealerDeal.ts sampleShowdownFlip).
      const faceUp = Boolean(seat.holeCards[index]?.face)
      const flipTarget = faceUp ? 0 : Math.PI
      const currentFlip = Number(card.userData.flip ?? Math.PI)
      const flips = seat.flipAnim ?? (seat.flipAnim = [])
      let anim = flips[index]
      // (The hero's own cards keep the old quick turn: a peek must never pick up the showdown's beat.)
      const showdownFlip = !seat.isHero
      if (!anim || anim.to !== flipTarget) {
        anim = { from: currentFlip, to: flipTarget, startedAt: time + (showdownFlip && faceUp && currentFlip > 1 ? index * SHOWDOWN_FLIP_STAGGER_SECONDS : 0) }
        flips[index] = anim
        if (showdownFlip && faceUp && currentFlip > 1 && !reducedMotion) {
          emitShowdownFlipSound(seat.root.position.x, seat.root.position.z, anim.startedAt - time + SHOWDOWN_FLIP_SECONDS * SHOWDOWN_FLIP_SLAP_AT)
        }
      }
      const flipT = reducedMotion ? 1 : THREE.MathUtils.clamp((time - anim.startedAt) / (showdownFlip ? SHOWDOWN_FLIP_SECONDS : HERO_CARD_FLIP_SECONDS), 0, 1)
      if (showdownFlip) {
        sampleShowdownFlip(flipT, showdownFlipSample)
      } else {
        showdownFlipSample.turn = flipT < 0.5 ? 4 * flipT * flipT * flipT : 1 - Math.pow(-2 * flipT + 2, 3) / 2
        showdownFlipSample.lift = Math.sin(flipT * Math.PI) * 0.08
      }
      // (Until its own beat the second card lies as it was: face down.)
      const flip = anim.from + (anim.to - anim.from) * showdownFlipSample.turn
      card.userData.flip = flip
      const turning = anim.from !== anim.to
      const flipArc = turning ? showdownFlipSample.lift : 0
      // Turned over, the stock bows after the edge it is lifted by and never cuts the felt.
      const bend = turning && showdownFlip ? showdownFlipSample.bend : 0
      const bendLift = turning ? getTurnedCardLift(flip, bend) : 0
      // The two are turned clear of each other, then lie overlapped again.
      const apart = turning && showdownFlip ? HOLE_CARD_SPREAD * 0.75 * Math.sin(Math.PI * Math.pow(flipT, 0.7)) : 0
      const holeCard = seat.holeCards[index]
      const travel = 1 - cardEase
      // (It was in the dealer's fingers, or on top of the deck, the frame before: it leaves full size.)
      card.scale.setScalar(Number(card.userData.baseScale ?? (card.userData.baseScale = card.scale.x)))
      // From the dealer's fingertips (where they were as it left their hand)
      // when they deal by hand, else from the deck point.
      let fromX = dealFrom[0]
      let fromY = dealFrom[1]
      let fromZ = dealFrom[2]
      const origins = seat.dealOrigins
      if (origins && dealer && cardProgress > 0 && !reducedMotion) {
        let origin = origins[index]
        if (!origin) {
          const dealerSeat = runtimeSeats.get(dealer.seatId)
          if (dealerSeat && getDealerReleaseWorld(dealer, dealerSeat, findHoleCardIndex(dealer, seat.dealOrder ?? 0, index), dealReleaseWorld)) {
            seat.root.updateWorldMatrix(true, false)
            seat.root.worldToLocal(dealReleaseWorld)
            origin = origins[index] = [dealReleaseWorld.x, dealReleaseWorld.y, dealReleaseWorld.z]
          }
        }
        if (origin) {
          fromX = origin[0] - seat.cards.position.x
          fromY = origin[1] - seat.cards.position.y
          fromZ = origin[2] - seat.cards.position.z
        }
      }
      const side = index === 0 ? -1 : 1
      card.position.set(
        baseX * cardEase + fromX * travel + side * (foldSpread * FOLD_CARD_DRIFT + apart),
        index * HOLE_CARD_STACK_GAP + flipArc + fromY * dealt.height + dealt.lift + HOLE_CARD_WIDTH * bendLift,
        fromZ * travel + Number(card.userData.baseZ ?? 0) * (1 - square) * cardEase
      )
      // Spinning in flight, unwinding through the slide, flat and square at rest.
      card.rotation.set(dealt.tiltX, baseYaw + dealt.spin + side * foldSpread * FOLD_CARD_TWIST, flip + dealt.tiltZ)
      if (holeCard) setCardBend(holeCard, bend, dealt.flex)
    })
    // Mucked cards come to rest on the felt, never through it (a tilted card's low corner
    // could dip under it as it lands and skids).
    if (foldToss) keepCardsOnFelt(seat)
  } else {
    seat.cards.visible = false
  }
}

const feltCorner = new THREE.Vector3()
/** Lifts any of the seat's hole cards whose lowest corner is under the felt until it rests on it. */
function keepCardsOnFelt(seat: SeatRuntime) {
  const scale = Math.max(1e-3, seat.root.scale.y)
  for (const card of seat.holeCards) {
    if (!card.group.visible) continue
    const geometry = card.edgeMesh.geometry
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    const box = geometry.boundingBox!
    card.edgeMesh.updateWorldMatrix(true, false)
    let lowest = Number.POSITIVE_INFINITY
    for (let corner = 0; corner < 8; corner += 1) {
      feltCorner.set(
        corner & 1 ? box.max.x : box.min.x,
        corner & 2 ? box.max.y : box.min.y,
        corner & 4 ? box.max.z : box.min.z
      ).applyMatrix4(card.edgeMesh.matrixWorld)
      lowest = Math.min(lowest, feltCorner.y)
    }
    const floor = FELT_TOP_Y + 0.002
    if (lowest < floor) card.group.position.y += (floor - lowest) / scale
  }
}

/** How far squaring closes the two cards together (share of their spread), and how far a peek fans them (rad). */
const CARD_SQUARE_CLOSE = 0.3
const CARD_PEEK_FAN = 0.04
const cardHoldLift: HoleCardsLift = { pitch: 0, roll: 0 }
const cardHoldPose: HoleCardsPose = { offset: [0, 0, 0], rotation: [0, 0, 0] }
const cardRest: [number, number, number] = [0, 0, 0]
const cardHoldRequest: CardHoldRequest = { peek: 0, corner: 0, tap: 0 }
const cardHeldCentre = { x: 0, y: 0, z: 0 }
/** The hole cards' lift this frame, after checking it against the fingertips really under it. */
function getSeatCardHold(seat: SeatRuntime, pose: AvatarPose, restY: number): HoleCardsPose {
  const request = cardHoldRequest
  request.peek = pose.cardLift
  request.corner = pose.cardCorner
  request.tap = pose.cardTap
  // (A left-hand tap is negative: measured like any other, so the cards wait for that hand too.)
  const asked = Math.max(pose.cardLift, Math.abs(pose.cardCorner), Math.abs(pose.cardTap), pose.cardHold) > 0.002
  cardRest[0] = 0
  cardRest[1] = restY
  cardRest[2] = seat.cardLocalZ
  const fingers = asked && seat.avatar ? measureCardFingers(seat.root, seat.avatar.bones, cardRest) : null
  followFingers(request, fingers, cardHoldLift)
  getHoleCardsPose(cardHoldLift, cardHoldPose)
  // A two-hand pick-up takes the pair off its hinge, as far as both hands are really there.
  const held = pose.cardHold > 0.002 && seat.avatar ? followHoldFingers(pose.cardHold, fingers) : 0
  seat.cards.userData.held = held
  return held > 0.001 ? blendHeldPose(cardHoldPose, held, getHeldCentre(held, fingers, cardHeldCentre), cardHoldPose) : cardHoldPose
}

const seatMoveFrame = createSeatMoveFrame()
const foldWrist = new THREE.Vector3()
const dealReleaseWorld = new THREE.Vector3()
const dealtCardSample = createDealtCardSample()
const showdownFlipSample = createShowdownFlipSample()
const foldTossSample = createFoldStyleTossSample()
/** Where a card comes from (relative to its resting spot) when nobody deals by hand and no deck point is set. */
const DEFAULT_DEAL_FROM: Vec3 = [0, 0.3, -1.5]

/** (Mucked cards: where they land and stop, per style, are in avatarFoldStyles.ts.) */
const FOLD_CARD_DRIFT = 0.07
const FOLD_CARD_TWIST = 0.4

interface FoldTossPose {
  position: Vec3
  rotation: Vec3
  spread: number
}
/** The toss pose, kept after the fold's own clock has run out (the cards lie there for the rest of the hand). */
function keepMuckPose(pose: FoldTossPose, kept: FoldTossPose | undefined): FoldTossPose {
  return kept ?? { position: [...pose.position], rotation: [...pose.rotation], spread: pose.spread }
}
const foldTossPose: FoldTossPose = { position: [0, 0, 0], rotation: [0, 0, 0], spread: 0 }

/**
 * A rigged player's fold, in the cards group's (seat-local) space, in the style the animator
 * picked (seat.animator.foldStyle, avatarFoldStyles.ts). Pinch styles: the cards rise into the
 * fingers, leave them on the release, fly (low, or high and spinning flat), hit the felt and skid
 * apart. Push styles (slap, slide): the cards stay on the felt under the palm or the fingertips,
 * ride the hand forward, and glide on alone when it lets go. Then they fade in the muck.
 * Returns a shared pose: read it before the next call.
 */
function getFoldTossPose(seat: SeatRuntime, t: number, restY: number): FoldTossPose {
  const pose = foldTossPose
  const style = Math.max(0, seat.animator.foldStyle)
  const timing = getFoldStyleTiming(style)
  const restX = 0
  const restZ = seat.cardLocalZ
  const board = seat.anchors.board
  const wrist = seat.avatar?.bones.get('WristR')
  let heldX = restX
  let heldY = restY
  let heldZ = restZ
  if (wrist) seat.root.worldToLocal(wrist.getWorldPosition(foldWrist))
  if (!timing.airborne) {
    // Pushed: the cards ride the animator's push curve along the felt toward the middle (the hand
    // rides the same curve until it lets go), then glide on, braking, turning a little, and fade.
    const toX = board[0] - restX
    const toZ = board[2] - restZ
    const len = Math.hypot(toX, toZ) || 1
    const pushed = getFoldPushDistance(style, t)
    if (seat.cards.userData.foldSeedKey !== seat.actionKey) {
      seat.cards.userData.foldSeedKey = seat.actionKey
      seat.cards.userData.foldSeed = motionUnit(hashMotionSeed(`fold:${seat.playerId}:${seat.actionKey}`), 1)
    }
    const toss = sampleFoldStyleToss(style, Math.max(t, timing.release), Number(seat.cards.userData.foldSeed ?? 0), foldTossSample)
    pose.position[0] = restX + (toX / len) * pushed
    pose.position[1] = restY
    pose.position[2] = restZ + (toZ / len) * pushed
    pose.rotation[0] = 0
    pose.rotation[1] = t < timing.release ? 0 : toss.yaw
    pose.rotation[2] = 0
    pose.spread = t < timing.release ? 0 : toss.spread
    return pose
  } else if (wrist) {
    // Cards pinched at their near edge: the thumb under it, index and middle on top.
    // (Round 12: the card centre used to sit just ahead of the wrist, so the whole hand lay
    // over the cards and read as a palm on top, not a pinch.)
    heldX = foldWrist.x - 0.04
    heldY = Math.max(restY, foldWrist.y - 0.11)
    // (Hands round 2: from the near edge, which stays just ahead of the wrist whatever the card size.)
    heldZ = foldWrist.z - 0.025 - HOLE_CARD_LENGTH / 2
  }
  if (t < timing.release) {
    const grip = timing.airborne ? THREE.MathUtils.smoothstep(t, timing.grab[0], timing.grab[1]) : 1
    pose.position[0] = restX + (heldX - restX) * grip
    // (Hands round 4: never lower than the tilt needs, or the far edge dips into the felt when the
    // hand lifts them only a little, as in the reluctant fold.)
    pose.position[1] = Math.max(restY + (heldY - restY) * grip, restY + Math.sin(0.2 * grip) * HOLE_CARD_LENGTH * 0.55)
    pose.position[2] = restZ + (heldZ - restZ) * grip
    // Near edge lifts as they come up off the felt (pinch styles only).
    pose.rotation[0] = timing.airborne ? -0.2 * grip : 0
    pose.rotation[1] = 0
    pose.rotation[2] = timing.airborne ? 0.08 * grip : 0
    pose.spread = 0
    return pose
  }
  // Release point: where the fingers let go (remembered for the flight).
  let from = seat.cards.userData.foldRelease as Vec3 | undefined
  if (!from) {
    from = [heldX, timing.airborne ? heldY : restY, heldZ]
    seat.cards.userData.foldRelease = from
  }
  // The same toss on every client: seeded by the fold itself.
  if (seat.cards.userData.foldSeedKey !== seat.actionKey) {
    seat.cards.userData.foldSeedKey = seat.actionKey
    seat.cards.userData.foldSeed = motionUnit(hashMotionSeed(`fold:${seat.playerId}:${seat.actionKey}`), 1)
  }
  const toss = sampleFoldStyleToss(style, t, Number(seat.cards.userData.foldSeed ?? 0), foldTossSample)
  // A push glides on from where the hand let go; a throw lands out toward the muck.
  const landX = timing.airborne ? restX + (board[0] - restX) * timing.landReach + timing.side : from[0]
  const landZ = timing.airborne ? restZ + (board[2] - restZ) * timing.landReach : from[2]
  const stopX = restX + (board[0] - restX) * timing.stopReach + timing.side * 1.1
  const stopZ = Math.min(landZ, restZ + (board[2] - restZ) * timing.stopReach)
  const f = toss.flight
  if (f < 1) {
    // Thrown: steady across the felt, dropping as it goes.
    pose.rotation[0] = -0.35 * (1 - f) * (style === FOLD_SPIN ? 0.3 : 1)
    pose.rotation[2] = 0.08 * (1 - f)
    pose.position[0] = from[0] + (landX - from[0]) * f
    pose.position[1] = Math.max(from[1] + (restY - from[1]) * f * f + toss.arc, restY + Math.sin(Math.abs(pose.rotation[0])) * HOLE_CARD_LENGTH * 0.55)
    pose.position[2] = from[2] + (landZ - from[2]) * f
  } else {
    pose.position[0] = landX + (stopX - landX) * toss.skid
    pose.position[1] = restY
    pose.position[2] = landZ + (stopZ - landZ) * toss.skid
    pose.rotation[0] = 0
    pose.rotation[2] = 0
  }
  pose.rotation[1] = toss.yaw
  pose.spread = toss.spread
  return pose
}

function getAllInCameraImpact(
  seats: Iterable<SeatRuntime>,
  time: number,
  reducedMotion: boolean
): { strength: number; visualSeat: number | null } {
  if (reducedMotion) return { strength: 0, visualSeat: null }

  for (const seat of seats) {
    if (seat.actionCue !== 'all_in') continue
    const playback = getActionPlaybackSnapshot(seat.playback, time * 1000)
    if (!playback.isActive) continue

    const progress = THREE.MathUtils.clamp(
      playback.elapsedMs / ACTION_ANIMATION_DURATION_MS,
      0,
      1
    )
    const punch = Math.sin(THREE.MathUtils.clamp((progress - 0.12) / 0.72, 0, 1) * Math.PI)
    return {
      strength: punch * (0.7 + seat.wagerIntensity * 0.3),
      visualSeat: seat.visualSeat,
    }
  }

  return { strength: 0, visualSeat: null }
}

export function disposeObject(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materialsToDispose = new Set<THREE.Material>()
  root.traverse(object => {
    const mesh = object as THREE.Mesh
    if (mesh.geometry) geometries.add(mesh.geometry)
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    materials.forEach(material => materialsToDispose.add(material))
  })

  // Shared geometry (chips, cards) and cached textures outlive any one seat or
  // wager group: disposing them here only forced a re-upload on the next frame
  // for every other seat still using them (churn on every join / leave).
  geometries.forEach(geometry => {
    if (!geometry.userData.shared) geometry.dispose()
  })
  materialsToDispose.forEach(material => {
    // Shared (instanced) materials outlive any one seat or wager group.
    if (material.userData.shared) return
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture && !value.userData.shared) value.dispose()
    }
    material.dispose()
  })
}

/** Forgets chip proxies whose group left the table (a seat or wager removed). */
function releaseChipProxies(chips: readonly THREE.Object3D[]) {
  for (const chip of chips) chipProxies.delete(chip as THREE.Mesh)
}

/** Head-top anchor, in seat-root space, that each DOM nameplate follows. */
const NAMEPLATE_ANCHOR = new THREE.Vector3(0, 2.32, 0.08)
/** Centre of a seated player's face (seat space) and its half height: bet labels keep off it. */
const HEAD_GUARD_ANCHOR = new THREE.Vector3(0, 1.7, 0.08)
const HEAD_GUARD_HALF = 0.26
const WAGER_LABEL_LIFT = 0.14
/** Top-center edge of the propped board cards; the pot pill anchors just above it. */
const BOARD_TOP_Y = FELT_TOP_Y + 0.008 + BOARD_CARD_DEPTH * Math.sin(BOARD_CARD_TILT)
const BOARD_TOP_Z = BOARD_Z - (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT)
/** Screen gap (px) between the pot pill's bottom edge and the top edge of the board cards. */
const POT_LABEL_BOARD_GAP_PX = 20
const BOARD_LABEL_HALF_SPAN = BOARD_XS[4]! + BOARD_CARD_WIDTH / 2 + 0.2
/** The hero's bet label (px: its height with the pointer under it) and the clear gap kept between it and the board cards' near edge. */
const HERO_BET_LABEL_HEIGHT = 34
const HERO_BET_BOARD_GAP = 8
const BOARD_LABEL_CLEARANCE =Math.sin(BOARD_CARD_TILT) * BOARD_CARD_DEPTH + 0.05

function getTableHeat(runtime: SceneRuntime, time: number) {
  // A live raise or all-in from one seat makes everyone else react.
  let heat = 0
  let sourceId: string | null = null
  for (const seat of runtime.seats.values()) {
    if (seat.actionCue !== 'all_in' && seat.actionCue !== 'raise') continue
    const playback = getActionPlaybackSnapshot(seat.playback, time * 1000)
    if (!playback.isActive) continue
    const intensity = seat.actionCue === 'all_in' ? 1 : 0.35 + seat.wagerIntensity * 0.5
    if (intensity > heat) {
      heat = intensity
      sourceId = seat.playerId
    }
  }
  return { heat, sourceId }
}

/**
 * Projects each seat's head anchor (and wager stack) to screen space and hands
 * the DOM layer pixel coordinates, so nameplates stay glued to avatars even as
 * the camera drifts, pushes in on all-ins, and pans toward winners.
 */
function projectSeatOverlays(runtime: SceneRuntime, host: HTMLDivElement, width: number, height: number) {
  const scratch = overlayScratch
  const placedPlates: Array<{ element: HTMLElement; x: number; y: number; extra: number; w: number; h: number }> = []
  // Everything below is computed first and written last: no DOM read (hover,
  // querySelector) ever follows a style write in the same frame, so the frame
  // never forces a synchronous style recalc.
  // The pot readout floats just above the pot chips on the felt. Its position
  // is written on the two readouts themselves, never on .table-scene: a custom
  // property changed on the scene root is inherited by (and re-styles) the whole
  // table DOM every frame.
  // Centred directly above the board cards' top edge (above the flop, clear of
  // the hero's cards and bet chips in front of the board).
  scratch.set(0, BOARD_TOP_Y, BOARD_TOP_Z)
  scratch.project(runtime.camera)
  const potX = (scratch.x * 0.5 + 0.5) * width
  const potY = (-scratch.y * 0.5 + 0.5) * height - POT_LABEL_BOARD_GAP_PX
  let heroBet: { x: number; y: number; chipsY: number } | null = null
  const betFontPx = getBetLabelFontPx(width)
  badgeBoxScratch.length = 0
  // Keep opponent bet pills behind the board from covering the pot pill.
  badgeBoxScratch.push({ x: potX, y: potY, w: 120, h: 32 })
  for (const seat of runtime.seats.values()) {
    if (!seat.root.visible) {
      // The hero's own bet label rides on their chips in front of the camera.
      const heroWager = runtime.wagers.get(seat.playerId)
      if (heroWager) {
        scratch.copy(heroWager.target)
        scratch.y += 0.2
        scratch.project(runtime.camera)
        const heroBetY = (-scratch.y * 0.5 + 0.5) * height
        heroBet = { x: (scratch.x * 0.5 + 0.5) * width, y: heroBetY, chipsY: heroBetY }
        // The chips sit just in front of the board: the label (which stands above this point)
        // stays clear of the board cards' near edge, stepping down onto its own chips if it must.
        if (runtime.board.visibleCount > 0 && Math.abs(heroWager.target.x) < BOARD_LABEL_HALF_SPAN) {
          scratch.set(heroWager.target.x, FELT_TOP_Y, BOARD_Z + (BOARD_CARD_DEPTH / 2) * Math.cos(BOARD_CARD_TILT))
          scratch.project(runtime.camera)
          const boardNearY = (-scratch.y * 0.5 + 0.5) * height
          heroBet.y = Math.max(heroBet.y, boardNearY + HERO_BET_LABEL_HEIGHT + HERO_BET_BOARD_GAP)
        }
      }
    }
    let element = runtime.overlayElements.get(seat.playerId)
    if (!element || !element.isConnected) {
      if (element) unobservePlateBox(element)
      element = host.querySelector<HTMLElement>(`[data-seat-player="${CSS.escape(seat.playerId)}"]`) ?? undefined
      if (element) {
        runtime.overlayElements.set(seat.playerId, element)
        observePlateBox(element)
      }
    }
    if (!element) continue

    const liftY = (seat.lastPose?.bodyPosition[1] ?? 0)
    scratch.set(NAMEPLATE_ANCHOR.x, NAMEPLATE_ANCHOR.y + liftY, NAMEPLATE_ANCHOR.z)
    seat.root.localToWorld(scratch)
    scratch.project(runtime.camera)
    // Neighbours beside or behind the seated camera pin to the screen edge.
    const behind = scratch.z > 1
    const rawX = (scratch.x * 0.5 + 0.5) * width * (behind ? -1 : 1)
    const margin = 110
    // A spectator at a full table stands behind the near player: projected,
    // that player's plate (and tabled cards) would land on the board, so it
    // docks at the bottom of the screen like a hero bar instead.
    const nearSpectated = seat.visualSeat === 0 && !seat.isHero
    const x = nearSpectated ? width / 2 : THREE.MathUtils.clamp(rawX, margin, width - margin)
    const y = nearSpectated
      ? height - 18
      : THREE.MathUtils.clamp((-scratch.y * 0.5 + 0.5) * height, 150, height - 260)
    const pinned = !nearSpectated && x !== rawX
    const isLocal = element.classList.contains('is-local-player')
    // The measured box already includes revealed hole cards; before the first
    // measurement they need clearance added by hand.
    const box = isLocal ? undefined : plateBoxes.get(element)
    const extra = !isLocal && !box && element.querySelector('.has-revealed-cards') ? 62 : 0
    placedPlates.push({ element, x, y, extra: isLocal ? -1 : extra, w: box?.w ?? 0, h: box?.h ?? 0 })
    toggleClass(element, 'is-edge-pinned', pinned)
    if (!pinned && !nearSpectated && !seat.isHero) {
      // The seated player's face: bet labels keep off it.
      scratch.set(HEAD_GUARD_ANCHOR.x, HEAD_GUARD_ANCHOR.y + liftY, HEAD_GUARD_ANCHOR.z)
      seat.root.localToWorld(scratch)
      scratch.project(runtime.camera)
      const headX = (scratch.x * 0.5 + 0.5) * width
      const headY = (-scratch.y * 0.5 + 0.5) * height
      scratch.set(HEAD_GUARD_ANCHOR.x, HEAD_GUARD_ANCHOR.y + HEAD_GUARD_HALF + liftY, HEAD_GUARD_ANCHOR.z)
      seat.root.localToWorld(scratch)
      scratch.project(runtime.camera)
      const half = Math.abs(headY - (-scratch.y * 0.5 + 0.5) * height)
      if (scratch.z < 1 && half > 1) badgeBoxScratch.push({ x: headX, y: headY + half, w: half * 1.4, h: half * 2 })
    }
    toggleClass(element, 'is-near-spectated', nearSpectated)
    setStyleVar(element, '--seat-depth', (TABLE_SEAT_SCALES[toVisualSeat(seat.visualSeat)] ?? 1).toFixed(3))

    const wager = runtime.wagers.get(seat.playerId)
    if (wager) {
      scratch.copy(wager.target)
      // The label's nib sits just above the pile's top, so the chips stay in view under it.
      scratch.y += getWagerLabelLift(wager.shownCount, CHIP_HEIGHT, WAGER_LABEL_LIFT)
      // Once the board is out, a bet behind the propped board would print its label over the cards
      // from the seated camera: float it above the card tops instead.
      if (runtime.board.visibleCount > 0 && scratch.z < BOARD_Z - 0.2 && Math.abs(scratch.x) < BOARD_LABEL_HALF_SPAN) scratch.y += BOARD_LABEL_CLEARANCE
      scratch.project(runtime.camera)
      const betBox = estimateBetLabelBox(getBetTagForCue(seat.actionCue), wager.amount, betFontPx)
      const betPosition = {
        x: (scratch.x * 0.5 + 0.5) * width,
        y: (-scratch.y * 0.5 + 0.5) * height,
        w: betBox.w,
        h: betBox.h,
      }
      overlayBetPositions.set(element, betPosition)
      betLabelScratch.push(betPosition)
    } else {
      overlayBetPositions.delete(element)
    }
  }
  // Bet labels never sit on top of each other: neighbours' bets (and bets lifted
  // above the board) would otherwise stack into one unreadable pile of "$20 $40".
  // Nor on a peek badge: with the board lying low the far seats' bet labels hang right where
  // the eye badges float. A label that would cover one rides above it instead.
  peekBadgeScratch.length = 0
  for (const seat of runtime.seats.values()) {
    if (!seat.root.visible || !seat.peekMarker.visible || seat.peekMarker.material.opacity < 0.2) continue
    seat.peekMarker.getWorldPosition(scratch).project(runtime.camera)
    peekBadgeScratch.push({ x: (scratch.x * 0.5 + 0.5) * width, y: (-scratch.y * 0.5 + 0.5) * height })
  }
  const badgeRadius = height * PEEK_BADGE_SCREEN_RADIUS
  for (const badge of peekBadgeScratch) badgeBoxScratch.push({ x: badge.x, y: badge.y + badgeRadius, w: badgeRadius * 2, h: badgeRadius * 2 })
  resolveBetLabelOverlaps(betLabelScratch, 4, badgeBoxScratch)
  betLabelScratch.length = 0
  // Resolve collisions: nudge plates apart so no two nameplates overlap, even
  // when the camera pushes in or neighbours pin to the same screen edge.
  // Each plate is a box centred on x with its bottom edge on y, sized from its
  // real measured width and height (a long name, badges, an ACTING pill or
  // revealed cards all count), plus a small gap so neighbours never touch.
  const compact = width < 1366 || height < 820
  const fallbackWidth = compact ? 168 : 196
  const fallbackHeight = compact ? 62 : 72
  const PLATE_GAP = 8
  const plates = placedPlates.filter(plate => plate.extra >= 0)
  for (const plate of plates) {
    if (!plate.w) plate.w = fallbackWidth
    if (!plate.h) plate.h = fallbackHeight + plate.extra
  }
  plates.sort((a, b) => a.y - b.y)
  for (let pass = 0; pass < 6; pass += 1) {
    for (let i = 0; i < plates.length; i += 1) {
      for (let j = i + 1; j < plates.length; j += 1) {
        const a = plates[i]!
        const b = plates[j]!
        const upper = a.y <= b.y ? a : b
        const lower = upper === a ? b : a
        const overlapX = (upper.w + lower.w) / 2 + PLATE_GAP - Math.abs(upper.x - lower.x)
        const overlapY = Math.min(upper.y, lower.y) - Math.max(upper.y - upper.h, lower.y - lower.h) + PLATE_GAP
        if (overlapX <= 0 || overlapY <= 0) continue
        if (overlapY < overlapX) {
          lower.y += overlapY
          continue
        }
        lower.x += (lower.x >= upper.x ? 1 : -1) * overlapX
        // Clamp inside the pass so the screen edge can't undo a nudge; if the
        // edge stops the sideways move, step the plate down instead.
        const edge = Math.max(110, lower.w / 2 + 6)
        const clampedX = THREE.MathUtils.clamp(lower.x, edge, width - edge)
        if (clampedX !== lower.x && (upper.w + lower.w) / 2 + PLATE_GAP - Math.abs(upper.x - clampedX) > 0) {
          lower.y += overlapY
        }
        lower.x = clampedX
      }
    }
  }

  // Write phase: only values that changed reach the DOM.
  const tableScene = host.closest<HTMLElement>('.table-scene')
  // Whole pixels: the camera's slow breathing would otherwise nudge these by a
  // fraction of a pixel (and cost a style pass) on every single frame.
  const potXValue = `${Math.round(potX)}px`
  const potYValue = `${Math.round(potY)}px`
  for (const readout of [cachedQuery(tableScene, '.table-surface .pot-display'), cachedQuery(host, '.payout-pot-readout')]) {
    if (!readout) continue
    setStyleVar(readout, '--pot-x', potXValue)
    setStyleVar(readout, '--pot-y', potYValue)
  }
  if (heroBet) {
    const heroBetLabel = cachedQuery(tableScene, '.hero-table-bet')
    if (heroBetLabel) {
      setStyleVar(heroBetLabel, '--hero-bet-x', `${Math.round(heroBet.x)}px`)
      setStyleVar(heroBetLabel, '--hero-bet-y', `${Math.round(heroBet.y)}px`)
    }
  }
  for (const plate of placedPlates) {
    // The hero's own plate is hidden (display: none): nothing to move.
    if (plate.extra < 0) continue
    let x = plate.x
    let y = plate.y
    if (plate.extra >= 0) {
      // Steady plates: ignore sub-pixel sway, ease real moves, and freeze a plate
      // under the pointer so it can be clicked (targeted emotes).
      const previous = plateScreenPositions.get(plate.element)
      if (previous) {
        const hovered = hoveredOverlayElement === plate.element
        const dx = x - previous.x
        const dy = y - previous.y
        if (hovered || Math.hypot(dx, dy) < 4) {
          x = previous.x
          y = previous.y
        } else {
          x = previous.x + dx * 0.35
          y = previous.y + dy * 0.35
        }
      }
      plateScreenPositions.set(plate.element, { x, y })
    }
    setStyleVar(plate.element, '--seat-x', `${x.toFixed(1)}px`)
    setStyleVar(plate.element, '--seat-y', `${y.toFixed(1)}px`)
    const bet = overlayBetPositions.get(plate.element)
    // Written on the bet label itself (a leaf) so the rest of the plate is not re-styled.
    const betLabel = bet ? cachedQuery(plate.element, '.cinematic-seat-bet') : null
    if (bet && betLabel) {
      setStyleVar(betLabel, '--bet-x', `${Math.round(bet.x - x)}px`)
      setStyleVar(betLabel, '--bet-y', `${Math.round(bet.y - y)}px`)
    }
  }
}

const overlayScratch = new THREE.Vector3()

/**
 * How long the 3D table may stay down (lost context, failed restarts) before
 * this tab drops to the 2D table. It used to reload the page instead, which on
 * a GPU that keeps resetting became a loop of black screens and reloads.
 */
const TABLE_DOWN_FALLBACK_MS = 12_000
/** Lost contexts / failed starts / stalls / black output within the window before giving up on 3D. */
const RENDER_FAILURE_LIMIT = 3
const RENDER_FAILURE_WINDOW_MS = 3 * 60_000
const overlayBetPositions = new WeakMap<HTMLElement, { x: number; y: number }>()
const betLabelScratch: BetLabelBox[] = []
const badgeBoxScratch: BetLabelBox[] = []
const peekBadgeScratch: Array<{ x: number; y: number }> = []
/** Radius of an opponent's eye badge on screen, as a share of the view height (far seats). */
const PEEK_BADGE_SCREEN_RADIUS = 0.019
/** The seat plate under the pointer (kept by pointer events, never read from :hover per frame). */
let hoveredOverlayElement: HTMLElement | null = null
const styleVarCache = new WeakMap<HTMLElement, Map<string, string>>()

/** Writes a CSS custom property only when its value actually changed. */
function setStyleVar(element: HTMLElement, name: string, value: string) {
  let values = styleVarCache.get(element)
  if (!values) {
    values = new Map()
    styleVarCache.set(element, values)
  }
  if (values.get(name) === value) return
  values.set(name, value)
  element.style.setProperty(name, value)
}

function toggleClass(element: HTMLElement, name: string, on: boolean) {
  if (element.classList.contains(name) !== on) element.classList.toggle(name, on)
}

const queryCache = new WeakMap<Element, Map<string, HTMLElement>>()
/** querySelector memoised per root until the element leaves the document. */
function cachedQuery(root: Element | null, selector: string): HTMLElement | null {
  if (!root) return null
  let entries = queryCache.get(root)
  if (!entries) {
    entries = new Map()
    queryCache.set(root, entries)
  }
  const cached = entries.get(selector)
  if (cached?.isConnected && root.contains(cached)) return cached
  const found = root.querySelector<HTMLElement>(selector)
  if (found) entries.set(selector, found)
  else entries.delete(selector)
  return found
}

const plateScreenPositions = new WeakMap<HTMLElement, { x: number; y: number }>()

/**
 * Each nameplate's on-screen box (depth scale included), measured by a
 * ResizeObserver whenever its content changes (name, badges, status pill,
 * revealed cards). The per-frame collision pass reads these numbers and never
 * touches layout itself.
 */
const plateBoxes = new WeakMap<HTMLElement, { w: number; h: number }>()
let plateBoxObserver: ResizeObserver | null = null
function observePlateBox(seatElement: HTMLElement) {
  if (typeof ResizeObserver === 'undefined') return
  const target = seatElement.querySelector<HTMLElement>('.cinematic-seat-target')
  if (!target) return
  plateBoxObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const seat = (entry.target as HTMLElement).closest<HTMLElement>('.cinematic-seat')
      if (!seat) continue
      // Layout is clean inside an observer callback, so this read is cheap.
      const rect = entry.target.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) plateBoxes.set(seat, { w: rect.width, h: rect.height })
    }
  })
  plateBoxObserver.observe(target)
}
function unobservePlateBox(seatElement: HTMLElement) {
  const target = seatElement.querySelector<HTMLElement>('.cinematic-seat-target')
  if (target) plateBoxObserver?.unobserve(target)
}

const effectPoint = new THREE.Vector3()

/** Light cone breathing, winner confetti and all-in shockwaves. */
function animateEffects(runtime: SceneRuntime, time: number, delta: number, reducedMotion: boolean) {
  const effects = runtime.effects
  const winners = [...runtime.seats.values()].filter(seat => seat.winner)
  const winnerKey = winners.map(seat => seat.playerId).join(',')
  // Owner (2026-12-15): no confetti on a win ("the confetti when you win is
  // stupid"). The burst is kept behind this flag so it is easy to restore.
  const WINNER_CONFETTI = false
  if (WINNER_CONFETTI && winnerKey && winnerKey !== effects.winnerKey && !reducedMotion && !runtime.chill) {
    for (const seat of winners) {
      // The hero's burst rains over the table rather than into the camera.
      if (seat.root.visible) seat.root.getWorldPosition(effectPoint)
      else effectPoint.set(0, -0.5, 0.6)
      effectPoint.y += 2.3
      burstConfetti(effects.confetti, effectPoint, 110)
    }
  }
  // The result is over (next deal): clear the paper instead of raining it
  // over the new hand.
  if (!winnerKey && effects.winnerKey) fadeOutConfetti(effects.confetti)
  effects.winnerKey = winnerKey

  for (const seat of runtime.seats.values()) {
    if (seat.actionCue !== 'all_in' || !seat.actionKey || seat.actionKey === effects.allInKey) continue
    effects.allInKey = seat.actionKey
    const anchor = getTableWagerAnchor(toVisualSeat(seat.visualSeat))
    effectPoint.set(anchor[0], FELT_TOP_Y + 0.01, anchor[2])
    if (!reducedMotion && !runtime.chill) triggerShockwave(effects.shockwave, effectPoint, time)
  }

  animateLightCone(effects.cone, time, reducedMotion, winners.length > 0 ? 1 : 0)
  animateConfetti(effects.confetti, delta)
  animateShockwave(effects.shockwave, time)
}

/**
 * Compiles every shader in the scene up front — including hidden things like
 * confetti, the all-in shockwave, winner halos and Lady Luck — so the first
 * showdown doesn't stall for seconds compiling programs mid-animation.
 */
/** Meshes under this many vertices never earn a place in the shadow pass. */
const SHADOW_CASTER_MIN_VERTICES = 300

/**
 * Shadow-pass budget: the key light's shadow only needs to carry players,
 * chips and the table rail onto the felt. Room props, chairs, pucks and small
 * accessory parts are switched off (each caster is another draw every
 * shadow refresh). Skinned avatar parts are pruned in stylizeAvatar.
 */
const mergedAccessorySets = new WeakSet<AvatarAccessorySet>()
const accessoryInverse = new THREE.Matrix4()
const lookInverse = new THREE.Matrix4()
const accessoryRelative = new THREE.Matrix4()

/**
 * Draw-call budget: procedural accessories (glasses, hats, jackets) are built
 * from many small static meshes that share a few materials. Bake each
 * accessory group's static meshes into one mesh per material (glasses: 9
 * draws -> 2). Disposal is unaffected (the set still traverses its groups).
 */
function mergeAccessoryMeshes(set: AvatarAccessorySet | null) {
  if (!set || mergedAccessorySets.has(set)) return
  mergedAccessorySets.add(set)
  for (const group of set.groups) {
    group.updateMatrixWorld(true)
    accessoryInverse.copy(group.matrixWorld).invert()
    const byMaterial = new Map<THREE.Material, THREE.Mesh[]>()
    group.traverse(object => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(mesh.material)) return
      if (mesh.morphTargetInfluences || !mesh.geometry.getAttribute('normal')) return
      for (let node: THREE.Object3D | null = mesh; node && node !== group; node = node.parent) {
        if (!node.visible) return
      }
      const list = byMaterial.get(mesh.material) ?? []
      list.push(mesh)
      byMaterial.set(mesh.material, list)
    })
    for (const [material, meshes] of byMaterial) {
      if (meshes.length < 2) continue
      const parts = meshes.map(mesh => {
        const part = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone())
        for (const name of Object.keys(part.attributes)) {
          if (name !== 'position' && name !== 'normal' && name !== 'uv') part.deleteAttribute(name)
        }
        accessoryRelative.multiplyMatrices(accessoryInverse, mesh.matrixWorld)
        part.applyMatrix4(accessoryRelative)
        return part
      })
      const hasUv = parts.every(part => part.getAttribute('uv'))
      if (!hasUv) parts.forEach(part => part.deleteAttribute('uv'))
      const merged = mergeGeometries(parts, false)
      parts.forEach(part => part.dispose())
      if (!merged) continue
      const combined = new THREE.Mesh(merged, material)
      combined.name = `${group.name || 'accessory'}-merged`
      combined.castShadow = meshes.some(mesh => mesh.castShadow)
      combined.receiveShadow = meshes.some(mesh => mesh.receiveShadow)
      combined.renderOrder = meshes[0]!.renderOrder
      // Keep the hat tag (see avatarBodySecondary) on the baked mesh.
      for (let node: THREE.Object3D | null = meshes[0]!; node && node !== group; node = node.parent) {
        if (node.userData.accessoryKind) {
          combined.userData.accessoryKind = node.userData.accessoryKind
          break
        }
      }
      group.add(combined)
      for (const mesh of meshes) {
        mesh.removeFromParent()
        mesh.geometry.dispose()
      }
    }
  }
}

function pruneShadowCasters(root: THREE.Object3D) {
  root.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || !mesh.castShadow || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return
    const vertices = mesh.geometry?.getAttribute('position')?.count ?? 0
    if (vertices < SHADOW_CASTER_MIN_VERTICES || /chair|puck|ring|halo|sconce|poster|lamp/i.test(`${mesh.name} ${mesh.parent?.name ?? ''}`)) {
      mesh.castShadow = false
    }
  })
}

/** Bakes a static subtree's matrices and skips it in every later matrix update. */
function freezeStaticObject(root: THREE.Object3D) {
  root.updateMatrixWorld(true)
  root.traverse(object => {
    object.matrixAutoUpdate = false
  })
  root.matrixWorldAutoUpdate = false
}

/**
 * Longest the first frame waits for the room's shader links before drawing
 * anyway (and blocking on whatever is left, as it always used to).
 */
const SCENE_LINK_WAIT_MS = 45_000
/** Main-thread time per held frame spent handing textures to the GPU. */
const WARM_UPLOAD_BUDGET_MS = 12
/** The same while the room is drawing (a new avatar's textures): small, so frames stay smooth. */
const LIVE_UPLOAD_BUDGET_MS = 3
/** Longest those uploads wait for a still table. */
const LIVE_UPLOAD_PATIENCE_MS = 5_000
/** Shader sources handed to the driver per frame while the first picture is held. */
const COMPILE_BUDGET_MS = 24
/** The same once the room is drawing (things that are rarely seen). */
const LIVE_COMPILE_BUDGET_MS = 3
/** Longest the links of rarely seen things wait for the players' own. */
const RARE_LINK_PATIENCE_MS = 8_000
/** Longest a new avatar (or the hero's own arms) stays on its stand-in while its shaders link. */
const AVATAR_LINK_WAIT_MS = 20_000
/** Longest a theme switch holds the last frame while the new look's shaders link. */
const THEME_LINK_WAIT_MS = 12_000

/** How the room waits for shader links without blocking (see shaderWarmup.ts). */
interface ShaderLinks {
  /** True when the browser can link in the background (KHR_parallel_shader_compile). */
  readonly deferred: boolean
  /** The room's own load-time links are done and it is drawing. */
  readonly warm: boolean
  /** Starts the links `root` needs for the way the room draws right now; never waits. */
  start: (root: THREE.Object3D) => void
  /** Runs `reveal` on the first frame after every started link is done (or after `maxWaitMs`). */
  whenLinked: (reveal: () => void, maxWaitMs?: number) => void
  /** Stops drawing (the last frame stays up, the page stays live) until the links are done. */
  hold: (maxWaitMs?: number) => void
}

/** Load-phase marks (performance.mark 'p3d:<name>'), read by scripts/probe-perf.mjs. */
function markLoad(name: string) {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') performance.mark(`p3d:${name}`)
}

/** Runs `run` with every hidden object shown (lights keep their real state: toggling one changes every lit shader's variant). */
function withEverythingVisible(scene: THREE.Scene, run: () => void) {
  const hidden: THREE.Object3D[] = []
  scene.traverse(object => {
    if (!object.visible && !(object as THREE.Light).isLight) {
      hidden.push(object)
      object.visible = true
    }
  })
  try {
    run()
  } finally {
    hidden.forEach(object => { object.visible = false })
  }
}

/**
 * Load-time shader warm-up for the whole room, hidden objects included.
 *
 * `wait: false` only starts the links (the browser compiles in the background;
 * see shaderWarmup.ts) and returns at once: the caller keeps the scene undrawn
 * until ProgramGate reports them done, then calls finishScenePrecompile.
 * `wait: true` is the blocking fallback for browsers that cannot link in the
 * background.
 *
 * Only the variant the room draws with is compiled. Every quality tier goes
 * through the composer (linear output, no tone mapping in the material), so the
 * direct-to-canvas variant of each lit program is never needed: it compiles on
 * demand only if post effects had to be dropped altogether.
 */
function precompileScene(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  postFx: PostFx | null = null,
  wait = true,
  queue?: CompileQueue
) {
  if (!wait) {
    if (postFx) postFx.startCompile(scene, queue)
    else startCompile(renderer, scene, camera, scene, null, queue)
    return
  }
  withEverythingVisible(scene, () => {
    const previousTarget = renderer.getRenderTarget()
    try {
      if (postFx) renderer.setRenderTarget(postFx.composer.readBuffer)
      renderer.compile(scene, camera)
      // compile() only links programs; the first draw with each one still
      // blocks on the link and reads back every uniform location (three's
      // onFirstUse). Pay that here too, or the first deal stalls on the card,
      // chip and board programs that were hidden until then.
      for (const program of renderer.info.programs ?? []) program.getUniforms()
      // The AO pass draws the scene with an override normal material, which
      // compile() never visits: draw it once now (everything is visible here).
      postFx?.precompile()
    } finally {
      renderer.setRenderTarget(previousTarget)
    }
  })
}

/**
 * After a deferred warm-up (every program is linked): the lens and lower-tier
 * passes draw once so their first real use is an ordinary frame. No whole-scene
 * AO draw here: its programs were linked in the background with the rest.
 */
function finishScenePrecompile(postFx: PostFx | null) {
  postFx?.precompile(false)
}

/**
 * Links the programs one newly added object needs (with the room's lights),
 * for both the direct and the post-FX render paths. Never throws: a failed
 * warm-up only means the first draw compiles instead.
 */
function precompileObject(
  renderer: THREE.WebGLRenderer,
  object: THREE.Object3D,
  scene: THREE.Scene,
  camera: THREE.Camera,
  postFx: PostFx | null
) {
  if (renderer.getContext().isContextLost()) return
  const previousTarget = renderer.getRenderTarget()
  try {
    // compile() walks the whole subtree (hidden parts included), so nothing is toggled.
    if (postFx) renderer.setRenderTarget(postFx.composer.readBuffer)
    renderer.compile(object, camera, scene)
    for (const program of renderer.info.programs ?? []) program.getUniforms()
  } catch (error) {
    console.warn('Avatar shader warm-up failed; it will compile on first draw.', error)
  } finally {
    renderer.setRenderTarget(previousTarget)
  }
}

/** Drives the hero's own first-person drink; returns the head-tilt amount. */
function updateHeroDrink(runtime: SceneRuntime, view: ThreeTableViewModel, time: number, reducedMotion: boolean) {
  let heroSeat: SeatRuntime | null = null
  for (const seat of runtime.seats.values()) {
    if (seat.isHero) heroSeat = seat
  }
  const hero = view.players.find(player => player.isHero)
  const elapsed = heroSeat && heroSeat.drinkProp && !heroSeat.passedOut ? time - heroSeat.drinkStartedAt : null
  return updateFirstPersonDrink(runtime.firstPersonDrink, {
    elapsed,
    kind: heroSeat?.drinkProp?.kind ?? 'beer',
    skinColor: hero?.avatarProfile.skinColor ?? '#d9a27c',
    sleeveColor: hero?.avatarProfile.sleeveColor ?? '#2b2f3a',
    drunkLevel: heroSeat?.drunkLevel ?? 0,
    time,
    reducedMotion,
    renderHeight: runtime.renderer.domElement.height,
  })
}

const companionBubbleWorld = new THREE.Vector3()

/** Drives Lady Luck beside her owner's seat and floats her speech bubble. */
function updateLadyLuck(
  runtime: SceneRuntime,
  view: ThreeTableViewModel,
  host: HTMLDivElement,
  time: number,
  delta: number,
  reducedMotion: boolean,
  width: number,
  height: number
) {
  const companion = runtime.companion
  if (!companion) return
  const state = resolveCompanionDevState(view.companion ?? null)
  const owner = state ? view.players.find(player => player.id === state.ownerId) ?? null : null
  const seat = owner ? runtime.seats.get(owner.id) ?? null : null
  const ownerSeat = seat?.root ?? null
  updateCompanion(companion, {
    time,
    delta,
    reducedMotion,
    camera: runtime.camera,
    state,
    ownerSeat,
    ownerIsHero: Boolean(owner?.isHero),
    ownerFolded: owner?.status === 'folded',
    slapFree: Boolean(owner && seat) && isSlapFree({
      isActing: owner!.isActing,
      isPeeking: owner!.isPeeking,
      passedOut: seat!.passedOut,
      handsBusy: time - seat!.drinkStartedAt < DRINK_DURATION || Boolean(seat!.flipOff)
        || getSeatPlayback(seat!, time * 1000).isActive || getSeatPrankInput(runtime.pranks, seat!, time, runtime.seats) !== null,
      cardsMoving: runtime.dealer !== null || time - seat!.dealStartedAt < 1.5,
    }),
    table: {
      ownerActionKey: owner?.actionKey,
      ownerActionCue: owner?.actionCue,
      otherPlayerNames: view.players.filter(player => player.id !== owner?.id).map(player => player.nickname),
      allIn: view.allInAnnouncement,
    },
  })

  const bubble = cachedQuery(host, '.lady-luck-bubble-3d')
  if (!bubble) return
  const line = getCompanionLine(companion)
  if (!line || !getCompanionBubbleAnchor(companion, companionBubbleWorld)) {
    if (bubble.dataset.visible !== 'false') bubble.dataset.visible = 'false'
    return
  }
  companionBubbleWorld.project(runtime.camera)
  const x = THREE.MathUtils.clamp((companionBubbleWorld.x * 0.5 + 0.5) * width, 140, width - 140)
  const y = THREE.MathUtils.clamp((-companionBubbleWorld.y * 0.5 + 0.5) * height, 90, height - 200)
  if (bubble.dataset.visible !== 'true') bubble.dataset.visible = 'true'
  if (bubble.textContent !== line) bubble.textContent = line
  setStyleVar(bubble, '--bubble-x', `${x.toFixed(1)}px`)
  setStyleVar(bubble, '--bubble-y', `${y.toFixed(1)}px`)
}

/**
 * Builds the room a piece at a time: every `yield` is a place where the page may paint and answer a
 * click before the next piece (in one go it held the page for half a second right after sitting down).
 */
function* createSceneRuntime(
  canvas: HTMLCanvasElement,
  host: HTMLDivElement,
  viewRef: MutableRefObject<ThreeTableViewModel>,
  highlightRef: MutableRefObject<ReadonlyArray<{ rank: string; suit: ThreeCardView['suit'] }>>
): Generator<void, SceneRuntime> {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.setOpaqueSort(nearFirst as unknown as Parameters<THREE.WebGLRenderer['setOpaqueSort']>[0])
  // (Asked before any shader is on its way: later the answer waits behind them.)
  renderer.capabilities.getMaxAnisotropy()
  const deviceTier = getDeviceTier(renderer.getContext())
  const lowEndOff = lowEndWorkOff()
  host.dataset.deviceTier = String(deviceTier)
  // Checking every new shader's compile log is a synchronous GPU round trip
  // (40ms+ per program on ANGLE/D3D11): development keeps it, players skip it.
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production'
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.0
  // The canvas in CSS pixels and the screen's pixel ratio: what the quality ladder works its resolutions out from.
  const readQualityView = (width: number, height: number): QualityView => ({ width, height, dpr: window.devicePixelRatio })
  const startRung = getStartRung(renderer.getContext())
  const frameBudget = new AdaptiveFrameBudget(0, {
    startLevel: startRung.level,
    startFine: startRung.fine,
    view: readQualityView(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight),
    device: gpuName(renderer.getContext()),
  })
  const gpuTimer = new GpuFrameTimer(renderer.getContext())
  renderer.setPixelRatio(rungPixelRatio(frameBudget.rung, readQualityView(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight)))
  // Weak tiers start on the baked room (bakedRoom.ts): decided once, from the rung the
  // budget really starts on (it restores the last one that held), before any program links.
  const bakedRoomOn = !lowEndOff && wantsBakedRoom(frameBudget.baked ? BAKED_ROOM_MIN_TIER : 0)
  if (bakedRoomOn) void loadBakedRoom()
  host.dataset.bakedRoom = bakedRoomOn ? 'loading' : 'off'
  renderer.shadowMap.enabled = !bakedRoomOn
  // r184 folds PCFSoft into PCF (hardware-filtered, soft via shadow.radius).
  renderer.shadowMap.type = THREE.PCFShadowMap
  // Shadows refresh on a fixed clock (see animate), not every frame.
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#081413')
  scene.fog = new THREE.FogExp2('#081413', 0.012)

  const camera = new THREE.PerspectiveCamera(DESKTOP_CAMERA_FRAMING.fov, 1, 0.1, 60)
  camera.position.set(...DESKTOP_CAMERA_FRAMING.position)
  const cameraLookAt = new THREE.Vector3(...DESKTOP_CAMERA_FRAMING.lookAt)
  const baseCameraPosition = camera.position.clone()
  const baseCameraLookAt = cameraLookAt.clone()
  camera.lookAt(cameraLookAt)

  markLoad('renderer')
  // A rebuilt scene starts hidden again (and shows the warm-up notice) until it has drawn.
  if (host.dataset.sceneReady === 'true') host.dataset.sceneReady = 'false'
  // With background shader links the first frame waits for them anyway: the
  // per-pixel texture bakes are queued to run during that wait (see
  // texturePaintQueue.ts) instead of in this (blocking) scene build.
  const deferLinks = renderer.extensions.has('KHR_parallel_shader_compile')
  if (deferLinks) {
    beginDeferredTexturePaint()
    // The themes' big per-pixel bakes (paneling, floor, rug) run in workers:
    // start them now (if the room page has not already, see preloadRoom3D.ts)
    // so the pixels are in by the time the theme asks.
    setPbrWorkerBaker(bakePbrInWorker)
    setReliefWorker(reliefToNormalInWorker)
    // The table's own maps (felt, rail, wood, chairs) go to the workers too.
    setScenePixelBaker(bakeScenePixelsInWorker)
    // Table maps first: they are short, and every theme needs them.
    prebakeScenePixels()
    // (Only the basement has baked PBR surfaces.)
    if (readStoredTableTheme() === 'basement') prebakeBasementPbr()
  }
  // Bake only the environment map the saved theme opens with (see applyRenderProfile).
  const environment = applyEnvironmentLighting(renderer, scene, getRenderProfile(readStoredTableTheme()).environment, deferLinks)
  // The jewelry's own studio environment, filtered the same way before anybody sits down.
  const jewelryEnv = new DeferredPmrem(renderer, { equirectangular: getJewelryEnvMap() })
  setBakedJewelryEnv(jewelryEnv.target.texture)
  if (!deferLinks) jewelryEnv.poll(0, true)
  markLoad('environment')
  yield
  const lights = createStageLights(scene, { baked: bakedRoomOn })
  const beforeRoom = new Set(scene.children)
  const { neonMaterials } = createRoom(scene)
  const roomObjects = scene.children.filter(child => !beforeRoom.has(child))
  // Only the table (rail onto felt) keeps casting among the static set.
  scene.children.forEach(child => {
    child.traverse(object => { if ((object as THREE.Mesh).isMesh) object.castShadow = false })
  })
  markLoad('room')
  yield
  // Back-wall TV (roomTv.ts): fake news and a no-signal screensaver.
  const roomTv = createRoomTv()
  scene.add(roomTv.group)
  // All-time leaderboard chalkboard, over the fridge at the left end of the back wall (roomLeaderboardBoard.ts).
  const leaderboardBoard = createRoomLeaderboardBoard({ center: new THREE.Vector3(-8.0, 5.05, -9.45), width: 2.4, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()), paintLater: true })
  scene.add(leaderboardBoard.mesh)
  const table = createStylizedTable()
  scene.add(table.group)
  markLoad('table')
  yield
  // The room and the table never move: compute their matrices once and take
  // them (hundreds of objects) out of the per-frame matrix walk. The scene root
  // itself never moves either, so it must not force-update every child.
  scene.matrixAutoUpdate = false
  installMatrixWalk(scene)
  for (const object of [...roomObjects, table.group]) freezeStaticObject(object)
  for (const object of [...roomObjects, leaderboardBoard.mesh, roomTv.group]) markBackdrop(object)
  // Static backdrop candidates (staticBackdrop.ts filters out casters, live receivers and anything that moves).
  for (const object of [...roomObjects, table.group, leaderboardBoard.mesh]) object.userData.staticBackdrop = true
  const feltMaterial = table.feltMaterial
  const pot = createPotRuntime(scene)
  yield
  const board = createBoardRuntime(scene)
  let companion: CompanionRuntime | null = null
  const effects = {
    cone: createLightCone(scene, new THREE.Vector3(0, 7.2, -0.35), FELT_TOP_Y, 3.6),
    confetti: createConfetti(scene),
    shockwave: createShockwave(scene),
    winnerKey: '',
    allInKey: '',
  }
  // Basement air (bulb haze, dust, smoke): visible only in the basement, top two tiers.
  const basementAir = createBasementAir(scene)
  // The camera joins the scene so the first-person drink can ride on it.
  scene.add(camera)
  const firstPersonDrink = createFirstPersonDrink(camera)
  yield
  const firstPersonHands = createFirstPersonHands(camera)
  // A card that fades (a fold, the muck) switches its two printed sides to the
  // see-through form of their shaders. Nothing is see-through at load, so those
  // two programs used to link on the first fade of the game: a half-second
  // freeze. This card is never drawn; it only sits in the scene, already in the
  // fading state, so the load-time warm-up links those programs with the rest.
  const fadeWarmCard = createCardMesh(HOLE_CARD_WIDTH)
  fadeWarmCard.group.name = 'shader-warm-fading-card'
  for (const material of [fadeWarmCard.faceMaterial, fadeWarmCard.backMaterial, fadeWarmCard.edgeMesh.material as THREE.Material]) {
    material.transparent = true
    material.depthWrite = false
  }
  fadeWarmCard.group.visible = false
  scene.add(fadeWarmCard.group)
  // When the hero deals, cards leave the top of the deck on the felt under the fingers drawn on screen
  // (the fingertips themselves are up by the lens: a card leaving there filled the view and hung in the air).
  const heroDealTip = (out: THREE.Vector3) => {
    if (!getHeroDealTipWorld(firstPersonHands, camera, out)) return false
    out.copy(runtime.board.deckTop)
    return true
  }
  setHeroDealTipProvider(heroDealTip)
  // One loose chip for flicks: the shared chip look, a touch oversized so it reads.
  const pranks = createPrankRuntime(scene, camera, host, () => {
    const chipMaterials = getSharedChipMaterials()
    const edge = chipMaterials[4] ?? chipMaterials[0]!
    const face = chipMaterials[5] ?? chipMaterials[1]!
    const chip = new THREE.Mesh(getChipGeometry(), [edge, face, face])
    chip.name = 'prank-chip'
    chip.castShadow = true
    return chip
  })
  yield
  try {
    // Her realistic body (about 3 MB) is not part of the room's first download: it loads in
    // idle time once the room is warm (preloadCompanionBody), or on her first summon.
    companion = createCompanion(scene, { realisticModel: true, deferBody: true })
  } catch (error) {
    console.warn('Lady Luck could not be created.', error)
  }
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy()
  if (feltMaterial.map) {
    feltMaterial.map.anisotropy = Math.min(16, maxAnisotropy)
    feltMaterial.map.needsUpdate = true
  }

  markLoad('props')
  yield
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  let postFx: PostFx | null = null
  try {
    postFx = createPostFx(renderer, scene, camera)
  } catch (error) {
    console.warn('Post effects unavailable; rendering directly.', error)
  }

  // Shader links run in the background (shaderWarmup.ts). The room is not drawn
  // until its programs are linked, a new avatar stays hidden until its own
  // are, and nothing ever blocks the page waiting for the GPU.
  const programGate = new ProgramGate(renderer)
  // Whatever the warm-ups missed waits undrawn for its link instead of freezing the page.
  /** The room's own compiles, started a few per frame while the first picture is held. */
  const compileQueue = new CompileQueue()
  const linkGuard = deferLinks ? new LinkGuard(renderer, scene, camera) : null
  /** performance.now() deadline while drawing is held for links; 0 = drawing. */
  let holdLinksUntil = 0
  /** Textures to hand to the GPU, a few per frame, while drawing is held (null: not collected for this hold yet). */
  let warmUploads: THREE.Texture[] | null = null
  /** The same, taken while bakes are still running: only the painted ones go up then. */
  let earlyUploads: THREE.Texture[] | null = null
  let uploadsMarked = false
  /**
   * Textures of things waiting for their links mid-session (a new avatar's
   * skin, clothes and hair maps): uploaded a little per frame while the links
   * are in flight, so the reveal does not upload them all in one frame.
   */
  const liveUploads: THREE.Texture[] = []
  let liveUploadsSince = 0
  /** The load-time warm-up has finished (its last, blocking part ran). */
  let sceneWarm = false
  const linkWaiters: Array<{ reveal: () => void; deadline: number; wanted: ReadonlySet<object> }> = []
  /** What the starts since the last whenLinked() are still waiting for. */
  let startedLinks = new Set<object>()
  /**
   * The whole room's links, started once its look is on it (the theme swaps maps and materials, and
   * hides the decor it does not use: every link started before that would be for a picture nobody sees).
   */
  let startRoomLinks: (() => void) | null = null
  let linksAsked = false
  const shaders: ShaderLinks = {
    deferred: deferLinks,
    get warm() {
      return sceneWarm
    },
    start(root) {
      // The room's own links have not started yet: they will cover everything that is in the scene.
      if (startRoomLinks) {
        let top: THREE.Object3D = root
        while (top.parent) top = top.parent
        if (top === scene) return
      }
      const since = programGate.newest()
      try {
        if (runtime.postFx) runtime.postFx.startCompile(root)
        else startCompile(renderer, root, camera, scene, null)
        linkGuard?.startShadowCompile(root)
        for (const program of programGate.unfinishedFor(root, since)) startedLinks.add(program)
        if (sceneWarm) {
          const textures = new Set<THREE.Texture>()
          collectTextures(root, textures)
          // (What the GPU has already, a second player with the same clothes, costs nothing.)
          for (const texture of textures) {
            if ((renderer.properties.get(texture) as { __version?: number }).__version === texture.version) textures.delete(texture)
          }
          if (liveUploads.length === 0) liveUploadsSince = performance.now()
          liveUploads.push(...textures)
        }
      } catch (error) {
        console.warn('Shader warm-up failed; it will compile on first draw.', error)
      }
    },
    whenLinked(reveal, maxWaitMs = AVATAR_LINK_WAIT_MS) {
      const now = performance.now()
      const wanted = startedLinks
      startedLinks = new Set()
      // Nothing new had to be linked (the same avatar model, a second seat):
      // hand over right away, so there is not even one frame of stand-in.
      if (holdLinksUntil === 0 && linkWaiters.length === 0 && liveUploads.length === 0 && programGate.allFinished(wanted)) {
        reveal()
        return
      }
      // (Only for its own links: something big started for somebody else does not hold this one up.)
      linkWaiters.push({ reveal, deadline: now + maxWaitMs, wanted })
    },
    hold(maxWaitMs = THEME_LINK_WAIT_MS) {
      if (!deferLinks) return
      holdLinksUntil = Math.max(holdLinksUntil, performance.now() + maxWaitMs)
      warmUploads = null
      earlyUploads = null
    },
  }
  if (companion) {
    setCompanionBodyLinker(companion, (root, attach) => {
      if (!deferLinks) {
        attach()
        return
      }
      shaders.start(root)
      shaders.whenLinked(() => {
        primeSkinnedBounds(root)
        attach()
      })
    })
  }
  if (companion) {
    followCompanionLook(companion, {
      read: readLadyLuckLook,
      subscribe: subscribeLadyLuckLook,
      failed: () => setLadyLuckLook('new'),
      // One picture a frame: changing looks never holds the table up.
      prepare: (textures, ready) => {
        const pending = [...textures]
        const step = () => {
          if (runtime.disposed) return
          if (uploadTextures(renderer, pending, 0) > 0) window.requestAnimationFrame(step)
          else ready()
        }
        window.requestAnimationFrame(step)
      },
    })
  }
  /**
   * Idle-time preload of Lady Luck's body, once the room's own warm-up is done
   * and hands are being dealt. 0 = not yet, -1 = never (her summon fetches it).
   */
  let companionPreload = 0
  const preloadCompanionBody = () => {
    if (!companion || companionPreload) return
    // She only shows up on a 2-hand win streak (lib/poker/ladyLuck.ts), so somebody alone in a room
    // does not fetch her. With company she loads before the first deal when there is time (her
    // textures cost the page 50-80 ms each), after the players' own bodies are in.
    if (viewRef.current.phase === 'waiting' && viewRef.current.players.length < 2) return
    if (linkWaiters.length > 0) return
    for (const seat of runtime.seats.values()) if (!seat.isHero && seat.avatarLoadStatus === 'loading') return
    // (About 2.8 MB.) Not on a data saver, a slow link or a low-memory phone: there her first
    // summon fetches it (she waits off screen for it, see BODY_WAIT_SECONDS in companion3D.ts).
    // Potato devices (deviceTier.ts) keep her 2.8 MB body and its upload for her first summon too.
    if (isConstrainedDevice() || deviceTier >= 3) {
      companionPreload = -1
      return
    }
    const start = () => {
      if (companion && !runtime.disposed) requestCompanionBody(companion)
    }
    companionPreload = typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(start, { timeout: 8000 })
      : window.setTimeout(start, 3000)
  }
  /**
   * Things that only exist once somebody uses them (a beer, a shot glass): one of each is built
   * in idle time and its shaders linked, so the first one of the night is not late. Never drawn;
   * kept because three drops a program with its last material.
   */
  let warmProps: { dispose: () => void } | null = null
  const linkRarePropsWhenIdle = () => {
    if (!deferLinks || warmProps) return
    const drinks: ReturnType<typeof createDrinkProp>[] = []
    const plain = [THREE.FrontSide, THREE.DoubleSide].map(side => new THREE.Mesh(getChipGeometry(), new THREE.MeshStandardMaterial({ transparent: true, side })))
    warmProps = {
      dispose: () => {
        drinks.forEach(disposeDrinkProp)
        plain.forEach(mesh => (mesh.material as THREE.Material).dispose())
      },
    }
    // (The frame loop starts the queue's links a few milliseconds at a time.)
    const link = (root: THREE.Object3D) => {
      if (runtime.postFx) runtime.postFx.startCompile(root, compileQueue)
      else startCompile(renderer, root, camera, scene, null, compileQueue)
    }
    // One small piece per idle moment.
    const steps: Array<() => void> = [
      ...lateRoots.map(root => () => {
        delete root.userData.linkLater
        link(root)
      }),
      ...(['beer', 'water'] as const).flatMap(kind => [false, true].map(firstPerson => () => {
        const drink = createDrinkProp(kind, { firstPerson })
        drinks.push(drink)
        link(drink.group)
      })),
      () => plain.forEach(link),
      () => {
        const target = runtime.postFx?.composer.readBuffer
        if (!target) return
        for (const material of funFx.passMaterials) {
          const quad = (new FullScreenQuad(material) as unknown as { _mesh: THREE.Mesh })._mesh
          startCompile(renderer, quad, camera, quad as unknown as THREE.Scene, target, compileQueue)
        }
      },
    ]
    const patienceEnds = performance.now() + RARE_LINK_PATIENCE_MS
    const next = () => {
      if (runtime.disposed) return
      // The people sitting down come first: theirs are the links somebody is waiting for.
      let busy = linkWaiters.length > 0
      for (const seat of runtime.seats.values()) if (!seat.isHero && seat.avatarLoadStatus === 'loading') busy = true
      if (busy && performance.now() < patienceEnds) {
        window.setTimeout(next, 250)
        return
      }
      steps.shift()?.()
      if (steps.length > 0) whenIdle()
    }
    const whenIdle = () => {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(next, { timeout: 1000 })
      else window.setTimeout(next, 100)
    }
    whenIdle()
  }
  firstPersonHands.linkBeforeSwap = (probe, swap) => {
    if (!deferLinks) {
      swap()
      return
    }
    shaders.start(probe)
    shaders.whenLinked(swap)
  }

  const runtime = {
    renderer,
    scene,
    camera,
    cameraLookAt,
    shaders,
    seats: new Map<string, SeatRuntime>(),
    wagers: new Map<string, WagerRuntime>(),
    pot,
    board,
    rit: createRunItTwice3D(scene),
    moment: createMomentRuntime(),
    lights,
    postFx,
    staticBackdrop: new StaticBackdrop(renderer, scene, camera, () => neonMaterials),
    // Weak devices (few cores, little memory, an old GPU, ChromeOS) start on a low tier (deviceTier.ts).
    frameBudget,
    bakedRoom: null as BakedRoom | null,
    neonMaterials,
    overlayElements: new Map<string, HTMLElement>(),
    companion,
    firstPersonDrink,
    firstPersonHands,
    pranks,
    effects,
    boardRevealAt: Number.NEGATIVE_INFINITY,
    lastActivityAt: Number.NEGATIVE_INFINITY,
    activityKey: '',
    dealer: null as DealerRuntime | null,
    anyWinner: false,
    chipInstancer: createChipInstancer(scene),
    chairInstancer: createChairInstancer(scene),
    cardBatch: createCardBatch(scene),
    stackSparkles: new StackSparkles(scene),
    smoke: createSmokeTable(),
    firstPersonSmoke: null as FirstPersonSmoke | null,
    debugCamera: null as SceneRuntime['debugCamera'],
    feltMaterial,
    startTime: performance.now(),
    animationFrame: 0,
    lastFrameAt: performance.now(),
    resizeObserver: null as unknown as ResizeObserver,
    disposed: false as boolean,
    suspended: document.hidden,
    reducedMotion: motionPreference.matches,
    chill: false as boolean,
    theme: null as ThemeState | null,
    themePending: false as boolean,
    retheme: undefined as ((apply: () => void) => void) | undefined,
    pause: () => {},
    resume: () => {},
    dispose: () => {},
    onBroken: undefined as (() => void) | undefined,
    syncedPhase: null as ThreeTableViewModel['phase'] | null,
    closingCall: null as { playerId: string; key: string } | null,
    deck: createTableDeck(),
    leaving: [] as SeatRuntime[],
    puck: { owner: '', from: null, at: new THREE.Vector3(), startedAt: 0 },
  } satisfies SceneRuntime
  // Swapped in once the live room is built and its programs are linked (bakedRoom.ts).
  if (bakedRoomOn) runtime.bakedRoom = createBakedRoom(scene, shaders)
  // Board cards launch from the dealer's hand (the deck point when nobody deals by hand).
  board.launch = (slotIndex, out) => {
    const deal = runtime.dealer
    const dealerSeat = deal ? runtime.seats.get(deal.seatId) : undefined
    return Boolean(deal && dealerSeat && getDealerReleaseWorld(deal, dealerSeat, findBoardCardIndex(deal, slotIndex), out))
  }
  // Burn cards leave the same hand, on the burn strokes of the same gesture.
  board.launchBurn = (scheduleIndex, out) => {
    const deal = runtime.dealer
    const dealerSeat = deal ? runtime.seats.get(deal.seatId) : undefined
    return Boolean(deal && dealerSeat && getDealerReleaseWorld(deal, dealerSeat, findBurnCardIndex(deal, scheduleIndex), out))
  }

  // Blackout bonks, hangovers and the pill trip (see funFx.ts).
  scene.add(runtime.smoke.group)
  // The basement dog on its bed by the right wall (roomDog.ts).
  // Its GLB links in the background like a new avatar; it shows once linked.
  const roomDog = createRoomDog({
    link: (root, reveal) => {
      if (!shaders.deferred) return reveal()
      shaders.start(root)
      shaders.whenLinked(() => {
        primeSkinnedBounds(root)
        reveal()
      })
    },
  })
  scene.add(roomDog.group)
  exposeRoomDogDev(roomDog, () => (performance.now() - runtime.startTime) / 1000)
  // Room life (roomLife.ts): the table's big beats reach the dog, the bulb, the neon, the TV and the edges.
  const roomLife = new RoomLife({ dog: roomDog, wash: lights.wash, vignette: postFx?.vignetteStrength ?? null, simple: bakedRoomOn || deviceTier >= 2 })
  exposeRoomLifeDev(roomLife, () => (performance.now() - runtime.startTime) / 1000)
  if (SMOKE_ENABLED) runtime.firstPersonSmoke = createFirstPersonSmoke(runtime.smoke, firstPersonHands)
  const funFx = new FunFx({
    scene,
    camera,
    postFx,
    feltMaterial,
    lights: [lights.key, lights.fill, lights.rimLeft, lights.rimRight, lights.bounce, lights.front],
    chipMaterials: runtime.chipInstancer.meshes.flatMap(mesh => (Array.isArray(mesh.material) ? mesh.material : [mesh.material])),
    companionGroup: companion?.group ?? null,
  })
  runtime.retheme = apply => funFx.retheme(apply)
  let lastTripFx = ''
  /** Theme whose render profile (env map, exposure, grade) is live; see applyRenderProfile. */
  let profileTheme: string | null = null

  let viewportWidth = 1
  let viewportHeight = 1
  let lastViewport: { width: number; height: number } | null = null
  /** The lens for the current aspect (what a broken camera is reset to). */
  let baseFov: number = DESKTOP_CAMERA_FRAMING.fov
  /** Adaptive render quality from the frame budget (see AdaptiveFrameBudget; it starts on the rung that held last visit). */
  let quality: RenderQuality = runtime.frameBudget.level
  /** The step inside the tier that is applied right now (qualityLadder.ts; 0.-1 is the full-resolution boost). */
  let fineQuality = runtime.frameBudget.fine
  /** What the frame budget has asked for; applied by resize() once the table is still. */
  let wantedQuality: RenderQuality = quality
  let wantedFine = fineQuality
  chipTricksEnabled = quality < 2
  const qualityGate = new QualityChangeGate()
  let shadowSeconds = 1 / 30
  /** What the last drawn frame cost the main thread (ms), for the frame budget. */
  let lastFrameCpu: number | undefined
  let shownStats = ''
  const resize = () => {
    // A host that collapses to 0x0 for a moment (hidden, mid-layout) keeps the
    // last real size: a 1x1 canvas and a NaN-prone aspect read as a black table.
    const viewport = getSafeViewportSize(host.clientWidth, host.clientHeight, lastViewport)
      ?? getSafeViewportSize(window.innerWidth, window.innerHeight, null)
      ?? { width: 1280, height: 720 }
    lastViewport = viewport
    const { width, height } = viewport
    viewportWidth = width
    viewportHeight = height
    const view = readQualityView(width, height)
    runtime.frameBudget.setView(view)
    const rung = QUALITY_LADDER[findRung(quality, fineQuality)]!
    shadowSeconds = 1 / rung.shadowHz
    const pixelRatio = rungPixelRatio(rung, view)
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    runtime.staticBackdrop.invalidate()
    // Top tier: 4x MSAA on the composer (crisp card, chip and rail edges);
    // lower tiers keep single-sample targets and the cheap FXAA pass.
    runtime.postFx?.setMultisample(rung.msaa)
    runtime.postFx?.setAmbientOcclusionDetail(rung.ao)
    runtime.postFx?.setSize(width, height, pixelRatio)
    runtime.postFx?.setReducedBloom(quality >= 1)
    // Lowest tier: scene pass + output pass only (same programs as every other tier).
    runtime.postFx?.setEffectsEnabled(quality < 2)
    // Contact-shadow AO and the 2048 key shadow are top-tier only.
    runtime.postFx?.setAmbientOcclusion(quality === 0)
    applyLowTierPolish(runtime.postFx, quality)
    if (setKeyShadowQuality(lights.key, quality)) renderer.shadowMap.needsUpdate = true
    setThemeQuality(runtime, quality)
    // Tier 2 and 3 stop drawing far detail (layer only, no material change: see drawBudget).
    applyFarDetail(camera, quality)
    host.dataset.postFx = !runtime.postFx || quality >= 2 ? 'off' : quality === 1 ? 'reduced' : 'on'
    host.dataset.qualityStep = `${rung.level}.${rung.fine}`
    // The frames in flight were drawn at the old size.
    gpuTimer.drop()
    runtime.frameBudget.settle((performance.now() - runtime.startTime) / 1000, 0.5)
    camera.aspect = width / height
    // Narrow windows widen the lens so the far seats stay in view.
    camera.fov = camera.aspect < 1.28
      ? 66
      : camera.aspect < 1.5
        ? 61
        : camera.aspect > 2.15
          ? 50
          : DESKTOP_CAMERA_FRAMING.fov
    baseFov = camera.fov
    camera.updateProjectionMatrix()
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(host)
  // Which seat plate is under the pointer, tracked by events so the frame loop
  // never has to ask the style engine (matches(':hover')) mid-frame.
  const handlePointerOver = (event: PointerEvent) => {
    hoveredOverlayElement = (event.target as Element | null)?.closest<HTMLElement>('[data-seat-player]') ?? null
  }
  const handlePointerLeave = () => {
    hoveredOverlayElement = null
  }
  host.addEventListener('pointerover', handlePointerOver)
  host.addEventListener('pointerleave', handlePointerLeave)
  runtime.resizeObserver = resizeObserver
  resize()

  let lastTime = (performance.now() - runtime.startTime) / 1000
  let lastShadowAt = Number.NEGATIVE_INFINITY
  /** 30 fps cap bookkeeping (see animate): when the last frame was drawn. */
  let lastDrawnAt = Number.NEGATIVE_INFINITY
  /** Potato tier: which half of the idle seats poses this frame (see the seat loop). */
  let lazySeatTick = 0
  let renderedFrames = 0
  const targetCamera = new THREE.Vector3()
  const targetLook = new THREE.Vector3()
  const actingFocus = new THREE.Vector3()
  const accentTarget = new THREE.Vector3()
  let heroHeadTilt = 0
  const handheld = { pitch: 0, yaw: 0, roll: 0 }
  const director = new CameraDirector()
  const directorInput = { delta: 0, enabled: false, heroTurn: false, heroPeeking: false, allIn: false, showdown: false, bigWin: false }
  const focusForward = new THREE.Vector3()
  const focusProbe = new THREE.Vector3()
  const airFrame = { time: 0, visible: false, quality: 0, reducedMotion: false, swayX: 0, swayZ: 0, pointScale: 1, boost: 0 }
  const bulbSway = new BulbSway()
  let bulbRig: BulbRig | null = null
  let bulbRigRoot: THREE.Object3D | null = null
  let lightConeReplaced = false
  let frameErrorReported = false
  let cameraResetReported = false
  const animate = () => {
    if (runtime.disposed || runtime.suspended) return
    runtime.animationFrame = window.requestAnimationFrame(animate)
    const tickAt = performance.now()
    runtime.lastFrameAt = tickAt
    if (runtime.bakedRoom) {
      runtime.bakedRoom.update(tickAt)
      host.dataset.bakedRoom = runtime.bakedRoom.state === 'live' ? 'on' : runtime.bakedRoom.state === 'off' ? 'failed' : 'loading'
    }
    if (!linksReady(runtime.lastFrameAt)) return
    // 30 fps cap (a machine that cannot hold about 45 on the last rung): an even
    // 33 ms beat instead of a ragged 35.
    if (runtime.frameBudget.capFps && !lowEndOff && tickAt - lastDrawnAt < FPS_CAP_INTERVAL_MS) return
    lastDrawnAt = tickAt
    try {
      renderFrame()
      lastFrameCpu = performance.now() - tickAt
    } catch (error) {
      // One bad update (a half-synced seat, a missing bone) must never leave the
      // canvas frozen or black: report it once and still draw the scene.
      if (!frameErrorReported) {
        frameErrorReported = true
        console.error('3D frame update failed; rendering without it.', error)
      }
      try {
        // The update may have died halfway through moving the camera.
        ensureSafeCamera(camera, cameraLookAt, { position: baseCameraPosition, lookAt: baseCameraLookAt, fov: baseFov })
        // Through the composer when there is one: its shader variants are the
        // linked ones (a direct draw would link every lit program on the spot).
        if (runtime.postFx) runtime.postFx.composer.render()
        else renderer.render(scene, camera)
        // The canvas stays transparent until the scene is ready: never let a
        // failing update keep it hidden (a black table).
        renderedFrames += 1
        if (renderedFrames >= 4 && host.dataset.sceneReady !== 'true') host.dataset.sceneReady = 'true'
      } catch {
        // The context itself is gone; the context-loss handler rebuilds the scene.
      }
    }
  }
  /**
   * False while drawing is held for shader links (load, a theme switch): the
   * frame is skipped, the page stays live. Also hands over, one per frame,
   * whatever was waiting for its own links (a new avatar, the hero's arms).
   */
  const linksReady = (now: number) => {
    if (startRoomLinks) {
      // (The very first call comes from the scene build itself, before the page could ask for a theme.)
      const looksReady = !runtime.themePending && linksAsked
      linksAsked = true
      if (!looksReady) {
        compileQueue.run(COMPILE_BUDGET_MS)
        return false
      }
      const start = startRoomLinks
      startRoomLinks = null
      start()
    }
    if (runtime.themePending) return false
    const roomEnvironmentIn = environment.poll(now)
    const environmentsIn = jewelryEnv.poll(now) && roomEnvironmentIn
    if (holdLinksUntil > 0 && now < holdLinksUntil) {
      // Three things overlap during a hold: the driver links shaders in the
      // background, the queued texture bakes paint (one per task), and, once
      // they are in, the textures go up to the GPU a few milliseconds a frame.
      const linking = compileQueue.length > 0 ? compileQueue.run(COMPILE_BUDGET_MS) || 1 : programGate.poll(now)
      if (pendingTexturePaints() > 0) {
        // Meanwhile the textures that are already painted go up (never a blank canvas).
        if (earlyUploads === null) {
          const textures = new Set<THREE.Texture>()
          collectTextures(scene, textures)
          earlyUploads = [...textures]
        }
        if (gpuCaughtUp(renderer)) uploadTextures(renderer, earlyUploads, WARM_UPLOAD_BUDGET_MS, true)
        return false
      }
      earlyUploads = null
      if (warmUploads === null) {
        if (!sceneWarm) markLoad('paints-done')
        const textures = new Set<THREE.Texture>()
        collectTextures(scene, textures)
        warmUploads = [...textures]
      }
      // (A big upload waits for whatever the GPU process has been given before it, page and all: while
      // that is a hundred shaders, ask a fence instead and look again next frame.)
      const uploading = gpuCaughtUp(renderer) ? uploadTextures(renderer, warmUploads, WARM_UPLOAD_BUDGET_MS) : warmUploads.length || 1
      if (uploading === 0 && !sceneWarm && !uploadsMarked) {
        uploadsMarked = true
        markLoad('uploads-done')
      }
      if (linking > 0 || uploading > 0 || !environmentsIn) return false
    }
    if (holdLinksUntil > 0) {
      environment.poll(now, true)
      jewelryEnv.poll(now, true)
      holdLinksUntil = 0
      warmUploads = null
      earlyUploads = null
      if (!sceneWarm) {
        sceneWarm = true
        markLoad('links-done')
        preloadCompanionBody()
        linkRarePropsWhenIdle()
        try {
          finishScenePrecompile(runtime.postFx)
        } catch (error) {
          console.warn('Post effect warm-up failed; it compiles on first draw.', error)
        }
        markLoad('links-ready')
      }
      // The wait is not a slow frame: restart the clocks.
      lastTime = (performance.now() - runtime.startTime) / 1000
      runtime.frameBudget.settle(lastTime, 2.5)
    }
    // A bake queued outside a hold (or one that outlived its hold) must still
    // be on its canvas before the frame that samples it.
    if (pendingTexturePaints() > 0) flushTexturePaints()
    if (linkWaiters.length > 0) {
      // People still sitting down (links, uploads): not what this machine runs at.
      const at = (now - runtime.startTime) / 1000
      if (at < 45) runtime.frameBudget.settle(at, 1.2)
      // A big texture takes 30-80 ms to hand over however small the budget: not while a card or a
      // chip is moving, unless the wait gets long.
      const calm = liveUploads.length === 0 || now - liveUploadsSince > LIVE_UPLOAD_PATIENCE_MS || !isTableBusy(runtime, (now - runtime.startTime) / 1000)
      const uploading = calm ? uploadTextures(renderer, liveUploads, LIVE_UPLOAD_BUDGET_MS) : liveUploads.length
      programGate.poll(now)
      // One per frame: each first draw still uploads that object's geometry. A long queue (a table
      // filling up; seats set up again leave empty turns in it) goes faster, or a slow machine
      // would look at stand-ins for many seconds after everything is in.
      let turns = linkWaiters.length > 8 ? 4 : 1
      for (let index = 0; index < linkWaiters.length; index += 1) {
        const waiter = linkWaiters[index]!
        if ((uploading > 0 || !programGate.allFinished(waiter.wanted)) && now < waiter.deadline) continue
        linkWaiters.splice(index, 1)
        try {
          waiter.reveal()
        } catch (error) {
          console.warn('A deferred 3D swap failed.', error)
        }
        turns -= 1
        if (turns <= 0) break
        index -= 1
      }
      // Nobody is waiting any more: whatever was not uploaded goes up on first draw
      // (and a texture disposed in the meantime must not be uploaded again).
      if (linkWaiters.length === 0) liveUploads.length = 0
    } else if (compileQueue.length > 0) {
      compileQueue.run(LIVE_COMPILE_BUDGET_MS)
    } else {
      // Rarely seen things finish their first-use work here, not on the frame that shows them.
      programGate.poll(now, LIVE_COMPILE_BUDGET_MS)
    }
    return true
  }
  const renderFrame = () => {
    const time = (performance.now() - runtime.startTime) / 1000
    /** The real time since the last frame: what the frame budget measures (delta is clamped for the animation). */
    const frameSeconds = time - lastTime
    const delta = Math.min(0.05, Math.max(0.001, frameSeconds))
    lastTime = time
    const reducedMotion = runtime.reducedMotion

    // Shadow casters move slowly (idle avatars, chips): a fixed 30Hz refresh keeps them smooth
    // for far fewer passes, down to 6Hz on the last rung (qualityLadder.ts; its own soft blur hides the steps).
    if (time - lastShadowAt >= (lowEndOff ? (quality === 0 ? 1 / 30 : 1 / 20) : shadowSeconds) - 0.002) {
      renderer.shadowMap.needsUpdate = true
      lastShadowAt = time
    }
    // Automatic quality. The budget decides; the change itself waits until nothing on the table is
    // moving (a deal, a flip, chips in flight, the hero's own hands), so it is never seen mid-animation.
    // While a change is waiting the budget is not fed: it would be judging the old picture.
    if (!qualityGate.pending) {
      const nextQuality = runtime.frameBudget.push(frameSeconds, time, { cpuMs: lastFrameCpu, gpu: gpuTimer.take() })
      if (nextQuality !== null) wantedQuality = nextQuality
      wantedFine = runtime.frameBudget.fine
      if (wantedQuality !== quality || wantedFine !== fineQuality) qualityGate.request(time)
      if (shownStats !== runtime.frameBudget.stats) {
        shownStats = runtime.frameBudget.stats
        host.dataset.qualityStats = shownStats
      }
      if (runtime.frameBudget.hopeless) offerFlatTable('slow')
    }
    // A step inside a tier only changes the resolution a little, so it waits a moment at most; a whole
    // tier swaps shadows and passes and waits much longer for a still table. A machine that is
    // stuttering right now waits for neither.
    const wait = wantedQuality !== quality ? (runtime.frameBudget.urgent ? 3 : 12) : (runtime.frameBudget.urgent ? 0.8 : 6)
    if (qualityGate.release(time, isTableBusy(runtime, time), wait)) {
      quality = wantedQuality
      chipTricksEnabled = quality < 2
      fineQuality = wantedFine
      // Applied: the next change waits for a still table again.
      runtime.frameBudget.urgent = false
      resize()
    }

    // Living light (basement): the bare bulb swings a few millimetres on its
    // cord; the prop and its haze follow every frame, the key light (and so its
    // shadow) only on shadow-refresh frames, keeping the 30/20Hz budget.
    const basementRoom = runtime.theme?.applied === 'basement' && !runtime.chill
    const themeRoot = runtime.theme?.build?.group ?? null
    if (themeRoot !== bulbRigRoot) {
      bulbRigRoot = themeRoot
      bulbRig = findBulbRig(themeRoot)
      if (themeRoot) {
        themeRoot.userData.staticBackdrop = true
        markBackdrop(themeRoot)
      }
      // The swinging bulb stays live.
      if (bulbRig) for (const part of bulbRig.parts) part.userData.staticBackdrop = false
      runtime.staticBackdrop.invalidate()
      if (bulbRig) setBasementAirAnchor(basementAir, bulbRig.bulb, bulbRig.pivot)
    }
    bulbSway.update(time, delta, reducedMotion || !basementRoom)
    if (bulbRig) applyBulbSway(bulbRig, bulbSway.x, bulbSway.z)
    if (renderer.shadowMap.needsUpdate) applyKeySway(lights, bulbSway.x * KEY_SWAY_FOLLOW, bulbSway.z * KEY_SWAY_FOLLOW)
    roomLife.update(time, delta, reducedMotion, basementRoom, quality, viewRef.current, themeRoot)

    const actingSeat = viewRef.current.actingVisualSeat
    funFx.reducedMotion = reducedMotion
    funFx.update(viewRef.current, runtime.seats, time)
    setFaceViewer(runtime.camera)
    const { heat, sourceId } = getTableHeat(runtime, time)
    if (runtime.dealer && time - runtime.dealer.schedule.startedAt > runtime.dealer.schedule.duration + 0.5) runtime.dealer = null
    updateTableSocialFrame(tableSocialFrame, runtime.seats.values(), runtime.camera, time)
    updateReactionFrame(runtime.seats.values(), basementRoom)
    for (const seat of runtime.seats.values()) {
      if (seat.heroWon) seat.winner = runtime.pot.paidKey !== '' || runtime.pot.payoutKey !== '' && time >= runtime.pot.payoutStartedAt
    }
    let winnerSeat: SeatRuntime | null = null
    setAvatarCalmMode(runtime.chill)
    setAvatarLookCalm(runtime.chill)
    // Potato tier: idle opponents (nobody acting, dealing, drinking, pranked or
    // in a cue) pose every other drawn frame, half of them on each, and their
    // skeletons skip the bone upload on the frame they rest (lazySeatTick).
    const lazySeats = quality >= 3 && !lowEndOff && !reducedMotion
    // Secondary motion (chains, stacks, cards) runs on tiers 0 and 1 only (secondarySpring.ts).
    setSecondaryMotionTier(quality)
    secondaryStats.frames += 1
    // (A frame that threw after resting some skeletons never woke them.)
    wakeRestingSkeletons()
    lazySeatTick ^= 1
    slapCue = getCompanionSlap(runtime.companion)
    let seatIndex = 0
    for (const seat of runtime.seats.values()) {
      seatIndex += 1
      if (!stepSeatMove(seat, time)) continue
      stepSeatShift(seat, time)
      const prank = reducedMotion ? null : getSeatPrankInput(runtime.pranks, seat, time, runtime.seats)
      if (lazySeats && ((seatIndex + lazySeatTick) & 1) === 1 && isSeatIdle(seat, prank, runtime.dealer, time)) {
        seat.lazyDelta = (seat.lazyDelta ?? 0) + delta
        restSeatSkeletons(seat)
        continue
      }
      const seatDelta = seat.lazyDelta ? Math.min(0.1, delta + seat.lazyDelta) : delta
      seat.lazyDelta = 0
      animateSeat(
        seat, time, seatDelta, actingSeat, reducedMotion, seat.playerId === sourceId ? 0 : heat, runtime.seats,
        time - runtime.boardRevealAt, runtime.anyWinner,
        prank,
        runtime.dealer, tableSocialFrame, SMOKE_ENABLED ? runtime.smoke : null
      )
      if (seat.winner && seat.root.visible && !winnerSeat) winnerSeat = seat
    }
    for (let index = runtime.leaving.length - 1; index >= 0; index -= 1) {
      const seat = runtime.leaving[index]!
      if (reducedMotion || !seat.move || time - seat.move.startedAt >= getSeatMoveSeconds(seat.move.start, seat.move.leaving)) {
        runtime.leaving.splice(index, 1)
        retireSeat(runtime, seat)
        continue
      }
      animateSeat(seat, time, delta, null, false, 0, runtime.seats, time - runtime.boardRevealAt, false, null, null, tableSocialFrame, null)
    }
    updateSmokeTable(runtime.smoke, delta, reducedMotion)
    funFx.afterSeats(viewRef.current, runtime.seats, time, delta)
    animateWagers(runtime, time, reducedMotion)
    animatePot(runtime, time, reducedMotion, host)
    animatePersonalStacks(runtime, time, delta, reducedMotion)
    // (After the stacks, which own their chips' places: a trick lays its chips over them.)
    animateChipTricks(runtime, time, delta)
    syncBoardShimmer(runtime.moment, runtime.board, time, reducedMotion)
    animateBoardRuntime(runtime.board, time, reducedMotion)
    animateEffects(runtime, time, delta, reducedMotion)
    // Basement air replaces the lounge cone and the theme's own cone and dust
    // (the lounge cone is parked on an unrendered layer, so chill's own
    // visibility switch on it is left alone).
    const airOn = basementRoom && quality < 2
    airFrame.time = time
    airFrame.visible = airOn
    airFrame.quality = quality
    airFrame.reducedMotion = reducedMotion
    airFrame.swayX = bulbSway.x
    airFrame.swayZ = bulbSway.z
    airFrame.pointScale = renderer.getPixelRatio() * viewportHeight / 1080
    airFrame.boost = roomLife.airBoost
    updateBasementAir(basementAir, airFrame)
    if (bulbRig) setThemeAirReplaced(bulbRig, airOn && quality === 0)
    if (airOn !== lightConeReplaced) {
      lightConeReplaced = airOn
      runtime.effects.cone.mesh.traverse(object => { object.layers.set(airOn ? 31 : 0) })
    }

    // Stage lighting reacts to the table: an ember swell on all-ins, a gold
    // pool over the winner, and a slow neon flicker in the background.
    const allInImpact = getAllInCameraImpact(runtime.seats.values(), time, reducedMotion)
    const accent = runtime.lights.accent
    if (winnerSeat) {
      // Pool of gold over and slightly behind the winner (pushed away from the
      // board) so it rims the player instead of flooding the felt and cards.
      winnerSeat.root.getWorldPosition(accentTarget)
      accentTarget.x *= 1.18
      accentTarget.z *= 1.18
      accentTarget.y += 2.9
      accent.color.set('#ffcf73')
    } else {
      accentTarget.set(0, 4.6, -0.4)
      accent.color.set('#ff7a3d')
    }
    accent.position.lerp(accentTarget, 1 - Math.exp(-delta * 4))
    const accentGoal = winnerSeat ? 8 : allInImpact.strength * 5
    accent.intensity += (accentGoal - accent.intensity) * (1 - Math.exp(-delta * 5))
    // The sign hums, one letter flickers now and then (roomLife.ts); the sconce shades flicker like flames (roomLifeMotion.ts).
    roomLife.applyNeon(runtime.neonMaterials, time, reducedMotion, basementRoom)
    animateSconceFlames(scene, time, reducedMotion)
    roomDog.group.visible = basementRoom
    // (Potato tier: the dog's pose runs on its own clock, so every other frame is enough.)
    if (basementRoom && (!lazySeats || lazySeatTick === 0)) updateRoomDog(roomDog, time, reducedMotion, roomLife.dogInput)
    roomTv.group.visible = basementRoom
    if (basementRoom) roomTv.update(time, roomLife.tvGlow)
    leaderboardBoard.setActive(basementRoom)
    leaderboardBoard.settle(() => !isTableBusy(runtime, time))

    // A living camera: a slow breathing drift, a subtle lean toward whoever is
    // acting, a punch-in on all-ins, and a push toward the showdown winner.
    // Nameplates are re-projected every frame, so they stay attached.
    targetCamera.copy(baseCameraPosition)
    targetLook.copy(baseCameraLookAt)
    if (viewRef.current.players.some(player => player.visualSeat === 0 && !player.isHero)) {
      // Full-table spectator: stand up behind the near player instead of sitting in their head,
      // high enough to look over them onto the board (their plate docks at the bottom).
      targetCamera.y += 2.2
      targetCamera.z += 1.5
      targetLook.y -= 0.55
      targetLook.z -= 0.25
    }
    if (!reducedMotion) {
      // Seated breathing: barely there (kept tiny to avoid motion sickness).
      targetCamera.x += Math.sin(time * 0.13) * 0.01
      targetCamera.y += Math.sin(time * 0.09 + 1.2) * 0.005
      targetLook.x += Math.sin(time * 0.11 + 0.4) * 0.008
    }
    if (actingSeat !== null && actingSeat !== 0 && !winnerSeat) {
      // Glance toward whoever is acting, like turning your head at the table.
      const actingPosition = TABLE_SEAT_POSITIONS[toVisualSeat(actingSeat)]
      actingFocus.set(actingPosition[0] * 0.85, 1.05, actingPosition[2] * 0.85)
      // A small glance only: big look-arounds caused motion sickness.
      targetLook.lerp(actingFocus, CAMERA_DIRECTION.glance)
      targetCamera.x += actingPosition[0] * 0.008
    }
    // A glance down at the hero's own cards while they peek or decide (cameraFraming
    // CameraDirector). No push-ins on the big beats: the camera stays where the player sits.
    const directorView = viewRef.current
    const heroPlayer = directorView.hero
    directorInput.delta = delta
    directorInput.enabled = !reducedMotion && !runtime.chill && !runtime.debugCamera
    directorInput.heroTurn = directorView.isHeroTurn
    directorInput.heroPeeking = Boolean(heroPlayer?.isPeeking)
    director.update(directorInput)
    targetLook.y -= easeWeight(director.lookDown / CAMERA_DIRECTION.peekLookDown) * CAMERA_DIRECTION.peekLookDown
    // Neighbours sit almost beside the camera, so an unclamped glance swings
    // the board out of frame; keep the felt centre in view.
    targetLook.x = THREE.MathUtils.clamp(targetLook.x, -CAMERA_DIRECTION.lookClampX, CAMERA_DIRECTION.lookClampX)
    const smoothing = reducedMotion ? 1 : Math.max(0, 1 - Math.exp(
      -delta * (allInImpact.strength > 0 ? 1.2 : winnerSeat ? 0.9 : 0.9)
    ))
    camera.position.lerp(targetCamera, smoothing)
    cameraLookAt.lerp(targetLook, smoothing)
    if (runtime.debugCamera) {
      camera.position.set(...runtime.debugCamera.position)
      cameraLookAt.set(...runtime.debugCamera.lookAt)
      if (runtime.debugCamera.fov && camera.fov !== runtime.debugCamera.fov) {
        camera.fov = runtime.debugCamera.fov
        camera.updateProjectionMatrix()
      }
    }
    camera.lookAt(cameraLookAt)
    const headTilt = updateHeroDrink(runtime, viewRef.current, time, reducedMotion)
    const heroProfile = viewRef.current.players.find(player => player.isHero)?.avatarProfile
    const kick = updatePranks(runtime.pranks, {
      time,
      delta,
      width: viewportWidth,
      height: viewportHeight,
      reducedMotion,
      seats: runtime.seats,
      heroColors: { skin: heroProfile?.skinColor ?? '#d9a27c', sleeve: heroProfile?.sleeveColor ?? '#2b2f3a' },
      heroActing: viewRef.current.isHeroTurn,
    })
    // Tip the head back with a sip or a shot, eased so a low frame rate never
    // turns it into a one-frame snap of the whole view.
    const tiltGoal = headTilt * 0.13 + kick.headTilt * 0.2
    heroHeadTilt += (tiltGoal - heroHeadTilt) * (reducedMotion ? 1 : 1 - Math.exp(-delta * 9))
    if (!runtime.debugCamera) {
      // Handheld lens: a breathing tilt of ~0.05 degrees (see cameraFraming).
      if (!reducedMotion && !runtime.chill) {
        getHandheldSway(time, handheld)
        camera.rotateX(handheld.pitch)
        camera.rotateY(handheld.yaw)
        camera.rotateZ(handheld.roll)
      }
      if (heroHeadTilt > 0.0005) camera.rotateX(heroHeadTilt)
      // Jolt on a slam or a chip to the face.
      if (kick.pitch || kick.yaw || kick.roll) {
        camera.rotateX(kick.pitch)
        camera.rotateY(kick.yaw)
        camera.rotateZ(kick.roll)
      }
    }
    if (!runtime.debugCamera) funFx.applyCamera(camera, time)
    camera.updateMatrixWorld()
    // A NaN pose (or one far off the seat) draws nothing but black, and lerping
    // toward NaN never comes back: put the camera back on its seat.
    if (ensureSafeCamera(camera, cameraLookAt, {
      position: baseCameraPosition,
      lookAt: baseCameraLookAt,
      fov: baseFov,
      maxDrift: runtime.debugCamera ? Number.POSITIVE_INFINITY : 4,
    })) {
      heroHeadTilt = 0
      funFx.resetCamera()
      if (!cameraResetReported) {
        cameraResetReported = true
        console.warn('3D camera pose was invalid; reset to the seat view.')
      }
    }

    if (sceneWarm && companionPreload === 0) preloadCompanionBody()
    updateLadyLuck(runtime, viewRef.current, host, time, delta, reducedMotion, viewportWidth, viewportHeight)
    const heroSmoke = runtime.firstPersonSmoke
    const heroSmokeInput = { time, delta, reducedMotion, force: false, turn: viewRef.current.players.some(player => player.isHero && player.isActing) }
    if (heroSmoke) {
      if (process.env.NODE_ENV !== 'production') {
        // Dev review: window.__fpSmokeForce = true starts the hero's win smoke now (used once).
        const dev = globalThis as { __fpSmokeForce?: boolean }
        heroSmokeInput.force = Boolean(dev.__fpSmokeForce)
        dev.__fpSmokeForce = false
      }
      stepFirstPersonSmoke(heroSmoke, runtime.firstPersonHands, heroSmokeInput)
    }
    updateHeroHands(runtime, {
      time,
      delta,
      width: viewportWidth,
      height: viewportHeight,
      reducedMotion,
      hero: viewRef.current.players.find(player => player.isHero) ?? null,
      firstPerson: !viewRef.current.players.some(player => player.visualSeat === 0 && !player.isHero),
      turn: viewRef.current.players.some(player => player.isHero && player.isActing),
      cards: viewRef.current.heroCards,
      hand: viewRef.current.handNumber,
      host,
    })
    applyHeroSlap(runtime.firstPersonHands, getCompanionSlap(runtime.companion), camera)
    if (heroSmoke) updateFirstPersonSmoke(heroSmoke, runtime.firstPersonHands, runtime.smoke, heroSmokeInput)
    if (runtime.pranks.firstPersonPunch.root.visible) {
      runtime.firstPersonHands.right.visible = false
      runtime.firstPersonHands.shown.right.y = -1.2
      runtime.firstPersonHands.velocity.right.y = 0
      if (runtime.firstPersonHands.shadows[0]) runtime.firstPersonHands.shadows[0].visible = false
      if (runtime.firstPersonHands.casts[0]) runtime.firstPersonHands.casts[0].visible = false
    }
    animateDealerPuck(runtime, viewRef.current, time, reducedMotion)
    animateTableDeck(runtime, viewRef.current, highlightRef.current, time, delta, reducedMotion)
    projectSeatOverlays(runtime, host, viewportWidth, viewportHeight)
    updateRunItTwice3D(runtime.rit, runtime.board, time, performance.now(), reducedMotion, camera, host, viewportWidth, viewportHeight, viewRef.current.players)
    updateChipInstances(runtime.chipInstancer, scene)
    updateChairInstances(runtime.chairInstancer)
    for (const seat of runtime.seats.values()) {
      if (seat.root.visible && seat.cards.visible) seat.holeCards.forEach(card => cullHiddenCardSide(card, camera.position))
    }
    batchedHoleCards.length = 0
    for (const seat of runtime.seats.values()) {
      if (seat.root.visible && seat.cards.visible) batchedHoleCards.push(...seat.holeCards)
    }
    for (const slot of runtime.board.slots) batchedHoleCards.push(slot.card)
    // The burn pile is face down: its backs, edges and shadows join the batch.
    for (const burn of runtime.board.burns) {
      if (!burn.card.group.visible) continue
      cullHiddenCardSide(burn.card, camera.position)
      batchedHoleCards.push(burn.card)
    }
    updateCardBatch(runtime.cardBatch, batchedHoleCards, scene, runtime.deck.loose)
    runtime.board.slots.forEach(slot => cullHiddenCardSide(slot.card, camera.position))

    // Per-theme environment map, exposure and grade (uniforms and a texture
    // swap only, so a theme switch never recompiles). Every quality tier.
    const themeId = runtime.theme?.applied ?? 'basement'
    if (themeId !== profileTheme) {
      profileTheme = themeId
      applyRenderProfile(themeId, renderer, environment, runtime.postFx, lights)
    }

    // Pill trip: shader pass when post FX runs, a CSS hue fallback otherwise.
    const tripFx = funFx.heroTripLevel > 0 ? (runtime.postFx && quality < 2 ? 'post' : 'css') : 'off'
    if (tripFx !== lastTripFx) {
      lastTripFx = tripFx
      host.dataset.tripFx = tripFx
    }
    // Static backdrop (staticBackdrop.ts; off by default, window.__staticBackdrop = true turns it on): the cached
    // room goes down first, only the live meshes draw. Never at tier 0 (scene MSAA, contact-shadow pass).
    hideChipGroups()
    runtime.staticBackdrop.prepare(quality >= 1 && staticBackdropWanted(quality), runtime.postFx?.composer.readBuffer ?? null)
    gpuTimer.begin()
    try {
    if (runtime.postFx && quality >= 2) {
      // Lowest tier: no effects, but still through the composer (scene pass +
      // output pass), so it draws with the programs every other tier uses.
      funFx.suspendPost()
      runtime.postFx.composer.render(delta)
    } else if (runtime.postFx) {
      // Lens (top tier, not chill): edge aberration/distortion and the streak
      // always; the focus pull only on cinematic beats (an all-in, a showdown
      // reveal, a winner) and never while the hero has to act. It softens only
      // what lies beyond the far seats, so the table and every card stay sharp.
      runtime.postFx.setLensEnabled(quality === 0 && !runtime.chill)
      const view = viewRef.current
      let showdownReveal = false
      if (view.phase === 'between_hands') {
        for (const player of view.players) {
          if (!player.isHero && player.visibleCards.length > 0) {
            showdownReveal = true
            break
          }
        }
      }
      const cinematic = !reducedMotion && !view.isHeroTurn
        && (winnerSeat !== null || allInImpact.strength > 0 || showdownReveal)
      // Focus sits just past the farthest seat from wherever the camera is
      // (seated, standing spectator or a debug camera): nothing at the table blurs.
      camera.getWorldDirection(focusForward)
      let focusFar = 0
      for (const seatPoint of FOCUS_SEAT_POINTS) {
        focusProbe.set(seatPoint[0], seatPoint[1], seatPoint[2]).sub(camera.position)
        focusFar = Math.max(focusFar, focusProbe.dot(focusForward))
      }
      runtime.postFx.setFocusPull(cinematic ? 1 : 0, delta, focusFar + FOCUS_FAR_MARGIN)
      funFx.beforeRender(time, viewportWidth, viewportHeight)
      runtime.postFx.bloom.strength = (0.22 + (winnerSeat ? 0.1 : 0) + allInImpact.strength * 0.1) * (runtime.chill ? CHILL_BLOOM_SCALE : 1) * getThemeBloomScale(runtime)
      runtime.postFx.composer.render(delta)
    } else {
      renderer.render(scene, camera)
    }
    } finally {
      gpuTimer.end()
      showChipGroups()
      runtime.staticBackdrop.finish()
    }
    wakeRestingSkeletons()
    renderedFrames += 1
    if (renderedFrames === 1) markLoad('first-frame')
    if (renderedFrames === 4) host.dataset.sceneReady = 'true'
    // Black-canvas watchdog: the room is never pure black (the walls, the
    // felt, the fog colour), so an all-black frame means the output path broke.
    collectBlackProbe()
    if (renderedFrames === 30 || renderedFrames === 120) checkForBlackFrame()
    else if (renderedFrames > 120 && time - lastBlackCheckAt >= (isWebGL2 ? 3 : 15)) {
      lastBlackCheckAt = time
      checkForBlackFrame()
    }
  }
  // Black-frame probe. On WebGL2 the pixels are copied into a pixel-pack
  // buffer and read back a few frames later once a fence says the GPU is done,
  // so the check never stalls the CPU (a blocking readPixels was a ~150ms hitch
  // under load). WebGL1 falls back to a rare blocking read.
  const BLACK_POINTS: ReadonlyArray<readonly [number, number]> = [[0.5, 0.5], [0.25, 0.3], [0.75, 0.3], [0.25, 0.75], [0.75, 0.75]]
  const blackProbe = new Uint8Array(BLACK_POINTS.length * 4)
  let blackSuspected = false
  let lastBlackCheckAt = 0
  let blackPackBuffer: WebGLBuffer | null = null
  let blackFence: WebGLSync | null = null
  let blackFenceAt = 0
  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && renderer.getContext() instanceof WebGL2RenderingContext
  const probeIsBlack = () => {
    for (let index = 0; index < BLACK_POINTS.length; index += 1) {
      // The grade and FXAA lift true black to ~1-3 per channel; the lit room is far above this.
      if (blackProbe[index * 4]! + blackProbe[index * 4 + 1]! + blackProbe[index * 4 + 2]! > 12) return false
    }
    return true
  }
  /** Finishes a pending async probe when the GPU is done; true once the sample was judged. */
  const collectBlackProbe = () => {
    if (!blackFence) return
    const gl = renderer.getContext() as WebGL2RenderingContext
    if (gl.isContextLost()) {
      blackFence = null
      return
    }
    const status = gl.clientWaitSync(blackFence, 0, 0)
    if (status === gl.TIMEOUT_EXPIRED && performance.now() - blackFenceAt < 2_000) return
    gl.deleteSync(blackFence)
    blackFence = null
    if (status === gl.WAIT_FAILED || status === gl.TIMEOUT_EXPIRED) return
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, blackPackBuffer)
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, blackProbe)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    judgeBlackFrame(probeIsBlack())
  }
  const checkForBlackFrame = () => {
    const gl = renderer.getContext()
    if (gl.isContextLost() || blackFence) return
    const width = gl.drawingBufferWidth
    const height = gl.drawingBufferHeight
    // A tiny or hidden canvas is not a black table: nothing to judge.
    if (width < 16 || height < 16 || document.hidden) return
    if (isWebGL2) {
      const gl2 = gl as WebGL2RenderingContext
      blackPackBuffer ??= gl2.createBuffer()
      gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, blackPackBuffer)
      gl2.bufferData(gl2.PIXEL_PACK_BUFFER, blackProbe.byteLength, gl2.STREAM_READ)
      BLACK_POINTS.forEach(([u, v], index) => {
        gl2.readPixels(Math.floor(width * u), Math.floor(height * v), 1, 1, gl2.RGBA, gl2.UNSIGNED_BYTE, index * 4)
      })
      gl2.bindBuffer(gl2.PIXEL_PACK_BUFFER, null)
      blackFence = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0)
      blackFenceAt = performance.now()
      return
    }
    BLACK_POINTS.forEach(([u, v], index) => {
      gl.readPixels(Math.floor(width * u), Math.floor(height * v), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, blackProbe.subarray(index * 4, index * 4 + 4))
    })
    judgeBlackFrame(probeIsBlack())
  }
  const judgeBlackFrame = (black: boolean) => {
    if (!black) {
      blackSuspected = false
      return
    }
    // A single black sample can be a mid-swap frame; act only when the next
    // sample (a few frames later) is black too.
    if (!blackSuspected) {
      blackSuspected = true
      renderedFrames = renderedFrames >= 120 ? Math.max(121, renderedFrames) : 20
      if (renderedFrames > 120) lastBlackCheckAt -= 2.5
      return
    }
    blackSuspected = false
    if (runtime.postFx) {
      // Most likely the post-processing chain (render targets, passes): drop it.
      console.warn('3D table rendered black through post effects; falling back to direct rendering.')
      runtime.postFx.dispose()
      runtime.postFx = null
      host.dataset.postFx = 'off'
      renderedFrames = 60
      // Direct rendering needs the direct-to-canvas variant of every lit
      // program, which nothing has linked so far: link them in the background
      // and hold the picture meanwhile, rather than freeze on the next frame.
      try {
        precompileScene(renderer, scene, camera, null, !deferLinks)
        shaders.hold(SCENE_LINK_WAIT_MS)
      } catch (error) {
        console.warn('Direct-render shader warm-up failed; it compiles on first draw.', error)
      }
      return
    }
    console.warn('3D table rendered black; rebuilding the scene.')
    runtime.onBroken?.()
  }

  runtime.pause = () => {
    if (runtime.disposed || runtime.suspended) return
    runtime.suspended = true
    window.cancelAnimationFrame(runtime.animationFrame)
    runtime.animationFrame = 0
  }

  runtime.resume = () => {
    if (runtime.disposed || !runtime.suspended || document.hidden) return
    runtime.suspended = false
    lastTime = (performance.now() - runtime.startTime) / 1000
    resize()
    renderer.resetState()
    animate()
  }

  const handleMotionPreference = (event: MediaQueryListEvent) => {
    runtime.reducedMotion = event.matches
  }
  const handleVisibilityChange = () => {
    if (document.hidden) runtime.pause()
    else runtime.resume()
  }
  motionPreference.addEventListener('change', handleMotionPreference)
  document.addEventListener('visibilitychange', handleVisibilityChange)

  runtime.dispose = () => {
    runtime.staticBackdrop.dispose()
    runtime.bakedRoom?.dispose()
    roomTv.dispose()
    leaderboardBoard.dispose()
    if (runtime.disposed) return
    runtime.disposed = true
    window.cancelAnimationFrame(runtime.animationFrame)
    linkWaiters.length = 0
    liveUploads.length = 0
    resizeObserver.disconnect()
    host.removeEventListener('pointerover', handlePointerOver)
    host.removeEventListener('pointerleave', handlePointerLeave)
    hoveredOverlayElement = null
    motionPreference.removeEventListener('change', handleMotionPreference)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    for (const seat of [...runtime.seats.values(), ...runtime.leaving]) {
      seat.avatarGeneration += 1
      detachRiggedAvatar(seat)
      seat.holeCards.forEach(disposeCardMesh)
    }
    runtime.board.slots.forEach(slot => disposeCardMesh(slot.card))
    runtime.board.disposables.forEach(item => item.dispose())
    disposeRunItTwice3D(runtime.rit)
    funFx.dispose()
    disposeFirstPersonSmoke(runtime.firstPersonSmoke)
    disposeSmokeTable(runtime.smoke)
    disposeRoomDog(roomDog)
    if (runtime.companion) disposeCompanion(runtime.companion)
    disposeFirstPersonDrink(runtime.firstPersonDrink)
    setHeroDealTipProvider(null, heroDealTip)
    disposeFirstPersonHands(runtime.firstPersonHands)
    disposeCardMesh(fadeWarmCard)
    disposePrankRuntime(runtime.pranks)
    disposeLightCone(runtime.effects.cone)
    disposeBasementAir(basementAir)
    disposeConfetti(runtime.effects.confetti)
    disposeShockwave(runtime.effects.shockwave)
    runtime.postFx?.dispose()
    environment.dispose()
    clearBakedJewelryEnv(jewelryEnv.target.texture)
    jewelryEnv.dispose()
    disposeTableTheme(runtime)
    disposeObject(scene)
    linkGuard?.dispose()
    warmProps?.dispose()
    disposeSceneTextures()
    disposeChipTextures()
    disposeCardTextures()
    renderer.dispose()
    // (The workers stay installed: only used while some room is deferring paints.)
    if (deferLinks) endDeferredTexturePaint()
  }

  yield
  // Nobody sees these in the first seconds: their links wait until the players are in.
  const lateRoots: THREE.Object3D[] = [
    // (The low tiers draw the plain light cone instead of the basement's own air.)
    ...(quality < 2 ? [runtime.effects.cone.mesh] : []),
    runtime.effects.confetti.mesh, runtime.effects.shockwave.mesh, fadeWarmCard.group,
    runtime.rit.row2.group, ...(companion ? [companion.group] : []),
  ]
  if (deferLinks) {
    for (const root of lateRoots) root.userData.linkLater = true
    // (A review switch only: it links if it is ever turned on.)
    const backdrop = scene.getObjectByName('static-backdrop-composite')
    if (backdrop) backdrop.userData.linkLater = true
  }
  syncPlayers(runtime, viewRef.current)
  syncWagers(runtime, viewRef.current)
  syncPot(runtime, viewRef.current)
  syncBoardRuntime(runtime.board, viewRef.current.communityCards, highlightRef.current, 0)
  settleFirstView(runtime, viewRef.current)
  runtime.syncedPhase = viewRef.current.phase
  markLoad('sync')
  yield
  if (deferLinks) {
    // Start every link and hold the first frame until they are done (animate
    // polls the gate): the tab stays responsive while the driver compiles.
    // The theme does not touch the hero's hands (the slowest link of all) or the chips: those go now.
    for (const root of [camera, ...runtime.chipInstancer.meshes]) {
      if (postFx) postFx.startCompile(root, compileQueue)
      else startCompile(renderer, root, camera, scene, null, compileQueue)
    }
    startRoomLinks = () => {
      precompileScene(renderer, scene, camera, postFx, false, compileQueue)
      linkGuard?.startShadowCompile(scene, compileQueue)
    }
    holdLinksUntil = performance.now() + SCENE_LINK_WAIT_MS
  } else {
    precompileScene(renderer, scene, camera, postFx)
    sceneWarm = true
    preloadCompanionBody()
  }
  markLoad('precompile')
  if (!runtime.suspended) animate()
  return runtime
}

// Static, module-owned SVG strings (no user input): see popIcons.ts.
/**
 * The board from a snapshot: new cards are burned and dealt (by the dealer's
 * hand when they can), each heard as it moves. Also the dev replay's way in.
 */
function syncBoardFromView(
  liveRuntime: SceneRuntime,
  view: ThreeTableViewModel,
  highlightedCards: ReadonlyArray<{ rank: string; suit: ThreeCardView['suit'] }>
) {
  const runtimeNow = (performance.now() - liveRuntime.startTime) / 1000
  // A hand run twice: Run 1 is dealt onto this board on the showdown clock (runItTwice3D.ts).
  syncRunItTwice3D(liveRuntime.rit, view.runItTwice, performance.now())
  // (Once a finished hand's cards have been taken in, the board stays clear until the next one.)
  const boardCards = isGathered(liveRuntime.deck, view.handNumber) && !view.communityCards.some(card => card.rabbit)
    ? NO_BOARD_CARDS
    : getRunItTwiceMainBoardCards(liveRuntime.rit) ?? view.communityCards
  if (boardCards.length > liveRuntime.board.visibleCount) liveRuntime.boardRevealAt = runtimeNow
  liveRuntime.anyWinner = view.players.some(player => player.isWinner)
  // A street that closed with bets out deals its cards once the chips
  // have been swept into the pot, not through the middle of the sweep.
  const sweepEndsAt = getWagerCollectEndsAt(liveRuntime, runtimeNow)
  // The dealer burns and lays out the new cards by hand when they can (the
  // gesture and each card's launch share one clock); otherwise the board
  // deals from the deck point as before.
  const newSlots: number[] = []
  boardCards.slice(0, 5).forEach((card, slot) => {
    if (liveRuntime.board.slots[slot]?.key !== `${card.rank}${card.suit}`) newSlots.push(slot)
  })
  const boardDealer = newSlots.length > 0
    ? findDealingSeat(view.players, liveRuntime.seats, liveRuntime.reducedMotion, isDealerRigLoaded)
    : null
  // The real streets of the main board (not a run it twice, not rabbit cards) are burned
  // and dealt by the book: a burn before each street, and a whole flop as one pile that
  // is turned over and spread (cardMeshes.ts, dealerDeal.ts sampleFlopSpread).
  const byTheBook = newSlots.length > 0 && !view.runItTwice && !liveRuntime.reducedMotion &&
    newSlots.every(slot => boardCards[slot]?.rabbit !== true)
  const boardPlan = boardDealer || byTheBook
    ? planDealerBoard(newSlots, { byHand: Boolean(boardDealer), flopPile: byTheBook })
    : null
  const dealStartsAt = syncBoardRuntime(
    liveRuntime.board,
    boardCards,
    highlightedCards,
    runtimeNow,
    // (The dealer reaches and burns while the bets come in; the cards themselves follow the last chip.)
    sweepEndsAt > runtimeNow ? sweepEndsAt + 0.04 - (boardPlan?.offsets[0] ?? 0) : Number.NEGATIVE_INFINITY,
    boardPlan?.offsets,
    { flopSpread: byTheBook, burnOffsets: byTheBook ? boardPlan?.burnOffsets : undefined }
  )
  // An all-in runout: the turn and river are dealt slower and the river lies face down
  // for a beat before it is turned (bigMoments3D; they play their own sounds).
  const moment = liveRuntime.moment.view
  const paced = moment && moment.runoutHand !== null && moment.runoutHand === view.handNumber && !view.runItTwice && dealStartsAt !== null
    ? applyRunoutPacing(liveRuntime.board, newSlots, runtimeNow, { heavyRiver: moment.riverHeavy, reducedMotion: liveRuntime.reducedMotion })
    : []
  // Each new card is heard as it moves (lib/audio/tableSoundBus.ts): a single card slides
  // out and slaps flat; the flop pile slides out, is turned over with a snap and is spread.
  const pileStart = liveRuntime.board.slots[0]?.spreadIndex === 0 && newSlots.includes(0)
    ? liveRuntime.board.slots[0]!.dealtAt - runtimeNow
    : null
  for (const slot of newSlots) {
    if (pileStart !== null && slot <= 2) continue
    if (paced.includes(slot)) continue
    emitTableSound('card_board', (liveRuntime.board.slots[slot]?.dealtAt ?? runtimeNow) - runtimeNow, BOARD_XS[slot] ?? 0, BOARD_Z)
  }
  if (pileStart !== null) {
    emitTableSound('card_deal', pileStart, BOARD_XS[0] ?? 0, BOARD_Z, 0, 0, FLOP_SPREAD_BEATS.land)
    emitTableSound('card_flip', pileStart + FLOP_SPREAD_BEATS.flip - 0.09, BOARD_XS[0] ?? 0, BOARD_Z)
    emitTableSound('card_slide', pileStart + FLOP_SPREAD_BEATS.spread, BOARD_XS[1] ?? 0, BOARD_Z)
  }
  if (dealStartsAt !== null && boardPlan && byTheBook) {
    // The burn card is pitched onto the pile beside the deck.
    for (const offset of boardPlan.burnOffsets) {
      emitTableSound('card_deal', dealStartsAt + offset - runtimeNow, liveRuntime.board.burnPile.position.x, liveRuntime.board.burnPile.position.z, 0, 0, BURN_DEAL_SECONDS)
    }
  }
  if (boardPlan && dealStartsAt !== null) {
    if (boardDealer) liveRuntime.dealer = createBoardDeal(boardDealer, boardPlan.plan, dealStartsAt)
    // Everyone looks at the board as the first card lands, not while it is still being burned.
    liveRuntime.boardRevealAt = dealStartsAt + (boardPlan.offsets[0] ?? 0)
  }
}

const SHOT_ICON_HTML = { __html: popIconSvg('shot') }
const BEER_ICON_HTML = { __html: popIconSvg('beer') }

const NO_HIGHLIGHTED_CARDS: ReadonlyArray<{ rank: string; suit: ThreeCardView['suit'] }> = []
const NO_BOARD_CARDS: ThreeCardView[] = []
const NO_PRANK_EVENTS: readonly PrankEvent[] = []
const NO_DRINK_EVENTS: readonly DrinkEvent[] = []

/**
 * Memoised: the table component re-renders for things the room never shows
 * (the raise slider while dragging, the clock tick, chat drafts), and every one
 * of those used to rebuild all the nameplates too.
 */
export const DesktopPokerRoom3D = memo(function DesktopPokerRoom3D({
  view,
  emoteReactions,
  chatMessages,
  selectedTargetId,
  onSelectPlayer,
  cardRevealActions,
  onRequestCardReveal,
  prankEvents = NO_PRANK_EVENTS,
  drinkEvents = NO_DRINK_EVENTS,
  highlightedCards = NO_HIGHLIGHTED_CARDS,
  actingTimerPercent,
  suitColorMode = 'two',
  sceneMode = 'classic',
  moment = null,
}: DesktopPokerRoom3DProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const runtimeRef = useRef<SceneRuntime | null>(null)
  const viewRef = useRef(view)
  const highlightRef = useRef(highlightedCards)
  const [webGLStatus, setWebGLStatus] = useState<WebGLStatus>('loading')
  /**
   * Bumped to throw the whole WebGL scene away and build it again on a fresh
   * canvas (a lost context that never comes back, a failed start, a black
   * frame). A canvas whose context was lost can never make a new one.
   */
  const [sceneGeneration, setSceneGeneration] = useState(0)
  /** Counts finished scenes: what follows the runtime (theme, chill, the view itself) runs again once there is one. */
  const [builtScenes, setBuiltScenes] = useState(0)
  const failedStartsRef = useRef(0)
  /** performance.now() when the 3D table stopped showing (context lost / failed start), or null while it's up. */
  const downSinceRef = useRef<number | null>(null)
  /**
   * Failures across rebuilds: one is worth a fresh scene, repeated ones mean
   * this GPU cannot hold the room, so the tab drops to the 2D table instead of
   * cycling through black rebuilds.
   */
  const failuresRef = useRef(createRenderFailureTracker({ limit: RENDER_FAILURE_LIMIT, windowMs: RENDER_FAILURE_WINDOW_MS }))

  viewRef.current = view
  highlightRef.current = highlightedCards

  useEffect(() => {
    const canvas = canvasRef.current
    const host = hostRef.current
    if (!canvas || !host) return

    let disposed = false
    let rebuildTimer = 0
    /** A rebuild is already on its way: later symptoms of the same incident are not new failures. */
    let rebuildPending = false
    let gaveUp = false
    const rebuild = (delayMs: number) => {
      rebuildPending = true
      window.clearTimeout(rebuildTimer)
      rebuildTimer = window.setTimeout(() => {
        if (!disposed) setSceneGeneration(generation => generation + 1)
      }, delayMs)
    }
    const giveUp = (reason: ThreeFallbackReason, error?: unknown) => {
      if (gaveUp) return
      gaveUp = true
      window.clearTimeout(rebuildTimer)
      runtimeRef.current?.pause()
      // PokerTable (and the room page) switch to the 2D table and unmount this view.
      activateThreeFallback(reason, error)
    }
    /** One more failure: rebuild the scene, or fall back to 2D once they keep coming. */
    const fail = (reason: ThreeFallbackReason, delayMs: number, error?: unknown) => {
      if (disposed || gaveUp) return
      if (failuresRef.current.record(performance.now())) giveUp(reason, error)
      else rebuild(delayMs)
    }
    const handleContextLost = (event: Event) => {
      // preventDefault asks the browser to restore the context; if it does not
      // within a moment (GPU reset, too many contexts), rebuild regardless.
      event.preventDefault()
      if (!disposed) {
        runtimeRef.current?.pause()
        downSinceRef.current ??= performance.now()
        setWebGLStatus('error')
        if (!rebuildPending) fail('context-lost', 2_000)
      }
    }
    const handleContextRestored = () => {
      // Rebuilding from scratch is more reliable than resuming three.js state.
      if (!disposed && !gaveUp) rebuild(0)
    }
    canvas.addEventListener('webglcontextlost', handleContextLost)
    canvas.addEventListener('webglcontextrestored', handleContextRestored)

    const steps = createSceneRuntime(canvas, host, viewRef, highlightRef)
    let building = true
    let buildTimer = 0
    const finishBuild = (runtime: SceneRuntime) => {
      runtimeRef.current = runtime
      // Its look comes with the effects below: nothing is drawn (and no shader linked) before that.
      runtime.themePending = true
      if (!disposed) setBuiltScenes(count => count + 1)
      runtime.onBroken = () => {
        runtime.pause()
        if (!rebuildPending) fail('black-frame', 0)
      }
      failedStartsRef.current = 0
      downSinceRef.current = null
      if (process.env.NODE_ENV !== 'production') {
        // Development-only handle for inspecting the live scene from devtools.
        ;(host as HTMLDivElement & { __pokerRuntime?: SceneRuntime }).__pokerRuntime = runtime
        ;(window as unknown as { __THREE_NS?: typeof THREE }).__THREE_NS = THREE
        // Development-only: force a seat's avatar profile (model/hat/glasses/jacket/colours) and resync.
        ;(host as HTMLDivElement & { __setAvatarProfile?: (playerId: string, patch: Partial<ThreePlayerView['avatarProfile']> | null) => void }).__setAvatarProfile = (playerId, patch) => {
          runtime.avatarOverrides ??= new Map()
          if (patch) runtime.avatarOverrides.set(playerId, { ...runtime.avatarOverrides.get(playerId), ...patch })
          else runtime.avatarOverrides.delete(playerId)
          syncPlayers(runtime, viewRef.current)
        }
        // Development-only: print chosen faces on the dealt board cards (print review). They stay until the board changes.
        ;(host as HTMLDivElement & { __setBoardFaces?: (cards: string[]) => void }).__setBoardFaces = cards => {
          const suits = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' } as const
          cards.forEach((code, index) => {
            const slot = runtime.board.slots[index]
            const suit = suits[code[1] as keyof typeof suits]
            if (slot && suit) setCardFace(slot.card, { rank: code[0]!, suit })
          })
        }
        // Development-only: deal the board again from `fromSlot` (0 = flop, 3 = turn, 4 = river), burns
        // included, to review the deal frame by frame. The cards are the ones already showing.
        ;(host as HTMLDivElement & { __replayBoard?: (fromSlot?: number) => void }).__replayBoard = (fromSlot = 0) => {
          const board = runtime.board
          board.slots.forEach((slot, index) => {
            if (index < fromSlot) return
            slot.key = ''
            slot.card.group.visible = false
            slot.leavingAt = Number.NEGATIVE_INFINITY
          })
          const keep = fromSlot <= 0 ? 0 : fromSlot <= 3 ? 1 : 2
          board.burns.forEach((burn, index) => { if (index >= keep) burn.card.group.visible = false })
          board.burnCount = Math.min(board.burnCount, keep)
          board.clearedAt = Number.NEGATIVE_INFINITY
          syncBoardFromView(runtime, viewRef.current, highlightRef.current)
        }
        // Development-only: pay the pot out again (to `ids`, default the current winners; two ids
        // show a chopped pot being cut) for frame-by-frame review.
        ;(host as HTMLDivElement & { __replayPayout?: (ids?: string[], chips?: number) => string }).__replayPayout = (ids, chips = 16) => {
          const view = viewRef.current
          const winners = ids ?? view.players.filter(player => player.isWinner).map(player => player.id)
          const pot = runtime.pot
          pot.payoutKey = ''
          pot.paidKey = ''
          clearPotPile(pot)
          fillPotFromAmount(pot, chips)
          syncPot(runtime, { ...view, players: view.players.map(player => ({ ...player, isWinner: winners.includes(player.id) })) })
          return pot.payoutKey
        }
        // Development-only: turn the seats' already revealed hole cards over again (showdown flip review).
        ;(host as HTMLDivElement & { __replayShowdownFlip?: () => number }).__replayShowdownFlip = () => {
          let replayed = 0
          for (const seat of runtime.seats.values()) {
            if (!seat.holeCards.some(card => card.face)) continue
            seat.flipAnim = undefined
            seat.cardMeshes.forEach(card => { card.userData.flip = Math.PI })
            replayed += 1
          }
          return replayed
        }
        // Development-only: replay a prank locally (e.g. a house cheers) for visual checks.
        // Development-only: make a seat drink locally (animation review).
        ;(host as HTMLDivElement & { __playDrink?: (playerId: string, kind?: 'beer' | 'water') => void }).__playDrink = (playerId, kind = 'beer') => {
          const seat = runtime.seats.get(playerId)
          if (!seat) return
          seat.drinkStartedAt = (performance.now() - runtime.startTime) / 1000
          if (!seat.drinkProp || seat.drinkProp.kind !== kind) {
            disposeDrinkProp(seat.drinkProp)
            seat.drinkProp = createDrinkProp(kind)
            seat.root.parent?.add(seat.drinkProp.group)
          }
        }
        ;(host as HTMLDivElement & { __playPrank?: (event: PrankEvent) => void }).__playPrank = event => queuePrank(runtime.pranks, event, {
          time: (performance.now() - runtime.startTime) / 1000,
          reducedMotion: runtime.reducedMotion,
          seats: runtime.seats,
          heroActing: false,
        })
      }
      setWebGLStatus('ready')
    }
    /** The next piece of the room; `all` = the rest of it, now. */
    const build = (all: boolean) => {
      try {
        do {
          const step = steps.next()
          if (step.done) {
            building = false
            finishBuild(step.value)
            return
          }
        } while (all)
        buildTimer = window.setTimeout(build, 0, false)
      } catch (error) {
        building = false
        failedStart(error)
      }
    }
    const failedStart = (error: unknown) => {
      console.error('Unable to start the desktop 3D poker room.', error)
      downSinceRef.current ??= performance.now()
      setWebGLStatus('error')
      if (isWebGLUnavailableError(error)) {
        // No WebGL context at all (blocklisted GPU, hardware acceleration off,
        // Chrome refusing contexts after a GPU reset): retrying only shows black.
        giveUp('webgl-unavailable', error)
      } else {
        // A start can fail transiently (context limit, GPU busy): retry with a
        // short backoff, and fall back to the 2D table if it keeps failing.
        failedStartsRef.current += 1
        fail('start-failed', Math.min(8_000, 700 * failedStartsRef.current), error)
      }
    }
    build(false)

    // Black-screen watchdog: a loop that stopped producing frames while the tab
    // is visible (a lost context nobody reported, a stuck pause) or a canvas
    // collapsed to nothing is rebuilt instead of being left black.
    let stalledChecks = 0
    // When the browser itself stops animation frames while the page still
    // counts as visible (an occluded or backgrounded window, an embedded
    // preview), the loop is not broken: rebuilding would not help, and
    // counting it as a GPU failure would wrongly drop the player to 2D. A
    // probe frame tells the two apart.
    let rafAliveAt = performance.now()
    let rafProbe = 0
    const startedAt = performance.now()
    const watchdog = window.setInterval(() => {
      const runtime = runtimeRef.current
      // Still nothing on screen after a long wait (software rendering, a very old GPU): offer the 2D table.
      if (host.dataset.sceneReady === 'true') clearLoadingOffer()
      else if (!disposed && !document.hidden && performance.now() - startedAt > SLOW_LOAD_OFFER_MS) offerFlatTable('loading')
      window.cancelAnimationFrame(rafProbe)
      rafProbe = window.requestAnimationFrame(() => {
        rafAliveAt = performance.now()
      })
      // Chrome can refuse a page any new WebGL context after a GPU reset (Mac
      // sleep, app switching) until it reloads: the table would sit blank
      // behind the nameplates forever. After a real try at recovering, switch
      // this tab to the 2D table (its notice offers a reload back into 3D).
      const downFor = downSinceRef.current === null ? 0 : performance.now() - downSinceRef.current
      if (!disposed && !document.hidden && downFor > TABLE_DOWN_FALLBACK_MS) {
        giveUp('stalled')
        return
      }
      if (disposed || gaveUp || rebuildPending || !runtime || runtime.disposed || document.hidden) {
        stalledChecks = 0
        return
      }
      const contextLost = runtime.renderer.getContext().isContextLost()
      const collapsed = host.clientWidth > 0 && host.clientHeight > 0 && (canvas.width < 2 || canvas.height < 2)
      const now = performance.now()
      const framesRunning = now - rafAliveAt < 2_500
      const stalled = framesRunning && now - runtime.lastFrameAt > 3_000
      if (!contextLost && !collapsed && !stalled) {
        stalledChecks = 0
        return
      }
      stalledChecks += 1
      // Give a browser-driven context restore a moment before rebuilding.
      if (stalledChecks < 2) return
      stalledChecks = 0
      console.warn('3D table stopped drawing; rebuilding the scene.', { contextLost, collapsed, stalled })
      runtime.pause()
      fail(contextLost ? 'context-lost' : 'stalled', 0)
    }, 2_000)

    return () => {
      disposed = true
      window.clearTimeout(rebuildTimer)
      window.clearInterval(watchdog)
      window.cancelAnimationFrame(rafProbe)
      canvas.removeEventListener('webglcontextlost', handleContextLost)
      canvas.removeEventListener('webglcontextrestored', handleContextRestored)
      clearFlatTableOffer()
      window.clearTimeout(buildTimer)
      // Half a room cannot be taken down: finish it first.
      if (building) build(true)
      const finished = runtimeRef.current
      finished?.dispose()
      runtimeRef.current = null
    }
  }, [sceneGeneration])

  // Four-color suits: swap the cached per-mode face textures on every live card
  // (board + hole cards) in place; the scene is never rebuilt for this.
  useEffect(() => {
    const runtime = runtimeRef.current
    const cards: CardMesh[] = []
    if (runtime) {
      runtime.board.slots.forEach(slot => cards.push(slot.card))
      runtime.seats.forEach(seat => cards.push(...seat.holeCards))
      // The hero's own two cards, in their hands (a card with no face yet keeps its back).
      cards.push(...runtime.firstPersonHands.cards.filter(card => card.face))
    }
    applySuitColorMode(cards, suitColorMode)
  }, [suitColorMode, builtScenes])

  // Chill room: hide the clutter by name and calm the effects, in place.
  useEffect(() => {
    const runtime = runtimeRef.current
    if (!runtime) return
    runtime.chill = sceneMode === 'chill'
    applySceneMode(runtime.scene, sceneMode)
  }, [sceneMode, builtScenes])

  // Table theme (this player's own view): retunes the room in place, after the
  // chill pass so the two layers agree on what is hidden. See themeApply.ts.
  const tableTheme = useTableThemeId()
  // While this room is up it voices its own chips, cards and bodies (lib/audio/tableSoundBus.ts).
  useEffect(() => claimTableSoundRoom(tableTheme), [tableTheme, builtScenes])
  useEffect(() => {
    const runtime = runtimeRef.current
    if (!runtime) return
    const apply = () => {
      runtime.themePending = false
      if (runtime.disposed) return
      try {
        applyTableTheme(runtime, tableTheme, { chill: sceneMode === 'chill' })
      } catch (error) {
        console.error('Table theme could not be applied; the room keeps its current look.', error)
      }
    }
    if (runtime.theme) {
      apply()
      return
    }
    // The first look of a new room is built in a task of its own (the room itself was a long one);
    // nothing is drawn before it is in.
    runtime.themePending = true
    const timer = window.setTimeout(apply, 0)
    return () => window.clearTimeout(timer)
  }, [tableTheme, sceneMode, builtScenes])

  // Pranks and house-rule drinks: each server event plays exactly once.
  useEffect(() => {
    const runtime = runtimeRef.current
    if (!runtime) return
    const context = {
      time: (performance.now() - runtime.startTime) / 1000,
      reducedMotion: runtime.reducedMotion,
      seats: runtime.seats,
      heroActing: viewRef.current.players.some(player => player.isHero && player.isActing),
    }
    for (const event of prankEvents) queuePrank(runtime.pranks, event, context)
    for (const event of drinkEvents) {
      if (Date.now() - event.at > 6_000) continue
      // No icon pops over seats for beers or water (owner): the 3D drinking
      // animation is the only tell. Keeps the event loop for future cues.
      void event
      void queueSeatPop
    }
  }, [prankEvents, drinkEvents, builtScenes])

  const seenGesturesRef = useRef(new Set<string>())
  useEffect(() => {
    const runtime = runtimeRef.current
    if (!runtime) return
    const now = (performance.now() - runtime.startTime) / 1000
    for (const reaction of emoteReactions) {
      if (seenGesturesRef.current.has(reaction.id)) continue
      seenGesturesRef.current.add(reaction.id)
      triggerFaceEmote(runtime.seats.get(reaction.senderId)?.face, reaction.emote, 'sender')
      if (reaction.targeted && reaction.targetId !== reaction.senderId) triggerFaceEmote(runtime.seats.get(reaction.targetId)?.face, reaction.emote, 'target')
      if (!reaction.emote.includes('\u{1F595}') || !reaction.targeted) continue
      const sender = runtime.seats.get(reaction.senderId)
      if (sender) sender.flipOff = { startedAt: now, targetId: reaction.targetId }
    }
  }, [emoteReactions, builtScenes])

  useEffect(() => {
    if (!runtimeRef.current) return
    // A throw here would unmount the whole table page (React has no boundary
    // for it): isolate each sync so one bad seat cannot blank the screen.
    const syncSafely = (label: string, run: () => void) => {
      try {
        run()
      } catch (error) {
        console.error(`3D ${label} sync failed; the scene keeps running.`, error)
      }
    }
    const liveRuntime = runtimeRef.current
    liveRuntime.moment.view = moment
    // Anything that sets hands, chips or cards moving shows up in one of these (the turn clock does not).
    const activityKey = `${view.phase}|${view.handNumber ?? 0}|${view.communityCards.length}|${view.actingVisualSeat ?? ''}|${view.pot}|${view.collectedPot}|${view.players.length}`
    if (activityKey !== liveRuntime.activityKey) {
      liveRuntime.activityKey = activityKey
      liveRuntime.lastActivityAt = (performance.now() - liveRuntime.startTime) / 1000
    }
    const played = withClosingCall(liveRuntime, view)
    syncSafely('player', () => syncPlayers(liveRuntime, played))
    syncSafely('wager', () => syncWagers(liveRuntime, played))
    syncSafely('pot', () => syncPot(liveRuntime, view))
    syncSafely('board', () => {
      syncBoardFromView(liveRuntime, view, highlightedCards)
      // New seats, avatars and accessories arrive with every sync.
      for (const seat of liveRuntime.seats.values()) {
        mergeAccessoryMeshes(seat.fallbackAccessories)
        mergeAccessoryMeshes(seat.riggedAccessories)
        pruneShadowCasters(seat.root)
      }
    })
    liveRuntime.syncedPhase = view.phase
  }, [view, highlightedCards, moment, builtScenes])

  return (
    <div
      ref={hostRef}
      className="desktop-3d-stage"
      data-phase={view.phase}
      data-renderer="three-webgl"
      data-webgl-status={webGLStatus}
      data-all-in-action-key={view.allInAnnouncement?.actionKey ?? ''}
      data-table-wager-count={view.phase === 'in_hand'
        ? view.players.filter(player => player.bet > 0).length
        : 0}
      data-table-wager-total={view.phase === 'in_hand'
        ? view.players.reduce((sum, player) => sum + player.bet, 0)
        : 0}
      data-pot-amount={view.pot}
      data-collected-pot-amount={view.collectedPot}
      data-rigged-avatar-targets={view.players.filter(player => !player.isHero).length}
      data-winner-count={view.players.filter(player => player.isWinner).length}
      data-winner-ids={view.players.filter(player => player.isWinner).map(player => player.id).join(',')}
      data-moment={moment?.dim ?? undefined}
    >
      <canvas
        key={sceneGeneration}
        ref={canvasRef}
        className="desktop-3d-canvas"
        aria-label="Animated 3D poker room"
      />
      {/* An all-in runout: the room's edges dim a touch (big-moments.css), the felt and the plates stay lit. */}
      <div className="moment-edge-dim" aria-hidden="true" />
      {/* Blackout eyelids, hangover edges and trip washes: above the canvas, below every HUD layer. */}
      <div className="fun-vision-3d" aria-hidden="true">
        <span className="fun-lid is-top" />
        <span className="fun-lid is-bottom" />
      </div>

      <div className="lady-luck-bubble-3d" data-visible="false" aria-live="polite" />
      {/* Counts the pot down while its chips fly to the winner (driven by animatePot). */}
      <div className="payout-pot-readout" data-visible="false" aria-hidden="true">
        <span>Pot</span>
        <b />
      </div>

      {/* Up until the room has drawn (CSS hides it on data-scene-ready): the shaders link in the background first. */}
      {webGLStatus !== 'error' && (
        <div className="three-webgl-status is-warmup" role="status">Warming up the 3D table…</div>
      )}
      {webGLStatus === 'error' && (
        <div className="three-webgl-status is-error" role="alert">
          <span>The 3D table was interrupted. Restoring it now.</span>
          <button type="button" className="three-status-flat" onClick={() => activateThreeFallback('context-lost')}>Use the 2D table</button>
        </div>
      )}
      <div className="cinematic-seats" aria-label="Poker players">
        {view.players.map(player => {
          const reaction = emoteReactions.find(item => item.targetId === player.id)
          const chatMessage = chatMessages.find(item => item.targetId === player.id)
          // Once the hand is over, last-street action tags ("Called $20") are stale:
          // only an away / sitting-out note stays on a non-winner's plate.
          const statusLabel = view.phase === 'in_hand' || player.awayLabel ? getStatusLabel(player) : ''
          // Committed chips this street; a fold-win ends the hand with bets still set, but the chips are gone.
          const showBetChip = player.bet > 0 && view.phase === 'in_hand'
          const cardRevealAction = cardRevealActions.find(action => action.playerId === player.id)

          return (
            <div
              key={player.id}
              data-seat-player={player.id}
              className={`cinematic-seat cinematic-seat-${player.visualSeat} ${player.isHero ? 'is-local-player' : ''} ${player.isActing ? 'is-acting' : ''} ${player.isWinner ? 'is-winner' : ''} ${player.isOutOfHand ? 'is-folded' : ''} ${selectedTargetId === player.id ? 'is-selected' : ''}`}
              data-peeking={player.isPeeking && !player.isHero ? 'true' : undefined}
            >
              <button
                type="button"
                className="cinematic-seat-target"
                onClick={() => onSelectPlayer(player.id)}
                aria-label={`Send a reaction to ${player.nickname}`}
              >
                {(chatMessage || reaction) && (
                <span className="cinematic-seat-social" aria-live="polite">
                  {chatMessage && (
                    <span
                      className="cinematic-seat-message"
                      data-targeted={chatMessage.targeted ? 'true' : 'false'}
                    >
                      {chatMessage.message}
                    </span>
                  )}
                  {reaction && (
                    <span
                      className="cinematic-seat-reaction"
                      data-targeted={reaction.targeted ? 'true' : 'false'}
                      aria-hidden="true"
                    >
                      {reaction.targeted && (
                        <span className="cinematic-seat-reaction-from">
                          {view.players.find(sender => sender.id === reaction.senderId)?.nickname ?? reaction.senderName ?? 'Someone'} →
                        </span>
                      )}
                      <EmojiGlyph emoji={reaction.emote} />
                    </span>
                  )}
                </span>
                )}

                <span className="cinematic-avatar" aria-hidden="true">
                <span
                  className="cinematic-avatar-head"
                  style={{ backgroundColor: player.avatarProfile.skinColor }}
                />
                <span
                  className="cinematic-avatar-body"
                  style={{ backgroundColor: player.avatarProfile.shirtColor }}
                />
                </span>

                {player.hasCards && (
                  !player.isOutOfHand || player.visibleCards.length > 0 || cardRevealAction
                ) && !player.isHero && (
                  <CinematicHoleCards player={player} moment={moment} />
                )}

                <span
                  className="cinematic-seat-panel"
                  // Set on the acting plate only (not the table root) so a clock tick re-styles one plate.
                  style={player.isActing && actingTimerPercent !== undefined
                    ? { ['--acting-timer-pct' as string]: actingTimerPercent / 100 } as CSSProperties
                    : undefined}
                >
                <span className="cinematic-seat-topline">
                  <strong>{player.nickname}</strong>
                  <StickyNoteChip note={player.stickyNote} />
                  {player.shotsWaiting > 0 && (
                    // A shot is lined up for them, poured once they're out of the hand.
                    <em className="cinematic-shot-waiting" aria-label="Shot waiting" title="Shot waiting">
                      <i className="plate-icon" aria-hidden="true" dangerouslySetInnerHTML={SHOT_ICON_HTML} />
                    </em>
                  )}
                  {player.drinks?.passedOut ? (
                    <em className="cinematic-drink-badge is-passed-out" aria-label="Blacked out">💤</em>
                  ) : player.drinks?.tripping ? (
                    <em className="cinematic-drink-badge is-tripping" aria-label="Tripping">💊</em>
                  ) : player.drinks?.hungover ? (
                    <em className="cinematic-drink-badge is-hungover" aria-label="Hungover">🤮</em>
                  ) : player.drinks?.designatedDriver ? (
                    <em className="cinematic-drink-badge is-dd" aria-label="Sober: designated driver" title="Designated driver">🚗 DD</em>
                  ) : Math.round(player.drinks?.level ?? 0) > 0 ? (
                    <em className="cinematic-drink-badge" aria-label={`Buzz ${Math.round(player.drinks.level)}`}>
                      <i className="plate-icon" aria-hidden="true" dangerouslySetInnerHTML={BEER_ICON_HTML} />
                      {Math.round(player.drinks.level)}
                    </em>
                  ) : null}
                  {(player.drinks?.soberTax ?? 0) > 0 && (
                    <em className="cinematic-sober-tax" aria-label={`Sober tax $${player.drinks.soberTax}`} title="Sober tax">
                      💸 −${player.drinks.soberTax?.toLocaleString()}
                    </em>
                  )}

                  {player.blindRole && (
                    <em className={`cinematic-blind-role is-${player.blindRole}`}>
                      <b>{player.blindRole === 'big' ? 'BB' : 'SB'}</b>
                      <span>{player.blindRole === 'big' ? 'Big Blind' : 'Small Blind'}</span>
                    </em>
                  )}
                </span>
                <span className="cinematic-seat-meta">
                  <b><TickingAmount value={player.stack} format={formatPlateStack} durationMs={player.isWinner ? moment?.payout?.countMs ?? PAYOUT_COUNT_MS : undefined} easing={player.isWinner ? 'linear' : undefined} /></b>
                  {showBetChip && (
                    <em className="cinematic-seat-in-bet" aria-label={`$${player.bet.toLocaleString()} in this street`}>
                      <i aria-hidden="true" />${player.bet.toLocaleString()}
                    </em>
                  )}
                  {player.odds && (
                    <OddsPill odds={player.odds} playerName={player.nickname} className="cinematic-odds-pill" />
                  )}
                  {player.isWinner ? (
                    <small
                      className="cinematic-winner-label"
                      aria-label={player.winnerHandDescription
                        ? `Hand winner, ${player.winnerHandDescription}`
                        : 'Hand winner'}
                    >
                      {player.winnerHandDescription ?? 'Winner'}
                    </small>
                  ) : statusLabel ? (
                    <small data-all-in={player.status === 'all_in' ? 'true' : undefined}>{showBetChip ? statusLabel.replace(/\s+(?:to\s+)?\$[\d,]+.*$/i, '') : statusLabel}</small>
                  ) : null}
                </span>
                </span>

              </button>

              {/* A fold-win ends the hand with bets still set; the chips are gone, so is the label.
                  Outside the (scaled) plate button, so it sits exactly on the chips at full size;
                  keyed on the action so a new bet or raise replays its landing flash. */}
              <SeatBetLabel player={player} show={player.bet > 0 && view.phase === 'in_hand'} />

              {cardRevealAction && (
                <button
                  type="button"
                  className={`card-reveal-seat-button cinematic-card-reveal-control${cardRevealAction.status ? ` is-${cardRevealAction.status}` : ''}`}
                  disabled={cardRevealAction.disabled}
                  onClick={() => onRequestCardReveal(player.id)}
                  aria-label={cardRevealAction.ariaLabel}
                  title={cardRevealAction.ariaLabel}
                >
                  {cardRevealAction.label}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
})
