import * as THREE from 'three'
import { createCardMesh, disposeCardMesh } from './cardMeshes'

/**
 * The hero's own shuffle, when the button comes to them: both hands draw the deck in off the felt, pull
 * it apart into two halves, riffle their ends together, bridge it, push it home, tap it square and slide
 * it back out to be dealt from. A pure timeline (sampleHeroShuffle) that gives every card its place and
 * bend and each hand its own; the rig (firstPersonHands.ts) puts the hands there.
 *
 * Everything is in the deck's own frame, in metres at the hands' own size (a card HERO_DECK_CARD wide):
 * x to the player's right (the cards' long side), y up, z toward the player. The deck is drawn as one
 * mesh of its own: its backs only (both sides of every card), so no angle can show a rank.
 */

const smooth = (value: number) => {
  const t = value < 0 ? 0 : value > 1 ? 1 : value
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** 0 at `from`, 1 at `to`, eased. */
const ramp = (t: number, from: number, to: number) => smooth((t - from) / (to - from))

/** The whole shuffle at its natural pace, and the shortest it is ever hurried to (below that the hero does not shuffle). */
export const HERO_SHUFFLE_SECONDS = 2.75
export const HERO_SHUFFLE_MIN_SECONDS = 1.7
/** The hands set off for the deck this long before it is all in, and need this long to go home after. */
export const HERO_SHUFFLE_REACH = 0.42
export const HERO_SHUFFLE_HOME = 0.42

/** One of its cards: as wide as the hole cards in the hands, a bridge-size deck's proportions. */
export const HERO_DECK_CARD = 0.074
const WIDTH = HERO_DECK_CARD
const LENGTH = (HERO_DECK_CARD * 88) / 63
/** Layers it is drawn with (two cards each) and how thick one is. */
export const HERO_DECK_LAYERS = 26
const HALF = HERO_DECK_LAYERS / 2
const GAP = 0.0102 * HERO_DECK_CARD
/** How much of a card's length its thumb bends up. */
const BEND_LENGTH = LENGTH * 0.62

/** When each part runs (s, natural pace). */
export const HERO_SHUFFLE = {
  draw: [0, 0.4],
  part: [0.32, 0.6],
  meet: [0.6, 0.84],
  bend: [0.64, 0.86],
  riffle: [0.88, 1.42],
  tuck: [1.42, 1.62],
  arch: [1.56, 1.76],
  fall: [1.78, 2.12],
  home: [2.08, 2.24],
  tap: [2.24, 2.42],
  give: [2.42, 2.75],
} as const

export interface ShuffleHand {
  /** Where its touching point is (the middle of its thumb, middle and ring fingertips), for the right hand: x outward from the deck's middle, y up, z toward the player (m). */
  x: number
  y: number
  z: number
  /** The hand's turn with its packet (rad, inward positive). */
  turn: number
  /** Finger shapes, 0..1: the thumb lifting the packet's end; the thumb over the top of the bridge (see REAL_SHUFFLE in firstPersonHandRealistic.ts). */
  thumb: number
  bridge: number
}

export interface ShuffleState {
  /** 0: the deck is where it lies on the felt; 1: in front of the player. */
  draw: number
  /** The halves' inner ends, from the middle (m; below 0: overlapped), how high the right half rides, and each half's turn (rad). */
  inner: number
  ride: number
  yaw: number
  /** The thumbs' bend (rad at the end) and how far the cards have been let go (0..layers). */
  bend: number
  dropped: number
  /** How far woven the halves lie along their length (0: only where they overlap). */
  mesh: number
  /** The bridge's curve (1/m), and how many layers have fallen flat again. */
  arch: number
  fallen: number
  /** A tap squares it: moved this much (m). */
  tapX: number
  /** The slop of a deck that is not squared (1) or is (0.35). */
  slop: number
  hand: ShuffleHand
}

export function createShuffleState(): ShuffleState {
  return { draw: 0, inner: -LENGTH / 2, ride: 0, yaw: 0, bend: 0, dropped: 0, mesh: 1, arch: 0, fallen: 0, tapX: 0, slop: 1, hand: { x: 0.046, y: 0, z: 0, turn: 0, thumb: 0, bridge: 0 } }
}

/** The shuffle at `t` seconds of its natural pace (before 0 and after its end: a squared deck on the felt). */
export function sampleHeroShuffle(t: number, out: ShuffleState): ShuffleState {
  const S = HERO_SHUFFLE
  const part = ramp(t, S.part[0], S.part[1])
  const meet = ramp(t, S.meet[0], S.meet[1])
  const tuck = ramp(t, S.tuck[0], S.tuck[1])
  const home = ramp(t, S.home[0], S.home[1])
  out.draw = ramp(t, S.draw[0], S.draw[1]) * (1 - ramp(t, S.give[0], S.give[1]))
  // The two halves: over each other, apart, ends together, pushed half in, home.
  let inner = lerp(-LENGTH / 2, 0.022, part)
  inner = lerp(inner, -0.0085, meet)
  inner = lerp(inner, -LENGTH * 0.27, tuck)
  out.inner = lerp(inner, -LENGTH / 2, home)
  out.ride = Math.sin(Math.PI * part) * 0.012
  out.yaw = 0.2 * meet * (1 - tuck)
  // The thumbs bend the ends up and let them run off, slow at first and then a purr.
  out.bend = 0.95 * ramp(t, S.bend[0], S.bend[1])
  const run = (t - S.riffle[0]) / (S.riffle[1] - S.riffle[0])
  out.dropped = run <= 0 ? 0 : run >= 1 ? HERO_DECK_LAYERS + 4 : (HERO_DECK_LAYERS + 4) * (0.8 * run + 0.2 * run * run)
  // (Before the cut the right half lies on the left one; from the riffle on they are woven.)
  out.mesh = t < S.meet[0] ? 0 : Math.max(tuck * 0.5, home)
  out.arch = 13 * ramp(t, S.arch[0], S.arch[1])
  const fall = (t - S.fall[0]) / (S.fall[1] - S.fall[0])
  out.fallen = fall <= 0 ? 0 : fall >= 1 ? HERO_DECK_LAYERS + 5 : (HERO_DECK_LAYERS + 5) * (0.65 * fall + 0.35 * fall * fall)
  const tap = (t - S.tap[0]) / (S.tap[1] - S.tap[0])
  const taps = tap > 0 && tap < 1 ? Math.sin(tap * Math.PI * 2) : 0
  out.tapX = 0.0035 * taps
  out.slop = 1 - 0.7 * ramp(t, S.home[0], S.tap[1])

  const hand = out.hand
  // (The top card is the last to fall: the thumbs ride it down.)
  const flat = smooth((out.fallen - HERO_DECK_LAYERS + 1) / 5)
  const letGo = Math.min(1, out.dropped / HERO_DECK_LAYERS)
  const archOn = ramp(t, S.arch[0], S.arch[1]) * (1 - flat)
  hand.thumb = ramp(t, S.bend[0], S.bend[1]) * (1 - 0.7 * letGo) * (1 - ramp(t, S.riffle[1] - 0.02, S.riffle[1] + 0.12))
  hand.bridge = ramp(t, S.tuck[0] + 0.02, S.arch[0] + 0.1) * (1 - ramp(t, S.fall[1] - 0.03, S.home[1] + 0.06))
  // At its ends; out with the halves; choked up on them as they come together; in on the bridge; at its ends again.
  let x = lerp(0.046, 0.115, part)
  x = lerp(x, 0.0389, meet)
  x = lerp(x, 0.045, tuck)
  hand.x = lerp(x, 0.046, home)
  // (A whole deck is twice as high as a half, and the bridge stands higher still.)
  const whole = Math.max(1 - part, home)
  hand.y = 0.0056 + 0.006 * whole + 0.0028 * hand.thumb + hand.bridge * (0.003 + 0.0142 * archOn)
  hand.z = -0.0127 - 0.0054 * hand.thumb - 0.0063 * hand.bridge
  hand.turn = out.yaw * 0.5
  // (The thumbs come over the near edge and back off it, never through the cards.)
  const swing = Math.sin(Math.PI * hand.bridge)
  hand.y += 0.014 * swing
  hand.z += 0.01 * swing
  // The taps: the hands come off the ends a little and close on them again.
  if (tap > 0 && tap < 1) hand.x += 0.009 * Math.sin(tap * Math.PI * 2) ** 2
  return out
}

/** Cut short: everything runs back into one squared deck on the felt (`k` 0..1 of the way). */
export function squashShuffle(state: ShuffleState, k: number): ShuffleState {
  const t = smooth(k)
  state.draw *= 1 - t
  state.inner = lerp(state.inner, -LENGTH / 2, t)
  for (const key of ['ride', 'yaw', 'bend', 'arch', 'tapX'] as const) state[key] *= 1 - t
  if (state.dropped > 0) {
    state.dropped = lerp(state.dropped, HERO_DECK_LAYERS + 4, t)
    state.mesh = lerp(state.mesh, 1, t)
  }
  return state
}

/** A card's outline, from one short end to the other: how far along it, and half its width there (rounded corners). */
const ROWS: Array<{ d: number; half: number }> = []
{
  const radius = 0.06 * WIDTH
  for (let step = 0; step <= 3; step += 1) {
    const angle = (step / 3) * (Math.PI / 2)
    ROWS.push({ d: radius * (1 - Math.cos(angle)), half: WIDTH / 2 - radius * (1 - Math.sin(angle)) })
  }
  for (let row = 1; row <= 8; row += 1) ROWS.push({ d: radius + (row / 9) * (LENGTH - 2 * radius), half: WIDTH / 2 })
  for (let step = 3; step >= 0; step -= 1) {
    const angle = (step / 3) * (Math.PI / 2)
    ROWS.push({ d: LENGTH - radius * (1 - Math.cos(angle)), half: WIDTH / 2 - radius * (1 - Math.sin(angle)) })
  }
}
const ROW_COUNT = ROWS.length
/** Vertices of one layer: the top (two a row), the underside (two a row), the cut edge (top and bottom, both sides). */
const LAYER_VERTICES = ROW_COUNT * 8

const slopOf = (index: number, prime: number, of: number) => (((index * prime) % of) / (of - 1) - 0.5) * 0.0018

/** A layer's path as last laid out (layShuffleLayer), row by row. */
export const shufflePath = () => ({ x: pathX, y: pathY, rows: ROW_COUNT })

const pathX = new Float32Array(ROW_COUNT)
const pathY = new Float32Array(ROW_COUNT)
const pathC = new Float32Array(ROW_COUNT)
const pathS = new Float32Array(ROW_COUNT)

/**
 * Lays out one layer: the path of its middle line, row by row, as x and y in the deck's frame and the
 * cosine and sine of its slope (in pathX, pathY, pathC, pathS). Returns its half's side (1 right, -1 left).
 */
export function layShuffleLayer(state: ShuffleState, index: number): 1 | -1 {
  const upper = index >= HALF
  const side: 1 | -1 = upper ? 1 : -1
  const rank = upper ? index - HALF : index
  const woven = rank * 2 + (upper ? 1 : 0)
  // Let go: it falls from the thumb onto the pile in the woven order.
  const drop = smooth((state.dropped - woven) / 4)
  const bend = state.bend * (1 - drop)
  const curve = bend / BEND_LENGTH
  // Before the halves are apart the upper one lies on the lower.
  const lying = state.dropped > 0 ? 0 : 1
  const over = state.bend > 0.02 ? 0 : lying * smooth(-state.inner / 0.014)
  const base = upper ? HALF * GAP * over + state.ride : 0
  const flat = smooth((state.fallen - woven) / 5)
  const arch = state.arch * (1 - flat)
  const reach = Math.max(0.001, state.inner + LENGTH)
  const rise = arch > 1e-3 ? (1 - Math.cos(arch * reach)) / arch : 0
  for (let row = 0; row < ROW_COUNT; row += 1) {
    // (The right half's rows run outward from its inner end, the left's inward: x always grows along the rows.)
    const d = upper ? ROWS[row]!.d : LENGTH - ROWS[row]!.d
    const q = Math.max(0, BEND_LENGTH - d)
    const angle = curve * q
    let along = d
    let height = 0
    if (curve > 1e-3 && q > 0) {
      along = BEND_LENGTH - Math.sin(angle) / curve
      height = (1 - Math.cos(angle)) / curve
    }
    // Woven where the halves overlap; at the outer ends each half is still its own pile.
    const overlap = Math.max(0, -2 * state.inner)
    const mixed = lying ? 0 : drop * Math.max(state.mesh, 1 - smooth((d - overlap) / (LENGTH * 0.5)))
    const stack = GAP * (0.5 + rank + (woven - rank) * mixed)
    let x = side * (state.inner + along + Math.sin(angle) * stack)
    let y = base + height + Math.cos(angle) * stack
    let slope = -side * angle
    if (arch > 1e-3) {
      const above = y
      // (The higher cards bend round a bigger circle: they keep their length and their ends draw in.)
      const turn = (arch * x) / (1 + arch * above)
      x = Math.sin(turn) / arch + Math.sin(turn) * above
      y = rise - (1 - Math.cos(turn)) / arch + Math.cos(turn) * above
      slope -= turn
    }
    pathX[row] = x + state.tapX * (side === 1 ? 1 : -1)
    pathY[row] = y
    pathC[row] = Math.cos(slope)
    pathS[row] = Math.sin(slope)
  }
  return side
}

export interface ShuffleDeck {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>
  dispose: () => void
}

/** The deck's mesh: every layer's backs in one draw, every cut edge in another, on the hole cards' own materials (no program of its own). */
export function createShuffleDeck(): ShuffleDeck {
  const vertices = HERO_DECK_LAYERS * LAYER_VERTICES
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage))
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage))
  const uv = new Float32Array(vertices * 2)
  const backs: number[] = []
  const edges: number[] = []
  for (let layer = 0; layer < HERO_DECK_LAYERS; layer += 1) {
    const at = layer * LAYER_VERTICES
    for (let row = 0; row < ROW_COUNT; row += 1) {
      const { d, half } = ROWS[row]!
      for (let k = 0; k < 4; k += 1) {
        const vertex = at + row * 4 + k
        uv[vertex * 2] = 0.5 + ((k % 2 ? half : -half) / WIDTH)
        uv[vertex * 2 + 1] = d / LENGTH
      }
      if (row === ROW_COUNT - 1) continue
      const a = at + row * 4
      const b = a + 4
      // k 0, 1: the top (far side, near side); 2, 3: the underside.
      backs.push(a, a + 1, b, a + 1, b + 1, b)
      backs.push(a + 2, b + 2, a + 3, a + 3, b + 2, b + 3)
      const e = at + ROW_COUNT * 4 + row * 4
      const f = e + 4
      // The cut edge: far (top, bottom), near (top, bottom).
      edges.push(e, f, e + 1, e + 1, f, f + 1)
      edges.push(e + 2, e + 3, f + 2, e + 3, f + 3, f + 2)
    }
    const first = at + ROW_COUNT * 4
    const last = first + (ROW_COUNT - 1) * 4
    edges.push(first, first + 1, first + 2, first + 1, first + 3, first + 2)
    edges.push(last, last + 2, last + 1, last + 1, last + 2, last + 3)
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geometry.setIndex([...backs, ...edges])
  geometry.addGroup(0, backs.length, 0)
  geometry.addGroup(backs.length, edges.length, 1)
  const sample = createCardMesh(HERO_DECK_CARD)
  const materials = [sample.backMaterial, sample.edgeMesh.material as THREE.Material]
  const mesh = new THREE.Mesh(geometry, materials)
  mesh.name = 'first-person-shuffle-deck'
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  mesh.renderOrder = 8
  mesh.visible = false
  return { mesh, dispose: () => { geometry.dispose(); disposeCardMesh(sample) } }
}

/** Writes the deck's cards for this state. */
export function writeShuffleDeck(deck: ShuffleDeck, state: ShuffleState) {
  const position = deck.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
  const normal = deck.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute
  const p = position.array as Float32Array
  const n = normal.array as Float32Array
  const thick = GAP * 0.47
  for (let layer = 0; layer < HERO_DECK_LAYERS; layer += 1) {
    const side = layShuffleLayer(state, layer)
    const yaw = side * state.yaw
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const pivot = side * (state.inner + LENGTH / 2)
    const dx = slopOf(layer, 7919, 13) * state.slop
    const dz = slopOf(layer, 104729, 11) * state.slop
    const at = layer * LAYER_VERTICES
    for (let row = 0; row < ROW_COUNT; row += 1) {
      const half = ROWS[row]!.half
      const c = pathC[row]!
      const s = pathS[row]!
      for (let k = 0; k < 4; k += 1) {
        const top = k < 2 ? 1 : -1
        const z = (k % 2 ? half : -half) + dz
        // Off the middle line by half the stock, along the card's own normal.
        const x = pathX[row]! - s * thick * top + dx - pivot
        const y = pathY[row]! + c * thick * top
        const v = (at + row * 4 + k) * 3
        const e = (at + ROW_COUNT * 4 + row * 4 + (k % 2) * 2 + (top === 1 ? 0 : 1)) * 3
        const px = pivot + x * cos + z * sin
        const pz = -x * sin + z * cos
        p[v] = p[e] = px
        p[v + 1] = p[e + 1] = y
        p[v + 2] = p[e + 2] = pz
        n[v] = -s * top * cos
        n[v + 1] = c * top
        n[v + 2] = s * top * sin
        const out = row < 2 ? -1 : row >= ROW_COUNT - 2 ? 1 : 0
        const across = k % 2 ? 1 : -1
        const ex = out * c * 0.8
        const ez = out ? across * 0.6 : across
        n[e] = ex * cos + ez * sin
        n[e + 1] = out * s * 0.8
        n[e + 2] = -ex * sin + ez * cos
      }
    }
  }
  position.needsUpdate = true
  normal.needsUpdate = true
}
