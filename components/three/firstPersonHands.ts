import * as THREE from 'three'
import { createCardMesh, disposeCardMesh, type CardMesh } from './cardMeshes'
import {
  createHeroHandsAnchors,
  createHeroHandsPose,
  DEAL_LEFT_X,
  DEAL_RIGHT_X,
  evaluateHeroHands,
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
  setActiveRealisticHand,
} from './firstPersonHandRealistic'
import { getPokerActionMotionProfile } from './pokerActionPose'
import type { ThreeActionCue } from './tableViewModel'

/**
 * The hero's own forearms and hands, first-person, riding on the camera like
 * the first-person drink. Two draw calls (one merged, morphing hand mesh per
 * hand) plus two toss cards that only exist during a fold. The pose comes from
 * firstPersonHandPose.ts; this file builds the meshes, places them and adapts
 * the room's seat/wager/prank state into the pose input.
 */

const CARD_WIDTH = 0.082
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
  /** A soft contact shadow under each hand (right, left), lying in the table's plane: the hands sit on the rail instead of floating over it. */
  shadows: THREE.Mesh[]
  shadowMaterial: THREE.MeshBasicMaterial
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
  debugForce: { cue: ThreeActionCue; elapsedMs: number; peeking?: boolean; winnerSeconds?: number; flickSeconds?: number } | null
}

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
  const cards = [createCardMesh(CARD_WIDTH), createCardMesh(CARD_WIDTH)]
  for (const card of cards) {
    // Just the card: no contact shadow on the felt, no printed face (the back is what shows).
    card.shadowMesh.visible = false
    card.faceMesh.visible = false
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
  camera.add(root)
  const hands: FirstPersonHands = {
    shadows,
    shadowMaterial,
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
      const geometry = buildRealisticHandGeometry(source, shapes, shapes[0]!)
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
        for (const ink of hands.hulls) {
          ink.geometry = geometry
          ink.updateMorphTargets()
        }
        setActiveRealisticHand({ person, source, relaxed: shapes[0]! })
        hands.realisticReady = true
      }
      if (!hands.linkBeforeSwap) {
        swap()
        return
      }
      // Same geometry, material and shadow flags as the drawn hands: the same program.
      const probe = new THREE.Mesh(geometry, material)
      probe.castShadow = hands.right.castShadow
      probe.receiveShadow = hands.right.receiveShadow
      hands.linkBeforeSwap(probe, swap)
    })
    .catch(error => {
      if (hands.realisticGeneration === generation) hands.realisticFailed = true
      console.warn('Realistic first-person hands unavailable; keeping the drawn hands.', error)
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

/** How dark the contact shadow gets under a resting hand. */
export const HAND_SHADOW_OPACITY = 0.36
/** The shadow's footprint under a flat hand (metres at life size: across the knuckles, along the fingers). */
const HAND_SHADOW_WIDTH = 0.15
const HAND_SHADOW_LENGTH = 0.2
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
  const strength = grounded * (pose.show < 1 ? Math.max(0, pose.show) : 1)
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
  shadow.position.copy(mesh.position).addScaledVector(shadowFingers, 0.06 * HAND_SCALE).addScaledVector(shadowUp, -0.02 * HAND_SCALE).addScaledVector(shadowForward, -0.012 * HAND_SCALE)
  // A hand on its edge (cupping the cards, a fist) covers a narrower strip.
  const onEdge = Math.min(1, Math.abs(pose.roll) / 0.9)
  shadow.scale.set(HAND_SHADOW_WIDTH * HAND_SCALE * (1 - 0.45 * onEdge), 1, HAND_SHADOW_LENGTH * HAND_SCALE)
  ;(shadow.material as THREE.MeshBasicMaterial).opacity = HAND_SHADOW_OPACITY * strength
}

/** Resting hands sit this far from the lens; the ink width is sized for it. */
const HAND_DEPTH_FOR_INK = 0.72

const scratchPoint = new THREE.Vector3()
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
  mesh.scale.set(side * HAND_SCALE, HAND_SCALE, HAND_SCALE)
  const influences = mesh.morphTargetInfluences
  if (influences) {
    influences[HAND_MORPH.fist] = pose.fist
    influences[HAND_MORPH.open] = pose.open
    influences[HAND_MORPH.pinch] = pose.pinch
    influences[HAND_MORPH.flutter] = pose.flutter
  }
  const ink = mesh.children[0] as THREE.Mesh | undefined
  const inkInfluences = ink?.morphTargetInfluences
  if (inkInfluences && influences) for (let index = 0; index < influences.length; index += 1) inkInfluences[index] = influences[index]!
}

function applyCards(hands: FirstPersonHands, tanHalf: number, aspect: number) {
  const pose = hands.shown.cards
  const [a, b] = hands.cards
  if (!a || !b) return
  a.group.visible = pose.visible
  b.group.visible = pose.visible
  if (!pose.visible) return
  const depth = Math.max(MIN_FORWARD, pose.depth)
  const fan = pose.spread
  const place = (card: CardMesh, dir: number) => {
    card.group.position.set(
      (pose.x + dir * 0.03 * fan) * depth * tanHalf * aspect,
      (pose.y + dir * 0.012 * fan) * depth * tanHalf,
      -depth
    )
    // Back up, lying on the rail seen from above: lean the top away.
    card.group.rotation.set(-Math.PI / 2 + 0.35, pose.yaw, pose.roll + dir * 0.28 * fan, 'ZYX')
    card.group.scale.setScalar(CARD_WIDTH * pose.scale)
  }
  place(a, -1)
  place(b, 1)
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
  let trayLeft = width
  // Overlays the dealing hands must stay clear of: the pot readout and the hero's own bet label.
  let avoidLeft = Number.POSITIVE_INFINITY
  let avoidRight = Number.NEGATIVE_INFINITY
  if (host) {
    const hostRect = host.getBoundingClientRect()
    const cardsEl = host.querySelector('.own-card-row') as HTMLElement | null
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
    }
    const scene = host.closest('.table-scene') ?? host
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
  hands.layoutTarget.restLeftX = clamp(toNdcX(cardsLeft - clearance), -0.6, -0.12)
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
  const active = Boolean(heroSeat && frame.hero && frame.firstPerson && !heroSeat.passedOut && !hands.forceHide)
  if (!active || !heroSeat || !frame.hero) {
    hands.root.visible = false
    hands.wasHidden = true
    hands.winnerSince = -1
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
  const forced = hands.debugForce
  if (forced) {
    input.cue = forced.cue
    input.elapsedMs = forced.elapsedMs
    input.peeking = Boolean(forced.peeking)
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
  followHandPose(shown.right, hands.target.right, dt, snap, hands.velocity.right)
  followHandPose(shown.left, hands.target.left, dt, snap, hands.velocity.left)
  const cardsTarget = hands.target.cards
  Object.assign(shown.cards, cardsTarget)

  const lens = camera
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(lens.fov / 2))
  const aspect = lens.aspect
  // Keep the silhouette ink about a pixel and a half wide whatever the window size.
  const renderPx = frame.height * (typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 1.35))
  hands.hull.width.value = getHullWidth(1.5, renderPx, HAND_DEPTH_FOR_INK, tanHalf)
  applyHand(hands.right, shown.right, 1, tanHalf, aspect, true)
  applyHand(hands.left, shown.left, -1, tanHalf, aspect, true)
  applyHandShadow(hands.shadows[0]!, hands.right, shown.right, camera)
  applyHandShadow(hands.shadows[1]!, hands.left, shown.left, camera)
  applyCards(hands, tanHalf, aspect)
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
  setActiveRealisticHand(null)
  hands.cards.forEach(card => disposeCardMesh(card))
  hands.geometry.dispose()
  hands.material.dispose()
  hands.hull.material.dispose()
  hands.shadows[0]?.geometry.dispose()
  hands.shadowMaterial.alphaMap?.dispose()
  hands.shadowMaterial.dispose()
  ;(hands.shadows[1]?.material as THREE.Material | undefined)?.dispose()
  hands.root.removeFromParent()
}
