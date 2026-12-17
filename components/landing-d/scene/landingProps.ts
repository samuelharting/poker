/**
 * Hero props for the landing scene: chip stacks and the A-K hole cards.
 *
 * The chips and cards come from agent 3's realistic prop kit (../props), built
 * at the game's chunkier proportions (chip radius 0.13, card width 0.6) so they
 * sit on the game's table exactly where the game's own chips and cards would.
 */
import * as THREE from 'three'
import { createCard, createChipStack, type CardProp, type ChipColorName, type ChipStackProp } from '../props'
import { FELT_TOP_Y } from '@/components/three/tableArt'
import { getTableWagerStartPoint, TABLE_FELT_SEMI_AXIS_X, TABLE_FELT_SEMI_AXIS_Z } from '@/components/three/tableWagerLayout'
import type { TableVisualSeat } from '@/components/three/tableWagerLayout'

/** Same chip size as the game (DesktopPokerRoom3D CHIP_RADIUS / CHIP_HEIGHT). */
export const CHIP_RADIUS = 0.13
export const CHIP_HEIGHT = 0.042

/** One stack: felt position, denomination, chip count and the seat (0..7) it belongs to. */
interface StackSpec { x: number; z: number; denom: number; count: number; seat: number }

const DENOM_COLORS: readonly ChipColorName[] = ['red', 'blue', 'green', 'black', 'purple']

/** Hero's own stacks (seat 0), front left of the cards: the foreground of the shot. */
const HERO_STACKS: StackSpec[] = [
  { x: -0.98, z: 2.3, denom: 0, count: 12, seat: 0 },
  { x: -0.68, z: 2.42, denom: 1, count: 15, seat: 0 },
  { x: -0.74, z: 2.1, denom: 3, count: 8, seat: 0 },
  { x: -0.4, z: 2.26, denom: 2, count: 11, seat: 0 },
  { x: -1.28, z: 2.16, denom: 0, count: 6, seat: 0 },
]

/** Two stacks in front of every other seat, just inside the felt edge (what a sitting player has). */
function seatStacks(): StackSpec[] {
  const out: StackSpec[] = []
  for (let seat = 1; seat <= 7; seat += 1) {
    const [ax, , az] = getTableWagerStartPoint(seat as TableVisualSeat)
    const x = ax * 0.84
    const z = az * 0.84
    // Tangent to the rail at that point (perpendicular to the ellipse normal).
    const nx = x / (TABLE_FELT_SEMI_AXIS_X * TABLE_FELT_SEMI_AXIS_X)
    const nz = z / (TABLE_FELT_SEMI_AXIS_Z * TABLE_FELT_SEMI_AXIS_Z)
    const length = Math.hypot(nx, nz) || 1
    const tx = -nz / length
    const tz = nx / length
    const big = 8 + Math.round(jitter(seat * 3.1) * 8)
    const small = 6 + Math.round(jitter(seat * 5.7) * 6)
    out.push({ x: x + tx * 0.15, z: z + tz * 0.15, denom: seat % 3, count: big, seat })
    out.push({ x: x - tx * 0.16, z: z - tz * 0.16, denom: (seat + 1) % 4, count: small, seat })
  }
  return out
}

/** Tiny per-chip offsets so a stack reads hand-stacked, not machined. Deterministic. */
function jitter(seed: number) {
  const s = Math.sin(seed * 12.9898) * 43758.5453
  return s - Math.floor(s)
}

function createContactTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 64
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(0, 0, 0, 0.7)')
    gradient.addColorStop(0.45, 'rgba(0, 0, 0, 0.45)')
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 64, 64)
  }
  return new THREE.CanvasTexture(canvas)
}

export interface ChipProps {
  group: THREE.Group
  /** Shows the chips of exactly these seats (a seat with chips reads as taken). */
  showSeats: (seats: ReadonlySet<number>) => void
  dispose: () => void
}

/** Every stack is one prop from the kit (2 draws each), plus one draw of soft contact shadows. */
export function createChipStacks(): ChipProps {
  const group = new THREE.Group()
  group.name = 'landing-chips'
  const specs = [...HERO_STACKS, ...seatStacks()]
  const stacks: ChipStackProp[] = []
  const matrix = new THREE.Matrix4()
  specs.forEach((spec, index) => {
    const stack = createChipStack({
      color: DENOM_COLORS[spec.denom] ?? 'red',
      count: spec.count,
      radius: CHIP_RADIUS,
      height: CHIP_HEIGHT,
      messiness: 0.6,
      seed: index * 17 + 3,
    })
    stack.object.name = `landing-chips-${index}`
    stack.object.position.set(spec.x, FELT_TOP_Y, spec.z)
    stack.object.rotation.y = jitter(index + 11) * Math.PI * 2
    stack.object.castShadow = true
    stack.object.receiveShadow = true
    group.add(stack.object)
    stacks.push(stack)
  })

  // Soft contact shadows under each stack (the key shadow is crisp; this grounds them).
  const contactTexture = createContactTexture()
  const contactMaterial = new THREE.MeshBasicMaterial({
    map: contactTexture,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const contactGeometry = new THREE.PlaneGeometry(CHIP_RADIUS * 3.2, CHIP_RADIUS * 3.2).rotateX(-Math.PI / 2)
  const contact = new THREE.InstancedMesh(contactGeometry, contactMaterial, specs.length)
  contact.name = 'landing-chip-contact'
  contact.renderOrder = 1
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0)
  const showSeats = (seats: ReadonlySet<number>) => {
    specs.forEach((spec, index) => {
      const on = seats.has(spec.seat)
      stacks[index]!.object.visible = on
      contact.setMatrixAt(index, on ? matrix.makeTranslation(spec.x, FELT_TOP_Y + 0.002, spec.z) : hidden)
    })
    contact.instanceMatrix.needsUpdate = true
    contact.computeBoundingSphere()
  }
  showSeats(new Set([0, 1, 2, 3, 4, 5, 6, 7]))
  group.add(contact)

  return {
    group,
    showSeats,
    dispose() {
      group.removeFromParent()
      stacks.forEach(stack => stack.dispose())
      contactGeometry.dispose()
      contactTexture.dispose()
      contactMaterial.dispose()
    },
  }
}

/** Hole card width: the game's board size, so the A-K reads in the foreground. */
const HERO_CARD_WIDTH = 0.6

export interface HeroCard {
  card: CardProp
  /** Resting pose on the felt. */
  base: { x: number; z: number; yaw: number }
  /** Eased hover amount, 0..1. */
  lift: number
  hover: boolean
}

export interface HeroCards {
  group: THREE.Group
  cards: HeroCard[]
  /** Pickable meshes mapped back to their card. */
  pickables: THREE.Object3D[]
  ownerOf: Map<THREE.Object3D, HeroCard>
  /** Eases each card toward its hover target. @returns true while anything still moves. */
  update: (delta: number) => boolean
  dispose: () => void
}

/** The hero's A-K, face up and slightly fanned by the near rail, like the mood image. */
export function createHeroCards(): HeroCards {
  const group = new THREE.Group()
  group.name = 'landing-hero-cards'
  const specs = [
    { rank: 'A', suit: 'spades', x: 0.42, z: 2.4, yaw: 0.2 },
    { rank: 'K', suit: 'hearts', x: 0.94, z: 2.38, yaw: -0.12 },
  ] as const
  const cards: HeroCard[] = []
  const pickables: THREE.Object3D[] = []
  const ownerOf = new Map<THREE.Object3D, HeroCard>()
  for (const spec of specs) {
    const card = createCard({ rank: spec.rank, suit: spec.suit, faceUp: true, width: HERO_CARD_WIDTH })
    const entry: HeroCard = { card, base: { x: spec.x, z: spec.z, yaw: spec.yaw }, lift: 0, hover: false }
    group.add(card.object)
    card.object.traverse(object => {
      if ((object as THREE.Mesh).isMesh) {
        pickables.push(object)
        ownerOf.set(object, entry)
      }
    })
    cards.push(entry)
  }

  const place = (entry: HeroCard) => {
    const lift = entry.lift
    const eased = lift * lift * (3 - 2 * lift)
    entry.card.object.position.set(entry.base.x, FELT_TOP_Y + 0.004 + eased * 0.07, entry.base.z - eased * 0.05)
    // A peek: the near edge lifts a few degrees, as if a thumb pressed the far edge down.
    entry.card.object.rotation.set(eased * 0.16, entry.base.yaw, 0, 'YXZ')
    entry.card.object.updateMatrixWorld(true)
  }

  cards.forEach(place)

  return {
    group,
    cards,
    pickables,
    ownerOf,
    update(delta) {
      let moving = false
      for (const entry of cards) {
        const target = entry.hover ? 1 : 0
        if (Math.abs(entry.lift - target) < 0.001) {
          if (entry.lift !== target) {
            entry.lift = target
            place(entry)
          }
        } else {
          // About a third of a second to settle: calm, never snappy.
          entry.lift += (target - entry.lift) * (1 - Math.exp(-delta * 7))
          place(entry)
          moving = true
        }
      }
      return moving
    },
    dispose() {
      group.removeFromParent()
      cards.forEach(entry => entry.card.dispose())
    },
  }
}
