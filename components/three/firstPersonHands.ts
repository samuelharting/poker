import * as THREE from 'three'
import { createCardMesh, disposeCardMesh, setCardFace, type CardFace, type CardMesh } from './cardMeshes'
import {
  createHeroHandsAnchors,
  createHeroHandsPose,
  DEAL_LEFT_X,
  DEAL_RIGHT_X,
  evaluateHeroHands,
  getHeroGestureSeconds,
  getPeekY,
  HOLD,
  SHIELD,
  HOLD_DEPTH,
  REST_X,
  followHandPose,
  HAND_DEPTH,
  REST_PITCH,
  createHandVelocity,
  type HandVelocity,
  MIN_HAND_DEPTH,
  MAX_REACH_Y,
  type HandPose,
  type HeroHandsAnchors,
  type HeroDealInput,
  type HeroHandsInput,
  type HeroHandsPose,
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
} from './firstPersonHandMesh'
import { getActionPlaybackSnapshot, type ThreeActionPlaybackState } from './actionPlayback'
import { loadRocketboxSource } from './avatarAssetLoader'
import { ROCKETBOX_BODY_SKIN_TONE, type RocketboxAvatarModelId } from './avatarModelCatalog'
import { setAvatarSkinTone } from './avatarStyle'
import {
  buildRealisticHandGeometry,
  createRealisticHandMaterial,
  createRealisticHandSource,
  HAND_HOLD_MORPH,
  REAL_FIST,
  REAL_HOLD,
  realisticHandShapes,
  realisticHoldShape,
  realisticShapeReference,
  setActiveRealisticHand,
} from './firstPersonHandRealistic'
import { getPokerActionMotionProfile } from './pokerActionPose'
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
const HOLE_CARD_WIDTH = 0.066
const CARD_ASPECT = 88 / 63
/**
 * The hole cards while the hero looks at them. They stay face down and flat under the gripping
 * fingers, and their near end is bent up by the thumb: a real curve in the cards' own geometry.
 * `curl`: the share of the card's length that bends; `angle`: how far its near edge turns up
 * (rad; the camera looks along the rail at about 30 degrees, so near upright faces the eye);
 * `arc`: the share of the bent part that is the curve itself (the rest stands straight);
 * `twist`: how much more the thumb's corner lifts than the other; `shift` and `skew`: the
 * overlap of the two cards (card widths) and how far they are askew; `under`: the lower card
 * bends a little less, so the two never read as one sheet; `prop`: the fingers draw the far end
 * up off the rail by this much (rad), so the backs under them are seen over the lifted strip.
 */
export const PEEK_CARDS = { curl: 0.55, angle: 1.6, arc: 0.36, twist: 0.1, shift: 0.66, skew: 0.06, under: 0.95, prop: 0 }
/**
 * The gripping hand on the looked-at cards, set in the pair's own frame (metres from the middle of
 * the fold line: `right` along the rail, `forward` away from the player, `up` off the cards), so
 * the fingers lie on the backs behind the lifted strip and the thumb comes under its near edge
 * whatever the window's size. `turn`: the fingers point across the cards, this much toward the
 * far side (rad); `lean`: the palm rolled toward the player; `dip`: fingertips pressed down.
 */
export const GRIP = { right: 0.1, forward: 0.03, up: 0.012, turn: 0.2, lean: 0.4, dip: 0.12 }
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
 * left wrist rests (px at an 850 px tall view) so its fingers lie on them.
 */
export const CARDS_ON_RAIL = { y: -0.53, depth: 0.78, shift: 0.62, skew: 0.2, restLeftPx: 84 }
/**
 * The muck: where the hero's folded cards land (screen NDC of the spot on the felt, left of the
 * pot readout and in front of the pot), how big they are there (world units: the table's own
 * cards), the times of the flight, the skid, the rest and the fade (s), and how far they skid
 * and slip apart (world units).
 */
export const MUCK = { x: -0.24, y: -0.29, width: 0.44, fly: 0.46, skid: 0.42, rest: 1.7, fade: 0.55, slide: 0.42, apart: 0.16, arc: 0.07 }
/** A dealing wrist keeps this far (NDC) left of the action tray: half a drawn hand, the cocked swing and a margin. */
const HAND_CLEAR_OF_TRAY = 0.1 * (HAND_SCALE / 0.66)
/** Half a drawn hand's width on screen (NDC). */
const HAND_HALF_WIDTH = 0.075 * (HAND_SCALE / 0.66)
/** Everything the rig draws must stay clear of the lens plane. */
const MIN_FORWARD = MIN_HAND_DEPTH

export interface FirstPersonHands {
  root: THREE.Group
  right: THREE.Mesh
  left: THREE.Mesh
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
    /** The folded cards' flight to the muck, their skid and their fade (-1: none). */
    muckAt: number
    muckKey: string
    muckSeed: number
    muckFrom: Array<{ position: THREE.Vector3; quaternion: THREE.Quaternion }>
    muckLand: THREE.Vector3
  }
  /** A soft contact shadow under each hand (right, left), lying in the table's plane: the hands sit on the rail instead of floating over it. */
  shadows: THREE.Mesh[]
  shadowMaterial: THREE.MeshBasicMaterial
  /**
   * Each hand's cast shadow (right, left): the hand's own shape, laid flat on the rail away from the
   * lamp, so fingers throw finger-shaped shadows (the soft blob above is only the dark under the palm).
   */
  casts: THREE.Mesh[]
  castMaterial: THREE.MeshBasicMaterial
  /** The soft dark under the two hole cards while they lie on the rail. */
  cardsShadow: THREE.Mesh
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
  layoutTarget: { dealRightX: number; dealLeftX: number; restRightX: number; restLeftX: number }
  /** The hands were hidden last frame (they ease back in). */
  wasHidden: boolean
  winnerSince: number
  /** Last frame's peek state and when it last flipped: the pick-up and put-down are eased for a moment after. */
  peekWas: boolean
  peekChangedAt: number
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
  debugForce: { cue: ThreeActionCue; elapsedMs: number; winnerSeconds?: number; flickSeconds?: number; offTurn?: boolean; turn?: boolean } | null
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
    cuff: new THREE.Color('#f4efe6'),
  }
  const geometry = buildHandGeometry()
  const material = createHandMaterial(colors)
  const hull = createHandHullMaterial()
  const hulls: THREE.Mesh[] = []
  const makeHand = (mirror: boolean) => {
    const mesh = new THREE.Mesh(geometry, material)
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
  for (const card of cards) {
    // Just the card: no contact shadow on the felt.
    card.shadowMesh.visible = false
    // Held up, a face is turned away from the lamp over the table: lift it to the top of the
    // cards' light band (the clamp in cardMeshes keeps it from blowing out), so it reads at a glance.
    card.faceMaterial.emissive.setScalar(0.4)
    bendable.push(makeBendable(card))
    card.group.visible = false
    card.group.renderOrder = 10
    card.group.traverse(object => {
      object.frustumCulled = false
      object.castShadow = false
      object.receiveShadow = false
    })
    root.add(card.group)
  }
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
    const cast = new THREE.Mesh(geometry, index === 0 ? castMaterial : castMaterial.clone())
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
  const hands: FirstPersonHands = {
    shadows,
    shadowMaterial,
    casts,
    castMaterial,
    cardsShadow,
    root,
    right,
    left,
    geometry,
    material,
    hull,
    hulls,
    colors,
    colorKey: '',
    cards,
    bendable,
    hole: {
      key: '', foldedKey: '', foldSeenAt: -1, row: null, rowAt: -1, host: null, up: 0, faces: [], facesOn: false, bend: -1,
      muckAt: -1, muckKey: '', muckSeed: 0,
      muckFrom: [0, 1].map(() => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() })),
      muckLand: new THREE.Vector3(),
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
    layoutTarget: { dealRightX: DEAL_RIGHT_X, dealLeftX: DEAL_LEFT_X, restRightX: REST_X, restLeftX: -REST_X },
    wasHidden: true,
    winnerSince: -1,
    peekWas: false,
    peekChangedAt: Number.NEGATIVE_INFINITY,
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
  if (DEV_HOOKS) hands.dev = { hold: HOLD, shield: SHIELD, peek: PEEK_CARDS, grip: GRIP, shown: CARDS_SHOWN, rail: CARDS_ON_RAIL, shape: REAL_HOLD, fist: REAL_FIST, muck: MUCK }
  hands.input.anchors = hands.anchors
  root.visible = false
  return hands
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
    .then(gltf => {
      if (hands.disposed || hands.realisticGeneration !== generation) return
      const source = createRealisticHandSource(gltf.scene)
      if (!source) {
        hands.realisticFailed = true
        return
      }
      const shapes = getHandShapePoses()
      // The same gestures, with a real hand's resting fan, curl and thumb.
      const geometry = buildRealisticHandGeometry(source, [...realisticHandShapes(shapes), realisticHoldShape(shapes)], realisticShapeReference(shapes))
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
        hands.geometry = geometry
        hands.material = material
        for (const mesh of [hands.right, hands.left]) {
          mesh.geometry = geometry
          mesh.material = material
          mesh.updateMorphTargets()
        }
        for (const ink of [...hands.hulls, ...hands.casts]) {
          ink.geometry = geometry
          ink.updateMorphTargets()
        }
        setActiveRealisticHand({ person, source, relaxed: shapes[0]!, occlusion: geometry.userData.occlusion as Float32Array | undefined })
        hands.realisticReady = true
        // Dev: re-pose the hand shapes in place (tune REAL_HOLD from the console, then call this).
        if (DEV_HOOKS && hands.dev) hands.dev.rebuild = () => {
          const next = buildRealisticHandGeometry(source, [...realisticHandShapes(shapes), realisticHoldShape(shapes)], realisticShapeReference(shapes), geometry.userData.occlusion as Float32Array | undefined)
          for (const mesh of [hands.right, hands.left, ...hands.hulls, ...hands.casts]) {
            mesh.geometry = next
            mesh.updateMorphTargets()
          }
          hands.geometry.dispose()
          hands.geometry = next
        }
      }
      if (!hands.linkBeforeSwap) {
        swap()
        return
      }
      // Same geometry, material and shadow flags as the drawn hands: the same program.
      const probe = new THREE.Mesh(geometry, material)
      probe.castShadow = hands.right.castShadow
      probe.receiveShadow = hands.right.receiveShadow
      // (And the cast shadow's program for this geometry: its morph count differs from the drawn hand's.)
      const castProbe = new THREE.Mesh(geometry, hands.castMaterial)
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

export interface BendableCard {
  geometries: THREE.BufferGeometry[]
  base: Float32Array[]
}

/** Gives a card its own copy of the card geometry (face, back, edge), so it can be bent without bending every card on the table. */
function makeBendable(card: CardMesh): BendableCard {
  const out: BendableCard = { geometries: [], base: [] }
  card.group.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || mesh === card.shadowMesh) return
    const geometry = mesh.geometry.clone()
    geometry.userData = {}
    mesh.geometry = geometry
    out.geometries.push(geometry)
    out.base.push(Float32Array.from(geometry.getAttribute('position').array as ArrayLike<number>))
  })
  return out
}

/** The peek pick-up and put-down: the hands follow at this share of their usual speed, easing back to full over this long. */
const PEEK_EASE_RATE = 0.4
const PEEK_EASE_SECONDS = 0.5
/** The put-down starts at this multiple of the hands' usual speed, back to normal over this long. */
const PEEK_DOWN_RATE = 1.7
const PEEK_DOWN_SECONDS = 0.22
/**
 * How far into the hold (0 on the rail, 1 held up) the hand must have the cards before their faces
 * are printed: the reveal follows the lift (they come up edge on and turn to the eye already
 * printed), and is never ahead of it. It only ever delays a face; nothing can show one earlier.
 */
const PEEK_FACE_AT_HOLD = 0.1

/**
 * Bends a hole card's near end up (0 = flat on the rail, 1 = as it is looked at). Unit card space:
 * face on +Y, top edge at -Z. The card lies face down, so its near end is +Z and "up" is -Y; the
 * far part stays flat, then a true arc (constant radius), then a straight run to the edge.
 */
export function bendCard(card: BendableCard, amount: number, share: number) {
  const tune = PEEK_CARDS
  const length = CARD_ASPECT * tune.curl
  const start = CARD_ASPECT / 2 - length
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
      const along = z - start
      if (along <= 0 || amount <= 0) {
        array[at + 1] = y
        array[at + 2] = z
        continue
      }
      // (+x in card space is the far side from the thumb once the card is face down.)
      const most = full * amount * share * (1 - tune.twist * (x + 0.5))
      const arc = radius * most
      const angle = along < arc ? along / radius : most
      const run = along < arc ? 0 : along - arc
      const sin = Math.sin(angle)
      const cos = Math.cos(angle)
      array[at + 1] = -radius * (1 - cos) - run * sin + y * cos
      array[at + 2] = start + radius * sin + run * cos + y * sin
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
  })
}

/** Contact shadow under a hand: darkest under the palm, gone by the edge of the quad. */
function createContactShadowMaterial() {
  const size = 64
  let texture: THREE.Texture | null = null
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext('2d')
    if (context) {
      const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
      gradient.addColorStop(0, 'rgba(255,255,255,1)')
      gradient.addColorStop(0.45, 'rgba(255,255,255,0.62)')
      gradient.addColorStop(0.8, 'rgba(255,255,255,0.14)')
      gradient.addColorStop(1, 'rgba(255,255,255,0)')
      context.fillStyle = gradient
      context.fillRect(0, 0, size, size)
      texture = new THREE.CanvasTexture(canvas)
    }
  }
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
    depthTest: false,
    side: THREE.DoubleSide,
    fog: false,
  })
}

/**
 * A hand's cast shadow: the hand mesh itself, flattened onto the rail (see applyHandCast). Flat near
 * black, blended like the contact blob and drawn before the hands with no depth test (the rail is a
 * padded curve, not the plane the shadow lies in). The forearm's share fades out: its shadow would
 * otherwise run down the front of the table.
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
    depthTest: false,
    side: THREE.DoubleSide,
    fog: false,
  })
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vCastFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCastFade = 1.0 - smoothstep(-0.02, 0.085, position.z);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vCastFade;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vCastFade;')
  }
  material.customProgramCacheKey = () => 'first-person-hand-cast-shadow-v1'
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
const castPoint = new THREE.Vector3()
const castFingers = new THREE.Vector3()
const castProjection = new THREE.Matrix4()

/**
 * Lays a hand's cast shadow: the hand's own (posed, morphed) mesh projected along the lamp's light
 * onto the table's plane just under the palm. Same fade as the contact blob: gone when the hand is
 * in the air or holding the cards up.
 */
function applyHandCast(cast: THREE.Mesh, mesh: THREE.Mesh, pose: HandPose, camera: THREE.Camera) {
  const lifted = (pose.y - MAX_REACH_Y) / 0.08
  const grounded = 1 - (lifted <= 0 ? 0 : lifted >= 1 ? 1 : lifted * lifted * (3 - 2 * lifted))
  const strength = grounded * (pose.show < 1 ? Math.max(0, pose.show) : 1) * (1 - clamp(pose.hold, 0, 1))
  cast.visible = mesh.visible && strength > 0.02
  if (!cast.visible) return
  // World up, and "toward the player along the table", in the camera's frame (the hands' parent).
  castNormal.set(0, 1, 0).applyQuaternion(shadowQuat.copy(camera.quaternion).invert())
  castBack.set(0, 0, 1).addScaledVector(castNormal, -castNormal.z).normalize()
  castSide.crossVectors(castNormal, castBack).normalize()
  const inward = mesh.position.x > 0 ? 1 : -1
  castLight.copy(castNormal).multiplyScalar(-1).addScaledVector(castBack, CAST_LIGHT.back).addScaledVector(castSide, -inward * CAST_LIGHT.inward).normalize()
  // The plane: the table's, at the height the palm rests on.
  castFingers.set(0, 0, -1).applyQuaternion(mesh.quaternion)
  castPoint.copy(mesh.position).addScaledVector(castFingers, 0.05 * HAND_SCALE).addScaledVector(castNormal, -0.03 * HAND_SCALE)
  const d = castLight.dot(castNormal)
  const k = castPoint.dot(castNormal) / d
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
  ;(cast.material as THREE.MeshBasicMaterial).opacity = HAND_CAST_OPACITY * strength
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
const shadowBasis = new THREE.Matrix4()
const shadowQuat = new THREE.Quaternion()

/**
 * Lays a hand's contact shadow in the table's plane (world up, seen from the
 * camera the hands ride on), under the palm and turned with the fingers. It
 * fades as the hand leaves the table (fists in the air on a win) and narrows
 * under a hand standing on its edge.
 */
function applyHandShadow(shadow: THREE.Mesh, mesh: THREE.Mesh, pose: HandPose, camera: THREE.Camera) {
  // Above the line a pushing hand never passes, the hand is in the air.
  const lifted = (pose.y - MAX_REACH_Y) / 0.08
  const grounded = 1 - (lifted <= 0 ? 0 : lifted >= 1 ? 1 : lifted * lifted * (3 - 2 * lifted))
  // (A hand holding the cards up is off the rail too.)
  const strength = grounded * (pose.show < 1 ? Math.max(0, pose.show) : 1) * (1 - clamp(pose.hold, 0, 1))
  shadow.visible = mesh.visible && strength > 0.02
  if (!shadow.visible) return
  // World up in the camera's own frame (the hands' parent).
  shadowQuat.copy(camera.quaternion).invert()
  shadowUp.set(0, 1, 0).applyQuaternion(shadowQuat)
  // The fingers' direction, flattened into the table plane.
  shadowFingers.set(0, 0, -1).applyQuaternion(mesh.quaternion)
  shadowForward.copy(shadowFingers).addScaledVector(shadowUp, -shadowForward.dot(shadowUp))
  if (shadowForward.lengthSq() < 1e-6) shadowForward.set(0, 0, -1).addScaledVector(shadowUp, shadowUp.z)
  shadowForward.normalize()
  shadowRight.crossVectors(shadowForward, shadowUp).normalize()
  shadowBasis.makeBasis(shadowRight, shadowUp, shadowForward.clone().negate())
  shadow.quaternion.setFromRotationMatrix(shadowBasis)
  // Under the palm (along the drawn fingers, not the flattened ones: the plane is seen at a
  // grazing angle, where a step along it barely moves on screen), a touch toward the player:
  // the bulb hangs ahead of the hero.
  // (Low enough to lie on the rail under the hand: nearer the hand it drew as a blob beside it.)
  shadow.position.copy(mesh.position).addScaledVector(shadowFingers, 0.05 * HAND_SCALE).addScaledVector(shadowUp, -0.034 * HAND_SCALE).addScaledVector(shadowForward, -0.012 * HAND_SCALE)
  // A hand on its edge (cupping the cards, a fist) covers a narrower strip.
  const onEdge = Math.min(1, Math.abs(pose.roll) / 0.9)
  shadow.scale.set(HAND_SHADOW_WIDTH * HAND_SCALE * (1 - 0.45 * onEdge), 1, HAND_SHADOW_LENGTH * HAND_SCALE)
  ;(shadow.material as THREE.MeshBasicMaterial).opacity = HAND_SHADOW_OPACITY * strength
}

/** Resting hands sit this far from the lens; the ink width is sized for it. */
const HAND_DEPTH_FOR_INK = 0.72

const scratchPoint = new THREE.Vector3()
const VIEW_AXIS = new THREE.Vector3(0, 0, 1)
const tiltQuat = new THREE.Quaternion()
const clamp = (value: number, min: number, max: number) => (value < min ? min : value > max ? max : value)

function applyHand(mesh: THREE.Mesh, pose: HandPose, side: 1 | -1, tanHalf: number, aspect: number, visible: boolean) {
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
    const holds = influences.length > HAND_HOLD_MORPH
    const hold = clamp(pose.hold, 0, 1)
    // The hold is a shape of its own on a real hand; the drawn hand makes do with a loose pinch.
    influences[HAND_MORPH.fist] = holds ? pose.fist : pose.fist + 0.2 * hold
    influences[HAND_MORPH.open] = pose.open
    influences[HAND_MORPH.pinch] = holds ? pose.pinch : pose.pinch + 0.35 * hold
    influences[HAND_MORPH.flutter] = pose.flutter
    if (holds) influences[HAND_HOLD_MORPH] = hold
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
 * Seats the gripping hand on the looked-at cards (see GRIP): as the hold comes in, the hand leaves
 * its screen-space pose for a place measured from the cards themselves, in the rail's own frame.
 */
function applyGrip(hands: FirstPersonHands, camera: THREE.Camera, tanHalf: number, aspect: number) {
  const mesh = hands.right
  const hold = mesh.visible ? smoothstep01(hands.shown.right.hold) : 0
  if (hold <= 0.001) return
  const anchors = hands.anchors
  const tune = GRIP
  railQuat.copy(camera.quaternion).invert()
  railUp.set(0, 1, 0).applyQuaternion(railQuat)
  railForward.set(0, 0, -1).addScaledVector(railUp, railUp.z).normalize()
  railRight.crossVectors(railForward, railUp).normalize()
  const prop = PEEK_CARDS.prop
  peekForward.copy(railForward).multiplyScalar(Math.cos(prop)).addScaledVector(railUp, Math.sin(prop))
  peekUp.copy(railUp).multiplyScalar(Math.cos(prop)).addScaledVector(railForward, -Math.sin(prop))
  const depth = anchors.holdDepth > 0 ? anchors.holdDepth : HOLD_DEPTH
  gripPos.set(anchors.cardsX * depth * tanHalf * aspect, getPeekY(anchors) * depth * tanHalf, -depth)
    .addScaledVector(railRight, tune.right)
    .addScaledVector(peekForward, tune.forward)
    .addScaledVector(peekUp, tune.up)
  // Fingers across the cards (toward the left, a little toward the far side, tips pressed down); palm down, rolled toward the player.
  gripFingers.copy(railRight).multiplyScalar(-Math.cos(tune.turn)).addScaledVector(peekForward, Math.sin(tune.turn)).addScaledVector(peekUp, -tune.dip).normalize()
  gripSide.crossVectors(gripFingers, peekUp).normalize()
  gripPalm.crossVectors(gripFingers, gripSide).normalize()
  // (gripSide: toward the little finger, the far side; gripPalm: out of the palm, down.)
  gripPalm.applyAxisAngle(gripFingers, -tune.lean)
  gripSide.crossVectors(gripPalm, gripFingers).normalize()
  gripBasis.makeBasis(gripSide, gripPalm.negate(), gripFingers.negate())
  gripQuat.setFromRotationMatrix(gripBasis)
  mesh.position.lerp(gripPos, hold)
  mesh.quaternion.slerp(gripQuat, hold)
}

const railUp = new THREE.Vector3()
const railForward = new THREE.Vector3()
const railRight = new THREE.Vector3()
const railQuat = new THREE.Quaternion()
const cardBasis = new THREE.Matrix4()
const cardX = new THREE.Vector3()
const cardY = new THREE.Vector3()
const cardZ = new THREE.Vector3()
const peekForward = new THREE.Vector3()
const peekUp = new THREE.Vector3()
const downPos = new THREE.Vector3()
const downQuat = new THREE.Quaternion()
const upQuat = new THREE.Quaternion()
const heldPos = new THREE.Vector3()
const heldQuat = new THREE.Quaternion()
const heldScale = new THREE.Vector3()
const tossPos = new THREE.Vector3()
const tossQuat = new THREE.Quaternion()
const smoothstep01 = (value: number) => {
  const t = clamp(value, 0, 1)
  return t * t * (3 - 2 * t)
}

/**
 * Places the hero's two hole cards. They are real cards in the hands' own space: lying on the
 * rail under the left hand's fingers (face down while they are concealed), drawn in and bent up
 * at their near end while the right hand grips them for a look (see PEEK_CARDS), propped face up
 * once the hand is over (CARDS_SHOWN), and riding the fold's toss.
 * `show` says which of the two are on the table at all (dealt, not folded away).
 */
function applyCards(hands: FirstPersonHands, camera: THREE.Camera, tanHalf: number, aspect: number, show: readonly [boolean, boolean], time: number) {
  const pose = hands.shown.cards
  const anchors = hands.anchors
  const hole = hands.hole
  const held = hands.right.visible ? smoothstep01(hands.shown.right.hold) : 0
  const mucking = hole.muckAt >= 0
  const toss = pose.visible && !mucking ? clamp(pose.toss, 0, 1) : 0
  // The rail's plane, as the camera sees it (the hands' parent is the camera).
  railQuat.copy(camera.quaternion).invert()
  railUp.set(0, 1, 0).applyQuaternion(railQuat)
  railForward.set(0, 0, -1).addScaledVector(railUp, railUp.z).normalize()
  railRight.crossVectors(railForward, railUp).normalize()
  // The cards' near end bends up as the thumb lifts it (their own geometry: re-bent only while the hold changes).
  const bend = Math.round(held * 32) / 32
  if (bend !== hole.bend) {
    hole.bend = bend
    hands.bendable.forEach((card, index) => bendCard(card, bend, index === 0 ? 1 : PEEK_CARDS.under))
  }
  const up = hole.up
  const tune = PEEK_CARDS
  const width = HOLE_CARD_WIDTH
  const muckT = mucking ? time - hole.muckAt : -1
  let muckFade = 0
  if (mucking) {
    // Where the muck is, in the hands' own (camera) space, this frame.
    muckLocal.copy(hole.muckLand)
    camera.worldToLocal(muckLocal)
    muckFade = smoothstep01((muckT - MUCK.fly - MUCK.skid - MUCK.rest) / MUCK.fade)
  }
  for (let index = 0; index < 2; index += 1) {
    const card = hands.cards[index]
    if (!card) continue
    const dir = index === 0 ? -1 : 1
    const visible = show[index]! || toss > 0 || (mucking && muckFade < 1)
    card.group.visible = visible
    if (!visible) continue
    const group = card.group
    // Lying on the rail the cards are drawn before the hands' shadows, which then fall across them
    // (the fingers rest on them); in the hand or in the air they are drawn after, clear of any shadow.
    group.renderOrder = held < 0.02 && !mucking && toss < 0.001 ? 8 : 10
    if (mucking) {
      // Thrown low and flat, spinning; they touch down, skid on toward the middle of the table
      // while slipping apart, lie there a moment (face down, like every mucked hand) and fade.
      const from = hole.muckFrom[index]!
      const fly = clamp(muckT / MUCK.fly, 0, 1)
      const k = clamp((muckT - MUCK.fly) / MUCK.skid, 0, 1)
      const slide = 1 - (1 - k) * (1 - k) * (1 - k)
      const turn = (hole.muckSeed < 0.5 ? -1 : 1) * (1.1 + 0.9 * ((hole.muckSeed * 5.17) % 1))
      const spin = turn * (fly * 0.7 + slide * 0.3) + dir * 0.4 * slide + dir * 0.12
      cardX.copy(railRight).multiplyScalar(Math.cos(spin)).addScaledVector(railForward, Math.sin(spin))
      cardZ.crossVectors(cardX, railUp)
      cardBasis.makeBasis(cardY.copy(cardX).negate(), heldScale.copy(railUp).negate(), cardZ)
      tossQuat.setFromRotationMatrix(cardBasis)
      tossPos.copy(muckLocal)
        .addScaledVector(railForward, MUCK.slide * slide)
        .addScaledVector(railRight, dir * 0.5 * MUCK.apart * (0.35 + 0.65 * slide) - 0.1 * slide)
        .addScaledVector(railUp, index * 0.012)
      // The flight covers the ground at a steady pace and drops in at the end.
      group.position.lerpVectors(from.position, tossPos, fly)
      group.position.addScaledVector(railUp, Math.sin(fly * Math.PI) * MUCK.arc * (1 + 0.6 * (1 - fly)))
      group.quaternion.slerpQuaternions(from.quaternion, tossQuat, smoothstep01(fly * 1.6))
      group.scale.setScalar(width + (MUCK.width - width) * fly)
      setCardFade(card, muckFade)
      continue
    }
    setCardFade(card, 0)
    // On the rail: side by side, overlapped, a little askew; the second card lies on the first.
    const depth = CARDS_ON_RAIL.depth
    downPos.set(anchors.cardsX * depth * tanHalf * aspect, CARDS_ON_RAIL.y * depth * tanHalf, -depth)
      .addScaledVector(railRight, dir * 0.5 * CARDS_ON_RAIL.shift * width)
      .addScaledVector(railForward, dir * 0.006)
      // (The left card lies on the right one: bent up, the lower card is the nearer, and its index must not cover the other's.)
      .addScaledVector(railUp, (1 - index) * 0.0018)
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
        .addScaledVector(cardY, index * 0.0018)
      downPos.lerp(heldPos, smoothstep01(up))
      // A card turning over lifts off the rail on its way round.
      downPos.addScaledVector(railUp, Math.sin(up * Math.PI) * 0.5 * width)
    }
    group.position.copy(downPos)
    group.quaternion.copy(downQuat)
    let scale = width
    if (held > 0.001) {
      // Looked at: still face down and flat in the rail's plane, drawn in toward the player so the
      // index reads; the fold line of the bend sits on the peek spot, the lower (right) card nearer the eye.
      const depth = anchors.holdDepth > 0 ? anchors.holdDepth : HOLD_DEPTH
      const skew = dir * 0.5 * tune.skew
      // (The pair's own plane: the rail's, its far end propped up a little.)
      peekForward.copy(railForward).multiplyScalar(Math.cos(tune.prop)).addScaledVector(railUp, Math.sin(tune.prop))
      peekUp.copy(railUp).multiplyScalar(Math.cos(tune.prop)).addScaledVector(railForward, -Math.sin(tune.prop))
      cardX.copy(railRight).multiplyScalar(Math.cos(skew)).addScaledVector(peekForward, Math.sin(skew))
      cardZ.crossVectors(cardX, peekUp)
      cardBasis.makeBasis(cardY.copy(cardX).negate(), heldScale.copy(peekUp).negate(), cardZ)
      heldQuat.setFromRotationMatrix(cardBasis)
      heldPos.set(anchors.cardsX * depth * tanHalf * aspect, getPeekY(anchors) * depth * tanHalf, -depth)
        .addScaledVector(railRight, dir * 0.5 * tune.shift * width)
        .addScaledVector(peekForward, (0.5 - tune.curl) * CARD_ASPECT * width + (1 - index) * 0.0018)
        .addScaledVector(peekUp, (1 - index) * 0.0018)
      group.position.lerp(heldPos, held)
      group.quaternion.slerp(heldQuat, held)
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
      group.position.lerp(tossPos, toss)
      group.quaternion.slerp(tossQuat, toss)
      scale = width * (1 + (TOSS_CARD_SCALE * pose.scale - 1) * toss)
    }
    group.scale.setScalar(scale)
  }
  // The pair's own soft shadow on the rail leather (gone as they are picked up, thrown or turned over).
  const pairShadow = hands.cardsShadow
  const onRail = show[0] && show[1] && !mucking ? (1 - held) * (1 - toss) * (1 - smoothstep01(up * 2)) : 0
  pairShadow.visible = onRail > 0.02
  if (pairShadow.visible) {
    const depth = CARDS_ON_RAIL.depth
    pairShadow.position.set(anchors.cardsX * depth * tanHalf * aspect, CARDS_ON_RAIL.y * depth * tanHalf, -depth)
      .addScaledVector(railForward, -0.012 * width / HOLE_CARD_WIDTH)
      .addScaledVector(railUp, -0.002)
    cardBasis.makeBasis(railRight, railUp, cardZ.copy(railForward).negate())
    pairShadow.quaternion.setFromRotationMatrix(cardBasis)
    pairShadow.scale.set(width * (1.55 + CARDS_ON_RAIL.shift), 1, width * CARD_ASPECT * 1.5)
    ;(pairShadow.material as THREE.MeshBasicMaterial).opacity = 0.42 * onRail
  }
}

const muckLocal = new THREE.Vector3()
const muckRay = new THREE.Vector3()

/** Fades a hole card out (0 = solid): its two printed sides go transparent, its thin edge just goes. */
function setCardFade(card: CardMesh, fade: number) {
  const fading = fade > 0.001
  if (!fading && !card.group.userData.faded) return
  card.group.userData.faded = fading
  for (const material of [card.faceMaterial, card.backMaterial]) {
    if (material.transparent !== fading) {
      material.transparent = fading
      material.depthWrite = !fading
      material.needsUpdate = true
    }
    material.opacity = fading ? 1 - fade : 1
  }
  card.group.children.forEach(child => {
    if (child !== card.faceMesh && child !== card.backMesh && child !== card.shadowMesh) child.visible = !fading
  })
}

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
  hole.muckLand.copy(camera.position).addScaledVector(muckRay, clamp(reach, 0.5, 40))
}

/**
 * The hero's cards are drawn in the room: the flat cards of the DOM row are not painted while
 * they are (the row itself stays, for its size and for the click and key that look at the cards).
 * The rule that hides them lives in app/styles/card-peek.css (`.table-scene[data-hero-cards3d]`).
 */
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
}

/** A wager's flight endpoints and the way its chips are laid out around them (WagerRuntime satisfies this structurally). */
export interface HeroWagerLike {
  start: THREE.Vector3
  target: THREE.Vector3
  /** The chip columns are turned this much about the vertical (they face along the betting line). */
  yaw?: number
  layoutCount?: number
  chipBasePositions?: ReadonlyArray<{ x: number; z: number }>
}

export interface HeroHandsSceneLike {
  camera: THREE.PerspectiveCamera
  seats: ReadonlyMap<string, HeroHandsSeatLike>
  wagers: ReadonlyMap<string, HeroWagerLike>
  firstPersonDrink: { root: { visible: boolean } }
  pranks: {
    firstPerson: { root: { visible: boolean } }
    flicks: ReadonlyMap<string, { fromHero: boolean; startedAt: number }>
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
  hero: { id: string; avatarProfile: { skinColor: string; sleeveColor: string; realisticPerson?: RocketboxAvatarModelId } } | null
  /** The camera is the hero's eyes (not the full-table spectator view). */
  firstPerson: boolean
  /** It is the hero's turn to act. */
  turn?: boolean
  /** The hero's hole cards (empty: none dealt). */
  cards?: ReadonlyArray<CardFace>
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
function measureLayout(hands: FirstPersonHands, frame: HeroHandsFrame, tanHalf: number) {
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
  const clearance = 84 * handPx
  // Left hand just left of the cards; right hand just right of them, tucked toward the tray when it
  // is close but never under the cards (a hand half under the card row is a ghost, one half under the
  // tray's glass is still seen).
  // The left hand lies with its fingers on the hole cards (they are in the room, on the rail, not an overlay).
  hands.layoutTarget.restLeftX = clamp(toNdcX((cardsLeft + cardsRight) / 2 - CARDS_ON_RAIL.restLeftPx * handPx), -0.6, -0.08)
  // Looked at, the pair is as wide as the cards' spot: near enough for that, never too near the lens.
  const pairNdc = ((cardsRight - cardsLeft) * HOLD.size / height) * 2
  anchors.holdDepth = clamp((HOLE_CARD_WIDTH * (1 + PEEK_CARDS.shift)) / Math.max(1e-3, pairNdc * tanHalf), MIN_HAND_DEPTH, 0.62)
  anchors.trayLeftX = trayLeft < width ? toNdcX(trayLeft) : 2
  anchors.aspect = width / Math.max(1, height)
  hands.layoutTarget.restRightX = clamp(toNdcX(clamp(trayLeft - 70 * handPx, cardsRight + 52 * handPx, cardsRight + clearance)), 0.12, 0.6)
}

function projectToNdc(point: THREE.Vector3, camera: THREE.Camera, out: { x: number; y: number }) {
  scratchPoint.copy(point).project(camera)
  // A point behind the lens projects to nonsense: keep it on screen.
  out.x = clamp(scratchPoint.x, -1, 1)
  out.y = clamp(scratchPoint.y, -1, 1)
}

const ndc = { x: 0, y: 0 }
const scratchPile = new THREE.Vector3()
const pileOffset = new THREE.Vector3()

/** Where the middle of a wager's chips sits relative to its origin (world, metres), the columns' yaw applied. */
export function getPileOffset(wager: HeroWagerLike, out: THREE.Vector3): THREE.Vector3 {
  const bases = wager.chipBasePositions
  const count = Math.min(wager.layoutCount ?? 0, bases?.length ?? 0)
  if (!bases || count <= 0) return out.set(0, 0, 0)
  let cx = 0
  let cz = 0
  for (let index = 0; index < count; index += 1) {
    cx += bases[index]!.x
    cz += bases[index]!.z
  }
  cx /= count
  cz /= count
  const yaw = wager.yaw ?? 0
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  return out.set(cx * cos + cz * sin, 0, -cx * sin + cz * cos)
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
  const hands = scene.firstPersonHands
  const heroSeat = frame.hero ? scene.seats.get(frame.hero.id) : undefined
  const dt = Math.min(0.1, Math.max(0, frame.time - hands.lastTime))
  hands.lastTime = frame.time
  const active = Boolean(heroSeat && frame.hero && frame.firstPerson && !heroSeat.passedOut && !(DEV_HOOKS && hands.forceHide))
  if (!active || !heroSeat || !frame.hero) {
    hands.root.visible = false
    hands.wasHidden = true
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
    hands.hole.muckAt = -1
    setHoleFaces(hands, false)
    setDomCardsHidden(hands, hands.hole.host, false)
    return
  }

  const lensTanHalf = Math.tan(THREE.MathUtils.degToRad(scene.camera.fov / 2))
  if (frame.time - hands.measureAt > 0.35 || hands.wasHidden) {
    hands.measureAt = frame.time
    measureLayout(hands, frame, lensTanHalf)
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
  const wager = scene.wagers.get(frame.hero.id)
  if (wager) {
    // The pile is a few columns spread around the wager's origin: the hand pushes the pile where it is drawn, not its origin.
    getPileOffset(wager, pileOffset)
    projectToNdc(scratchPile.copy(wager.start).add(pileOffset), camera, ndc)
    anchors.stackX = ndc.x
    anchors.stackY = ndc.y
    projectToNdc(scratchPile.copy(wager.target).add(pileOffset), camera, ndc)
    anchors.betX = ndc.x
    anchors.betY = ndc.y
  }

  const input = hands.input
  const nowMs = frame.time * 1000
  const forced = DEV_HOOKS ? hands.debugForce : null
  if (forced) {
    input.cue = forced.cue
    input.elapsedMs = forced.elapsedMs
    input.peeking = false
    input.winnerSeconds = forced.winnerSeconds ?? -1
    input.flickSeconds = forced.flickSeconds ?? -1
  } else {
    const snapshot = getActionPlaybackSnapshot(heroSeat.playback, nowMs)
    input.cue = snapshot.cue
    input.elapsedMs = snapshot.elapsedMs
    input.peeking = heroSeat.peeking
    if (heroSeat.winner) {
      if (hands.winnerSince < 0) hands.winnerSince = frame.time
      input.winnerSeconds = frame.time - hands.winnerSince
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
  const profile = getPokerActionMotionProfile(input.cue, {
    actionKey: heroSeat.actionKey,
    playerId: heroSeat.playerId,
    wagerIntensity: heroSeat.wagerIntensity,
  })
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
  const faces = frame.cards ?? NO_CARDS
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
  const revealed = row !== null && !concealable && !rowFolded && !tucked
  const looking = hasCards && peekingNow
  input.peeking = looking
  // (While looking, the faces also wait for the hand to have actually started lifting them: shown.right.hold
  // is last frame's drawn pose. With reduced motion the pose snaps, so they are there on the next frame.)
  const lifted = hands.shown.right.hold > PEEK_FACE_AT_HOLD
  setHoleFaces(hands, hasCards && ((looking && lifted) || revealed))
  let landed = 2
  const gate = row?.parentElement?.dataset.dealGate
  if (gate === 'pending') landed = row!.querySelectorAll('.own-card-slot.is-landed').length
  holeShow[0] = hasCards && landed > 0
  holeShow[1] = hasCards && landed > 1
  input.hasCards = hasCards && landed > 1
  input.cardsUp = revealed
  input.leftAway = scene.firstPersonDrink.root.visible || scene.pranks.firstPerson.root.visible
  if (!frame.reducedMotion && (input.deal || (input.cue !== 'ready' && input.elapsedMs < 3000))) trackPotLabel(hands, frame)
  evaluateHeroHands(input, hands.target)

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
  // Picking the cards up and setting them down is unhurried: for a moment after the peek starts or
  // starts the hands follow at about half speed (the faces are printed once the lift is under way, see above).
  if (looking !== hands.peekWas) {
    hands.peekWas = looking
    hands.peekChangedAt = frame.time
  }
  const sincePeek = frame.time - hands.peekChangedAt
  // Setting them down is the other way round: the faces are gone the instant the look ends (the
  // rule above), so the hand turns the cards away briskly at first instead of holding their backs up.
  const peekEase = !(input.cue !== 'ready' && input.elapsedMs < 1200) && sincePeek < PEEK_EASE_SECONDS
    ? looking
      ? PEEK_EASE_RATE + (1 - PEEK_EASE_RATE) * smoothstep01(sincePeek / PEEK_EASE_SECONDS)
      : 1 + (PEEK_DOWN_RATE - 1) * (1 - smoothstep01(sincePeek / PEEK_DOWN_SECONDS))
    : 1
  followHandPose(shown.right, hands.target.right, dt * peekEase, snap, hands.velocity.right)
  followHandPose(shown.left, hands.target.left, dt * peekEase, snap, hands.velocity.left)
  const cardsTarget = hands.target.cards
  Object.assign(shown.cards, cardsTarget)
  const upTarget = revealed ? 1 : 0
  hole.up = snap ? upTarget : hole.up + (upTarget - hole.up) * (1 - Math.exp(-dt * 9))
  const mucked = hole.muckAt >= 0 && frame.time - hole.muckAt > MUCK.fly + MUCK.skid + MUCK.rest + MUCK.fade
  if (mucked) hole.muckAt = -1
  // The row's cards stay unpainted while the room draws them, and while they are tucked away
  // after a fold (the row would slide them off face up).
  setDomCardsHidden(hands, host, holeShow[0] || holeShow[1] || cardsTarget.visible || hole.muckAt >= 0 || tucked)

  const lens = camera
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(lens.fov / 2))
  const aspect = lens.aspect
  // Keep the silhouette ink about a pixel and a half wide whatever the window size.
  const renderPx = frame.height * (typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 1.35))
  hands.hull.width.value = getHullWidth(1.5, renderPx, HAND_DEPTH_FOR_INK, tanHalf)
  applyHand(hands.right, shown.right, 1, tanHalf, aspect, true)
  applyHand(hands.left, shown.left, -1, tanHalf, aspect, true)
  applyGrip(hands, camera, tanHalf, aspect)
  applyHandShadow(hands.shadows[0]!, hands.right, shown.right, camera)
  applyHandShadow(hands.shadows[1]!, hands.left, shown.left, camera)
  applyHandCast(hands.casts[0]!, hands.right, shown.right, camera)
  applyHandCast(hands.casts[1]!, hands.left, shown.left, camera)
  applyCards(hands, camera, tanHalf, aspect, holeShow, frame.time)
  // The fold has let go of them: from here they fly to the muck by themselves, and are gone
  // from the hand until the next deal.
  if (cardsTarget.released >= 0 && holeKey && hole.muckKey !== holeKey) {
    startMuck(hands, camera, frame.time, forced ? cardsTarget.released : Math.min(cardsTarget.released, 0.05), holeKey)
    hole.foldedKey = holeKey
  } else if (forced && cardsTarget.released >= 0 && hole.muckAt >= 0) {
    // (Dev: a forced fold sits on a fixed clock, and so does its toss.)
    hole.muckAt = frame.time - cardsTarget.released
  }
}

/** Paints the hole cards' faces on their meshes, or takes them off (the back's art on both sides). */
function setHoleFaces(hands: FirstPersonHands, on: boolean) {
  const hole = hands.hole
  const show = on && hole.faces.length >= 2
  if (hole.facesOn === show) return
  hole.facesOn = show
  hands.cards.forEach((card, index) => setCardFace(card, show ? hole.faces[index]! : null))
}

const NO_CARDS: ReadonlyArray<CardFace> = []
const holeShow: [boolean, boolean] = [false, false]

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
