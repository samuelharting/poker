import * as THREE from 'three'
import { getChipTrickLift } from './avatarAnimator'
import type { PersonalChipStack } from './personalChipStack'

/**
 * An idle chip trick's chips: the top few of one column of a player's own stack, lifted a little and
 * dropped back.
 *
 * They are the stack's real chips, moved, never hidden and never copied. (It used to hide them and show
 * stand-ins: whenever the stack was laid out again under a trick, or a trick was cut short, chips could
 * stay hidden, or ones already gone could come back.) The stack knows where each of its chips belongs, so
 * putting them down is asking it (PersonalChipStack.putBack), and one laid out anew mid trick simply has
 * its chips again.
 */
const LEAN_OFF = 0.006
const LEAN_TIP = 0.06
const axis = new THREE.Vector3()
const turn = new THREE.Quaternion()

export class StackChipTrick {
  /** Top chip first. */
  readonly chips: THREE.Mesh[] = []
  private readonly from: THREE.Vector3[] = []
  private readonly fromQ: THREE.Quaternion[] = []
  private layout = ''
  constructor(private readonly stack: PersonalChipStack, private readonly meshes: readonly THREE.Mesh[]) {}

  /** Takes up to `want` chips off the top of the column nearest `near` (stack space), never its bottom one. False: nothing to take, or the stack is moving. */
  take(near: THREE.Vector3, want: number, chipRadius: number, time: number): boolean {
    this.release()
    if (this.stack.isMoving(time)) return false
    // Columns: chips standing over the same spot (a stack leans a little, so a loose match).
    const columns: THREE.Mesh[][] = []
    for (const chip of this.meshes) {
      if (!chip.visible) continue
      const column = columns.find(entry => Math.hypot(entry[0]!.position.x - chip.position.x, entry[0]!.position.z - chip.position.z) < chipRadius * 0.8)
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
    if (!best) return false
    best.sort((x, y) => y.position.y - x.position.y)
    this.layout = this.stack.layoutKey
    for (const chip of best.slice(0, Math.min(want, best.length - 1))) {
      this.chips.push(chip)
      this.from.push(chip.position.clone())
      this.fromQ.push(chip.quaternion.clone())
    }
    return true
  }

  /** The stack was laid out again since: the chips are its own business now. */
  get overtaken() {
    return this.chips.length > 0 && this.layout !== this.stack.layoutKey
  }

  /** The top chip's place in the stack (null when nothing is held). */
  get top(): THREE.Vector3 | null {
    return this.from[0] ?? null
  }

  /** `t` seconds into the lifting, `height` up at the most, `carry` 0..1 in the hand. */
  pose(kind: number, t: number, height: number, carry: number, seed: number) {
    this.chips.forEach((chip, index) => {
      const up = getChipTrickLift(kind, t, index, this.chips.length)
      chip.position.copy(this.from[index]!)
      chip.position.y += height * carry * up
      chip.quaternion.copy(this.fromQ[index]!)
      // A chip falling loose sits a hair off the column and tips a little; it lands square.
      // (The top one stays square under the fingers.)
      const loose = index === 0 ? 0 : up * carry
      if (loose <= 0.001) return
      const angle = index * 2.4 + seed
      chip.position.x += LEAN_OFF * Math.cos(angle) * loose
      chip.position.z += LEAN_OFF * Math.sin(angle) * loose
      axis.set(Math.cos(angle + 1.3), 0, Math.sin(angle + 1.3))
      chip.quaternion.premultiply(turn.setFromAxisAngle(axis, LEAN_TIP * loose))
    })
  }

  /** Lets go: every chip exactly in its place (or, overtaken, on its way wherever the stack now wants it). */
  release() {
    if (this.chips.length > 0 && !this.overtaken) this.stack.putBack(this.chips)
    this.chips.length = 0
    this.from.length = 0
    this.fromQ.length = 0
  }
}
