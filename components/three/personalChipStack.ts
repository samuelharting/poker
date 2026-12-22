import * as THREE from 'three'
import { sparkleTextureData } from './companion3D'

/**
 * The player's own chips on the felt. Every chip is worth the same and a buy-in is 40 of them ($25 chips), so
 * the size of the pile is the money: a short stack is a chip or two, five buy-ins is five times
 * the chips, standing in six towers. All one colour, except a few black chips on top of a big stack.
 *
 * It grows toward the middle of the table and in height, never sideways: the
 * footprint stays two columns wide, between the player's own hole cards and
 * the neighbour's, and three rows deep at most, well short of the betting
 * line. Rows nearer the middle are lower, so from across the table the far
 * rows show over the near ones and nothing climbs higher than a seated chest.
 * Chips are proxies drawn by the shared chip instancer, so the stack costs no
 * extra draw calls however big it gets. Chips joining the stack drop in with
 * a bounce and a gold flash; chips leaving lift and shrink away (no pops).
 */

/** Hard cap on visible chips per seat. */
export const PERSONAL_STACK_MAX_CHIPS = 132

/** Everybody's chips are red; a big stack wears a few black ones on top (indices into CHIP_DENOMINATIONS). */
const RED = 0
const BLACK = 3

/** Centre-to-centre spacing of neighbouring columns. */
const PITCH = 0.272
/** Block centre: right of the stack anchor and in from the felt edge. */
const BLOCK_X = 0.14
const BLOCK_Z = -0.17
const LEFT = BLOCK_X - PITCH / 2
const RIGHT = BLOCK_X + PITCH / 2
const FRONT = BLOCK_Z + PITCH / 2
const BACK = BLOCK_Z - PITCH / 2
/** The third row, in front of the block (toward the pot). */
const THIRD = BACK - PITCH

export type PersonalStackTier = 'empty' | 'crumbs' | 'short' | 'low' | 'neat' | 'rich' | 'towers' | 'wall'

export interface PersonalStackColumn {
  /** Stable within a tier, so a column that grows keeps its chips. */
  key: string
  /** Stack-local position: +x is the player's right, -z is toward the table centre. */
  x: number
  z: number
  /** Levels below the first chip (the tower rests on top of the block). */
  base: number
  /** Denomination of each chip, bottom to top. */
  denominations: number[]
}

export interface PersonalStackLayout {
  tier: PersonalStackTier
  ratio: number
  columns: PersonalStackColumn[]
  total: number
}

export interface PersonalStackLayoutOptions {
  /** Height cap in chip levels (the hero's own stack sits right under the camera). */
  maxLevels?: number
  /**
   * The viewer's own stack, seen from right above it behind the rail: a short one is stood up
   * as one taller column (a chip or two lying flat there is all but hidden by the rail).
   */
  standShort?: boolean
}

/** A stack takes the chip lead at this margin over the next one... */
export const LEADER_TAKE_MARGIN = 1.15
/** ...and keeps it until the margin falls under this: two close stacks do not swap the flag every pot. */
export const LEADER_KEEP_MARGIN = 1.04

/** Is a stack the table's clear chip leader? With hysteresis: `wasLeader` is last time's answer for the same stack. */
export function isClearLeaderStack(stack: number, runnerUp: number, wasLeader: boolean): boolean {
  if (!(stack > 0)) return false
  return stack > runnerUp * (wasLeader ? LEADER_KEEP_MARGIN : LEADER_TAKE_MARGIN)
}

function column(
  key: string,
  x: number,
  z: number,
  count: number,
  denomination: (level: number, count: number) => number,
  base = 0
): PersonalStackColumn {
  const levels = Math.max(0, Math.round(count))
  return {
    key,
    x,
    z,
    base,
    denominations: Array.from({ length: levels }, (_, level) => denomination(level, levels)),
  }
}

/** Red, with the top `black` chips black. */
const crowned = (black: number) => (level: number, levels: number) => (levels - level <= black ? BLACK : RED)

/** Chips on the felt for one starting stack. Every chip is worth the same: twice the money is twice the chips. */
export const CHIPS_PER_BUY_IN = 40

/** Where the piles go, in the order they are started, and each one's share of the chips once all six stand. */
const SPOTS = [
  { key: 'a:left', x: LEFT, z: FRONT, share: 1.18 },
  { key: 'a:right', x: RIGHT, z: FRONT, share: 1.18 },
  { key: 'b:left', x: LEFT, z: BACK, share: 1 },
  { key: 'b:right', x: RIGHT, z: BACK, share: 1 },
  { key: 'c:left', x: LEFT, z: THIRD, share: 0.82 },
  { key: 'c:right', x: RIGHT, z: THIRD, share: 0.82 },
] as const

/** Piles for this many chips: one short pile, then pairs, then rows of towers. */
function pileCount(chips: number) {
  return chips <= 8 ? 1 : chips <= 20 ? 2 : chips <= 45 ? 3 : chips <= 68 ? 4 : chips <= 85 ? 5 : 6
}

function tierOf(ratio: number): PersonalStackTier {
  return ratio < 0.08 ? 'crumbs' : ratio < 0.25 ? 'short' : ratio < 0.6 ? 'low' : ratio < 1.4 ? 'neat' : ratio < 2.2 ? 'rich' : ratio < 3.5 ? 'towers' : 'wall'
}

/**
 * The stack as chips. The size of the pile IS the money: 40 chips a buy-in, all worth the same,
 * so five buy-ins stand five times as big as one and a short stack is a chip or two. Only the
 * height cap (and PERSONAL_STACK_MAX_CHIPS) stops a monster stack from growing further.
 */
export function getPersonalStackLayout(
  stack: number,
  startingStack: number,
  options: PersonalStackLayoutOptions = {}
): PersonalStackLayout {
  if (!(stack > 0)) return { tier: 'empty', ratio: 0, columns: [], total: 0 }
  const ratio = stack / Math.max(1, startingStack)
  const maxLevels = Math.max(4, options.maxLevels ?? Number.POSITIVE_INFINITY)
  const wanted = Math.min(PERSONAL_STACK_MAX_CHIPS, Math.max(1, Math.round(ratio * CHIPS_PER_BUY_IN)))
  // A capped stack goes wide sooner, so it still shows every chip it can.
  const piles = Math.min(SPOTS.length, Math.max(pileCount(wanted), Math.ceil(wanted / maxLevels)))
  const spots = SPOTS.slice(0, piles)
  // The hero's last chips stand a row further out on the felt (own key: they are other chips'
  // places): in the front row, seen from the hero's own low seat, the rail's padding hid them.
  const far = Boolean(options.standShort) && piles === 1
  const heights = spots.map(() => 0)
  const shares = spots.reduce((sum, spot) => sum + spot.share, 0)
  spots.forEach((spot, index) => { heights[index] = Math.min(maxLevels, Math.floor((wanted * spot.share) / shares)) })
  // The chips rounding left over: on the front piles first, wherever there is room.
  let left = wanted - heights.reduce((sum, height) => sum + height, 0)
  while (left > 0 && heights.some(height => height < maxLevels)) {
    for (let index = 0; index < heights.length && left > 0; index += 1) {
      if (heights[index]! >= maxLevels) continue
      heights[index]! += 1
      left -= 1
    }
  }
  // From one and a half buy-ins up: a couple of black chips, more the richer, never more than three a pile.
  const black = ratio < 1.5 ? 0 : Math.min(piles * 3, Math.round((ratio - 1) * 4))
  const columns = spots
    .map((spot, index) => column(far ? 'far:a' : spot.key, spot.x, spot.z + (far ? BACK - FRONT : 0), heights[index]!, crowned(Math.floor(black / piles) + (index < black % piles ? 1 : 0))))
    .filter(entry => entry.denominations.length > 0)
  return { tier: tierOf(ratio), ratio, columns, total: columns.reduce((sum, entry) => sum + entry.denominations.length, 0) }
}

/** Height of a column's top, in chip levels. */
export function getColumnTop(entry: PersonalStackColumn) {
  return entry.base + entry.denominations.length
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

const FREE = 0
const ARRIVING = 1
const LIVE = 2
const LEAVING = 3

const DROP_HEIGHT = 0.42
const FALL_SECONDS = 0.3
const BOUNCE_SECONDS = 0.14
const LEAVE_SECONDS = 0.26
const GLOW_SECONDS = 0.75
/** Chips that go into a bet: the pushed pile starts where they stood, so they hand over to it at once. */
const TAKEN_SECONDS = 0.05

interface Slot {
  key: string
  column: number
  level: number
  denomination: number
  x: number
  z: number
  top: boolean
}

const sparkleWorld = new THREE.Vector3()
const takeScratch = new THREE.Vector3()
/** Owner (2026-12-15): no glow, glint or sparkle on chips. Flip on to bring the effects back. */
const CHIP_GLOW_FX = false

/**
 * Drives one seat's chip proxies (created by the room's chip-set factory and
 * drawn by the chip instancer). `levelHeight` is the chip pitch, `chipHeight`
 * the chip thickness.
 */
export class PersonalChipStack {
  readonly chips: THREE.Mesh[]
  private readonly state: Uint8Array
  private readonly startAt: Float32Array
  private readonly leaveSeconds: Float32Array
  private readonly slotKey: string[]
  private readonly targets: THREE.Vector3[]
  private readonly yaw: Float32Array
  /** Per-chip lean (radians, x then z): a stack of loose chips is never perfectly plumb. */
  private readonly tilt: Float32Array
  private readonly landed: Uint8Array
  /** Chips set down by a pot chip that landed on their very spot (no drop of their own). */
  private readonly placed: Uint8Array
  /** The chips the last sync added, bottom first. */
  private arrivals: number[] = []
  layout: PersonalStackLayout = { tier: 'empty', ratio: 0, columns: [], total: 0 }
  private layoutSignature = ''
  /** The table's chip leader gets a slow gold glint running up the stack. */
  private leader = false
  private busyUntil = Number.NEGATIVE_INFINITY
  private readonly glintPhase: number

  constructor(
    chips: THREE.Mesh[],
    private readonly levelHeight: number,
    private readonly chipHeight: number,
    seed = 1
  ) {
    this.chips = chips
    const count = chips.length
    this.state = new Uint8Array(count)
    this.startAt = new Float32Array(count)
    this.leaveSeconds = new Float32Array(count).fill(LEAVE_SECONDS)
    this.landed = new Uint8Array(count)
    this.placed = new Uint8Array(count)
    this.slotKey = Array.from({ length: count }, () => '')
    this.targets = chips.map(() => new THREE.Vector3())
    this.yaw = new Float32Array(count)
    this.tilt = new Float32Array(count * 2)
    for (let index = 0; index < count * 2; index += 1) {
      // A deterministic hash (not the seeded stream above, which other layout code depends on).
      const value = Math.sin((index + 1) * 12.9898 + seed * 78.233) * 43758.5453
      this.tilt[index] = ((value - Math.floor(value)) * 2 - 1) * 0.022
    }
    let random = seed * 9301 + 49297
    const next = () => {
      random = (random * 9301 + 49297) % 233280
      return random / 233280
    }
    chips.forEach((chip, index) => {
      this.yaw[index] = next() * Math.PI * 2
      chip.visible = false
      chip.userData.glow = 0
    })
    this.glintPhase = next()
    // Every player stacks a little differently: some keep the block mirrored,
    // and each column sits a few millimetres off the grid with its own lean.
    this.mirrored = next() < 0.5
    this.placementSeed = Math.floor(next() * 100000)
  }

  private readonly mirrored: boolean
  private readonly placementSeed: number
  private readonly columnPlacements = new Map<string, readonly [number, number, number, number]>()

  /** Stack-local x/z of a column's chip at `level`, with this player's own slop. */
  private place(key: string, x: number, z: number, level: number, out: THREE.Vector3) {
    let placement = this.columnPlacements.get(key)
    if (!placement) {
      let hash = this.placementSeed
      for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) % 1000003
      const unit = (salt: number) => {
        const value = Math.sin(hash * 12.9898 + salt * 78.233) * 43758.5453
        return (value - Math.floor(value)) * 2 - 1
      }
      // Offset (±12mm) and a per-level lean (±1.2mm per chip).
      placement = [unit(1) * 0.012, unit(2) * 0.012, unit(3) * 0.0012, unit(4) * 0.0012] as const
      this.columnPlacements.set(key, placement)
    }
    const baseX = this.mirrored ? BLOCK_X * 2 - x : x
    out.x = baseX + placement[0] + placement[2] * level
    out.z = z + placement[1] + placement[3] * level
    return out
  }

  /** The gold glint is running: this stack holds the chip lead. */
  get isLeader() {
    return this.leader
  }

  setLeader(leader: boolean, time: number) {
    if (leader === this.leader) return
    this.leader = leader
    // Let the last glint fade out rather than freezing mid-sweep.
    this.busyUntil = Math.max(this.busyUntil, time + 0.5)
  }

  /** Changes whenever the chips are laid out anew. */
  get layoutKey() {
    return this.layoutSignature
  }

  /** Chips are still dropping in, leaving or gliding to a new place. */
  isMoving(time: number) {
    return time <= this.busyUntil || this.hasPendingMotion()
  }

  /** Sets standing chips that something else moved down exactly in their own places. */
  putBack(chips: readonly THREE.Mesh[]) {
    for (const chip of chips) {
      const index = this.chips.indexOf(chip)
      if (index < 0 || this.state[index] !== LIVE) continue
      chip.visible = true
      chip.position.copy(this.targets[index]!)
      chip.rotation.set(this.tilt[index * 2]!, this.yaw[index]!, this.tilt[index * 2 + 1]!)
      chip.scale.setScalar(1)
    }
  }

  /** Total chips standing (or on their way in). */
  get count() {
    return this.layout.total
  }

  /** Height in levels of the tallest column, for payouts landing on top. */
  get tallestLevels() {
    return this.layout.columns.reduce((best, entry) => Math.max(best, getColumnTop(entry)), 0)
  }

  /** Stack-local point on top of the front column on the player's left (a bet is taken off it), or its bare spot. */
  getNearColumnTop(out: THREE.Vector3) {
    let near = Infinity
    let top = 0
    let key = ''
    for (const entry of this.layout.columns) {
      if (entry.z < FRONT - 0.01) continue
      this.place(entry.key, entry.x, entry.z, getColumnTop(entry), out)
      if (out.x >= near) continue
      near = out.x
      top = getColumnTop(entry)
      key = entry.key
    }
    const column = key ? this.layout.columns.find(entry => entry.key === key)! : null
    this.place(key || 'a:left', column?.x ?? LEFT, column?.z ?? FRONT, top, out)
    out.y = top * this.levelHeight
    return out
  }

  /** Stack-local point on top of the tallest column (payout chips land here). */
  getLandingPoint(out: THREE.Vector3) {
    const tallest = this.layout.columns.reduce<PersonalStackColumn | null>(
      (best, entry) => (!best || getColumnTop(entry) > getColumnTop(best) ? entry : best),
      null
    )
    const top = tallest ? getColumnTop(tallest) : 0
    if (tallest) this.place(tallest.key, tallest.x, tallest.z, top, out)
    else out.set(0, 0, 0)
    out.y = top * this.levelHeight + this.chipHeight / 2
    return out
  }

  /**
   * Stack-local point on top of the pile the player's own hand takes chips from: the front row's,
   * on the side of their cards (the player's left). False with no chips.
   */
  getTakePoint(out: THREE.Vector3): boolean {
    let found = false
    let z = 0
    let x = 0
    for (const entry of this.layout.columns) {
      this.place(entry.key, entry.x, entry.z, 0, takeScratch)
      if (found && (entry.z < z - 0.05 || (entry.z < z + 0.05 && takeScratch.x > x))) continue
      found = true
      z = entry.z
      x = takeScratch.x
      const top = getColumnTop(entry)
      this.place(entry.key, entry.x, entry.z, top, out)
      out.y = top * this.levelHeight
    }
    return found
  }

  /**
   * Re-lays the stack for a new chip count. Chips whose slot survives stay put,
   * chips of a denomination that is still wanted glide to their new slot,
   * surplus chips leave from the top down and new ones drop in bottom first
   * (after `delay` seconds, e.g. while payout chips are still in the air). Chips that go into a bet
   * stay put for `leaveDelay` seconds, until the hand has hold of them.
   */
  sync(stack: number, startingStack: number, time: number, options: { delay?: number; leaveDelay?: number; maxLevels?: number; standShort?: boolean; reducedMotion?: boolean } = {}) {
    const layout = getPersonalStackLayout(stack, startingStack, { maxLevels: options.maxLevels, standShort: options.standShort })
    const signature = layout.columns.map(entry => `${entry.key}=${entry.denominations.join('')}`).join('|')
    if (signature === this.layoutSignature) return
    this.layoutSignature = signature
    this.layout = layout

    const slots: Slot[] = []
    layout.columns.forEach((entry, columnIndex) => {
      entry.denominations.forEach((denomination, level) => {
        slots.push({
          key: `${entry.key}:${level}`,
          column: columnIndex,
          level: entry.base + level,
          denomination,
          x: entry.x,
          z: entry.z,
          top: level === entry.denominations.length - 1,
        })
      })
    })

    const chips = this.chips
    const assigned = new Int16Array(slots.length).fill(-1)
    const claimed = new Uint8Array(chips.length)
    const slotIndexByKey = new Map(slots.map((slot, index) => [slot.key, index]))
    // 1) Chips whose exact slot is still wanted (same column, level, colour) stay.
    chips.forEach((chip, index) => {
      if (this.state[index] !== LIVE && this.state[index] !== ARRIVING) return
      const slotIndex = slotIndexByKey.get(this.slotKey[index]!)
      if (slotIndex === undefined || assigned[slotIndex]! >= 0) return
      if (slots[slotIndex]!.denomination !== chip.userData.denomination) return
      assigned[slotIndex] = index
      claimed[index] = 1
    })
    // 2) Other standing chips of a wanted colour glide over (lowest first).
    const standing = chips
      .map((chip, index) => ({ chip, index }))
      .filter(({ index }) => !claimed[index] && (this.state[index] === LIVE || this.state[index] === ARRIVING))
      .sort((a, b) => this.targets[a.index]!.y - this.targets[b.index]!.y)
    for (let slotIndex = 0; slotIndex < slots.length; slotIndex += 1) {
      if (assigned[slotIndex]! >= 0) continue
      const match = standing.find(({ chip, index }) => !claimed[index] && chip.userData.denomination === slots[slotIndex]!.denomination)
      if (!match) continue
      assigned[slotIndex] = match.index
      claimed[match.index] = 1
    }
    // 3) Standing chips nobody wants leave, top of the stack first.
    const leaving = standing.filter(({ index }) => !claimed[index]).sort((a, b) => this.targets[b.index]!.y - this.targets[a.index]!.y)
    const leaveDelay = options.leaveDelay ?? 0
    // Taken by a hand they go as one stack; otherwise they peel off the top.
    const leaveStep = leaveDelay > 0 ? 0 : Math.min(0.03, 0.35 / Math.max(1, leaving.length))
    leaving.forEach(({ chip, index }, rank) => {
      this.state[index] = LEAVING
      this.startAt[index] = time + leaveDelay + rank * leaveStep
      this.leaveSeconds[index] = leaveDelay > 0 ? TAKEN_SECONDS : LEAVE_SECONDS
      this.slotKey[index] = ''
      chip.userData.level = -1
    })
    // 4) Empty slots are filled by free chips dropping in, bottom first.
    // (Chips still on their way out are recycled only if the pool runs dry.)
    const free = chips.map((_, index) => index).filter(index => this.state[index] === FREE)
    free.push(...leaving.map(({ index }) => index).reverse())
    const arrivals: number[] = []
    for (let slotIndex = 0; slotIndex < slots.length; slotIndex += 1) {
      if (assigned[slotIndex]! >= 0) continue
      const index = free.shift()
      if (index === undefined) break
      assigned[slotIndex] = index
      arrivals.push(slotIndex)
    }
    arrivals.sort((a, b) => slots[a]!.level - slots[b]!.level || slots[a]!.column - slots[b]!.column)
    const arriveStep = Math.min(0.04, 0.6 / Math.max(1, arrivals.length))
    const delay = options.delay ?? 0
    this.arrivals = arrivals.map(slotIndex => assigned[slotIndex]!)
    arrivals.forEach((slotIndex, rank) => {
      const index = assigned[slotIndex]!
      this.placed[index] = 0
      this.state[index] = ARRIVING
      this.startAt[index] = time + delay + rank * arriveStep
      this.landed[index] = 0
    })

    // Point every assigned chip at its slot.
    slots.forEach((slot, slotIndex) => {
      const index = assigned[slotIndex]!
      if (index < 0) return
      const chip = chips[index]!
      // A hand-placed wobble, fixed per chip so it doesn't shimmer.
      // (x and z from different digits of the chip's yaw, so the slop has no one direction.)
      const turn = this.yaw[index]! / (Math.PI * 2)
      const wobbleX = (turn - 0.5) * 0.014
      const wobbleZ = ((turn * 17) % 1 - 0.5) * 0.014
      const target = this.place(slot.key.slice(0, slot.key.lastIndexOf(':')), slot.x, slot.z, slot.level, this.targets[index]!)
      target.set(
        target.x + wobbleX,
        this.chipHeight / 2 + slot.level * this.levelHeight,
        target.z + wobbleZ
      )
      this.slotKey[index] = slot.key
      chip.userData.denomination = slot.denomination
      chip.userData.level = slot.level
      chip.userData.stackTop = slot.top
    })

    if (options.reducedMotion) this.settle()
    this.busyUntil = Math.max(
      this.busyUntil,
      time + delay + arrivals.length * arriveStep + FALL_SECONDS + BOUNCE_SECONDS + GLOW_SECONDS,
      time + leaveDelay + leaving.length * leaveStep + LEAVE_SECONDS,
      time + 1
    )
  }

  /** Chips the last sync added that are still on their way in. */
  get arrivalCount() {
    return this.arrivals.filter(index => this.state[index] === ARRIVING && !this.landed[index]).length
  }

  /** Stack-local place of the `rank`th of them (0 = lowest). */
  getArrivalPoint(rank: number, out: THREE.Vector3) {
    const index = this.arrivals[Math.min(this.arrivals.length - 1, Math.max(0, rank))]
    return index === undefined ? this.getLandingPoint(out) : out.copy(this.targets[index]!)
  }

  /**
   * A pot chip lands on each new chip's place at `at(rank)` (scene s): the new chip is simply there
   * from then on, with a small settle, instead of dropping in by itself.
   */
  bookArrivals(at: (rank: number) => number, time: number) {
    let last = time
    this.arrivals.forEach((index, rank) => {
      if (this.state[index] !== ARRIVING || this.landed[index]) return
      const when = at(rank)
      this.startAt[index] = when
      this.placed[index] = 1
      last = Math.max(last, when)
    })
    this.busyUntil = Math.max(this.busyUntil, last + BOUNCE_SECONDS + GLOW_SECONDS)
  }

  /** Any chip still mid drop-in or mid leave. */
  private hasPendingMotion() {
    for (let index = 0; index < this.state.length; index += 1) {
      if (this.state[index] === ARRIVING || this.state[index] === LEAVING) return true
    }
    return false
  }

  /** Snaps every chip to its final state (reduced motion). */
  settle() {
    this.chips.forEach((chip, index) => {
      if (this.state[index] === LEAVING) this.state[index] = FREE
      if (this.state[index] === ARRIVING) this.state[index] = LIVE
      if (this.state[index] === FREE) {
        chip.visible = false
        return
      }
      chip.visible = true
      chip.position.copy(this.targets[index]!)
      chip.rotation.set(this.tilt[index * 2]!, this.yaw[index]!, this.tilt[index * 2 + 1]!)
      chip.scale.setScalar(1)
      chip.userData.glow = 0
    })
  }

  /**
   * Per-frame animation. `group` is the stack's world-space group (for
   * sparkle positions); `sparkles` is the table-wide sparkle pool.
   */
  update(time: number, delta: number, reducedMotion: boolean, group: THREE.Object3D, sparkles: StackSparkles | null) {
    const glinting = CHIP_GLOW_FX && this.leader && !reducedMotion && this.layout.total > 0
    if (time > this.busyUntil && !glinting) {
      // The drop-in window can pass with no frames drawn (the room holds its
      // frames while shaders link at load, or a background tab): chips still
      // marked arriving or leaving would then stay hidden for good. Snap them.
      if (this.hasPendingMotion()) this.settle()
      return
    }
    if (reducedMotion) {
      this.settle()
      return
    }
    const glide = 1 - Math.exp(-delta * 12)
    // Leader glint: a band of gold light runs up the stack every few seconds.
    const cycle = (time * 0.32 + this.glintPhase) % 1
    const glintHeight = cycle * 1.6 - 0.2
    const tallest = Math.max(1, this.tallestLevels)
    let glintSpark = false
    this.chips.forEach((chip, index) => {
      const state = this.state[index]
      if (state === FREE) {
        chip.visible = false
        return
      }
      const target = this.targets[index]!
      let glow = 0
      if (state === ARRIVING) {
        const elapsed = time - this.startAt[index]!
        if (elapsed < 0) {
          chip.visible = false
          return
        }
        chip.visible = true
        chip.scale.setScalar(1)
        const fall = this.placed[index] ? 0 : FALL_SECONDS
        if (elapsed < fall) {
          const p = elapsed / FALL_SECONDS
          chip.position.set(target.x, target.y + DROP_HEIGHT * (1 - p * p), target.z)
          chip.rotation.set(Math.sin(p * Math.PI) * 0.35, this.yaw[index]! + (1 - p) * 2.2, 0)
        } else {
          const q = Math.min(1, (elapsed - fall) / BOUNCE_SECONDS)
          chip.position.set(target.x, target.y + Math.sin(q * Math.PI) * (fall > 0 ? 0.022 : 0.012), target.z)
          chip.rotation.set(this.tilt[index * 2]!, this.yaw[index]!, this.tilt[index * 2 + 1]!)
          if (!this.landed[index]) {
            this.landed[index] = 1
            // A glint on the new top of each column as it lands.
            if (CHIP_GLOW_FX && chip.userData.stackTop && sparkles) {
              sparkleWorld.copy(target)
              sparkleWorld.y += this.chipHeight * 0.8
              group.localToWorld(sparkleWorld)
              sparkles.spawn(sparkleWorld, time, 1)
            }
          }
          if (q >= 1 && elapsed - fall - BOUNCE_SECONDS > GLOW_SECONDS) this.state[index] = LIVE
        }
        const sinceLanding = elapsed - fall
        glow = !CHIP_GLOW_FX || sinceLanding < 0 ? 0 : Math.max(0, 1 - sinceLanding / GLOW_SECONDS) ** 1.5
      } else if (state === LEAVING) {
        const taken = this.leaveSeconds[index]! < LEAVE_SECONDS
        const p = (time - this.startAt[index]!) / this.leaveSeconds[index]!
        if (p >= 1) {
          this.state[index] = FREE
          chip.visible = false
          chip.scale.setScalar(1)
          chip.userData.glow = 0
          return
        }
        chip.visible = true
        const eased = Math.max(0, p) ** 2
        chip.position.set(chip.position.x, taken ? chip.position.y : target.y + Math.max(0, p) * 0.06, chip.position.z)
        chip.scale.setScalar(taken ? 1 : Math.max(0.001, 1 - eased))
      } else {
        chip.visible = true
        chip.scale.setScalar(1)
        chip.position.lerp(target, glide)
        chip.rotation.set(this.tilt[index * 2]!, this.yaw[index]!, this.tilt[index * 2 + 1]!)
      }
      if (glinting && state !== LEAVING) {
        const level = Number(chip.userData.level ?? 0)
        const band = level / tallest - glintHeight
        const glint = Math.exp(-(band * band) / 0.006) * 0.55
        glow = Math.max(glow, glint)
        if (glint > 0.4 && chip.userData.stackTop && level === tallest - 1) glintSpark = true
      }
      chip.userData.glow = glow
    })
    if (glintSpark && sparkles && time - sparkles.lastLeaderSpark > 1.2) {
      this.getLandingPoint(sparkleWorld)
      group.localToWorld(sparkleWorld)
      sparkles.spawn(sparkleWorld, time, 0.8)
      sparkles.lastLeaderSpark = time
    }
  }
}

// ---------------------------------------------------------------------------
// Sparkles: one Points object for every stack at the table (one draw call).
// ---------------------------------------------------------------------------

const SPARKLE_POOL = 48
const SPARKLE_SECONDS = 0.55

export class StackSparkles {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>
  private readonly born = new Float32Array(SPARKLE_POOL).fill(Number.NEGATIVE_INFINITY)
  private readonly strength = new Float32Array(SPARKLE_POOL)
  private readonly origin = new Float32Array(SPARKLE_POOL * 3)
  private next = 0
  lastLeaderSpark = Number.NEGATIVE_INFINITY

  constructor(scene: THREE.Scene) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARKLE_POOL * 3), 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(SPARKLE_POOL * 3), 3))
    const texture = new THREE.DataTexture(sparkleTextureData(64), 64, 64, THREE.RGBAFormat)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.magFilter = THREE.LinearFilter
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.needsUpdate = true
    this.points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        map: texture,
        // Small and soft: a glint, not a white hot-spot under the bloom.
        size: 0.13,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      })
    )
    this.points.name = 'personal-stack-sparkles'
    this.points.frustumCulled = false
    this.points.renderOrder = 3
    this.points.visible = false
    scene.add(this.points)
  }

  /** A small burst of 2-3 glints around a world point. */
  spawn(world: THREE.Vector3, time: number, strength: number) {
    const burst = strength >= 1 ? 3 : 2
    for (let index = 0; index < burst; index += 1) {
      const slot = this.next
      this.next = (this.next + 1) % SPARKLE_POOL
      const angle = Math.random() * Math.PI * 2
      const radius = 0.03 + Math.random() * 0.1
      this.origin[slot * 3] = world.x + Math.cos(angle) * radius
      this.origin[slot * 3 + 1] = world.y + Math.random() * 0.05
      this.origin[slot * 3 + 2] = world.z + Math.sin(angle) * radius
      this.born[slot] = time + index * 0.06
      this.strength[slot] = strength * (index === 0 ? 1 : 0.7)
    }
  }

  update(time: number) {
    const positions = this.points.geometry.getAttribute('position') as THREE.BufferAttribute
    const colors = this.points.geometry.getAttribute('color') as THREE.BufferAttribute
    let any = false
    for (let slot = 0; slot < SPARKLE_POOL; slot += 1) {
      const age = time - this.born[slot]!
      const alive = age >= 0 && age < SPARKLE_SECONDS
      // A quick twinkle: flare up, then fade while drifting upward.
      const life = alive ? age / SPARKLE_SECONDS : 1
      const intensity = alive ? Math.sin(Math.min(1, life * 2.2) * Math.PI * 0.5) * (1 - life) * 0.95 * this.strength[slot]! : 0
      any ||= intensity > 0.001
      positions.setXYZ(slot, this.origin[slot * 3]!, this.origin[slot * 3 + 1]! + life * 0.08, this.origin[slot * 3 + 2]!)
      colors.setXYZ(slot, intensity, intensity * 0.8, intensity * 0.42)
    }
    this.points.visible = any
    if (any) {
      positions.needsUpdate = true
      colors.needsUpdate = true
    }
  }
}
