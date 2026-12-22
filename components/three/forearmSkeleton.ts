import * as THREE from 'three'

/**
 * A forearm that turns over along its length, like a real one.
 *
 * The palm-down hand on the rail turns the forearm 75 to 130 degrees about its own length. The one
 * LowerArm bone took all of it at the elbow, and a sleeve skinned half to the upper arm and half to a
 * bone turned that far collapses: it was pinched to nothing there, and a long-sleeved jacket looked like
 * a short one with a gap under it. Two helper bones now sit with LowerArm on the elbow: `Elbow*` bends
 * with it but hardly turns over, `Fore*` turns two thirds of the way. The sleeve follows them down its length
 * (`spreadForearm`) and meets LowerArm itself, and all that hangs on it, near the wrist.
 *
 * They are placed from LowerArm in `update`, which three calls just before it draws, so whatever moved
 * the arm, they follow. No shader knows about any of it.
 */
const SIDES = ['R', 'L'] as const
export const FOREARM_HELPERS = SIDES.flatMap(side => [`Elbow${side}`, `Fore${side}`])
/** How much of the turn is taken out: most of it at the elbow (what is left there pinches nothing), half of that in the middle. */
const TAKEN_OUT = [0.68, 0.34] as const

interface ForearmFit {
  upper: THREE.Bone
  lower: THREE.Bone
  helpers: THREE.Bone[]
  /** Along the forearm, in LowerArm's space. */
  axis: THREE.Vector3
  bindInverse: THREE.Quaternion
  /** Unwrapped, so a turn past 180 degrees never flips the helpers round. */
  turn: number
}

const delta = new THREE.Quaternion()
const back = new THREE.Quaternion()
const matrix = new THREE.Matrix4()
const TWO_PI = Math.PI * 2

export class ForearmSkeleton extends THREE.Skeleton {
  private fits: ForearmFit[] | null = null
  private fittedTo: THREE.Bone[] | null = null

  override clone(): this {
    return new ForearmSkeleton(this.bones, this.boneInverses) as this
  }

  private findForearms() {
    // (SkeletonUtils swaps the bones in after it has cloned the skeleton.)
    this.fittedTo = this.bones
    this.fits = []
    const named = (name: string) => this.bones.findIndex(bone => bone?.name === name)
    for (const side of SIDES) {
      const [upper, lower, wrist, elbow, fore] = [`UpperArm${side}`, `LowerArm${side}`, `Wrist${side}`, `Elbow${side}`, `Fore${side}`].map(named) as [number, number, number, number, number]
      if (upper < 0 || lower < 0 || wrist < 0 || elbow < 0 || fore < 0) continue
      const bind = matrix.copy(this.boneInverses[upper]!).multiply(new THREE.Matrix4().copy(this.boneInverses[lower]!).invert())
      const bindInverse = new THREE.Quaternion()
      bind.decompose(new THREE.Vector3(), bindInverse, new THREE.Vector3())
      this.fits.push({
        upper: this.bones[upper]!, lower: this.bones[lower]!, helpers: [this.bones[elbow]!, this.bones[fore]!],
        axis: this.bones[wrist]!.position.clone().normalize(), bindInverse: bindInverse.invert(), turn: 0,
      })
    }
  }

  override update() {
    if (!this.fits || this.fittedTo !== this.bones) this.findForearms()
    for (const fit of this.fits!) {
      const { axis, lower } = fit
      delta.copy(fit.bindInverse).multiply(lower.quaternion)
      const turn = 2 * Math.atan2(delta.x * axis.x + delta.y * axis.y + delta.z * axis.z, delta.w)
      fit.turn += turn - fit.turn - Math.round((turn - fit.turn) / TWO_PI) * TWO_PI
      fit.helpers.forEach((helper, index) => {
        helper.position.copy(lower.position)
        helper.scale.copy(lower.scale)
        helper.quaternion.copy(lower.quaternion).multiply(back.setFromAxisAngle(axis, -fit.turn * TAKEN_OUT[index]!))
        helper.updateMatrix()
        helper.matrixWorld.multiplyMatrices(fit.upper.matrixWorld, helper.matrix)
      })
    }
    super.update()
  }
}

/** Where along the forearm (0 elbow, 1 wrist) the sleeve belongs wholly to the elbow, to the middle bone, and to LowerArm. */
const ALL_ELBOW = 0.08
const ALL_FORE = 0.46
const ALL_LOWER = 0.84

/**
 * Hands LowerArm's share of every vertex to the bone for its place along the forearm.
 * `elbow` and `wrist`: the joints in the geometry's own space. Indices are the skeleton's.
 */
export function spreadForearm(geometry: THREE.BufferGeometry, elbow: THREE.Vector3, wrist: THREE.Vector3, bones: { lower: number; elbow: number; fore: number }) {
  const position = geometry.getAttribute('position')
  const oldIndex = geometry.getAttribute('skinIndex')
  const oldWeight = geometry.getAttribute('skinWeight')
  const along = wrist.clone().sub(elbow)
  const length = along.length()
  along.divideScalar(length)
  const point = new THREE.Vector3()
  let index: Uint16Array | null = null
  let weight: Float32Array | null = null
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    let share = 0
    for (let slot = 0; slot < 4; slot += 1) if (oldIndex.getComponent(vertex, slot) === bones.lower) share += oldWeight.getComponent(vertex, slot)
    if (share <= 0) continue
    const u = point.fromBufferAttribute(position, vertex).sub(elbow).dot(along) / length
    if (u >= ALL_LOWER) continue
    if (!index || !weight) {
      index = new Uint16Array(position.count * 4)
      weight = new Float32Array(position.count * 4)
      for (let i = 0; i < position.count; i += 1) for (let slot = 0; slot < 4; slot += 1) {
        index[i * 4 + slot] = oldIndex.getComponent(i, slot)
        weight[i * 4 + slot] = oldWeight.getComponent(i, slot)
      }
    }
    const first = u < ALL_FORE
    const t = Math.min(1, Math.max(0, first ? (u - ALL_ELBOW) / (ALL_FORE - ALL_ELBOW) : (u - ALL_FORE) / (ALL_LOWER - ALL_FORE)))
    const own: Array<[number, number]> = [[first ? bones.elbow : bones.fore, share * (1 - t)], [first ? bones.fore : bones.lower, share * t]]
    for (let slot = 0; slot < 4; slot += 1) {
      const bone = oldIndex.getComponent(vertex, slot)
      if (bone !== bones.lower) own.push([bone, oldWeight.getComponent(vertex, slot)])
    }
    own.sort((a, b) => b[1] - a[1])
    const total = own.slice(0, 4).reduce((sum, entry) => sum + entry[1], 0)
    for (let slot = 0; slot < 4; slot += 1) {
      index[vertex * 4 + slot] = own[slot]![0]
      weight[vertex * 4 + slot] = own[slot]![1] / total
    }
  }
  if (!index || !weight) return
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4))
}
