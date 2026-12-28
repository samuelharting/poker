import * as THREE from 'three'
import type { DealerAnchors } from './dealerDeal'
import { expApproach, getTurnBend } from './dealerDeal'
import { DEAL_DECK_POINT, getTurnedCardLift, setCardBend, type CardMesh, type LooseCards } from './cardMeshes'
import { HOLE_CARD_WIDTH } from './avatarCardHold'
import { FELT_TOP_Y } from './tableArt'
import { getFeltBow, planFeltRoute } from './tableWagerLayout'

/**
 * The deck. It lies face down on the felt in front of whoever has the button, gets thinner as
 * cards go out, is picked up while they deal, and takes every card back when the hand is over:
 * the board is swept together and turned over, everybody's cards slide in, the next dealer
 * riffles it and squares it up. Nothing here is a new mesh: the deck's cards ride in the
 * face-down card batch (cardMeshes.ts, LooseCards), so it costs no draw of its own.
 */

/** Layers the deck is drawn with (each stands for two cards of the 52). */
export const DECK_LAYERS = 26
const LAYER_GAP = 0.0102
/** From the first card swept in to the deck lying whole, and the riffle after it. */
export const GATHER_SECONDS = 1.15
export const SHUFFLE_SECONDS = 0.95
/** The gather starts this long before the next hand is due. */
export const GATHER_LEAD_SECONDS = GATHER_SECONDS + SHUFFLE_SECONDS + 0.15
/** The same with no shuffle after it. */
export const GATHER_ONLY_SECONDS = GATHER_SECONDS + 0.1
/** The result of a hand is never cleared away sooner than this after it ends. */
export const GATHER_EARLIEST_SECONDS = 3.2
/** Won by folds: the server deals this soon, and a little later per rabbit card on show (ms; partykit/room.ts FOLD_WIN_DELAY_MS, FOLD_WIN_RABBIT_CARD_MS). */
export const FOLD_WIN_PAUSE_MS = 4_000
export const FOLD_WIN_PAUSE_RABBIT_MS = 400

/** Seconds from the end of a hand to the next deal: the server's own rule (partykit/room.ts getAutoStartDelayMs). `showdownMs`: how long a showdown needs (0: won by folds). */
export function getNextHandPause(autoStartDelay: number, showdownMs: number, rabbitCards: number): number {
  const pause = showdownMs > 0 ? Math.max(autoStartDelay, showdownMs) : Math.min(autoStartDelay, FOLD_WIN_PAUSE_MS + rabbitCards * FOLD_WIN_PAUSE_RABBIT_MS)
  return pause / 1000
}

/**
 * When the cards are taken in, and whether there is time to shuffle after it: only when the whole
 * shuffle fits before the next deal. With too little time (a hand won by folds) the cards just come
 * together in the deck, a little sooner, and are in it when the deal starts. `needs`: how long the
 * gather and the next dealer's shuffle take.
 */
export function planGather(endedAt: number, dueAt: number, needs = GATHER_LEAD_SECONDS): { earliestAt: number; shuffles: boolean } {
  const earliest = endedAt + GATHER_EARLIEST_SECONDS
  if (dueAt - earliest >= needs) return { earliestAt: earliest, shuffles: true }
  return { earliestAt: Math.max(endedAt + 1.5, Math.min(earliest, dueAt - GATHER_ONLY_SECONDS)), shuffles: false }
}

/** One seat's cards: turned face down, then slid in. */
const SEAT_TURN_SECONDS = 0.34
const SEAT_SLIDE_SECONDS = 0.52

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smooth = (value: number) => {
  const x = clamp01(value)
  return x * x * (3 - 2 * x)
}
/** Pushed off, then braked by the felt. */
export const feltSlide = (value: number) => {
  const x = clamp01(value)
  return x < 0.3 ? 3.45 * x * x : 1 - 0.6895 * Math.pow((1 - x) / 0.7, 2.1)
}

export interface DeckLayerPose { x: number; y: number; z: number; yaw: number; roll: number }

/**
 * Where layer `index` of `count` lies, in deck widths from the deck's middle, `shuffle` seconds
 * into a riffle (outside 0..SHUFFLE_SECONDS: squared up). Cut in two, the halves' inner corners
 * are lifted and fall together one by one from the bottom, then both are pushed in and squared.
 */
export function getDeckLayer(index: number, count: number, shuffle: number, out: DeckLayerPose): DeckLayerPose {
  // Never perfectly square: each card has its own hair of slop.
  const slopX = (((index * 7919) % 13) / 12 - 0.5) * 0.024
  const slopZ = (((index * 104729) % 11) / 10 - 0.5) * 0.024
  out.x = slopX
  out.y = index * LAYER_GAP
  out.z = slopZ
  out.yaw = slopX * 0.9
  out.roll = 0
  const u = shuffle / SHUFFLE_SECONDS
  if (!(u > 0) || u >= 1) return out
  const half = Math.ceil(count / 2)
  const upper = index >= half
  const side = upper ? 1 : -1
  const rank = upper ? index - half : index
  // Its place once the two halves are woven together.
  const woven = Math.min(count - 1, rank * 2 + (upper ? 1 : 0))
  const cut = smooth(u / 0.2)
  const push = smooth((u - 0.68) / 0.18)
  const dropAt = 0.24 + 0.4 * (woven / count)
  const drop = smooth((u - dropAt) / 0.05)
  const apart = cut * (1 - push) * (0.62 - 0.2 * smooth((u - 0.2) / 0.1))
  out.x += side * apart
  // Off the top first, over the other half, then down beside it.
  const own = upper ? THREE.MathUtils.lerp(index, rank, smooth((u - 0.1) / 0.12)) : rank
  out.y = THREE.MathUtils.lerp(own, woven, drop) * LAYER_GAP + (upper ? Math.sin(cut * Math.PI) * 0.12 : 0)
  // Held up by the thumbs at the inner edge until it is let go.
  const held = cut * (1 - drop) * smooth((u - 0.16) / 0.08)
  out.roll = side * -0.34 * held
  out.y += 0.17 * held
  out.yaw += side * -0.16 * cut * (1 - push)
  // Squared: two little taps.
  if (u > 0.86) out.x += Math.sin((u - 0.86) / 0.14 * Math.PI * 2) * 0.03
  return out
}

/** The bits of a seat the deck reads. */
export interface DeckSeat {
  playerId: string
  isHero: boolean
  root: THREE.Object3D
  anchors: DealerAnchors
  cards: THREE.Object3D
  holeCards: CardMesh[]
  cardLocalZ: number
  visualSeat: number
}

interface Taken {
  card: CardMesh
  /** Where it lay when the gather reached it. */
  from: THREE.Vector3
  quaternion: THREE.Quaternion
  scale: number
  /** It lay face up: it is turned over first. */
  faceUp: boolean
  delay: number
  own: boolean
  /** Its way round the stacks (planFeltRoute). */
  route: number[]
}

/** The widest bow a gathered card takes round what is in its way. */
const GATHER_MAX_BOW = 2.8

interface Stray { from: THREE.Vector3; quaternion: THREE.Quaternion; scale: number; at: number }

export interface TableDeck {
  loose: LooseCards
  /** Where the deck lies now (its bottom, on the felt or in the hand). */
  position: THREE.Vector3
  yaw: number
  placed: boolean
  /** The hand being gathered in, or already in the deck (its cards stay off the table until the next deal). */
  hand: number | null
  startedAt: number
  /** When the next hand is due (scene time), once the last one is over. */
  dueAt: number
  dueHand: number | null
  /** Is there time to shuffle before the next hand (planGather)? */
  shuffles: boolean
  /** Rabbit cards that were on the board when it was taken in (ones asked for later are still dealt). */
  rabbitsTaken: number
  earliestAt: number
  taken: Taken[]
  strays: Stray[]
  shuffleAt: number
  /** How long the shuffle takes (the hero's own is longer), and whether the hero does it. */
  shuffleSeconds: number
  heroShuffles: boolean
  layers: number
  /** Width of its cards (table units): nearer true to the board's in front of the hero, the players' own size elsewhere. */
  size: number
}

/** The deck's card width in front of the hero, where it lies beside the big readable board. */
const HERO_DECK_WIDTH = 0.36

export function createTableDeck(): TableDeck {
  return {
    loose: { count: 0, backFrom: 0, matrices: Array.from({ length: DECK_LAYERS + 20 }, () => new THREE.Matrix4()), shadow: new THREE.Matrix4(), shadowOpacity: 0 },
    position: DEAL_DECK_POINT.clone().setY(FELT_TOP_Y),
    yaw: 0,
    placed: false,
    hand: null,
    startedAt: Number.NEGATIVE_INFINITY,
    dueAt: Number.POSITIVE_INFINITY,
    dueHand: null,
    shuffles: true,
    rabbitsTaken: 0,
    earliestAt: Number.POSITIVE_INFINITY,
    taken: [],
    strays: [],
    shuffleAt: Number.NEGATIVE_INFINITY,
    shuffleSeconds: SHUFFLE_SECONDS,
    heroShuffles: false,
    layers: DECK_LAYERS,
    size: HOLE_CARD_WIDTH,
  }
}

/** Who gets the button next: the next player round who has chips and is there to play. */
export function getNextDealer(players: ReadonlyArray<{ id: string; visualSeat: number; isDealer: boolean; stack: number; status: string; awayLabel?: string }>): string | null {
  const dealer = players.find(player => player.isDealer)
  const from = dealer?.visualSeat ?? -1
  let best: string | null = null
  let nearest = 99
  for (const player of players) {
    if (player.stack <= 0 || player.awayLabel || player.status === 'sitting_out' || player.status === 'disconnected') continue
    const steps = ((player.visualSeat - from - 1 + 16) % 8)
    if (steps < nearest) {
      nearest = steps
      best = player.id
    }
  }
  return best
}

const spot = new THREE.Vector3()
const worldQuaternion = new THREE.Quaternion()
const worldScale = new THREE.Vector3()
const point = new THREE.Vector3()
const parentInverse = new THREE.Matrix4()
const world = new THREE.Matrix4()
const flatten = new THREE.Quaternion()
const euler = new THREE.Euler()
const scaleVector = new THREE.Vector3()
const layerPose: DeckLayerPose = { x: 0, y: 0, z: 0, yaw: 0, roll: 0 }

/**
 * The felt spot a seat's deck lies on: right in front of them to shuffle; a little to the left under
 * the hand that steadies it while they deal; further left, clear of their own cards, the rest of the time.
 */
function getDeckSpot(seat: DeckSeat, where: 'front' | 'dealing' | 'aside', out: THREE.Vector3) {
  seat.root.updateWorldMatrix(true, false)
  const { tap } = seat.anchors
  // (The hero looks over the rail: theirs lies further in, under the drawn hand that deals.)
  if (seat.isHero) out.set(where === 'aside' ? -0.8 : 0.14, 0, tap[2] - 0.34)
  else if (where === 'aside') out.set(-0.4, 0, seat.cardLocalZ - 0.1)
  else out.set(where === 'front' ? tap[0] * 0.3 : tap[0] * 0.3 - 0.2, 0, tap[2] + 0.02)
  seat.root.localToWorld(out)
  out.y = FELT_TOP_Y
  return out
}

/** Which way a seat's deck lies: its long side toward the player. */
const seatYaw = (seat: DeckSeat) => seat.root.rotation.y

function nearestYaw(yaw: number, to: number) {
  // (A card back looks the same turned right round: never more than a quarter turn.)
  return yaw - Math.round((yaw - to) / Math.PI) * Math.PI
}

export interface DeckFrame {
  time: number
  delta: number
  reducedMotion: boolean
  /** The hand on the table (undefined before the first). */
  handNumber: number | undefined
  /** Who has the button, and who gets it next. */
  dealer: DeckSeat | null
  nextDealer: DeckSeat | null
  /** The dealer is dealing right now. */
  dealing: boolean
  /** Cards out of the deck: everything lying on the table. */
  out: number
  camera: THREE.Object3D
  /** The deck is in the hero's own hands now: they draw it (firstPersonShuffle.ts), not the table. */
  inHands?: boolean
}

/** Starts taking the cards in: everything on the table now slides home. `heroCards` are drawn on the camera. */
export function startGather(deck: TableDeck, hand: number, time: number, seats: Iterable<DeckSeat>, nextDealer: DeckSeat | null, heroCards: readonly CardMesh[], stacks: ArrayLike<number> = []) {
  deck.hand = hand
  deck.startedAt = time
  deck.shuffleAt = time + GATHER_SECONDS + 0.04
  deck.shuffleSeconds = deck.shuffles ? SHUFFLE_SECONDS : 0
  deck.heroShuffles = false
  deck.taken.length = 0
  const first = nextDealer?.visualSeat ?? 0
  const home = nextDealer ? getDeckSpot(nextDealer, 'front', new THREE.Vector3()) : deck.position
  const take = (card: CardMesh, delay: number, own: boolean) => {
    if (!card.group.visible) return
    card.group.updateWorldMatrix(true, false)
    const from = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    card.group.matrixWorld.decompose(from, quaternion, worldScale)
    if (from.y < FELT_TOP_Y - 0.5) return
    const route = [0, 0, 1, 0]
    planFeltRoute(from.x, from.z, home.x, home.z, null, stacks, GATHER_MAX_BOW, route)
    deck.taken.push({ card, from, quaternion, scale: worldScale.x, faceUp: point.set(0, 1, 0).applyQuaternion(quaternion).y > 0, delay, own, route })
  }
  for (const seat of seats) {
    if (seat.isHero || !seat.cards.visible || !seat.root.visible) continue
    seat.cards.userData.taken = true
    // The dealer's own first (the deck lies there), then round the table.
    const order = (seat.visualSeat - first + 8) % 8
    seat.holeCards.forEach((card, index) => take(card, 0.02 + Math.min(order, 8 - order) * 0.055 + index * 0.045, false))
  }
  heroCards.forEach((card, index) => take(card, 0.12 + index * 0.05, true))
}

/** Is this seat's pair (or the hero's) already on its way into the deck? */
export function isGathered(deck: TableDeck, hand: number | undefined) {
  return deck.hand !== null && deck.hand === hand
}

/** A new hand came before the last one's cards were in: they still slide home, as loose backs. */
export function leaveStrays(deck: TableDeck, cards: Iterable<CardMesh>, time: number) {
  for (const card of cards) {
    if (!card.group.visible || deck.strays.length >= 18) continue
    card.group.updateWorldMatrix(true, false)
    const stray: Stray = { from: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: 1, at: time + deck.strays.length * 0.012 }
    card.group.matrixWorld.decompose(stray.from, stray.quaternion, worldScale)
    if (stray.from.y < FELT_TOP_Y - 0.5) continue
    stray.scale = worldScale.x
    deck.strays.push(stray)
  }
}

/** Lays the card, `t` seconds after it was reached, between where it lay and the deck. False once it is in. */
function placeTaken(deck: TableDeck, taken: Taken, t: number, deckScale: number, top: number): boolean {
  const { card, from } = taken
  const turnSeconds = taken.faceUp ? SEAT_TURN_SECONDS : 0
  const turn = taken.faceUp ? clamp01(t / turnSeconds) : 1
  const slideStart = taken.faceUp ? turnSeconds * 0.72 : 0
  const slide = feltSlide((t - slideStart) / SEAT_SLIDE_SECONDS)
  if (slide >= 1) return false
  euler.setFromQuaternion(taken.quaternion, 'YXZ')
  const startYaw = euler.y
  const yaw = startYaw + (nearestYaw(deck.yaw, startYaw) - startYaw) * smooth(slide)
  const turned = 0.4 * smooth(turn) + 0.6 * Math.pow(turn, 2.4)
  const flip = Math.PI * turned
  const bend = taken.faceUp ? -getTurnBend(turn) : 0
  const scale = taken.scale + (deckScale - taken.scale) * smooth(slide)
  point.lerpVectors(from, deck.position, slide)
  const bow = getFeltBow(slide)
  point.x += taken.route[0]! * bow
  point.z += taken.route[1]! * bow
  // Along the felt; it only climbs onto the deck at the very end. (The hero's start close to the lens, over the rail: straight
  // to the deck, a little up over the rail's lip. Brought down to the felt first they dived under the rail.)
  const drop = taken.own ? slide : smooth(slide / 0.15)
  point.y = THREE.MathUtils.lerp(from.y, FELT_TOP_Y + 0.012, drop) + smooth((slide - 0.86) / 0.14) * top + (taken.own ? 0.16 * Math.sin(Math.PI * slide) : 0)
  if (taken.faceUp) point.y += scale * getTurnedCardLift(flip, bend)
  euler.set(0, yaw, taken.faceUp ? flip : Math.PI, 'YXZ')
  worldQuaternion.setFromEuler(euler)
  // Whatever small tilt it lay with goes in the first moment.
  if (t < 0.1) worldQuaternion.slerp(taken.quaternion, 1 - smooth(t / 0.1))
  world.compose(point, worldQuaternion, scaleVector.setScalar(scale))
  const group = card.group
  if (group.parent) {
    group.parent.updateWorldMatrix(true, false)
    world.premultiply(parentInverse.copy(group.parent.matrixWorld).invert())
  }
  world.decompose(group.position, group.quaternion, group.scale)
  setCardBend(card, bend)
  return true
}

/**
 * Once per frame, after the seats, the board and the hero's hands are posed and before the card
 * batch is filled: moves the deck, takes the gathered cards in, and lays the deck out for the batch.
 */
export function updateTableDeck(deck: TableDeck, frame: DeckFrame) {
  const { time, delta, reducedMotion } = frame
  const loose = deck.loose
  loose.count = 0
  loose.backFrom = 0
  loose.shadowOpacity = 0
  if (deck.hand !== null && frame.handNumber !== deck.hand) {
    deck.hand = null
    deck.taken.length = 0
    deck.shuffleAt = Number.NEGATIVE_INFINITY
  }
  const gathering = deck.hand !== null
  const owner = gathering ? frame.nextDealer ?? frame.dealer : frame.dealer
  // Where it wants to be.
  const rate = 9
  let yaw = 0
  if (owner) {
    getDeckSpot(owner, gathering ? 'front' : frame.dealing ? 'dealing' : 'aside', spot)
    yaw = seatYaw(owner)
    // (The hero's hands take it by its ends.)
    if (gathering && deck.heroShuffles) {
      spot.x -= 0.1
      yaw += Math.PI / 2
    }
  } else {
    spot.copy(DEAL_DECK_POINT).setY(FELT_TOP_Y)
  }
  if (!deck.placed || reducedMotion) {
    deck.position.copy(spot)
    deck.yaw = yaw
    deck.placed = true
  } else {
    deck.position.x = expApproach(deck.position.x, spot.x, rate, delta)
    deck.position.y = expApproach(deck.position.y, spot.y, rate, delta)
    deck.position.z = expApproach(deck.position.z, spot.z, rate, delta)
    deck.yaw = expApproach(deck.yaw, nearestYaw(yaw, deck.yaw), rate, delta)
  }
  const wantedSize = owner?.isHero ? HERO_DECK_WIDTH : HOLE_CARD_WIDTH * (owner?.root.scale.x ?? 1)
  deck.size = reducedMotion ? wantedSize : expApproach(deck.size, wantedSize, rate, delta)
  const scale = deck.size
  // How many are in it.
  let out = frame.out
  if (gathering) {
    const t = time - deck.startedAt
    let waiting = 0
    for (const taken of deck.taken) {
      if (t < taken.delay && !reducedMotion) { waiting += 1; continue }
      if (!reducedMotion && placeTaken(deck, taken, t - taken.delay, scale, deck.layers * LAYER_GAP * scale)) waiting += 1
      else taken.card.group.visible = false
    }
    out = waiting + Math.round(8 * (1 - smooth((t - 0.6) / 0.5)))
  }
  const wanted = Math.max(6, DECK_LAYERS - Math.ceil(Math.max(0, out) / 2))
  deck.layers = wanted
  // (Only in somebody's hands: in front of the hero it just comes together.)
  const shuffle = gathering && deck.shuffles && !reducedMotion && !owner?.isHero ? time - deck.shuffleAt : -1
  if (frame.inHands) {
    // (The strays below still come home to where it lay.)
    loose.shadowOpacity = 0
  } else {
    // (Lying squared, only the top few backs can be seen.)
    if (!(shuffle > 0 && shuffle < SHUFFLE_SECONDS)) loose.backFrom = wanted - 3
    flatten.setFromAxisAngle(UP, deck.yaw)
    for (let index = 0; index < wanted; index += 1) {
      getDeckLayer(index, wanted, shuffle, layerPose)
      point.set(layerPose.x * scale, layerPose.y * scale + 0.006, layerPose.z * scale).applyQuaternion(flatten).add(deck.position)
      euler.set(0, deck.yaw + layerPose.yaw, Math.PI + layerPose.roll, 'YXZ')
      loose.matrices[loose.count]!.compose(point, worldQuaternion.setFromEuler(euler), scaleVector.setScalar(scale))
      loose.count += 1
    }
    // Its soft shadow on the felt, wider while it is cut in two, gone when it is up in the hand.
    const lift = deck.position.y - FELT_TOP_Y
    const spread = shuffle > 0 && shuffle < SHUFFLE_SECONDS ? 1.7 : 1.12
    loose.shadowOpacity = 0.75 * (1 - smooth(lift / 0.22))
    loose.shadow.compose(point.set(deck.position.x, FELT_TOP_Y + 0.003, deck.position.z), flatten, scaleVector.set(scale * spread, 1, scale * 1.1))
  }
  // Stragglers from a hand that was over too fast.
  for (let index = deck.strays.length - 1; index >= 0; index -= 1) {
    const stray = deck.strays[index]!
    const slide = feltSlide((time - stray.at) / 0.5)
    if (slide >= 1 || reducedMotion) { deck.strays.splice(index, 1); continue }
    if (loose.count >= loose.matrices.length) continue
    point.lerpVectors(stray.from, deck.position, slide)
    point.y = THREE.MathUtils.lerp(stray.from.y, FELT_TOP_Y + 0.012 + 0.006 * index, smooth(slide / 0.35))
    euler.setFromQuaternion(stray.quaternion, 'YXZ')
    euler.set(0, euler.y + (nearestYaw(deck.yaw, euler.y) - euler.y) * slide, Math.PI, 'YXZ')
    const size = stray.scale + (scale - stray.scale) * slide
    loose.matrices[loose.count]!.compose(point, worldQuaternion.setFromEuler(euler), scaleVector.setScalar(size))
    loose.count += 1
  }
}

/** The next card in the dealer's fingertips, drawn until it leaves them. */
export function holdNextCard(deck: TableDeck, at: THREE.Vector3, yaw: number, scale: number, cock: number) {
  const loose = deck.loose
  if (loose.count >= loose.matrices.length) return
  euler.set(-0.25 - 0.35 * cock, yaw, Math.PI, 'YXZ')
  loose.matrices[loose.count]!.compose(at, worldQuaternion.setFromEuler(euler), scaleVector.setScalar(scale))
  loose.count += 1
}

/** The deck is on the move (cards coming in, being shuffled): the table is not still. */
export function isDeckBusy(deck: TableDeck, time: number) {
  return deck.strays.length > 0 || (deck.hand !== null && time < deck.shuffleAt + deck.shuffleSeconds + 0.3)
}

const UP = new THREE.Vector3(0, 1, 0)
